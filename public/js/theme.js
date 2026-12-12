// Thème d'affichage : clair, sombre ou automatique (préférence du système). Le choix est gardé dans le navigateur (survit à la
// déconnexion) ET dans le compte si l'utilisateur est connecté (retrouvé sur un autre appareil). Changement immédiat, sans rechargement.
import { api } from './api.js';
import { etat } from './etat.js';
import { esc } from './ui.js';

const CLE = 'cdr-theme', VALEURS = ['auto', 'clair', 'sombre'];
export const LIBELLES = { auto: 'Automatique (réglage du téléphone)', clair: 'Clair', sombre: 'Sombre' };
export const lire = () => { try { const v = localStorage.getItem(CLE); return VALEURS.includes(v) ? v : 'auto'; } catch { return 'auto'; } };
const sauver = (t) => { try { localStorage.setItem(CLE, t); } catch { /* stockage indisponible : le choix vaut pour cette page seulement */ } };
const sombreSysteme = () => !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);

export function appliquer(t = lire()) {
  const r = document.documentElement;
  if (t === 'clair' || t === 'sombre') r.setAttribute('data-theme', t); else r.removeAttribute('data-theme');
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', t === 'sombre' || (t !== 'clair' && sombreSysteme()) ? '#0f1a13' : '#147A37');
  const sel = document.getElementById('theme-sel'); if (sel) sel.value = t;
  for (const i of document.querySelectorAll('input[name="theme"]')) i.checked = i.value === t;
}
// Choix de l'utilisateur : appliqué tout de suite, mémorisé localement, puis enregistré sur le compte (au mieux : hors ligne, le local suffit).
export async function choisir(t) {
  if (!VALEURS.includes(t)) return;
  sauver(t); appliquer(t);
  if (etat.user) { try { await api('/api/moi/theme', { methode: 'PUT', corps: { theme: t } }); } catch { /* le choix reste appliqué localement */ } }
}
// À la connexion / au chargement : le thème du compte prime ; sinon un choix local explicite est enregistré sur le compte.
export async function accorderAvecCompte(user) {
  if (!user) return;
  if (VALEURS.includes(user.theme)) { sauver(user.theme); appliquer(user.theme); }
  else if (lire() !== 'auto') { try { await api('/api/moi/theme', { methode: 'PUT', corps: { theme: lire() } }); } catch { /* sera retenté au prochain choix */ } }
}
// En mode automatique, suit le changement de réglage du système en direct.
export function suivreSysteme() {
  if (!window.matchMedia) return;
  const q = window.matchMedia('(prefers-color-scheme: dark)'), f = () => { if (lire() === 'auto') appliquer('auto'); };
  if (q.addEventListener) q.addEventListener('change', f); else if (q.addListener) q.addListener(f);
}
export const selecteurHtml = () => `<label class="sr" for="theme-sel">Thème d'affichage</label><select id="theme-sel" data-in="theme-select" aria-label="Thème d'affichage">${VALEURS.map((v) => `<option value="${v}" ${lire() === v ? 'selected' : ''}>${v === 'auto' ? '🌓 Auto' : v === 'clair' ? '☀️ Clair' : '🌙 Sombre'}</option>`).join('')}</select>`;
export const blocApparence = () => `<div class="cd"><h3>Apparence</h3><p class="sm mu">Choisissez l'affichage. Le changement est immédiat et conservé${etat.user ? ' sur votre compte' : ' sur cet appareil'}.</p>
<div class="choix" role="radiogroup" aria-label="Thème d'affichage">${VALEURS.map((v) => `<label><input type="radio" name="theme" value="${v}" data-in="theme-radio" ${lire() === v ? 'checked' : ''}>${esc(LIBELLES[v])}</label>`).join('')}</div></div>`;
