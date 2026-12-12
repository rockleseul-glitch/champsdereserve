// Centre de pilotage (tableau de bord), carte géographique, fiches de sites et saisie de position (GPS ou manuelle).
// Les droits sont décidés par le serveur : ces pages n'affichent que ce que les routes renvoient et n'envoient jamais de rôle ni d'identité de propriétaire.
import { api } from './api.js';
import { etat, actions, formulaires, saisies } from './etat.js';
import { $, esc, nb, tbl, modal, fermer, toast, val, barreForm, horodatage, SL } from './ui.js';
import { creerCarte } from './carte.js';

const STATUT = { actif: 'Actif', desactive: 'Désactivé', en_attente: 'Invitation en attente' };
const CAT = { client: 'Client', fournisseur: 'Fournisseur' };
const SOURCE = { gps: 'GPS du téléphone', manuelle: 'Placée à la main sur la carte' };
const ACTIONS = { connexion: 'Connexion', inscription_partenaire: "Inscription d'un partenaire", consultation_coordonnees: 'Coordonnées consultées', offre_creee: 'Offre créée', offre_modifiee: 'Offre modifiée', creation_lot: 'Lot créé', creation_compte: 'Compte créé', invitation_creee: 'Invitation créée', invitation_renouvelee: 'Invitation renouvelée', invitation_revoquee: 'Invitation révoquée', activation_compte: 'Compte activé',
  compte_active: 'Compte réactivé', compte_desactive: 'Compte désactivé', delegation_accordee: 'Délégation accordée', delegation_retiree: 'Délégation retirée', transfert_principal: 'Statut de principal transféré',
  reinitialisation_demandee: 'Réinitialisation demandée', reinitialisation_lien_genere: 'Lien de réinitialisation généré', reinitialisation_effectuee: 'Mot de passe réinitialisé', parametres_modifies: 'Réglages modifiés',
  position_enregistree: 'Position enregistrée', position_propre_enregistree: 'Position enregistrée par le client', position_retiree: 'Position retirée', position_propre_retiree: 'Position retirée par le client',
  fournisseur_cree: 'Fournisseur créé', fournisseur_modifie: 'Fournisseur modifié', fournisseur_profil_modifie: 'Profil fournisseur modifié par lui-même', avis_plateforme: 'Avis sur la plateforme', avis_reservation: 'Avis sur une réservation', avis_probleme_traite: 'Problème signalé traité',
  reservation_confirmer: 'Réservation confirmée', reservation_rejeter: 'Réservation rejetée', reservation_livrer: 'Réservation livrée', reservation_annuler: 'Réservation annulée', reservation_corriger: 'Quantité corrigée', reservation_disponible: 'Produit disponible' };
const libAction = (a) => ACTIONS[a] || (() => { const t = String(a).replace(/_/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); })();
const num = (v) => Number(v).toFixed(5);
const lienItineraire = (s) => `https://www.google.com/maps/dir/?api=1&destination=${Number(s.latitude)},${Number(s.longitude)}`;
const lienGeo = (s) => `geo:${Number(s.latitude)},${Number(s.longitude)}?q=${Number(s.latitude)},${Number(s.longitude)}`;
const peutGerer = () => !!etat.user && etat.user.permissions.includes('carte.gerer');

// État de la carte conservé d'une page à l'autre (filtres, fond, vue).
const C = { sites: [], sans: [], comptes: { client: { actifs: 0, localises: 0, sans_position: 0 }, fournisseur: { actifs: 0, localises: 0, sans_position: 0 } }, identiques: [], fonds: null, filtres: { regions: [], localites: [] }, totaux: { client: 0, fournisseur: 0 }, cats: { client: true, fournisseur: true }, region: '', localite: '', q: '', vue: 'carte', fond: 'standard', sel: null, carte: null, charge: false };
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const filtrer = () => C.sites.filter((s) => C.cats[s.categorie] && (!C.region || s.region === C.region) && (!C.localite || s.localite === C.localite)
  && (!C.q || [s.nom_site, s.promoteur, s.localite, s.region].some((x) => norm(x).includes(norm(C.q)))));
const filtrerSans = () => C.sans.filter((s) => C.cats[s.categorie] && (!C.region || s.region === C.region) && (!C.localite || s.localite === C.localite) && (!C.q || [s.nom_site, s.localite, s.region].some((x) => norm(x).includes(norm(C.q)))));
// Résumé de localisation : comptes ACTIFS réellement placés / comptes actifs. Un compte sans coordonnées n'est jamais présenté comme localisé.
const resumeLoc = (c) => ['client', 'fournisseur'].map((k) => `${k === 'client' ? 'Clients' : 'Fournisseurs'} : <b>${nb(c[k].localises)}</b> localisé(s) sur ${nb(c[k].actifs)} actif(s)${c[k].sans_position ? ` · <b>${nb(c[k].sans_position)} sans position</b>` : ''}`).join('<br>');
const sansHtml = () => {
  const l = filtrerSans(), dup = C.identiques.length ? `<p class="sm mu">ℹ️ ${nb(C.identiques.length)} position(s) identique(s) partagée(s) par plusieurs comptes (même lieu ou doublon de saisie à vérifier).</p>` : '';
  if (!C.charge) return '';
  if (!C.sans.length) return `<div class="cd pl-pan"><h3>📍 Localisation</h3><p class="sm m0">Tous les comptes clients et fournisseurs actifs ont une position enregistrée.</p>${dup}</div>`;
  return `<div class="cd pl-pan"><h3>⚠️ Localisation incomplète (${nb(l.length)}${l.length !== C.sans.length ? ` sur ${nb(C.sans.length)}` : ''})</h3><p class="sm mu">Ces comptes actifs n'ont <b>pas de coordonnées</b> : ils ne figurent <b>pas</b> sur la carte.</p>${dup}
${l.length ? tbl(['Compte', 'Catégorie', 'Localité', 'Région', 'Action'], l.map((x) => [esc(x.nom_site), esc(CAT[x.categorie]), esc(x.localite || '—'), esc(x.region || '—'), x.hors_carte ? `<span class="mu">Hors zone de la carte (${esc(x.pays)})</span>` : peutGerer() ? `<button type="button" class="btn ln" data-act="carte-placer" data-id="${Number(x.utilisateur_id)}" data-cat="${esc(x.categorie)}" data-nom="${esc(x.nom_site)}" data-loc="${esc(x.localite || '')}">📍 Placer</button>` : '<span class="mu">—</span>'])) : '<p class="mu sm">Aucun compte sans position pour ces filtres.</p>'}</div>`;
};
const fondActif = () => (C.fonds ? { cle: C.fond, ...C.fonds[C.fond] } : null);
async function chargerCarte() {
  const d = await api('/api/superviseur/carte');
  Object.assign(C, { sites: d.sites, sans: d.sans_position || [], comptes: d.comptes || C.comptes, identiques: d.positions_identiques || [], fonds: d.fonds, filtres: d.filtres, totaux: d.totaux, charge: true });
  if (C.sel && !C.sites.some((s) => s.id === C.sel)) C.sel = null;
}

// ---------- Fiche d'un site (panneau, page) ----------
const ficheHtml = (s, complete = false) => `<div class="cd pl-fiche"><div class="row"><h3 class="m0">${esc(s.nom_site)}</h3><span class="pl-cat ${esc(s.categorie)}">${esc(CAT[s.categorie] || s.categorie)}</span></div>
<dl><dt>Promoteur</dt><dd>${esc(s.promoteur || '—')}</dd><dt>Téléphone</dt><dd>${s.telephone ? `<a class="ul" href="tel:${esc(s.telephone)}">${esc(s.telephone)}</a>` : '—'}</dd>
<dt>Localité</dt><dd>${esc(s.localite || '—')}</dd><dt>Région</dt><dd>${esc(s.region || '—')}</dd><dt>Adresse ou description</dt><dd>${esc(s.adresse || '—')}</dd>
<dt>Coordonnées</dt><dd class="pl-mono">${num(s.latitude)}, ${num(s.longitude)}</dd><dt>Statut du compte</dt><dd>${esc(STATUT[s.statut] || s.statut)}</dd>
<dt>Position</dt><dd>${esc(SOURCE[s.source] || s.source)} · vérifiée le ${esc(horodatage(s.verifiee_le))}</dd>${complete ? `<dt>Réservations</dt><dd>${nb(s.nb_reservations || 0)}</dd>` : ''}</dl>
<div class="row mt">${complete ? '' : `<a class="btn" href="#s-site-${Number(s.id)}">Fiche complète</a>`}<a class="btn ln" href="${esc(lienItineraire(s))}" target="_blank" rel="noopener noreferrer">🧭 Itinéraire</a><a class="btn ln" href="${esc(lienGeo(s))}">Ouvrir dans une application de cartes</a></div></div>`;

// ---------- Tableau de bord ----------
const COUL = { en_attente: 'dn-a', confirmee: 'dn-b', livree: 'dn-c', rejetee: 'dn-d', annulee: 'dn-e' };
function donut(par) {
  const ordre = ['en_attente', 'confirmee', 'livree', 'rejetee', 'annulee'], total = ordre.reduce((n, k) => n + (par[k] || 0), 0);
  if (!total) return '<p class="mu sm m0">Aucune réservation pour le moment.</p>';
  const Cc = 2 * Math.PI * 46; let acc = 0;
  const arcs = ordre.filter((k) => par[k]).map((k) => { const l = par[k] / total * Cc, s = `<circle class="dn ${COUL[k]}" cx="60" cy="60" r="46" fill="none" stroke-width="14" stroke-dasharray="${l.toFixed(2)} ${(Cc - l).toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}" transform="rotate(-90 60 60)"/>`; acc += l; return s; }).join('');
  return `<div class="pl-dn"><svg viewBox="0 0 120 120" role="img" aria-label="Répartition des ${total} réservations par statut"><circle class="dn dn-f" cx="60" cy="60" r="46" fill="none" stroke-width="14"/>${arcs}<text x="60" y="58" text-anchor="middle" class="dn-n">${nb(total)}</text><text x="60" y="74" text-anchor="middle" class="dn-t">réservations</text></svg>
<ul class="pl-lg">${ordre.filter((k) => par[k]).map((k) => `<li><i class="${COUL[k]}"></i>${esc(SL[k])} <b>${nb(par[k])}</b></li>`).join('')}</ul></div>`;
}
function barresComptes(c) {
  const l = [['Clients', c.clients], ['Fournisseurs', c.fournisseurs], ['Techniciens', c.techniciens], ['Superviseurs', c.superviseurs]];
  const max = Math.max(1, ...l.map(([, x]) => x.actifs + x.en_attente + x.desactives));
  return `<ul class="pl-br">${l.map(([n, x]) => { const t = x.actifs + x.en_attente + x.desactives; return `<li><span>${esc(n)}</span><div class="pl-bw" role="img" aria-label="${esc(n)} : ${x.actifs} actifs, ${x.en_attente} en attente, ${x.desactives} désactivés"><i class="b-a" data-w="${x.actifs / max * 100}"></i><i class="b-e" data-w="${x.en_attente / max * 100}"></i><i class="b-d" data-w="${x.desactives / max * 100}"></i></div><b>${nb(t)}</b></li>`; }).join('')}</ul>
<p class="sm mu m0"><span class="pl-pt a"></span> actifs · <span class="pl-pt e"></span> en attente · <span class="pl-pt d"></span> désactivés</p>`;
}
const chipsCat = () => ['client', 'fournisseur'].map((k) => `<button type="button" class="ch ${C.cats[k] ? 'on' : ''}" aria-pressed="${C.cats[k]}" data-act="carte-cat" data-c="${k}"><i class="pl-sym ${k}"></i>${k === 'client' ? 'Clients' : 'Fournisseurs'} (${nb(C.totaux[k])})</button>`).join('');

export const pilotage = async () => {
  const d = await api('/api/superviseur/pilotage');
  let nn = 0; try { nn = (await api('/api/superviseur/notifications')).non_lues; } catch { /* bandeau facultatif */ }
  const r = d.reservations.par_statut, c = d.comptes;
  const kpi = [['👥', 'Clients', c.clients.actifs, c.clients.en_attente ? `${nb(c.clients.en_attente)} en attente` : 'comptes actifs'], ['🚚', 'Fournisseurs', c.fournisseurs.actifs, c.fournisseurs.en_attente ? `${nb(c.fournisseurs.en_attente)} en attente` : 'comptes actifs'],
    ['🛠️', 'Techniciens', c.techniciens.actifs, 'comptes actifs'], ['🛡️', 'Superviseurs', c.superviseurs.actifs, 'comptes actifs'], ['✅', 'Comptes actifs', d.totalComptes.actifs, 'toutes catégories'], ['⏳', 'Comptes en attente', d.totalComptes.en_attente, 'invitations non activées'],
    ['📋', 'Réservations', d.reservations.total, 'au total'], ['🕒', 'En attente', r.en_attente || 0, 'à valider'], ['☑️', 'Confirmées', r.confirmee || 0, 'réservations'], ['🐟', 'Offres publiées', d.offresPubliees, 'visibles au public']];
  const stocks = d.stocksParUnite.length ? `<ul class="pl-st">${d.stocksParUnite.map((s) => `<li><b>${nb(s.disponible)}</b> ${esc(s.unite === 'kg' ? 'kg' : s.unite === 'unité' ? 'unités' : s.unite)} <span class="mu">encore réservables</span></li>`).join('')}</ul><p class="sm mu m0">Totaux séparés par unité : on n'additionne pas des alevins et des kilogrammes.</p>` : '<p class="mu sm m0">Aucun stock publié.</p>';
  const act = d.activite.length ? `<ul class="pl-ac">${d.activite.map((a) => `<li><span>${esc(libAction(a.action))}</span><small>${esc(a.acteur || 'Système')} · ${esc(horodatage(a.cree_le))}</small></li>`).join('')}</ul>` : '<p class="mu sm m0">Aucune activité enregistrée.</p>';
  if (!C.charge) { try { await chargerCarte(); } catch { /* la carte affichera l'erreur */ } }
  return `<section class="pl-hero"><div class="pl-tag"><span class="pl-pt on"></span> Centre de pilotage · données en direct</div><h2>Tableau de bord</h2>
<p class="m0">Fleurichamps SARL · ${nb(d.totalComptes.actifs)} compte(s) actif(s) · ${nb(d.reservations.total)} réservation(s)</p>
<div class="row mt"><a class="btn" href="#s-notifications">🔔 Notifications${nn ? ` (${nn})` : ''}</a><a class="btn ln" href="#s-carte">🗺️ Carte complète</a><a class="btn ln" href="#s-avis">⭐ Avis${d.problemesAvisOuverts ? ` (${d.problemesAvisOuverts} à traiter)` : ''}</a></div></section>
<div class="pl-kpis">${kpi.map(([i, l, n, t]) => `<div class="pl-k"><span class="pl-ic" aria-hidden="true">${i}</span><small>${esc(l)}</small><b>${nb(n)}</b><em>${esc(t)}</em></div>`).join('')}</div>
<section class="cd pl-pan"><div class="row between"><h3 class="m0">🗺️ Répartition géographique</h3><a class="ul sm" href="#s-carte">Ouvrir la carte</a></div>
<div class="row mb" id="bord-chips">${chipsCat()}</div><div class="cm cm-bord" id="carte-bord"></div><p class="sm mu" id="bord-note"></p><p class="sm" id="bord-loc">${resumeLoc(d.localisation)}</p><div id="fiche-bord"></div></section>
<div class="pl-duo"><section class="cd pl-pan"><h3>Réservations par statut</h3>${donut(r)}</section><section class="cd pl-pan"><h3>Comptes par catégorie</h3>${barresComptes(c)}</section></div>
<div class="pl-duo"><section class="cd pl-pan"><h3>Stocks disponibles</h3>${stocks}</section><section class="cd pl-pan"><h3>Activité récente</h3>${act}<p class="sm m0 mt"><a class="ul" href="#s-historique">Voir tout le journal</a></p></section></div>
<h3 class="mt">Production et stocks par annonce</h3><div id="bord-prod"></div>`;
};
pilotage.apres = async (app) => {
  const note = $('#bord-note', app);
  try { if (!C.charge) await chargerCarte(); } catch (e) { if (note) note.textContent = 'Carte indisponible : ' + e.message; }
  initCarte($('#carte-bord', app), $('#fiche-bord', app), note);
  try { const { bordProduction } = await import('./pages-superviseur.js'); const z = $('#bord-prod', app); if (z) { z.innerHTML = await bordProduction(); const { appliquerLargeurs } = await import('./ui.js'); appliquerLargeurs(z); } } catch (e) { const z = $('#bord-prod', app); if (z) z.innerHTML = `<p class="mu sm">${esc(e.message)}</p>`; }
};

// ---------- Carte : initialisation commune (tableau de bord et page carte) ----------
function initCarte(zone, panneau, note) {
  if (!zone) return;
  if (C.carte) C.carte.detruire();
  C.carte = creerCarte(zone, { fond: fondActif(), boite: C.fonds?.boite, onSelect: (s) => { C.sel = s.id; if (panneau) panneau.innerHTML = ficheHtml(s); } });
  appliquerFiltres(note);
  const s = C.sites.find((x) => x.id === C.sel); if (s && panneau) panneau.innerHTML = ficheHtml(s);
}
function appliquerFiltres(note) {
  if (!C.carte) return;
  const l = filtrer(); C.carte.setSites(l);
  if (note) note.textContent = !C.charge ? '' : !C.sites.length ? "Aucune position enregistrée pour le moment. Les clients peuvent placer leur établissement depuis leur espace, ou vous pouvez le faire depuis la carte." : `${nb(l.length)} site(s) affiché(s) sur ${nb(C.sites.length)}.`;
  C.carte.ajuster(l);
}

// ---------- Page « Carte géographique » ----------
const options = (liste, courant, vide) => `<option value="">${esc(vide)}</option>${liste.map((x) => `<option value="${esc(x)}" ${x === courant ? 'selected' : ''}>${esc(x)}</option>`).join('')}`;
const listeHtml = (l) => (l.length ? tbl(['Établissement', 'Catégorie', 'Localité', 'Région', 'Téléphone', 'Statut', 'Fiche'], l.map((s) => [esc(s.nom_site), esc(CAT[s.categorie]), esc(s.localite || '—'), esc(s.region || '—'), s.telephone ? `<a href="tel:${esc(s.telephone)}">${esc(s.telephone)}</a>` : '—', esc(STATUT[s.statut]), `<a class="ul" href="#s-site-${Number(s.id)}">Ouvrir</a>`])) : '<p class="mu">Aucun site pour ces critères.</p>');
function majVue() {
  const z = $('#carte-zone'); if (!z) return;
  const l = filtrer(); if ($('#carte-sans')) $('#carte-sans').innerHTML = sansHtml();
  $('#carte-chips') && ($('#carte-chips').innerHTML = chipsCat());
  $('#carte-vues') && ($('#carte-vues').innerHTML = ['carte', 'liste'].map((v) => `<button type="button" class="ch ${C.vue === v ? 'on' : ''}" data-act="carte-vue" data-v="${v}">${v === 'carte' ? '🗺️ Carte' : '📄 Liste'}</button>`).join('') + (C.vue === 'carte' ? ['standard', 'relief'].map((f) => `<button type="button" class="ch ${C.fond === f ? 'on' : ''}" data-act="carte-fond" data-f="${f}">${f === 'standard' ? 'Plan' : '⛰️ Relief'}</button>`).join('') : ''));
  if (C.vue === 'liste') { if (C.carte) { C.carte.detruire(); C.carte = null; } z.innerHTML = `<p class="sm mu">${nb(l.length)} site(s).</p>${listeHtml(l)}`; return; }
  if (!C.carte || !z.querySelector('.cm')) { z.innerHTML = '<div class="cm cm-page" id="carte-page"></div><p class="sm mu" id="carte-note"></p><div id="carte-fiche"></div>'; initCarte($('#carte-page'), $('#carte-fiche'), $('#carte-note')); }
  else appliquerFiltres($('#carte-note'));
}
export const carte = async () => {
  try { await chargerCarte(); } catch (e) { if (e.status === 401 || e.status === 403) throw e; throw new Error('La carte ne peut pas être chargée : ' + e.message); }
  return `<section class="pl-hero pl-hero-s"><div class="pl-tag"><span class="pl-pt on"></span> Cartographie · Côte d'Ivoire</div><h2>Carte géographique</h2></section>
<div class="cd pl-tools"><div class="row" id="carte-chips">${chipsCat()}</div>
<label for="carte-q" class="sm">Rechercher une ville, une localité ou une exploitation</label><input id="carte-q" type="search" data-in="carte-q" value="${esc(C.q)}" autocomplete="off" placeholder="Ex. Bouaké, Ferme…">
<details class="pl-filtres" ${C.region || C.localite ? 'open' : ''}><summary>Filtres géographiques (région, ville)</summary><div class="pl-sel"><div><label for="carte-region" class="sm">Région</label><select id="carte-region" data-in="carte-region">${options(C.filtres.regions, C.region, 'Toutes les régions')}</select></div>
<div><label for="carte-localite" class="sm">Ville ou localité</label><select id="carte-localite" data-in="carte-localite">${options(C.filtres.localites, C.localite, 'Toutes les localités')}</select></div></div></details>
<div class="row mt" id="carte-vues"></div>${peutGerer() ? '<div class="row mt"><button type="button" class="btn" data-act="carte-ajout">＋ Position d\'un client</button></div>' : ''}</div>
<div id="carte-zone"></div><div id="carte-sans">${sansHtml()}</div><p class="sm mu">Une seule position par établissement, saisie volontairement. Aucun suivi de déplacement.</p>`;
};
carte.apres = () => { C.carte = null; majVue(); };
actions['carte-cat'] = (el) => { C.cats[el.dataset.c] = !C.cats[el.dataset.c]; majVue(); const n = $('#bord-note'); if ($('#carte-bord')) { $('#bord-chips').innerHTML = chipsCat(); appliquerFiltres(n); } };
actions['carte-vue'] = (el) => { C.vue = el.dataset.v; if (C.carte) { C.carte.detruire(); C.carte = null; } $('#carte-zone').innerHTML = ''; majVue(); };
actions['carte-fond'] = (el) => { C.fond = el.dataset.f; if (C.carte) C.carte.setFond(fondActif()); majVue(); };
saisies['carte-q'] = (el) => { C.q = el.value; majVue(); };
saisies['carte-region'] = (el) => { C.region = el.value; majVue(); };
saisies['carte-localite'] = (el) => { C.localite = el.value; majVue(); };

// ---------- Fiche complète d'un site ----------
export async function ficheSite(id) {
  const s = await api('/api/superviseur/carte/sites/' + id);
  return `<a class="sm" href="#s-carte">← Carte</a><h2 class="mt">${esc(s.nom_site)}</h2>${ficheHtml(s, true)}<div class="cm cm-fiche" id="carte-site"></div>
${peutGerer() ? `<div class="row mt"><button class="btn ln" data-act="site-corriger" data-id="${Number(s.utilisateur_id)}">✏️ Corriger la position</button><button class="btn ln" data-act="site-supprimer" data-id="${Number(s.id)}">Retirer la position</button></div>` : ''}`;
}
ficheSite.apres = async (app) => {
  try { const id = Number((location.hash.match(/s-site-(\d+)/) || [])[1]); const s = await api('/api/superviseur/carte/sites/' + id); if (!C.fonds) await chargerCarte();
    const m = creerCarte($('#carte-site', app), { fond: fondActif(), boite: C.fonds?.boite }); m.setSites([s]); m.selectionner(s.id); m.allerA(s.latitude, s.longitude, 13); } catch { /* la fiche reste lisible sans carte */ }
};
actions['site-supprimer'] = async (el) => { if (!window.confirm('Retirer cette position de la carte ? Le compte n\'est pas supprimé.')) return; await api('/api/superviseur/carte/sites/' + el.dataset.id, { methode: 'DELETE' }); toast('Position retirée.'); C.charge = false; location.hash = '#s-carte'; };
actions['site-corriger'] = async (el) => {
  const s = C.sites.find((x) => x.utilisateur_id === Number(el.dataset.id)) || await api('/api/superviseur/carte/sites/' + (location.hash.match(/s-site-(\d+)/) || [])[1]);
  ouvrirSaisie({ titre: 'Corriger la position', clientId: Number(el.dataset.id), site: s });
};

// ---------- Saisie d'une position : GPS ou manuelle, aperçu, confirmation ----------
const S = { carte: null, pos: null, enregistrer: null };
const dansCI = (la, lo) => { const b = C.fonds?.boite || { latMin: 4.2, latMax: 10.9, lonMin: -8.8, lonMax: -2.4 }; return la >= b.latMin && la <= b.latMax && lo >= b.lonMin && lo <= b.lonMax; };
function infoPos() {
  const i = $('#pos-info'); if (!i) return;
  if (!S.pos) { i.textContent = 'Aucune position choisie. Utilisez le GPS ou déplacez la carte pour amener le viseur sur l\'établissement, puis « Placer ici ».'; return; }
  i.textContent = `${S.pos.source === 'gps' ? 'Position GPS' : 'Position placée à la main'} : ${num(S.pos.lat)}, ${num(S.pos.lon)}${S.pos.precision ? ` (précision environ ${Math.round(S.pos.precision)} m)` : ''}. Vérifiez qu'elle correspond bien à l'établissement.${S.pos.precision > 1000 ? ' Précision faible : préférez un placement manuel.' : ''}`;
  S.carte.setSites([{ id: 0, categorie: 'client', nom_site: 'Position choisie', latitude: S.pos.lat, longitude: S.pos.lon, statut: 'actif' }]);
}
export async function ouvrirSaisie({ titre, clientId = null, site = null, clients = null, profil = {}, champsFixes = false, fonds = null, enregistrer }) {
  if (fonds) C.fonds = fonds;
  if (!C.fonds) { try { await chargerCarte(); } catch { /* fonds indisponibles : carte sans fond */ } }
  const v = { nom_site: site?.nom_site ?? profil.structure ?? '', promoteur: site?.promoteur ?? profil.promoteur ?? '', telephone: site?.telephone ?? profil.telephone ?? '', localite: site?.localite ?? profil.localite ?? '', region: site?.region ?? '', adresse: site?.adresse ?? '' };
  S.pos = site ? { lat: Number(site.latitude), lon: Number(site.longitude), source: site.source } : null;
  S.enregistrer = enregistrer;
  const champ = (id, l, x, extra = '') => `<label for="${id}">${esc(l)}</label><input id="${id}" value="${esc(x)}" ${extra}>`;
  modal(`<h3>${esc(titre)}</h3><form data-form="position-form" data-sans-garde="1" ${clientId ? `data-client="${clientId}"` : ''}>
${clients ? `<label for="pos-client">Client</label><select id="pos-client" required><option value="">Choisir un client…</option>${clients.map((c) => `<option value="${Number(c.id)}" data-structure="${esc(c.structure || c.nom)}" data-promoteur="${esc(c.promoteur || '')}" data-telephone="${esc(c.telephone || '')}" data-localite="${esc(c.localite || '')}">${esc(c.structure || c.nom)}${c.localite ? ' · ' + esc(c.localite) : ''}</option>`).join('')}</select>` : ''}
${champsFixes ? '<p class="sm">Le nom, la localité et la région affichés sur la carte sont ceux du <b>profil du fournisseur</b> (une seule source). Seule la position se règle ici.</p>' : `${champ('pos-nom', 'Nom du client ou de l\'exploitation', v.nom_site, 'maxlength="120" required')}${champ('pos-prom', 'Nom du promoteur', v.promoteur, 'maxlength="120"')}${champ('pos-tel', 'Téléphone', v.telephone, 'type="tel" inputmode="tel" maxlength="30"')}
${champ('pos-loc', 'Localité', v.localite, 'maxlength="120"')}${champ('pos-reg', 'Région', v.region, 'maxlength="80" list="pos-regions"')}<datalist id="pos-regions">${C.filtres.regions.map((r) => `<option value="${esc(r)}">`).join('')}</datalist>
${champ('pos-adr', 'Adresse ou description du site', v.adresse, 'maxlength="300"')}`}
<p class="sm mt"><b>Position</b> : le GPS ne sert qu'une fois, quand vous touchez le bouton, après votre autorisation. Rien n'est enregistré avant votre confirmation.</p>
<div class="row mb"><button type="button" class="btn" data-act="pos-gps">📍 Utiliser ma position (GPS)</button><button type="button" class="btn ln" data-act="pos-centre">🎯 Placer ici (viseur)</button></div>
<div class="cm cm-pos" id="pos-carte"></div><p class="sm" id="pos-info" role="status"></p>
<label class="choix"><input type="checkbox" id="pos-ok"> Je confirme que cette position est correcte.</label>${barreForm('Enregistrer la position')}</form>`);
  const zone = document.getElementById('pos-carte');
  S.carte = creerCarte(zone, { fond: fondActif(), boite: C.fonds?.boite, positionnement: true, titre: 'Carte de positionnement : déplacez la carte pour amener le viseur sur l\'établissement.' });
  if (S.pos) S.carte.allerA(S.pos.lat, S.pos.lon, 14);
  infoPos();
  const sel = document.getElementById('pos-client');
  if (sel) sel.addEventListener('change', () => { const o = sel.selectedOptions[0]; if (!o || !o.value) return; for (const [id, k] of [['pos-nom', 'structure'], ['pos-prom', 'promoteur'], ['pos-tel', 'telephone'], ['pos-loc', 'localite']]) document.getElementById(id).value = o.dataset[k] || ''; });
}
actions['pos-centre'] = () => { const c = S.carte.centre(); if (!dansCI(c.lat, c.lon)) { toast("Le viseur est en dehors de la Côte d'Ivoire : déplacez la carte."); return; } S.pos = { lat: c.lat, lon: c.lon, source: 'manuelle' }; infoPos(); };
actions['pos-gps'] = () => {
  const i = $('#pos-info');
  if (!('geolocation' in navigator)) { i.textContent = "Le GPS n'est pas disponible sur cet appareil ou ce navigateur. Placez le viseur à la main sur la carte, puis « Placer ici »."; return; }
  i.textContent = 'Recherche de la position… autorisez l\'accès à la position si votre navigateur le demande.';
  navigator.geolocation.getCurrentPosition((p) => {
    const la = p.coords.latitude, lo = p.coords.longitude;
    if (!dansCI(la, lo)) { i.textContent = "La position détectée est en dehors de la Côte d'Ivoire : elle n'a pas été retenue. Placez le viseur à la main."; return; }
    S.pos = { lat: la, lon: lo, source: 'gps', precision: p.coords.accuracy }; S.carte.allerA(la, lo, 16); infoPos();
  }, (e) => { i.textContent = e.code === 1 ? "Autorisation refusée. Vous pouvez placer le viseur à la main sur la carte, puis « Placer ici »." : e.code === 3 ? 'Le GPS met trop de temps à répondre (essayez à l\'extérieur) ou placez le viseur à la main.' : 'Position indisponible pour le moment. Placez le viseur à la main sur la carte.'; },
  { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
};
formulaires['position-form'] = async (f) => {
  if (!S.pos) throw new Error('Choisissez une position (GPS ou placement manuel) avant d\'enregistrer.');
  if (!document.getElementById('pos-ok').checked) throw new Error('Confirmez la position en cochant la case.');
  const sel = document.getElementById('pos-client'), id = f.dataset.client ? Number(f.dataset.client) : sel ? Number(sel.value) : null;
  if (sel && !id) throw new Error('Choisissez un client.');
  await S.enregistrer({ latitude: S.pos.lat, longitude: S.pos.lon, source: S.pos.source, confirmee: true, nom_site: val('pos-nom'), promoteur: val('pos-prom'), telephone: val('pos-tel'), localite: val('pos-loc'), region: val('pos-reg'), adresse: val('pos-adr') }, id);
  fermer(); toast('Position enregistrée.'); C.charge = false; etat.rendre();
};
actions['carte-placer'] = (el) => {
  const id = Number(el.dataset.id), four = el.dataset.cat === 'fournisseur';
  ouvrirSaisie({ titre: four ? 'Position du fournisseur' : 'Position du client', clientId: id, champsFixes: four, profil: { structure: el.dataset.nom, localite: el.dataset.loc }, enregistrer: (corps, i) => api(`/api/superviseur/carte/comptes/${i}/position`, { methode: 'PUT', corps }) });
};
actions['carte-ajout'] = async () => {
  const l = await api('/api/superviseur/partenaires');
  ouvrirSaisie({ titre: "Position d'un client", clients: l.filter((c) => c.actif), enregistrer: (corps, id) => api(`/api/superviseur/carte/clients/${id}/position`, { methode: 'PUT', corps }) });
};

// ---------- Espace partenaire : position de son propre établissement ----------
export const siteProprietaire = async () => {
  const d = await api('/api/partenaire/site'), s = d.site;
  if (!C.fonds) C.fonds = d.fonds;
  return `<h2>Position de mon établissement</h2><div class="cd"><p>Indiquez où se trouve votre exploitation pour que Fleurichamps puisse vous situer. <b>Une seule position</b>, que vous confirmez vous-même. Elle n'est visible que par les superviseurs de Fleurichamps. Aucun suivi de vos déplacements n'est fait : le GPS n'est lu qu'une fois, quand vous touchez le bouton.</p></div>
${s ? `<div class="cd"><h3>Position enregistrée</h3><dl><dt>Établissement</dt><dd>${esc(s.nom_site)}</dd><dt>Localité</dt><dd>${esc(s.localite || '—')}</dd><dt>Région</dt><dd>${esc(s.region || '—')}</dd><dt>Coordonnées</dt><dd class="pl-mono">${num(s.latitude)}, ${num(s.longitude)}</dd><dt>Source</dt><dd>${esc(SOURCE[s.source] || s.source)}</dd><dt>Vérifiée le</dt><dd>${esc(horodatage(s.verifiee_le))}</dd></dl><div class="row"><button class="btn" data-act="site-edit">Modifier ma position</button><button class="btn ln" data-act="site-retirer">Retirer ma position</button></div></div>`
  : '<div class="cd"><p>Aucune position enregistrée.</p><button class="btn" data-act="site-edit">📍 Définir la position de mon établissement</button></div>'}`;
};
const enregistrerPropre = (corps) => api('/api/partenaire/site', { methode: 'PUT', corps });
actions['site-edit'] = async () => {
  const [d, profil] = await Promise.all([api('/api/partenaire/site'), api('/api/partenaire/profil').catch(() => ({}))]);
  C.fonds = C.fonds || d.fonds;
  ouvrirSaisie({ titre: 'Position de mon établissement', site: d.site, profil, enregistrer: (corps) => enregistrerPropre(corps) });
};
actions['site-retirer'] = async () => { if (!window.confirm('Retirer la position de votre établissement ?')) return; await api('/api/partenaire/site', { methode: 'DELETE' }); toast('Position retirée.'); etat.rendre(); };

// ---------- Menu « Plus » ----------
export const plus = async () => `<h2>Toutes les rubriques</h2><div class="hub">
${[['#s-partenaires', '🤝', 'Clients', 'Comptes clients, invitations et réinitialisations.'], ['#s-fournisseurs', '🚚', 'Fournisseurs', 'Comptes fournisseurs, invitations, profils et localisation.'], ['#s-avis', '⭐', 'Avis et satisfaction', 'Avis sur la plateforme et sur les commandes, problèmes signalés.'], ['#s-utilisateurs', '👥', 'Techniciens et superviseurs', 'Invitations, délégation, transfert du statut de principal.'], ['#s-commerce', '🛒', 'Offres et stocks', 'Produits, prix, stocks et présentation commerciale.'],
  ['#s-notifications', '🔔', 'Notifications', 'Demandes et alertes internes.'], ['#s-historique', '🕘', "Journal d'activité", "Journal d'audit des opérations sensibles."], ['#s-parametres', '⚙️', 'Réglages', 'Contact, délais, état des e-mails.']]
  .map(([h, i, t, d]) => `<a class="cd" href="${h}"><h3>${i} ${esc(t)}</h3><p class="sm mu m0">${esc(d)}</p></a>`).join('')}</div>`;

export const pages = { superviseur: pilotage, 's-carte': carte, 's-plus': plus, 'p-site': siteProprietaire };
