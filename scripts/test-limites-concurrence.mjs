// Concurrence réelle du limiteur : 8 threads, chacun avec SA connexion à une base SQLite partagée sur disque, démarrent ensemble.
// Valide la LOGIQUE d'atomicité (une instruction unique). Ne remplace pas l'essai sur le vrai D1 (npm run test:reel) :
// la garantie sur D1 repose sur sa documentation (une base = un fil d'exécution, requêtes traitées une à la fois).
import { Worker } from 'node:worker_threads';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerD1 } from './d1-simule.mjs';
import { hacher } from '../src/auth.js';
const THREADS = 8, NB = 12;
let ok = 0, ko = 0; const verif = (c, n, i = '') => { if (c) ok++; else { ko++; console.log('ÉCHEC :', n, i); } };
async function ronde(tache, ancienne = false) {
  const fichier = join(mkdtempSync(join(tmpdir(), 'cdr-lim-')), 'base.sqlite'), d = creerD1({ fichier });
  const h = await hacher('Mot-De-Passe-Correct-1');
  d.raw.prepare("INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel) VALUES ('cible@test','Cible',1,?,?)").run(h.hash, h.sel);
  const ctrl = new SharedArrayBuffer(8), c = new Int32Array(ctrl), ws = [], fins = [];
  for (let id = 0; id < THREADS; id++) { const w = new Worker(new URL('./limites-worker.mjs', import.meta.url), { workerData: { fichier, id, tache, ctrl, nb: NB, ancienne } }); ws.push(w); fins.push(new Promise((r, j) => { w.once('message', r); w.once('error', j); })); }
  while (Atomics.load(c, 0) < THREADS) await new Promise((r) => setTimeout(r, 5));
  Atomics.store(c, 1, 1); Atomics.notify(c, 1);
  const res = (await Promise.all(fins)).flat(); await Promise.all(ws.map((w) => w.terminate()));
  return { res, d };
}
// 1) créneaux bruts : 96 demandes simultanées pour 5 places
let { res } = await ronde('creneaux');
verif(res.filter((s) => s === 200).length === 5 && res.filter((s) => s === 429).length === THREADS * NB - 5, `créneaux : exactement 5 accordés sur ${THREADS * NB} demandes simultanées`, JSON.stringify([res.filter((s) => s === 200).length]));
// 2) connexions : 96 tentatives simultanées (mauvais mots de passe) sur un même couple IP + identifiant : 5 essais vérifiés au plus
let r2 = await ronde('connexion');
const n401 = r2.res.filter((s) => s === 401).length, n429 = r2.res.filter((s) => s === 429).length;
verif(n401 === 5 && n429 === THREADS * NB - 5, `connexion : exactement 5 essais autorisés, ${n429} refusés (429), aucune autre réponse`, JSON.stringify({ n401, n429, autres: r2.res.filter((s) => s !== 401 && s !== 429) }));
verif(r2.d.raw.prepare("SELECT COUNT(*) AS n FROM limites WHERE portee = 'login-ip-id'").get().n === 5 && r2.d.raw.prepare('SELECT COUNT(*) AS n FROM tentatives_connexion').get().n === 5, 'compteurs en base : 5 lignes, la table ne grossit pas sous attaque');
console.log(`Tests limiteur sous contention : ${ok} réussis, ${ko} échec(s).`);
if (process.argv.includes('--controle-negatif')) { // à lancer à la main : prouve que le test détecte l'ancienne faille
  const neg = await ronde('creneaux', true); const acc = neg.res.filter((s) => s === 200).length;
  console.log(`Contrôle négatif (ancien algorithme compter-puis-écrire) : ${acc} créneaux accordés pour une limite de 5 → ${acc > 5 ? 'faille détectée (attendu)' : 'faille non reproduite cette fois'}`);
}
process.exit(ko ? 1 : 0);
