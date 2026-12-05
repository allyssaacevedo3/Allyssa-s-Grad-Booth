// Visual synonyms: expands the visitor's place/memory and verb into visual cues the visitor never sees.
// 1) word-bank.csv (word,cues) — edit it any time; it is re-read on every brand.
// 2) One short Runway workflow call (Claude) that maps similar words to the closest bank words
//    (snug -> cozy, unwind -> relax). Matched words use the bank cues exactly as written.
// If that call fails or takes too long, exact/stem matches alone are used.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const WORKFLOW = process.env.RUNWAY_SYNONYM_WORKFLOW || "497063de-4b05-424b-94da-cc44e491f970";
const INPUT_NODE = process.env.RUNWAY_SYNONYM_NODE || "a1111111-1111-4111-8111-111111111111";
const SYSTEM_NODE = "a2222222-2222-4222-8222-222222222222";
const SYSTEM_PROMPT = "You match a booth visitor's words to the photographer's word bank. " +
  "For the place or memory, pick the ONE bank word closest in meaning; for the verb, pick the ONE bank word closest in meaning " +
  "(exact, or similar: snug -> cozy, cabin -> cozy, drizzle -> rain, unwind -> relax, jam out -> rock out). " +
  "Reply with only those bank words, comma separated, exactly as written in the bank (for example: cozy, relax). " +
  "Only if nothing in the bank is related to either one, reply NEW: followed by one sentence of at most 25 words of visual cues " +
  "(light, color, texture, setting), with no brand names, text or faces.";
const TIMEOUT = (Number(process.env.SYNONYM_TIMEOUT_SECONDS) || 20) * 1000;
const MAX_BANK_MATCHES = 3;
const MAX_TOTAL_MATCHES = 4;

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

  async function rewrite(client, feel, verb) {
    const list = bank().map((r) => r.word).join(", ");
    const input = `Place or memory: ${feel}\nVerb: ${verb}\n\nWord bank: ${list}`;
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

  // Returns the cue text for the prompt (never shown to the visitor).
  // Bank matches always use the cues exactly as written in word-bank.csv.
  async function expand(client, { feel, verb }) {
    const hits = matchBank(feel, verb);
    const done = (list, extra) => {
      if (list.length) console.log(`Word bank: ${list.map((h) => h.word).join(", ")}`);
      return [...list.map((h) => h.cues), ...(extra ? [extra] : [])].join("; ");
    };
    if (!client) return done(hits);
    const t0 = Date.now();
    try {
      const reply = await rewrite(client, feel, verb);
      console.log(`Rewrite (${((Date.now() - t0) / 1000).toFixed(1)}s): ${reply}`);
      if (/^NEW:/i.test(reply)) return done(hits, hits.length ? "" : reply.replace(/^NEW:\s*/i, ""));
      const byWord = new Map(bank().map((r) => [r.word, r]));
      const picked = reply.split(/[,;\n]/).map((w) => w.trim().toLowerCase().replace(/[."']/g, "")).map((w) => byWord.get(w)).filter(Boolean);
      const all = [...hits];
      for (const r of picked) if (!all.some((h) => h.word === r.word)) all.push(r);
      return done(all.slice(0, MAX_TOTAL_MATCHES));
    } catch (e) {
      console.error("[synonyms]", e.message || e, "— using exact word bank matches only");
      return done(hits);
    }
  }

  return { expand, matchBank };
}
