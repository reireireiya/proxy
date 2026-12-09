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

  const contentType = originalRequest.headers.get("content-type");
  if (contentType) {
    init.headers["content-type"] = contentType;
  }

  if (originalRequest.method !== "GET" && originalRequest.method !== "HEAD") {
    init.body = await originalRequest.arrayBuffer();
  }

  return fetch(proxiedUrl, init);
}

self.addEventListener("fetch", (event) => {
  const reqUrl = new URL(event.request.url);

  if (
    reqUrl.origin === self.location.origin &&
    (reqUrl.pathname === "/" ||
      reqUrl.pathname === "/index.html" ||
      reqUrl.pathname === "/sw.js" ||
      reqUrl.pathname.startsWith("/proxy"))
  ) {
    return;
  }

  if (reqUrl.origin !== self.location.origin) {
    event.respondWith(forwardRequest(event.request, reqUrl.href));
    return;
  }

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
