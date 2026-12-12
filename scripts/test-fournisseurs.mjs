// Tests : rôle fournisseur, espace fournisseur, localisation, atomicité, carte et tableau de bord.
// VRAI Worker + SQLite en mémoire avec les VRAIES migrations (0001 → 0009). Limite : D1 simulé (node:sqlite) ; comportement sur un vrai D1 à confirmer en préproduction.
import { creerHarnais } from './harnais.mjs';

const { db, env, Client, connecter, comptes, annoncePubliee, verif, bilan } = creerHarnais();
const raw = db.raw, un = (q, ...a) => raw.prepare(q).get(...a), tous = (q, ...a) => raw.prepare(q).all(...a), nb = (q, ...a) => un(q, ...a).n;
const anon = () => new Client();
const idDe = (ident) => un('SELECT id FROM utilisateurs WHERE identifiant = ?', ident).id;
const POS = { latitude: 5.3484, longitude: -4.0305, source: 'gps', confirmee: true };
const jeton = (lien) => lien.match(/#t=([a-f0-9]+)/)[1];
const leve = (sql, motif, ...a) => { try { raw.prepare(sql).run(...a); return false; } catch (e) { return motif ? new RegExp(motif).test(String(e.message)) : true; } };
const { sup, tech, p1, p2 } = await comptes();
const lotFournisseur = async (corps) => {
  const r = await sup.post('/api/superviseur/fournisseurs', corps);
  const c = anon(); const a = await c.post('/api/invitations/activer', { jeton: jeton(r.d.lien), motDePasse: 'Fournisseur-Motdepasse-1' });
  return { r, a, id: r.d.id, client: a.s === 200 ? await connecter(corps.identifiant, 'Fournisseur-Motdepasse-1') : null };
};

console.log('1. Création et invitation d\'un fournisseur (superviseur)');
const F1 = { raison_sociale: 'Aliments du Sud', nom: 'Awa Koné', identifiant: 'awa@fournisseur.test', email: 'awa@fournisseur.test', telephone: '0707070799', activite: 'Aliments pour poissons', pays: "Côte d'Ivoire", region: 'Lagunes', localite: 'Abidjan' };
let r = await sup.post('/api/superviseur/fournisseurs', { ...F1, role: 'superviseur', role_id: 3, principal: 1, actif: 1, en_attente: 0 });
verif(r.s === 201 && /activation\.html#t=[a-f0-9]{64}/.test(r.d.lien), 'fournisseur créé, lien d\'activation à usage unique renvoyé', JSON.stringify(r.d));
const f1id = r.d.id;
{ const u = un('SELECT u.*, r.code AS role FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE u.id = ?', f1id);
  verif(u.role === 'fournisseur' && u.principal === 0 && u.actif === 0 && u.en_attente === 1, 'le rôle vient de la route : « superviseur », principal, actif envoyés dans le corps sont ignorés ; compte en attente d\'activation'); }
verif(nb('SELECT COUNT(*) AS n FROM fournisseurs WHERE utilisateur_id = ? AND raison_sociale = ? AND pays = ? AND region = ?', f1id, 'Aliments du Sud', "Côte d'Ivoire", 'Lagunes') === 1, 'profil fournisseur créé en même temps que le compte');
verif(r.d.courriel && r.d.courriel.envoye === false && r.d.courriel.raison === 'non_configure', 'e-mail d\'invitation : service non configuré → « non envoyé » dit honnêtement, le lien reste affiché au superviseur', JSON.stringify(r.d.courriel));
verif(!/[a-f0-9]{64}/.test(JSON.stringify(tous('SELECT * FROM journal'))) && !tous('SELECT charge FROM courriels').some((x) => x.charge && /[a-f0-9]{64}/.test(x.charge)), 'le jeton n\'apparaît ni dans le journal ni dans la boîte d\'envoi');
r = await sup.post('/api/superviseur/fournisseurs', { ...F1, identifiant: 'autre@fournisseur.test' }); verif(r.s === 201, 'même raison sociale acceptée pour un autre identifiant');
r = await sup.post('/api/superviseur/fournisseurs', { ...F1 }); verif(r.s === 409, 'identifiant déjà utilisé : refusé (409)', JSON.stringify(r.d));
verif(nb("SELECT COUNT(*) AS n FROM fournisseurs") === 2 && nb("SELECT COUNT(*) AS n FROM utilisateurs u JOIN roles r ON r.id=u.role_id WHERE r.code='fournisseur'") === 2, 'aucun compte ni profil orphelin après le refus');
for (const [n, c] of [['sans raison sociale', { ...F1, identifiant: 'x1@f.test', raison_sociale: '' }], ['sans nom de contact', { ...F1, identifiant: 'x2@f.test', nom: '' }], ['e-mail invalide', { ...F1, identifiant: 'x3@f.test', email: 'pas-un-mail' }], ['téléphone invalide', { ...F1, identifiant: 'x4@f.test', telephone: '12' }], ['identifiant trop court', { ...F1, identifiant: 'ab' }]]) {
  r = await sup.post('/api/superviseur/fournisseurs', c); verif(r.s === 400, 'création refusée : ' + n, JSON.stringify(r.d));
}
const F2 = { ...F1, raison_sociale: 'Ferme Bétail Nord', nom: 'Moussa Traoré', identifiant: 'moussa@fournisseur.test', email: 'moussa@fournisseur.test', telephone: '0505050505', region: 'Poro', localite: 'Korhogo' };
const four2 = await lotFournisseur(F2);
verif(four2.a.s === 200 && four2.client, 'fournisseur 2 : activation par lien puis connexion');
r = await anon().post('/api/invitations/activer', { jeton: jeton((await sup.post(`/api/superviseur/fournisseurs/${f1id}/invitation`)).d.lien), motDePasse: 'Fournisseur-Motdepasse-1' });
verif(r.s === 200, 'fournisseur 1 : invitation renouvelée par le superviseur puis activée');
const four1 = await connecter(F1.identifiant, 'Fournisseur-Motdepasse-1');

console.log('2. Permissions : chaque route avec chaque profil');
const routesSup = [['GET', '/api/superviseur/fournisseurs'], ['POST', '/api/superviseur/fournisseurs'], ['GET', `/api/superviseur/fournisseurs/${f1id}`], ['PATCH', `/api/superviseur/fournisseurs/${f1id}`], ['POST', `/api/superviseur/fournisseurs/${f1id}/actif`], ['POST', `/api/superviseur/fournisseurs/${f1id}/invitation`], ['POST', `/api/superviseur/fournisseurs/${f1id}/invitation/revoquer`], ['PUT', `/api/superviseur/carte/comptes/${f1id}/position`]];
const routesFour = [['GET', '/api/fournisseur/profil'], ['PUT', '/api/fournisseur/profil'], ['GET', '/api/fournisseur/site'], ['PUT', '/api/fournisseur/site'], ['DELETE', '/api/fournisseur/site']];
const appel = (c, [m, u]) => c.appel(m, u, m === 'GET' || m === 'DELETE' ? undefined : {});
for (const [nom, c, attendu] of [['visiteur', anon(), 401], ['client', p1, 403], ['technicien', tech, 403], ['fournisseur', four1.client ?? four1, 403]]) {
  const codes = []; for (const x of routesSup) codes.push((await appel(c, x)).s);
  verif(codes.every((s) => s === attendu), `routes superviseur/fournisseurs fermées au ${nom} (${attendu})`, codes.join(','));
}
for (const [nom, c, attendu] of [['visiteur', anon(), 401], ['client', p1, 403], ['technicien', tech, 403], ['superviseur', sup, 403]]) {
  const codes = []; for (const x of routesFour) codes.push((await appel(c, x)).s);
  verif(codes.every((s) => s === attendu), `espace fournisseur fermé au ${nom} (${attendu})`, codes.join(','));
}
{ const codes = []; for (const x of [['GET', '/api/partenaire/profil'], ['GET', '/api/partenaire/reservations'], ['GET', '/api/partenaire/site'], ['GET', '/api/technicien/reservations'], ['GET', '/api/superviseur/reservations'], ['GET', '/api/superviseur/utilisateurs'], ['GET', '/api/superviseur/partenaires'], ['GET', '/api/superviseur/journal'], ['GET', '/api/superviseur/pilotage'], ['GET', '/api/superviseur/carte'], ['GET', '/api/superviseur/parametres'], ['GET', '/api/superviseur/courriels'], ['GET', '/api/superviseur/avis/synthese'], ['POST', '/api/lots'], ['POST', '/api/commerce/produits']]) codes.push((await appel(four1, x)).s);
  verif(codes.every((s) => s === 403 || s === 404 || s === 405), 'un fournisseur ne peut atteindre AUCUNE route client, technicien ou superviseur', codes.join(',')); }
r = await four1.get('/api/moi'); verif(r.d.role === 'fournisseur' && r.d.permissions.length === 2 && r.d.permissions.includes('fournisseur.profil') && r.d.permissions.includes('avis.plateforme.donner'), 'droits du fournisseur : exactement 2 (profil propre, avis plateforme)', JSON.stringify(r.d.permissions));
verif(nb("SELECT COUNT(*) AS n FROM role_permissions rp JOIN roles r ON r.id = rp.role_id WHERE r.code IN ('partenaire','technicien','fournisseur') AND rp.permission IN ('fournisseur.gerer','avis.voir','avis.traiter','utilisateur.gerer','carte.gerer','parametres.gerer')") === 0, 'aucun droit d\'administration chez client, technicien ou fournisseur (base)');

console.log('3. Espace fournisseur : uniquement SON compte');
r = await four1.get('/api/fournisseur/profil');
verif(r.s === 200 && r.d.raison_sociale === 'Aliments du Sud' && r.d.contact === 'Awa Koné' && r.d.region === 'Lagunes' && r.d.invitation === undefined && r.d.carte_disponible === true, 'lecture de son profil (sans données de gestion interne)', JSON.stringify(r.d));
r = await four1.get(`/api/fournisseur/profil?id=${four2.id}&utilisateur_id=${four2.id}`);
verif(r.d.raison_sociale === 'Aliments du Sud', 'un identifiant dans l\'URL ne donne jamais accès au profil d\'un autre fournisseur');
r = await four1.put('/api/fournisseur/profil', { raison_sociale: 'Aliments du Sud SARL', activite: 'Aliments et vitamines', telephone: '0707070700', localite: 'Yopougon', utilisateur_id: four2.id, id: four2.id, identifiant: 'pirate@x.test', role: 'superviseur', actif: 0, principal: 1 });
verif(r.s === 200 && r.d.raison_sociale === 'Aliments du Sud SARL' && r.d.localite === 'Yopougon', 'mise à jour de son propre profil', JSON.stringify(r.d));
verif(un('SELECT raison_sociale FROM fournisseurs WHERE utilisateur_id = ?', four2.id).raison_sociale === 'Ferme Bétail Nord', 'le profil de l\'autre fournisseur est intact malgré l\'identifiant glissé dans le corps');
{ const u = un('SELECT u.identifiant, u.actif, u.principal, r.code AS role FROM utilisateurs u JOIN roles r ON r.id=u.role_id WHERE u.id = ?', f1id); verif(u.identifiant === F1.identifiant && u.role === 'fournisseur' && u.actif === 1 && u.principal === 0, 'identifiant, rôle, statut et principal ne sont jamais modifiables par le fournisseur'); }
for (const [n, c] of [['e-mail invalide', { email: 'x' }], ['téléphone invalide', { telephone: '1' }], ['raison sociale vide', { raison_sociale: '' }], ['rien à modifier', {}]]) { r = await four1.put('/api/fournisseur/profil', c); verif(r.s === 400, 'profil refusé : ' + n, JSON.stringify(r.d)); }
r = await four1.put('/api/fournisseur/profil', { description: 'x'.repeat(5000) }); verif(r.s === 200 && r.d.description.length === 600, 'champs libres bornés côté serveur (600)');
r = await four1.put('/api/fournisseur/profil', { description: '<script>alert(1)</script>' }); verif(r.s === 200 && /script/.test(r.d.description), 'texte stocké tel quel (l\'échappement se fait à l\'affichage et dans les e-mails, voir tests e-mail)');

console.log('4. Localisation : texte et position');
r = await four1.put('/api/fournisseur/site', { ...POS, nom_site: 'Nom pirate', region: 'Pirate', utilisateur_id: four2.id, categorie: 'client' });
verif(r.s === 200, 'position enregistrée', JSON.stringify(r.d));
{ const s = un('SELECT * FROM sites_geographiques WHERE utilisateur_id = ?', f1id);
  verif(s && s.categorie === 'fournisseur' && s.nom_site === 'Aliments du Sud SARL' && s.region === 'Lagunes' && s.localite === 'Yopougon' && s.latitude === 5.3484, 'catégorie « fournisseur » et identité du site tirées du PROFIL (valeurs du corps ignorées)', JSON.stringify(s));
  verif(nb('SELECT COUNT(*) AS n FROM sites_geographiques WHERE utilisateur_id = ?', four2.id) === 0, 'aucune position créée pour un autre compte'); }
r = await four1.put('/api/fournisseur/profil', { localite: 'Cocody', region: 'Abidjan' });
verif(un('SELECT localite, region FROM sites_geographiques WHERE utilisateur_id = ?', f1id).localite === 'Cocody' && un('SELECT region FROM sites_geographiques WHERE utilisateur_id = ?', f1id).region === 'Abidjan', 'modifier la localisation du profil met à jour la carte (une seule source de vérité)');
r = await four1.get('/api/fournisseur/site'); verif(r.s === 200 && r.d.site && r.d.site.latitude === 5.3484 && r.d.fonds, 'lecture de sa position + fonds de carte');
for (const [n, c] of [['hors Côte d\'Ivoire', { ...POS, latitude: 48.85, longitude: 2.35 }], ['latitude texte', { ...POS, latitude: 'abc' }], ['non confirmée', { ...POS, confirmee: false }]]) { r = await four1.put('/api/fournisseur/site', c); verif(r.s === 400, 'position refusée : ' + n, JSON.stringify(r.d)); }
r = await sup.put(`/api/superviseur/carte/comptes/${four2.id}/position`, { ...POS, latitude: 9.4580, longitude: -5.6290, source: 'manuelle' });
verif(r.s === 200 && un('SELECT categorie, nom_site FROM sites_geographiques WHERE utilisateur_id = ?', four2.id).categorie === 'fournisseur', 'le superviseur place un fournisseur ; la catégorie découle du rôle', JSON.stringify(r.d));
r = await sup.put(`/api/superviseur/carte/comptes/${idDe('tech@test')}/position`, POS); verif(r.s === 404, 'impossible de placer un technicien sur la carte');
r = await sup.put(`/api/superviseur/carte/comptes/${idDe('sup@test')}/position`, POS); verif(r.s === 404, 'impossible de placer un superviseur sur la carte');
{ const att = (await sup.post('/api/superviseur/fournisseurs', { ...F1, identifiant: 'attente@fournisseur.test', raison_sociale: 'En attente SARL' })).d.id;
  r = await sup.put(`/api/superviseur/carte/comptes/${att}/position`, POS); verif(r.s === 409, 'impossible de placer un compte non activé (409)'); }
verif(leve("INSERT INTO sites_geographiques(utilisateur_id,categorie,nom_site,latitude,longitude,source_position) VALUES (?, 'fournisseur', 'X', 5.3, -4.0, 'manuelle')", 'SITE_CATEGORIE_INVALIDE', idDe('p1@test')), 'base : une position « fournisseur » sur un compte client est refusée par un déclencheur');
verif(leve("INSERT INTO sites_geographiques(utilisateur_id,categorie,nom_site,latitude,longitude,source_position) VALUES (?, 'client', 'X', 5.3, -4.0, 'manuelle')", 'SITE_CATEGORIE_INVALIDE', idDe('tech@test')), 'base : une position « client » sur un compte technicien est refusée par un déclencheur');
verif(leve("INSERT INTO fournisseurs(utilisateur_id,raison_sociale) VALUES (?, 'Faux')", 'FOURNISSEUR_INVALIDE', idDe('p1@test')), 'base : un profil fournisseur ne peut pas être rattaché à un compte client');
verif(leve("INSERT INTO fournisseurs(utilisateur_id,raison_sociale) VALUES (?, 'Faux')", 'FOURNISSEUR_INVALIDE', idDe('tech@test')), 'base : ni à un technicien');
// Pays hors carte
r = await four2.client.put('/api/fournisseur/profil', { pays: 'Ghana' });
verif(r.s === 200 && r.d.carte_disponible === false && nb('SELECT COUNT(*) AS n FROM sites_geographiques WHERE utilisateur_id = ?', four2.id) === 0, 'pays hors carte : la position ivoirienne est retirée, le profil reste', JSON.stringify(r.d));
r = await four2.client.put('/api/fournisseur/site', POS); verif(r.s === 409 && /ne couvre que/.test(r.d.erreur), 'pays hors carte : position refusée avec explication');
r = await sup.put(`/api/superviseur/carte/comptes/${four2.id}/position`, POS); verif(r.s === 409, 'pays hors carte : le superviseur ne peut pas non plus le placer');
await four2.client.put('/api/fournisseur/profil', { pays: "Côte d'Ivoire" });
r = await four2.client.put('/api/fournisseur/site', { ...POS, latitude: 9.4580, longitude: -5.6290 }); verif(r.s === 200, 'retour en Côte d\'Ivoire : position de nouveau possible');
r = await four2.client.del('/api/fournisseur/site'); verif(r.s === 200 && nb('SELECT COUNT(*) AS n FROM sites_geographiques WHERE utilisateur_id = ?', four2.id) === 0, 'le fournisseur retire sa propre position');
r = await four2.client.put('/api/fournisseur/site', { ...POS, latitude: 9.4580, longitude: -5.6290 });

console.log('5. Superviseur : consultation, modification, désactivation, réactivation');
r = await sup.get('/api/superviseur/fournisseurs');
verif(r.s === 200 && r.d.length >= 3 && r.d.every((x) => x.mdp_hash === undefined && x.mdp_sel === undefined && !('jeton_hash' in x)), 'liste des fournisseurs sans aucun secret');
{ const x = r.d.find((y) => y.id === f1id), y = r.d.find((z) => z.identifiant === 'attente@fournisseur.test');
  verif(x.statut === 'actif' && x.localise === true && x.invitation === 'utilisee' && y.statut === 'en_attente' && y.localise === false && y.invitation === 'valide', 'statut, localisation et état de l\'invitation corrects'); }
r = await sup.get(`/api/superviseur/fournisseurs/${f1id}`); verif(r.s === 200 && r.d.contact === 'Awa Koné' && r.d.email === 'awa@fournisseur.test', 'fiche d\'un fournisseur');
r = await sup.get(`/api/superviseur/fournisseurs/${idDe('p1@test')}`); verif(r.s === 404, 'la fiche fournisseur d\'un compte client est introuvable');
r = await sup.get('/api/superviseur/fournisseurs/999999'); verif(r.s === 404, 'fournisseur inexistant : 404');
r = await sup.patch(`/api/superviseur/fournisseurs/${f1id}`, { activite: 'Aliments, vitamines et médicaments vétérinaires', region: 'Lagunes', identifiant: 'vol@x.test', role: 'superviseur', role_id: 3, actif: 0, principal: 1, mdp_hash: 'x' });
verif(r.s === 200 && r.d.activite.startsWith('Aliments, vitamines') && r.d.identifiant === F1.identifiant, 'modification des informations autorisées', JSON.stringify(r.d));
{ const u = un('SELECT u.actif, u.principal, r.code AS role FROM utilisateurs u JOIN roles r ON r.id=u.role_id WHERE u.id = ?', f1id); verif(u.role === 'fournisseur' && u.actif === 1 && u.principal === 0, 'identifiant, rôle, statut, principal : non modifiables même par le superviseur'); }
r = await sup.patch(`/api/superviseur/fournisseurs/${idDe('p1@test')}`, { raison_sociale: 'Hack' }); verif(r.s === 404, 'PATCH fournisseur sur un compte client : 404');
r = await sup.patch(`/api/superviseur/fournisseurs/${f1id}`, { email: 'nope' }); verif(r.s === 400, 'PATCH : e-mail invalide refusé');
r = await sup.patch(`/api/superviseur/fournisseurs/${f1id}`, {}); verif(r.s === 400, 'PATCH : rien à modifier → 400');
// Désactivation : session coupée tout de suite, connexion refusée, réactivation possible
verif((await four1.get('/api/fournisseur/profil')).s === 200 && nb('SELECT COUNT(*) AS n FROM sessions WHERE utilisateur_id = ?', f1id) >= 1, 'avant désactivation : session valide');
r = await sup.post(`/api/superviseur/fournisseurs/${f1id}/actif`, { actif: false }); verif(r.s === 200, 'désactivation du fournisseur', JSON.stringify(r.d));
verif((await four1.get('/api/fournisseur/profil')).s === 401 && (await four1.put('/api/fournisseur/profil', { activite: 'x' })).s === 401 && nb('SELECT COUNT(*) AS n FROM sessions WHERE utilisateur_id = ?', f1id) === 0, 'après désactivation : l\'ancienne session ne donne plus accès à rien (lecture et écriture), sessions supprimées');
r = await anon().post('/api/auth/connexion', { identifiant: F1.identifiant, motDePasse: 'Fournisseur-Motdepasse-1' }); verif(r.s === 401, 'compte désactivé : reconnexion refusée');
r = await sup.post(`/api/superviseur/fournisseurs/${idDe('p1@test')}/actif`, { actif: false }); verif(r.s === 404, 'la route fournisseur ne désactive pas un compte client');
r = await sup.post(`/api/superviseur/fournisseurs/${f1id}/actif`, { actif: true }); verif(r.s === 200, 'réactivation');
const four1b = await connecter(F1.identifiant, 'Fournisseur-Motdepasse-1'); verif((await four1b.get('/api/fournisseur/profil')).s === 200, 'après réactivation : connexion et accès rétablis');
r = await sup.post(`/api/superviseur/fournisseurs/${f1id}/invitation/revoquer`); console.log('   (révocation d\'une invitation déjà utilisée → HTTP ' + r.s + ')');
verif((await four1b.get('/api/fournisseur/profil')).s === 200 && un('SELECT actif FROM utilisateurs WHERE id = ?', f1id).actif === 1, 'compte actif toujours utilisable après tentative de révocation d\'une invitation déjà utilisée');
{ const j = tous('SELECT action FROM journal').map((x) => x.action); verif(['fournisseur_cree', 'fournisseur_modifie', 'fournisseur_profil_modifie'].every((a) => j.includes(a)), 'actions fournisseur journalisées'); }
{ const j = JSON.stringify(tous('SELECT * FROM journal')); verif(!j.includes('5.3484') && !j.includes('Fournisseur-Motdepasse-1') && !j.includes('0707070700'), 'journal : aucune coordonnée, aucun mot de passe, aucun téléphone'); }

console.log('6. Atomicité : une opération qui échoue au milieu ne laisse aucune trace');
{ const avant = { u: nb('SELECT COUNT(*) AS n FROM utilisateurs'), p: nb('SELECT COUNT(*) AS n FROM partenaires'), i: nb('SELECT COUNT(*) AS n FROM invitations'), f: nb('SELECT COUNT(*) AS n FROM fournisseurs'), j: nb('SELECT COUNT(*) AS n FROM journal') };
  raw.exec("CREATE TRIGGER essai_panne_partenaire BEFORE INSERT ON partenaires BEGIN SELECT RAISE(ABORT, 'PANNE_SIMULEE'); END;");
  r = await anon().post('/api/auth/inscription', { nom: 'Client Panne', identifiant: 'panne@test.test', motDePasse: 'motdepasse1' });
  verif(r.s >= 500 && nb('SELECT COUNT(*) AS n FROM utilisateurs') === avant.u && nb('SELECT COUNT(*) AS n FROM partenaires') === avant.p && nb('SELECT COUNT(*) AS n FROM journal') === avant.j, 'inscription interrompue au milieu : aucun compte sans fiche, aucune trace (transaction annulée)', String(r.s));
  r = await sup.post('/api/superviseur/utilisateurs', { role: 'partenaire', nom: 'Client Panne', identifiant: 'panne2@test.test', motDePasse: 'MotDePasse-Panne-1' });
  verif(r.s >= 500 && nb('SELECT COUNT(*) AS n FROM utilisateurs') === avant.u, 'création directe de client interrompue : aucun compte orphelin');
  raw.exec('DROP TRIGGER essai_panne_partenaire');
  r = await anon().post('/api/auth/inscription', { nom: 'Client Panne', identifiant: 'panne@test.test', motDePasse: 'motdepasse1' }); verif(r.s === 201 && nb('SELECT COUNT(*) AS n FROM partenaires') === avant.p + 1, 'la panne résolue, la même inscription réussit');
  raw.exec("CREATE TRIGGER essai_panne_fournisseur BEFORE INSERT ON fournisseurs BEGIN SELECT RAISE(ABORT, 'PANNE_SIMULEE'); END;");
  const u0 = nb('SELECT COUNT(*) AS n FROM utilisateurs'), i0 = nb('SELECT COUNT(*) AS n FROM invitations');
  r = await sup.post('/api/superviseur/fournisseurs', { ...F1, identifiant: 'panne@fournisseur.test' });
  verif(r.s >= 500 && nb('SELECT COUNT(*) AS n FROM utilisateurs') === u0 && nb('SELECT COUNT(*) AS n FROM invitations') === i0 && nb('SELECT COUNT(*) AS n FROM fournisseurs') === avant.f, 'création de fournisseur interrompue : ni compte, ni invitation, ni profil');
  raw.exec('DROP TRIGGER essai_panne_fournisseur');
  raw.exec("CREATE TRIGGER essai_panne_site BEFORE UPDATE ON sites_geographiques BEGIN SELECT RAISE(ABORT, 'PANNE_SIMULEE'); END;");
  const avantProfil = JSON.stringify(un('SELECT * FROM fournisseurs WHERE utilisateur_id = ?', f1id));
  r = await four1b.put('/api/fournisseur/profil', { activite: 'Ne doit pas être enregistrée', localite: 'Marcory' });
  verif(r.s >= 500 && JSON.stringify(un('SELECT * FROM fournisseurs WHERE utilisateur_id = ?', f1id)) === avantProfil && un('SELECT localite FROM sites_geographiques WHERE utilisateur_id = ?', f1id).localite === 'Cocody', 'modification de profil interrompue : profil ET carte inchangés (jamais l\'un sans l\'autre)');
  raw.exec('DROP TRIGGER essai_panne_site');
  raw.exec("CREATE TRIGGER essai_panne_sessions BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'PANNE_SIMULEE'); END;");
  const jAvant = nb('SELECT COUNT(*) AS n FROM journal');
  r = await sup.post(`/api/superviseur/fournisseurs/${four2.id}/actif`, { actif: false });
  verif(r.s >= 500 && un('SELECT actif FROM utilisateurs WHERE id = ?', four2.id).actif === 1 && nb('SELECT COUNT(*) AS n FROM journal') === jAvant, 'désactivation interrompue (coupure des sessions impossible) : le compte reste actif, aucune trace de journal (jamais « désactivé » avec des sessions encore ouvertes)');
  raw.exec('DROP TRIGGER essai_panne_sessions'); }
r = await anon().post('/api/auth/inscription', { nom: 'Mot passe court', identifiant: 'court@test.test', motDePasse: 'huitcars' }); verif(r.s === 400, 'inscription : mot de passe de moins de 10 caractères refusé (même règle que partout)');
r = await anon().post('/api/auth/inscription', { nom: 'Client Mail', identifiant: 'clientmail@exemple.test', motDePasse: 'motdepasse10' });
verif(r.s === 201 && un('SELECT email FROM utilisateurs WHERE identifiant = ?', 'clientmail@exemple.test').email === 'clientmail@exemple.test', 'inscription : un identifiant qui est une adresse e-mail sert aussi aux notifications');
r = await anon().post('/api/auth/inscription', { nom: 'Client Tel', identifiant: '0707070711', motDePasse: 'motdepasse10', email: 'Tel.Client@Exemple.TEST' }); verif(un('SELECT email FROM utilisateurs WHERE identifiant = ?', '0707070711').email === 'tel.client@exemple.test', 'inscription : adresse e-mail facultative, normalisée en minuscules');
r = await anon().post('/api/auth/inscription', { nom: 'Client Mail2', identifiant: 'cm2@exemple.test', motDePasse: 'motdepasse10', email: 'invalide' }); verif(r.s === 400, 'inscription : adresse e-mail invalide refusée');

console.log('7. Carte et tableau de bord : cohérence avec la base');
{ const pc1 = await p1.put('/api/partenaire/site', { ...POS, nom_site: 'Ferme 1', localite: 'Abidjan', region: 'Lagunes' }); verif(pc1.s === 200, 'client 1 localisé');
  r = await sup.get('/api/superviseur/carte'); const d = r.d;
  const sitesBase = nb('SELECT COUNT(*) AS n FROM sites_geographiques');
  verif(r.s === 200 && d.sites.length === sitesBase, `la carte affiche exactement les sites enregistrés (${sitesBase})`, `${d.sites.length}`);
  verif(d.sites.every((s) => typeof s.latitude === 'number' && typeof s.longitude === 'number'), 'chaque site affiché a de vraies coordonnées');
  verif(d.sites.filter((s) => s.categorie === 'fournisseur').length === 2 && d.sites.filter((s) => s.categorie === 'client').length === 1, 'catégories : 2 fournisseurs, 1 client');
  const sansBase = tous(`SELECT u.id FROM utilisateurs u JOIN roles r ON r.id=u.role_id WHERE r.code IN ('partenaire','fournisseur') AND u.actif=1 AND u.en_attente=0 AND NOT EXISTS (SELECT 1 FROM sites_geographiques s WHERE s.utilisateur_id=u.id)`).map((x) => x.id).sort();
  verif(JSON.stringify(d.sans_position.map((x) => x.utilisateur_id).sort()) === JSON.stringify(sansBase) && sansBase.length >= 3, 'la liste « sans position » = comptes actifs réellement sans coordonnées (calcul indépendant en SQL)', `${sansBase.length}`);
  verif(!d.sans_position.some((x) => d.sites.some((s) => s.utilisateur_id === x.utilisateur_id)), 'aucun compte n\'est à la fois « localisé » et « sans position »');
  verif(!d.sans_position.some((x) => ['en attente', 'en_attente'].includes(x.statut)) && !d.sans_position.some((x) => x.utilisateur_id === f1id), 'comptes en attente ou déjà localisés absents de « sans position »');
  const c = d.comptes; verif(c.client.actifs === c.client.localises + c.client.sans_position && c.fournisseur.actifs === c.fournisseur.localises + c.fournisseur.sans_position && c.fournisseur.localises === 2 && c.client.localises === 1, 'totaux de comptes : actifs = localisés + sans position', JSON.stringify(c));
  r = await sup.get('/api/superviseur/pilotage'); const pl = r.d.localisation;
  verif(JSON.stringify(pl) === JSON.stringify(c), 'le tableau de bord et la carte donnent les mêmes chiffres de localisation', JSON.stringify(pl));
  verif(r.d.comptes.fournisseurs.actifs === nb("SELECT COUNT(*) AS n FROM utilisateurs u JOIN roles r ON r.id=u.role_id WHERE r.code='fournisseur' AND u.actif=1 AND u.en_attente=0") && r.d.comptes.clients.actifs === nb("SELECT COUNT(*) AS n FROM utilisateurs u JOIN roles r ON r.id=u.role_id WHERE r.code='partenaire' AND u.actif=1 AND u.en_attente=0") && r.d.comptes.fournisseurs.en_attente >= 1, 'nombre de clients et de fournisseurs = comptes réels en base (actifs / en attente)');
  r = await sup.get('/api/superviseur/carte?categories=fournisseur'); verif(r.d.sites.every((s) => s.categorie === 'fournisseur') && r.d.sans_position.every((x) => x.categorie === 'fournisseur'), 'le filtre de catégorie s\'applique aussi aux comptes sans position');
  // Compte désactivé : son site reste visible mais n'est plus compté comme « localisé » d'un compte actif
  await sup.post(`/api/superviseur/fournisseurs/${four2.id}/actif`, { actif: false });
  r = await sup.get('/api/superviseur/carte'); verif(r.d.comptes.fournisseur.localises === 1 && r.d.sites.length === sitesBase, 'fournisseur désactivé : plus compté parmi les comptes actifs localisés (son site reste affiché)', JSON.stringify(r.d.comptes.fournisseur));
  await sup.post(`/api/superviseur/fournisseurs/${four2.id}/actif`, { actif: true });
  // Positions identiques = doublon possible, signalé
  await p2.put('/api/partenaire/site', { ...POS, nom_site: 'Ferme 2', localite: 'Abidjan', region: 'Lagunes' });
  r = await sup.get('/api/superviseur/carte'); verif(r.d.positions_identiques.length === 1 && r.d.positions_identiques[0].nombre === 3, 'trois comptes à la même position exacte : signalés pour vérification', JSON.stringify(r.d.positions_identiques));
  verif(r.d.sites.length === nb('SELECT COUNT(*) AS n FROM sites_geographiques'), 'aucun doublon d\'affichage : une ligne de carte par site en base');
  r = await tech.get('/api/superviseur/carte'); verif(r.s === 403, 'technicien : carte fermée'); }
// Total « réservable » : une offre suspendue n'est pas réservable
{ const A = await annoncePubliee({ sup, tech }, { ref: 'LOT-RES-1', estimee: 100, annoncee: 40 }), B = await annoncePubliee({ sup, tech }, { ref: 'LOT-RES-2', estimee: 100, annoncee: 30 });
  await p1.post('/api/reservations', { annonce_id: A.id, quantite: 5 }); await sup.post(`/api/superviseur/annonces/${B.id}/statut`, { action: 'suspendre' });
  r = await sup.get('/api/superviseur/tableau-de-bord'); const t = r.d.totauxParUnite;
  const tot = Object.values(t).reduce((n, x) => n + x.reservable, 0), attendu = nb("SELECT COALESCE(SUM(qte_annoncee - qte_bloquee - qte_confirmee),0) AS n FROM annonces WHERE statut = 'publiee'");
  verif(tot === attendu, `« réservable » ne compte que les offres publiées (${tot} = ${attendu}) ; l'offre suspendue en est exclue`, JSON.stringify(t));
  const pil = (await sup.get('/api/superviseur/pilotage')).d; verif(pil.stocksParUnite.reduce((n, x) => n + x.disponible, 0) === attendu, 'le tableau de bord de pilotage et celui de la production donnent le même stock réservable'); }

console.log('8. Diagnostic et état des e-mails');
r = await sup.get('/api/superviseur/diagnostic'); verif(r.s === 200 && r.d.schema.ok === true && r.d.courriel.configure === false && r.d.courriel.manquants.length === 3 && r.d.secrets.RESEND_API_KEY === false, 'diagnostic : schéma complet, e-mails « non configuré » avec la liste exacte de ce qui manque', JSON.stringify(r.d.schema.manquants) + JSON.stringify(r.d.courriel));
r = await sup.get('/api/superviseur/courriels'); verif(r.s === 200 && r.d.configure === false && !/re_[A-Za-z0-9]{8,}/.test(JSON.stringify(r.d)), 'état des e-mails lisible par le superviseur, sans aucun secret');
r = await tech.get('/api/superviseur/courriels'); verif(r.s === 403, 'état des e-mails fermé au technicien');

bilan('Tests fournisseurs, carte et tableau de bord');
