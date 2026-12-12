// Notifications. Deux niveaux :
//  1) canal « interne » : toujours opérationnel. Chaque événement est enregistré une seule fois (dédoublonnage par clé) et lisible
//     dans l'application (superviseur : cloche ; partenaire : son espace). Aucun fournisseur externe n'est nécessaire.
//  2) canal externe (sms, whatsapp, email) : file d'attente avec tentatives, dernière erreur et date de traitement.
//     Activé uniquement quand le réglage « notif_canal_externe » est renseigné ET qu'un fournisseur est branché dans `fournisseurs`.
//     Aucun fournisseur n'est inventé ici : le registre est vide tant que Fleurichamps n'a pas choisi et ouvert un compte.

// canal → async (notification, env, texte) ; doit lever une erreur en cas d'échec.
// Les e-mails ont leur propre boîte d'envoi (src/courriel.js, table `courriels`) : le canal « email » n'est plus géré par cette file.
// `fournisseurs.email` reste un point d'injection pour les essais et pour un autre prestataire (voir courriel.js, paramètre `legacy`).
import { depuisNotification } from './courriel.js';
export const fournisseurs = {};
export const CANAUX_EXTERNES = ['sms', 'whatsapp'];
export const MAX_TENTATIVES = 5;

const TEXTES = {
  demande_enregistree: (c) => `Votre demande ${c.reference} est enregistrée. Elle sera examinée par Fleurichamps.`,
  invitation_avis: (c) => `Votre commande ${c.reference} est livrée : donnez votre avis (moins d'une minute).`,
  avis_probleme: (c) => c.type === 'reservation' ? `Un problème a été signalé à propos de la réservation ${c.reference || ''}.` : 'Un problème a été signalé dans un avis sur la plateforme.',
  nouvelle_demande: (c) => `Nouvelle demande ${c.reference}${c.quantite ? ` (${c.quantite})` : ''} à examiner.`,
  reservation_confirmee: (c) => `Votre réservation ${c.reference} est confirmée par Fleurichamps.`,
  reservation_rejetee: (c) => `Votre demande ${c.reference} n'a pas été retenue. La quantité a été libérée.`,
  reservation_annulee: (c) => c.par === 'partenaire' ? `Le partenaire a annulé la demande ${c.reference}.` : `La réservation ${c.reference} est annulée. La quantité a été libérée.`,
  produit_disponible: (c) => `Votre produit est disponible (réservation ${c.reference}).`,
  reservation_livree: (c) => `Commande ${c.reference} livrée. Merci de votre confiance.`,
  quantite_modifiee: (c) => `La quantité de la réservation ${c.reference} a été modifiée.`,
  proposition_annonce: () => 'Une nouvelle proposition d\'annonce attend votre validation.',
  principal_recu: (c) => `${c.de || 'Le superviseur principal'} vous a transféré le statut de superviseur principal. Vous pouvez désormais inviter des superviseurs et gérer leurs comptes.`,
  principal_cede: (c) => `Le statut de superviseur principal a été transféré à ${c.vers || 'un autre superviseur'}. Vous êtes désormais superviseur secondaire.`,
  demande_reinitialisation: (c) => `${c.nom || 'Un utilisateur'} (${c.role || 'compte'}) demande la réinitialisation de son mot de passe : générez-lui un lien depuis la gestion des comptes.`,
  ecart_prevision: () => 'Une prévision révisée à la baisse laisse un lot sur-engagé : à arbitrer.',
};
export const texte = (evenement, charge) => (TEXTES[evenement] ? TEXTES[evenement](charge || {}) : evenement);

const cleParDefaut = (ev, c) => [ev, c.reference, c.annonce, c.prevision, c.lot, c.v].filter((x) => x !== undefined && x !== null).join(':');

// Enregistre une notification interne (une seule fois par clé) et, si un canal externe est activé, l'empile pour envoi.
// Ne bloque jamais l'opération métier qui l'a déclenchée.
const SANS_CANAL_EXTERNE = new Set(['demande_enregistree', 'invitation_avis']);
export async function notifier(db, destinataire, evenement, charge = {}, cle = null) {
  try {
    const k = cle || cleParDefaut(evenement, charge), json = JSON.stringify(charge ?? {});
    const ins = await db.prepare("INSERT OR IGNORE INTO notifications(destinataire,canal,evenement,charge,statut,cle_unique) VALUES (?,'interne',?,?,'recue',?)")
      .bind(destinataire, evenement, json, k).run();
    // Nouvelle notification (pas un doublon) : l'e-mail correspondant est mis en boîte d'envoi si une adresse est connue (jamais d'erreur remontée).
    if (ins.meta.changes === 1) await depuisNotification(db, destinataire, evenement, charge ?? {}, k);
    // Accusé de réception et invitation à donner un avis : e-mail et suivi interne seulement. Le canal externe (SMS) garde exactement ses événements d'avant : pas de SMS facturé en plus.
    if (!destinataire.startsWith('client:') || SANS_CANAL_EXTERNE.has(evenement)) return;
    const p = await db.prepare("SELECT valeur FROM parametres WHERE cle = 'notif_canal_externe'").first();
    if (p && CANAUX_EXTERNES.includes(p.valeur))
      await db.prepare("INSERT OR IGNORE INTO notifications(destinataire,canal,evenement,charge,statut,cle_unique) VALUES (?,?,?,?,'a_envoyer',?)")
        .bind(destinataire, p.valeur, evenement, json, k).run();
  } catch { /* une notification perdue ne doit jamais faire échouer une réservation */ }
}

export async function lister(db, destinataire, limite = 100) {
  const l = (await db.prepare("SELECT id, evenement, charge, lue, cree_le FROM notifications WHERE destinataire = ? AND canal = 'interne' ORDER BY id DESC LIMIT ?").bind(destinataire, limite).all()).results;
  const non_lues = (await db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE destinataire = ? AND canal = 'interne' AND lue = 0").bind(destinataire).first()).n;
  return { non_lues, notifications: l.map((x) => { let c = {}; try { c = JSON.parse(x.charge || '{}'); } catch { /* charge illisible : texte générique */ } return { id: x.id, evenement: x.evenement, texte: texte(x.evenement, c), reference: c.reference ?? null, lue: !!x.lue, cree_le: x.cree_le }; }) };
}
export const marquerLues = (db, destinataire) => db.prepare("UPDATE notifications SET lue = 1 WHERE destinataire = ? AND canal = 'interne' AND lue = 0").bind(destinataire).run();

async function telephoneClient(db, destinataire) {
  const ref = destinataire.replace(/^client:/, '');
  const r = await db.prepare('SELECT c.telephone FROM reservation_contacts c JOIN reservations r ON r.id = c.reservation_id WHERE r.reference = ?').bind(ref).first();
  return r ? r.telephone : null;
}

// Envoi de la file externe. Chaque ligne est « réservée » avant l'envoi (pas de double envoi si deux exécutions se chevauchent).
export async function traiterFile(db, env, { lot = 20 } = {}) {
  await db.prepare("UPDATE notifications SET statut = 'a_envoyer' WHERE statut = 'en_cours' AND traite_le < datetime('now','-15 minutes')").run();
  const rows = (await db.prepare("SELECT id, destinataire, canal, evenement, charge, tentatives FROM notifications WHERE statut = 'a_envoyer' AND canal <> 'interne' AND tentatives < ? ORDER BY id LIMIT ?").bind(MAX_TENTATIVES, lot).all()).results;
  const bilan = { envoyees: 0, echecs: 0, en_attente: 0 };
  for (const n of rows) {
    const pris = await db.prepare("UPDATE notifications SET statut = 'en_cours', tentatives = tentatives + 1, traite_le = datetime('now') WHERE id = ? AND statut = 'a_envoyer'").bind(n.id).run();
    if (pris.meta.changes !== 1) continue; // une autre exécution l'a prise
    const fin = (statut, erreur = null) => db.prepare('UPDATE notifications SET statut = ?, derniere_erreur = ?, traite_le = datetime(\'now\') WHERE id = ?').bind(statut, erreur, n.id).run();
    const dernier = n.tentatives + 1 >= MAX_TENTATIVES;
    const f = fournisseurs[n.canal];
    if (!f) { await fin(dernier ? 'echec' : 'a_envoyer', 'fournisseur_non_configure'); bilan[dernier ? 'echecs' : 'en_attente']++; continue; }
    try {
      let c = {}; try { c = JSON.parse(n.charge || '{}'); } catch { /* charge illisible */ }
      const tel = n.canal === 'email' ? null : await telephoneClient(db, n.destinataire);
      if (n.canal !== 'email' && !tel) throw new Error('numero_introuvable');
      await f({ ...n, telephone: tel, message: texte(n.evenement, c), reference: c.reference }, env);
      await fin('envoye'); bilan.envoyees++;
    } catch (e) { await fin(dernier ? 'echec' : 'a_envoyer', String((e && e.message) || e).slice(0, 300)); bilan[dernier ? 'echecs' : 'en_attente']++; }
  }
  return bilan;
}

export async function etatFile(db) {
  const r = (await db.prepare('SELECT canal, statut, COUNT(*) AS n FROM notifications GROUP BY canal, statut').all()).results;
  const p = await db.prepare("SELECT valeur FROM parametres WHERE cle = 'notif_canal_externe'").first();
  return { canal_externe: p ? p.valeur : null, fournisseurs_branches: Object.keys(fournisseurs), comptes: r };
}
