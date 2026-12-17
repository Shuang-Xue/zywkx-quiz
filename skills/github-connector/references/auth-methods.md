# GitHub 认证方式对照

## 概览
覆盖个人访问令牌（PAT）、OAuth App、SSH 密钥三种接入方式，说明申请流程、权限范围与安全边界。

## 方式一：个人访问令牌（PAT）— 推荐

### Fine-grained token（细粒度，推荐）
1. GitHub → 右上角头像 → Settings
2. 左侧最底部 → Developer settings
3. Personal access tokens → **Fine-grained tokens** → Generate new token
4. 填写 Token name、Expiration（建议 30–90 天）
5. Resource owner 选择个人或目标组织
6. Repository access：选择 All repositories 或 Only select repositories
7. Permissions 按需勾选：

| 任务 | 必需权限 |
|------|---------|
| 读取私有仓库代码 | Repository permissions → Contents: Read-only |
| 推送代码 / 创建分支 | Contents: Read and write |
| 创建 Pull Request | Pull requests: Read and write |
| 读取 Actions 运行记录 | Actions: Read-only |
| 管理 Issue | Issues: Read and write |

8. Generate token，**页面只显示一次**，立即复制保存

### Classic token（经典）
1. Developer settings → Personal access tokens → **Tokens (classic)** → Generate new token
2. 勾选 scope：

| scope | 含义 |
|-------|------|
| `repo` | 私有仓库完整读写（范围最大，慎用） |
| `public_repo` | 仅公开仓库读写 |
| `read:user` | 读取用户资料 |
| `workflow` | 修改 GitHub Actions 工作流文件 |

3. 生成后同样只显示一次

### 安全要求
- 令牌只写入环境变量 `GITHUB_TOKEN`，不写入项目文件、不提交仓库
- 不要粘贴到对话中；如已粘贴，立即在 GitHub 上 Revoke 并重新生成
- 设置过期时间，避免永久令牌

## 方式二：OAuth App 授权
适用于需要代表用户长期访问、且组织要求统一审批的场景。
1. 组织管理员创建 OAuth App，获取 Client ID / Client Secret
2. 用户跳转授权页，回调拿到 `code`
3. 用 `code` 换取 `access_token`
4. 注意：OAuth 令牌权限由 App 申请范围决定，用户无法细粒度裁剪

## 方式三：SSH 密钥
适用于长期免密推送，不涉及 API 调用。
1. 生成密钥：`ssh-keygen -t ed25519 -C "your_email@example.com"`
2. 复制公钥：`cat ~/.ssh/id_ed25519.pub`
3. GitHub → Settings → SSH and GPG keys → New SSH key，粘贴公钥
4. 验证：`ssh -T git@github.com`，返回 `Hi <username>!` 即成功
5. 克隆地址使用 `git@github.com:owner/repo.git`

## 方式选择建议
- 只读公开仓库 → 无需认证
- 读写私有仓库、需要 API 调用 → Fine-grained PAT
- 组织统一管控 → OAuth App
- 仅需 git 推送、不想管理令牌 → SSH 密钥