# 中医外科学 · 抽题练习（zywkx-quiz）

把《中医外科学》与内科学等题库（共 **11867 道题**）做成一个手机上随手刷的小应用：拆题、判分、给解析、记错题，再叠加账号进度同步、模拟考试和管理员数据后台。

面向「考前一个月、碎片时间刷几题」的场景，所以前端是**零依赖单文件网页**（原生 HTML/CSS/JS 拼成一个 `index.html`），后端是**纯 Python 标准库**（`http.server` + `sqlite3`/PostgREST），不需要装任何第三方包。

> 当前分支 **main**（与 `backup-selfhost` 同步）· 版本 **v4.0.0** · 改动见 [CHANGELOG.md](CHANGELOG.md)

## 快速开始

```bash
python app/build.py                 # 生成 site/（含 index.html 与 admin.html）
python server.py --host 0.0.0.0 --port 8080 --db data/app.db
```

- 用户端 `/`，管理后台 `/admin.html`
- 首次启动**不再有固定默认密码**：服务端自动生成一次性随机密码，只在启动日志打印一次（可用 `ZYWKX_ADMIN_USER` / `ZYWKX_ADMIN_PASS` 覆盖；`admin123` 这类弱默认值会被拒绝并改回随机密码）。首次登录强制改密，改密后其他设备的管理员会话立即失效
- 账号由管理员发放（学号 + 6 位初始密码），用户首次登录后到「我的 → 账号安全」改密
- 登录保护：管理员与用户登录都按「IP + 账号」限速，10 分钟内失败 5 次锁定 10 分钟；管理员登录/改密/新增/导入/停用/重置密码/强制下线全部写操作审计

用 Mise 工程协议（`mise.toml`）时：

```bash
mise run build    # python3 app/build.py
mise run dev      # 本地预览：0.0.0.0:3015，SQLite 存 data/dev.db
mise run test     # 后端接口单测（临时 SQLite + 真实 HTTP，9 个用例）
mise run start    # 生产启动：${PORT:-9000}
```

## 目录结构

```
app/
  src/*.js              前端源码，12 个模块按文件名序拼接
  01-core … 12-exam     基础/DOM → 状态 → 检索 → AI → 手柄 → 外观 → 渲染
                        → 收藏 → 绑定 → 云端同步 → 功能 → 模考与自检
  template.html         用户端模板（占位 /*__APP_JS__*/ /*__DATA__*/）
  admin_template.html   管理后台模板（占位 /*__QIDX__*/ /*__BANKS__*/）
  build.py              构建：题库 → site/ + docs/ + 启动页 + PWA 资源
  build_offline.py      构建离线单文件版 offline/*.html
  smoke.py              冒烟：构建 + 无头浏览器跑 ?selftest=1（86 项断言）
  VERSION / notice.json 版本号单一来源与更新公告
server.py               后端：静态托管 + 全部 API + 双存储（SQLite / Supabase）
tests/                  后端接口单测（unittest，无第三方依赖）
banks/ explain/ extract/ 题库与解析源数据（由 PDF/脚本生成，不手改 JSON）
deploy/                 Meoo 云库建表 SQL、状态函数与部署踩坑记录
migrations/             云库迁移脚本
.github/workflows/      CI：构建 + 单测 + 发布 GitHub Pages
```

**构建产物不入库**（v3.8.4 起）：

| 目录 | 产出 | 去向 |
|---|---|---|
| `site/` | 用户端 + 管理后台 + `banks/*.json` + PWA | Meoo 容器部署（`mise run start`） |
| `docs/` | 只有客户端，注入 `window.__DEMO__` | GitHub Actions 发布到 Pages |
| `offline/` | 单文件离线版（内嵌全部题目） | CI artifact，需要时挂 Releases |

本地跑过 `python app/build.py` 就能看到这些目录，但 `.gitignore` 已排除——改源码后重新构建即可，别提交产物。

## 技术栈

前端：原生 HTML / CSS / JavaScript，无框架、无打包器，产物是一段自包含的 HTML（题库按库懒加载，`site/banks/<id>.json`）。

后端：`server.py`，Python 标准库 `ThreadingHTTPServer`，**双存储实现同一套接口**——

- `SQLiteStore`：本地/自建 VPS，文件 `data/app.db`
- `SupabaseStore`：Meoo Cloud PostgreSQL，走 PostgREST（`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`）
- `make_store()` 检测到两个环境变量就用云库，否则用 SQLite

认证：PBKDF2-SHA256 密码哈希 + HttpOnly Cookie 会话（30 天）。进度保存走数据库函数 `save_quiz_state` 做库内原子版本校验（`baseRev` 乐观锁，冲突返回 409），不靠「先读后写」——云库读有 1–2 秒复制延迟。

## 接口

| 类型 | 接口 |
|---|---|
| 用户 | `POST /api/user/login`、`GET /api/user/me`、`POST /api/user/logout`、`POST /api/user/change-password` |
| 进度 | `GET /api/state`、`PUT /api/state`（body 带 `baseRev`，冲突 409） |
| 管理 | `POST /api/admin/login\|logout\|change-password`、`GET /api/admin/me\|stats\|users\|audit`、`POST /api/admin/users`、`POST /api/admin/users/import`、`POST /api/admin/users/:name/disable\|enable\|reset-password\|revoke-sessions` |
| AI 解析 | `GET /api/ai/status`、`POST /api/ai/explain`（服务端代理 SSE，密钥只在环境变量里） |
| 健康 | `GET /api/health`（含 `store` 字段） |

> 用户认证接口刻意放在 `/api/user/*` 而不是 `/api/auth*`：Meoo 网关会拦截所有 `/api/auth*` 路径并直接返回 500。

## 多题库

| 题库 | 题量 | 解析 | 分库 |
|---|---|---|---|
| 中医外科学 | 1325 | 全 | 疮疡 · 乳房 · 皮肤病 · 肛肠 · 泌尿男科 · 周围血管 · 外伤 · 急腹症 · 瘿瘤岩 |
| 内科学（学习通） | 2341 | AI 生成（全） | 呼吸 776 / 循环 300 / 消化 386 / 泌尿 339 / 血液 139 / 内分泌 297 / 风湿 72 / 中毒 32 |
| 内科学（学习通）A2 | 1366 | AI 生成（全） | 呼吸 357 / 循环 299 / 消化 299 / 泌尿 179 / 血液 66 / 内分泌 51 / 风湿 56 / 中毒 59 |
| 中医外科学（学习通） | 2233（单选） | 全 | 总论 433 / 疮疡疾病 187 / 皮肤病 641 / 肛肠疾病 179 / 瘿瘤岩 233 / 其他疾病、周围血管病 371 / 乳房疾病 82 / 病案题 107 |
| 中医外科学（学习通）多选 | 179（多选） | 全 | 总论 81 / 疮疡疾病 25 / 肛肠疾病 19 / 瘿瘤岩 10 / 其他疾病、周围血管病 30 / 乳房疾病 14 |
| 中医外科学（新） | 2881（单选 2880 + 多选 1） | 全 | 单选1 506 / 单选2 506 / 单选3 507 / 单选4 502 / 单选5 507 / 单选6 353 |
| 中医外科学（增量） | 1522（单选 1521 + 多选 1） | 全 | 单选1 299 / 单选2 281 / 单选3 273 / 单选4 250 / 单选5 250 / 单选6 169 |

登录后先进题库选择页；每个题库（以及每个分库）各自独立统计进度、错题、收藏、模考与打卡。

多选题在题目里带 `ans`（升序 0 基正确项数组）+ `multi: 1`：点选项只切换勾选、可多选，点「提交」后按集合完全相等判分，漏选/多选都算错；错题本、收藏夹、模考、导出与 AI 解析提示词都已按多选处理。

## 功能

### 练习

- 随机抽题，只显示题干与 A–E 选项，提交后立即判对错并展开「你的选择 / 正确答案 / 解析」
- **极速模式**（默认关闭）：点选项直接判分；下面还有独立的「答对自动下一题」（默认关闭）
- **背题模式**：直接标出正确项、常驻解析、按题号翻题，可标「已背过」并只看未背过的
- **上一题回看**：最多回退 5 题，读内存快照，不影响统计与错题本
- 「不会，直接看答案」跳过作答，但该题计入错题本
- 同一轮内不重复出题；连对 Combo 撒花（5/10/15/20…）；连续刷题 30 分钟弹休息提醒
- 键盘：`A`–`E` 选项、`Enter` 提交/下一题、`N` 不会、`←`/`→` 回看
- 收藏夹、题库检索、错题导出（可打印 HTML）、错题重练与间隔复习（1/2/4/7/15 天）

### 模拟考试

20/50/100 题 × 20/40/60 分钟自由组卷；倒计时、答题卡跳题、超时自动交卷；交卷后按百分制给分并列出错题解析。存档按 `账号 + 题库` 隔离，缺图题不进卷。

### 我的

每日目标与 8 周打卡热力日历、连续打卡、薄弱板块雷达（可一键进入该板块专项）、深色模式与三档字号、昵称、题目报错、进度备份导出/导入、赞助开发者（完全自愿）、PWA 添加到桌面、手柄控制。

### AI 增强解析

解析下方的「✨ AI 增强解析」按需生成更细的解析（流式）。

- 公共通道由 `server.py` 代理：`ZYWKX_AI_ENDPOINT` / `ZYWKX_AI_KEY` / `ZYWKX_AI_MODEL` / `ZYWKX_AI_DAILY_LIMIT`（默认 10）。任一缺失即通道未开启，前端显示「未配置」而不会报错。**前端不含任何端点/密钥/模型**
- 额度在服务端按「日期 + 账号」记账；客户端只在收到 429 时提示额度用完
- 也可以在「我的 → 我的 AI API」填自己的 OpenAI 兼容端点，Key 只存本机、不上传、不随备份导出

### 手柄（内测 Alpha）

十字键选选项、A 提交/下一题、B 不会、X 报错、Y 切换极速、LB/RB 切板块、Start 下一题。默认关闭。

## 开发与测试

```bash
python app/build.py                                     # 构建（含题库结构校验、版本一致性校验）
python app/smoke.py                                     # 冒烟：无头浏览器跑 ?selftest=1
python -m unittest discover -s tests -v                 # 后端接口单测
python server.py --port 8080 --site site                # 本地起服务
```

- `smoke.py` 在缺 Edge/Chrome 的机器上可用 `CHROME_PATH` / `EDGE_PATH` 指定浏览器
- 后端单测会自己拉一个临时 SQLite + 随机端口，覆盖：未登录 401 与非管理员越权、登录 5 次失败锁定 429、重复账号 409、批量导入（全无效 → 400 带明细 / 有效行 → 200 且能登录）、乐观锁 409 带云端 state、停用踢下线与启用恢复、改密撤销其它会话
- CI（`.github/workflows/pages.yml`）在每次 push / PR 跑「构建 + 单测」，main 上再把 `docs/` 发布到 GitHub Pages、把离线版作为 artifact 上传
- 版本号只改 `app/VERSION`，并让 `CHANGELOG.md` 顶条与 `app/notice.json` 的 `version` 保持一致（不一致构建直接失败）；README 里的版本号由构建自动改写

## 部署

- **Meoo（推荐）**：`mise.toml` 已按 server 模式配好（`port = 9000`），生产自动用 Meoo Cloud PostgreSQL，本地预览用 SQLite。细节与云库建表见 [`deploy/README.md`](deploy/README.md)
- **自建服务器**：`deploy/install.sh` + Nginx/HTTPS 反代；HTTPS 下设 `ZYWKX_COOKIE_SECURE=1`。备份 `data/app.db` 即可
- **GitHub Pages 演示站**：由 Actions 构建 `docs/` 发布，**纯前端、不连云端**，进度只存浏览器 localstorage。首次需在仓库 Settings → Pages 把 Source 选成「GitHub Actions」
- **离线单文件版**：CI artifact 里的 `offline/*.html`，双击即用；无登录无同步，进度存 localStorage，报错与反馈走邮件

## 接入新题库

1. 新建 `banks/<id>/questions.json`：`[{"id":1,"no":1,"stem":"…","options":["…"],"answer":2,"set":"呼吸A1"}]`（`id` 只需库内唯一，`no` 是原卷题号）
2. 解析放 `banks/<id>/explain/*.txt`，每行 `题号<TAB>解析文本`
3. 在 `app/build.py` 的 `BANKS` 里加一项（`id/name/short/seal/desc/qfile/xdir/topics`，可选 `units` 做分库、`optional` 允许缺文件）
4. `python app/build.py`——题库校验（结构/选项/答案/解析覆盖率）不通过会直接失败，`--allow-missing-explain` 可放宽

## 约定与踩坑

- `site/`、`docs/`、`offline/` 是构建产物：**改源码后重新构建，不要手改产物，也不要提交它们**
- 云库读有 1–2 秒复制延迟：登录查用户/校验会话有短暂重试，进度保存必须走库函数
- `/api/*` 一律不进 Service Worker 缓存（否则会串号/看到旧数据）
- 题库内容版权归原作者与出版方所有，本仓库仅作个人学习与刷题工具，请勿商用

## License

代码采用 [MIT License](LICENSE)。题库内容（`extract/`、`explain/`、`banks/`）不在授权范围内。
