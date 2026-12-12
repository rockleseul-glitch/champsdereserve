// Concurrence réelle : 8 threads, chacun avec sa propre connexion à une même base SQLite sur disque (WAL), exécutent le vrai moteur
// de réservation en même temps (barrière de démarrage). Contrairement aux tests séquentiels, les écritures se disputent réellement la base.
// ATTENTION : ceci valide la logique (contraintes SQL + lots atomiques) sous contention. Cela ne remplace PAS l'essai sur le vrai D1
// de Cloudflare (voir scripts/test-reel.mjs).
// Lancer : node scripts/test-concurrence-fichier.mjs
import { Worker } from 'node:worker_threads';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerD1 } from './d1-simule.mjs';

const dossier = mkdtempSync(join(tmpdir(), 'cdr-conc-'));
const fichier = join(dossier, 'base.sqlite');
const principal = creerD1({ fichier });
const raw = principal.raw;
raw.exec("INSERT INTO lots(filiere_id,produit_id,reference) VALUES (1,1,'LOT-CONC')");
raw.exec("INSERT INTO previsions(lot_id,qte_estimee,marge_securite,qte_annoncable) VALUES (1,100,0,100)");
raw.exec("INSERT INTO annonces(filiere_id,produit_id,lot_id,titre,unite,qte_annoncee,statut) VALUES (1,1,1,'Annonce concurrence','unité',30,'publiee')");
const ANNONCE = 1, THREADS = 8;
let ok = 0, ko = 0;
const verif = (c, nom, info = '') => { if (c) ok++; else { ko++; console.log('ÉCHEC :', nom, info); } };

async function ronde(tache, extra = {}) {
  const ctrl = new SharedArrayBuffer(8), c = new Int32Array(ctrl);
  const workers = [], fins = [];
  for (let id = 0; id < THREADS; id++) {
    const w = new Worker(new URL('./concurrence-worker.mjs', import.meta.url), { workerData: { fichier, id, tache, ctrl, annonceId: ANNONCE, ...extra } });
    workers.push(w);
    fins.push(new Promise((res, rej) => { w.once('message', res); w.once('error', rej); }));
  }
  while (Atomics.load(c, 0) < THREADS) await new Promise((r) => setTimeout(r, 5)); // tous prêts
  Atomics.store(c, 1, 1); Atomics.notify(c, 1); // départ simultané
  const res = (await Promise.all(fins)).flat();
  await Promise.all(workers.map((w) => w.terminate()));
  return res;
}
const q1 = (sql, ...a) => raw.prepare(sql).get(...a);
const coherence = (titre) => {
  const a = q1('SELECT qte_annoncee, qte_bloquee, qte_confirmee FROM annonces WHERE id = ?', ANNONCE);
  const attente = q1("SELECT COALESCE(SUM(quantite),0) AS n FROM reservations WHERE statut = 'en_attente'").n;
  const conf = q1("SELECT COALESCE(SUM(quantite),0) AS n FROM reservations WHERE statut IN ('confirmee','livree')").n;
  verif(a.qte_bloquee === attente, `${titre} : quantité bloquée = somme des demandes en attente`, `${a.qte_bloquee} vs ${attente}`);
  verif(a.qte_confirmee === conf, `${titre} : quantité confirmée = somme des réservations confirmées`, `${a.qte_confirmee} vs ${conf}`);
  verif(a.qte_bloquee + a.qte_confirmee <= a.qte_annoncee && a.qte_bloquee >= 0 && a.qte_confirmee >= 0, `${titre} : jamais de survente ni de stock négatif`, JSON.stringify(a));
  verif(q1('SELECT COUNT(*) AS n FROM (SELECT reservation_id, ancien FROM statuts_historique WHERE ancien IS NOT NULL GROUP BY reservation_id, ancien HAVING COUNT(*) > 1)').n === 0, `${titre} : aucune transition appliquée deux fois`);
  return a;
};

// ---- Ronde 1 : 8 threads × 14 demandes sur un stock de 30 (demande totale ≈ 224)
const r1 = await ronde('reserver', { nb: 14 });
const reussies = r1.filter((x) => x.ok), echecs = r1.filter((x) => !x.ok);
verif(r1.length === THREADS * 14, 'ronde 1 : toutes les demandes ont reçu une réponse', String(r1.length));
verif(echecs.every((x) => x.status === 409 && !x.inattendue), 'ronde 1 : les seuls refus sont des conflits de stock (409), aucune erreur inattendue', JSON.stringify(echecs.filter((x) => x.status !== 409 || x.inattendue).slice(0, 3)));
const somme = reussies.reduce((s, x) => s + x.quantite, 0);
let a = coherence('ronde 1');
verif(somme <= 30, 'ronde 1 : quantité acceptée ≤ stock annoncé (30)', `${somme}`);
verif(somme === a.qte_bloquee, 'ronde 1 : quantité acceptée = quantité bloquée en base', `${somme} vs ${a.qte_bloquee}`);
verif(new Set(reussies.map((x) => x.reference)).size === reussies.length && q1('SELECT COUNT(*) AS n FROM reservations').n === reussies.length, 'ronde 1 : une ligne par demande acceptée, références uniques');
verif(a.qte_annoncee - a.qte_bloquee === 0, 'ronde 1 : stock entièrement utilisé (pas de perte de quantité)', `reste ${a.qte_annoncee - a.qte_bloquee}`);
console.log(`  ronde 1 : ${reussies.length} demandes acceptées (${somme} unités sur 30), ${echecs.length} refusées`);

// ---- Ronde 2a : les 8 threads rejettent TOUS les mêmes réservations → chaque rejet n'a lieu qu'une fois
const refs = q1("SELECT 1") && raw.prepare("SELECT reference FROM reservations ORDER BY id").all().map((x) => x.reference);
const moitie = Math.floor(refs.length / 2), refsA = refs.slice(0, moitie), refsB = refs.slice(moitie);
const r2a = await ronde('meme-action', { refs: refsA });
const parRef = new Map();
for (const x of r2a) { if (x.ok) parRef.set(x.reference, (parRef.get(x.reference) || 0) + 1); }
verif(refsA.every((r) => parRef.get(r) === 1), 'ronde 2a : chaque réservation est rejetée exactement une fois malgré 8 threads simultanés', JSON.stringify([...parRef].filter(([, n]) => n !== 1)));
verif(r2a.filter((x) => !x.ok).every((x) => x.status === 409 && !x.inattendue), 'ronde 2a : les autres tentatives reçoivent un conflit (409)');
const libere = raw.prepare("SELECT COALESCE(SUM(quantite),0) AS n FROM reservations WHERE statut = 'rejetee'").get().n;
a = coherence('ronde 2a');
verif(libere === somme - raw.prepare("SELECT COALESCE(SUM(quantite),0) AS n FROM reservations WHERE statut <> 'rejetee'").get().n, 'ronde 2a : quantités libérées une seule fois');

// ---- Ronde 2b : actions contradictoires (confirmer / rejeter / annuler) sur les mêmes réservations
const r2b = await ronde('actions-melees', { refs: refsB });
verif(r2b.filter((x) => !x.ok).every((x) => x.status === 409 && !x.inattendue), 'ronde 2b : actions contradictoires → conflits 409 uniquement', JSON.stringify(r2b.filter((x) => !x.ok && (x.status !== 409 || x.inattendue)).slice(0, 3)));
for (const r of refsB) verif(['confirmee', 'rejetee', 'annulee'].includes(raw.prepare('SELECT statut FROM reservations WHERE reference = ?').get(r).statut), `ronde 2b : ${r} dans un état final valide`);
a = coherence('ronde 2b');

// ---- Ronde 3 : demandes et libérations en même temps (la quantité libérée est immédiatement réutilisable, sans dépasser le stock)
const libres = raw.prepare("SELECT reference FROM reservations WHERE statut = 'en_attente' ORDER BY id").all().map((x) => x.reference);
const avant3 = a;
const r3 = await ronde('melange', { nb: 12, refs: libres });
verif(r3.filter((x) => !x.ok).every((x) => [409].includes(x.status) && !x.inattendue), 'ronde 3 : seuls des conflits 409 (stock ou état) sont renvoyés', JSON.stringify(r3.filter((x) => !x.ok && (x.status !== 409 || x.inattendue)).slice(0, 3)));
a = coherence('ronde 3');
verif(q1('SELECT COUNT(*) AS n FROM reservations').n >= reussies.length, 'ronde 3 : aucune réservation perdue');
console.log(`  état final : annoncé ${a.qte_annoncee}, bloqué ${a.qte_bloquee}, confirmé ${a.qte_confirmee}`);

rmSync(dossier, { recursive: true, force: true });
console.log(`\nTests concurrence (8 threads, base partagée sur disque) : ${ok} réussis, ${ko} échec(s).`);
process.exit(ko ? 1 : 0);
