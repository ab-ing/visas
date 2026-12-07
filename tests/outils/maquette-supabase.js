// Faux client Supabase pour tester la page sans base (chargé à la place de supabase-js).
// window.FICTIF (données du relevé) est injecté avant ce script par le test.
// window.MOCK : journal des appels, contenu des tables, déclenchement d'événements temps réel.
(function () {
  const F = window.FICTIF;
  const M = window.MOCK = { log: [], rt: [], tables: {
    visas_releves: [{ id: 'r1', projet: 'essai', importe_le: '2026-12-07T08:00:00+00:00', importe_par: 'test@exemple.ch', source: 'fictif.html', meta: {}, donnees: F.donnees }],
    visas_suivi: [{ projet: 'essai', cle: 'ESSAI-100-01', etat: { m: 1, x: 1, v: 2, t: '2026-12-07T08:00:00Z' }, maj_le: '2026-12-07T08:00:00.000001+00:00', maj_par: 'test@exemple.ch' }],
    visas_pdf_liens: [], visas_projets: [{ id: 'essai', nom: 'Projet fictif' }], visas_suivi_journal: [{ id: 1 }, { id: 2 }]
  } };
  function Q(t) { this.t = t; this.f = []; this.r = null; }
  ['select', 'order', 'limit', 'upsert', 'insert'].forEach(m => { Q.prototype[m] = function () { M.log.push(this.t + '.' + m); return this; }; });
  Q.prototype.eq = function (c, v) { this.f.push(r => r[c] === v); return this; };
  Q.prototype.gte = function (c, v) { this.f.push(r => Date.parse(r[c]) >= Date.parse(v)); return this; };
  Q.prototype.range = function (a, b) { this.r = [a, b]; return this; };
  Q.prototype.then = function (ok) {
    let d = (M.tables[this.t] || []).filter(r => this.f.every(f => f(r)));
    if (this.r) d = d.slice(this.r[0], this.r[1] + 1);
    return Promise.resolve({ data: d, error: null }).then(ok);
  };
  const t0 = Date.now();
  window.supabase = { createClient: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { email: 'test@exemple.ch', user_metadata: {} } } } }), onAuthStateChange() {}, signOut: async () => ({}) },
    from: t => new Q(t),
    rpc: async (f, a) => {
      M.log.push('RPC ' + f + ' ' + JSON.stringify(a));
      return { data: a.p_lignes.map(l => ({ cle: l.cle, etat: Object.assign({}, l.patch), maj_le: new Date().toISOString(), maj_par: 'test@exemple.ch' })), error: null };
    },
    storage: { from: () => ({
      list: async d => ({ data: d === 'essai' ? [{ name: F.pdf, id: 'o1', metadata: { size: 1234 } }] : [], error: null }),
      createSignedUrl: async p => { M.log.push('SIGNE ' + p); return { data: { signedUrl: location.origin + '/signe?f=' + encodeURIComponent(p) }, error: null }; }
    }) },
    channel: () => {
      const c = { on(type, filtre, cb) { if (type === 'postgres_changes') M.rt.push(cb); return c; },
        subscribe(cb) { M.statut = cb; setTimeout(() => cb('SUBSCRIBED'), 10); return c; }, track: async () => {}, presenceState: () => ({}) };
      return c;
    }
  }) };
})();
