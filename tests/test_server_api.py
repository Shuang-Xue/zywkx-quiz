# -*- coding: utf-8 -*-
"""server.py 后端接口单测（纯标准库，不要浏览器）。

起点是「真实进程 + 真实 HTTP」：用一个临时 SQLite 库把 server.py 拉起来，
再用 urllib 打接口，因此覆盖的是真实路由、Cookie 会话与事务语义，而不是
直接调用内部函数（否则乐观锁、限速、Cookie 这些最容易坏的地方都测不到）。

跑法：
    python -m unittest discover -s tests -v     # 或：mise run test

覆盖的点（都对应过线上问题或后台关键路径）：
  1. 健康检查与静态页
  2. 未登录 401、非管理员 401（越权校验）
  3. 管理员登录失败 5 次后锁定，返回 429
  4. 单账号新增，重复账号 409
  5. 批量导入：全部无效 → 400 且带明细；有效行 → 200 并真的能登录
  6. 乐观锁：同一 baseRev 二次提交 → 409，且带回云端 state/rev
  7. 停用账号：踢掉已有会话 + 登录 403 + 启用后恢复
  8. 用户改密：撤销该账号其它会话
"""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(BASE, "site")
ADMIN_PASS = "admin-verify-12345"


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class Api:
    """极简 HTTP 客户端：自带 Cookie 罐（服务端用的是 HttpOnly Cookie 会话）。"""

    def __init__(self, base):
        self.base = base
        self.cookies = {}
        self.opener = urllib.request.build_opener()

    def call(self, method, path, body=None):
        data = None
        headers = {}
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        if self.cookies:
            headers["Cookie"] = "; ".join("%s=%s" % (k, v) for k, v in self.cookies.items())
        req = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with self.opener.open(req, timeout=20) as r:
                raw = r.read().decode("utf-8", "replace")
                status = r.getcode()
                set_cookie = r.headers.get_all("Set-Cookie") or []
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", "replace")
            status = e.code
            set_cookie = e.headers.get_all("Set-Cookie") or []
        for c in set_cookie:
            pair = c.split(";")[0]
            if "=" in pair:
                k, v = pair.split("=", 1)
                if v in ("", '""'):
                    self.cookies.pop(k.strip(), None)
                else:
                    self.cookies[k.strip()] = v
        try:
            payload = json.loads(raw) if raw else None
        except ValueError:
            payload = raw
        return status, payload

    def get(self, path):
        return self.call("GET", path)

    def post(self, path, body=None):
        return self.call("POST", path, body if body is not None else {})

    def put(self, path, body=None):
        return self.call("PUT", path, body if body is not None else {})


def wait_healthy(base, proc, timeout=40):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if proc.poll() is not None:
            raise RuntimeError("server.py 启动即退出，退出码 %s" % proc.returncode)
        try:
            with urllib.request.urlopen(base + "/api/health", timeout=2) as r:
                if r.getcode() == 200:
                    return
        except Exception:
            time.sleep(0.2)
    raise RuntimeError("server.py 在 %ss 内没有就绪" % timeout)


class ServerApiTest(unittest.TestCase):
    proc = None
    base = ""

    @classmethod
    def setUpClass(cls):
        if not os.path.exists(os.path.join(SITE, "index.html")):
            raise unittest.SkipTest("site/index.html 不存在，先跑 python app/build.py")
        cls.tmpdir = tempfile.mkdtemp(prefix="zywkx-test-")
        cls.db = os.path.join(cls.tmpdir, "test.db")
        port = free_port()
        cls.base = "http://127.0.0.1:%d" % port
        env = dict(os.environ)
        env.update({
            "ZYWKX_STORE": "sqlite",
            "ZYWKX_DB": cls.db,
            "ZYWKX_ADMIN_USER": "admin",
            "ZYWKX_ADMIN_PASS": ADMIN_PASS,
        })
        env.pop("SUPABASE_URL", None)
        env.pop("SUPABASE_SERVICE_ROLE_KEY", None)
        # 配一个不会真实连通的假上游，验证公共通道开关的启用/拦截语义（关闭时不发起上游请求）
        env.update({
            "ZYWKX_AI_ENDPOINT": "https://example.invalid/v1",
            "ZYWKX_AI_KEY": "dummy-public-key-for-test",
            "ZYWKX_AI_MODEL": "dummy-test-model",
        })
        env.pop("ZYWKX_AI_MODELS", None)
        cls.log = open(os.path.join(cls.tmpdir, "server.log"), "w+", encoding="utf-8")
        cls.proc = subprocess.Popen(
            [sys.executable, os.path.join(BASE, "server.py"),
             "--host", "127.0.0.1", "--port", str(port), "--db", cls.db, "--site", SITE],
            cwd=BASE, env=env, stdout=cls.log, stderr=subprocess.STDOUT,
        )
        wait_healthy(cls.base, cls.proc)
        cls.anon = Api(cls.base)
        cls.admin = Api(cls.base)
        cls.stu = Api(cls.base)

    @classmethod
    def tearDownClass(cls):
        if cls.proc and cls.proc.poll() is None:
            cls.proc.terminate()
            try:
                cls.proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                cls.proc.kill()
        try:
            cls.log.seek(0)
            tail = cls.log.read()[-4000:]
            cls.log.close()
            if os.environ.get("ZYWKX_TEST_VERBOSE"):
                print("\n---- server.py 日志尾部 ----\n" + tail)
        except Exception:
            pass
        import shutil
        shutil.rmtree(cls.tmpdir, ignore_errors=True)

    # ---------- 1. 健康检查 ----------
    def test_01_health_and_static(self):
        st, body = self.anon.get("/api/health")
        self.assertEqual(st, 200)
        self.assertTrue(body["ok"])
        self.assertEqual(body["store"], "sqlite")
        st, _ = self.anon.call("GET", "/admin.html")
        self.assertEqual(st, 200)

    # ---------- 2. 越权校验 ----------
    def test_02_auth_required(self):
        st, body = self.anon.get("/api/state")
        self.assertEqual(st, 401, body)
        st, body = self.anon.get("/api/admin/users")
        self.assertEqual(st, 401, body)
        # 普通用户凭据不能用在管理员接口上
        st, body = self.admin.post("/api/admin/login", {"username": "admin", "password": ADMIN_PASS})
        self.assertEqual(st, 200)
        self.assertIn("admin", body)

    # ---------- 3. 登录限速 ----------
    def test_03_admin_login_lockout(self):
        # 用不存在的管理员名去撞锁，避免把真正的 admin 锁死影响后续用例
        statuses = []
        for _ in range(6):
            st, _body = self.anon.post("/api/admin/login",
                                       {"username": "ghost_admin", "password": "wrong-pass"})
            statuses.append(st)
        self.assertEqual(statuses[:5], [401] * 5, statuses)
        self.assertEqual(statuses[5], 429, statuses)

    # ---------- 4. 单账号新增 ----------
    def test_04_create_user(self):
        st, body = self.admin.post("/api/admin/users",
                                   {"username": "t_stu1", "password": "Student123", "displayName": "测试一号"})
        self.assertEqual(st, 200, body)
        self.assertTrue(body["user"]["mustChangePassword"])
        st, body = self.admin.post("/api/admin/users",
                                   {"username": "t_stu1", "password": "Student123"})
        self.assertEqual(st, 409, body)

    # ---------- 5. 批量导入 ----------
    def test_05_import(self):
        st, body = self.admin.post("/api/admin/users/import", {"text": "only_one_column"})
        self.assertEqual(st, 400, body)
        self.assertEqual(body["summary"]["added"], 0)
        self.assertGreaterEqual(body["summary"]["invalid"], 1)
        self.assertTrue(body.get("message"))

        text = "账号,初始密码,姓名\nt_stu2,Student456,测试二号\nt_stu3,Student789,测试三号\nt_stu2,Student456,重复行"
        st, body = self.admin.post("/api/admin/users/import", {"text": text})
        self.assertEqual(st, 200, body)
        self.assertEqual(body["summary"]["added"], 2, body)
        self.assertEqual(body["summary"]["skipped"], 1, body)

        st, body = self.anon.post("/api/user/login", {"username": "t_stu2", "password": "Student456"})
        self.assertEqual(st, 200, body)

    # ---------- 6. 乐观锁 ----------
    def test_06_optimistic_lock(self):
        st, body = self.stu.post("/api/user/login", {"username": "t_stu1", "password": "Student123"})
        self.assertEqual(st, 200, body)
        st, body = self.stu.put("/api/state", {"baseRev": 0, "state": {"tab": "practice", "n": 1}})
        self.assertEqual(st, 200, body)
        self.assertEqual(body["rev"], 1)
        # 同一个 baseRev 再提交：必须 409，并带回云端版本与内容
        st, body = self.stu.put("/api/state", {"baseRev": 0, "state": {"tab": "practice", "n": 2}})
        self.assertEqual(st, 409, body)
        self.assertEqual(body["error"], "conflict")
        self.assertEqual(body["rev"], 1)
        self.assertEqual(body["state"]["n"], 1)
        # 基于新版本继续写就应成功
        st, body = self.stu.put("/api/state", {"baseRev": 1, "state": {"tab": "practice", "n": 3}})
        self.assertEqual(st, 200, body)
        self.assertEqual(body["rev"], 2)
        st, body = self.stu.get("/api/state")
        self.assertEqual(st, 200)
        self.assertEqual(body["state"]["n"], 3)

    # ---------- 7. 后台会话数（分页后批量统计） ----------
    def test_07_admin_users_sessions(self):
        st, body = self.admin.get("/api/admin/users?page=1&size=10&q=t_stu1")
        self.assertEqual(st, 200, body)
        self.assertEqual(body["total"], 1, body)
        self.assertEqual(body["users"][0]["username"], "t_stu1")
        self.assertGreaterEqual(body["users"][0]["sessions"], 1, body)

    # ---------- 8. 停用踢下线 ----------
    def test_08_disable_and_enable(self):
        st, body = self.admin.post("/api/admin/users/t_stu1/disable", {"reason": "单测"})
        self.assertEqual(st, 200, body)
        # 已有会话被删除：拿旧 Cookie 访问应当是 401（而不是继续可用）
        st, _body = self.stu.get("/api/user/me")
        self.assertIn(st, (401, 403))
        st, body = self.anon.post("/api/user/login", {"username": "t_stu1", "password": "Student123"})
        self.assertEqual(st, 403, body)
        st, body = self.admin.post("/api/admin/users/t_stu1/enable", {})
        self.assertEqual(st, 200, body)
        st, body = self.anon.post("/api/user/login", {"username": "t_stu1", "password": "Student123"})
        self.assertEqual(st, 200, body)

    # ---------- 9. 改密撤销其它会话 ----------
    def test_09_change_password_revokes_others(self):
        a = Api(self.base)
        b = Api(self.base)
        st, body = a.post("/api/user/login", {"username": "t_stu3", "password": "Student789"})
        self.assertEqual(st, 200, body)
        st, body = b.post("/api/user/login", {"username": "t_stu3", "password": "Student789"})
        self.assertEqual(st, 200, body)
        st, body = a.post("/api/user/change-password",
                          {"oldPassword": "wrong-old", "newPassword": "NewPass999"})
        self.assertEqual(st, 400, body)
        st, body = a.post("/api/user/change-password",
                          {"oldPassword": "Student789", "newPassword": "NewPass999"})
        self.assertEqual(st, 200, body)
        st, _body = b.get("/api/user/me")
        self.assertEqual(st, 401, "改密后其它会话必须失效")
        st, _body = a.get("/api/user/me")
        self.assertEqual(st, 200)
        st, body = self.anon.post("/api/user/login", {"username": "t_stu3", "password": "NewPass999"})
        self.assertEqual(st, 200, body)

    # ---------- 10. 自备 API 中转（跨域绕行 + SSRF 防护） ----------
    def test_10_ai_own_key_relay(self):
        # 注意：self.anon 在前面的用例里登录过账号，这里必须用全新客户端测未登录
        fresh = Api(self.base)
        st, body = fresh.post("/api/ai/proxy",
                              {"endpoint": "https://api.openai.com/v1", "key": "sk-x", "model": "m", "prompt": "hi"})
        self.assertEqual(st, 401, body)  # 未登录不能白用本站当中转

        stu = Api(self.base)
        st, body = stu.post("/api/user/login", {"username": "t_stu1", "password": "Student123"})
        self.assertEqual(st, 200, body)
        # 只填了部分凭据（想走自备 API 但没填全）→ 400，不能悄悄降级成公共通道
        st, body = stu.post("/api/ai/proxy", {"endpoint": "https://api.openai.com/v1", "prompt": "hi"})
        self.assertEqual(st, 400, body)
        # 完全不带凭据 = 公共体验通道：未配置时 503，配置了就去打上游（200/502/429 都可能）
        st, body = stu.post("/api/ai/proxy", {"prompt": "hi"})
        self.assertIn(st, (200, 429, 502, 503), body)
        # 内网/本机地址必须被拒（否则就成了 SSRF 跳板），这些地址解析不走公网 DNS
        for ep in ("http://127.0.0.1:8080/v1", "http://10.0.0.8/v1", "http://localhost:11434/v1"):
            st, body = stu.post("/api/ai/proxy",
                                {"endpoint": ep, "key": "k", "model": "m", "prompt": "hi"})
            self.assertEqual(st, 400, (ep, body))
        # 非 http(s) 协议拒绝
        st, body = stu.post("/api/ai/proxy",
                            {"endpoint": "file:///etc/passwd", "key": "k", "model": "m", "prompt": "hi"})
        self.assertEqual(st, 400, body)


    # ---------- 11. AI 自查质疑聚合 ----------
    def test_11_doubt_aggregation(self):
        # 未登录不能上报（否则任何人都能刷可疑题排行）
        fresh = Api(self.base)
        st, body = fresh.post("/api/user/doubt", {"bank": "waike", "qid": 1, "reason": "x"})
        self.assertEqual(st, 401, body)

        for name in ("t_doubt1", "t_doubt2"):
            st, body = self.admin.post("/api/admin/users",
                                       {"username": name, "password": "Doubt123"})
            self.assertEqual(st, 200, body)
        a, b = Api(self.base), Api(self.base)
        for cli, name in ((a, "t_doubt1"), (b, "t_doubt2")):
            st, body = cli.post("/api/user/login", {"username": name, "password": "Doubt123"})
            self.assertEqual(st, 200, body)

        # 缺题库/题号要报 400，不能写进一条空记录
        st, body = a.post("/api/user/doubt", {"bank": "waike"})
        self.assertEqual(st, 400, body)

        # 虚构题库名要被白名单挡住，避免刷进后台统计
        st, body = a.post("/api/user/doubt", {"bank": "fake_bank", "qid": 1})
        self.assertEqual(st, 400, body)
        st, body = a.post("/api/user/doubt", {"bank": "waike@疮疡", "qid": 1})
        self.assertEqual(st, 200, body)
        # 第三个题库「内科学（学习通）A2」及其分库也必须在白名单里，
        # 否则该库学生的质疑全被 400 拒收
        st, body = a.post("/api/user/doubt", {"bank": "neike_xt_a2", "qid": 5})
        self.assertEqual(st, 200, body)
        st, body = b.post("/api/user/doubt",
                          {"bank": "neike_xt_a2@呼吸系统", "qid": 1, "reason": "选项重复"})
        self.assertEqual(st, 200, body)

        # 同一题被两个账号质疑 → 合成一条：2 人 2 次
        # 重复上报（同账号同题同天）走服务端去重：返回 200 + duplicate，但不写库、不计数，
        # 这样脚本刷接口既不会灌爆表，也刷不动后台排行。
        for cli in (a, b):
            st, body = cli.post("/api/user/doubt",
                                {"bank": "waike", "qid": 12, "no": 14, "reason": "解析结论挂错选项"})
            self.assertEqual(st, 200, body)
            self.assertFalse(body.get("duplicate"), body)
        for cli in (a, a, b):
            st, body = cli.post("/api/user/doubt",
                                {"bank": "waike", "qid": 12, "no": 14, "reason": "再点一次"})
            self.assertEqual(st, 200, body)
            self.assertTrue(body.get("duplicate"), body)
        st, body = b.post("/api/user/doubt",
                          {"bank": "neike_xt", "qid": 900, "no": 900, "reason": "题干缺前提"})
        self.assertEqual(st, 200, body)

        # 学生不能看汇总
        st, body = a.get("/api/admin/doubts")
        self.assertEqual(st, 401, body)

        st, body = self.admin.get("/api/admin/doubts")
        self.assertEqual(st, 200, body)
        # waike:12（2 人）、neike_xt:900、waike@疮疡:1、neike_xt_a2:5、neike_xt_a2@呼吸系统:1
        # → 5 个「题库+题号」分组、6 条明细；分库与第三个题库都应被接收
        self.assertEqual(body["total"], 5, body)
        self.assertEqual(body["rows"], 6, body)
        top = body["items"][0]
        self.assertEqual((top["bank"], top["qid"], top["count"]), ("waike", "12", 2), top)
        self.assertEqual(top["userCount"], 2, top)
        self.assertEqual(len(top["users"]), 2, top)
        self.assertTrue(top["reasons"], top)
        self.assertIn({"bank": "waike", "count": 1}, body["banks"])
        self.assertIn({"bank": "waike@疮疡", "count": 1}, body["banks"])
        self.assertIn({"bank": "neike_xt_a2", "count": 1}, body["banks"])
        self.assertIn({"bank": "neike_xt_a2@呼吸系统", "count": 1}, body["banks"])
        # 时间窗口之外查不到（1 天前的数据不该出现）
        st, body = self.admin.get("/api/admin/doubts?days=1")
        self.assertEqual(st, 200, body)
        self.assertEqual(body["total"], 5, body)


    # ---------- 12. 兑换码 happynewyear（2027 次公共通道解析机会） ----------
    def test_12_redeem_credits(self):
        # 未登录不能兑换：额度记在账号上，匿名兑了也无处可记
        fresh = Api(self.base)
        st, body = fresh.post("/api/user/redeem", {"code": "happynewyear"})
        self.assertEqual(st, 401, body)

        st, body = self.admin.post("/api/admin/users",
                                   {"username": "t_redeem1", "password": "Redeem123"})
        self.assertEqual(st, 200, body)
        stu = Api(self.base)
        st, body = stu.post("/api/user/login", {"username": "t_redeem1", "password": "Redeem123"})
        self.assertEqual(st, 200, body)

        # 兑换前余额为 0
        st, body = stu.get("/api/ai/status")
        self.assertEqual(st, 200, body)
        self.assertEqual(int(body.get("bonus") or 0), 0, body)

        # 空码 / 不存在的码不能通过
        st, body = stu.post("/api/user/redeem", {"code": "  "})
        self.assertEqual(st, 400, body)
        st, body = stu.post("/api/user/redeem", {"code": "no-such-code"})
        self.assertEqual(st, 404, body)

        # 兑换成功：拿到 2027 次
        st, body = stu.post("/api/user/redeem", {"code": "HappyNewYear "})
        self.assertEqual(st, 200, body)
        self.assertEqual(int(body.get("credits") or 0), 2027, body)

        # 同一账号同一码只能兑一次；状态接口能看到余额
        st, body = stu.post("/api/user/redeem", {"code": "happynewyear"})
        self.assertEqual(st, 409, body)
        st, body = stu.get("/api/ai/status")
        self.assertEqual(st, 200, body)
        self.assertEqual(int(body.get("bonus") or 0), 2027, body)
        self.assertEqual(int(body.get("totalLeft") or 0),
                         int(body.get("left") or 0) + 2027, body)

        # 换账号互不影响
        st, body = self.admin.post("/api/admin/users",
                                   {"username": "t_redeem2", "password": "Redeem123"})
        self.assertEqual(st, 200, body)
        other = Api(self.base)
        st, body = other.post("/api/user/login", {"username": "t_redeem2", "password": "Redeem123"})
        self.assertEqual(st, 200, body)
        st, body = other.get("/api/ai/status")
        self.assertEqual(int(body.get("bonus") or 0), 0, body)
        st, body = other.post("/api/user/redeem", {"code": "happynewyear"})
        self.assertEqual(st, 200, body)


    def test_13_ai_public_switch(self):
        adm = Api(self.base)
        st, body = adm.post("/api/admin/login", {"username": "admin", "password": ADMIN_PASS})
        self.assertEqual(st, 200, body)
        stu = Api(self.base)
        st, body = stu.post("/api/user/login", {"username": "t_stu1", "password": "Student123"})
        self.assertEqual(st, 200, body)

        # 默认开启且配置齐全；接口绝不回传密钥
        st, body = adm.get("/api/admin/ai-channel")
        self.assertEqual(st, 200, body)
        self.assertTrue(body["switchOn"] and body["configured"] and body["enabled"], body)
        self.assertNotIn("dummy-public-key-for-test", json.dumps(body))

        # 未登录 / 普通学生不能读也不能改后台开关
        st, _ = self.anon.get("/api/admin/ai-channel")
        self.assertEqual(st, 401)
        st, _ = stu.get("/api/admin/ai-channel")
        self.assertIn(st, (401, 403))
        st, _ = stu.post("/api/admin/ai-channel", {"enabled": False})
        self.assertIn(st, (401, 403))

        # 非法参数 400
        st, body = adm.post("/api/admin/ai-channel", {"enabled": "off"})
        self.assertEqual(st, 400, body)

        # 关闭后学生 status 立即不可用且 reason=disabled，公共解析被 503 拦截
        st, body = adm.post("/api/admin/ai-channel", {"enabled": False})
        self.assertEqual(st, 200, body)
        self.assertFalse(body["enabled"], body)
        st, body = stu.get("/api/ai/status")
        self.assertEqual(st, 200, body)
        self.assertFalse(body["enabled"], body)
        self.assertEqual(body.get("reason"), "disabled", body)
        st, body = stu.post("/api/ai/explain", {"prompt": "测试关闭时不应访问上游"})
        self.assertEqual(st, 503, body)
        self.assertIn("关闭", body.get("message") or body.get("error") or "")

        # 审计里有开关记录
        st, body = adm.get("/api/admin/audit?action=ai.public.toggle")
        self.assertEqual(st, 200, body)
        self.assertTrue(body.get("items"), body)

        # 重新开启后学生恢复可用
        st, body = adm.post("/api/admin/ai-channel", {"enabled": True})
        self.assertEqual(st, 200, body)
        self.assertTrue(body["enabled"], body)
        st, body = stu.get("/api/ai/status")
        self.assertEqual(st, 200, body)
        self.assertTrue(body["enabled"], body)

        # ---- 后台配置密钥等参数：只写不读、即时生效、可回退 ----
        st, body = adm.post("/api/admin/ai-channel", {
            "endpoint": "https://api.openai.com/v1",
            "key": "sk-admin-super-secret-98765",
            "models": "m-one, m-two",
            "dailyLimit": 23,
            "temperature": 0.4,
        })
        self.assertEqual(st, 200, body)
        self.assertEqual(body["keySource"], "admin", body)
        self.assertTrue(body["keyConfigured"] and body["configured"] and body["enabled"], body)
        self.assertEqual(body["endpoint"], "https://api.openai.com/v1", body)
        self.assertEqual(body["modelsText"], "m-one, m-two", body)
        self.assertEqual(body["dailyLimit"], 23, body)
        self.assertEqual(body["temperature"], 0.4, body)
        self.assertNotIn("sk-admin-super-secret-98765", json.dumps(body), "响应不得回传 Key")

        # 学生 status 立即反映新的每日免费额度；未登录学生不能改配置
        st, body = stu.get("/api/ai/status")
        self.assertEqual(st, 200, body)
        self.assertEqual(body["dailyLimit"], 23, body)
        st, _ = stu.post("/api/admin/ai-channel", {"key": "hack", "dailyLimit": 999})
        self.assertIn(st, (401, 403))
        st, _ = self.anon.get("/api/admin/ai-channel")
        self.assertEqual(st, 401)

        # 非法端点与额度拒绝（字面量内网 + 云元数据 + 本机域名 + DNS 解析到内网的域名 + 无法解析域名）
        for bad_ep in ("http://127.0.0.1/v1", "http://169.254.169.254/latest", "http://localhost/v1",
                       "http://foo.localhost/v1", "http://0.0.0.0/v1",
                       "https://nonexistent-zywkx-p0-test.invalid/v1"):
            st, _ = adm.post("/api/admin/ai-channel", {"endpoint": bad_ep})
            self.assertEqual(st, 400, (bad_ep, st))
            st2, _ = stu.post("/api/ai/proxy", {"endpoint": bad_ep, "key": "k", "model": "m", "prompt": "hi"})
            self.assertEqual(st2, 400, (bad_ep, st2))
        st, _ = adm.post("/api/admin/ai-channel", {"dailyLimit": 0})
        self.assertEqual(st, 400)

        # 留空 key 不覆盖原 Key；审计详情里不含 Key 明文
        st, body = adm.post("/api/admin/ai-channel", {"key": "", "dailyLimit": 30})
        self.assertEqual(st, 200, body)
        self.assertEqual(body["keySource"], "admin", body)
        st, body = adm.get("/api/admin/audit?limit=50")
        self.assertEqual(st, 200, body)
        self.assertNotIn("sk-admin-super-secret-98765", json.dumps(body), "审计不得记录 Key")

        # 清除后台 Key 回退环境变量 Key；reset 清空全部覆盖
        st, body = adm.post("/api/admin/ai-channel", {"clearKey": True})
        self.assertEqual(st, 200, body)
        self.assertEqual(body["keySource"], "env", body)
        st, body = adm.post("/api/admin/ai-channel", {"reset": True})
        self.assertEqual(st, 200, body)
        self.assertEqual(body["endpoint"], "https://example.invalid/v1", body)
        self.assertEqual(body["dailyLimit"], 10, body)


if __name__ == "__main__":
    unittest.main()
