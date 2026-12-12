// Gestion commerciale (phase 6.1) : produits, offres (prix, stocks, disponibilités), présentation de Fleurichamps.
// Principes : tout est stocké en base (aucune donnée commerciale dans le code) ; chaque modification est contrôlée côté serveur,
// tracée dans `commerce_historique` (valeurs avant/après, auteur) ; aucune modification ne touche silencieusement une réservation :
// la quantité proposée ne peut pas descendre sous les quantités réservées (CHECK en base + contrôle explicite ici), le prix payé
// au moment de la demande est conservé sur chaque réservation (`prix_unitaire`, `unite_vente`).
import { ErreurMetier } from './erreurs.js';
import { dateIso, telephone } from './validation.js';
import { alea, notifier } from './moteur.js';

// ---------- Validations (le serveur ne fait jamais confiance à l'interface ; pas de troncature silencieuse)
const texte = (v, max, nom, { requis = false, min = 1 } = {}) => {
  if (v === undefined) return undefined;
  const s = v == null ? '' : String(v).trim();
  if (s.length > max) throw new ErreurMetier(`${nom} : ${max} caractères au maximum (${s.length} saisis).`);
  if (requis && s.length < min) throw new ErreurMetier(`${nom} : ${min} caractères au minimum.`);
  return s || null;
};
const entierBorne = (v, nom, min, max, { nullable = false } = {}) => {
  if (v === undefined) return undefined;
  if (v === null || (typeof v === 'string' && v.trim() === '')) { if (nullable) return null; throw new ErreurMetier(`${nom} : valeur obligatoire.`); }
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  if (!Number.isInteger(n) || n < min || n > max) throw new ErreurMetier(`${nom} : nombre entier compris entre ${min} et ${max} attendu.`);
  return n;
};
const dateOk = (v, nom) => { if (v === undefined) return undefined; const d = dateIso(v); if (d === undefined) throw new ErreurMetier(`${nom} : date invalide (format AAAA-MM-JJ).`); return d; };
const UNITE = /^[\p{L}][\p{L} .'’-]{0,19}$/u;
const uniteVente = (v) => { const s = String(v ?? '').trim().toLowerCase(); if (!UNITE.test(s)) throw new ErreurMetier('Unité de vente invalide : lettres uniquement, 20 caractères au maximum (ex. kg, unité).'); return s; };
const abrege = (v) => (v == null ? null : String(v).slice(0, 500));
const norm = (v) => (v === undefined || v === null || v === '' ? null : v);
const histo = (db, acteur, objet, id, champ, ancien, nouveau) =>
  db.prepare('INSERT INTO commerce_historique(objet,objet_id,champ,ancienne_valeur,nouvelle_valeur,acteur_id) VALUES (?,?,?,?,?,?)').bind(objet, id, champ, abrege(ancien), abrege(nouveau), acteur);
const contrainte = (e) => /UNIQUE constraint/i.test(String(e?.message || e));
const journaliser = (db, acteur, action, objet, detail) => db.prepare('INSERT INTO journal(acteur_id,action,objet,detail) VALUES (?,?,?,?)').bind(acteur, action, objet, detail ?? null).run();

// ---------- Produits
export async function listerProduits(db) {
  return (await db.prepare(
    `SELECT p.id, p.nom, p.espece, p.description, p.unite, p.actif, f.code AS filiere,
       (SELECT COUNT(*) FROM annonces a WHERE a.produit_id = p.id AND a.statut IN ('proposee','publiee','suspendue')) AS nb_offres,
       (SELECT COUNT(*) FROM annonces a WHERE a.produit_id = p.id AND a.statut = 'publiee') AS nb_publiees,
       (SELECT COALESCE(SUM(a.qte_bloquee + a.qte_confirmee), 0) FROM annonces a WHERE a.produit_id = p.id AND a.statut <> 'close') AS qte_reservee
     FROM produits p JOIN filieres f ON f.id = p.filiere_id ORDER BY p.actif DESC, p.nom COLLATE NOCASE`).all()).results;
}
async function nomLibre(db, filiereId, nom, sauf = 0) {
  if (await db.prepare('SELECT id FROM produits WHERE filiere_id = ? AND lower(nom) = lower(?) AND id <> ?').bind(filiereId, nom, sauf).first()) throw new ErreurMetier('Un produit portant ce nom existe déjà dans cette filière.', 409);
}
export async function creerProduit(db, user, b) {
  const nom = texte(b.nom, 80, 'Nom du produit', { requis: true, min: 2 }), unite = uniteVente(b.unite);
  const espece = texte(b.espece, 80, 'Espèce') ?? null, description = texte(b.description, 600, 'Description') ?? null;
  const f = await db.prepare('SELECT id, active FROM filieres WHERE code = ?').bind(texte(b.filiere, 40, 'Filière') || 'pisciculture').first();
  if (!f || !f.active) throw new ErreurMetier("Cette filière n'est pas ouverte à la réservation.", 409);
  await nomLibre(db, f.id, nom);
  let r;
  try {
    r = await db.batch([
      db.prepare('INSERT INTO produits(filiere_id,nom,unite,espece,description) VALUES (?,?,?,?,?)').bind(f.id, nom, unite, espece, description),
      db.prepare("INSERT INTO commerce_historique(objet,objet_id,champ,nouvelle_valeur,acteur_id) SELECT 'produit', id, 'creation', ?, ? FROM produits WHERE filiere_id = ? AND nom = ?").bind(`${nom} (${unite})`, user.id, f.id, nom),
    ]);
  } catch (e) { if (contrainte(e)) throw new ErreurMetier('Un produit portant ce nom existe déjà dans cette filière.', 409); throw e; }
  await journaliser(db, user.id, 'produit_cree', `produit:${r[0].meta.last_row_id}`, nom);
  return { id: r[0].meta.last_row_id };
}
export async function modifierProduit(db, user, id, b) {
  const p = await db.prepare('SELECT id, filiere_id, nom, espece, description, unite FROM produits WHERE id = ?').bind(id).first();
  if (!p) throw new ErreurMetier('Produit introuvable.', 404);
  const nv = { nom: texte(b.nom, 80, 'Nom du produit', { requis: true, min: 2 }), espece: texte(b.espece, 80, 'Espèce'), description: texte(b.description, 600, 'Description'), unite: b.unite === undefined ? undefined : uniteVente(b.unite) };
  const diff = Object.keys(nv).filter((k) => nv[k] !== undefined && norm(nv[k]) !== norm(p[k]));
  if (!diff.length) return { ok: true, modifications: [] };
  if (diff.includes('nom')) await nomLibre(db, p.filiere_id, nv.nom, id);
  try {
    await db.batch([db.prepare(`UPDATE produits SET ${diff.map((k) => k + ' = ?').join(', ')} WHERE id = ?`).bind(...diff.map((k) => nv[k]), id),
      ...diff.map((k) => histo(db, user.id, 'produit', id, k, p[k], nv[k]))]);
  } catch (e) { if (contrainte(e)) throw new ErreurMetier('Un produit portant ce nom existe déjà dans cette filière.', 409); throw e; }
  await journaliser(db, user.id, 'produit_modifie', `produit:${id}`, diff.join(', '));
  // L'unité ne s'applique qu'aux NOUVELLES offres : les offres existantes (et leurs réservations) gardent l'unité dans laquelle elles ont été vendues.
  return { ok: true, modifications: diff, unite_nouvelles_offres_seulement: diff.includes('unite') };
}
// Désactivation : le produit disparaît du catalogue public (vue) et ses offres publiées sont SUSPENDUES (plus de nouvelles réservations).
// Les réservations existantes (en attente, confirmées) ne sont ni annulées ni modifiées. La réactivation ne republie rien automatiquement.
export async function basculerProduit(db, user, id, actif) {
  const p = await db.prepare('SELECT id, nom, actif FROM produits WHERE id = ?').bind(id).first();
  if (!p) throw new ErreurMetier('Produit introuvable.', 404);
  const cible = actif ? 1 : 0;
  if (p.actif === cible) return { ok: true, offres_suspendues: 0, inchange: true };
  const lot = [db.prepare('UPDATE produits SET actif = ? WHERE id = ?').bind(cible, id)];
  if (!cible) lot.push(db.prepare("UPDATE annonces SET statut = 'suspendue' WHERE produit_id = ? AND statut = 'publiee'").bind(id));
  lot.push(histo(db, user.id, 'produit', id, 'actif', String(p.actif), String(cible)));
  const r = await db.batch(lot);
  const n = cible ? 0 : r[1].meta.changes;
  await journaliser(db, user.id, cible ? 'produit_reactive' : 'produit_desactive', `produit:${id}`, cible ? p.nom : `${p.nom} (${n} offre(s) suspendue(s))`);
  return { ok: true, offres_suspendues: n };
}

// ---------- Offres (annonces) : prix, stocks, disponibilités
const CHAMPS_OFFRE = {
  titre: (v) => texte(v, 120, 'Titre', { requis: true, min: 3 }), espece: (v) => texte(v, 80, 'Espèce'), description: (v) => texte(v, 600, 'Description'),
  info_tarifaire: (v) => texte(v, 300, 'Information tarifaire'), conditions_retrait: (v) => texte(v, 500, 'Conditions de retrait ou de livraison'),
  prix: (v) => entierBorne(v, 'Prix', 0, 100_000_000, { nullable: true }), qte_annoncee: (v) => entierBorne(v, 'Quantité proposée à la réservation', 0, 10_000_000),
  qte_reelle: (v) => entierBorne(v, 'Quantité réellement disponible', 0, 10_000_000, { nullable: true }),
  date_dispo_prevue: (v) => dateOk(v, 'Début de disponibilité'), date_dispo_fin: (v) => dateOk(v, 'Fin de disponibilité'),
};
const verifierPeriode = (debut, fin) => { if (debut && fin && fin < debut) throw new ErreurMetier('La fin de disponibilité ne peut pas précéder le début.'); };
const engageLot = async (db, lotId, sauf = 0) => (await db.prepare(
  "SELECT COALESCE(SUM(CASE WHEN statut = 'close' THEN qte_bloquee + qte_confirmee ELSE qte_annoncee END), 0) AS n FROM annonces WHERE lot_id = ? AND id <> ?").bind(lotId, sauf).first()).n;
const annoncable = async (db, lotId) => ((await db.prepare('SELECT qte_annoncable FROM previsions WHERE lot_id = ? ORDER BY id DESC LIMIT 1').bind(lotId).first()) || { qte_annoncable: 0 }).qte_annoncable;

export async function creerOffre(db, user, b) {
  const p = await db.prepare('SELECT p.id, p.nom, p.actif, f.active FROM produits p JOIN filieres f ON f.id = p.filiere_id WHERE p.id = ?').bind(entierBorne(b.produit_id, 'Produit', 1, 1e9)).first();
  if (!p) throw new ErreurMetier('Produit introuvable.', 404);
  if (!p.actif) throw new ErreurMetier('Ce produit est désactivé : réactivez-le avant de créer une offre.', 409);
  if (!p.active) throw new ErreurMetier("Cette filière n'est pas ouverte à la réservation.", 409);
  const titre = CHAMPS_OFFRE.titre(b.titre), est = entierBorne(b.qte_estimee, 'Quantité estimée de la production', 0, 10_000_000);
  const marge = entierBorne(b.marge_securite ?? 0, 'Marge de sécurité', 0, 10_000_000), q = CHAMPS_OFFRE.qte_annoncee(b.qte_annoncee);
  const reste = Math.max(0, est - marge);
  if (!(q >= 1) || q > reste) throw new ErreurMetier(`La quantité proposée doit être comprise entre 1 et ${reste} (quantité estimée ${est} − marge de sécurité ${marge}).`);
  const v = Object.fromEntries(['espece', 'description', 'info_tarifaire', 'conditions_retrait', 'prix', 'qte_reelle', 'date_dispo_prevue', 'date_dispo_fin'].map((k) => [k, CHAMPS_OFFRE[k](b[k])]));
  verifierPeriode(v.date_dispo_prevue, v.date_dispo_fin);
  const reference = texte(b.reference_lot, 40, 'Référence du lot', { requis: false }) || `LOT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${alea(4)}`;
  const statut = b.publier ? 'publiee' : 'proposee';
  let r;
  try {
    r = await db.batch([
      db.prepare('INSERT INTO lots(filiere_id,produit_id,reference,description) SELECT filiere_id, id, ?, NULL FROM produits WHERE id = ?').bind(reference, p.id),
      db.prepare('INSERT INTO previsions(lot_id,qte_estimee,marge_securite,qte_annoncable,date_dispo_prevue,auteur_id) SELECT id,?,?,?,?,? FROM lots WHERE reference = ?').bind(est, marge, reste, v.date_dispo_prevue ?? null, user.id, reference),
      db.prepare(`INSERT INTO annonces(filiere_id,produit_id,lot_id,titre,description,unite,prix,date_dispo_prevue,date_dispo_fin,info_tarifaire,conditions_retrait,espece,qte_reelle,qte_annoncee,statut,auteur_id)
        SELECT l.filiere_id, l.produit_id, l.id, ?,?, p.unite, ?,?,?,?,?,?,?,?,?,? FROM lots l JOIN produits p ON p.id = l.produit_id WHERE l.reference = ?`)
        .bind(titre, v.description ?? null, v.prix ?? null, v.date_dispo_prevue ?? null, v.date_dispo_fin ?? null, v.info_tarifaire ?? null, v.conditions_retrait ?? null, v.espece ?? null, v.qte_reelle ?? null, q, statut, user.id, reference),
      db.prepare("INSERT INTO commerce_historique(objet,objet_id,champ,nouvelle_valeur,acteur_id) SELECT 'offre', a.id, 'creation', ?, ? FROM annonces a JOIN lots l ON l.id = a.lot_id WHERE l.reference = ?").bind(`${titre} · ${q} ${statut}`, user.id, reference),
    ]);
  } catch (e) {
    if (/STOCK_LOT/.test(String(e?.message))) throw new ErreurMetier('Les annonces de ce lot dépasseraient la quantité commercialisable estimée.', 409);
    if (contrainte(e)) throw new ErreurMetier('Cette référence de lot existe déjà.', 409);
    throw e;
  }
  const id = r[2].meta.last_row_id;
  await journaliser(db, user.id, 'offre_creee', `annonce:${id}`, `${titre} · ${q} · ${statut}`);
  if (statut === 'proposee') await notifier(db, 'superviseur', 'proposition_annonce', { annonce: id });
  return { id, lot: reference, statut };
}

export async function modifierOffre(db, user, id, b) {
  const a = await db.prepare('SELECT * FROM annonces WHERE id = ?').bind(id).first();
  if (!a) throw new ErreurMetier('Offre introuvable.', 404);
  if (a.statut === 'close') throw new ErreurMetier('Une offre clôturée ne peut plus être modifiée.', 409);
  const nv = {};
  for (const [k, f] of Object.entries(CHAMPS_OFFRE)) { const x = f(b[k]); if (x !== undefined) nv[k] = x; }
  const diff = Object.keys(nv).filter((k) => norm(nv[k]) !== norm(a[k]));
  if (!diff.length) return { ok: true, modifications: [] };
  verifierPeriode('date_dispo_prevue' in nv ? nv.date_dispo_prevue : a.date_dispo_prevue, 'date_dispo_fin' in nv ? nv.date_dispo_fin : a.date_dispo_fin);
  const reservee = a.qte_bloquee + a.qte_confirmee;
  if (diff.includes('qte_annoncee')) {
    // Une réservation (en attente ou confirmée) n'est jamais réduite, annulée ni invalidée par un changement de stock.
    if (nv.qte_annoncee < reservee) throw new ErreurMetier(`La quantité proposée ne peut pas être inférieure aux quantités déjà réservées : ${a.qte_bloquee} en attente + ${a.qte_confirmee} confirmées = ${reservee}. Traitez d'abord ces réservations (rejet, annulation, correction).`, 409);
    if (nv.qte_annoncee > a.qte_annoncee) {
      const max = (await annoncable(db, a.lot_id)) - (await engageLot(db, a.lot_id, id));
      if (nv.qte_annoncee > max) throw new ErreurMetier(`Maximum possible pour cette offre : ${Math.max(0, max)} (quantité commercialisable du lot, moins les autres offres). Actualisez d'abord la prévision du lot si la production a augmenté.`, 409);
    }
  }
  try {
    await db.batch([
      db.prepare(`UPDATE annonces SET ${diff.map((k) => k + ' = ?').join(', ')} WHERE id = ? AND statut <> 'close'`).bind(...diff.map((k) => nv[k]), id),
      ...diff.map((k) => db.prepare("INSERT INTO commerce_historique(objet,objet_id,champ,ancienne_valeur,nouvelle_valeur,acteur_id) SELECT 'offre',?,?,?,?,? WHERE EXISTS (SELECT 1 FROM annonces WHERE id = ? AND statut <> 'close')")
        .bind(id, k, abrege(a[k]), abrege(nv[k]), user.id, id)),
    ]);
  } catch (e) {
    if (/STOCK_LOT/.test(String(e?.message))) throw new ErreurMetier('Les offres de ce lot dépasseraient la quantité commercialisable estimée.', 409);
    if (/CHECK constraint/i.test(String(e?.message))) throw new ErreurMetier('Des réservations viennent d\'être enregistrées : la quantité proposée ne peut pas être inférieure aux quantités réservées.', 409);
    throw e;
  }
  await journaliser(db, user.id, 'offre_modifiee', `annonce:${id}`, diff.join(', '));
  return { ok: true, modifications: diff, reservations_conservees: reservee };
}

// Prévision de production du lot de l'offre (quantité commercialisable = estimée − marge). Une baisse n'annule rien : elle déclenche une alerte d'écart.
export async function majPrevision(db, user, offreId, b) {
  const a = await db.prepare('SELECT id, lot_id FROM annonces WHERE id = ?').bind(offreId).first();
  if (!a) throw new ErreurMetier('Offre introuvable.', 404);
  const est = entierBorne(b.qte_estimee, 'Quantité estimée', 0, 10_000_000), marge = entierBorne(b.marge_securite ?? 0, 'Marge de sécurité', 0, 10_000_000);
  const date = dateOk(b.date_dispo_prevue, 'Date de disponibilité');
  const reste = Math.max(0, est - marge);
  const r = await db.batch([
    db.prepare('INSERT INTO previsions(lot_id,qte_estimee,marge_securite,qte_annoncable,date_dispo_prevue,auteur_id) VALUES (?,?,?,?,?,?)').bind(a.lot_id, est, marge, reste, date ?? null, user.id),
    histo(db, user.id, 'offre', offreId, 'prevision', null, `estimée ${est}, marge ${marge}, annonçable ${reste}`),
  ]);
  await journaliser(db, user.id, 'prevision', `lot:${a.lot_id}`, `estimée ${est}, marge ${marge}`);
  const engage = await engageLot(db, a.lot_id), ecart = engage > reste;
  if (ecart) await notifier(db, 'superviseur', 'ecart_prevision', { lot: a.lot_id, annoncable: reste, engage, prevision: r[0].meta.last_row_id });
  return { id: r[0].meta.last_row_id, qte_annoncable: reste, qte_engagee: engage, alerte_ecart: ecart };
}

// Traçage des modifications faites par l'ancienne route PATCH (même historique pour tous les chemins de modification).
export async function tracerModificationsOffre(db, user, avant, apres) {
  try {
    const stmts = Object.keys(CHAMPS_OFFRE).filter((k) => norm(avant[k]) !== norm(apres[k])).map((k) => histo(db, user.id, 'offre', avant.id, k, avant[k], apres[k]));
    if (stmts.length) await db.batch(stmts);
  } catch { /* la trace est écrite au mieux : elle ne doit jamais faire échouer la modification */ }
}

// ---------- Présentation de Fleurichamps et informations publiques
export const CLES_PRESENTATION = { presentation: 1500, description_exploitation: 2000, infos_commerciales: 1500, contact_telephone: 'tel', contact_email: 'email',
  contact_adresse: 200, contact_horaires: 200, conditions_retrait_defaut: 500, info_livraison: 500, autres_infos: 1500 };
export const lirePresentation = async (db) => {
  const m = Object.fromEntries((await db.prepare('SELECT cle, valeur FROM parametres').all()).results.map((x) => [x.cle, x.valeur]));
  return Object.fromEntries(Object.keys(CLES_PRESENTATION).map((k) => [k, m[k] || null]));
};
export async function ecrirePresentation(db, user, b) {
  const actuel = await lirePresentation(db), instr = [], changes = [];
  for (const [k, regle] of Object.entries(CLES_PRESENTATION)) {
    if (b[k] === undefined) continue;
    let v = typeof regle === 'number' ? texte(b[k], regle, k) : texte(b[k], 200, k);
    if (v && regle === 'tel') { v = telephone(v); if (!v) throw new ErreurMetier('Numéro de contact invalide (10 chiffres, ou avec l\'indicatif du pays).'); }
    if (v && regle === 'email' && !/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(v)) throw new ErreurMetier('Adresse e-mail invalide.');
    if (norm(v) === norm(actuel[k])) continue;
    instr.push(v ? db.prepare('INSERT INTO parametres(cle,valeur) VALUES (?,?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur').bind(k, v) : db.prepare('DELETE FROM parametres WHERE cle = ?').bind(k));
    instr.push(histo(db, user.id, 'presentation', null, k, actuel[k], v));
    changes.push(k);
  }
  if (!changes.length) return { ok: true, modifications: [] };
  await db.batch(instr);
  await journaliser(db, user.id, 'presentation_modifiee', 'parametres', changes.join(', '));
  return { ok: true, modifications: changes };
}

export async function historique(db, { objet, id }) {
  const o = ['produit', 'offre', 'presentation'].includes(objet) ? objet : null, i = Number.isInteger(Number(id)) && id !== null && id !== '' ? Number(id) : null;
  return (await db.prepare(
    `SELECT h.id, h.objet, h.objet_id, h.champ, h.ancienne_valeur, h.nouvelle_valeur, h.cree_le, u.nom AS acteur FROM commerce_historique h LEFT JOIN utilisateurs u ON u.id = h.acteur_id
     WHERE (? IS NULL OR h.objet = ?) AND (? IS NULL OR h.objet_id = ?) ORDER BY h.id DESC LIMIT 200`).bind(o, o, i, i).all()).results;
}

// ---------- Données d'essai (npm run test:reel) : suppression limitée aux lots « ESSAI-… », refusée hors environnement de test
export async function nettoyerDonneesEssai(db, env) {
  const lots = "SELECT id FROM lots WHERE reference LIKE 'ESSAI-%'", resas = `SELECT id FROM reservations WHERE lot_id IN (${lots})`;
  const cles = (await db.prepare(`SELECT cle_grand, cle_mini FROM annonce_photos WHERE annonce_id IN (SELECT id FROM annonces WHERE lot_id IN (${lots}))`).all()).results;
  const refs = (await db.prepare(`SELECT reference FROM reservations WHERE lot_id IN (${lots})`).all()).results.map((x) => x.reference);
  const n = (await db.prepare(`SELECT (SELECT COUNT(*) FROM lots WHERE reference LIKE 'ESSAI-%') AS lots, (SELECT COUNT(*) FROM reservations WHERE lot_id IN (${lots})) AS reservations`).first());
  const instr = [
    ...refs.map((r) => db.prepare('DELETE FROM notifications WHERE destinataire = ? OR instr(COALESCE(cle_unique, \'\'), ?) > 0').bind('client:' + r, r)),
    // Notifications du superviseur qui désignent une annonce ou un lot d'essai (proposition, écart de prévision) : sinon elles pointeraient vers des objets supprimés.
    db.prepare(`DELETE FROM notifications WHERE CASE WHEN json_valid(charge) THEN json_extract(charge, '$.annonce') END IN (SELECT id FROM annonces WHERE lot_id IN (${lots})) OR CASE WHEN json_valid(charge) THEN json_extract(charge, '$.lot') END IN (${lots})`),
    db.prepare(`DELETE FROM reservation_contacts WHERE reservation_id IN (${resas})`), db.prepare(`DELETE FROM corrections WHERE reservation_id IN (${resas})`),
    db.prepare(`DELETE FROM statuts_historique WHERE reservation_id IN (${resas})`), db.prepare(`DELETE FROM reservations WHERE lot_id IN (${lots})`),
    db.prepare(`DELETE FROM annonce_photos WHERE annonce_id IN (SELECT id FROM annonces WHERE lot_id IN (${lots}))`),
    db.prepare(`DELETE FROM commerce_historique WHERE objet = 'offre' AND objet_id IN (SELECT id FROM annonces WHERE lot_id IN (${lots}))`),
    db.prepare(`DELETE FROM annonces WHERE lot_id IN (${lots})`), db.prepare(`DELETE FROM previsions WHERE lot_id IN (${lots})`), db.prepare("DELETE FROM lots WHERE reference LIKE 'ESSAI-%'"),
  ];
  await db.batch(instr);
  let r2 = 0;
  if (env.PHOTOS) for (const c of cles) for (const k of [c.cle_grand, c.cle_mini].filter(Boolean)) { try { await env.PHOTOS.delete(k); r2++; } catch { /* la tâche planifiée supprime les orphelins */ } }
  return { lots: n.lots, reservations: n.reservations, objets_r2: r2 };
}
