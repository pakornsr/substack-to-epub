/**
 * Zero-dependency local Node.js development server for Substack to EPUB.
 * Serves `public/index.html` and routes `POST /api/convert` to the Cloudflare Pages Function.
 */

import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { handleConvertRequest } from "./functions/api/convert.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8788);
const INDEX_PATH = path.join(__dirname, "public", "index.html");

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      const html = await readFile(INDEX_PATH, "utf8");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/convert") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const rawBody = Buffer.concat(chunks);

      const webReq = new Request(url.toString(), {
        method: "POST",
        headers: { "content-type": req.headers["content-type"] || "application/json" },
        body: rawBody,
      });

      const webRes = await handleConvertRequest(webReq);
      const buf = Buffer.from(await webRes.arrayBuffer());
      const outHeaders = {};
      webRes.headers.forEach((v, k) => {
        outHeaders[k] = v;
      });
      res.writeHead(webRes.status, outHeaders);
      res.end(buf);
      return;
    }

    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not Found");
  } catch (err) {
    res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: err?.message || "Internal Server Error" }));
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Substack to EPUB running at http://127.0.0.1:${PORT}`);
});
