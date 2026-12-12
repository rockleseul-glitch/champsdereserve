// Mots de passe PBKDF2-SHA256 (WebCrypto) ; sessions à jeton aléatoire, stocké uniquement hashé.
const ITER = 100000; // plafond de PBKDF2 sur Cloudflare Workers
const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));

export async function hacher(mdp, selHex) {
  const sel = selHex ? unhex(selHex) : crypto.getRandomValues(new Uint8Array(16));
  const cle = await crypto.subtle.importKey('raw', enc.encode(mdp), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sel, iterations: ITER }, cle, 256);
  return { hash: hex(bits), sel: hex(sel) };
}
function egal(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
export async function verifier(mdp, hash, sel) { return egal((await hacher(mdp, sel)).hash, hash); }
export async function sha256(t) { return hex(await crypto.subtle.digest('SHA-256', enc.encode(t))); }

export async function creerSession(db, utilisateurId) {
  const jeton = hex(crypto.getRandomValues(new Uint8Array(32)));
  await db.prepare("INSERT INTO sessions(jeton_hash,utilisateur_id,expire_le) VALUES (?,?,datetime('now','+7 days'))")
    .bind(await sha256(jeton), utilisateurId).run();
  return jeton;
}
export function cookieSession(jeton, maxAge = 604800) {
  return `session=${jeton}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}
export function jetonDepuisRequete(request) {
  const m = /(?:^|;\s*)session=([a-f0-9]{64})/.exec(request.headers.get('Cookie') || '');
  return m ? m[1] : null;
}
// Permissions relues en base à chaque requête : une révocation s'applique immédiatement.
export async function utilisateurCourant(db, request) {
  const jeton = jetonDepuisRequete(request);
  if (!jeton) return null;
  const u = await db.prepare(
    `SELECT u.id, u.nom, u.identifiant, u.role_id, u.theme, u.principal, u.delegue_superviseurs, r.code AS role FROM sessions s
     JOIN utilisateurs u ON u.id = s.utilisateur_id JOIN roles r ON r.id = u.role_id
     WHERE s.jeton_hash = ? AND s.expire_le > datetime('now') AND u.actif = 1 AND u.en_attente = 0`).bind(await sha256(jeton)).first();
  if (!u) return null;
  const p = await db.prepare('SELECT permission FROM role_permissions WHERE role_id = ?').bind(u.role_id).all();
  u.permissions = p.results.map((r) => r.permission);
  return u;
}
