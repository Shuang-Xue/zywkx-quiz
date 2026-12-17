/* 中医外科学 · 抽题练习 —— PWA 离线缓存（内测 Alpha）
 *
 * 策略：cache-first + 后台静默更新（stale-while-revalidate）
 *   - 有缓存先秒开，同时后台拉最新版覆盖
 *   - 无缓存走网络，成功后写入
 *   - 离线且无缓存时，导航请求回退到 index.html
 * 跨域请求（云端接口）一律不拦截，保证登录与同步不受影响。
 *
 * 缓存名带版本号（__VER__ 由构建时替换），发版后旧缓存自动失效，避免看到旧界面。
 */
const CACHE = "zywkx-alpha-__VER__";
const QS = self.location.search || "";
const PRECACHE = [
  "./" + QS,
  "./index.html" + QS,
  "./icon-192.png" + QS,
  "./icon-512.png" + QS,
  "./manifest.json" + QS
];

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

self.addEventListener("fetch", function (e) {
  const req = e.request;
  if (req.method !== "GET") return;

  let url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;   // 跨域（云端 API / CDN）直接放行

  e.respondWith((async function () {
    const cache = await caches.open(CACHE);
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

    if (req.mode === "navigate") {
      const idx = (await cache.match("./index.html" + QS)) || (await cache.match("./" + QS));
      if (idx) return idx;
    }
    return new Response("", { status: 504, statusText: "offline" });
  })());
});
