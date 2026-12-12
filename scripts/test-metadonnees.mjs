// Nettoyage des métadonnées d'images : JPEG (base, progressif, ICC, CMYK/Adobe), PNG (texte, XMP, alpha), WebP (avec/sans perte, animé).
// Les fixtures ont été produites par Pillow avec de VRAIES métadonnées (EXIF avec GPS, XMP, commentaires). La comparaison des pixels
// avec Pillow n'est faite que si python3 + Pillow existent : sinon elle est comptée « ignorée » (jamais « réussie »).
import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nettoyerMetadonnees, metadonneesRestantes } from '../src/metadonnees.js';
import { analyser } from '../src/images.js';
let ok = 0, ko = 0, ignores = 0; const verif = (c, n, i = '') => { if (c) ok++; else { ko++; console.log('ÉCHEC :', n, i); } };
const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const contient = (b, s) => Buffer.from(b).includes(Buffer.from(s));
const dossier = new URL('./fixtures/', import.meta.url), tmp = mkdtempSync(join(tmpdir(), 'cdr-img-'));
const avecMeta = readdirSync(dossier).filter((f) => f.startsWith('exif-'));
verif(avecMeta.length >= 9, `${avecMeta.length} fixtures avec métadonnées réelles (JPEG, PNG, WebP et variantes)`);
let pillow = true; try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'pipe' }); } catch { pillow = false; }
for (const f of avecMeta) {
  const t = TYPES[f.split('.').pop()], brut = new Uint8Array(readFileSync(new URL(f, dossier)));
  const avant = analyser(brut, { maxOctets: 5e6 });
  verif(contient(brut, 'MarqueTest') || contient(brut, 'GPS-SECRET') || contient(brut, 'COMMENTAIRE-SECRET') || f.includes('cmyk'), `${f} : l'original contient des métadonnées`);
  const n = nettoyerMetadonnees(brut, t), apres = analyser(n.octets, { maxOctets: 5e6 });
  verif(n.retire.length > 0 && n.octets.length < brut.length, `${f} : métadonnées retirées (${n.retire.join(', ')}), fichier plus léger`);
  verif(!contient(n.octets, 'MarqueTest') && !contient(n.octets, 'GPS-SECRET') && !contient(n.octets, 'COMMENTAIRE-SECRET') && !contient(n.octets, 'Exif\0\0') && !contient(n.octets, 'eXIf') && !contient(n.octets, 'XMP ') && !contient(n.octets, 'tEXt') && !contient(n.octets, 'iTXt'), `${f} : plus aucun GPS, EXIF, XMP ni commentaire dans les octets`);
  verif(apres.type === avant.type && apres.largeur === avant.largeur && apres.hauteur === avant.hauteur, `${f} : image toujours valide, mêmes dimensions (${apres.largeur}×${apres.hauteur})`);
  verif(metadonneesRestantes(n.octets, t).length === 0, `${f} : contrôle « plus de métadonnées » réussi`);
  const encore = nettoyerMetadonnees(n.octets, t); verif(encore.octets === n.octets && encore.retire.length === 0, `${f} : nettoyage idempotent (second passage = aucun changement)`);
  if (f.includes('icc')) verif(contient(n.octets, 'ICC_PROFILE') && !n.retire.includes('mpf_ou_autre'), `${f} : profil de couleur ICC conservé (fidélité des couleurs)`);
  if (f.includes('cmyk')) verif(contient(n.octets, 'Adobe'), `${f} : marqueur Adobe (interprétation CMYK) conservé`);
  if (f.includes('anime')) verif(contient(n.octets, 'ANIM') && contient(n.octets, 'ANMF'), `${f} : animation WebP conservée`);
  if (f.includes('progressif')) verif(Buffer.from(brut).includes(Buffer.from([0xff, 0xc2])) && Buffer.from(n.octets).includes(Buffer.from([0xff, 0xc2])), `${f} : JPEG progressif (plusieurs balayages) : structure conservée`);
  if (pillow) {
    const a = join(tmp, 'a.' + f.split('.').pop()), b = join(tmp, 'b.' + f.split('.').pop()); writeFileSync(a, brut); writeFileSync(b, n.octets);
    const r = execFileSync('python3', ['-c', `
from PIL import Image, ImageChops
x=Image.open('${a}'); y=Image.open('${b}'); n=getattr(x,'n_frames',1); ok=(n==getattr(y,'n_frames',1))
for i in range(n):
    x.seek(i); y.seek(i); ok = ok and ImageChops.difference(x.convert('RGBA'), y.convert('RGBA')).getbbox() is None
print('IDENTIQUES' if ok else 'DIFFERENTS', len(y.getexif()))`], { encoding: 'utf8' }).trim();
    verif(r === 'IDENTIQUES 0', `${f} : pixels identiques (toutes les images) et aucun EXIF vu par Pillow`, r);
  } else ignores++;
}
// Fichiers sans métadonnées et fichiers déjà utilisés par les tests existants : intacts, octet pour octet
for (const f of ['photo.jpg', 'photo.png', 'photo.webp', 'mini.jpg']) { const b = new Uint8Array(readFileSync(new URL(f, dossier))), n = nettoyerMetadonnees(b, TYPES[f.split('.').pop()]); verif(analyser(n.octets, { maxOctets: 5e6 }).largeur > 0 && metadonneesRestantes(n.octets, TYPES[f.split('.').pop()]).length === 0, `${f} : reste valide et propre`); }
// Entrées hostiles : jamais de plantage, refus propre
for (const [nom, b, t] of [['JPEG tronqué', new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x20, 1, 2]), 'image/jpeg'], ['PNG tronqué', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 5]), 'image/png'], ['WebP tronqué', new Uint8Array([82, 73, 70, 70, 4, 0, 0, 0, 87, 69, 66, 80, 69, 88, 73, 70, 255, 255, 255, 127]), 'image/webp']]) {
  let st = 0; try { nettoyerMetadonnees(b, t); } catch (e) { st = e.status; } verif(st === 415, `${nom} : refusé proprement (415)`, String(st));
}
console.log(`\nTests métadonnées : ${ok} réussis, ${ko} échec(s)${ignores ? `, ${ignores} comparaison(s) de pixels IGNORÉE(S) (python3 + Pillow absents : non comptées comme réussies)` : ''}.`); process.exit(ko ? 1 : 0);
