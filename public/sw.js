self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

async function forwardRequest(originalRequest, targetUrl) {
  const proxiedUrl = `${self.location.origin}/proxy?url=${encodeURIComponent(targetUrl)}`;
  const init = {
    method: originalRequest.method,
    headers: {},
    redirect: "follow",
  };

  for (const h of ["content-type", "accept", "range"]) {
    const val = originalRequest.headers.get(h);
    if (val) init.headers[h] = val;
  }

  if (originalRequest.method !== "GET" && originalRequest.method !== "HEAD") {
    init.body = await originalRequest.arrayBuffer();
  }

  return fetch(proxiedUrl, init);
}

self.addEventListener("fetch", (event) => {
  const reqUrl = new URL(event.request.url);

  // プロキシ自身のファイルはそのまま通す
  if (
    reqUrl.origin === self.location.origin &&
    (reqUrl.pathname === "/" ||
      reqUrl.pathname === "/index.html" ||
      reqUrl.pathname === "/sw.js" ||
      reqUrl.pathname.startsWith("/proxy"))
  ) {
    return;
  }

  // 別ドメインへの通信（オブジェクトストレージ上のUnityデータなど）を中継
  if (reqUrl.origin !== self.location.origin) {
    if (event.request.mode === "navigate") {
      event.respondWith(
        fetch(`${self.location.origin}/proxy?url=${encodeURIComponent(reqUrl.href)}`)
      );
      return;
    }
    event.respondWith(forwardRequest(event.request, reqUrl.href));
    return;
  }

  // 相対パスで飛んできた通信を元のサイト基準で解決して中継
  if (event.request.referrer) {
    try {
      const refUrl = new URL(event.request.referrer);
      const originalBase = refUrl.searchParams.get("url");
      if (originalBase) {
        const resolved = new URL(reqUrl.pathname + reqUrl.search, originalBase).href;
        event.respondWith(forwardRequest(event.request, resolved));
        return;
      }
    } catch (e) {
      // 失敗時はそのまま通す
    }
  }
});
