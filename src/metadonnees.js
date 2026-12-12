// Suppression des métadonnées des images CÔTÉ SERVEUR, avant tout stockage (phase 6.1).
// Pourquoi : un fichier envoyé directement à l'API (sans passer par l'interface) peut contenir des coordonnées GPS (EXIF), un XMP,
// des commentaires, une miniature intégrée… La réduction dans le navigateur n'est pas une garantie : le serveur ne s'y fie pas.
// Méthode : réécriture au niveau du CONTENEUR (aucun re-encodage, aucune perte de qualité, pixels identiques) ; on ne recopie que
// les segments/blocs nécessaires à l'affichage (liste blanche), tout le reste est écarté.
//   JPEG : on garde JFIF (sans miniature), le profil ICC et le marqueur Adobe (couleurs) ; on retire tous les autres APPn
//          (EXIF/GPS, XMP, IPTC, Photoshop, MPF…), les commentaires (COM) et toute donnée après la fin d'image.
//   PNG  : on garde les blocs d'image et de couleur ; on retire eXIf, tEXt, zTXt, iTXt, tIME, pHYs, blocs privés/inconnus.
//   WebP : on garde l'image, l'alpha, l'animation et le profil ICC ; on retire EXIF et XMP et on corrige l'en-tête VP8X.
// Limite connue : l'orientation EXIF (photo prise en portrait) est retirée avec le reste ; l'interface l'applique déjà avant l'envoi
// (réduction dans le navigateur). Un envoi direct à l'API d'une photo orientée par EXIF peut donc s'afficher couchée.
import { ErreurMetier } from './erreurs.js';

const u16 = (b, i) => (b[i] << 8) | b[i + 1];
const u32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u32le = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const ascii = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n));
const invalide = () => new ErreurMetier('Image invalide : structure illisible, fichier refusé.', 415);
const assembler = (morceaux) => { let n = 0; for (const m of morceaux) n += m.length; const o = new Uint8Array(n); let p = 0; for (const m of morceaux) { o.set(m, p); p += m.length; } return o; };

const NOM_APP = (m) => (m === 0xe1 ? 'exif_ou_xmp' : m === 0xed ? 'iptc' : m === 0xfe ? 'commentaire' : m === 0xe2 ? 'mpf_ou_autre' : 'segment_app');

function jpeg(b) {
  const out = [b.subarray(0, 2)], retire = new Set();
  let i = 2, fini = false;
  while (i < b.length) {
    if (b[i] !== 0xff) throw invalide();
    while (i + 1 < b.length && b[i + 1] === 0xff) i++; // octets de remplissage
    const m = b[i + 1];
    if (m === undefined) throw invalide();
    if (m === 0xd9) { out.push(b.subarray(i, i + 2)); i += 2; fini = true; break; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { out.push(b.subarray(i, i + 2)); i += 2; continue; }
    if (i + 4 > b.length) throw invalide();
    const len = u16(b, i + 2);
    if (len < 2 || i + 2 + len > b.length) throw invalide();
    const seg = b.subarray(i, i + 2 + len), data = seg.subarray(4);
    let garde = true, remplace = null;
    if (m >= 0xe0 && m <= 0xef) {
      if (m === 0xe0 && ascii(data, 0, 5) === 'JFIF\0') {
        const miniature = data.length >= 14 && (data[12] !== 0 || data[13] !== 0) || data.length > 14;
        if (miniature) { remplace = new Uint8Array(18); remplace.set([0xff, 0xe0, 0, 16], 0); remplace.set(data.subarray(0, 12), 4); /* identifiant, version, unité, densités */ retire.add('miniature_jfif'); }
      } else if (m === 0xe2 && ascii(data, 0, 12) === 'ICC_PROFILE\0') { /* profil de couleur : conservé */ }
      else if (m === 0xee && ascii(data, 0, 5) === 'Adobe') { /* transformation des couleurs : conservée */ }
      else { garde = false; retire.add(NOM_APP(m)); }
    } else if (m === 0xfe) { garde = false; retire.add('commentaire'); }
    if (garde) out.push(remplace || seg);
    i += 2 + len;
    if (m === 0xda) { // données de balayage : recopiées telles quelles jusqu'au prochain vrai marqueur
      let j = i;
      while (j < b.length) {
        if (b[j] === 0xff) {
          const n = b[j + 1];
          if (n === 0x00 || (n >= 0xd0 && n <= 0xd7)) { j += 2; continue; }
          if (n === 0xff) { j += 1; continue; }
          break;
        }
        j++;
      }
      if (j >= b.length) throw invalide();
      out.push(b.subarray(i, j)); i = j;
    }
  }
  if (!fini) throw invalide();
  if (i < b.length) retire.add('donnees_apres_image');
  return { octets: assembler(out), retire };
}

const PNG_GARDE = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'bKGD', 'cICP', 'mDCV', 'cLLI', 'acTL', 'fcTL', 'fdAT']);
const PNG_NOM = { eXIf: 'exif', tEXt: 'texte', zTXt: 'texte', iTXt: 'texte_xmp', tIME: 'date_modification', pHYs: 'resolution' };
function png(b) {
  const out = [b.subarray(0, 8)], retire = new Set();
  let i = 8, fini = false;
  while (i + 12 <= b.length) {
    const len = u32(b, i), type = ascii(b, i + 4, 4), total = 12 + len;
    if (len > 0x7fffffff || i + total > b.length) throw invalide();
    if (PNG_GARDE.has(type)) out.push(b.subarray(i, i + total)); else retire.add(PNG_NOM[type] || 'bloc_auxiliaire');
    i += total;
    if (type === 'IEND') { fini = true; break; }
  }
  if (!fini) throw invalide();
  if (i < b.length) retire.add('donnees_apres_image');
  return { octets: assembler(out), retire };
}

const WEBP_GARDE = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
function webp(b) {
  const retire = new Set(), garde = [];
  let i = 12;
  while (i + 8 <= b.length) {
    const type = ascii(b, i, 4), len = u32le(b, i + 4), total = 8 + len + (len & 1);
    if (i + 8 + len > b.length) throw invalide();
    const bloc = b.subarray(i, Math.min(i + total, b.length));
    if (WEBP_GARDE.has(type)) garde.push(type === 'VP8X' ? bloc.slice() : bloc);
    else retire.add(type === 'EXIF' ? 'exif' : type === 'XMP ' ? 'xmp' : 'bloc_inconnu');
    i += total;
  }
  // En-tête VP8X : on éteint les indicateurs EXIF (0x08) et XMP (0x04) puisque ces blocs ne sont plus là.
  if (garde.length && ascii(garde[0], 0, 4) === 'VP8X') { garde[0][8] &= ~0x0c; }
  const contenu = assembler(garde);
  const sortie = new Uint8Array(12 + contenu.length);
  sortie.set(b.subarray(0, 4), 0); sortie.set(b.subarray(8, 12), 8); sortie.set(contenu, 12);
  const taille = sortie.length - 8;
  sortie[4] = taille & 0xff; sortie[5] = (taille >> 8) & 0xff; sortie[6] = (taille >> 16) & 0xff; sortie[7] = (taille >>> 24) & 0xff;
  return { octets: sortie, retire };
}

// Renvoie { octets, retire: [catégories retirées] }. `octets` est identique à l'entrée si rien n'a été retiré.
export function nettoyerMetadonnees(octets, type) {
  const r = type === 'image/jpeg' ? jpeg(octets) : type === 'image/png' ? png(octets) : type === 'image/webp' ? webp(octets) : null;
  if (!r) throw new ErreurMetier('Format non accepté : JPEG, PNG ou WebP uniquement.', 415);
  const identique = r.retire.size === 0 && r.octets.length === octets.length;
  return { octets: identique ? octets : r.octets, retire: [...r.retire].sort() };
}

// Contrôle de défense en profondeur : cherche ce qui ne devrait plus se trouver dans une image nettoyée. Renvoie la liste (vide = propre).
export function metadonneesRestantes(octets, type) {
  try { return nettoyerMetadonnees(octets, type).retire; } catch { return ['illisible']; }
}
