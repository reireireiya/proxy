const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, "public")));
app.use(express.raw({ type: "*/*", limit: "10mb" }));

const EXCLUDED_HEADERS = new Set([
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
  "content-security-policy",
  "x-frame-options",
]);

app.all("/proxy", async (req, res) => {
  // URLの後ろ(?url=...)ではなく、裏側の専用ヘッダーから取得する
  const targetUrl = req.headers["x-target-url"] || req.query.url;
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    return res.status(400).send("URLが正しく指定されていません。");
  }

  try {
    const fetchOptions = {
      method: req.method,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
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

    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.send(buffer);
  } catch (err) {
    res.status(502).send("読み込みに失敗しました: " + err.message);
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
