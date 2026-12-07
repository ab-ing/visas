// Tests unitaires de la logique du suivi partagé (app.js) : écart, fusion, horloge serveur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { logiqueSuivi } from './outils/communs.mjs';

test('horloge du serveur', () => {
  const { us } = logiqueSuivi({ suivi: {} });
  assert.equal(us('2026-12-07T14:15:00.123456+00:00'), us('2026-12-07 14:15:00.123456+00'), 'formats PostgREST et temps réel');
  assert.ok(us('2026-12-07T14:15:00.123457+00:00') > us('2026-12-07T14:15:00.123456+00:00'), 'microsecondes');
  assert.equal(us('2026-12-07T15:15:00+01:00'), us('2026-12-07T14:15:00Z'), 'fuseaux');
  assert.equal(us('n importe quoi'), 0);
});

test('écart : la coche (m, x, p) part en bloc, les autres champs un par un', () => {
  const { ecart, vide } = logiqueSuivi({ suivi: {} });
  assert.deepEqual(ecart({ m: 1, n: 'a' }, { m: 1, x: 1, n: 'a', t: '1' }), { patch: { m: 1, x: 1, t: '1' }, efface: ['p'] });
  assert.deepEqual(ecart({ m: 1, w: 'A' }, { m: 1 }), { patch: {}, efface: ['w'] });
  assert.ok(vide(ecart({ a: 1, b: 2 }, { b: 2, a: 1 })), 'ordre des clés indifférent');
});

test('fusion : saisie locale en attente + version d\'un collègue', () => {
  const API = { suivi: {} };
  const { ecart, vide, recoit, retient, BASE } = logiqueSuivi(API);
  retient({ cle: 'K', etat: { m: 1 }, maj_le: '2026-12-07T10:00:00Z' });
  API.suivi.K = { m: 1, n: 'mon commentaire', t: 'x' };
  assert.ok(recoit({ cle: 'K', etat: { m: 1, w: 'Collègue' }, maj_le: '2026-12-07T10:00:01Z' }));
  assert.equal(API.suivi.K.n, 'mon commentaire');
  assert.equal(API.suivi.K.w, 'Collègue');
  assert.deepEqual(ecart(BASE.K, API.suivi.K), { patch: { n: 'mon commentaire', t: 'x' }, efface: [] }, 'on n\'envoie que sa saisie');
  assert.ok(!recoit({ cle: 'K', etat: { m: 1 }, maj_le: '2026-12-07T10:00:00.5Z' }), 'version plus ancienne ignorée');
  assert.ok(!recoit({ cle: 'K', etat: { m: 1, w: 'Collègue' }, maj_le: '2026-12-07T10:00:01Z' }), 'écho déjà connu ignoré');
  assert.ok(!recoit({ cle: 'K', etat: { m: 1, w: 'Collègue', n: 'mon commentaire', t: 'x' }, maj_le: '2026-12-07T10:00:02Z' }), 'retour de mon envoi');
  assert.ok(vide(ecart(BASE.K, API.suivi.K)), 'plus rien en attente');
});
