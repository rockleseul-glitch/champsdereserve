// Tests de la géolocalisation et du tableau de bord de pilotage : VRAI Worker, base SQLite en mémoire avec les VRAIES migrations (0001 → 0008).
// Limite : D1 simulé (node:sqlite). Le comportement sur un vrai D1 reste à vérifier en préproduction.
import { readFileSync } from 'node:fs';
import { creerHarnais } from './harnais.mjs';
import { creerD1 } from './d1-simule.mjs';
import { configCarte, validerPosition } from '../src/geo.js';

const { db, Client, comptes, verif, bilan } = creerHarnais();
const raw = db.raw, un = (s, ...a) => raw.prepare(s).get(...a), nb = (s, ...a) => un(s, ...a).n;
const POS = { latitude: 5.3484, longitude: -4.0305, source: 'gps', confirmee: true };
const { sup, tech, p1, p2 } = await comptes();
const sup2c = await (async () => { raw.prepare("INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel,principal) SELECT 'sec@test','Secondaire',3,mdp_hash,mdp_sel,0 FROM utilisateurs WHERE identifiant = 'sup@test'").run(); const c = new Client(); await c.post('/api/auth/connexion', { identifiant: 'sec@test', motDePasse: 'SuperMotDePasse-1' }); return c; })();
const anon = new Client();
const id = (ident) => un('SELECT id FROM utilisateurs WHERE identifiant = ?', ident).id;

console.log('1. Validation des coordonnées (fonction)');
const refuse = (c) => { try { validerPosition(c); return false; } catch { return true; } };
verif(!refuse(POS), 'position valide acceptée');
for (const [n, c] of [['latitude absente', { ...POS, latitude: undefined }], ['texte', { ...POS, latitude: 'abc' }], ['chaîne vide', { ...POS, longitude: '' }], ['booléen', { ...POS, latitude: true }], ['null', { ...POS, longitude: null }], ['Infinity', { ...POS, latitude: Infinity }], ['NaN', { ...POS, longitude: NaN }],
  ['hors Côte d\'Ivoire (Paris)', { ...POS, latitude: 48.85, longitude: 2.35 }], ['longitude positive', { ...POS, longitude: 4.03 }], ['latitude inversée', { ...POS, latitude: -5.34 }], ['source inconnue', { ...POS, source: 'devine' }], ['source absente', { ...POS, source: undefined }], ['non confirmée', { ...POS, confirmee: false }], ['confirmée en texte', { ...POS, confirmee: 'true' }]])
  verif(refuse(c), 'refusée : ' + n);
verif(validerPosition({ ...POS, latitude: '5.348412345', longitude: '-4.03051234' }).latitude === 5.348412, 'chaîne numérique acceptée, arrondie à 6 décimales');

console.log('2. Enregistrement : le serveur décide du propriétaire et de la catégorie');
let r = await p1.put('/api/partenaire/site', { ...POS, nom_site: 'Ferme Un', localite: 'Abidjan', region: 'Lagunes', utilisateur_id: id('p2@test'), categorie: 'fournisseur' });
verif(r.s === 200, 'le partenaire enregistre sa propre position', JSON.stringify(r.d));
let s1 = un('SELECT * FROM sites_geographiques WHERE utilisateur_id = ?', id('p1@test'));
verif(s1 && s1.categorie === 'client' && s1.latitude === 5.3484 && s1.source_position === 'gps', 'catégorie « client » imposée par le serveur, valeurs enregistrées');
verif(nb('SELECT COUNT(*) AS n FROM sites_geographiques WHERE utilisateur_id = ?', id('p2@test')) === 0, "l'identifiant envoyé dans le corps est ignoré (aucune position pour un autre compte)");
r = await p1.put('/api/partenaire/site', { ...POS, nom_site: 'Ferme Un', localite: 'Abidjan', region: 'Lagunes', latitude: 6.82 });
verif(r.s === 200 && nb('SELECT COUNT(*) AS n FROM sites_geographiques') === 1 && un('SELECT latitude AS v FROM sites_geographiques').v === 6.82, 'mise à jour : toujours une seule position par compte');
r = await p1.put('/api/partenaire/site', { latitude: 5.3, longitude: -4, source: 'gps', nom_site: 'X' });
verif(r.s === 400 && /confirm/i.test(r.d.erreur), 'refus sans confirmation explicite');
r = await p1.put('/api/partenaire/site', { ...POS, latitude: 48.8, longitude: 2.3, nom_site: 'Ferme Un' });
verif(r.s === 400, 'refus hors Côte d\'Ivoire côté serveur');
verif(un('SELECT latitude AS v FROM sites_geographiques').v === 6.82, "un refus ne modifie pas la position existante");
r = await p1.put('/api/partenaire/site', { ...POS, nom_site: 'Ferme Un', telephone: '12' });
verif(r.s === 400, 'téléphone invalide refusé');
r = await sup.put(`/api/superviseur/carte/clients/${id('p2@test')}/position`, { latitude: 7.69, longitude: -5.03, source: 'manuelle', confirmee: true, nom_site: 'Ferme Deux', localite: 'Bouaké', region: 'Gbêkê' });
verif(r.s === 200 && un('SELECT source_position AS v FROM sites_geographiques WHERE utilisateur_id = ?', id('p2@test')).v === 'manuelle', 'le superviseur enregistre la position d\'un client (source manuelle)', JSON.stringify(r.d));
r = await sup.put(`/api/superviseur/carte/clients/${id('tech@test')}/position`, { ...POS, nom_site: 'Technicien' });
verif(r.s === 404, 'impossible de géolocaliser un technicien comme « client »');
r = await sup.put(`/api/superviseur/carte/clients/${id('sup@test')}/position`, { ...POS, nom_site: 'Superviseur' });
verif(r.s === 404, 'impossible de géolocaliser un superviseur comme « client »');
raw.prepare('UPDATE utilisateurs SET actif = 0 WHERE id = ?').run(id('p2@test'));
r = await sup.put(`/api/superviseur/carte/clients/${id('p2@test')}/position`, { ...POS, nom_site: 'Ferme Deux' });
verif(r.s === 409, 'compte désactivé : enregistrement refusé');
raw.prepare('UPDATE utilisateurs SET actif = 1 WHERE id = ?').run(id('p2@test'));

console.log('3. Journal : aucune coordonnée, aucun secret');
const jr = raw.prepare("SELECT action, objet, detail FROM journal WHERE action LIKE 'position%'").all();
verif(jr.length >= 3 && jr.every((x) => !/\d+\.\d{3}/.test(String(x.detail)) && !/5\.34|-4\.03|6\.82|7\.69/.test(JSON.stringify(x))), 'positions journalisées sans coordonnées', JSON.stringify(jr));

console.log('4. Lecture de la carte, filtres, fiches');
r = await sup.get('/api/superviseur/carte');
verif(r.s === 200 && r.d.sites.length === 2 && r.d.totaux.client === 2 && r.d.totaux.fournisseur === 0, 'superviseur : deux clients sur la carte', JSON.stringify(r.d.totaux));
verif(r.d.fonds.standard.url.startsWith('https://') && r.d.fonds.relief.url.includes('{z}'), 'adresses des fonds de carte fournies par le serveur');
verif(r.d.filtres.regions.includes('Lagunes') && r.d.filtres.localites.includes('Bouaké'), 'listes de filtres issues des données réelles');
verif((await sup.get('/api/superviseur/carte?categories=fournisseur')).d.sites.length === 0, 'filtre fournisseurs : aucun');
verif((await sup.get('/api/superviseur/carte?categories=client,fournisseur')).d.sites.length === 2, 'filtres cumulables');
verif((await sup.get('/api/superviseur/carte?categories=client')).d.sites.length === 2, 'filtre clients');
verif((await sup.get('/api/superviseur/carte?region=Lagunes')).d.sites.length === 1, 'filtre région');
verif((await sup.get('/api/superviseur/carte?localite=Bouak%C3%A9')).d.sites.length === 1, 'filtre localité');
verif((await sup.get('/api/superviseur/carte?q=bouak')).d.sites.length === 1, 'recherche par ville');
verif((await sup.get('/api/superviseur/carte?q=Ferme%20Un')).d.sites.length === 1, 'recherche par exploitation');
verif((await sup.get('/api/superviseur/carte?q=%25')).d.sites.length === 0, 'caractère « % » traité comme du texte (pas de joker)');
verif((await sup.get("/api/superviseur/carte?q=%27%20OR%201%3D1%20--")).d.sites.length === 0, 'tentative d\'injection SQL sans effet');
verif((await sup.get('/api/superviseur/carte?categories=nimporte')).d.sites.length === 2, 'catégorie inconnue ignorée (pas de filtre)');
const sid = r.d.sites[0].id;
r = await sup.get('/api/superviseur/carte/sites/' + sid);
verif(r.s === 200 && r.d.nom_site && r.d.statut === 'actif' && 'nb_reservations' in r.d, 'fiche complète');
verif((await sup.get('/api/superviseur/carte/sites/99999')).s === 404, 'fiche inconnue : 404');
verif((await sup2c.get('/api/superviseur/carte')).s === 200, 'superviseur secondaire : lecture autorisée');

console.log('5. Permissions : chaque route avec chaque profil');
const ROUTES = [['GET', '/api/superviseur/carte'], ['GET', '/api/superviseur/carte/sites/' + sid], ['PUT', `/api/superviseur/carte/clients/${id('p1@test')}/position`, { ...POS, nom_site: 'X' }], ['DELETE', '/api/superviseur/carte/sites/99999'], ['GET', '/api/superviseur/pilotage']];
for (const [m, c, b] of ROUTES) {
  verif((await anon.appel(m, c, b)).s === 401, `anonyme refusé : ${m} ${c.replace(/\d+/g, 'N')}`);
  for (const [nom, cl] of [['partenaire', p1], ['technicien', tech]]) { const x = await cl.appel(m, c, b); verif(x.s === 403 && !x.d.sites && !x.d.latitude, `${nom} refusé (403, aucune donnée) : ${m} ${c.replace(/\d+/g, 'N')}`); }
}
for (const [m, c, b] of [['GET', '/api/partenaire/site'], ['PUT', '/api/partenaire/site', { ...POS, nom_site: 'X' }], ['DELETE', '/api/partenaire/site']]) {
  verif((await anon.appel(m, c, b)).s === 401, `anonyme refusé : ${m} ${c}`);
  for (const [nom, cl] of [['technicien', tech], ['superviseur', sup]]) verif((await cl.appel(m, c, b)).s === 403, `${nom} refusé : ${m} ${c}`);
}
verif((await tech.get('/api/technicien/reservations')).s === 200 && !JSON.stringify((await tech.get('/api/technicien/reservations')).d).match(/latitude|longitude/), 'le technicien ne reçoit toujours aucune coordonnée par ses routes');
verif((await p1.get('/api/partenaire/site')).d.site.latitude === 6.82 && !(await p2.get('/api/partenaire/site')).d.site?.nom_site?.includes('Un'), 'un partenaire ne lit que sa propre position');
verif(un("SELECT COUNT(*) AS n FROM role_permissions WHERE permission IN ('carte.voir','carte.gerer') AND role_id <> 3").n === 0, 'permissions de carte accordées au seul rôle superviseur');

console.log('6. Retrait des positions');
verif((await tech.del('/api/partenaire/site')).s === 403, 'un technicien ne peut pas retirer de position');
r = await p2.del('/api/partenaire/site'); verif(r.s === 200 && r.d.retire === true, 'le partenaire retire la position que le superviseur avait saisie pour lui');
r = await p2.del('/api/partenaire/site'); verif(r.s === 200 && r.d.retire === false, 'retrait sans position : sans erreur, rien retiré');
r = await p1.del('/api/partenaire/site'); verif(r.s === 200 && r.d.retire === true && nb('SELECT COUNT(*) AS n FROM sites_geographiques WHERE utilisateur_id = ?', id('p1@test')) === 0, 'le partenaire retire sa position');
await sup.put(`/api/superviseur/carte/clients/${id('p1@test')}/position`, { ...POS, nom_site: 'Ferme Un' });
r = await sup.del('/api/superviseur/carte/sites/' + un('SELECT id FROM sites_geographiques').id); verif(r.s === 200 && nb('SELECT COUNT(*) AS n FROM sites_geographiques') === 0, 'le superviseur retire une position');
verif(nb("SELECT COUNT(*) AS n FROM utilisateurs") >= 4 && nb('SELECT COUNT(*) AS n FROM partenaires') >= 2, 'aucun compte supprimé par ces opérations');

console.log('7. Pilotage : chiffres issus de la base');
await p1.put('/api/partenaire/site', { ...POS, nom_site: 'Ferme Un' });
r = await sup.get('/api/superviseur/pilotage');
verif(r.s === 200 && r.d.comptes.clients.actifs === 2 && r.d.comptes.techniciens.actifs === 1 && r.d.comptes.superviseurs.actifs === 2 && r.d.comptes.fournisseurs.actifs === 0, 'comptes par catégorie', JSON.stringify(r.d.comptes));
verif(r.d.totalComptes.actifs === 5 && r.d.totalComptes.en_attente === 0, 'total des comptes actifs et en attente');
verif(r.d.sites.client === 1 && r.d.sites.fournisseur === 0, 'positions enregistrées');
verif(r.d.reservations.total === 0 && r.d.offresPubliees === 0 && Array.isArray(r.d.stocksParUnite) && r.d.stocksParUnite.length === 0, 'base sans réservation ni offre : zéro, jamais de valeur inventée');
verif(r.d.activite.length > 0 && r.d.activite.every((a) => !('detail' in a)), "activité récente sans le détail du journal");
raw.prepare("UPDATE utilisateurs SET actif = 0 WHERE identifiant = 'p2@test'").run();
verif((await sup.get('/api/superviseur/pilotage')).d.comptes.clients.desactives === 1, 'comptes désactivés comptés');

console.log('8. Fonds de carte : adresses sûres');
verif(configCarte({ CARTE_TUILES_URL: 'javascript:alert(1)' }).standard.url.startsWith('https://tile.openstreetmap.org'), 'adresse non https refusée (repli sur la valeur par défaut)');
verif(configCarte({ CARTE_TUILES_URL: 'https://tuiles.exemple.ci/{z}/{x}/{y}.png' }).standard.url === 'https://tuiles.exemple.ci/{z}/{x}/{y}.png', 'adresse https valide acceptée');
verif(configCarte({ CARTE_TUILES_URL: 'https://x.test/tuiles.png' }).standard.url.includes('openstreetmap'), 'adresse sans {z}/{x}/{y} refusée');
verif(configCarte({ CARTE_RELIEF_URL: 'https://a.test/{z}/{x}/{y}.png"onerror="x' }).relief.url.includes('opentopomap'), 'guillemet dans l\'adresse refusé');

console.log('9. Migration 0008 sur une base déjà peuplée, puis retour arrière');
{ const d = creerD1({ jusqua: 7 }).raw; d.exec("INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel) VALUES ('a@b','A',1,'h','s')");
  const av = d.prepare('SELECT COUNT(*) AS n FROM utilisateurs').get().n;
  d.exec(readFileSync(new URL('../migrations/0008_geolocalisation.sql', import.meta.url), 'utf8'));
  verif(d.prepare('SELECT COUNT(*) AS n FROM utilisateurs').get().n === av && d.prepare("SELECT COUNT(*) AS n FROM permissions WHERE code LIKE 'carte.%'").get().n === 2, 'additive : comptes intacts, permissions ajoutées');
  let refus = false; try { d.exec("INSERT INTO sites_geographiques(utilisateur_id,categorie,nom_site,latitude,longitude,source_position) VALUES (1,'client','X',48,2,'gps')"); } catch { refus = true; } verif(refus, 'contrainte de la base : position hors zone refusée même sans passer par le serveur');
  refus = false; try { d.exec("INSERT INTO sites_geographiques(utilisateur_id,categorie,nom_site,latitude,longitude,source_position) VALUES (1,'prospect','X',5,-4,'gps')"); } catch { refus = true; } verif(refus, 'contrainte de la base : catégorie inconnue refusée');
  d.exec(readFileSync(new URL('./rollback/0008_annuler_geolocalisation.sql', import.meta.url), 'utf8'));
  verif(!d.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sites_geographiques'").get() && d.prepare('SELECT COUNT(*) AS n FROM utilisateurs').get().n === av && d.prepare("SELECT COUNT(*) AS n FROM permissions WHERE code LIKE 'carte.%'").get().n === 0, 'retour arrière : table et permissions retirées, comptes intacts'); }

bilan('Tests géolocalisation et pilotage');
