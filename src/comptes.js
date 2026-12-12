// Gestion des utilisateurs : invitations personnelles, activation par le titulaire, superviseur principal, délégation, activation/désactivation.
// TOUT est décidé ici, côté serveur : le rôle ou les droits envoyés par le navigateur ne sont jamais lus. Le rôle d'un compte invité est fixé par la route
// appelée (technicien ou superviseur), jamais par le corps de la requête.
//
// Sécurité des liens : jeton aléatoire de 256 bits (WebCrypto), jamais stocké (seule son empreinte SHA-256 l'est), à usage unique, durée limitée,
// révocable. Le jeton voyage dans le fragment de l'adresse (#t=…), qui n'est jamais envoyé au serveur ni dans les journaux ni dans l'en-tête Referer.
// Le mot de passe n'apparaît jamais dans un lien : le titulaire le choisit sur la page d'activation.
import { hacher, sha256, verifier } from './auth.js';
import * as L from './limites.js';
import * as N from './notifications.js';
import { ErreurMetier } from './erreurs.js';
import { telephone } from './validation.js';
import * as Courriel from './courriel.js';

export const VALIDITE_HEURES = 168; // 7 jours
const ROLES_INVITABLES = ['technicien', 'superviseur', 'fournisseur'];
const LIBELLE_ROLE = { technicien: 'technicien', superviseur: 'superviseur', fournisseur: 'fournisseur' };
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const aleatoire = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const FORMAT_JETON = /^[a-f0-9]{64}$/;
const MSG_LIEN = "Ce lien d'invitation n'est pas ou plus valable (expiré, déjà utilisé ou révoqué). Demandez-en un nouveau à la personne qui vous a invité.";
const txt = (v, max) => (v == null ? '' : String(v).trim().slice(0, max));
const garde = (e) => /UNIQUE constraint/i.test(String(e?.message || e));
const journal = (db, acteur, action, objet, detail) => db.prepare('INSERT INTO journal(acteur_id,action,objet,detail) VALUES (?,?,?,?)').bind(acteur, action, objet ?? null, detail ?? null).run();

// ---------- Droits (calculés sur l'utilisateur relu en base à chaque requête, jamais sur ce que dit le navigateur) ----------
export const estPrincipal = (u) => !!u && u.role === 'superviseur' && u.principal === 1;
export const peutInviterSuperviseurs = (u) => !!u && u.role === 'superviseur' && (u.principal === 1 || u.delegue_superviseurs === 1);
export const droits = (u) => ({ principal: estPrincipal(u), peut_inviter_superviseurs: peutInviterSuperviseurs(u) });

// Traduit les garde-fous de la base (déclencheurs) en erreurs métier lisibles.
async function protege(f) {
  try { return await f(); } catch (e) {
    const m = String(e?.message || e);
    if (/PRINCIPAL_PROTEGE/.test(m)) throw new ErreurMetier('Le compte du superviseur principal ne peut pas être désactivé.', 409);
    if (/COMPTE_NON_ACTIVE/.test(m)) throw new ErreurMetier("Ce compte n'a pas encore été activé par son titulaire.", 409);
    if (/PRINCIPAL_INVALIDE|ROLE_IMMUABLE/.test(m)) throw new ErreurMetier('Opération interdite.', 403);
    throw e;
  }
}

function valider({ nom, identifiant, email, telephone: tel }) {
  const n = txt(nom, 100), id = txt(identifiant, 120), mail = txt(email, 120);
  if (n.length < 2) throw new ErreurMetier('Le nom et le prénom sont requis.');
  if (id.length < 5) throw new ErreurMetier("L'identifiant de connexion (e-mail ou téléphone, 5 caractères minimum) est requis.");
  if (/\s/.test(id)) throw new ErreurMetier("L'identifiant ne doit pas contenir d'espace.");
  if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) throw new ErreurMetier("Adresse e-mail invalide.");
  const t = String(tel ?? '').trim() ? telephone(tel) : '';
  if (String(tel ?? '').trim() && !t) throw new ErreurMetier("Numéro de téléphone invalide (10 chiffres, ou avec l'indicatif du pays).");
  return { nom: n, identifiant: id, email: mail || null, telephone: t || null };
}
const lienDe = (origine, jeton) => `${origine}/activation.html#t=${jeton}`;

// ---------- Création d'un compte invité + de son lien ----------
// `role` est fixé par la route appelante. Le compte est créé inactif et « en attente » avec un mot de passe aléatoire que PERSONNE ne connaît :
// il ne devient utilisable que par l'activation (le titulaire choisit son mot de passe).
// E-mail d'invitation : envoi DIRECT (le lien personnel n'est jamais stocké). Verdict honnête : « envoye » n'est vrai que si le prestataire a accepté le message.
async function courrielInvitation(db, env, acteur, compte, lien) {
  const u = await db.prepare('SELECT email, nom FROM utilisateurs WHERE id = ?').bind(compte.id).first();
  if (!u || !u.email) return { envoye: false, raison: 'sans_adresse' };
  const v = await Courriel.envoyerDirect(db, env || {}, { evenement: 'invitation_compte', destinataire: u.email, utilisateurId: compte.id,
    charge: { nom: u.nom, role: LIBELLE_ROLE[compte.role] || compte.role, lien, validite_heures: VALIDITE_HEURES, par: acteur.nom } }, N.fournisseurs.email || null);
  return { envoye: v.envoye, raison: v.raison || null };
}

// `opts.statements(identifiant)` : instructions supplémentaires exécutées dans le MÊME lot atomique (ex. profil fournisseur). `opts.env` : pour l'envoi de l'e-mail.
export async function inviter(db, acteur, role, corps, origine, opts = {}) {
  if (!ROLES_INVITABLES.includes(role)) throw new ErreurMetier('Rôle non invitable.', 400);
  if (role === 'superviseur' && !peutInviterSuperviseurs(acteur)) throw new ErreurMetier("Seul le superviseur principal (ou un superviseur qu'il a explicitement autorisé) peut inviter un superviseur.", 403);
  const c = valider(corps || {});
  const jeton = aleatoire(32), jetonHash = await sha256(jeton);
  let res;
  try {
    res = await db.batch([
      db.prepare("INSERT INTO utilisateurs(identifiant,email,telephone,nom,role_id,mdp_hash,mdp_sel,actif,en_attente) VALUES (?,?,?,?,(SELECT id FROM roles WHERE code = ?),?,?,0,1)")
        .bind(c.identifiant, c.email, c.telephone, c.nom, role, aleatoire(32), aleatoire(16)),
      db.prepare(`INSERT INTO invitations(utilisateur_id,jeton_hash,cree_par,expire_le) VALUES ((SELECT id FROM utilisateurs WHERE identifiant = ?),?,?,datetime('now', ?))`)
        .bind(c.identifiant, jetonHash, acteur.id, `+${VALIDITE_HEURES} hours`),
      ...(opts.statements ? opts.statements(c.identifiant) : []),
    ]);
  } catch (e) { if (garde(e)) throw new ErreurMetier('Cet identifiant est déjà utilisé.', 409); throw e; }
  const id = res[0].meta.last_row_id;
  await journal(db, acteur.id, 'creation_compte', `utilisateur:${id}`, `${role} (en attente d'activation)`);
  await journal(db, acteur.id, 'invitation_creee', `utilisateur:${id}`, `${role}, validité ${VALIDITE_HEURES} h`);
  const lien = lienDe(origine, jeton);
  return { id, role, nom: c.nom, identifiant: c.identifiant, lien, validite_heures: VALIDITE_HEURES, courriel: await courrielInvitation(db, opts.env, acteur, { id, role }, lien) };
}

// Droit d'agir sur l'invitation d'un compte en attente : technicien → tout superviseur ; superviseur → principal, ou délégué pour les comptes qu'il a lui-même invités.
async function cibleInvitation(db, acteur, id) {
  const c = await db.prepare('SELECT u.id, u.nom, u.en_attente, r.code AS role, (SELECT cree_par FROM invitations WHERE utilisateur_id = u.id ORDER BY id LIMIT 1) AS invite_par FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').bind(id).first();
  if (!c || !ROLES_INVITABLES.includes(c.role)) throw new ErreurMetier('Compte introuvable.', 404);
  if (c.role === 'superviseur' && !(estPrincipal(acteur) || (peutInviterSuperviseurs(acteur) && c.invite_par === acteur.id)))
    throw new ErreurMetier("Seul le superviseur principal peut gérer l'invitation d'un superviseur.", 403);
  if (!c.en_attente) throw new ErreurMetier("Ce compte est déjà activé : il n'y a plus d'invitation à gérer.", 409);
  return c;
}

// Renouvellement : l'ancien lien non utilisé est révoqué et un nouveau est créé, en une seule opération atomique.
export async function renouveler(db, acteur, id, origine, env = null) {
  const c = await cibleInvitation(db, acteur, id);
  const jeton = aleatoire(32);
  const res = await db.batch([
    db.prepare("UPDATE invitations SET revoquee_le = datetime('now'), revoquee_par = ? WHERE utilisateur_id = ? AND utilise_le IS NULL AND revoquee_le IS NULL").bind(acteur.id, id),
    db.prepare("INSERT INTO invitations(utilisateur_id,jeton_hash,cree_par,expire_le) SELECT ?,?,?,datetime('now', ?) WHERE EXISTS (SELECT 1 FROM utilisateurs WHERE id = ? AND en_attente = 1)")
      .bind(id, await sha256(jeton), acteur.id, `+${VALIDITE_HEURES} hours`, id),
  ]);
  if (res[1].meta.changes !== 1) throw new ErreurMetier("Ce compte vient d'être activé : il n'y a plus d'invitation à renouveler.", 409);
  await journal(db, acteur.id, 'invitation_renouvelee', `utilisateur:${id}`, `${c.role}, validité ${VALIDITE_HEURES} h`);
  const lien = lienDe(origine, jeton);
  return { id, role: c.role, nom: c.nom, lien, validite_heures: VALIDITE_HEURES, courriel: await courrielInvitation(db, env, acteur, { id, role: c.role }, lien) };
}

export async function revoquer(db, acteur, id) {
  const c = await cibleInvitation(db, acteur, id);
  const r = await db.prepare("UPDATE invitations SET revoquee_le = datetime('now'), revoquee_par = ? WHERE utilisateur_id = ? AND utilise_le IS NULL AND revoquee_le IS NULL").bind(acteur.id, id).run();
  if (r.meta.changes !== 1) throw new ErreurMetier("Aucune invitation en cours pour ce compte : elle est déjà révoquée. Utilisez « Renouveler » pour en créer une nouvelle.", 409);
  await journal(db, acteur.id, 'invitation_revoquee', `utilisateur:${id}`, c.role);
  return { ok: true };
}

// ---------- Page publique d'activation ----------
const SQL_VALIDE = `i.jeton_hash = ? AND i.utilise_le IS NULL AND i.revoquee_le IS NULL AND i.expire_le > datetime('now') AND u.en_attente = 1`;
async function invitationValide(db, jeton) {
  if (typeof jeton !== 'string' || !FORMAT_JETON.test(jeton)) throw new ErreurMetier(MSG_LIEN, 410);
  const i = await db.prepare(`SELECT i.id, i.utilisateur_id, i.expire_le, u.nom, u.identifiant, r.code AS role FROM invitations i JOIN utilisateurs u ON u.id = i.utilisateur_id JOIN roles r ON r.id = u.role_id WHERE ${SQL_VALIDE}`).bind(await sha256(jeton)).first();
  if (!i) throw new ErreurMetier(MSG_LIEN, 410);
  return i;
}
export async function verifierLien(db, jeton) {
  const i = await invitationValide(db, jeton);
  return { nom: i.nom, identifiant: i.identifiant, role: i.role, expire_le: i.expire_le };
}
// Activation : le mot de passe est haché ici ; le compte et le lien sont mis à jour dans UN lot atomique dont chaque instruction ne s'applique que si le lien
// est encore valable. Deux activations simultanées avec le même lien : une seule réussit, l'autre est refusée et n'écrit rien.
export async function activer(db, jeton, motDePasse) {
  const i = await invitationValide(db, jeton);
  const mdp = String(motDePasse ?? '');
  if (mdp.length < 10) throw new ErreurMetier('Le mot de passe doit contenir au moins 10 caractères.');
  if (mdp.length > 200) throw new ErreurMetier('Mot de passe trop long (200 caractères maximum).');
  if (mdp.toLowerCase() === String(i.identifiant).toLowerCase()) throw new ErreurMetier("Le mot de passe ne doit pas être identique à l'identifiant.");
  const { hash, sel } = await hacher(mdp), h = await sha256(jeton);
  const res = await db.batch([
    db.prepare(`UPDATE utilisateurs SET mdp_hash = ?, mdp_sel = ?, actif = 1, en_attente = 0, active_le = datetime('now')
      WHERE en_attente = 1 AND id = (SELECT i.utilisateur_id FROM invitations i JOIN utilisateurs u ON u.id = i.utilisateur_id WHERE ${SQL_VALIDE})`).bind(hash, sel, h),
    db.prepare(`UPDATE invitations SET utilise_le = datetime('now') WHERE jeton_hash = ? AND utilise_le IS NULL AND revoquee_le IS NULL AND expire_le > datetime('now') AND EXISTS (SELECT 1 FROM utilisateurs u WHERE u.id = utilisateur_id AND u.actif = 1 AND u.en_attente = 0)`).bind(h),
  ]);
  if (res[0].meta.changes !== 1 || res[1].meta.changes !== 1) throw new ErreurMetier(MSG_LIEN, 410);
  await journal(db, i.utilisateur_id, 'activation_compte', `utilisateur:${i.utilisateur_id}`, i.role);
  return { ok: true, role: i.role };
}

// ---------- Consultation ----------
const ETAT_INVITATION = "CASE WHEN i.utilise_le IS NOT NULL THEN 'utilisee' WHEN i.revoquee_le IS NOT NULL THEN 'revoquee' WHEN i.expire_le <= datetime('now') THEN 'expiree' ELSE 'valide' END";
export async function lister(db, acteur) {
  const l = (await db.prepare(
    `SELECT u.id, u.nom, u.identifiant, u.email, u.telephone, r.code AS role, u.actif, u.en_attente, u.principal, u.delegue_superviseurs AS delegue, u.cree_le, u.active_le,
       (SELECT MAX(j.cree_le) FROM journal j WHERE j.acteur_id = u.id AND j.action = 'connexion') AS derniere_connexion,
       (SELECT ${ETAT_INVITATION} FROM invitations i WHERE i.utilisateur_id = u.id ORDER BY i.id DESC LIMIT 1) AS invitation,
       (SELECT i.expire_le FROM invitations i WHERE i.utilisateur_id = u.id ORDER BY i.id DESC LIMIT 1) AS invitation_expire_le,
       (SELECT c.nom FROM invitations i JOIN utilisateurs c ON c.id = i.cree_par WHERE i.utilisateur_id = u.id ORDER BY i.id LIMIT 1) AS invite_par,
       (SELECT i.cree_par FROM invitations i WHERE i.utilisateur_id = u.id ORDER BY i.id LIMIT 1) AS invite_par_id
     FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE r.code IN ('technicien','superviseur') ORDER BY u.id`).all()).results
    .map((u) => ({ ...u, statut: u.en_attente ? 'en_attente' : u.actif ? 'actif' : 'desactive' }));
  return { droits: { ...droits(acteur), id: acteur.id }, techniciens: l.filter((u) => u.role === 'technicien'), superviseurs: l.filter((u) => u.role === 'superviseur') };
}
export async function listerInvitations(db) {
  return (await db.prepare(
    `SELECT i.id, i.utilisateur_id, u.nom, u.identifiant, r.code AS role, ${ETAT_INVITATION} AS etat, i.cree_le, i.expire_le, i.utilise_le, i.revoquee_le, c.nom AS cree_par
     FROM invitations i JOIN utilisateurs u ON u.id = i.utilisateur_id JOIN roles r ON r.id = u.role_id LEFT JOIN utilisateurs c ON c.id = i.cree_par ORDER BY i.id DESC LIMIT 200`).all()).results;
}

// ---------- Activation / désactivation d'un compte ----------
export async function basculerActif(db, acteur, id, actif) {
  if (id === acteur.id) throw new ErreurMetier('Vous ne pouvez pas désactiver votre propre compte.', 409);
  const c = await db.prepare('SELECT u.id, u.actif, u.principal, u.en_attente, r.code AS role FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').bind(id).first();
  if (!c) throw new ErreurMetier('Compte introuvable.', 404);
  if (c.en_attente) throw new ErreurMetier("Ce compte n'a pas encore été activé par son titulaire : renouvelez ou révoquez son invitation.", 409);
  if (c.role === 'superviseur') {
    if (!estPrincipal(acteur)) throw new ErreurMetier('Seul le superviseur principal peut activer ou désactiver un superviseur.', 403);
    if (c.principal === 1 && !actif) throw new ErreurMetier('Le compte du superviseur principal ne peut pas être désactivé.', 409);
  }
  // UN lot atomique : changement de statut, coupure des sessions (désactivation) et journal réussissent ou échouent ensemble.
  await protege(() => db.batch([
    db.prepare('UPDATE utilisateurs SET actif = ? WHERE id = ? AND en_attente = 0').bind(actif ? 1 : 0, id),
    ...(actif ? [] : [db.prepare('DELETE FROM sessions WHERE utilisateur_id = ?').bind(id)]), // la désactivation coupe immédiatement les connexions en cours
    db.prepare('INSERT INTO journal(acteur_id,action,objet,detail) VALUES (?,?,?,?)').bind(acteur.id, actif ? 'compte_active' : 'compte_desactive', `utilisateur:${id}`, c.role),
  ]));
  return { ok: true };
}

// ---------- Délégation du droit d'inviter des superviseurs (superviseur principal seul) ----------
export async function deleguer(db, acteur, id, delegue) {
  if (!estPrincipal(acteur)) throw new ErreurMetier("Seul le superviseur principal peut accorder ou retirer l'autorisation d'inviter des superviseurs.", 403);
  const c = await db.prepare("SELECT u.id, u.principal, u.actif, u.en_attente, r.code AS role FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE u.id = ?").bind(id).first();
  if (!c || c.role !== 'superviseur') throw new ErreurMetier('Superviseur introuvable.', 404);
  if (c.principal === 1) throw new ErreurMetier('Le superviseur principal possède déjà ce droit.', 409);
  if (c.en_attente || !c.actif) throw new ErreurMetier("La délégation n'est possible que pour un superviseur dont le compte est actif.", 409);
  await db.prepare('UPDATE utilisateurs SET delegue_superviseurs = ? WHERE id = ?').bind(delegue ? 1 : 0, id).run();
  await journal(db, acteur.id, delegue ? 'delegation_accordee' : 'delegation_retiree', `utilisateur:${id}`, 'inviter des superviseurs');
  return { ok: true, delegue: !!delegue };
}

// ---------- Transfert du statut de superviseur principal ----------
// Réservé au principal actuel, avec authentification renforcée (mot de passe ressaisi, 5 essais / 15 min) et confirmation explicite (identifiant du destinataire retapé).
// Un seul lot atomique : une ligne « transfert en cours » (laissez-passer des déclencheurs), rétrogradation, promotion, clôture. Chaque instruction est conditionnée
// à la précédente et le déclencheur de clôture annule TOUT le lot s'il n'y a pas exactement un principal : jamais deux principaux, jamais zéro.
export async function transferer(db, acteur, cibleId, corps) {
  if (!estPrincipal(acteur)) throw new ErreurMetier('Seul le superviseur principal peut transférer ce statut.', 403);
  const c = await db.prepare("SELECT u.id, u.nom, u.identifiant, u.principal, u.actif, u.en_attente, r.code AS role FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE u.id = ?").bind(cibleId).first();
  if (!c || c.role !== 'superviseur') throw new ErreurMetier('Superviseur introuvable.', 404);
  if (c.id === acteur.id || c.principal === 1) throw new ErreurMetier('Choisissez un autre superviseur que vous-même.', 409);
  if (c.en_attente || !c.actif) throw new ErreurMetier('Le destinataire doit être un superviseur secondaire dont le compte est actif.', 409);
  if (String(corps?.confirmation ?? '') !== c.identifiant) throw new ErreurMetier("Confirmation requise : saisissez exactement l'identifiant du destinataire.", 400);
  const creneau = await L.reserverTentative(db, 'transfert:' + acteur.id, 5, 'Trop de tentatives de confirmation. Réessayez dans quelques minutes.');
  const moi = await db.prepare('SELECT mdp_hash, mdp_sel FROM utilisateurs WHERE id = ?').bind(acteur.id).first();
  if (!(await verifier(String(corps?.motDePasse ?? ''), moi.mdp_hash, moi.mdp_sel))) throw new ErreurMetier('Mot de passe incorrect : le transfert n\'a pas eu lieu.', 401);
  const cible = `EXISTS (SELECT 1 FROM utilisateurs c WHERE c.id = ? AND c.principal = 0 AND c.actif = 1 AND c.en_attente = 0 AND c.role_id = (SELECT id FROM roles WHERE code = 'superviseur'))`;
  let res;
  try {
    res = await db.batch([
      db.prepare(`INSERT INTO transferts_principal(ancien_id,nouveau_id,origine) SELECT ?,?,'application' WHERE EXISTS (SELECT 1 FROM utilisateurs WHERE id = ? AND principal = 1) AND ${cible}`).bind(acteur.id, c.id, acteur.id, c.id),
      db.prepare(`UPDATE utilisateurs SET principal = 0, delegue_superviseurs = 0 WHERE id = ? AND principal = 1 AND EXISTS (SELECT 1 FROM transferts_principal WHERE en_cours = 1 AND ancien_id = ? AND nouveau_id = ?)`).bind(acteur.id, acteur.id, c.id),
      db.prepare(`UPDATE utilisateurs SET principal = 1, delegue_superviseurs = 0 WHERE id = ? AND principal = 0 AND actif = 1 AND en_attente = 0 AND NOT EXISTS (SELECT 1 FROM utilisateurs WHERE principal = 1)`).bind(c.id),
      db.prepare('UPDATE transferts_principal SET en_cours = 0 WHERE en_cours = 1'),
    ]);
  } catch (e) { if (/TRANSFERT_INCOHERENT|PRINCIPAL_INVALIDE|UNIQUE/.test(String(e?.message || e))) throw new ErreurMetier('Le transfert a été annulé par les garde-fous : aucun changement.', 409); throw e; }
  if (res[0].meta.changes !== 1 || res[1].meta.changes !== 1 || res[2].meta.changes !== 1) throw new ErreurMetier("Le statut de principal a déjà changé ou le destinataire n'est plus éligible : aucun changement.", 409);
  await L.rendreTentative(db, creneau);
  const tid = res[0].meta.last_row_id;
  await journal(db, acteur.id, 'transfert_principal', `utilisateur:${c.id}`, `de utilisateur:${acteur.id} vers utilisateur:${c.id}`);
  await N.notifier(db, `utilisateur:${c.id}`, 'principal_recu', { de: acteur.nom, v: tid }, `principal:${tid}:recu`);
  await N.notifier(db, `utilisateur:${acteur.id}`, 'principal_cede', { vers: c.nom, v: tid }, `principal:${tid}:cede`);
  return { ok: true, nouveau_principal: c.nom };
}
