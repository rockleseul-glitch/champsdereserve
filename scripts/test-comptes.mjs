// Tests de la gestion des utilisateurs (mission « création, invitation et gestion des comptes »).
// Le VRAI Worker (src/index.js) est appelé comme le ferait un navigateur ; la base est SQLite en mémoire avec les VRAIES migrations (0001 → 0006).
// Limite : D1 est simulé (node:sqlite) ; le comportement sur un vrai D1 reste à vérifier en préproduction (docs/16).
import { readFileSync } from 'node:fs';
import { creerHarnais } from './harnais.mjs';
import { creerD1 } from './d1-simule.mjs';
import { creerR2 } from './r2-simule.mjs';
import { genererSql } from './creer-superviseur.mjs';
import { hacher, verifier, sha256 } from '../src/auth.js';
import worker from '../src/index.js';

const { db, Client, connecter, verif, bilan } = creerHarnais();
const raw = db.raw;
const un = (sql, ...a) => raw.prepare(sql).get(...a);
const tous = (sql, ...a) => raw.prepare(sql).all(...a);
const nb = (sql, ...a) => un(sql, ...a).n;
const refuse = async (f) => { try { await f(); return false; } catch { return true; } };
const jetonDe = (lien) => lien.split('#t=')[1];
const anon = () => new Client();
const echec = (id, mdp) => anon().post('/api/auth/connexion', { identifiant: id, motDePasse: mdp });
const PRINCIPAL = 'admin@fleurichamps.test', MDP_P = 'Initial-Secret-123';
const MOTS_DE_PASSE = [MDP_P];

// ====================== 1 et 2. Premier superviseur : procédure technique, une seule fois ======================
console.log('1-2. Initialisation du premier superviseur');
verif(nb("SELECT COUNT(*) AS n FROM utilisateurs WHERE role_id = 3") === 0, 'départ : aucun superviseur dans la base');
const sql = await genererSql({ nom: 'Admin Principal', identifiant: PRINCIPAL, mdp: MDP_P });
verif(!sql.includes(MDP_P), 'le SQL produit ne contient jamais le mot de passe');
raw.exec(sql);
const adm = un('SELECT * FROM utilisateurs WHERE identifiant = ?', PRINCIPAL);
verif(adm && adm.role_id === 3 && adm.principal === 1 && adm.actif === 1 && adm.en_attente === 0, 'compte créé : rôle superviseur, principal, actif');
verif(adm.mdp_hash.length === 64 && adm.mdp_hash !== MDP_P && !JSON.stringify(adm).includes(MDP_P) && await verifier(MDP_P, adm.mdp_hash, adm.mdp_sel), 'mot de passe haché (PBKDF2, même procédé que le reste de l\'application)');
verif(nb("SELECT COUNT(*) AS n FROM journal WHERE action = 'initialisation_superviseur'") === 1, 'initialisation tracée dans le journal');
const sup = await connecter(PRINCIPAL, MDP_P);
verif((await sup.get('/api/moi')).d.role === 'superviseur', 'le superviseur principal peut se connecter');
// Deuxième initialisation, y compris avec d'autres identifiants : sans effet
raw.exec(await genererSql({ nom: 'Intrus', identifiant: 'intrus@test.test', mdp: 'AutreSecret-456' }));
raw.exec(sql);
verif(nb('SELECT COUNT(*) AS n FROM utilisateurs WHERE role_id = 3') === 1 && !un("SELECT 1 AS x FROM utilisateurs WHERE identifiant = 'intrus@test.test'"), 'deuxième initialisation (autre identifiant, ou rejeu du même SQL) : refusée, aucun superviseur ajouté');
verif(nb("SELECT COUNT(*) AS n FROM journal WHERE action = 'initialisation_superviseur'") === 1 && nb('SELECT COUNT(*) AS n FROM utilisateurs WHERE principal = 1') === 1, 'un seul superviseur principal, une seule trace d\'initialisation');
verif(await refuse(() => genererSql({ nom: 'A', identifiant: 'x', mdp: 'Initial-Secret-123' })) && await refuse(() => genererSql({ nom: 'Nom Valide', identifiant: 'id@test.test', mdp: 'court' })) && await refuse(() => genererSql({ nom: 'Nom Valide', identifiant: 'avec espace', mdp: 'Initial-Secret-123' })), 'le script refuse nom, identifiant ou mot de passe invalides');
{ const d2 = creerD1(); d2.raw.exec(await genererSql({ nom: "O'Brien'; DROP TABLE utilisateurs;--", identifiant: "ob'rien@test.test", mdp: 'Initial-Secret-123' })); const u = d2.raw.prepare('SELECT nom, identifiant, principal FROM utilisateurs').all(); verif(u.length === 1 && u[0].nom === "O'Brien'; DROP TABLE utilisateurs;--" && u[0].principal === 1, 'apostrophes et tentative d\'injection dans le nom : échappées, rien d\'exécuté'); }
// Aucun chemin public vers le rôle superviseur
const visiteur = anon();
verif((await visiteur.post('/api/superviseur/utilisateurs', { role: 'superviseur', nom: 'Pirate', identifiant: 'pirate@test.test', motDePasse: 'Pirate-Secret-123' })).s === 401, 'visiteur : création de compte superviseur refusée (401)');
const ins = await visiteur.post('/api/auth/inscription', { nom: 'Faux Superviseur', identifiant: 'faux@test.test', motDePasse: 'motdepasse1', role: 'superviseur', role_id: 3, principal: 1, delegue_superviseurs: 1, actif: 1 });
const faux = un("SELECT u.principal, u.delegue_superviseurs, r.code FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE u.identifiant = 'faux@test.test'");
verif(ins.s === 201 && faux.code === 'partenaire' && faux.principal === 0 && faux.delegue_superviseurs === 0, 'inscription publique avec role/principal dans le corps : le compte reste « partenaire » simple');
verif((await visiteur.post('/api/invitations/activer', { jeton: 'a'.repeat(64), motDePasse: 'Pirate-Secret-123' })).s === 410, 'activation avec un jeton inventé : refusée');

// ====================== 3 et 4. Technicien invité ======================
console.log('3-4. Création et activation d\'un technicien');
const corpsTech = { nom: 'Kofi Mensah', identifiant: 'kofi@test.test', telephone: '0707070711', email: 'kofi@pro.test', role: 'superviseur', role_id: 3, principal: 1, delegue_superviseurs: 1, actif: 1, en_attente: 0 };
const r1 = await sup.post('/api/superviseur/invitations/technicien', corpsTech);
verif(r1.s === 201 && r1.d.role === 'technicien' && /^https:\/\/t\.local\/activation\.html#t=[a-f0-9]{64}$/.test(r1.d.lien) && r1.h.get('Cache-Control') === 'no-store', 'invitation technicien : 201, lien personnel de 256 bits dans le fragment (#t=), réponse non mise en cache', JSON.stringify(r1.d));
const J1 = jetonDe(r1.d.lien), tid = r1.d.id;
const tu = un("SELECT u.*, r.code AS role FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE u.id = ?", tid);
verif(tu.role === 'technicien' && tu.actif === 0 && tu.en_attente === 1 && tu.principal === 0 && tu.delegue_superviseurs === 0 && tu.telephone === '+2250707070711' && tu.email === 'kofi@pro.test', 'compte créé avec le rôle technicien (champs de rôle/droits du corps ignorés), inactif et en attente, coordonnées enregistrées');
const inv1 = un('SELECT * FROM invitations WHERE utilisateur_id = ?', tid);
verif(inv1.jeton_hash === await sha256(J1) && inv1.utilise_le === null && inv1.revoquee_le === null, 'seule l\'empreinte SHA-256 du jeton est stockée');
{ let trouve = false; for (const t of tous("SELECT name FROM sqlite_master WHERE type = 'table'")) if (JSON.stringify(tous(`SELECT * FROM "${t.name}"`)).includes(J1)) trouve = true; verif(!trouve, 'le jeton n\'apparaît en clair dans AUCUNE table de la base'); }
verif((await echec('kofi@test.test', 'MotDePasseDevine-1')).s === 401, 'technicien non activé : connexion impossible');
verif(!JSON.stringify((await sup.get('/api/superviseur/comptes')).d).includes(J1) && !JSON.stringify((await sup.get('/api/superviseur/invitations')).d).includes(J1), 'le lien n\'est jamais renvoyé par les listes (affiché une seule fois à la création)');
const v1 = await anon().post('/api/invitations/verifier', { jeton: J1 });
verif(v1.s === 200 && v1.d.nom === 'Kofi Mensah' && v1.d.role === 'technicien' && Object.keys(v1.d).sort().join() === 'expire_le,identifiant,nom,role', 'le titulaire du lien voit uniquement son nom, son identifiant et son rôle');
verif((await anon().post('/api/invitations/activer', { jeton: J1, motDePasse: 'court' })).s === 400 && (await anon().post('/api/invitations/activer', { jeton: J1, motDePasse: 'kofi@test.test' })).s === 400, 'mot de passe trop court ou identique à l\'identifiant : refusé, le lien reste utilisable');
verif((await anon().post('/api/invitations/verifier', { jeton: J1 })).s === 200, 'lien toujours valable après un essai refusé');
const MDP_K = 'Kofi-Secret-2026'; MOTS_DE_PASSE.push(MDP_K);
verif((await anon().post('/api/invitations/activer', { jeton: J1, motDePasse: MDP_K })).s === 200, 'activation avec le lien : compte activé');
const tech = await connecter('kofi@test.test', MDP_K);
const ku = un('SELECT * FROM utilisateurs WHERE id = ?', tid);
verif(ku.actif === 1 && ku.en_attente === 0 && ku.active_le && await verifier(MDP_K, ku.mdp_hash, ku.mdp_sel), 'compte actif, date d\'activation enregistrée, mot de passe choisi par le titulaire (haché)');
verif((await tech.get('/api/moi')).d.role === 'technicien' && (await tech.get('/api/technicien/annonces')).s === 200, 'le technicien se connecte à son espace');

// ====================== 6. Lien déjà utilisé ======================
console.log('6. Lien déjà utilisé');
const rejeu = await anon().post('/api/invitations/activer', { jeton: J1, motDePasse: 'Pirate-Secret-999' });
verif(rejeu.s === 410 && (await anon().post('/api/invitations/verifier', { jeton: J1 })).s === 410, 'lien déjà utilisé : refusé (vérification et activation)');
verif((await echec('kofi@test.test', 'Pirate-Secret-999')).s === 401 && (await connecter('kofi@test.test', MDP_K)), 'le mot de passe n\'a pas été écrasé par le rejeu');

// ====================== 5. Lien expiré ; renouvellement ======================
console.log('5. Lien expiré et renouvellement');
const r2 = await sup.post('/api/superviseur/invitations/technicien', { nom: 'Expire Test', identifiant: 'expire@test.test' });
const J2 = jetonDe(r2.d.lien);
raw.prepare("UPDATE invitations SET expire_le = datetime('now','-1 minute') WHERE utilisateur_id = ?").run(r2.d.id);
verif((await anon().post('/api/invitations/verifier', { jeton: J2 })).s === 410 && (await anon().post('/api/invitations/activer', { jeton: J2, motDePasse: 'Expire-Secret-123' })).s === 410, 'lien expiré : refusé (vérification et activation)');
verif(un('SELECT en_attente, actif FROM utilisateurs WHERE id = ?', r2.d.id).en_attente === 1 && (await echec('expire@test.test', 'Expire-Secret-123')).s === 401, 'un lien expiré n\'active rien : le compte reste en attente, sans accès');
const li = (await sup.get('/api/superviseur/invitations')).d.find((i) => i.utilisateur_id === r2.d.id);
verif(li && li.etat === 'expiree', 'la liste des invitations marque le lien comme expiré');
const r2b = await sup.post(`/api/superviseur/comptes/${r2.d.id}/invitation`, {});
verif(r2b.s === 201 && /#t=[a-f0-9]{64}$/.test(r2b.d.lien), 'renouvellement : nouveau lien généré');
const J2b = jetonDe(r2b.d.lien);
verif(J2b !== J2 && (await anon().post('/api/invitations/verifier', { jeton: J2 })).s === 410 && (await anon().post('/api/invitations/verifier', { jeton: J2b })).s === 200, 'l\'ancien lien est invalide, le nouveau est valable');
verif((await anon().post('/api/invitations/activer', { jeton: J2b, motDePasse: 'Expire-Secret-123' })).s === 200, 'activation avec le lien renouvelé');
MOTS_DE_PASSE.push('Expire-Secret-123');
for (const mauvais of [undefined, null, 12, {}, [], '', 'abc', 'A'.repeat(64), J1.toUpperCase(), J1 + 'a', "' OR 1=1 --"]) verif((await anon().post('/api/invitations/verifier', { jeton: mauvais })).s === 410, 'jeton mal formé refusé : ' + JSON.stringify(mauvais)?.slice(0, 30));

// ====================== Révocation ======================
console.log('Révocation et renouvellement');
const r3 = await sup.post('/api/superviseur/invitations/technicien', { nom: 'Revoque Test', identifiant: 'revoque@test.test' });
const J3 = jetonDe(r3.d.lien);
verif((await sup.post(`/api/superviseur/comptes/${r3.d.id}/invitation/revoquer`, {})).s === 200 && (await anon().post('/api/invitations/verifier', { jeton: J3 })).s === 410 && (await anon().post('/api/invitations/activer', { jeton: J3, motDePasse: 'Revoque-Secret-1' })).s === 410, 'invitation révoquée : lien refusé');
verif((await sup.post(`/api/superviseur/comptes/${r3.d.id}/invitation/revoquer`, {})).s === 409, 'révoquer deux fois : message clair (409)');
verif((await sup.post(`/api/superviseur/utilisateurs/${r3.d.id}/actif`, { actif: true })).s === 409 && un('SELECT actif FROM utilisateurs WHERE id = ?', r3.d.id).actif === 0, 'activer à la main un compte jamais activé : refusé');
verif((await sup.post(`/api/superviseur/comptes/${tid}/invitation`, {})).s === 409 && (await sup.post(`/api/superviseur/comptes/${tid}/invitation/revoquer`, {})).s === 409, 'compte déjà activé : plus d\'invitation à renouveler ni à révoquer');
const r3b = await sup.post(`/api/superviseur/comptes/${r3.d.id}/invitation`, {});
verif(r3b.s === 201 && (await anon().post('/api/invitations/verifier', { jeton: jetonDe(r3b.d.lien) })).s === 200, 'après révocation, un nouveau lien peut être émis');
verif(nb("SELECT COUNT(*) AS n FROM invitations WHERE utilisateur_id = ? AND utilise_le IS NULL AND revoquee_le IS NULL", r3.d.id) === 1, 'un seul lien ouvert par compte');
// validations de création
verif((await sup.post('/api/superviseur/invitations/technicien', { nom: 'Doublon', identifiant: 'kofi@test.test' })).s === 409 && (await sup.post('/api/superviseur/invitations/technicien', { nom: 'Doublon', identifiant: 'KOFI@TEST.TEST' })).s === 409, 'identifiant déjà utilisé (même en majuscules) : 409, aucune invitation créée');
verif((await sup.post('/api/superviseur/invitations/technicien', { nom: 'X', identifiant: 'nouveau@test.test' })).s === 400 && (await sup.post('/api/superviseur/invitations/technicien', { nom: 'Nom Valide', identifiant: 'a b' })).s === 400 && (await sup.post('/api/superviseur/invitations/technicien', { nom: 'Nom Valide', identifiant: 'ab' })).s === 400 && (await sup.post('/api/superviseur/invitations/technicien', { nom: 'Nom Valide', identifiant: 'ok@test.test', telephone: '12' })).s === 400 && (await sup.post('/api/superviseur/invitations/technicien', { nom: 'Nom Valide', identifiant: 'ok@test.test', email: 'pasunmail' })).s === 400, 'nom, identifiant, téléphone ou e-mail invalides : refusés');
verif(nb("SELECT COUNT(*) AS n FROM utilisateurs WHERE identifiant IN ('ok@test.test','nouveau@test.test')") === 0, 'aucun compte fantôme créé par une demande refusée');
{ const c = new Client(); c.cookie = sup.cookie; verif((await c.post('/api/superviseur/invitations/technicien', { nom: 'Origine Etrangere', identifiant: 'origine@test.test' }, { Origin: 'https://evil.example' })).s === 403 && !un("SELECT 1 AS x FROM utilisateurs WHERE identifiant = 'origine@test.test'"), 'requête venue d\'un autre site (Origin étranger) : refusée, rien créé'); }

// ====================== 7 et 8. Superviseurs secondaires, délégation ======================
console.log('7-8. Superviseurs secondaires');
const rs = await sup.post('/api/superviseur/invitations/superviseur', { nom: 'Ama Second', identifiant: 'ama@test.test', principal: 1, role: 'technicien' });
verif(rs.s === 201 && rs.d.role === 'superviseur' && un("SELECT principal, delegue_superviseurs, en_attente FROM utilisateurs WHERE id = ?", rs.d.id).principal === 0, 'le principal invite un superviseur : compte superviseur secondaire (principal/rôle du corps ignorés)');
verif((await echec('ama@test.test', 'Ama-Secret-2026')).s === 401, 'superviseur invité mais non activé : aucun accès');
const MDP_A = 'Ama-Secret-2026'; MOTS_DE_PASSE.push(MDP_A);
verif((await anon().post('/api/invitations/activer', { jeton: jetonDe(rs.d.lien), motDePasse: MDP_A })).s === 200, 'activation du superviseur par son lien');
let ama = await connecter('ama@test.test', MDP_A);
const amaU = un('SELECT id, principal FROM utilisateurs WHERE identifiant = ?', 'ama@test.test');
verif((await ama.get('/api/moi')).d.role === 'superviseur' && amaU.principal === 0 && (await ama.get('/api/superviseur/tableau-de-bord')).s === 200, 'le superviseur secondaire a ses identifiants et accède à la supervision');
const avant = nb('SELECT COUNT(*) AS n FROM utilisateurs'), invAvantSup = nb('SELECT COUNT(*) AS n FROM invitations');
const tentative = await ama.post('/api/superviseur/invitations/superviseur', { nom: 'Pirate Un', identifiant: 'pirate1@test.test' });
verif(tentative.s === 403 && nb('SELECT COUNT(*) AS n FROM utilisateurs') === avant && nb('SELECT COUNT(*) AS n FROM invitations') === invAvantSup, 'superviseur secondaire sans autorisation : invitation de superviseur refusée (403), aucun compte ni lien créé');
verif(!un("SELECT 1 AS x FROM utilisateurs WHERE identifiant = 'pirate1@test.test'") && nb('SELECT COUNT(*) AS n FROM utilisateurs') === avant, 'aucune trace du compte refusé dans la base');
verif((await ama.post(`/api/superviseur/superviseurs/${amaU.id}/delegation`, { delegue: true })).s === 403 && un('SELECT delegue_superviseurs AS d FROM utilisateurs WHERE id = ?', amaU.id).d === 0, 'un secondaire ne peut pas s\'attribuer la délégation');
const adminId = adm.id;
verif((await ama.post(`/api/superviseur/utilisateurs/${adminId}/actif`, { actif: false })).s === 403 && un('SELECT actif FROM utilisateurs WHERE id = ?', adminId).actif === 1, 'un secondaire ne peut pas désactiver le superviseur principal');
verif((await ama.post('/api/superviseur/invitations/technicien', { nom: 'Tech Par Ama', identifiant: 'techama@test.test' })).s === 201, 'un superviseur secondaire peut inviter des techniciens');
// Invitation de superviseur en attente, créée par le principal : un secondaire n'y touche pas
const rp = await sup.post('/api/superviseur/invitations/superviseur', { nom: 'Pending Sup', identifiant: 'pending@test.test' });
verif((await ama.post(`/api/superviseur/comptes/${rp.d.id}/invitation/revoquer`, {})).s === 403 && (await ama.post(`/api/superviseur/comptes/${rp.d.id}/invitation`, {})).s === 403 && (await anon().post('/api/invitations/verifier', { jeton: jetonDe(rp.d.lien) })).s === 200, 'un secondaire ne peut ni révoquer ni renouveler l\'invitation d\'un superviseur');
// Délégation explicite
verif((await sup.post(`/api/superviseur/superviseurs/${amaU.id}/delegation`, { delegue: true })).s === 200, 'le principal accorde explicitement la délégation');
const rb = await ama.post('/api/superviseur/invitations/superviseur', { nom: 'Bob Delegue', identifiant: 'bob@test.test' });
verif(rb.s === 201 && un('SELECT principal FROM utilisateurs WHERE id = ?', rb.d.id).principal === 0, 'superviseur délégué : peut inviter un superviseur (toujours secondaire)');
verif((await ama.post(`/api/superviseur/comptes/${rb.d.id}/invitation/revoquer`, {})).s === 200 && (await ama.post(`/api/superviseur/comptes/${rb.d.id}/invitation`, {})).s === 201, 'le délégué gère les invitations qu\'il a lui-même émises');
verif((await ama.post(`/api/superviseur/comptes/${rp.d.id}/invitation/revoquer`, {})).s === 403 && (await ama.post(`/api/superviseur/superviseurs/${amaU.id}/delegation`, { delegue: true })).s === 403, 'le délégué ne gère pas les invitations du principal et ne délègue pas');
verif((await ama.post(`/api/superviseur/utilisateurs/${adminId}/actif`, { actif: false })).s === 403, 'le délégué ne peut toujours pas désactiver le principal');
verif((await sup.post(`/api/superviseur/superviseurs/${amaU.id}/delegation`, { delegue: false })).s === 200 && (await ama.post('/api/superviseur/invitations/superviseur', { nom: 'Pirate Deux', identifiant: 'pirate2@test.test' })).s === 403, 'délégation retirée : l\'invitation de superviseur est de nouveau refusée');
verif((await sup.post(`/api/superviseur/superviseurs/${adminId}/delegation`, { delegue: true })).s === 409 && (await sup.post(`/api/superviseur/superviseurs/${tid}/delegation`, { delegue: true })).s === 404 && (await sup.post(`/api/superviseur/superviseurs/${rp.d.id}/delegation`, { delegue: true })).s === 409, 'délégation impossible vers le principal, un technicien ou un superviseur non activé');

// ====================== 10 et 11. Technicien et élévation de privilèges ======================
console.log('10-11. Technicien refusé, élévation de privilèges');
const SUP_GET = ['/api/superviseur/comptes', '/api/superviseur/invitations', '/api/superviseur/journal', '/api/superviseur/partenaires', '/api/superviseur/techniciens', '/api/superviseur/reservations', '/api/superviseur/tableau-de-bord', '/api/superviseur/annonces', '/api/superviseur/parametres', '/api/superviseur/diagnostic', '/api/superviseur/notifications', '/api/commerce/produits'];
const SUP_POST = [['/api/superviseur/invitations/technicien', { nom: 'Nom Valide', identifiant: 'elev1@test.test' }], ['/api/superviseur/invitations/superviseur', { nom: 'Nom Valide', identifiant: 'elev2@test.test' }], [`/api/superviseur/comptes/${rp.d.id}/invitation`, {}], [`/api/superviseur/comptes/${rp.d.id}/invitation/revoquer`, {}],
  [`/api/superviseur/superviseurs/${amaU.id}/delegation`, { delegue: true }], [`/api/superviseur/utilisateurs/${adminId}/actif`, { actif: false }], ['/api/superviseur/utilisateurs', { role: 'superviseur', nom: 'Nom Valide', identifiant: 'elev3@test.test', motDePasse: 'Elev-Secret-1234' }], ['/api/superviseur/utilisateurs', { role: 'technicien', nom: 'Nom Valide', identifiant: 'elev4@test.test', motDePasse: 'Elev-Secret-1234' }]];
const partenaire = await (async () => { await anon().post('/api/auth/inscription', { nom: 'Partenaire Un', identifiant: 'p1@test.test', motDePasse: 'motdepasse1' }); return connecter('p1@test.test', 'motdepasse1'); })();
const comptesAvant = nb('SELECT COUNT(*) AS n FROM utilisateurs'), invAvant = nb('SELECT COUNT(*) AS n FROM invitations');
for (const [nom, c, attendu] of [['technicien', tech, 403], ['partenaire', partenaire, 403], ['visiteur', anon(), 401]]) {
  let bons = 0, total = 0;
  for (const g of SUP_GET) { total++; if ((await c.get(g)).s === attendu) bons++; }
  for (const [p, b] of SUP_POST) { total++; if ((await c.post(p, b)).s === attendu) bons++; }
  verif(bons === total, `${nom} : ${total} routes de supervision refusées (${attendu})`, `${bons}/${total}`);
}
verif(nb('SELECT COUNT(*) AS n FROM utilisateurs') === comptesAvant && nb('SELECT COUNT(*) AS n FROM invitations') === invAvant, 'aucune de ces tentatives n\'a créé de compte ni d\'invitation');
verif((await tech.post('/api/superviseur/invitations/technicien', { nom: 'Nom Valide', identifiant: 'elev5@test.test' }, { 'X-Role': 'superviseur', Authorization: 'Bearer superviseur' })).s === 403, 'en-têtes de rôle inventés par le navigateur : ignorés');
{ const c = new Client(); c.cookie = 'session=' + 'a1'.repeat(32); verif((await c.get('/api/moi')).s === 401 && (await c.post('/api/superviseur/invitations/technicien', { nom: 'Nom Valide', identifiant: 'elev6@test.test' })).s === 401, 'cookie de session inventé : refusé'); }
verif((await tech.get('/api/moi')).d.role === 'technicien' && (await tech.get('/api/moi')).d.permissions.every((p) => !/utilisateur|parametres|commerce|photo/.test(p)), 'les permissions du technicien ne contiennent aucun droit de gestion');
// Filet de sécurité au niveau base : même une requête SQL fautive ne peut pas élever un compte
verif(await refuse(() => raw.prepare("UPDATE utilisateurs SET role_id = 3 WHERE identifiant = 'kofi@test.test'").run()), 'base : changer le rôle d\'un compte est impossible (déclencheur)');
verif(await refuse(() => raw.prepare("UPDATE utilisateurs SET principal = 1 WHERE identifiant = 'kofi@test.test'").run()), 'base : un technicien ne peut pas devenir « principal »');
verif(await refuse(() => raw.prepare("UPDATE utilisateurs SET principal = 1 WHERE identifiant = 'ama@test.test'").run()), 'base : un deuxième superviseur principal est impossible');
verif(await refuse(() => raw.prepare("UPDATE utilisateurs SET actif = 0 WHERE principal = 1").run()) && await refuse(() => raw.prepare("UPDATE utilisateurs SET principal = 0 WHERE principal = 1").run()), 'base : le superviseur principal ne peut être ni désactivé ni rétrogradé');
verif(await refuse(() => raw.prepare("UPDATE utilisateurs SET actif = 1 WHERE identifiant = 'pending@test.test'").run()), 'base : un compte invité non activé ne peut pas être rendu actif sans activation');
verif(await refuse(() => raw.prepare("INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel,principal) VALUES ('p@x.test','P',2,'h','s',1)").run()), 'base : insertion d\'un « principal » qui n\'est pas superviseur refusée');

// ====================== 9. Espace commun des superviseurs ======================
console.log('9. Données partagées entre superviseurs');
const lot = await tech.post('/api/lots', { produit_id: 1, reference: 'LOT-PARTAGE' });
await tech.post('/api/previsions', { lot_id: lot.d.id, qte_estimee: 100, marge_securite: 0, date_dispo_prevue: '2027-03-01' });
const prop = await tech.post('/api/propositions', { lot_id: lot.d.id, titre: 'Alevins partagés', qte_annoncee: 60, prix: 150 });
verif((await sup.post(`/api/superviseur/annonces/${prop.d.id}/statut`, { action: 'publier' })).s === 200, 'annonce publiée par le superviseur principal');
const resa = [];
for (const n of ['A', 'B']) resa.push((await anon().post('/api/reservations', { annonce_id: prop.d.id, quantite: 10, nom: 'Client ' + n, telephone: n === 'A' ? '0707070720' : '0707070721' })).d.reference);
const [lp, la] = [(await sup.get('/api/superviseur/reservations')).d, (await ama.get('/api/superviseur/reservations')).d];
verif(lp.length === 2 && JSON.stringify(lp) === JSON.stringify(la), 'les deux superviseurs voient les mêmes réservations et coordonnées (même base)');
verif(JSON.stringify((await sup.get('/api/superviseur/tableau-de-bord')).d) === JSON.stringify((await ama.get('/api/superviseur/tableau-de-bord')).d) && JSON.stringify((await sup.get('/api/superviseur/annonces')).d) === JSON.stringify((await ama.get('/api/superviseur/annonces')).d), 'même tableau de bord et mêmes annonces (stocks, prévisions, publications des techniciens)');
const [c1, c2] = await Promise.all([sup.post(`/api/superviseur/reservations/${resa[0]}/action`, { action: 'confirmer' }), ama.post(`/api/superviseur/reservations/${resa[1]}/action`, { action: 'confirmer' })]);
verif(c1.s === 200 && c2.s === 200, 'deux superviseurs travaillent en même temps sur la même plateforme');
const st = un('SELECT qte_bloquee AS b, qte_confirmee AS c FROM annonces WHERE id = ?', prop.d.id);
verif(st.b === 0 && st.c === 20, 'stock cohérent après les deux confirmations simultanées', JSON.stringify(st));
const det = (await sup.get(`/api/superviseur/reservations/${resa[1]}`)).d;
verif(det.historique.some((h) => h.acteur === 'Ama Second' && h.nouveau === 'confirmee') && (await ama.get(`/api/superviseur/reservations/${resa[0]}`)).d.historique.some((h) => h.acteur === 'Admin Principal'), 'chaque action est attribuée au compte qui l\'a faite');
verif(nb('SELECT COUNT(*) AS n FROM annonces') === 1, 'une seule base, un seul espace de travail (pas de données par superviseur)');
verif(!JSON.stringify((await tech.get('/api/technicien/reservations')).d).includes('0707070720'), 'non-régression : le technicien ne voit toujours aucune coordonnée client');
const conn = (await sup.get('/api/superviseur/comptes')).d.superviseurs;
verif(nb("SELECT COUNT(DISTINCT acteur_id) AS n FROM journal WHERE action = 'connexion' AND acteur_id IN (?,?)", adminId, amaU.id) === 2 && conn.find((u) => u.id === adminId).derniere_connexion && conn.find((u) => u.id === amaU.id).derniere_connexion, 'chaque superviseur a son propre historique de connexion');

// ====================== Gestion des comptes : statuts, désactivation, protections ======================
console.log('Gestion des comptes');
const liste = (await sup.get('/api/superviseur/comptes')).d;
verif(liste.droits.principal === true && liste.droits.peut_inviter_superviseurs === true && (await ama.get('/api/superviseur/comptes')).d.droits.principal === false, 'la liste indique les droits du compte connecté (le serveur reste seul juge)');
const parNom = (n) => [...liste.techniciens, ...liste.superviseurs].find((u) => u.nom === n);
verif(parNom('Kofi Mensah').statut === 'actif' && parNom('Revoque Test').statut === 'en_attente' && parNom('Pending Sup').statut === 'en_attente' && parNom('Admin Principal').principal === 1 && parNom('Kofi Mensah').cree_le && parNom('Kofi Mensah').invite_par === 'Admin Principal', 'liste techniciens et superviseurs : statut, date de création, invitant');
verif(!/mdp_hash|mdp_sel|jeton/.test(JSON.stringify(liste)) && !/mdp_hash|mdp_sel|jeton/.test(JSON.stringify((await sup.get('/api/superviseur/invitations')).d)), 'aucune empreinte de mot de passe ni de jeton dans les listes');
{ const re = await sup.post('/api/superviseur/invitations/technicien', { nom: 'Expire Seul', identifiant: 'expireseul@test.test' }); raw.prepare("UPDATE invitations SET expire_le = datetime('now','-1 hour') WHERE utilisateur_id = ?").run(re.d.id); }
const etats = new Set((await sup.get('/api/superviseur/invitations')).d.map((i) => i.etat));
verif(['valide', 'utilisee', 'expiree', 'revoquee'].every((e) => etats.has(e)), 'liste des invitations : états valide, utilisée, expirée, révoquée');
verif((await tech.get('/api/moi')).s === 200, 'avant désactivation : session du technicien active');
verif((await sup.post(`/api/superviseur/utilisateurs/${tid}/actif`, { actif: false })).s === 200 && (await tech.get('/api/moi')).s === 401 && (await echec('kofi@test.test', MDP_K)).s === 401, 'désactivation : sessions coupées immédiatement, connexion refusée');
verif((await sup.post(`/api/superviseur/utilisateurs/${tid}/actif`, { actif: true })).s === 200 && (await connecter('kofi@test.test', MDP_K)), 'réactivation : le technicien se reconnecte avec son mot de passe');
verif((await sup.post(`/api/superviseur/utilisateurs/${adminId}/actif`, { actif: false })).s === 409 && un('SELECT actif FROM utilisateurs WHERE id = ?', adminId).actif === 1, 'protection : le superviseur principal ne peut pas se désactiver');
verif((await sup.post(`/api/superviseur/utilisateurs/${amaU.id}/actif`, { actif: false })).s === 200 && (await ama.get('/api/moi')).s === 401 && (await sup.post(`/api/superviseur/utilisateurs/${amaU.id}/actif`, { actif: true })).s === 200, 'le principal désactive (sessions coupées) puis réactive un superviseur secondaire');
ama = await connecter('ama@test.test', MDP_A);
verif((await sup.post('/api/superviseur/utilisateurs/99999/actif', { actif: false })).s === 404, 'compte inexistant : 404');

// ====================== Concurrence, limitation, traçabilité ======================
console.log('Concurrence, limitation, journal');
const rc = await sup.post('/api/superviseur/invitations/technicien', { nom: 'Course Test', identifiant: 'course@test.test' });
const duel = await Promise.all([anon().post('/api/invitations/activer', { jeton: jetonDe(rc.d.lien), motDePasse: 'Course-Secret-AAA1' }), anon().post('/api/invitations/activer', { jeton: jetonDe(rc.d.lien), motDePasse: 'Course-Secret-BBB2' })]);
verif(duel.map((d) => d.s).sort().join() === '200,410', 'deux activations simultanées avec le même lien : une seule réussit', duel.map((d) => d.s).join());
const gagnant = duel[0].s === 200 ? 'Course-Secret-AAA1' : 'Course-Secret-BBB2', perdant = duel[0].s === 200 ? 'Course-Secret-BBB2' : 'Course-Secret-AAA1';
MOTS_DE_PASSE.push('Course-Secret-AAA1', 'Course-Secret-BBB2');
verif((await connecter('course@test.test', gagnant)) && (await echec('course@test.test', perdant)).s === 401, 'seul le mot de passe du premier est enregistré');
{ const ip = { 'CF-Connecting-IP': '203.0.113.77' }; let dernier = 0, premiers410 = 0;
  for (let i = 0; i < 31; i++) { const r = await new Client().appel('POST', '/api/invitations/verifier', { jeton: 'f'.repeat(64) }, ip); dernier = r.s; if (i < 30 && r.s === 410) premiers410++; }
  verif(premiers410 === 30 && dernier === 429, 'essais de liens limités par connexion (30 par 15 min) : la 31e est refusée (429)'); }
const actions = new Set(tous('SELECT action FROM journal').map((j) => j.action));
for (const a of ['initialisation_superviseur', 'creation_compte', 'invitation_creee', 'invitation_renouvelee', 'invitation_revoquee', 'activation_compte', 'compte_desactive', 'compte_active', 'delegation_accordee', 'delegation_retiree']) verif(actions.has(a), 'journal : opération « ' + a + ' » tracée');
const tout = JSON.stringify(tous('SELECT * FROM journal'));
verif(!MOTS_DE_PASSE.some((m) => tout.includes(m)) && !/[a-f0-9]{64}/.test(tout.replace(/utilisateur:\d+/g, '')), 'le journal ne contient ni mot de passe ni jeton');
const jr = (await ama.get('/api/superviseur/journal')).d;
verif(jr.some((j) => j.action === 'activation_compte' && j.acteur === 'Kofi Mensah') && jr.some((j) => j.action === 'invitation_creee' && j.acteur === 'Admin Principal'), 'le journal est visible des superviseurs et nomme l\'auteur de chaque opération');
{ const d = (await sup.get('/api/superviseur/diagnostic')).d; verif(d.schema.ok === true, 'diagnostic : schéma complet (table et garde-fous de la migration 0006 présents)', JSON.stringify(d.schema)); }
{ // un compte supprimé de la liste « techniciens » historique reste cohérent : la route existante liste aussi les comptes en attente
  const t = (await sup.get('/api/superviseur/techniciens')).d; verif(Array.isArray(t) && t.some((x) => x.identifiant === 'kofi@test.test'), 'non-régression : GET /api/superviseur/techniciens répond toujours'); }

// ====================== Migration sur une base existante remplie ======================
console.log('Migration 0006 sur une base existante');
{
  const ancien = creerD1({ jusqua: 5 }), r = ancien.raw, sqlM = readFileSync(new URL('../migrations/0006_comptes_invitations.sql', import.meta.url), 'utf8');
  const h = await hacher('Legacy-Secret-123');
  const ins = r.prepare('INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel,actif) VALUES (?,?,?,?,?,?)');
  ins.run('legacy-sup1@test.test', 'Sup Ancien', 3, h.hash, h.sel, 1); ins.run('legacy-sup2@test.test', 'Sup Recent', 3, h.hash, h.sel, 1); ins.run('legacy-tech@test.test', 'Tech Ancien', 2, h.hash, h.sel, 1); ins.run('legacy-part@test.test', 'Part Ancien', 1, h.hash, h.sel, 0);
  r.exec("INSERT INTO lots(filiere_id,produit_id,reference) VALUES (1,1,'LOT-OLD'); INSERT INTO previsions(lot_id,qte_estimee,marge_securite,qte_annoncable) VALUES (1,100,0,100); INSERT INTO annonces(filiere_id,produit_id,lot_id,titre,unite,qte_annoncee,statut,qte_bloquee) VALUES (1,1,1,'Ancienne annonce','unité',50,'publiee',5); INSERT INTO reservations(reference,annonce_id,lot_id,quantite,suivi_hash) VALUES ('R-OLD111',1,1,5,'h'); INSERT INTO journal(acteur_id,action) VALUES (1,'connexion')");
  const tables = ['utilisateurs', 'roles', 'role_permissions', 'permissions', 'lots', 'previsions', 'annonces', 'reservations', 'journal', 'sessions'];
  const photo = () => Object.fromEntries(tables.map((t) => [t, r.prepare(`SELECT * FROM ${t} ORDER BY 1,2`).all()]));
  const avantM = photo();
  r.exec(sqlM);
  const apres = photo();
  const memeDonnees = (t) => avantM[t].length === apres[t].length && avantM[t].every((l, i) => Object.keys(l).every((k) => l[k] === apres[t][i][k]));
  verif(tables.every(memeDonnees), 'migration 0006 : toutes les lignes et valeurs existantes inchangées (utilisateurs, rôles, permissions, annonces, réservations, journal)');
  const us = r.prepare('SELECT identifiant, principal, en_attente, actif, delegue_superviseurs AS d FROM utilisateurs ORDER BY id').all();
  verif(us.map((u) => u.principal).join() === '1,0,0,0' && us.every((u) => u.en_attente === 0 && u.d === 0) && us.map((u) => u.actif).join() === '1,1,1,0', 'comptes existants : le plus ancien superviseur devient principal, aucun compte en attente, actif/inactif conservés');
  const envM = { DB: ancien, PHOTOS: creerR2(), ASSETS: { fetch: async () => new Response('a') } };
  const appelM = async (m, p, b, c) => { const rep = await worker.fetch(new Request('https://t.local' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(c ? { Cookie: c } : {}) }, body: b ? JSON.stringify(b) : undefined }), envM); return { s: rep.status, d: await rep.json().catch(() => ({})), c: (rep.headers.get('Set-Cookie') || '').split(';')[0] }; };
  const l1 = await appelM('POST', '/api/auth/connexion', { identifiant: 'legacy-sup2@test.test', motDePasse: 'Legacy-Secret-123' });
  verif(l1.s === 200 && (await appelM('GET', '/api/superviseur/reservations', null, l1.c)).s === 200, 'un superviseur existant se connecte toujours après la migration et garde ses droits de supervision');
  verif((await appelM('POST', '/api/superviseur/utilisateurs/1/actif', { actif: false }, l1.c)).s === 403, 'après migration : le superviseur non principal ne peut plus désactiver le principal');
  const l0 = await appelM('POST', '/api/auth/connexion', { identifiant: 'legacy-tech@test.test', motDePasse: 'Legacy-Secret-123' });
  verif(l0.s === 200 && (await appelM('GET', '/api/superviseur/comptes', null, l0.c)).s === 403, 'un technicien existant se connecte toujours et reste sans droit de supervision');
  const colsU = 'identifiant, nom, role_id, mdp_hash, mdp_sel, actif, cree_le', avantRb = { u: r.prepare(`SELECT ${colsU} FROM utilisateurs ORDER BY id`).all(), n: Object.fromEntries(['lots', 'annonces', 'reservations', 'journal', 'sessions'].map((t) => [t, r.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n])) };
  r.exec(readFileSync(new URL('./rollback/0006_annuler_comptes.sql', import.meta.url), 'utf8'));
  const cols = r.prepare("PRAGMA table_info(utilisateurs)").all().map((c) => c.name);
  verif(!['principal', 'en_attente', 'delegue_superviseurs', 'active_le', 'telephone'].some((c) => cols.includes(c)) && !r.prepare("SELECT 1 FROM sqlite_master WHERE name IN ('invitations','trg_role_immuable','ux_superviseur_principal')").get(), 'retour arrière : colonnes, table, index et déclencheurs de 0006 retirés');
  const apresRollback = r.prepare(`SELECT ${colsU} FROM utilisateurs ORDER BY id`).all();
  verif(JSON.stringify(apresRollback) === JSON.stringify(avantRb.u) && Object.entries(avantRb.n).every(([t, n]) => r.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n === n) && avantRb.u.length === 4 && avantRb.u.every((u, i) => u.mdp_hash === avantM.utilisateurs[i].mdp_hash && u.actif === avantM.utilisateurs[i].actif), 'retour arrière : comptes (mots de passe, états) et données métier intacts');
  r.exec(sqlM);
  verif(r.prepare('SELECT COUNT(*) AS n FROM utilisateurs WHERE principal = 1').get().n === 1, 'la migration peut être réappliquée après un retour arrière');
}
bilan('Tests gestion des utilisateurs');
