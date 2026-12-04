// Runway MCP bridge: lets the local booth generate images with your regular Runway plan credits.
// It signs in to https://mcp.runwayml.com/mcp with your Runway account (a browser window opens once),
// saves the sign-in to .runway-mcp.json next to this file, and calls Runway's image tool.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { exec } from "node:child_process";
import { join } from "node:path";

const SERVER = new URL(process.env.RUNWAY_MCP_URL || "https://mcp.runwayml.com/mcp");

export function createRunwayMcp({ dir, port }) {
  const store = join(dir, ".runway-mcp.json");
  const load = () => { try { return JSON.parse(readFileSync(store, "utf8")); } catch { return {}; } };
  const save = (patch) => writeFileSync(store, JSON.stringify({ ...load(), ...patch }, null, 2));
  const redirectUrl = `http://localhost:${port}/oauth/callback`;

  let waitForCode = null, gotCode = null;
  const provider = {
    get redirectUrl() { return redirectUrl; },
    get clientMetadata() {
      return {
        client_name: "Imagined Brand Shop booth",
        redirect_uris: [redirectUrl],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none"
      };
    },
    clientInformation: () => load().client,
    saveClientInformation: (client) => save({ client }),
    tokens: () => load().tokens,
    saveTokens: (tokens) => save({ tokens }),
    saveCodeVerifier: (verifier) => save({ verifier }),
    codeVerifier: () => load().verifier,
    discoveryState: () => load().discovery,
    saveDiscoveryState: (discovery) => save({ discovery }),
    invalidateCredentials: (scope) => {
      const s = load();
      if (scope === "all" || scope === "tokens") delete s.tokens;
      if (scope === "all" || scope === "client") delete s.client;
      if (scope === "all" || scope === "discovery") delete s.discovery;
      writeFileSync(store, JSON.stringify(s, null, 2));
    },
    redirectToAuthorization(url) {
      console.log("\nSign in to Runway in the browser window that just opened.");
      console.log("If nothing opened, copy this link into your browser:\n" + url.href + "\n");
      const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? 'start ""' : "xdg-open";
      exec(`${cmd} "${url.href}"`);
      waitForCode = new Promise((res) => (gotCode = res));
    }
  };

  let client = null, connecting = null;

  async function connect() {
    if (client) return client;
    if (connecting) return connecting;
    connecting = (async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const transport = new StreamableHTTPClientTransport(SERVER, { authProvider: provider });
        const c = new Client({ name: "imagined-brand-shop", version: "1.0.0" });
        try {
          await c.connect(transport);
          client = c;
          console.log("Connected to Runway MCP.");
          return c;
        } catch (e) {
          if (!(e instanceof UnauthorizedError) || !waitForCode) throw e;
          const code = await waitForCode;
          waitForCode = null;
          await transport.finishAuth(code);
          console.log("Signed in to Runway.");
        }
      }
      throw new Error("Could not sign in to Runway MCP");
    })().finally(() => (connecting = null));
    return connecting;
  }

  // Called by server.js when Runway redirects back to localhost after sign-in.
  function handleCallback(reqUrl) {
    const code = new URL(reqUrl, redirectUrl).searchParams.get("code");
    if (code && gotCode) gotCode(code);
    return !!code;
  }

  async function listTools() {
    const c = await connect();
    return (await c.listTools()).tools;
  }

  // Pull an image URL, task id, or status out of whatever shape the tool returns.
  function readResult(r) {
    const parts = [];
    let image = null;
    for (const item of r?.content || []) {
      if (item.type === "text") parts.push(item.text);
      if (item.type === "image" && item.data) image = `data:${item.mimeType || "image/png"};base64,${item.data}`;
      if (item.type === "resource_link" && item.uri) parts.push(item.uri);
      if (item.type === "resource" && item.resource?.uri) parts.push(item.resource.uri);
    }
    if (r?.structuredContent) parts.push(JSON.stringify(r.structuredContent));
    const text = parts.join("\n");
    let data = {};
    for (const p of parts) { try { Object.assign(data, JSON.parse(p)); } catch {} }
    // A pending task's reply also lists the reference image links, so never read a URL from it.
    const pending = /pending|running|queued/i.test(String(data.kind || "") + " " + String(data.status || ""));
    const structured = (Array.isArray(data.output) && data.output[0]) || data.url || data.imageUrl || data.image_url || null;
    const url = pending ? null : image || structured ||
      (Object.keys(data).length ? null : text.match(/https:\/\/[^\s"'<>)\]]+\.(?:png|jpe?g|webp)(?:\?[^\s"'<>)\]]*)?/i)?.[0]) || null;
    const taskId = data.taskId || data.task_id || data.id || text.match(/task[_ ]?id["':\s]+([\w-]{8,})/i)?.[1] || null;
    const status = String(data.status || "").toUpperCase();
    return { url, taskId, status, failed: r?.isError || /FAIL|ERROR|CANCEL/.test(status), text };
  }

  const pick = (props, names) => names.find((n) => props[n]);

  async function generate(prompt, extra = {}) {
    const c = await connect();
    const tools = (await c.listTools()).tools;
    const tool = tools.find((t) => t.name === (process.env.RUNWAY_MCP_TOOL || "generate_image")) ||
      tools.find((t) => /image/i.test(t.name) && /gen|create/i.test(t.name));
    if (!tool) throw new Error("No image tool found. Tools: " + tools.map((t) => t.name).join(", "));

    const props = tool.inputSchema?.properties || {};
    const args = {};
    args[pick(props, ["prompt", "promptText", "prompt_text", "text"]) || "prompt"] =
      extra.promptLines ? `${prompt} ${extra.promptLines}` : prompt;
    if (extra.referenceImages?.length && props.referenceImages) args.referenceImages = extra.referenceImages;
    const modelKey = pick(props, ["model", "modelId", "model_id"]);
    if (modelKey) args[modelKey] = process.env.RUNWAY_MCP_MODEL || "nano-banana-2-lite";
    const ratioKey = pick(props, ["aspectRatio", "aspect_ratio", "ratio"]);
    if (ratioKey) {
      const allowed = props[ratioKey].enum;
      const want = process.env.RUNWAY_MCP_RATIO || "1:1";
      if (!allowed || allowed.includes(want)) args[ratioKey] = want;
    }

    console.log(`Runway MCP → ${tool.name}`, JSON.stringify({ ...args, referenceImages: (args.referenceImages || []).map((r) => r.tag) }));
    let out = readResult(await c.callTool({ name: tool.name, arguments: args }, undefined, { timeout: 180000 }));
    if (out.failed) throw new Error(out.text);
    if (out.url) return out.url;

    // The tool started a task: poll the task tool until the image is ready.
    const taskTool = tools.find((t) => /task/i.test(t.name) && /get|status|check/i.test(t.name));
    if (!out.taskId || !taskTool) throw new Error("No image in Runway's reply: " + out.text.slice(0, 500));
    const tprops = taskTool.inputSchema?.properties || {};
    const idKey = pick(tprops, ["taskId", "task_id", "id"]) || "taskId";
    const taskId = out.taskId, t0 = Date.now();
    while (Date.now() - t0 < 170000) {
      await new Promise((r) => setTimeout(r, 3000));
      out = readResult(await c.callTool({ name: taskTool.name, arguments: { [idKey]: taskId } }));
      if (out.url) return out.url;
      if (out.failed) throw new Error(out.text);
    }
    throw new Error("Timed out waiting for Runway");
  }

  return { connect, handleCallback, listTools, generate, signedIn: () => !!load().tokens };
}

export const mcpAvailable = () => existsSync(new URL("./node_modules/@modelcontextprotocol/sdk", import.meta.url));
