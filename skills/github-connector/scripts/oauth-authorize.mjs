#!/usr/bin/env node
/**
 * GitHub OAuth App 授权换取 access_token
 *
 * 用法:
 *   node scripts/oauth-authorize.mjs --client-id <ID> [--port 8765] [--scopes repo,read:user]
 *   node scripts/oauth-authorize.mjs --client-id <ID> --code <回调code>   # 无浏览器环境
 *
 * Client Secret 只从环境变量 GITHUB_CLIENT_SECRET 读取，禁止写在命令行或文件里。
 * 令牌只打印到标准输出，不写入任何文件。
 */

import http from 'node:http';
import crypto from 'node:crypto';

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith('--')) continue;
    const name = key.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[name] = next;
      i += 1;
    } else {
      out[name] = true;
    }
  }
  return out;
}

function fail(msg, hint) {
  console.error(`❌ ${msg}`);
  if (hint) console.error(`   → ${hint}`);
  process.exit(1);
}

async function exchangeCode({ clientId, clientSecret, code, redirectUri }) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
    }),
  });

  if (!res.ok) {
    fail(`换取令牌失败，HTTP ${res.status}`, '请检查网络连通性后重试');
  }

  const data = await res.json();
  if (data.error) {
    const hints = {
      bad_verification_code: '授权码无效或已使用，请重新发起授权（授权码只能用一次）',
      incorrect_client_credentials: 'Client ID 或 Client Secret 不匹配，请核对 OAuth App 配置',
      redirect_uri_mismatch: '回调地址与 OAuth App 中登记的 Authorization callback URL 不一致',
      unsupported_grant_type: '授权类型不受支持，请确认使用的是 authorization_code 流程',
    };
    fail(`GitHub 返回错误：${data.error}`, hints[data.error] || data.error_description);
  }

  return data;
}

function printResult(data) {
  console.log('✅ OAuth 授权成功');
  console.log(`- 令牌类型：${data.token_type || 'bearer'}`);
  console.log(`- 权限范围：${data.scope || '（未返回）'}`);
  console.log(`- access_token：${data.access_token}`);
  console.log('');
  console.log('下一步：');
  console.log('1. 将令牌写入环境变量（不要提交到仓库）：');
  console.log('   export GITHUB_TOKEN=<上面的 access_token>');
  console.log('2. 校验连接：node scripts/check-connection.mjs');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const clientId = args['client-id'];
  const clientSecret = process.env.GITHUB_CLIENT_SECRET;
  const scopes = args.scopes || 'read:user';
  const port = Number(args.port || 8765);

  if (!clientId) {
    fail('缺少 --client-id', '在 GitHub → Settings → Developer settings → OAuth Apps 中获取 Client ID');
  }
  if (!clientSecret) {
    fail('未检测到 GITHUB_CLIENT_SECRET 环境变量', '请先执行 export GITHUB_CLIENT_SECRET=<你的 Secret>，不要粘贴到对话中');
  }

  // 分支 A：已有授权码，直接换取
  if (args.code) {
    const redirectUri = args['redirect-uri'] || `http://127.0.0.1:${port}/callback`;
    const data = await exchangeCode({ clientId, clientSecret, code: args.code, redirectUri });
    printResult(data);
    return;
  }

  // 分支 B：本地起回调服务，走完整授权流程
  const state = crypto.randomBytes(16).toString('hex');
  const redirectUri = `http://127.0.0.1:${port}/callback`;
  const authUrl = `${AUTHORIZE_URL}?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent(scopes)}&state=${state}`;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (url.pathname !== '/callback') {
      res.writeHead(404).end('Not Found');
      return;
    }

    const code = url.searchParams.get('code');
    const returnedState = url.searchParams.get('state');
    const error = url.searchParams.get('error');

    if (error) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end(`授权被拒绝：${error}`);
      console.error(`❌ 用户拒绝授权或授权失败：${error}`);
      server.close();
      process.exit(1);
    }
    if (returnedState !== state) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('state 校验失败');
      console.error('❌ state 校验失败，可能存在 CSRF 风险，已中止');
      server.close();
      process.exit(1);
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      .end('<h2>授权完成，可以关闭此页面返回终端</h2>');

    try {
      const data = await exchangeCode({ clientId, clientSecret, code, redirectUri });
      printResult(data);
    } catch (err) {
      console.error(`❌ 换取令牌出错：${err.message}`);
    } finally {
      server.close();
    }
  });

  server.on('error', (err) => fail(`本地回调服务启动失败：${err.message}`, `端口 ${port} 可能被占用，可用 --port 指定其他端口`));

  server.listen(port, '127.0.0.1', () => {
    console.log('请在浏览器中打开以下地址完成授权：');
    console.log(authUrl);
    console.log('');
    console.log(`等待回调：${redirectUri}`);
    console.log('（若 OAuth App 的 callback URL 不是该地址，请用 --redirect-uri 指定，并同步修改 OAuth App 配置）');
  });
}

main().catch((err) => fail(`执行出错：${err.message}`, '请检查参数与网络后重试'));