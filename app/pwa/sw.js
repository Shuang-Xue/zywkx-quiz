/* 中医外科学 · 抽题练习 —— PWA 离线缓存（内测 Alpha）
 *
 * 策略：
 *   - 导航请求（打开页面）network-first：发版后第一次打开就拿新版，拿不到才用缓存
 *   - 其他静态资源 cache-first + 后台静默更新（stale-while-revalidate）
 *   - 离线且无缓存时，导航请求按页面回退：学生端回退 index.html，管理后台回退 admin.html
 * 同源接口（/api/...，含登录、进度同步与后台统计）一律不拦截、不缓存：数据必须实时，
 * 也避免把某个账号的响应缓存下来发给另一个账号。
 *
 * 历史坑：v3.9.2 之前页面外壳用 cache-first，只改前端却没动版本号时，已经打开过站点
 * 的浏览器会一直跑旧 index.html（新代码不生效、还以为「改了没用」）。导航改成
 * network-first 后不再依赖版本号；缓存名仍带版本号（__VER__ 由构建时替换），换版清旧缓存。
 */
const CACHE = "zywkx-pwa-__VER__";
const QS = self.location.search || "";
// 只预缓存「本部署一定有的」资源：学生端页面、图标与 manifest。
// admin.html / admin-* 只有自建服务（server.py）才有，GitHub Pages 的 docs/ 里没有，
// 预缓存它们只会每次安装都打一堆无意义的 404。$ADMIN 由构建按目标目录替换：
//   site/ -> 后台资源（服务端托管，确实存在）   docs/ -> 空数组（演示站无后台）
const PRECACHE = [
  "./" + QS,
  "./index.html" + QS,
  "./icon-192.png" + QS,
  "./icon-512.png" + QS,
  "./manifest.json" + QS
].concat($ADMIN);
const API_PREFIX = "/api/";
const ADMIN_PAGES = ["/admin", "/admin.html", "/admin/"];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      // 逐个预缓存，单个失败不影响整体安装
      return Promise.all(PRECACHE.map(function (u) {
        return c.add(u).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        return k === CACHE ? null : caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function isAdminPage(pathname) {
  // 按路径段边界判断：以前用后缀匹配，/foo-admin 这类地址会被误判成后台页
  const seg = String(pathname || "").split("/").filter(Boolean).pop() || "";
  for (let i = 0; i < ADMIN_PAGES.length; i++) {
    const p = ADMIN_PAGES[i];
    if (p === pathname) return true;
    if (p.replace(/\//g, "") === seg) return true;
  }
  return false;
}

self.addEventListener("fetch", function (e) {
  const req = e.request;
  if (req.method !== "GET") return;

  let url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;      // 跨域（CDN 等）直接放行
  if (url.pathname.indexOf(API_PREFIX) !== -1) return;   // 同源接口：不拦截、不缓存

  e.respondWith((async function () {
    const cache = await caches.open(CACHE);

    // 打开页面：先要网络上的新版，失败（离线/超时）才回落到缓存
    if (req.mode === "navigate") {
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.status === 200 && fresh.type === "basic") {
          cache.put(req, fresh.clone()).catch(function () {});
        }
        return fresh;
      } catch (err) {
        const fallback = isAdminPage(url.pathname) ? "./admin.html" + QS : "./index.html" + QS;
        const page = (await cache.match(fallback)) || (await cache.match("./" + QS))
          || (await cache.match(req));
        if (page) return page;
        return new Response("", { status: 504, statusText: "offline" });
      }
    }

    const hit = await cache.match(req);

    const refresh = fetch(req).then(function (res) {
      if (res && res.status === 200 && res.type === "basic") {
        cache.put(req, res.clone()).catch(function () {});
      }
      return res;
    }).catch(function () { return null; });

    if (hit) {
      // 缓存直接返回，刷新在后台进行
      refresh.catch(function () {});
      return hit;
    }

    const res = await refresh;
    if (res) return res;
    return new Response("", { status: 504, statusText: "offline" });
  })());
});
