// Avis et satisfaction : deux familles STRICTEMENT séparées (plateforme / produits et réservations), y compris dans les statistiques.
// Tous les contrôles sont faits ici, côté serveur ; les garde-fous de la migration 0009 les doublent au niveau base (déclencheurs, UNIQUE, CHECK) :
//  - l'auteur d'un avis vient toujours de la session (ou de la preuve référence + code de suivi), jamais du corps de la requête ;
//  - une réservation non livrée ne reçoit aucun avis ; un compte n'évalue que SA réservation (autrui = « introuvable », sans rien révéler) ;
//  - un seul avis par réservation (UNIQUE) ; un avis publié ne se modifie plus (déclencheurs) ; pas de suppression par l'application ;
//  - avis sur la plateforme : au plus 3 par compte et par 24 h, jamais deux avis identiques dans la journée (une seule instruction SQL atomique).
import { sha256 } from './auth.js';
import { ErreurMetier } from './erreurs.js';
import * as L from './limites.js';
import * as N from './notifications.js';

const txt = (v, max) => (v == null ? '' : String(v).trim().slice(0, max));
const journal = (db, acteur, action, objet, detail) => db.prepare('INSERT INTO journal(acteur_id,action,objet,detail) VALUES (?,?,?,?)').bind(acteur ?? null, action, objet ?? null, detail ?? null).run();
const ROLES_AVIS = { partenaire: 'Client', fournisseur: 'Fournisseur', technicien: 'Technicien', superviseur: 'Superviseur' };

// Note de 1 à 5 : entier uniquement (« 4.5 », « abc », 0, 6, true sont refusés).
function note(v, libelle, { obligatoire = false } = {}) {
  if (v === undefined || v === null || v === '') { if (obligatoire) throw new ErreurMetier(`${libelle} : une note de 1 à 5 est requise.`); return null; }
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d$/.test(v.trim()) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new ErreurMetier(`${libelle} : la note doit être un nombre entier de 1 à 5.`);
  return n;
}
function commun(c) {
  const probleme = c.probleme === true || c.probleme === 1 || c.probleme === 'true' ? 1 : 0;
  const description = txt(c.probleme_description, 1000);
  if (probleme && description.length < 5) throw new ErreurMetier('Décrivez le problème en quelques mots (5 caractères minimum).');
  return { commentaire: txt(c.commentaire, 1000) || null, probleme, probleme_description: probleme ? description : null };
}
const signaler = (db, type, id, reference) => N.notifier(db, 'superviseur', 'avis_probleme', { type, reference: reference ?? undefined, v: id }, `avis-probleme:${type}:${id}`);

// ---------- Avis sur la plateforme (tout compte connecté ayant le droit avis.plateforme.donner) ----------
export async function donnerPlateforme(db, user, corps) {
  const n = note(corps?.note, 'Note de la plateforme', { obligatoire: true }), c = commun(corps || {});
  const r = await db.prepare(
    `INSERT INTO avis_plateforme(utilisateur_id,role,note,commentaire,probleme,probleme_description)
     SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM avis_plateforme WHERE utilisateur_id = ? AND cree_le > datetime('now','-1 day')) < 3
       AND NOT EXISTS (SELECT 1 FROM avis_plateforme WHERE utilisateur_id = ? AND note = ? AND commentaire IS ? AND probleme = ? AND probleme_description IS ? AND cree_le > datetime('now','-1 day'))`)
    .bind(user.id, user.role, n, c.commentaire, c.probleme, c.probleme_description, user.id, user.id, n, c.commentaire, c.probleme, c.probleme_description).run();
  if (r.meta.changes !== 1) {
    const doublon = await db.prepare("SELECT 1 AS x FROM avis_plateforme WHERE utilisateur_id = ? AND note = ? AND commentaire IS ? AND probleme = ? AND probleme_description IS ? AND cree_le > datetime('now','-1 day')")
      .bind(user.id, n, c.commentaire, c.probleme, c.probleme_description).first();
    throw doublon ? new ErreurMetier('Cet avis a déjà été enregistré. Merci !', 409) : new ErreurMetier("Vous avez déjà donné plusieurs avis aujourd'hui. Merci de réessayer demain.", 429);
  }
  const id = r.meta.last_row_id;
  await journal(db, user.id, 'avis_plateforme', `avis_plateforme:${id}`, `note ${n}${c.probleme ? ', problème signalé' : ''}`); // jamais le texte du commentaire dans le journal
  if (c.probleme) await signaler(db, 'plateforme', id);
  return { ok: true, id };
}
export async function mesAvisPlateforme(db, user) {
  return (await db.prepare('SELECT id, note, commentaire, probleme, cree_le FROM avis_plateforme WHERE utilisateur_id = ? ORDER BY id DESC LIMIT 20').bind(user.id).all()).results.map((x) => ({ ...x, probleme: !!x.probleme }));
}

// ---------- Avis sur une réservation ----------
async function enregistrerReservation(db, resa, auteurId, origine, corps) {
  if (resa.statut !== 'livree') throw new ErreurMetier('Vous pourrez donner votre avis une fois la commande livrée.', 409);
  const f = { generale: note(corps?.note_generale, 'Satisfaction générale', { obligatoire: true }), qualite: note(corps?.note_qualite, 'Qualité des produits'), conformite: note(corps?.note_conformite, 'Conformité avec la réservation'),
    quantites: note(corps?.note_quantites, 'Quantités reçues'), delais: note(corps?.note_delais, 'Respect des délais'), ...commun(corps || {}) };
  let r;
  try {
    r = await db.prepare(`INSERT INTO avis_reservation(reservation_id,utilisateur_id,origine,note_qualite,note_conformite,note_quantites,note_delais,note_generale,commentaire,probleme,probleme_description)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(resa.id, auteurId, origine, f.qualite, f.conformite, f.quantites, f.delais, f.generale, f.commentaire, f.probleme, f.probleme_description).run();
  } catch (e) {
    const m = String(e?.message || e);
    if (/UNIQUE/.test(m)) throw new ErreurMetier('Un avis a déjà été enregistré pour cette commande. Merci !', 409);
    if (/AVIS_RESERVATION_INVALIDE/.test(m)) throw new ErreurMetier("Cet avis ne peut pas être enregistré pour cette réservation.", 409);
    throw e;
  }
  const id = r.meta.last_row_id;
  await journal(db, auteurId, 'avis_reservation', `reservation:${resa.reference}`, `note ${f.generale}${f.probleme ? ', problème signalé' : ''}, ${origine}`);
  if (f.probleme) await signaler(db, 'reservation', id, resa.reference);
  return { ok: true, id };
}
const RESA = 'SELECT r.id, r.reference, r.statut, r.utilisateur_id, r.quantite, a.titre, a.unite, (SELECT 1 FROM avis_reservation v WHERE v.reservation_id = r.id) AS avis_donne FROM reservations r JOIN annonces a ON a.id = r.annonce_id';
const resume = (r) => ({ reference: r.reference, titre: r.titre, quantite: r.quantite, unite: r.unite, statut: r.statut, avis_donne: !!r.avis_donne, avis_possible: r.statut === 'livree' && !r.avis_donne });

// Compte connecté : seule SA réservation est visible ; celle d'un autre compte (ou d'un client sans compte) est « introuvable ».
async function resaDuCompte(db, user, reference) {
  const r = await db.prepare(`${RESA} WHERE r.reference = ? AND r.utilisateur_id = ?`).bind(String(reference || '').toUpperCase(), user.id).first();
  if (!r) throw new ErreurMetier('Réservation introuvable.', 404);
  return r;
}
export async function etatCompte(db, user, reference) { return resume(await resaDuCompte(db, user, reference)); }
export async function donnerReservationCompte(db, user, reference, corps) { const r = await resaDuCompte(db, user, reference); return enregistrerReservation(db, r, user.id, 'compte', corps); }

// Client sans compte : preuve = référence + code de suivi (comme la page Suivi), avec les mêmes limites de tentatives (créneaux réservés avant la vérification, rendus si elle réussit).
const MSG_TROP = 'Trop de tentatives. Réessayez dans 15 minutes.';
async function resaParCode(db, ip, referenceBrute, codeBrut) {
  const reference = String(referenceBrute || '').trim().toUpperCase(), code = String(codeBrut || '').trim().toUpperCase();
  const creneaux = await L.reserverTout(db, [['tentative', 'avis:' + reference, ip ? 100 : 5], ...(ip ? [['limite', 'avis-ip-ref', ip + ':' + reference, 5, 15], ['limite', 'avis-ip', ip, 20, 15]] : [])], MSG_TROP);
  const r = await db.prepare(`${RESA} WHERE r.reference = ? AND r.suivi_hash = ?`).bind(reference, await sha256(code)).first();
  if (!r) throw new ErreurMetier('Référence ou code de suivi incorrect.', 404); // les créneaux restent consommés = échec compté
  await creneaux.rendre();
  if (r.utilisateur_id !== null) throw new ErreurMetier('Cette réservation est rattachée à un compte : connectez-vous avec ce compte pour donner votre avis.', 403);
  return r;
}
export async function etatCodeSuivi(db, ip, reference, code) { return resume(await resaParCode(db, ip, reference, code)); }
export async function donnerReservationCode(db, ip, corps) { const r = await resaParCode(db, ip, corps?.reference, corps?.code); return enregistrerReservation(db, r, null, 'code_suivi', corps); }

// ---------- Superviseur : consultation, statistiques séparées, traitement des problèmes ----------
const arrondi = (x) => (x === null || x === undefined ? null : Math.round(Number(x) * 100) / 100);
async function repartition(db, table, colonne) {
  const base = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [n, 0]));
  for (const x of (await db.prepare(`SELECT ${colonne} AS n, COUNT(*) AS c FROM ${table} GROUP BY ${colonne}`).all()).results) base[x.n] = x.c;
  return base;
}
export async function synthese(db) {
  const pf = await db.prepare('SELECT COUNT(*) AS total, AVG(note) AS moyenne, COALESCE(SUM(probleme),0) AS problemes, COALESCE(SUM(CASE WHEN probleme = 1 AND traite_le IS NULL THEN 1 ELSE 0 END),0) AS ouverts FROM avis_plateforme').first();
  const parRole = (await db.prepare('SELECT role, COUNT(*) AS n, AVG(note) AS moyenne FROM avis_plateforme GROUP BY role ORDER BY role').all()).results;
  const rs = await db.prepare(`SELECT COUNT(*) AS total, AVG(note_generale) AS generale, AVG(note_qualite) AS qualite, AVG(note_conformite) AS conformite, AVG(note_quantites) AS quantites, AVG(note_delais) AS delais,
    COALESCE(SUM(probleme),0) AS problemes, COALESCE(SUM(CASE WHEN probleme = 1 AND traite_le IS NULL THEN 1 ELSE 0 END),0) AS ouverts FROM avis_reservation`).first();
  const livrees = (await db.prepare("SELECT COUNT(*) AS n FROM reservations WHERE statut = 'livree'").first()).n;
  return {
    plateforme: { total: pf.total, moyenne: arrondi(pf.moyenne), repartition: await repartition(db, 'avis_plateforme', 'note'), problemes: pf.problemes, problemes_ouverts: pf.ouverts,
      par_role: parRole.map((x) => ({ role: x.role, libelle: ROLES_AVIS[x.role] || x.role, total: x.n, moyenne: arrondi(x.moyenne) })) },
    reservations: { total: rs.total, livrees, sans_avis: Math.max(0, livrees - rs.total), moyenne: arrondi(rs.generale), moyennes: { qualite: arrondi(rs.qualite), conformite: arrondi(rs.conformite), quantites: arrondi(rs.quantites), delais: arrondi(rs.delais) },
      repartition: await repartition(db, 'avis_reservation', 'note_generale'), problemes: rs.problemes, problemes_ouverts: rs.ouverts },
  };
}
const filtreProbleme = (f) => (f === 'ouverts' ? 'AND x.probleme = 1 AND x.traite_le IS NULL' : f === 'problemes' ? 'AND x.probleme = 1' : '');
export async function listerPlateforme(db, { filtre = '' } = {}) {
  return (await db.prepare(`SELECT x.id, x.note, x.commentaire, x.probleme, x.probleme_description, x.cree_le, x.traite_le, x.role, u.nom AS auteur, u.id AS auteur_id, t.nom AS traite_par
    FROM avis_plateforme x JOIN utilisateurs u ON u.id = x.utilisateur_id LEFT JOIN utilisateurs t ON t.id = x.traite_par WHERE 1 = 1 ${filtreProbleme(filtre)} ORDER BY x.id DESC LIMIT 200`).all()).results
    .map((x) => ({ ...x, probleme: !!x.probleme, role_libelle: ROLES_AVIS[x.role] || x.role }));
}
export async function listerReservations(db, { filtre = '' } = {}) {
  return (await db.prepare(`SELECT x.id, r.reference, a.titre, c.nom AS client, x.origine, x.note_generale, x.note_qualite, x.note_conformite, x.note_quantites, x.note_delais, x.commentaire, x.probleme, x.probleme_description, x.cree_le, x.traite_le, t.nom AS traite_par
    FROM avis_reservation x JOIN reservations r ON r.id = x.reservation_id JOIN annonces a ON a.id = r.annonce_id JOIN reservation_contacts c ON c.reservation_id = r.id LEFT JOIN utilisateurs t ON t.id = x.traite_par
    WHERE 1 = 1 ${filtreProbleme(filtre)} ORDER BY x.id DESC LIMIT 200`).all()).results.map((x) => ({ ...x, probleme: !!x.probleme }));
}
export async function traiter(db, acteur, type, id) {
  const table = type === 'plateforme' ? 'avis_plateforme' : type === 'reservation' ? 'avis_reservation' : null;
  if (!table) throw new ErreurMetier('Type d\'avis inconnu.', 400);
  const r = await db.prepare(`UPDATE ${table} SET traite_le = datetime('now'), traite_par = ? WHERE id = ? AND probleme = 1 AND traite_le IS NULL`).bind(acteur.id, id).run();
  if (r.meta.changes !== 1) {
    const x = await db.prepare(`SELECT probleme, traite_le FROM ${table} WHERE id = ?`).bind(id).first();
    throw !x ? new ErreurMetier('Avis introuvable.', 404) : !x.probleme ? new ErreurMetier("Cet avis ne signale aucun problème.", 409) : new ErreurMetier('Ce problème est déjà marqué comme traité.', 409);
  }
  await journal(db, acteur.id, 'avis_probleme_traite', `${table}:${id}`, null);
  return { ok: true };
}
