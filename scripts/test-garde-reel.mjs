// Garde-fous de `npm run test:reel` et `npm run verifier:production`, joués contre un serveur local qui DÉCLARE son environnement.
// Vérifie surtout ce qui compte : en production, rien n'est créé ni modifié dans les données métier.
import { spawn } from 'node:child_process';
import { demarrer } from './serveur-local.mjs';
let ok = 0, ko = 0; const verif = (c, n, i = '') => { if (c) ok++; else { ko++; console.log('ÉCHEC :', n, i); } };
const TABLES = ['lots', 'previsions', 'annonces', 'annonce_photos', 'reservations', 'reservation_contacts', 'statuts_historique', 'corrections', 'produits', 'parametres', 'commerce_historique', 'notifications'];
const instantane = (db) => JSON.stringify(TABLES.map((t) => [t, db.raw.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, db.raw.prepare(`SELECT COALESCE(SUM(LENGTH(CAST(rowid AS TEXT))),0) AS h FROM ${t}`).get().h]));
const lancer = (url, args) => new Promise((res) => {
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', new URL('./test-reel.mjs', import.meta.url).pathname, ...args], { env: { ...process.env, ALLOW_HTTP: '1', BASE_URL: url, SUP_ID: 'superviseur@demo.local', SUP_MDP: 'Superviseur-Demo-1' } });
  let sortie = ''; p.stdout.on('data', (d) => (sortie += d)); p.stderr.on('data', (d) => (sortie += d)); p.on('close', (code) => res({ code, sortie }));
});
async function scenario(env, args, attendu) {
  if (env === undefined) delete process.env.ENVIRONNEMENT; else process.env.ENVIRONNEMENT = env;
  const S = await demarrer({ port: 0, demo: true }); const avant = instantane(S.db); const nbEcritures = { n: 0 };
  const r = await lancer(S.url, args); const apres = instantane(S.db); await S.fermer(); return { r, avant, apres, S, nbEcritures };
}
console.log('1. Mode complet refusé hors préproduction/test, avant toute écriture');
for (const [env, nom] of [[undefined, 'environnement non déclaré (« inconnu »)'], ['production', 'production'], ['Production', 'production (casse différente)'], ['preprod', 'valeur approximative « preprod »'], ['', 'valeur vide']]) {
  const x = await scenario(env, [], 2);
  verif(x.r.code === 2 && /REFUS/.test(x.r.sortie) && x.avant === x.apres, `${nom} : refus (code 2), aucune donnée métier touchée`, `${x.r.code} ${x.r.sortie.slice(-200)}`);
  verif(!/✔/.test(x.r.sortie), `${nom} : aucun contrôle exécuté après le refus`);
}
console.log('2. Production en lecture seule : aucune donnée métier créée ni modifiée');
const lec = await scenario('production', ['--lecture-seule']);
verif(/mode : lecture seule/.test(lec.r.sortie) && /Contrôle en lecture seule/.test(lec.r.sortie), 'le mode lecture seule s\'annonce et se termine seul');
verif(lec.avant === lec.apres, 'production, lecture seule : lots, annonces, réservations, produits, paramètres, historique inchangés');
verif(!/ESSAI-/.test(lec.r.sortie) && !/Photos : D1/.test(lec.r.sortie) && !/Concurrence/.test(lec.r.sortie), 'production, lecture seule : les sections qui créent des données ne sont pas atteintes');
verif(lec.r.code === 1 && (lec.r.sortie.match(/ÉCHEC/g) || []).length === 3, 'les 3 seuls échecs sont ceux de l\'infrastructure absente en local (migrations non suivies, IP Cloudflare, IP_SALT)', String((lec.r.sortie.match(/ÉCHEC[^\n]*/g) || []).join(' | ')));
console.log('3. Préproduction : essai complet autorisé, puis nettoyage des données d\'essai');
const pre = await scenario('preproduction', []);
verif(/mode : complet/.test(pre.r.sortie) && !/REFUS/.test(pre.r.sortie) && /Photos : D1/.test(pre.r.sortie), 'préproduction : le mode complet s\'exécute');
verif(pre.avant === pre.apres, 'préproduction : après l\'essai, les données d\'essai ont été supprimées (état métier identique à l\'état initial)');
verif((pre.r.sortie.match(/ÉCHEC/g) || []).length === 3 && /✔ données d'essai/.test(pre.r.sortie), 'préproduction : seuls les 3 échecs d\'infrastructure attendus en local ; nettoyage final réussi');
console.log(`\nTests garde-fous test:reel : ${ok} réussis, ${ko} échec(s).`); process.exit(ko ? 1 : 0);
