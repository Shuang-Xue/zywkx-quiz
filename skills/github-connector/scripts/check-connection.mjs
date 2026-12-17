#!/usr/bin/env node
/**
 * GitHub 连接校验脚本
 * 读取 GITHUB_TOKEN 环境变量，调用 GitHub API 校验令牌状态。
 * 用法: node scripts/check-connection.mjs
 */

const API = 'https://api.github.com';

function fail(msg, hint) {
  console.error(`❌ ${msg}`);
  if (hint) console.error(`   → ${hint}`);
  process.exit(1);
}

async function gh(path) {
  const token = process.env.GITHUB_TOKEN;
  const res = await fetch(`${API}${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  return res;
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    fail('未检测到 GITHUB_TOKEN 环境变量', '请先执行 export GITHUB_TOKEN=<你的令牌>，不要将令牌粘贴到对话中');
  }

  const userRes = await gh('/user');
  if (userRes.status === 401) {
    fail('令牌无效或已过期（401）', '请到 GitHub Settings → Developer settings 重新生成令牌');
  }
  if (!userRes.ok) {
    fail(`GitHub API 返回异常状态 ${userRes.status}`, '请检查网络连通性或稍后重试');
  }

  const user = await userRes.json();
  const scopes = userRes.headers.get('x-oauth-scopes');
  const rateRemaining = userRes.headers.get('x-ratelimit-remaining');
  const rateLimit = userRes.headers.get('x-ratelimit-limit');

  // 探测私有仓库可访问性
  let privateCount = 0;
  let privateAccess = '未知';
  const repoRes = await gh('/user/repos?per_page=100&affiliation=owner');
  if (repoRes.ok) {
    const repos = await repoRes.json();
    privateCount = repos.filter((r) => r.private).length;
    privateAccess = '可访问';
  } else if (repoRes.status === 403) {
    privateAccess = '被拒绝（403，权限不足或速率限制）';
  }

  const isFineGrained = !scopes || scopes.trim() === '';

  console.log('✅ GitHub 连接成功');
  console.log(`- 账号：${user.login}${user.name ? `（${user.name}）` : ''}`);
  console.log(`- 令牌类型：${isFineGrained ? 'fine-grained（细粒度）' : 'classic（经典）'}`);
  console.log(`- 权限范围：${isFineGrained ? '由令牌配置决定，未返回 scopes 头' : scopes}`);
  console.log(`- 私有仓库：${privateAccess}，当前页可见 ${privateCount} 个`);
  console.log(`- 速率限制：剩余 ${rateRemaining ?? '?'} / ${rateLimit ?? '?'}`);
  console.log('');
  console.log('可执行操作：');
  console.log('1. 克隆仓库：git clone https://github.com/<owner>/<repo>.git');
  console.log('2. 推送代码：git push origin <branch>');
  console.log('3. 查看仓库：curl -H "Authorization: Bearer $GITHUB_TOKEN" https://api.github.com/user/repos');
}

main().catch((err) => fail(`校验过程出错：${err.message}`, '请检查网络后重试'));