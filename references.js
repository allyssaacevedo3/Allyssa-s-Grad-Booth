// Reference pools: drop images into the references/ folders and the booth sends them to Runway
// with every generation. New or changed images upload to Runway automatically (once each).
//
//   references/styles/<style>/     studio, editorial, lifestyle, flatlay, macro, flash
//   references/products/<cat>/     salt, hair, book, film, event, app
//   references/label/<style>/      label designs for that style (one is picked at random)
//   references/label/              shared label, used when a style has none
import { readdirSync, readFileSync, writeFileSync, statSync, mkdirSync, existsSync } from "node:fs";
import { join, extname, relative } from "node:path";

export const STYLES = ["studio", "editorial", "lifestyle", "flatlay", "macro", "flash"];
export const CATS = ["salt", "hair", "book", "film", "event", "app"];
const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const MAX_AGE = 3 * 24 * 3600 * 1000; // Runway asset links are signed; refresh them every few days
const STYLE_COUNT = Number(process.env.REF_STYLE_COUNT) || 1; // style images sent per generation

export function createReferences({ dir }) {
  const root = join(dir, "references");
  const cacheFile = join(root, ".uploaded.json");
  for (const d of [...STYLES.map((s) => `styles/${s}`), ...CATS.map((c) => `products/${c}`), "label", ...STYLES.map((s) => `label/${s}`)]) {
    mkdirSync(join(root, d), { recursive: true });
  }
  const loadCache = () => { try { return JSON.parse(readFileSync(cacheFile, "utf8")); } catch { return {}; } };

  const list = (sub) => {
    const p = join(root, sub);
    if (!existsSync(p)) return [];
    return readdirSync(p).filter((f) => MIME[extname(f).toLowerCase()] && !f.startsWith(".")).sort()
      .map((f) => join(p, f));
  };
  const pools = () => ({
    styles: Object.fromEntries(STYLES.map((s) => [s, list(`styles/${s}`)])),
    products: Object.fromEntries(CATS.map((c) => [c, list(`products/${c}`)])),
    label: list("label"),
    labels: Object.fromEntries(STYLES.map((s) => [s, list(`label/${s}`)]))
  });
  const stamp = (file) => { const s = statSync(file); return `${s.size}-${Math.round(s.mtimeMs)}`; };

  const json = (r) => {
    if (r?.structuredContent) return r.structuredContent;
    for (const item of r?.content || []) { try { return JSON.parse(item.text); } catch {} }
    throw new Error("Unexpected Runway reply: " + JSON.stringify(r).slice(0, 300));
  };

  async function upload(client, file) {
    const bytes = readFileSync(file);
    const filename = file.split(/[\\/]/).pop();
    const mimeType = MIME[extname(file).toLowerCase()];
    const init = json(await client.callTool({ name: "init_upload", arguments: { filename, fileSize: bytes.length, mimeType } }));
    const parts = [];
    for (let i = 0; i < init.uploadUrls.length; i++) {
      const size = init.partSizeBytes || bytes.length;
      const put = await fetch(init.uploadUrls[i], {
        method: "PUT",
        headers: init.uploadHeaders || { "Content-Type": mimeType },
        body: bytes.subarray(i * size, (i + 1) * size)
      });
      if (!put.ok) throw new Error(`Upload of ${filename} failed: ${put.status} ${await put.text()}`);
      parts.push({ partNumber: i + 1, etag: (put.headers.get("etag") || "").replace(/"/g, "") });
    }
    const done = json(await client.callTool({ name: "complete_upload", arguments: { uploadId: init.uploadId, parts, filename, mimeType } }));
    const url = done.assetUrl || done.url;
    if (!url) throw new Error("No asset URL for " + filename + ": " + JSON.stringify(done).slice(0, 300));
    return { url, assetId: done.assetId || null };
  }

  // Upload anything new or changed. Safe to call before every generation: it only checks file dates.
  let syncing = null;
  async function sync(client) {
    if (syncing) return syncing;
    syncing = (async () => {
      const cache = loadCache();
      const p = pools();
      const all = [...Object.values(p.styles).flat(), ...Object.values(p.products).flat(), ...p.label, ...Object.values(p.labels).flat()];
      let n = 0;
      for (const file of all) {
        const key = relative(root, file), s = stamp(file);
        if (cache[key]?.stamp === s && Date.now() - (cache[key].at || 0) < MAX_AGE) continue; // re-upload when the link may have expired
        try {
          cache[key] = { stamp: s, at: Date.now(), ...(await upload(client, file)) };
          writeFileSync(cacheFile, JSON.stringify(cache, null, 2));
          n++;
          console.log(`Uploaded reference ${key}`);
        } catch (e) { console.error(`[references] ${key}:`, e.message || e); }
      }
      if (n) console.log(`${n} reference image(s) uploaded to Runway.`);
      return cache;
    })().finally(() => (syncing = null));
    return syncing;
  }

  const sample = (arr, k) => [...arr].sort(() => Math.random() - 0.5).slice(0, k);

  // Pick references for one generation and the prompt lines that tell the model how to use them.
  async function pick(client, { style, cat }) {
    const cache = await sync(client);
    const p = pools();
    const ref = (file, tag) => {
      const c = cache[relative(root, file)];
      return c ? { url: c.url, tag, ...(c.assetId ? { assetId: c.assetId } : {}) } : null;
    };
    const styleRefs = sample(p.styles[style] || [], STYLE_COUNT).map((f, i) => ref(f, `style${i + 1}`)).filter(Boolean);
    const productRef = sample(p.products[cat] || [], 1).map((f) => ref(f, "product")).filter(Boolean);
    const styleLabels = p.labels[style] || [];
    const labelFile = styleLabels.length ? sample(styleLabels, 1)[0] : (p.label.find((f) => /template/i.test(f)) || p.label[0]);
    const labelRef = labelFile ? [ref(labelFile, "label")].filter(Boolean) : [];

    const lines = [];
    if (styleRefs.length) lines.push(`${styleRefs.map((r) => "@" + r.tag).join(" and ")} ${styleRefs.length > 1 ? "are" : "is"} only a lighting reference: match the quality and direction of light, contrast and color grade. Do not copy ${styleRefs.length > 1 ? "their" : "its"} setting, background, room, props, objects, brands or text; the setting comes from the description above.`);
    if (productRef.length) lines.push("@product is only a loose guide to the product type, material and proportions; design a new, original product, and do not copy its exact shape, brand, logo, graphics, lettering, background or setting.");
    if (labelRef.length) lines.push(["film", "app", "event"].includes(cat)
      ? "Set the brand name in the typeface of @label only. Do not add a label, sticker or tag anywhere."
      : "Design the label like @label: copy its layout, typeface, border and proportions. Replace its large name with the brand name. The label carries the brand name and nothing else: no second line, no numbers, no placeholder text such as 000x, no logos or maker marks.");
    if (lines.length) lines.push("Never reproduce any brand name, logo, maker mark or lettering from any reference image; the only words in the image are the brand name above.");
    // Product first: models treat the first reference as the subject.
    return { referenceImages: [...productRef, ...labelRef, ...styleRefs], promptLines: lines.join(" "), hasLabel: labelRef.length > 0 };
  }

  function summary() {
    const p = pools(), cache = loadCache();
    const row = (files) => files.map((f) => ({ file: relative(root, f), uploaded: cache[relative(root, f)]?.stamp === stamp(f) }));
    return {
      styles: Object.fromEntries(STYLES.map((s) => [s, row(p.styles[s])])),
      products: Object.fromEntries(CATS.map((c) => [c, row(p.products[c])])),
      label: row(p.label),
      labels: Object.fromEntries(STYLES.map((s) => [s, row(p.labels[s])]))
    };
  }

  return { root, sync, pick, summary };
}
