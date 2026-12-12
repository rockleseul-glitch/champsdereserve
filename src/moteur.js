// Moteur de réservation. Le stock ne change que par des lots d'instructions atomiques (db.batch)
// protégés par les CHECK de la table annonces et par les index uniques de la migration 0002.
import { sha256 } from './auth.js';

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const alea = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => ALPHA[b % 32]).join('');
export { ErreurMetier } from './erreurs.js';
import { ErreurMetier } from './erreurs.js';
import { notifier } from './notifications.js';
import { reserverTout } from './limites.js';
export { notifier };
const contrainte = (e) => /CHECK constraint|UNIQUE constraint/i.test(String(e?.message || e));

export async function creerReservation(db, { annonceId, quantite, contact, utilisateurId = null }) {
  if (!Number.isInteger(quantite) || quantite <= 0 || quantite > 1000000) throw new ErreurMetier('Quantité invalide.');
  const lire = () => db.prepare(
    "SELECT id, statut, qte_annoncee - qte_bloquee - qte_confirmee AS restant FROM annonces WHERE id = ?").bind(annonceId).first();
  let a = await lire();
  if (!a || a.statut !== 'publiee') throw new ErreurMetier("Cette annonce n'est pas ouverte aux réservations.", 409);
  if (quantite > a.restant) throw new ErreurMetier(`Quantité supérieure au stock réservable (${a.restant}).`, 409);
  const recent = await db.prepare(
    "SELECT COUNT(*) AS n FROM reservation_contacts c JOIN reservations r ON r.id = c.reservation_id WHERE c.telephone = ? AND r.cree_le > datetime('now','-1 hour')")
    .bind(contact.telephone).first();
  if (recent.n >= 5) throw new ErreurMetier('Trop de demandes récentes avec ce numéro. Contactez Fleurichamps.', 429);

  for (let essai = 0; essai < 5; essai++) {
    const reference = 'R-' + alea(6), code = alea(4) + '-' + alea(4), hash = await sha256(code);
    try {
      const r = await db.batch([
        db.prepare("UPDATE annonces SET qte_bloquee = qte_bloquee + ? WHERE id = ? AND statut = 'publiee'").bind(quantite, annonceId),
        db.prepare("INSERT INTO reservations(reference,annonce_id,lot_id,utilisateur_id,quantite,suivi_hash,prix_unitaire,unite_vente) SELECT ?,id,lot_id,?,?,?,prix,unite FROM annonces WHERE id = ? AND statut = 'publiee'")
          .bind(reference, utilisateurId, quantite, hash, annonceId),
        db.prepare("INSERT INTO reservation_contacts(reservation_id,nom,structure,promoteur,telephone,localite,commentaire,email) SELECT id,?,?,?,?,?,?,? FROM reservations WHERE reference = ?")
          .bind(contact.nom, contact.structure || null, contact.promoteur || null, contact.telephone, contact.localite || null, contact.commentaire || null, contact.email || null, reference),
        db.prepare("INSERT INTO statuts_historique(reservation_id,ancien,nouveau,acteur_id,motif) SELECT id,NULL,'en_attente',?,'Création de la demande' FROM reservations WHERE reference = ?")
          .bind(utilisateurId, reference),
      ]);
      if (r[1].meta.changes !== 1) throw new ErreurMetier("Cette annonce n'est plus ouverte aux réservations.", 409);
      await notifier(db, 'superviseur', 'nouvelle_demande', { reference, quantite });
      // Accusé de réception du client (e-mail si une adresse est connue ; trace interne dans tous les cas). Aucun code de suivi n'est jamais mis dans une notification.
      await notifier(db, 'client:' + reference, 'demande_enregistree', { reference, quantite });
      if (utilisateurId) await notifier(db, 'partenaire:' + utilisateurId, 'demande_enregistree', { reference });
      return { reference, codeSuivi: code, statut: 'en_attente' };
    } catch (e) {
      if (e instanceof ErreurMetier) throw e;
      if (/CHECK constraint/i.test(String(e.message))) {
        a = await lire();
        throw new ErreurMetier(`Le stock vient de changer : ${a ? a.restant : 0} restant(s).`, 409);
      }
      if (!contrainte(e)) throw e; // collision de référence : on retente
    }
  }
  throw new ErreurMetier('Impossible de créer la réservation, réessayez.', 503);
}

const TRANS = {
  confirmer: { de: ['en_attente'], vers: 'confirmee' },
  rejeter: { de: ['en_attente'], vers: 'rejetee' },
  annuler: { de: ['en_attente', 'confirmee'], vers: 'annulee' },
  livrer: { de: ['confirmee'], vers: 'livree' },
};
export const ACTIONS = Object.keys(TRANS);

// Instructions atomiques d'une transition. Exportée pour pouvoir tester les garde-fous.
export function instructionsTransition(db, r, action, acteurId, motif, jeton) {
  const t = TRANS[action];
  const maj = action === 'confirmer' ? 'qte_bloquee = qte_bloquee - ?, qte_confirmee = qte_confirmee + ?'
    : action === 'livrer' ? 'qte_livree = qte_livree + ?'
    : r.statut === 'en_attente' ? 'qte_bloquee = qte_bloquee - ?' : 'qte_confirmee = qte_confirmee - ?';
  const q = r.quantite, binds = action === 'confirmer' ? [q, q] : [q];
  return [
    db.prepare('UPDATE reservations SET statut = ? WHERE id = ? AND statut = ?').bind(t.vers, r.id, r.statut),
    db.prepare("INSERT INTO statuts_historique(reservation_id,ancien,nouveau,acteur_id,motif,jeton) SELECT id,?,?,?,?,? FROM reservations WHERE id = ? AND statut = ?")
      .bind(r.statut, t.vers, acteurId, motif, jeton, r.id, t.vers),
    db.prepare(`UPDATE annonces SET ${maj} WHERE id = ? AND EXISTS (SELECT 1 FROM statuts_historique WHERE jeton = ?)`).bind(...binds, r.annonce_id, jeton),
  ];
}

export async function changerStatut(db, { reference, action, acteurId, motif = null, proprietaireId = null }) {
  const t = TRANS[action];
  if (!t) throw new ErreurMetier('Action inconnue.');
  const r = await db.prepare('SELECT id, annonce_id, quantite, statut, utilisateur_id FROM reservations WHERE reference = ?').bind(reference).first();
  if (!r || (proprietaireId !== null && r.utilisateur_id !== proprietaireId)) throw new ErreurMetier('Réservation introuvable.', 404);
  if (!t.de.includes(r.statut)) throw new ErreurMetier(`Action impossible : la réservation est déjà « ${r.statut} ».`, 409);
  let res;
  try { res = await db.batch(instructionsTransition(db, r, action, acteurId, motif, alea(16))); }
  catch (e) { if (contrainte(e)) throw new ErreurMetier('Cette réservation vient d\'être traitée.', 409); throw e; }
  if (res[1].meta.changes !== 1) throw new ErreurMetier('Cette réservation vient d\'être traitée.', 409);
  const evt = 'reservation_' + t.vers;
  await notifier(db, 'client:' + reference, evt, { reference });
  if (r.utilisateur_id) await notifier(db, 'partenaire:' + r.utilisateur_id, evt, { reference });
  if (proprietaireId !== null) await notifier(db, 'superviseur', evt, { reference, par: 'partenaire' }); // annulation faite par le partenaire lui-même
  // Commande livrée = réservation effectivement terminée : invitation unique à donner son avis (clé « avis:RÉF » : jamais répétée).
  if (t.vers === 'livree') {
    await notifier(db, 'client:' + reference, 'invitation_avis', { reference }, 'avis:' + reference);
    if (r.utilisateur_id) await notifier(db, 'partenaire:' + r.utilisateur_id, 'invitation_avis', { reference }, 'avis:' + reference);
  }
  return { reference, statut: t.vers };
}

export async function marquerDisponible(db, { reference }) {
  const r = await db.prepare("UPDATE reservations SET prete = 1 WHERE reference = ? AND statut = 'confirmee'").bind(reference).run();
  if (r.meta.changes !== 1) throw new ErreurMetier('Seule une réservation confirmée peut être marquée disponible.', 409);
  await notifier(db, 'client:' + reference, 'produit_disponible', { reference });
  const p = await db.prepare('SELECT utilisateur_id FROM reservations WHERE reference = ?').bind(reference).first();
  if (p && p.utilisateur_id) await notifier(db, 'partenaire:' + p.utilisateur_id, 'produit_disponible', { reference });
  return { reference, prete: true };
}

export async function corrigerQuantite(db, { reference, nouvelleQuantite, acteurId, motif }) {
  if (!Number.isInteger(nouvelleQuantite) || nouvelleQuantite <= 0) throw new ErreurMetier('Quantité invalide.');
  if (!motif || motif.length < 3) throw new ErreurMetier('Un motif est obligatoire pour corriger une quantité.');
  const r = await db.prepare('SELECT id, annonce_id, quantite, statut, version, utilisateur_id FROM reservations WHERE reference = ?').bind(reference).first();
  if (!r) throw new ErreurMetier('Réservation introuvable.', 404);
  if (!['en_attente', 'confirmee'].includes(r.statut)) throw new ErreurMetier('Seule une réservation en attente ou confirmée peut être corrigée.', 409);
  const delta = nouvelleQuantite - r.quantite;
  if (delta === 0) throw new ErreurMetier("La quantité est déjà celle demandée.");
  const col = r.statut === 'en_attente' ? 'qte_bloquee' : 'qte_confirmee';
  let res;
  try {
    res = await db.batch([
      db.prepare('UPDATE reservations SET quantite = ?, version = version + 1 WHERE id = ? AND version = ? AND statut = ?').bind(nouvelleQuantite, r.id, r.version, r.statut),
      db.prepare('INSERT INTO corrections(reservation_id,version_avant,ancienne_qte,nouvelle_qte,acteur_id,motif) SELECT id,?,?,?,?,? FROM reservations WHERE id = ? AND version = ?')
        .bind(r.version, r.quantite, nouvelleQuantite, acteurId, motif, r.id, r.version + 1),
      db.prepare(`UPDATE annonces SET ${col} = ${col} + ? WHERE id = ? AND EXISTS (SELECT 1 FROM corrections WHERE reservation_id = ? AND version_avant = ?)`)
        .bind(delta, r.annonce_id, r.id, r.version),
    ]);
  } catch (e) {
    if (/CHECK constraint/i.test(String(e.message))) throw new ErreurMetier('Stock insuffisant pour cette nouvelle quantité.', 409);
    if (contrainte(e)) throw new ErreurMetier('Cette réservation vient d\'être modifiée.', 409);
    throw e;
  }
  if (res[1].meta.changes !== 1) throw new ErreurMetier('Cette réservation vient d\'être modifiée.', 409);
  const cle = `quantite_modifiee:${reference}:v${r.version + 1}`; // une correction = une notification, même si la quantité revient à une valeur déjà vue
  await notifier(db, 'client:' + reference, 'quantite_modifiee', { reference, nouvelleQuantite }, cle);
  if (r.utilisateur_id) await notifier(db, 'partenaire:' + r.utilisateur_id, 'quantite_modifiee', { reference, nouvelleQuantite }, cle);
  return { reference, quantite: nouvelleQuantite };
}

// Suivi public. Sans IP connue (hors Cloudflare) : 5 échecs / 15 min par référence (comportement historique).
// Avec IP : le blocage vise l'IP fautive, pas la référence — un tiers ne peut plus empêcher le vrai client de consulter sa réservation.
//   5 échecs / 15 min pour (IP, référence) ; 20 échecs / 15 min pour une IP ; plafond de 100 échecs / 15 min par référence (force brute distribuée).
const MSG_TROP = 'Trop de tentatives. Réessayez dans 15 minutes.';
export async function suivre(db, referenceBrute, codeBrut, ip = null) {
  const reference = String(referenceBrute || '').trim().toUpperCase(), code = String(codeBrut || '').trim().toUpperCase();
  // Créneaux réservés AVANT la recherche (instructions atomiques, voir limites.js) et rendus si la référence + le code sont corrects.
  const creneaux = await reserverTout(db, [['tentative', 'suivi:' + reference, ip ? 100 : 5], ...(ip ? [['limite', 'suivi-ip-ref', ip + ':' + reference, 5, 15], ['limite', 'suivi-ip', ip, 20, 15]] : [])], MSG_TROP);
  const r = await db.prepare(
    `SELECT r.id, r.reference, r.quantite, r.statut, r.prete, r.cree_le, a.titre, a.unite, a.date_dispo_prevue, a.conditions_retrait, a.qte_reelle
     FROM reservations r JOIN annonces a ON a.id = r.annonce_id WHERE r.reference = ? AND r.suivi_hash = ?`).bind(reference, await sha256(code)).first();
  if (!r) throw new ErreurMetier('Référence ou code de suivi incorrect.', 404); // les créneaux restent consommés = échec compté
  await creneaux.rendre();
  // Historique des statuts sans acteur ni motif interne : uniquement ce qui concerne le client.
  r.historique = (await db.prepare('SELECT nouveau AS statut, cree_le FROM statuts_historique WHERE reservation_id = ? ORDER BY id').bind(r.id).all()).results;
  delete r.id;
  return r;
}

export async function tableauDeBord(db) {
  const annonces = (await db.prepare(
    `SELECT a.id, a.titre, a.unite, a.statut, a.qte_annoncee, a.qte_bloquee AS qte_en_attente, a.qte_confirmee, a.qte_livree,
            (a.qte_annoncee - a.qte_bloquee - a.qte_confirmee) AS qte_restante,
            COALESCE((SELECT SUM(quantite) FROM reservations r WHERE r.annonce_id = a.id AND r.statut IN ('rejetee','annulee')), 0) AS qte_liberee,
            a.date_dispo_prevue, a.date_dispo_fin, a.prix, a.info_tarifaire, a.description, a.espece, a.photo_url, a.conditions_retrait, a.qte_reelle, l.reference AS lot, a.lot_id, a.produit_id, p.nom AS produit, p.actif AS produit_actif,
            COALESCE((SELECT SUM(CASE WHEN x.statut = 'close' THEN x.qte_bloquee + x.qte_confirmee ELSE x.qte_annoncee END) FROM annonces x WHERE x.lot_id = a.lot_id), 0) AS qte_engagee_lot,
            (SELECT qte_estimee FROM previsions WHERE lot_id = a.lot_id ORDER BY id DESC LIMIT 1) AS qte_estimee,
            (SELECT marge_securite FROM previsions WHERE lot_id = a.lot_id ORDER BY id DESC LIMIT 1) AS marge_securite,
            (SELECT qte_annoncable FROM previsions WHERE lot_id = a.lot_id ORDER BY id DESC LIMIT 1) AS qte_annoncable
     FROM annonces a JOIN lots l ON l.id = a.lot_id JOIN produits p ON p.id = a.produit_id ORDER BY a.id`).all()).results;
  const actives = annonces.filter((a) => ['publiee', 'suspendue'].includes(a.statut));
  const totaux = {};
  for (const a of actives) {
    const t = (totaux[a.unite] ||= { annonce: 0, en_attente: 0, confirmee: 0, livree: 0, restante: 0, reservable: 0 });
    t.annonce += a.qte_annoncee; t.en_attente += a.qte_en_attente; t.confirmee += a.qte_confirmee; t.livree += a.qte_livree; t.restante += a.qte_restante;
    // « Réservable » = ce qu'un client peut réserver MAINTENANT : seules les offres publiées comptent (une offre suspendue ne se réserve pas). « restante » garde son sens historique (annoncé − bloqué − confirmé).
    if (a.statut === 'publiee') t.reservable += a.qte_restante;
  }
  const parStatut = Object.fromEntries((await db.prepare('SELECT statut, COUNT(*) AS n FROM reservations GROUP BY statut').all()).results.map((x) => [x.statut, x.n]));
  const clients = (await db.prepare("SELECT COUNT(DISTINCT COALESCE('u' || r.utilisateur_id, 't' || c.telephone)) AS n FROM reservations r JOIN reservation_contacts c ON c.reservation_id = r.id").first()).n;
  const delai = await db.prepare("SELECT valeur FROM parametres WHERE cle = 'delai_traitement_heures'").first();
  let enRetard = null;
  if (delai && Number(delai.valeur) > 0)
    enRetard = (await db.prepare("SELECT COUNT(*) AS n FROM reservations WHERE statut = 'en_attente' AND cree_le < datetime('now', ?)").bind(`-${Math.floor(Number(delai.valeur))} hours`).first()).n;
  return { annonces, productionsActives: actives.length, nbAnnonces: annonces.length, totauxParUnite: totaux, reservationsParStatut: parStatut,
           nbReservations: Object.values(parStatut).reduce((n, x) => n + x, 0), nbClients: clients, enRetard,
           prochainesDisponibilites: actives.filter((a) => a.statut === 'publiee' && a.date_dispo_prevue).sort((x, y) => x.date_dispo_prevue.localeCompare(y.date_dispo_prevue)).map((a) => ({ titre: a.titre, date: a.date_dispo_prevue })) };
}
