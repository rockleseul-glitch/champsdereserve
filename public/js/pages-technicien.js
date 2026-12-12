// Espace technicien : prévisions, quantités proposées, réservations anonymisées. Aucune coordonnée client n'est jamais demandée au serveur.
import { api } from './api.js';
import { etat, actions, formulaires, saisies } from './etat.js';
import { $, esc, nb, unite, dateCourte, horodatage, pill, pillA, tbl, champ, zone, val, modal, fermer, toast, jourHorodatage, barreForm } from './ui.js';
import { blocApparence } from './theme.js';

const ALERTE = (p) => (p.alerte_ecart ? `<p class="al">⚠️ Écart : ${nb(p.qte_engagee)} déjà engagés pour ${nb(p.qte_annoncable)} commercialisables estimés. Prévenez le superviseur.</p>` : '');
const lotCarte = (p) => `<div class="cd pi"><div class="row sb"><h3>${esc(p.lot)} · ${esc(p.produit)}</h3><span class="mu sm">${p.date_dispo_prevue ? 'Disponibilité prévue ' + esc(dateCourte(p.date_dispo_prevue)) : 'Date à saisir'}</span></div>
${p.qte_estimee == null ? '<p class="sm mu">Aucune prévision saisie pour ce lot.</p>' : `<div class="g3"><span>Estimée<b>${nb(p.qte_estimee)}</b></span><span>Marge<b>${nb(p.marge_securite)}</b></span><span>Annonçable<b>${nb(p.qte_annoncable)}</b></span></div>
<p class="sm mu m0">Déjà engagé par les annonces : <b>${nb(p.qte_engagee)}</b> · Reste à proposer : <b>${nb(p.qte_a_proposer)}</b> ${esc(unite(p.unite, 2))}</p>`}${ALERTE(p)}
<div class="row mt"><button class="btn ln pt" data-act="t-prevision" data-lot="${p.lot_id}">Actualiser la prévision</button>${p.qte_a_proposer > 0 ? `<button class="btn pt" data-act="t-proposer" data-lot="${p.lot_id}">Proposer une annonce</button>` : ''}${p.qte_estimee == null ? '' : `<button class="btn ln pt" data-act="t-historique" data-lot="${p.lot_id}">Historique</button>`}</div></div>`;

let CACHE = { previsions: [], produits: [] };
const bord = async () => {
  const [previsions, annonces, produits] = await Promise.all([api('/api/technicien/previsions'), api('/api/technicien/annonces'), api('/api/produits')]);
  CACHE = { previsions, produits };
  return `<h2>Prévisions et propositions</h2><p class="nt">Les chiffres sont des estimations. Vous proposez les quantités ; la publication reste décidée par le superviseur.</p>
${previsions.map(lotCarte).join('') || '<p class="mu">Aucun lot pour le moment. Créez un lot pour commencer.</p>'}<button class="btn au" data-act="t-lot">+ Nouveau lot</button>
<h3 class="mt">Annonces proposées et publiées</h3>${annonces.length ? tbl(['Annonce', 'Lot', 'Statut', 'Annoncée', 'En attente', 'Confirmée', 'Restante'], annonces.map((a) => [esc(a.titre), esc(a.lot), pillA(a.statut), nb(a.qte_annoncee), nb(a.qte_en_attente), nb(a.qte_confirmee), nb(a.qte_restante)])) : '<p class="mu">Aucune annonce.</p>'}`;
};
const reservations = async () => {
  const l = await api('/api/technicien/reservations');
  return `<h2>Réservations anonymisées</h2>${l.length ? tbl(['Référence', 'Annonce', 'Quantité', 'Date', 'Statut'], l.map((r) => [esc(r.reference), esc(r.titre), `${nb(r.quantite)} ${esc(unite(r.unite, r.quantite))}`, esc(jourHorodatage(r.cree_le)), pill(r.statut)])) : '<p class="mu">Aucune réservation.</p>'}
<p class="nt">🔒 Le nom, le téléphone et la localité des clients ne vous sont pas transmis : le serveur ne les lit jamais pour votre espace.</p>`;
};

const optionsLots = (l, choisi) => l.map((p) => `<option value="${p.lot_id}" ${p.lot_id === choisi ? 'selected' : ''}>${esc(p.lot)} · ${esc(p.produit)}</option>`).join('');
actions['t-lot'] = () => modal(`<h3>Nouveau lot</h3><form data-form="t-lot"><label for="tl_p">Produit</label><select id="tl_p">${CACHE.produits.map((p) => `<option value="${p.id}">${esc(p.nom)} (${esc(p.unite)})</option>`).join('')}</select>
${champ('tl_r', 'Référence du lot', '', { required: '', maxlength: 40 })}${zone('tl_d', 'Description (facultatif)')}${barreForm('Créer le lot')}</form>`);
formulaires['t-lot'] = async () => { await api('/api/lots', { methode: 'POST', corps: { produit_id: Number(val('tl_p')), reference: val('tl_r'), description: val('tl_d') } }); fermer(); toast('Lot créé.'); etat.rendre(); };

actions['t-prevision'] = (el) => {
  const id = Number(el.dataset.lot), p = CACHE.previsions.find((x) => x.lot_id === id) || {};
  modal(`<h3>Prévision · ${esc(p.lot)}</h3><form data-form="t-prevision" data-lot="${id}">${champ('tp_e', 'Quantité estimée', p.qte_estimee ?? '', { type: 'number', min: 0, step: 1, required: '', 'data-in': 'calc-prevision' })}${champ('tp_m', 'Marge de sécurité', p.marge_securite ?? 0, { type: 'number', min: 0, step: 1, 'data-in': 'calc-prevision' })}
<p class="nt m0" id="tp_c">Quantité annonçable : <b>${nb(Math.max(0, (p.qte_estimee ?? 0) - (p.marge_securite ?? 0)))}</b></p>${champ('tp_d', 'Date de disponibilité prévue', p.date_dispo_prevue || '', { type: 'date' })}
${barreForm('Enregistrer')}</form>`);
};
saisies['calc-prevision'] = () => { const e = Number(val('tp_e')) || 0, m = Number(val('tp_m')) || 0; $('#tp_c').innerHTML = `Quantité annonçable : <b>${nb(Math.max(0, e - m))}</b>`; };
formulaires['t-prevision'] = async (f) => {
  const r = await api('/api/previsions', { methode: 'POST', corps: { lot_id: Number(f.dataset.lot), qte_estimee: Number(val('tp_e')), marge_securite: Number(val('tp_m') || 0), date_dispo_prevue: val('tp_d') } });
  fermer(); toast(r.alerte_ecart ? 'Prévision enregistrée — écart signalé au superviseur.' : 'Prévision enregistrée.'); etat.rendre();
};
actions['t-proposer'] = (el) => {
  const id = Number(el.dataset.lot), p = CACHE.previsions.find((x) => x.lot_id === id);
  modal(`<h3>Proposer une annonce · ${esc(p.lot)}</h3><form data-form="t-proposer" data-lot="${id}">${champ('tq_t', "Titre de l'annonce", '', { required: '', maxlength: 120 })}${champ('tq_e', 'Espèce (facultatif)', '', { maxlength: 80 })}
${champ('tq_q', `Quantité à annoncer (maximum ${nb(p.qte_a_proposer)})`, '', { type: 'number', min: 1, max: p.qte_a_proposer, step: 1, required: '' })}${champ('tq_d', 'Date de disponibilité prévue', p.date_dispo_prevue || '', { type: 'date' })}${zone('tq_x', 'Description (facultatif)')}
<p class="sm mu">Le prix, la photo et les conditions de retrait sont renseignés par le superviseur.</p>${barreForm('Envoyer la proposition')}</form>`);
};
formulaires['t-proposer'] = async (f) => {
  await api('/api/propositions', { methode: 'POST', corps: { lot_id: Number(f.dataset.lot), titre: val('tq_t'), espece: val('tq_e'), qte_annoncee: Number(val('tq_q')), date_dispo_prevue: val('tq_d'), description: val('tq_x') } });
  fermer(); toast('Proposition envoyée au superviseur.'); etat.rendre();
};
actions['t-historique'] = async (el) => {
  const l = await api('/api/technicien/previsions/' + el.dataset.lot);
  modal(`<h3>Historique des prévisions</h3>${tbl(['Date', 'Estimée', 'Marge', 'Annonçable', 'Disponibilité', 'Auteur'], l.map((v) => [esc(horodatage(v.cree_le)), nb(v.qte_estimee), nb(v.marge_securite), nb(v.qte_annoncable), esc(dateCourte(v.date_dispo_prevue)), esc(v.auteur || '—')]))}<button class="btn w mt" data-act="fermer">Fermer</button>`);
};

const compte = async () => `<h2>Mon compte</h2><p class="sm mu">Connecté : ${esc(etat.user.nom)} (technicien).</p>${blocApparence()}`;
export const pages = { technicien: bord, 't-reservations': reservations, 't-compte': compte };
