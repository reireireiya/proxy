self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const reqUrl = new URL(event.request.url);

  // プロキシ自身やトップページの読み込みはそのまま通す
  if (
    reqUrl.origin === self.location.origin &&
    (reqUrl.pathname === "/" ||
      reqUrl.pathname === "/index.html" ||
      reqUrl.pathname === "/sw.js" ||
      reqUrl.pathname.startsWith("/proxy"))
  ) {
    return;
  }

  // 別ドメインへの通信を /proxy?url=... に書き換える
  if (reqUrl.origin !== self.location.origin) {
    const proxied = `${self.location.origin}/proxy?url=${encodeURIComponent(reqUrl.href)}`;
    event.respondWith(fetch(proxied));
    return;
  }

  // 相対パス（/style.css など）の通信を元のサイトURL基準で書き換える
  if (event.request.referrer) {
    try {
      const refUrl = new URL(event.request.referrer);
      const originalBase = refUrl.searchParams.get("url");
      if (originalBase) {
        const resolved = new URL(reqUrl.pathname + reqUrl.search, originalBase).href;
        const proxied = `${self.location.origin}/proxy?url=${encodeURIComponent(resolved)}`;
        event.respondWith(fetch(proxied));
        return;
      }
    } catch (e) {
      // パース失敗時はそのまま通す
    }
  }
});
