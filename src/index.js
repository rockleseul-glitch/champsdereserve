import { hacher, verifier, creerSession, cookieSession, utilisateurCourant, jetonDepuisRequete, sha256 } from './auth.js';
import { peut } from './permissions.js';
import * as M from './moteur.js';
import { telephone, dateIso, urlPhoto } from './validation.js';
import { ErreurMetier } from './erreurs.js';
import * as L from './limites.js';
import * as Ph from './photos.js';
import * as N from './notifications.js';
import * as C from './commerce.js';
import * as CP from './comptes.js';
import * as MP from './motdepasse.js';
import * as G from './geo.js';
import * as Courriel from './courriel.js';
import * as F from './fournisseurs.js';
import * as A from './avis.js';
import { pilotage } from './pilotage.js';

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } });
const journaliser = (db, acteur, action, objet, detail) =>
  db.prepare('INSERT INTO journal(acteur_id,action,objet,detail) VALUES (?,?,?,?)').bind(acteur, action, objet ?? null, detail ?? null).run();
const txt = (v, max) => (v == null ? '' : String(v).trim().slice(0, max));
const entier = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isInteger(Number(v)) ? Number(v) : NaN;
const contrainte = (e) => /CHECK constraint|UNIQUE constraint/i.test(String(e?.message || e));
const stockLot = (e) => /STOCK_LOT/.test(String(e?.message || e));
const MSG_STOCK_LOT = 'Les annonces de ce lot dépasseraient la quantité commercialisable estimée (une même production ne peut pas être vendue deux fois).';
// Quantité déjà engagée par les annonces d'un lot (une annonce clôturée ne retient que ses réservations).
const engage = async (db, lotId, sauf = 0) => (await db.prepare(
  "SELECT COALESCE(SUM(CASE WHEN statut = 'close' THEN qte_bloquee + qte_confirmee ELSE qte_annoncee END), 0) AS n FROM annonces WHERE lot_id = ? AND id <> ?").bind(lotId, sauf).first()).n;
const PARAMS_OK = ['contact_telephone', 'conditions_retrait_defaut', 'delai_traitement_heures', 'seuil_presque_reserve_pct', 'limite_reservations_ip_heure', 'notif_canal_externe'];
const params = async (db) => Object.fromEntries((await db.prepare('SELECT cle, valeur FROM parametres').all()).results.map((x) => [x.cle, x.valeur]));

const routes = [];
// perm : null = public ; 'optionnel' = utilisateur facultatif ; 'connecte' = toute session ; sinon une permission.
const route = (m, re, perm, h, opts = {}) => routes.push({ m, re: new RegExp('^' + re + '$'), perm, h, brut: !!opts.brut });

// `environnement` : « production », « preproduction » ou « test » (variable ENVIRONNEMENT de wrangler.toml). Les scripts d'essai l'exigent : voir test-reel.mjs.
const ENVIRONNEMENTS_ESSAI = ['test', 'preproduction'];
route('GET', '/api/sante', null, async ({ env }) => json({ ok: true, environnement: env.ENVIRONNEMENT || 'inconnu' }));
// Réglages publics (contact officiel, conditions de retrait par défaut). Rien n'est inventé : vide tant que Fleurichamps ne l'a pas renseigné.
route('GET', '/api/config', null, async ({ db }) => {
  const p = await params(db), seuil = Number(p.seuil_presque_reserve_pct);
  const pres = Object.fromEntries(Object.keys(C.CLES_PRESENTATION).map((k) => [k, p[k] || null])); // présentation, contacts, retrait, livraison… saisis par Fleurichamps
  return json({ ...pres, seuil_presque_reserve_pct: seuil > 0 && seuil < 100 ? seuil : 15, indicatif: '+225' });
});
route('GET', '/api/annonces', null, async ({ db }) => json(await Ph.attacher(db, (await db.prepare('SELECT * FROM v_annonces_publiques ORDER BY date_dispo_prevue').all()).results)));
route('GET', '/api/annonces/(\\d+)', null, async ({ db, m }) => {
  const a = await db.prepare('SELECT * FROM v_annonces_publiques WHERE id = ?').bind(m[1]).first();
  return a ? json((await Ph.attacher(db, [a]))[0]) : json({ erreur: 'Annonce introuvable.' }, 404);
});
// Image d'une annonce (stockée dans R2). Publique si l'annonce est publiée.
route('GET', '/api/photos/(\\d+)/(mini|grand)', 'optionnel', async ({ db, env, req, user, m }) => Ph.servir(db, env, req, Number(m[1]), m[2], user));

// ---------- Réservations publiques et suivi ----------
const MSG_IP_RESA = 'Trop de demandes depuis votre connexion. Réessayez plus tard ou contactez Fleurichamps.';
const echec = (db, type) => db.prepare('INSERT INTO limites(portee,cle) VALUES (?,?)').bind('echec', type).run().catch(() => {}); // surveillance : compteurs lus par le diagnostic
route('POST', '/api/reservations', 'optionnel', async ({ db, user, body, ip }) => {
  const c = { nom: txt(body.nom, 100), telephone: telephone(body.telephone), structure: txt(body.structure, 120), promoteur: txt(body.promoteur, 120), localite: txt(body.localite, 120), commentaire: txt(body.commentaire, 500), email: txt(body.email, 254).toLowerCase() };
  if (c.email && !Courriel.adresseValide(c.email)) throw new ErreurMetier('Adresse e-mail invalide (laissez le champ vide si vous n\'en avez pas).');
  let uid = null;
  if (user && peut(user, 'reservation.creer')) {
    uid = user.id;
    const p = (await db.prepare('SELECT * FROM partenaires WHERE utilisateur_id = ?').bind(user.id).first()) || {};
    c.nom ||= user.nom; c.telephone ||= telephone(p.telephone); c.structure ||= p.structure || ''; c.promoteur ||= p.promoteur || ''; c.localite ||= p.localite || '';
  }
  if (c.nom.length < 2 || !c.telephone) throw new ErreurMetier('Le nom et un numéro de téléphone valide sont obligatoires (10 chiffres, ou avec l\'indicatif du pays).');
  if (ip) { // limite par connexion (réglable) : protège le stock contre un blocage en masse ; ignorée hors Cloudflare
    const max = Number((await params(db)).limite_reservations_ip_heure) || 15;
    try { await L.reserver(db, 'resa-ip', ip, max, 60, MSG_IP_RESA); } catch (e) { if (e instanceof ErreurMetier) await echec(db, 'limite_ip'); throw e; } // contrôle + enregistrement en UNE instruction (atomique)
  }
  try { return json(await M.creerReservation(db, { annonceId: entier(body.annonce_id), quantite: entier(body.quantite), contact: c, utilisateurId: uid }), 201); }
  catch (e) { if (e instanceof ErreurMetier) await echec(db, e.status === 429 ? 'limite_telephone' : e.status === 409 ? 'stock_ou_annonce' : e.status >= 500 ? 'indisponible' : 'invalide'); throw e; }
});
route('POST', '/api/suivi', null, async ({ db, body, ip }) => json(await M.suivre(db, body.reference, body.code, ip)));

// ---------- Authentification ----------
route('POST', '/api/auth/inscription', null, async ({ db, body: b, ip }) => {
  const administration = await db.prepare("SELECT 1 AS ok FROM utilisateurs WHERE role_id = (SELECT id FROM roles WHERE code = 'superviseur') LIMIT 1").first();
  if (!administration) throw new ErreurMetier("L'administration de Champ de Réserve n'est pas encore initialisée. Le premier compte doit être créé depuis la page d'initialisation du superviseur.", 403);
  if (ip) await L.reserver(db, 'inscription-ip', ip, 10, 60, 'Trop d\'inscriptions depuis votre connexion. Réessayez plus tard.');
  const identifiant = txt(b.identifiant, 120);
  if (txt(b.nom, 100).length < 2 || identifiant.length < 5 || String(b.motDePasse || '').length < 10)
    throw new ErreurMetier('Nom, identifiant (e-mail ou téléphone) et mot de passe de 10 caractères minimum sont requis.');
  if (String(b.telephone || '').trim() && !telephone(b.telephone)) throw new ErreurMetier('Numéro de téléphone invalide (10 chiffres, ou avec l\'indicatif du pays).');
  const email = txt(b.email, 254).toLowerCase();
  if (email && !Courriel.adresseValide(email)) throw new ErreurMetier('Adresse e-mail invalide.');
  const emailFinal = email || (Courriel.adresseValide(identifiant.toLowerCase()) ? identifiant.toLowerCase() : null); // un identifiant qui est une adresse e-mail sert aussi pour les notifications
  const { hash, sel } = await hacher(b.motDePasse);
  try {
    // UN lot atomique : compte, fiche partenaire et journal existent ensemble ou pas du tout (plus de compte sans fiche en cas d'échec au milieu).
    await db.batch([
      db.prepare("INSERT INTO utilisateurs(identifiant,email,nom,role_id,mdp_hash,mdp_sel) VALUES (?,?,?,(SELECT id FROM roles WHERE code='partenaire'),?,?)").bind(identifiant, emailFinal, txt(b.nom, 100), hash, sel),
      db.prepare('INSERT INTO partenaires(utilisateur_id,structure,promoteur,telephone,localite) SELECT id,?,?,?,? FROM utilisateurs WHERE identifiant = ?').bind(txt(b.structure, 120) || null, txt(b.promoteur, 120) || null, telephone(b.telephone) || null, txt(b.localite, 120) || null, identifiant),
      db.prepare("INSERT INTO journal(acteur_id,action,objet) SELECT id,'inscription_partenaire','utilisateur:' || id FROM utilisateurs WHERE identifiant = ?").bind(identifiant),
    ]);
    return json({ ok: true }, 201);
  } catch (e) { if (contrainte(e)) throw new ErreurMetier('Cet identifiant est déjà utilisé.', 409); throw e; }
});
// Initialisation du premier superviseur principal depuis le site.
// Le secret INITIALISATION_SUPERVISEUR doit être défini dans les Secrets du Worker Cloudflare (jamais dans GitHub).
// Le compte est créé actif et principal en une seule instruction conditionnelle ; l'index unique D1 protège aussi contre deux demandes simultanées.
route('GET', '/api/auth/initialisation-superviseur', null, async ({ db, env }) => {
  const n = await db.prepare("SELECT COUNT(*) AS n FROM utilisateurs WHERE role_id = (SELECT id FROM roles WHERE code = 'superviseur')").first();
  const configure = !!env.INITIALISATION_SUPERVISEUR && String(env.INITIALISATION_SUPERVISEUR).length >= 32;
  return json({ disponible: n.n === 0 && configure, configure, adminInitialisee: n.n > 0 });
});
route('POST', '/api/auth/initialisation-superviseur', null, async ({ db, env, body: b, ip }) => {
  const cle = txt(b.identifiant, 120);
  if (ip) await L.reserver(db, 'initialisation-superviseur-ip', ip, 5, 15, 'Trop de tentatives. Réessayez dans 15 minutes.');
  else await L.reserverTentative(db, 'initialisation-superviseur:' + cle, 5, 'Trop de tentatives. Réessayez dans 15 minutes.');
  const secretAttendu = String(env.INITIALISATION_SUPERVISEUR || '');
  const secretFourni = String(b.cleInitialisation || '');
  const egalSecret = (a, c) => {
    let d = a.length ^ c.length;
    for (let i = 0; i < Math.max(a.length, c.length); i++) d |= (a.charCodeAt(i) || 0) ^ (c.charCodeAt(i) || 0);
    return d === 0;
  };
  if (secretAttendu.length < 32 || !egalSecret(secretAttendu, secretFourni)) throw new ErreurMetier('Code d’initialisation incorrect ou procédure non configurée.', 403);
  const nom = txt(b.nom, 100), identifiant = cle, mdp = String(b.motDePasse || '');
  const email = txt(b.email, 254).toLowerCase(), tel = String(b.telephone || '').trim() ? telephone(b.telephone) : '';
  if (nom.length < 2 || identifiant.length < 5 || /\s/.test(identifiant)) throw new ErreurMetier('Nom et identifiant valide (5 caractères minimum, sans espace) requis.');
  if (mdp.length < 10 || mdp.length > 200 || mdp.toLowerCase() === identifiant.toLowerCase()) throw new ErreurMetier('Choisissez un mot de passe de 10 à 200 caractères, différent de votre identifiant.');
  if (email && !Courriel.adresseValide(email)) throw new ErreurMetier('Adresse e-mail invalide.');
  if (String(b.telephone || '').trim() && !tel) throw new ErreurMetier('Numéro de téléphone invalide.');
  const { hash, sel } = await hacher(mdp);
  try {
    const r = await db.batch([
      db.prepare(`INSERT INTO utilisateurs(identifiant,email,telephone,nom,role_id,mdp_hash,mdp_sel,actif,en_attente,principal,active_le)
        SELECT ?,?,?,?,?,?,?,1,0,1,datetime('now')
        WHERE NOT EXISTS (SELECT 1 FROM utilisateurs WHERE role_id = (SELECT id FROM roles WHERE code = 'superviseur'))`)
        .bind(identifiant, email || (Courriel.adresseValide(identifiant.toLowerCase()) ? identifiant.toLowerCase() : null), tel || null, nom,
          (await db.prepare("SELECT id FROM roles WHERE code = 'superviseur'").first())?.id, hash, sel),
      db.prepare("INSERT INTO journal(acteur_id,action,objet,detail) SELECT id,'initialisation_superviseur','utilisateur:' || id,'premier superviseur principal initialisé depuis le site' FROM utilisateurs WHERE identifiant = ? AND principal = 1").bind(identifiant),
    ]);
    if (r[0].meta.changes !== 1) throw new ErreurMetier('Un superviseur existe déjà. La première initialisation est définitivement fermée.', 409);
    const id = r[0].meta.last_row_id;
    const jeton = await creerSession(db, id);
    return json({ ok: true, nom, role: 'superviseur' }, 201, { 'Set-Cookie': cookieSession(jeton) });
  } catch (e) {
    if (e instanceof ErreurMetier) throw e;
    if (contrainte(e)) throw new ErreurMetier('Cet identifiant est déjà utilisé ou un superviseur existe déjà.', 409);
    throw e;
  }
});

// Sans IP connue : 5 échecs / 15 min par identifiant (historique). Avec IP : le blocage vise l'IP fautive (5 échecs par couple IP+identifiant,
// 20 par IP) ; un tiers ne peut plus verrouiller le compte d'autrui depuis une autre connexion. Plafond de 30 échecs / 15 min par identifiant.
// Phase 6.1 : les créneaux sont RÉSERVÉS AVANT la vérification du mot de passe (une instruction atomique chacun) et rendus si la connexion réussit :
// des requêtes simultanées ne peuvent plus dépasser le nombre d'essais autorisé.
route('POST', '/api/auth/connexion', null, async ({ db, body: b, ip }) => {
  const identifiant = txt(b.identifiant, 120), MSG = 'Trop de tentatives. Réessayez dans 15 minutes.';
  const mdp = String(b.motDePasse || '');
  if (mdp.length > 200) throw new ErreurMetier('Identifiant ou mot de passe incorrect.', 401); // borne le travail de hachage
  const creneaux = await L.reserverTout(db, [['tentative', identifiant, ip ? 30 : 5], ...(ip ? [['limite', 'login-ip-id', ip + ':' + identifiant, 5, 15], ['limite', 'login-ip', ip, 20, 15]] : [])], MSG);
  const u = await db.prepare('SELECT id, mdp_hash, mdp_sel, actif FROM utilisateurs WHERE identifiant = ?').bind(identifiant).first();
  const ok = u ? await verifier(mdp, u.mdp_hash, u.mdp_sel) : (await hacher('x'), false);
  if (!u || !ok || !u.actif) throw new ErreurMetier('Identifiant ou mot de passe incorrect.', 401); // les créneaux restent consommés = échec compté
  await creneaux.rendre(); // connexion valide : l'essai ne compte pas
  const jeton = await creerSession(db, u.id);
  await journaliser(db, u.id, 'connexion', `utilisateur:${u.id}`);
  return json({ ok: true }, 200, { 'Set-Cookie': cookieSession(jeton) });
});
route('POST', '/api/auth/deconnexion', null, async ({ db, req }) => {
  const jeton = jetonDepuisRequete(req);
  if (jeton) await db.prepare('DELETE FROM sessions WHERE jeton_hash = ?').bind(await sha256(jeton)).run();
  return json({ ok: true }, 200, { 'Set-Cookie': cookieSession('', 0) });
});
route('GET', '/api/moi', 'connecte', async ({ user }) => json({ nom: user.nom, role: user.role, permissions: user.permissions, theme: user.theme || null }));
// Préférence d'apparence du compte (clair, sombre, auto) : conservée à la déconnexion et sur les autres appareils.
route('PUT', '/api/moi/theme', 'connecte', async ({ db, user, body: b }) => {
  if (!['clair', 'sombre', 'auto'].includes(b.theme)) throw new ErreurMetier('Thème inconnu : clair, sombre ou auto.');
  await db.prepare('UPDATE utilisateurs SET theme = ? WHERE id = ?').bind(b.theme, user.id).run();
  return json({ ok: true, theme: b.theme });
});

// ---------- Partenaire : uniquement ses propres données ----------
const SQL_RESA_PARTENAIRE = `SELECT r.reference, r.quantite, r.statut, r.prete, r.cree_le, a.id AS annonce_id, a.titre, a.unite, a.date_dispo_prevue
  FROM reservations r JOIN annonces a ON a.id = r.annonce_id WHERE r.utilisateur_id = ? ORDER BY r.id DESC`;
route('GET', '/api/partenaire/reservations', 'reservation.voir_propres', async ({ db, user }) => json((await db.prepare(SQL_RESA_PARTENAIRE).bind(user.id).all()).results));
route('GET', '/api/partenaire/reservations/(R-[A-Z0-9]{6})', 'reservation.voir_propres', async ({ db, user, m }) => {
  const r = await db.prepare(`SELECT r.id, r.reference, r.quantite, r.statut, r.prete, r.cree_le, a.id AS annonce_id, a.titre, a.unite, a.date_dispo_prevue, a.conditions_retrait
    FROM reservations r JOIN annonces a ON a.id = r.annonce_id WHERE r.reference = ? AND r.utilisateur_id = ?`).bind(m[1], user.id).first();
  if (!r) throw new ErreurMetier('Réservation introuvable.', 404);
  const historique = (await db.prepare('SELECT ancien, nouveau, cree_le FROM statuts_historique WHERE reservation_id = ? ORDER BY id').bind(r.id).all()).results;
  delete r.id;
  return json({ ...r, historique });
});
route('POST', '/api/partenaire/reservations/(R-[A-Z0-9]{6})/annuler', 'reservation.annuler_propre', async ({ db, user, m }) => {
  const r = await db.prepare('SELECT statut FROM reservations WHERE reference = ? AND utilisateur_id = ?').bind(m[1], user.id).first();
  if (!r) throw new ErreurMetier('Réservation introuvable.', 404);
  if (r.statut !== 'en_attente') throw new ErreurMetier('Seule une demande en attente peut être annulée par le partenaire. Contactez Fleurichamps.', 409);
  return json(await M.changerStatut(db, { reference: m[1], action: 'annuler', acteurId: user.id, motif: 'Annulation par le partenaire', proprietaireId: user.id }));
});
route('GET', '/api/partenaire/profil', 'reservation.voir_propres', async ({ db, user }) =>
  json({ nom: user.nom, identifiant: user.identifiant, email: (await db.prepare('SELECT email FROM utilisateurs WHERE id = ?').bind(user.id).first())?.email || '', ...((await db.prepare('SELECT structure,promoteur,telephone,localite FROM partenaires WHERE utilisateur_id = ?').bind(user.id).first()) || {}) }));
route('PUT', '/api/partenaire/profil', 'reservation.voir_propres', async ({ db, user, body: b }) => {
  if (String(b.telephone || '').trim() && !telephone(b.telephone)) throw new ErreurMetier('Numéro de téléphone invalide (10 chiffres, ou avec l\'indicatif du pays).');
  const emailMaj = b.email !== undefined, email = txt(b.email, 254).toLowerCase();
  if (email && !Courriel.adresseValide(email)) throw new ErreurMetier('Adresse e-mail invalide.');
  await db.batch([
    emailMaj ? db.prepare('UPDATE utilisateurs SET nom = ?, email = ? WHERE id = ?').bind(txt(b.nom, 100) || user.nom, email || null, user.id) : db.prepare('UPDATE utilisateurs SET nom = ? WHERE id = ?').bind(txt(b.nom, 100) || user.nom, user.id),
    db.prepare('UPDATE partenaires SET structure = ?, promoteur = ?, telephone = ?, localite = ? WHERE utilisateur_id = ?').bind(txt(b.structure, 120) || null, txt(b.promoteur, 120) || null, telephone(b.telephone) || null, txt(b.localite, 120) || null, user.id),
  ]);
  return json({ ok: true });
});

// ---------- Technicien : jamais de coordonnées. Seules la vue anonymisée et les compteurs sont lus. ----------
// Anonymisé : référence, annonce, quantité, statut, dates. Aucune jointure avec reservation_contacts.
route('GET', '/api/technicien/reservations', 'reservation.voir_anonymisees', async ({ db }) => json((await db.prepare(
  `SELECT r.reference, r.annonce_id, a.titre, a.unite, r.quantite, r.statut, r.prete, r.cree_le
   FROM reservations r JOIN annonces a ON a.id = r.annonce_id ORDER BY r.id DESC LIMIT 500`).all()).results));
route('GET', '/api/technicien/annonces', 'reservation.voir_anonymisees', async ({ db }) => json((await db.prepare(
  `SELECT a.id, a.titre, a.unite, a.statut, a.qte_annoncee, a.qte_bloquee AS qte_en_attente, a.qte_confirmee, a.qte_livree, (a.qte_annoncee - a.qte_bloquee - a.qte_confirmee) AS qte_restante, a.date_dispo_prevue, a.espece, a.prix, a.lot_id, l.reference AS lot,
   (SELECT qte_estimee FROM previsions WHERE lot_id = a.lot_id ORDER BY id DESC LIMIT 1) AS qte_estimee,
   (SELECT marge_securite FROM previsions WHERE lot_id = a.lot_id ORDER BY id DESC LIMIT 1) AS marge_securite
   FROM annonces a JOIN lots l ON l.id = a.lot_id ORDER BY a.id DESC`).all()).results));
// Dernière prévision de chaque lot, quantité déjà engagée par les annonces, et écart éventuel (alerte).
route('GET', '/api/technicien/previsions', 'reservation.voir_anonymisees', async ({ db }) => {
  const l = (await db.prepare(
    `SELECT l.id AS lot_id, l.reference AS lot, p.nom AS produit, p.unite, f.code AS filiere, v.qte_estimee, v.marge_securite, v.qte_annoncable, v.date_dispo_prevue, v.cree_le AS prevision_du,
            COALESCE((SELECT SUM(CASE WHEN a.statut = 'close' THEN a.qte_bloquee + a.qte_confirmee ELSE a.qte_annoncee END) FROM annonces a WHERE a.lot_id = l.id), 0) AS qte_engagee
     FROM lots l JOIN produits p ON p.id = l.produit_id JOIN filieres f ON f.id = l.filiere_id
     LEFT JOIN previsions v ON v.id = (SELECT MAX(id) FROM previsions WHERE lot_id = l.id) ORDER BY l.id DESC`).all()).results;
  return json(l.map((x) => ({ ...x, qte_a_proposer: Math.max(0, (x.qte_annoncable ?? 0) - x.qte_engagee), alerte_ecart: x.qte_annoncable == null ? false : x.qte_engagee > x.qte_annoncable })));
});
route('GET', '/api/technicien/previsions/(\\d+)', 'reservation.voir_anonymisees', async ({ db, m }) => json((await db.prepare(
  'SELECT v.qte_estimee, v.marge_securite, v.qte_annoncable, v.date_dispo_prevue, v.cree_le, u.nom AS auteur FROM previsions v LEFT JOIN utilisateurs u ON u.id = v.auteur_id WHERE v.lot_id = ? ORDER BY v.id DESC').bind(m[1]).all()).results));
route('GET', '/api/produits', 'annonce.proposer', async ({ db }) => json((await db.prepare(
  'SELECT p.id, p.nom, p.unite, f.code AS filiere FROM produits p JOIN filieres f ON f.id = p.filiere_id WHERE f.active = 1 AND p.actif = 1 ORDER BY p.id').all()).results));
route('GET', '/api/lots', 'annonce.proposer', async ({ db }) => json((await db.prepare('SELECT l.id, l.reference, l.description, p.nom AS produit, p.unite, f.code AS filiere FROM lots l JOIN produits p ON p.id = l.produit_id JOIN filieres f ON f.id = l.filiere_id ORDER BY l.id DESC').all()).results));
route('POST', '/api/lots', 'annonce.proposer', async ({ db, user, body: b }) => {
  const p = await db.prepare('SELECT p.id, p.filiere_id, p.actif AS produit_actif, f.active FROM produits p JOIN filieres f ON f.id = p.filiere_id WHERE p.id = ?').bind(entier(b.produit_id)).first();
  if (!p || !p.active) throw new ErreurMetier("Produit inconnu ou filière non ouverte.");
  if (!p.produit_actif) throw new ErreurMetier('Ce produit est désactivé.', 409);
  const ref = txt(b.reference, 40);
  if (ref.length < 2) throw new ErreurMetier('Une référence de lot est requise.');
  try {
    const r = await db.prepare('INSERT INTO lots(filiere_id,produit_id,reference,description) VALUES (?,?,?,?)').bind(p.filiere_id, p.id, ref, txt(b.description, 300) || null).run();
    await journaliser(db, user.id, 'creation_lot', `lot:${r.meta.last_row_id}`, ref);
    return json({ id: r.meta.last_row_id, reference: ref }, 201);
  } catch (e) { if (contrainte(e)) throw new ErreurMetier('Cette référence de lot existe déjà.', 409); throw e; }
});
route('POST', '/api/previsions', 'prevision.ecrire', async ({ db, user, body: b }) => {
  const lot = entier(b.lot_id), est = entier(b.qte_estimee), marge = b.marge_securite == null ? 0 : entier(b.marge_securite);
  if (!(lot > 0) || !(est >= 0) || !(marge >= 0)) throw new ErreurMetier('Lot, quantité estimée et marge de sécurité valides requis.');
  if (!(await db.prepare('SELECT id FROM lots WHERE id = ?').bind(lot).first())) throw new ErreurMetier('Lot introuvable.', 404);
  const annoncable = Math.max(0, est - marge), date = dateIso(b.date_dispo_prevue);
  if (date === undefined) throw new ErreurMetier('Date de disponibilité invalide (format AAAA-MM-JJ).');
  const r = await db.prepare('INSERT INTO previsions(lot_id,qte_estimee,marge_securite,qte_annoncable,date_dispo_prevue,auteur_id) VALUES (?,?,?,?,?,?)').bind(lot, est, marge, annoncable, date, user.id).run();
  await journaliser(db, user.id, 'prevision', `lot:${lot}`, `estimée ${est}, marge ${marge}`);
  // Une prévision révisée à la baisse ne retire rien aux réservations existantes : on alerte, le superviseur arbitre.
  const deja = await engage(db, lot), ecart = deja > annoncable;
  if (ecart) await M.notifier(db, 'superviseur', 'ecart_prevision', { lot, annoncable, engage: deja, prevision: r.meta.last_row_id });
  return json({ id: r.meta.last_row_id, qte_annoncable: annoncable, qte_engagee: deja, alerte_ecart: ecart }, 201);
});
route('POST', '/api/propositions', 'annonce.proposer', async ({ db, user, body: b }) => {
  const lotId = entier(b.lot_id), q = entier(b.qte_annoncee);
  const lot = await db.prepare('SELECT l.id, l.filiere_id, l.produit_id, p.unite FROM lots l JOIN produits p ON p.id = l.produit_id JOIN filieres f ON f.id = l.filiere_id WHERE l.id = ? AND f.active = 1 AND p.actif = 1').bind(lotId).first();
  if (!lot) throw new ErreurMetier('Lot introuvable, produit désactivé ou filière non ouverte.', 404);
  const prev = await db.prepare('SELECT qte_annoncable, date_dispo_prevue FROM previsions WHERE lot_id = ? ORDER BY id DESC LIMIT 1').bind(lotId).first();
  if (!prev) throw new ErreurMetier("Saisissez d'abord une prévision pour ce lot.");
  const deja = await engage(db, lotId), reste = Math.max(0, prev.qte_annoncable - deja);
  if (!(q > 0) || q > reste) throw new ErreurMetier(`La quantité annoncée doit être comprise entre 1 et ${reste} : quantité commercialisable estimée ${prev.qte_annoncable}, déjà engagée par d'autres annonces du lot ${deja}.`);
  const dispo = b.date_dispo_prevue === undefined || b.date_dispo_prevue === '' ? null : dateIso(b.date_dispo_prevue);
  if (dispo === undefined) throw new ErreurMetier('Date de disponibilité invalide (format AAAA-MM-JJ).');
  const titre = txt(b.titre, 120);
  if (titre.length < 3) throw new ErreurMetier('Un titre est requis.');
  const prix = b.prix == null || b.prix === '' ? null : entier(b.prix);
  if (prix !== null && !(prix >= 0)) throw new ErreurMetier('Prix invalide.');
  let r;
  try {
    r = await db.prepare("INSERT INTO annonces(filiere_id,produit_id,lot_id,titre,description,unite,prix,date_dispo_prevue,qte_annoncee,statut,auteur_id,espece) VALUES (?,?,?,?,?,?,?,?,?,'proposee',?,?)")
      .bind(lot.filiere_id, lot.produit_id, lotId, titre, txt(b.description, 600) || null, lot.unite, prix, dispo || prev.date_dispo_prevue, q, user.id, txt(b.espece, 80) || null).run();
  } catch (e) { if (stockLot(e)) throw new ErreurMetier(MSG_STOCK_LOT, 409); throw e; }
  await journaliser(db, user.id, 'proposition_annonce', `annonce:${r.meta.last_row_id}`, `${q} ${lot.unite}`);
  await M.notifier(db, 'superviseur', 'proposition_annonce', { annonce: r.meta.last_row_id });
  return json({ id: r.meta.last_row_id, statut: 'proposee' }, 201);
});

// ---------- Superviseur ----------
route('GET', '/api/superviseur/reservations', 'reservation.voir_complet', async ({ db, user, url }) => {
  const s = url.searchParams.get('statut'), ok = ['en_attente', 'confirmee', 'rejetee', 'annulee', 'livree'].includes(s);
  const r = await db.prepare(
    `SELECT r.reference, r.quantite, r.statut, r.prete, r.cree_le, a.titre, a.unite, a.date_dispo_prevue, c.nom, c.structure, c.promoteur, c.telephone, c.localite, c.commentaire
     FROM reservations r JOIN reservation_contacts c ON c.reservation_id = r.id JOIN annonces a ON a.id = r.annonce_id ${ok ? 'WHERE r.statut = ?' : ''} ORDER BY r.id DESC LIMIT 500`).bind(...(ok ? [s] : [])).all();
  await journaliser(db, user.id, 'consultation_coordonnees', 'reservations', `${r.results.length} lignes`);
  return json(r.results);
});
route('GET', '/api/superviseur/reservations/(R-[A-Z0-9]{6})', 'reservation.voir_complet', async ({ db, user, m }) => {
  const r = await db.prepare(
    `SELECT r.id, r.reference, r.quantite, r.statut, r.prete, r.cree_le, r.prix_unitaire, r.unite_vente, a.titre, a.unite, a.date_dispo_prevue, c.nom, c.structure, c.promoteur, c.telephone, c.localite, c.commentaire
     FROM reservations r JOIN reservation_contacts c ON c.reservation_id = r.id JOIN annonces a ON a.id = r.annonce_id WHERE r.reference = ?`).bind(m[1]).first();
  if (!r) throw new ErreurMetier('Réservation introuvable.', 404);
  const historique = (await db.prepare('SELECT h.ancien, h.nouveau, h.motif, h.cree_le, u.nom AS acteur FROM statuts_historique h LEFT JOIN utilisateurs u ON u.id = h.acteur_id WHERE h.reservation_id = ? ORDER BY h.id').bind(r.id).all()).results;
  const corrections = (await db.prepare('SELECT ancienne_qte, nouvelle_qte, motif, cree_le FROM corrections WHERE reservation_id = ? ORDER BY id').bind(r.id).all()).results;
  await journaliser(db, user.id, 'consultation_coordonnees', `reservation:${m[1]}`);
  delete r.id;
  return json({ ...r, historique, corrections });
});
const PERM_ACTION = { confirmer: 'reservation.valider', rejeter: 'reservation.valider', livrer: 'reservation.valider', disponible: 'reservation.valider', annuler: 'reservation.annuler', corriger: 'reservation.corriger' };
route('POST', '/api/superviseur/reservations/(R-[A-Z0-9]{6})/action', 'connecte', async ({ db, user, m, body: b }) => {
  const perm = PERM_ACTION[b.action];
  if (!perm) throw new ErreurMetier('Action inconnue.');
  if (!peut(user, perm)) return json({ erreur: 'Accès non autorisé.' }, 403);
  const motif = txt(b.motif, 300) || null;
  let res;
  if (b.action === 'disponible') res = await M.marquerDisponible(db, { reference: m[1] });
  else if (b.action === 'corriger') res = await M.corrigerQuantite(db, { reference: m[1], nouvelleQuantite: entier(b.quantite), acteurId: user.id, motif });
  else res = await M.changerStatut(db, { reference: m[1], action: b.action, acteurId: user.id, motif });
  await journaliser(db, user.id, 'reservation_' + b.action, `reservation:${m[1]}`, motif);
  return json(res);
});
route('GET', '/api/superviseur/annonces', 'annonce.publier', async ({ db }) => json(await Ph.attacher(db, (await M.tableauDeBord(db)).annonces)));
const ANN = { publier: { de: ['proposee', 'suspendue'], vers: 'publiee' }, suspendre: { de: ['publiee'], vers: 'suspendue' }, cloturer: { de: ['proposee', 'publiee', 'suspendue'], vers: 'close' } };
route('POST', '/api/superviseur/annonces/(\\d+)/statut', 'annonce.publier', async ({ db, user, m, body: b }) => {
  const t = ANN[b.action];
  if (!t) throw new ErreurMetier('Action inconnue.');
  if (t.vers === 'publiee' && (await db.prepare('SELECT 1 AS x FROM annonces a JOIN produits p ON p.id = a.produit_id WHERE a.id = ? AND p.actif = 0').bind(m[1]).first())) throw new ErreurMetier('Ce produit est désactivé : réactivez-le avant de publier ou republier cette offre.', 409);
  let r;
  try { r = await db.prepare(`UPDATE annonces SET statut = ? WHERE id = ? AND statut IN (${t.de.map(() => '?').join(',')})`).bind(t.vers, m[1], ...t.de).run(); }
  catch (e) { if (stockLot(e)) throw new ErreurMetier(MSG_STOCK_LOT, 409); throw e; }
  if (r.meta.changes !== 1) throw new ErreurMetier("Cette action n'est pas possible dans l'état actuel de l'annonce.", 409);
  await journaliser(db, user.id, 'annonce_' + b.action, `annonce:${m[1]}`);
  return json({ id: Number(m[1]), statut: t.vers });
});
route('PATCH', '/api/superviseur/annonces/(\\d+)', 'annonce.publier', async ({ db, user, m, body: b }) => {
  const sets = [], v = [];
  if (b.qte_annoncee !== undefined) { const q = entier(b.qte_annoncee); if (!(q >= 0)) throw new ErreurMetier('Quantité invalide.'); sets.push('qte_annoncee = ?'); v.push(q); }
  if (b.prix !== undefined) { const p = b.prix === null ? null : entier(b.prix); if (p !== null && !(p >= 0)) throw new ErreurMetier('Prix invalide.'); sets.push('prix = ?'); v.push(p); }
  if (b.date_dispo_prevue !== undefined) { const d = dateIso(b.date_dispo_prevue); if (d === undefined) throw new ErreurMetier('Date invalide (format AAAA-MM-JJ).'); sets.push('date_dispo_prevue = ?'); v.push(d); }
  if (b.description !== undefined) { sets.push('description = ?'); v.push(txt(b.description, 600) || null); }
  if (b.espece !== undefined) { sets.push('espece = ?'); v.push(txt(b.espece, 80) || null); }
  if (b.conditions_retrait !== undefined) { sets.push('conditions_retrait = ?'); v.push(txt(b.conditions_retrait, 500) || null); }
  if (b.photo_url !== undefined) { const u = urlPhoto(b.photo_url); if (u === undefined) throw new ErreurMetier('Photo : chemin /img/... ou adresse https uniquement.'); sets.push('photo_url = ?'); v.push(u); }
  if (b.qte_reelle !== undefined) { const q = b.qte_reelle === null || b.qte_reelle === '' ? null : entier(b.qte_reelle); if (q !== null && !(q >= 0)) throw new ErreurMetier('Quantité réellement disponible invalide.'); sets.push('qte_reelle = ?'); v.push(q); }
  if (b.titre !== undefined) { const t = txt(b.titre, 120); if (t.length < 3) throw new ErreurMetier('Titre invalide.'); sets.push('titre = ?'); v.push(t); }
  if (!sets.length) throw new ErreurMetier('Rien à modifier.');
  const avant = await db.prepare('SELECT * FROM annonces WHERE id = ?').bind(m[1]).first();
  try {
    const r = await db.prepare(`UPDATE annonces SET ${sets.join(', ')} WHERE id = ?`).bind(...v, m[1]).run();
    if (r.meta.changes !== 1) throw new ErreurMetier('Annonce introuvable.', 404);
  } catch (e) {
    if (stockLot(e)) throw new ErreurMetier(MSG_STOCK_LOT, 409);
    if (/CHECK constraint/i.test(String(e.message))) throw new ErreurMetier('La quantité annoncée ne peut pas être inférieure aux quantités déjà réservées.', 409);
    throw e;
  }
  await journaliser(db, user.id, 'annonce_modifiee', `annonce:${m[1]}`, JSON.stringify(b));
  if (avant) await C.tracerModificationsOffre(db, user, avant, await db.prepare('SELECT * FROM annonces WHERE id = ?').bind(m[1]).first());
  return json({ ok: true });
});
route('GET', '/api/superviseur/tableau-de-bord', 'stats.voir', async ({ db }) => json(await M.tableauDeBord(db)));
// ---------- Carte et géolocalisation (src/geo.js). Lecture : superviseurs ; saisie pour autrui : superviseurs ; sa propre position : partenaires. ----------
route('GET', '/api/superviseur/carte', 'carte.voir', async ({ db, env, url }) => json({ ...(await G.carte(db, Object.fromEntries(['categories', 'region', 'localite', 'q'].map((k) => [k, url.searchParams.get(k)])))), fonds: G.configCarte(env) }));
route('GET', '/api/superviseur/carte/sites/(\\d+)', 'carte.voir', async ({ db, m }) => json(await G.fiche(db, Number(m[1]))));
route('PUT', '/api/superviseur/carte/clients/(\\d+)/position', 'carte.gerer', async ({ db, user, m, body: b }) => json(await G.enregistrerPour(db, user, Number(m[1]), b)));
route('DELETE', '/api/superviseur/carte/sites/(\\d+)', 'carte.gerer', async ({ db, user, m }) => json(await G.retirerPour(db, user, Number(m[1]))));
route('GET', '/api/partenaire/site', 'site.propre', async ({ db, env, user }) => json({ ...(await G.lirePropre(db, user)), fonds: G.configCarte(env) }));
route('PUT', '/api/partenaire/site', 'site.propre', async ({ db, user, body: b }) => json(await G.enregistrerPropre(db, user, b)));
route('DELETE', '/api/partenaire/site', 'site.propre', async ({ db, user }) => json(await G.retirerPropre(db, user)));
route('GET', '/api/superviseur/pilotage', 'stats.voir', async ({ db }) => json(await pilotage(db)));
route('GET', '/api/superviseur/journal', 'journal.voir', async ({ db }) => json((await db.prepare('SELECT j.cree_le, u.nom AS acteur, j.action, j.objet, j.detail FROM journal j LEFT JOIN utilisateurs u ON u.id = j.acteur_id ORDER BY j.id DESC LIMIT 300').all()).results));
route('GET', '/api/superviseur/partenaires', 'utilisateur.gerer', async ({ db }) => json((await db.prepare(
  `SELECT u.id, u.nom, u.identifiant, u.actif, p.structure, p.promoteur, p.telephone, p.localite, (SELECT COUNT(*) FROM reservations r WHERE r.utilisateur_id = u.id) AS nb_reservations
   FROM utilisateurs u JOIN partenaires p ON p.utilisateur_id = u.id ORDER BY u.id DESC`).all()).results));
route('GET', '/api/superviseur/techniciens', 'utilisateur.gerer', async ({ db }) => json((await db.prepare(
  "SELECT u.id, u.nom, u.identifiant, u.actif FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE r.code = 'technicien' ORDER BY u.id DESC").all()).results));
route('GET', '/api/superviseur/parametres', 'parametres.gerer', async ({ db }) => json(await params(db)));
route('PUT', '/api/superviseur/parametres', 'parametres.gerer', async ({ db, user, body: b }) => {
  const stmts = [];
  for (const k of PARAMS_OK) {
    if (b[k] === undefined) continue;
    let val = txt(b[k], 500);
    if (k === 'contact_telephone' && val) { val = telephone(val); if (!val) throw new ErreurMetier('Numéro de contact invalide.'); }
    if (k === 'notif_canal_externe' && val) {
      if (!N.CANAUX_EXTERNES.includes(val)) throw new ErreurMetier('Canal inconnu : sms ou whatsapp (les e-mails ont leur propre service, voir docs/18).');
      if (!N.fournisseurs[val]) throw new ErreurMetier('Aucun fournisseur n\'est branché pour ce canal : les notifications internes restent actives. Voir NOTIFICATIONS.md.', 409);
    }
    if (k === 'limite_reservations_ip_heure' && val && !(Number.isInteger(Number(val)) && Number(val) >= 1 && Number(val) <= 10000)) throw new ErreurMetier('Valeur invalide pour limite_reservations_ip_heure (1 à 10000).');
    if ((k === 'delai_traitement_heures' || k === 'seuil_presque_reserve_pct') && val && !(Number.isInteger(Number(val)) && Number(val) > 0 && Number(val) < (k === 'seuil_presque_reserve_pct' ? 100 : 100000))) throw new ErreurMetier('Valeur numérique invalide pour ' + k + '.');
    stmts.push(val ? db.prepare('INSERT INTO parametres(cle,valeur) VALUES (?,?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur').bind(k, val) : db.prepare('DELETE FROM parametres WHERE cle = ?').bind(k));
  }
  if (!stmts.length) throw new ErreurMetier('Rien à modifier.');
  await db.batch(stmts);
  await journaliser(db, user.id, 'parametres_modifies', 'parametres', Object.keys(b).filter((k) => PARAMS_OK.includes(k)).join(', '));
  return json({ ok: true });
});
route('POST', '/api/superviseur/utilisateurs', 'utilisateur.gerer', async ({ db, user, body: b }) => {
  if (!['technicien', 'partenaire'].includes(b.role)) throw new ErreurMetier('Rôle autorisé : technicien ou partenaire.');
  const identifiant = txt(b.identifiant, 120);
  if (txt(b.nom, 100).length < 2 || identifiant.length < 5 || String(b.motDePasse || '').length < 10) throw new ErreurMetier('Nom, identifiant et mot de passe de 10 caractères minimum requis.');
  const { hash, sel } = await hacher(b.motDePasse);
  try {
    const res = await db.batch([ // atomique : un compte partenaire ne peut pas exister sans sa fiche
      db.prepare('INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel) VALUES (?,?,(SELECT id FROM roles WHERE code = ?),?,?)').bind(identifiant, txt(b.nom, 100), b.role, hash, sel),
      ...(b.role === 'partenaire' ? [db.prepare('INSERT INTO partenaires(utilisateur_id) SELECT id FROM utilisateurs WHERE identifiant = ?').bind(identifiant)] : []),
      db.prepare("INSERT INTO journal(acteur_id,action,objet,detail) SELECT ?,'creation_compte','utilisateur:' || id,? FROM utilisateurs WHERE identifiant = ?").bind(user.id, b.role, identifiant),
    ]);
    return json({ id: res[0].meta.last_row_id }, 201);
  } catch (e) { if (contrainte(e)) throw new ErreurMetier('Cet identifiant est déjà utilisé.', 409); throw e; }
});
route('POST', '/api/superviseur/utilisateurs/(\\d+)/actif', 'utilisateur.gerer', async ({ db, user, m, body: b }) => json(await CP.basculerActif(db, user, Number(m[1]), !!b.actif)));

// ---------- Gestion des utilisateurs : invitations, superviseur principal (src/comptes.js). Le rôle est fixé par la route, jamais par le corps de la requête. ----------
const MSG_IP_INVITATION = 'Trop de tentatives depuis votre connexion. Réessayez dans quelques minutes.';
route('GET', '/api/superviseur/comptes', 'utilisateur.gerer', async ({ db, user }) => json(await CP.lister(db, user)));
route('GET', '/api/superviseur/invitations', 'utilisateur.gerer', async ({ db }) => json(await CP.listerInvitations(db)));
route('POST', '/api/superviseur/invitations/technicien', 'utilisateur.gerer', async ({ db, env, user, url, body: b }) => json(await CP.inviter(db, user, 'technicien', b, url.origin, { env }), 201));
route('POST', '/api/superviseur/invitations/superviseur', 'utilisateur.gerer', async ({ db, env, user, url, body: b }) => json(await CP.inviter(db, user, 'superviseur', b, url.origin, { env }), 201));
route('POST', '/api/superviseur/comptes/(\\d+)/invitation', 'utilisateur.gerer', async ({ db, env, user, url, m }) => json(await CP.renouveler(db, user, Number(m[1]), url.origin, env), 201));
route('POST', '/api/superviseur/comptes/(\\d+)/invitation/revoquer', 'utilisateur.gerer', async ({ db, user, m }) => json(await CP.revoquer(db, user, Number(m[1]))));
route('POST', '/api/superviseur/superviseurs/(\\d+)/delegation', 'utilisateur.gerer', async ({ db, user, m, body: b }) => json(await CP.deleguer(db, user, Number(m[1]), !!b.delegue)));
route('POST', '/api/superviseur/superviseurs/(\\d+)/transfert-principal', 'utilisateur.gerer', async ({ db, user, m, body: b }) => json(await CP.transferer(db, user, Number(m[1]), b)));
route('POST', '/api/superviseur/comptes/(\\d+)/reinitialisation', 'utilisateur.gerer', async ({ db, user, url, m }) => json(await MP.genererLien(db, user, Number(m[1]), url.origin), 201));
// Récupération de mot de passe (publique) : réponse identique que le compte existe ou non.
route('POST', '/api/auth/mot-de-passe-oublie', null, async ({ db, env, body: b, ip, url }) => json(await MP.demander(db, env, b.identifiant, ip, url.origin)));
route('POST', '/api/auth/reinitialiser/verifier', null, async ({ db, body: b, ip }) => { if (ip) await L.reserver(db, 'reinit-lien-ip', ip, 30, 15, MSG_IP_INVITATION); return json(await MP.verifier(db, b.jeton)); });
route('POST', '/api/auth/reinitialiser', null, async ({ db, body: b, ip }) => { if (ip) await L.reserver(db, 'reinit-lien-ip', ip, 30, 15, MSG_IP_INVITATION); return json(await MP.reinitialiser(db, b.jeton, b.motDePasse)); });
// Pages publiques d'activation : le lien est le seul justificatif. Limitées par connexion ; message identique pour tout lien non valable.
route('POST', '/api/invitations/verifier', null, async ({ db, body: b, ip }) => {
  if (ip) await L.reserver(db, 'invitation-ip', ip, 30, 15, MSG_IP_INVITATION);
  return json(await CP.verifierLien(db, b.jeton));
});
route('POST', '/api/invitations/activer', null, async ({ db, body: b, ip }) => {
  if (ip) await L.reserver(db, 'invitation-ip', ip, 30, 15, MSG_IP_INVITATION);
  return json(await CP.activer(db, b.jeton, b.motDePasse));
});

// ---------- Gestion commerciale (permission commerce.gerer : superviseur seul) ----------
route('GET', '/api/commerce/produits', 'commerce.gerer', async ({ db }) => json(await C.listerProduits(db)));
route('POST', '/api/commerce/produits', 'commerce.gerer', async ({ db, user, body }) => json(await C.creerProduit(db, user, body), 201));
route('PATCH', '/api/commerce/produits/(\\d+)', 'commerce.gerer', async ({ db, user, m, body }) => json(await C.modifierProduit(db, user, Number(m[1]), body)));
route('POST', '/api/commerce/produits/(\\d+)/actif', 'commerce.gerer', async ({ db, user, m, body }) => json(await C.basculerProduit(db, user, Number(m[1]), !!body.actif)));
route('GET', '/api/commerce/offres', 'commerce.gerer', async ({ db }) => json(await Ph.attacher(db, (await M.tableauDeBord(db)).annonces)));
route('POST', '/api/commerce/offres', 'commerce.gerer', async ({ db, user, body }) => json(await C.creerOffre(db, user, body), 201));
route('PATCH', '/api/commerce/offres/(\\d+)', 'commerce.gerer', async ({ db, user, m, body }) => json(await C.modifierOffre(db, user, Number(m[1]), body)));
route('POST', '/api/commerce/offres/(\\d+)/prevision', 'commerce.gerer', async ({ db, user, m, body }) => json(await C.majPrevision(db, user, Number(m[1]), body), 201));
route('GET', '/api/commerce/presentation', 'commerce.gerer', async ({ db }) => json(await C.lirePresentation(db)));
route('PUT', '/api/commerce/presentation', 'commerce.gerer', async ({ db, user, body }) => json(await C.ecrirePresentation(db, user, body)));
route('GET', '/api/commerce/historique', 'commerce.gerer', async ({ db, url }) => json(await C.historique(db, { objet: url.searchParams.get('objet'), id: url.searchParams.get('id') })));

// Nettoyage des données créées par `npm run test:reel` (lots « ESSAI-… » seulement). REFUSÉ si l'environnement déployé n'est pas déclaré « test » ou « preproduction ».
route('POST', '/api/superviseur/nettoyage-essai', 'parametres.gerer', async ({ db, env, user }) => {
  if (!ENVIRONNEMENTS_ESSAI.includes(env.ENVIRONNEMENT)) return json({ erreur: 'Interdit : ce nettoyage n\'est possible que sur un environnement déclaré « test » ou « preproduction ».' }, 403);
  const r = await C.nettoyerDonneesEssai(db, env);
  await journaliser(db, user.id, 'nettoyage_essai', 'systeme', JSON.stringify(r));
  return json(r);
});

// ---------- Photos (superviseur : permission photo.gerer) ----------
route('GET', '/api/superviseur/annonces/(\\d+)/photos', 'photo.gerer', async ({ db, m }) => json(await Ph.photosAnnonce(db, Number(m[1]))));
route('POST', '/api/superviseur/annonces/(\\d+)/photos', 'photo.gerer', async ({ db, env, user, req, m }) => {
  const r = await Ph.televerser(db, env, user, Number(m[1]), req);
  await journaliser(db, user.id, r.remplace ? 'photo_remplacee' : 'photo_ajoutee', `annonce:${m[1]}`, `photo:${r.id}`);
  return json({ ...r, photos: await Ph.photosAnnonce(db, Number(m[1])) }, 201);
}, { brut: true });
route('DELETE', '/api/superviseur/photos/(\\d+)', 'photo.gerer', async ({ db, env, user, m }) => {
  const r = await Ph.supprimer(db, env, Number(m[1]));
  await journaliser(db, user.id, 'photo_supprimee', `annonce:${r.annonce_id}`, `photo:${r.id}`);
  return json({ ok: true, photos: await Ph.photosAnnonce(db, r.annonce_id) });
});
route('POST', '/api/superviseur/photos/(\\d+)/principale', 'photo.gerer', async ({ db, user, m }) => {
  const r = await Ph.definirPrincipale(db, Number(m[1]));
  await journaliser(db, user.id, 'photo_principale', `annonce:${r.annonce_id}`, `photo:${r.id}`);
  return json({ ok: true, photos: await Ph.photosAnnonce(db, r.annonce_id) });
});

// ---------- Notifications internes ----------
// Notifications d'un superviseur = celles de la supervision (partagées) + les siennes (transfert du statut de principal).
route('GET', '/api/superviseur/notifications', 'stats.voir', async ({ db, user }) => { const [a, b] = [await N.lister(db, 'superviseur'), await N.lister(db, 'utilisateur:' + user.id)]; return json({ non_lues: a.non_lues + b.non_lues, notifications: [...a.notifications, ...b.notifications].sort((x, y) => y.id - x.id).slice(0, 100) }); });
route('POST', '/api/superviseur/notifications/lues', 'stats.voir', async ({ db, user }) => { await N.marquerLues(db, 'superviseur'); await N.marquerLues(db, 'utilisateur:' + user.id); return json({ ok: true }); });
route('GET', '/api/partenaire/notifications', 'reservation.voir_propres', async ({ db, user }) => json(await N.lister(db, 'partenaire:' + user.id)));
route('POST', '/api/partenaire/notifications/lues', 'reservation.voir_propres', async ({ db, user }) => { await N.marquerLues(db, 'partenaire:' + user.id); return json({ ok: true }); });

// ---------- Fournisseurs (src/fournisseurs.js) : le rôle est fixé par la route ; un fournisseur n'agit que sur SON compte (aucun identifiant dans ses routes) ----------
route('GET', '/api/superviseur/fournisseurs', 'fournisseur.gerer', async ({ db }) => json(await F.lister(db)));
route('POST', '/api/superviseur/fournisseurs', 'fournisseur.gerer', async ({ db, env, user, url, body: b }) => json(await F.creer(db, env, user, b, url.origin), 201));
route('GET', '/api/superviseur/fournisseurs/(\\d+)', 'fournisseur.gerer', async ({ db, m }) => json(await F.fiche(db, Number(m[1]))));
route('PATCH', '/api/superviseur/fournisseurs/(\\d+)', 'fournisseur.gerer', async ({ db, user, m, body: b }) => json(await F.modifier(db, user, Number(m[1]), b)));
route('POST', '/api/superviseur/fournisseurs/(\\d+)/actif', 'fournisseur.gerer', async ({ db, user, m, body: b }) => json(await F.basculerActif(db, user, Number(m[1]), !!b.actif)));
route('POST', '/api/superviseur/fournisseurs/(\\d+)/invitation', 'fournisseur.gerer', async ({ db, env, user, url, m }) => { await F.fiche(db, Number(m[1])); return json(await CP.renouveler(db, user, Number(m[1]), url.origin, env), 201); });
route('POST', '/api/superviseur/fournisseurs/(\\d+)/invitation/revoquer', 'fournisseur.gerer', async ({ db, user, m }) => { await F.fiche(db, Number(m[1])); return json(await CP.revoquer(db, user, Number(m[1]))); });
route('GET', '/api/fournisseur/profil', 'fournisseur.profil', async ({ db, user }) => json(await F.profilPropre(db, user)));
route('PUT', '/api/fournisseur/profil', 'fournisseur.profil', async ({ db, user, body: b }) => json(await F.majPropre(db, user, b)));
route('GET', '/api/fournisseur/site', 'fournisseur.profil', async ({ db, env, user }) => json({ ...(await G.lirePropre(db, user)), fonds: G.configCarte(env) }));
route('PUT', '/api/fournisseur/site', 'fournisseur.profil', async ({ db, user, body: b }) => json(await G.enregistrerPropreFournisseur(db, user, b)));
route('DELETE', '/api/fournisseur/site', 'fournisseur.profil', async ({ db, user }) => json(await G.retirerPropre(db, user)));
// Même fonction que /carte/clients/:id/position : la catégorie (client ou fournisseur) découle du rôle du compte, jamais de la requête.
route('PUT', '/api/superviseur/carte/comptes/(\\d+)/position', 'carte.gerer', async ({ db, user, m, body: b }) => json(await G.enregistrerPour(db, user, Number(m[1]), b)));

// ---------- Avis et satisfaction (src/avis.js) ----------
route('POST', '/api/avis/plateforme', 'avis.plateforme.donner', async ({ db, user, body: b }) => json(await A.donnerPlateforme(db, user, b), 201));
route('GET', '/api/avis/plateforme/mes-avis', 'avis.plateforme.donner', async ({ db, user }) => json(await A.mesAvisPlateforme(db, user)));
route('GET', '/api/partenaire/reservations/(R-[A-Z0-9]{6})/avis', 'avis.reservation.donner', async ({ db, user, m }) => json(await A.etatCompte(db, user, m[1])));
route('POST', '/api/partenaire/reservations/(R-[A-Z0-9]{6})/avis', 'avis.reservation.donner', async ({ db, user, m, body: b }) => json(await A.donnerReservationCompte(db, user, m[1], b), 201));
// Client sans compte : référence + code de suivi (mêmes limites de tentatives que la page Suivi).
route('POST', '/api/avis/reservation/verifier', null, async ({ db, body: b, ip }) => json(await A.etatCodeSuivi(db, ip, b.reference, b.code)));
route('POST', '/api/avis/reservation', null, async ({ db, body: b, ip }) => json(await A.donnerReservationCode(db, ip, b), 201));
route('GET', '/api/superviseur/avis/synthese', 'avis.voir', async ({ db }) => json(await A.synthese(db)));
route('GET', '/api/superviseur/avis/plateforme', 'avis.voir', async ({ db, url }) => json(await A.listerPlateforme(db, { filtre: url.searchParams.get('filtre') || '' })));
route('GET', '/api/superviseur/avis/reservations', 'avis.voir', async ({ db, url }) => json(await A.listerReservations(db, { filtre: url.searchParams.get('filtre') || '' })));
route('POST', '/api/superviseur/avis/(plateforme|reservation)/(\\d+)/traiter', 'avis.traiter', async ({ db, user, m }) => json(await A.traiter(db, user, m[1], Number(m[2]))));

// ---------- E-mails : état du service et dernières lignes de la boîte d'envoi (adresses masquées, jamais de clé ni de lien) ----------
const masquer = (a) => String(a || '').replace(/^(.).*(@.*)$/, '$1***$2');
route('GET', '/api/superviseur/courriels', 'parametres.gerer', async ({ db, env }) => json({ ...(await Courriel.etat(db, env)),
  recents: (await db.prepare('SELECT id, evenement, destinataire, statut, tentatives, derniere_erreur, cree_le, traite_le FROM courriels ORDER BY id DESC LIMIT 50').all()).results.map((x) => ({ ...x, destinataire: masquer(x.destinataire) })) }));

// ---------- Maintenance et diagnostic (superviseur) ----------
// Tâches planifiées : file de notifications externes, suppressions R2, objets orphelins, purge des sessions et compteurs expirés.
export async function maintenance(db, env) {
  const out = {};
  for (const [k, f] of [['purge', () => L.purger(db)], ['notifications', () => N.traiterFile(db, env)], ['photos', () => Ph.nettoyer(db, env)], ['courriels', () => Courriel.traiter(db, env, { lot: 25, legacy: N.fournisseurs.email || null })], ['purge_courriels', () => Courriel.purger(db)]]) {
    try { out[k] = await f(); } catch (e) { console.error('maintenance', k, e); out[k] = { erreur: String((e && e.message) || e).slice(0, 200) }; }
  }
  return out;
}
route('POST', '/api/superviseur/maintenance', 'parametres.gerer', async ({ db, env, user }) => { const r = await maintenance(db, env); await journaliser(db, user.id, 'maintenance_manuelle', 'systeme', JSON.stringify(r).slice(0, 300)); return json(r); });

// Vérifie l'environnement réel depuis l'application déployée (aucun secret n'est renvoyé, seulement des présences/absences).
const OBJETS_ATTENDUS = { table: ['roles', 'permissions', 'utilisateurs', 'sessions', 'annonces', 'reservations', 'reservation_contacts', 'statuts_historique', 'corrections', 'notifications', 'annonce_photos', 'r2_a_purger', 'limites', 'commerce_historique', 'invitations', 'reinitialisations', 'transferts_principal', 'fournisseurs', 'courriels', 'avis_plateforme', 'avis_reservation'],
  trigger: ['trg_transfert_coherent', 'trg_lot_stock_ins', 'trg_lot_stock_upd', 'trg_role_immuable', 'trg_principal_protege', 'trg_attente_upd', 'trg_fournisseur_role', 'trg_site_categorie', 'trg_avis_resa_ins', 'trg_avis_resa_immuable', 'trg_avis_pf_immuable'], index: ['ux_hist_jeton', 'ux_hist_transition', 'ux_photo_principale', 'ux_notif_unique', 'ux_invitation_ouverte', 'ux_superviseur_principal', 'ux_reinit_ouverte', 'ux_transfert_en_cours', 'idx_courriels_file'], view: ['v_annonces_publiques', 'v_reservations_anonymes'] };
route('GET', '/api/superviseur/diagnostic', 'parametres.gerer', async ({ db, env, req }) => {
  const present = (await db.prepare('SELECT type, name FROM sqlite_master').all()).results;
  const manquants = Object.entries(OBJETS_ATTENDUS).flatMap(([t, l]) => l.filter((n) => !present.some((x) => x.type === t && x.name === n)).map((n) => `${t}:${n}`));
  let migrations = null; try { migrations = (await db.prepare('SELECT name FROM d1_migrations ORDER BY id').all()).results.map((x) => x.name); } catch { /* base initialisée sans « wrangler d1 migrations apply » */ }
  let r2 = { lie: !!env.PHOTOS, aller_retour: null };
  if (env.PHOTOS) {
    const cle = 'diagnostic/ping-' + crypto.randomUUID();
    try { await env.PHOTOS.put(cle, new Uint8Array([1, 2, 3])); const o = await env.PHOTOS.get(cle); r2.aller_retour = !!o && (await o.arrayBuffer()).byteLength === 3; await env.PHOTOS.delete(cle); }
    catch (e) { r2.aller_retour = false; r2.erreur = String((e && e.message) || e).slice(0, 200); }
  }
  const echecs = (await db.prepare("SELECT cle AS type, COUNT(*) AS n FROM limites WHERE portee IN ('echec','erreur-500') AND cree_le > datetime('now','-1 day') GROUP BY cle").all()).results;
  const orphelins = (await db.prepare('SELECT COUNT(*) AS n FROM r2_a_purger').first()).n;
  return json({ date: new Date().toISOString(), environnement: env.ENVIRONNEMENT || 'inconnu', schema: { manquants, ok: manquants.length === 0 }, migrations, r2, secrets: { IP_SALT: !!env.IP_SALT, RESEND_API_KEY: !!env.RESEND_API_KEY, INITIALISATION_SUPERVISEUR: !!env.INITIALISATION_SUPERVISEUR }, courriel: await Courriel.etat(db, env), ip_visible: !!req.headers.get('CF-Connecting-IP'),
    notifications: await N.etatFile(db), echecs_24h: echecs, r2_a_purger: orphelins });
});

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(maintenance(env.DB, env)); },
  async fetch(request, env, ctx) {
    const url = new URL(request.url), p = url.pathname, method = request.method;
    try {
      if (!p.startsWith('/api/')) return env.ASSETS.fetch(request);
      let route_ = null, m = null;
      for (const r of routes) { if (r.m !== method) continue; const x = r.re.exec(p); if (x) { route_ = r; m = x; break; } }
      if (!route_) return json({ erreur: 'Ressource introuvable.' }, 404);
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
        // Défense en profondeur contre les requêtes venues d'un autre site (en plus de SameSite=Lax) : l'Origin doit être le site lui-même.
        const origine = request.headers.get('Origin');
        if (origine) { let h = null; try { h = new URL(origine).host; } catch { /* origine illisible */ } if (origine === 'null' || h !== url.host) return json({ erreur: 'Origine non autorisée.' }, 403); }
        if (method !== 'DELETE' && !route_.brut && !(request.headers.get('Content-Type') || '').includes('application/json')) return json({ erreur: 'Format non accepté.' }, 415);
      }
      const db = env.DB;
      let user = null;
      if (route_.perm) {
        user = await utilisateurCourant(db, request);
        if (route_.perm !== 'optionnel') {
          if (!user) return json({ erreur: 'Connexion requise.' }, 401);
          if (route_.perm !== 'connecte' && !peut(user, route_.perm)) return json({ erreur: 'Accès non autorisé.' }, 403);
        }
      }
      let body = {};
      if (['POST', 'PUT', 'PATCH'].includes(method) && !route_.brut) { try { body = (await request.json()) || {}; } catch { throw new ErreurMetier('Corps JSON invalide.'); } }
      const reponse = await route_.h({ env, ctx, db, user, req: request, url, m, body, ip: await L.empreinteIp(request, env) });
      // Après une écriture réussie : envoi immédiat des e-mails en attente (hors réponse). Sans configuration complète, rien n'est tenté (la tâche planifiée les marque « non_configure »).
      if (method !== 'GET' && reponse.status < 400 && ctx && ctx.waitUntil && Courriel.configure(env)) ctx.waitUntil(Courriel.traiter(db, env, { lot: 10, legacy: N.fournisseurs.email || null }).catch((e) => console.error('courriels', e)));
      return reponse;
    } catch (e) {
      if (e instanceof ErreurMetier) return json({ erreur: e.message }, e.status);
      if (stockLot(e)) return json({ erreur: MSG_STOCK_LOT }, 409);
      console.error(e);
      try { await env.DB.prepare('INSERT INTO limites(portee,cle) VALUES (?,?)').bind('erreur-500', 'worker').run(); } catch { /* surveillance au mieux */ }
      return json({ erreur: 'Une erreur est survenue. Réessayez dans un instant.' }, 500);
    }
  },
};
