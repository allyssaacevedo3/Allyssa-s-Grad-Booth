// Run the booth on this computer only:  npm install  (once), then  npm start  and open http://localhost:3000
//
// Two ways to make images:
//   • Runway MCP (default): signs in with your Runway account and uses your regular plan credits.
//   • Runway API: if .env has RUNWAYML_API_SECRET=..., it uses developer API credits instead.
// Listens on 127.0.0.1, so other devices on the network can't reach it.
import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const envFile = join(here, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith("#")) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const PORT = Number(process.env.PORT) || 3000;
const { POST: apiGenerate, readBrand, buildPrompt } = await import("./api/generate.js");
const { GET: apiStatus } = await import("./api/status.js");
const useApi = !!process.env.RUNWAYML_API_SECRET && process.env.RUNWAY_MODE !== "mcp";

let mcp = null;
if (!useApi) {
  const { createRunwayMcp, mcpAvailable } = await import("./runway-mcp.js").catch(() => ({}));
  if (!mcpAvailable?.()) {
    console.error("\nRun  npm install  in this folder first, then  npm start  again.\n");
    process.exit(1);
  }
  mcp = createRunwayMcp({ dir: here, port: PORT });
}

// MCP jobs run in the background; the page polls /api/status like it does with the API.
const jobs = new Map();
const json = (res, code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };

async function readBody(req) { let b = ""; for await (const c of req) b += c; return b; }

const server = http.createServer(async (req, res) => {
  try {
    const url = `http://localhost:${PORT}${req.url}`;
    const path = req.url.split("?")[0];

    if (path === "/oauth/callback" && mcp) {
      const ok = mcp.handleCallback(url);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(ok
        ? "<p style='font:16px monospace;padding:40px'>Signed in to Runway. You can close this tab and open <a href='/'>the booth</a>.</p>"
        : "<p style='font:16px monospace;padding:40px'>Sign-in didn't finish. Restart the booth and try again.</p>");
    }

    if (path === "/api/generate" && req.method === "POST") {
      const body = await readBody(req);
      if (useApi) {
        const out = await apiGenerate(new Request(url, { method: "POST", body, headers: { "Content-Type": "application/json" } }));
        const text = await out.text();
        if (!out.ok) console.error(`[generate] ${out.status}: ${text}`);
        res.writeHead(out.status, { "Content-Type": "application/json" });
        return res.end(text);
      }
      let b; try { b = JSON.parse(body); } catch { return json(res, 400, { error: "Bad request" }); }
      const brand = readBrand(b);
      if (brand.blocked) return json(res, 422, { error: "blocked" });
      const id = randomUUID(), job = { status: "RUNNING", url: null, failure: null };
      jobs.set(id, job);
      mcp.generate(buildPrompt(brand))
        .then((u) => { job.status = "SUCCEEDED"; job.url = u; console.log("Image ready."); })
        .catch((e) => { job.status = "FAILED"; job.failure = String(e.message || e); console.error("[Runway MCP]", job.failure); });
      return json(res, 200, { id });
    }

    if (path === "/api/status") {
      if (useApi) {
        const out = await apiStatus(new Request(url));
        const text = await out.text();
        if (!out.ok) console.error(`[status] ${out.status}: ${text}`);
        res.writeHead(out.status, { "Content-Type": "application/json" });
        return res.end(text);
      }
      const job = jobs.get(new URL(url).searchParams.get("id"));
      return job ? json(res, 200, job) : json(res, 404, { error: "unknown job" });
    }

    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(readFileSync(join(here, "index.html")));
  } catch (e) {
    console.error(e);
    json(res, 500, { error: "server error" });
  }
});

server.listen(PORT, "127.0.0.1", async () => {
  console.log(`\nBooth running at http://localhost:${PORT}`);
  console.log(useApi ? "Images: Runway API (developer credits)." : "Images: Runway MCP (your Runway plan credits).");
  console.log("Leave this window open during the show. Press Ctrl+C to stop.\n");
  if (!mcp) return;
  try {
    await mcp.connect(); // opens the Runway sign-in the first time
    const tools = await mcp.listTools();
    console.log("Runway tools:", tools.map((t) => t.name).join(", "));
    if (process.argv.includes("--tools")) console.log(JSON.stringify(tools, null, 2));
  } catch (e) {
    console.error("\nCouldn't connect to Runway MCP:", e.message || e);
    console.error("Screenshot this window and send it over.\n");
  }
});
