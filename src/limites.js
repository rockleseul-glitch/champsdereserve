// Limitation de débit. Les compteurs vivent dans D1 (table `limites`), donc valables pour tous les points de présence Cloudflare.
// L'adresse IP n'est jamais stockée en clair : seulement une empreinte salée (secret IP_SALT).
// Hors Cloudflare (tests, serveur local) l'en-tête CF-Connecting-IP est absent : les limites par IP sont alors ignorées.
//
// ATOMICITÉ (phase 6.1) : l'ancienne version comptait (SELECT) puis enregistrait (INSERT) en deux requêtes : N requêtes simultanées
// passaient toutes le contrôle avant qu'aucune n'ait écrit. Désormais le contrôle et l'enregistrement sont UNE SEULE instruction SQL
// (INSERT … SELECT … WHERE compte < max). D1 traite les requêtes d'une base une à la fois (documentation Cloudflare : « single-threaded,
// processes queries one at a time »), donc une instruction unique est indivisible : au plus `max` créneaux sont accordés par fenêtre.
// Le créneau est RÉSERVÉ avant l'action contrôlée (ex. vérification du mot de passe) puis RENDU si l'action réussit.
import { sha256 } from './auth.js';
import { ErreurMetier } from './erreurs.js';

export async function empreinteIp(request, env) {
  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip) return null;
  return (await sha256(((env && env.IP_SALT) || 'champ-de-reserve') + ':' + ip)).slice(0, 32);
}

// Réserve un créneau ou lève une 429. Renvoie l'identifiant du créneau (pour le rendre). N'écrit rien une fois la limite atteinte.
export async function reserver(db, portee, cle, max, minutes, message) {
  const r = await db.prepare(
    "INSERT INTO limites(portee,cle) SELECT ?,? WHERE (SELECT COUNT(*) FROM limites WHERE portee = ? AND cle = ? AND cree_le > datetime('now', ?)) < ?")
    .bind(portee, cle, portee, cle, `-${Math.floor(minutes)} minutes`, max).run();
  if (r.meta.changes !== 1) throw new ErreurMetier(message, 429);
  return r.meta.last_row_id;
}
export const rendre = (db, id) => db.prepare('DELETE FROM limites WHERE id = ?').bind(id).run();

// Même principe pour le plafond par identifiant (table historique `tentatives_connexion`, aussi utilisée par le suivi public).
export async function reserverTentative(db, identifiant, max, message, minutes = 15) {
  const r = await db.prepare(
    "INSERT INTO tentatives_connexion(identifiant) SELECT ? WHERE (SELECT COUNT(*) FROM tentatives_connexion WHERE identifiant = ? AND cree_le > datetime('now', ?)) < ?")
    .bind(identifiant, identifiant, `-${Math.floor(minutes)} minutes`, max).run();
  if (r.meta.changes !== 1) throw new ErreurMetier(message, 429);
  return r.meta.last_row_id;
}
export const rendreTentative = (db, id) => db.prepare('DELETE FROM tentatives_connexion WHERE id = ?').bind(id).run();

// Ensemble de créneaux à réserver ensemble : si l'un est refusé, ceux déjà pris sont rendus (la tentative n'a pas eu lieu).
// `etapes` : liste de [type, ...arguments] avec type 'limite' (portee, cle, max, minutes) ou 'tentative' (identifiant, max).
export async function reserverTout(db, etapes, message) {
  const pris = [];
  const annuler = async () => { for (const p of pris) await (p.t === 'limite' ? rendre : rendreTentative)(db, p.id); };
  try {
    for (const [type, ...a] of etapes) {
      if (type === 'limite') pris.push({ t: 'limite', id: await reserver(db, a[0], a[1], a[2], a[3], message) });
      else pris.push({ t: 'tentative', id: await reserverTentative(db, a[0], a[1], message) });
    }
  } catch (e) { await annuler(); throw e; }
  return { rendre: annuler }; // à appeler quand l'action contrôlée réussit (connexion valide, référence de suivi correcte)
}

// Purge périodique : tentatives et compteurs de plus d'un jour, sessions expirées.
export async function purger(db) {
  const a = await db.prepare("DELETE FROM limites WHERE cree_le < datetime('now','-1 day')").run();
  const b = await db.prepare("DELETE FROM tentatives_connexion WHERE cree_le < datetime('now','-1 day')").run();
  const c = await db.prepare("DELETE FROM sessions WHERE expire_le < datetime('now')").run();
  return { limites: a.meta.changes, tentatives: b.meta.changes, sessions: c.meta.changes };
}
