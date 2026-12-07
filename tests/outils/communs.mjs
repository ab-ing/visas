// Outils communs aux tests : données fictives, petit serveur statique, accès à app.js.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const lit = f => fs.readFileSync(path.join(RACINE, f), 'utf8');

// Données fictives au format « Recap visas » d'Hubert (aucune donnée de projet réelle)
export const PDF_ESSAI = 'ESSAI-100-01__OBS__1765000000__ESSAI-100-01_reponse.pdf';
export const DONNEES_FICTIVES = {
  DOCS: [
    { k: 'ESSAI-100', i: '01', t: 'PLA', f: '100', z: 'A', s: 'obs', cir: 'mo', ti: 'Plan de coffrage fictif', rv: [{ s: 'obs', c: 'Remarque fictive', pj: [] }], num: '100', o: 'Autres' },
    { k: 'ESSAI-200', i: '02', t: 'ARM', f: '110', z: 'B', s: 'rej', cir: 'sas', ti: 'Armature fictive', rv: [{ s: 'rej', c: 'Refus fictif', pj: [] }], num: '200', o: 'Autres' }
  ],
  HIST: {}, HMETA: {}, LAST: { 'ESSAI-100': '01', 'ESSAI-200': '02' }, NAMES: ['Personne Fictive'], NCAB: {},
  PDFC: { 'ESSAI-100': [['01', 'S', 'MO', 'OBS', 'Commentaire fictif lu dans le PDF', 0, 2]] },
  HCAT: {}, PDFF: [PDF_ESSAI], BY: {}, PDFDEF: ''
};

// PDF minimal valide de deux pages (pour le seau de stockage)
export function pdfMinimal() {
  const objets = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>'
  ];
  let s = '%PDF-1.4\n', pos = [];
  objets.forEach((o, i) => { pos.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = s.length;
  s += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n` + pos.map(p => String(p).padStart(10, '0') + ' 00000 n \n').join('');
  s += `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(s, 'latin1');
}

// Serveur statique sur la racine du dépôt (la page telle que GitHub Pages la sert)
export function serveur() {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json' };
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    let f = path.join(RACINE, decodeURIComponent(u.pathname));
    if (!f.startsWith(RACINE)) { res.writeHead(403); return res.end(); }
    if (u.pathname.endsWith('/')) f = path.join(f, 'index.html');
    fs.readFile(f, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('introuvable'); }
      res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
      res.end(buf);
    });
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${srv.address().port}/`, ferme: () => srv.close() })));
}

// Fonctions internes de app.js (suivi partagé), extraites pour les tests unitaires
export function logiqueSuivi(API) {
  const src = lit('app.js');
  const debut = src.indexOf('const BASE = {}'), fin = src.indexOf('const attente = new Set()');
  if (debut < 0 || fin < 0) throw new Error('bloc du suivi introuvable dans app.js');
  return new Function('API', src.slice(debut, fin) + '; return { ecart, vide, applique, recoit, retient, us, BASE, BASE_T };')(API);
}

export async function lanceChromium() {
  const { chromium } = await import('playwright');
  return chromium.launch();
}
