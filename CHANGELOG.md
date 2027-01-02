# 更新日志

版本号写在页脚，也可以在 `app/template.html` 的 `VER` 常量里找到。

---

## 未发布（静默开发中，发布时并入下一个版本）

### 安全与仓库卫生修复
- 清理误入库的 59 个 `.websearch/` 搜索缓存文件，并把 `.websearch/` 加入 `.gitignore`。
- 抽出共用端点校验 `_validate_endpoint()`：后台公共 AI 端点与自备 API 中转共用 DNS 解析（`socket.getaddrinfo`）后的内网/回环/链路本地（含云元数据）地址拦截。

### 多选提交守卫与 AI 通道并发/重试安全修复
- 多选题至少勾选 2 项才能提交（`btnSubmit` 按 `pickedArr(st.picked).length < 2` 禁用，`submit()` 内同样拦截并 toast 提示，防键盘 Enter 绕过）；回看快照 `snapNow()` / `applySnap()` 补齐 `pickedPad`；前端自检新增对应断言。
- 公共通道模型池重试限制为最多 `AI_PUBLIC_MAX_ATTEMPTS=4` 次、总耗时预算 `AI_RELAY_TOTAL_BUDGET=55s`（单次超时上限 20s）；`ai_switch_cache_state` 缓存加线程锁；`refund_ai_credit` 改用 CAS 重试防并发丢退款。
- 后台模型池 placeholder 恢复默认提示；删除重复迁移 `migrations/20261231_055208_add_ai_credits.sql`；`banks/neike_xt/questions.json` 与 `banks/neike_xt_a2/questions.json` 恢复 `indent=1` 格式化；补回端点 SSRF 单测。

### 新增题库「中医外科学（新）」
- 新增第 6、7 个题库，完整版与增量版分开并存，全站题库共 **7 个库 11867 题**：
  - `waike_new`「中医外科学（新）」**完整版 2881 题**（单选 2880 + 多选 1），6 个分库：单选1（506）/ 单选2（506）/ 单选3（507）/ 单选4（502）/ 单选5（507）/ 单选6（353）。
  - `waike_inc`「中医外科学（增量）」**增量去重版 1522 题**（单选 1521 + 多选 1，由 `app/import_waike_inc.py` 从 1527 条「自测独有去重」源生成，与学习通旧库不重复），6 个分库：单选1（299）/ 单选2（281）/ 单选3（273）/ 单选4（250）/ 单选5（250）/ 单选6（169）。
  - 两库解析均 100% 覆盖，默认考试日随外科学 `2027-01-04`，`_DOUBT_BANKS` 均已同步登记。
- **源数据清洗与还原**（`app/import_waike_new.py` 幂等生成，完整版源附件共 2851 题：单选1–5 各 500、单选6 351）：保留 6 套原卷结构与跨套共有题，仅做套内「题干+选项」精确去重（剔除 25 组套内重复，优先保留非拆分原题）；64 条 B 型配伍粘连题拆成 128 道独立单选（按 `B_ANSWER_OVERRIDES` 修正 8 处内嵌错标答案），1 条粘连多选题清理后按多选（ABCDE）收录，2 条平台漏标答案题按核定建议答案（gno 161→C、gno 2765→E）补齐，剔除 9 条严重错配/缺前导题干题（`EXCLUDE_GNO`），9 条保留的答案存疑题在解析前标注核对提示；源平台解析栏为空，已从仓库已有解析库按题干/选项匹配补齐全部解析。版本号继续保持 `4.0.0`。
- `server.py` 题目质疑白名单 `_DOUBT_BANKS` 与前端 `EXAM_DATE_DEFAULT` 同步登记 `waike_new` 与 `waike_inc`；离线单文件版同步内嵌全部 7 库。

### 管理后台 · 公共 AI 通道参数配置（端点 / Key / 模型池 / 额度）
- 后台「公共 AI 解析通道」卡片新增配置表单：上游端点、API Key、模型池（逗号分隔）、每人每日免费次数（1–1000）、温度（可选），保存在云数据库 `app_settings`（键 `ai_public_overrides` JSON），**优先于环境变量与 `secrets/ai.env`**，保存后约 5 秒内全端生效、重启与重新发布不丢。
- **密钥安全**：Key 只写不读，接口响应只返回 `keySource`（`admin`/`env`/`none`）不回显明文；审计日志只记「更新 Key / 清除后台 Key」等动作，不记录 Key 内容。端点校验 http(s) 且拒绝内网/本机 IP 字面量；「清除后台 Key」回退环境变量 Key，「恢复环境变量配置」一键清空全部覆盖项。
- 单测 `test_13_ai_public_switch` 扩展覆盖后台配置写入、Key 不回传、学生额度联动、参数校验与回退。

### 管理后台 · 公共 AI 解析通道开关
- **后台卡片**：`/admin.html` 新增「公共 AI 解析通道」卡片，显示当前开关状态、上游地址、模型池数量与每日免费额度（不展示密钥），一键开启/关闭公共通道；关闭时弹二次确认。
- **服务端强制生效**：开关持久化在通用键值表 `app_settings`（键 `ai_public_enabled`，值 `'1'/'0'`，云 PostgreSQL 已通过迁移建表，SQLite 启动自动建表）。学生端 `/api/ai/status` 与公共解析 `/api/ai/explain`、`/api/ai/proxy`（不带自备 Key）同时受控：关闭时 `status` 返回 `enabled:false, reason:"disabled"`，公共解析直接 503 拦截、不扣额度也不打上游；学生自备 API 不受影响。
- **性能与审计**：开关状态带 5 秒内存缓存（管理员切换写库后立即刷新本进程缓存），避免每次请求多打一次云库 REST；每次切换写入 `audit_log`（action `ai.public.toggle`）。学生端解析区在被后台关闭时显示「公共 AI 解析通道已被管理员临时关闭」提示。
- 新增接口 `GET /api/admin/ai-channel` 与 `POST /api/admin/ai-channel`（仅管理员会话可访问），后端单测新增 `test_13_ai_public_switch`。

### 题库 · 内科学（学习通）泌尿系统补题
- **补齐泌尿分库缺口**：对照原始 A1+A1.1 / A2 导出数据按归一题干去重后核查，`neike_xt` 泌尿 A1 追加 1 题（2342）、A1.1 追加 1 题（2343），泌尿分库变为 A1 224 / A1.1 117；`neike_xt_a2` 泌尿 A2 追加 18 题（1367–1384），A2 库增至 1384 题（泌尿 A2 197 题）。
- **只追加新题号**：两库已有题目 `id == no` 全部原样保留，`used` / `mistakes` / `qstats` 不受影响；源文件里 49 道多选题因内科学两库为单选库未混入。
- **题干与解析**：源导出中被截成「该患者…」裸题干的小题已找回或补全真实母病例（库欣、慢性肾衰、急性肾炎、抗 GBM 肾炎等），清洗 `环抱素A` / `硫哩卩票吟` / 选项混入的 `E.` 前缀等 OCR 错字，新增解析写入 `banks/neike_xt/explain/46.txt` 与 `banks/neike_xt_a2/explain/12.txt`，解析覆盖率 100%。

### 兑换码 · happynewyear（2027 次公共通道解析机会）
- **新增兑换码 `happynewyear`**：在「我的 → 兑换码」输入后获得 **2027 次**公共通道 AI 解析机会，兑换成功即可在「今日体验额度」后面看到剩余次数；每日免费额度用尽后自动消耗兑换次数，用尽才提示「今日额度已用完」。兑换码大小写、前后空格都容错。
- **必须服务端记账**：公共通道花的是站点自己的上游额度，而 `st.ai`（`bonus` / `boostLimit`）存在浏览器存档并随账号云端同步，改存档就能白拿。所以这个码不写进本地发放路径 —— `AI_REDEEM_CODES` 里标 `server: true`，`redeemCode()` 遇到它直接拒绝并引导联网兑换，真正的发放走新增接口 `POST /api/user/redeem`。
- **接口与表**：`POST /api/user/redeem`（需登录，body `{code}`）→ 200 `{ok, credits}` 剩余次数 / 400 空码 / 404 码不存在 / 409 同一账号已兑过。额度存 `ai_credits(username, balance, redeemed, updated_at)`，`redeemed` 记已兑码（逗号分隔）实现「每码每账号限兑一次」；SQLite 用 `BEGIN IMMEDIATE` 事务、Supabase 用「余额=刚读到的值」条件 PATCH（CAS，最多重试 5 次），并发重复兑换只会成功一次。
- **扣减顺序**：`ai_usage_consume()` 先扣当日免费额度，用尽后再扣兑换余额，并返回扣的是哪条通道；生成失败退额度时按 `ai_usage_refund_kind()` 退回到原通道，不会出现「失败一次白掉一个兑换次数」。
- **展示**：`/api/ai/status` 新增 `bonus`（兑换余额）与 `totalLeft`（免费 + 兑换），「我的」AI 卡片与答题页额度提示都会带上「另有兑换码获得的 N 次解析机会」；通道临时未开启时也能看到自己的余额。
- **云库迁移**：新增 `migrations/20261231_120000_ai_credits.sql`，并同步进 `deploy/meoo_schema.sql`。**未执行时服务端退回进程内兜底**（能兑换、能扣，但重启后余额与已兑记录会丢），所以正式环境要先跑迁移。
- **测试**：`tests/test_server_api.py` 新增 `test_12_redeem_credits` —— 未登录 401、空码 400、不存在的码 404、兑换得 2027、重复兑 409、`/api/ai/status` 的 `bonus` / `totalLeft` 正确、换账号互不影响；自检新增「happynewyear 是服务端码且本地不发次数」两条断言。

## v4.0.0 — 2026-12-30

v3.9.9 之后静默开发累积的改动合并发布，主线是**两个新题库 + 多选题**：

- 新增「中医外科学（学习通）」2233 题单选 / 8 章分库、「中医外科学（学习通）多选」179 题 / 6 章分库，全库解析 100%
- 多选题支持打通判分、渲染、回看、模考、错题本、收藏、导出、AI 提示词与云同步（`ans` + `multi` 新数据模型）
- 题库 OCR 错字勘误表化（`app/import_waike_xt.py` 的 `ERRATA_WORDS` / `ERRATA_SENTENCES`），重跑导入不会再带回错字
- 公共 AI 解析改为模型池随机挑选，失败自动换下一个模型，并在解析下方注明所用模型

### 题库 · 中医外科学（学习通）单选 / 多选
- **新增两个题库**（第 4、5 个）：`waike_xt`「中医外科学（学习通）」**2233 题单选 / 8 章**、`waike_xt_m`「中医外科学（学习通）多选」**179 题多选 / 6 章**（多选只分布在有题的章：总论 81 / 疮疡疾病 25 / 肛肠疾病 19 / 瘿瘤岩 10 / 其他疾病、周围血管病 30 / 乳房疾病 14）。分库（`units`）按章节切，跟内科学（学习通）同一套机制；全库解析覆盖 100%，考点标签随构建生成（`waike_xt` 760 题 / 1635 标签，`waike_xt_m` 40 题 / 67 标签）。
- **数据模型**：多选题在题目里存 `ans`（升序去重的 0 基正确项数组，2–6 个）+ `multi: 1`，`answer` 仍等于 `ans[0]` 兼容旧逻辑；`app/build.py` 的 `validate_bank()` 会校验 `ans` 范围/去重/升序、`answer === ans[0]`，以及「`multi == 1` 却没 `ans`」直接报错。
- **前端多选支持**（原生 JS，零依赖不变）：`app/src/01-core.js` 新增 `qAns` / `qMulti` / `pickedArr` / `ansEq` / `pickedHas` / `ansLetters` / `pickedText`，`LETTERS` 扩到 A–F，判分与展示全部走这套助手，不再出现 `picked === q.answer` 的单选写法。`st.picked` 多选题为数组、单选仍为数字；点选只切换勾选、不自动判分（极速模式与手柄 A 键对多选都不提前提交），必须点「提交」；提交按「集合完全相等」判对，漏选/多选都算错。
- **改动面**：`02-state`（`pick` / `submit` / `applySnap`）、`07-render`（多选标、胶囊跟最后一次勾选走的 `st.pickedPad`、未选中的正确项标 `.missed`、反馈「你的选择 / 正确答案」并列）、`12-exam`（模考判分与答题卡切换、结果页）、`03-search` / `08-marks`（错题导出与收藏夹）、`14-cram`、`05-client`（手柄）、`04-ai`（提示词区分单选/多选，`aiAnsText()` 列出全部正确项）、`10-cloud`（云端状态与错题的 `picked` 允许数组，否则同步会把多选答案吞成 `null`）。
- **配套**：`server.py` 的 `_DOUBT_BANKS` 补上 `waike_xt` / `waike_xt_m`（否则新库报错会被 400 拒收）；`EXAM_DATE_DEFAULT` 给两个新库补 `2027-01-04`（与外科同一天）；自检新增「多选题识别 / 点选不提前判分 / 选全判对 / 漏选算错 / 单选口径不变」5 条断言。
- **全量核对与勘误**：2412 题与原始 JSON 逐字段比对（题干 / 选项 / 答案 / 解析）0 处不符；其中修掉两处源数据文案瑕疵 —— 多选库 #19「外科病症按总纲可划分为」答案 ABCE 无误，但解析原写「分疡、疮疡、**疮**、溃疡」与答案自相矛盾，改为「疡、疮疡、**肿疡**、溃疡」并补一句「疮指皮肉破损，不在总纲之列」；#77 选项「明**矶**」更正为「明**矾**」。只改文案，题号、答案、判分逻辑均不动。
- **勘误表化**：以上修正已固化进 `app/import_waike_xt.py` —— `ERRATA_WORDS`（逐字错字）与 `ERRATA_SENTENCES`（整句，如 #19 总纲解析），`fix_text()` 统一套到题干、选项与解析；实测重跑 `python3 app/import_waike_xt.py tmp/newbank.json` 后 `banks/` 四个文件 sha256 与修正版完全一致（幂等），以后重新导入也不会再把错字带回来。
- **OCR 错字批量修正**：抽查多选库时又发现源数据里的识别错字，已按「只改文字、不动题号/答案/判分」原则修正并重建 —— `waike_xt`：明矶→明矾（#1377）、川芍→川芎（#618）、牛旁→牛蒡（#1632/#1633）、海螺峭→海螵蛸、瓜萎→瓜蒌（共 11 处）；`waike_xt_m`：疫厅→疫疔（#49）、黄苓→黄芩 / 黄莲→黄连 / 枝子→栀子（#26）。修正只发生在题干与选项文本，`ans` / `answer` 未变。

### 排查
- **「AI 增强解析」按钮凭空消失**（学生反馈，属配置问题不是渲染 bug）：线上 `GET /api/ai/status` 实测返回 `{"enabled":false,"dailyLimit":10,"used":0,"left":0}`，即生产容器里缺 `ZYWKX_AI_ENDPOINT` / `KEY` / `MODEL`（或部署目录的 `secrets/ai.env` 没跟着打包）。`aiReady()` 因此为假，答题页整块 `aiwrap` 不渲染。
  - `/api/ai/status` 在 `enabled:false` 时多带 `missing` 字段（只给字段名，不回值），并打一条 `[ai] status enabled=false missing=…`；`server.py` 启动时另打一行公共通道状态（已开启打端点/模型/每日次数，未开启打缺哪几项），以后不用靠猜。
  - 前端在公共通道未开通且用户没填自备 API 时，解析区显示一行灰字「AI 增强解析暂未开通」，不再让按钮无声消失（离线版 / 演示版不显示这条提示）。
  - 真正的修复是补配置：把三项写进 `secrets/ai.env`（`/secrets/` 已 gitignore、`.dockerignore` 用 `!secrets/**` 保留进构建包）或平台环境变量后重新发布。
  - **已补上并本地验证通过**：`secrets/ai.env` 写入 `ZYWKX_AI_ENDPOINT=https://api.qnaigc.com/v1`、`ZYWKX_AI_MODEL=moonshotai/kimi-k3.2-flash`、`ZYWKX_AI_KEY`、`ZYWKX_AI_TEMPERATURE=1`（该模型只接受 `temperature=1`）、`ZYWKX_AI_DAILY_LIMIT=10`。验证链：启动日志打出「AI 公共通道：已开启（上游 …，模型 …，每日 10 次）」→ 登录后 `GET /api/ai/status` 返回 `enabled:true,left:10` → `POST /api/ai/proxy` 正常转发 SSE 且额度扣到 `used:1,left:9`。注意 `kimi-k3.2-flash` 会先吐大量 `reasoning_content` 再吐正文，前端只累加 `delta.content`，属预期。

### 公共 AI 解析：模型池随机挑选 + 注明模型
- **公共通道不再固定一个模型**：`server.py` 新增 `AI_MODELS_DEFAULT`（9 个 OpenAI 兼容模型，含 `moonshotai/kimi-k3.2-flash` 及 `deepseek-v4.1-flash-1214`、`doubao-seed-2-1-lite`、`hy4.1-flash`、`mimo-v2.6-flash`、`glm-5.3-flash`、`qwen3.8-flash-next`、`minimax-m3.1-flash`、`minimax-m4`；`z-ai/glm-4.5-air-free` 已被上游下线，实测返回 502，已从池中移除），每次解析由 `ai_model_attempts()` 随机打乱后取一个；`ZYWKX_AI_MODELS`（逗号分隔）可覆盖整个池，只配单个 `ZYWKX_AI_MODEL` 时池里就一个模型。
- **失败自动换模型**：命中 `AI_RETRY_CODES`（400/404/422/429/500/502/503/504）就换下一个再试，第二轮去掉 `temperature`（该模型不接受固定温度是最常见的 400），最多「2 轮 × 池内模型数」次；自备 API 通道不重试、不换模型。
- **解析结果注明模型**：服务端在 SSE 响应头回传 `X-AI-Model`，前端 `readSSEStream` 读出后渲染在解析下方「解析模型：…」（答题页 `#aiModel`、题目自查结果内 `.aimodel`），并按题号存本机 `zywkx_ai_model`，刷新或读缓存时仍能看到。离线单文件版浏览器直连没有响应头，故不显示。
- **「我的」页说明**：「公共体验通道」段落补充「会在多个模型之间随机挑选，每份解析下方注明模型，个别模型出错自动换下一个」。
- 启动日志改为打印模型池全貌：`AI 公共通道：已开启（上游 …，模型池 10 个：…，每日 10 次；每次解析随机选一个）`。

---

## v3.9.9 — 2026-12-29

### 修复
- **A2 题库的质疑上报被误拒**（`server.py` 的 `_DOUBT_BANKS`）：v3.9.8 加的白名单只写了 `waike` / `neike_xt`，漏了第三个题库 `neike_xt_a2`，导致「内科学（学习通）A2」及其 8 个分库（`neike_xt_a2@呼吸系统` 等）的 `POST /api/user/doubt` 全部 400「未知题库」。白名单补上 `neike_xt_a2`，分库仍按 `@` 前前缀放行。
- **单测补覆盖**（`tests/test_server_api.py` 的 `test_11_doubt_aggregation`）：新增 `neike_xt_a2` 与 `neike_xt_a2@呼吸系统` 两条上报必须 200，聚合断言随之改为 `total=5 / rows=6`，并校验两个新分组出现在 `banks` 里——以后再加题库漏登记会被这条用例挡住。

---

## v3.9.8 — 2026-12-29

### 安全
- **公共 AI 额度预检**（`server.py` 的 `POST /api/ai/proxy`）：v3.9.6 把 `ai_usage_consume()` 挪到「连上上游之后」是为了不白扣次数，但漏了请求前预检——额度已满的账号仍会先把完整请求发给付费上游、等连上才发现扣不到额度并回 429，钱照花。现在在发请求前先查 `ai_usage_info()`，`left <= 0` 直接 429 并打一条 `[ai.relay] 公共额度已用完`；真正扣减仍是后面那次原子操作。
- **`Origin: null` 不再一律放行**（`bad_origin()`）：`<iframe sandbox>` 和 `data:` URL 都能发 `Origin: null`，任意第三方页面都能借此通过校验。现在只有 `PREVIEW_MODE`（沙箱预览）放行，生产按跨站拒绝。
- **同源校验的 Host 比较**：优先用 `X-Forwarded-Host`（反代会改写 `Host`），并做小写比较，避免反代后合法写请求被误判 403。
- **`client_ip()` 取真实 IP 的顺序**：先信 `X-Real-IP`（代理覆盖写入）；`X-Forwarded-For` 改为从右往左找第一个非内网/本机地址——原来取最左那一项，代理「追加」该头时客户端能自己伪造首个 IP 绕过登录限速。
- **`POST /api/user/doubt` 题库白名单**：`bank` 只接受 `waike` / `neike_xt`（分库按 `@` 前的前缀判断，见 `_DOUBT_BANKS`），虚构库名直接 400，避免已登录账号每天写 60 条垃圾记录污染后台列表。新增题库时要同步这个元组。

### 修复
- **手动同步的 409 文案**（`app/src/10-cloud.js`）：`pushNow()` 在冲突时用户选「取消（采用云端进度）」的路上原来直接 `return`，`syncNow()` 只看 `syncState === "saved"`，于是弹出「已同步到服务器」——实际本地覆盖并未发生。现在 `pushNow()` 返回 `"adopted"` / `"saved"` / `"skipped"`，`syncNow()` 对 `"adopted"` 提示「已采用云端进度」。

### 说明
- 未改的部分：`ai_own_target()` 仍允许 `http://` 自建端点（学生自建网关可能是 http，内网/本机已由网段校验 + 禁重定向挡住），DNS 重绑定窗口在注释里已写明；`_AI_USAGE` / `_DOUBT_SEEN` / `_LOGIN_FAILS` 仍是进程内状态；`formsubmit.co` 的 `_captcha: "false"` 属第三方表单服务，换通道才能根治。

---

## v3.9.7 — 2026-12-29

### 修复
- **练习页作答时隐藏考点标签**（`app/src/07-render.js` 的 `questionHTML()`）：题干下方的标签里很多是证型名、方剂名（如「龙胆泻肝汤」「肝经湿热」），作答前显示等于直接把答案送到眼前。改为只有 `st.revealed` 为真（已提交 / 已选「不会」/ 回看已答过的题）时才渲染 `tagHTML(q)`，判分后标签照常可点、可跨库检索。
- **背题模式保持显示**：`memoHTML()` 本来就是答案外露的浏览态，标签继续显示，方便按考点串题背。
- 隐藏时打一条 `[tag] 作答中隐藏考点标签 bank/qid/tags` 的排查日志，便于确认命中。

### 说明
- 标签只影响展示：不改题号、不改判分、不进统计与错题本；`?selftest=1` 的断言只检查 `tagHTML` / `openTagPanel` / `tagJump` 存在，不受影响。

---

## v3.9.6 — 2026-12-29

### 安全
- **AI 中转 SSRF 加固**（`server.py`）：`ai_own_target()` 补 `ip.is_unspecified`（`0.0.0.0` / `::` 在 Linux 上就是本机，原判断只查 private/loopback 会漏）；中转改用自定义 `_NoRedirect` opener，上游只要回 3xx 直接拒绝——原来的 `urlopen` 默认跟随重定向，「公网地址 302 到 `127.0.0.1` / `169.254.169.254`」可以绕过前置 IP 校验。上游错误体写日志前过 `_scrub()`，抹掉 Bearer/sk- 形态的密钥片段。
- **公共 AI 额度改为「连上上游再扣」**：原来先扣额度再发请求，连接超时这条路径既不退额度也不回 200，用户当天的次数白扣；现在 429 的语义也只在真正用满时出现。
- **质疑上报服务端去重与限额**（`POST /api/user/doubt`）：前端那条「同设备同题一天一次」存在 localStorage 里，脚本刷接口可以无视；现在服务端按 `(账号, 题库, 题号, 当天)` 去重（重复上报直接返回成功但不写库），并按账号每日上限（`ZYWKX_DOUBT_DAILY`，默认 60）返回 429。`verdict` 只接受已知枚举。
- **基础安全响应头与目录列表**（`server.py`）：`end_headers()` 统一补 `X-Content-Type-Options: nosniff` / `X-Frame-Options: DENY` / `Referrer-Policy: same-origin`；重写 `list_directory()`，`/banks/` 这类目录不再列文件名。写接口（POST/PUT/DELETE）加同源校验：浏览器带来的 `Origin` 与 `Host` 不一致直接 403（`Origin` 缺失或为 `null` 时放行，不影响命令行与预览 iframe）。
- **代理后的真实 IP**：`client_ip()` 在「对端是内网/本机」时读 `X-Forwarded-For` / `X-Real-IP`，避免 Nginx / Meoo 反代后所有人共享一个限速桶、互相锁住登录。
- **`deploy/install.sh` 不再写死 `admin123`**：不传 `ADMIN_PASS` 就交给 `server.py` 首次启动随机生成（与后端拒绝弱默认值的行为一致），传了弱密码直接退出；安装结束时提示去 `journalctl` 取一次性密码。

### 修复
- **跨库考点卷必现失效**（`app/src/13-tags.js`）：`tagDrill()` 先调 `closeTagPanel()`（它会把 `TAG_PANEL` 置空）再把 `TAG_PANEL` 传进 `switchBank().then()`，导致回调拿到 `null`、固定提示「当前题库没有这个考点的题」。改为进异步前先把标签名存进局部变量。
- **冲刺自动翻页乱跳**（`app/src/14-cram.js` / `app/src/10-cloud.js`）：`ensureCramTimer()` 现在只在 `st.tab === "practice"` 时起定时器，回调里再核一次页签；`handleSessionExpired()` 与 `doLogout()` 统一走 `stopTransientTimers()` 清掉 `exTimer` / `cramTimer`，退出登录或掉线后不再每 15 秒强制 `save(); render();` 抢页面。注释同步改为「`st.cram` 只在内存，刷新即退出冲刺」（`serializeState()` 本就不含它）。
- **模考存档键**（`app/src/12-exam.js`）：`exKey()` 从 `currentUser.name`（显示名，可改可重名）改为 `id || username`，两个同名学生不再串同一张卷；`startExam()` 题池为空时取消组卷并提示；`gradeExam()` / `submitExam()` / `examResultHTML()` 补 `!q` 判空（失效题号不再计入错题本）；`examTopicHTML()` 的板块名补 `esc()`。
- **AI 额度弹窗显示真实额度**（`app/src/04-ai.js`）：`openQuotaModal()` 优先读服务端 `AI_SERVER_QUOTA`，公共通道下不再显示「已用 0 / 10」；`reportAiDoubt()` 的去重日期改用本地 `todayKey()`（UTC 日界在北京时间 00:00–08:00 会差一天）。
- **练习页空值保护**（`app/src/07-render.js`）：`questionHTML()` 遇到不在当前题库的题号时给可读提示，不再 `q.stem` 抛 TypeError 白屏。
- **登录同步时间戳**（`app/src/10-cloud.js`）：`syncOnLogin()` 采用云端进度改走 `applyRemoteState()`，不再 `save()` 把 `updatedAt` 覆盖成本地 `Date.now()`（否则本地时间永久领先，之后再也比不出云端更新）。
- **口径与转义**：`memoDoneCount()` 改为在 `memoOrder()`（当前库、去掉缺图题）里计数，与分母一致；`exportMistakes()` 跳过失效题号并过滤文件名非法字符；`renderUpdateNotice()` 对公告条目补 `esc()`；`exportMarks()` 对昵称补 `esc()`。
- **云库翻页稳定排序**（`server.py` 的 `SupabaseStore`）：`list_users()` / `list_states()` / `list_sessions_all()` 的翻页查询补 `order`（`username.asc` / `owner_id.asc`），超过一页时不再漏行或重复。
- **PWA 后台页判定**（`app/pwa/sw.js`）：`isAdminPage()` 从后缀匹配改为按路径段边界判断，`/foo-admin` 不再被当成后台页。

### 说明
- 未做的两项：`_AI_USAGE` 仍是进程内字典（重启清零、多实例不共享），改成数据库记账要新增表和写入路径，留到下个版本；GitHub 上 `fix/priority-audit-v3.6.1` 分支与 PR #1 需在网页端关闭，脚本侧没有删除远端分支的凭据。
- `runAIFollow()` 的追问文案写死「你觉得怎么改更准确」，自查场景下措辞略偏，属文案问题未改。

---

## v3.9.5 — 2026-12-29

### 新增
- **管理后台「AI 自查可疑题」汇总**（`app/admin_template.html`）：学生在自查里被 AI 判为「可能有问题」时，前端把题库、题号、账号与 AI 给出的理由上报到 `POST /api/user/doubt`，后台按「题库 + 题号」聚合成一张清单，显示被质疑人数、质疑次数、最近一次理由与时间，排序按 **人数 → 次数 → 最近时间**（多人独立质疑同一题比单人反复点更值得先看），支持「全部时间 / 近 7 / 30 / 90 天」窗口切换。
- 明细表 `ai_doubts`（`deploy/meoo_schema.sql`、`migrations/20261229_093434_ai_doubts.sql`，SQLite 侧在 `server.py` 的 `SQLITE_SCHEMA`）：`ts / bank / qid / no / username / verdict / reason`，只新增表，不改既有表结构；云库没跑迁移时写入被吞、汇总返回空，刷题不受影响。云库迁移已执行（`meoo-cli cloud migrate --name ai_doubts`）。
- 聚合口径在 `server.py` 的 `aggregate_doubts()`（纯函数，便于单测），`GET /api/admin/doubts?limit=&days=` 只对管理员开放。

### 说明
- 上报按「设备 + 题库 + 题号 + 当天」去重（`localStorage` 的 `zywkx_doubt_*`），同一台设备同一天不会反复刷次数；上报失败静默，不打断刷题。
- 质疑只是线索：**不改题、不改答案、不影响判分与统计**，管理员核实后仍按题库勘误流程改 `questions.json` 与 `explain/*.txt`。
- 单测新增 `test_11_doubt_aggregation`：未登录不能上报、学生不能看汇总、两个账号质疑同一题会聚成一条并按人数排在最前。

---

## v3.9.4 — 2026-12-29

### 新增
- **AI 题目自查：允许学生质疑「题目有没有可能出错」**（`app/src/04-ai.js` 的 `buildAiCheckPrompt()` / `runAICheck()` / `renderAiCheck()`）：解析下方新增按钮「🔍 题目有没有可能出错？」，把题干、全部选项、题库答案、自带解析（以及 `q.off` 非本库标注、`q.fimg` 缺图标记）一起交给 AI，按命题审核的角度核对四件事——题干是否残缺缺前提、选项是否自相矛盾或全错、题库答案是否真的最优、解析结论有没有挂错选项。
- **结论可视化**：`aiCheckVerdict()` 从回答开头判倾向，显示绿色「可能没问题」或红色「可能有问题」胶囊；判为可能有问题时多给一个「反馈给管理员（附带题库与题号）」按钮，直接调 `openReport(q.id)`，报错弹窗里已带题库与题干，学生不用重述。
- **自查结果按题缓存**：缓存键是 `题库:题号|check`（与增强解析的缓存键分开，互不覆盖），核过一次再点不重复消耗 AI 次数。
- 答题页与背题页都接了入口（`app/src/07-render.js` 的 `aiBlock`、`bindQuestion()`、`bindMemo()`，以及 `app/src/09-bindings.js`）；样式为 `app/template.html` 末尾的「v3.9.4 · AI 题目自查」块（`.aichip` / `#btnAiCheck` / `#btnCheckReport`）。

### 说明
- 自查只作提示：**不改题、不改判分、不进统计**，最终以管理员核实为准。误判（AI 说有问题但其实没错）的代价只是多一次人工复核，不会影响学生的进度数据。
- 自检新增两条断言：`runAICheck` / `buildAiCheckPrompt` 存在，以及 `aiCheckVerdict()` 对「结论：可能没问题 / 可能有问题」的判定方向正确。

---

## v3.9.3 — 2026-12-29

### 修复
- **已经打开过站点的浏览器还在跑旧页面**：`sw.js` 是 cache-first，上一版只改了前端代码却没动版本号，缓存名仍是 `zywkx-pwa-3.9.2`，于是已经安装过 PWA / 打开过页面的浏览器会继续用旧 `index.html`（自备 API 那版仍是浏览器直连厂商 → 继续报跨域）。版本升到 3.9.3，缓存换名、`skipWaiting` + `clients.claim` 生效，并预缓存新页面。
- **失败原因看不出来**：`runAI()` / `runAIFollow()` 对 401 / 503 分开提示——401 是登录态过期（重新登录即可），503 是公共通道未配置（改用「我的 → 我的 AI API」），不再一律显示「请稍后重试」。

### 诊断
- `POST /api/ai/proxy` 增加中转日志：只打印「公共 / 自备 + 上游主机名」和上游状态码，**不含 Key**，用于定位「到底卡在哪一层」。
- 前端 `runAI()` / `runAIFollow()` 失败时打 `console.warn("[ai] … status= msg= own=")`，出问题能在控制台一眼看到是哪条通道、哪一层返回的。

### 修复（缓存策略）
- **`sw.js` 的页面导航改成 network-first**：原来页面外壳 cache-first，只要版本号没变就会一直跑旧 `index.html`；现在打开页面先取网络上的最新版，失败（离线）才回落缓存，不再依赖每次发版都记得改版本号。静态资源仍 cache-first + 后台更新，`/api/*` 照旧不拦截不缓存。

---

## v3.9.2 — 2026-12-29

### 新增
- **公共 AI 增强解析重新接通**：`server.py` 的 `ai_proxy_config()` 改为双源读取——优先环境变量 `ZYWKX_AI_*`，取不到时读部署目录的 `secrets/ai.env`（`/secrets/` 已在 `.gitignore` 排除、`.dockerignore` 用 `!secrets/**` 保留进构建包）。密钥只留在服务端，`/api/ai/status` 与 `/api/ai/proxy` 均需登录，按「日期 + 账号」计额度（默认每人每天 10 次）。前端零改动、零凭据。
- **`temperature` 变为可选配置**（`ZYWKX_AI_TEMPERATURE`）：原先写死 `0.3`，遇到只接受固定温度的模型会直接 400（实测 `moonshotai/kimi-k3.2-flash` 只允许 `1`）。现在不配就不发这个字段，用上游默认值。
- **AI 追问**（上一版已实现）在同一条通道上验证通过：把上一版解析带进 prompt，要求换生活化类比重讲 + 逐项说明为什么不选 + 给记忆口诀。
- **自备 API 也走服务端中转**：厂商普遍不给浏览器 CORS 头，直连必然失败。新增 `POST /api/ai/proxy`（需登录），前端 `streamAI()` 在线时改由本站带上用户自己的端点 / Key / 模型转发，Key 用完即弃、不落盘不写日志，也不占公共体验额度；离线单文件版与纯静态演示版没有服务端，仍走浏览器直连。为防本站被当成内网跳板，`ai_own_target()` 限制 http(s) 协议并解析域名后拒绝回环 / 内网 / 链路本地 / 保留地址，同时校验字段长度。
- **公共通道与自备 API 合并到一条中转路由**：`POST /api/ai/proxy` 按「是否带 endpoint/key/model」分流——带则用用户凭据转发（不占额度），不带则用服务端密钥转发并计额度；前端 `streamAIProxy()` 同步改打该路由，`/api/ai/explain` 降级为旧路径别名（缓存过的旧页面照旧可用）。一条出口、一套流式实现，少一条要维护的分支。

### 验证
- 真实调用：公共通道 SSE 正常返回，`/api/ai/status` 额度 10 → 使用 1 → 9；追问 prompt 返回 239 字换讲法解析。
- `/api/ai/proxy` 单测：未登录 401；只填部分凭据 / 内网地址（127.0.0.1、10.0.0.8、localhost）/ 非 http(s) 协议均 400；完全不带凭据走公共通道（未配置 503，配置了打上游）。
- 公共通道真实调用（不带任何凭据打 `/api/ai/proxy`）：200 `text/event-stream`，返回「用寒凉药物清解热邪、消除热毒，以治疗热毒证的方法。」25 字。

### 修复（题库勘误 · 题干不完整）

学生反馈「题目报错 · 题干有误」后全库扫描，确认存在一类**题干失依附**缺陷：题目从共用题干（A3/A4 组题）里被拆散，只留下指代词，单独看没有可作答的前提。逐题处理（不动答案与解析）：

| 题库 | 题号（id） | 原题干 | 处理 |
|---|---|---|---|
| neike_xt | 831 | 如需明确诊断首先应做的检查是 | 补回病例主体：`一名原因不明的淋巴结肿大、疑诊淋巴瘤的患者，如需明确诊断首先应做的检查是`（依据该题解析） |
| neike_xt | 2116 | 若肾活检示… | 去掉「若」，改为陈述句，可独立作答 |
| neike_xt_a2 | 1122 | 若肾活检示… | 同上 |
| neike_xt_a2 | 1061 | 其治疗的最终目标是()。 | 补「慢性肾脏病患者」主体（依据该题解析） |
| neike_xt_a2 | 1132 | 若为上述病理类型,首选治疗药物为()。 | 补「一名狼疮性肾炎患者」主体（依据该题解析） |
| waike | 14 / 24 / 25 / 567（题号 14/24/25/569） | 其病因属…的疾病是 | 「其」改为「下列疾病中，病因…」，不再依赖上文 |
| waike | 736（题号 738） | 上述选项中，不是脱疽… | 「上述选项中」改为「下列各项中」 |

「该心电图的诊断考虑」（neike_xt 1034 / 1085）属另一类**缺图题**，解析里已标注「依赖心电图图形、题库无图」，且构建期打了 `fimg`（模考自动剔除），本次不动。

---

## v3.9.1 — 2026-12-29

把 5032 道题从「一道道刷」串成「一张知识网」，并补上考前最后一晚和「还是没懂」这两个真实场景。

### 新增
- **考点标签网**（构建期 `app/build.py` 的 `TAG_RULES` / `extract_tags()`，前端 `app/src/13-tags.js`）：按「证型 · 方剂 · 术式」三张特征词表在题干 / 选项 / 解析里打 `q.tg`（每题最多 4 个），构建同时产出跨题库索引 `tags.json`。答题页与背题页题干下方渲染成可点标签，点开是 `考点` 弹层：按题库分组列出同考点的所有题，可切库查看、点题直接跳过去练，也能一键「练这个考点的 10 题」。索引取不到（离线版 / 演示版）时退化为在当前已加载题库内检索，不报错。只做标注，不改题号 / 选项 / 答案 / 解析。
- **背题模式「冲刺 30 分钟」**（`app/src/14-cram.js`）：抽「按刷错次数排序的高频错题 + 未背过的题」共 40 道，一屏一题大字（题干 19px、选项 16px、解析 15px），默认 15 秒自动翻页，可关自动、标记已背过、键盘 ← → / Enter / M / A / Esc 操作；不写 `queue / used / stats / mistakes`，切库、重开一轮、重置当前库都会作废这份临时清单。
- **AI 追问「我还是不懂，换个说法」**（`app/src/04-ai.js` 的 `runAIFollow()`）：AI 解析生成后出现追问按钮，把上一版解析一起带上并要求彻底换讲法（生活化类比 + 逐项说清为什么不选 + 记忆口诀）；复用同一条 SSE 通道（自备 API 或服务端代理），`streamAI` / `streamAIProxy` 增加可选 prompt 参数，原调用行为不变。

### 说明
- `_select_fresh` 之类后端逻辑未改动；本版只涉及构建期标注与前端的渲染、视图与 AI 追问。
- 离线单文件版同样带标签（题目内嵌 `tg`），跨题库索引缺失时退回本地检索。

---

## v3.9.0 — 2026-12-29

把「今天该复习什么」「离考试还有几天」「这次模考哪个板块最拖分」三件事从数据里提到台面上。

### 新增
- **今日该复习条**（`app/src/08-marks.js` 的 `dayBarHTML()`，渲染在练习页顶部）：按错题的 `due` 统计到期量，显示「今日到期 N 题」+「开始复习」按钮，点开即按到期顺序进入错题重练（`app/src/02-state.js` 的 `dueReview()` / `reviewDue()`）。间隔复习关闭时如实提示「间隔复习已关闭」，不误导为没题可练。
- **按题库的考试倒计时**（`EXAM_DATE_DEFAULT` + `examDateOf()` / `examDaysLeft(bankId)`，`app/src/02-state.js`）：中医外科学默认 2027-01-04、两套内科学默认 2027-01-06，分库虚拟 id（`父库@分库名`）自动归到父库；`examBannerHTML()` 改为题库选择页逐库列剩余天数，练习页顶部同时显示当前库剩余天数。「我的 → 考试倒计时」改成每库一个日期输入框，存 `settings.examDates`，清空即暂停该库倒计时；旧的单一 `settings.examDate` 仍作兜底，不破坏老存档与自检。
- **模考失分板块**（`app/src/12-exam.js` 的 `examTopicRows()` / `examTopicHTML()`）：交卷结果页按 `TOPIC_MAP` 聚合错题与未答，按失分率排序成条形行，点「练 10 题」直接生成该板块专项卷。
- **雷达跳专项卷改成 10 题**：`startTopic(topic, limit)` 增加可选截断参数（不传保持整板块），「我的 → 薄弱板块」的按钮改为「练 10 题」，用 10 题小卷替代一次性几百题的长队列。

### 兼容
- `settings.examDates` 已登记进 `normalizeSettings()`（只接受题库 id 作键 + 真实日期回验），可随账号同步；非法键（含 `@` 分库）与非法日期直接丢弃。
- 新样式只有 `v3.9.0 · 今日复习 + 按题库倒计时` 一个 `.daybar` 块，全部走既有 token，未引入 `backdrop-filter` 与动画（v3.8.7 的降载结论不变）。

### 验证
- `python3 app/build.py` → `version: 3.9.0`，三库 1325 / 2341 / 1366
- `python3 app/build_offline.py`、`python3 -m unittest discover -s tests` 9 项通过
- `?selftest=1` 冒烟新增「按题库取考试日」「按库考试日只保留合法值」「今日复习函数存在」三类断言

---

## v3.8.9 — 2026-12-28

深色主题精修：把「半透明卡叠在近黑底上」的糊感拆成三级抬升面，重算文字与描边对比度。

### 优化
- **层级**（`app/template.html` 新增 `v3.8.9 · 深色主题精修` 块）：背景压到 `#080a11`，卡片由 `rgba(28,38,62,.52)` 抬到 `rgba(30,34,46,.82)`，卡内嵌块 `--card-2` 再深一档，形成「背景 → 卡片 → 嵌块」三级抬升，卡面不再和背景混在一起。
- **描边三档**：`--line` 从 0.14 降到 0.10、`--line-soft` 0.06，只在 hover / 选中态用 `--line-strong` 0.20 亮起来；卡片顶边高光从 0.34 收到 0.20，选项内高光从 0.5 收到 0.05，不再满屏白线。
- **文字四阶**：`--ink #edf0f7` / `--ink2 #c3cad9` / `--ink3 #99a2b4` / `--ink-4 #7e8799`，在 0.82 不透明卡面上约 15.6 / 9.4 / 6.2 / 4.7 : 1。
- **组件级补丁**：时长计时块去掉浅米底（`#f6efe1`）改 `rgba(255,255,255,.06)`，`warn` 改深红底；开关关态轨道从 `.12` 提到 `.15`；顶栏页签选中项改为轻微抬升 + 细高光；实色强调面（主按钮、目标按钮、分库选中胶囊）深色下统一用更深一档的 `#f3856c → #dc5a42` 渐变，白字更稳；登录遮罩、下拉框、`::selection` 一并按新底色校正。
- **不动性能结论**：全部是颜色与阴影，未引入 `backdrop-filter` 或动画（v3.8.7 的降载保持不变）。

### 验证
- `python3 app/build.py` → `version: 3.8.9`，三库 1325 / 2341 / 1366
- 产物含 `--card:rgba(30,34,46,.82)`、`--paper:#080a11` 与 4 套皮肤深色组合
- `python3 -m unittest discover -s tests` → 9 项通过；`python3 app/smoke.py` → 自检全绿
- 深色对照页截图核对：页签、答题卡、选项、判定条、统计卡、打卡日历、开关、按钮在深色下层次分明

## v3.8.8 — 2026-12-28

新增「我的 → 皮肤中心」：4 套预设画面主题，点一下立即生效，随账号同步。

### 新增
- **皮肤中心**（`app/src/06-appearance.js` 的 `SKINS`、`app/template.html` 的皮肤 CSS 块、`app/src/11-features.js` 的卡片与绑定）：预设 4 套 —— `glass` 液态玻璃（默认）、`paper` 宣纸、`jade` 青玉、`dusk` 暮山。每套只覆盖 `--paper` / `--paper-deep` / `--accent*` / `--sh-accent` / `--glow-1..2` 与 `body:before` 的四团光斑配色，不改任何 class 名与 DOM 结构，`?selftest=1` 不受影响。
- **深浅色自动适配**：深色组合用 `[data-theme="dark"][data-skin="…"]`（特异度 0,2,0）压过裸的 `[data-theme="dark"]`，因此「宣纸 + 深色」得到暖夜墨色、「青玉 + 深色」得到墨绿夜，而不是退回冷蓝。
- **皮肤随账号同步**：`settings.skin` 加进 `normalizeSettings()`，非法 id 回落 `glass`（`skinOf()`），换设备/重装不会读到脏值；皮肤只换配色，不引入 `backdrop-filter`，不影响 v3.8.7 的降载结论。

### 验证
- `python3 app/build.py` → `version: 3.8.8`
- 产物含 `data-skin="paper|jade|dusk"`、`.skins`、`data-skin-opt`、`皮肤中心`
- `python3 -m unittest discover -s tests` → 9 项通过；`python3 app/smoke.py` → 自检全绿
- 预览切到「我的」可见 4 个皮肤卡，点选后 `html[data-skin]` 立即变化，深色下配色同步

## v3.8.7 — 2026-12-28

性能：修 Edge 下刷题页静置就让 GPU 满载、错题本卡死十几帧的问题。按同学反馈的卡顿诊断报告逐条核对了代码。

### 修复

- **全屏背景不再每帧重绘**：`body:before` 原来叠了 `filter:blur(48px)`（深色模式 66px）加 34 秒无限 `aurora` 旋转动画，背景一动，上层所有毛玻璃层每帧都要重新模糊采样；实测静置时 GPU 进程 CPU 130%~180%、GPU 引擎占 20%。现在去掉全屏滤镜与动画，只保留四团径向渐变本身（边缘本来就很柔和），静置 GPU 占用回落到接近 0。
- **毛玻璃收窄到一处**：`.stat`/`.card`/`.witem`/`.bank`/`.pill`/`.offtag`/按钮/输入框/开关/登录遮罩的 `backdrop-filter` 全部改为半透明白底（`--card`/`--glass` 系列 token 不变，观感接近），只有顶部页签常驻一层 `blur(12px)`。原先错题本 300 题会同时挂 313 个毛玻璃元素，现在为 0。
- **登录遮罩打开时底层主界面不参与渲染**：`.auth:not([hidden]) ~ .wrap{visibility:hidden}`，原来两层全屏同时在算样式与绘制。
- **错题本 / 收藏夹分段渲染**：`pagedList()` 首屏只渲染 50 条，底部「加载更多（还有 N 题）」每次再加 50；筛选或排序变化时回到 50 条。配合卡片 `content-visibility:auto`，屏幕外的题卡不再参与绘制。原先 300 题一次性 `innerHTML`，单次渲染 278ms、1700+ DOM 节点。
- **先出界面再同步进度**：`enterApp()` 改为先 `hideAuth()` + `render()`，`syncOnLogin()` 转后台，同步完成后再刷一次；原来 `await syncOnLogin()` 会把人挡在登录框前等 0.6~1.5 秒接口。
- **切回标签页拉取节流**：`visibilitychange` 触发 `pullRemote()` 前检查距上次拉取是否满 60 秒，避免每次切标签都打一次云端请求。
- **favicon 改内联空图标**：不再为 `/favicon.ico` 白跑一次 58KB 请求（PWA 图标仍走 manifest）。

### 验证

- `python3 app/build.py` → `version: 3.8.7`，三库 1325 / 2341 / 1366
- `python3 app/build_offline.py` → 5032 题离线包重建
- `python3 -m unittest discover -s tests` → 9 项通过；`python3 app/smoke.py` → `SELFTEST-PASS 86/86`
- 产物里 `backdrop-filter` 从 18 处降到 1 处，`body:before` 已无 `filter` 与 `animation`
- 控制台新增 `[perf]` 日志（首屏渲染、同步完成、列表分段、节流跳过），便于后续排查

## v3.8.6 — 2026-12-28

题目勘误（同学报错「题目报错 · 题干有误」，题号 398）。这一版与 v3.8.5 一起上线。

### 修复

- **内科学（学习通）第 398 题题干缺否定词**（`banks/neike_xt/questions.json`）：原文「胸部损伤的主要临床表现有( )」，而 A 胸痛 / B 呼吸困难 / C 咯血 / D 循环衰竭 全是主要临床表现、只有 E 咳痰不是，按原题干有四个正确答案。改为「胸部损伤的主要临床表现不包括( )」，与答案 E 及解析一致。只改题干，答案、选项、解析不动。
- **同类错位全库扫描**：解析里写了「故选 X」的题共 286 道，逐条比对 `answer` 全部一致，`故选` 类错位没有残留（上一版 393 题已修）。

### 验证

- `python3 app/build.py` → `version: 3.8.6`，三库 1325 / 2341 / 1366
- `site/` 与 `docs/` 产物中 398 题题干已是「不包括」，393 题 `answer` 仍为 4
- `python3 app/build_offline.py` → 5032 题离线包重建
- `python3 -m unittest discover -s tests` → 9 项通过；`python3 app/smoke.py` → `SELFTEST-PASS 86/86`

## v3.8.5 — 2026-12-28

题目勘误（同学报错「题目报错 · 答案有误」，题号 393）。

- **内科学（学习通）第 393 题**「胸部损伤后胸部X线检查对下列意义不大的是」：`banks/neike_xt/questions.json` 的 `answer` 由 `3`（D 判定有无合并损伤及病变）改为 `4`（E 确定剖胸手术探察的指征）。
  - 依据：X 线可判定肋骨骨折、胸膜腔积气与肺萎陷、积血及容量，也能提示合并损伤（异物、膈疝等）——D 恰是教材列出的「能判断」项；是否剖胸探查以临床为准（进行性血胸、持续大量漏气、心脏压塞），X 线不能确定手术指征。
  - 原解析正文写的就是这个逻辑，只是结论错挂到 D 上，属结论与正文自相矛盾的数据错误。
- `banks/neike_xt/explain/08.txt` 第 393 行解析同步重写，结论落在 E。
- 版本同步：`app/VERSION`、`app/notice.json`、本文件顶条一致为 3.8.5。

验证：`python app/build.py` 通过（题库校验含答案下标合法性），`python app/smoke.py` 自检通过，构建后 `site/banks/neike_xt.json` 中该题 `answer` 为 4。

## v3.8.4 — 2026-12-27

仓库整洁度与工程化：构建产物不再进版本库，补上后端接口单测与 GitHub Actions，修掉一批构建脚本与文档的陈旧问题。

### 仓库与构建

- **构建产物移出版本库**：`site/`（3.5 MB）、`docs/`（2.9 MB）、`offline/`（2.8 MB）原本占仓库约 66%，现在全部 `.gitignore`，改一行源码不再提交几 MB 产物 diff。产物改由 `python app/build.py` / `app/build_offline.py` 现生成：`site/` 供 Meoo 容器部署，`docs/` 由 CI 发布 Pages，`offline/` 作为 CI artifact
- **新增 `.github/workflows/pages.yml`**：push/PR 跑「构建 + 后端单测」；main 上再发布 `docs/` 到 GitHub Pages、上传离线单文件版。首次启用需在仓库 Settings → Pages 把 Source 选成「GitHub Actions」
- **清掉仓库根目录的工具残留**：`.todo/`（14 个平台任务 JSON）、`skills/`（技能缓存目录）、`src/supabase/`（未被 Python + 原生 JS 引用的 TS 类型文件）不再跟踪
- **发布物不再残留空壳题库**：`build.py` 写 `site/banks`、`docs/banks` 前先删掉不在当前 `BANKS` 里的旧文件——`{"questions":[]}` 的 16 字节 `neike.json` 就是旧库下架后留下的
- **`sw.js` 预缓存按部署分别生成**：`PRECACHE` 里的 `./admin.html`、管理端图标与 manifest 只有 `site/` 有，GitHub Pages 的 `docs/` 没有；新增 `$ADMIN` 占位由构建替换（`site/` → 后台资源，`docs/` → `[]`），演示站安装 SW 不再打 404

### 修掉

- `build.py` 环境变量 `ZYwkx_SHARE` 拼写笔误 → `ZYWKX_SHARE`（原来设了也不生效）
- README 自动改写版本号的正则只匹配「当前版本 **vX**」，标题行「版本 **vX**」匹配不到，改成两条正则都覆盖
- `smoke.py` 的 `tempfile.mkdtemp()` 浏览器配置目录用完不删，每次冒烟留几十 MB 在 `/tmp`，改用 `finally` + `shutil.rmtree`

### 新增测试

- `tests/test_server_api.py`（unittest，零依赖）：拉起真实 `server.py` + 临时 SQLite + 随机端口，覆盖 9 组接口语义——健康检查与静态页、未登录 401 与非管理员越权、登录 5 次失败锁定 429、重复账号 409、批量导入（全无效 → 400 带明细 / 有效行 → 200 且真的能登录）、进度乐观锁 409 带回云端 `state`/`rev`、停用踢下线与启用恢复、改密撤销其它会话。实际耗时约 1.3 秒
- `mise.toml` 新增 `tasks.test` → `python3 -m unittest discover -s tests -v`

### 文档

- **README 重写**：删掉早期 WorkBuddy SDK、手机号/微信登录、SDK 加载策略等已过时内容，补上真实目录结构、接口清单、双存储说明、`mise run` 任务、测试与三种部署方式；分支与版本行与 `AGENTS.md` 对齐

### 验证

- `python3 app/build.py` → `version: 3.8.4`，三库 1325/2341/1366，`stale bank removed: site/banks/neike.json` + `docs/banks/neike.json`
- `python3 -m unittest discover -s tests -v` → 9/9 OK（1.3s）
- `python3 app/smoke.py` → `SELFTEST-PASS 86/86`
- 仓库跟踪文件：`site/` 17 → 0、`docs/` 13 → 0、`offline/` 1 → 0、`.todo/` 14 → 0、`skills/` 16 → 0、`src/` 3 → 0

---

## v3.8.3 — 2026-12-27

后端可靠性与性能：云端全量读取翻页、后台账号列表去掉 N+1、账号不存在不再空等、进程内共享状态加锁。

### 修复

- **云端全量读被静默截断**（`server.py` `SupabaseStore._select`）：PostgREST 单次最多返回 1000 行，原来 `list_users()` / `list_states()` / `list_disabled()` 都是一次读完，账号或状态超过 1000 条后统计、账号列表、导入查重会悄悄少数据。改为 `limit`+`offset` 每页 1000 行翻页（显式传 `limit` 的单条查询仍走单次请求，不额外翻页）。
- **`GET /api/admin/users` 的 N+1**：原来先对全量用户逐个 `count_sessions()`（每个账号一次 REST），最后才切页。改为先按 `page/size` 切页，再用新的 `list_sessions_all(kind, now_ts)` 一次拿到全部账号的有效会话数（SQLite 用 `GROUP BY`，云端优先走 `count_sessions_by_user` 函数、没建该函数时退化为一次普通查询），只有批量查询整体失败才回退逐条。
- **账号不存在时白等约 2.5 秒**（`SupabaseStore.FRESH_DELAYS`）：复制延迟重试原来 5 次共约 2.5 秒，登录查不存在账号、后台新增账号查重都会空等，还放大了「按耗时猜账号是否存在」的特征。改为 1 次 0.25 秒；`[user.login]` 会打印失败查库耗时便于观察。
- **云端批量导入逐条 POST**（`create_users_bulk`）：改为 200 条一批插入，整块失败时才退化为逐条重试并继续如实回报「已写入 N 个」。
- **多线程共享状态无锁**：`_LOGIN_FAILS`（`_LOGIN_MUTEX`）与 `_DISABLED_CACHE` / `_STATS_CACHE`（`_CACHE_MUTEX`）加锁；`disabled_usernames()` 返回副本，避免调用方在遍历时被其他线程改写。`STORE_REF` 删除，改为 `prepare_items(items, store)` 显式传存储。
- **管理员「待改密」误判**：`admin_must_change()` 原来只看最近 50 / 20 条审计日志，改为 `store.has_audit(action, actor/target)` 精确查询（带 `limit 1`）。
- **导入无有效行返回 200**：改为 HTTP 400（正文仍带 `skipped` / `invalid` 明细）；后台 `adminReq` 把失败响应挂到 `err.data`，`importUsers()` 在 catch 里继续展示「新增/跳过/失败」和未导入行明细，交互不变。

### 验证

- `python3 -m py_compile server.py` 通过；`python3 app/build.py`：`version: 3.8.3`，三库 1325 / 2341 / 1366。
- `python3 app/smoke.py`：`SELFTEST-PASS 86/86`。
- 本地起服务后抽查 `/api/health`、首页 200、后台 `/admin.html` 200；`GET /api/admin/users` 与导入空行（400）走真实接口验证。

---

## v3.8.2 — 2026-12-27

修掉一批练习与模考链路上的体验问题，重点是错题本导出、模考串库和收藏夹按钮失效。

### 修复

- **错题本导出样式全丢**（`app/src/03-search.js`）：导出的独立 HTML 里引用了 `var(--card)` / `var(--ink)` / `var(--green)` / `var(--danger)` / `var(--gold)` / `var(--sunk-2)` 等页面变量，但导出文档没有 `:root` 定义，颜色与边框全部失效。改为在导出样式里写死等价色值；标题、`<h1>`、页脚与下载文件名改为跟随当前题库（`BANK_MAP[st.activeBank].name`），导出内科题不再显示「中医外科学」。
- **模考存档跨库/跨账号串卷**（`app/src/12-exam.js`）：`EXKEY` 原来是全局单键，`ex` 在脚本加载时就读完，切题库后用旧题号查新题库的 `byId` 会拿到 `undefined` 直接渲染报错。改为 `EXKEY_<账号>_<题库>`；新增 `examSync()` 在进入模考页时校验卷子的 `bank` 与题号是否都在当前 `byId` 里，不匹配就作废并打 `[exam] …已作废` 日志；`examRunHTML()` 兜底也不再用未定义题渲染。
- **模考试卷混入缺图题**：`startExam()` 现在与随机练习一致，过滤 `q.fimg`。
- **收藏夹「只练这题」无响应**（`app/src/08-marks.js`）：`[data-retry]` 的点击委托原来只写在 `bindWrong()`，登录后直接进收藏夹展开题目点按钮没反应。改到 `bindMarks()` 里同样用 `#view` 委托一次（两个页面共用 `dataset.retryBound` 标记）。
- **回看态键盘跳题**（`app/src/09-bindings.js`）：`histFwd.length > 0` 且已判分时，Enter / N 调 `serveNext()` 会跳过缓存里的后续题，改为与「下一题 →」按钮一致先 `goForward()`。
- **回看触发云端推送**（`app/src/02-state.js`）：`applySnap()` 原来调 `save()`（含 `schedulePush()`），只看历史快照也会写云端。改为只 `persistLocal()`。
- **采用云端进度后本地时间永久领先**（`app/src/10-cloud.js`）：`applyRemoteState()` 走 `save()` 会把 `updatedAt` 改成 `Date.now()`，再读它当 `lastSyncAt`。改为保留云端的 `updatedAt` 并只写本机。
- **赞助弹窗刷新重复弹**（`app/src/11-features.js`）：`sponsorFlagKey()` 的 localStorage 记录只写不读，内存变量 `_sponsorShown` 刷新即失效。改为先读记录、命中就跳过。

### 验证

- `python3 app/build.py`：`version: 3.8.2`，三库 1325 / 2341 / 1366 解析齐全。
- `python3 app/smoke.py`：`SELFTEST-PASS 86/86`（新增「模考存档按账号与题库隔离」断言）。

---

## v3.8.1 — 2026-12-27

把公开暴露的公共 AI 密钥收回服务端，并修掉「重新开始一轮」误清全库进度的问题。

### 安全

- `app/src/04-ai.js` 删除 `AI_DEFAULT` 里用 base64 内嵌的公共通道端点 / Key / 模型（旧版本任何访客都能从页面源码里解出来）。现在 `AI_DEFAULT = { proxy: true, available: false }`，公共通道走 `/api/ai/status`（探测可用性 + 当日额度）与 `/api/ai/explain`（SSE 代理上游）。
- `server.py` 新增 `ai_proxy_config()`，端点 / 密钥 / 模型 / 每日限额只从环境变量读：`ZYWKX_AI_ENDPOINT`、`ZYWKX_AI_KEY`、`ZYWKX_AI_MODEL`、`ZYWKX_AI_DAILY_LIMIT`（默认 10）。任一缺失即视为通道未开启，前端显示「未配置」，不报错。
- 额度改为服务端按账号计数（`_AI_USAGE` + `_AI_MUTEX`，按 `(日期, 账号)` 记账，跨日清理）；上游返回空内容或连接失败时退还次数，客户端收到 429 才弹「额度用完」。
- 旧版前端内嵌的 Key 已经进过公开仓库，**必须在服务商后台吊销并轮换**——这一步只能在密钥平台完成。

### 修复

- `app/src/06-appearance.js` 的 `restart()` 原本 `st = freshState()` 再拼回错题本与累计，等于把收藏、背题标记、打卡日历、模考历史连同题库进度一起清空。改为 `newRound(true)`。
- `app/src/02-state.js` 的 `newRound(keepMistakes)` 重写：只重置当前题库这一轮的队列与作答统计，保留 `marks / memoDone / daily / totals / examHistory`，`keepMistakes` 为真时保留错题本。
- `app/src/10-cloud.js` 静默推送遇到 409 时由 `setSync("error", "云端有更新")` 改为 `setSync("conflict", ...)`，不再把版本冲突显示成「同步失败」。
- `app/src/10-cloud.js` 登录后调用 `refreshAiStatus()`，退出登录时清空 `AI_DEFAULT.available` 与 `AI_SERVER_QUOTA`。
- `app/src/11-features.js` 「我的 → AI 增强解析」优先显示服务端返回的真实额度；通道未开启时提示可自填 API。
- `app/src/12-exam.js` 自检断言去掉对 `AI_DEFAULT.key` 的假设，改为断言前端不再内嵌任何凭据；密钥泄漏检查的字符串改为拼接后再查（`["c2","st"].join("")`），避免断言把自身字面量匹配成泄漏（旧写法在打包产物里必然误报）。

### 验证

- `python3 app/build.py`：三题库 1325 / 2341 / 1366，版本 3.8.1。
- `python3 app/smoke.py`：`SELFTEST-PASS 84/84`。
- `GET /api/health` 正常；`GET /api/ai/status` 未登录返回「请先登录」，配置环境变量后按账号返回 `{enabled, dailyLimit, used, left}`。

---

## v3.8.0 — 2026-12-26

选项高亮换成「液体玻璃选中胶囊」，设置开关换成玻璃旋钮：位移与拉伸分两条线走，滑动带弹簧回弹与光带扫过。

### 新增

- `app/template.html` 新增 `v3.8.0 · 液体玻璃选中胶囊 / 玻璃开关` 覆盖层：`--gl-dur`（620ms）、`--gl-spring`（`linear()` 弹簧，`@supports` 判定，老浏览器回退 `cubic-bezier(.34,1.56,.64,1)`）。
- 胶囊分两层：`.gl-cap` 只负责位置（`transform: translate3d` + `transition`），`.gl-liq` 只负责形变（`@keyframes glStretchY`，线性）；两者分开，拉伸峰值落在途中而不是快到终点时。
- 方向决定支点：向下滑用 `transform-origin: center top`，向上滑（`.gl-cap.up`）换成 `center bottom`，拉伸始终朝前进方向。
- 玻璃细节：`.gl-ref` 折射高光、`.gl-shine` 一道光带扫过，都只动 `opacity` / `translate`，且只在当前高亮层上做 `backdrop-filter`。
- 答对后胶囊转为绿色染色玻璃（`.gl-cap.correct`），对勾改为 SVG + `stroke-dashoffset` 描边动画（`glDraw`）一笔画出。
- 开关：轨道 `i:before` 用 `scaleX` 弹簧填充靛蓝，旋钮 `i > b` 用 `translate3d` 弹簧滑动，拉伸交给 `glStretchX`；开向左侧支点、关（`.switch.off-dir`）换右侧支点。
- `app/src/07-render.js` 新增 `syncCapsule()` 与全局 `#glCap` 标记，`render()` 末尾在 `bindQuestion()` 后同步位置：`render()` 会重建 `#view`，新节点没有上一帧，所以先把胶囊放回上次几何位置并强制落一帧，再改到新位置，位移才真的“滑过去”。
- `app/src/11-features.js` 五处 `.switch` 轨道内加 `<b>`，并统一监听 `change` 重放拉伸、切换 `off-dir` 方向。
- `prefers-reduced-motion: reduce` 下位移与拉伸全部关闭，对勾直接显示，作答不受影响。

### 保持不变

- 所有 class 名（`.opt` / `.sel` / `.ok` / `.no` / `.dim` / `.switch`）与 DOM 结构主干；`?selftest=1` 断言、题库、统计、接口、`site/` 与 `docs/` 的生成方式均未改动。

### 修复（构建，2026-12-26 追加）

- 云端镜像构建报 `BUILD_COMMAND_FAILED`：根因是 `mise.toml` 声明了 `[tools] python = "3.13"`，Mise 的 `core:python` 后端要先 `git clone https://github.com/pyenv/pyenv.git` 解析版本，构建机到 GitHub 的链路超时（`Failed to install core:python@3.13 … operation timed out`），`mise install` 以 1 退出，整次打包失败。
- `mise.toml` 不再声明 `[tools] python`，三个 task 统一调用平台基础镜像自带的 `python3`（≥3.12，本项目纯标准库）；`tasks.dev` / `tasks.start` 改用 `depends = ["build"]` 声明构建前置，不再把 `python app/build.py` 塞进 `run`。
- 验证：`mise install` 输出「all tools are installed」（不再访问 GitHub）、`mise run build` 正常产出、`mise run dev` 在 3015 返回 200 且无 `X-Frame-Options`、`PORT=3101 mise run start` 的 `/api/health` 返回 200（`store` 为 supabase）。

## v3.7.2 — 2026-12-26

修复登录态过期时同步请求 401 被当成网络故障处理的问题。

### 修正

- `app/src/10-cloud.js` 新增 `handleSessionExpired(e)`：`/api/state` 返回 401（服务端「请先登录」）时，清掉 `currentUser`、停掉重试与休息计时器、回到登录页并提示「登录状态已过期，请重新登录」，不再显示会误导人的「同步失败，请检查网络后重试」。
- 三个同步入口（`syncOnLogin()`、`pushNow()`、`pullRemote()`）的 catch 都先过这道判断，401 直接短路，不再 `scheduleRetry()` 反复重试已失效的会话。
- 真正的网络异常（`e.network` 或非 401）仍走原有「同步失败」+ 重试逻辑，两种情况从此可以区分。

### 保持不变

- `/api/state` 未登录返回 401 是服务端既有且正确的鉴权行为，本次只改前端对它的响应方式；接口、存储与统计口径未动。

## v3.7.1 — 2026-12-26

动效从「淡入上浮」改为「横向滑动」：换题与换页签沿操作方向推入，弹层自底部滑出。

### 改进

- `app/src/07-render.js` 新增 `slideView()` / `slideAfter()`：`render()` 记录上一次的页签与题号，只在「页签变化」或「题号变化」时给 `#view` 加 `.slide-next` / `.slide-prev`，判分、开关设置等原地刷新不会重放动画。
- `app/src/02-state.js` 记录方向：`serveNext()` 与 `goForward()` 置 `navDir = 1`（从右滑入），`goBack()` 置 `navDir = -1`（从左侧滑回），`memoGo(step)` 按翻页方向决定。
- `app/template.html` 用 `slideNext` / `slidePrev` 关键帧（30px 位移，移动端 18px），弹窗 `.modal-card` 改为 `sheetUp` 自底部滑入，`#toast` 提示条上滑出现并带 22px 位移过渡。
- `app/admin_template.html` 的 `.dlg` 弹窗同步为底部滑入，`.atoast` 补上滑动过渡。
- `prefers-reduced-motion: reduce` 下所有滑动动画关闭，只保留直接显示。

### 保持不变

- 所有 class 名、DOM 结构与 `?selftest=1` 自检断言；题库、统计口径、AI 解析与后台接口均未改动。

## v3.7.0 — 2026-12-26

界面整体换成液态玻璃（Liquid Glass）：冷调极光底色 + 半透明磨砂面板 + 白色高光描边 + 冷调投影。功能、class 名与 DOM 结构一律不动。

### 新增

- `app/template.html` 与 `app/admin_template.html` 的 token 层重构：新增 `--glass` / `--glass-strong` / `--glass-line` / `--glass-hi` / `--blur`，面板底色、描边、高光、模糊强度全部走变量；圆角统一为 `--r-lg:24px` / `--r-md:18px` / `--r-sm:13px`。
- 背景改为四团彩色光斑（珊瑚 / 冰蓝 / 薄荷 / 丁香）缓慢流动的极光场，`body:before` 用 `blur(46px)` 软化，玻璃面板透过它产生折射与景深。
- 玻璃表面统一配方：`.card` / `.stat` / `.witem` / `.bank` / `.tabs` / `.auth-card` / `.modal-card` 走 `backdrop-filter`，顶部加一条由透明到白色的高光细线模拟边缘反光。
- 悬浮动效克制收紧：卡片与选项悬停上浮 1–3px 并提亮，`prefers-reduced-motion: reduce` 下关闭动画与位移，移动端降低模糊半径与光斑强度。

### 修正

- 深色模式从暖褐改为深空蓝（`#0a0f1d`），玻璃为 `rgba(28,38,62,.52)`，描边降到 14% 白，避免深色下「灰糊一片」。
- 后台看板同步换皮：KPI、卡片、表格表头、分库块、账号管理块、审计标签、弹窗与轻提示全部玻璃化，与学生端共用一套 token。
- `meta[theme-color]` 两端同步为新底色（学生端 `#e9eef9`、后台 `#eef2fb`），移动端浏览器调色板不再残留朱砂色。

### 保持不变

- 所有 class 名、DOM 结构与 `?selftest=1` 的 24 项自检断言；题库、进度、统计口径、AI 解析与后台接口均未改动。

## v3.6.2 — 2026-12-22

给「中医外科学」题库里混入的外学科题目加提示标签，不删题、不改答案与进度。

### 新增

- 构建脚本新增 `OFF_TOPIC` 规则表（`app/build.py`）：按题干特征词识别妇科、儿科题目，给题目打 `off` 字段，构建日志会打印标注数量
- 前端新增 `offTag()`（`app/src/01-core.js`），在**答题页、背题页、模拟考试、题库检索结果**四处显示「可能非本库题目 · 妇科 / 儿科」提示条（底色取自 `--gold-soft`，深色模式自动适配）
- 标注只做提示：题号、选项、答案、解析、已练题数、错题本、自定义进度全部不受影响

### 修正

- 同学反馈的第 452 题（id 450，治疗恶阻脾胃虚弱证首选方）与第 553 题（id 551，不属于胎萎不长病因）经核对**答案与解析均正确**，无需修改；真问题是这两道属于中医妇科内容
- 为避免误标，新增 `OFF_TOPIC_EXCLUDE` 外科病名排除规则：「产后乳痈」「剖宫产后股肿」「月经前乳房胀痛」「婴儿湿疹」「小儿蝼蛄疖」等外科病案不会被加上提示

## v3.6.1 — 2026-12-21

修正管理后台统计的重复计数，不改任何题库、进度与账号数据。

### 修正

- `server.py` 的 `bank_totals_from_state()` 原先把父库与「父库@分库」的 `totals` 直接相加，而分库与父库**共用同一批题号**，导致同一道题在总库和分库各练一次就被算成两题（实测「马雪婧」累计刷题量虚高到 **9101**，其中 `waike` 已练出 2217 题、`neike_xt` 出 4235 题，均超过题库总量）
- 改为按父库聚合：已练题数取 `used` 题号去重集合的并集；作答 / 答对次数按 `qstats` 逐题累加（`qstats[id] = {a, c}`，本身就是多次作答的累计值）；错题数取 `mistakes` 键去重集合
- 老状态可能把题号存成字符串，统一转 `int` 后再入集合，避免 `"1"` 与 `1` 被当成两道题
- 缺 `qstats` 的旧状态（v1 单题库）回退到 `totals` 计数，并按 `legacy_practiced` 单独累计，不受去重影响

### 口径（后台「统计口径」说明同步更新）

- 累计刷题量 = 各题库已练过的题目去重数（总库与分库重复练习只计一次）
- 累计作答 = 提交过答案的题次，多次作答累计（不含「不会」）；正确率 = 答对次数 ÷ 已作答题次

### 验证

- 用真实云端数据跑 `compute_admin_stats()`：马雪婧 practiced 9101 → **4935**，`waike` 1325 / `neike_xt` 2334 / `neike_xt_a2` 1276 均不超过题库总量
- 全站 28 个有状态用户逐一抽查：无「已练超过题量」「答对多于作答」「分库重复计数」；共 10 名用户此前被多算（马雪婧 4166、张辉辉 578、朱祺俣 257 道重复题）
- 端到端走真实 HTTP 接口（`/api/admin/stats`、`/api/admin/users?q=`）复算一致，`app/smoke.py` 自检通过

## v3.6.0 — 2026-12-20

界面视觉精修，不改任何业务逻辑、数据结构与接口。

### 设计系统

- `app/template.html` 的 `:root` 重写为「纸 · 墨 · 朱砂」一套 token：纸色 `--paper/--paper-deep`、卡片渐层 `--card/--card-top`、朱砂三阶 `--accent/--accent-hi/--accent-deep`、绿 / 金 / 危险色成对补齐 soft 变体
- 新增层次 token：`--sh-1/--sh-2/--sh-3`（三级投影）与 `--sh-accent`（朱砂按钮投影）、`--r-lg/--r-md/--r-sm`（圆角）。后续改样式优先取这些变量，不要再随手写死数值
- 字体改为 `Noto Serif SC` 优先的宋体系（标题/题干）配 `PingFang SC / 苹方 / 微软雅黑`（正文），并开启 `text-rendering:optimizeLegibility`
- 极淡纸纤维底纹（`body:before` 双向斜纹 + multiply），只做材质不压内容；`.wrap` 提升到 `z-index:1`
- 全局 `:focus-visible` 焦点环统一为朱砂色，键盘操作可见

### 学生端

- 顶部印章 `.seal` 改为渐变 + 内描边；标题字重与字距重排；胶囊标签页改为内凹槽 + 选中投影
- 统计卡、题库卡、错题条目改为卡面渐层 + 三级投影，悬停有 1–2px 上浮与投影加深
- 选项 `.opt` 新增左侧 3px 状态条：选中朱砂 / 答对墨绿 / 答错砖红，字母块由圆形改为 7px 圆角方块，勾叉标记带缩放淡入
- 按钮体系改为渐层填充 + 内高光，`:active` 下压 1px；`primary` 用朱砂渐变与 `--sh-accent`
- 解析块左标尺由 `#c9b990` 改为 `--gold`，行高 1.9；打卡热力日历换成朱砂阶梯色，今日金圈、`hover` 轻微放大
- 开关 `.switch` 圆钮改纯白 + 缓动曲线，勾选态用渐变绿并补 `focus-visible` 光圈
- 深色模式同步补齐 `--sh-*`、`--card-top`、`--gold-soft` 等新变量，不再出现浅色投影漏到深色里的问题

### 管理后台

- `app/admin_template.html` 的 `:root` 与学生端对齐（同一套纸/墨/朱砂/投影/圆角），追加「视觉精修」样式段统一处理纸纹、印章、登录卡、KPI、卡片、表格、分页、弹窗与移动端
- 表格表头渐层、行悬停改成极淡朱砂；`.opbtn` / `.pager button` / `.btn` 补过渡；`input:focus` 用朱砂描边 + 3px 光圈

### 兼容性

- 所有既有 class 名与 DOM 结构未变，`?selftest=1` 的 24 项断言全部通过
- `python app/build.py` 重新生成 `site/`、`docs/`，`python app/build_offline.py` 重新生成离线单文件版

## v3.5.0 — 2026-12-20

按代码审查意见加固管理后台：安全、导入可靠性、以及账号运营能力。学生端练习功能不变。

### 安全

- **不再使用固定默认管理员密码**：首次启动若库中没有管理员，自动生成一次性随机密码（`secrets.token_urlsafe`，12 位）并在启动日志里打印一次；`ZYWKX_ADMIN_USER` / `ZYWKX_ADMIN_PASS` 仍可覆盖，但 `admin123` / `admin` / `123456` 这类弱默认值会被拒绝并改回随机密码。
- **首次登录强制改密**：初始化会在 `audit_log` 写一条 `admin.bootstrap`，`/api/admin/login`、`/api/admin/me` 返回 `mustChangePassword`；后台弹出不可取消的改密弹窗，改密完成后才允许继续使用。
- **登录失败限速**：管理员与普通用户登录都按「IP + 账号」计数，10 分钟窗口内失败 5 次锁定 10 分钟（`LOGIN_MAX_FAILS` / `LOGIN_LOCK`），返回 429；成功登录清零。
- **改密撤销其他会话**：`/api/admin/change-password` 成功后删除该管理员的其他会话，并写审计。
- **密码默认隐藏**：后台新增用户、改密弹窗全部 `type=password`；批量导入文本框默认加 `-webkit-text-security:disc`，可勾选「隐藏密码」切换。

### 可靠性

- **批量导入先校验后写入**：新增 `prepare_items()` 统一校验账号格式、密码长度、批内重复、库中已存在，全部通过才写；SQLite 用 `create_users_bulk()` 在单个 `BEGIN IMMEDIATE` 事务内插入，任一条失败整体回滚。Supabase 无跨行事务，逐条写入并如实返回「已写入 N 个 / 剩余 M 个失败」，不再把部分成功报成整体失败。
- **账号列表服务端聚合**：`/api/admin/users` 支持 `q`（账号/姓名模糊搜索）、`page`、`size`（10–200），返回 `total`；每条附带有效会话数。

### 运营能力

- **停用 / 启用账号**：新增 `user_flags` 表（不改 `users` 结构）。停用后登录被拒（403）、现有会话立即删除；`require_user()` 每次校验停用名单（10 秒缓存）。
- **重置用户密码**：可指定或自动生成 8 位新密码，重置后强制改密并踢掉旧会话。
- **强制下线**：删除该账号全部有效会话。
- **操作审计**：新增 `audit_log` 表，记录管理员登录/登录失败/改密、账号新增/批量导入/导入失败、停用启用、重置密码、强制下线；后台「操作审计」卡展示最近 30 条。
- **统计缓存**：`/api/admin/stats` 加 30 秒进程内缓存（`STATS_TTL`），增删改账号后主动失效，避免后台每次刷新都全量扫描用户状态。

### 部署注意

- 云数据库需先执行 `migrations/20261220_admin_hardening.sql`（新建 `user_flags` / `audit_log` 两张表）。未建表时服务仍可用：审计写入被捕获忽略、停用名单为空。
- 初始化管理员密码只在启动日志里出现一次，部署后请从容器日志取出并立即改密。

---

## v3.4.0 — 2026-12-20

背题模式可以标记「已背过」，并按未背过筛选。

### 新增

- **已背过标记**：背题页新增「标记已背过」（快捷键 `M`），标记后按钮变为「✓ 已背过」、顶部出现「✓ 已背过」标签，再点一次取消。数据存 `state.banks.<id>.memoDone`（题号 → 时间戳），按题库独立保存并随账号同步；`normalizeBank()` 已做清洗，重置题库进度时与收藏一起保留。
- **只看未背过**：背题页右上「只看未背过 / 显示全部」切换项（设置项 `settings.memoOnlyNew`，随账号同步）。开启后 `memoList()` 过滤已背过的题，「第 n / N 题」按筛选结果显示；标记后自动翻到下一道未背过的题（`memoDoneNext()`）。全部背过时自动回退成不筛选，避免空列表。
- 题目顶部右侧显示「已背 x / N 题」进度（`memoDoneCount()`），一眼看到还剩多少没背。
- 内置自检补 5 项用例（标记写入、筛选过滤、按钮渲染、取消标记）。

---

## v3.3.0 — 2026-12-20

新增背题模式：不开考卷，直接看题看答案看解析。

### 新增

- **背题模式**：入口有两处——「我的 → 学习设置」开关（设置项 `settings.memo`，随账号同步）与练习页操作区的「背题模式」按钮（`memoOpen()` / `memoClose()`）。开启后练习页换成背题视图：正确选项直接标绿打勾、其余选项淡出，下方常驻「正确答案 + 解析」，并保留报错、收藏与 AI 增强解析。
- 背题按**题号顺序**翻题（`memoOrder()` 按 `no` 排序，位置存 `state.memoId`），上一题 / 下一题用 ← → 键，Enter 为下一题；顶部显示「第 n / N 题」。
- 背题**不计入已练题数与正确率**，也不写错题本——`memoGo()` 只改 `memoId`，不碰 `queue / used / stats / mistakes / cur`。想真正做一遍的题点「背完这题」，会退出背题并以单题练习的方式作答（`reviewOne(id, "single")`）。
- 切题库、重开一轮、重置进度都会把 `memoId` 归零（题号按题库计算，跨库会串位）。
- 内置自检补 7 项用例（开关归一化、正确项标记、无提交按钮、前后翻题、不改统计）。

---

## v3.2.0 — 2026-12-18

刷题时可以回退到上一题看解析了。

### 新增

- **上一题回看**：答题页操作区新增「上一题 ←」按钮，最多回退 5 题；回退后看到的是当时的题干、你的选择、正确答案与解析（快照存在内存里，键名 `histBack` / `histFwd`，上限 `HIST_MAX = 5`）。回退状态有「回到最新」按钮（判分后则是主按钮「回到最新」），并显示「回看中」标签。
- 键盘 ← / → 直接对应回退与回到最新；极速模式下回退会先清掉待触发的自动跳题计时器，避免误跳。
- 回看只读缓存快照：不重复累加已练题数、正确率与错题本（`goBack()` / `goForward()` 仅改 `st.cur`、`st.picked`、`st.revealed`、`st.passed`）。换题库、重开一轮、重置进度、进入错题/收藏/专项练习时自动清空回看记录，防止跨库题号串位。
- 内置自检补 8 项用例（回退恢复作答状态、不改统计、可回到最新、缓存上限 5 条、按钮渲染）。

---

## v3.1.0 — 2026-12-17

两个刷题效率相关的新功能：极速模式可自动跳题、题库进度可单独重置。

### 新增

- **答对自动下一题**：「我的 → 学习设置 → 极速模式」下方新增开关（设置项 `settings.autoNext`，默认关闭，随账号同步）。开启后在极速模式下答对，停留约 0.9 秒展示判分与解析即自动进入下一题；答错与「不会」仍停留在本题，改为手动「下一题」。一般模式不受影响。手动切题与新题载入会清掉待触发的计时器，避免跨题误跳。
- **重置题库进度**：「我的」新增「重置题库进度」卡片——下拉列出全部可用题库，带分库（按套卷）的题库会把各分库缩进列出，可只重置某一个分库或整库。重置清空该库的出题队列、已练题数、正确率统计与错题本，并按当前题库重新洗牌；收藏、打卡日历、累计数据与模考历史保留。重置的是当前题库时立即回到练习页重新发题，重置其他题库时切过去即生效。二次确认弹窗会写明将清空的已练题数。
- 新增 `resetBankProgress(id)` / `resetHint(id)` / `resetBankOptions()`（`app/src/11-features.js`、`app/src/02-state.js`），内置自检补 10 项用例（开关归一化、重置语义、极速模式自动切题的三种分支）。

### 修复

- 登录页新增说明卡：提示「账号不存在 / 密码错误」时联系管理员；需要开通账号可把学号和姓名发到 dongzirui62@gszy.edu.cn，12 小时内受理（邮箱为可点击的邮件链接，自动带好主题）。
- 答题界面「A 选项一直高亮」：手柄控制开关开着、但实际没有连接手柄时，`render()` 末尾仍会调用 `padHighlight()`，按 `padSel = 0` 给第一个选项加上手柄光标类 `.opt.pad`（accent 圆环 + 字母红底），看起来像 A 被选中。现在 `padHighlight()` 要求 `gamepadEnabled()` 为真且 `firstPad()` 返回已连接手柄才画光标，否则只清理残留 `.pad`；有手柄时行为不变。内置自检补 2 项回归用例。本次不升版本号，仍为 3.1.0。

---

## v3.0.0 — 2026-12-17（backup-selfhost 备用分支）

自建服务备用方案：去除 WorkBuddy SDK 依赖，改为账号密码登录与自建进度同步。

### 新增与重构

- 新增 `server.py`（Python 标准库 + SQLite，无需第三方依赖）：托管 `site/` 静态站点，提供 `/api/user/*`、`/api/state`、`/api/admin/*` 接口；账号密码使用 PBKDF2-SHA256 存储，会话用 HttpOnly Cookie。
- 登录改为管理员发放的账号 + 密码；首次用初始密码登录后标记 `must_change_password`，前端弹窗提示到「我的 → 账号安全」更新密码，改密后其他设备会话失效。
- 管理后台重构为自有 API：保留统计看板；新增「账号管理」——批量导入账号（`账号,初始密码,姓名`）、单个零散新增用户、账号列表与待改密状态；管理员改密走 `/api/admin/change-password`。
- 前端 `app/src/10-cloud.js` 重写为 `fetch` 调用自建接口，移除 WorkBuddyCloud SDK 加载、手机验证码/微信登录与 `CFG` 平台配置；保留多端版本冲突确认逻辑。
- `app/build.py` 默认不再注入平台 sharecode；启动页默认指向 `http://127.0.0.1:8080/`（可用 `ZYWKX_LINK` 覆盖）。
- Meoo 全栈部署：新增 `mise.toml`（Mise server 模式，dev 3015 / start 9000）、`.dockerignore`、`deploy/meoo_schema.sql`；`server.py` 支持双存储——检测到 `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` 时用 Supabase REST（PostgreSQL）持久化，否则回退 SQLite；`/api/health` 返回当前 store。
- 进度同步改为乐观并发 `baseRev` 模型：`PUT /api/state` 携带本地所基于的云端版本号，服务端原子校验并把 `rev + 1`，冲突时 409 返回云端当前数据；前端上传前不再先 GET，减少一次往返并避免复制延迟导致的误冲突。
- 适配 Meoo 平台特性：用户认证接口避开被网关拦截的 `/api/auth*`，统一放到 `/api/user/*`；针对云数据库 REST 读约 1–2 秒复制延迟，会话/用户查询未命中时短暂重试，进度写入改由数据库函数 `save_quiz_state`（`deploy/meoo_state_fn.sql`）在库内原子完成；后台新增/导入账号后前端先合并新账号再延迟拉取权威列表。
- 管理后台支持 PWA：新增 `admin-manifest.json` 与专属图标 `admin-icon-192/512.png`（红底白「管」印章），`/admin.html` 独立安装为「数据后台」应用（start_url 为后台页，显示模式 standalone）；后台顶栏在可安装时出现「安装到桌面」按钮，断网时显示离线提示；登录后自动注册 Service Worker 缓存页面外壳，离线打开仍能进入后台界面。
- 修复 Service Worker 缓存同源接口的问题：此前「内测版」SW 会缓存所有同源 GET（含 `/api/state`、`/api/user/me`、`/api/admin/*`），可能读到过期数据甚至把上一账号的响应发给下一账号；现在 `/api/*` 一律不拦截、不缓存，缓存名改为 `zywkx-pwa-<版本>`，导航离线回退按页面区分（学生端 `index.html`、后台 `admin.html`）。

## v2.9.0 — 2026-12-17

发布平台下线公告。

- 更新公告改为「平台下线公告」：由于平台额度耗尽，开发者无力承担扩容成本，本平台将于今日下线，请及时导出进度。
- 公告内附进度导出提醒（「我的 → 进度备份 → 导出进度 JSON」）。

### 离线单文件版

- 新增 `offline/中医外科学-抽题练习-离线版.html`（约 2.8MB）：3 个题库 5032 题、解析与赞助图片全部内嵌，双击即可打开，不加载云 SDK、不发任何网络请求。
- 去除需要云服务的功能：登录 / 云同步 / 在线提交反馈与题目报错 / 公共 AI 体验通道与兑换码 / 添加到桌面；保留练习、分库、模考、错题本、收藏、打卡日历、薄弱板块、赞助弹窗。
- 离线版保留「自备 API」的 AI 增强解析：在「我的」填端点 / Key / 模型后答题页可点「AI 增强解析」，Key 仅存本机、不随进度备份导出，不限次数；离线产物已清除公共通道凭据。
- 离线版报错 / 反馈改为邮件：点击题目「报错」或底部「联系开发者」会生成预填邮件并打开邮件应用，自行发送至 `dongzirui62@gszy.edu.cn`（离线弹窗内有提示）。
- 题库页顶部新增「离线进度」卡片：一键「导入进度 JSON」「导出进度备份」；「我的 → 进度备份」保留。导入会覆盖当前本机进度。
- 离线版通过 `window.__OFFLINE__` 切换，进度只存本机 localStorage；内置自检 52/52 通过，`python app/build_offline.py` 构建。

## v2.8.0 — 2026-12-17

移除「内科学」（597 题）独立题库。

### 变更

- 从 `app/build.py` 的 `BANKS` 与板块规则中移除 `neike`，删除 `banks/neike/` 题库与解析文件。
- 构建产物 `site/banks/neike.json`、`docs/banks/neike.json` 一并清理；题库列表现为 3 个（中医外科学 1325、内科学（学习通）2341、内科学（学习通）A2 1366），合计 5,032 题。
- 更新公告改为 v2.8.0 的移除说明；后台统计不再有「内科学」分类。
- 自检与冒烟同步适配 3 题库结构。

## v2.7.0 — 2026-12-16

新增「内科学（学习通）A2」题库，1366 道单选题，逐题撰写解析；同样按套卷设二级分库。

### 新增

- **新题库 `neike_xt_a2`（内科学（学习通）A2）**：由学习通 8 份 A2 套卷（原始 1620 题）清洗合并：
  呼吸系统A2 358、循环系统A2 300、消化系统A2 299、泌尿系统A2 324、内分泌A2 55、
  血液系统A2 68、风湿免疫A2 56、中毒A2 160。
- **分库**：`NEIKE_XT_A2_UNITS` 8 个分库 = 呼吸系统 357 / 循环系统 299 / 消化系统 299 /
  泌尿系统 179 / 血液系统 66 / 内分泌与代谢 51 / 风湿免疫 56 / 中毒 59；
  与学习通共用 17 个板块规则（`NEIKE_XT_TOPICS`），卡片下自动出现「总库 + 8 分库」二级菜单与独立进度。
- **解析**：1366 条全部撰写完成（`banks/neike_xt_a2/explain/01–11.txt`），解析覆盖率 100%。
- **构建**：题库分库校验、题量合计（1366）、解析全覆盖均通过；A2 缺图题 90 道显式标 `fimg`（不进随机抽题，可检索）。

### 数据清洗（1620 → 1366）

- 呼吸：358→357（题干完全重复 1）
- 循环：300→299（剔除 154 题“本例患者”缺病例上下文）
- 消化：299→299（修复 840/1056/1307/1364 四个选项混入下一题换行/多余选项前缀）
- 泌尿：324→179（剔除多选 10、题干重复 107、缺病例上下文 28）
- 血液：68→66（题干重复 2）
- 内分泌：55→51（平台未提供答案 4，剔除）
- 风湿免疫：56→56
- 中毒：160→59（剔除简答题 29、平台未提供答案 69、缺上下文/答案冲突 3）
- **答案冲突处理**：中毒 12/97 题干相同而答案不同（取 97 的洗胃+阿托品+解磷定），49/66 题干相同而答案不同
  （取 49 的迟发性周围神经病）；**订正 1 题**：第 359 题 Killip 分级原卷标“Ⅴ级”（Killip 无Ⅴ级），
  按标准改为“Ⅱ级”（肺湿啰音 30%），解析内注明。

### 修复

- `build.py` 缺图正则 `图示` 会误伤“心电图示/超声心动图示”等文字描述题，改为 `(?<![动电])图示`；
  内科学原有 14 道文字描述心电图题恢复正常进入随机抽题（`neike` fimg 19→5，其他两库不变）。
- 后台看板「分题库数据」网格由固定 3 列改为自适应（`auto-fit, minmax(210px,1fr)`），4 个题库不空列。
- 更新公告升至 v2.7.0。

---

## v2.6.0 — 2026-12-16

新增兑换码「哦鲸鲸」：每位用户仅可兑换一次，50% 概率获得 10 次额外 AI 解析机会，50% 概率什么也没有。

### 新增

- **兑换码「哦鲸鲸」**（规则表 `{ once: true, gamble: { p: 0.5, bonus: 10 } }`）：不限星期、无冷却；
  兑换结果 50% 获得 10 次额外解析机会（提示「恭喜！获得 10 次 AI 解析机会」），
  50% 什么也没有发生（提示「差一点点～这次什么也没有发生」）；兑换记录写入 `state.ai.redeems`，
  同一账号仅可兑换一次（已兑换再输会提示「每位用户仅可兑换一次」）。
- **额外解析机会**：`state.ai.bonus` 持久保存、不随每日重置；优先消耗当日额度，用尽后自动消耗额外机会；
  生成失败按扣除来源（当日额度 / 额外机会）退还；两者都用尽才会弹额度提示。
- **规则表新字段**：`once`（每人一次）与 `gamble`（概率奖励）；纯奖励码不写 `limit` 时不动当日加成。
- 我的页 AI 额度条新增「额外解析机会 N 次」显示；消耗额外机会时 toast 提示剩余次数。
- 自检新增 8 项：命中得 10 次、命中后不可重复兑换、未命中不获得且不可重兑、额外机会消耗顺序与退还等。

---

## v2.5.1 — 2026-12-16

兑换码规则表化：周四限制只属于 `kfcv50`，并去掉界面上的通用兑换说明。

### 改动

- **规则表 `AI_REDEEM_CODES`**：每个兑换码各自配置 `limit`（当日额度上限）、`weekdays`（可用星期，空为不限）、
  `cooldown`（冷却毫秒）；`kfcv50` = 仅周四、当日 50 题、24h 冷却。以后新增兑换码在表里加一条即可，互不影响。
- **按码记录兑换时间**：`state.ai.redeems = { 码: 上次兑换时间 }`，各码冷却独立；
  v2.4.0 的 `lastRedeem` 自动迁移为 `kfcv50` 的记录。
- **界面去掉兑换码说明**：「我的 → 兑换码」卡片只保留输入框与「兑换」按钮，
  不再展示“仅限周四 / 上限 50 / 冷却 24 小时”这类通用说明（避免与新兑换码规则冲突）；
  规则以兑换时的提示为准（无效 / 仅限周X / 冷却中 / 成功提升至 N 题）。
- 自检新增 4 项：按码记录、新码自定义规则生效、旧字段迁移等；更新公告升至 v2.5.1。

---

## v2.5.0 — 2026-12-16

新增「赞助开发者」：本日答题超过 100 题时弹窗，展示微信支付 / 支付宝收款码与吉祥物素材。

### 新增

- **触发规则**：按当日刷题数（`daily.practiced`，含模考与「不会」）判断，**超过 100 题**（第 101 题起）
  在提交作答 / 「不会」/ 模考交卷后弹出；每天每个账号只自动弹一次（`localStorage: zywkx_sponsor_<uid>_<day>`）。
- **弹窗内容**：吉祥物图（image3）+ 文案 + 微信支付 / 支付宝收款码双列 + 自愿说明；
  「下次再说」「谢谢，继续刷题」或点遮罩均可关闭；卡片限高可滚动，小屏不遮按钮。
- **手动入口**：「我的」页面新增「赞助开发者 → 去看看」，随时可打开同一弹窗。
- **素材处理**：三张图用无头浏览器 canvas 压缩为网页用 JPG（600 宽，共约 170KB，原图 565KB），存
  `app/assets/sponsor/`；构建时复制到 `site/sponsor/` 与 `docs/sponsor/`，**弹窗打开时才加载**，
  请求地址带 `_shareQuery()`（平台静态资源需 `?sharecode=`，否则 403；docs 演示无此参数）。
- 自检新增 4 项：阈值 100、恰好 100 不弹、101 弹且标题含题数、素材按需加载路径正确。
- 更新公告升至 v2.5.0。

---

## v2.4.0 — 2026-12-16

AI 增强解析新增「公共体验通道 + 每日额度 + 兑换码」，未配置自己 API 的用户也能直接使用。

### 新增

- **公共体验通道**：未填写自己 API 时自动走内置默认提供商（接入信息对用户隐藏：界面与报错均不展示，
  构建/自检校验页面明文不含通道信息）；填写自己的 API 后优先用自备 API，不限次数、不占体验额度。
- **每日体验额度**：公共通道每人每天最多生成 **10 题**；同一题重复生成也计 1 次，生成失败自动退还次数。
  额度用尽时弹窗「今日体验额度已用完」，可一键跳到「我的 → AI 增强解析」填写自己的 API。
- **兑换码**：我的页面新增「兑换码」卡片，预设兑换码 `kfcv50`；周四使用后当天上限提升到 **50 题**，
  仅限周四使用，使用后 24 小时冷却，兑换码总使用次数不限；非周四、冷却中、无效码均有明确提示。
- **状态同步**：今日已用次数、兑换加成（`state.ai`）随账号同步，跨设备接着算；旧数据自动补默认值。
- **重新生成**：缓存命中时直接展示不扣次数；点「重新生成」才真正再次请求（重复生成计次）。
- 我的页面 AI 卡片显示当前通道与今日额度（已用 / 上限 / 剩余），并说明规则。
- 更新公告与构建校验：`notice.json` 升至 v2.4.0；自检新增 10 项（额度、退还、兑换码周四/冷却、隐藏配置等）。

---

## v2.3.0 — 2026-12-16

「内科学（学习通）」按套卷增设二级菜单：题库卡片下可选「总库」或 8 个分库练习，同一单元拆成两卷的已合并。

### 新增

- **分库二级菜单**：题库卡片下新增一行胶囊按钮「总库 + 8 个分库」，每个分库按 `set` 归类：
  呼吸系统（呼吸A1 + 呼吸A1.2 两卷合并，776 题）、循环系统 300、消化系统 386、
  泌尿系统（A1 + A1.1 两卷合并，339）、血液系统 139、内分泌与代谢 297、风湿免疫 72、中毒 32。
  其余题库无 `set` 数据，卡片不变。
- **独立练习状态**：分库以虚拟子库（id `neike_xt@分库名`）运行，队列、进度、正确率、错题本、
  收藏夹与模考记录与总库各自独立；题目数据复用总库懒加载结果，按 `set` 过滤生成。
  胶囊上直接显示已练进度（如「消化系统 1/386」），总库/分库均可续练。
- **构建校验**：`build.py` 新增 `NEIKE_XT_UNITS` 配置，校验每道题的 `set` 恰好归入一个分库、
  分库题量之和 = 总题量，元信息 `units` 随题库下发。
- 后台 `admin_stats` 同步适配：分库键按 `@` 归并回父题库汇总，错题榜仍按父题库题号解析题干。
- **更新公告弹窗改造**：内容改由 `app/notice.json` 单一来源（version 须等于 `VERSION`，否则构建失败），
  标题自动带当前版本号、要点列表构建时注入，不再写死在模板里（上一版还停留在 v1.6.1 文案）；
  弹窗卡片限高可滚动，小屏不遮挡按钮。
- 自检新增 4 项：分库题量合计 = 题库题量、虚拟分库注册数一致、公告版本与 VER 一致、公告渲染函数存在。

---

## v2.2.0 — 2026-12-15

数据后台适配多题库：重写 `admin_stats` 按题库拆分聚合，后台补充分题库数据、题库徽标与用户题库分布。

### 修复

- **后台统计归零**：v2.0 多题库改版后用户状态改为 `state.banks.<bank>`，旧版 `admin_stats` 只读顶层
  `totals/stats/mistakes/used`，6 位新版用户的刷题量、正确率、错题全部显示为 0。
  已重写 `public.admin_stats`（保留 SECURITY DEFINER 与原有授权）：逐题库读取 `banks.<id>`，
  无 `banks` 的旧版状态按「中医外科学」计入，两版用户统一汇总。
- **错题题干错位**：后台错题榜原先只用外科题库 QIDX 查题号/题干，其他题库 id 会串题或显示「题目 #id」。
  改为按 `(bank, qid)` 查找，`topWrong` 返回带 `bank` 字段。

### 新增 / 改动

- `admin_stats` 新增返回：`bankStats`（各题库参与人数 / 刷题 / 作答 / 错题）、用户明细 `by_bank`
  （分题库刷题 / 作答 / 正确 / 错题）、`topWrong` 带 `bank`。
- 后台新增「分题库数据」卡片（三题库固定顺序，无练习的库淡显）；错题集中度每条带题库徽标（外/内/通）；
  用户明细新增「题库分布」列（悬停看分题库明细）。
- 页头副标题自动生成（三题库名 · 总题数）；`build.py` 注入按题库分组的 QIDX 与 BANKS 元信息，
  移除写死的 `TOTAL_Q = 1325`。

---

## v2.1.0 — 2026-12-15

「内科学（学习通）」新增泌尿系统 339 题，共 **2341 题**，覆盖 17 个板块，解析全覆盖。

### 新增

- **新增 339 题**：导入「刷题自测_泌尿系统A1.1」（130 题）与「泌尿系统A1」（500 题），
  合计 630 题；剔除 39 道多选题、250 道重复题（按题干+选项相似度去重，保留首条），
  另剔除 2 道缺失病例上下文的残缺题，净增 339 题（A1.1 116 / A1 223），编号 2003–2341。
- **板块**：新增「泌尿系统」板块（共 17 个），新题写入显式 `topic` 字段；
  正则追加后已核对不影响原有 776 道呼吸题的板块归属。
- **解析**：新增 339 条 AI 解析（`explain/42–45.txt`），总解析 2341/2341，新增约 1.8 万字。
- **答案订正 9 处**（原卷答案明显有误，均已在解析内注明）：
  2004 皮质醇下降、2019 遗传因素、2045 继发性甲旁亢、2163 无贫血表现、
  2217 72 小时无效应换药疗程 2 周、2231 活性维生素D、2255 恶性肿瘤、
  2319 静脉注射 10% 葡萄糖酸钙、2336 400ml。
- 三库合计 **4263 题**（外科 1325 + 内科 597 + 内科学习通 2341）。

---

## v2.0 — 2026-12-15

版本号里程碑：功能与题库内容继承 v1.8.0，仅升至 2.0（PWA 缓存随版本号刷新）。

### 当前包含

- **三个独立题库共 3924 题**：中医外科学 1325、内科学 597、内科学（学习通）2002；
- 内科学（学习通）覆盖 16 个板块（呼吸 10 + 循环 / 消化 / 血液 / 内分泌与代谢 / 风湿免疫 / 中毒），
  解析 2002/2002 全覆盖；
- 云端同步、模拟考试、AI 解析、收藏夹、题库检索、PWA 离线缓存等功能与 v1.8.0 一致。

---

## v1.8.0 — 2026-12-15

「内科学（学习通）」扩充至 6 大系统（呼吸 + 循环/消化/血液/内分泌代谢/风湿免疫/中毒），共 **2002 题**，解析全覆盖。

### 新增

- **新增 1226 题**：循环系统 A1（300）、消化系统 A1（386）、内分泌 A1（297）、血液系统 A1（139）、
  风湿免疫 A1（72）、中毒 A1（32）。原有 776 题 id/编号不变（1–776），新题按 777–2002 连续编号。
- **板块扩展**：新增循环系统 / 消化系统 / 血液系统 / 内分泌与代谢 / 风湿免疫 / 中毒 6 个板块
  （共 16 个）；新题带显式 `topic` 字段，前端优先采用，避免正则误分。
- **解析**：新题 1226 条 AI 解析全部撰写完成（17–41.txt），总解析 2002/2002，约 15.6 万字。
- **缺图标记**：7 题（419、431、949、1034、1085、1089、1206）显式标记 `fimg`，不进入随机抽题；
  修正旧规则把「图中/图示」过泛匹配（如 1526 题为文字题）误伤的问题。
- **数据清洗**：排除 21 条无效条目——血液 2 道多选题、中毒 4 道无答案/4 道残缺简答、
  跨文件重复 11 条；内分泌 3 道缺失答案按教材补为 A（21-羟化酶缺乏、TRH、糖尿病 α 细胞）。
- **存疑标注**：新增多道原题答案/表述存疑（如 800、806、827、861、895、1169、1250、1356、1413、1599 等），
  均在解析内注明，未改原答案。

---

## v1.7.1 — 2026-12-15

「内科学（学习通）」776 题解析全部补齐。

### 完成

- **解析 776 / 776**：共 16 个文件（`banks/neike_xt/explain/01-16.txt`），约 5.7 万字，平均每题 73 字；
  逐题说明正确项依据与主要干扰项错因，AI 生成并在页面标注「请注意鉴别」。
- **校验通过**：严格构建（不再需要 `--allow-missing-explain`）通过，0 缺失 / 0 空 / 0 重复。
- **9 处答案存疑已在解析内注明**（未改原答案）：19、20、32、163、376、419、431、579、648；
  其中 419、431 为缺图题（依赖胸片肺段图像，题库无图）。
- **PWA 缓存版本**随 1.7.1 更新，确保已安装用户能拿到新解析。

---

## v1.7.0 — 2026-12-15

新增「内科学（学习通）」题库（第一部分：呼吸系统）。

### 新增

- **题库**：学习通刷题自测「呼吸 A1」（500 题）+「呼吸 A1.2」（294 题），合并去重后 **776 题**
  （按归一化题干去重 18 题，重复组选项顺序不同但正确项一致，保留首条）。
- **板块**：呼吸系统细分为 10 个板块——呼吸生理与功能 / 呼吸衰竭与 ARDS / 慢支与肺心病 /
  支气管哮喘 / 肺炎与肺部感染 / 肺结核 / 肺癌与纵隔肿瘤 / 胸膜与气胸 / 肺血管病 / 支气管扩张与其它，
  题干加选项匹配覆盖 95.6%。
- **缺图**：2 道依赖胸部 X 线片（肺段辨认）的题标记 `fimg`，不进入随机抽题。
- **解析**：AI 逐题撰写，页面解析下方显示「答案解析由 AI 生成，请注意鉴别」；
  首批 1–100 题已写入，其余 676 题分批补齐。

### 说明

- 编号按合并去重后的顺序 1–776 连续编号（`set` 字段保留原套名，`origNo` 保留原题号）。
- 题库 id 为 `neike_xt`，与「内科学」「中医外科学」进度、错题、收藏、雷达相互独立。

---

## v1.6.1 — 2026-12-15

AI 配置体验改进 + 工程保障。

### 工程保障（同日）

- **版本号单一来源**：`app/VERSION`。`build.py` 自动写入 `VER`、页脚与 README 的版本，
  并校验 CHANGELOG 顶条必须与之一致；构建末尾核对 `site/`、`docs/` 都由当前源码生成（含当前版本、无未替换占位），不一致直接失败。
- **题库校验进构建**：`validate_bank` 检查 id/no 唯一且为整数、题干非空、选项 2–6 项且非空、答案在范围；
  解析文件格式错 / 题号非法 / 重复 / 空解析 → 构建失败；**缺解析默认失败**（`--allow-missing-explain` 放行）；
  输出「存疑标记」数量便于人工复核（当前内科学 14 条）。
- **页面自检 `?selftest=1`**：24 项断言（懒加载元信息与卡片可点、序列化不含 Key、旧数据迁移、
  未加载题目时读档不丢进度、设置归一化、模考历史夹紧、倒计时、rev 等），结果写入 `<pre id="selftest">` 与 `document.title`。
- **冒烟脚本 `app/smoke.py`**：先跑构建（含题库校验），再起本地静态服务、用无头 Edge/Chrome 打开 `?selftest=1`，
  核对 `SELFTEST-PASS` 并以退出码报告。本次即抓出一个真问题：`examDate` 只验格式不验日期（`2026-13-99` 会被存）。
- **同步加固**：状态新增单调递增 `rev`（云端版本号）。
  推送前重新 `select` 云端 `state.rev`，比本地基数新则视为另一台设备推过：
  交互路径弹确认（覆盖 / 改用云端），静默路径中止并显示「云端有更新」；
  推送成功写入 `rev = remoteRev + 1` 并 `persistLocal()`；失败按 2s / 5s / 10s 最多重试 3 次（指数退避）；
  `applyRemoteState()` 统一应用远端（不触发回推）。
- **前端源码拆分**：`app/template.html` 只留骨架与样式，脚本按功能拆为 `app/src/01-core.js … 12-exam.js` 共 12 个模块，
  `build.py` 按文件名序拼回单文件 `<script>`。验证方式：拆分前后 `site/index.html` **逐字节一致**（`cmp` 通过）。

### AI 配置改进（模型下拉与厂商预设）

- **模型列表改为下拉选择**：原来 `datalist` 在手机上只显示寥寥几项，模型多时根本选不到；
  现改为 `select` 下拉（点开滚轮可滚完全部模型），选完后自动回填输入框；手动输入框保留，
  也方便 /models 不支持的厂商自己填模型名。
- **8 个厂商一键填端点**：DeepSeek、通义千问、Kimi、智谱 GLM、硅基流动、OpenRouter、OpenAI、火山方舟。
  点预设只填端点并清空模型，不会动 Key；Key 仍需自己填。
- 获取模型后按钮显示数量「重新获取（N）」，toast 改为「下拉选择后保存」。

### 说明

- 部分厂商（尤其国内几家）可能不允许浏览器直接跨域调用 `/models` 或 `/chat/completions`，
  失败时页面会提示；此时可手动填写模型名，或走本机 / 服务器的反向代理。

---

## v1.6 — 2026-12-15

性能、数据安全与功能小补。

### 改动

- **题库按库懒加载**：`index.html` 只保留题库元信息（名称、题量、板块），题目拆到 `banks/<id>.json`，
  点击「进入」才加载该库。首屏 877KB → **166KB**（gzip 约 45KB）；进入某库后再取该库数据（外科 459KB / 内科 286KB）。
  数据未加载时读档采用「宽松归化」，不会误清进度；进入库时补齐队列（跳过缺图题）。
- **缺图标注**：构建时自动检测题干含「如图/下图/图中/见图/附图/图示」的题并标记 `fimg`（内科学 20 题）。
  缺图题不进入随机抽题队列；通过检索/收藏/错题进入时显示黄色提示与「⚠ 缺图」标记。
- **同步冲突检测**：记录 `lastSyncAt`（上次两端一致的 `updatedAt`）。拉取发现云端更新且本地有未同步改动时，
  弹窗选择「采用云端」或「保留本地并上传」，不再静默覆盖。
- **AI 解析持久化**：生成的解析写入 `localStorage['zywkx_ai_out']`（上限 200 条，超出删最旧），
  设置卡片显示条数并可「清空已存解析」；命中缓存 0.1ms。
- **考试倒计时**：设置 `examName` / `examDate`，题库选择页顶部显示「距 XX 还有 N 天」。
- **模考历史**：每次交卷记入 `st.examHistory`（最近 20 条），结果页显示最近 8 次成绩条。
- **收藏夹筛选排序**：新增板块筛选与「最近收藏 / 按题号」排序（`markTopic` / `markSort`）。
- **进度备份**：导出 `serializeState()` 为 JSON（不含 API Key 等本机配置），支持导入恢复（导入后停在题库页）。

---

## v1.5 — 2026-12-14

AI 增强解析（用户自带 API）。

### 新增

- **配置入口**：「我的 → AI 增强解析（自带 API）」，填写端点、API Key、模型三项。
- **获取模型列表**：请求 `{endpoint}/models`，把返回的 `id` 填入候选，自动预选一个常见模型。
- **题目下方按钮**：解析区下方「✨ AI 增强解析」，POST `{endpoint}/chat/completions`（`stream: true`），
  逐字渲染；内容包含考点归属、正确答案依据、干扰项错因、易错提示，200–350 字。
- **结果缓存**：同一题库同一题的生成结果缓存在内存，重复点击不再消耗 token；可点「重新生成」重建。

### 安全与隐私

- API Key **只写入本机 localStorage**（`zywkx_ai_cfg`），不进入 `st`、不上传云端、不随账号同步。
- 请求由浏览器直接发往用户填写的端点，本站不做中转、不接触 Key。
- 失败提示同时给出常见原因（跨域、Key 无效、模型名错误），便于自查。

---

## v1.4 — 2026-12-14

收藏夹。

### 新增

- **题目收藏**：题目卡 meta 行新增「☆ 收藏 / ★ 已收藏」按钮，点击即切换，状态随账号同步。
- **收藏页签**：顶部新增「收藏」tab（带数量徽标），列表按收藏时间倒序，展开可看题干、选项、答案与解析（懒渲染）。
- **收藏练习**：一键把收藏题组成队列，`review.kind = "marked"`，标签显示「收藏练习」，不计入正确率，练完或退出都回到收藏夹。
- **导出**：生成可打印 HTML（题干、选项、正确答案、解析，按题号排序），样式与错题本导出一致。
- **按题库隔离**：`st.banks[id].marks` 独立存储，切换题库互不影响。

### 说明

- 收藏与错题本相互独立：错题按答题结果自动记录，收藏由用户手动挑选，同一题可同时存在于两处。

---

## v1.3 — 2026-12-14

内科学题库接入。

### 新增

- **内科学 597 题**：来自「内科学测试一 / 二 / 三」（各 200 题，共 600 题），按题干去重 3 题后为 597 题，
  接入 `banks/neike/questions.json`。
- **内科学板块**：呼吸 / 循环 / 消化 / 泌尿 / 血液 / 内分泌 / 风湿 / 神经共 8 个，用「题干优先、选项兜底」
  的正则匹配，覆盖 575/597（96.3%）。
- **通用化**：页面标题改为「医学题库 · 抽题」，副标题实时显示当前题库与题数；印章由「外」改为「医」。

### 内科学解析

- **597 题解析全部补齐**（12 个批次，共约 2.9 万字，平均每题 49 字），由 AI 逐题撰写，
  页面在每题解析下方显示「⚠ 答案解析由 AI 生成，请注意鉴别」。
- 内容以「为什么选」与「为什么排除干扰项」为主，不复述答案。
- **14 道题标注了答案存疑**（原题答案与临床判断有出入，如第 71、92、145、174、191、241、
  250、261、281、291、337、402、587、596 题），解析中说明分歧点，未改动原答案。

### 同步机制修复

- **修复致命缺陷**：登录时若一次拉取失败，`syncBlocked` 会被永久置为 true，导致此后**所有推送被静默丢弃**（表现为一直「同步失败」且再也不恢复）。现在推送不再受该标记阻塞，推送成功即自动复位。
- **新增手动同步按钮**：右上角状态旁「↻」，点击立即推送本地进度并顺带检查云端更新，成功/失败都有明确提示，同步中按钮旋转。
- **失败自动重试**：处于「同步失败」状态时，每次提交答案都会立刻重试一次（不等 4 秒防抖），网络恢复后第一题就能补传。

### 说明

- 内科学解析为 AI 生成，仅供参考，务必与教材核对；中医外科学解析为教材原文整理，不显示该提示。
- 板块匹配逻辑升级为全库通用：题干命中优先，未命中再用选项文本兜底（病例题病名常只出现在选项里）。

---

## v1.2 — 2026-12-14

从单题库改为多题库框架。

### 新增

- **题库选择首页**：登录后先到题库列表，每个题库显示已练题数、正确率、错题数、进度条，点击「进入」开始刷题。
  只有一个题库且已有进度时会直接进入练习，不额外打扰。
- **进度按题库隔离**：`st.banks[bankId]` 各自保存队列、已练、统计、错题、打卡、板块统计、模考；
  顶层字段只是"当前题库视图"，切库时整体快照替换。
- **随时切换**：右上角「题库」按钮回到列表，当前库标「当前」；上次练习位置（cur/tab）会保留。
- **板块规则数据化**：九个板块的正则从模板移到 `build.py` 的题库配置，新题库可自带板块划分。
- **内科学占位**：框架已接入，`banks/neike/` 放好题库后自动出现在列表，无需改前端代码。

### 兼容

- 旧版 localStorage 数据自动迁移为 `banks.waike`，进度不丢；云端 payload 结构同步升级（`v: 2`）。
- 云端仍是每用户一条记录，`state.banks` 内按题库分区，节省连接数。

---

## v1.1 — 2026-12-14

补上「精准打击」和「练完带得走」两件事。

### 新增

- **板块专项练习**
  薄弱板块雷达的每一行右侧新增「练」，点进去就是该板块的专项队列（如疮疡 146 题）。专项不计入本轮正确率，但会写入板块统计，练完雷达立刻变化。
- **题库检索**
  顶部「检索题库」支持题号（`312`）或关键词（`乳岩`）查找，搜索结果点开即进入单题练习。
- **错题导出**
  错题本新增「导出」，生成一份可打印的 HTML（题干、选项、你的答案、正确答案、解析），按题号排序，适合期末打出来背。
- **深色主题与阅读字号**
  「我的 → 外观」可切换浅色 / 深色 / 跟随系统，字号三档影响题干与选项。设置随账号同步。
- **添加到桌面（PWA 内测 Alpha）**
  可选功能，默认关闭。点击后才注册 Service Worker；启用后可从桌面独立打开，弱网/断网可读已缓存页面。跨域接口不缓存，不影响登录同步。

### 修复（同日）

- **弱网超时**：云 SDK 不再用同步 `<script>` 阻塞首屏，改为「官方源并行竞速 → 第三方镜像兜底」；
  全部失败则降级本地模式，登录页提供「网络不好？先离线刷题」入口。
- **缓存策略**：`no-store` 改为 `no-cache`，恢复 304 协商；Service Worker 改为缓存优先 + 后台更新，
  缓存名带版本号。实测弱网（60KB/s）首开 7.0s → 启用 PWA 后 65ms。
- **SDK 兜底链**：官方（testingcf / cdn.jsdelivr / unpkg，并行 4.5s）→ 镜像（nexus.funish.net /
  nexus-esa.funish.net，并行 5s）。镜像仅在官方全挂时启用，不承接常态流量。
- **错题本性能**：折叠正文改为展开时按需渲染，200 条错题的渲染从 16.7ms / 6765 节点降到 9.5ms / 1183 节点
  （4× CPU 降速下 155.9ms → 37.4ms）。新增按板块筛选、按最近/题号/错次数排序，错题记录累计错误次数。
- **同步节流**：整份状态约 39KB，防抖从 1.2s 放宽到 4s，页面隐藏/离开时立即 flush，减少弱网下的无效上行。

### 内测（Alpha）

- **手柄控制答题**：「我的 → 学习设置」可选开启，默认关闭。
  映射：十字键上下 / 左摇杆选选项（按住可连发，260ms 间隔）、A 提交或下一题、B 不会或下一题、
  X 题目报错、Y 切换极速模式、LB/RB 切换板块、Start 下一题。
  已判分后再按 A/B/Start 直接进入下一题；弹窗打开时暂停响应避免误触；选项会显示描边高亮。
  需浏览器支持 Gamepad API，蓝牙手柄先在系统配对。

### 说明

- PWA 标注为 Alpha：属自愿开启的内测功能，遇到问题可随时关闭，关闭前不影响正常刷题。
- 托管平台要求静态资源带 `?sharecode=`，manifest 与 Service Worker 的地址会按当前页面参数自动拼接。

---

## v1.0 — 2026-12-13

正式命名为 **1.0**。同时新增「更新公告」：每个版本首次进入时展示一次更新内容，之后的版本也会沿用这个机制。

### 新增

- **极速模式**（`我的 → 学习设置`，默认关闭）
  开启后点击选项立即判分，不必再按「提交作答」。适合已经熟悉题库、想快速过一遍的场景；需要谨慎作答时关掉即可。开关状态随账号同步，题目卡会显示「极速」标记。
- **版本号落地**
  页脚显示当前版本；`VER` 常量统一管理，更新公告按版本号只弹一次（本地记录，换设备会再弹一次）。
- **更新公告弹窗**
  版本首次进入时展示，列出本次改动与已有能力，点「开始刷题」或空白处关闭后不再打扰。

### 已有能力总览

- 1325 道单选题，逐题解析，答案与题干一一对应
- 练习：判分、错题本、连对 Combo、连续 30 分钟休息提醒
- 模拟考试：20/50/100 题 × 20/40/60 分钟，答题卡、倒计时、交卷统分
- 我的：每日目标、打卡热力日历、薄弱板块雷达、昵称设置
- 错题间隔复习（开关，默认关闭）
- 题目一键报错、联系开发者（邮件）
- 云端同步：手机号 / 微信登录，换设备接着练
- 管理员看板：用户数、累计刷题量、正确率、活跃趋势、错题集中度

---

## 更早

1.0 之前的迭代没有单独编号，改动记录见 git 提交历史。
