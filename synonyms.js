// Visual synonyms: expands the visitor's place/memory and verb into visual cues the visitor never sees.
// 1) word-bank.csv (word,cues) — edit it any time; it is re-read on every brand.
// 2) One short rewrite through a Runway workflow (Claude), building on the bank cues.
// If the rewrite fails or takes too long, the bank cues alone are used.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const WORKFLOW = process.env.RUNWAY_SYNONYM_WORKFLOW || "497063de-4b05-424b-94da-cc44e491f970";
const INPUT_NODE = process.env.RUNWAY_SYNONYM_NODE || "a1111111-1111-4111-8111-111111111111";
const SYSTEM_NODE = "a2222222-2222-4222-8222-222222222222";
const SYSTEM_PROMPT = "You turn a booth visitor's words into visual cues for a product photo prompt, using the photographer's word bank as your vocabulary. " +
  "For the place or memory and for the verb, find the bank word closest in meaning: an exact match, or a similar word (for example snug -> cozy, drizzle -> rain, jam out -> rock out). " +
  "Build your answer from those bank cues, keeping their wording as much as possible. Only if nothing in the bank is related, write new cues in the same spirit. " +
  "Reply with ONE sentence of 20 to 35 words covering light, color and tone, texture, camera, composition, setting and props, or time and weather as fits. " +
  "Mostly literal, with one subtle interpretive touch. No brand names, no text or lettering, no faces. Output only the sentence.";
const TIMEOUT = (Number(process.env.SYNONYM_TIMEOUT_SECONDS) || 20) * 1000;
const MAX_BANK_MATCHES = 3;

function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function createSynonyms({ dir }) {
  const file = join(dir, "word-bank.csv");

  function bank() {
    if (!existsSync(file)) return [];
    const rows = parseCsv(readFileSync(file, "utf8").replace(/^﻿/, ""));
    return rows.slice(1)
      .map(([word, cues]) => ({ word: String(word || "").trim().toLowerCase(), cues: String(cues || "").trim() }))
      .filter((r) => r.word && r.cues);
  }

  // Rough word stem, so "rainy", "raining" and "rains" all match "rain".
  const stem1 = (w) => w.toLowerCase()
    .replace(/(iness|ily)$/, "y").replace(/ies$/, "y")
    .replace(/(ing|edly|ed|ness|ly|er|est|es|s|y)$/, "")
    .replace(/(.)\1$/, "$1").replace(/e$/, "");
  const stem = (w) => stem1(stem1(w));
  const words = (t) => (t.toLowerCase().match(/[\p{L}\p{N}']+/gu) || []).map((w) => w.replace(/'s$/, ""));

  // Exact phrases first (longest wins, so "rock out" beats "rock"), then single words by stem.
  function matchBank(...texts) {
    const hay = texts.join(" ").toLowerCase();
    const stems = new Set(words(hay).filter((w) => w.length > 2).map(stem));
    const hits = [];
    for (const r of bank().sort((a, b) => b.word.length - a.word.length)) {
      if (hits.length >= MAX_BANK_MATCHES) break;
      if (hits.some((h) => h.word.includes(r.word))) continue;
      const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(r.word)}(s|es)?($|[^\\p{L}\\p{N}])`, "u");
      const single = !/\s/.test(r.word) && r.word.length > 2;
      if (re.test(hay) || (single && stems.has(stem(r.word)))) hits.push(r);
    }
    return hits;
  }

  const json = (r) => {
    if (r?.structuredContent) return r.structuredContent;
    for (const item of r?.content || []) { try { return JSON.parse(item.text); } catch {} }
    return {};
  };

  async function rewrite(client, feel, verb, bankCues) {
    const list = bank().map((r) => `${r.word}: ${r.cues}`).join("\n");
    const input = `Place or memory: ${feel}\nVerb: ${verb}\nAlready matched: ${bankCues || "none"}\n\nWord bank (word: cues):\n${list}`;
    const started = json(await client.callTool({
      name: "run_workflow",
      arguments: { workflow_id: WORKFLOW, node_outputs: { [INPUT_NODE]: { prompt: input }, [SYSTEM_NODE]: { prompt: SYSTEM_PROMPT } }, confirmRepeat: true }
    }));
    const taskId = started.taskId || started.id;
    if (!taskId) throw new Error("No task id from the rewrite workflow");
    const t0 = Date.now();
    while (Date.now() - t0 < TIMEOUT) {
      await new Promise((r) => setTimeout(r, 1500));
      const t = json(await client.callTool({ name: "get_task", arguments: { id: taskId } }));
      const status = String(t.workflowExecution?.executionStatus || t.status || "").toUpperCase();
      if (/FAIL|ERROR|CANCEL/.test(status)) throw new Error("Rewrite failed: " + status);
      const url = t.url || t.workflowExecution?.steps?.find((s) => s.urls?.length)?.urls?.[0];
      if (url && /COMPLETED|SUCCEEDED/.test(status || "COMPLETED")) {
        const text = (await (await fetch(url)).text()).replace(/\s+/g, " ").trim();
        return text.slice(0, 400).replace(/[.\s]+$/, "");
      }
    }
    throw new Error("Rewrite timed out");
  }

  // Returns a short cue sentence for the prompt (never shown to the visitor).
  async function expand(client, { feel, verb }) {
    const hits = matchBank(feel, verb);
    const bankCues = hits.map((h) => h.cues).join("; ");
    if (hits.length) console.log(`Word bank: ${hits.map((h) => h.word).join(", ")}`);
    if (!client) return bankCues;
    const t0 = Date.now();
    try {
      const cues = await rewrite(client, feel, verb, bankCues);
      console.log(`Rewrite (${((Date.now() - t0) / 1000).toFixed(1)}s): ${cues}`);
      return cues;
    } catch (e) {
      console.error("[synonyms]", e.message || e, "— using word bank cues only");
      return bankCues;
    }
  }

  return { expand, matchBank };
}
