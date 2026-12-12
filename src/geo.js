// Géolocalisation des établissements (clients, fournisseurs) et carte de la Côte d'Ivoire.
// TOUT est décidé ici, côté serveur : la catégorie, le propriétaire d'une position et les droits ne sont jamais lus dans le corps de la requête.
// Seuls des SITES PROFESSIONNELS sont enregistrés (une position par compte, saisie volontairement et confirmée). Aucun suivi de déplacements.
import { ErreurMetier } from './erreurs.js';
import { telephone } from './validation.js';

// Boîte englobant la Côte d'Ivoire avec une petite marge (plus stricte que la contrainte de la base, qui est une dernière barrière).
export const PAYS_CARTE = "Côte d'Ivoire"; // seul pays couvert par la carte et par la vérification des coordonnées
export const BOITE = { latMin: 4.2, latMax: 10.9, lonMin: -8.8, lonMax: -2.4 };
const txt = (v, max) => (v == null ? '' : String(v).trim().slice(0, max));
const journal = (db, acteur, action, objet, detail) => db.prepare('INSERT INTO journal(acteur_id,action,objet,detail) VALUES (?,?,?,?)').bind(acteur, action, objet ?? null, detail ?? null).run();

// Convertit une saisie en nombre fini ; une chaîne vide, un booléen, null, NaN ou Infinity sont refusés.
const nombre = (v) => ((typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v)) ? Number(v) : NaN);
export function validerPosition(c) {
  const lat = nombre(c?.latitude), lon = nombre(c?.longitude);
  if (Number.isNaN(lat) || Number.isNaN(lon)) throw new ErreurMetier('Latitude et longitude numériques requises.');
  if (lat < BOITE.latMin || lat > BOITE.latMax || lon < BOITE.lonMin || lon > BOITE.lonMax) throw new ErreurMetier("Cette position est en dehors de la Côte d'Ivoire. Vérifiez les coordonnées ou replacez le marqueur sur la carte.");
  if (c?.source !== 'gps' && c?.source !== 'manuelle') throw new ErreurMetier("Source de la position requise : « gps » ou « manuelle ».");
  if (c?.confirmee !== true) throw new ErreurMetier("La position doit être visualisée puis confirmée avant l'enregistrement.");
  return { latitude: Math.round(lat * 1e6) / 1e6, longitude: Math.round(lon * 1e6) / 1e6, source: c.source };
}
function champs(c, defauts = {}) {
  const t = String(c?.telephone ?? '').trim() ? telephone(c.telephone) : '';
  if (String(c?.telephone ?? '').trim() && !t) throw new ErreurMetier("Numéro de téléphone invalide (10 chiffres, ou avec l'indicatif du pays).");
  const nom = txt(c?.nom_site, 120) || defauts.nom_site || '';
  if (nom.length < 2) throw new ErreurMetier("Le nom de l'établissement est requis.");
  return { nom_site: nom, promoteur: txt(c?.promoteur, 120) || defauts.promoteur || null, telephone: t || defauts.telephone || null,
    localite: txt(c?.localite, 120) || defauts.localite || null, region: txt(c?.region, 80) || null, adresse: txt(c?.adresse, 300) || null };
}
const SQL_UPSERT = `INSERT INTO sites_geographiques(utilisateur_id,categorie,nom_site,promoteur,telephone,localite,region,adresse,latitude,longitude,source_position,modifie_par)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(utilisateur_id) DO UPDATE SET nom_site = excluded.nom_site, promoteur = excluded.promoteur, telephone = excluded.telephone, localite = excluded.localite,
    region = excluded.region, adresse = excluded.adresse, latitude = excluded.latitude, longitude = excluded.longitude, source_position = excluded.source_position,
    position_verifiee_le = datetime('now'), modifie_par = excluded.modifie_par`;

async function enregistrer(db, acteur, cible, corps, action) {
  const pos = validerPosition(corps);
  let categorie, c;
  if (cible.role === 'fournisseur') {
    // Fournisseur : l'identité du site (nom, contact, localité, région, adresse) vient TOUJOURS de son profil, jamais du corps de la requête : une seule source de vérité.
    const f = await db.prepare('SELECT f.raison_sociale, f.pays, f.region, f.localite, f.adresse, u.nom, u.telephone FROM fournisseurs f JOIN utilisateurs u ON u.id = f.utilisateur_id WHERE f.utilisateur_id = ?').bind(cible.id).first();
    if (!f) throw new ErreurMetier('Profil fournisseur introuvable.', 404);
    if ((f.pays || PAYS_CARTE) !== PAYS_CARTE) throw new ErreurMetier(`La carte ne couvre que la ${PAYS_CARTE} : un fournisseur situé en ${f.pays} ne peut pas y être placé. Sa localisation reste enregistrée en texte.`, 409);
    categorie = 'fournisseur';
    c = { nom_site: f.raison_sociale, promoteur: f.nom, telephone: f.telephone, localite: f.localite, region: f.region, adresse: f.adresse };
  } else {
    const p = await db.prepare('SELECT structure, promoteur, telephone, localite FROM partenaires WHERE utilisateur_id = ?').bind(cible.id).first();
    categorie = 'client';
    c = champs(corps, { nom_site: p?.structure || cible.nom, promoteur: p?.promoteur, telephone: p?.telephone, localite: p?.localite });
  }
  await db.prepare(SQL_UPSERT).bind(cible.id, categorie, c.nom_site, c.promoteur, c.telephone, c.localite, c.region, c.adresse, pos.latitude, pos.longitude, pos.source, acteur.id).run();
  await journal(db, acteur.id, action, `utilisateur:${cible.id}`, `${categorie}, source ${pos.source}`); // jamais de coordonnées ni de données personnelles dans le journal
  return { ok: true };
}
// Un client = un compte partenaire actif ; un fournisseur = un compte fournisseur actif. Le serveur le vérifie en base ; la catégorie découle du RÔLE, jamais de la requête.
async function compteCible(db, id, roles = ['partenaire', 'fournisseur']) {
  const c = await db.prepare("SELECT u.id, u.nom, u.actif, u.en_attente, r.code AS role FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE u.id = ?").bind(id).first();
  if (!c || !roles.includes(c.role)) throw new ErreurMetier(roles.length === 1 && roles[0] === 'fournisseur' ? 'Compte fournisseur introuvable.' : 'Compte client introuvable.', 404);
  if (!c.actif || c.en_attente) throw new ErreurMetier("Ce compte n'est pas actif : la position ne peut pas être enregistrée.", 409);
  return c;
}
export async function enregistrerPour(db, acteur, utilisateurId, corps) { return enregistrer(db, acteur, await compteCible(db, utilisateurId), corps, 'position_enregistree'); }
export async function enregistrerPropre(db, user, corps) { return enregistrer(db, user, await compteCible(db, user.id, ['partenaire']), corps, 'position_propre_enregistree'); }
export async function enregistrerPropreFournisseur(db, user, corps) { return enregistrer(db, user, await compteCible(db, user.id, ['fournisseur']), corps, 'position_propre_enregistree'); }
export async function lirePropre(db, user) {
  const s = await db.prepare('SELECT nom_site,promoteur,telephone,localite,region,adresse,latitude,longitude,source_position AS source,position_verifiee_le AS verifiee_le FROM sites_geographiques WHERE utilisateur_id = ?').bind(user.id).first();
  return { site: s || null };
}
export async function retirerPropre(db, user) {
  const cat = (await db.prepare('SELECT categorie FROM sites_geographiques WHERE utilisateur_id = ?').bind(user.id).first())?.categorie || 'client';
  const r = await db.prepare('DELETE FROM sites_geographiques WHERE utilisateur_id = ?').bind(user.id).run();
  if (r.meta.changes) await journal(db, user.id, 'position_propre_retiree', `utilisateur:${user.id}`, cat);
  return { ok: true, retire: r.meta.changes > 0 };
}
export async function retirerPour(db, acteur, siteId) {
  const s = await db.prepare('SELECT utilisateur_id FROM sites_geographiques WHERE id = ?').bind(siteId).first();
  if (!s) throw new ErreurMetier('Position introuvable.', 404);
  await db.prepare('DELETE FROM sites_geographiques WHERE id = ?').bind(siteId).run();
  await journal(db, acteur.id, 'position_retiree', `utilisateur:${s.utilisateur_id}`, null);
  return { ok: true };
}

const CATEGORIES = ['client', 'fournisseur'];
const motif = (v) => `%${String(v).replace(/[\\%_]/g, (c) => '\\' + c)}%`;
// Lecture de la carte. Le serveur choisit les champs renvoyés ; le navigateur ne choisit que des filtres.
export async function carte(db, f = {}) {
  const cats = String(f.categories ?? '').split(',').map((x) => x.trim()).filter((x) => CATEGORIES.includes(x));
  const cond = [], args = [];
  if (cats.length) { cond.push(`s.categorie IN (${cats.map(() => '?').join(',')})`); args.push(...cats); }
  if (txt(f.region, 80)) { cond.push('s.region = ?'); args.push(txt(f.region, 80)); }
  if (txt(f.localite, 120)) { cond.push('s.localite = ?'); args.push(txt(f.localite, 120)); }
  if (txt(f.q, 80)) { cond.push("(s.nom_site LIKE ? ESCAPE '\\' OR s.promoteur LIKE ? ESCAPE '\\' OR s.localite LIKE ? ESCAPE '\\' OR s.region LIKE ? ESCAPE '\\')"); const m = motif(txt(f.q, 80)); args.push(m, m, m, m); }
  const sites = (await db.prepare(
    `SELECT s.id, s.utilisateur_id, s.categorie, s.nom_site, s.promoteur, s.telephone, s.localite, s.region, s.adresse, s.latitude, s.longitude,
            s.source_position AS source, s.position_verifiee_le AS verifiee_le,
            CASE WHEN u.en_attente = 1 THEN 'en_attente' WHEN u.actif = 1 THEN 'actif' ELSE 'desactive' END AS statut
     FROM sites_geographiques s JOIN utilisateurs u ON u.id = s.utilisateur_id ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY s.nom_site LIMIT 2000`).bind(...args).all()).results;
  const ref = (await db.prepare('SELECT region, localite, categorie FROM sites_geographiques').all()).results;
  const uniq = (k) => [...new Set(ref.map((r) => r[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  // Comptes actifs SANS position : jamais présentés comme géolocalisés, listés à part (« localisation incomplète »).
  const nonLocalises = (await db.prepare(
    `SELECT u.id AS utilisateur_id, CASE r.code WHEN 'fournisseur' THEN 'fournisseur' ELSE 'client' END AS categorie, COALESCE(f.raison_sociale, p.structure, u.nom) AS nom_site,
            COALESCE(f.localite, p.localite) AS localite, f.region AS region, f.pays AS pays
     FROM utilisateurs u JOIN roles r ON r.id = u.role_id LEFT JOIN partenaires p ON p.utilisateur_id = u.id LEFT JOIN fournisseurs f ON f.utilisateur_id = u.id
     WHERE r.code IN ('partenaire','fournisseur') AND u.actif = 1 AND u.en_attente = 0 AND NOT EXISTS (SELECT 1 FROM sites_geographiques s WHERE s.utilisateur_id = u.id) ORDER BY nom_site LIMIT 2000`).all()).results
    .map((x) => ({ ...x, hors_carte: !!x.pays && x.pays !== PAYS_CARTE }))
    .filter((x) => (!cats.length || cats.includes(x.categorie)) && (!txt(f.region, 80) || x.region === txt(f.region, 80)) && (!txt(f.localite, 120) || x.localite === txt(f.localite, 120))
      && (!txt(f.q, 80) || [x.nom_site, x.localite, x.region].some((v) => String(v ?? '').toLowerCase().includes(txt(f.q, 80).toLowerCase()))));
  const parCat = (await db.prepare(
    `SELECT CASE r.code WHEN 'fournisseur' THEN 'fournisseur' ELSE 'client' END AS categorie, COUNT(*) AS actifs,
            COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM sites_geographiques s WHERE s.utilisateur_id = u.id) THEN 1 ELSE 0 END), 0) AS localises
     FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE r.code IN ('partenaire','fournisseur') AND u.actif = 1 AND u.en_attente = 0 GROUP BY categorie`).all()).results;
  const comptes = Object.fromEntries(CATEGORIES.map((k) => { const x = parCat.find((y) => y.categorie === k) || { actifs: 0, localises: 0 }; return [k, { actifs: x.actifs, localises: x.localises, sans_position: x.actifs - x.localises }]; }));
  // Positions strictement identiques pour plusieurs comptes : possibles (même ferme) mais à vérifier (doublon de saisie).
  const identiques = (await db.prepare('SELECT latitude, longitude, COUNT(*) AS n, GROUP_CONCAT(id) AS ids FROM sites_geographiques GROUP BY latitude, longitude HAVING COUNT(*) > 1 LIMIT 50').all()).results
    .map((x) => ({ latitude: x.latitude, longitude: x.longitude, nombre: x.n, sites: String(x.ids).split(',').map(Number) }));
  return { sites, sans_position: nonLocalises, comptes, positions_identiques: identiques, filtres: { regions: uniq('region'), localites: uniq('localite') },
    totaux: { client: ref.filter((r) => r.categorie === 'client').length, fournisseur: ref.filter((r) => r.categorie === 'fournisseur').length } };
}
export async function fiche(db, id) {
  const s = await db.prepare(
    `SELECT s.id, s.utilisateur_id, s.categorie, s.nom_site, s.promoteur, s.telephone, s.localite, s.region, s.adresse, s.latitude, s.longitude,
            s.source_position AS source, s.position_verifiee_le AS verifiee_le, s.cree_le,
            CASE WHEN u.en_attente = 1 THEN 'en_attente' WHEN u.actif = 1 THEN 'actif' ELSE 'desactive' END AS statut,
            (SELECT COUNT(*) FROM reservations r WHERE r.utilisateur_id = s.utilisateur_id) AS nb_reservations, f.activite, f.pays
     FROM sites_geographiques s JOIN utilisateurs u ON u.id = s.utilisateur_id LEFT JOIN fournisseurs f ON f.utilisateur_id = s.utilisateur_id WHERE s.id = ?`).bind(id).first();
  if (!s) throw new ErreurMetier('Fiche introuvable.', 404);
  return s;
}

// Fonds de carte : adresses configurables (variables CARTE_TUILES_URL, CARTE_RELIEF_URL), toujours en https avec {z}/{x}/{y}.
const OK_URL = /^https:\/\/[a-z0-9.{}\-]+(?:\/[A-Za-z0-9._~%\-{}/]*)?$/i;
const urlTuiles = (v, defaut) => (typeof v === 'string' && OK_URL.test(v) && ['{z}', '{x}', '{y}'].every((k) => v.includes(k)) ? v : defaut);
export function configCarte(env = {}) {
  return {
    standard: { url: urlTuiles(env.CARTE_TUILES_URL, 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'), attribution: '© contributeurs OpenStreetMap', zoomMax: 17 },
    relief: { url: urlTuiles(env.CARTE_RELIEF_URL, 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png'), attribution: '© OpenTopoMap, © contributeurs OpenStreetMap', zoomMax: 17 },
    boite: BOITE,
  };
}
