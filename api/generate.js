// Vercel function: POST /api/generate → starts a Runway text-to-image task, returns { id }
// Needs the env var RUNWAYML_API_SECRET (set it in Vercel project settings, never in the page).

const CAT = {
  salt:  "a jar of artisanal sea salt",
  hair:  "a bottle of shampoo from a haircare line",
  book:  "a hardcover book from a speciality publisher",
  film:  "a sleek TV screen showing an abstract 3D motion graphic, for an indie motion graphics streaming service",
  event: "a printed event poster hanging on a wall",
  app:   "a smartphone showing a calm health and wellness app screen"
};
// Where the brand name appears in the image, per category.
const NAME_ON = {
  salt:  (n) => `The jar has a printed label that reads "${n}" in clean, simple typography`,
  hair:  (n) => `The bottle has a printed label that reads "${n}" in clean, simple typography`,
  book:  (n) => `The book cover shows the title "${n}" in clean, simple typography`,
  film:  (n) => `The screen shows the wordmark "${n}" in clean, simple typography`,
  event: (n) => `The poster headline reads "${n}" in clean, simple typography`,
  app:   (n) => `The app screen header reads "${n}" in clean, simple typography`
};
const STYLE = {
  studio:    "Studio product photography, seamless backdrop, soft diffused light",
  editorial: "Editorial product photography, dark moody background, dramatic hard light, deep shadows",
  lifestyle: "Lifestyle photography, on a wooden table in a sunlit room, natural light",
  flatlay:   "Flat lay photography shot from directly above, styled props arranged around it",
  macro:     "Macro close-up photography, shallow depth of field, focus on texture and detail",
  flash:     "35mm film photo with direct on-camera flash, visible film grain, candid"
};
const BLOCK = /\b(fuck|shit|bitch|cunt|nigg|fag|porn|nude|naked|sex|kill|gun|blood|nazi)\w*/i;
const clean = (v) => String(v ?? "").replace(/[^\p{L}\p{N} '\-]/gu, "").trim().slice(0, 40);

// Shared with the local server (server.js), which can send the same prompt through Runway MCP.
export function readBrand(b) {
  const cat = CAT[b?.cat] ? b.cat : "salt";
  const style = STYLE[b?.style] ? b.style : "studio";
  const feel = clean(b?.feel), color = clean(b?.color), verb = clean(b?.verb);
  const name = clean(b?.name).slice(0, 24);
  const blocked = [name, feel, color, verb].some((w) => BLOCK.test(w));
  return { cat, style, name, feel, color, verb, blocked };
}
export function buildPrompt({ cat, style, name, feel, color, verb }) {
  const label = name
    ? `${NAME_ON[cat](name)}, spelled exactly as written. No other words, letters, or logos anywhere.`
    : "No text, no letters, no logos.";
  return `${STYLE[style]}. ${CAT[cat]}, ${color} color palette, evoking the feeling of ${feel}, ` +
    `made to help people ${verb}. ${label}`;
}

export async function POST(req) {
  const key = process.env.RUNWAYML_API_SECRET || process.env.Allyssas_Booth;
  if (!key) return Response.json({ error: "RUNWAYML_API_SECRET is not set" }, { status: 500 });

  let b;
  try { b = await req.json(); } catch { return Response.json({ error: "Bad request" }, { status: 400 }); }
  const brand = readBrand(b);
  if (brand.blocked) return Response.json({ error: "blocked" }, { status: 422 });
  const promptText = buildPrompt(brand);

  const r = await fetch("https://api.dev.runwayml.com/v1/text_to_image", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "X-Runway-Version": "2024-11-06",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: process.env.RUNWAY_MODEL || "gen4_image",
      ratio: process.env.RUNWAY_RATIO || "1080:1080",
      promptText
    })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) return Response.json({ error: j }, { status: 502 });
  return Response.json({ id: j.id });
}
