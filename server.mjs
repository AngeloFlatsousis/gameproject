// Tiny dependency-free local server for the built game. Run: node server.mjs
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { exec } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(root, "public");
const index = path.join(root, "dist", "index.html");
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json",
  ".wasm": "application/wasm", ".jpg": "image/jpeg", ".png": "image/png", ".mp3": "audio/mpeg",
  ".glb": "model/gltf-binary",
};

if (!fs.existsSync(index)) {
  console.error("dist/index.html is missing. Run:  npm install  then  npm run build");
  process.exit(1);
}

const server = http.createServer((req, res) => {
  let file;
  try {
    const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
    file = url === "/" || url === "/index.html" ? index : path.join(pub, url);
  } catch {
    return res.writeHead(400).end();
  }
  if (file !== index && !file.startsWith(pub + path.sep)) return res.writeHead(403).end();
  fs.stat(file, (err, st) => {
    // missing files must be a real 404 (the game checks for this)
    if (err || !st.isFile()) return res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream",
      "Content-Length": st.size,
      "Cache-Control": "no-cache",
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  });
});

// Keep the port stable: save games are stored per address.
let port = Number(process.env.PORT) || 4173;
server.on("error", (e) => {
  if (e.code === "EADDRINUSE" && port < 4190) server.listen(++port, "127.0.0.1");
  else throw e;
});
server.on("listening", () => {
  const url = `http://localhost:${port}/`;
  console.log(`\nNeon Tide is running at ${url}\nKeep this window open while playing. Close it to quit.\n`);
  if (!process.argv.includes("--no-open"))
    exec(process.platform === "win32" ? `start "" ${url}` : process.platform === "darwin" ? `open ${url}` : `xdg-open ${url}`);
});
server.listen(port, "127.0.0.1");
