// Thread de travail du test de concurrence : ouvre SA PROPRE connexion à la base partagée et exécute le vrai moteur de réservation.
import { parentPort, workerData } from 'node:worker_threads';
import { creerD1 } from './d1-simule.mjs';
import * as M from '../src/moteur.js';

const { fichier, id, tache, ctrl, annonceId, refs, nb } = workerData;
const db = creerD1({ fichier, migrer: false, immediat: true });
const c = new Int32Array(ctrl);
Atomics.add(c, 0, 1); Atomics.notify(c, 0);
Atomics.wait(c, 1, 0); // barrière : tous les threads démarrent en même temps

const sortie = [];
const essai = async (nom, f) => { try { sortie.push({ nom, ok: true, ...(await f()) }); } catch (e) { sortie.push({ nom, ok: false, status: e.status || null, erreur: String(e.message || e).slice(0, 120), inattendue: !(e instanceof M.ErreurMetier) }); } };
const reserver = (i) => essai('reserver', async () => {
  const q = 1 + ((id * 7 + i * 3) % 3);
  const r = await M.creerReservation(db, { annonceId, quantite: q, contact: { nom: `T${id}-${i}`, telephone: `+22505${String(id).padStart(2, '0')}${String(i).padStart(4, '0')}${annonceId}` } });
  return { reference: r.reference, quantite: q };
});
const agir = (ref, action) => essai('agir', async () => ({ reference: ref, action, ...(await M.changerStatut(db, { reference: ref, action, acteurId: null })) }));

if (tache === 'reserver') for (let i = 0; i < nb; i++) await reserver(i);
else if (tache === 'meme-action') for (const ref of refs) await agir(ref, 'rejeter'); // tous les threads visent les mêmes réservations avec la même action
else if (tache === 'actions-melees') for (const [k, ref] of refs.entries()) await agir(ref, ['confirmer', 'rejeter', 'annuler'][(k + id) % 3]);
else if (tache === 'melange') {
  for (let i = 0; i < nb; i++) {
    if (id % 2 === 0) await reserver(i);
    else if (refs[i]) await agir(refs[i], i % 2 ? 'rejeter' : 'annuler');
  }
}
parentPort.postMessage(sortie);
