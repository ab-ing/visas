/* Visas Kairnial — version en ligne de l'outil d'Hubert.
   Ce fichier fait le lien avec la base Supabase : connexion, chargement du dernier
   relevé importé, suivi partagé en temps réel, import d'une nouvelle version,
   PDF de réponse (copie déposée dans la base, ou lien Kairnial), backup des tables.
   La logique d'affichage d'Hubert est dans hubert.js (lanceOutil). */
(function () {
  'use strict';
  const C = window.VISAS_CONFIG;
  const sb = supabase.createClient(C.url, C.cle, { auth: { persistSession: true, autoRefreshToken: true } });
  const PARAMS = new URLSearchParams(location.search);
  const PROJET = (PARAMS.get('p') || C.projet || 'fgh').toLowerCase();
  const PDF_DEMANDE = PARAMS.get('pdf');
  const LECTURE = PARAMS.has('backup');   // lecture d'un fichier de backup, sans écriture
  const SEAU = 'visas-pdf';
  const DONNEES = ['DOCS', 'HIST', 'HMETA', 'LAST', 'NAMES', 'NCAB', 'PDFC', 'HCAT', 'PDFF', 'BY'];
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let moi = '', releve = null, lance = false, enLigne = 0, lu = null;

  // ------------------------------------------------------------------ écran d'accueil
  function ecran(msg, quoi) {
    $('#outil').hidden = true; $('#ecran').hidden = false;
    $('#ecran-msg').textContent = msg || '';
    ['connexion', 'nouveau-mdp', 'premier-import', 'lire-backup'].forEach(id => { $('#' + id).hidden = id !== quoi; });
  }
  function progres(x) { const p = $('#prog'); p.hidden = x == null; if (x != null) p.firstElementChild.style.width = Math.round(x * 100) + '%'; }
  function toast(m, ms) {
    const t = $('#toast'); if (!t) return;
    t.textContent = m; t.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), ms || 2600);
  }

  $('#connexion').addEventListener('submit', async e => {
    e.preventDefault(); $('#c-err').textContent = '';
    const { error } = await sb.auth.signInWithPassword({ email: $('#c-mail').value.trim(), password: $('#c-mdp').value });
    if (error) { $('#c-err').textContent = /invalid/i.test(error.message) ? 'Adresse ou mot de passe incorrect.' : error.message; return; }
    $('#c-mdp').value = ''; demarre();
  });
  $('#nouveau-mdp').addEventListener('submit', async e => {
    e.preventDefault(); $('#n-err').textContent = '';
    const { error } = await sb.auth.updateUser({ password: $('#n-mdp').value, data: { mdp_a_changer: false } });
    if (error) { $('#n-err').textContent = error.message; return; }
    $('#n-mdp').value = '';
    if (lance) { $('#ecran').hidden = true; $('#outil').hidden = false; toast('Mot de passe changé'); } else demarre();
  });
  $('#n-annule').addEventListener('click', () => { if (lance) { $('#ecran').hidden = true; $('#outil').hidden = false; } else demarre(); });

  // ------------------------------------------------------------------ lecture de la base
  // Lecture par pages, dans un ordre stable (sinon une page peut sauter ou doubler des lignes).
  async function litTout(table, colonnes, filtre, ordre, pas) {
    pas = pas || 1000;
    const out = [];
    for (let de = 0; ; de += pas) {
      let q = sb.from(table).select(colonnes);
      if (filtre) q = filtre(q);
      (ordre || []).forEach(o => { q = q.order(o, { ascending: true }); });
      const { data, error } = await q.range(de, de + pas - 1);
      if (error) throw error;
      out.push(...data);
      if (data.length < pas) return out;
    }
  }

  async function demarre() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { ecran('Connecte-toi avec ton compte du bureau.', 'connexion'); setTimeout(() => $('#c-mail').focus(), 50); return; }
    moi = session.user.email || '';
    if (session.user.user_metadata && session.user.user_metadata.mdp_a_changer) { ecran('Choisis ton mot de passe personnel.', 'nouveau-mdp'); return; }
    if (PDF_DEMANDE) { ouvrePdfDemande(); return; }
    if (LECTURE) { $('#b-direct').href = '?p=' + encodeURIComponent(PROJET); ecran('Lire un backup du projet « ' + PROJET + ' ».', 'lire-backup'); return; }
    ecran('Chargement des données…'); progres(0.1);
    try {
      const { data, error } = await sb.from('visas_releves').select('id, importe_le, importe_par, source, meta, donnees')
        .eq('projet', PROJET).order('importe_le', { ascending: false }).limit(1);
      if (error) throw error;
      progres(0.6);
      if (!data.length) { progres(null); ecran('', 'premier-import'); return; }
      releve = data[0];
      const [suivi, liens] = await Promise.all([
        litTout('visas_suivi', 'cle, etat, maj_le', q => q.eq('projet', PROJET), ['cle']),
        litTout('visas_pdf_liens', 'code, url, indice, visa, date_visa, nom', q => q.eq('projet', PROJET), ['code', 'url']).catch(() => []),
        chargePdf()
      ]);
      suivi.forEach(r => { API.suivi[r.cle] = r.etat; retient(r); });
      LIENS = {}; liens.forEach(x => { (LIENS[x.code] = LIENS[x.code] || []).push(x); });
      progres(null);
      ouvre();
    } catch (err) {
      progres(null);
      ecran('Impossible de lire la base : ' + (err.message || err) + '. Recharge la page ; si ça persiste, préviens Tony.');
    }
  }

  // ------------------------------------------------------------------ PDF de réponse
  // 1. copie déposée dans le seau visas-pdf : le lien pointe vers cette page
  //    (?pdf=nom), qui demande un lien signé au moment du clic. Plus de lien
  //    signé d'avance qui expire quand la page reste ouverte longtemps.
  // 2. sinon lien Kairnial de la pièce jointe (table visas_pdf_liens, même logique
  //    que visas_pj dans /fgh/vis/ : posé depuis Kairnial)
  let EXISTE = new Set(), LIENS = {};
  const nomSeau = n => String(n).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 200);
  async function listeSeau(dossier) {
    const out = [];
    for (let de = 0; ; de += 1000) {
      const { data, error } = await sb.storage.from(SEAU).list(dossier, { limit: 1000, offset: de, sortBy: { column: 'name', order: 'asc' } });
      if (error) throw error;
      if (!data) break;
      out.push(...data.filter(o => o.name && o.id));   // o.id nul : sous-dossier
      if (data.length < 1000) break;
    }
    return out;
  }
  async function chargePdf() {
    try { EXISTE = new Set((await listeSeau(PROJET)).map(o => o.name).filter(n => /\.pdf$/i.test(n))); }
    catch (e) { EXISTE = new Set(); }
  }
  async function signe(nom) {
    const { data, error } = await sb.storage.from(SEAU).createSignedUrl(PROJET + '/' + nom, 3600);
    if (error || !data || !data.signedUrl) throw (error || new Error('lien non obtenu'));
    return data.signedUrl;
  }
  const lienOutil = (nom, page) => location.pathname + '?p=' + encodeURIComponent(PROJET) + '&pdf=' + encodeURIComponent(nom) + '#page=' + (page || 1);
  // Nom d'un PDF dans le relevé d'Hubert : « CODE-IND__VISA__horodatage__CODE-IND_reponse.pdf »
  function lienKairnial(nom) {
    const m = String(nom).match(/^(.+)-(\d{2,3})__.*?__(\d{9,11})__/);
    if (!m || !LIENS[m[1]]) return '';
    const ind = parseInt(m[2], 10), quand = parseInt(m[3], 10) * 1000;
    const l = LIENS[m[1]].filter(x => x.indice === null || x.indice === ind);
    if (!l.length) return '';
    l.sort((a, b) => Math.abs((a.date_visa ? Date.parse(a.date_visa) : 0) - quand) - Math.abs((b.date_visa ? Date.parse(b.date_visa) : 0) - quand));
    return l[0].url;
  }
  function lienPdf(nom, page) {
    const n = nomSeau(nom);
    if (EXISTE.has(n)) return lienOutil(n, page);
    const k = lienKairnial(nom);
    return k ? k + '#page=' + (page || 1) : '';
  }
  // Clic sur « Ouvrir le PDF » d'une copie déposée : l'onglet s'ouvre tout de suite
  // (sinon le navigateur le bloque), puis reçoit le lien signé. Le clic du milieu
  // ou « ouvrir dans un nouvel onglet » passe par ouvrePdfDemande().
  document.addEventListener('click', async e => {
    const a = e.target.closest && e.target.closest('a.pdfl');
    if (!a || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    let u; try { u = new URL(a.href, location.href); } catch (x) { return; }
    const nom = u.origin === location.origin && u.searchParams.get('pdf');
    if (!nom) return;
    e.preventDefault(); e.stopPropagation();
    const w = window.open('', '_blank');
    try {
      const dest = (await signe(nom)) + u.hash;
      if (w) { w.opener = null; w.location.href = dest; } else location.href = dest;
    } catch (err) {
      if (w) w.close();
      toast('PDF introuvable dans l\'outil (' + nom + ') : redépose-le avec « Déposer des PDF de visa… ».', 5000);
    }
  }, true);
  async function ouvrePdfDemande() {
    ecran('Ouverture du PDF…');
    try { location.replace((await signe(PDF_DEMANDE)) + location.hash); }
    catch (err) { ecran('PDF introuvable dans l\'outil : ' + PDF_DEMANDE + '. Il a peut-être été renommé ; redépose-le depuis la page Tous les commentaires.'); }
  }
  function ajoutePdf(apres) {
    if (LECTURE) { toast('Lecture d\'un backup : rien ne peut être déposé ici. Reviens aux données en direct.', 4000); return; }
    const f = $('#f-pdf');
    f.onchange = async () => {
      const l = [...f.files].filter(x => /\.pdf$/i.test(x.name)); f.value = '';
      if (!l.length) return;
      let ok = 0, ko = 0;
      for (let i = 0; i < l.length; i += 4) {
        await Promise.all(l.slice(i, i + 4).map(x => sb.storage.from(SEAU)
          .upload(PROJET + '/' + nomSeau(x.name), x, { upsert: true, contentType: 'application/pdf' })
          .then(r => { if (r.error) ko++; else ok++; }, () => { ko++; })));
        toast(`Dépôt des PDF : ${ok + ko} / ${l.length}…`, 60000);
      }
      await chargePdf();
      toast(`${ok} PDF déposé(s)${ko ? `, ${ko} refusé(s)` : ''}. Les liens « Ouvrir le PDF » marchent pour tout le monde.`, 4000);
      if (apres) apres();
    };
    f.click();
  }

  // Liens Kairnial envoyés depuis la page Kairnial (même message que /fgh/vis/ :
  // la page Kairnial ouvre cet outil avec #kairnial-pj et lui passe les lignes)
  const ORIGINE_KAIRNIAL = 'https://front-eu-1.kairnial.com';
  if (window.opener && /kairnial-pj/.test(location.hash)) {
    addEventListener('message', async e => {
      if (e.origin !== ORIGINE_KAIRNIAL || !e.data || e.data.type !== 'visas-pj' || !Array.isArray(e.data.lignes)) return;
      const ok = e.data.lignes.filter(x => x && typeof x.code === 'string' && /^[A-Z0-9-]{10,60}$/.test(x.code) && typeof x.url === 'string' && x.url.indexOf('https://ws-eu-1.kairnial.com/') === 0 && x.url.length < 500)
        .map(x => ({ projet: PROJET, code: x.code, url: x.url, indice: /^\d{1,3}$/.test(String(x.indice)) ? +x.indice : null, visa: String(x.visa || '').slice(0, 100),
          date_visa: x.date_visa && !isNaN(new Date(x.date_visa)) ? new Date(x.date_visa).toISOString() : null, nom: String(x.nom || '').slice(0, 300) }));
      try {
        for (let i = 0; i < ok.length; i += 200) {
          const { error } = await sb.from('visas_pdf_liens').upsert(ok.slice(i, i + 200), { onConflict: 'projet,code,url' });
          if (error) throw error;
        }
        ok.forEach(x => { (LIENS[x.code] = LIENS[x.code] || []).push(x); });
        toast(ok.length + ' liens de réponses Kairnial enregistrés.');
        try { e.source.postMessage({ type: 'visas-pj-ok', n: ok.length }, ORIGINE_KAIRNIAL); } catch (x) {}
        if (API.redessine) API.redessine();
      } catch (er) {
        toast('Liens Kairnial non enregistrés : ' + (er.message || er));
        try { e.source.postMessage({ type: 'visas-pj-ko', msg: String(er.message || er) }, ORIGINE_KAIRNIAL); } catch (x) {}
      }
    });
    window.opener.postMessage({ type: 'visas-pret' }, ORIGINE_KAIRNIAL);
  }

  // ------------------------------------------------------------------ suivi partagé
  // Chaque plan et indice (clé « CODE-INDICE ») a un état : m/x/p (coche « fait »,
  // « en cours »), w (responsable), n et r (commentaires), t, v.
  //
  // Fusion champ par champ : on n'envoie que ce que l'utilisateur a changé par
  // rapport à la dernière version connue de la base (BASE), et la base l'applique
  // sur sa version à elle (fonction visas_suivi_maj). Si Anne écrit un commentaire
  // pendant que Marc change le responsable du même plan, les deux restent.
  // Les trois champs de la coche (m, x, p) vont toujours ensemble.
  //
  // L'ordre des versions est celui de l'horloge du serveur (maj_le), pas celle des
  // postes : un PC qui retarde ne masque plus les saisies des autres.
  const BASE = {}, BASE_T = {};
  let MAX_T = 0;
  const GROUPES = [['m', 'x', 'p']];
  const copie = o => JSON.parse(JSON.stringify(o || {}));
  const meme = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // heure du serveur en microsecondes (formats PostgREST et temps réel)
  function us(s) {
    const m = String(s || '').replace(' ', 'T').match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d(?::?\d\d)?)?$/);
    if (!m) return 0;
    let z = m[3] || 'Z';
    if (/^[+-]\d\d$/.test(z)) z += ':00'; else if (/^[+-]\d{4}$/.test(z)) z = z.slice(0, 3) + ':' + z.slice(3);
    const ms = Date.parse(m[1] + z);
    return isNaN(ms) ? 0 : ms * 1000 + parseInt((m[2] || '').slice(0, 6).padEnd(6, '0'), 10);
  }
  function ecart(base, e) {
    base = base || {}; e = e || {};
    const patch = {}, efface = [], vu = new Set();
    new Set([...Object.keys(base), ...Object.keys(e)]).forEach(k => {
      if (vu.has(k)) return;
      const g = GROUPES.find(x => x.includes(k)) || [k];
      g.forEach(x => vu.add(x));
      if (g.every(x => meme(base[x], e[x]))) return;
      g.forEach(x => { if (e[x] !== undefined) patch[x] = e[x]; else efface.push(x); });
    });
    return { patch, efface };
  }
  const vide = d => !Object.keys(d.patch).length && !d.efface.length;
  function applique(etat, d) {
    const r = copie(etat);
    d.efface.forEach(k => { delete r[k]; });
    return Object.assign(r, d.patch);
  }
  function retient(r) {
    const t = us(r.maj_le);
    BASE[r.cle] = copie(r.etat); BASE_T[r.cle] = t;
    if (t > MAX_T) MAX_T = t;
  }
  // Une version de la base arrive (réponse à un envoi, temps réel ou rattrapage) :
  // on la prend et on y réapplique les saisies locales pas encore parties.
  // Renvoie true si l'affichage doit changer.
  function recoit(r) {
    if (!r || !r.cle) return false;
    const t = us(r.maj_le);
    if (BASE_T[r.cle] != null && t <= BASE_T[r.cle]) return false;
    const avant = API.suivi[r.cle];
    const local = ecart(BASE[r.cle], avant);
    retient(r);
    const apres = vide(local) ? copie(r.etat) : applique(r.etat, local);
    API.suivi[r.cle] = apres;
    return !vide(ecart(avant, apres));
  }

  const attente = new Set();
  let minuterie = null, enVol = 0, erreurs = 0, rpc = true;
  function enregistre(cle) {
    if (LECTURE) { refuseLecture(cle); return; }
    attente.add(cle);
    clearTimeout(minuterie); minuterie = setTimeout(envoie, 400);
    barre();
  }
  async function envoie() {
    minuterie = null;
    if (enVol) { minuterie = setTimeout(envoie, 300); return; }   // un envoi à la fois
    const cles = [...attente]; attente.clear();
    const lignes = cles.map(cle => Object.assign({ cle }, ecart(BASE[cle], API.suivi[cle]))).filter(l => !vide(l));
    if (!lignes.length) { barre(); return; }
    enVol++; barre();
    let change = false;
    try {
      for (let i = 0; i < lignes.length; i += 200) {
        const lot = lignes.slice(i, i + 200);
        let res = rpc ? await sb.rpc('visas_suivi_maj', { p_projet: PROJET, p_lignes: lot }) : null;
        if (res && res.error && (res.error.code === 'PGRST202' || /visas_suivi_maj/.test(res.error.message || ''))) {
          rpc = false; res = null;   // fonction pas encore créée dans la base : ancien mode (état complet)
          console.warn('visas_suivi_maj absente : rejouer supabase/schema.sql');
        }
        if (!res) res = await sb.from('visas_suivi')
          .upsert(lot.map(l => ({ projet: PROJET, cle: l.cle, etat: API.suivi[l.cle] })), { onConflict: 'projet,cle' })
          .select('cle, etat, maj_le, maj_par');
        if (res.error) throw res.error;
        (res.data || []).forEach(r => { if (recoit(r)) change = true; });
      }
      erreurs = 0;
    } catch (err) {
      erreurs++;
      cles.forEach(c => attente.add(c));
      const jeton = /jwt|token|401/i.test((err.message || '') + (err.code || ''));
      toast(jeton ? 'Session expirée : recharge la page et reconnecte-toi, tes saisies non enregistrées sont signalées en haut.'
        : 'Saisie non enregistrée (' + (err.message || err) + '). Nouvel essai dans 10 s.', 5000);
      clearTimeout(minuterie); minuterie = setTimeout(envoie, 10000);
    } finally { enVol--; barre(); }
    if (change) redessineQuandLibre();
  }
  const enCours = () => attente.size + enVol;
  addEventListener('beforeunload', e => { if (enCours()) { e.preventDefault(); e.returnValue = ''; } });

  let aRedessiner = false;
  function redessineQuandLibre() {
    // on ne redessine pas sous les doigts de quelqu'un qui écrit
    const a = document.activeElement;
    if (a && a.closest && a.closest('#outil') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'checkbox') { aRedessiner = true; return; }
    aRedessiner = false;
    clearTimeout(redessineQuandLibre.t);
    redessineQuandLibre.t = setTimeout(() => { if (API.redessine) API.redessine(); }, 250);
  }
  document.addEventListener('focusout', () => { if (aRedessiner) setTimeout(redessineQuandLibre, 300); });

  // Rattrapage : après une coupure du temps réel (veille du PC, Wi-Fi, onglet en
  // arrière-plan), on relit les lignes modifiées depuis la dernière connue.
  async function rattrape() {
    if (!lance || LECTURE || rattrape.enCours) return;
    rattrape.enCours = true;
    try {
      const depuis = MAX_T ? new Date(Math.floor(MAX_T / 1000)).toISOString() : null;
      const lignes = await litTout('visas_suivi', 'cle, etat, maj_le, maj_par',
        q => { q = q.eq('projet', PROJET); return depuis ? q.gte('maj_le', depuis) : q; }, ['maj_le', 'cle']);
      const n = lignes.filter(recoit).length;
      if (n) { toast(n + ' plan(s) mis à jour par d\'autres pendant la coupure.', 3500); redessineQuandLibre(); }
    } catch (e) { /* nouvel essai à la prochaine reconnexion */ }
    rattrape.enCours = false;
  }
  addEventListener('online', rattrape);
  let cache = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cache = Date.now();
    else if (cache && Date.now() - cache > 30000) rattrape();
  });

  function ecoute() {
    const canal = sb.channel('visas-' + PROJET, { config: { presence: { key: moi } } });
    canal.on('postgres_changes', { event: '*', schema: 'public', table: 'visas_suivi', filter: 'projet=eq.' + PROJET }, p => {
      const r = p.new;
      if (!recoit(r)) return;
      if (r.maj_par && r.maj_par !== moi) toast(nomCourt(r.maj_par) + ' a mis à jour ' + r.cle, 2200);
      redessineQuandLibre();
    });
    canal.on('presence', { event: 'sync' }, () => { enLigne = Object.keys(canal.presenceState()).length; barre(); });
    let deja = false;
    canal.subscribe(async s => {
      if (s === 'SUBSCRIBED') {
        connecte = true;
        if (deja) rattrape();   // reconnexion : on récupère ce qui a été manqué
        deja = true;
        await canal.track({ depuis: new Date().toISOString() });
      } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') connecte = false;
      barre();
    });
    ecoute.canal = canal;
  }
  let connecte = false;
  const nomCourt = m => String(m).split('@')[0].replace(/[._]/g, ' ');

  function statut() {
    return enCours() ? ' · enregistrement…' : erreurs ? ' · saisie non enregistrée' : '';
  }

  // ------------------------------------------------------------------ backup des tables
  // Télécharge un fichier JSON avec toutes les lignes de toutes les tables de
  // l'outil (tous projets) et l'inventaire des PDF déposés (noms et tailles, pas
  // le contenu des PDF). À ranger sur le serveur du bureau.
  const TABLES = [
    ['visas_projets', ['id']],
    ['visas_releves', ['importe_le', 'id'], 5],          // relevés lourds (~1,5 Mo chacun) : petites pages
    ['visas_suivi', ['projet', 'cle']],
    ['visas_suivi_journal', ['id']],
    ['visas_pdf_liens', ['projet', 'code', 'url']]
  ];
  function telecharge(nom, blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = nom;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  async function backup() {
    if (backup.enCours) return;
    backup.enCours = true;
    try {
      const n = new Date(), d2 = x => String(x).padStart(2, '0');
      const out = { outil: 'visas', base: C.url, cree_le: n.toISOString(), cree_par: moi, tables: {}, pdf: [] };
      for (const [t, ordre, pas] of TABLES) {
        toast('Backup : lecture de ' + t + '…', 120000);
        out.tables[t] = await litTout(t, '*', null, ordre, pas);
      }
      toast('Backup : inventaire des PDF…', 120000);
      for (const p of out.tables.visas_projets) {
        try {
          (await listeSeau(p.id)).forEach(o => out.pdf.push({ projet: p.id, nom: o.name, taille: (o.metadata || {}).size || null, maj_le: o.updated_at || o.created_at || null }));
        } catch (e) { out.pdf_erreur = String(e.message || e); }
      }
      const nom = 'visas_backup_' + n.getFullYear() + d2(n.getMonth() + 1) + d2(n.getDate()) + '_' + d2(n.getHours()) + d2(n.getMinutes()) + '.json';
      const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
      telecharge(nom, blob);
      const c = Object.keys(out.tables).map(t => out.tables[t].length + ' ' + t.replace('visas_', '')).join(', ');
      toast(`Backup téléchargé (${(blob.size / 1048576).toFixed(1)} Mo) : ${c}, ${out.pdf.length} PDF inventoriés.`, 6000);
    } catch (err) {
      toast('Backup impossible : ' + (err.message || err), 6000);
    } finally { backup.enCours = false; }
  }

  // ------------------------------------------------------------------ lecture d'un backup
  // Page ouverte avec ?backup : on choisit un fichier de backup et l'outil l'affiche,
  // pour le projet de la page, tel qu'il était (dernier relevé importé et suivi à la
  // date du backup). Aucune écriture : une saisie est annulée aussitôt.
  let FIGE = {};
  function refuseLecture(cle) {
    if (FIGE[cle]) API.suivi[cle] = copie(FIGE[cle]); else delete API.suivi[cle];
    toast('Lecture d\'un backup : rien n\'est enregistré. Pour modifier, reviens aux données en direct.', 4000);
    setTimeout(() => { if (API.redessine) API.redessine(); }, 50);
  }
  function lisBackup(j, fichier) {
    if (!j || j.outil !== 'visas' || !j.tables || !Array.isArray(j.tables.visas_releves) || !Array.isArray(j.tables.visas_suivi))
      throw new Error('ce fichier n\'est pas un backup de l\'outil Visas');
    const rel = j.tables.visas_releves.filter(r => r.projet === PROJET && r.donnees)
      .sort((a, b) => String(b.importe_le).localeCompare(String(a.importe_le)))[0];
    if (!rel) {
      const autres = [...new Set(j.tables.visas_releves.map(r => r.projet))];
      throw new Error('aucun relevé du projet « ' + PROJET + ' » dans ce backup' + (autres.length ? ' (projets présents : ' + autres.join(', ') + ' ; ouvre la page avec ?p=…&backup)' : ''));
    }
    const manque = DONNEES.filter(n => rel.donnees[n] === undefined);
    if (manque.length) throw new Error('relevé incomplet dans le backup (manque ' + manque.join(', ') + ')');
    return { rel, suivi: j.tables.visas_suivi.filter(r => r.projet === PROJET && r.cle && r.etat),
      liens: (j.tables.visas_pdf_liens || []).filter(x => x.projet === PROJET), cree_le: j.cree_le, cree_par: j.cree_par || '', fichier };
  }
  $('#b-choix-backup').addEventListener('click', () => $('#f-backup').click());
  $('#f-backup').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      $('#ecran-msg').textContent = 'Lecture de ' + f.name + '…';
      let j; try { j = JSON.parse(await f.text()); } catch (x) { throw new Error('fichier illisible (JSON attendu)'); }
      lu = lisBackup(j, f.name);
      releve = lu.rel;
      FIGE = {};
      lu.suivi.forEach(r => { API.suivi[r.cle] = copie(r.etat); });
      LIENS = {}; lu.liens.forEach(x => { (LIENS[x.code] = LIENS[x.code] || []).push(x); });
      await chargePdf();
      ouvre();
      // instantané pris après le démarrage d'Hubert (qui met à jour les anciennes coches) :
      // c'est l'état affiché, celui qu'on remet quand une saisie est refusée
      Object.keys(API.suivi).forEach(k => { FIGE[k] = copie(API.suivi[k]); });
      if (releve.meta && releve.meta.titre) document.title = 'Backup — ' + releve.meta.titre;
    } catch (err) {
      $('#ecran-msg').textContent = 'Lecture impossible : ' + (err.message || err) + '.';
    }
  });

  // ------------------------------------------------------------------ barre du haut
  const dateCH = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('fr-CH') + ' à ' + d.toLocaleTimeString('fr-CH', { hour: '2-digit', minute: '2-digit' }); };
  function barre() {
    const b = $('#barre'); if (!b) return;
    if (LECTURE) {
      b.innerHTML = `<span class="lecture">Lecture seule : backup du ${esc(dateCH(lu.cree_le))}${lu.cree_par ? ' fait par ' + esc(nomCourt(lu.cree_par)) : ''}</span>
        <span>Données importées le ${esc(dateCH(releve.importe_le))} par ${esc(nomCourt(releve.importe_par))}${releve.source ? ` (<span class="mono">${esc(releve.source)}</span>)` : ''} · suivi tel qu'au moment du backup</span>
        <span class="act"><span class="mono">${esc(lu.fichier)}</span>
          <a class="btn" href="?p=${encodeURIComponent(PROJET)}">Revenir aux données en direct</a></span>`;
      return;
    }
    const autres = Math.max(0, enLigne - 1);
    b.innerHTML = `<span class="${connecte ? 'enligne' : 'enligne hors'}"><i></i>${connecte ? 'Suivi partagé en direct' : 'Connexion temps réel perdue : reconnexion en cours'}${autres ? ` · <b>${autres}</b> autre${autres > 1 ? 's' : ''} personne${autres > 1 ? 's' : ''} sur la page` : ''}${enCours() ? ' · enregistrement…' : erreurs ? ' · <b>saisie non enregistrée</b>' : ''}</span>
      <span>Données importées le ${esc(dateCH(releve.importe_le))} par ${esc(nomCourt(releve.importe_par))}${releve.source ? ` (<span class="mono">${esc(releve.source)}</span>)` : ''}</span>
      <span class="act"><span>${esc(moi)}</span>
        <button class="btn ghost" type="button" data-import title="Importe un nouveau fichier « Recap visas » d'Hubert : ses données remplacent les actuelles, le suivi de chacun est gardé">Importer une version…</button>
        <a class="btn ghost" href="?p=${encodeURIComponent(PROJET)}&amp;backup" target="_blank" rel="noopener" title="Ouvre un fichier de backup dans un nouvel onglet, en lecture seule : l'outil tel qu'il était au moment du backup">Lire un backup</a>
        <button class="btn ghost" type="button" id="b-backup" title="Télécharge une sauvegarde (JSON) de toutes les tables de l'outil : relevés, suivi, journal, liens Kairnial, liste des PDF déposés">Backup des tables</button>
        <button class="btn ghost" type="button" id="b-mdp">Mot de passe</button>
        <button class="btn ghost" type="button" id="b-sortie">Déconnexion</button></span>`;
  }
  document.addEventListener('click', async e => {
    if (e.target.closest('[data-import]')) { $('#f-import').click(); return; }
    if (e.target.closest('#b-backup')) { backup(); return; }
    if (e.target.closest('#b-sortie')) { await sb.auth.signOut(); location.reload(); return; }
    if (e.target.closest('#b-mdp')) { ecran('Choisis un nouveau mot de passe.', 'nouveau-mdp'); }
  });

  function ouvre() {
    const D = releve.donnees, M = releve.meta || {};
    $('#ecran').hidden = true; $('#outil').hidden = false;
    const w = document.querySelector('#outil .wrap');
    if (w && !$('#barre')) w.insertAdjacentHTML('afterbegin', '<div class="barre" id="barre"></div>');
    if (M.titre) document.title = M.titre;
    if (M.eyebrow && $('header .eyebrow')) $('header .eyebrow').textContent = M.eyebrow;
    if (M.intro && $('header p')) $('header p').textContent = M.intro;
    barre();
    if (lance) { location.reload(); return; }   // nouveau relevé : la logique d'Hubert repart de zéro
    lance = true;
    lanceOutil(D, API);
    if (!LECTURE) ecoute();
  }

  // ------------------------------------------------------------------ import d'une version
  // Le fichier HTML d'Hubert porte ses données en dur (const DOCS = …) et ses coches
  // (script saved-state). On en tire les données, qui deviennent le nouveau relevé, et
  // les coches, versées dans le suivi commun quand elles sont plus récentes.
  function tireDonnees(texte) {
    const D = {};
    texte.split(/\r?\n/).forEach(l => {
      const m = l.match(/^const ([A-Z]+) = (.*)$/);
      if (!m || !DONNEES.includes(m[1]) || D[m[1]] !== undefined) return;
      let s = m[2];
      for (let i = s.lastIndexOf(';'); i > 0; i = s.lastIndexOf(';', i - 1)) {
        try { D[m[1]] = JSON.parse(s.slice(0, i)); return; } catch (e) {}
      }
    });
    const manque = DONNEES.filter(n => D[n] === undefined);
    if (manque.length) throw new Error('ce fichier n\'est pas un « Recap visas » complet (manque ' + manque.join(', ') + ')');
    const p = texte.match(/const PDFDEF = "([^"\n]*)"/); D.PDFDEF = p ? p[1] : '';
    const doc = new DOMParser().parseFromString(texte.replace(/<script[\s\S]*?<\/script>/gi, ''), 'text/html');
    const t = s => (doc.querySelector(s) || {}).textContent || '';
    const M = { titre: t('title').trim(), eyebrow: t('header .eyebrow').trim(), intro: t('header p').trim().replace(/\s+/g, ' ') };
    let coches = {};
    const sv = texte.match(/<script id="saved-state" type="application\/json">([\s\S]*?)<\/script>/);
    if (sv) { try { coches = JSON.parse(sv[1]) || {}; } catch (e) {} }
    return { D, M, coches };
  }
  $('#f-import').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const montre = m => { if (lance) toast(m, 60000); else $('#ecran-msg').textContent = m; };
    try {
      montre('Lecture de ' + f.name + '…');
      const { D, M, coches } = tireDonnees(await f.text());
      // coches du fichier : versées si plus récentes que celles de la base
      const base = {};
      (await litTout('visas_suivi', 'cle, etat', q => q.eq('projet', PROJET), ['cle'])).forEach(r => { base[r.cle] = r.etat; });
      const lignes = Object.keys(coches).filter(k => k.length >= 3 && k.length <= 120 && coches[k] && typeof coches[k] === 'object' && (!base[k] || (coches[k].t || '') > (base[k].t || '')))
        .map(k => ({ projet: PROJET, cle: k, etat: coches[k] }));
      for (let i = 0; i < lignes.length; i += 300) {
        montre(`Coches du fichier : ${i} / ${lignes.length}…`);
        const { error } = await sb.from('visas_suivi').upsert(lignes.slice(i, i + 300), { onConflict: 'projet,cle' });
        if (error) throw error;
      }
      montre('Envoi des données (' + D.DOCS.length + ' documents)…');
      const { error } = await sb.from('visas_releves').insert({ projet: PROJET, source: f.name.slice(0, 300), meta: M, donnees: D, nb_docs: D.DOCS.length });
      if (error) throw error;
      montre(`Import terminé : ${D.DOCS.length} documents, ${lignes.length} coche(s) reprise(s) du fichier.`);
      setTimeout(() => location.reload(), 1200);
    } catch (err) {
      montre('Import impossible : ' + (err.message || err));
    }
  });

  // ------------------------------------------------------------------ objet passé à hubert.js
  const API = { suivi: {}, enregistre, statut, lienPdf, ajoutePdf, redessine: null };
  window.VISAS_API = API;

  sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT' && lance) location.reload(); });
  demarre();
})();
