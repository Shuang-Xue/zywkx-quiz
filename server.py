# -*- coding: utf-8 -*-
"""自建后端（备用分支）：不依赖 WorkBuddy SDK / 云服务。

存储自动选择：
- Meoo 全栈部署：检测到 SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY 时使用 Supabase REST（PostgreSQL）持久化
  （service_role key 由平台在服务端容器注入；请先执行 deploy/meoo_schema.sql 建表）
- 本地开发 / 自己的 VPS：默认 SQLite 文件（--db data/app.db）
可用 ZYWKX_STORE=sqlite|supabase 强制指定。

功能：账号密码登录、首次改密提示、进度同步（rev 冲突）、管理后台统计、账号批量导入与零散新增。
"""
import argparse
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

BASE = os.path.dirname(os.path.abspath(__file__))
TZ = timezone(timedelta(hours=8))
COOKIE_USER = "zywkx_sid"
COOKIE_ADMIN = "zywkx_admin_sid"
SESSION_SECONDS = 30 * 24 * 3600
PBKDF2_ROUNDS = 200000
MAX_BODY = 2 * 1024 * 1024
# 管理员登录失败限速：窗口内失败达到上限即锁定一段时间（进程内计数，重启清零）
LOGIN_MAX_FAILS = 5
LOGIN_WINDOW = 600
LOGIN_LOCK = 600
LOGIN_TRACK_MAX = 5000
# 统计接口缓存时间（秒），避免后台每次刷新都全量扫描用户状态
STATS_TTL = 30
# 停用账号名单缓存时间（秒），避免每个请求都查一次标记表
DISABLED_TTL = 10
# 多线程共享状态锁（ThreadingHTTPServer）
_LOGIN_MUTEX = threading.Lock()
_CACHE_MUTEX = threading.Lock()
_AI_MUTEX = threading.Lock()
_AI_USAGE = {}   # {(day_key, username): count}


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def parse_iso(s):
    if not s:
        return None
    try:
        return datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except Exception:
        return None


# ---------------- 密码 / 校验 ----------------
def b64e(b):
    return base64.b64encode(b).decode("ascii")


def b64d(s):
    return base64.b64decode(s.encode("ascii"))


def hash_password(pw):
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", str(pw).encode("utf-8"), salt, PBKDF2_ROUNDS)
    return "pbkdf2_sha256$%d$%s$%s" % (PBKDF2_ROUNDS, b64e(salt), b64e(dk))


def verify_password(pw, stored):
    try:
        algo, rounds, salt_b64, hash_b64 = str(stored).split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        got = hashlib.pbkdf2_hmac("sha256", str(pw).encode("utf-8"), b64d(salt_b64), int(rounds))
        return hmac.compare_digest(got, b64d(hash_b64))
    except Exception:
        return False


def token_hash(token):
    return hashlib.sha256(str(token).encode("utf-8")).hexdigest()


USERNAME_RE = re.compile(r"^[^\s,，\t\r\n]{2,32}$")


def clean_username(v):
    u = str(v if v is not None else "").strip()
    return u if USERNAME_RE.match(u) else ""


def clean_password(v):
    p = str(v if v is not None else "")
    return p if 6 <= len(p) <= 128 else ""


def clean_display_name(v):
    return str(v if v is not None else "").strip()[:20]


def user_public(row):
    return {
        "id": row["username"],
        "username": row["username"],
        "name": row.get("display_name") or row["username"],
        "displayName": row.get("display_name") or "",
        "mustChangePassword": bool(int(row.get("must_change_password") or 0)),
    }


# ---------------- 登录失败限速（进程内） ----------------
_LOGIN_FAILS = {}


def _login_key(ip, username):
    return "%s|%s" % (str(ip or "")[:64], str(username or "")[:32])


def login_locked_for(key):
    """返回剩余锁定秒数；0 表示未锁定。"""
    with _LOGIN_MUTEX:
        rec = _LOGIN_FAILS.get(key)
        if not rec or not rec.get("lock_until"):
            return 0
        left = int(rec["lock_until"] - time.time())
        if left <= 0:
            _LOGIN_FAILS.pop(key, None)
            return 0
        return left


def login_fail(key):
    now = time.time()
    with _LOGIN_MUTEX:
        if len(_LOGIN_FAILS) > LOGIN_TRACK_MAX:
            for k in [k for k, v in _LOGIN_FAILS.items() if not v.get("lock_until") or v["lock_until"] <= now]:
                _LOGIN_FAILS.pop(k, None)
        rec = _LOGIN_FAILS.get(key)
        if not rec or now - rec.get("first", 0) > LOGIN_WINDOW:
            rec = {"count": 0, "first": now, "lock_until": 0}
        rec["count"] = int(rec.get("count") or 0) + 1
        if rec["count"] >= LOGIN_MAX_FAILS:
            rec["lock_until"] = now + LOGIN_LOCK
            rec["count"] = 0
            rec["first"] = now
        _LOGIN_FAILS[key] = rec


def login_clear(key):
    with _LOGIN_MUTEX:
        _LOGIN_FAILS.pop(key, None)


def mask_ip(ip):
    s = str(ip or "")
    if not s:
        return "-"
    if ":" in s:  # IPv6 只留前两段
        return ":".join(s.split(":")[:2]) + ":…"
    parts = s.split(".")
    return ".".join(parts[:3]) + ".*" if len(parts) == 4 else s


_DISABLED_CACHE = {"at": 0.0, "set": set()}


def invalidate_disabled_cache():
    with _CACHE_MUTEX:
        _DISABLED_CACHE["at"] = 0.0


def disabled_usernames(store, force=False):
    now = time.time()
    with _CACHE_MUTEX:
        fresh = (not force) and (now - float(_DISABLED_CACHE.get("at") or 0) <= DISABLED_TTL)
        if fresh:
            return set(_DISABLED_CACHE["set"])
    try:
        items = set(store.list_disabled())
        with _CACHE_MUTEX:
            _DISABLED_CACHE["set"] = items
            _DISABLED_CACHE["at"] = now
        return set(items)
    except Exception:
        traceback.print_exc()
        with _CACHE_MUTEX:
            return set(_DISABLED_CACHE["set"])


_STATS_CACHE = {"at": 0.0, "data": None}


def invalidate_stats_cache():
    with _CACHE_MUTEX:
        _STATS_CACHE["at"] = 0.0
        _STATS_CACHE["data"] = None


def ai_proxy_config():
    endpoint = (os.environ.get("ZYWKX_AI_ENDPOINT") or "").strip().rstrip("/")
    key = (os.environ.get("ZYWKX_AI_KEY") or "").strip()
    model = (os.environ.get("ZYWKX_AI_MODEL") or "").strip()
    try:
        daily_limit = max(1, min(1000, int(os.environ.get("ZYWKX_AI_DAILY_LIMIT") or "10")))
    except Exception:
        daily_limit = 10
    return {"endpoint": endpoint, "key": key, "model": model, "daily_limit": daily_limit,
            "enabled": bool(endpoint and key and model)}


def ai_usage_info(username, daily_limit):
    day = datetime.now(TZ).date().isoformat()
    with _AI_MUTEX:
        # 清理非当日记录，防止内存无界增长
        stale = [k for k in _AI_USAGE.keys() if k[0] != day]
        for k in stale:
            _AI_USAGE.pop(k, None)
        used = int(_AI_USAGE.get((day, username)) or 0)
    return {"day": day, "used": used, "dailyLimit": daily_limit, "left": max(0, daily_limit - used)}


def ai_usage_consume(username, daily_limit):
    day = datetime.now(TZ).date().isoformat()
    with _AI_MUTEX:
        key = (day, username)
        used = int(_AI_USAGE.get(key) or 0)
        if used >= daily_limit:
            return False, used
        _AI_USAGE[key] = used + 1
        return True, used + 1


def ai_usage_refund(username, day):
    with _AI_MUTEX:
        key = (day, username)
        used = int(_AI_USAGE.get(key) or 0)
        if used > 0:
            _AI_USAGE[key] = used - 1


def prepare_items(raw_items, store=None):
    """导入前全量校验：返回 (待写入行, 跳过列表, 无效列表)，不做任何写入。"""
    existing = set()
    try:
        if store is not None:
            existing = {str(u.get("username") or "") for u in store.list_users()}
    except Exception:
        traceback.print_exc()
    ready, skipped, invalid, seen = [], [], [], set()
    for raw_u, raw_p, raw_n in raw_items:
        username = clean_username(raw_u)
        password = clean_password(str(raw_p or "").strip())
        display = clean_display_name(raw_n)
        if not username:
            invalid.append({"line": str(raw_u or "")[:30], "text": str(raw_u or "")[:60], "reason": "账号格式不正确"})
            continue
        if not password:
            invalid.append({"line": username, "text": username, "reason": "初始密码至少 6 位"})
            continue
        if username in seen:
            skipped.append({"username": username, "reason": "本次导入中重复"})
            continue
        seen.add(username)
        if username in existing:
            skipped.append({"username": username, "reason": "账号已存在"})
            continue
        ready.append({"username": username, "password": password, "name": display})
    return ready, skipped, invalid


def admin_must_change(store, username):
    """初始管理员密码（自动生成或环境变量指定）在首次改密前视为「待改密」。"""
    try:
        boot = [r for r in store.list_audit(200, "admin.bootstrap")
                if str(r.get("target") or "") == username]
        if not boot:
            return False
        latest_boot = max(str(r.get("ts") or "") for r in boot)
        changed = [r for r in store.list_audit(500, "admin.password.change")
                   if str(r.get("actor") or "") == username]
        if any(str(r.get("ts") or "") >= latest_boot for r in changed):
            return False
        return True
    except Exception:
        return False


# ---------------- 存储后端：SQLite ----------------
SQLITE_SCHEMA = """
CREATE TABLE IF NOT EXISTS admins(
  username TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users(
  username TEXT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions(
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  username TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quiz_state(
  owner_id TEXT PRIMARY KEY,
  owner_name TEXT,
  state TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
-- 账号停用标记：只新增记录，不改 users 表结构
CREATE TABLE IF NOT EXISTS user_flags(
  username TEXT PRIMARY KEY,
  disabled INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
-- 敏感操作审计：管理员登录、改密、增删账号、停用、重置密码
CREATE TABLE IF NOT EXISTS audit_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(kind, username);
"""


class SQLiteStore:
    name = "sqlite"

    def __init__(self, path):
        self.path = path
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)

    def _conn(self):
        conn = sqlite3.connect(self.path, timeout=30, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _one(self, sql, args=()):
        conn = self._conn()
        try:
            r = conn.execute(sql, args).fetchone()
            return dict(r) if r else None
        finally:
            conn.close()

    def _all(self, sql, args=()):
        conn = self._conn()
        try:
            return [dict(r) for r in conn.execute(sql, args).fetchall()]
        finally:
            conn.close()

    def _run(self, sql, args=()):
        conn = self._conn()
        try:
            conn.execute(sql, args)
            conn.commit()
        finally:
            conn.close()

    def init(self):
        conn = self._conn()
        try:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.executescript(SQLITE_SCHEMA)
            conn.commit()
        finally:
            conn.close()

    def find_admin(self, username):
        return self._one("SELECT * FROM admins WHERE username=?", (username,))

    def count_admins(self):
        r = self._one("SELECT COUNT(*) AS n FROM admins")
        return int(r["n"]) if r else 0

    def create_admin(self, username, password_hash, created_at):
        self._run("INSERT INTO admins(username, password_hash, created_at) VALUES (?,?,?)",
                  (username, password_hash, created_at))

    def update_admin_password(self, username, password_hash):
        self._run("UPDATE admins SET password_hash=? WHERE username=?", (password_hash, username))

    def find_user(self, username, fresh=False):
        return self._one("SELECT * FROM users WHERE username=?", (username,))

    def list_users(self):
        return self._all("SELECT * FROM users ORDER BY created_at DESC, username ASC")

    def create_user(self, username, display_name, password_hash, created_at):
        self._run("INSERT INTO users(username, display_name, password_hash, must_change_password, created_at) VALUES (?,?,?,1,?)",
                  (username, display_name, password_hash, created_at))

    def update_user_login(self, username, ts):
        self._run("UPDATE users SET last_login_at=? WHERE username=?", (ts, username))

    def update_user_password(self, username, password_hash):
        conn = self._conn()
        try:
            conn.execute("UPDATE users SET password_hash=?, must_change_password=0 WHERE username=?",
                         (password_hash, username))
            conn.commit()
            r = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
            return dict(r) if r else None
        finally:
            conn.close()

    def create_users_bulk(self, rows, created_at):
        """一个事务里写入全部账号：任何一条失败都整体回滚，返回已写入数量。"""
        conn = self._conn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            for r in rows:
                conn.execute(
                    "INSERT INTO users(username, display_name, password_hash, must_change_password, created_at) VALUES (?,?,?,1,?)",
                    (r["username"], r.get("name") or "", r["password_hash"], created_at))
            conn.commit()
            return len(rows)
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def set_user_disabled(self, username, disabled, reason, updated_at):
        self._run("INSERT INTO user_flags(username, disabled, reason, updated_at) VALUES (?,?,?,?) "
                  "ON CONFLICT(username) DO UPDATE SET disabled=excluded.disabled, reason=excluded.reason, "
                  "updated_at=excluded.updated_at",
                  (username, 1 if disabled else 0, reason or "", updated_at))

    def list_disabled(self):
        return [r["username"] for r in self._all("SELECT username FROM user_flags WHERE disabled=1")]

    def set_must_change(self, username, flag):
        self._run("UPDATE users SET must_change_password=? WHERE username=?", (1 if flag else 0, username))

    def audit(self, actor, action, target, ip, detail):
        self._run("INSERT INTO audit_log(ts, actor, action, target, ip, detail) VALUES (?,?,?,?,?,?)",
                  (now_iso(), actor or "", action, target or "", ip or "", detail or ""))

    def list_audit(self, limit=50, action=""):
        if action:
            return self._all("SELECT * FROM audit_log WHERE action=? ORDER BY id DESC LIMIT ?", (action, int(limit)))
        return self._all("SELECT * FROM audit_log ORDER BY id DESC LIMIT ?", (int(limit),))

    def create_session(self, kind, username, thash, expires_at, created_at):
        self._run("INSERT INTO sessions(token_hash, kind, username, expires_at, created_at) VALUES (?,?,?,?,?)",
                  (thash, kind, username, expires_at, created_at))

    def get_session(self, kind, thash):
        return self._one("SELECT * FROM sessions WHERE token_hash=? AND kind=?", (thash, kind))

    def delete_session(self, thash):
        self._run("DELETE FROM sessions WHERE token_hash=?", (thash,))

    def delete_expired_sessions(self, now_ts):
        self._run("DELETE FROM sessions WHERE expires_at <= ?", (int(now_ts),))

    def delete_user_other_sessions(self, username, keep_hash, kind="user"):
        self._run("DELETE FROM sessions WHERE kind=? AND username=? AND token_hash<>?", (kind, username, keep_hash))

    def list_sessions(self, kind, username, now_ts):
        return self._all("SELECT * FROM sessions WHERE kind=? AND username=? AND expires_at>?",
                         (kind, username, int(now_ts)))

    def list_sessions_all(self, kind, now_ts):
        return self._all("SELECT username FROM sessions WHERE kind=? AND expires_at>?",
                         (kind, int(now_ts)))

    def delete_user_sessions(self, kind, username):
        self._run("DELETE FROM sessions WHERE kind=? AND username=?", (kind, username))

    def get_state(self, owner_id):
        return self._one("SELECT * FROM quiz_state WHERE owner_id=?", (owner_id,))

    def list_states(self):
        return self._all("SELECT * FROM quiz_state")

    def save_state(self, owner_id, owner_name, state_text, base_rev, updated_at):
        """乐观并发：仅当云端版本号等于 base_rev（或尚无记录）时写入，并把版本号 +1。
        返回 {"ok": True, "rev": 新版本} 或 {"ok": False, "rev": 云端版本, "state": 云端JSON, "updated_at": 时间}。"""
        base_rev = max(0, int(base_rev or 0))
        conn = self._conn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cur = conn.execute("SELECT * FROM quiz_state WHERE owner_id=?", (owner_id,)).fetchone()
            row = dict(cur) if cur else None
            if row is None:
                new_rev = 1
                conn.execute("INSERT INTO quiz_state(owner_id, owner_name, state, rev, updated_at) VALUES (?,?,?,?,?)",
                             (owner_id, owner_name, state_text, new_rev, updated_at))
                conn.commit()
                return {"ok": True, "rev": new_rev}
            if base_rev == int(row.get("rev") or 0):
                new_rev = base_rev + 1
                conn.execute("UPDATE quiz_state SET owner_name=?, state=?, rev=?, updated_at=? WHERE owner_id=?",
                             (owner_name, state_text, new_rev, updated_at, owner_id))
                conn.commit()
                return {"ok": True, "rev": new_rev}
            conn.rollback()
            return {"ok": False, "rev": int(row.get("rev") or 0), "state": row.get("state"),
                    "updated_at": row.get("updated_at")}
        finally:
            conn.close()


# ---------------- 存储后端：Supabase（Meoo 云 PostgreSQL） ----------------
class SupabaseStore:
    """通过 Supabase REST（PostgREST）用 service_role key 读写；纯标准库，无需 psycopg。"""
    name = "supabase"

    def __init__(self, url, service_key):
        self.base = str(url).rstrip("/") + "/rest/v1"
        self.key = service_key

    def _req(self, method, table, params=None, body=None, prefer=None):
        url = self.base + "/" + table
        if params:
            url += "?" + urllib.parse.urlencode(params, doseq=True)
        headers = {
            "apikey": self.key,
            "Authorization": "Bearer " + self.key,
            "Accept": "application/json",
            "Content-Type": "application/json",
        }
        if prefer:
            headers["Prefer"] = prefer
        data = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8") if body is not None else None
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=20) as res:
                raw = res.read().decode("utf-8", "replace")
                if not raw.strip():
                    return None
                try:
                    return json.loads(raw)
                except Exception:
                    return raw
        except urllib.error.HTTPError as e:
            detail = ""
            try:
                detail = e.read().decode("utf-8", "replace")[:300]
            except Exception:
                pass
            raise RuntimeError("Supabase %s %s 失败：HTTP %d %s" % (method, table, e.code, detail))
        except Exception as e:
            raise RuntimeError("Supabase %s %s 网络错误：%s" % (method, table, e))

    def _select(self, table, params=None):
        p = {"select": "*"}
        if params:
            p.update(params)
        res = self._req("GET", table, params=p)
        return res if isinstance(res, list) else []

    def _select_all(self, table, params=None, page_size=1000):
        """PostgREST 默认单次最多返回 1000 行；循环翻页避免数据静默截断。"""
        out = []
        offset = 0
        while True:
            p = {"select": "*", "limit": str(page_size), "offset": str(offset)}
            if params:
                p.update(params)
            batch = self._req("GET", table, params=p)
            if not isinstance(batch, list) or not batch:
                break
            out.extend(batch)
            if len(batch) < page_size:
                break
            offset += len(batch)
        return out

    # Meoo 云数据库的 REST 读请求存在约 1–2 秒的复制延迟：刚写入的记录第一次读可能读不到。
    # 对「刚写入就必须读到」的查询（登录查用户、校验会话），查不到时短暂重试。
    FRESH_DELAYS = (0.2, 0.3, 0.45, 0.65, 0.9)

    def _select_fresh(self, table, params=None):
        res = []
        for i in range(len(self.FRESH_DELAYS) + 1):
            res = self._select(table, params)
            if res or i >= len(self.FRESH_DELAYS):
                return res
            time.sleep(self.FRESH_DELAYS[i])
        return res

    def _insert(self, table, row):
        self._req("POST", table, body=[row], prefer="return=minimal")

    def _patch(self, table, params, patch, returning=False):
        prefer = "return=representation" if returning else "return=minimal"
        return self._req("PATCH", table, params=params, body=patch, prefer=prefer)

    def _delete(self, table, params):
        self._req("DELETE", table, params=params, prefer="return=minimal")

    def init(self):
        try:
            self._select("admins", {"select": "username", "limit": "1"})
        except Exception as e:
            raise RuntimeError("Supabase 数据表不可用（请先执行 deploy/meoo_schema.sql 建表）：%s" % e)

    def find_admin(self, username):
        rows = self._select("admins", {"username": "eq." + username, "limit": "1"})
        return rows[0] if rows else None

    def count_admins(self):
        return len(self._select("admins", {"select": "username", "limit": "1"}))

    def create_admin(self, username, password_hash, created_at):
        self._insert("admins", {"username": username, "password_hash": password_hash, "created_at": created_at})

    def update_admin_password(self, username, password_hash):
        self._patch("admins", {"username": "eq." + username}, {"password_hash": password_hash})

    def find_user(self, username, fresh=False):
        params = {"username": "eq." + username, "limit": "1"}
        rows = self._select_fresh("users", params) if fresh else self._select("users", params)
        return rows[0] if rows else None

    def list_users(self):
        rows = self._select_all("users", {"order": "created_at.desc,username.asc"})
        rows.sort(key=lambda r: (str(r.get("created_at") or ""), str(r.get("username") or "")), reverse=True)
        return rows

    def create_user(self, username, display_name, password_hash, created_at):
        self._insert("users", {"username": username, "display_name": display_name, "password_hash": password_hash,
                               "must_change_password": 1, "created_at": created_at, "last_login_at": None})

    def update_user_login(self, username, ts):
        self._patch("users", {"username": "eq." + username}, {"last_login_at": ts})

    def update_user_password(self, username, password_hash):
        res = self._patch("users", {"username": "eq." + username},
                          {"password_hash": password_hash, "must_change_password": 0}, returning=True)
        return res[0] if isinstance(res, list) and res else None

    def create_users_bulk(self, rows, created_at):
        """分批数组 POST（每批 200 条），减少往返次数并在失败时如实回报已写入数。"""
        done = 0
        chunk_size = 200
        for i in range(0, len(rows), chunk_size):
            chunk = [
                {"username": r["username"], "display_name": r.get("name") or "",
                 "password_hash": r["password_hash"], "must_change_password": 1,
                 "created_at": created_at, "last_login_at": None}
                for r in rows[i:i + chunk_size]
            ]
            self._req("POST", "users", body=chunk, prefer="return=minimal")
            done += len(chunk)
        return done

    def set_user_disabled(self, username, disabled, reason, updated_at):
        row = {"username": username, "disabled": 1 if disabled else 0,
               "reason": reason or "", "updated_at": updated_at}
        try:
            self._req("POST", "user_flags", body=[row], prefer="resolution=merge-duplicates,return=minimal")
        except Exception:
            self._patch("user_flags", {"username": "eq." + username},
                        {"disabled": row["disabled"], "reason": row["reason"], "updated_at": updated_at})

    def list_disabled(self):
        rows = self._select("user_flags", {"disabled": "eq.1", "select": "username"})
        return [str(r.get("username") or "") for r in rows if r.get("username")]

    def set_must_change(self, username, flag):
        self._patch("users", {"username": "eq." + username}, {"must_change_password": 1 if flag else 0})

    def audit(self, actor, action, target, ip, detail):
        try:
            self._insert("audit_log", {"ts": now_iso(), "actor": actor or "", "action": action,
                                       "target": target or "", "ip": ip or "", "detail": detail or ""})
        except Exception:
            # 审计写失败不能影响主流程（表未建时尤其如此）
            traceback.print_exc()

    def list_audit(self, limit=50, action=""):
        params = {"select": "*", "order": "id.desc", "limit": str(int(limit))}
        if action:
            params["action"] = "eq." + action
        return self._select("audit_log", params)

    def create_session(self, kind, username, thash, expires_at, created_at):
        self._insert("sessions", {"token_hash": thash, "kind": kind, "username": username,
                                  "expires_at": int(expires_at), "created_at": created_at})

    def get_session(self, kind, thash):
        rows = self._select_fresh("sessions", {"token_hash": "eq." + thash, "kind": "eq." + kind, "limit": "1"})
        return rows[0] if rows else None

    def delete_session(self, thash):
        self._delete("sessions", {"token_hash": "eq." + thash})

    def delete_expired_sessions(self, now_ts):
        self._delete("sessions", {"expires_at": "lte.%d" % int(now_ts)})

    def delete_user_other_sessions(self, username, keep_hash, kind="user"):
        self._delete("sessions", {"kind": "eq." + kind, "username": "eq." + username, "token_hash": "neq." + keep_hash})

    def list_sessions(self, kind, username, now_ts):
        return self._select("sessions", {"kind": "eq." + kind, "username": "eq." + username,
                                         "expires_at": "gt.%d" % int(now_ts)})

    def list_sessions_all(self, kind, now_ts):
        return self._select_all("sessions", {"select": "username", "kind": "eq." + kind,
                                             "expires_at": "gt.%d" % int(now_ts)})

    def delete_user_sessions(self, kind, username):
        self._delete("sessions", {"kind": "eq." + kind, "username": "eq." + username})

    def get_state(self, owner_id):
        rows = self._select("quiz_state", {"owner_id": "eq." + owner_id, "limit": "1"})
        return rows[0] if rows else None

    def list_states(self):
        return self._select_all("quiz_state")

    def save_state(self, owner_id, owner_name, state_text, base_rev, updated_at):
        """调用数据库函数 save_quiz_state 做原子条件更新（不依赖可能滞后的 REST 读）。"""
        res = self._req("POST", "rpc/save_quiz_state", body={
            "p_owner_id": owner_id, "p_owner_name": owner_name, "p_state": state_text,
            "p_base_rev": max(0, int(base_rev or 0)), "p_updated_at": updated_at,
        })
        row = None
        if isinstance(res, list) and res:
            row = res[0]
        elif isinstance(res, dict):
            row = res
        if not isinstance(row, dict) or "ok" not in row:
            raise RuntimeError("Supabase RPC save_quiz_state 返回异常")
        out = {"ok": bool(row.get("ok")), "rev": int(row.get("rev") or 0)}
        if not out["ok"]:
            out["state"] = row.get("state")
            out["updated_at"] = row.get("updated_at")
        return out


def make_store(args):
    mode = (os.environ.get("ZYWKX_STORE") or "").strip().lower()
    s_url = (os.environ.get("SUPABASE_URL") or "").strip()
    s_key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    if mode == "supabase" or (mode != "sqlite" and s_url and s_key):
        if not s_url or not s_key:
            raise SystemExit("使用 Supabase 需要同时提供 SUPABASE_URL 与 SUPABASE_SERVICE_ROLE_KEY")
        return SupabaseStore(s_url, s_key)
    return SQLiteStore(os.path.abspath(args.db))


# ---------------- 统计 ----------------
def _num(v):
    try:
        return float(v or 0)
    except Exception:
        return 0


def bank_totals_from_state(state):
    out = {}
    wrongs = []
    if not isinstance(state, dict):
        return out, wrongs
    banks = state.get("banks")
    if not isinstance(banks, dict) or not banks:
        banks = {"waike": state}
    for key, bs in banks.items():
        if not isinstance(bs, dict):
            continue
        bank = str(key).split("@", 1)[0]
        if not bank:
            continue
        totals = bs.get("totals") if isinstance(bs.get("totals"), dict) else {}
        stats = bs.get("stats") if isinstance(bs.get("stats"), dict) else {}
        used = bs.get("used") if isinstance(bs.get("used"), list) else []
        mistakes = bs.get("mistakes") if isinstance(bs.get("mistakes"), dict) else {}

        def pn(obj, k, fallback):
            v = obj.get(k)
            return int(_num(v)) if v not in (None, "") else int(fallback)

        b = out.setdefault(bank, {"practiced": 0, "answered": 0, "correct": 0, "passed": 0, "wrong": 0})
        b["practiced"] += pn(totals, "practiced", len(used))
        b["answered"] += pn(totals, "answered", _num(stats.get("answered")))
        b["correct"] += pn(totals, "correct", _num(stats.get("correct")))
        b["passed"] += pn(totals, "passed", _num(stats.get("passed")))
        b["wrong"] += len(mistakes)
        for qid in mistakes.keys():
            try:
                wrongs.append((bank, int(qid)))
            except Exception:
                pass
    return out, wrongs


def compute_admin_stats(users_rows, state_rows):
    display_map = {r["username"]: (r.get("display_name") or r["username"]) for r in users_rows}
    users, top_wrong, bank_stats, daily_map = [], {}, {}, {}
    now = datetime.now(timezone.utc)
    today = datetime.now(TZ).date()
    active7 = active_today = 0
    for r in state_rows:
        try:
            state = json.loads(r.get("state") or "{}")
        except Exception:
            state = {}
        bt, wrongs = bank_totals_from_state(state)
        practiced = sum(v["practiced"] for v in bt.values())
        answered = sum(v["answered"] for v in bt.values())
        correct = sum(v["correct"] for v in bt.values())
        passed = sum(v["passed"] for v in bt.values())
        wrong = sum(v["wrong"] for v in bt.values())
        username = r["owner_id"]
        display = display_map.get(username) or ""
        sn = state.get("nickname").strip() if isinstance(state, dict) and isinstance(state.get("nickname"), str) else ""
        name = display or sn or r.get("owner_name") or username
        for bank, v in bt.items():
            b = bank_stats.setdefault(bank, {"bank": bank, "users": 0, "practiced": 0, "answered": 0,
                                             "correct": 0, "passed": 0, "wrong": 0})
            b["users"] += 1
            for k in ("practiced", "answered", "correct", "passed", "wrong"):
                b[k] += v[k]
        for bank, qid in wrongs:
            top_wrong.setdefault((bank, qid), set()).add(username)
        users.append({"name": name, "uid": username, "practiced": practiced, "answered": answered,
                      "correct": correct, "passed": passed, "wrong_cnt": wrong,
                      "updated_at": r.get("updated_at"),
                      "by_bank": {bk: {"p": v["practiced"], "a": v["answered"], "c": v["correct"], "w": v["wrong"]}
                                  for bk, v in bt.items()}})
        dt = parse_iso(r.get("updated_at"))
        if dt:
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            if (now - dt).total_seconds() <= 7 * 86400:
                active7 += 1
            ld = dt.astimezone(TZ).date()
            if ld == today:
                active_today += 1
            if 0 <= (today - ld).days < 30:
                daily_map[ld.isoformat()] = daily_map.get(ld.isoformat(), 0) + 1
    users.sort(key=lambda u: (-u["practiced"], u["uid"]))
    top_list = sorted(({"bank": k[0], "qid": k[1], "n": len(v)} for k, v in top_wrong.items()),
                      key=lambda x: (-x["n"], x["bank"], x["qid"]))[:12]
    bs_list = sorted(bank_stats.values(), key=lambda b: (-b["practiced"], b["bank"]))
    return {
        "generatedAt": now_iso(),
        "kpi": {"users": len(state_rows), "practiced": sum(u["practiced"] for u in users),
                "answered": sum(u["answered"] for u in users), "correct": sum(u["correct"] for u in users),
                "passed": sum(u["passed"] for u in users), "wrong": sum(u["wrong_cnt"] for u in users),
                "active7": active7, "active_today": active_today},
        "daily": [{"d": d, "n": n} for d, n in sorted(daily_map.items())],
        "topWrong": top_list,
        "bankStats": bs_list,
        "users": users[:200],
    }


def list_admin_users(users_rows, state_rows, disabled=None):
    state_map = {r["owner_id"]: r for r in state_rows}
    disabled = disabled or set()
    out = []
    for r in users_rows:
        q = state_map.get(r["username"])
        practiced = answered = 0
        if q and q.get("state"):
            try:
                bt, _ = bank_totals_from_state(json.loads(q["state"]))
                practiced = sum(v["practiced"] for v in bt.values())
                answered = sum(v["answered"] for v in bt.values())
            except Exception:
                pass
        out.append({"username": r["username"], "name": r.get("display_name") or "",
                    "mustChangePassword": bool(int(r.get("must_change_password") or 0)),
                    "disabled": r["username"] in disabled,
                    "created_at": r.get("created_at"), "last_login_at": r.get("last_login_at"),
                    "has_state": bool(q and q.get("state")), "practiced": practiced, "answered": answered,
                    "updated_at": q.get("updated_at") if q else None})
    out.sort(key=lambda x: (str(x.get("created_at") or ""), x["username"]), reverse=True)
    return out


def search_users(rows, q):
    """后台账号列表搜索：账号 / 姓名 模糊匹配（忽略大小写）。"""
    q = (q or "").strip().lower()
    if not q:
        return rows
    return [u for u in rows
            if q in str(u.get("username") or "").lower() or q in str(u.get("name") or "").lower()]


def count_sessions(store, kind, username, now_ts):
    """在有效会话里数某个账号还剩几条（用于后台显示/清理）。"""
    try:
        return len(store.list_sessions(kind, username, int(now_ts)))
    except Exception:
        traceback.print_exc()
        return 0


# ---------------- HTTP ----------------
class AppHandler(SimpleHTTPRequestHandler):
    server_version = "zywkx-selfhost/1.1"

    def __init__(self, request, client_address, server):
        super().__init__(request, client_address, server, directory=server.site_dir)

    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "same-origin")
        super().end_headers()

    def list_directory(self, path):
        self.send_error(403, "Directory listing disabled")
        return None

    def cookie_token(self, name):
        try:
            c = SimpleCookie()
            c.load(self.headers.get("Cookie") or "")
            return c[name].value if name in c else ""
        except Exception:
            return ""

    def set_cookie(self, name, value, max_age):
        parts = [name + "=" + value, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=%d" % max_age]
        if getattr(self.server, "cookie_secure", False):
            parts.append("Secure")
        self._extra_cookies = getattr(self, "_extra_cookies", [])
        self._extra_cookies.append("; ".join(parts))

    def clear_cookie(self, name):
        self.set_cookie(name, "", 0)

    def send_json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for c in getattr(self, "_extra_cookies", []):
            self.send_header("Set-Cookie", c)
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except Exception:
            n = 0
        if n <= 0:
            return {}
        if n > MAX_BODY:
            raise ApiError(413, "请求内容过大")
        try:
            obj = json.loads(self.rfile.read(n).decode("utf-8"))
        except Exception:
            raise ApiError(400, "请求格式不正确")
        if not isinstance(obj, dict):
            raise ApiError(400, "请求格式不正确")
        return obj

    @property
    def store(self):
        return self.server.store

    def create_session(self, kind, username):
        token = secrets.token_urlsafe(32)
        self.store.create_session(kind, username, token_hash(token), int(time.time()) + SESSION_SECONDS, now_iso())
        return token

    def session_username(self, kind, cookie_name):
        tok = self.cookie_token(cookie_name)
        if not tok:
            return None
        s = self.store.get_session(kind, token_hash(tok))
        if not s or int(s.get("expires_at") or 0) <= int(time.time()):
            return None
        return s["username"]

    def require_user(self):
        u = self.session_username("user", COOKIE_USER)
        if not u:
            raise ApiError(401, "请先登录")
        row = self.store.find_user(u, fresh=True)
        if not row:
            raise ApiError(401, "账号不存在")
        if u in disabled_usernames(self.store):
            raise ApiError(403, "账号已停用，请联系管理员")
        return row

    def require_admin(self):
        a = self.session_username("admin", COOKIE_ADMIN)
        if not a:
            raise ApiError(401, "管理员未登录")
        row = self.store.find_admin(a)
        if not row:
            raise ApiError(401, "管理员不存在")
        return row

    def _serve_static(self, method):
        path = urlparse(self.path).path
        if path == "/admin":
            self.send_response(302)
            self.send_header("Location", "/admin.html")
            self.end_headers()
            return
        if method == "GET":
            try:
                return super().do_GET()
            except Exception:
                self.send_error(500)
        elif method == "HEAD":
            try:
                return super().do_HEAD()
            except Exception:
                self.send_error(500)
        else:
            self.send_error(405)

    def do_GET(self):
        p = urlparse(self.path).path
        self.handle_api("GET", p) if p.startswith("/api/") else self._serve_static("GET")

    def do_HEAD(self):
        p = urlparse(self.path).path
        self.send_error(405) if p.startswith("/api/") else self._serve_static("HEAD")

    def do_POST(self):
        p = urlparse(self.path).path
        self.handle_api("POST", p) if p.startswith("/api/") else self.send_error(404)

    def do_PUT(self):
        p = urlparse(self.path).path
        self.handle_api("PUT", p) if p.startswith("/api/") else self.send_error(404)

    def do_DELETE(self):
        p = urlparse(self.path).path
        self.handle_api("DELETE", p) if p.startswith("/api/") else self.send_error(404)

    def handle_api(self, method, path):
        self._extra_cookies = []
        try:
            if method in ("POST", "PUT", "DELETE"):
                self._check_origin()
            result = self.route(method, path)
            if result is not None:
                self.send_json(result)
        except ApiError as e:
            self.send_json({"ok": False, "error": e.message, "message": e.message}, e.status)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            traceback.print_exc()
            self.send_json({"ok": False, "error": "服务器内部错误", "message": "服务器内部错误"}, 500)

    def _check_origin(self):
        origin = (self.headers.get("Origin") or "").strip()
        if not origin:
            return
        host = (self.headers.get("X-Forwarded-Host") or self.headers.get("Host") or "").strip().split(",")[0].strip().lower()
        try:
            o_host = (urlparse(origin).netloc or "").lower()
        except Exception:
            o_host = ""
        if not o_host or (host and o_host != host):
            raise ApiError(403, "跨站请求被拒绝")

    def client_ip(self):
        if getattr(self.server, "trust_proxy", False):
            xff = (self.headers.get("X-Forwarded-For") or "").strip()
            if xff:
                return xff.split(",")[0].strip()[:64]
            xri = (self.headers.get("X-Real-IP") or "").strip()
            if xri:
                return xri[:64]
        return self.client_address[0] if self.client_address else ""

    def route(self, method, path):
        store = self.store
        query = urllib.parse.parse_qs(urlparse(self.path).query)
        if method == "GET" and path == "/api/health":
            return {"ok": True, "time": now_iso(), "store": store.name}

        # ---- AI 增强解析（服务端代理，隐藏密钥并按账号限额） ----
        if method == "GET" and path == "/api/ai/status":
            cfg = ai_proxy_config()
            if not cfg["enabled"]:
                return {"ok": True, "enabled": False, "dailyLimit": cfg["daily_limit"], "used": 0, "left": 0}
            user = self.require_user()
            info = ai_usage_info(user["username"], cfg["daily_limit"])
            return {"ok": True, "enabled": True, "dailyLimit": info["dailyLimit"],
                    "used": info["used"], "left": info["left"]}

        if method == "POST" and path == "/api/ai/explain":
            user = self.require_user()
            cfg = ai_proxy_config()
            if not cfg["enabled"]:
                raise ApiError(503, "公共 AI 通道未配置，请在「我的」填写自己的 API")
            body = self.read_json()
            prompt = str(body.get("prompt") or "").strip()
            if not prompt or len(prompt) > 4000:
                raise ApiError(400, "请求内容不正确")
            allowed, _used = ai_usage_consume(user["username"], cfg["daily_limit"])
            if not allowed:
                raise ApiError(429, "今日 AI 解析体验额度已用完")
            day = datetime.now(TZ).date().isoformat()
            payload = json.dumps({
                "model": cfg["model"],
                "stream": True,
                "temperature": 0.3,
                "messages": [
                    {"role": "system", "content": "你是临床医学考试辅导老师，回答准确、简洁、只说中文。"},
                    {"role": "user", "content": prompt},
                ],
            }, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            req = urllib.request.Request(
                cfg["endpoint"] + "/chat/completions",
                data=payload,
                headers={
                    "Content-Type": "application/json",
                    "Authorization": "Bearer " + cfg["key"],
                    "Accept": "text/event-stream",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=60) as upstream:
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("X-Accel-Buffering", "no")
                    self.end_headers()
                    got_data = False
                    while True:
                        chunk = upstream.read(1024)
                        if not chunk:
                            break
                        got_data = True
                        self.wfile.write(chunk)
                        self.wfile.flush()
                    if not got_data:
                        ai_usage_refund(user["username"], day)
                return None
            except (BrokenPipeError, ConnectionResetError):
                return None
            except Exception:
                ai_usage_refund(user["username"], day)
                raise ApiError(502, "AI 服务暂时不可用，请稍后重试")

        # ---- 用户认证 ----
        # 注意：Meoo 网关会拦截所有 /api/auth* 路径（返回 500），故用户认证接口放在 /api/user/* 下。
        if method == "POST" and path == "/api/user/login":
            body = self.read_json()
            username = clean_username(body.get("username"))
            password = str(body.get("password") or "")
            if not username or not password:
                raise ApiError(400, "请输入账号和密码")
            key = _login_key(self.client_ip(), "u:" + username)
            left = login_locked_for(key)
            if left:
                raise ApiError(429, "尝试次数过多，请 %d 分钟后再试" % max(1, left // 60))
            row = store.find_user(username)
            if not row or not verify_password(password, row.get("password_hash") or ""):
                login_fail(key)
                raise ApiError(401, "账号或密码不正确")
            if username in disabled_usernames(store):
                raise ApiError(403, "账号已停用，请联系管理员")
            login_clear(key)
            store.update_user_login(username, now_iso())
            store.delete_expired_sessions(int(time.time()))
            token = self.create_session("user", username)
            self.set_cookie(COOKIE_USER, token, SESSION_SECONDS)
            return {"ok": True, "user": user_public(row)}

        if method == "GET" and path == "/api/user/me":
            return {"ok": True, "user": user_public(self.require_user())}

        if method == "POST" and path == "/api/user/logout":
            tok = self.cookie_token(COOKIE_USER)
            if tok:
                store.delete_session(token_hash(tok))
            self.clear_cookie(COOKIE_USER)
            return {"ok": True}

        if method == "POST" and path == "/api/user/change-password":
            row = self.require_user()
            body = self.read_json()
            oldp = str(body.get("oldPassword") or "")
            newp = clean_password(body.get("newPassword"))
            if not newp:
                raise ApiError(400, "新密码至少 6 位")
            if not verify_password(oldp, row.get("password_hash") or ""):
                raise ApiError(400, "当前密码不正确")
            if oldp == newp:
                raise ApiError(400, "新密码不能与当前密码相同")
            updated = store.update_user_password(row["username"], hash_password(newp))
            store.delete_user_other_sessions(row["username"], token_hash(self.cookie_token(COOKIE_USER)))
            return {"ok": True, "user": user_public(updated or store.find_user(row["username"]))}

        # ---- 进度同步 ----
        if method == "GET" and path == "/api/state":
            row = self.require_user()
            q = store.get_state(row["username"])
            if not q:
                return {"ok": True, "state": None, "rev": 0, "updated_at": None}
            try:
                state = json.loads(q.get("state") or "null")
            except Exception:
                state = None
            rev = int(q.get("rev") or 0)
            if isinstance(state, dict):
                state["rev"] = rev  # 以数据库版本号为准
            return {"ok": True, "state": state, "rev": rev, "updated_at": q.get("updated_at")}

        if method == "PUT" and path == "/api/state":
            row = self.require_user()
            body = self.read_json()
            state = body.get("state")
            if not isinstance(state, dict):
                raise ApiError(400, "进度数据格式不正确")
            # baseRev：客户端本地所基于的云端版本号（首次上传为 0）。
            # 服务器原子地校验 baseRev 并把版本号 +1，避免依赖存在复制延迟的读取。
            raw_base = body.get("baseRev")
            if raw_base is None:
                raw_base = state.get("rev")
            try:
                base_rev = max(0, int(raw_base or 0))
            except Exception:
                base_rev = 0
            owner_name = str(body.get("owner_name") or "")[:40]
            ts = now_iso()
            state["rev"] = base_rev + 1
            text = json.dumps(state, ensure_ascii=False, separators=(",", ":"))
            res = store.save_state(row["username"], owner_name, text, base_rev, ts)
            if not res.get("ok"):
                cur_rev = int(res.get("rev") or 0)
                try:
                    cur_state = json.loads(res.get("state") or "null")
                except Exception:
                    cur_state = None
                if isinstance(cur_state, dict):
                    cur_state["rev"] = cur_rev
                self.send_json({"ok": False, "error": "conflict", "message": "云端有更新",
                                "state": cur_state, "rev": cur_rev}, 409)
                return None
            return {"ok": True, "rev": int(res.get("rev") or (base_rev + 1)), "updated_at": ts}

        # ---- 管理员认证 ----
        if method == "POST" and path == "/api/admin/login":
            body = self.read_json()
            username = str(body.get("username") or "").strip()
            password = str(body.get("password") or "")
            if not username or not password:
                raise ApiError(400, "请输入账号和密码")
            key = _login_key(self.client_ip(), "a:" + username)
            left = login_locked_for(key)
            if left:
                raise ApiError(429, "失败次数过多，已锁定 %d 分钟" % max(1, left // 60))
            row = store.find_admin(username)
            if not row or not verify_password(password, row.get("password_hash") or ""):
                login_fail(key)
                store.audit(username or "-", "admin.login.fail", "", mask_ip(self.client_ip()), "密码错误或账号不存在")
                raise ApiError(401, "管理员账号或密码不正确")
            login_clear(key)
            store.delete_expired_sessions(int(time.time()))
            token = self.create_session("admin", username)
            self.set_cookie(COOKIE_ADMIN, token, SESSION_SECONDS)
            store.audit(username, "admin.login", "", mask_ip(self.client_ip()), "")
            return {"ok": True, "admin": {"username": row["username"]},
                    "mustChangePassword": admin_must_change(store, username)}

        if method == "GET" and path == "/api/admin/me":
            a = self.require_admin()["username"]
            return {"ok": True, "admin": {"username": a}, "mustChangePassword": admin_must_change(store, a)}

        if method == "POST" and path == "/api/admin/logout":
            tok = self.cookie_token(COOKIE_ADMIN)
            if tok:
                store.delete_session(token_hash(tok))
            self.clear_cookie(COOKIE_ADMIN)
            return {"ok": True}

        if method == "POST" and path == "/api/admin/change-password":
            row = self.require_admin()
            body = self.read_json()
            oldp = str(body.get("oldPassword") or "")
            newp = clean_password(body.get("newPassword"))
            if not newp or len(newp) < 8:
                raise ApiError(400, "新密码至少 8 位")
            if not verify_password(oldp, row.get("password_hash") or ""):
                raise ApiError(400, "当前密码不正确")
            if oldp == newp:
                raise ApiError(400, "新密码不能与当前密码相同")
            store.update_admin_password(row["username"], hash_password(newp))
            # 改密后撤销该管理员的其他会话，避免旧会话继续可用
            store.delete_user_other_sessions(row["username"], token_hash(self.cookie_token(COOKIE_ADMIN)), "admin")
            store.audit(row["username"], "admin.password.change", row["username"], mask_ip(self.client_ip()), "已撤销其他会话")
            return {"ok": True, "revokedOthers": True}

        # ---- 管理员：统计与账号管理 ----
        if method == "GET" and path == "/api/admin/stats":
            self.require_admin()
            # 统计要全量扫一遍用户状态，加短暂缓存，避免每次刷新都重算
            now = time.time()
            with _CACHE_MUTEX:
                cached = _STATS_CACHE.get("data")
                if cached and now - float(_STATS_CACHE.get("at") or 0) <= STATS_TTL:
                    return cached
            data = compute_admin_stats(store.list_users(), store.list_states())
            with _CACHE_MUTEX:
                _STATS_CACHE["at"] = now
                _STATS_CACHE["data"] = data
            return data

        if method == "GET" and path == "/api/admin/users":
            self.require_admin()
            users = list_admin_users(store.list_users(), store.list_states(),
                                     disabled_usernames(store))
            users = search_users(users, (query.get("q") or [""])[0])
            total = len(users)
            try:
                page = max(1, int((query.get("page") or ["1"])[0]))
            except Exception:
                page = 1
            try:
                size = min(200, max(10, int((query.get("size") or ["50"])[0])))
            except Exception:
                size = 50
            page_users = users[(page - 1) * size: page * size]
            now_ts = int(time.time())
            sess_counts = {}
            try:
                for sr in store.list_sessions_all("user", now_ts):
                    uname = sr.get("username") or ""
                    if uname:
                        sess_counts[uname] = sess_counts.get(uname, 0) + 1
            except Exception:
                traceback.print_exc()
            for u in page_users:
                u["sessions"] = sess_counts.get(u["username"], 0)
            return {"ok": True, "total": total, "page": page, "size": size,
                    "users": page_users}

        if method == "GET" and path == "/api/admin/audit":
            self.require_admin()
            try:
                limit = min(200, max(1, int((query.get("limit") or ["50"])[0])))
            except Exception:
                limit = 50
            action = (query.get("action") or [""])[0]
            rows = store.list_audit(limit, action)
            items = [{"ts": r.get("ts"), "actor": r.get("actor") or "", "action": r.get("action") or "",
                      "target": r.get("target") or "", "ip": r.get("ip") or "",
                      "detail": r.get("detail") or ""} for r in rows]
            return {"ok": True, "items": items}

        if method == "POST" and path == "/api/admin/users":
            caller = self.require_admin()["username"]
            body = self.read_json()
            username = clean_username(body.get("username"))
            password = clean_password(body.get("password"))
            display = clean_display_name(body.get("displayName") or body.get("name") or "")
            if not username:
                raise ApiError(400, "账号需为 2–32 个字符，且不能包含空格或逗号")
            if not password:
                raise ApiError(400, "初始密码至少 6 位")
            if store.find_user(username):
                raise ApiError(409, "账号已存在")
            store.create_user(username, display, hash_password(password), now_iso())
            store.audit(caller, "user.create", username, mask_ip(self.client_ip()), display or "")
            invalidate_stats_cache()
            return {"ok": True, "user": {"username": username, "name": display or username, "mustChangePassword": True}}

        if method == "POST" and path == "/api/admin/users/import":
            caller = self.require_admin()["username"]
            body = self.read_json()
            items = []
            if isinstance(body.get("users"), list):
                for it in body["users"]:
                    if isinstance(it, dict):
                        items.append((it.get("username"), it.get("password"), it.get("displayName") or it.get("name") or ""))
            else:
                text = str(body.get("text") or "")
                if len(text) > 200000:
                    raise ApiError(400, "导入内容过大")
                for raw in text.splitlines():
                    line = raw.strip()
                    if not line or line.startswith("#"):
                        continue
                    parts = re.split(r"[,，\t]+", line)
                    if len(parts) < 2:
                        parts = line.split()
                    if len(parts) < 2:
                        items.append((line, "", ""))
                        continue
                    if parts[0].strip() in ("账号", "用户名", "username") and parts[1].strip() in ("密码", "初始密码", "password", "pass"):
                        continue
                    items.append((parts[0], parts[1], parts[2] if len(parts) > 2 else ""))
            if len(items) > 5000:
                raise ApiError(400, "单次最多导入 5000 个账号")
            # 先全量校验（账号格式 / 密码长度 / 重复 / 已存在），一行都不写，避免失败时只写了一半
            ready, skipped, invalid = prepare_items(items, store)
            if not ready:
                self.send_json({"ok": False, "committed": False, "added": [], "skipped": skipped, "invalid": invalid,
                                "summary": {"added": 0, "skipped": len(skipped), "invalid": len(invalid)},
                                "message": "没有可导入的有效行，未写入任何账号"}, 400)
                return None
            created_at = now_iso()
            rows = [{"username": r["username"], "name": r["name"],
                     "password_hash": hash_password(r["password"])} for r in ready]
            try:
                written = store.create_users_bulk(rows, created_at)
            except Exception as e:
                store.audit(caller, "user.import.fail", "", mask_ip(self.client_ip()),
                            "候选 %d 个，写入失败：%s" % (len(rows), str(e)[:120]))
                raise ApiError(500, "导入失败，未写入任何账号：%s" % str(e)[:120])
            added = [{"username": r["username"], "name": r["name"] or r["username"]} for r in ready[:written]]
            partial = written < len(ready)
            store.audit(caller, "user.import", "", mask_ip(self.client_ip()),
                        "新增 %d，跳过 %d，失败 %d" % (written, len(skipped), len(invalid)))
            invalidate_stats_cache()
            out = {"ok": True, "committed": True, "added": added, "skipped": skipped, "invalid": invalid,
                   "summary": {"added": written, "skipped": len(skipped), "invalid": len(invalid)}}
            if partial:
                out["message"] = "已写入 %d 个，剩余 %d 个写入失败，请检查后重试" % (written, len(ready) - written)
            return out

        # ---- 管理员：单账号操作 ----
        if method == "POST" and re.match(r"^/api/admin/users/[^/]+/(disable|enable|reset-password|revoke-sessions)$", path):
            caller = self.require_admin()["username"]
            target = urllib.parse.unquote(path.split("/")[4])
            op = path.rsplit("/", 1)[1]
            target = clean_username(target)
            if not target:
                raise ApiError(400, "账号不正确")
            if not store.find_user(target):
                raise ApiError(404, "账号不存在")
            ip = mask_ip(self.client_ip())
            if op in ("disable", "enable"):
                disabled = (op == "disable")
                body = self.read_json() if disabled else {}
                reason = str(body.get("reason") or "")[:60]
                store.set_user_disabled(target, disabled, reason, now_iso())
                invalidate_disabled_cache()
                invalidate_stats_cache()
                if disabled:
                    store.delete_user_sessions("user", target)
                store.audit(caller, "user.%s" % op, target, ip, reason)
                return {"ok": True, "username": target, "disabled": disabled}
            if op == "reset-password":
                return self._admin_reset_password(store, caller, target, ip)
            # revoke-sessions：把该账号所有会话踢下线，需要重新登录
            store.delete_user_sessions("user", target)
            store.audit(caller, "user.sessions.revoke", target, ip, "")
            return {"ok": True, "username": target, "revoked": True}

        raise ApiError(404, "接口不存在")

    def _admin_reset_password(self, store, caller, target, ip):
        """管理员给用户重置密码：新密码可指定（≥6 位）或自动生成，用户下次登录须改密。"""
        body = self.read_json()
        pw = str(body.get("password") or "").strip()
        generated = False
        if pw:
            pw = clean_password(pw)
            if not pw:
                raise ApiError(400, "新密码至少 6 位")
        else:
            pw = secrets.token_urlsafe(6)[:8]
            generated = True
        store.update_user_password(target, hash_password(pw))
        store.set_must_change(target, True)
        store.delete_user_sessions("user", target)
        store.audit(caller, "user.password.reset", target, ip, "自动生成" if generated else "指定新密码")
        return {"ok": True, "username": target, "password": pw, "generated": generated}


def main():
    ap = argparse.ArgumentParser(description="中医外科学抽题练习 · 自建后端（账号密码版）")
    ap.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8080")))
    ap.add_argument("--db", default=os.environ.get("ZYWKX_DB", os.path.join(BASE, "data", "app.db")))
    ap.add_argument("--site", default=os.environ.get("ZYWKX_SITE", os.path.join(BASE, "site")))
    args = ap.parse_args()
    site_dir = os.path.abspath(args.site)
    if not os.path.exists(os.path.join(site_dir, "index.html")):
        raise SystemExit("找不到站点文件：%s（请先运行 python app/build.py）" % os.path.join(site_dir, "index.html"))
    try:
        store = make_store(args)
        store.init()
    except Exception as e:
        raise SystemExit("存储初始化失败：%s" % e)
    if store.count_admins() == 0:
        au = (os.environ.get("ZYWKX_ADMIN_USER") or "admin").strip()
        apw = (os.environ.get("ZYWKX_ADMIN_PASS") or "").strip()
        generated = False
        # 不再使用固定默认密码：未显式指定（或仍是 admin123 这类弱默认）就生成一次性随机密码
        if not apw or apw in ("admin123", "admin", "123456"):
            apw = secrets.token_urlsafe(9)[:12]
            generated = True
        store.create_admin(au, hash_password(apw), now_iso())
        store.audit(au, "admin.bootstrap", au, "-", "自动生成初始密码" if generated else "环境变量指定初始密码")
        banner = [
            "",
            "=" * 58,
            "  已创建管理员账号（只显示这一次，请立即保存并在后台改密）",
            "  账号：%s" % au,
            "  初始密码：%s" % apw,
            "  登录地址：/admin.html",
            "  如需自定义初始密码：设置环境变量 ZYWKX_ADMIN_USER / ZYWKX_ADMIN_PASS",
            "=" * 58,
            "",
        ]
        print("\n".join(banner), file=sys.stderr, flush=True)
    server = ThreadingHTTPServer((args.host, args.port), AppHandler)
    server.store = store
    server.site_dir = site_dir
    server.cookie_secure = os.environ.get("ZYWKX_COOKIE_SECURE") == "1"
    server.trust_proxy = os.environ.get("ZYWKX_TRUST_PROXY") == "1"
    detail = store.path if isinstance(store, SQLiteStore) else "Supabase PostgreSQL (REST)"
    print("自建服务已启动：http://%s:%d/  （存储：%s：%s）" % (args.host, args.port, store.name, detail), file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
