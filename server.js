// Run the booth on this computer only:  node server.js   then open http://localhost:3000
// Reads the Runway key from a file named .env next to this one:  RUNWAYML_API_SECRET=your_key_here
// Listens on 127.0.0.1, so other devices on the network can't reach it.
import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const envFile = join(here, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith("#")) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const { POST: generate } = await import("./api/generate.js");
const { GET: status } = await import("./api/status.js");
const PORT = Number(process.env.PORT) || 3000;

http.createServer(async (req, res) => {
  try {
    const url = `http://localhost:${PORT}${req.url}`;
    let out;
    if (req.url.startsWith("/api/generate") && req.method === "POST") {
      let body = "";
      for await (const c of req) body += c;
      out = await generate(new Request(url, { method: "POST", body, headers: { "Content-Type": "application/json" } }));
    } else if (req.url.startsWith("/api/status")) {
      out = await status(new Request(url));
    } else {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(readFileSync(join(here, "index.html")));
    }
    const text = await out.text();
    if (!out.ok) console.error(`[${req.url.split("?")[0]}] ${out.status}: ${text}`);
    res.writeHead(out.status, { "Content-Type": "application/json" });
    res.end(text);
  } catch (e) {
    console.error(e);
    res.writeHead(500); res.end("{}");
  }
}).listen(PORT, "127.0.0.1", () => {
  const key = process.env.RUNWAYML_API_SECRET;
  console.log(`\nBooth running at http://localhost:${PORT}`);
  console.log(key ? `Runway key loaded (ends in ...${key.slice(-4)})` : "No Runway key found. Add RUNWAYML_API_SECRET=... to the .env file, then restart.");
  console.log("Leave this window open during the show. Press Ctrl+C to stop.\n");
});
