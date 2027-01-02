# -*- coding: utf-8 -*-
"""自建后端：不依赖 WorkBuddy SDK / 云服务。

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
import ipaddress
import json
import os
import random
import re
import secrets
import socket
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

# 沙箱/编辑器预览（mise run dev 注入 ZYWKX_PREVIEW=1）：Meoo 用跨域 iframe 加载预览页，
# 响应里任何 X-Frame-Options（包括 SAMEORIGIN）都会被浏览器拦成白屏，所以预览环境不写这个头。
# 生产部署不设该变量，照常发 DENY。
PREVIEW_MODE = os.environ.get("ZYWKX_PREVIEW", "").strip() == "1"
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
# 公共 AI 体验通道的按账号额度（进程内计数，重启清零；密钥只在这里读环境变量）
_AI_MUTEX = threading.Lock()
_AI_USAGE = {}   # {(day_key, username): count}
_AI_BONUS = {}   # {username: 剩余兑换次数}：ai_credits 表不可用时的进程内兜底
_AI_BONUS_CODES = {}   # {username: set(已兑码)}：兜底路径的去重记录
# ThreadingHTTPServer 是多线程的：进程内共享的限量表与缓存都要加锁，
# 否则并发请求下 dict 可能在遍历中被改写（RuntimeError: dictionary changed size）。
_LOGIN_MUTEX = threading.Lock()
_CACHE_MUTEX = threading.Lock()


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


# ---------------- 登录失败限速（数据库优先，进程内兜底） ----------------
_LOGIN_FAILS = {}
_SESSION_PRUNE_MUTEX = threading.Lock()
_LAST_SESSION_PRUNE = 0.0
SESSION_PRUNE_INTERVAL = 3600


def maybe_prune_sessions(store, force=False):
    """周期性清理过期 sessions（启动及节流请求触发），避免表无限增长。"""
    global _LAST_SESSION_PRUNE
    if store is None:
        return
    now = time.time()
    with _SESSION_PRUNE_MUTEX:
        if not force and _LAST_SESSION_PRUNE and (now - _LAST_SESSION_PRUNE) < SESSION_PRUNE_INTERVAL:
            return
        _LAST_SESSION_PRUNE = now
    try:
        store.delete_expired_sessions(int(now))
    except Exception:
        pass


def _login_key(ip, username):
    return "%s|%s" % (str(ip or "")[:64], str(username or "")[:32])


def login_locked_for(key, store=None):
    """返回剩余锁定秒数；0 表示未锁定。"""
    now = int(time.time())
    if store is not None:
        try:
            rec = store.get_login_fail(key)
            lock_until = int((rec or {}).get("lock_until") or 0)
            if lock_until > now:
                return lock_until - now
            if rec and lock_until:
                store.clear_login_fail(key)
            return 0
        except Exception:
            pass
    with _LOGIN_MUTEX:
        rec = _LOGIN_FAILS.get(key)
        if not rec or not rec.get("lock_until"):
            return 0
        left = int(rec["lock_until"] - time.time())
        if left <= 0:
            _LOGIN_FAILS.pop(key, None)
            return 0
        return left


def login_fail(key, store=None):
    now = int(time.time())
    if store is not None:
        try:
            store.record_login_fail(key, now, LOGIN_WINDOW, LOGIN_MAX_FAILS, LOGIN_LOCK)
            return
        except Exception:
            pass
    now_f = time.time()
    with _LOGIN_MUTEX:
        if len(_LOGIN_FAILS) > LOGIN_TRACK_MAX:
            for k in [k for k, v in _LOGIN_FAILS.items() if not v.get("lock_until") or v["lock_until"] <= now_f]:
                _LOGIN_FAILS.pop(k, None)
        rec = _LOGIN_FAILS.get(key)
        if not rec or now_f - rec.get("first", 0) > LOGIN_WINDOW:
            rec = {"count": 0, "first": now_f, "lock_until": 0}
        rec["count"] = int(rec.get("count") or 0) + 1
        if rec["count"] >= LOGIN_MAX_FAILS:
            rec["lock_until"] = now_f + LOGIN_LOCK
            rec["count"] = 0
            rec["first"] = now_f
        _LOGIN_FAILS[key] = rec


def login_clear(key, store=None):
    if store is not None:
        try:
            store.clear_login_fail(key)
        except Exception:
            pass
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
        if not force and now - float(_DISABLED_CACHE.get("at") or 0) <= DISABLED_TTL:
            return set(_DISABLED_CACHE["set"])
    try:
        fresh = set(store.list_disabled())
    except Exception:
        traceback.print_exc()
        fresh = None
    with _CACHE_MUTEX:
        if fresh is not None:
            _DISABLED_CACHE["set"] = fresh
            _DISABLED_CACHE["at"] = now
        return set(_DISABLED_CACHE["set"])


_STATS_CACHE = {"at": 0.0, "data": None}


def invalidate_stats_cache():
    with _CACHE_MUTEX:
        _STATS_CACHE["at"] = 0.0
        _STATS_CACHE["data"] = None


AI_SECRET_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "secrets", "ai.env")

# 公共通道的模型池：每次解析随机挑一个，并在解析结果里注明本次用的是哪个模型。
# 用 ZYWKX_AI_MODELS（逗号分隔）覆盖；只配了单个 ZYWKX_AI_MODEL 时池里就一个模型。
AI_MODELS_DEFAULT = (
    "moonshotai/kimi-k3.2-flash",
    "deepseek/deepseek-v4.1-flash-1214",
    "bytedance/doubao-seed-2-1-lite",
    "tencent/hy4.1-flash",
    "xiaomi/mimo-v2.6-flash",
    "z-ai/glm-5.3-flash",
    "qwen/qwen3.8-flash-next",
    "minimax/minimax-m3.1-flash",
    "minimax/minimax-m4",
)
# 随机到某个模型但它临时不可用（限流 / 模型下线 / 参数不被接受）时，换下一个再试，
# 免得学生点一下就看到失败。鉴权失败（401/403）不重试：换模型也救不回来。
AI_RETRY_CODES = (400, 404, 422, 429, 500, 502, 503, 504)


def _ai_file_settings():
    """读取部署目录里的 secrets/ai.env（KEY=VALUE，不进版本库）。

    环境变量优先，其次这个文件——这样密钥既不会进 git，也不会下发到浏览器。
    """
    out = {}
    try:
        with open(AI_SECRET_FILE, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                out[k.strip()] = v.strip().strip('"').strip("'")
    except Exception:
        return {}
    return out


def ai_proxy_config(public_switch=True, overrides=None):
    """公共 AI 体验通道配置：端点/密钥/模型只留服务端，绝不下发到前端。

    优先级：后台数据库覆盖项（overrides 非空字段）> 环境变量 > secrets/ai.env > 内置默认。
    cred_enabled = 端点/密钥/模型是否配齐；enabled = 配齐且后台开关未关闭。
    """
    overrides = overrides or {}
    file_cfg = _ai_file_settings()

    def conf(name, default=""):
        return (os.environ.get(name) or file_cfg.get(name) or default)

    endpoint = str(overrides.get("endpoint") or "").strip() or conf("ZYWKX_AI_ENDPOINT").strip()
    endpoint = endpoint.rstrip("/")
    key = str(overrides.get("key") or "").strip() or conf("ZYWKX_AI_KEY").strip()
    # 模型池：后台覆盖 > ZYWKX_AI_MODELS（逗号分隔）> 单个 ZYWKX_AI_MODEL > 内置池。
    ov_models = overrides.get("models")
    if isinstance(ov_models, list) and ov_models:
        models = [str(m).strip() for m in ov_models if str(m).strip()]
    else:
        raw_models = conf("ZYWKX_AI_MODELS").strip()
        single = conf("ZYWKX_AI_MODEL").strip()
        if raw_models:
            models = [m.strip() for m in raw_models.split(",") if m.strip()]
        elif single:
            models = [single]
        else:
            models = list(AI_MODELS_DEFAULT)
    models = list(dict.fromkeys(models))      # 去重但保序
    model = models[0] if models else ""
    try:
        daily_limit = max(1, min(1000, int(overrides.get("daily_limit") or conf("ZYWKX_AI_DAILY_LIMIT") or "10")))
    except Exception:
        daily_limit = 10
    temperature = None
    raw_temp = str(overrides.get("temperature") if overrides.get("temperature") is not None
                   else (conf("ZYWKX_AI_TEMPERATURE") or "")).strip()
    if raw_temp:
        try:
            temperature = max(0.0, min(2.0, float(raw_temp)))
        except Exception:
            temperature = None
    cred_enabled = bool(endpoint and key and models)
    return {"endpoint": endpoint, "key": key, "model": model, "models": models,
            "daily_limit": daily_limit, "temperature": temperature,
            "key_from_admin": bool(str(overrides.get("key") or "").strip()),
            "cred_enabled": cred_enabled, "public_switch": bool(public_switch),
            "enabled": cred_enabled and bool(public_switch)}


# 公共通道后台开关与参数覆盖：存 app_settings（开关 '1'/'0' 默认开启，配置为 JSON）。
# 学生端高频读 status / 解析时走 5 秒缓存，避免每次请求都打云数据库 REST；
# 管理员在后台修改时写库成功并立即刷新本进程缓存。
AI_PUBLIC_SWITCH_KEY = "ai_public_enabled"
AI_PUBLIC_CONFIG_KEY = "ai_public_overrides"
AI_PUBLIC_SWITCH_TTL = 5.0
_AI_SWITCH_CACHE = {"at": 0.0, "on": True, "persisted": True, "overrides": {}}


def ai_public_cache_snapshot():
    with _CACHE_MUTEX:
        return (_AI_SWITCH_CACHE["at"], bool(_AI_SWITCH_CACHE["on"]),
                bool(_AI_SWITCH_CACHE["persisted"]), dict(_AI_SWITCH_CACHE.get("overrides") or {}))


def ai_switch_cache_state(store, force=False):
    """读取并缓存 (开关, overrides, persisted)；网络读库放在锁外，更新缓存时加锁防竞态。"""
    now = time.time()
    with _CACHE_MUTEX:
        if not force and _AI_SWITCH_CACHE["at"] and now - _AI_SWITCH_CACHE["at"] < AI_PUBLIC_SWITCH_TTL:
            return (bool(_AI_SWITCH_CACHE["on"]), dict(_AI_SWITCH_CACHE.get("overrides") or {}),
                    bool(_AI_SWITCH_CACHE["persisted"]))
        prev_on = bool(_AI_SWITCH_CACHE["on"])
        prev_ov = dict(_AI_SWITCH_CACHE.get("overrides") or {})
    persisted = True
    val = None
    ov_raw = None
    try:
        val = store.get_setting(AI_PUBLIC_SWITCH_KEY)
        ov_raw = store.get_setting(AI_PUBLIC_CONFIG_KEY)
    except Exception:
        # 云库未执行 app_settings 迁移时退回默认开启（或本进程最近一次设定值）
        persisted = False
        traceback.print_exc()
    on = prev_on if val is None and not persisted else (True if val is None else str(val) == "1")
    overrides = {}
    if ov_raw:
        try:
            parsed = json.loads(ov_raw)
            if isinstance(parsed, dict):
                overrides = parsed
        except Exception:
            overrides = {}
    elif not persisted:
        overrides = prev_ov
    with _CACHE_MUTEX:
        # 读库期间若已被管理员写入或另一线程刷新过更新的缓存，不覆盖新值
        cur_at = _AI_SWITCH_CACHE["at"]
        if cur_at and cur_at >= now:
            return (bool(_AI_SWITCH_CACHE["on"]), dict(_AI_SWITCH_CACHE.get("overrides") or {}),
                    bool(_AI_SWITCH_CACHE["persisted"]))
        _AI_SWITCH_CACHE["at"] = now
        _AI_SWITCH_CACHE["on"] = on
        _AI_SWITCH_CACHE["persisted"] = persisted
        _AI_SWITCH_CACHE["overrides"] = dict(overrides)
    return on, dict(overrides), persisted


def ai_public_switch_on(store, force=False):
    return ai_switch_cache_state(store, force=force)[0]


def ai_public_config(store, force=False):
    on, ov, _ = ai_switch_cache_state(store, force=force)
    return ai_proxy_config(public_switch=on, overrides=ov)


def ai_channel_admin_payload(store, force=True):
    cfg = ai_public_config(store, force=force)
    _, _, persisted, ov = ai_public_cache_snapshot()
    return {
        "ok": True,
        "switchOn": bool(cfg["public_switch"]),
        "configured": bool(cfg["cred_enabled"]),
        "enabled": bool(cfg["enabled"]),
        "persisted": persisted,
        "endpoint": cfg["endpoint"],
        "endpointOverridden": bool(ov.get("endpoint")),
        "keyConfigured": bool(cfg["key"]),
        # 只回来源与是否已配，绝不回传 Key 本身或尾号
        "keySource": ("admin" if cfg.get("key_from_admin") else ("env" if cfg["key"] else "none")),
        "modelsText": ", ".join(cfg["models"]),
        "modelsOverridden": bool(ov.get("models")),
        "model": cfg["model"],
        "modelsCount": len(cfg["models"]),
        "dailyLimit": cfg["daily_limit"],
        "dailyLimitOverridden": bool(ov.get("daily_limit")),
        "temperature": cfg["temperature"],
    }


def parse_ai_channel_overrides(body, current):
    """校验并合并后台提交的配置项；返回新的 overrides dict（不修改 current）。"""
    out = dict(current or {})
    if body.get("reset"):
        return {}
    if "endpoint" in body:
        ep = str(body.get("endpoint") or "").strip().rstrip("/")
        if ep:
            out["endpoint"] = _validate_endpoint(ep)
        else:
            out.pop("endpoint", None)
    if body.get("clearKey"):
        out.pop("key", None)
    elif "key" in body and str(body.get("key") or "").strip():
        k = str(body.get("key") or "").strip()
        if len(k) > 400:
            raise ApiError(400, "Key 过长，请检查")
        out["key"] = k
    if "models" in body:
        raw = str(body.get("models") or "").replace("；", ",").replace(";", ",")
        ms = [m.strip() for m in raw.split(",") if m.strip()]
        if any(len(m) > 120 for m in ms) or len(ms) > 30:
            raise ApiError(400, "模型池最多 30 个模型，且单个模型名不超过 120 字符")
        if ms:
            out["models"] = list(dict.fromkeys(ms))
        else:
            out.pop("models", None)
    if "dailyLimit" in body and body.get("dailyLimit") not in (None, ""):
        try:
            dl = int(body.get("dailyLimit"))
        except Exception:
            raise ApiError(400, "每日免费次数需为 1–1000 的整数")
        if not (1 <= dl <= 1000):
            raise ApiError(400, "每日免费次数需在 1–1000 之间")
        out["daily_limit"] = dl
    if "temperature" in body:
        tv = body.get("temperature")
        if tv in (None, ""):
            out.pop("temperature", None)
        else:
            try:
                tf = float(tv)
            except Exception:
                raise ApiError(400, "温度需为 0–2 之间的数字")
            if not (0.0 <= tf <= 2.0):
                raise ApiError(400, "温度需在 0–2 之间")
            out["temperature"] = tf
    return out


AI_PUBLIC_MAX_ATTEMPTS = 4
AI_RELAY_TOTAL_BUDGET = 55.0


def ai_model_attempts(target, own):
    """返回本次要依次尝试的 [(模型, 温度), …]。

    公共通道：池里随机打乱（顺序随机，等于每次随机挑一个），失败换下一个；
    自备 API：只用用户指定的那一个模型，不替用户做主。
    第二轮去掉 temperature 再试一次——「温度不被该模型接受」是最常见的 400。
    """
    if own:
        queue = [target["model"]]
    else:
        queue = [m for m in (target.get("models") or [target["model"]]) if m]
        random.shuffle(queue)
        if not queue:
            queue = [target["model"]]
    temps = [target["temperature"]]
    if target["temperature"] is not None:
        temps.append(None)
    # 按模型交错重试：同一个模型先带温度试一次，400 了立刻去掉温度再试，
    # 而不是「所有模型都带温度失败一轮」才轮到无温度那轮。
    attempts = []
    for m in queue:
        for t in temps:
            attempts.append((m, t))
    # 公共通道限制最多 4 次尝试（外层另有总耗时预算与单次超时），避免 9 模型×2 温度
    # 最坏 18 次 × 60s 长时间占满 ThreadingHTTPServer 工作线程。
    if not own and len(attempts) > AI_PUBLIC_MAX_ATTEMPTS:
        print("[ai.relay] 候选尝试 %d 次截断为 %d 次" % (len(attempts), AI_PUBLIC_MAX_ATTEMPTS))
        attempts = attempts[:AI_PUBLIC_MAX_ATTEMPTS]
    return attempts


def _validate_endpoint(endpoint):
    """公共端点安全校验（后台公共通道配置与自备 API 中转共用）：

    限制 http(s) 协议与长度，并用 DNS（socket.getaddrinfo）解析域名后逐 IP 拒绝
    回环/内网/链路本地（含 169.254.169.254 云元数据）/保留/组播/未指定地址，
    防止域名指向内网 IP 绕过字面量检查。返回规范化后的端点字符串。
    """
    endpoint = str(endpoint or "").strip().rstrip("/")
    if len(endpoint) > 300 or not re.match(r"^https?://[^\s/]+(/[^\s]*)?$", endpoint):
        raise ApiError(400, "端点需以 http(s):// 开头且不含空格，例如 https://api.openai.com/v1")
    parsed = urlparse(endpoint)
    host = (parsed.hostname or "").lower()
    if not host:
        raise ApiError(400, "端点地址不正确")
    if host == "localhost" or host.endswith(".localhost") or host.endswith(".local") or host.endswith(".internal"):
        raise ApiError(400, "端点不允许指向本机或内网主机名")
    try:
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        infos = socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)
    except Exception:
        print("[ai.endpoint] 域名解析失败 host=%s" % host)
        raise ApiError(400, "端点域名无法解析，请检查地址")
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except Exception:
            continue
        # is_unspecified 覆盖 0.0.0.0 / ::；is_link_local 覆盖 169.254.169.254 云元数据。
        if (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved
                or ip.is_multicast or ip.is_unspecified):
            print("[ai.endpoint] 拒绝非公网地址 host=%s ip=%s" % (host, ip))
            raise ApiError(400, "端点不允许指向内网、本机或链路本地地址")
    return endpoint


def ai_own_target(endpoint, key, model, temperature=None):
    """校验「用户自备 API」并返回中转目标。

    只做转发不存储：Key 不落盘、不写日志。端点安全校验统一走 _validate_endpoint()。
    """
    endpoint = str(endpoint or "").strip().rstrip("/")
    key = str(key or "").strip()
    model = str(model or "").strip()
    if not endpoint or not key or not model:
        raise ApiError(400, "请在「我的 → 我的 AI API」填写完整的端点、Key 与模型名")
    if len(key) > 400 or len(model) > 120:
        raise ApiError(400, "API 配置过长，请检查是否填错")
    endpoint = _validate_endpoint(endpoint)
    temp_out = None
    if temperature not in (None, ""):
        try:
            temp_out = max(0.0, min(2.0, float(temperature)))
        except Exception:
            temp_out = None
    return {"endpoint": endpoint, "key": key, "model": model, "temperature": temp_out}


def ai_usage_info(username, daily_limit, store=None):
    day = datetime.now(TZ).date().isoformat()
    if store is not None:
        try:
            used = max(0, int(store.get_ai_daily_usage(day, username) or 0))
            return {"day": day, "used": used, "dailyLimit": daily_limit, "left": max(0, daily_limit - used)}
        except Exception:
            pass
    with _AI_MUTEX:
        # 清理非当日记录，防止内存无界增长
        stale = [k for k in _AI_USAGE.keys() if k[0] != day]
        for k in stale:
            _AI_USAGE.pop(k, None)
        used = int(_AI_USAGE.get((day, username)) or 0)
    return {"day": day, "used": used, "dailyLimit": daily_limit, "left": max(0, daily_limit - used)}


def ai_usage_refund(username, day, store=None):
    if store is not None:
        try:
            store.refund_ai_daily_usage(day, username)
            return
        except Exception:
            pass
    with _AI_MUTEX:
        key = (day, username)
        used = int(_AI_USAGE.get(key) or 0)
        if used > 0:
            _AI_USAGE[key] = used - 1


# ---- 兑换码额度（额外解析次数） ----
# 只能在服务端记账：前端 st.ai 存在浏览器存档与云端进度里，改它就能白拿次数，
# 公共通道花的是站点自己的上游额度，所以兑换与扣减都必须由服务端判定。
AI_REDEEM_CODES = {
    "happynewyear": {"credits": 2027, "label": "新年礼包"},
}


def ai_credits_cfg(code):
    return AI_REDEEM_CODES.get(str(code or "").strip().lower())


def ai_credits_balance(store, username):
    """剩余兑换次数。表不存在（云库没跑迁移）时退回进程内兜底，学生仍能兑换。"""
    try:
        row = store.get_ai_credits(username)
        return max(0, int((row or {}).get("balance") or 0))
    except ApiError:
        raise
    except Exception:
        with _AI_MUTEX:
            return max(0, int(_AI_BONUS.get(username) or 0))


def ai_credits_redeem(store, username, code):
    """兑换一次。返回 (ok, 剩余次数, 原因)：原因 "unknown" / "used" / "unavailable"。"""
    code = str(code or "").strip().lower()
    cfg = ai_credits_cfg(code)
    if not cfg:
        return False, 0, "unknown"
    try:
        row = store.get_ai_credits(username)
    except ApiError:
        raise
    except Exception:
        # 兜底：进程内去重，重启后已兑记录会丢，但至少不会当场重复加次数
        with _AI_MUTEX:
            done = _AI_BONUS_CODES.setdefault(username, set())
            if code in done:
                return False, max(0, int(_AI_BONUS.get(username) or 0)), "used"
            done.add(code)
            left = max(0, int(_AI_BONUS.get(username) or 0) + int(cfg["credits"]))
            _AI_BONUS[username] = left
            return True, left, ""
    done = str((row or {}).get("redeemed") or "")
    codes = [c for c in done.split(",") if c]
    if code in codes:
        return False, ai_credits_balance(store, username), "used"
    ok = store.redeem_ai_credits(username, int(cfg["credits"]), code, now_iso())
    if not ok:
        # 并发兑换同一码：CAS 失败就是别人刚兑过
        return False, ai_credits_balance(store, username), "used"
    return True, ai_credits_balance(store, username), ""


def ai_usage_consume(username, daily_limit, store=None):
    """扣一次解析机会：先扣当日免费额度，再扣兑换来的额外次数。

    返回 (类型, 剩余免费次数, 剩余兑换次数)：类型 "daily" / "bonus" / ""（都用完）。
    """
    day = datetime.now(TZ).date().isoformat()
    kind = ""
    used_after = 0
    if store is not None:
        try:
            ok_daily, used_after = store.consume_ai_daily_usage(day, username, daily_limit)
            if ok_daily:
                kind = "daily"
                return kind, max(0, daily_limit - used_after), ai_credits_balance(store, username)
            kind = "__db_exhausted__"
        except Exception:
            kind = ""
    if kind == "":
        with _AI_MUTEX:
            key = (day, username)
            used = int(_AI_USAGE.get(key) or 0)
            if used < daily_limit:
                _AI_USAGE[key] = used + 1
                kind = "daily"
                used_after = used + 1
        if kind == "daily":
            return kind, max(0, daily_limit - used_after), (ai_credits_balance(store, username) if store else 0)
    kind = "" 
    if store is None:
        return "", 0, 0
    if ai_credits_balance(store, username) <= 0:
        return "", 0, 0
    try:
        left = store.consume_ai_credit(username, now_iso())
    except ApiError:
        raise
    except Exception:
        with _AI_MUTEX:
            left = max(0, int(_AI_BONUS.get(username) or 0) - 1)
            _AI_BONUS[username] = left
    if left is None:
        return "", 0, 0
    return "bonus", 0, max(0, int(left))


def ai_usage_refund_kind(username, kind, store=None):
    """生成失败退额度：退回到原来那条通道（当日免费 / 兑换次数）。"""
    if kind == "bonus":
        if store is None:
            return
        try:
            store.refund_ai_credit(username, now_iso())
        except ApiError:
            raise
        except Exception:
            with _AI_MUTEX:
                _AI_BONUS[username] = max(0, int(_AI_BONUS.get(username) or 0) + 1)
        return
    if kind == "daily":
        ai_usage_refund(username, datetime.now(TZ).date().isoformat(), store=store)


# ---------------- AI 中转：不跟随重定向 ----------------
# urlopen 默认会跟 301/302/307：先给一个通过校验的公网地址，服务端 302 到
# http://127.0.0.1:PORT/ 或 169.254.169.254（云元数据）就绕过了前置的 IP 校验。
# 这里禁用重定向：只要上游回 3xx 就拒掉，避免「先给公网地址、再 302 到内网」绕过校验。
# 校验与实际连接之间仍有 DNS 重绑定窗口，但最主要的一条路已经堵住。
class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        print("[ai.relay] 上游重定向 code=%s -> %s，已拒绝" % (code, str(newurl)[:120]))
        raise ApiError(400, "AI 端点不允许重定向，请直接填写最终的 API 地址")


AI_OPENER = urllib.request.build_opener(_NoRedirect)


def _scrub(text):
    """上游错误体里可能回显 Bearer/Key 片段，写日志前先按常见形态抹掉。"""
    s = str(text or "")
    s = re.sub(r"(?i)(bearer\s+)[A-Za-z0-9._\-]{8,}", r"\1***", s)
    s = re.sub(r"\bsk-[A-Za-z0-9._\-]{8,}", "sk-***", s)
    s = re.sub(r"\b[A-Za-z0-9_\-]{32,}\b", "***", s)
    return s

# AI 自查质疑上报：服务端去重与限额。前端那条「同题每天一次」只存在 localStorage，
# 脚本刷接口可以无视，所以这里按 (账号, 题库, 题号, 当天) 去重 + 每人每日上限。
_DOUBT_MUTEX = threading.Lock()
_DOUBT_SEEN = {}                 # {(day, username, bank, qid): 1}
_DOUBT_COUNT = {}                # {(day, username): n}
_DOUBT_VERDICTS = {"bad": 1}
# 题库白名单：分库 id 形如「父库@分库名」，所以按 @ 前的前缀校验。
# 新增题库时（app/build.py 的 BANKS）要把 id 加进来，否则后台会拒收该库的质疑。
_DOUBT_BANKS = ("waike", "neike_xt", "neike_xt_a2", "waike_xt", "waike_xt_m", "waike_new", "waike_inc")


def ai_doubt_bank_ok(bank):
    return str(bank or "").split("@", 1)[0] in _DOUBT_BANKS


try:
    _DOUBT_DAILY = max(1, int(os.environ.get("ZYWKX_DOUBT_DAILY") or 60))
except Exception:
    _DOUBT_DAILY = 60


def ai_doubt_accept(username, bank, qid):
    """返回 (是否接受, 原因)。同一账号同题同天只记一条，每人每天最多 _DOUBT_DAILY 条。"""
    day = datetime.now(TZ).date().isoformat()
    with _DOUBT_MUTEX:
        stale = [k for k in _DOUBT_SEEN if k[0] != day]
        for k in stale:
            _DOUBT_SEEN.pop(k, None)
        for k in [k for k in _DOUBT_COUNT if k[0] != day]:
            _DOUBT_COUNT.pop(k, None)
        n = int(_DOUBT_COUNT.get((day, username)) or 0)
        if n >= max(1, _DOUBT_DAILY):
            return False, "今天反馈的次数太多了，明天再来吧"
        key = (day, username, bank, qid)
        if _DOUBT_SEEN.get(key):
            return True, "duplicate"      # 重复上报直接当成功，不写库、不计数
        _DOUBT_SEEN[key] = 1
        _DOUBT_COUNT[(day, username)] = n + 1
        return True, ""


def prepare_items(raw_items, store):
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
    """初始管理员密码（自动生成或环境变量指定）在首次改密前视为「待改密」。

    直接查「该管理员是否改过密码 / 是否 bootstrap 建出来的」，
    不依赖最近 N 条审计日志的窗口——日志一多、多管理员并存时会误判。
    """
    try:
        if store.has_audit("admin.password.change", actor=username):
            return False
        return store.has_audit("admin.bootstrap", target=username)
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
-- AI 自查质疑：学生在「题目有没有可能出错」里被判「可能有问题」时上报，
-- 后台按 (bank, qid) 聚合成「可疑题」。同一台设备同题只报一次由前端去重。
CREATE TABLE IF NOT EXISTS ai_doubts(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  bank TEXT NOT NULL DEFAULT '',
  qid TEXT NOT NULL,
  no TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  verdict TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_ai_doubts_ts ON ai_doubts(ts);
CREATE INDEX IF NOT EXISTS idx_ai_doubts_bank ON ai_doubts(bank, qid);
-- 兑换码换来的额外解析次数：余额 + 已兑码（逗号分隔，同码每账号只能兑一次）
CREATE TABLE IF NOT EXISTS ai_credits(
  username TEXT PRIMARY KEY,
  balance INTEGER NOT NULL DEFAULT 0,
  redeemed TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
-- 通用应用设置（目前用于公共 AI 解析通道开关 ai_public_enabled）
CREATE TABLE IF NOT EXISTS app_settings(
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS login_fails(
  key_id TEXT PRIMARY KEY,
  fail_count INTEGER NOT NULL DEFAULT 0,
  first_at INTEGER NOT NULL,
  lock_until INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ai_daily_usage(
  day_key TEXT NOT NULL,
  username TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day_key, username)
);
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

    def find_user(self, username):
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

    def has_audit(self, action, actor="", target=""):
        """精确判断是否存在某条审计记录，不受「最近 N 条」窗口影响。"""
        sql = "SELECT 1 FROM audit_log WHERE action=?"
        args = [action]
        if actor:
            sql += " AND actor=?"
            args.append(actor)
        if target:
            sql += " AND target=?"
            args.append(target)
        return self._one(sql + " LIMIT 1", tuple(args)) is not None

    def add_doubt(self, bank, qid, no, username, verdict, reason):
        self._run("INSERT INTO ai_doubts(ts, bank, qid, no, username, verdict, reason) VALUES (?,?,?,?,?,?,?)",
                  (now_iso(), bank or "", qid, no or "", username or "", verdict or "", reason or ""))

    def list_doubts(self, since_ts=None, limit=5000):
        if since_ts:
            return self._all("SELECT * FROM ai_doubts WHERE ts>=? ORDER BY id DESC LIMIT ?",
                             (since_ts, int(limit)))
        return self._all("SELECT * FROM ai_doubts ORDER BY id DESC LIMIT ?", (int(limit),))

    def get_setting(self, key):
        row = self._one("SELECT value FROM app_settings WHERE key=?", (key,))
        return row["value"] if row else None

    def set_setting(self, key, value, updated_at):
        self._run("INSERT INTO app_settings(key, value, updated_at) VALUES (?,?,?) "
                  "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                  (key, value, updated_at))

    def get_ai_credits(self, username):
        return self._one("SELECT * FROM ai_credits WHERE username=?", (username,))

    def redeem_ai_credits(self, username, credits, code, updated_at):
        """兑换：加余额 + 记已兑码。已兑过的码返回 False，不会重复加次数。"""
        conn = self._conn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cur = conn.execute("SELECT * FROM ai_credits WHERE username=?", (username,)).fetchone()
            row = dict(cur) if cur else None
            used = [c for c in str((row or {}).get("redeemed") or "").split(",") if c]
            if code in used:
                conn.rollback()
                return False
            if row is None:
                conn.execute("INSERT INTO ai_credits(username, balance, redeemed, updated_at) VALUES (?,?,?,?)",
                             (username, int(credits), code, updated_at))
            else:
                conn.execute("UPDATE ai_credits SET balance=?, redeemed=?, updated_at=? WHERE username=?",
                             (int((row.get("balance") or 0)) + int(credits),
                              ",".join(used + [code]), updated_at, username))
            conn.commit()
            return True
        finally:
            conn.close()

    def consume_ai_credit(self, username, updated_at):
        """原子扣 1 次兑换额度；没有余额返回 None（并发下也不会扣成负数）。"""
        conn = self._conn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            cur = conn.execute("SELECT balance FROM ai_credits WHERE username=?", (username,)).fetchone()
            left = int(cur["balance"] or 0) if cur else 0
            if left <= 0:
                conn.rollback()
                return None
            conn.execute("UPDATE ai_credits SET balance=?, updated_at=? WHERE username=?",
                         (left - 1, updated_at, username))
            conn.commit()
            return left - 1
        finally:
            conn.close()

    def refund_ai_credit(self, username, updated_at):
        self._run("UPDATE ai_credits SET balance=balance+1, updated_at=? WHERE username=?",
                  (updated_at, username))

    def create_session(self, kind, username, thash, expires_at, created_at):
        self._run("INSERT INTO sessions(token_hash, kind, username, expires_at, created_at)"
                  " VALUES (?,?,?,?,?)",
                  (thash, kind, username, int(expires_at), created_at))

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
        """一次查全部账号的有效会话数：{username: n}，避免后台列表逐用户查库（N+1）。"""
        rows = self._all("SELECT username, COUNT(*) AS n FROM sessions WHERE kind=? AND expires_at>? "
                         "GROUP BY username", (kind, int(now_ts)))
        return {str(r["username"]): int(r["n"] or 0) for r in rows}

    def delete_user_sessions(self, kind, username):
        self._run("DELETE FROM sessions WHERE kind=? AND username=?", (kind, username))

    def get_login_fail(self, key):
        return self._one("SELECT * FROM login_fails WHERE key_id=?", (key,))

    def record_login_fail(self, key, now_ts, window_s, max_fails, lock_s):
        conn = self._conn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            r = conn.execute("SELECT fail_count, first_at, lock_until FROM login_fails WHERE key_id=?", (key,)).fetchone()
            if not r or (now_ts - int(r["first_at"])) > window_s:
                cnt, first_at, lock_until = 0, now_ts, 0
            else:
                cnt, first_at, lock_until = int(r["fail_count"]), int(r["first_at"]), int(r["lock_until"])
            cnt += 1
            if cnt >= max_fails:
                lock_until = now_ts + lock_s
                cnt = 0
                first_at = now_ts
            conn.execute(
                "INSERT INTO login_fails(key_id, fail_count, first_at, lock_until) VALUES (?,?,?,?) "
                "ON CONFLICT(key_id) DO UPDATE SET fail_count=excluded.fail_count, first_at=excluded.first_at, lock_until=excluded.lock_until",
                (key, cnt, first_at, lock_until),
            )
            conn.commit()
        finally:
            conn.close()

    def clear_login_fail(self, key):
        self._run("DELETE FROM login_fails WHERE key_id=?", (key,))

    def get_ai_daily_usage(self, day_key, username):
        r = self._one("SELECT used FROM ai_daily_usage WHERE day_key=? AND username=?", (day_key, username))
        return int(r["used"]) if r else 0

    def consume_ai_daily_usage(self, day_key, username, daily_limit):
        conn = self._conn()
        try:
            conn.execute("BEGIN IMMEDIATE")
            r = conn.execute("SELECT used FROM ai_daily_usage WHERE day_key=? AND username=?", (day_key, username)).fetchone()
            used = int(r["used"]) if r else 0
            if used >= daily_limit:
                conn.rollback()
                return False, used
            used += 1
            conn.execute(
                "INSERT INTO ai_daily_usage(day_key, username, used) VALUES (?,?,?) "
                "ON CONFLICT(day_key, username) DO UPDATE SET used=excluded.used",
                (day_key, username, used),
            )
            conn.commit()
            return True, used
        finally:
            conn.close()

    def refund_ai_daily_usage(self, day_key, username):
        conn = self._conn()
        try:
            conn.execute(
                "UPDATE ai_daily_usage SET used=MAX(0, used-1) WHERE day_key=? AND username=?",
                (day_key, username),
            )
            conn.commit()
        finally:
            conn.close()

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

    # PostgREST 单次最多返回 1000 行（默认 max-rows），超出的会被静默截断。
    # 全量读（用户/状态/停用名单）必须自己翻页，否则超过 1000 条后统计与查重会悄悄少数据。
    PAGE_ROWS = 1000

    def _select(self, table, params=None):
        p = {"select": "*"}
        if params:
            p.update(params)
        explicit_limit = None
        try:
            if p.get("limit") is not None:
                explicit_limit = int(p.get("limit"))
        except Exception:
            explicit_limit = None
        if explicit_limit is not None:
            res = self._req("GET", table, params=p)
            return res if isinstance(res, list) else []
        out = []
        start = 0
        while True:
            page = dict(p)
            page["limit"] = str(self.PAGE_ROWS)
            page["offset"] = str(start)
            res = self._req("GET", table, params=page)
            rows = res if isinstance(res, list) else []
            out.extend(rows)
            if len(rows) < self.PAGE_ROWS:
                break
            start += self.PAGE_ROWS
            if start > 200000:  # 兜底，避免异常接口导致无限翻页
                break
        return out

    # Meoo 云数据库的 REST 读请求存在复制延迟：刚写入的记录第一次读可能读不到。
    # 只有「刚写入就必须读到」（登录查用户、校验会话）才短暂重试；
    # 原先是 5 次共约 2.5 秒，账号不存在时每次空等这么久，还放大了账号枚举的耗时特征。
    FRESH_DELAYS = (0.25,)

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

    def find_user(self, username):
        rows = self._select_fresh("users", {"username": "eq." + username, "limit": "1"})
        return rows[0] if rows else None

    def list_users(self):
        # 翻页必须有稳定 order：不带 order 时 PostgreSQL 不保证跨页顺序，超过一页就会漏行/重复
        rows = self._select("users", {"order": "username.asc"})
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
        """REST 无跨行事务：按块批量插入（200 条一批），块失败时退化为逐条重试并如实回报。"""
        done = 0
        chunk_size = 200
        for i in range(0, len(rows), chunk_size):
            chunk = rows[i:i + chunk_size]
            body = [{"username": r["username"], "display_name": r.get("name") or "",
                     "password_hash": r["password_hash"], "must_change_password": 1,
                     "created_at": created_at, "last_login_at": None} for r in chunk]
            try:
                self._req("POST", "users", body=body, prefer="return=minimal")
                done += len(chunk)
            except Exception:
                # 整块失败（多因个别账号冲突）：逐条写，写到哪算哪，异常继续上抛
                for r in chunk:
                    self.create_user(r["username"], r.get("name") or "", r["password_hash"], created_at)
                    done += 1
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

    def has_audit(self, action, actor="", target=""):
        """精确判断是否存在某条审计记录：带 limit=1，不受「最近 N 条」窗口影响。"""
        params = {"select": "id", "action": "eq." + action, "limit": "1"}
        if actor:
            params["actor"] = "eq." + actor
        if target:
            params["target"] = "eq." + target
        return bool(self._select("audit_log", params))

    def add_doubt(self, bank, qid, no, username, verdict, reason):
        try:
            self._insert("ai_doubts", {"ts": now_iso(), "bank": bank or "", "qid": qid,
                                       "no": no or "", "username": username or "",
                                       "verdict": verdict or "", "reason": reason or ""})
        except Exception:
            # 表未建（云库没跑迁移）时不能影响学生刷题主流程
            traceback.print_exc()

    def list_doubts(self, since_ts=None, limit=5000):
        params = {"select": "*", "order": "id.desc", "limit": str(int(limit))}
        if since_ts:
            params["ts"] = "gte." + since_ts
        return self._select("ai_doubts", params)

    # ---- 兑换码额度 ----
    # 云库没跑 ai_credits 迁移时这里会抛异常，上层 ai_credits_* 会退回进程内兜底，
    # 不再出现「兑换按钮点了没反应」。
    def get_setting(self, key):
        rows = self._select("app_settings", {"key": "eq." + key, "limit": "1"})
        return rows[0].get("value") if rows else None

    def set_setting(self, key, value, updated_at):
        self._req("POST", "app_settings",
                  body=[{"key": key, "value": value, "updated_at": updated_at}],
                  prefer="resolution=merge-duplicates,return=minimal")

    def get_ai_credits(self, username):
        rows = self._select_fresh("ai_credits", {"username": "eq." + username, "limit": "1"})
        return rows[0] if rows else None

    def redeem_ai_credits(self, username, credits, code, updated_at):
        """兑换：CAS 写（余额与已兑码必须还是刚读到的值），并发重复兑换只会有一次成功。"""
        row = self.get_ai_credits(username)
        used = [c for c in str((row or {}).get("redeemed") or "").split(",") if c]
        if code in used:
            return False
        if row is None:
            try:
                self._req("POST", "ai_credits", body=[{
                    "username": username, "balance": int(credits),
                    "redeemed": code, "updated_at": updated_at}], prefer="return=minimal")
                return True
            except Exception:
                # 并发下另一个请求刚插入成功：这次不能重复加次数
                existing = self.get_ai_credits(username)
                if existing is not None:
                    return False
                raise
        res = self._req("PATCH", "ai_credits",
                        params={"username": "eq." + username,
                                "balance": "eq.%d" % int((row.get("balance") or 0))},
                        body={"balance": int((row.get("balance") or 0)) + int(credits),
                              "redeemed": ",".join(used + [code]), "updated_at": updated_at},
                        prefer="return=representation")
        return isinstance(res, list) and bool(res)

    def consume_ai_credit(self, username, updated_at):
        """原子扣 1 次：以「余额=刚读到的值」为条件 PATCH，冲突就重读重试，不会扣成负数。"""
        for _ in range(5):
            row = self.get_ai_credits(username)
            left = int((row or {}).get("balance") or 0)
            if left <= 0:
                return None
            res = self._req("PATCH", "ai_credits",
                            params={"username": "eq." + username, "balance": "eq.%d" % left},
                            body={"balance": left - 1, "updated_at": updated_at},
                            prefer="return=representation")
            if isinstance(res, list) and res:
                return left - 1
        return None

    def refund_ai_credit(self, username, updated_at):
        """原子退 1 次：与 consume_ai_credit 相同的 CAS 重试，避免并发退还时丢次数。"""
        for _ in range(5):
            row = self.get_ai_credits(username)
            if row is None:
                return False
            left = int(row.get("balance") or 0)
            res = self._req("PATCH", "ai_credits",
                            params={"username": "eq." + username, "balance": "eq.%d" % left},
                            body={"balance": left + 1, "updated_at": updated_at},
                            prefer="return=representation")
            if isinstance(res, list) and res:
                return True
        print("[ai.credits] refund CAS 重试 5 次未成功 user=%s" % username)
        return False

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

    def get_login_fail(self, key):
        rows = self._select_fresh("login_fails", {"key_id": "eq." + key, "limit": "1"})
        return rows[0] if rows else None

    def record_login_fail(self, key, now_ts, window_s, max_fails, lock_s):
        r = self.get_login_fail(key)
        if not r or (now_ts - int(r.get("first_at") or 0)) > window_s:
            cnt, first_at, lock_until = 0, now_ts, 0
        else:
            cnt = int(r.get("fail_count") or 0)
            first_at = int(r.get("first_at") or now_ts)
            lock_until = int(r.get("lock_until") or 0)
        cnt += 1
        if cnt >= max_fails:
            lock_until = now_ts + lock_s
            cnt = 0
            first_at = now_ts
        self._req("POST", "login_fails", params={"on_conflict": "key_id"},
                  body=[{"key_id": key, "fail_count": cnt, "first_at": first_at, "lock_until": lock_until}],
                  prefer="resolution=merge-duplicates,return=minimal")

    def clear_login_fail(self, key):
        self._delete("login_fails", {"key_id": "eq." + key})

    def get_ai_daily_usage(self, day_key, username):
        rows = self._select_fresh("ai_daily_usage", {"day_key": "eq." + day_key, "username": "eq." + username, "limit": "1"})
        return int((rows[0] or {}).get("used") or 0) if rows else 0

    def consume_ai_daily_usage(self, day_key, username, daily_limit):
        used = self.get_ai_daily_usage(day_key, username)
        if used >= daily_limit:
            return False, used
        next_used = used + 1
        self._req("POST", "ai_daily_usage", params={"on_conflict": "day_key,username"},
                  body=[{"day_key": day_key, "username": username, "used": next_used}],
                  prefer="resolution=merge-duplicates,return=minimal")
        return True, next_used

    def refund_ai_daily_usage(self, day_key, username):
        used = self.get_ai_daily_usage(day_key, username)
        if used > 0:
            self._req("POST", "ai_daily_usage", params={"on_conflict": "day_key,username"},
                      body=[{"day_key": day_key, "username": username, "used": used - 1}],
                      prefer="resolution=merge-duplicates,return=minimal")

    def delete_user_other_sessions(self, username, keep_hash, kind="user"):
        self._delete("sessions", {"kind": "eq." + kind, "username": "eq." + username, "token_hash": "neq." + keep_hash})

    def list_sessions(self, kind, username, now_ts):
        return self._select("sessions", {"kind": "eq." + kind, "username": "eq." + username,
                                         "expires_at": "gt.%d" % int(now_ts)})

    def list_sessions_all(self, kind, now_ts):
        """一次拉全部账号的有效会话（服务端聚合函数可用则直接 COUNT，否则本地计数）。"""
        try:
            res = self._req("POST", "rpc/count_sessions_by_user", body={"p_kind": kind, "p_now": int(now_ts)})
            if isinstance(res, list):
                return {str(r.get("username") or ""): int(r.get("n") or 0) for r in res if r.get("username")}
        except Exception:
            # 云库还没建这个函数时退化为普通查询（仍然只有一次请求，不再 N+1）
            pass
        rows = self._select("sessions", {"kind": "eq." + kind, "select": "username",
                                         "order": "username.asc",
                                         "expires_at": "gt.%d" % int(now_ts)})
        out = {}
        for r in rows:
            u = str(r.get("username") or "")
            if u:
                out[u] = out.get(u, 0) + 1
        return out

    def delete_user_sessions(self, kind, username):
        self._delete("sessions", {"kind": "eq." + kind, "username": "eq." + username})

    def get_state(self, owner_id):
        rows = self._select("quiz_state", {"owner_id": "eq." + owner_id, "limit": "1"})
        return rows[0] if rows else None

    def list_states(self):
        return self._select("quiz_state", {"order": "owner_id.asc"})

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


def _qid(v):
    try:
        return int(v)
    except Exception:
        return None


def bank_totals_from_state(state):
    """按题库聚合练习数据，返回 (by_bank, wrongs)。

    分库 id 形如「父库@分库名」，与父库共用同一套题号（分库只是父库的子集）。
    以前直接把各记录的 totals 相加，同一道题在总库与分库各练一次会被算成两题，
    导致「累计刷题量 / 错题」虚高（典型：1325 题的库刷满却显示 2200+）。
    现在按题号去重：
      practiced = used 的题号并集大小（老数据无 used 时退回 totals.practiced）
      answered  = Σ totals.answered（作答次数/题次，多次作答累计）
      correct   = Σ totals.correct（答对次数）
      wrong     = mistakes 的题号并集大小
    """
    out = {}
    wrongs = []
    if not isinstance(state, dict):
        return out, wrongs
    banks = state.get("banks")
    if not isinstance(banks, dict) or not banks:
        banks = {"waike": state}

    acc = {}
    for key, bs in banks.items():
        if not isinstance(bs, dict):
            continue
        bank = str(key).split("@", 1)[0]
        if not bank:
            continue
        totals = bs.get("totals") if isinstance(bs.get("totals"), dict) else {}
        stats = bs.get("stats") if isinstance(bs.get("stats"), dict) else {}
        used = bs.get("used") if isinstance(bs.get("used"), list) else []
        qstats = bs.get("qstats") if isinstance(bs.get("qstats"), dict) else {}
        mistakes = bs.get("mistakes") if isinstance(bs.get("mistakes"), dict) else {}

        def pn(obj, k, fallback=0):
            v = obj.get(k)
            return int(_num(v)) if v not in (None, "") else int(fallback)

        a = acc.setdefault(bank, {"used": set(), "wrong": set(), "answered": 0, "correct": 0,
                                  "passed": 0, "legacy_practiced": 0})

        # 题次：同一题在总库/分库各答一次是两次作答，直接累加
        if qstats:
            a["answered"] += sum(int(_num((v or {}).get("a"))) for v in qstats.values() if isinstance(v, dict))
            a["correct"] += sum(int(_num((v or {}).get("c"))) for v in qstats.values() if isinstance(v, dict))
        else:
            a["answered"] += pn(totals, "answered", _num(stats.get("answered")))
            a["correct"] += pn(totals, "correct", _num(stats.get("correct")))
        a["passed"] += pn(totals, "passed", _num(stats.get("passed")))

        if used:
            # 老状态可能把题号存成字符串，统一成 int 再入集合，避免 "1" 与 1 被当成两题
            for q in used:
                q = _qid(q)
                if q is not None:
                    a["used"].add(q)
        else:
            a["legacy_practiced"] += pn(totals, "practiced", 0)

        for raw in mistakes.keys():
            q = _qid(raw)
            if q is not None:
                a["wrong"].add(q)

    for bank, a in acc.items():
        practiced = len(a["used"]) if a["used"] else a["legacy_practiced"]
        out[bank] = {"practiced": practiced, "answered": a["answered"], "correct": a["correct"],
                     "passed": a["passed"], "wrong": len(a["wrong"])}
        for q in sorted(a["wrong"]):
            wrongs.append((bank, q))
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


def aggregate_doubts(rows, limit=80):
    """把 ai_doubts 明细按 (题库, 题号) 聚合成「可疑题」清单。

    排序口径：被质疑人数优先，其次总次数，最后最近一次质疑时间。
    人数比次数更能反映「多人独立质疑同一题」，单个人反复点只算一次人头。
    """
    groups = {}
    for r in rows:
        bank = str(r.get("bank") or "")
        qid = str(r.get("qid") or "")
        if not qid:
            continue
        key = (bank, qid)
        g = groups.get(key)
        if g is None:
            g = groups[key] = {"bank": bank, "qid": qid, "no": str(r.get("no") or ""),
                               "count": 0, "users": [], "lastTs": "", "reasons": []}
        g["count"] += 1
        ts = str(r.get("ts") or "")
        if ts > g["lastTs"]:
            g["lastTs"] = ts
        who = str(r.get("username") or "")
        if who and who not in g["users"]:
            g["users"].append(who)
        reason = str(r.get("reason") or "").strip()
        if reason and len(g["reasons"]) < 3:
            g["reasons"].append({"ts": ts, "username": who, "reason": reason})

    items = list(groups.values())
    for g in items:
        g["userCount"] = len(g["users"])
        g["users"] = g["users"][:8]
    items.sort(key=lambda g: (g["userCount"], g["count"], g["lastTs"]), reverse=True)
    banks = {}
    for g in items:
        banks[g["bank"]] = banks.get(g["bank"], 0) + 1
    return {"items": items[:limit], "total": len(items),
            "rows": len(rows), "banks": [{"bank": k, "count": v}
                                          for k, v in sorted(banks.items(), key=lambda kv: -kv[1])]}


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
        row = self.store.find_user(u)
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

    def end_headers(self):
        # 基础安全响应头：静态文件与 JSON 都走这里补一次
        self.send_header("X-Content-Type-Options", "nosniff")
        if not PREVIEW_MODE:
            # 预览环境跳过：跨域 iframe 会被任何 X-Frame-Options 拦掉（见 PREVIEW_MODE 注释）
            self.send_header("X-Frame-Options", "DENY")
        fa = "frame-ancestors 'self' https://meoo.com https://*.meoo.com" if PREVIEW_MODE else "frame-ancestors 'none'"
        csp = ("default-src 'self'; script-src 'self' 'unsafe-inline'; "
               "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
               "connect-src 'self' https:; object-src 'none'; base-uri 'self'; "
               "form-action 'self'; " + fa)
        self.send_header("Content-Security-Policy", csp)
        self.send_header("Referrer-Policy", "same-origin")
        super().end_headers()

    def bad_origin(self):
        """写接口的同源校验。

        Cookie 是 SameSite=Lax（跨站 POST 本来就带不上），这里是第二道：
        浏览器发来的 Origin 与 Host 不一致就拒。Origin 缺失（命令行/脚本）时放行；
        Origin 为 null 只在预览环境放行（沙箱 iframe），生产按跨站处理。
        """
        origin = (self.headers.get("Origin") or "").strip()
        if not origin:
            return False
        if origin == "null":
            # Origin: null 光凭浏览器就能造（<iframe sandbox>、data: URL），
            # 只在预览环境放行，生产环境按跨站处理。
            if PREVIEW_MODE:
                return False
            print("[security] 拒绝 Origin: null 的写请求")
            return True
        try:
            o = urlparse(origin)
        except Exception:
            return True
        # Host 比较：反代会改写 Host（X-Forwarded-Host 才是对外域名），
        # 域名本身也不区分大小写，两者都要照顾，否则合法同源请求会被误判成 403。
        host = (self.headers.get("X-Forwarded-Host") or "").split(",")[0].strip() \
            or (self.headers.get("Host") or "").strip()
        if not host:
            return True
        if o.netloc.lower() == host.lower():
            return False
        print("[security] 跨站写请求被拒 origin=%s host=%s" % (o.netloc[:80], host[:80]))
        return True

    def handle_api(self, method, path):
        self._extra_cookies = []
        try:
            if method in ("POST", "PUT", "DELETE") and self.bad_origin():
                raise ApiError(403, "请求来源不被信任，请从本站页面操作")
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

    def client_ip(self):
        """取真实客户端 IP。

        前面套了 Nginx / Meoo 反向代理时 self.client_address 永远是代理地址，
        直接拿它当限速键会让所有人共享一个桶、互相锁住。所以只有在「对端是内网/本机」
        时才信任转发头（直连公网时 X-Forwarded-For 可伪造，不能用）。
        """
        peer = self.client_address[0] if self.client_address else ""
        try:
            is_proxy = ipaddress.ip_address(peer).is_private or ipaddress.ip_address(peer).is_loopback
        except Exception:
            is_proxy = False
        if is_proxy:
            # X-Real-IP 由代理覆盖写入，先信它。
            raw = (self.headers.get("X-Real-IP") or "").split(",")[0].strip()
            if raw:
                try:
                    return str(ipaddress.ip_address(raw))
                except Exception:
                    pass
            # X-Forwarded-For 有的代理是「追加」而不是覆盖，最左边那一项客户端能自己伪造，
            # 所以从右往左找第一个不是内网/本机的地址（最右边是最近一跳代理写的）。
            hops = [x.strip() for x in (self.headers.get("X-Forwarded-For") or "").split(",") if x.strip()]
            for raw in reversed(hops):
                try:
                    ip = ipaddress.ip_address(raw)
                except Exception:
                    continue
                if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_unspecified:
                    continue
                return str(ip)
        return peer

    def list_directory(self, path):
        # 目录不列文件名：site/banks/ 之类放的是题库 JSON，不该被随手翻出来。
        self.send_error(404, "Not Found")
        return None

    def route(self, method, path):
        store = self.store
        maybe_prune_sessions(store)
        query = urllib.parse.parse_qs(urlparse(self.path).query)
        if method == "GET" and path == "/api/health":
            return {"ok": True, "time": now_iso(), "store": store.name}

        # ---- AI 增强解析（服务端代理，隐藏密钥并按账号限额） ----
        if method == "GET" and path == "/api/ai/status":
            cfg = ai_public_config(store)
            if not cfg["enabled"]:
                # enabled=false 时前端会把「AI 增强解析」整块隐藏，看起来像按钮凭空消失。
                # 带上 missing / reason 区分「缺配置」和「被管理员在后台关闭」。
                missing = [k for k in ("ENDPOINT", "KEY", "MODEL") if not cfg[k.lower()]] if not cfg["cred_enabled"] else []
                reason = "disabled" if not cfg["public_switch"] else "unconfigured"
                print("[ai] status enabled=false reason=%s missing=%s" % (reason, ",".join(missing) or "-"))
                bonus = 0
                try:
                    bonus = ai_credits_balance(store, self.require_user()["username"])
                except ApiError:
                    bonus = 0
                return {"ok": True, "enabled": False, "reason": reason,
                        "dailyLimit": cfg["daily_limit"],
                        "used": 0, "left": 0, "bonus": bonus, "totalLeft": bonus,
                        "missing": missing}
            user = self.require_user()
            info = ai_usage_info(user["username"], cfg["daily_limit"], store=store)
            bonus = ai_credits_balance(store, user["username"])
            return {"ok": True, "enabled": True, "dailyLimit": info["dailyLimit"],
                    "used": info["used"], "left": info["left"],
                    "bonus": bonus, "totalLeft": info["left"] + bonus}

        if method == "POST" and path in ("/api/ai/explain", "/api/ai/proxy"):
            user = self.require_user()
            body = self.read_json()
            prompt = str(body.get("prompt") or "").strip()
            if not prompt or len(prompt) > 4000:
                raise ApiError(400, "请求内容不正确")
            used_kind = ""
            # 统一中转：带 endpoint/key/model → 「自备 API」（不限次、不占公共额度）；
            # 不带 → 公共体验通道（服务端配置的密钥 + 按账号每日限额）。
            # /api/ai/explain 保留为公共通道的旧路径别名，缓存过的旧页面照旧能用。
            own = path == "/api/ai/proxy" and any(
                str(body.get(k) or "").strip() for k in ("endpoint", "key", "model"))
            if own:
                target = ai_own_target(body.get("endpoint"), body.get("key"), body.get("model"),
                                       body.get("temperature"))
            else:
                cfg = ai_public_config(store)
                if not cfg["public_switch"]:
                    raise ApiError(503, "公共 AI 解析通道已被管理员临时关闭，可在「我的」填写自己的 API 使用")
                if not cfg["enabled"]:
                    raise ApiError(503, "公共 AI 通道未配置，请在「我的」填写自己的 API")
                target = {"endpoint": cfg["endpoint"], "key": cfg["key"],
                          "model": cfg["model"], "models": cfg["models"],
                          "temperature": cfg["temperature"]}
                # 额度预检：必须在发上游请求之前。扣额度放在「连上上游之后」是为了
                # 避免连接超时白扣次数，但那样超额账号仍能先把请求打到付费上游、
                # 等连上才被 429，钱照花。这里先挡一道，真正消耗额度的仍是后面那次原子扣减。
                info = ai_usage_info(user["username"], cfg["daily_limit"], store=store)
                bonus_left = ai_credits_balance(store, user["username"])
                if info["left"] <= 0 and bonus_left <= 0:
                    print("[ai.relay] 公共额度已用完 user=%s used=%s/%s bonus=%s，未发起上游请求"
                          % (user["username"], info["used"], info["dailyLimit"], bonus_left))
                    raise ApiError(429, "今日 AI 解析体验额度已用完")
            attempts = ai_model_attempts(target, own)
            # 诊断日志：只留「哪条通道 + 上游主机 + 候选模型数」，不打 Key、不打 prompt
            print("[ai.relay] %s -> %s models=%d" % (
                "own" if own else "public",
                urlparse(target["endpoint"]).hostname or "?", len(attempts)))
            upstream = None
            model = target["model"]
            last_error = None
            relay_start = time.time()
            for attempt_i, (model, temperature) in enumerate(attempts):
                elapsed = time.time() - relay_start
                if attempt_i > 0 and elapsed >= AI_RELAY_TOTAL_BUDGET:
                    print("[ai.relay] 达到总耗时预算 %.0fs，停止重试（已尝试 %d 次）" % (AI_RELAY_TOTAL_BUDGET, attempt_i))
                    break
                payload = {
                    "model": model,
                    "stream": True,
                    "messages": [
                        {"role": "system", "content": "你是临床医学考试辅导老师，回答准确、简洁、只说中文。"},
                        {"role": "user", "content": prompt},
                    ],
                }
                # 温度可选：有些模型只接受固定值（如 kimi-k3.2-flash 只允许 1），
                # 所以不写死默认值，配了才发，没配就用上游默认。
                if temperature is not None:
                    payload["temperature"] = temperature
                req = urllib.request.Request(
                    target["endpoint"] + "/chat/completions",
                    data=json.dumps(payload, ensure_ascii=False,
                                    separators=(",", ":")).encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        "Authorization": "Bearer " + target["key"],
                        "Accept": "text/event-stream",
                    },
                    method="POST",
                )
                try:
                    if own:
                        timeout_s = 60
                    else:
                        timeout_s = max(5, min(20, int(AI_RELAY_TOTAL_BUDGET - (time.time() - relay_start))))
                    upstream = AI_OPENER.open(req, timeout=timeout_s)
                    print("[ai.relay] 选用模型 %s（温度 %s，第 %d 次尝试，耗时 %.1fs）"
                          % (model, temperature, attempt_i + 1, time.time() - relay_start))
                    break
                except urllib.error.HTTPError as e:
                    detail = ""
                    try:
                        detail = e.read(200).decode("utf-8", "replace")
                    except Exception:
                        pass
                    print("[ai.relay] 上游 HTTP %s model=%s temp=%s %s"
                          % (e.code, model, temperature, _scrub(detail)[:160]))
                    last_error = e
                    if own or e.code not in AI_RETRY_CODES:
                        raise ApiError(502, "AI 服务返回 %s，请检查 Key、模型名与端点" % e.code)
                    continue
                except ApiError:
                    raise
                except Exception as e:
                    print("[ai.relay] 上游连接失败 model=%s err=%s" % (model, type(e).__name__))
                    last_error = e
                    if own:
                        raise ApiError(502, "AI 服务暂时不可用，请稍后重试")
                    continue
            else:
                # 池里的模型全都没连上：退回最后一个错误，别把真实原因吞掉
                if isinstance(last_error, urllib.error.HTTPError):
                    raise ApiError(502, "AI 服务返回 %s，请检查 Key、模型名与端点" % last_error.code)
                raise ApiError(502, "AI 服务暂时不可用，请稍后重试")
            try:
                with upstream as up:
                    # 公共通道：连上上游之后再扣额度。以前是先扣后连，连接超时这条路径
                    # 既不退额度也不回 200，用户当天的次数就白扣了。
                    if not own:
                        # 先扣当日免费额度，用尽后再扣兑换码换来的额外次数
                        used_kind, _daily_left, _bonus_left = ai_usage_consume(
                            user["username"], cfg["daily_limit"], store)
                        if not used_kind:
                            raise ApiError(429, "今日 AI 解析体验额度已用完")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("X-Accel-Buffering", "no")
                    # 本次解析实际用的模型：前端在解析结果下方注明，学生知道自己看的是哪个模型写的
                    self.send_header("X-AI-Model", str(model))
                    self.end_headers()
                    got_data = False
                    while True:
                        chunk = up.read(1024)
                        if not chunk:
                            break
                        got_data = True
                        self.wfile.write(chunk)
                        self.wfile.flush()
                    if not got_data and used_kind:
                        ai_usage_refund_kind(user["username"], used_kind, store)
                return None
            except (BrokenPipeError, ConnectionResetError):
                return None
            except ApiError:
                raise
            except Exception:
                if used_kind:
                    ai_usage_refund_kind(user["username"], used_kind, store)
                raise ApiError(502, "AI 服务暂时不可用，请稍后重试")

        # ---- 兑换码：换公共通道额外解析次数（只能服务端记账） ----
        if method == "POST" and path == "/api/user/redeem":
            user = self.require_user()
            body = self.read_json()
            code = str(body.get("code") or "").strip().lower()
            if not code or len(code) > 40:
                raise ApiError(400, "请输入兑换码")
            ok, left, why = ai_credits_redeem(store, user["username"], code)
            if why == "unknown":
                print("[redeem] 无效兑换码 user=%s code=%s" % (user["username"], code[:20]))
                raise ApiError(404, "兑换码无效")
            if why == "used":
                raise ApiError(409, "这个兑换码每位同学只能兑一次，你已经兑换过了")
            print("[redeem] 兑换成功 user=%s code=%s 剩余兑换次数=%d"
                  % (user["username"], code[:20], left))
            return {"ok": True, "credits": left}

        # ---- 用户认证 ----
        # 注意：Meoo 网关会拦截所有 /api/auth* 路径（返回 500），故用户认证接口放在 /api/user/* 下。
        if method == "POST" and path == "/api/user/login":
            body = self.read_json()
            username = clean_username(body.get("username"))
            password = str(body.get("password") or "")
            if not username or not password:
                raise ApiError(400, "请输入账号和密码")
            key = _login_key(self.client_ip(), "u:" + username)
            left = login_locked_for(key, store=store)
            if left:
                raise ApiError(429, "尝试次数过多，请 %d 分钟后再试" % max(1, left // 60))
            t_lookup = time.time()
            row = store.find_user(username)
            if not row or not verify_password(password, row.get("password_hash") or ""):
                print("[user.login] 失败（账号不存在或密码错误）查库耗时 %.2fs" % (time.time() - t_lookup))
                login_fail(key, store=store)
                raise ApiError(401, "账号或密码不正确")
            if username in disabled_usernames(store):
                raise ApiError(403, "账号已停用，请联系管理员")
            login_clear(key, store=store)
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

        # 学生对 AI 自查结论「可能有问题」的质疑上报：只做记录，不改题、不改判分
        if method == "POST" and path == "/api/user/doubt":
            row = self.require_user()
            body = self.read_json()
            bank = str(body.get("bank") or "").strip()[:40]
            qid = str(body.get("qid") if body.get("qid") is not None else "").strip()[:20]
            if not bank or not qid:
                raise ApiError(400, "缺少题库或题号")
            if not ai_doubt_bank_ok(bank):
                print("[doubt] 未知题库，已拒绝 bank=%s user=%s" % (bank[:40], row["username"]))
                raise ApiError(400, "未知题库")
            no = str(body.get("no") if body.get("no") is not None else "").strip()[:20]
            # 结论只允许已知枚举，避免把任意字符串写进后台面板
            verdict = str(body.get("verdict") or "bad").strip()[:20]
            if verdict not in _DOUBT_VERDICTS:
                verdict = "bad"
            reason = " ".join(str(body.get("reason") or "").split())[:600]
            ok, why = ai_doubt_accept(row["username"], bank, qid)
            if not ok:
                raise ApiError(429, why)
            if why == "duplicate":
                print("[doubt] 重复上报（同账号同题同天）bank=%s qid=%s，已忽略" % (bank, qid))
                return {"ok": True, "duplicate": True}
            store.add_doubt(bank, qid, no, row["username"], verdict, reason)
            print("[doubt] 记录质疑 user=%s bank=%s qid=%s" % (row["username"], bank, qid))
            return {"ok": True}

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
            left = login_locked_for(key, store=store)
            if left:
                raise ApiError(429, "失败次数过多，已锁定 %d 分钟" % max(1, left // 60))
            row = store.find_admin(username)
            if not row or not verify_password(password, row.get("password_hash") or ""):
                login_fail(key, store=store)
                store.audit(username or "-", "admin.login.fail", "", mask_ip(self.client_ip()), "密码错误或账号不存在")
                raise ApiError(401, "管理员账号或密码不正确")
            login_clear(key, store=store)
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
                cached_at = float(_STATS_CACHE.get("at") or 0)
            if cached and now - cached_at <= STATS_TTL:
                return cached
            data = compute_admin_stats(store.list_users(), store.list_states())
            with _CACHE_MUTEX:
                _STATS_CACHE["at"] = now
                _STATS_CACHE["data"] = data
            return data

        if method == "GET" and path == "/api/admin/users":
            self.require_admin()
            try:
                page = max(1, int((query.get("page") or ["1"])[0]))
            except Exception:
                page = 1
            try:
                size = min(200, max(10, int((query.get("size") or ["50"])[0])))
            except Exception:
                size = 50
            users = list_admin_users(store.list_users(), store.list_states(),
                                     disabled_usernames(store))
            users = search_users(users, (query.get("q") or [""])[0])
            total = len(users)
            # 先分页再补会话数：原来对全量用户逐个查一次有效的会话（上千条账号就是上千次 REST），
            # 现在只算当前页，而且一次批量查询拿到全部账号的会话数。
            page_users = users[(page - 1) * size: page * size]
            now_ts = int(time.time())
            try:
                sess_map = store.list_sessions_all("user", now_ts)
            except Exception:
                traceback.print_exc()
                sess_map = None
            if sess_map is None:
                sess_map = {u["username"]: count_sessions(store, "user", u["username"], now_ts)
                            for u in page_users}
            for u in page_users:
                u["sessions"] = int(sess_map.get(u["username"]) or 0)
            print("[admin.users] page=%d size=%d total=%d 本页 %d 个账号"
                  % (page, size, total, len(page_users)))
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

        # ---- 管理员：公共 AI 解析通道开关与配置（存 app_settings，不回传/不记录 Key） ----
        if path == "/api/admin/ai-channel" and method in ("GET", "POST"):
            caller = self.require_admin()["username"]
            if method == "GET":
                return ai_channel_admin_payload(store)
            body = self.read_json()
            has_switch = "enabled" in body
            cfg_fields = ("endpoint", "key", "clearKey", "models", "dailyLimit", "temperature", "reset")
            has_cfg = any(k in body for k in cfg_fields)
            if not has_switch and not has_cfg:
                raise ApiError(400, "缺少要修改的字段（enabled 或配置项）")
            if has_switch and not isinstance(body.get("enabled"), bool):
                raise ApiError(400, "参数不正确：enabled 需为布尔值")
            _, _, _, cur_ov = ai_public_cache_snapshot()
            next_ov = parse_ai_channel_overrides(body, cur_ov) if has_cfg else cur_ov
            ts = now_iso()
            try:
                if has_switch:
                    store.set_setting(AI_PUBLIC_SWITCH_KEY, "1" if body["enabled"] else "0", ts)
                if has_cfg:
                    store.set_setting(AI_PUBLIC_CONFIG_KEY, json.dumps(next_ov, ensure_ascii=False), ts)
            except Exception:
                traceback.print_exc()
                raise ApiError(503, "保存失败：云数据库 app_settings 表不可用，请联系管理员检查迁移")
            with _CACHE_MUTEX:
                _AI_SWITCH_CACHE["at"] = time.time()
                if has_switch:
                    _AI_SWITCH_CACHE["on"] = bool(body["enabled"])
                _AI_SWITCH_CACHE["persisted"] = True
                _AI_SWITCH_CACHE["overrides"] = dict(next_ov)
            if has_switch:
                on_txt = "开启公共 AI 解析通道" if body["enabled"] else "关闭公共 AI 解析通道"
                store.audit(caller, "ai.public.toggle", "public", mask_ip(self.client_ip()), on_txt)
                print("[admin.ai] %s %s" % (caller, on_txt))
            if has_cfg:
                changed = []
                if body.get("reset"):
                    changed.append("清除全部后台覆盖，恢复环境变量/默认配置")
                else:
                    if "endpoint" in body:
                        changed.append("端点")
                    if body.get("clearKey"):
                        changed.append("清除后台 Key（回退环境变量）")
                    elif str(body.get("key") or "").strip():
                        changed.append("更新 Key")   # 只记动作，绝不写 Key 内容
                    if "models" in body:
                        changed.append("模型池")
                    if "dailyLimit" in body:
                        changed.append("每日额度")
                    if "temperature" in body:
                        changed.append("温度")
                store.audit(caller, "ai.public.config", "public", mask_ip(self.client_ip()),
                            "、".join(changed) or "保存公共 AI 配置")
                print("[admin.ai] %s 更新公共 AI 配置：%s" % (caller, "、".join(changed)))
            # 云库 REST 刚写完有复制延迟，响应直接读刚写入的进程内缓存
            return ai_channel_admin_payload(store, force=False)

        # 「AI 自查可疑题」：学生自查被判「可能有问题」时的上报，按题库 + 题号聚合
        if method == "GET" and path == "/api/admin/doubts":
            self.require_admin()
            try:
                limit = min(200, max(1, int((query.get("limit") or ["80"])[0])))
            except Exception:
                limit = 80
            try:
                days = min(365, max(0, int((query.get("days") or ["0"])[0])))
            except Exception:
                days = 0
            since = None
            if days:
                since = time.strftime("%Y-%m-%dT%H:%M:%SZ",
                                      time.gmtime(time.time() - days * 86400))
            try:
                rows = store.list_doubts(since, 5000)
            except Exception:
                # 云库没跑迁移时 ai_doubts 不存在：返回空汇总，页面显示「暂无」
                traceback.print_exc()
                rows = []
            data = aggregate_doubts(rows, limit)
            data["ok"] = True
            data["days"] = days
            return data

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
                # 「一行都没写进去」用 400 表达失败，正文仍然带明细给前端展示
                print("[admin.import] 无可导入有效行：候选 %d 行，跳过 %d，无效 %d"
                      % (len(items), len(skipped), len(invalid)))
                self.send_json({"ok": False, "committed": True, "added": [], "skipped": skipped,
                                "invalid": invalid,
                                "summary": {"added": 0, "skipped": len(skipped), "invalid": len(invalid)},
                                "error": "没有可导入的有效行",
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
    # 公共 AI 通道：学生端「AI 增强解析」按钮只在通道开启时渲染，缺配置时整块消失，
    # 启动就打一行状态，避免把「没配置」当成「按钮不见了」的前端 bug 去排查。
    _ai = ai_public_config(store, force=True)
    if _ai["enabled"]:
        _pool = _ai["models"]
        print("AI 公共通道：已开启（上游 %s，模型池 %d 个：%s，每日 %d 次；每次解析随机选一个）"
              % (_ai["endpoint"], len(_pool), ", ".join(_pool), _ai["daily_limit"]), file=sys.stderr)
    elif not _ai["public_switch"]:
        print("AI 公共通道：已在后台被管理员关闭（可在管理后台重新开启）", file=sys.stderr)
    else:
        _miss = [k for k in ("ENDPOINT", "KEY", "MODEL") if not _ai[k.lower()]]
        print("AI 公共通道：未开启，缺少 %s（环境变量 ZYWKX_AI_ENDPOINT/KEY/MODEL 或 secrets/ai.env）；"
              "学生端将不显示「AI 增强解析」按钮" % " / ".join(_miss), file=sys.stderr)
    maybe_prune_sessions(store, force=True)
    server = ThreadingHTTPServer((args.host, args.port), AppHandler)
    server.store = store
    server.site_dir = site_dir
    server.cookie_secure = os.environ.get("ZYWKX_COOKIE_SECURE") == "1"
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
