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
      let data = null;
      if (navigator.onLine) data = (await sb.from('profiles').select('*').eq('id', s.user.id).maybeSingle().then(r => r, () => ({}))).data;
      if (data) lsSet('profile', data); else data = lsGet('profile', null);
      profile = data || { id: s.user.id, full_name: s.user.email, is_admin: false };
      if (profile.is_vendor) { location.replace('https://compaoreeddie-tech.github.io/celia-saas/'); return; }
      hideGate(); addLogout(); resolve(); status(); setTimeout(flush, 1500);
      if (s.user.user_metadata?.must_change) askNewPassword('Première connexion : choisissez votre propre mot de passe.');
    };
    const stored = () => { try { const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x)); const v = k && JSON.parse(localStorage.getItem(k)); return v?.user ? v : null; } catch (_) { return null; } };
    sb.auth.getSession().then(({ data }) => data.session ? done(data.session) : (!navigator.onLine && stored()) ? done(stored()) : showLogin(),
      () => (!navigator.onLine && stored()) ? done(stored()) : showLogin());
    sb.auth.onAuthStateChange((ev, s) => {
      if (ev === 'SIGNED_IN' && s && !session) done(s);
      if (ev === 'SIGNED_OUT') { purgeCache(); location.reload(); }
      if (ev === 'PASSWORD_RECOVERY') askNewPassword();
    });
  });

  /* À la déconnexion : on efface de l'appareil les copies de données (expressions, noms…). Les envois en attente (file, fichiers, correspondances de codes) sont gardés pour partir à la prochaine connexion. */
  function purgeCache() {
    try { const pre = 'celia:' + (session?.user?.id || 'x') + ':'; Object.keys(localStorage).filter(k => k.startsWith(pre) && !/:(out|files|map)$/.test(k)).forEach(k => localStorage.removeItem(k)); } catch (_) {}
  }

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
  /* La déconnexion se trouve dans l'en-tête de l'application (en haut à droite, sous le nom). */
  window.CELIA_logout = () => {
    const n = outbox().length + fileQueue().length;
    if (n && !confirm(n + ' envoi(s) attendent encore le réseau. Ils partiront à votre prochaine connexion sur cet appareil. Se déconnecter quand même ?')) return;
    sb.auth.signOut();
  };
  function addLogout() { document.getElementById('celia-out')?.remove(); }

  /* ---------- base de données, avec mode hors connexion ----------
     Lecture : copie locale (localStorage) quand le réseau manque.
     Écriture : file d'attente locale, envoyée dans l'ordre au retour du réseau. */
  const listeners = {}; let channel = null;
  const offErr = () => Object.assign(new Error('Pas de connexion Internet'), { offline: true });
  const isNet = e => !navigator.onLine || /failed to fetch|networkerror|network request|load failed|fetch failed|timeout|ERR_|aborted/i.test(String(e?.message || e || ''));
  const K = () => 'celia:' + (session?.user?.id || 'x') + ':';
  const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(K() + k)) ?? d; } catch (_) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(K() + k, JSON.stringify(v)); } catch (_) {} };
  const cacheOf = coll => lsGet('c:' + coll, {});
  const outbox = () => lsGet('out', []);
  const setOutbox = o => { lsSet('out', o); status(); };
  function overlay(coll, map) {
    const m = { ...map };
    for (const it of outbox()) if (it.coll === coll) { if (it.k === 'del') delete m[it.id]; else m[it.id] = { data: it.data, u: m[it.id]?.u }; }
    return m;
  }
  function fireColl(coll) { listeners[coll]?.forEach(f => f()); }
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
  function enqueue(it) {
    const c = cacheOf(it.coll); it.base = c[it.id]?.u || null; it.t = Date.now();
    setOutbox([...outbox(), it]);
    queueMicrotask(() => fireColl(it.coll));
    setTimeout(flush, 300);
  }
  function doc(path) {
    const [coll, id] = split(path);
    const ref = {
      async get() {
        if (navigator.onLine) {
          const { data, error } = await sb.from('docs').select('data,updated_at').eq('coll', coll).eq('id', id).maybeSingle();
          if (!error) {
            const c = cacheOf(coll); if (data) c[id] = { data: data.data, u: data.updated_at }; else delete c[id]; lsSet('c:' + coll, c);
            return snap(id, overlay(coll, data ? { [id]: { data: data.data } } : {})[id]);
          }
          if (!isNet(error)) throw error;
        }
        return snap(id, overlay(coll, cacheOf(coll))[id]);
      },
      async set(v) {
        if (coll === 'config' && id === 'counters') { // remise à zéro des compteurs
          if (!navigator.onLine) throw new Error('La remise à zéro demande une connexion Internet.');
          const { error } = await sb.rpc('reset_counters'); if (error) throw error; return;
        }
        if (!navigator.onLine || outbox().length) { enqueue({ k: 'set', coll, id, data: v }); return; }
        const u = new Date().toISOString();
        const { error } = await sb.from('docs').upsert({ coll, id, data: v, updated_at: u });
        if (error) { if (isNet(error)) { enqueue({ k: 'set', coll, id, data: v }); return; } throw error; }
        const c = cacheOf(coll); c[id] = { data: v, u }; lsSet('c:' + coll, c);
      },
      async delete() {
        if (!navigator.onLine || outbox().length) { enqueue({ k: 'del', coll, id }); return; }
        const { error } = await sb.from('docs').delete().eq('coll', coll).eq('id', id);
        if (error) { if (isNet(error)) { enqueue({ k: 'del', coll, id }); return; } throw error; }
        const c = cacheOf(coll); delete c[id]; lsSet('c:' + coll, c);
      },
      onSnapshot(cb, err) {
        const load = () => ref.get().then(cb, e => err && err(e)); load(); return listen(coll, load);
      },
    };
    return ref;
  }
  function collection(coll) {
    return {
      async get() {
        if (navigator.onLine) {
          try {
            const rows = [];
            for (let from = 0; ; from += 1000) {
              const { data, error } = await sb.from('docs').select('id,data,updated_at').eq('coll', coll).range(from, from + 999);
              if (error) throw error; rows.push(...data); if (data.length < 1000) break;
            }
            const c = Object.fromEntries(rows.map(r => [r.id, { data: r.data, u: r.updated_at }])); lsSet('c:' + coll, c);
            const m = overlay(coll, c); return { docs: Object.keys(m).map(i => snap(i, m[i])) };
          } catch (e) { if (!isNet(e)) throw e; }
        }
        const m = overlay(coll, cacheOf(coll)); return { docs: Object.keys(m).map(i => snap(i, m[i])) };
      },
      onSnapshot(cb, err) {
        const c = this; const load = () => c.get().then(cb, e => err && err(e)); load(); return listen(coll, load);
      },
    };
  }
  async function rpcBump(key, count) {
    if (!navigator.onLine) throw offErr();
    const { data, error } = await sb.rpc('bump_counter', { k: key, n: count });
    if (error) { if (isNet(error)) throw offErr(); throw error; }
    return Number(data);
  }
  window.CELIA_bump = rpcBump;
  /* Code équipement déjà porté par un autre appareil ? (copie locale, puis serveur) */
  async function codeTaken(code, exceptId) {
    if (!code) return false;
    const loc = overlay('expressions', cacheOf('expressions'));
    if (Object.entries(loc).some(([id, r]) => id !== exceptId && r?.data?.code === code)) return true;
    if (!navigator.onLine) return false;
    const { data, error } = await sb.from('docs').select('id').eq('coll', 'expressions').eq('data->>code', code).neq('id', exceptId || '').limit(1);
    if (error) { if (isNet(error)) return false; throw error; }
    return !!(data && data.length);
  }
  window.CELIA_codeTaken = codeTaken;
  window.CELIA_counters = async () => {
    const { data, error } = await sb.rpc('lire_compteurs');
    if (error) throw error; return data || {};
  };

  /* Pièces jointes en attente : gardées dans le navigateur (IndexedDB) */
  const idb = () => new Promise((ok, ko) => { const r = indexedDB.open('celia-fichiers', 1); r.onupgradeneeded = () => r.result.createObjectStore('f'); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
  async function idbDo(mode, fn) { const d = await idb(); return new Promise((ok, ko) => { const t = d.transaction('f', mode); const r = fn(t.objectStore('f')); t.oncomplete = () => ok(r?.result); t.onerror = () => ko(t.error); }); }
  const fileQueue = () => lsGet('files', []);

  /* Envoi de la file d'attente */
  let flushing = false;
  async function flush() {
    if (flushing || !sb || !session || !navigator.onLine) return;
    flushing = true; status();
    let sent = 0; const refused = [];
    try {
      for (const f of fileQueue()) {
        const blob = await idbDo('readonly', s => s.get(f.path));
        if (blob) {
          const { error } = await sb.storage.from('pdfs').upload(f.path, blob, { contentType: f.type || 'application/pdf', upsert: true });
          if (error) { if (isNet(error)) return; refused.push('pièce jointe ' + f.name); }
          await idbDo('readwrite', s => s.delete(f.path));
        }
        lsSet('files', fileQueue().filter(x => x.path !== f.path)); sent++;
      }
      while (outbox().length) {
        const it = outbox()[0];
        const map = lsGet('map', {});
        const swap = d => { let j = JSON.stringify(d); for (const [a, b] of Object.entries(map)) j = j.split(a).join(b); return JSON.parse(j); };
        if (it.k === 'set') {
          let data = it.data;
          for (const p of data.pend || []) {
            for (let i = 0; !map[p.tok] && i < 50; i++) { // un code équipement n'est jamais donné deux fois
              const n = (await rpcBump(p.key, 1)) + 1, c = p.pre + String(n).padStart(p.digits, '0') + p.suf;
              if (!String(p.key).startsWith('eq:') || !(await codeTaken(c, it.id))) { map[p.tok] = c; lsSet('map', map); }
            }
            if (!map[p.tok]) throw new Error('aucun code équipement libre trouvé');
          }
          data = swap(data); delete data.pend;
          if (it.base && it.coll === 'expressions') { // quelqu'un d'autre a-t-il modifié la fiche entre-temps ?
            const { data: cur, error } = await sb.from('docs').select('updated_at').eq('coll', it.coll).eq('id', it.id).maybeSingle();
            if (error) { if (isNet(error)) return; throw error; }
            if (cur && Date.parse(cur.updated_at) !== Date.parse(it.base)) {
              refused.push('expression ' + (data.num || '') + ' (modifiée par un collègue entre-temps : votre changement n’a pas été appliqué)');
              setOutbox(outbox().slice(1)); continue;
            }
          }
          const u = new Date().toISOString();
          const { error } = await sb.from('docs').upsert({ coll: it.coll, id: it.id, data, updated_at: u });
          if (error) { if (isNet(error)) return; refused.push(it.coll + ' ' + (data.num || it.id) + ' : ' + (error.code === '23505' ? 'le code ' + (data.code || '') + ' est déjà porté par un autre appareil' : error.message)); }
          else { const c = cacheOf(it.coll); c[it.id] = { data, u }; lsSet('c:' + it.coll, c); }
          setOutbox(outbox().slice(1).map(x => x.coll === it.coll && x.id === it.id ? { ...x, base: error ? x.base : u } : x));
        } else {
          const { error } = await sb.from('docs').delete().eq('coll', it.coll).eq('id', it.id);
          if (error) { if (isNet(error)) return; refused.push('suppression ' + it.id); }
          setOutbox(outbox().slice(1));
        }
        sent++;
      }
    } catch (e) { if (!isNet(e)) refused.push(String(e?.message || e)); }
    finally {
      flushing = false; status();
      if (sent || refused.length) {
        Object.keys(listeners).forEach(fireColl);
        note(refused.length ? 'Envoi terminé, sauf : ' + refused.join(' ; ') : 'Connexion rétablie : ' + sent + ' envoi' + (sent > 1 ? 's' : '') + ' en attente parti' + (sent > 1 ? 's' : '') + '.', !refused.length);
      }
    }
  }
  addEventListener('online', () => { status(); setTimeout(flush, 1000); Object.keys(listeners).forEach(fireColl); });
  addEventListener('offline', status);
  setInterval(flush, 30000);

  /* Bandeau d'état */
  function status() {
    if (!document.body || !session) return;
    let b = document.getElementById('celia-net');
    const n = outbox().length + fileQueue().length, off = !navigator.onLine;
    if (!off && !n) { b?.remove(); return; }
    if (!b) { b = document.createElement('div'); b.id = 'celia-net'; b.setAttribute('role', 'status'); document.body.appendChild(b); }
    b.style.cssText = `position:fixed;bottom:12px;right:12px;z-index:60;max-width:calc(100vw - 170px);padding:8px 12px;border-radius:10px;font:600 13px/1.35 Inter,system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.15);background:${off ? '#fff3cd' : '#e8f5e9'};color:${off ? '#7a4b00' : '#1b5e20'};border:1px solid ${off ? '#f0c36d' : '#a5d6a7'}`;
    b.textContent = off ? 'Hors connexion' + (n ? ' : ' + n + ' envoi' + (n > 1 ? 's' : '') + ' en attente, ' + (n > 1 ? 'ils partiront' : 'il partira') + ' au retour du réseau' : ' : vos saisies seront envoyées au retour du réseau')
      : (flushing ? 'Envoi en cours… (' + n + ')' : n + ' envoi' + (n > 1 ? 's' : '') + ' en attente');
  }
  function note(t, ok) {
    const d = document.createElement('div'); d.textContent = t; d.setAttribute('role', 'status');
    d.style.cssText = `position:fixed;left:50%;bottom:60px;transform:translateX(-50%);z-index:61;max-width:min(520px,92vw);padding:10px 14px;border-radius:10px;font:600 14px/1.4 Inter,system-ui,sans-serif;background:${ok ? '#1b5e20' : '#7a1f12'};color:#fff;box-shadow:0 6px 20px rgba(0,0,0,.2)`;
    document.body.appendChild(d); setTimeout(() => d.remove(), ok ? 5000 : 12000);
  }

  /* ---------- utilisateur ---------- */
  const user = {
    id: async () => session.user.id,
    isOwner: async () => !!profile?.is_admin,
    me: async () => ({ name: profile?.full_name || session.user.email }),
    async profiles(ids) {
      const known = lsGet('names', {});
      let data = null;
      if (navigator.onLine) { const r = await sb.from('profiles').select('id,full_name,email').in('id', ids.filter(i => /^[0-9a-f-]{36}$/i.test(i))); data = r.data; }
      if (data) { for (const p of data) known[p.id] = { name: p.full_name || p.email, email: p.email || '' }; lsSet('names', known); }
      return Object.fromEntries(ids.filter(i => known[i]).map(i => [i, known[i]]));
    },
  };

  /* ---------- pièces jointes (PDF) ---------- */
  const assets = {
    async upload(file) {
      const safe = String(file.name || 'document.pdf').normalize('NFD').replace(/[^\w.-]+/g, '_').slice(-80);
      const path = `${session.user.id}/${Date.now()}-${safe}`;
      if (navigator.onLine) {
        const { error } = await sb.storage.from('pdfs').upload(path, file, { contentType: file.type || 'application/pdf' });
        if (!error) return { id: path };
        if (!isNet(error)) throw error;
      }
      await idbDo('readwrite', s => s.put(file, path));
      lsSet('files', [...fileQueue(), { path, name: file.name || 'document.pdf', type: file.type }]); status();
      return { id: path };
    },
  };
  document.addEventListener('click', async e => {
    const a = e.target.closest?.('a[href^="/_blob/"]'); if (!a || !sb) return;
    e.preventDefault(); const w = window.open('about:blank', '_blank');
    const path = decodeURIComponent(a.getAttribute('href').slice(7));
    const local = await idbDo('readonly', s => s.get(path)).catch(() => null);
    if (local) { const u = URL.createObjectURL(local); if (w) w.location = u; else location.href = u; return; }
    const { data, error } = await sb.storage.from('pdfs').createSignedUrl(path, 600);
    if (error || !data) { w?.close(); alert(navigator.onLine ? 'Document introuvable' : 'Pas de connexion : le document s’ouvrira au retour du réseau.'); return; }
    if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
  }, true);

  /* ---------- lecture des PDF (Gemini, via Supabase) ---------- */
  const toB64 = b => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = ko; r.readAsDataURL(b); });
  const sample = {
    limits: async () => ({ images: { maxCount: 8 } }),
    async json(prompt, opts = {}) {
      if (!navigator.onLine) throw new Error('Pas de connexion : la lecture automatique des PDF demande Internet. Saisissez l’expression à la main, elle partira au retour du réseau.');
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

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

  const services = { db: { doc, collection }, user, assets, sample, downloads };
  window.claude = { use: async name => { if (!sb) return null; await ready; return services[name] || null; } };
})();
