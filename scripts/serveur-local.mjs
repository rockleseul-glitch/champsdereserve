// Serveur local de démonstration et de test : le vrai Worker (src/index.js) au-dessus d'une base SQLite en mémoire
// (même schéma que D1) et des fichiers de public/. Aucune installation requise (Node 22+).
//   node scripts/serveur-local.mjs            → base vide (premier superviseur : voir README)
//   node scripts/serveur-local.mjs --demo     → base remplie de données de DÉMONSTRATION locales (jamais pour la production)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../src/index.js';
import { creerD1 } from './d1-simule.mjs';
import { hacher } from '../src/auth.js';
import { creerR2 } from './r2-simule.mjs';

const PUBLIC = resolve(fileURLToPath(new URL('../public/', import.meta.url)));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.json': 'application/json' };

// En-têtes de sécurité : on lit public/_headers (bloc /*) pour tester la même politique qu'en production.
async function entetesGlobaux() {
  const txt = await readFile(resolve(PUBLIC, '_headers'), 'utf8'), h = {};
  let bloc = null;
  for (const l of txt.split('\n')) { if (/^\S/.test(l)) bloc = l.trim(); else if (bloc === '/*' && l.includes(':')) { const i = l.indexOf(':'); h[l.slice(0, i).trim()] = l.slice(i + 1).trim(); } }
  return h;
}
const GLOBAUX = await entetesGlobaux();

export async function demarrer({ port = Number(process.env.PORT) || 8787, demo = false } = {}) {
  const db = creerD1(), r2 = creerR2();
  const env = { DB: db, PHOTOS: r2, ...(process.env.ENVIRONNEMENT ? { ENVIRONNEMENT: process.env.ENVIRONNEMENT } : {}), ASSETS: { fetch: async (req) => {
    let p = decodeURIComponent(new URL(req.url).pathname); if (p.endsWith('/')) p += 'index.html';
    const f = resolve(PUBLIC, '.' + p);
    if (f !== PUBLIC && !f.startsWith(PUBLIC + sep)) return new Response('Interdit', { status: 403 });
    try { return new Response(await readFile(f), { headers: { 'Content-Type': MIME[extname(f)] || 'application/octet-stream', ...GLOBAUX } }); }
    catch { return new Response('Introuvable', { status: 404, headers: GLOBAUX }); }
  } } };
  const srv = http.createServer(async (rq, rs) => {
    const chunks = []; for await (const c of rq) chunks.push(c);
    const base = 'http://' + rq.headers.host;
    const r = await worker.fetch(new Request(base + rq.url, { method: rq.method, headers: rq.headers, body: ['GET', 'HEAD'].includes(rq.method) ? undefined : Buffer.concat(chunks) }), env);
    const en = {}; r.headers.forEach((v, k) => { en[k] = v; });
    // En http local, le cookie « Secure » ne serait pas renvoyé par tous les navigateurs : on l'enlève ici seulement.
    const sc = r.headers.get('Set-Cookie'); if (sc) en['set-cookie'] = sc.replace('; Secure', '');
    rs.writeHead(r.status, en); rs.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise((ok) => srv.listen(port, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${srv.address().port}`;
  if (demo) await donneesDemo(db, url);
  return { srv, db, r2, url, fermer: () => new Promise((ok) => srv.close(ok)) };
}

// Données de DÉMONSTRATION (locales, en mémoire) : comptes, un lot et des annonces à l'image de la maquette.
async function donneesDemo(db, url) {
  const h = await hacher('Superviseur-Demo-1');
  db.raw.prepare("INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel,principal) VALUES ('superviseur@demo.local','Superviseur démo',3,?,?,1)").run(h.hash, h.sel);
  let cookie = '';
  const appel = async (m, c, b) => { const r = await fetch(url + c, { method: m, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: b ? JSON.stringify(b) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
  const comme = async (id, mdp) => { cookie = ''; await appel('POST', '/api/auth/connexion', { identifiant: id, motDePasse: mdp }); };
  await comme('superviseur@demo.local', 'Superviseur-Demo-1');
  await appel('POST', '/api/superviseur/utilisateurs', { role: 'technicien', nom: 'Technicien démo', identifiant: 'technicien@demo.local', motDePasse: 'Technicien-Demo-1' });
  cookie = ''; await appel('POST', '/api/auth/inscription', { nom: 'Partenaire démo', identifiant: 'partenaire@demo.local', motDePasse: 'Partenaire-Demo-1', structure: 'Ferme démo', promoteur: 'Promoteur démo', telephone: '0707070707', localite: 'Localité démo' });
  await comme('technicien@demo.local', 'Technicien-Demo-1');
  const lots = [['LOT-A-CLARIAS', 1, 5600, 600, '2027-01-20', 'Alevins Clarias', 5000, 'Clarias gariepinus'], ['LOT-A-TILAPIA', 1, 3300, 300, '2027-01-05', 'Alevins Tilapia', 3000, 'Oreochromis niloticus'], ['LOT-P-CLARIAS', 2, 900, 100, '2026-12-01', 'Poissons marchands Clarias', 800, 'Clarias gariepinus']];
  const ids = [];
  for (const [ref, prod, est, marge, date, titre, q, espece] of lots) {
    const lot = await appel('POST', '/api/lots', { produit_id: prod, reference: ref });
    await appel('POST', '/api/previsions', { lot_id: lot.id, qte_estimee: est, marge_securite: marge, date_dispo_prevue: date });
    ids.push((await appel('POST', '/api/propositions', { lot_id: lot.id, titre, qte_annoncee: q, espece })).id);
  }
  await comme('superviseur@demo.local', 'Superviseur-Demo-1');
  await appel('PUT', '/api/superviseur/parametres', { contact_telephone: '0707070700', conditions_retrait_defaut: 'Retrait à la ferme Fleurichamps, sur rendez-vous (démo).', delai_traitement_heures: '48' });
  await appel('PATCH', `/api/superviseur/annonces/${ids[0]}`, { prix: 150 }); await appel('PATCH', `/api/superviseur/annonces/${ids[1]}`, { prix: 120 });
  await appel('PATCH', `/api/superviseur/annonces/${ids[2]}`, { prix: 2000, qte_reelle: 650 });
  for (const id of ids) await appel('POST', `/api/superviseur/annonces/${id}/statut`, { action: 'publier' });
  cookie = '';
  const res = [];
  for (const [n, q, tel] of [['Client A', 1000, '0501020301'], ['Client B', 1500, '0501020302'], ['Client C', 500, '0501020303']]) res.push(await appel('POST', '/api/reservations', { annonce_id: ids[0], quantite: q, nom: n, telephone: tel, localite: 'Abidjan' }));
  await comme('superviseur@demo.local', 'Superviseur-Demo-1');
  await appel('POST', `/api/superviseur/reservations/${res[1].reference}/action`, { action: 'confirmer' });
  await appel('POST', `/api/superviseur/reservations/${res[2].reference}/action`, { action: 'confirmer' });
  console.log('Données de démonstration chargées. Comptes : superviseur@demo.local / Superviseur-Demo-1 · technicien@demo.local / Technicien-Demo-1 · partenaire@demo.local / Partenaire-Demo-1');
  console.log('Suivi de démonstration : référence', res[2].reference, 'code', res[2].codeSuivi);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { url } = await demarrer({ demo: process.argv.includes('--demo') });
  console.log('Champ de Réserve (local) : ' + url);
}
