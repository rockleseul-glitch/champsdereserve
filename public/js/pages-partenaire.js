// Espace partenaire : uniquement ses propres données (le serveur filtre par compte, l'interface ne fait que l'afficher).
import { api } from './api.js';
import { etat, actions, formulaires } from './etat.js';
import { esc, nb, unite, jourHorodatage, horodatage, dispo, pill, frise, kp, champ, zone, val, toast, barreForm, SL } from './ui.js';
import { blocApparence } from './theme.js';
import { catalogue, ficheAnnonce, texteSuite, retrait, telOk } from './pages-public.js';

export const ficheAnnonce_ = (id) => ficheAnnonce(id, true);
const carteResa = (r) => `<div class="cd"><div class="row sb"><b>${esc(r.reference)}</b>${pill(r.statut)}</div>
<p class="sm">${esc(r.titre)} · <b>${nb(r.quantite)}</b> ${esc(unite(r.unite, r.quantite))}<br>Demandée le ${esc(jourHorodatage(r.cree_le))} · Disponibilité : ${esc(dispo(r))}</p><a class="btn ln" href="#p-resa-${esc(r.reference)}">Détails</a></div>`;

const bord = async () => {
  const [res, ann] = await Promise.all([api('/api/partenaire/reservations'), api('/api/annonces')]);
  const n = (s) => res.filter((r) => r.statut === s).length;
  let nt = { notifications: [], non_lues: 0 }; try { nt = await api('/api/partenaire/notifications'); } catch { /* encart facultatif */ }
  const proch = ann.filter((a) => a.date_dispo_prevue).sort((x, y) => x.date_dispo_prevue.localeCompare(y.date_dispo_prevue)).slice(0, 3);
  return `<h2>Bienvenue, ${esc(etat.user.nom)}</h2>${kp([[res.length, 'Réservations'], [n('en_attente'), 'En attente'], [n('confirmee'), 'Confirmées'], [n('livree'), 'Livrées']])}
${nt.notifications.length ? `<div class="cd"><h3>🔔 Notifications${nt.non_lues ? ` (${nt.non_lues})` : ''}</h3><ul class="notif">${nt.notifications.slice(0, 5).map((x) => `<li class="${x.lue ? '' : 'nl'}">${esc(x.texte)}<small>${esc(horodatage(x.cree_le))}</small></li>`).join('')}</ul>${nt.non_lues ? '<button class="btn ln" data-act="p-notif-lues">Tout marquer comme lu</button>' : ''}</div>` : ''}
<div class="cd"><h3>Prochaines disponibilités</h3>${proch.length ? `<ul class="sm">${proch.map((a) => `<li><a class="ul" href="#p-annonce-${a.id}"><b>${esc(a.titre)}</b> · ${esc(dispo(a))}</a></li>`).join('')}</ul>` : '<p class="sm mu m0">Aucune annonce ouverte pour le moment.</p>'}</div>
<a class="btn w" href="#p-catalogue">Voir le catalogue</a>`;
};
const cat = async () => catalogue(await api('/api/annonces'), 'p-');
const enCours = async () => { const l = (await api('/api/partenaire/reservations')).filter((r) => ['en_attente', 'confirmee'].includes(r.statut)); return `<h2>Mes réservations</h2>${l.map(carteResa).join('') || '<p class="mu">Aucune réservation en cours.</p>'}`; };
const histo = async () => { const l = (await api('/api/partenaire/reservations')).filter((r) => ['livree', 'rejetee', 'annulee'].includes(r.statut)); return `<h2>Historique</h2>${l.map(carteResa).join('') || '<p class="mu">Aucun historique.</p>'}`; };

export async function detailReservation(ref) {
  const r = await api('/api/partenaire/reservations/' + ref);
  return `<a class="sm" href="#p-reservations">← Mes réservations</a><div class="cd mt"><div class="row sb"><h2 class="m0">${esc(r.reference)}</h2>${pill(r.statut)}</div>
<dl><dt>Produit</dt><dd>${esc(r.titre)}</dd><dt>Quantité</dt><dd>${nb(r.quantite)} ${esc(unite(r.unite, r.quantite))}</dd><dt>Demande</dt><dd>${esc(horodatage(r.cree_le))}</dd><dt>Disponibilité</dt><dd>${esc(dispo(r))} (prévisionnelle)</dd>
<dt>Retrait</dt><dd>${['confirmee', 'livree'].includes(r.statut) ? esc(retrait(r)) : 'Précisé après confirmation'}</dd></dl>${frise(r)}<p class="nt">${esc(texteSuite(r))}</p>
<h3>Historique</h3><ul class="sm">${r.historique.map((h) => `<li>${esc(horodatage(h.cree_le))} · ${esc(SL[h.nouveau] || h.nouveau)}</li>`).join('')}</ul>
${r.statut === 'en_attente' ? `<button class="btn ko w" data-act="partenaire-annuler" data-ref="${esc(r.reference)}">Annuler ma demande</button>` : r.statut === 'livree' ? `<a class="btn w" href="#p-avis-${esc(r.reference)}">⭐ Donner mon avis sur cette commande</a>` : '<p class="sm mu m0">Pour modifier ou annuler une réservation déjà confirmée, contactez Fleurichamps.</p>'}</div>`;
}
actions['partenaire-annuler'] = async (el) => {
  if (!confirm_(`Annuler la demande ${el.dataset.ref} ? La quantité sera libérée.`)) return;
  await api(`/api/partenaire/reservations/${el.dataset.ref}/annuler`, { methode: 'POST', corps: {} }); toast('Demande annulée.'); etat.rendre();
};
// confirm() natif : volontairement simple et accessible ; isolé pour pouvoir être remplacé.
const confirm_ = (m) => window.confirm(m);

const profil = async () => {
  const p = await api('/api/partenaire/profil');
  return `<h2>Mon profil</h2><form class="cd" data-form="profil">${champ('pn', 'Nom et prénom', p.nom || '', { required: '' })}${champ('pf', 'Structure', p.structure || '')}${champ('pp', 'Promoteur', p.promoteur || '')}${champ('pt', 'Téléphone', p.telephone || '', { type: 'tel', placeholder: '07 07 07 07 07' })}${champ('pe', 'Adresse e-mail pour les notifications (facultatif)', p.email || '', { type: 'email', autocomplete: 'email', maxlength: 254 })}${champ('pl', 'Localité', p.localite || '')}
<p class="sm mu">Identifiant de connexion : ${esc(p.identifiant)}</p>${barreForm('Enregistrer les modifications', false)}</form><a class="cd" href="#p-site"><h3>📍 Position de mon établissement</h3><p class="sm mu m0">Indiquez où se trouve votre exploitation (GPS ou carte). Vous confirmez vous-même la position.</p></a><a class="cd" href="#p-avis"><h3>⭐ Mon avis sur la plateforme</h3><p class="sm mu m0">Donnez votre avis ou signalez un problème.</p></a>${blocApparence()}`;
};
formulaires.profil = async () => {
  const t = val('pt'); if (t && !telOk(t)) throw new Error("Numéro de téléphone invalide (10 chiffres, ou avec l'indicatif du pays).");
  await api('/api/partenaire/profil', { methode: 'PUT', corps: { nom: val('pn'), structure: val('pf'), promoteur: val('pp'), telephone: t, localite: val('pl'), email: val('pe') } });
  etat.user.nom = val('pn') || etat.user.nom; toast('Profil enregistré.'); etat.rendre();
};

export const pages = { partenaire: bord, 'p-catalogue': cat, 'p-reservations': enCours, 'p-historique': histo, 'p-profil': profil };

actions['p-notif-lues'] = async () => { await api('/api/partenaire/notifications/lues', { methode: 'POST', corps: {} }); etat.rendre(); };
