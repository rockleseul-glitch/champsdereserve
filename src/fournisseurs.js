// Fournisseurs : comptes, profils et localisation (texte). La position GPS est gérée par src/geo.js (catégorie « fournisseur »).
// Règles non négociables, toutes appliquées ICI, côté serveur :
//  - le rôle d'un compte fournisseur est fixé par la route (jamais lu dans le corps de la requête) ;
//  - un fournisseur n'agit que sur SON compte : les routes « fournisseur » ne prennent AUCUN identifiant, l'identité vient de la session relue en base ;
//  - le superviseur voit et modifie les fournisseurs (droit fournisseur.gerer) ; il ne peut ni changer leur rôle ni leur identifiant ;
//  - création du compte, du profil et de l'invitation = UN lot atomique (jamais de compte sans profil ni de profil sans compte).
import * as CP from './comptes.js';
import { ErreurMetier } from './erreurs.js';
import { telephone } from './validation.js';
import { adresseValide } from './courriel.js';

import { PAYS_CARTE } from './geo.js';
export { PAYS_CARTE };
const txt = (v, max) => (v == null ? '' : String(v).trim().replace(/\s+/g, ' ').slice(0, max));
const journal = (db, acteur, action, objet, detail) => db.prepare('INSERT INTO journal(acteur_id,action,objet,detail) VALUES (?,?,?,?)').bind(acteur, action, objet ?? null, detail ?? null).run();

// Valide les champs communs (création et modification). `partiel` : en modification, seuls les champs présents sont contrôlés.
export function valider(c, { partiel = false } = {}) {
  const out = {}, a = (k) => !partiel || c[k] !== undefined;
  if (a('raison_sociale')) { const v = txt(c.raison_sociale, 120); if (v.length < 2) throw new ErreurMetier("Le nom de l'entreprise ou de l'exploitation est requis (2 caractères minimum)."); out.raison_sociale = v; }
  if (a('nom')) { const v = txt(c.nom, 100); if (v.length < 2) throw new ErreurMetier('Le nom et le prénom du contact sont requis.'); out.nom = v; }
  if (a('activite')) out.activite = txt(c.activite, 200) || null;
  if (a('description')) out.description = txt(c.description, 600) || null;
  if (a('pays')) { const v = txt(c.pays, 80) || PAYS_CARTE; out.pays = v; }
  if (a('region')) out.region = txt(c.region, 80) || null;
  if (a('localite')) out.localite = txt(c.localite, 120) || null;
  if (a('adresse')) out.adresse = txt(c.adresse, 300) || null;
  if (a('email')) { const v = txt(c.email, 254).toLowerCase(); if (v && !adresseValide(v)) throw new ErreurMetier('Adresse e-mail invalide.'); out.email = v || null; }
  if (a('telephone')) { const brut = String(c.telephone ?? '').trim(); const t = brut ? telephone(brut) : ''; if (brut && !t) throw new ErreurMetier("Numéro de téléphone invalide (10 chiffres, ou avec l'indicatif du pays)."); out.telephone = t || null; }
  return out;
}

// ---------- Création + invitation (superviseur) ----------
export async function creer(db, env, acteur, corps, origine) {
  const f = valider(corps || {});
  const identifiant = txt(corps?.identifiant, 120) || f.email || '';
  const res = await CP.inviter(db, acteur, 'fournisseur', { nom: f.nom, identifiant, email: f.email, telephone: f.telephone }, origine, {
    env,
    // Exécuté dans le MÊME lot que la création du compte : le profil ne peut pas manquer.
    statements: (ident) => [db.prepare('INSERT INTO fournisseurs(utilisateur_id,raison_sociale,activite,description,pays,region,localite,adresse,modifie_par) SELECT id,?,?,?,?,?,?,?,? FROM utilisateurs WHERE identifiant = ?')
      .bind(f.raison_sociale, f.activite ?? null, f.description ?? null, f.pays, f.region ?? null, f.localite ?? null, f.adresse ?? null, acteur.id, ident)],
  });
  await journal(db, acteur.id, 'fournisseur_cree', `utilisateur:${res.id}`, 'fournisseur (en attente d\'activation)');
  return res;
}

// ---------- Consultation (superviseur) ----------
const STATUT = "CASE WHEN u.en_attente = 1 THEN 'en_attente' WHEN u.actif = 1 THEN 'actif' ELSE 'desactive' END";
const COLONNES = `u.id, u.nom AS contact, u.identifiant, u.email, u.telephone, ${STATUT} AS statut, u.cree_le, u.active_le, f.raison_sociale, f.activite, f.description, f.pays, f.region, f.localite, f.adresse, f.modifie_le,
  (SELECT 1 FROM sites_geographiques s WHERE s.utilisateur_id = u.id) AS localise,
  (SELECT CASE WHEN i.utilise_le IS NOT NULL THEN 'utilisee' WHEN i.revoquee_le IS NOT NULL THEN 'revoquee' WHEN i.expire_le <= datetime('now') THEN 'expiree' ELSE 'valide' END FROM invitations i WHERE i.utilisateur_id = u.id ORDER BY i.id DESC LIMIT 1) AS invitation,
  (SELECT i.expire_le FROM invitations i WHERE i.utilisateur_id = u.id ORDER BY i.id DESC LIMIT 1) AS invitation_expire_le`;
const FROM = 'FROM utilisateurs u JOIN fournisseurs f ON f.utilisateur_id = u.id JOIN roles r ON r.id = u.role_id AND r.code = \'fournisseur\'';
export async function lister(db) {
  const l = (await db.prepare(`SELECT ${COLONNES} ${FROM} ORDER BY u.id DESC LIMIT 1000`).all()).results;
  return l.map((x) => ({ ...x, localise: !!x.localise }));
}
export async function fiche(db, id) {
  const x = await db.prepare(`SELECT ${COLONNES} ${FROM} WHERE u.id = ?`).bind(id).first();
  if (!x) throw new ErreurMetier('Fournisseur introuvable.', 404);
  return { ...x, localise: !!x.localise };
}

// ---------- Modification ----------
// Met à jour compte, profil ET miroir de la position (nom, téléphone, localité, région, adresse) dans UN lot : la carte ne peut pas afficher autre chose que le profil.
async function appliquer(db, acteurId, id, c) {
  const u = {}, f = {};
  for (const k of ['nom', 'email', 'telephone']) if (c[k] !== undefined) u[k] = c[k];
  for (const k of ['raison_sociale', 'activite', 'description', 'pays', 'region', 'localite', 'adresse']) if (c[k] !== undefined) f[k] = c[k];
  if (!Object.keys(u).length && !Object.keys(f).length) throw new ErreurMetier('Rien à modifier.');
  const set = (o) => Object.keys(o).map((k) => `${k} = ?`).join(', ');
  const lot = [];
  if (Object.keys(u).length) lot.push(db.prepare(`UPDATE utilisateurs SET ${set(u)} WHERE id = ?`).bind(...Object.values(u), id));
  lot.push(db.prepare(`UPDATE fournisseurs SET ${Object.keys(f).length ? set(f) + ', ' : ''}modifie_par = ?, modifie_le = datetime('now') WHERE utilisateur_id = ?`).bind(...Object.values(f), acteurId, id));
  // Un fournisseur situé hors du pays couvert par la carte ne peut pas garder une position ivoirienne : elle est retirée (le compte et le profil restent).
  lot.push(db.prepare("DELETE FROM sites_geographiques WHERE utilisateur_id = ? AND categorie = 'fournisseur' AND (SELECT pays FROM fournisseurs WHERE utilisateur_id = ?) <> ?").bind(id, id, PAYS_CARTE));
  lot.push(db.prepare(`UPDATE sites_geographiques SET
      nom_site = (SELECT raison_sociale FROM fournisseurs WHERE utilisateur_id = ?), promoteur = (SELECT nom FROM utilisateurs WHERE id = ?), telephone = (SELECT telephone FROM utilisateurs WHERE id = ?),
      localite = (SELECT localite FROM fournisseurs WHERE utilisateur_id = ?), region = (SELECT region FROM fournisseurs WHERE utilisateur_id = ?), adresse = (SELECT adresse FROM fournisseurs WHERE utilisateur_id = ?)
    WHERE utilisateur_id = ? AND categorie = 'fournisseur'`).bind(id, id, id, id, id, id, id));
  await db.batch(lot);
}
export async function modifier(db, acteur, id, corps) {
  const x = await db.prepare("SELECT u.id FROM utilisateurs u JOIN fournisseurs f ON f.utilisateur_id = u.id WHERE u.id = ?").bind(id).first();
  if (!x) throw new ErreurMetier('Fournisseur introuvable.', 404);
  // Champs autorisés explicitement : identifiant, rôle, statut, mot de passe ne se modifient JAMAIS ici, quoi que contienne la requête.
  await appliquer(db, acteur.id, id, valider(corps || {}, { partiel: true }));
  await journal(db, acteur.id, 'fournisseur_modifie', `utilisateur:${id}`, Object.keys(corps || {}).filter((k) => ['nom', 'raison_sociale', 'activite', 'description', 'pays', 'region', 'localite', 'adresse', 'email', 'telephone'].includes(k)).join(', '));
  return fiche(db, id);
}
export async function basculerActif(db, acteur, id, actif) {
  const x = await db.prepare("SELECT u.id FROM utilisateurs u JOIN fournisseurs f ON f.utilisateur_id = u.id WHERE u.id = ?").bind(id).first();
  if (!x) throw new ErreurMetier('Fournisseur introuvable.', 404);
  return CP.basculerActif(db, acteur, id, actif); // coupe aussi ses sessions à la désactivation
}

// ---------- Espace du fournisseur : uniquement son propre compte ----------
export async function profilPropre(db, user) {
  const x = await db.prepare(`SELECT ${COLONNES} ${FROM} WHERE u.id = ?`).bind(user.id).first();
  if (!x) throw new ErreurMetier('Profil fournisseur introuvable.', 404);
  // Ne renvoie rien de la gestion interne (qui l'a créé, état de l'invitation).
  const { invitation, invitation_expire_le, ...propre } = x; // eslint-disable-line no-unused-vars
  return { ...propre, localise: !!x.localise, carte_disponible: (x.pays || PAYS_CARTE) === PAYS_CARTE };
}
export async function majPropre(db, user, corps) {
  const c = valider(corps || {}, { partiel: true });
  await appliquer(db, user.id, user.id, c);
  await journal(db, user.id, 'fournisseur_profil_modifie', `utilisateur:${user.id}`, null);
  return profilPropre(db, user);
}
