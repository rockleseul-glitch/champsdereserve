// Photos des annonces : stockage Cloudflare R2 (binding PHOTOS), références durables dans D1 (table annonce_photos).
// Les clés secrètes R2 n'existent jamais côté navigateur : le navigateur envoie le fichier au Worker, qui le valide puis l'écrit
// dans R2 via le binding. Les images sont servies par le Worker (/api/photos/ID/mini|grand) avec des en-têtes stricts.
import { ErreurMetier } from './erreurs.js';
import { analyser, LIMITES, extension } from './images.js';
import { nettoyerMetadonnees, metadonneesRestantes } from './metadonnees.js';
import { peut } from './permissions.js';

const chemin = (id, mini) => `/api/photos/${id}/${mini ? 'mini' : 'grand'}`;
const MSG_R2 = "Le stockage des photos (R2) n'est pas configuré sur ce serveur.";

// Met à jour la photo « historique » de l'annonce (photo_url) pour qu'elle suive la photo principale téléversée.
// Une adresse saisie à la main (/img/… ou https) n'est jamais écrasée ; l'interface affiche de toute façon photos[] en priorité.
const synchroniser = (db, annonceId) => db.prepare(
  `UPDATE annonces SET photo_url = CASE
     WHEN EXISTS (SELECT 1 FROM annonce_photos WHERE annonce_id = ? AND principale = 1) AND (photo_url IS NULL OR photo_url LIKE '/api/photos/%')
       THEN (SELECT '/api/photos/' || id || '/' || CASE WHEN cle_mini IS NULL THEN 'grand' ELSE 'mini' END FROM annonce_photos WHERE annonce_id = ? AND principale = 1)
     WHEN NOT EXISTS (SELECT 1 FROM annonce_photos WHERE annonce_id = ? AND principale = 1) AND photo_url LIKE '/api/photos/%' THEN NULL
     ELSE photo_url END
   WHERE id = ?`).bind(annonceId, annonceId, annonceId, annonceId);

// Ajoute `photos: [{id, largeur, hauteur, principale, mini, grand}]` (principale en premier) à chaque annonce.
export async function attacher(db, annonces) {
  const ids = annonces.map((a) => a.id);
  const parAnnonce = new Map();
  if (ids.length) {
    const l = (await db.prepare(`SELECT id, annonce_id, largeur, hauteur, principale, cle_mini FROM annonce_photos WHERE annonce_id IN (${ids.map(() => '?').join(',')}) ORDER BY principale DESC, id`).bind(...ids).all()).results;
    for (const p of l) (parAnnonce.get(p.annonce_id) || parAnnonce.set(p.annonce_id, []).get(p.annonce_id)).push({ id: p.id, largeur: p.largeur, hauteur: p.hauteur, principale: !!p.principale, mini: chemin(p.id, !!p.cle_mini), grand: chemin(p.id, false) });
  }
  for (const a of annonces) a.photos = parAnnonce.get(a.id) || [];
  return annonces;
}
export const photosAnnonce = async (db, annonceId) => (await attacher(db, [{ id: annonceId }]))[0].photos;

async function supprimerR2(db, env, cles) {
  const l = cles.filter(Boolean);
  if (!l.length) return;
  try { await env.PHOTOS.delete(l); }
  catch { for (const c of l) await db.prepare('INSERT OR IGNORE INTO r2_a_purger(cle) VALUES (?)').bind(c).run(); } // réessayé par la tâche planifiée
}

const octetsDe = async (f, nom) => { if (!f || typeof f === 'string' || typeof f.arrayBuffer !== 'function') throw new ErreurMetier(`Fichier manquant (${nom}).`); return new Uint8Array(await f.arrayBuffer()); };

// POST multipart : `grand` (obligatoire), `mini` (conseillé, même format), `remplace` (id d'une photo à remplacer), `principale` ("1").
export async function televerser(db, env, user, annonceId, request) {
  if (!env.PHOTOS) throw new ErreurMetier(MSG_R2, 503);
  if (!(request.headers.get('Content-Type') || '').startsWith('multipart/form-data')) throw new ErreurMetier('Format non accepté : envoi de fichier attendu.', 415);
  const len = Number(request.headers.get('Content-Length') || 0);
  if (!(len > 0)) throw new ErreurMetier('Taille de l\'envoi inconnue.', 411);
  if (len > LIMITES.maxRequete) throw new ErreurMetier('Envoi trop volumineux.', 413);
  const a = await db.prepare('SELECT id, statut FROM annonces WHERE id = ?').bind(annonceId).first();
  if (!a) throw new ErreurMetier('Annonce introuvable.', 404);
  if (a.statut === 'close') throw new ErreurMetier('Une annonce clôturée ne peut plus être modifiée.', 409);
  let form; try { form = await request.formData(); } catch { throw new ErreurMetier('Envoi invalide.'); }
  // Validation du fichier reçu (format, taille, dimensions, contenu actif), puis SUPPRESSION DES MÉTADONNÉES côté serveur (EXIF/GPS, XMP,
  // commentaires…) : seuls les octets nettoyés sont stockés. Le résultat est revalidé, puis contrôlé : plus aucune métadonnée ne doit rester.
  const traiter = (brut, opts) => {
    const v = analyser(brut, opts), n = nettoyerMetadonnees(brut, v.type);
    const octets = n.octets, apres = octets === brut ? v : analyser(octets, opts);
    if (apres.type !== v.type || apres.largeur !== v.largeur || apres.hauteur !== v.hauteur) throw new ErreurMetier(`Image refusée (${opts.nom}) : le nettoyage a modifié l'image.`, 415);
    if (metadonneesRestantes(octets, v.type).length) throw new ErreurMetier(`Image refusée (${opts.nom}) : métadonnées non supprimables.`, 415);
    return { octets, info: apres, retire: n.retire };
  };
  const tg = traiter(await octetsDe(form.get('grand'), 'photo'), { maxOctets: LIMITES.octetsGrand, nom: 'photo' });
  const bgrand = tg.octets, g = tg.info;
  let m = null, bmini = null, retire = tg.retire;
  if (form.get('mini')) {
    const tm = traiter(await octetsDe(form.get('mini'), 'miniature'), { maxOctets: LIMITES.octetsMini, maxCote: LIMITES.coteMini, nom: 'miniature' });
    bmini = tm.octets; m = tm.info; retire = [...new Set([...retire, ...tm.retire])].sort();
    if (m.type !== g.type) throw new ErreurMetier('La miniature et la photo doivent avoir le même format.');
  }
  let ancienne = null;
  if (form.get('remplace')) {
    ancienne = await db.prepare('SELECT id, cle_grand, cle_mini, principale FROM annonce_photos WHERE id = ? AND annonce_id = ?').bind(Number(form.get('remplace')), annonceId).first();
    if (!ancienne) throw new ErreurMetier('Photo à remplacer introuvable.', 404);
  }
  const ext = extension(g.type), base = `annonces/${annonceId}/${crypto.randomUUID()}`;
  const cleG = `${base}-grand.${ext}`, cleM = m ? `${base}-mini.${ext}` : null;
  const http = { httpMetadata: { contentType: g.type, cacheControl: 'public, max-age=31536000, immutable' } };
  try {
    await env.PHOTOS.put(cleG, bgrand, http);
    if (cleM) await env.PHOTOS.put(cleM, bmini, http);
  } catch (e) { await supprimerR2(db, env, [cleG, cleM]); console.error('R2 put', e); throw new ErreurMetier('Le stockage des photos est momentanément indisponible. Réessayez.', 502); }

  const colonnes = 'annonce_id,cle_grand,cle_mini,type_mime,largeur,hauteur,octets,principale,auteur_id';
  const valeurs = [annonceId, cleG, cleM, g.type, g.largeur, g.hauteur, g.octets + (m ? m.octets : 0)];
  let res;
  try {
    if (ancienne) {
      res = await db.batch([
        db.prepare('UPDATE annonce_photos SET principale = 0 WHERE id = ?').bind(ancienne.id),
        db.prepare(`INSERT INTO annonce_photos(${colonnes}) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM annonce_photos WHERE id = ?)`).bind(...valeurs, ancienne.principale, user.id, ancienne.id),
        db.prepare('DELETE FROM annonce_photos WHERE id = ?').bind(ancienne.id),
        synchroniser(db, annonceId),
      ]);
    } else {
      const demandee = String(form.get('principale') || '') === '1';
      res = await db.batch([
        demandee ? db.prepare('UPDATE annonce_photos SET principale = 0 WHERE annonce_id = ? AND (SELECT COUNT(*) FROM annonce_photos WHERE annonce_id = ?) < ?').bind(annonceId, annonceId, LIMITES.maxParAnnonce) : db.prepare('SELECT 1'),
        db.prepare(`INSERT INTO annonce_photos(${colonnes}) SELECT ?,?,?,?,?,?,?, CASE WHEN ? = 1 OR NOT EXISTS (SELECT 1 FROM annonce_photos WHERE annonce_id = ? AND principale = 1) THEN 1 ELSE 0 END, ?
           WHERE (SELECT COUNT(*) FROM annonce_photos WHERE annonce_id = ?) < ?`).bind(...valeurs, demandee ? 1 : 0, annonceId, user.id, annonceId, LIMITES.maxParAnnonce),
        synchroniser(db, annonceId),
      ]);
    }
  } catch (e) { await supprimerR2(db, env, [cleG, cleM]); throw e; }
  const inseree = res[1].meta.changes === 1; // l'insertion est la 2ᵉ instruction dans les deux cas
  if (!inseree) {
    await supprimerR2(db, env, [cleG, cleM]);
    throw new ErreurMetier(ancienne ? 'La photo à remplacer vient d\'être supprimée.' : `Maximum ${LIMITES.maxParAnnonce} photos par annonce.`, 409);
  }
  if (ancienne) await supprimerR2(db, env, [ancienne.cle_grand, ancienne.cle_mini]);
  const id = (await db.prepare('SELECT id FROM annonce_photos WHERE cle_grand = ?').bind(cleG).first()).id;
  return { id, annonce_id: annonceId, largeur: g.largeur, hauteur: g.hauteur, type: g.type, remplace: ancienne ? ancienne.id : null, metadonnees_retirees: retire };
}

export async function supprimer(db, env, photoId) {
  const p = await db.prepare('SELECT id, annonce_id, cle_grand, cle_mini FROM annonce_photos WHERE id = ?').bind(photoId).first();
  if (!p) throw new ErreurMetier('Photo introuvable.', 404);
  const res = await db.batch([
    db.prepare('DELETE FROM annonce_photos WHERE id = ?').bind(p.id),
    db.prepare(`UPDATE annonce_photos SET principale = 1 WHERE id = (SELECT MIN(id) FROM annonce_photos WHERE annonce_id = ?)
                AND NOT EXISTS (SELECT 1 FROM annonce_photos WHERE annonce_id = ? AND principale = 1)`).bind(p.annonce_id, p.annonce_id),
    synchroniser(db, p.annonce_id),
  ]);
  if (res[0].meta.changes !== 1) throw new ErreurMetier('Photo déjà supprimée.', 409);
  if (env.PHOTOS) await supprimerR2(db, env, [p.cle_grand, p.cle_mini]);
  return { id: p.id, annonce_id: p.annonce_id };
}

export async function definirPrincipale(db, photoId) {
  const p = await db.prepare('SELECT id, annonce_id FROM annonce_photos WHERE id = ?').bind(photoId).first();
  if (!p) throw new ErreurMetier('Photo introuvable.', 404);
  await db.batch([
    db.prepare('UPDATE annonce_photos SET principale = 0 WHERE annonce_id = ? AND principale = 1').bind(p.annonce_id),
    db.prepare('UPDATE annonce_photos SET principale = 1 WHERE id = ?').bind(p.id),
    synchroniser(db, p.annonce_id),
  ]);
  return { id: p.id, annonce_id: p.annonce_id };
}

const ENTETES = { 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin' };
// Service d'une image. Publique seulement si l'annonce est publiée ; sinon réservée au personnel (photo.gerer / annonce.proposer).
export async function servir(db, env, request, id, variante, user) {
  if (!env.PHOTOS) return new Response(JSON.stringify({ erreur: MSG_R2 }), { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  const row = await db.prepare('SELECT p.cle_grand, p.cle_mini, p.type_mime, a.statut FROM annonce_photos p JOIN annonces a ON a.id = p.annonce_id WHERE p.id = ?').bind(id).first();
  const publique = !!row && row.statut === 'publiee';
  const nonTrouve = () => new Response(JSON.stringify({ erreur: 'Photo introuvable.' }), { status: 404, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  if (!row || (!publique && !(user && (peut(user, 'photo.gerer') || peut(user, 'annonce.proposer'))))) return nonTrouve();
  const obj = await env.PHOTOS.get(variante === 'mini' && row.cle_mini ? row.cle_mini : row.cle_grand);
  if (!obj) return nonTrouve();
  const h = { ...ENTETES, 'Content-Type': row.type_mime, 'Cache-Control': publique ? 'public, max-age=31536000, immutable' : 'private, max-age=60', ...(obj.httpEtag ? { ETag: obj.httpEtag } : {}) };
  if (obj.httpEtag && request.headers.get('If-None-Match') === obj.httpEtag) return new Response(null, { status: 304, headers: h });
  return new Response(obj.body, { status: 200, headers: h });
}

// Tâche planifiée : suppressions R2 à réessayer + objets orphelins (téléversés mais jamais enregistrés en base depuis plus d'une heure).
export async function nettoyer(db, env) {
  if (!env.PHOTOS) return { purgees: 0, orphelins: 0, ignore: 'R2 non configuré' };
  let purgees = 0, orphelins = 0;
  for (const r of (await db.prepare('SELECT cle FROM r2_a_purger ORDER BY cree_le LIMIT 50').all()).results) {
    try { await env.PHOTOS.delete(r.cle); await db.prepare('DELETE FROM r2_a_purger WHERE cle = ?').bind(r.cle).run(); purgees++; }
    catch { await db.prepare('UPDATE r2_a_purger SET tentatives = tentatives + 1 WHERE cle = ?').bind(r.cle).run(); }
  }
  let cursor;
  for (let page = 0; page < 5; page++) {
    const l = await env.PHOTOS.list({ prefix: 'annonces/', limit: 500, cursor });
    for (const o of l.objects) {
      if (Date.now() - new Date(o.uploaded).getTime() < 3600_000) continue;
      const connu = await db.prepare('SELECT 1 AS x FROM annonce_photos WHERE cle_grand = ? OR cle_mini = ?').bind(o.key, o.key).first();
      if (!connu) { try { await env.PHOTOS.delete(o.key); orphelins++; } catch { /* réessayé au prochain passage */ } }
    }
    if (!l.truncated) break;
    cursor = l.cursor;
  }
  return { purgees, orphelins };
}
