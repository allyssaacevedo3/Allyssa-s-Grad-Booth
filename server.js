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
const { createReferences, STYLES, CATS } = await import("./references.js");
const refs = createReferences({ dir: here });
const { createSynonyms } = await import("./synonyms.js");
const syn = createSynonyms({ dir: here });

// MCP jobs run in the background; the page polls /api/status like it does with the API.
const jobs = new Map();
const json = (res, code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };

async function readBody(req) { let b = ""; for await (const c of req) b += c; return b; }

const LABELS = { studio: "Studio", editorial: "Editorial", lifestyle: "Lifestyle", flatlay: "Flat lay", macro: "Macro", flash: "Flash",
  salt: "Artisanal sea salt", hair: "Haircare", book: "Speciality book publishing", film: "Indie motion graphic streaming",
  event: "Event", app: "Health and wellness app" };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function referencesPage(sum) {
  const group = (title, folder, files) => `<section><h2>[${esc(title)}] <span>${files.length} image${files.length === 1 ? "" : "s"}</span></h2>
    <p class="path">references/${esc(folder)}/</p>
    <div class="grid">${files.map((f) => `<figure><img src="/references/${f.file.split(/[\\/]/).map(encodeURIComponent).join("/")}" loading="lazy"><figcaption>${esc(f.file.split(/[\\/]/).pop())} ${f.uploaded ? "✓" : "· not uploaded yet"}</figcaption></figure>`).join("") || "<p class='empty'>Empty. Drop images into this folder.</p>"}</div></section>`;
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reference library</title>
<style>body{margin:0;padding:32px 40px;background:#FFFFF1;color:#1D560E;font:13px/1.5 "Geist Mono",ui-monospace,monospace}h1{font-size:18px;font-weight:500;margin:0 0 4px}
h2{font-size:13px;font-weight:500;margin:0;border-top:1px solid #1D560E;padding-top:10px}h2 span{opacity:.6;margin-left:8px}.path{opacity:.6;margin:2px 0 10px}
section{margin:0 0 28px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:10px}figure{margin:0}img{width:100%;aspect-ratio:1;object-fit:cover;display:block;background:#eee}
figcaption{font-size:11px;opacity:.75;margin-top:4px;word-break:break-all}.empty{opacity:.5;margin:0}a{color:inherit}.top{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:24px}</style>
<div class="top"><div><h1>Reference library</h1><div>Drop images into the folders below. The booth sends ${Number(process.env.REF_STYLE_COUNT) || 1} random style images, 1 product image and 1 label (from that style's label folder, or the shared one) with every generation.</div></div>
<div><a href="/references?sync">Upload new images now</a> · <a href="/">Back to the game</a></div></div>
<h1 style="margin-top:8px">Photography styles</h1><br>${STYLES.map((s) => group(LABELS[s], "styles/" + s, sum.styles[s])).join("")}
<h1>Products</h1><br>${CATS.map((c) => group(LABELS[c], "products/" + c, sum.products[c])).join("")}
<h1>Labels</h1><br>${group("Shared label (used when a style has none)", "label", sum.label)}${STYLES.map((s) => group(LABELS[s] + " label", "label/" + s, sum.labels[s])).join("")}`;
}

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
      (async () => {
        const client = await mcp.connect();
        // References and the word rewrite run at the same time to keep the wait short.
        const [extra, cues] = await Promise.all([
          refs.pick(client, brand).catch((e) => { console.error("[references]", e.message || e); return {}; }),
          syn.expand(client, brand)
        ]);
        let prompt = buildPrompt({ ...brand, cues });
        if (extra.hasLabel) prompt = prompt.replace("in clean, simple typography", "in the typeface of @label");
        try { return await mcp.generate(prompt, extra); }
        catch (e) {
          if (!extra.referenceImages?.length) throw e;
          console.error("[Runway MCP] failed with references, retrying without them:", e.message || e);
          return mcp.generate(buildPrompt({ ...brand, cues }));
        }
      })()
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

    // Reference library: http://localhost:3000/references shows every pool and uploads new images.
    if (path === "/references" || path === "/references/") {
      if (mcp && new URL(url).searchParams.has("sync")) await refs.sync(await mcp.connect()).catch((e) => console.error(e));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(referencesPage(refs.summary()));
    }
    if (path.startsWith("/references/") && !path.includes("..")) {
      const file = join(here, decodeURIComponent(path));
      const type = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" }[file.split(".").pop().toLowerCase()];
      if (type && existsSync(file)) { res.writeHead(200, { "Content-Type": type }); return res.end(readFileSync(file)); }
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
    console.log(`Reference library: http://localhost:${PORT}/references`);
    await refs.sync(await mcp.connect());
    if (process.argv.includes("--tools")) console.log(JSON.stringify(tools, null, 2));
  } catch (e) {
    console.error("\nCouldn't connect to Runway MCP:", e.message || e);
    console.error("Screenshot this window and send it over.\n");
  }
});
