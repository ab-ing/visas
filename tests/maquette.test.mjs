// Test de la page complète (index.html + hubert.js + app.js) dans Chromium, avec une
// base simulée (tests/outils/maquette-supabase.js) et des données fictives.
// Couvre : démarrage, saisie fusionnée, temps réel, rattrapage, PDF signé au clic, backup.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { serveur, lit, lanceChromium, DONNEES_FICTIVES, PDF_ESSAI } from './outils/communs.mjs';

let srv, nav, ctx, page;
const erreurs = [];
const attend = (p, fn, arg, ms = 5000) => p.waitForFunction(fn, arg, { timeout: ms });

before(async () => {
  srv = await serveur();
  nav = await lanceChromium();
  ctx = await nav.newContext({ acceptDownloads: true });
  const mock = 'window.FICTIF = ' + JSON.stringify({ donnees: DONNEES_FICTIVES, pdf: PDF_ESSAI }) + ';\n' + lit('tests/outils/maquette-supabase.js');
  await ctx.route(/cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com/, r =>
    r.request().url().includes('supabase') ? r.fulfill({ body: mock, contentType: 'text/javascript' }) : r.fulfill({ body: '' }));
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(srv.url + '?p=essai');
  await page.waitForSelector('#outil:not([hidden])', { timeout: 10000 });
});
after(async () => { await nav?.close(); srv?.ferme(); });

test('la page démarre avec la barre et le bouton Backup', async () => {
  const barre = await page.textContent('#barre');
  assert.match(barre, /Suivi partagé en direct/);
  assert.match(barre, /Backup des tables/);
});

test('une saisie n\'envoie que le champ modifié', async () => {
  await page.evaluate(() => {
    const S = window.VISAS_API.suivi;
    S['ESSAI-100-01'] = Object.assign({}, S['ESSAI-100-01'], { n: 'note de test', t: new Date().toISOString() });
    window.VISAS_API.enregistre('ESSAI-100-01');
  });
  await attend(page, () => MOCK.log.some(l => l.startsWith('RPC')));
  const rpc = JSON.parse((await page.evaluate(() => MOCK.log.find(l => l.startsWith('RPC')))).replace('RPC visas_suivi_maj ', ''));
  assert.equal(rpc.p_projet, 'essai');
  assert.equal(rpc.p_lignes.length, 1);
  assert.equal(rpc.p_lignes[0].patch.n, 'note de test');
  assert.ok(!('m' in rpc.p_lignes[0].patch) && !('x' in rpc.p_lignes[0].patch), 'la coche n\'a pas été renvoyée');
});

test('temps réel : la saisie d\'un collègue arrive et garde la mienne', async () => {
  await page.evaluate(() => {
    const S = window.VISAS_API.suivi;
    S['ESSAI-200-02'] = Object.assign({}, S['ESSAI-200-02'], { n: 'ma saisie', t: new Date().toISOString() });
    window.VISAS_API.enregistre('ESSAI-200-02');   // part dans 400 ms
    MOCK.rt.forEach(cb => cb({ new: { cle: 'ESSAI-200-02', etat: { w: 'Collègue Fictif' }, maj_le: new Date(Date.now() - 1000).toISOString(), maj_par: 'collegue@exemple.ch' } }));
  });
  const e = await page.evaluate(() => window.VISAS_API.suivi['ESSAI-200-02']);
  assert.equal(e.w, 'Collègue Fictif');
  assert.equal(e.n, 'ma saisie');
  assert.match(await page.textContent('#toast'), /collegue a mis à jour ESSAI-200-02/);
});

test('rattrapage : une modification manquée est relue au retour du réseau', async () => {
  await page.evaluate(() => {
    MOCK.tables.visas_suivi.push({ projet: 'essai', cle: 'ESSAI-100-01', etat: { m: 1, n: 'note de test', w: 'Pendant la coupure' }, maj_le: new Date(Date.now() + 5000).toISOString(), maj_par: 'collegue@exemple.ch' });
    dispatchEvent(new Event('online'));
  });
  await attend(page, () => (window.VISAS_API.suivi['ESSAI-100-01'] || {}).w === 'Pendant la coupure');
  assert.match(await page.textContent('#toast'), /pendant la coupure/);
});

test('PDF déposé : lien vers la page, signé au moment du clic', async () => {
  const lien = await page.evaluate(n => window.VISAS_API.lienPdf(n, 2), PDF_ESSAI);
  assert.equal(lien, '/?p=essai&pdf=' + encodeURIComponent(PDF_ESSAI) + '#page=2');
  await page.getByText('Tous les commentaires').first().click();
  const a = page.locator('a.pdfl').filter({ visible: true }).first();
  const [onglet] = await Promise.all([ctx.waitForEvent('page'), a.click()]);
  await onglet.waitForURL(/\/signe\?/, { timeout: 5000 });
  assert.match(onglet.url(), /f=essai%2F.*#page=2$/);
  await onglet.close();
});

test('lien ?pdf= ouvert directement : redirection vers le lien signé', async () => {
  const p2 = await ctx.newPage();
  await p2.goto(srv.url + '?p=essai&pdf=' + encodeURIComponent(PDF_ESSAI) + '#page=3');
  await p2.waitForURL(/\/signe\?/, { timeout: 5000 });
  assert.match(p2.url(), /#page=3$/);
  await p2.close();
});

test('Backup des tables : fichier JSON complet', async () => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#b-backup')]);
  assert.match(dl.suggestedFilename(), /^visas_backup_\d{8}_\d{4}\.json$/);
  const j = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  assert.deepEqual(Object.keys(j.tables).sort(), ['visas_pdf_liens', 'visas_projets', 'visas_releves', 'visas_suivi', 'visas_suivi_journal']);
  assert.equal(j.tables.visas_releves.length, 1);
  assert.equal(j.tables.visas_suivi_journal.length, 2);
  assert.deepEqual(j.pdf.map(p => p.nom), [PDF_ESSAI]);
  await attend(page, () => /Backup téléchargé/.test(document.querySelector('#toast').textContent));
});

test('aucune erreur JavaScript', () => assert.deepEqual(erreurs, []));
