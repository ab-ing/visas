// Test sur la VRAIE base Supabase (projet « ab-ing-outils »), avec la page du dépôt servie
// en local et deux navigateurs connectés. N'écrit que dans le projet « essai » (données
// fictives) : jamais dans « fgh ».
//
// Variables d'environnement (secrets GitHub) :
//   VISAS_TEST_MAIL_A, VISAS_TEST_MDP_A   compte de test (obligatoire)
//   VISAS_TEST_MAIL_B, VISAS_TEST_MDP_B   second compte (facultatif, sinon le même)
// Prérequis : supabase/schema.sql rejoué dans la base (projet « essai », fonction visas_suivi_maj).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { serveur, lit, lanceChromium, DONNEES_FICTIVES, PDF_ESSAI, pdfMinimal } from './outils/communs.mjs';

const PROJET = 'essai';
const E = process.env;
const A = { mail: E.VISAS_TEST_MAIL_A, mdp: E.VISAS_TEST_MDP_A };
const B = E.VISAS_TEST_MAIL_B ? { mail: E.VISAS_TEST_MAIL_B, mdp: E.VISAS_TEST_MDP_B } : A;
const absent = !A.mail || !A.mdp;
const opt = { skip: absent && 'secrets VISAS_TEST_MAIL_A / VISAS_TEST_MDP_A absents', timeout: 60000 };

const conf = lit('config.js');
const URL_SB = conf.match(/url:\s*'([^']+)'/)[1], CLE = conf.match(/cle:\s*'([^']+)'/)[1];
const R = String(Date.now()).slice(-7);           // marque de ce passage
const P1 = 'ESSAI-100-01', P2 = 'ESSAI-200-02';
let sb, srv, nav, ctxA, ctxB, pageA, pageB, coupe = false;
const signes = [], erreurs = [];

const sonde = async (fn, msg, ms = 15000) => {
  const fin = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > fin) throw new Error('délai dépassé : ' + msg); await new Promise(r => setTimeout(r, 300)); }
};
const etatBase = async cle => {
  const { data, error } = await sb.from('visas_suivi').select('etat, maj_le, maj_par').eq('projet', PROJET).eq('cle', cle).maybeSingle();
  if (error) throw error;
  return data;
};
const saisit = (page, cle, champs) => page.evaluate(([c, ch]) => {
  const S = window.VISAS_API.suivi;
  S[c] = Object.assign({}, S[c], ch, { t: new Date().toISOString() });
  window.VISAS_API.enregistre(c);
}, [cle, champs]);
const lu = (page, cle) => page.evaluate(c => window.VISAS_API.suivi[c] || {}, cle);

async function connecte(ctx, compte) {
  const p = await ctx.newPage();
  p.on('pageerror', e => erreurs.push(compte.mail + ' : ' + e.message));
  await p.goto(srv.url + '?p=' + PROJET);
  await p.waitForSelector('#connexion:not([hidden])', { timeout: 30000 });
  await p.fill('#c-mail', compte.mail);
  await p.fill('#c-mdp', compte.mdp);
  await p.click('#connexion button[type=submit]');
  const r = await Promise.race([
    p.waitForSelector('#outil:not([hidden])', { timeout: 30000 }).then(() => 'ok'),
    p.waitForSelector('#nouveau-mdp:not([hidden])', { timeout: 30000 }).then(() => 'mdp'),
    p.waitForFunction(() => document.querySelector('#c-err').textContent, null, { timeout: 30000 }).then(() => 'err')
  ]);
  if (r === 'mdp') throw new Error(compte.mail + ' : le compte demande un nouveau mot de passe (mdp_a_changer) ; retire la métadonnée du compte de test');
  if (r === 'err') throw new Error(compte.mail + ' : connexion refusée (' + await p.textContent('#c-err') + ')');
  await p.waitForFunction(() => /Suivi partagé en direct/.test((document.querySelector('#barre') || {}).textContent || ''), null, { timeout: 20000 });
  return p;
}

before(async () => {
  if (absent) return;
  // 1. Base : compte A, prérequis, relevé et PDF fictifs, plans d'essai remis à zéro
  sb = createClient(URL_SB, CLE, { auth: { persistSession: false } });
  const { error: ec } = await sb.auth.signInWithPassword({ email: A.mail, password: A.mdp });
  if (ec) throw new Error('connexion du compte A impossible : ' + ec.message);
  const { data: pj } = await sb.from('visas_projets').select('id').eq('id', PROJET);
  if (!pj || !pj.length) throw new Error('projet « essai » absent : rejouer supabase/schema.sql dans la base');
  const { error: er } = await sb.rpc('visas_suivi_maj', { p_projet: PROJET, p_lignes: [] });
  if (er) throw new Error('fonction visas_suivi_maj indisponible (' + er.message + ') : rejouer supabase/schema.sql dans la base');
  await sb.from('visas_releves').delete().eq('projet', PROJET).eq('importe_par', A.mail);
  const { error: ei } = await sb.from('visas_releves').insert({ projet: PROJET, source: 'test automatique ' + R, meta: { titre: 'Visas — essai' }, donnees: DONNEES_FICTIVES, nb_docs: DONNEES_FICTIVES.DOCS.length });
  if (ei) throw new Error('relevé fictif non inséré : ' + ei.message);
  const { error: eu } = await sb.storage.from('visas-pdf').upload(PROJET + '/' + PDF_ESSAI, pdfMinimal(), { upsert: true, contentType: 'application/pdf' });
  if (eu) throw new Error('PDF fictif non déposé : ' + eu.message);
  const tout = ['m', 'x', 'p', 'n', 'w', 'r', 't', 'v'];
  const { error: ez } = await sb.rpc('visas_suivi_maj', { p_projet: PROJET, p_lignes: [P1, P2].map(cle => ({ cle, patch: {}, efface: tout })) });
  if (ez) throw ez;

  // 2. Navigateurs : A normal ; B avec un interrupteur sur le temps réel (test du rattrapage)
  srv = await serveur();
  nav = await lanceChromium();
  ctxA = await nav.newContext({ acceptDownloads: true });
  ctxB = await nav.newContext();
  for (const c of [ctxA, ctxB]) {
    await c.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '' }));
    // lien signé du PDF : on note l'adresse (le PDF est relu à part, Chromium sans écran le téléchargerait)
    // (seulement l'ouverture du lien, GET avec jeton : pas l'appel qui crée la signature)
    await c.route(/\/storage\/v1\/object\/sign\//, r => {
      const q = r.request();
      if (q.method() !== 'GET' || !/[?&]token=/.test(q.url())) return r.fallback();
      signes.push(q.url()); r.fulfill({ body: 'PDF intercepté par le test', contentType: 'text/plain' });
    });
  }
  await ctxB.routeWebSocket(/\/realtime\/v1\/websocket/, ws => {
    const s = ws.connectToServer();
    ws.onMessage(m => s.send(m));
    s.onMessage(m => { if (!coupe) ws.send(m); });
  });
  pageA = await connecte(ctxA, A);
  pageB = await connecte(ctxB, B);
  await new Promise(r => setTimeout(r, 1500));   // abonnements temps réel en place
});
after(async () => { await nav?.close(); srv?.ferme(); await sb?.auth.signOut(); });

test('fusion : deux saisies simultanées sur le même plan restent toutes les deux', opt, async () => {
  const t0 = new Date().toISOString();
  await Promise.all([saisit(pageA, P1, { n: 'note A ' + R }), saisit(pageB, P1, { w: 'Resp B ' + R })]);
  const r = await sonde(async () => { const x = await etatBase(P1); return x && x.etat.n === 'note A ' + R && x.etat.w === 'Resp B ' + R && x; }, 'les deux saisies en base');
  assert.equal(r.etat.n, 'note A ' + R);
  assert.equal(r.etat.w, 'Resp B ' + R);
  const { data: j } = await sb.from('visas_suivi_journal').select('maj_par').eq('projet', PROJET).eq('cle', P1).gte('maj_le', t0);
  assert.ok(j.length >= 2, 'journal : ' + j.length + ' ligne(s)');
  await sonde(async () => { const a = await lu(pageA, P1), b = await lu(pageB, P1); return a.w === 'Resp B ' + R && b.n === 'note A ' + R; }, 'les deux pages à jour');
});

test('temps réel : la saisie de A apparaît chez B sans recharger', opt, async () => {
  await saisit(pageA, P2, { r: 'reprise ' + R });
  await sonde(async () => (await lu(pageB, P2)).r === 'reprise ' + R, 'saisie de A reçue par B');
});

test('rattrapage : après une coupure du temps réel, B relit ce qu\'il a manqué', opt, async () => {
  coupe = true;
  await saisit(pageA, P2, { n: 'pendant la coupure ' + R });
  await sonde(async () => ((await etatBase(P2)) || { etat: {} }).etat.n === 'pendant la coupure ' + R, 'saisie de A en base');
  await new Promise(r => setTimeout(r, 3000));
  assert.notEqual((await lu(pageB, P2)).n, 'pendant la coupure ' + R, 'la coupure n\'a pas tenu : test non probant');
  coupe = false;
  await pageB.evaluate(() => dispatchEvent(new Event('online')));
  await sonde(async () => (await lu(pageB, P2)).n === 'pendant la coupure ' + R, 'saisie manquée relue par B');
  assert.equal((await lu(pageB, P2)).r, 'reprise ' + R, 'saisie précédente conservée');
});

test('PDF : « Ouvrir le PDF » demande un lien signé valide au clic', opt, async () => {
  signes.length = 0;
  await pageA.getByText('Tous les commentaires').first().click();
  const a = pageA.locator('a.pdfl').filter({ visible: true }).first();
  assert.match(await a.getAttribute('href'), /\?p=essai&pdf=.*#page=2$/);
  const [onglet] = await Promise.all([ctxA.waitForEvent('page'), a.click()]);
  await sonde(async () => signes.length, 'lien signé demandé');
  assert.match(signes[0], /\/visas-pdf\/essai\/ESSAI-100-01__/);
  const rep = await ctxA.request.get(signes[0].split('#')[0]);
  assert.equal(rep.status(), 200, 'PDF signé : HTTP ' + rep.status());
  assert.match((await rep.body()).subarray(0, 5).toString(), /^%PDF-/);
  await onglet.close();
});

test('PDF : un lien ?pdf= ouvert directement redirige vers le PDF signé', opt, async () => {
  signes.length = 0;
  const p = await ctxA.newPage();
  await p.goto(srv.url + '?p=essai&pdf=' + encodeURIComponent(PDF_ESSAI) + '#page=2');
  await sonde(async () => signes.length, 'redirection vers le lien signé');
  assert.match(signes[0], /\/visas-pdf\/essai\/ESSAI-100-01__.*[?&]token=/);
  await p.close();
});

test('Backup des tables : toutes les tables de l\'outil et les PDF', opt, async () => {
  const [dl] = await Promise.all([pageA.waitForEvent('download', { timeout: 120000 }), pageA.click('#b-backup')]);
  const j = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  assert.deepEqual(Object.keys(j.tables).sort(), ['visas_pdf_liens', 'visas_projets', 'visas_releves', 'visas_suivi', 'visas_suivi_journal']);
  assert.ok(j.tables.visas_projets.some(p => p.id === 'essai') && j.tables.visas_projets.some(p => p.id === 'fgh'), 'projets');
  assert.ok(j.tables.visas_releves.some(r => r.projet === 'essai' && r.source === 'test automatique ' + R), 'relevé d\'essai');
  const s = j.tables.visas_suivi.find(x => x.projet === 'essai' && x.cle === P1);
  assert.ok(s && s.etat.n === 'note A ' + R && s.etat.w === 'Resp B ' + R, 'suivi d\'essai');
  assert.ok(j.tables.visas_suivi_journal.length > 0, 'journal');
  assert.ok(j.pdf.some(p => p.projet === 'essai' && p.nom === PDF_ESSAI), 'inventaire des PDF');
  console.log(`# backup : ${(fs.statSync(await dl.path()).size / 1048576).toFixed(1)} Mo, ` +
    Object.entries(j.tables).map(([t, l]) => l.length + ' ' + t).join(', ') + `, ${j.pdf.length} PDF`);
});

test('aucune erreur JavaScript dans les pages', opt, () => assert.deepEqual(erreurs, []));
