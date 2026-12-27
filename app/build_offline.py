# -*- coding: utf-8 -*-
"""构建离线单文件版：无需云服务、无需登录、内置全部题库，单 HTML 可直接双击打开。

用法：
    python app/build.py            # 先生成最新 site/index.html 与 site/banks/*.json
    python app/build_offline.py    # 输出 offline/中医外科学-抽题练习-离线版.html

设计：
- 注入 window.__OFFLINE__ = true，跳过云 SDK / 登录 / 同步 / 反馈 / AI / PWA，仅用 localStorage。
- 把 3 个题库的全部题目（5032 题）内嵌进 DATA，页面不发任何网络请求。
- 赞助图片以 data URI 内嵌，离线也能显示。
- 不嵌入公共 AI 通道地址与 Key（离线版不含 AI 解析）。
"""
import base64
import json
import os
import re

ROOT = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.dirname(ROOT)
SITE = os.path.join(BASE, "site")
OUT_DIR = os.path.join(BASE, "offline")
OUT_FILE = os.path.join(OUT_DIR, "中医外科学-抽题练习-离线版.html")

VERSION = open(os.path.join(ROOT, "VERSION"), encoding="utf-8").read().strip()
notice = json.load(open(os.path.join(ROOT, "notice.json"), encoding="utf-8"))
if notice.get("version") != VERSION:
    raise SystemExit("notice.json version %r != VERSION %r" % (notice.get("version"), VERSION))

site_index = open(os.path.join(SITE, "index.html"), encoding="utf-8").read()
# 从在线构建产物中取出题库元信息（名称、板块规则、分库、题量）
_mark_a = "const RAW_DATA = "
_mark_b = ";\nconst DATA ="
if _mark_a not in site_index or _mark_b not in site_index:
    raise SystemExit("找不到题库元信息，请先运行 python app/build.py")
a = site_index.index(_mark_a) + len(_mark_a)
b = site_index.index(_mark_b, a)
data = json.loads(site_index[a:b])

total = 0
for bank in data.get("banks", []):
    if not bank.get("ready", True):
        continue
    qfile = os.path.join(SITE, "banks", bank["id"] + ".json")
    if not os.path.exists(qfile):
        raise SystemExit("缺少题库文件: " + qfile)
    qs = json.load(open(qfile, encoding="utf-8")).get("questions", [])
    bank["questions"] = qs
    bank["count"] = len(qs)
    total += len(qs)
if not data.get("banks"):
    raise SystemExit("没有可用题库")

# 模板与前端源码
tpl = open(os.path.join(ROOT, "template.html"), encoding="utf-8").read()
src_files = sorted(
    os.path.join(ROOT, "src", f)
    for f in os.listdir(os.path.join(ROOT, "src"))
    if f.endswith(".js")
)
app_js = "".join(open(f, encoding="utf-8").read() for f in src_files)

# 不把公共 AI 通道带进离线文件：离线版一律显示「未配置」，用户要 AI 就在
# 「我的 → AI 增强解析」填自己的端点/Key（自 v3.8.1 起前端只剩 { proxy, available } 两个开关，
# 旧版这里按 endpoint/key/model 形状做替换，改版后正则匹配不到会直接 SystemExit）。
app_js, _n_ai = re.subn(
    r"var AI_DEFAULT = \{[^}]*\};",
    "var AI_DEFAULT = { proxy: false, available: false };",
    app_js,
    count=1,
)
if _n_ai != 1:
    raise SystemExit("未能清理 AI 默认通道配置")
app_js = re.sub(r'publishableKey: "[^"]*"', 'publishableKey: ""', app_js, count=1)


def js_json(obj):
    s = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    return s.replace("<", "\\u003c").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")


# 赞助图片内嵌为 data URI
sponsor = {}
sp_dir = os.path.join(ROOT, "assets", "sponsor")
for fn in ("wechat.jpg", "alipay.jpg", "mascot.jpg"):
    fp = os.path.join(sp_dir, fn)
    if not os.path.exists(fp):
        raise SystemExit("缺少赞助素材: " + fp)
    sponsor[fn] = "data:image/jpeg;base64," + base64.b64encode(open(fp, "rb").read()).decode("ascii")

head_inject = (
    "<script>\n"
    "window.__OFFLINE__ = true;\n"
    "window.__EMBED_SPONSOR__ = " + js_json(sponsor) + ";\n"
    'document.documentElement.classList.add("offline");\n'
    "</script>\n</head>"
)
if "</head>" not in tpl:
    raise SystemExit("template 缺少 </head>")
html = tpl.replace("</head>", head_inject, 1)

if "/*__APP_JS__*/" not in html:
    raise SystemExit("template 缺少 /*__APP_JS__*/ 占位")
html = html.replace("/*__APP_JS__*/", app_js)
if "/*__NOTICE__*/" not in html:
    raise SystemExit("template 缺少 /*__NOTICE__*/ 占位")
html = html.replace("/*__NOTICE__*/", js_json(notice))
if "/*__DATA__*/" not in html:
    raise SystemExit("app 缺少 /*__DATA__*/ 占位")
html = html.replace("/*__DATA__*/", js_json(data))
if "/*__DATA__*/" in html or "/*__APP_JS__*/" in html or "/*__NOTICE__*/" in html:
    raise SystemExit("仍有未替换的占位符")
html, _ = re.subn(r'var VER = "[^"]*"', 'var VER = "%s"' % VERSION, html, count=1)
html, _ = re.subn(r'(id="verTxt">)v[^<]*(</span>)', r"\g<1>v%s\g<2>" % VERSION, html, count=1)

os.makedirs(OUT_DIR, exist_ok=True)
open(OUT_FILE, "w", encoding="utf-8", newline="\n").write(html)
print("offline banks: %d (%s)" % (len(data["banks"]), ", ".join("%s=%d" % (x["id"], x["count"]) for x in data["banks"])))
print("offline total: %d" % total)
print("version: %s (offline)" % VERSION)
print("output: %s (%d KB)" % (OUT_FILE, os.path.getsize(OUT_FILE) // 1024))
