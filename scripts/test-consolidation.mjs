// Tests de la consolidation (phase 4 bis). Lancer : node scripts/test-consolidation.mjs
import { creerHarnais } from './harnais.mjs';
import { telephone, dateIso, urlPhoto } from '../src/validation.js';

const { db, Client, comptes, annoncePubliee, verif, bilan } = creerHarnais();
const C = await comptes();
const { sup, tech, p1, p2 } = C;
const visiteur = () => new Client();
const reserver = (c, id, q, nom = 'Client X', tel = '0501020304') => c.post('/api/reservations', { annonce_id: id, quantite: q, nom, telephone: tel });

// ---------- Validation (unités)
verif(telephone('07 07 07 07 07') === '+2250707070707', 'tél. ivoirien à 10 chiffres → +225');
verif(telephone('+225 05 01 02 03 04') === '+2250501020304', 'tél. avec +225 conservé');
verif(telephone('00225 0501020304') === '+2250501020304', 'préfixe 00 → +');
verif(telephone('22890000011') === '+22890000011', 'indicatif saisi sans + conservé');
verif(telephone('1234') === '' && telephone('') === '' && telephone('abc') === '', 'tél. invalides refusés');
verif(dateIso('2027-02-31') === undefined && dateIso('2027-1-1') === undefined && dateIso('') === null && dateIso('2027-02-28') === '2027-02-28', 'dates ISO réelles uniquement');
verif(urlPhoto('javascript:alert(1)') === undefined && urlPhoto('data:image/png;base64,AA') === undefined && urlPhoto('http://x.fr/a.jpg') === undefined, 'photo : schémas dangereux refusés');
verif(urlPhoto('/img/alevins.jpg') === '/img/alevins.jpg' && urlPhoto('https://exemple.ci/a.jpg') === 'https://exemple.ci/a.jpg' && urlPhoto('/img/../secret') === undefined, 'photo : /img/ et https acceptés');

// ---------- Garde-fou de lot : une production n'est jamais vendue deux fois
const A1 = await annoncePubliee(C, { ref: 'LOT-G1', estimee: 1100, marge: 100, annoncee: 600, titre: 'Alevins G1 — annonce A' });
verif(A1.prop.s === 201 && A1.pub.s === 200, 'annonce A (600 sur 1000 commercialisables) publiée');
const propB = await tech.post('/api/propositions', { lot_id: A1.lotId, titre: 'Alevins G1 — annonce B', qte_annoncee: 500 });
verif(propB.s === 400 && /400/.test(propB.d.erreur) && /600/.test(propB.d.erreur), 'annonce B de 500 refusée : seuls 400 restent sur le lot', propB.d.erreur);
const propB2 = await tech.post('/api/propositions', { lot_id: A1.lotId, titre: 'Alevins G1 — annonce B', qte_annoncee: 400 });
verif(propB2.s === 201, 'annonce B de 400 acceptée (reste du lot)');
verif((await sup.post(`/api/superviseur/annonces/${propB2.d.id}/statut`, { action: 'publier' })).s === 200, 'annonce B publiée');
verif((await tech.post('/api/propositions', { lot_id: A1.lotId, titre: 'C', qte_annoncee: 1 })).s === 400, 'plus rien à proposer sur ce lot');
// Le superviseur ne peut pas contourner par une modification de quantité
verif((await sup.patch(`/api/superviseur/annonces/${A1.id}`, { qte_annoncee: 601 })).s === 409, 'PATCH +1 au-delà du lot refusé (409)');
verif((await sup.patch(`/api/superviseur/annonces/${A1.id}`, { qte_annoncee: 500 })).s === 200, 'PATCH à la baisse accepté');
verif((await sup.patch(`/api/superviseur/annonces/${A1.id}`, { qte_annoncee: 600 })).s === 200, 'retour à 600 accepté (lot plein, pas de dépassement)');
verif((await sup.patch(`/api/superviseur/annonces/${A1.id}`, { prix: 150, qte_annoncee: 600 })).s === 200, 'modifier le prix sans changer la quantité reste possible');
// Garde-fou au niveau base : même une insertion directe est refusée
let refuse = false;
try { db.raw.prepare("INSERT INTO annonces(filiere_id,produit_id,lot_id,titre,unite,qte_annoncee,statut) VALUES (1,1,?,'Contournement','unité',1,'publiee')").run(A1.lotId); } catch (e) { refuse = /STOCK_LOT/.test(String(e.message)); }
verif(refuse, 'insertion SQL directe au-delà du lot : refusée par la base');
// Suspendre / clôturer reste possible, la clôture libère le non-réservé
const r1 = await reserver(visiteur(), A1.id, 100);
verif(r1.s === 201, 'réservation de 100 sur A');
verif((await sup.post(`/api/superviseur/annonces/${A1.id}/statut`, { action: 'suspendre' })).s === 200, 'suspension toujours possible');
verif((await sup.post(`/api/superviseur/annonces/${A1.id}/statut`, { action: 'cloturer' })).s === 200, 'clôture possible');
const prop4 = await tech.post('/api/propositions', { lot_id: A1.lotId, titre: 'Reprise', qte_annoncee: 500 });
verif(prop4.s === 201, 'après clôture de A : 500 non réservés redeviennent proposables (600 − 100 réservés)', prop4.d.erreur);
verif((await tech.post('/api/propositions', { lot_id: A1.lotId, titre: 'Trop', qte_annoncee: 1 })).s === 400, '… et pas un de plus');

// Prévision révisée à la baisse : alerte, sans toucher aux réservations
const prevBas = await tech.post('/api/previsions', { lot_id: A1.lotId, qte_estimee: 700, marge_securite: 100, date_dispo_prevue: '2027-04-01' });
verif(prevBas.s === 201 && prevBas.d.alerte_ecart === true && prevBas.d.qte_engagee > prevBas.d.qte_annoncable, 'prévision à la baisse : alerte d\'écart');
verif((await db.prepare("SELECT COUNT(*) n FROM notifications WHERE evenement = 'ecart_prevision'").first()).n === 1, 'écart de prévision notifié au superviseur');
verif((await sup.post(`/api/superviseur/annonces/${prop4.d.id}/statut`, { action: 'publier' })).s === 409, 'publication refusée tant que le lot est sur-engagé');
verif((await sup.patch(`/api/superviseur/annonces/${propB2.d.id}`, { prix: 160, qte_annoncee: 400 })).s === 200, 'lot sur-engagé : le prix reste modifiable (quantité inchangée)');
verif((await sup.patch(`/api/superviseur/annonces/${propB2.d.id}`, { qte_annoncee: 401 })).s === 409, 'lot sur-engagé : aucune hausse de quantité');
const tp = (await tech.get('/api/technicien/previsions')).d.find((x) => x.lot_id === A1.lotId);
verif(tp && tp.alerte_ecart === true && tp.qte_a_proposer === 0, 'liste des prévisions : alerte et reste à proposer = 0', JSON.stringify(tp));
verif((await tech.get(`/api/technicien/previsions/${A1.lotId}`)).d.length === 2, 'historique des prévisions du lot');

// ---------- Dates et photo
const lotD = await tech.post('/api/lots', { produit_id: 2, reference: 'LOT-D' });
verif((await tech.post('/api/previsions', { lot_id: lotD.d.id, qte_estimee: 100, date_dispo_prevue: '2027-02-31' })).s === 400, 'prévision : date impossible refusée');
await tech.post('/api/previsions', { lot_id: lotD.d.id, qte_estimee: 100, marge_securite: 10, date_dispo_prevue: '2027-05-10' });
verif((await tech.post('/api/propositions', { lot_id: lotD.d.id, titre: 'Poissons D', qte_annoncee: 50, date_dispo_prevue: 'demain' })).s === 400, 'proposition : date invalide refusée');
const pd = await tech.post('/api/propositions', { lot_id: lotD.d.id, titre: 'Poissons D', qte_annoncee: 50, espece: 'Clarias gariepinus', prix: 2000 });
verif(pd.s === 201, 'proposition avec espèce');
verif((await sup.patch(`/api/superviseur/annonces/${pd.d.id}`, { photo_url: 'javascript:alert(1)' })).s === 400, 'photo dangereuse refusée');
verif((await tech.patch(`/api/superviseur/annonces/${pd.d.id}`, { photo_url: '/img/x.jpg' })).s === 403, 'le technicien ne modifie pas la fiche commerciale');
const maj = await sup.patch(`/api/superviseur/annonces/${pd.d.id}`, { photo_url: '/img/poisson.jpg', conditions_retrait: 'Retrait à la ferme', description: 'Poisson frais', qte_reelle: 40, date_dispo_prevue: '2027-05-12' });
verif(maj.s === 200, 'fiche enrichie par le superviseur', maj.d.erreur);
await sup.post(`/api/superviseur/annonces/${pd.d.id}/statut`, { action: 'publier' });
const pub = (await visiteur().get(`/api/annonces/${pd.d.id}`)).d;
verif(pub.espece === 'Clarias gariepinus' && pub.produit === 'Poissons marchands' && pub.photo_url === '/img/poisson.jpg' && pub.conditions_retrait === 'Retrait à la ferme' && pub.qte_reelle === 40 && pub.qte_reservee === 0 && pub.qte_restante === 50, 'fiche publique complète', JSON.stringify(pub));
verif(!('qte_bloquee' in pub) && !('lot_id' in pub) && !('auteur_id' in pub), 'fiche publique : aucune donnée interne');

// ---------- Réservation : téléphone normalisé, +225
const rt = await reserver(visiteur(), pd.d.id, 5, 'Awa Koné', '07 08 09 10 11');
verif(rt.s === 201, 'réservation avec numéro local');
const ft = (await sup.get(`/api/superviseur/reservations/${rt.d.reference}`)).d;
verif(ft.telephone === '+2250708091011', 'téléphone enregistré en +225…', ft.telephone);
verif((await reserver(visiteur(), pd.d.id, 5, 'Awa', '1234')).s === 400, 'téléphone trop court refusé');
verif((await visiteur().post('/api/auth/inscription', { nom: 'X Y', identifiant: 'x@y.ci', motDePasse: 'motdepasse1', telephone: '12' })).s === 400, 'inscription : téléphone invalide refusé');

// ---------- Suivi public enrichi, sans coordonnées
const su = await visiteur().post('/api/suivi', { reference: rt.d.reference, code: rt.d.codeSuivi });
verif(su.s === 200 && su.d.conditions_retrait === 'Retrait à la ferme' && su.d.historique.length === 1 && su.d.historique[0].statut === 'en_attente', 'suivi : retrait + historique', JSON.stringify(su.d));
verif(!/Awa|0708|telephone|nom|acteur|motif|suivi_hash/i.test(JSON.stringify(su.d)), 'suivi : aucune donnée personnelle ni interne', JSON.stringify(su.d));
await sup.post(`/api/superviseur/reservations/${rt.d.reference}/action`, { action: 'confirmer' });
verif((await visiteur().post('/api/suivi', { reference: rt.d.reference, code: rt.d.codeSuivi })).d.historique.length === 2, 'suivi : historique mis à jour');

// ---------- Partenaire : détail de SES réservations uniquement
const mine = await reserver(p1, pd.d.id, 3, '', '');
verif(mine.s === 201, 'partenaire 1 réserve (profil +225)');
verif((await sup.get(`/api/superviseur/reservations/${mine.d.reference}`)).d.telephone === '+2250707070701', 'téléphone du profil partenaire normalisé');
const d1 = await p1.get(`/api/partenaire/reservations/${mine.d.reference}`);
verif(d1.s === 200 && d1.d.titre === 'Poissons D' && d1.d.historique.length === 1 && d1.d.conditions_retrait === 'Retrait à la ferme', 'partenaire : détail de sa réservation');
verif((await p2.get(`/api/partenaire/reservations/${mine.d.reference}`)).s === 404, 'partenaire 2 ne voit pas la réservation du partenaire 1');
verif((await p2.get(`/api/partenaire/reservations/${rt.d.reference}`)).s === 404, 'partenaire : pas de détail d\'une réservation publique');
verif((await visiteur().get(`/api/partenaire/reservations/${mine.d.reference}`)).s === 401, 'visiteur : connexion requise');
verif((await p1.put('/api/partenaire/profil', { nom: 'Partenaire Un', telephone: '99' })).s === 400, 'profil : téléphone invalide refusé');
verif((await p1.put('/api/partenaire/profil', { nom: 'Partenaire Un', structure: 'Ferme 1', telephone: '0102030405', localite: 'Bouaké' })).s === 200 && (await p1.get('/api/partenaire/profil')).d.telephone === '+2250102030405', 'profil mis à jour (+225)');

// ---------- Technicien : jamais de coordonnées, même dans les nouvelles routes
const tr = JSON.stringify([(await tech.get('/api/technicien/reservations')).d, (await tech.get('/api/technicien/annonces')).d, (await tech.get('/api/technicien/previsions')).d]);
verif(!/Awa|Koné|0708|0707|telephone|localite|commentaire|structure|promoteur|Partenaire/i.test(tr), 'technicien : aucune coordonnée dans aucune route', tr.slice(0, 200));
const ta = (await tech.get('/api/technicien/annonces')).d.find((a) => a.id === pd.d.id);
verif(ta && ta.qte_estimee === 100 && ta.marge_securite === 10 && ta.espece === 'Clarias gariepinus', 'technicien : estimée, marge, espèce par annonce', JSON.stringify(ta));
verif((await tech.get('/api/technicien/reservations')).d.every((r) => r.titre && r.reference && r.quantite && r.statut), 'technicien : réservations anonymisées avec produit');
verif((await p1.get('/api/technicien/previsions')).s === 403 && (await visiteur().get('/api/technicien/previsions')).s === 401, 'prévisions : accès par rôle');

// ---------- Superviseur : liste d'annonces enrichie, paramètres, techniciens
const sa = (await sup.get('/api/superviseur/annonces')).d.find((a) => a.id === pd.d.id);
verif(sa && sa.qte_estimee === 100 && sa.lot === 'LOT-D' && sa.photo_url === '/img/poisson.jpg' && sa.qte_reelle === 40 && sa.prix === 2000, 'superviseur : annonce complète', JSON.stringify(sa));
verif((await sup.get('/api/superviseur/techniciens')).d.length === 1 && (await tech.get('/api/superviseur/techniciens')).s === 403, 'liste des techniciens réservée au superviseur');
const cfg0 = (await visiteur().get('/api/config')).d;
verif(cfg0.contact_telephone === null && cfg0.seuil_presque_reserve_pct === 15 && cfg0.indicatif === '+225', 'config publique : contact vide tant que non renseigné', JSON.stringify(cfg0));
verif((await sup.put('/api/superviseur/parametres', { contact_telephone: 'abc' })).s === 400, 'paramètres : contact invalide refusé');
verif((await sup.put('/api/superviseur/parametres', { contact_telephone: '0707070700', conditions_retrait_defaut: 'À préciser par la ferme', delai_traitement_heures: '48' })).s === 200, 'paramètres enregistrés');
const cfg1 = (await visiteur().get('/api/config')).d;
verif(cfg1.contact_telephone === '+2250707070700' && cfg1.conditions_retrait_defaut === 'À préciser par la ferme', 'config publique mise à jour', JSON.stringify(cfg1));
verif((await tech.put('/api/superviseur/parametres', { contact_telephone: '0707070700' })).s === 403 && (await p1.get('/api/superviseur/parametres')).s === 403, 'paramètres : superviseur uniquement');
verif((await sup.get('/api/superviseur/journal')).d.some((j) => j.action === 'parametres_modifies'), 'paramètres : modification journalisée');
verif((await sup.get('/api/superviseur/tableau-de-bord')).d.enRetard !== null, 'délai de traitement pris en compte au tableau de bord');
verif((await sup.put('/api/superviseur/parametres', { delai_traitement_heures: '0' })).s === 400, 'paramètres : délai invalide refusé');

// ---------- Protection contre les requêtes venues d'un autre site
const ext = await visiteur().post('/api/suivi', { reference: 'R-AAAAAA', code: 'X' }, { Origin: 'https://pirate.example' });
verif(ext.s === 403, 'Origin étrangère refusée');
verif((await visiteur().post('/api/suivi', { reference: 'R-AAAAAA', code: 'X' }, { Origin: 'https://t.local' })).s === 404, 'Origin identique acceptée');
verif((await visiteur().post('/api/suivi', { reference: 'R-AAAAAA', code: 'X' }, { Origin: 'null' })).s === 403, 'Origin « null » refusée');
verif((await visiteur().get('/api/sante')).h.get('X-Content-Type-Options') === 'nosniff', 'en-tête nosniff sur l\'API');

// ---------- Invariant global : chaque annonce ≤ lot, compteurs cohérents
const lots = (await db.prepare(`SELECT l.id, COALESCE((SELECT qte_annoncable FROM previsions WHERE lot_id = l.id ORDER BY id DESC LIMIT 1),0) AS max,
  COALESCE((SELECT SUM(CASE WHEN statut='close' THEN qte_bloquee+qte_confirmee ELSE qte_annoncee END) FROM annonces WHERE lot_id = l.id),0) AS eng FROM lots l`).all()).results;
verif(lots.filter((l) => l.eng > l.max).length === 1, 'invariant lot : seul le lot volontairement révisé à la baisse dépasse (alerté)', JSON.stringify(lots));

bilan('Tests consolidation');
