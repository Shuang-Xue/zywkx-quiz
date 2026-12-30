# AGENTS.md — 项目上下文（给 AI 协作者 / Meoo 内置 AI 的记忆）

> 本文件是「中医外科学 · 抽题练习」的项目记忆：项目是什么、怎么跑、哪些坑已经踩过、哪些不能动。
> 在这个项目里做任何修改前先读完本文件；改动后同步更新本文件与 `CHANGELOG.md`。

## 1. 项目概览

- **项目**：中医外科学抽题练习（Meoo 项目 `zywkx-quiz`，项目 ID `vmez5q7jz4bs`）
- **线上地址**：<https://vmez5q7jz4bs.meoo.fun>　用户端 `/`，管理后台 `/admin.html`
- **用户**：医学院学生考前刷题。3 个题库共 **5032 题**，账号由管理员发放（学号 + 6 位初始密码）
- **管理员**：`admin`（后台 `/admin.html` 右侧「改密码」修改；不能用代码/文档记录真实密码）
- **交流语言**：简体中文

## 2. 技术栈与目录（重要：只改源文件，不改产物）

零第三方依赖：前端是原生 JS 拼成单文件 HTML，后端是 **Python 标准库**（`http.server` + `urllib`/`sqlite3`）。

| 路径 | 说明 |
|---|---|
| `app/src/01-core.js` … `12-exam.js` | 前端源码（12 个模块按文件名顺序拼接） |
| `app/template.html` | 用户端 HTML 模板（含 `/*__APP_JS__*/` 等占位） |
| `app/admin_template.html` | 管理后台模板（占位 `/*__QIDX__*/` `/*__BANKS__*/`） |
| `app/build.py` | 构建脚本：题库 → `site/`、`site/admin.html`、`site/banks/*.json`、PWA 资源、`docs/` |
| `app/build_offline.py` | 生成离线单文件版 `offline/中医外科学-抽题练习-离线版.html` |
| `app/notice.json` + `app/VERSION` | 版本号（当前 4.0.0）与更新公告（`version` 必须等于 `VERSION`） |
| `app/pwa/` | `manifest.json`、`sw.js`（学生端）、`admin-manifest.json`（管理端）、图标 |
| `server.py` | 后端：静态托管 `site/` + 全部 API + 双存储（SQLite / Supabase） |
| `banks/` `explain/` | 题库源数据与解析（由脚本生成，不要手改 JSON） |
| `site/` `docs/` `offline/` | **构建产物，勿手改，也不进版本库**（v3.8.4 起 `.gitignore`）；`docs/` 是 GitHub Pages 客户端版（不含 admin） |
| `deploy/meoo_schema.sql`、`deploy/meoo_state_fn.sql`、`deploy/README.md` | 云数据库建表/函数 SQL 与部署踩坑记录 |
| `mise.toml`、`.dockerignore` | Meoo 部署协议（`tasks.build/dev/start`，`[meoo.deploy] mode="server" port=9000`） |

前端模块职责：`01-core` 基础/DOM 助手，`02-state` 状态与持久化，`03-search` 全库检索/错题导出，`04-ai` AI 增强解析与体验额度/兑换码，`05-client` 手柄与 PWA 注册，`06-appearance` 主题字号，`07-render` 渲染，`08-marks` 收藏，`09-bindings` 事件绑定，`10-cloud` 登录/同步，`11-features` 每日战报/赞助弹窗/更新公告/我的页，`12-exam` 报错/模拟考试/自检（`?selftest=1`）/启动。

## 3. 构建与发布

```bash
python app/build.py       # 改完前端/题库必须重新构建（生成 site/ 与 docs/，产物不入库）
python app/smoke.py       # 冒烟自检（无头浏览器跑 ?selftest=1），必须 PASS
# 沙箱里 Chromium 需要 --no-sandbox，直接跑会得到 title: (no title) / SMOKE FAIL：
# 用 wrapper 转一手 → printf '#!/bin/sh\nexec /usr/bin/chromium --no-sandbox --disable-dev-shm-usage "$@"\n' > tmp/chromium-ns.sh
#                  chmod +x tmp/chromium-ns.sh && CHROME_PATH=$PWD/tmp/chromium-ns.sh python app/smoke.py
python -m unittest discover -s tests -v   # 后端接口单测（临时 SQLite + 真实 HTTP），必须 OK
python server.py --port 8080 --site site   # 本地起服务（默认 SQLite: data/app.db）
meoo deploy --force       # 发布到 Meoo（server 容器）；偶发 FC ReadTimeout 直接重试一次
```

- Git 分支：`backup-selfhost`（当前线上分支，GitHub `Shuang-Xue/zywkx-quiz`）。**`main` 已于 v3.8.1 起与 `backup-selfhost` 同步**（两者指向同一提交），旧 main（v3.6.0）存档为 `archive/main-v3.6.0`，需要回看历史就切这个分支。其他分支是旧版/离线版，不要合并。
- 部署后验证：`GET /api/health` 应返回 `"store":"supabase"`；再抽查首页与 `/admin.html` 200。
- **只改 `app/`、`server.py`、`deploy/` 等源文件，不要手改 `site/`、`docs/`**（构建会覆盖）。

## 4. 后端架构与数据

- **存储双实现**（接口一致）：`SQLiteStore`（本地/阿里云 VPS，文件 `data/app.db`）与 `SupabaseStore`（Meoo 云 PostgreSQL，经 PostgREST REST，用 `SUPABASE_SERVICE_ROLE_KEY`）。`make_store()` 检测到 `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` 自动用 Supabase。
- **数据表**：`admins`、`users(username, display_name, password_hash, must_change_password, created_at, last_login_at)`、`sessions(token_hash, kind, username, expires_at)`、`quiz_state(owner_id, state, rev, updated_at)`。
- **认证**：PBKDF2-SHA256 密码哈希；HttpOnly Cookie 会话（30 天）；首次登录 `must_change_password=1` → 前端弹窗引导到「我的 → 账号安全」改密，改密后其它会话失效。
- **接口**：
  - 用户：`POST /api/user/login`、`GET /api/user/me`、`POST /api/user/logout`、`POST /api/user/change-password`
  - 进度：`GET /api/state`、`PUT /api/state`（body 带 `baseRev`；原子校验并 `rev+1`；版本不一致返回 **409** + 云端 `state`/`rev`）
  - 管理：`POST /api/admin/login|logout|change-password`、`GET /api/admin/me|stats|users|audit`、`POST /api/admin/users`、`POST /api/admin/users/import`、`POST /api/admin/users/:name/disable|enable|reset-password|revoke-sessions`
  - `GET /api/health`（含 `store` 字段）
- **401 语义（v3.7.2）**：`GET /api/state` 未登录返回 401「请先登录」是设计如此（不是错误）。前端 `handleSessionExpired()`（`app/src/10-cloud.js`）在 `syncOnLogin` / `pushNow` / `pullRemote` 收到 401 时清 `currentUser`、停重试、回登录页并提示「登录状态已过期，请重新登录」；**不要**把 401 当网络失败去 `scheduleRetry()`，否则会卡在假登录态一直刷「同步失败」。
- **后台统计口径（v3.6.1）**：`bank_totals_from_state()` 按父库聚合——已练 = `used` 题号去重并集，作答/答对 = `qstats` 逐题 `a`/`c` 累加，错题 = `mistakes` 键去重。**不要**再把父库与 `父库@分库` 的 `totals` 相加：分库与总库共用同一批题号，会重复计数（历史 bug：马雪婧累计刷题量虚高到 9101，全站 10 人受影响）。缺 `qstats` 的 v1 单题库状态才回退用 `totals`。
- **后台安全约定（v3.5.0）**：管理员首次启动**不写死默认密码**，自动生成一次性随机密码只打印到启动日志一次（`ZYWKX_ADMIN_PASS` 可覆盖，`admin123` 等弱默认值会被拒绝）；初始化写 `audit_log` 的 `admin.bootstrap`，`admin_must_change()` 据此判定「待改密」，后台弹出不可取消的改密弹窗。管理员与用户登录都按「IP+账号」限速（`LOGIN_MAX_FAILS=5` / `LOGIN_LOCK=600`，返回 429）；管理员改密后用 `delete_user_other_sessions` 撤销其他会话。`user_flags`（停用）、`audit_log`（审计）是新增表，不改 `users/admins`；云库需执行 `migrations/20261220_admin_hardening.sql`，未建表时审计写入被吞、停用名单为空，服务仍可用。批量导入走 `prepare_items()` 全量校验 + `create_users_bulk()`（SQLite 单事务，Supabase 逐条并如实回报部分成功）；`/api/admin/users` 支持 `q/page/size` 与有效会话数，`/api/admin/stats` 有 30 秒缓存（写操作后 `invalidate_stats_cache()`）。
- **进度同步**：`PUT /api/state` 用 `baseRev` 乐观并发；SQLite 用 `BEGIN IMMEDIATE` 事务；Supabase 调用数据库函数 `save_quiz_state(p_owner_id, p_owner_name, p_state, p_base_rev, p_updated_at)` 在库内原子判断（`SECURITY DEFINER`，仅 `service_role` 可执行）。**不要改回「先 GET 再 PUT」**，云端读有延迟。
- **题库**：`app/build.py` 的 `BANKS` 配置：`waike` 1325、`neike_xt` 2341、`neike_xt_a2` 1366、`waike_xt` 2233（中医外科学（学习通）· 单选）、`waike_xt_m` 179（中医外科学（学习通）多选）。虚拟分库 id 形如 `父库@分库名`（`BANK_MAP`），`fimg` 标记缺图题。新库的源数据由 `app/import_waike_xt.py` 从原始 JSON 切成单选/多选两棵树（含分章 `units`）。
- **多选题数据模型（v4.0.0 起正式发布，勿回退成单选题假设）**：多选题在题目里存 `ans`（升序去重的 0 基正确项数组，2–6 个）+ `multi: 1`，`answer` 仍等于 `ans[0]` 兼容旧逻辑；`build.py` 的 `validate_bank()` 校验 `ans` 范围/去重/升序、`answer === ans[0]`、`multi == 1` 必须有 `ans`。前端判分与展示**一律**走 `app/src/01-core.js` 的 `qAns` / `qMulti` / `pickedArr` / `ansEq` / `pickedHas` / `ansLetters` / `pickedText`（`LETTERS` 已到 A–F），不要再写 `picked === q.answer`。`st.picked` 多选是数组、单选是数字；多选点选只切换勾选，不自动判分（`settings.instant` 与手柄 A 键对多选都不提前 `submit()`），提交按集合完全相等判对（漏选/多选都算错）。`st.pickedPad` 记录最后一次勾选的下标，供液体玻璃胶囊定位。云端 `normalizeState()` 与错题归一化里 `picked` 必须同时接受 number 与 Array，否则多选答案同步后被吞成 `null`。

## 5. Meoo 平台踩坑（务必遵守）

1. **网关拦截 `/api/auth*`**：任何 `/api/auth...` 路径都会被平台直接返回纯文本 500，到不了应用。用户认证接口一律放 `/api/user/*`，新接口也避开 `/api/auth` 前缀。
2. **云数据库 REST 读有约 1–2 秒复制延迟**：写成功后立刻读可能读不到/读到旧值。
   - 登录查用户、校验会话：`SupabaseStore._select_fresh()` 未命中时短暂重试（约 2.5 秒）。
   - 进度保存必须走数据库函数 `save_quiz_state`，不能靠先读后写。
   - 后台新增/导入账号后：前端 `mergeUsers()` 先本地合并展示，再延迟 1.8s/3.6s 拉权威列表。
   - 刚改密后 2 秒内 `/api/user/me` 仍可能返回旧 `mustChangePassword=true`（读延迟，可接受）。
3. **`.dockerignore` 必须保留** `!.meoo-runtime/` 与 `!.meoo-runtime/**`，且根目录保留 `mise.toml`。
4. **`meoo deploy` 偶发 `ReadTimeout(3000)`**：重试一次即可。
5. 数据库变更用 `meoo db migrate --name <snake_case> --sql "..."`；查询用 `meoo db query "SQL"`。
6. 静态/容器环境**不要依赖容器本地磁盘持久化**（`data/` 不打包、不持久）；数据只放云 PostgreSQL。
7. **推 GitHub**：沙箱内 `git` 到 github.com 的 443 偶发超时，且默认 HTTP/2 会报 `HTTP2 framing layer` / `GnuTLS recv error`，需 `git config http.version HTTP/1.1` + 加大 `http.postBuffer`。平台侧 `meoo-cli cloud set-secret` 存的是 **Edge Function Secret**，不会注入 git 进程，推送只能用 classic token（scope `repo`）；fine-grained token 即使勾了 `Contents: Read and write` 也可能仍只读。本地仓库是平台每轮生成的**单提交浅克隆**（`.git/shallow` 指向 HEAD，`git rev-list --count HEAD` = 1），与远端 `backup-selfhost` 无共同祖先。直接 `git push`（含 `--force-with-lease`、`--no-thin`）会被服务端拒绝：`remote: fatal: did not receive expected object …` / `error: remote unpack failed`，因为薄包引用了远端和本地都没有的基对象。**正确做法是嫁接后快进推送**，不覆盖远端 20 条历史：

```bash
git fetch origin backup-selfhost:refs/remotes/origin/backup-selfhost
NEW=$(git commit-tree $(git rev-parse HEAD^{tree}) -p origin/backup-selfhost -m "提交说明")
git push origin $NEW:refs/heads/backup-selfhost   # 35124e9..26ebb26，快进
```

凭据用临时文件 `credential.helper="store --file=tmp/.gitcred"`（`https://<user>:<token>@github.com`，chmod 600），推完立即删除；`origin` 的 URL 里不要带 token。

8. **`mise.toml` 不要声明 `[tools] python`**：Mise 的 `core:python` 后端要先 clone `github.com/pyenv/pyenv` 解析版本，云端镜像构建到 GitHub 偶发超时（日志里的 `Failed to install core:python@3.13 … operation timed out`），会让整次打包以 `BUILD_COMMAND_FAILED` 失败。平台基础镜像自带 `python3`（≥3.12），本项目纯标准库，tasks 直接调 `python3`；`tasks.dev` / `tasks.start` 用 `depends = ["build"]` 声明构建前置，不要把 build 写进 `run`。

9. **预览不能带 `X-Frame-Options`**：Meoo 编辑器用跨域 iframe 加载预览，响应里出现任何值（含 `SAMEORIGIN`）都会白屏。`server.py` 的 `end_headers()` 用模块常量 `PREVIEW_MODE`（`ZYWKX_PREVIEW=1`）区分：`mise run dev` 的命令里注入该变量 → 不发该头且保留 `nosniff` / `Referrer-Policy`；生产不设 → 照常发 `DENY`。改安全头时两侧都要 curl 验一遍（`curl -sS -D - -o /dev/null http://127.0.0.1:3015/`）。
10. **「AI 增强解析」按钮消失 = 公共通道没配置，不是前端 bug**：答题页 `aiBlock` 只在 `aiReady()` 为真时渲染，而 `aiReady()` 依赖 `/api/ai/status` 的 `enabled`，它由环境变量 `ZYWKX_AI_ENDPOINT` / `KEY` / `MODEL`（或部署目录 `secrets/ai.env`）三者齐全才为真。排查顺序：`curl -s https://<站点>/api/ai/status`（不用登录）→ 看 `enabled` 与新增的 `missing` 字段 → 再看容器启动日志里的 `AI 公共通道：未开启，缺少 …`。`secrets/` 已被 `.gitignore` 排除，**每台新机器 / 新沙箱克隆都不带它**，发布前要单独放好，否则线上全体学生都看不到按钮。公共通道关闭时解析区会显示一行「AI 增强解析暂未开通」提示（离线版 / 演示版不显示），不再是空白。
11. **公共通道是「模型池 + 随机挑选」**：`server.py` 的 `AI_MODELS_DEFAULT`（9 个 OpenAI 兼容模型）是内置池，可用 `ZYWKX_AI_MODELS`（逗号分隔）覆盖，只配单个 `ZYWKX_AI_MODEL` 时池里就一个。每次解析由 `ai_model_attempts()` 打乱后依次尝试，成功那次的实际模型通过 SSE 响应头 `X-AI-Model` 回传，前端 `readSSEStream(res, out, onMeta)` 用它渲染 `#aiModelNote` / `.aimodel`（「解析模型：…」，按题号存 `zywkx_ai_model`，刷新仍能看到）。随机到的模型返回 `AI_RETRY_CODES`（400/404/422/429/500/502/503/504）里的错误就换下一个重试，第二轮去掉 `temperature`（「温度不被该模型接受」是最常见的 400）；自备 API 不替用户换模型也不算重试。改模型池时只需动 `AI_MODELS_DEFAULT` 或环境变量，不要在前端写死模型名。

## 6. 功能约定（改功能前看这里）

- **界面视觉系统（v3.7.0 起为「液态玻璃」Liquid Glass，`app/template.html` / `app/admin_template.html`）**：冷调极光底色（`--paper` / `--paper-deep` 冷蓝白）+ 半透明磨砂面板 + 白色高光描边 + 冷调投影。玻璃相关 token：`--card` / `--card-top` / `--card-2`（半透明白）、`--glass` / `--glass-strong` / `--glass-hi` / `--glass-line`、模糊强度 `--blur`（`saturate() blur()`）、描边 `--line` / `--line-soft` / `--line-strong`、墨色文字四阶 `--ink` / `--ink2` / `--ink3` / `--ink-4`、朱砂三阶强调 `--accent` / `--accent-hi` / `--accent-deep` + `--accent-soft`；宋体 `--serif` 用于标题题干、`--sans` 用于正文。**层次与圆角只能用 token**：投影 `--sh-1/2/3`、朱砂投影 `--sh-accent`、圆角 `--r-lg/--r-md/--r-sm`；样式改动集中在两份模板 `<style>` 末尾的 `v3.7.0 · Liquid Glass` 覆盖层（后写的同特异度规则覆盖前面的暖白纸面旧样式），不要为此重写原有 CSS。背景由 `body:before` 的四团彩色光斑（`@keyframes aurora` 缓慢漂移）+ `body:after` 白色渐变洗色构成；面板靠 `backdrop-filter` 透出光斑，`::before` 顶边白线做边缘反光。深色模式在 `[data-theme="dark"]` 覆盖同一批变量（含 `--sh-*`、`--blur`，且 `body:before` 降透明度），后台与学生端共用一套观感（后台本身无深色开关）。改样式时**不要动既有 class 名与 DOM 结构**，`?selftest=1` 依赖它们；`prefers-reduced-motion` 下需关掉漂移与位移。
- **今日复习 + 按题库倒计时 + 失分板块（v3.9.0）**：练习页顶部多一条 `.daybar`（`app/src/08-marks.js` 的 `dayBarHTML()`，渲染位置在 `app/src/07-render.js` 的 `render()` 里 `dayBarHTML() + questionHTML()`），左侧显示当前库考试剩余天数、右侧显示到期错题数与「开始复习」按钮，按钮绑定在 `bindQuestion()` 里调 `reviewDue()`。三个数据源都在 `app/src/02-state.js`：`EXAM_DATE_DEFAULT`（waike `2027-01-04`、neike_xt / neike_xt_a2 `2027-01-06`）、`baseBankId()`（`父库@分库名` 归父库）、`examDateOf()`（`settings.examDates[父库]` 显式字符串优先，其次旧的 `settings.examDate` 兜底，最后默认值；显式空串=该库不显示倒计时）、`examDaysLeft(bankId)`（按本地零点算整日差，不是 `Date.now()`，否则当天会少一天）、`dueReview()` / `reviewDue()`（到期错题，**不过滤 `st.used`**，复习卡要的是真实待办量；`dueMistakes()` 仍保留 `st.used` 过滤给自动抽题用）。`examBannerHTML()` 保留同名函数但改为题库选择页逐库罗列；自检仍断言 `examDaysLeft() < 0 && /已过/`，别把旧的 `settings.examDate` 兜底删掉，否则自检与老存档一起崩。「我的 → 考试倒计时」是每库一个 `input[type=date]`（`data-exdate`），写入 `settings.examDates`，并已登记进 `normalizeSettings()`（只收合法日期与题库 id，带 `@` 的键直接丢弃）。`startTopic(topic, limit)` 新增可选 `limit` 截断，雷达（`renderRadarList` → `data-topic`）与模考失分板块（`app/src/12-exam.js` 的 `examTopicRows()` / `examTopicHTML()`，`data-drill`）都传 10；不传则保持整板块，`quitReview()` 等旧调用不受影响。
- **考点标签 / 冲刺视图 / AI 追问（v3.9.1）**：标签是**构建期**产物 —— `app/build.py` 的 `TAG_RULES`（证型 / 方剂 / 术式三张特征词表）经 `extract_tags()` 在题干 + 选项 + 解析（已去 HTML）里匹配，给每题写 `q.tg = [[类型, 名称], ...]`（`TAG_LIMIT=4`），并在构建末尾汇总成跨题库索引 `site/tags.json` / `docs/tags.json`（`{index: {标签: {k: 类型, b: {题库: [题号]}}}}`）。前端全在 `app/src/13-tags.js`：`tagHTML(q)` 渲染可点标签（答题页、背题页题干下方各一处），`openTagPanel()` → `#mTag` 弹层按库分组列同考点题（去重、可切库、点题 `tagJump()` 跨库先 `switchBank` 再 `reviewOne`），`startTopicTag()` 出 10 题考点卷（`st.review.kind = "tag"`，退出文案由 `reviewQuitLabel()` 统一给）。索引取不到时 `tagLocalHits()` 退回当前库扫描，离线版就是这条路径。**标签只做标注，不进判分 / 统计 / 错题本**。冲刺视图在 `app/src/14-cram.js`（`st.cram = {ids, i, auto}`，`cramPool()` = 高频错题 + 未背过的题，40 道；15 秒自动翻页，`cramTimer` 每次 render 重设，`clearCramTimer()` 在退出 / 翻页时清）。`st.cram` **不持久化**（`serializeState()` 不写它），切库（`switchBank`）、重开一轮（`newRound`）、重置当前库都会置空，否则会拿着别库题号渲染。AI 追问 `runAIFollow()` 复用 `streamAI` / `streamAIProxy` 的可选 `prompt` 参数，把上一版解析带进 prompt 要求换讲法，结果覆盖同一题缓存 `aiCache[ck]`。
- **深色主题分层（v3.8.9）**：深色不是把浅色反色，而是三级抬升面 —— 背景 `--paper #080a11`、卡片 `--card rgba(30,34,46,.82)`、卡内嵌块 `--card-2`，卡片必须明显亮于背景，别再退回「半透明卡叠近黑底」的糊感。描边三档 `--line .10` / `--line-soft .06` / `--line-strong .20` 只在交互态亮起；文字四阶 `--ink/--ink2/--ink3/--ink-4`。深色专属修正集中在 `app/template.html` 的 `v3.8.9 · 深色主题精修` 块（位于 v3.8.8 皮肤块之前，深色色值优先于皮肤，光斑由 `[data-theme="dark"][data-skin="…"] body:before` 接管）。实色强调面（`.btn.primary` / `.goal-opts button.on` / `.bku.on`）深色下用更深的 `#f3856c → #dc5a42` 渐变，开关填充用强调色而非靛蓝。
- **滑动动效（v3.7.1）**：换题与换页签不是淡入，而是横向滑动。`app/src/07-render.js` 的 `render()` 用顶层 `lastTab` / `lastQ` 记录上一次的页签与题号，`slideAfter(prevTab, prevQ)` 只在「页签变化」或「题号变化」时给 `#view` 加 `.slide-next` / `.slide-prev`（先移除同类名 + `void el.offsetWidth` 强制重排，动画才能重放）；判分、改设置等原地刷新不得触发滑动。方向由 `navDir` 决定：`serveNext()`、`goForward()` 置 1（右滑入），`goBack()` 置 -1（左滑回），`memoGo(step)` 按 step 正负。CSS 侧 `slideNext` / `slidePrev` 关键帧、弹窗 `.modal-card`（后台 `.dlg`）用 `sheetUp` 自底部滑入、`#toast` 上滑出现；`prefers-reduced-motion: reduce` 全部 `animation:none`。新增换内容入口时要记得补 `slideAfter()` 调用，否则该入口会没有过渡。
- **液体玻璃选中胶囊（v3.8.0）**：答题页 `.opts` 里的 `<div class="gl-cap" id="glCap">` 是全局唯一的选中高亮层，位置由 CSS 变量 `--gy`/`--gh` 驱动。**位移与拉伸必须分开**：`.gl-cap` 只做 `transform:translate3d` + `transition`（弹簧 `--gl-spring`，`@supports` 判 `linear()`，老浏览器回退 `cubic-bezier(.34,1.56,.64,1)`），`.gl-liq` 只做 `@keyframes glStretchY`（线性）；合进同一条曲线会让拉伸峰值跑到终点附近。方向决定支点：向下滑 `transform-origin:center top`，向上滑加 `.gl-cap.up` 换 `center bottom`。`render()` 会重建 `#view`，所以 `syncCapsule()`（`app/src/07-render.js`，在 `bindQuestion()` 之后调用）先把胶囊摆回上次几何位置并 `void offsetWidth` 强制落一帧，再改到新位置，位移才是「滑过去」；换题（`st.cur` 变）与首帧只落位不播动画，原地刷新（判分/收藏）不重放。答对时 `.gl-cap.correct` 转绿色染色玻璃，对勾是 SVG + `stroke-dashoffset` 动画（`glDraw`）。`.opts.liquid .opt.sel/.ok` 已去掉原来的实色底与左侧状态条（`:before` 置 0），底色由胶囊提供；`.opt.sel` 等 class 名保持不变，自检断言仍依赖它们。设置里的 `.switch` 同样：轨道 `i:before` 用 `scaleX` 填靛蓝、旋钮 `i > b` 用 `translate3d` 滑动，拉伸交给 `glStretchX`，`change` 时切 `.off-dir`（关：右支点）并重放 `.stretching`。`prefers-reduced-motion: reduce` 关闭全部位移/拉伸/描边。
- **重开一轮（v3.8.1，`restart()` → `newRound(keepMistakes)`）**：只重置当前题库这一轮的 `queue / used / stats` 与正确率，`marks / memoDone / daily / totals / examHistory` 必须保留，`keepMistakes` 为真时保留错题本。**不要改回 `st = freshState()`**（历史 bug：点「重新开始一轮」把收藏、背题标记、打卡日历、模考历史连同全库进度一起清空）。`newRound` 的唯一调用方是 `app/src/06-appearance.js` 的 `restart()`。
- **极速模式（`settings.instant`）**：点选项立即判分（`pick()` 内直接 `submit()`）。它下面还有一个独立开关 **答对自动下一题（`settings.autoNext`，默认关闭，随账号同步）**：`submit()` 里只有「极速模式 + 开关开启 + 答对」才 `setTimeout(serveNext, AUTO_NEXT_DELAY=900)`；答错与「不会」照旧停留看解析。`pick()` 与 `serveNext()` 入口都会 `clearAutoNext()`，防止跨题误跳；`autoNext` 必须加进 `normalizeSettings()`（`app/src/10-cloud.js`）的返回字段，否则云端状态会把它丢掉。
- **重置题库进度（`resetBankProgress(id)`，`app/src/02-state.js`）**：id 可为题库或分库虚拟库（`父库@分库名`）。清空该库 `queue / used / stats / mistakes` 并重新洗牌，**保留** `marks`、`daily`、`totals`、`examHistory`；重置的是当前库时就地替换顶层 `BANK_FIELDS` 并回练习页重新发题，其他库只写 `st.banks[id]` 且 `tab="banks"`，切过去生效。UI 在「我的 → 重置题库进度」（下拉由 `resetBankOptions()` 生成，提示文案 `resetHint()`），二次确认用 `confirm()`；题库懒加载未就绪时队列为空，`switchBank()` 会补队列，不要在这里强行拉取题目。
- **上一题回看（v3.2.0，`app/src/02-state.js`）**：答题页「上一题 ←」最多回退 5 题，读的是内存快照缓存（`histBack` / `histFwd`，上限 `HIST_MAX = 5`），快照只含 `id / picked / revealed / passed`。`goBack()` / `goForward()` 仅改这几个字段（外加 `padSel = 0`），**不得**动 `st.used`、`st.stats`、`st.mistakes`，否则回退会被重复计题。`serveNext()` 开头 `pushHist(snapNow())` 记录离开的题（同 id 不重复入栈），再清判分；回看态渲染「回到最新」按钮与「回看中」标签，键盘 ← / → 对应回退与回放。切换题库（`switchBank`）、重开一轮（`newRound`）、重置当前库进度（`resetBankProgress`）、进入错题/收藏/专项（`startReview` / `reviewOne` / `startMarked` / `startTopic`）都必须 `clearHist()`——跨库快照的题号不在当前 `byId` 里，渲染会取不到题。自检 19/20 两组用例覆盖「恢复作答状态」「不改统计」「上限 5 条」「按钮存在」。
- **背题模式（v3.3.0，`settings.memo` + `state.memoId`；v3.4.0 加「已背过」）**：不走答题流程，直接标出正确选项、常驻解析，按题号顺序翻题。入口两个：`我的 → 学习设置` 的开关与练习页操作区「背题模式」按钮（`memoOpen()` / `memoClose()`，`app/src/02-state.js`）；渲染与绑定在 `memoHTML()` / `bindMemo()`（`app/src/07-render.js`），`render()` 在 `st.tab === "practice" && st.settings.memo` 时优先走背题视图。位置存 `state.memoId`（按 `no` 排序的 `memoOrder()` 里定位，不用 `cur`），`memoGo(step)` 只改 `memoId` 与存档，**不碰 `queue / used / stats / mistakes / cur`**，所以背题不涨已练题数、不进错题本。「背完这题」= 退出背题并 `reviewOne(id, "single")`。切题库、`newRound()`、`resetBankProgress()` 都要把 `memoId` 归零（题号按题库算，跨库会串位）。自检 21 组用例覆盖这些语义。
  - **已背过标记**存 `state.banks.<id>.memoDone`（题号 → 时间戳），在 `BANK_FIELDS`、`freshBankState()`、`normalizeBank()` 三处都要登记，否则换设备会丢；`resetBankProgress()` 与收藏一样保留它（背题标记不属于练习进度）。`toggleMemoDone()` 只写 `memoDone`，`memoDoneNext()` 在「只看未背过」开着且刚标记时自动 `memoGo(1)`。
  - **只看未背过**是 `settings.memoOnlyNew`（随账号同步），筛选写在 `memoList()` 里：`memoList(true)` 取全量、默认按筛选返回；全部背过时自动不筛，避免空列表。`memoOpen()` 判定的是「当前 `memoId` 不在筛选结果里才重置」，不能用 `byId.has()`。自检 22 组用例覆盖标记/筛选/取消。
- **非本库题目标注（v3.6.2）**：「中医外科学」题库源自中医综合题包，混入了妇科、儿科题（题干特征而非答案错误）。`app/build.py` 的 `OFF_TOPIC`（题库 id → `[(标签, 题干正则)]`）在构建期给命中题打 `q.off` 字段，前端 `offTag(q)`（`app/src/01-core.js`）渲染「可能非本库题目 · 妇科/儿科」。**只做提示**：不改题号、选项、答案、解析，不影响判分、统计、错题本。命中前先过 `OFF_TOPIC_EXCLUDE` 白名单（乳|疮|痈|脱发|下肢|斑|湿疹…），否则「产后乳痈」「剖宫产后股肿」「婴儿湿疹」等外科病案会被误标；正则用 `(?<!疼)痛经` 避免「疼痛经常」误命中。展示位 4 处：答题页、背题页、模拟考试、检索结果（检索用 `.stag` 样式）。自检含一条 `offTag` 断言。
- **题库勘误流程（学生报错「题目报错 · 答案有误」时）**：改两处源数据 —— `banks/<库>/questions.json` 里该题 `answer`（**0 基下标**，0=A）与 `banks/<库>/explain/*.txt` 里以 `题号<TAB>` 开头的那一行，然后 `python app/build.py` + `python app/build_offline.py` 重建。定位时注意 id 与题号关系：`neike_xt` / `neike_xt_a2` 的 `id` 等于题号，`waike` 的 `id = 题号 − 2`。**先读该题现有解析**——历史数据里出现过「解析正文正确、结论却挂到错误选项上」的错位（v3.8.5 第 393 题即此），正文往往就是正确答案的依据。`waike_xt` / `waike_xt_m` 由 `app/import_waike_xt.py` 从导入源 JSON 生成，**重跑导入会覆盖这两库的题库 JSON 与解析**，所以错字/措辞勘误要写进脚本里的 `ERRATA_WORDS`（逐字：明矶→明矾、川芍→川芎、牛旁→牛蒡、海螺峭→海螵蛸、瓜萎→瓜蒌、疫厅→疫疔、黄苓→黄芩、黄莲→黄连、枝子→栀子）或 `ERRATA_SENTENCES`（整句，如 #19 总纲解析），`fix_text()` 会统一套到题干、选项与解析上；别只在 `banks/` 里手改。
- **前端性能约定（v3.8.7，勿回退）**：`body:before` 必须保持 `filter:none` + `animation:none`，只留四团 `radial-gradient`。全屏 `blur(48px)`（深色 66px）叠无限 `aurora` 动画会让背景每帧变化，上层所有 `backdrop-filter` 每帧重新模糊采样，实测刷题页静置 GPU 进程 CPU 130%~180%，是 Edge 卡顿的主因。`backdrop-filter` 只允许出现在 `.tabs`（`blur(12px)`）与 `.modal` / `#toast` 这类单个浮层，**禁止再给 `.card` / `.stat` / `.witem` / `.bank` / `.pill` / `.offtag` / 按钮 / 输入框 / 开关加毛玻璃**（列表里几十上百个同时挂着就等于每帧几十次模糊）。长列表（错题本、收藏夹）统一走 `pagedList(ids, limit, itemHTML)`（`app/src/08-marks.js`，`WRONG_PAGE=50` 首屏 + `bindMoreList()` 加载更多），筛选/排序变化时把 `settings.wrongLimit` / `markLimit` 归零重来；`witem` 带 `content-visibility:auto`，不要改回一次性 `innerHTML` 全量输出。`enterApp()` 必须先 `hideAuth()` + `render()` 再后台 `Promise.resolve(syncOnLogin())`，不要把用户挡在登录框前等接口；`visibilitychange` 拉云端进度有 60 秒节流（`lastPullAt`）。登录遮罩打开时靠 `.auth:not([hidden]) ~ .wrap{visibility:hidden}` 让底层不参与渲染。
- **皮肤中心（v3.8.8，`settings.skin`）**：`我的 → 皮肤中心` 给 4 套预设（`glass` 液态玻璃默认 / `paper` 宣纸 / `jade` 青玉 / `dusk` 暮山）。唯一事实来源是 `app/src/06-appearance.js` 的 `SKINS`（id / 名称 / 描述 / 预览色），`skinOf()` 兜底非法 id，`applyAppearance()` 只负责把 `data-skin` 写到 `<html>`。配色全在 `app/template.html` 末尾的皮肤 CSS 块：每套覆盖 `--paper` `--paper-deep` `--accent` `--accent-hi` `--accent-deep` `--accent-soft` `--sh-accent` `--glow-1/2` 与 `body:before` 的四团光斑，**只换颜色不动任何 class 名与 DOM 结构**。深色必须写成 `[data-theme="dark"][data-skin="…"]`（特异度 0,2,0）才能压过裸的 `[data-theme="dark"]`，否则深色下会被浅色皮肤值反杀。皮肤随账号同步，所以 `settings.skin` 必须留在 `normalizeSettings()` 里。加皮肤只加 `SKINS` 一项 + 两个 CSS 块，**不要给皮肤引入 `backdrop-filter` / 动画**（会把 v3.8.7 的降载结论推翻）。
- **模拟考试（v3.8.2 起按账号 + 题库隔离）**：存档键是 `EXKEY_<账号>_<题库>`（`exKey()`），不再用全局 `zywkx_exam_v1`；`examSync()` 在进入模考页时校验卷子的 `bank` 与题号都在当前 `byId` 里，不匹配就作废（旧版会把 waike 的题号拿去查 neike_xt 的 `byId` 直接渲染报错）。`startExam()` 必须过滤 `q.fimg`（缺图题进卷等于必错）。未交卷卷子只在 `pagehide` 交卷/退出时落盘，别在每答一题都写 localStorage；交卷结果保留在存档里，刷新还能看到。
- **导出类 HTML 必须自带样式**：`exportMistakes()` / `exportMarks()` 生成的是独立 HTML，不继承页面 `:root`，CSS 里不能写 `var(--card)` / `var(--ink)` / `var(--green)` / `var(--danger)` / `var(--gold)` / `var(--sunk-2)`（旧版错题本导出因此样式全丢），一律写死等价色值；标题、`<h1>`、页脚、文件名跟 `BANK_MAP[st.activeBank].name` 走，不要写死「中医外科学」。
- **只练这题（`[data-retry]`）**：`#view` 上的一次性事件委托（`dataset.retryBound`）必须同时被 `bindMarks()` 和 `bindWrong()` 调用，只写在 `bindWrong()` 会让收藏夹里展开的按钮点不动。回调统一传 `reviewOne(id, "single")`。
- **回看态键盘前进**：已判分且 `histFwd.length > 0` 时，Enter / N 必须先 `goForward()` 回放缓存，与「下一题 →」按钮一致；`applySnap()` 只 `persistLocal()`，不能 `save()`（否则看历史快照也会推云端）。
- **采用云端进度**：`applyRemoteState()` 要保留云端 `updatedAt` 并只写本机，不能走 `save()`（会用 `Date.now()` 覆盖，导致本地时间永久领先）。
- **赞助弹窗**：`maybeShowSponsor()` 必须先读 `sponsorFlagKey()` 的本机记录再决定弹不弹，只有内存变量 `_sponsorShown` 时刷新页面会重复弹。
- **AI 增强解析（v3.8.1 起，前端零凭据）**：`app/src/04-ai.js` 的 `AI_DEFAULT` 只剩 `{ proxy: true, available: false }`，**禁止再往前端写端点/Key/模型**（旧版 base64 内嵌的 Key 已进过公开仓库，必须吊销）。公共通道由 `server.py` 代理：`GET /api/ai/status`（可用性 + 当日额度）、`POST /api/ai/proxy`（SSE 转发上游；不带凭据即公共通道，`/api/ai/explain` 仅保留为旧路径别名）；端点/密钥/模型/限额默认读环境变量 `ZYWKX_AI_ENDPOINT` / `ZYWKX_AI_KEY` / `ZYWKX_AI_MODEL` / `ZYWKX_AI_DAILY_LIMIT`（默认 10），环境变量缺失时回落到部署目录的 `secrets/ai.env`（`KEY=VALUE` 每行一条，`/secrets/` 已在 `.gitignore` 排除、`.dockerignore` 用 `!secrets/**` 保留进构建包，所以密钥进部署镜像但不进 git、也不下发浏览器），任一缺失即通道未开启（前端显示「未配置」，不报错）。**`temperature` 不写死**：`ZYWKX_AI_TEMPERATURE` 配了才发，没配就不带这个字段——有的模型只接受固定值（`moonshotai/kimi-k3.2-flash` 只允许 `1`，写死 0.3 会直接 400）。额度在服务端按 `(日期, 账号)` 记账（`_AI_USAGE` + `_AI_MUTEX`，进程内、重启清零，空返回/连接失败退还），客户端只在收到 429 时弹额度用完。登录后 `refreshAiStatus()` 拉真实额度，「我的」优先显示 `AI_SERVER_QUOTA`。兑换码加成仍存 `st.ai`，随账号同步。自检里查密钥泄漏的断言字符串会被一起打包进页面，必须拼接后再 `indexOf`（如 `["c2","st"].join("")`），否则断言自己匹配自己、必然误报。兑换码规则在 `app/src/04-ai.js` 的 `AI_REDEEM_CODES`：`kfcv50`（仅周四、当日上限 50、24h 冷却）、`哦鲸鲸`（每人一次，50% 得 10 次）。新增兑换码只加规则表，界面不写通用兑换码说明。
- **AI 题目自查（v3.9.4，`app/src/04-ai.js`）**：解析下方的「🔍 题目有没有可能出错？」让学生质疑题目本身。`buildAiCheckPrompt(q)` 把题干、全部选项、题库答案、`q.ex` 解析以及 `q.off` / `q.fimg` 标注一起交给 AI，要求按命题审核角度核对「题干残缺 / 选项自相矛盾 / 答案非最优 / 解析结论挂错选项」，并**强制第一行写「结论：可能没问题」或「结论：可能有问题」**；`aiCheckVerdict()` 只看回答开头 60 字判倾向（先判 ok 再判 bad，避免「没有问题」被 bad 的正则抢走），`renderAiCheck()` 把它渲染成 `.aichip.ok` / `.aichip.bad` 胶囊，判为 bad 时额外给 `#btnCheckReport` → `openReport(q.id)` 直接打开已有的报错弹窗。结果缓存键是 `题库:题号|check`，与增强解析的 `题库:题号` **分开存**，互不覆盖、再点不重复计次。入口三处：`07-render.js` 的 `aiBlock`（答题页 / 背题页各一份）、`bindQuestion()`、`bindMemo()`，`09-bindings.js` 也在 `bindQuestion()` 里绑了一次（两处都写是因为 `#view` 会被 `render()` 重建）。**结论只作提示**：不改题、不改判分、不进统计；样式在 `template.html` 末尾「v3.9.4 · AI 题目自查」块。自检断言 `runAICheck` / `buildAiCheckPrompt` 存在与 `aiCheckVerdict()` 方向正确。
- **AI 自查可疑题汇总（v3.9.5）**：学生自查被判「可能有问题」时，`app/src/04-ai.js` 的 `reportAiDoubt(q, text)`（在 `renderAiCheck()` 末尾调用，缓存命中也走这里）把 `bank / qid / no / username / verdict / reason` 上报到 `POST /api/user/doubt`，按 `localStorage` 的 `zywkx_doubt_<题库>_<题号>` = 当天日期去重（同设备同题一天只报一次），请求失败只 `console.warn`，不打断刷题。后端 `server.py`：表 `ai_doubts`（`SQLITE_SCHEMA` 内 + `deploy/meoo_schema.sql` + `migrations/20261229_093434_ai_doubts.sql`，云库已执行迁移）、`SQLiteStore` / `SupabaseStore` 的 `add_doubt()` / `list_doubts()`（Supabase 写入 `try/except` 吞掉，表没建时刷题不受影响）、纯函数 `aggregate_doubts(rows, limit)` 按 `(bank, qid)` 聚合，排序 **人数 → 次数 → 最近时间**，`GET /api/admin/doubts?limit=&days=` 仅管理员可读。后台面板在 `app/admin_template.html` 审计卡片下方「AI 自查可疑题」（`#doubtList` / `#doubtTip` / `#doubtDays`，`loadDoubts()` 接进 `enterDash()` 与刷新按钮）；题库 id 可能是 `父库@分库名`，`bankLabel()` 用 `split("@")[0]` 回落到 `BANKS` 里的父库名。**质疑只是线索**：不改题、不改答案、不影响判分与统计，核实后仍走题库勘误流程。
- **自备 API 也走服务端中转（v3.9.2）**：`POST /api/ai/proxy` 接收前端传来的 `endpoint/key/model/prompt`，由服务端带上这些字段转发到 `<endpoint>/chat/completions` 流式返回，绕开厂商的浏览器跨域限制（Key 用完即弃，不落盘、不写日志，不占公共体验额度；`streamAI()` 只在 `OFFLINE`/`DEMO`（单文件离线版、纯静态演示站，无服务端）时才浏览器直连）。校验在 `ai_own_target()`：必须 http(s)、字段限长，并对域名 `getaddrinfo` 后拒绝回环/内网/链路本地/保留/组播地址——**否则本站就成了任意 SSRF 跳板**。该接口同样要求登录（未登录 401），单测 `test_10_ai_own_key_relay` 覆盖 401 / 缺字段 / 内网地址 / 非 http(s)。**公共通道也走同一条路由**：`POST /api/ai/proxy` 里 `own` 判定为「带 endpoint/key/model 任一字段」，带则用用户凭据中转（不计额度），不带则由服务端配置的密钥中转并按账号计额度；`streamAIProxy()` 已改打 `/api/ai/proxy`，只有已缓存旧页面还会命中 `/api/ai/explain` 别名。
- **手柄控制（`app/src/05-client.js`）**：手柄光标是 `.opt.pad`（accent 圆环 + 字母红底），和「已选」的 `.opt.sel` 是两套类，别混。`padHighlight()` 必须同时满足「`gamepadEnabled()` 为真 + `firstPad()` 有已连接手柄」才画光标，否则只负责清掉残留 `.pad`——历史 bug：开关开着但没连手柄时，`render()` 末尾的 `padHighlight()` 会按 `padSel=0` 把 A 选项一直画成高亮。自检里 18 项覆盖这个回归。
- **离线单文件版**：`offline/…离线版.html` 内嵌 5032 题，无登录/无云同步，保留自备 API 的 AI 解析；报错/反馈改为邮件联系 `dongzirui62@gszy.edu.cn`。
- **PWA**：`sw.js` 只缓存页面外壳，**`/api/*` 一律不拦截不缓存**（旧版缓存过接口，会导致串号/旧数据）；缓存名 `zywkx-pwa-<版本>`，发版自动清旧缓存。后台 `admin.html` 也有独立 manifest 可安装为「数据后台」。
- **版本公告**：改版本要同时改 `app/VERSION`、`app/notice.json`（`version` 必须一致）、模板里的 `var VER = "x.y.z"`，并补 `CHANGELOG.md`。**v4.0.0 已于 2026-12-30 由用户确认发布（原「## 未发布」节已并入正式条目）；之后继续静默开发：常规改动不再升版本号、不动 `notice.json`，改动记进 `CHANGELOG.md` 顶部的「## 未发布」节（标题不能写成 `## vX.Y.Z`，否则构建的顶条校验会失败），等用户明确要求发布时再一次性升版本 + 重写公告 + 合并该节。**

- **后端可靠性与性能约定（v3.8.3）**：`SupabaseStore._select()` 对全量读自动翻页（`PAGE_ROWS=1000`，`limit`+`offset`），因为 PostgREST 单次最多 1000 行、多了会静默截断；显式传 `limit` 的单条查询仍走单次请求。`_select_fresh()` 的复制延迟重试只保留 1 次 0.25 秒（原先 5 次共 2.5 秒，账号不存在时会白等并放大枚举耗时特征）。`GET /api/admin/users` 必须**先切页再补会话数**，用 `list_sessions_all(kind, now_ts)` 一次批量取（云端优先 RPC `count_sessions_by_user`，未建时退化为一次普通查询），禁止再对全量用户逐条 `count_sessions()`（N+1）。`ThreadingHTTPServer` 是多线程的，`_LOGIN_FAILS` 用 `_LOGIN_MUTEX`、`_DISABLED_CACHE` / `_STATS_CACHE` 用 `_CACHE_MUTEX`，`disabled_usernames()` 返回副本；`STORE_REF` 已删除，`prepare_items(items, store)` 显式传存储。`admin_must_change()` 用 `store.has_audit(action, actor/target)` 精确查询，不再只看最近 N 条审计。云端 `create_users_bulk()` 按 200 条一批插入，块失败才退化为逐条。导入无有效行返回 **HTTP 400**（正文带 `skipped`/`invalid`），后台 `adminReq` 把失败正文挂到 `err.data` 供 `importUsers()` 展示明细。

- **安全与健壮性约定（v3.9.6）**：AI 中转（`server.py` 的 `ai_own_target()` / `AI_OPENER`）**必须**同时满足三条 —— IP 校验包含 `ip.is_unspecified`（`0.0.0.0` / `::` 在 Linux 上就是本机）、用 `_NoRedirect` 禁掉 3xx（否则「公网地址 302 → 127.0.0.1 / 169.254.169.254」可绕过前置校验）、上游错误体写日志前过 `_scrub()` 抹掉 Bearer/`sk-` 片段；不要换回裸 `urlopen`。公共额度「先预检、连上上游再扣」：发请求前先 `ai_usage_info()` 判 `left <= 0` 直接 429（v3.9.8 补的，否则超额账号仍会先把请求打到付费上游），真正的扣减仍是 `AI_OPENER.open` 成功之后那次原子 `ai_usage_consume()`——只预检不扣、只扣不预检都不行。`POST /api/user/doubt` 的去重限流在服务端：`ai_doubt_accept()` 按 `(当天, 账号, 题库, 题号)` 去重（重复上报返回 `{"ok":true,"duplicate":true}` 且不写库），每人每日上限 `ZYWKX_DOUBT_DAILY`（默认 60，超出 429），`verdict` 只接受 `_DOUBT_VERDICTS` 里的枚举、`bank` 只接受 `_DOUBT_BANKS` 前缀白名单（`waike` / `neike_xt` / `neike_xt_a2`，分库按 `@` 前判断；**新增题库必须同步这个元组**，否则该库质疑会被 400 拒收——v3.9.9 就是漏了 `neike_xt_a2` 导致 A2 全库被拒），前端那条 `localStorage` 去重只是体验、不是防线；`tests/test_server_api.py` 的 `test_11_doubt_aggregation` 已按这套语义断言（两账号各一条 + 一条分库 + 第三个题库 + 其分库 → `total=5 / rows=6 / count=2`）。写接口带 `Origin` 同源校验（`bad_origin()`）：`Origin` 缺失放行（命令行/脚本），`null` 只在 `PREVIEW_MODE` 放行（`<iframe sandbox>` / `data:` 都能伪造 `Origin: null`），Host 优先取 `X-Forwarded-Host` 并小写比较，否则反代改写 Host 后合法写请求会被误判 403。`client_ip()` 在对端是内网/本机时才信转发头：先 `X-Real-IP`，再对 `X-Forwarded-For` **从右往左**取第一个非内网地址（代理「追加」该头时最左那项客户端可伪造，能绕过登录限速）；否则反代后所有人共享一个限速桶互锁。`deploy/install.sh` 不再有默认管理员密码（不传 `ADMIN_PASS` 由 `server.py` 随机生成并只打印一次，传弱值直接退出）。前端侧：`tagDrill()` 必须先把 `TAG_PANEL` 存进局部变量再 `closeTagPanel()`（它会置空），冲刺/模考定时器统一由 `stopTransientTimers()`（`app/src/10-cloud.js`）随登出与 401 清理，`ensureCramTimer()` 只在 `st.tab === "practice"` 起。`pushNow()` 必须返回结果标记（`"saved"` / `"adopted"` / `"skipped"`）：409 冲突时用户选「取消（采用云端进度）」走的是 `"adopted"`，`syncNow()` 据此提示「已采用云端进度」——只看 `syncState === "saved"` 会误报「已同步到服务器」（云端其实没被覆盖）。

- **仓库整洁度约定（v3.8.4）**：`site/` `docs/` `offline/` `.todo/` `skills/` `src/` 一律 `.gitignore` + `git rm --cached`，源码之外不提交任何产物或平台生成目录；构建产物由本地 `python app/build.py` 与 `.github/workflows/pages.yml` 现生成。`build.py` 写完 `banks/*.json` 后必须清理不在当前 `BANKS` 里的旧文件，`sw.js` 的 `$ADMIN` 占位由构建按目录替换（`site/` 带后台资源，`docs/` 为空数组），不要在 `sw.js` 里硬写 `admin.html`。后端改动必须让 `tests/test_server_api.py` 通过（`mise run test`），它用临时 SQLite + 随机端口起真实 `server.py`，覆盖登录锁定 / 越权 / 409 乐观锁 / 批量导入 / 停用踢下线 / 改密撤销会话。GitHub Pages 首次启用需手工把仓库 Pages Source 设为「GitHub Actions」。

## 7. 禁止事项

- 不要把 `.env`、`SUPABASE_SERVICE_ROLE_KEY`、管理员/用户密码写进前端、文档或提交记录（`.env` 已被 gitignore，`.dockerignore` 也不打包）。
- 不要删改 `users` / `quiz_state` / `admins` 表结构；不要执行 `DROP`/`TRUNCATE`；清理测试账号只删 `username` 以 `meootest` 开头的记录。
- 不要直接编辑 `site/`、`docs/`、`banks/*.json`、`explain/*.json`（由构建/脚本生成）。
- 不要改 `mise.toml` 的 `port = 9000` 与 `tasks.start` 的 `${PORT:-9000}` 约定。
- 不要引入第三方前端/后端依赖（保持零依赖、Python 标准库）。
- 修改线上数据（账号、进度）前先确认；发布前先 `python app/smoke.py` 通过。
