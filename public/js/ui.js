// Aides d'affichage communes : échappement, nombres, dates dynamiques, badges, tableaux, fenêtres.
export const $ = (s, r = document) => r.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const nb = (n) => Number(n).toLocaleString('fr-FR');
// Unité de vente : kg et unité (pluriel géré) ; toute autre unité définie par Fleurichamps est affichée telle quelle.
export const unite = (u, n) => (u === 'kg' ? 'kg' : u === 'unité' || !u ? (Number(n) > 1 ? 'unités' : 'unité') : u);

// ---------- Dates : tout est calculé à partir de la date du jour, rien n'est figé
const J = 86400000;
const minuit = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const dateCourte = (iso) => (iso ? new Date(iso + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
// Horodatages du serveur : « AAAA-MM-JJ HH:MM:SS » en UTC.
export const horodatage = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
export const jourHorodatage = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const joursRestants = (iso, auj = new Date()) => (iso ? Math.round((new Date(iso + 'T00:00:00') - minuit(auj)) / J) : null);
export function delai(iso, auj = new Date()) {
  const j = joursRestants(iso, auj);
  if (j === null) return 'Date à préciser par la ferme';
  const d = dateCourte(iso);
  if (j < 0) return `Date prévue dépassée (${d}) — à confirmer par la ferme`;
  if (j === 0) return `Prévue aujourd'hui (${d})`;
  if (j === 1) return `Demain (${d})`;
  if (j < 60) return `Dans ${j} jours (${d})`;
  return `Dans environ ${Math.round(j / 30)} mois (${d})`;
}
export const dispo = (a, auj) => (a.qte_reelle > 0 ? 'Disponible maintenant' : delai(a.date_dispo_prevue, auj)) + (a.date_dispo_fin ? ` · jusqu'au ${dateCourte(a.date_dispo_fin)}` : '');

// ---------- Statuts et badges
export const SL = { en_attente: 'En attente', confirmee: 'Confirmée', rejetee: 'Rejetée', annulee: 'Annulée', livree: 'Livrée' };
export const AL = { brouillon: 'Brouillon', proposee: 'Proposée', publiee: 'Publiée', suspendue: 'Suspendue', close: 'Clôturée' };
export const pill = (s) => `<span class="s ${esc(s)}">${esc(SL[s] || s)}</span>`;
export const pillA = (s) => `<span class="s ${esc(s)}">${esc(AL[s] || s)}</span>`;
export function badges(a, seuil = 15, auj = new Date()) {
  const b = [];
  if (a.qte_restante === 0) b.push(['complet', 'Entièrement réservé']);
  else if (a.qte_restante <= a.qte_annoncee * seuil / 100) b.push(['presque', 'Stock presque réservé']);
  else b.push(['ouvert', 'Réservations ouvertes']);
  const j = joursRestants(a.date_dispo_prevue, auj);
  if (a.qte_reelle > 0) b.push(['dispo', 'Production disponible']);
  else if (j !== null && j <= 60) b.push(['bientot', j < 0 ? 'Date prévue dépassée' : 'Production bientôt disponible']);
  return `<div class="bw">${b.map(([c, t]) => `<span class="bd ${c}">${t}</span>`).join('')}</div>`;
}
export const barre = (a) => `<div class="bar"><i class="c" data-w="${Math.min(100, (a.qte_confirmee ?? 0) / Math.max(1, a.qte_annoncee) * 100)}"></i><i class="b" data-w="${Math.min(100, (a.qte_en_attente ?? 0) / Math.max(1, a.qte_annoncee) * 100)}"></i></div>`;
// La barre publique ne distingue pas attente/confirmé (donnée interne) : une seule portion « réservé ».
export const barrePublique = (a) => `<div class="bar"><i class="c" data-w="${Math.min(100, a.qte_reservee / Math.max(1, a.qte_annoncee) * 100)}"></i></div>`;
// CSP : aucun attribut de style dans le HTML ; les largeurs sont appliquées après coup par le DOM.
export const appliquerLargeurs = (racine) => racine.querySelectorAll('[data-w]').forEach((e) => { e.style.width = e.dataset.w + '%'; });

// ---------- Composants
export const tbl = (h, rows, foot = '') => `<div class="sc"><table class="tb"><thead><tr>${h.map((x) => `<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td data-l="${esc(h[i])}">${c}</td>`).join('')}</tr>`).join('')}</tbody>${foot}</table></div>`;
export const kp = (l) => `<div class="kp">${l.map(([n, t]) => `<div><b>${esc(n)}</b>${esc(t)}</div>`).join('')}</div>`;
export const champ = (id, label, val = '', opts = {}) => `<label for="${id}">${esc(label)}</label><input id="${id}" value="${esc(val)}" ${Object.entries(opts).map(([k, v]) => `${k}="${esc(v)}"`).join(' ')}>`;
export const zone = (id, label, val = '', rows = 2) => `<label for="${id}">${esc(label)}</label><textarea id="${id}" rows="${rows}">${esc(val)}</textarea>`;
export function toast(m) {
  const t = $('#ts'); t.innerHTML = `<div class="t" role="status">${esc(m)}</div>`;
  clearTimeout(toast.h); toast.h = setTimeout(() => { t.innerHTML = ''; }, 3500);
}
export const modal = (html) => { $('#md').innerHTML = `<div class="mbg" data-act="fermer-fond"><div class="mc" role="dialog" aria-modal="true">${html}</div></div>`; const f = $('#md input,#md textarea,#md button'); if (f) f.focus(); };
export const fermer = () => { $('#md').innerHTML = ''; };
export const val = (id) => { const e = document.getElementById(id); return e ? e.value.trim() : ''; };
export const erreurHtml = (m, retry = true) => `<div class="er" role="alert">${esc(m)}</div>${retry ? '<button class="btn ln" data-act="recharger">Réessayer</button>' : ''}`;

// Frise de suivi à partir du statut réel (et de « prête »), pas d'une simulation.
export function frise(r, dispoReel = false) {
  const o = (t) => ({ t, c: 'ok' }), c = (t) => ({ t, c: 'cur' }), w = (t) => ({ t, c: '' });
  const s = r.statut;
  let l;
  if (s === 'en_attente') l = [o('Demande envoyée'), c('En attente de validation'), w('Confirmée ou rejetée'), w('Produit disponible'), w('Commande livrée')];
  else if (s === 'rejetee') l = [o('Demande envoyée'), o('En attente de validation'), { t: 'Réservation rejetée', c: 'ko' }];
  else if (s === 'annulee') l = [o('Demande envoyée'), { t: 'Réservation annulée', c: 'ko' }];
  else { const d = r.prete || dispoReel || s === 'livree'; l = [o('Demande envoyée'), o('En attente de validation'), o('Réservation confirmée'), d ? o('Produit disponible') : c('Produit disponible'), s === 'livree' ? o('Commande livrée') : d ? c('Commande livrée') : w('Commande livrée')]; }
  return `<ul class="tl">${l.map((x) => `<li class="${x.c}">${esc(x.t)}</li>`).join('')}</ul>`;
}

// Boutons d'un formulaire : Annuler (avec avertissement si des saisies seraient perdues) et Enregistrer. `modal` : Annuler ferme la fenêtre.
export const barreForm = (libelle = 'Enregistrer les modifications', modal = true) =>
  `<div class="barre-form"><button class="btn ln" type="button" data-act="${modal ? 'fermer' : 'annuler-form'}">Annuler</button><button class="btn" type="submit">${esc(libelle)}</button></div>`;
