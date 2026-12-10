// CELIA : création de comptes par l'administrateur.
// Utilise la clé de service fournie automatiquement à la fonction (jamais au navigateur).
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const ROLES = ["admin", "gestion", "compta", "daf", "demandeur", "technique"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée" }, 405);
  const base = Deno.env.get("SUPABASE_URL") || "";
  const anon = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const srv = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

  // 1. Seul un administrateur connecté peut créer un compte
  const chk = await fetch(base + "/rest/v1/rpc/is_admin", {
    method: "POST",
    headers: { apikey: anon, Authorization: req.headers.get("Authorization") || "", "Content-Type": "application/json" },
    body: "{}",
  });
  if (!chk.ok || (await chk.json().catch(() => false)) !== true) return json({ error: "Réservé à l'administrateur" }, 403);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: "Requête illisible" }, 400); }
  const H = { apikey: srv, Authorization: "Bearer " + srv, "Content-Type": "application/json" };

  // Mot de passe oublié : l'administrateur donne un nouveau mot de passe provisoire
  if (b.action === "reset") {
    const uid = String(b.userId || "");
    const npw = String(b.password || "");
    if (!/^[0-9a-f-]{36}$/i.test(uid) || npw.length < 8) return json({ error: "Personne ou mot de passe invalide." }, 400);
    const rr = await fetch(base + "/auth/v1/admin/users/" + uid, {
      method: "PUT",
      headers: H,
      body: JSON.stringify({ password: npw, user_metadata: { must_change: true } }),
    });
    if (!rr.ok) return json({ error: "Réinitialisation impossible." }, 400);
    return json({ ok: true });
  }
  if (b.action !== "create") return json({ error: "Action inconnue" }, 400);
  const email = String(b.email || "").trim().toLowerCase();
  const name = String(b.full_name || "").trim().slice(0, 120);
  const pw = String(b.password || "");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !name || pw.length < 8)
    return json({ error: "Indiquez un nom, une adresse e-mail valide et un mot de passe de 8 caractères minimum." }, 400);
  const roles = (Array.isArray(b.roles) ? b.roles : []).map(String).filter((r) => ROLES.includes(r));

  // 2. Compte créé déjà confirmé ; changement de mot de passe demandé à la première connexion
  const cr = await fetch(base + "/auth/v1/admin/users", {
    method: "POST",
    headers: H,
    body: JSON.stringify({ email, password: pw, email_confirm: true, user_metadata: { full_name: name, must_change: true } }),
  });
  const u = await cr.json().catch(() => ({}));
  if (!cr.ok) {
    const txt = JSON.stringify(u);
    return json({ error: /already|exists|registered/i.test(txt) ? "Un compte existe déjà avec cette adresse." : (u.msg || u.message || "Création impossible") }, 400);
  }
  const id = u.id as string;

  // 3. Rôles et service enregistrés dans les paramètres ; la personne apparaît dans la liste
  const sr = await fetch(base + "/rest/v1/docs?coll=eq.config&id=eq.settings&select=data", { headers: H });
  const rows = await sr.json().catch(() => []);
  const data = (rows?.[0]?.data || {}) as Record<string, unknown>;
  data.users = { ...((data.users as object) || {}), [id]: { roles, serviceId: String(b.serviceId || ""), absentUntil: "", delegate: "" } };
  const now = new Date().toISOString();
  const up = await fetch(base + "/rest/v1/docs", {
    method: "POST",
    headers: { ...H, Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify([
      { coll: "config", id: "settings", data, updated_at: now },
      { coll: "people", id, data: { since: Date.now() }, updated_at: now },
    ]),
  });
  if (!up.ok) return json({ ok: true, id, warning: "Compte créé, mais les rôles n'ont pas pu être enregistrés : attribuez-les dans Paramètres." });
  return json({ ok: true, id });
});
