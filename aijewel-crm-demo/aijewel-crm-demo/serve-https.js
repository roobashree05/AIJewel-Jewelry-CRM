/* Serves this CRM folder over HTTPS so Embedded Signup can leave the cancel page.
   Forwards /api, /health, and /socket.io to the local backend so one public HTTPS
   origin is the page, the OAuth redirect, and the webhook. Does not call Meta.
   Create localhost.pfx first; do not commit that file. */
const https = require("https");
const http = require("http");
const fs = require("fs");
const path = require("path");

const root = __dirname;
const pfxPath = path.join(root, "localhost.pfx");
if (!fs.existsSync(pfxPath)) {
  console.error("localhost.pfx is missing. Meta was not contacted.");
  process.exit(1);
}

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".webp": "image/webp",
};

function proxied(url) {
  const pathOnly = (url || "/").split("?")[0];
  return pathOnly === "/health" || pathOnly.startsWith("/api") || pathOnly.startsWith("/socket.io");
}

function ignoreDrop(stream) {
  if (!stream || stream.__aijewelDrop) return;
  stream.__aijewelDrop = true;
  stream.on("error", (err) => {
    const code = err && err.code;
    if (code === "ECONNRESET" || code === "EPIPE" || code === "ECONNABORTED") return;
    console.error(err && err.message ? err.message : err);
  });
}

function proxy(req, res) {
  const headers = Object.assign({}, req.headers, { host: "127.0.0.1:4000" });
  const upstream = http.request({ hostname: "127.0.0.1", port: 4000, path: req.url, method: req.method, headers }, (up) => {
    ignoreDrop(up);
    ignoreDrop(res);
    res.writeHead(up.statusCode || 502, up.headers);
    up.pipe(res);
  });
  upstream.on("error", () => {
    if (res.headersSent) return;
    res.writeHead(502, { "Content-Type": "text/plain" });
    res.end("Backend is not running on port 4000.");
  });
  ignoreDrop(req);
  ignoreDrop(res);
  ignoreDrop(upstream);
  req.pipe(upstream);
}

const server = https.createServer({ pfx: fs.readFileSync(pfxPath), passphrase: "aijewel-local" }, (req, res) => {
  if (proxied(req.url)) {
    proxy(req, res);
    return;
  }
  const raw = decodeURIComponent((req.url || "/").split("?")[0]);
  let file = path.normalize(path.join(root, raw));
  if (!file.startsWith(root)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    "Content-Type": types[ext] || "application/octet-stream",
    "Cache-Control": ext === ".html" || ext === ".js" || ext === ".css" ? "no-store" : "public, max-age=3600",
  });
  const stream = fs.createReadStream(file);
  ignoreDrop(stream);
  ignoreDrop(res);
  stream.pipe(res);
});

server.on("upgrade", (req, socket, head) => {
  if (!proxied(req.url)) {
    socket.destroy();
    return;
  }
  const headers = Object.assign({}, req.headers, { host: "127.0.0.1:4000" });
  const upstream = http.request({ hostname: "127.0.0.1", port: 4000, path: req.url, method: "GET", headers });
  upstream.on("upgrade", (upRes, upSocket, upHead) => {
    const lines = ["HTTP/1.1 101 Switching Protocols"];
    Object.keys(upRes.headers).forEach((key) => {
      const value = upRes.headers[key];
      if (Array.isArray(value)) value.forEach((item) => lines.push(key + ": " + item));
      else if (value) lines.push(key + ": " + value);
    });
    socket.write(lines.join("\r\n") + "\r\n\r\n");
    if (upHead && upHead.length) socket.write(upHead);
    if (head && head.length) upSocket.write(head);
    ignoreDrop(socket);
    ignoreDrop(upSocket);
    upSocket.pipe(socket);
    socket.pipe(upSocket);
  });
  upstream.on("error", () => socket.destroy());
  ignoreDrop(socket);
  upstream.end();
});

server.on("clientError", (err, socket) => {
  if (err && (err.code === "ECONNRESET" || err.code === "EPIPE" || err.code === "ECONNABORTED")) {
    socket.destroy();
    return;
  }
  if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
  else socket.destroy();
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") console.error("Port 8080 is already in use. Stop the existing frontend, then run this again. Meta was not contacted.");
  else console.error(err.message);
  process.exit(1);
});

server.listen(8080, () => {
  console.log("CRM is at https://localhost:8080. Accept the browser certificate warning. Meta signup was not started.");
});
