// Tests de bout en bout : Worker + moteur + base simulée. Lancer : node scripts/test-moteur.mjs
import worker from '../src/index.js';
import { creerD1 } from './d1-simule.mjs';
import { hacher } from '../src/auth.js';
import { instructionsTransition, alea } from '../src/moteur.js';

const db = creerD1();
const env = { DB: db, ASSETS: { fetch: async () => new Response('asset') } };
let ok = 0, ko = 0;
const verif = (cond, nom, info = '') => { if (cond) ok++; else { ko++; console.log('ÉCHEC :', nom, info); } };

class Client {
  constructor() { this.cookie = ''; }
  async appel(methode, chemin, corps) {
    const r = await worker.fetch(new Request('https://t.local' + chemin, { method: methode, headers: { 'Content-Type': 'application/json', ...(this.cookie ? { Cookie: this.cookie } : {}) }, body: corps ? JSON.stringify(corps) : undefined }), env);
    const sc = r.headers.get('Set-Cookie'); if (sc) this.cookie = sc.split(';')[0].replace(/session=$/, '') ? sc.split(';')[0] : '';
    return { s: r.status, d: await r.json().catch(() => ({})) };
  }
  get(c) { return this.appel('GET', c); } post(c, b = {}) { return this.appel('POST', c, b); }
}
const connecter = async (id, mdp) => { const c = new Client(); const r = await c.post('/api/auth/connexion', { identifiant: id, motDePasse: mdp }); verif(r.s === 200, 'connexion ' + id, r.d.erreur); return c; };
const coherent = async (nom) => { // invariant : les compteurs d'annonces = somme des réservations
  const l = (await db.prepare(`SELECT a.id, a.qte_bloquee b, a.qte_confirmee c, a.qte_livree l,
    COALESCE((SELECT SUM(quantite) FROM reservations r WHERE r.annonce_id=a.id AND r.statut='en_attente'),0) sb,
    COALESCE((SELECT SUM(quantite) FROM reservations r WHERE r.annonce_id=a.id AND r.statut IN ('confirmee','livree')),0) sc,
    COALESCE((SELECT SUM(quantite) FROM reservations r WHERE r.annonce_id=a.id AND r.statut='livree'),0) sl FROM annonces a`).all()).results;
  verif(l.every((x) => x.b === x.sb && x.c === x.sc && x.l === x.sl), 'cohérence des compteurs : ' + nom, JSON.stringify(l));
};

// --- Comptes
const h = await hacher('SuperMotDePasse-1');
db.raw.prepare("INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel) VALUES ('sup@test','Superviseur Test',3,?,?)").run(h.hash, h.sel);
const sup = await connecter('sup@test', 'SuperMotDePasse-1');
verif((await sup.post('/api/superviseur/utilisateurs', { role: 'technicien', nom: 'Tech Test', identifiant: 'tech@test', motDePasse: 'MotDePasseTech-1' })).s === 201, 'création technicien');
verif((await sup.post('/api/superviseur/utilisateurs', { role: 'superviseur', nom: 'X', identifiant: 'x@test', motDePasse: 'MotDePasseTech-1' })).s === 400, 'pas de création de superviseur par l\'API');
const tech = await connecter('tech@test', 'MotDePasseTech-1');
verif((await new Client().post('/api/auth/inscription', { nom: 'Partenaire Un', identifiant: 'p1@test', motDePasse: 'motdepasse1', structure: 'Ferme 1', telephone: '+22890000001' })).s === 201, 'inscription partenaire');
const part = await connecter('p1@test', 'motdepasse1');

// --- Technicien : lot, prévision, proposition
const lot = await tech.post('/api/lots', { produit_id: 1, reference: 'LOT-TEST-1' });
verif(lot.s === 201, 'création lot');
verif((await tech.post('/api/propositions', { lot_id: lot.d.id, titre: 'Alevins test', qte_annoncee: 100 })).s === 400, 'proposition sans prévision refusée');
const prev = await tech.post('/api/previsions', { lot_id: lot.d.id, qte_estimee: 5600, marge_securite: 600, date_dispo_prevue: '2027-01-20' });
verif(prev.d.qte_annoncable === 5000, 'quantité annonçable = estimée − marge');
verif((await tech.post('/api/propositions', { lot_id: lot.d.id, titre: 'Alevins test', qte_annoncee: 5001 })).s === 400, 'proposition > quantité annonçable refusée');
const prop = await tech.post('/api/propositions', { lot_id: lot.d.id, titre: 'Alevins test', qte_annoncee: 5000, prix: 150 });
verif(prop.s === 201, 'proposition créée');
const aid = prop.d.id;
verif((await new Client().post('/api/reservations', { annonce_id: aid, quantite: 10, nom: 'Zed Zed', telephone: '22890000009' })).s === 409, 'réservation sur annonce non publiée refusée');
verif((await tech.post(`/api/superviseur/annonces/${aid}/statut`, { action: 'publier' })).s === 403, 'le technicien ne peut pas publier');
verif((await sup.post(`/api/superviseur/annonces/${aid}/statut`, { action: 'publier' })).s === 200, 'publication par le superviseur');

// --- Scénario du cahier : 5 000 alevins, A=1000 (attente), B=1500, C=500 confirmés
const visiteur = () => new Client();
const reserver = (c, q, n, t) => c.post('/api/reservations', { annonce_id: aid, quantite: q, nom: n, telephone: t, localite: 'Loc' });
const A = await reserver(visiteur(), 1000, 'Client A', '22890000011');
const B = await reserver(visiteur(), 1500, 'Client B', '22890000012');
const C = await reserver(visiteur(), 500, 'Client C', '22890000013');
verif([A, B, C].every((x) => x.s === 201 && /^R-/.test(x.d.reference) && x.d.codeSuivi), 'trois réservations créées');
const restant = async () => (await new Client().get(`/api/annonces/${aid}`)).d.qte_restante;
verif(await restant() === 2000, 'restant 2000 dès la création (demandes bloquées)', await restant());
verif((await sup.post(`/api/superviseur/reservations/${B.d.reference}/action`, { action: 'confirmer' })).s === 200, 'confirmation B');
verif((await sup.post(`/api/superviseur/reservations/${C.d.reference}/action`, { action: 'confirmer' })).s === 200, 'confirmation C');
verif(await restant() === 2000, 'restant inchangé après confirmation (pas de double déduction)');
await coherent('après confirmations');

// Dépassement et double confirmation
verif((await reserver(visiteur(), 2001, 'Client D', '22890000014')).s === 409, 'demande > restant refusée');
verif((await sup.post(`/api/superviseur/reservations/${B.d.reference}/action`, { action: 'confirmer' })).s === 409, 'double confirmation refusée');
verif(await restant() === 2000, 'restant inchangé après double confirmation');
// Garde-fou base : rejouer une transition périmée (lecture ancienne) ne déduit rien
const rB = await db.prepare("SELECT id, annonce_id, quantite, statut FROM reservations WHERE reference = ?").bind(C.d.reference).first();
let bloque = false;
try { await db.batch(instructionsTransition(db, { ...rB, statut: 'en_attente' }, 'confirmer', 1, null, alea(16))); } catch { bloque = true; }
verif(bloque, 'transition périmée rejouée : rejetée par la base');
await coherent('après transition périmée');
// Rejet de A : 1000 redeviennent réservables
verif((await sup.post(`/api/superviseur/reservations/${A.d.reference}/action`, { action: 'rejeter', motif: 'Test' })).s === 200, 'rejet A');
verif(await restant() === 3000, 'rejet : 1000 libérés → 3000', await restant());
verif((await sup.post(`/api/superviseur/reservations/${A.d.reference}/action`, { action: 'confirmer' })).s === 409, 'on ne confirme pas une demande rejetée');
// Stock épuisé
const E = await reserver(visiteur(), 3000, 'Client E', '22890000015');
verif(E.s === 201 && await restant() === 0, 'réservation du dernier stock');
const dernier = await reserver(visiteur(), 1, 'Client F', '22890000016');
verif(dernier.s === 409, 'stock épuisé : réservation refusée');
verif((await new Client().get(`/api/annonces/${aid}`)).d.etat === 'entierement_reserve', 'état « entièrement réservé »');
verif((await sup.post(`/api/superviseur/reservations/${E.d.reference}/action`, { action: 'annuler', motif: 'Test' })).s === 200 && await restant() === 3000, 'annulation libère la quantité');
await coherent('après rejet/annulation');

// Correction de quantité (tracée, contrôle de disponibilité)
verif((await sup.post(`/api/superviseur/reservations/${B.d.reference}/action`, { action: 'corriger', quantite: 1200 })).s === 400, 'correction sans motif refusée');
verif((await sup.post(`/api/superviseur/reservations/${B.d.reference}/action`, { action: 'corriger', quantite: 9000, motif: 'Test' })).s === 409, 'correction au-delà du stock refusée');
verif((await sup.post(`/api/superviseur/reservations/${B.d.reference}/action`, { action: 'corriger', quantite: 1200, motif: 'Erreur de saisie' })).s === 200 && await restant() === 3300, 'correction 1500 → 1200 : +300 réservable');
await coherent('après correction');
// Livraison et disponibilité
verif((await sup.post(`/api/superviseur/reservations/${B.d.reference}/action`, { action: 'disponible' })).s === 200, 'marquée disponible');
verif((await sup.post(`/api/superviseur/reservations/${B.d.reference}/action`, { action: 'livrer' })).s === 200, 'marquée livrée');
verif((await sup.post(`/api/superviseur/reservations/${B.d.reference}/action`, { action: 'annuler' })).s === 409, 'une réservation livrée ne s\'annule pas');
await coherent('après livraison');

// --- Confidentialité
const tr = await tech.get('/api/technicien/reservations');
verif(tr.s === 200 && tr.d.length >= 4 && !/Client [A-F]|2289000|telephone|nom|localite/i.test(JSON.stringify(tr.d)), 'technicien : aucune donnée personnelle', JSON.stringify(tr.d[0]));
verif(!/Client [A-F]|2289000/.test(JSON.stringify((await tech.get('/api/technicien/annonces')).d)), 'technicien : annonces sans coordonnées');
verif((await tech.get('/api/superviseur/reservations')).s === 403, 'technicien refusé sur la route superviseur');
verif((await tech.get(`/api/superviseur/reservations/${A.d.reference}`)).s === 403, 'technicien refusé sur la fiche détaillée');
verif((await part.get('/api/superviseur/reservations')).s === 403 && (await part.get('/api/technicien/reservations')).s === 403, 'partenaire refusé sur les espaces internes');
verif((await new Client().get('/api/superviseur/reservations')).s === 401, 'visiteur : connexion requise');
const fiche = await sup.get(`/api/superviseur/reservations/${A.d.reference}`);
verif(fiche.s === 200 && fiche.d.nom === 'Client A' && fiche.d.historique.length === 2, 'superviseur : fiche complète avec historique');

// --- Partenaire : ses données seulement
const P1 = await reserver(part, 100, '', '');
verif(P1.s === 201, 'réservation avec compte (préremplie)');
const lst = (await part.get('/api/partenaire/reservations')).d;
verif(lst.length === 1 && lst[0].reference === P1.d.reference, 'partenaire : voit uniquement ses réservations');
verif(!/Client [A-F]|2289000001[1-6]/.test(JSON.stringify(lst)), 'partenaire : aucune donnée d\'autrui');
const autre = await part.post(`/api/partenaire/reservations/${C.d.reference}/annuler`);
verif(autre.s === 404, 'partenaire : annulation d\'une réservation d\'autrui impossible');
verif((await part.post(`/api/partenaire/reservations/${P1.d.reference}/annuler`)).s === 200, 'partenaire : annule sa demande en attente');
const ct = (await sup.get(`/api/superviseur/reservations/${P1.d.reference}`)).d;
verif(ct.nom === 'Partenaire Un' && ct.telephone === '+22890000001', 'préremplissage depuis le profil');
await coherent('après partenaire');

// --- Suivi public
const s1 = await new Client().post('/api/suivi', { reference: C.d.reference.toLowerCase(), code: C.d.codeSuivi.toLowerCase() });
verif(s1.s === 200 && s1.d.quantite === 500 && s1.d.statut === 'confirmee' && !('nom' in s1.d), 'suivi : bon code, aucune coordonnée');
const sc = new Client();
for (let i = 0; i < 5; i++) await sc.post('/api/suivi', { reference: C.d.reference, code: 'FAUX-CODE' });
verif((await sc.post('/api/suivi', { reference: C.d.reference, code: C.d.codeSuivi })).s === 429, 'suivi : blocage après 5 essais erronés');
verif((await new Client().post('/api/suivi', { reference: B.d.reference, code: C.d.codeSuivi })).s === 404, 'suivi : code d\'une autre réservation refusé');

// --- Tableau de bord, journal
const tb = (await sup.get('/api/superviseur/tableau-de-bord')).d;
const t = tb.totauxParUnite['unité'];
verif(t.annonce === 5000 && t.annonce === t.en_attente + t.confirmee + t.restante, 'tableau de bord : annoncé = attente + confirmé + restant', JSON.stringify(t));
verif(tb.nbReservations === 5 && tb.reservationsParStatut.livree === 1, 'tableau de bord : nombre de réservations', JSON.stringify(tb.reservationsParStatut));
verif((await sup.get('/api/superviseur/journal')).d.some((j) => j.action === 'reservation_confirmer'), 'journal : actions tracées');
verif((await tech.get('/api/superviseur/journal')).s === 403, 'journal : réservé au superviseur');
// Désactivation d'un compte
const pid = (await sup.get('/api/superviseur/partenaires')).d[0].id;
await sup.post(`/api/superviseur/utilisateurs/${pid}/actif`, { actif: false });
verif((await part.get('/api/partenaire/reservations')).s === 401, 'compte désactivé : session coupée');

// --- Concurrence : 20 demandes simultanées pour 10 unités restantes
// (phase 4 bis : ce test utilise son propre lot ; l'ancienne version annonçait 10 unités de plus sur le lot déjà annoncé à 5 000,
//  ce que le garde-fou de lot interdit désormais — voir test-consolidation.mjs)
const lot2 = await tech.post('/api/lots', { produit_id: 1, reference: 'LOT-TEST-2' });
await tech.post('/api/previsions', { lot_id: lot2.d.id, qte_estimee: 10, marge_securite: 0, date_dispo_prevue: '2027-02-01' });
const prop2 = await tech.post('/api/propositions', { lot_id: lot2.d.id, titre: 'Lot concurrence', qte_annoncee: 10 });
await sup.post(`/api/superviseur/annonces/${prop2.d.id}/statut`, { action: 'publier' });
const res = await Promise.all(Array.from({ length: 20 }, (_, i) => new Client().post('/api/reservations', { annonce_id: prop2.d.id, quantite: 1, nom: 'Conc ' + i, telephone: '2289100' + String(i).padStart(4, '0') })));
verif(res.filter((r) => r.s === 201).length === 10 && res.filter((r) => r.s === 409).length === 10, 'concurrence : exactement 10 acceptées sur 20', res.map((r) => r.s).join());
verif((await db.prepare('SELECT qte_bloquee b FROM annonces WHERE id = ?').bind(prop2.d.id).first()).b === 10, 'concurrence : stock bloqué = 10');
await coherent('après concurrence');

console.log(`\nTests moteur : ${ok} réussis, ${ko} échec(s).`);
process.exit(ko ? 1 : 0);
