// Validations partagées par l'API. Le serveur ne fait jamais confiance aux contrôles de l'interface.

export const INDICATIF_DEFAUT = '225'; // Côte d'Ivoire

// Normalise un numéro en +<indicatif><numéro>. Un numéro à 10 chiffres sans indicatif est
// considéré comme un numéro ivoirien (+225). Renvoie '' si le numéro n'est pas plausible.
export function telephone(v) {
  let s = String(v ?? '').replace(/[^\d+]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  const plus = s.startsWith('+');
  const chiffres = s.replace(/\D/g, '');
  let complet;
  if (plus) complet = chiffres;
  else if (chiffres.length === 10) complet = INDICATIF_DEFAUT + chiffres; // 07 07 07 07 07 → +225 07 07 07 07 07
  else if (chiffres.length >= 11) complet = chiffres; // indicatif déjà saisi sans « + »
  else return '';
  return complet.length >= 11 && complet.length <= 15 ? '+' + complet : '';
}

// Date ISO AAAA-MM-JJ réelle (refuse le 2027-02-31). Renvoie null si vide, NaN-like (undefined) si invalide.
export function dateIso(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : undefined;
}

// Photo : chemin du site (/img/...) ou URL https. Rien d'autre (pas de data:, javascript:...).
export function urlPhoto(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (s.length > 500) return undefined;
  if (/^\/img\/[A-Za-z0-9._\-\/]+$/.test(s) && !s.includes('..')) return s;
  try { const u = new URL(s); return u.protocol === 'https:' ? u.toString() : undefined; } catch { return undefined; }
}
