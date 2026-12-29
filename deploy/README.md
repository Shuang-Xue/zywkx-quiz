# 部署指南（backup-selfhost 分支）

> 当前线上地址：<https://vmez5q7jz4bs.meoo.fun>（Meoo 项目 `zywkx-quiz`）

## 一、Meoo（秒悟）全栈部署（推荐，已购 Meoo 时用这个）

本项目已接入 Meoo 的 Mise server 部署协议（根目录 `mise.toml`）：

- `tasks.build`：运行 `python app/build.py` 生成 `site/`
- `tasks.dev`：本地预览监听 `0.0.0.0:3015`
- `tasks.start`：生产启动监听 `0.0.0.0:${PORT:-9000}`，`[meoo.deploy] mode = "server" port = 9000`
- **数据持久化**：检测到平台注入的 `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` 时自动切到 Meoo 云 PostgreSQL（Supabase REST）；本地开发/预览用 SQLite（`data/dev.db`），两者接口完全一致
- 纯 Python 标准库，不需要 `pip install`，不需要 Dockerfile

### 1. 安装 CLI 并登录（Windows 需 Node.js 20+、Git for Windows 和 zip）

```bash
npm install -g @aliyun-meoo/cli
meoo --version
meoo login          # 会自动打开浏览器，登录你的 Meoo 账号并确认设备授权
```

### 2. 在项目根目录绑定 Meoo 项目并开通云服务

打开终端（推荐 Git Bash / WSL）进入本项目根目录（包含 `mise.toml`、`server.py`）：

```bash
meoo projects list
# 如还没有项目：
meoo projects create "zywkx-quiz"
# 如果项目已存在但当前没选中它：
# meoo projects use

meoo cloud enable     # 开通 Meoo Cloud（PostgreSQL + Auth + Storage），等待 2~3 分钟就绪
meoo cloud status     # 确认云服务状态
meoo cloud pull-env   # 可选：拉取本地 .env（本地预览用，服务端 key 只在部署容器注入）
```

### 3. 建表（必须做一次）

```bash
meoo db migrate --name zywkx_init --sql "$(cat deploy/meoo_schema.sql)"
```

> 建表语句在 `deploy/meoo_schema.sql`：`admins / users / sessions / quiz_state` 四张表，开启 RLS，并包含进度保存函数 `save_quiz_state`（见 `deploy/meoo_state_fn.sql`）。
> 服务端使用平台注入的 `SUPABASE_SERVICE_ROLE_KEY` 读写（绕过 RLS）；匿名 key 无法访问这些表。
> 如果已用旧版脚本建过表，只需单独补一次函数迁移：
> `meoo db migrate --name zywkx_state_fn --sql "$(cat deploy/meoo_state_fn.sql)"`

### 4. 部署

```bash
# 可选：本地预览（走 SQLite，不消耗云端写入）
mise install
mise run dev       # http://localhost:3015/

meoo deploy        # 自动构建 site/ -> 上传源码 -> 云端构建 -> 启动 server 容器
```

部署完成后终端会输出公网链接。验证：
- 打开 `https://<你的链接>/api/health`，应返回 `{"ok":true,...,"store":"supabase"}`（说明已连上云 PostgreSQL，不是临时 SQLite）
- 管理员初始密码**在容器启动日志里打印一次**（自动生成的随机密码，`ZYWKX_ADMIN_PASS` 可覆盖，`admin123` 等弱值会被拒绝）：`docker logs` / 部署日志里搜「管理员初始密码」即可拿到。打开 `/admin.html` 用它登录后会**强制改密**，改完再去「账号管理」批量导入/新增用户
- 云数据库首次升级请先执行后台安全加固建表：`migrations/20261220_admin_hardening.sql`（新建 `user_flags` / `audit_log`；未建表时服务仍可用，只是审计与停用失效）
- 用户登录后进度写入云数据库，重新部署/冷启动不会丢

### 5. 常见问题

- **Meoo 网关会拦截所有 `/api/auth*` 路径**（统一返回纯文本 500 `Internal Server Error`，请求到不了应用）：因此用户认证接口全部放在 `/api/user/*`（login / me / logout / change-password），以后加接口也避开 `/api/auth` 前缀
- **Meoo 云数据库的 REST 读有约 1–2 秒复制延迟**（写成功后立刻读可能读到旧数据/读不到）：
  - 登录后立刻校验会话、管理员新增用户后用户立刻登录等场景，服务端在「查不到」时会短暂重试（`SupabaseStore.FRESH_DELAYS`，最多约 2.5 秒）
  - 进度保存**不能**先读后写：改为调用数据库函数 `save_quiz_state`（`deploy/meoo_state_fn.sql`），在库内原子校验 `baseRev` 并把 `rev+1`，冲突时返回云端当前数据（409）
  - 后台新增/导入账号后，前端先把新账号合并进列表，1.8s / 3.6s 后再拉取权威数据
- `meoo deploy` 偶发 `ReadTimeout(3000) GET .../functions/...`：平台侧偶发超时，直接重试一次通常即可成功
- `meoo deploy` 报 `MISE_ADAPTATION_REQUIRED`：确认在项目根目录执行、`mise.toml` 存在且包含 `[meoo.deploy]`
- `/api/health` 里 `store` 是 `sqlite`：说明容器没拿到 `SUPABASE_SERVICE_ROLE_KEY`，先确认已执行 `meoo cloud enable` 且项目已绑定；若平台未自动注入，可在 Meoo 项目环境变量里配置该 key（只在服务端使用，绝不能放到前端）
- `meoo db migrate` 报语法错误：把 `deploy/meoo_schema.sql` 按语句拆开分别执行，或把完整报错发我
- 云端实例/数据库有免费/套餐额度限制，具体以 `meoo account` 和官网为准

---

## 二、阿里云服务器部署（保留备用，走 SQLite 本地文件）

本项目是纯 Python 标准库 + SQLite，**1 核 1G 以上的轻量服务器就够用**，不需要 MySQL/Redis/Node。

## 一、阿里云 300 元学生券怎么选

1. 在阿里云完成**高校学生认证**，到「云工开物 / 学生用券中心」领取 300 元无门槛优惠券。
2. **在「学生用券中心」内下单**（普通购买页看不到学生券），选支持该券的指定配置：
   - 入门推荐：**轻量应用服务器 2核2G / 40G ESSD**（学生价常见约 9.9～68 元/年，以用券中心当期规格为准）；300 元券通常可覆盖一年甚至更多；
   - 镜像选 **Ubuntu 22.04 / 24.04** 或 **Debian 12**；
   - 地域：
     - **中国内地**（杭州/北京等）：访问快，但绑定域名对外提供网站需要 **ICP 备案**（免费但需几天到二十天）；没有备案时可先用 `http://公网IP:8080` 让同学直接访问；
     - **中国香港**：免备案、即买即用，但学生券是否支持以用券中心为准，延迟略高。
3. 购买时如果预算够，建议一次买 2 年或把剩余券用于带宽/磁盘；**优惠券不抵扣域名注册**，域名需另购（`.cn` 等约几十元/年）。
4. 在阿里云控制台「安全组 / 轻量防火墙」**放行 TCP 8080**（或改用 80/443 配 Nginx + 域名备案）。

## 二、上传代码并启动

方式 A：服务器能访问 GitHub 时：

```bash
sudo apt-get update && sudo apt-get install -y git
sudo git clone -b backup-selfhost https://github.com/Shuang-Xue/zywkx-quiz.git /opt/zywkx
cd /opt/zywkx
sudo bash deploy/install.sh
```

方式 B：服务器访问 GitHub 慢时：把本仓库整个目录打包上传（如 `scp -r` 到 `/opt/zywkx`），再执行 `sudo bash deploy/install.sh`。

安装完成后：

- 用户端：`http://<公网IP>:8080/`
- 管理后台：`http://<公网IP>:8080/admin.html`
- 管理员初始密码：首次启动时随机生成并打印在 `journalctl -u zywkx` 日志里（`ZYWKX_ADMIN_PASS` 可覆盖，`admin123` 等弱值会被拒绝），**首次登录强制改密**
- 账号管理：后台下方「账号管理」→ 批量导入（每行 `账号,初始密码,姓名`）或零散新增；初始密码登录的账号会提示到「我的 → 账号安全」改密
- 备份：复制 `/opt/zywkx/data/app.db` 即可；恢复时停服务替换该文件
- 更新代码：`cd /opt/zywkx && sudo git pull && sudo systemctl restart zywkx`

## 三、可选：域名 + Nginx + HTTPS

1. 域名解析到服务器公网 IP；内地服务器先完成 **ICP 备案**（阿里云备案系统提交）。
2. 安装 Nginx 与证书（Ubuntu）：

```bash
sudo apt-get install -y nginx certbot python3-certbot-nginx
```

`/etc/nginx/sites-enabled/zywkx` 示例：

```nginx
server {
    listen 80;
    server_name your.domain.com;
    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

把 systemd 的 `ExecStart` 改成 `--host 127.0.0.1 --port 8080`，并把环境变量 `ZYWKX_COOKIE_SECURE=1`；然后：

```bash
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d your.domain.com
```

安全组放行 80/443，关闭 8080 的公网访问。

## 四、旧进度迁移

用户在旧云端版「我的 → 进度备份 → 导出进度 JSON」保存文件 → 登录新站 → 「我的 → 进度备份 → 导入进度」即可恢复；管理员批量导入账号时把对应学生的账号/初始密码发放给他们。

## 公共 AI 通道的密钥放哪

用户端不含任何 AI 端点/密钥，`/api/ai/explain` 由 `server.py` 代理转发，密钥只留在服务端。两种放置方式，**环境变量优先**：

1. 环境变量：`ZYWKX_AI_ENDPOINT`（如 `https://api.xxx.com/v1`）、`ZYWKX_AI_KEY`、`ZYWKX_AI_MODEL`、`ZYWKX_AI_DAILY_LIMIT`（默认 10）。
2. 文件：仓库根的 `secrets/ai.env`，每行 `KEY=VALUE`，写上面四个变量名。该目录已进 `.gitignore`（不进 git），并在 `.dockerignore` 里用 `!secrets/**` 保留，因此会随部署包进入镜像。

四行里 endpoint / key / model 缺任意一项即视为「未配置」：`GET /api/ai/status` 返回 `enabled=false`，前端显示「未配置」而不会报错。填好后重启或重新部署即可验证：

```bash
curl -s http://127.0.0.1:9000/api/ai/status   # 需要带登录 Cookie，未登录会 401
```

额度按「日期 + 账号」在服务端进程内记账（重启清零），配额用完返回 429。

### 可选：temperature

部分模型只接受固定温度（例如 `moonshotai/kimi-k3.2-flash` 只允许 `1`），所以服务端**默认不带 `temperature` 字段**，走上游默认值。需要固定时在环境变量或 `secrets/ai.env` 里加一行 `ZYWKX_AI_TEMPERATURE=1`。
