const express = require("express");
const path = require("path");
const { Readable } = require("stream");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, "public"), { maxAge: "1d" }));
app.use(express.raw({ type: "*/*", limit: "20mb" }));

const EXCLUDED_HEADERS = new Set([
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
  "content-security-policy",
  "content-security-policy-report-only",
  "x-frame-options",
  "cross-origin-embedder-policy",
  "cross-origin-opener-policy",
  "cross-origin-resource-policy",
  "strict-transport-security",
]);

function buildHelperScript(finalUrl) {
  return `<script>
(function(){
  if (window.__proxyPatched) return;
  window.__proxyPatched = true;
  const BASE = ${JSON.stringify(finalUrl)};

  function toProxy(u) {
    if (!u || typeof u !== "string") return u;
    const t = u.trim();
    if (/^(about:|javascript:|data:|blob:|#|mailto:|tel:|\\/proxy\\?)/i.test(t)) return u;
    try {
      const abs = new URL(t, BASE).href;
      if (abs.startsWith(location.origin + "/proxy?")) return abs;
      return location.origin + "/proxy?url=" + encodeURIComponent(abs);
    } catch (e) {
      return u;
    }
  }

  // Unityのゲームデータ取得(fetch / XHR)を確実にプロキシ経由にする
  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function(input, init) {
      if (typeof input === "string") {
        return origFetch.call(this, toProxy(input), init);
      }
      if (input && typeof input === "object" && typeof input.url === "string") {
        const nextUrl = toProxy(input.url);
        if (nextUrl !== input.url) {
          return origFetch.call(this, new Request(nextUrl, input), init);
        }
      }
      return origFetch.call(this, input, init);
    };
  }

  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url) {
    const args = Array.prototype.slice.call(arguments);
    if (typeof url === "string") {
      args[1] = toProxy(url);
    }
    return origOpen.apply(this, args);
  };

  // 動的に作られるiframeのsrcをプロキシ経由にする
  const desc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src");
  if (desc && desc.set) {
    Object.defineProperty(HTMLIFrameElement.prototype, "src", {
      get: function() { return desc.get.call(this); },
      set: function(v) { return desc.set.call(this, toProxy(v)); },
      configurable: true
    });
  }
  const origSetAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function(name, value) {
    if (this.tagName === "IFRAME" && String(name).toLowerCase() === "src") {
      value = toProxy(String(value));
    }
    return origSetAttr.call(this, name, value);
  };

  const fixNode = (node) => {
    if (!node || node.nodeType !== 1) return;
    if (node.tagName === "IFRAME") {
      const s = node.getAttribute("src");
      if (s && !s.startsWith("/proxy?") && !s.startsWith(location.origin + "/proxy?")) {
        origSetAttr.call(node, "src", toProxy(s));
      }
    }
    if (node.querySelectorAll) {
      node.querySelectorAll("iframe[src]").forEach(fixNode);
    }
  };
  new MutationObserver((muts) => {
    for (const m of muts) m.addedNodes.forEach(fixNode);
  }).observe(document.documentElement, { childList: true, subtree: true });

  // ページ内のリンク移動もプロキシ内に保つ
  document.addEventListener("click", function(e) {
    const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    const href = a.getAttribute("href");
    if (!href || /^(#|javascript:|mailto:|tel:|\\/proxy\\?)/i.test(href.trim())) return;
    e.preventDefault();
    location.href = toProxy(href);
  }, true);
})();
</script>`;
}

app.all("/proxy", async (req, res) => {
  const targetUrl = req.headers["x-target-url"] || req.query.url;
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    return res.status(400).send("URLが正しく指定されていません。");
  }

  try {
    const parsedTarget = new URL(targetUrl);
    const refHeader = req.headers["referer"] || "";
    const isUnityAsset =
      !parsedTarget.hostname.includes("unityroom.com") &&
      (refHeader.includes("unityroom") ||
        parsedTarget.hostname.includes("object-storage") ||
        parsedTarget.hostname.includes("cloudfront"));

    const fakeReferer = isUnityAsset
      ? "https://unityroom.com/"
      : parsedTarget.origin + "/";
    const fakeOrigin = isUnityAsset
      ? "https://unityroom.com"
      : parsedTarget.origin;

    const fetchOptions = {
      method: req.method,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept": req.headers["accept"] || "*/*",
        "Accept-Language": "ja,en-US;q=0.9,en;q=0.8",
        "Referer": fakeReferer,
        "Origin": fakeOrigin,
      },
      redirect: "follow",
    };

    if (req.headers["range"]) {
      fetchOptions.headers["Range"] = req.headers["range"];
    }

    if (req.method !== "GET" && req.method !== "HEAD" && req.body && req.body.length > 0) {
      fetchOptions.body = req.body;
      if (req.headers["content-type"]) {
        fetchOptions.headers["Content-Type"] = req.headers["content-type"];
      }
    }

    const upstream = await fetch(targetUrl, fetchOptions);
    res.status(upstream.status);

    const upstreamEncoding = upstream.headers.get("content-encoding");
    upstream.headers.forEach((value, key) => {
      if (!EXCLUDED_HEADERS.has(key.toLowerCase())) {
        res.setHeader(key, value);
      }
    });
    res.setHeader("Access-Control-Allow-Origin", "*");

    const finalUrl = upstream.url || targetUrl;
    const pathname = new URL(finalUrl).pathname.toLowerCase();
    const contentType = upstream.headers.get("content-type") || "";

    // Nodeのfetchが解凍済みのときだけUnityのWASM/JS形式を補正する
    if (pathname.endsWith(".wasm") || (upstreamEncoding && /\.wasm\.(gz|br)$/i.test(pathname))) {
      res.setHeader("Content-Type", "application/wasm");
    } else if (pathname.endsWith(".js") || (upstreamEncoding && /\.js\.(gz|br)$/i.test(pathname))) {
      res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    }

    if (contentType.includes("text/html")) {
      let html = await upstream.text();

      html = html.replace(
        /(<iframe\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi,
        (match, prefix, quote, srcVal) => {
          const t = srcVal.trim();
          if (/^(about:|javascript:|data:|blob:|\/proxy\?)/i.test(t)) {
            return match;
          }
          try {
            const abs = new URL(t, finalUrl).href;
            return `${prefix}${quote}/proxy?url=${encodeURIComponent(abs)}${quote}`;
          } catch {
            return match;
          }
        }
      );

      const inject = `<base href="${finalUrl}">\n${buildHelperScript(finalUrl)}`;
      if (/<head[^>]*>/i.test(html)) {
        html = html.replace(/<head[^>]*>/i, (match) => `${match}\n${inject}`);
      } else {
        html = inject + html;
      }
      return res.send(html);
    }

    if (
      req.method === "GET" &&
      /(image\/|font\/|text\/css|javascript|application\/wasm|octet-stream)/i.test(contentType)
    ) {
      res.setHeader("Cache-Control", "public, max-age=86400");
    }

    if (upstream.body) {
      Readable.fromWeb(upstream.body).pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    res.status(502).send("読み込みに失敗しました: " + err.message);
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
