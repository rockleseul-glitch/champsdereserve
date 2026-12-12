// Thread de travail : sa propre connexion à la base partagée ; tente des connexions (vrai Worker) ou des créneaux bruts.
import { parentPort, workerData } from 'node:worker_threads';
import { creerD1 } from './d1-simule.mjs';
import worker from '../src/index.js';
import * as L from '../src/limites.js';
const { fichier, id, tache, ctrl, nb, ancienne } = workerData;
const db = creerD1({ fichier, migrer: false, immediat: true });
const env = { DB: db, ASSETS: { fetch: async () => new Response('asset') } };
const c = new Int32Array(ctrl); Atomics.add(c, 0, 1); Atomics.notify(c, 0); Atomics.wait(c, 1, 0);
// Ancien algorithme (phase 6) : compter PUIS enregistrer, deux requêtes séparées. Sert de contrôle négatif.
const ancien = async (portee, cle, max) => { const n = (await db.prepare("SELECT COUNT(*) AS n FROM limites WHERE portee = ? AND cle = ? AND cree_le > datetime('now','-15 minutes')").bind(portee, cle).first()).n; if (n >= max) throw Object.assign(new Error('429'), { status: 429 }); await new Promise((r) => setTimeout(r, 0)); await db.prepare('INSERT INTO limites(portee,cle) VALUES (?,?)').bind(portee, cle).run(); return 1; };
const sortie = [];
for (let i = 0; i < nb; i++) {
  try {
    if (tache === 'creneaux') { await (ancienne ? ancien : L.reserver)(...(ancienne ? ['p', 'k', 5] : [db, 'p', 'k', 5, 15, 'trop'])); sortie.push(200); }
    else {
      const r = await worker.fetch(new Request('https://t.local/api/auth/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' }, body: JSON.stringify({ identifiant: 'cible@test', motDePasse: 'faux-' + id + '-' + i }) }), env);
      sortie.push(r.status);
    }
  } catch (e) { sortie.push(e.status || 500); }
}
parentPort.postMessage(sortie);
