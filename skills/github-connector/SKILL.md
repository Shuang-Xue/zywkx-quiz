---
name: github-connector
description: 引导用户完成 GitHub 身份验证与访问令牌配置，校验连接状态并给出后续可执行操作指引。当用户提到连接 GitHub、GitHub
  Token、PAT、克隆仓库、推送代码、GitHub 登录授权时必须使用此技能。
---

# GitHub 连接与身份验证

## 任务目标
- 本 Skill 用于：帮助用户把 GitHub 账号接入当前工作环境，并确认连接可用
- 能力：
  - 引导用户选择认证方式（个人访问令牌 PAT / OAuth 授权 / SSH 密钥）
  - 校验令牌有效性与权限范围（scopes）
  - 输出连接状态确认与后续可执行操作清单
- 触发：用户说"连接 GitHub""配置 Token""克隆我的仓库""推送代码到 GitHub""GitHub 授权"

## 前置准备
- 依赖：`curl`（沙箱已内置），无需额外安装
- 安全红线：**绝不要求用户在对话中直接粘贴明文令牌**。优先引导用户写入环境变量或本地凭据文件，脚本只读取环境变量

## 操作步骤

### 步骤 1：确认认证方式
先询问用户属于哪种情况，再走对应分支：

| 用户情况 | 推荐方式 | 说明 |
|---------|---------|------|
| 只想读公开仓库 | 无需认证 | 直接 `git clone` 公开地址 |
| 需要读写私有仓库 | 个人访问令牌（PAT） | 最通用，推荐 fine-grained token |
| 组织要求统一授权 | OAuth App 授权 | 需组织管理员审批 |
| 长期免密推送 | SSH 密钥 | 需用户自行在 GitHub 添加公钥 |

**必须读取** [references/auth-methods.md](references/auth-methods.md) 了解每种方式的完整申请步骤、权限范围与常见坑，再向用户解释。

### 步骤 2：引导用户创建令牌
按 [references/auth-methods.md](references/auth-methods.md) 中的「PAT 创建流程」逐步引导：
1. 打开 GitHub → Settings → Developer settings → Personal access tokens
2. 选择 Fine-grained tokens（推荐）或 Tokens (classic)
3. 勾选最小必要权限（读仓库：`Contents: Read`；推送：`Contents: Read and write`）
4. 设置过期时间，生成后**只显示一次**

### 步骤 3：安全写入凭据
引导用户把令牌写入环境变量，**不要**贴在对话里：

```bash
export GITHUB_TOKEN=<用户自行填入>
```

若用户已在沙箱环境变量中配置，直接进入步骤 4。

**若用户选择 OAuth App 授权**，跳过手工创建令牌，改为执行授权脚本：

```bash
export GITHUB_CLIENT_SECRET=<用户自行填入>
node scripts/oauth-authorize.mjs --client-id <ClientID> --scopes repo,read:user
```

脚本会启动本地回调服务并打印授权地址，用户浏览器授权后自动换取 `access_token`。
无浏览器环境时，用 `--code <回调code>` 直接换取。**必须先读取** [references/oauth-flow.md](references/oauth-flow.md) 了解回调地址配置与常见错误。

### 步骤 4：校验连接
**立即调用** [scripts/check-connection.mjs](scripts/check-connection.mjs) 完成校验：

```bash
node scripts/check-connection.mjs
```

脚本会输出：
- 认证用户信息（login / name）
- 令牌类型与过期时间
- 实际拥有的 scopes
- 可访问的私有仓库数量
- 速率限制余量

### 步骤 5：输出连接状态与后续指引
根据脚本结果，向用户给出结构化确认：

```
✅ GitHub 连接成功
- 账号：<login>
- 令牌类型：<fine-grained / classic>
- 权限：<scopes>
- 过期时间：<date 或 无>

可执行操作：
1. 克隆仓库：git clone https://github.com/<owner>/<repo>.git
2. 推送代码：git push origin <branch>
3. 创建 PR：gh pr create（如已安装 gh）
```

若校验失败，按 [references/troubleshooting.md](references/troubleshooting.md) 中的错误码表定位原因，**必须读取**该文档后再向用户解释，不要凭猜测回答。

## 资源索引

### 脚本工具
- **[scripts/check-connection.mjs](scripts/check-connection.mjs)**
  - 用途：读取 `GITHUB_TOKEN` 环境变量，调用 GitHub API 校验令牌有效性、权限范围与速率限制
  - 触发时机：用户提供令牌后、或用户询问"GitHub 连上了吗"时，**必须调用此脚本**，不要手工拼 curl 命令
- **[scripts/oauth-authorize.mjs](scripts/oauth-authorize.mjs)**
  - 用途：OAuth App 授权流程，本地起回调服务接收 `code` 并换取 `access_token`；也支持 `--code` 直接换取
  - 触发时机：用户选择 OAuth 授权方式、或已有回调 code 需要换令牌时，**必须调用此脚本**，不要手工拼 token 交换请求
  - 安全约束：Client Secret 只从 `GITHUB_CLIENT_SECRET` 环境变量读取，令牌只输出到终端，不落盘

### 参考文档
- **[references/auth-methods.md](references/auth-methods.md)**
  - 内容：PAT（fine-grained / classic）、OAuth、SSH 三种方式的申请流程、权限范围对照、安全注意事项
  - 使用时机：在向用户解释认证方式或引导创建令牌前，**必须先读取此文档**
  - 关键作用：避免给出过时或错误的权限配置，减少用户反复试错
- **[references/oauth-flow.md](references/oauth-flow.md)**
  - 内容：OAuth App 创建、回调地址配置、授权码交换流程、state 校验与常见错误
  - 使用时机：用户选择 OAuth 授权、或授权脚本报错时，**必须先读取此文档**
  - 关键作用：回调地址不匹配是 OAuth 最高频失败原因，需按文档核对后再排查
- **[references/troubleshooting.md](references/troubleshooting.md)**
  - 内容：401 / 403 / 404 / 速率限制等常见错误的成因与处理方式
  - 使用时机：脚本校验失败或用户反馈推送被拒时，**必须先读取此文档**
  - 关键作用：把错误码映射到具体修复动作，而不是笼统地说"权限不足"

## 注意事项
- **令牌安全**：任何情况下都不要让用户在对话中粘贴明文令牌；如用户已粘贴，提醒其立即在 GitHub 上吊销并重新生成
- **最小权限**：只申请任务真正需要的 scope，不要默认给 `repo` 全量权限
- **不臆测结果**：连接状态必须以脚本真实返回为准，禁止在未执行校验的情况下声称"已连接"
- **凭据不落盘**：不要把令牌写入项目文件、`.env` 或提交到仓库