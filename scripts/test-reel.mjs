// ESSAI EN ENVIRONNEMENT RÉEL : à lancer contre un Worker DÉPLOYÉ (vrai D1, vrai R2, vraie concurrence réseau).
// Ce script n'a PAS pu être exécuté par le développeur (aucun accès à un compte Cloudflare) : sa réussite est la condition de validation.
//
// PROTECTIONS (phase 6.1) — ce script CRÉE des données d'essai (lot « ESSAI-… », annonce, réservations, photo) :
//   • Il lit l'environnement déclaré par le Worker (/api/sante → variable ENVIRONNEMENT). Le mode complet est REFUSÉ si ce n'est pas
//     « preproduction » ou « test » (production, « inconnu » ou absent = refus). Rien n'est écrit avant ce contrôle.
//   • Sur la production, seul le mode LECTURE SEULE est possible : npm run verifier:production (aucune donnée créée ni modifiée,
//     hormis une session de connexion et son entrée au journal).
//   • En mode complet, les données d'essai sont supprimées au début et à la fin (route réservée aux environnements d'essai).
//
//   Préproduction : BASE_URL=https://…preprod… SUP_ID='identifiant' SUP_MDP='mot de passe' npm run test:reel
//   Production    : BASE_URL=https://…         SUP_ID='identifiant' SUP_MDP='mot de passe' npm run verifier:production
import { readFileSync } from 'node:fs';
const BASE = (process.env.BASE_URL || '').replace(/\/$/, ''), SUP_ID = process.env.SUP_ID, SUP_MDP = process.env.SUP_MDP;
if (!(process.env.ALLOW_HTTP ? /^https?:\/\//.test(BASE) : /^https:\/\//.test(BASE)) || !SUP_ID || !SUP_MDP) { console.error('Variables requises : BASE_URL (https://…), SUP_ID, SUP_MDP'); process.exit(2); }
const LECTURE_SEULE = process.argv.includes('--lecture-seule');
const sante = await fetch(BASE + '/api/sante').then((r) => r.json()).catch(() => null);
const ENV_DECLAREE = sante && sante.environnement;
console.log(`Cible : ${BASE} · environnement déclaré par le Worker : « ${ENV_DECLAREE || 'injoignable'} » · mode : ${LECTURE_SEULE ? 'lecture seule' : 'complet (écrit des données d\'essai)'}`);
if (!sante) { console.error('✖ /api/sante injoignable : vérifiez BASE_URL. Aucune requête d\'écriture envoyée.'); process.exit(2); }
if (!LECTURE_SEULE && !['test', 'preproduction'].includes(ENV_DECLAREE)) {
  console.error(`✖ REFUS : le mode complet crée des données et n'est autorisé que sur un environnement « preproduction » ou « test » (celui-ci déclare « ${ENV_DECLAREE} »).`);
  console.error('  Pour contrôler la production sans rien écrire : npm run verifier:production. Pour un essai complet : déployez la préproduction (docs/05, §Préproduction).');
  process.exit(2);
}
let ok = 0, ko = 0; const verif = (c, n, i = '') => { if (c) { ok++; console.log('  ✔', n); } else { ko++; console.log('  ✖ ÉCHEC :', n, i); } };
let cookie = '';
async function appel(m, ch, corps, { brut, sansCookie } = {}) {
  const h = { ...(sansCookie || !cookie ? {} : { Cookie: cookie }) };
  let body; if (brut) body = brut; else if (corps !== undefined) { h['Content-Type'] = 'application/json'; body = JSON.stringify(corps); }
  const r = await fetch(BASE + ch, { method: m, headers: h, body });
  const sc = r.headers.getSetCookie?.() || []; if (sc.length && m === 'POST' && ch.endsWith('/connexion')) cookie = sc[0].split(';')[0];
  const buf = new Uint8Array(await r.arrayBuffer()); let d = {}; try { d = JSON.parse(new TextDecoder().decode(buf)); } catch { /* binaire */ }
  return { s: r.status, d, h: r.headers, b: buf };
}
const fx = (n) => new Uint8Array(readFileSync(new URL('./fixtures/' + n, import.meta.url)));

console.log('1. Connexion et diagnostic');
const c = await appel('POST', '/api/auth/connexion', { identifiant: SUP_ID, motDePasse: SUP_MDP });
verif(c.s === 200 && cookie, 'connexion du superviseur', JSON.stringify(c.d));
const dg = await appel('GET', '/api/superviseur/diagnostic');
verif(dg.s === 200 && dg.d.schema?.ok === true, 'schéma D1 complet (tables, déclencheurs, index, vues)', JSON.stringify(dg.d.schema));
verif(Array.isArray(dg.d.migrations) && dg.d.migrations.length >= 5, 'migrations 0001 à 0005 enregistrées (wrangler d1 migrations apply ou rattrapage docs/06)', JSON.stringify(dg.d.migrations));
verif(dg.d.r2?.lie === true && dg.d.r2?.aller_retour === true, 'R2 : écriture, lecture et suppression réelles', JSON.stringify(dg.d.r2));
verif(dg.d.ip_visible === true, 'adresse IP fournie par Cloudflare (CF-Connecting-IP)');
verif(dg.d.secrets?.IP_SALT === true, 'secret IP_SALT défini');
const hd = await fetch(BASE + '/'); const csp = hd.headers.get('content-security-policy') || '';
verif(/default-src 'self'/.test(csp) && /frame-ancestors 'none'/.test(csp) && hd.headers.get('x-content-type-options') === 'nosniff', '_headers pris en compte : politique de sécurité du contenu présente sur les pages');
verif(!!(await fetch(BASE + '/connexion.html')).ok && (await fetch(BASE + '/api/sante')).ok, 'pages statiques et /api/sante accessibles');

console.log('2. Permissions réelles (visiteur sans cookie)');
verif((await appel('GET', '/api/superviseur/reservations', undefined, { sansCookie: true })).s === 401, 'API superviseur sans session : 401');
verif((await appel('GET', '/api/superviseur/diagnostic', undefined, { sansCookie: true })).s === 401, 'diagnostic sans session : 401');
verif((await appel('POST', '/api/superviseur/maintenance', {}, { sansCookie: true })).s === 401, 'maintenance sans session : 401');

if (LECTURE_SEULE) {
  const pub = await appel('GET', '/api/annonces', undefined, { sansCookie: true });
  verif(pub.s === 200 && Array.isArray(pub.d), 'catalogue public lisible');
  const cfg = await appel('GET', '/api/config', undefined, { sansCookie: true }); verif(cfg.s === 200, 'configuration publique lisible');
  console.log(`\nContrôle en lecture seule : ${ok} réussis, ${ko} échec(s).`); process.exit(ko ? 1 : 0);
}
console.log('2b. Nettoyage préalable des restes d\'essais précédents');
const net0 = await appel('POST', '/api/superviseur/nettoyage-essai', {});
verif(net0.s === 200, 'nettoyage préalable (lots ESSAI-… seulement)', JSON.stringify(net0.d));
console.log('3. Photos : D1 + R2 réels');
const ts = Date.now(), ref = 'ESSAI-' + ts;
const lot = await appel('POST', '/api/lots', { produit_id: 1, reference: ref });
await appel('POST', '/api/previsions', { lot_id: lot.d.id, qte_estimee: 100, marge_securite: 0, date_dispo_prevue: '2027-12-31' });
const prop = await appel('POST', '/api/propositions', { lot_id: lot.d.id, titre: 'ESSAI ' + ref, qte_annoncee: 30 });
const pub = await appel('POST', `/api/superviseur/annonces/${prop.d.id}/statut`, { action: 'publier' });
verif(prop.s === 201 && pub.s === 200, 'annonce d\'essai créée et publiée (30 unités)', JSON.stringify([prop.d, pub.d]));
const AID = prop.d.id;
const fd = new FormData(); fd.append('grand', new Blob([fx('photo.jpg')], { type: 'image/jpeg' }), 'g.jpg'); fd.append('mini', new Blob([fx('mini.jpg')], { type: 'image/jpeg' }), 'm.jpg');
const up = await appel('POST', `/api/superviseur/annonces/${AID}/photos`, undefined, { brut: fd });
verif(up.s === 201 && up.d.photos?.length === 1, 'téléversement réel vers R2', JSON.stringify(up.d));
const pid = up.d.id;
const img = await appel('GET', `/api/photos/${pid}/grand`, undefined, { sansCookie: true });
verif(img.s === 200 && img.h.get('content-type') === 'image/jpeg' && img.b.length === fx('photo.jpg').length, 'image publique relue depuis R2 (octets identiques)');
verif(img.h.get('x-content-type-options') === 'nosniff' && /sandbox/.test(img.h.get('content-security-policy') || ''), 'en-têtes de service de l\'image');
const bad = new FormData(); bad.append('grand', new Blob([new TextEncoder().encode('pas une image '.repeat(40))], { type: 'image/jpeg' }), 'x.jpg');
verif((await appel('POST', `/api/superviseur/annonces/${AID}/photos`, undefined, { brut: bad })).s === 415, 'faux fichier image refusé (415)');
const cat = await appel('GET', '/api/annonces', undefined, { sansCookie: true });
verif(cat.d.find((a) => a.id === AID)?.photos?.length === 1, 'catalogue public : photo visible');
const del = await appel('DELETE', `/api/superviseur/photos/${pid}`);
verif(del.s === 200 && (await appel('GET', `/api/photos/${pid}/grand`, undefined, { sansCookie: true })).s === 404, 'suppression : photo introuvable ensuite');
verif((await appel('POST', '/api/superviseur/maintenance', {})).d.photos?.orphelins === 0, 'maintenance : aucun objet R2 orphelin après suppression');

console.log('4. Réservations simultanées (vraie concurrence sur D1)');
const limAvant = (await appel('GET', '/api/superviseur/parametres')).d.limite_reservations_ip_heure || '';
await appel('PUT', '/api/superviseur/parametres', { limite_reservations_ip_heure: '1000' });
const N = 60, tels = Array.from({ length: N }, (_, i) => `+2250599${String(ts % 10000).padStart(4, '0')}${String(i).padStart(2, '0')}`.slice(0, 14));
const qtes = Array.from({ length: N }, (_, i) => 1 + (i % 3));
const rs = await Promise.all(tels.map((t, i) => appel('POST', '/api/reservations', { annonce_id: AID, quantite: qtes[i], nom: 'Essai ' + i, telephone: t }, { sansCookie: true })));
const acceptees = rs.map((r, i) => ({ r, q: qtes[i] })).filter((x) => x.r.s === 201), refus = rs.filter((r) => r.s !== 201);
const somme = acceptees.reduce((s, x) => s + x.q, 0);
verif(refus.every((r) => r.s === 409 || r.s === 429), 'refus uniquement par conflit de stock (409) ou limitation (429)', JSON.stringify(refus.filter((r) => ![409, 429].includes(r.s)).map((r) => [r.s, r.d.erreur]).slice(0, 3)));
const tb = (await appel('GET', '/api/superviseur/tableau-de-bord')).d.annonces.find((a) => a.id === AID);
verif(somme <= 30, `aucune survente : ${somme} unités acceptées pour 30 annoncées`);
verif(tb.qte_en_attente === somme && tb.qte_restante === 30 - somme, 'stock en base cohérent avec les réponses reçues', JSON.stringify(tb));
console.log(`     (${acceptees.length} demandes acceptées, ${refus.length} refusées)`);
const refs = acceptees.map((x) => x.r.d.reference);
const rej = await Promise.all(refs.flatMap((r) => [1, 2, 3].map(() => appel('POST', `/api/superviseur/reservations/${r}/action`, { action: 'rejeter', motif: 'Essai concurrence' }))));
const parRef = refs.map((_, i) => rej.slice(i * 3, i * 3 + 3).filter((x) => x.s === 200).length);
verif(parRef.every((n) => n === 1), 'chaque réservation rejetée exactement une fois malgré 3 requêtes simultanées', JSON.stringify(parRef));
const tb2 = (await appel('GET', '/api/superviseur/tableau-de-bord')).d.annonces.find((a) => a.id === AID);
verif(tb2.qte_en_attente === 0 && tb2.qte_restante === 30, 'quantités entièrement libérées après rejet (stock de départ retrouvé)', JSON.stringify(tb2));
await appel('PUT', '/api/superviseur/parametres', { limite_reservations_ip_heure: limAvant });

console.log('5. Limitation (depuis cette IP)');
const pas = []; for (let i = 0; i < 7; i++) pas.push((await appel('POST', '/api/suivi', { reference: 'R-ESSAI2', code: 'FAUX-FAUX' }, { sansCookie: true })).s);
verif(pas.slice(0, 5).every((s) => s === 404) && pas[5] === 429, 'suivi : bloqué après 5 échecs de cette IP', JSON.stringify(pas));

console.log('6. Nettoyage');
const net1 = await appel('POST', '/api/superviseur/nettoyage-essai', {});
verif(net1.s === 200 && net1.d.lots >= 1, `données d'essai ${ref} supprimées (lots ESSAI-… uniquement)`, JSON.stringify(net1.d));
const dg2 = await appel('GET', '/api/superviseur/diagnostic');
console.log('   échecs 24 h :', JSON.stringify(dg2.d.echecs_24h));
console.log(`\nEssai en environnement réel : ${ok} réussis, ${ko} échec(s).`); process.exit(ko ? 1 : 0);
