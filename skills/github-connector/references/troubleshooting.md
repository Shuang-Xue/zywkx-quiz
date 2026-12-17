# GitHub 连接故障排查

## 概览
把 GitHub API 与 git 操作返回的错误码映射到具体修复动作。

## 错误码对照表

| 状态码 / 报错 | 常见成因 | 修复动作 |
|--------------|---------|---------|
| 401 Unauthorized | 令牌无效、已过期、已被吊销 | 重新生成令牌并更新 `GITHUB_TOKEN` |
| 403 Forbidden（提示 rate limit） | 未认证请求触发速率限制 | 配置令牌后重试；查看 `x-ratelimit-reset` 时间 |
| 403 Forbidden（提示 resource not accessible） | 令牌缺少对应权限 | 回到令牌设置补充 Contents / Pull requests 权限 |
| 404 Not Found（仓库明明存在） | 令牌无权访问该私有仓库 | 检查 Repository access 是否包含该仓库；组织仓库需管理员批准 |
| 422 Unprocessable Entity | 请求体字段错误，如分支已存在 | 检查分支名、PR 的 base/head 是否正确 |
| `remote: Support for password authentication was removed` | 用账号密码推送 | 改用 PAT 或 SSH，密码认证已废弃 |
| `Permission denied (publickey)` | SSH 公钥未添加或未加载 | 重新添加公钥，`ssh-add ~/.ssh/id_ed25519` |
| `fatal: could not read Username` | 非交互环境无法输入凭据 | 使用 `https://<token>@github.com/...` 或配置 credential helper |

## 组织仓库特殊限制
- 组织开启 SSO 时，PAT 需在令牌页面点击 **Configure SSO** 并授权该组织
- 组织可能禁止 classic token，只允许 fine-grained token
- 组织可能要求令牌必须设置过期时间

## 排查顺序
1. 先确认 `GITHUB_TOKEN` 是否存在于环境变量：`echo ${GITHUB_TOKEN:+已设置}`
2. 运行 `node scripts/check-connection.mjs` 获取真实状态
3. 按上表定位错误码
4. 修复后重新运行校验脚本，不要凭推测判断已恢复

## 安全提醒
- 令牌泄露后立即在 GitHub 上 Revoke，不要仅删除本地变量
- 检查是否误将令牌写入 `.env`、日志或提交历史；如已提交，需吊销令牌并清理历史