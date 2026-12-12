// Récupération de mot de passe. Aucun mot de passe ne circule : un lien à jeton aléatoire (256 bits, empreinte SHA-256 seule en base, usage unique,
// 60 minutes, un seul jeton ouvert par compte) permet de CHOISIR un nouveau mot de passe.
//
// Deux voies, sans jamais prétendre qu'un message est parti :
//  - « courriel » : uniquement si un fournisseur d'e-mail est branché (notifications.fournisseurs.email), si l'adresse du compte est connue et si APP_URL est
//    défini (le lien n'est jamais construit à partir de l'en-tête Host de la requête). Sinon cette voie n'existe pas.
//  - « superviseur » : sans fournisseur (cas actuel), la demande est signalée aux superviseurs ; l'un d'eux autorisé génère le lien et le transmet lui-même.
// La réponse publique est IDENTIQUE que le compte existe ou non, et que la demande ait abouti ou non.
import { hacher, sha256 } from './auth.js';
import { ErreurMetier } from './erreurs.js';
import * as L from './limites.js';
import * as N from './notifications.js';
import { estPrincipal } from './comptes.js';
import * as Courriel from './courriel.js';

export const REINIT_MINUTES = 60;
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const aleatoire = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const FORMAT = /^[a-f0-9]{64}$/;
const MSG_LIEN = "Ce lien de réinitialisation n'est pas ou plus valable (expiré, déjà utilisé ou remplacé). Refaites une demande depuis la page de connexion.";
export const MSG_DEMANDE = "Demande enregistrée. Si ce compte existe, la suite vous sera communiquée : par e-mail si ce service est actif, sinon par la personne qui administre votre compte.";
const journal = (db, acteur, action, objet, detail) => db.prepare('INSERT INTO journal(acteur_id,action,objet,detail) VALUES (?,?,?,?)').bind(acteur ?? null, action, objet ?? null, detail ?? null).run();
const lien = (base, jeton) => `${base}/reinitialisation.html#t=${jeton}`;

// Un seul jeton ouvert par compte : l'ancien est invalidé et le nouveau créé dans le même lot atomique.
async function nouveauJeton(db, userId, mode, creePar) {
  const jeton = aleatoire(32);
  await db.batch([
    db.prepare("UPDATE reinitialisations SET invalide_le = datetime('now') WHERE utilisateur_id = ? AND utilise_le IS NULL AND invalide_le IS NULL").bind(userId),
    db.prepare("INSERT INTO reinitialisations(utilisateur_id,jeton_hash,mode,cree_par,expire_le) VALUES (?,?,?,?,datetime('now', ?))").bind(userId, await sha256(jeton), mode, creePar ?? null, `+${REINIT_MINUTES} minutes`),
  ]);
  return jeton;
}

// ---------- Demande publique ----------
export async function demander(db, env, identifiant, ip, origine) {
  const id = String(identifiant ?? '').trim().slice(0, 120), MSG = 'Trop de demandes. Réessayez plus tard.';
  if (id.length < 3) return { ok: true, message: MSG_DEMANDE };
  // Limites appliquées que le compte existe ou non (pas de fuite) : par connexion et par identifiant.
  if (ip) await L.reserver(db, 'reinit-ip', ip, 10, 60, MSG);
  await L.reserver(db, 'reinit-id', id.toLowerCase(), 3, 60, MSG);
  const u = await db.prepare("SELECT u.id, u.nom, u.email, r.code AS role FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE u.identifiant = ? AND u.actif = 1 AND u.en_attente = 0").bind(id).first();
  if (!u) return { ok: true, message: MSG_DEMANDE };
  const base = (env && env.APP_URL) ? String(env.APP_URL).replace(/\/+$/, '') : null, f = N.fournisseurs.email;
  let envoye = false;
  if ((f || Courriel.configure(env)) && base && u.email) {
    const jeton = await nouveauJeton(db, u.id, 'courriel', null);
    // Envoi DIRECT : le lien n'est jamais écrit dans la boîte d'envoi. En cas d'échec, le jeton est invalidé et la demande est signalée aux superviseurs (jamais de faux « envoyé »).
    const v = await Courriel.envoyerDirect(db, env, { evenement: 'reinitialisation_mdp', destinataire: u.email, utilisateurId: u.id, charge: { lien: lien(base, jeton), minutes: REINIT_MINUTES } }, f || null);
    envoye = v.envoye;
    if (!envoye) await db.prepare("UPDATE reinitialisations SET invalide_le = datetime('now') WHERE jeton_hash = ?").bind(await sha256(jeton)).run();
  }
  await journal(db, null, 'reinitialisation_demandee', `utilisateur:${u.id}`, envoye ? 'lien envoyé par e-mail' : 'sans envoi : signalée aux superviseurs');
  if (!envoye) await N.notifier(db, 'superviseur', 'demande_reinitialisation', { utilisateur: u.id, nom: u.nom, role: u.role, v: Math.floor(Date.now() / 3600000) }, `reinit:${u.id}:${Math.floor(Date.now() / 3600000)}`);
  return { ok: true, message: MSG_DEMANDE };
}

// ---------- Lien généré par un superviseur autorisé ----------
export async function genererLien(db, acteur, cibleId, origine) {
  const c = await db.prepare('SELECT u.id, u.nom, u.actif, u.en_attente, u.principal, r.code AS role FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').bind(cibleId).first();
  if (!c) throw new ErreurMetier('Compte introuvable.', 404);
  if (c.id === acteur.id) throw new ErreurMetier("Pour votre propre compte, utilisez « Mot de passe oublié » depuis la page de connexion.", 409);
  if (c.principal === 1) throw new ErreurMetier("Le mot de passe du superviseur principal ne se réinitialise pas depuis l'application : voir la procédure de récupération d'urgence (docs/17).", 403);
  if (c.role === 'superviseur' && !estPrincipal(acteur)) throw new ErreurMetier("Seul le superviseur principal peut réinitialiser le mot de passe d'un superviseur.", 403);
  if (c.en_attente) throw new ErreurMetier("Ce compte n'est pas encore activé : utilisez son invitation.", 409);
  if (!c.actif) throw new ErreurMetier('Ce compte est désactivé : réactivez-le avant de réinitialiser son mot de passe.', 409);
  const jeton = await nouveauJeton(db, c.id, 'superviseur', acteur.id);
  await journal(db, acteur.id, 'reinitialisation_lien_genere', `utilisateur:${c.id}`, `${c.role}, validité ${REINIT_MINUTES} min`);
  return { id: c.id, nom: c.nom, role: c.role, lien: lien(origine, jeton), validite_minutes: REINIT_MINUTES };
}

// ---------- Pages publiques ----------
const SQL_VALIDE = "r.jeton_hash = ? AND r.utilise_le IS NULL AND r.invalide_le IS NULL AND r.expire_le > datetime('now') AND u.actif = 1 AND u.en_attente = 0";
async function valide(db, jeton) {
  if (typeof jeton !== 'string' || !FORMAT.test(jeton)) throw new ErreurMetier(MSG_LIEN, 410);
  const r = await db.prepare(`SELECT r.id, r.utilisateur_id, u.nom, u.identifiant FROM reinitialisations r JOIN utilisateurs u ON u.id = r.utilisateur_id WHERE ${SQL_VALIDE}`).bind(await sha256(jeton)).first();
  if (!r) throw new ErreurMetier(MSG_LIEN, 410);
  return r;
}
export async function verifier(db, jeton) { const r = await valide(db, jeton); return { nom: r.nom, identifiant: r.identifiant }; }
// Nouveau mot de passe : compte et jeton changent dans un lot atomique conditionné à la validité du jeton ; deux utilisations simultanées → une seule réussit.
// Politique de sécurité : après une réinitialisation, TOUTES les sessions du compte sont fermées (un éventuel intrus est déconnecté) ; l'utilisateur se reconnecte.
export async function reinitialiser(db, jeton, motDePasse) {
  const r = await valide(db, jeton), mdp = String(motDePasse ?? '');
  if (mdp.length < 10) throw new ErreurMetier('Le mot de passe doit contenir au moins 10 caractères.');
  if (mdp.length > 200) throw new ErreurMetier('Mot de passe trop long (200 caractères maximum).');
  if (mdp.toLowerCase() === String(r.identifiant).toLowerCase()) throw new ErreurMetier("Le mot de passe ne doit pas être identique à l'identifiant.");
  const { hash, sel } = await hacher(mdp), h = await sha256(jeton);
  const res = await db.batch([
    db.prepare(`UPDATE utilisateurs SET mdp_hash = ?, mdp_sel = ? WHERE actif = 1 AND en_attente = 0 AND id = (SELECT r.utilisateur_id FROM reinitialisations r JOIN utilisateurs u ON u.id = r.utilisateur_id WHERE ${SQL_VALIDE})`).bind(hash, sel, h),
    db.prepare("UPDATE reinitialisations SET utilise_le = datetime('now') WHERE jeton_hash = ? AND utilise_le IS NULL AND invalide_le IS NULL AND expire_le > datetime('now')").bind(h),
  ]);
  if (res[0].meta.changes !== 1 || res[1].meta.changes !== 1) throw new ErreurMetier(MSG_LIEN, 410);
  await db.prepare('DELETE FROM sessions WHERE utilisateur_id = ?').bind(r.utilisateur_id).run();
  await journal(db, r.utilisateur_id, 'reinitialisation_effectuee', `utilisateur:${r.utilisateur_id}`, 'sessions fermées');
  return { ok: true };
}
