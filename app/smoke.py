# -*- coding: utf-8 -*-
"""冒烟测试：先构建（含题库校验），再用无头浏览器跑 ?selftest=1 并核对结果。

用法：
    python app/smoke.py
退出码 0 = 通过。
"""
import http.server
import html as html_mod
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading

ROOT = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.dirname(ROOT)
SITE = os.path.join(BASE, "site")

BROWSERS = [
    os.environ.get("EDGE_PATH", ""),
    os.environ.get("CHROME_PATH", ""),
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
]


def find_browser():
    for c in BROWSERS:
        if c and os.path.exists(c):
            return c
    raise SystemExit("找不到 Edge / Chrome，可设 EDGE_PATH 或 CHROME_PATH 环境变量")


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def main():
    # 1) 构建（内部含题库结构校验、版本一致性校验）
    r = subprocess.run([sys.executable, os.path.join(ROOT, "build.py")],
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    tail = (r.stdout or "").strip().splitlines()
    print(tail[-1] if tail else "")
    if r.returncode != 0:
        print(r.stderr or r.stdout)
        print("SMOKE FAIL (build)")
        sys.exit(1)

    # 2) 起一个临时静态服务
    srv = http.server.ThreadingHTTPServer(
        ("127.0.0.1", 0), lambda *a, **k: Quiet(*a, directory=SITE, **k)
    )
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    # 3) 无头浏览器跑自检页
    exe = find_browser()
    prof = tempfile.mkdtemp(prefix="zywkx-smoke-")
    url = "http://127.0.0.1:%d/index.html?selftest=1" % port
    cmd = [exe, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
           "--disable-extensions", "--user-data-dir=" + prof,
           "--virtual-time-budget=8000", "--dump-dom", url]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8",
                             errors="replace", timeout=90).stdout or ""
    except subprocess.TimeoutExpired:
        out = ""
    finally:
        # 临时浏览器配置目录要回收：每跑一次冒烟都留几十 MB 在 /tmp 里会慢慢堆起来
        shutil.rmtree(prof, ignore_errors=True)
    srv.shutdown()

    m = re.search(r"<title>([^<]*)</title>", out)
    title = m.group(1) if m else "(no title)"
    print("title:", title)
    pre = re.search(r'<pre id="selftest">(.*?)</pre>', out, re.S)
    if pre:
        print(html_mod.unescape(pre.group(1)).strip())
    ok = title.startswith("SELFTEST-PASS")
    print("SMOKE", "PASS" if ok else "FAIL")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
