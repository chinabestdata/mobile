/* 中国移动流量 收件箱 · iOS PWA Service Worker（离线秒开 + 增量缓存） */
const SHELL_CACHE = "cmcc-inbox-shell-v122";
const DATA_CACHE = "cmcc-inbox-data-v122";

const SHELL_FILES = [
  "./",
  "./index.html",
  "./app.css",
  "./app.js",
  "./config.js",
  "./manifest.webmanifest",
  "./icons/apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./logos/cmcc.png",
  "./logos/telecom.png",
  "./logos/unicom.png",
  "./logos/broadnet.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== DATA_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // 清单 / 同步接口：网络优先，断网回退缓存
  if (url.pathname.endsWith("/manifest.json") || url.pathname.endsWith("/feed")) {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(DATA_CACHE).then((c) => c.put(req, copy));
          }
          return resp;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // 离线活动详情页：缓存优先，缺失时联网拉取并写入缓存
  if (url.pathname.includes("/data/") && url.pathname.endsWith(".html")) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(DATA_CACHE).then((c) => c.put(req, copy));
          }
          return resp;
        });
      })
    );
    return;
  }

  // 应用壳资源：缓存优先 + 后台静默刷新
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const netPromise = fetch(req).then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(SHELL_CACHE).then((c) => c.put(req, copy));
          }
          return resp;
        }).catch(() => cached);
        return cached || netPromise;
      })
    );
  }
});

// 预留 Web Push 接收入口（iOS 16.4+ 主屏幕 PWA 原生支持锁屏通知）
self.addEventListener("push", (event) => {
  let payload = { title: "中国移动流量 收件箱", body: "收到新活动线报，点击查看并离线保存" };
  try {
    if (event.data) payload = Object.assign(payload, event.data.json());
  } catch (e) {}
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "./icons/icon-192.png",
      badge: "./icons/icon-192.png",
      tag: "cmcc-inbox-summary",
      renotify: true,
      data: { url: "./" }
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      if (list.length > 0) {
        return list[0].focus();
      }
      return self.clients.openWindow("./");
    })
  );
});
