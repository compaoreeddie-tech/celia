// CELIA : lecture automatique des PDF avec Gemini.
// La clé reste côté serveur : secret GEMINI_API_KEY (et GEMINI_MODEL, facultatif).
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée" }, 405);
  // Seuls les utilisateurs connectés à CELIA peuvent lire un PDF.
  const who = await fetch(Deno.env.get("SUPABASE_URL") + "/auth/v1/user", {
    headers: { Authorization: req.headers.get("Authorization") || "", apikey: Deno.env.get("SUPABASE_ANON_KEY") || "" },
  });
  if (!who.ok) return json({ error: "Connexion requise" }, 401);
  const key = Deno.env.get("GEMINI_API_KEY") || Deno.env.get("Gemini_Api");
  if (!key) return json({ error: "Clé Gemini absente : ajoutez le secret GEMINI_API_KEY dans Supabase." }, 500);
  const model = Deno.env.get("GEMINI_MODEL") || "gemini-flash-latest";

  let body: { prompt?: string; images?: { mime: string; data: string }[] };
  try { body = await req.json(); } catch { return json({ error: "Requête illisible" }, 400); }
  const prompt = String(body.prompt || "").slice(0, 120000);
  const images = (body.images || []).slice(0, 10);
  if (!prompt) return json({ error: "Consigne manquante" }, 400);

  const parts: unknown[] = [{ text: prompt }];
  for (const im of images) parts.push({ inline_data: { mime_type: im.mime || "image/jpeg", data: im.data } });

  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { responseMimeType: "application/json", temperature: 0 },
      }),
    },
  );
  const out = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = out?.error?.message || `Erreur Gemini ${r.status}`;
    return json({ error: r.status === 429 ? "Quota Gemini atteint, réessayez plus tard." : msg }, r.status === 429 ? 429 : 502);
  }
  const text = (out?.candidates?.[0]?.content?.parts || []).map((p: { text?: string }) => p.text || "").join("");
  try {
    return json(JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, "")));
  } catch {
    return json({ error: "Réponse de Gemini illisible", raw: text.slice(0, 500) }, 502);
  }
});
