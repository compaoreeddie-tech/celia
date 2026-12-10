/* CELIA : couche Supabase. Elle fournit à l'application les services
   « db », « user », « assets », « sample » (lecture des PDF) et « downloads ». */
(() => {
  const cfg = window.CELIA_CONFIG || {};
  const configured = cfg.supabaseUrl && !/VOTRE/.test(cfg.supabaseUrl + cfg.supabaseKey);
  const sb = configured ? supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey) : null;
  window.SB = sb;
  let profile = null, session = null;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- connexion ---------- */
  const ready = new Promise(resolve => {
    if (!sb) { document.addEventListener('DOMContentLoaded', () => showGate('<p>CELIA n’est pas encore reliée à Supabase : renseignez <code>config.js</code>.</p>', false)); return; }
    const done = async s => {
      session = s;
      const { data } = await sb.from('profiles').select('*').eq('id', s.user.id).maybeSingle();
      profile = data || { id: s.user.id, full_name: s.user.email, is_admin: false };
      hideGate(); addLogout(); resolve();
      if (s.user.user_metadata?.must_change) askNewPassword('Première connexion : choisissez votre propre mot de passe.');
    };
    sb.auth.getSession().then(({ data }) => data.session ? done(data.session) : showLogin());
    sb.auth.onAuthStateChange((ev, s) => {
      if (ev === 'SIGNED_IN' && s && !session) done(s);
      if (ev === 'SIGNED_OUT') location.reload();
      if (ev === 'PASSWORD_RECOVERY') askNewPassword();
    });
  });

  function gateEl() {
    let g = document.getElementById('celia-gate');
    if (!g) {
      g = document.createElement('div'); g.id = 'celia-gate';
      g.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:#f4f8f1;padding:20px;font-family:Inter,system-ui,sans-serif';
      document.body.appendChild(g);
    }
    return g;
  }
  function showGate(inner) {
    const g = gateEl();
    g.innerHTML = `<div style="background:#fff;border:1px solid #d6e4cf;border-radius:14px;padding:28px;max-width:380px;width:100%;box-shadow:0 8px 30px rgba(0,0,0,.08);color:#111">
      <div style="font:700 28px 'Inter Tight',Inter,sans-serif;color:#2E7D32">CELIA</div>
      <div style="color:#555;margin:2px 0 18px">Suivi des expressions de besoin</div>${inner}</div>`;
    return g;
  }
  const field = (name, label, type = 'text', extra = '') =>
    `<label style="display:block;margin:10px 0 4px;font-weight:600;font-size:14px;color:#111">${label}</label>
     <input name="${name}" type="${type}" ${extra} style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #c9d8c2;border-radius:8px;font-size:15px;background:#fff;color:#111">`;
  const btn = (t, attrs = '') => `<button ${attrs} style="width:100%;margin-top:16px;padding:11px;border:0;border-radius:8px;background:#2E7D32;color:#fff;font-weight:700;font-size:15px;cursor:pointer">${t}</button>`;
  const link = (t, a) => `<a href="#" data-a="${a}" style="color:#2E7D32;font-size:14px">${t}</a>`;
  const msg = (t, ok) => `<p style="margin:12px 0 0;font-size:14px;color:${ok ? '#2E7D32' : '#b3261e'}">${esc(t)}</p>`;

  function showLogin(note = '') {
    const g = showGate(`<form id="cg">${field('email', 'Adresse e-mail', 'email', 'required autocomplete="email"')}
      ${field('pw', 'Mot de passe', 'password', 'required autocomplete="current-password"')}${btn('Se connecter')}<div id="cgm">${note}</div></form>
      <p style="margin:14px 0 0;font-size:13px;color:#555">Pas encore de compte, ou mot de passe oublié ? Demandez-le à l’administrateur de CELIA.</p>`);
    g.querySelector('#cg').onsubmit = async e => {
      e.preventDefault(); const f = new FormData(e.target);
      const { error } = await sb.auth.signInWithPassword({ email: f.get('email'), password: f.get('pw') });
      if (error) g.querySelector('#cgm').innerHTML = msg(/confirm/i.test(error.message) ? 'Confirmez d’abord votre adresse avec le lien reçu par e-mail.' : 'E-mail ou mot de passe incorrect.');
    };
    wireLinks(g);
  }
  function showSignup() {
    const g = showGate(`<form id="cg">${field('name', 'Nom et prénom', 'text', 'required')}${field('email', 'Adresse e-mail', 'email', 'required')}
      ${field('pw', 'Mot de passe (8 caractères minimum)', 'password', 'required minlength="8" autocomplete="new-password"')}${btn('Créer mon compte')}<div id="cgm"></div></form>
      <div style="margin-top:14px">${link('J’ai déjà un compte', 'login')}</div>`);
    g.querySelector('#cg').onsubmit = async e => {
      e.preventDefault(); const f = new FormData(e.target);
      const { data, error } = await sb.auth.signUp({ email: f.get('email'), password: f.get('pw'),
        options: { data: { full_name: f.get('name') }, emailRedirectTo: location.origin + location.pathname } });
      if (error) { g.querySelector('#cgm').innerHTML = msg(error.message); return; }
      if (!data.session) showLogin(msg('Compte créé. Ouvrez le lien reçu par e-mail pour l’activer, puis connectez-vous.', true));
    };
    wireLinks(g);
  }
  function showReset() {
    const g = showGate(`<form id="cg">${field('email', 'Adresse e-mail', 'email', 'required')}${btn('Recevoir un lien')}<div id="cgm"></div></form>
      <div style="margin-top:14px">${link('Retour', 'login')}</div>`);
    g.querySelector('#cg').onsubmit = async e => {
      e.preventDefault(); const f = new FormData(e.target);
      const { error } = await sb.auth.resetPasswordForEmail(f.get('email'), { redirectTo: location.origin + location.pathname });
      g.querySelector('#cgm').innerHTML = error ? msg(error.message) : msg('Si ce compte existe, un lien vient d’être envoyé.', true);
    };
    wireLinks(g);
  }
  function askNewPassword(note = '') {
    const g = showGate(`${note ? `<p style="margin:0 0 6px;font-size:14px">${esc(note)}</p>` : ''}<form id="cg">${field('pw', 'Nouveau mot de passe', 'password', 'required minlength="8" autocomplete="new-password"')}${btn('Enregistrer')}<div id="cgm"></div></form>`);
    g.querySelector('#cg').onsubmit = async e => {
      e.preventDefault(); const f = new FormData(e.target);
      const { error } = await sb.auth.updateUser({ password: f.get('pw'), data: { must_change: false } });
      if (error) g.querySelector('#cgm').innerHTML = msg(error.message); else hideGate();
    };
  }
  function wireLinks(g) {
    g.querySelectorAll('[data-a]').forEach(a => a.onclick = e => {
      e.preventDefault(); ({ signup: showSignup, reset: showReset, login: () => showLogin() })[a.dataset.a]();
    });
  }
  function hideGate() { document.getElementById('celia-gate')?.remove(); }
  function addLogout() {
    const go = () => {
      if (document.getElementById('celia-out')) return;
      const b = document.createElement('button'); b.id = 'celia-out'; b.textContent = 'Se déconnecter';
      b.title = profile?.full_name || '';
      b.style.cssText = 'position:fixed;bottom:12px;left:12px;z-index:50;padding:6px 12px;border-radius:8px;border:1px solid #c9d8c2;background:#fff;color:#111;font-size:13px;cursor:pointer';
      b.onclick = () => sb.auth.signOut();
      document.body.appendChild(b);
    };
    document.body ? go() : document.addEventListener('DOMContentLoaded', go);
  }

  /* ---------- base de données ---------- */
  const listeners = {}; let channel = null;
  function listen(coll, fn) {
    (listeners[coll] ||= new Set()).add(fn);
    if (!channel) {
      const timers = {};
      channel = sb.channel('celia-docs').on('postgres_changes', { event: '*', schema: 'public', table: 'docs' }, p => {
        const c = p.new?.coll || p.old?.coll; if (!c) { Object.keys(listeners).forEach(k => fire(k)); return; }
        fire(c);
        function fire(k) { clearTimeout(timers[k]); timers[k] = setTimeout(() => listeners[k]?.forEach(f => f()), 250); }
      }).subscribe();
      // Rattrapage si la connexion temps réel a coupé (réseau faible)
      document.addEventListener('visibilitychange', () => { if (!document.hidden) Object.values(listeners).forEach(s => s.forEach(f => f())); });
      setInterval(() => Object.values(listeners).forEach(s => s.forEach(f => f())), 60000);
    }
    return () => listeners[coll].delete(fn);
  }
  const split = p => { const i = p.indexOf('/'); return [p.slice(0, i), p.slice(i + 1)]; };
  const snap = (id, row) => ({ id, exists: !!row, data: () => row ? row.data : undefined });
  function doc(path) {
    const [coll, id] = split(path);
    const ref = {
      async get() {
        const { data, error } = await sb.from('docs').select('data').eq('coll', coll).eq('id', id).maybeSingle();
        if (error) throw error; return snap(id, data);
      },
      async set(v) {
        if (coll === 'config' && id === 'counters') { // remise à zéro des compteurs
          const { error } = await sb.rpc('reset_counters'); if (error) throw error; return;
        }
        const { error } = await sb.from('docs').upsert({ coll, id, data: v, updated_at: new Date().toISOString() });
        if (error) throw error;
      },
      async delete() { const { error } = await sb.from('docs').delete().eq('coll', coll).eq('id', id); if (error) throw error; },
      onSnapshot(cb, err) {
        const load = () => ref.get().then(cb, e => err && err(e)); load(); return listen(coll, load);
      },
    };
    return ref;
  }
  function collection(coll) {
    return {
      async get() {
        const rows = [];
        for (let from = 0; ; from += 1000) {
          const { data, error } = await sb.from('docs').select('id,data').eq('coll', coll).range(from, from + 999);
          if (error) throw error; rows.push(...data); if (data.length < 1000) break;
        }
        return { docs: rows.map(r => snap(r.id, r)) };
      },
      onSnapshot(cb, err) {
        const c = this; const load = () => c.get().then(cb, e => err && err(e)); load(); return listen(coll, load);
      },
    };
  }
  window.CELIA_bump = async (key, count) => {
    const { data, error } = await sb.rpc('bump_counter', { k: key, n: count });
    if (error) throw error; return Number(data);
  };

  window.CELIA_counters = async () => {
    const { data, error } = await sb.rpc('lire_compteurs');
    if (error) throw error; return data || {};
  };

  /* ---------- utilisateur ---------- */
  const user = {
    id: async () => session.user.id,
    isOwner: async () => !!profile?.is_admin,
    me: async () => ({ name: profile?.full_name || session.user.email }),
    async profiles(ids) {
      const { data } = await sb.from('profiles').select('id,full_name,email').in('id', ids.filter(i => /^[0-9a-f-]{36}$/i.test(i)));
      return Object.fromEntries((data || []).map(p => [p.id, { name: p.full_name || p.email, email: p.email || '' }]));
    },
  };

  /* ---------- pièces jointes (PDF) ---------- */
  const assets = {
    async upload(file) {
      const safe = String(file.name || 'document.pdf').normalize('NFD').replace(/[^\w.-]+/g, '_').slice(-80);
      const path = `${session.user.id}/${Date.now()}-${safe}`;
      const { error } = await sb.storage.from('pdfs').upload(path, file, { contentType: file.type || 'application/pdf' });
      if (error) throw error; return { id: path };
    },
  };
  document.addEventListener('click', async e => {
    const a = e.target.closest?.('a[href^="/_blob/"]'); if (!a || !sb) return;
    e.preventDefault(); const w = window.open('about:blank', '_blank');
    const { data, error } = await sb.storage.from('pdfs').createSignedUrl(decodeURIComponent(a.getAttribute('href').slice(7)), 600);
    if (error || !data) { w?.close(); alert('Document introuvable'); return; }
    if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
  }, true);

  /* ---------- lecture des PDF (Gemini, via Supabase) ---------- */
  const toB64 = b => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = ko; r.readAsDataURL(b); });
  const sample = {
    limits: async () => ({ images: { maxCount: 8 } }),
    async json(prompt, opts = {}) {
      const images = [];
      for (const b of opts.images || []) images.push({ mime: b.type || 'image/jpeg', data: await toB64(b) });
      const { data, error } = await sb.functions.invoke('lire-pdf', { body: { prompt, images } });
      if (error) {
        let m = error.message; try { const j = await error.context?.json?.(); if (j?.error) m = j.error; } catch (_) {}
        const err = new Error(m); if (/quota/i.test(m)) err.code = 'rate_limited'; throw err;
      }
      if (data?.error) throw new Error(data.error);
      return data;
    },
  };

  /* ---------- téléchargements ---------- */
  const downloads = {
    async save({ filename, data }) {
      const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
      const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 2000);
    },
  };

  const services = { db: { doc, collection }, user, assets, sample, downloads };
  window.claude = { use: async name => { if (!sb) return null; await ready; return services[name] || null; } };
})();
