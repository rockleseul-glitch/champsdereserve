// Tests Partie 2 : récupération de mot de passe, transfert du superviseur principal, récupération d'urgence. Vrai Worker + SQLite en mémoire (migrations 0001 → 0007).
// Limite : D1 simulé ; le fournisseur d'e-mail est un FAUX fournisseur de test (aucun e-mail réel n'est envoyé ni testé).
import { readFileSync } from 'node:fs';
import { creerHarnais } from './harnais.mjs';
import { creerD1 } from './d1-simule.mjs';
import { sqlMdpPrincipal, sqlPromouvoir } from './recuperation-urgence.mjs';
import { genererSql } from './creer-superviseur.mjs';
import { hacher, verifier, sha256 } from '../src/auth.js';
import * as N from '../src/notifications.js';

const { db, env, Client, connecter, creerSuperviseur, verif, bilan } = creerHarnais();
const raw = db.raw, un = (q, ...a) => raw.prepare(q).get(...a), tous = (q, ...a) => raw.prepare(q).all(...a), nb = (q, ...a) => un(q, ...a).n;
const refuse = (f) => { try { f(); return false; } catch { return true; } };
const anon = () => new Client();
const jeton = (l) => l.split('#t=')[1];
const echec = (id, m) => anon().post('/api/auth/connexion', { identifiant: id, motDePasse: m });
const nbPrincipaux = () => nb('SELECT COUNT(*) AS n FROM utilisateurs WHERE principal = 1');
const MDP = { P: 'Principal-Secret-1', S: 'Second-Secret-123', S2: 'Autre-Secret-12345', T: 'Tech-Secret-12345' };

await creerSuperviseur('p@test.test', MDP.P, 'Paul Principal');
await creerSuperviseur('s@test.test', MDP.S, 'Sophie Seconde');
await creerSuperviseur('s2@test.test', MDP.S2, 'Serge Second');
const P = await connecter('p@test.test', MDP.P), S = await connecter('s@test.test', MDP.S); let S2 = await connecter('s2@test.test', MDP.S2);
const id = (i) => un('SELECT id FROM utilisateurs WHERE identifiant = ?', i).id;
const rt = await P.post('/api/superviseur/utilisateurs', { role: 'technicien', nom: 'Tina Tech', identifiant: 'tina@test.test', motDePasse: MDP.T });
const T = await connecter('tina@test.test', MDP.T);
await anon().post('/api/auth/inscription', { nom: 'Paula Partenaire', identifiant: 'paula@test.test', motDePasse: 'Partenaire-12345' });
const tid = id('tina@test.test'), pid = id('p@test.test'), sid = id('s@test.test'), s2id = id('s2@test.test'), parid = id('paula@test.test');
verif(rt.s === 201 && nbPrincipaux() === 1 && un('SELECT principal FROM utilisateurs WHERE id = ?', pid).principal === 1, 'départ : un principal, un secondaire actif, un technicien, un partenaire');

// ====================== RÉCUPÉRATION DE MOT DE PASSE ======================
console.log('Récupération de mot de passe');
const a = await anon().post('/api/auth/mot-de-passe-oublie', { identifiant: 'tina@test.test' });
const b = await anon().post('/api/auth/mot-de-passe-oublie', { identifiant: 'inconnu@test.test' });
verif(a.s === 200 && b.s === 200 && JSON.stringify(a.d) === JSON.stringify(b.d) && /Si ce compte existe/.test(a.d.message), 'réponse IDENTIQUE pour un compte existant et inexistant (aucune fuite)');
verif(!/envoy/i.test(a.d.message.replace(/par e-mail si ce service est actif/, '')) || !/a été envoyé|est envoyé|nous avons envoyé/i.test(a.d.message), 'le message ne prétend jamais qu\'un e-mail est parti');
verif(nb('SELECT COUNT(*) AS n FROM reinitialisations') === 0, 'sans fournisseur d\'e-mail : aucun jeton créé (personne ne pourrait le recevoir)');
const notifs = (await P.get('/api/superviseur/notifications')).d;
verif(notifs.notifications.some((n) => n.evenement === 'demande_reinitialisation' && /Tina Tech/.test(n.texte)) && !notifs.notifications.some((n) => /inconnu/.test(n.texte)), 'la demande est signalée aux superviseurs (compte existant seulement)');
verif((await anon().post('/api/auth/mot-de-passe-oublie', { identifiant: 'tina@test.test' })).s === 200 && (await anon().post('/api/auth/mot-de-passe-oublie', { identifiant: 'tina@test.test' })).s === 200 && (await anon().post('/api/auth/mot-de-passe-oublie', { identifiant: 'tina@test.test' })).s === 429 && (await anon().post('/api/auth/mot-de-passe-oublie', { identifiant: 'inconnu@test.test' })).s === 200 && (await anon().post('/api/auth/mot-de-passe-oublie', { identifiant: 'inconnu@test.test' })).s === 200 && (await anon().post('/api/auth/mot-de-passe-oublie', { identifiant: 'inconnu@test.test' })).s === 429, 'limitation : 3 demandes par heure et par identifiant, existant ou non (429 identique)');
{ let dernier = 0; for (let i = 0; i < 11; i++) dernier = (await new Client().appel('POST', '/api/auth/mot-de-passe-oublie', { identifiant: 'x' + i + '@test.test' }, { 'CF-Connecting-IP': '198.51.100.5' })).s; verif(dernier === 429, 'limitation par connexion : 10 demandes par heure'); }
verif((await anon().post('/api/auth/mot-de-passe-oublie', { identifiant: 'p@test.test', role: 'superviseur' })).s === 200 && (await anon().post('/api/auth/mot-de-passe-oublie', {})).s === 200, 'identifiant absent ou champs superflus : même réponse neutre');

// Lien généré par un superviseur autorisé
const g1 = await P.post(`/api/superviseur/comptes/${tid}/reinitialisation`, {});
verif(g1.s === 201 && /^https:\/\/t\.local\/reinitialisation\.html#t=[a-f0-9]{64}$/.test(g1.d.lien) && g1.d.validite_minutes === 60, 'lien de réinitialisation généré (256 bits, 60 minutes)');
const J1 = jeton(g1.d.lien), r1 = un('SELECT * FROM reinitialisations WHERE utilisateur_id = ?', tid);
verif(r1.jeton_hash === await sha256(J1) && r1.mode === 'superviseur' && !JSON.stringify(tous('SELECT * FROM reinitialisations')).includes(J1), 'seule l\'empreinte du jeton est stockée');
const sessionTina = await connecter('tina@test.test', MDP.T);
const g2 = await P.post(`/api/superviseur/comptes/${tid}/reinitialisation`, {}), J2 = jeton(g2.d.lien);
verif((await anon().post('/api/auth/reinitialiser/verifier', { jeton: J1 })).s === 410 && (await anon().post('/api/auth/reinitialiser/verifier', { jeton: J2 })).s === 200 && nb('SELECT COUNT(*) AS n FROM reinitialisations WHERE utilisateur_id = ? AND utilise_le IS NULL AND invalide_le IS NULL', tid) === 1, 'une nouvelle demande invalide l\'ancien jeton (un seul jeton ouvert)');
verif((await anon().post('/api/auth/reinitialiser', { jeton: J2, motDePasse: 'court' })).s === 400 && (await anon().post('/api/auth/reinitialiser', { jeton: J2, motDePasse: 'tina@test.test' })).s === 400, 'mot de passe trop court ou égal à l\'identifiant : refusé, lien conservé');
const NOUVEAU = 'Nouveau-Secret-2027';
verif((await anon().post('/api/auth/reinitialiser', { jeton: J2, motDePasse: NOUVEAU })).s === 200, 'réinitialisation avec le lien');
verif((await T.get('/api/moi')).s === 401 && (await sessionTina.get('/api/moi')).s === 401, 'politique : toutes les sessions du compte sont fermées après réinitialisation');
verif((await echec('tina@test.test', MDP.T)).s === 401 && (await connecter('tina@test.test', NOUVEAU)), 'ancien mot de passe refusé, nouveau accepté');
verif((await anon().post('/api/auth/reinitialiser', { jeton: J2, motDePasse: 'Pirate-Secret-999' })).s === 410 && (await anon().post('/api/auth/reinitialiser/verifier', { jeton: J2 })).s === 410, 'jeton à usage unique : le rejeu est refusé');
const g3 = await P.post(`/api/superviseur/comptes/${tid}/reinitialisation`, {});
raw.prepare("UPDATE reinitialisations SET expire_le = datetime('now','-1 minute') WHERE utilisateur_id = ? AND utilise_le IS NULL").run(tid);
verif((await anon().post('/api/auth/reinitialiser', { jeton: jeton(g3.d.lien), motDePasse: 'Expire-Secret-123' })).s === 410, 'jeton expiré : refusé');
for (const m of [undefined, null, {}, 'abc', 'A'.repeat(64), "' OR 1=1 --"]) if ((await anon().post('/api/auth/reinitialiser', { jeton: m, motDePasse: 'Whatever-Secret-1' })).s !== 410) verif(false, 'jeton mal formé accepté', JSON.stringify(m));
verif(true, 'jetons mal formés refusés (410)');
const g4 = await P.post(`/api/superviseur/comptes/${tid}/reinitialisation`, {}), J4 = jeton(g4.d.lien);
const duel = await Promise.all([anon().post('/api/auth/reinitialiser', { jeton: J4, motDePasse: 'Course-Secret-AAA1' }), anon().post('/api/auth/reinitialiser', { jeton: J4, motDePasse: 'Course-Secret-BBB2' })]);
verif(duel.map((d) => d.s).sort().join() === '200,410', 'deux réinitialisations simultanées avec le même lien : une seule réussit', duel.map((d) => d.s).join());
const MDP_T2 = duel[0].s === 200 ? 'Course-Secret-AAA1' : 'Course-Secret-BBB2';
// Permissions
const tpar = (c, cible) => c.post(`/api/superviseur/comptes/${cible}/reinitialisation`, {});
verif((await tpar(T, sid)).s === 401 || (await tpar(await connecter('tina@test.test', MDP_T2), sid)).s === 403, 'un technicien ne peut réinitialiser personne (403)');
verif((await tpar(S, tid)).s === 201 && (await tpar(S, parid)).s === 201, 'un superviseur secondaire peut réinitialiser un technicien et un partenaire');
verif((await tpar(S, s2id)).s === 403 && (await tpar(S, pid)).s === 403 && (await tpar(S, sid)).s === 409, 'un secondaire ne réinitialise ni un superviseur, ni le principal, ni lui-même');
verif((await tpar(P, s2id)).s === 201 && (await tpar(P, pid)).s === 409, 'le principal réinitialise un secondaire ; pas lui-même par l\'application');
verif((await tpar(anon(), tid)).s === 401 && (await tpar(P, 99999)).s === 404, 'visiteur refusé ; compte inconnu : 404');
await P.post(`/api/superviseur/utilisateurs/${tid}/actif`, { actif: false });
verif((await tpar(P, tid)).s === 409, 'compte désactivé : refusé');
const inv = await P.post('/api/superviseur/invitations/technicien', { nom: 'En Attente', identifiant: 'attente@test.test' });
verif((await tpar(P, inv.d.id)).s === 409 && (await anon().post('/api/auth/mot-de-passe-oublie', { identifiant: 'attente@test.test' })).s === 200 && nb('SELECT COUNT(*) AS n FROM reinitialisations WHERE utilisateur_id = ?', inv.d.id) === 0, 'compte non activé : pas de réinitialisation (il utilise son invitation)');
await P.post(`/api/superviseur/utilisateurs/${tid}/actif`, { actif: true });

// Fournisseur d'e-mail (FAUX, de test) : la voie « courriel » n'existe que si tout est configuré
console.log('Voie e-mail (faux fournisseur)');
raw.prepare("UPDATE utilisateurs SET email = 'paula@exemple.test' WHERE id = ?").run(parid);
const envoyes = []; N.fournisseurs.email = async (m) => { envoyes.push(m); };
raw.exec("DELETE FROM limites; DELETE FROM tentatives_connexion");
await anon().post('/api/auth/mot-de-passe-oublie', { identifiant: 'paula@test.test' });
verif(envoyes.length === 0, 'fournisseur branché mais APP_URL absent : aucun envoi (le lien n\'est jamais construit depuis l\'en-tête Host)');
env.APP_URL = 'https://champ.exemple.test/';
const avantNotif = nb("SELECT COUNT(*) AS n FROM notifications WHERE evenement = 'demande_reinitialisation'");
const rep = await anon().post('/api/auth/mot-de-passe-oublie', { identifiant: 'paula@test.test' });
const mail = envoyes[0];
verif(envoyes.length === 1 && mail.destinataire === 'paula@exemple.test' && /^Champ de Réserve/.test(mail.message) && /https:\/\/champ\.exemple\.test\/reinitialisation\.html#t=[a-f0-9]{64}/.test(mail.message), 'tout configuré : le lien part vers l\'adresse du compte, construit sur APP_URL');
verif(JSON.stringify(rep.d) === JSON.stringify(a.d) && nb("SELECT COUNT(*) AS n FROM notifications WHERE evenement = 'demande_reinitialisation'") === avantNotif, 'réponse publique inchangée ; pas de signalement aux superviseurs quand le lien est parti');
const Jm = mail.message.match(/#t=([a-f0-9]{64})/)[1];
verif(un('SELECT mode FROM reinitialisations WHERE jeton_hash = ?', await sha256(Jm)).mode === 'courriel' && (await anon().post('/api/auth/reinitialiser', { jeton: Jm, motDePasse: 'Paula-Nouveau-2027' })).s === 200, 'le lien reçu par e-mail fonctionne une fois');
raw.exec("DELETE FROM limites; DELETE FROM tentatives_connexion; DELETE FROM notifications WHERE evenement = 'demande_reinitialisation'"); N.fournisseurs.email = async () => { throw new Error('panne'); };
const avantNotif2 = 0;
await anon().post('/api/auth/mot-de-passe-oublie', { identifiant: 'paula@test.test' });
verif(nb('SELECT COUNT(*) AS n FROM reinitialisations WHERE utilisateur_id = ? AND utilise_le IS NULL AND invalide_le IS NULL', parid) === 0 && nb("SELECT COUNT(*) AS n FROM notifications WHERE evenement = 'demande_reinitialisation'") > avantNotif2, 'panne du fournisseur : jeton invalidé et demande signalée aux superviseurs (aucun faux « envoyé »)');
delete N.fournisseurs.email; delete env.APP_URL;
{ const j = JSON.stringify(tous('SELECT * FROM journal')); verif(['reinitialisation_demandee', 'reinitialisation_lien_genere', 'reinitialisation_effectuee'].every((x) => j.includes(x)) && !/[a-f0-9]{64}/.test(j.replace(/utilisateur:\d+/g, '')) && !Object.values(MDP).concat([NOUVEAU, 'Course-Secret-AAA1', 'Course-Secret-BBB2']).some((m) => j.includes(m)), 'journal : demandes, liens générés et réinitialisations tracés, sans jeton ni mot de passe'); }

// ====================== TRANSFERT DU SUPERVISEUR PRINCIPAL ======================
console.log('Transfert du superviseur principal');
const tr = (c, cible, corps) => c.post(`/api/superviseur/superviseurs/${cible}/transfert-principal`, corps);
const bon = (ident, mdp) => ({ confirmation: ident, motDePasse: mdp });
const etatP = () => ({ p: un('SELECT principal, delegue_superviseurs AS d FROM utilisateurs WHERE id = ?', pid), s: un('SELECT principal, delegue_superviseurs AS d FROM utilisateurs WHERE id = ?', sid), n: nbPrincipaux() });
await P.post(`/api/superviseur/superviseurs/${sid}/delegation`, { delegue: true });
const T2 = await connecter('tina@test.test', MDP_T2);
verif((await tr(S, sid, bon('s@test.test', MDP.S))).s === 403 && (await tr(S, pid, bon('p@test.test', MDP.P))).s === 403 && (await tr(S, s2id, bon('s2@test.test', MDP.S2))).s === 403, 'un superviseur secondaire (même délégué) ne peut pas initier le transfert');
verif((await tr(T2, sid, bon('s@test.test', MDP.S))).s === 403 && (await tr(anon(), sid, {})).s === 401, 'technicien et visiteur refusés');
verif((await tr(P, sid, { confirmation: 's@test.test' })).s === 401 && (await tr(P, sid, bon('s@test.test', 'MauvaisMotDePasse'))).s === 401, 'authentification renforcée : sans mot de passe ou avec un mauvais, le transfert n\'a pas lieu');
verif((await tr(P, sid, { motDePasse: MDP.P })).s === 400 && (await tr(P, sid, bon('quelquun@test.test', MDP.P))).s === 400 && (await tr(P, sid, bon('S@TEST.TEST', MDP.P))).s === 400, 'confirmation explicite : identifiant du destinataire exigé, exactement');
verif((await tr(P, tid, bon('tina@test.test', MDP.P))).s === 404 && (await tr(P, pid, bon('p@test.test', MDP.P))).s === 409 && (await tr(P, 99999, bon('x', MDP.P))).s === 404, 'destinataire : ni technicien, ni soi-même, ni inconnu');
verif((await P.post('/api/superviseur/invitations/superviseur', { nom: 'Pending Sup', identifiant: 'pendingsup@test.test' })).s === 201, 'invitation d\'un superviseur non activé (cible inéligible)');
verif((await tr(P, id('pendingsup@test.test'), bon('pendingsup@test.test', MDP.P))).s === 409, 'destinataire non activé : refusé');
await P.post(`/api/superviseur/utilisateurs/${s2id}/actif`, { actif: false });
verif((await tr(P, s2id, bon('s2@test.test', MDP.P))).s === 409, 'destinataire désactivé : refusé');
await P.post(`/api/superviseur/utilisateurs/${s2id}/actif`, { actif: true });
S2 = await connecter('s2@test.test', MDP.S2); // la désactivation avait fermé sa session
const e0 = etatP();
verif(e0.p.principal === 1 && e0.s.principal === 0 && e0.n === 1, 'aucun changement après tous ces refus');
// limitation des confirmations : 5 essais / 15 min (3 mauvais mots de passe déjà consommés)
await tr(P, sid, bon('s@test.test', 'x1')); await tr(P, sid, bon('s@test.test', 'x2'));
verif((await tr(P, sid, bon('s@test.test', 'x3'))).s === 401 && (await tr(P, sid, bon('s@test.test', 'x4'))).s === 429 && (await tr(P, sid, bon('s@test.test', MDP.P))).s === 429, 'limitation : 5 essais de mot de passe par 15 minutes ; ensuite même le bon est refusé (429)');
raw.exec("DELETE FROM tentatives_connexion WHERE identifiant LIKE 'transfert:%'");
// Succès
const ok = await tr(P, sid, bon('s@test.test', MDP.P));
const e1 = etatP();
verif(ok.s === 200 && e1.p.principal === 0 && e1.s.principal === 1 && e1.n === 1, 'transfert réussi : l\'ancien devient secondaire, le destinataire principal, un seul principal');
verif(e1.p.d === 0 && e1.s.d === 0, 'droits de délégation recalculés (remis à zéro pour les deux)');
verif((await P.post('/api/superviseur/invitations/superviseur', { nom: 'Plus Droit', identifiant: 'plusdroit@test.test' })).s === 403 && (await S.post('/api/superviseur/invitations/superviseur', { nom: 'Nouveau Droit', identifiant: 'nouveaudroit@test.test' })).s === 201, 'les droits suivent : l\'ancien principal ne peut plus inviter de superviseur, le nouveau le peut');
verif((await tr(P, sid, bon('s@test.test', MDP.P))).s === 403 && (await P.post(`/api/superviseur/utilisateurs/${sid}/actif`, { actif: false })).s === 403, 'l\'ancien principal ne peut plus ni retransférer ni désactiver le nouveau');
const jn = (await S.get('/api/superviseur/journal')).d.find((j) => j.action === 'transfert_principal');
verif(jn && jn.acteur === 'Paul Principal' && nb("SELECT COUNT(*) AS n FROM transferts_principal WHERE en_cours = 0 AND origine = 'application'") === 1 && nb('SELECT COUNT(*) AS n FROM transferts_principal WHERE en_cours = 1') === 0, 'transfert inscrit au journal d\'audit (auteur, destinataire) ; aucun transfert « en cours » résiduel');
const nP = (await P.get('/api/superviseur/notifications')).d.notifications, nS = (await S.get('/api/superviseur/notifications')).d.notifications;
verif(nS.some((n) => n.evenement === 'principal_recu' && /Paul Principal/.test(n.texte)) && nP.some((n) => n.evenement === 'principal_cede' && /Sophie Seconde/.test(n.texte)) && !nP.some((n) => n.evenement === 'principal_recu') && !nS.some((n) => n.evenement === 'principal_cede'), 'notification aux deux personnes concernées, chacune la sienne');
verif((await S.post('/api/superviseur/notifications/lues', {})).s === 200 && (await S.get('/api/superviseur/notifications')).d.notifications.filter((n) => n.evenement === 'principal_recu').every((n) => n.lue), 'notification personnelle marquée lue');
// Aller-retour
verif((await tr(S, pid, bon('p@test.test', MDP.S))).s === 200 && etatP().p.principal === 1 && etatP().n === 1, 'transfert retour : cohérent');
// Transferts simultanés
await P.post(`/api/superviseur/superviseurs/${sid}/delegation`, { delegue: true });
const [x, y] = await Promise.all([tr(P, sid, bon('s@test.test', MDP.P)), tr(P, s2id, bon('s2@test.test', MDP.P))]);
verif([x.s, y.s].sort().join() === '200,409' && nbPrincipaux() === 1, 'deux transferts simultanés vers deux destinataires : un seul aboutit, un seul principal', `${x.s},${y.s}`);
const nouveauP = un('SELECT id FROM utilisateurs WHERE principal = 1').id; const gagnant = nouveauP === sid ? S : S2;
const rd = await gagnant.post('/api/superviseur/invitations/superviseur', { nom: 'Apres Duel', identifiant: 'apresduel@test.test' });
verif(nouveauP !== pid && rd.s === 201, 'le gagnant du duel détient bien les droits de principal', JSON.stringify(rd.d));
// Tentatives de manipulation par API
const principalActuel = gagnant, ancienId = nouveauP === sid ? sid : s2id;
for (const [chemin, corps] of [[`/api/superviseur/superviseurs/${pid}/delegation`, { delegue: true, principal: true }], ['/api/superviseur/invitations/technicien', { nom: 'Manip Test', identifiant: 'manip@test.test', principal: 1 }], [`/api/superviseur/utilisateurs/${pid}/actif`, { actif: true, principal: 1 }]]) await P.post(chemin, corps);
verif(nbPrincipaux() === 1 && un('SELECT principal FROM utilisateurs WHERE id = ?', pid).principal === 0 && un("SELECT principal FROM utilisateurs WHERE identifiant = 'manip@test.test'").principal === 0, 'champs « principal » glissés dans d\'autres requêtes : sans effet');
void principalActuel; void ancienId;
// Garde-fous base : accès direct
const courant = un('SELECT id FROM utilisateurs WHERE principal = 1').id, autre = [pid, sid, s2id].find((i) => i !== courant && un('SELECT actif FROM utilisateurs WHERE id = ?', i).actif === 1);
verif(refuse(() => raw.prepare('UPDATE utilisateurs SET principal = 1 WHERE id = ?').run(autre)) && refuse(() => raw.prepare('UPDATE utilisateurs SET principal = 0 WHERE id = ?').run(courant)), 'base : changer le principal sans transfert en cours est impossible (dans les deux sens)');
raw.prepare("INSERT INTO transferts_principal(ancien_id,nouveau_id,origine) VALUES (?,?, 'application')").run(courant, tid);
verif(refuse(() => raw.prepare('UPDATE utilisateurs SET principal = 1 WHERE id = ?').run(tid)), 'base : même avec un transfert en cours, un technicien ne peut pas devenir principal');
raw.prepare('DELETE FROM transferts_principal WHERE en_cours = 1').run();
raw.prepare("INSERT INTO transferts_principal(ancien_id,nouveau_id,origine) VALUES (?,?, 'application')").run(courant, autre);
raw.prepare('UPDATE utilisateurs SET principal = 0 WHERE id = ?').run(courant);
verif(refuse(() => raw.prepare('UPDATE transferts_principal SET en_cours = 0 WHERE en_cours = 1').run()) , 'base : clore un transfert sans nouveau principal (zéro principal) est refusé');
raw.prepare('UPDATE utilisateurs SET principal = 1 WHERE id = ?').run(autre); raw.prepare('UPDATE transferts_principal SET en_cours = 0 WHERE en_cours = 1').run();
verif(nbPrincipaux() === 1 && un('SELECT principal FROM utilisateurs WHERE id = ?', autre).principal === 1 && refuse(() => raw.prepare("INSERT INTO transferts_principal(ancien_id,nouveau_id,origine) VALUES (1,2,'application'),(1,3,'application')").run()), 'base : transfert complet cohérent ; deux transferts en cours impossibles');

// ====================== RÉCUPÉRATION D'URGENCE ======================
console.log("Récupération d'urgence");
{
  const d = creerD1(), r = d.raw, u = (q, ...a) => r.prepare(q).get(...a);
  r.exec(await genererSql({ nom: 'Admin Perdu', identifiant: 'admin@test.test', mdp: 'Ancien-Secret-123' }));
  const h = await hacher('Second-Secret-123'), ins = r.prepare('INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel,actif,en_attente) VALUES (?,?,?,?,?,?,?)');
  ins.run('second@test.test', 'Second Actif', 3, h.hash, h.sel, 1, 0); ins.run('tech@test.test', 'Tech', 2, h.hash, h.sel, 1, 0); ins.run('inactif@test.test', 'Inactif', 3, h.hash, h.sel, 0, 0); ins.run('attente@test.test', 'Attente', 3, h.hash, h.sel, 0, 1);
  r.exec("INSERT INTO sessions(jeton_hash,utilisateur_id,expire_le) VALUES ('s1',1,datetime('now','+1 day')),('s2',2,datetime('now','+1 day'))");
  const hashAutres = r.prepare('SELECT id, mdp_hash FROM utilisateurs WHERE id > 1 ORDER BY id').all();
  const bad = async (f) => { try { await f(); return false; } catch { return true; } };
  verif(await bad(() => sqlMdpPrincipal({ mdp: 'Urgence-Secret-123', motif: '' })) && await bad(() => sqlMdpPrincipal({ mdp: 'court', motif: 'perte du mot de passe validée par la direction' })) && await bad(() => sqlPromouvoir({ identifiant: 'second@test.test', motif: 'x' })), 'urgence : motif obligatoire (journal d\'audit), mot de passe valide exigé');
  const A = await sqlMdpPrincipal({ mdp: 'Urgence-Secret-123', motif: 'perte du mot de passe, validée par la direction le 2026-12-08' });
  verif(!A.includes('Urgence-Secret-123'), 'le SQL d\'urgence ne contient jamais le mot de passe');
  r.exec(A);
  const adm = u("SELECT * FROM utilisateurs WHERE identifiant = 'admin@test.test'");
  verif(await verifier('Urgence-Secret-123', adm.mdp_hash, adm.mdp_sel) && !(await verifier('Ancien-Secret-123', adm.mdp_hash, adm.mdp_sel)) && adm.principal === 1 && adm.actif === 1, 'urgence A : nouveau mot de passe du principal, statut inchangé');
  verif(u('SELECT COUNT(*) AS n FROM sessions WHERE utilisateur_id = 1').n === 0 && u('SELECT COUNT(*) AS n FROM sessions WHERE utilisateur_id = 2').n === 1, 'urgence A : sessions du principal révoquées, celles des autres intactes');
  const jA = u("SELECT * FROM journal WHERE action = 'recuperation_urgence'");
  verif(jA && jA.acteur_id === null && /validée par la direction/.test(jA.detail), 'urgence A : intervention inscrite au journal (acteur NULL = intervention technique)');
  verif(JSON.stringify(r.prepare('SELECT id, mdp_hash FROM utilisateurs WHERE id > 1 ORDER BY id').all()) === JSON.stringify(hashAutres) && u('SELECT COUNT(*) AS n FROM utilisateurs').n === 5, 'urgence A : aucun autre compte modifié, aucun compte ajouté');
  const motif = 'principal injoignable, validation écrite de la direction du 2026-12-08';
  for (const cible of ['tech@test.test', 'inactif@test.test', 'attente@test.test', 'introuvable@test.test', 'admin@test.test']) r.exec(sqlPromouvoir({ identifiant: cible, motif }));
  verif(u('SELECT identifiant FROM utilisateurs WHERE principal = 1').identifiant === 'admin@test.test' && u("SELECT COUNT(*) AS n FROM journal WHERE action = 'recuperation_urgence'").n === 1 && u('SELECT COUNT(*) AS n FROM transferts_principal').n === 0, 'urgence B : cible inéligible (technicien, inactif, non activé, inconnu, principal actuel) → aucun effet, aucune trace trompeuse');
  r.exec(sqlPromouvoir({ identifiant: "second@test.test'; DROP TABLE utilisateurs;--", motif })); verif(u('SELECT COUNT(*) AS n FROM utilisateurs').n === 5, 'urgence B : injection dans l\'identifiant : échappée');
  r.exec(sqlPromouvoir({ identifiant: 'second@test.test', motif }));
  const pr = r.prepare('SELECT identifiant, delegue_superviseurs AS d FROM utilisateurs WHERE principal = 1').all();
  verif(pr.length === 1 && pr[0].identifiant === 'second@test.test' && u("SELECT principal FROM utilisateurs WHERE identifiant = 'admin@test.test'").principal === 0, 'urgence B : le secondaire actif devient l\'unique principal, l\'ancien devient secondaire');
  verif(u('SELECT COUNT(*) AS n FROM sessions WHERE utilisateur_id = 1').n === 0 && u('SELECT COUNT(*) AS n FROM sessions WHERE utilisateur_id = 2').n === 1 && u('SELECT COUNT(*) AS n FROM transferts_principal WHERE en_cours = 1').n === 0 && u("SELECT COUNT(*) AS n FROM transferts_principal WHERE origine = 'urgence' AND en_cours = 0").n === 1, 'urgence B : sessions de l\'ancien révoquées, transfert clos et tracé (origine « urgence »)');
  verif(u("SELECT COUNT(*) AS n FROM journal WHERE action = 'recuperation_urgence'").n === 2 && u('SELECT COUNT(*) AS n FROM utilisateurs').n === 5, 'urgence B : intervention journalisée, aucun utilisateur perdu');
  // Sans accès à l'environnement d'administration, aucune voie : l'API ne connaît pas ces opérations
  const rep = await (await import('../src/index.js')).default.fetch(new Request('https://t.local/api/urgence', { method: 'POST' }), { DB: d, PHOTOS: null, ASSETS: { fetch: async () => new Response('x') } });
  verif(rep.status === 404, 'aucune route d\'urgence dans l\'API publique (404)');
}
// Retour arrière 0007 sur une base remplie
{
  const d = creerD1(), r = d.raw;
  r.exec(await genererSql({ nom: 'Admin', identifiant: 'admin@test.test', mdp: 'Ancien-Secret-123' }));
  const photo = () => JSON.stringify(r.prepare('SELECT * FROM utilisateurs ORDER BY id').all());
  const avant = photo();
  r.exec(readFileSync(new URL('./rollback/0007_annuler_securite.sql', import.meta.url), 'utf8'));
  verif(photo() === avant && !r.prepare("SELECT 1 FROM sqlite_master WHERE name IN ('reinitialisations','transferts_principal','trg_transfert_coherent','ux_transfert_en_cours')").get() && r.prepare("SELECT sql FROM sqlite_master WHERE name = 'trg_principal_upd'").get().sql.includes('OLD.principal = 1 AND NEW.principal = 0'), 'retour arrière 0007 : comptes intacts, tables retirées, déclencheur de 0006 restauré');
  r.exec(readFileSync(new URL('../migrations/0007_securite_comptes.sql', import.meta.url), 'utf8'));
  verif(photo() === avant && r.prepare("SELECT 1 FROM sqlite_master WHERE name = 'transferts_principal'").get(), 'réapplication de 0007 après retour arrière : possible, données intactes');
}
bilan('Tests sécurité (mot de passe, transfert, urgence)');
