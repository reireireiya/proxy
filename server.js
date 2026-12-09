const express = require("express");
const compression = require("compression");
const path = require("path");
const { Readable } = require("stream");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(compression());
app.use(express.static(path.join(__dirname, "public"), { maxAge: "1d" }));
app.use(express.raw({ type: "*/*", limit: "10mb" }));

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

app.all("/proxy", async (req, res) => {
  const targetUrl = req.headers["x-target-url"] || req.query.url;
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    return res.status(400).send("URLが正しく指定されていません。");
  }

  try {
    const fetchOptions = {
      method: req.method,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept": req.headers["accept"] || "*/*",
        "Accept-Language": "ja,en-US;q=0.9,en;q=0.8",
      },
      redirect: "follow",
    };

    if (req.method !== "GET" && req.method !== "HEAD" && req.body && req.body.length > 0) {
      fetchOptions.body = req.body;
      if (req.headers["content-type"]) {
        fetchOptions.headers["Content-Type"] = req.headers["content-type"];
      }
    }

    const upstream = await fetch(targetUrl, fetchOptions);
    res.status(upstream.status);

    upstream.headers.forEach((value, key) => {
      if (!EXCLUDED_HEADERS.has(key.toLowerCase())) {
        res.setHeader(key, value);
      }
    });
    res.setHeader("Access-Control-Allow-Origin", "*");

    const contentType = upstream.headers.get("content-type") || "";
    const finalUrl = upstream.url || targetUrl;

    if (contentType.includes("text/html")) {
      let html = await upstream.text();
      const baseTag = `<base href="${finalUrl}">`;
      if (/<head[^>]*>/i.test(html)) {
        html = html.replace(/<head[^>]*>/i, (match) => `${match}\n${baseTag}`);
      } else {
        html = baseTag + html;
      }
      return res.send(html);
    }

    if (
      req.method === "GET" &&
      /(image\/|font\/|text\/css|javascript|application\/wasm)/i.test(contentType)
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
