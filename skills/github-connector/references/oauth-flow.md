# GitHub OAuth App 授权流程

## 概览
说明 OAuth App 的创建、回调地址配置、授权码交换与 state 校验，配合 `scripts/oauth-authorize.mjs` 使用。

## 一、创建 OAuth App
1. GitHub → Settings → Developer settings → **OAuth Apps** → New OAuth App
2. 填写：
   - Application name：任意名称
   - Homepage URL：应用主页，可填 `http://127.0.0.1:8765`
   - **Authorization callback URL**：必须与脚本的 `redirect_uri` 完全一致，默认 `http://127.0.0.1:8765/callback`
3. 创建后获得 **Client ID**，点击 Generate a new client secret 获得 **Client Secret**（只显示一次）

## 二、授权码流程
```
用户浏览器 → GitHub 授权页 → 用户同意 → 回调 redirect_uri?code=xxx&state=yyy
                                              ↓
                          脚本 POST https://github.com/login/oauth/access_token
                                              ↓
                                    返回 access_token + scope
```

### 关键参数
| 参数 | 说明 |
|------|------|
| `client_id` | OAuth App 的 Client ID，可公开 |
| `client_secret` | 必须保密，只从环境变量读取 |
| `redirect_uri` | 必须与 OAuth App 登记值**逐字符一致**（含端口、路径、末尾斜杠） |
| `scope` | 空格或逗号分隔，如 `repo read:user` |
| `state` | 随机串，回调时校验，防 CSRF |

### 授权码特性
- 一次性使用，重复交换会返回 `bad_verification_code`
- 有效期约 10 分钟
- 交换请求必须用 POST，且 `Accept: application/json` 才会返回 JSON

## 三、脚本用法

```bash
# 完整流程：本地起回调服务
export GITHUB_CLIENT_SECRET=<secret>
node scripts/oauth-authorize.mjs --client-id <ID> --scopes repo,read:user

# 自定义端口（需同步修改 OAuth App 的 callback URL）
node scripts/oauth-authorize.mjs --client-id <ID> --port 9000

# 无浏览器环境：已有 code 直接换取
node scripts/oauth-authorize.mjs --client-id <ID> --code <code> --redirect-uri <登记的回调地址>
```

## 四、常见错误

| 错误 | 原因 | 处理 |
|------|------|------|
| `redirect_uri_mismatch` | 回调地址与登记值不一致 | 逐字符核对，注意端口和末尾斜杠 |
| `bad_verification_code` | code 已使用或过期 | 重新发起授权 |
| `incorrect_client_credentials` | Client ID / Secret 不匹配 | 重新生成 Secret |
| `state 校验失败` | 回调 state 与发起时不一致 | 重新发起授权，不要复用旧链接 |
| 端口被占用 | 8765 已被占用 | 用 `--port` 换端口并同步改回调地址 |

## 五、安全要求
- Client Secret 与 access_token 都不写入文件、不提交仓库
- 授权完成后可用 `node scripts/check-connection.mjs` 验证令牌
- 令牌泄露时在 OAuth App 页面 Revoke all user tokens