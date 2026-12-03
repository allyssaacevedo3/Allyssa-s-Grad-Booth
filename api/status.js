// Vercel function: GET /api/status?id=... → { status, url } once Runway finishes the task
export async function GET(req) {
  const key = process.env.RUNWAYML_API_SECRET || process.env.Allyssas_Booth;
  const id = new URL(req.url).searchParams.get("id") || "";
  if (!key || !/^[\w-]{8,64}$/.test(id)) return Response.json({ error: "bad request" }, { status: 400 });
  const r = await fetch(`https://api.dev.runwayml.com/v1/tasks/${id}`, {
    headers: { Authorization: `Bearer ${key}`, "X-Runway-Version": "2024-11-06" }
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return Response.json({ error: j }, { status: 502 });
  return Response.json({ status: j.status, url: Array.isArray(j.output) ? j.output[0] : null, failure: j.failure || null });
}
