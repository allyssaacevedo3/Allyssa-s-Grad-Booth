// Vercel function: POST /api/generate → starts a Runway text-to-image task, returns { id }
// Needs the env var RUNWAYML_API_SECRET (set it in Vercel project settings, never in the page).

const CAT = {
  salt:  "a jar of artisanal sea salt",
  hair:  "a bottle of shampoo from a haircare line",
  book:  "a hardcover book from a speciality publisher",
  film:  "a sleek TV screen showing a frame of a motion graphic, for an indie motion graphics streaming service",
  event: "a printed event poster hanging on a wall",
  app:   "a smartphone showing a health and wellness app screen"
};
// The part of the product's own design that carries the brand's world, per category.
const DESIGN = {
  salt:  "the jar's shape, lid, glass tint, texture and label artwork",
  hair:  "the bottle's shape, cap, finish, texture and label artwork",
  book:  "the cover art, illustration, pattern, material and binding",
  film:  "the forms, textures and motion of the on-screen graphic",
  event: "the poster's illustration, graphics, texture and layout",
  app:   "the app's illustrations, icons, background graphics, shapes and layout"
};
// Where the brand name appears in the image, per category.
const NAME_ON = {
  salt:  (n) => `The jar has a printed label that reads "${n}" in clean, simple typography`,
  hair:  (n) => `The bottle has a printed label that reads "${n}" in clean, simple typography`,
  book:  (n) => `The book cover shows the title "${n}" in clean, simple typography`,
  film:  (n) => `The screen shows the wordmark "${n}" in clean, simple typography`,
  event: (n) => `The poster headline reads "${n}" in clean, simple typography`,
  app:   (n) => `The app screen header reads "${n}" in clean, simple typography; the rest of the interface uses icons and shapes only, with no labels or words`
};
// Photography only: light, camera and finish. The setting comes from the visitor's words.
const STYLE = {
  studio:    "Clean studio-style lighting: soft diffused key light, gentle shadows, product sharp. Signature angle: straight on at product height, centered",
  editorial: "Editorial lighting: one hard light source, deep shadows, high contrast, moody. Signature angle: low three-quarter view looking slightly up, product off-center",
  lifestyle: "Natural available light, candid lifestyle framing, shallow depth of field. Signature angle: slightly above at about 30 degrees, as if glimpsed in passing",
  flatlay:   "Even light, props arranged around the product. Signature angle: directly overhead, flat lay",
  macro:     "Macro close-up, very shallow depth of field, surface texture in sharp focus. Signature angle: close and at a slight diagonal, but the whole product still fits in the frame",
  flash:     "Direct on-camera flash, hard shadow behind the subject, 35mm film grain, candid. Signature angle: slightly high with a casual tilt"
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
export function buildPrompt({ cat, style, name, feel, color, verb, cues }) {
  const label = name
    ? `${NAME_ON[cat](name)}, spelled exactly as written. The brand name appears only once in the image. No other words, letters, or logos anywhere.`
    : "No text, no letters, no logos.";
  return `A product photograph of ${CAT[cat]}, art directed for a small independent brand's campaign. ` +
    `The world of the brand: ${feel}. Suggest that world through the setting and two or three specific, unexpected, ` +
    `lived-in details, not a pile of obvious props; leave negative space and keep the product the clear hero. ` +
    (cues ? `Visual cues for that world: ${cues}. ` : "") +
    `The product's own design carries that world too, not just the scene: ${DESIGN[cat]} subtly borrow one or two motifs, ` +
    `textures, shapes or patterns from it, so the product could only belong to this brand, while staying refined and believable. ` +
    `${color} is the product's color${["film", "app"].includes(cat) ? ` (the on-screen graphic is mainly ${color})` : ""} and one accent in the scene, not a tint over everything. ` +
    `The product is physically grounded, resting naturally on a real surface, never floating. ` +
    `Framing: the entire product is in frame, top to bottom and side to side, with clear space between it and every edge; never crop off any part of the product (cap, lid, corners, spine or screen edges). ` +
    `The brand exists to help people ${verb}. ${label} Photography: ${STYLE[style]}. ` +
    `Shot like a real photograph by a brand photographer: considered off-center composition, real wear and imperfections, ` +
    `no stock-photo or 3D-render look.`;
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
