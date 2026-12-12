// E-mails de Champ de Réserve : modèles, envoi (Resend) et boîte d'envoi (table `courriels`, migration 0009).
//
// Principes
//  - RIEN n'est prétendu : sans RESEND_API_KEY (secret), EMAIL_EXPEDITEUR et APP_URL (variables), aucun e-mail ne part. Les lignes de la boîte d'envoi sont alors marquées
//    « non_configure » (traçabilité) et ne sont JAMAIS renvoyées plus tard : le jour où le service est activé, aucun message périmé n'est expédié.
//  - Deux chemins :
//      1) boîte d'envoi (notifications de suivi) : une ligne par e-mail, clé unique (jamais deux fois le même e-mail), tentatives espacées pour les erreurs
//         temporaires (réseau, 429, 5xx), abandon immédiat pour les refus définitifs (adresse ou paramètres invalides). Rien de secret n'y est stocké.
//      2) envoi direct (invitations, réinitialisation de mot de passe) : le message contient un lien personnel. Le lien n'est jamais écrit en base : le message part
//         dans la requête même, sans nouvelle tentative automatique. En cas d'échec, le lien reste affiché au superviseur, qui le transmet lui-même ou le renouvelle.
//  - Idempotence côté Resend : l'en-tête Idempotency-Key est stable pour une même ligne (valable 24 h chez Resend) : une reprise après un incident ne crée pas de doublon.
//  - Aucune clé n'est lue ailleurs que dans `env` (secret Wrangler). Elle n'apparaît ni dans les journaux, ni dans les erreurs enregistrées, ni dans les réponses.
import { sha256 } from './auth.js';

export const MAX_TENTATIVES = 5;
// Délais (minutes) avant la tentative suivante : tout tient dans la fenêtre d'idempotence de 24 h de Resend.
const DELAIS = [5, 30, 120, 360];
export const API_RESEND = 'https://api.resend.com/emails';
const MARQUE = 'Champ de Réserve';
const SOCIETE = 'Fleurichamps SARL';
const VERT = '#147A37';

const RE_ADRESSE = /^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$/;
export const adresseValide = (a) => typeof a === 'string' && a.length <= 254 && RE_ADRESSE.test(a);
const RE_REF = /^R-[A-Z0-9]{6}$/;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uneLigne = (s) => String(s ?? '').replace(/[\r\n\u2028\u2029\u0000-\u001f]+/g, ' ').trim().slice(0, 200); // en-têtes : jamais de saut de ligne (injection d'en-tête)

// ---------- Configuration ----------
const expediteurOk = (v) => typeof v === 'string' && v.length <= 200 && !/[\r\n]/.test(v) && (adresseValide(v) || /^[^<>\r\n]{1,100}<[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+>$/.test(v));
const urlOk = (v) => { try { const u = new URL(v); return (u.protocol === 'https:' || (u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) && !u.search && !u.hash; } catch { return false; } };
export function configuration(env = {}) {
  const manquants = [];
  if (typeof env.RESEND_API_KEY !== 'string' || env.RESEND_API_KEY.length < 10) manquants.push('RESEND_API_KEY (secret)');
  if (!expediteurOk(env.EMAIL_EXPEDITEUR)) manquants.push('EMAIL_EXPEDITEUR (variable : « Nom <adresse@votre-domaine> »)');
  if (!urlOk(env.APP_URL)) manquants.push('APP_URL (variable : adresse https du site, sans / final ni paramètre)');
  return { ok: manquants.length === 0, manquants };
}
export const configure = (env) => configuration(env).ok;
const baseUrl = (env) => String(env.APP_URL || '').replace(/\/+$/, '');

// ---------- Modèles ----------
const unite = (u, n) => (u === 'kg' ? 'kg' : u === 'unité' || !u ? (Number(n) > 1 ? 'unités' : 'unité') : u);
const qte = (c) => (c.quantite ? `${Number(c.quantite).toLocaleString('fr-FR')} ${unite(c.unite, c.quantite)}` : '');
const produit = (c) => (c.titre ? ` (${c.titre}${qte(c) ? ' · ' + qte(c) : ''})` : qte(c) ? ` (${qte(c)})` : '');
const lienResa = (b, p, ref) => (RE_REF.test(String(ref)) ? `${b}/#${p}${ref}` : null);

// Chaque modèle renvoie { sujet, titre, lignes[], bouton? { libelle, url } }. Les chaînes saisies par des utilisateurs sont échappées au moment de l'assemblage.
const MODELES = {
  demande_enregistree: (c, b) => ({ sujet: `Demande ${c.reference} enregistrée`, titre: 'Votre demande est enregistrée',
    lignes: [`Nous avons bien reçu votre demande de réservation ${c.reference}${produit(c)}.`, 'Elle sera examinée par Fleurichamps : vous recevrez un e-mail dès qu\'elle sera confirmée ou si elle n\'est pas retenue.', 'Conservez votre référence et votre code de suivi : ils vous permettent de suivre votre demande à tout moment.'],
    bouton: { libelle: 'Suivre ma demande', url: `${b}/#suivi` } }),
  reservation_confirmee: (c, b) => ({ sujet: `Réservation ${c.reference} confirmée`, titre: 'Votre réservation est confirmée',
    lignes: [`Bonne nouvelle : votre réservation ${c.reference}${produit(c)} est confirmée par Fleurichamps.`, 'Nous vous informerons dès que le produit sera disponible au retrait.'], bouton: { libelle: 'Voir ma réservation', url: lienResa(b, 'p-resa-', c.reference) || `${b}/#suivi` } }),
  reservation_rejetee: (c, b) => ({ sujet: `Demande ${c.reference} non retenue`, titre: 'Votre demande n\'a pas été retenue',
    lignes: [`Votre demande ${c.reference}${produit(c)} n'a pas pu être retenue. La quantité a été libérée.`, 'Vous pouvez consulter les productions ouvertes à la réservation ou contacter Fleurichamps pour en savoir plus.'], bouton: { libelle: 'Voir les productions', url: `${b}/#catalogue` } }),
  reservation_annulee: (c, b) => (c.par === 'partenaire'
    ? { sujet: `Demande ${c.reference} annulée par le client`, titre: 'Une demande a été annulée par le client', lignes: [`Le client a annulé la demande ${c.reference}${produit(c)}. La quantité a été libérée.`], bouton: { libelle: 'Ouvrir la réservation', url: lienResa(b, 's-resa-', c.reference) || `${b}/#s-reservations` } }
    : { sujet: `Réservation ${c.reference} annulée`, titre: 'Votre réservation est annulée', lignes: [`Votre réservation ${c.reference}${produit(c)} est annulée. La quantité a été libérée.`, 'Pour toute question, contactez Fleurichamps.'], bouton: { libelle: 'Voir les productions', url: `${b}/#catalogue` } }),
  produit_disponible: (c, b) => ({ sujet: `Votre produit est disponible (${c.reference})`, titre: 'Votre produit est disponible',
    lignes: [`Votre réservation ${c.reference}${produit(c)} est prête : le produit est disponible.`, 'Consultez les conditions de retrait dans le détail de votre réservation.'], bouton: { libelle: 'Voir les conditions de retrait', url: lienResa(b, 'p-resa-', c.reference) || `${b}/#suivi` } }),
  reservation_livree: (c, b) => ({ sujet: `Commande ${c.reference} livrée`, titre: 'Votre commande est livrée',
    lignes: [`Votre commande ${c.reference}${produit(c)} est livrée. Merci de votre confiance.`], bouton: { libelle: 'Voir ma réservation', url: lienResa(b, 'p-resa-', c.reference) || `${b}/#suivi` } }),
  quantite_modifiee: (c, b) => ({ sujet: `Quantité modifiée — réservation ${c.reference}`, titre: 'La quantité de votre réservation a changé',
    lignes: [`Fleurichamps a modifié la quantité de votre réservation ${c.reference}${c.nouvelleQuantite ? ` : elle est désormais de ${Number(c.nouvelleQuantite).toLocaleString('fr-FR')} ${unite(c.unite, c.nouvelleQuantite)}` : ''}.`, 'Pour toute question, contactez Fleurichamps.'], bouton: { libelle: 'Voir ma réservation', url: lienResa(b, 'p-resa-', c.reference) || `${b}/#suivi` } }),
  invitation_avis: (c, b) => ({ sujet: `Donnez votre avis sur votre commande ${c.reference}`, titre: 'Votre avis nous intéresse',
    lignes: [`Votre commande ${c.reference} a été livrée. Pouvez-vous nous dire en moins d'une minute comment cela s'est passé ?`, 'Votre avis nous aide à améliorer la qualité des produits et du service.', 'Si vous n\'avez pas de compte, gardez votre code de suivi à portée de main : il vous sera demandé pour prouver que la commande est bien la vôtre.'],
    bouton: { libelle: 'Donner mon avis', url: RE_REF.test(String(c.reference)) ? `${b}/avis.html#r=${c.reference}` : `${b}/avis.html` } }),
  nouvelle_demande: (c, b) => ({ sujet: `Nouvelle demande ${c.reference} à examiner`, titre: 'Nouvelle demande de réservation',
    lignes: [`Une nouvelle demande ${c.reference}${produit(c)} attend votre validation.`, 'Les coordonnées du client se consultent dans l\'application, jamais par e-mail.'], bouton: { libelle: 'Examiner la demande', url: lienResa(b, 's-resa-', c.reference) || `${b}/#s-reservations` } }),
  proposition_annonce: (c, b) => ({ sujet: 'Une proposition d\'annonce attend votre validation', titre: 'Proposition d\'annonce à valider', lignes: ['Un technicien a proposé une annonce qui attend votre validation avant publication.'], bouton: { libelle: 'Ouvrir les offres', url: `${b}/#s-annonces` } }),
  ecart_prevision: (c, b) => ({ sujet: 'Prévision révisée : un lot est sur-engagé', titre: 'Écart de prévision à arbitrer', lignes: ['Une prévision révisée à la baisse laisse un lot sur-engagé : les annonces dépassent désormais la quantité commercialisable estimée. Les réservations existantes ne sont pas modifiées ; c\'est à vous d\'arbitrer.'], bouton: { libelle: 'Ouvrir les offres et stocks', url: `${b}/#s-annonces` } }),
  demande_reinitialisation: (c, b) => ({ sujet: 'Demande de réinitialisation de mot de passe', titre: 'Un utilisateur a perdu son mot de passe', lignes: [`${c.nom || 'Un utilisateur'}${c.role ? ' (' + c.role + ')' : ''} demande la réinitialisation de son mot de passe.`, 'Depuis la gestion des comptes, générez-lui un lien personnel et transmettez-le-lui.'], bouton: { libelle: 'Gérer les comptes', url: `${b}/#s-partenaires` } }),
  avis_probleme: (c, b) => ({ sujet: 'Problème signalé dans un avis', titre: 'Un problème a été signalé', lignes: [c.type === 'reservation' ? `Un client a signalé un problème à propos de la réservation ${c.reference || ''}.` : 'Un utilisateur a signalé un problème sur la plateforme.', 'Consultez l\'avis pour en lire le détail et marquer le problème comme traité.'], bouton: { libelle: 'Ouvrir les avis', url: `${b}/#s-avis` } }),
  principal_recu: (c, b) => ({ sujet: 'Vous êtes désormais superviseur principal', titre: 'Statut de superviseur principal reçu', lignes: [`${c.de || 'Le superviseur principal'} vous a transféré le statut de superviseur principal. Vous pouvez désormais inviter des superviseurs et gérer leurs comptes.`], bouton: { libelle: 'Ouvrir mon espace', url: `${b}/#superviseur` } }),
  principal_cede: (c, b) => ({ sujet: 'Statut de superviseur principal transféré', titre: 'Statut de superviseur principal transféré', lignes: [`Le statut de superviseur principal a été transféré à ${c.vers || 'un autre superviseur'}. Vous êtes désormais superviseur secondaire.`], bouton: { libelle: 'Ouvrir mon espace', url: `${b}/#superviseur` } }),
  // Messages à lien personnel : envoi direct uniquement (le lien n'est jamais stocké).
  invitation_compte: (c) => ({ sujet: `Invitation à rejoindre ${MARQUE}`, titre: 'Votre compte vous attend',
    lignes: [`Bonjour ${c.nom || ''}, ${c.par ? c.par + ' vous' : 'Fleurichamps vous'} invite à rejoindre ${MARQUE} en tant que ${c.role || 'utilisateur'}.`, `Ce lien est personnel, à usage unique et valable ${Math.round((c.validite_heures || 168) / 24)} jours. Vous y choisirez vous-même votre mot de passe : personne d'autre ne le connaîtra.`, 'Si vous n\'attendiez pas cette invitation, ignorez simplement ce message.'],
    bouton: { libelle: 'Activer mon compte', url: c.lien } }),
  reinitialisation_mdp: (c) => ({ sujet: 'Réinitialisation de votre mot de passe', titre: 'Choisissez un nouveau mot de passe',
    lignes: [`Vous (ou quelqu'un se faisant passer pour vous) avez demandé à réinitialiser le mot de passe de votre compte ${MARQUE}.`, `Ce lien est personnel, à usage unique et valable ${c.minutes || 60} minutes.`, 'Si vous n\'êtes pas à l\'origine de cette demande, ignorez ce message : votre mot de passe actuel reste valable.'],
    bouton: { libelle: 'Choisir un nouveau mot de passe', url: c.lien } }),
};
export const EVENEMENTS = Object.keys(MODELES);
const SANS_STOCKAGE = new Set(['invitation_compte', 'reinitialisation_mdp']); // jamais en boîte d'envoi

// Assemble le message (HTML en tableaux et styles en ligne : seule méthode fiable dans les messageries ; texte brut équivalent).
export function rendre(evenement, charge = {}, env = {}) {
  const f = MODELES[evenement];
  if (!f) return null;
  const m = f(charge || {}, baseUrl(env));
  const bouton = m.bouton && typeof m.bouton.url === 'string' && /^https?:\/\//.test(m.bouton.url) ? m.bouton : null;
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.sujet)}</title></head>
<body style="margin:0;padding:0;background:#f3f6f4;font-family:Arial,Helvetica,sans-serif;color:#1f2a24">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f4"><tr><td align="center" style="padding:16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:8px;overflow:hidden;border:1px solid #dfe7e2">
<tr><td style="background:${VERT};padding:16px 20px;color:#ffffff;font-size:18px;font-weight:bold">${esc(MARQUE)}<div style="font-size:12px;font-weight:normal;opacity:.9">par ${esc(SOCIETE)}</div></td></tr>
<tr><td style="padding:22px 20px 8px 20px"><h1 style="margin:0 0 12px 0;font-size:20px;line-height:1.3;color:#1f2a24">${esc(m.titre)}</h1>
${m.lignes.map((l) => `<p style="margin:0 0 12px 0;font-size:15px;line-height:1.5">${esc(l)}</p>`).join('\n')}</td></tr>
${bouton ? `<tr><td style="padding:4px 20px 22px 20px"><a href="${esc(bouton.url)}" style="display:inline-block;background:${VERT};color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:12px 20px;border-radius:6px">${esc(bouton.libelle)}</a>
<p style="margin:12px 0 0 0;font-size:12px;color:#5a665f;word-break:break-all">Si le bouton ne fonctionne pas, copiez cette adresse dans votre navigateur :<br>${esc(bouton.url)}</p></td></tr>` : ''}
<tr><td style="padding:14px 20px;background:#f3f6f4;font-size:12px;color:#5a665f;line-height:1.5">${esc(SOCIETE)} · ${esc(MARQUE)}<br>Cet e-mail est envoyé automatiquement : merci de ne pas y répondre directement.</td></tr>
</table></td></tr></table></body></html>`;
  const texte = [m.titre, '', ...m.lignes, ...(bouton ? ['', `${bouton.libelle} : ${bouton.url}`] : []), '', `${SOCIETE} · ${MARQUE}`, 'Cet e-mail est envoyé automatiquement : merci de ne pas y répondre directement.'].join('\n');
  return { sujet: uneLigne(m.sujet), html, texte };
}

// ---------- Transport (Resend) ----------
// Classement des échecs : temporaire = on réessaiera ; definitif = inutile de réessayer.
class ErreurEnvoi extends Error { constructor(msg, temporaire, statut = null) { super(msg); this.temporaire = temporaire; this.statut = statut; } }
const nettoyer = (s, env) => { let t = String(s ?? '').slice(0, 300); if (env && env.RESEND_API_KEY) t = t.split(env.RESEND_API_KEY).join('[clé]'); return t.replace(/re_[A-Za-z0-9_]{8,}/g, '[clé]'); };

// Envoie un message déjà rendu. `cleIdempotence` : stable pour une même ligne de la boîte d'envoi. `legacy` : ancien adaptateur d'essai (notifications.fournisseurs.email).
async function transmettre(env, { to, sujet, html, texte, cle, evenement }, legacy = null) {
  if (legacy) { // adaptateur injecté (essais, extension) : même contrat qu'avant
    try { await legacy({ canal: 'email', destinataire: to, evenement, telephone: null, reference: null, message: `${MARQUE} — ${sujet}\n\n${texte}` }, env); return { id: null }; }
    catch (e) { throw new ErreurEnvoi(nettoyer(e && e.message, env), true); }
  }
  const corps = { from: env.EMAIL_EXPEDITEUR, to: [to], subject: sujet, html, text: texte };
  if (expediteurOk(env.EMAIL_REPONDRE_A)) corps.reply_to = env.EMAIL_REPONDRE_A;
  let r;
  try {
    r = await fetch(API_RESEND, { method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': 'cdr-' + (await sha256(String(cle))).slice(0, 48), 'User-Agent': 'champ-de-reserve/1.0' }, body: JSON.stringify(corps), signal: AbortSignal.timeout(10000) });
  } catch (e) { throw new ErreurEnvoi('réseau : ' + nettoyer(e && e.message, env), true); }
  let d = null; try { d = await r.json(); } catch { /* corps non JSON */ }
  if (r.ok) return { id: d && typeof d.id === 'string' ? d.id.slice(0, 80) : null };
  const detail = nettoyer(`${d && (d.name || d.error) ? (d.name || d.error) + ' : ' : ''}${(d && d.message) || ''}`, env);
  // 429 (cadence ou quota), 409 (envoi déjà en cours), 5xx : temporaires. Les autres 4xx (clé, domaine non vérifié, adresse ou champ invalide) : définitifs.
  throw new ErreurEnvoi(`Resend ${r.status}${detail ? ' — ' + detail : ''}`, r.status === 429 || r.status === 409 || r.status >= 500, r.status);
}

// ---------- Boîte d'envoi ----------
export async function emettre(db, { cle, evenement, destinataire, utilisateurId = null, charge = {} }) {
  if (!MODELES[evenement] || SANS_STOCKAGE.has(evenement)) return { emis: false, raison: 'evenement_inconnu' };
  if (!adresseValide(destinataire)) return { emis: false, raison: 'adresse_invalide' };
  const r = await db.prepare('INSERT OR IGNORE INTO courriels(cle_unique,evenement,destinataire,utilisateur_id,charge) VALUES (?,?,?,?,?)')
    .bind(String(cle).slice(0, 200), evenement, destinataire.toLowerCase(), utilisateurId, JSON.stringify(charge ?? {})).run();
  return r.meta.changes === 1 ? { emis: true } : { emis: false, raison: 'deja_emis' };
}

// Traduit une notification interne en e-mails (destinataire(s) résolus en base). Ne lève jamais d'erreur : un e-mail perdu ne doit pas faire échouer une opération métier.
const POUR_CLIENT = new Set(['demande_enregistree', 'reservation_confirmee', 'reservation_rejetee', 'reservation_annulee', 'produit_disponible', 'reservation_livree', 'quantite_modifiee', 'invitation_avis']);
const POUR_SUPERVISEURS = new Set(['nouvelle_demande', 'proposition_annonce', 'ecart_prevision', 'demande_reinitialisation', 'avis_probleme', 'reservation_annulee']);
const POUR_UTILISATEUR = new Set(['principal_recu', 'principal_cede']);
export async function depuisNotification(db, destinataire, evenement, charge, cleNotif) {
  try {
    if (destinataire.startsWith('client:') && POUR_CLIENT.has(evenement)) {
      const ref = destinataire.slice(7);
      const r = await db.prepare(`SELECT c.email AS e1, u.email AS e2, u.id AS uid, a.titre, a.unite, r.quantite FROM reservations r JOIN reservation_contacts c ON c.reservation_id = r.id
        JOIN annonces a ON a.id = r.annonce_id LEFT JOIN utilisateurs u ON u.id = r.utilisateur_id WHERE r.reference = ?`).bind(ref).first();
      if (!r) return;
      const adresse = adresseValide(r.e1) ? r.e1 : adresseValide(r.e2) ? r.e2 : null;
      if (!adresse) return;
      await emettre(db, { cle: `courriel:${cleNotif}:client`, evenement, destinataire: adresse, utilisateurId: r.uid ?? null, charge: { quantite: r.quantite, ...charge, reference: ref, titre: r.titre, unite: r.unite } });
    } else if (destinataire === 'superviseur' && POUR_SUPERVISEURS.has(evenement)) {
      const l = (await db.prepare("SELECT u.id, u.email FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE r.code = 'superviseur' AND u.actif = 1 AND u.en_attente = 0 AND u.email IS NOT NULL AND u.email <> ''").all()).results;
      let enrichi = charge || {};
      if (charge && RE_REF.test(String(charge.reference))) {
        const r = await db.prepare('SELECT a.titre, a.unite, r.quantite FROM reservations r JOIN annonces a ON a.id = r.annonce_id WHERE r.reference = ?').bind(charge.reference).first();
        if (r) enrichi = { quantite: r.quantite, ...charge, titre: r.titre, unite: r.unite };
      }
      for (const s of l) await emettre(db, { cle: `courriel:${cleNotif}:sup:${s.id}`, evenement, destinataire: s.email, utilisateurId: s.id, charge: enrichi });
    } else if (destinataire.startsWith('utilisateur:') && POUR_UTILISATEUR.has(evenement)) {
      const id = Number(destinataire.slice(12));
      const u = await db.prepare('SELECT id, email FROM utilisateurs WHERE id = ? AND actif = 1 AND en_attente = 0').bind(id).first();
      if (u && adresseValide(u.email)) await emettre(db, { cle: `courriel:${cleNotif}:u:${u.id}`, evenement, destinataire: u.email, utilisateurId: u.id, charge });
    }
  } catch { /* trace perdue au pire : l'opération métier continue */ }
}

// Traitement de la boîte d'envoi (tâche planifiée + après une écriture). Chaque ligne est RÉSERVÉE avant l'envoi (UPDATE conditionnel) : deux exécutions simultanées
// ne peuvent pas envoyer deux fois le même message.
export async function traiter(db, env, { lot = 10, legacy = null } = {}) {
  const bilan = { envoyes: 0, echecs: 0, reportes: 0, non_configure: 0 };
  await db.prepare("UPDATE courriels SET statut = 'a_envoyer' WHERE statut = 'en_cours' AND traite_le < datetime('now','-15 minutes')").run(); // reprise d'une exécution interrompue (même clé d'idempotence)
  if (!legacy && !configure(env)) {
    const r = await db.prepare("UPDATE courriels SET statut = 'non_configure', traite_le = datetime('now'), derniere_erreur = 'service d''envoi non configuré' WHERE statut = 'a_envoyer'").run();
    bilan.non_configure = r.meta.changes;
    return bilan;
  }
  const rows = (await db.prepare("SELECT id, cle_unique, evenement, destinataire, charge, tentatives FROM courriels WHERE statut = 'a_envoyer' AND prochaine_tentative <= datetime('now') AND tentatives < ? ORDER BY id LIMIT ?").bind(MAX_TENTATIVES, lot).all()).results;
  for (const c of rows) {
    const pris = await db.prepare("UPDATE courriels SET statut = 'en_cours', tentatives = tentatives + 1, traite_le = datetime('now') WHERE id = ? AND statut = 'a_envoyer'").bind(c.id).run();
    if (pris.meta.changes !== 1) continue; // une autre exécution l'a prise
    const fin = (statut, erreur = null, idf = null, delaiMin = null) => db.prepare(`UPDATE courriels SET statut = ?, derniere_erreur = ?, id_fournisseur = COALESCE(?, id_fournisseur), traite_le = datetime('now')${delaiMin ? ", prochaine_tentative = datetime('now', ?)" : ''} WHERE id = ?`)
      .bind(...[statut, erreur, idf, ...(delaiMin ? [`+${delaiMin} minutes`] : []), c.id]).run();
    let charge = {}; try { charge = JSON.parse(c.charge || '{}'); } catch { /* charge illisible : modèle générique impossible → échec définitif plus bas */ }
    const msg = rendre(c.evenement, charge, env);
    if (!msg) { await fin('echec', 'modèle introuvable'); bilan.echecs++; continue; }
    try {
      const r = await transmettre(env, { to: c.destinataire, ...msg, cle: c.cle_unique, evenement: c.evenement }, legacy);
      await fin('envoye', null, r.id); bilan.envoyes++;
    } catch (e) {
      const dernier = c.tentatives + 1 >= MAX_TENTATIVES;
      if (e instanceof ErreurEnvoi && e.temporaire && !dernier) { await fin('a_envoyer', String(e.message).slice(0, 300), null, DELAIS[Math.min(c.tentatives, DELAIS.length - 1)]); bilan.reportes++; if (e.statut === 429) break; /* cadence : on laisse souffler */ }
      else { await fin('echec', String((e && e.message) || e).slice(0, 300)); bilan.echecs++; }
    }
  }
  return bilan;
}

// Envoi direct d'un message à lien personnel (invitation, réinitialisation). Renvoie toujours un verdict honnête ; ne lève jamais d'erreur.
// Une ligne de traçabilité SANS le lien est ajoutée à la boîte d'envoi.
export async function envoyerDirect(db, env, { evenement, destinataire, charge = {}, utilisateurId = null }, legacy = null) {
  if (!adresseValide(destinataire)) return { envoye: false, raison: 'sans_adresse' };
  if (!legacy && !configure(env)) return { envoye: false, raison: 'non_configure' };
  const msg = rendre(evenement, charge, env);
  if (!msg) return { envoye: false, raison: 'evenement_inconnu' };
  const cle = 'direct:' + crypto.randomUUID();
  let verdict;
  try { const r = await transmettre(env, { to: destinataire, ...msg, cle, evenement }, legacy); verdict = { envoye: true, id: r.id }; }
  catch (e) { verdict = { envoye: false, raison: 'echec', erreur: String((e && e.message) || e).slice(0, 300) }; }
  try {
    await db.prepare("INSERT INTO courriels(cle_unique,evenement,destinataire,utilisateur_id,charge,statut,tentatives,derniere_erreur,id_fournisseur,traite_le) VALUES (?,?,?,?,NULL,?,1,?,?,datetime('now'))")
      .bind(cle, evenement, destinataire.toLowerCase(), utilisateurId, verdict.envoye ? 'envoye' : 'echec', verdict.envoye ? null : verdict.erreur, verdict.id ?? null).run();
  } catch { /* traçabilité au mieux */ }
  return verdict;
}

// État affiché au superviseur : jamais la clé ni sa valeur, seulement présence/absence et compteurs.
export async function etat(db, env) {
  const cfg = configuration(env);
  const comptes = (await db.prepare('SELECT statut, COUNT(*) AS n FROM courriels GROUP BY statut').all()).results;
  const derniere = await db.prepare("SELECT derniere_erreur AS e, traite_le AS t FROM courriels WHERE statut = 'echec' ORDER BY id DESC LIMIT 1").first();
  return { configure: cfg.ok, manquants: cfg.manquants, comptes: Object.fromEntries(comptes.map((x) => [x.statut, x.n])), derniere_erreur: derniere ? { message: derniere.e, le: derniere.t } : null };
}

// Purge : on garde 180 jours de traçabilité (adresses comprises), pas davantage.
export const purger = (db) => db.prepare("DELETE FROM courriels WHERE cree_le < datetime('now','-180 days') AND statut <> 'a_envoyer'").run();
