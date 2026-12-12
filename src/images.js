// Validation stricte des images téléversées : le serveur ne se fie ni à l'extension, ni au type annoncé par le navigateur.
// Il lit les octets : signature, structure minimale, dimensions réelles, fin de fichier cohérente.
// Formats acceptés : JPEG, PNG, WebP. Refusés : SVG, GIF, HEIC, PDF, et tout fichier qui n'est pas une image complète.
import { ErreurMetier } from './erreurs.js';

export const LIMITES = {
  octetsGrand: 1_500_000, octetsMini: 300_000, // les images sont réduites dans le navigateur avant envoi
  cote: 4000, pixels: 12_000_000, coteMini: 800, maxParAnnonce: 8, maxRequete: 2_200_000,
};
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
export const extension = (type) => EXT[type];

const u16 = (b, i) => (b[i] << 8) | b[i + 1];
const u32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const l16 = (b, i) => b[i] | (b[i + 1] << 8);
const l24 = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const ascii = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n));

function jpeg(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  if (b[b.length - 2] !== 0xff || b[b.length - 1] !== 0xd9) return null; // fin d'image (EOI) obligatoire : pas de données ajoutées
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return i + 9 <= b.length ? { type: 'image/jpeg', hauteur: u16(b, i + 5), largeur: u16(b, i + 7) } : null;
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
    i += 2 + u16(b, i + 2);
  }
  return null;
}
function png(b) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 45 || sig.some((v, k) => b[k] !== v) || u32(b, 8) !== 13 || ascii(b, 12, 4) !== 'IHDR') return null;
  const fin = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]; // chunk IEND, dernier du fichier
  if (fin.some((v, k) => b[b.length - 12 + k] !== v)) return null;
  return { type: 'image/png', largeur: u32(b, 16), hauteur: u32(b, 20) };
}
function webp(b) {
  if (b.length < 30 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return null;
  if (u32le(b, 4) + 8 !== b.length && u32le(b, 4) + 9 !== b.length) return null; // taille RIFF cohérente (rembourrage éventuel)
  const k = ascii(b, 12, 4);
  if (k === 'VP8 ') return b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a ? { type: 'image/webp', largeur: l16(b, 26) & 0x3fff, hauteur: l16(b, 28) & 0x3fff } : null;
  if (k === 'VP8L') return b[20] === 0x2f ? { type: 'image/webp', largeur: 1 + (((b[22] & 0x3f) << 8) | b[21]), hauteur: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | (b[22] >> 6)) } : null;
  if (k === 'VP8X') return { type: 'image/webp', largeur: 1 + l24(b, 24), hauteur: 1 + l24(b, 27) };
  return null;
}
const u32le = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

// Marqueurs de contenu actif cachés dans une image (polyglotte) : défense en profondeur, en plus des en-têtes de service.
const SUSPECTS = ['<script', '<?php', '<html', '<svg', '<iframe', 'javascript:'];
function contenuActif(b) {
  const t = new TextDecoder('latin1').decode(b).toLowerCase();
  return SUSPECTS.some((s) => t.includes(s));
}

// Renvoie { type, largeur, hauteur, octets } ou lève une ErreurMetier explicite.
export function analyser(octets, { maxOctets, maxCote = LIMITES.cote, nom = 'image' } = {}) {
  if (!(octets instanceof Uint8Array) || octets.length === 0) throw new ErreurMetier(`Fichier vide (${nom}).`);
  if (octets.length > (maxOctets || LIMITES.octetsGrand)) throw new ErreurMetier(`Fichier trop volumineux (${nom}) : ${Math.round((maxOctets || LIMITES.octetsGrand) / 1000)} Ko maximum après réduction.`, 413);
  const r = jpeg(octets) || png(octets) || webp(octets);
  if (!r) throw new ErreurMetier(`Format non accepté (${nom}) : JPEG, PNG ou WebP uniquement, fichier complet et valide.`, 415);
  if (!(r.largeur > 0 && r.hauteur > 0) || r.largeur > maxCote || r.hauteur > maxCote || r.largeur * r.hauteur > LIMITES.pixels) throw new ErreurMetier(`Dimensions refusées (${nom}) : ${maxCote} px maximum de chaque côté.`, 413);
  if (contenuActif(octets)) throw new ErreurMetier(`Fichier refusé (${nom}) : contenu suspect.`, 415);
  return { ...r, octets: octets.length };
}
