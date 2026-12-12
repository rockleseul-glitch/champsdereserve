// Gestion commerciale (superviseur, droit commerce.gerer vérifié par le serveur) : produits, nouvelle offre, présentation, historique.
// Les offres existantes (prix, stocks, disponibilités, photos) se gèrent dans « Annonces » (pages-superviseur.js).
import { api } from './api.js';
import { etat, actions, formulaires, saisies } from './etat.js';
import { $, esc, nb, unite, horodatage, tbl, kp, champ, zone, val, modal, fermer, toast, barreForm } from './ui.js';

// ---------- Accueil de la gestion commerciale
const hub = async () => {
  const [prod, off] = await Promise.all([api('/api/commerce/produits'), api('/api/commerce/offres')]);
  const n = (s) => off.filter((o) => o.statut === s).length;
  const k = [[prod.filter((p) => p.actif).length, 'Produits actifs'], [n('publiee'), 'Offres publiées'], [n('suspendue'), 'Offres suspendues'], [n('proposee'), 'À publier']];
  const inactifs = prod.filter((p) => !p.actif).length;
  return `<h2>Gestion commerciale</h2><p class="nt">Gérez vos produits, vos prix, vos stocks et la présentation de Fleurichamps. Chaque changement est enregistré, visible immédiatement par les clients (si l'offre est publiée) et conservé dans l'historique. Les réservations déjà enregistrées ne sont jamais modifiées par un changement de prix ou de stock.</p>${kp(k)}
<div class="hub"><a class="cd pi" href="#s-produits"><h3>🐟 Produits</h3><p class="sm mu m0">Ajouter, modifier, désactiver un produit : nom, espèce, description, unité de vente.${inactifs ? ` ${inactifs} désactivé(s).` : ''}</p></a>
<a class="cd pi" href="#s-annonces"><h3>📢 Offres, prix et stocks</h3><p class="sm mu m0">Prix, quantités réservables, périodes de disponibilité, photos, mise en vente ou indisponibilité temporaire.</p></a>
<a class="cd pi" href="#s-presentation"><h3>🏡 Présentation</h3><p class="sm mu m0">Présentation de Fleurichamps, coordonnées publiques, retrait et livraison.</p></a>
<a class="cd pi" href="#s-commerce-historique"><h3>🕘 Historique</h3><p class="sm mu m0">Qui a modifié quoi, avec les valeurs avant et après.</p></a></div>`;
};

// ---------- Produits
let PROD = [];
const produits = async () => {
  PROD = await api('/api/commerce/produits');
  const bt = (a, id, l, c = 'ln') => `<button class="btn ${c} pt" data-act="${a}" data-id="${id}">${l}</button>`;
  return `<h2>Produits</h2><p class="sm mu">Un produit est ce que vous vendez (ex. un type de poisson). Pour le proposer aux clients, créez une <b>offre</b> avec sa quantité et son prix.</p><button class="btn au mb" data-act="produit-nouveau">+ Nouveau produit</button>
${PROD.length ? tbl(['Produit', 'Espèce', 'Unité', 'Offres', 'Réservé', 'État', 'Actions'], PROD.map((p) => [`<b class="${p.actif ? '' : 'ina'}">${esc(p.nom)}</b>${p.description ? `<br><span class="sm mu">${esc(p.description.slice(0, 80))}${p.description.length > 80 ? '…' : ''}</span>` : ''}`,
    esc(p.espece || '—'), esc(p.unite), `${nb(p.nb_publiees)} publiée(s) / ${nb(p.nb_offres)}`, nb(p.qte_reservee), p.actif ? '<span class="s publiee">Actif</span>' : '<span class="s close">Désactivé</span>',
    `<span class="row">${bt('produit-modifier', p.id, 'Modifier')}${p.actif ? bt('offre-nouvelle', p.id, 'Nouvelle offre', '') + bt('produit-actif', p.id, 'Désactiver') : bt('produit-actif', p.id, 'Réactiver', '')}</span>`])) : '<p class="mu">Aucun produit.</p>'}`;
};
const formProduit = (p = {}) => `<datalist id="unites"><option value="kg"><option value="unité"></datalist>
${champ('pr_n', 'Nom du produit', p.nom || '', { required: '', maxlength: 80 })}${champ('pr_e', 'Espèce (facultatif)', p.espece || '', { maxlength: 80 })}
${champ('pr_u', 'Unité de vente', p.unite || '', { required: '', maxlength: 20, list: 'unites', placeholder: 'kg, unité…' })}<p class="sm mu m0">${p.id ? 'Le changement d\'unité ne s\'applique qu\'aux nouvelles offres : les offres déjà vendues gardent leur unité.' : 'Exemples : kg (au poids), unité (par poisson ou par alevin).'}</p>
${zone('pr_d', 'Description affichée aux clients (facultatif)', p.description || '', 3)}`;
actions['produit-nouveau'] = () => modal(`<h3>Nouveau produit</h3><form data-form="produit" data-id="">${formProduit()}${barreForm('Créer le produit')}</form>`);
actions['produit-modifier'] = (el) => { const p = PROD.find((x) => x.id === Number(el.dataset.id)); modal(`<h3>Modifier · ${esc(p.nom)}</h3><form data-form="produit" data-id="${p.id}">${formProduit(p)}${barreForm()}</form>`); };
formulaires.produit = async (f) => {
  const corps = { nom: val('pr_n'), espece: val('pr_e'), unite: val('pr_u'), description: val('pr_d') }, id = f.dataset.id;
  const r = await api(id ? '/api/commerce/produits/' + id : '/api/commerce/produits', { methode: id ? 'PATCH' : 'POST', corps });
  fermer(); toast(id ? (r.modifications.length ? 'Produit enregistré.' : 'Aucune modification.') : 'Produit créé : créez maintenant une offre pour le proposer aux clients.'); etat.rendre();
};
actions['produit-actif'] = async (el) => {
  const p = PROD.find((x) => x.id === Number(el.dataset.id));
  if (p.actif && !window.confirm(`Désactiver « ${p.nom} » ?\n\nSes offres publiées seront suspendues (plus de nouvelles réservations, retrait du catalogue). Les réservations déjà enregistrées sont conservées et restent traitables.`)) return;
  const r = await api(`/api/commerce/produits/${p.id}/actif`, { methode: 'POST', corps: { actif: !p.actif } });
  toast(p.actif ? `Produit désactivé · ${r.offres_suspendues} offre(s) suspendue(s).` : 'Produit réactivé. Republiez ses offres si besoin.'); etat.rendre();
};

// ---------- Nouvelle offre (lot + prévision + annonce créés ensemble, ou rien)
actions['offre-nouvelle'] = async (el) => {
  const actifs = (await api('/api/commerce/produits')).filter((p) => p.actif);
  if (!actifs.length) { toast('Créez d\'abord un produit actif.'); return; }
  const pre = Number(el && el.dataset && el.dataset.id) || actifs[0].id;
  modal(`<h3>Nouvelle offre</h3><form data-form="offre-nouvelle"><label for="of_p">Produit</label><select id="of_p">${actifs.map((p) => `<option value="${p.id}" ${p.id === pre ? 'selected' : ''}>${esc(p.nom)} (${esc(p.unite)})</option>`).join('')}</select>
${champ('of_t', 'Titre de l\'offre', '', { required: '', maxlength: 120, placeholder: 'ex. nom du produit et du lot' })}
${champ('of_en', 'Production estimée (quantité)', '', { type: 'number', min: 0, step: 1, required: '', inputmode: 'numeric', 'data-in': 'calc-offre' })}${champ('of_m', 'Marge de sécurité', '0', { type: 'number', min: 0, step: 1, inputmode: 'numeric', 'data-in': 'calc-offre' })}
<p class="nt m0" id="of_c">Quantité commercialisable : <b>0</b></p>
${champ('of_q', 'Quantité proposée à la réservation', '', { type: 'number', min: 1, step: 1, required: '', inputmode: 'numeric' })}
${champ('of_pr', 'Prix (FCFA par unité de vente) – facultatif', '', { type: 'number', min: 0, step: 1, inputmode: 'numeric' })}<p class="sm mu m0">Sans prix, le catalogue affiche « Prix communiqué par la ferme ». Aucun prix n'est inventé par l'application.</p>
${champ('of_i', 'Information tarifaire affichée aux clients (facultatif)', '', { maxlength: 300 })}
${champ('of_d1', 'Disponible à partir du', '', { type: 'date' })}${champ('of_d2', 'Jusqu\'au (facultatif)', '', { type: 'date' })}
${champ('of_e', 'Espèce (facultatif, sinon celle du produit)', '', { maxlength: 80 })}${zone('of_x', 'Description (facultatif, sinon celle du produit)', '', 2)}${zone('of_cr', 'Conditions de retrait ou de livraison (facultatif)', '', 2)}
<label class="choix"><span><input type="checkbox" id="of_pub"> Publier tout de suite (visible par les clients)</span></label>
${barreForm('Créer l\'offre')}</form>`);
};
saisies['calc-offre'] = () => { const e = Number(val('of_en')) || 0, m = Number(val('of_m')) || 0; const z = $('#of_c'); if (z) z.innerHTML = `Quantité commercialisable : <b>${nb(Math.max(0, e - m))}</b>`; };
formulaires['offre-nouvelle'] = async () => {
  const num = (k) => (val(k) === '' ? null : Number(val(k)));
  const r = await api('/api/commerce/offres', { methode: 'POST', corps: { produit_id: Number(val('of_p')), titre: val('of_t'), qte_estimee: Number(val('of_en')), marge_securite: Number(val('of_m') || 0), qte_annoncee: Number(val('of_q')), prix: num('of_pr'),
    info_tarifaire: val('of_i'), date_dispo_prevue: val('of_d1'), date_dispo_fin: val('of_d2'), espece: val('of_e'), description: val('of_x'), conditions_retrait: val('of_cr'), publier: $('#of_pub').checked } });
  fermer(); toast(r.statut === 'publiee' ? 'Offre créée et publiée.' : 'Offre créée (non publiée).'); etat.ouvrirOffre = r.id; location.hash = '#s-annonces'; // ouvre la fiche pour ajouter les photos
  if (location.hash === '#s-annonces') etat.rendre();
};

// ---------- Présentation de Fleurichamps et informations publiques
const CHAMPS_PRES = [['presentation', 'Présentation de Fleurichamps', 4, 'Affichée sur l\'accueil et la page « Infos ».'], ['description_exploitation', 'Description de l\'exploitation', 4, ''], ['infos_commerciales', 'Informations commerciales', 3, 'Modes de vente, clients concernés, conditions générales…'],
  ['contact_telephone', 'Téléphone / WhatsApp public', 0, ''], ['contact_email', 'E-mail public', 0, ''], ['contact_adresse', 'Adresse ou localisation', 0, ''], ['contact_horaires', 'Horaires d\'accueil', 0, ''],
  ['conditions_retrait_defaut', 'Conditions de retrait (par défaut)', 3, 'Reprises sur les offres qui n\'ont pas leurs propres conditions.'], ['info_livraison', 'Informations de livraison', 3, ''], ['autres_infos', 'Autres renseignements utiles', 3, '']];
const presentation = async () => {
  const p = await api('/api/commerce/presentation');
  return `<h2>Présentation et informations publiques</h2><p class="nt">Tout ce qui est laissé vide n'est pas affiché : rien n'est inventé par l'application.</p><form class="cd" data-form="presentation">
${CHAMPS_PRES.map(([k, l, r, aide]) => (r ? zone('pp_' + k, l, p[k] || '', r) : champ('pp_' + k, l, p[k] || '', { type: k === 'contact_telephone' ? 'tel' : k === 'contact_email' ? 'email' : 'text' })) + (aide ? `<p class="sm mu m0">${esc(aide)}</p>` : '')).join('')}
${barreForm('Enregistrer les modifications', false)}</form>`;
};
formulaires.presentation = async () => {
  const r = await api('/api/commerce/presentation', { methode: 'PUT', corps: Object.fromEntries(CHAMPS_PRES.map(([k]) => [k, val('pp_' + k)])) });
  const c = await api('/api/config'); Object.assign(etat.config, c); // les pages publiques reprennent tout de suite les nouvelles valeurs
  toast(r.modifications.length ? 'Présentation enregistrée.' : 'Aucune modification.'); etat.rendre();
};

// ---------- Historique des modifications commerciales
const CH = { creation: 'Création', nom: 'Nom', espece: 'Espèce', description: 'Description', unite: 'Unité', actif: 'État actif', titre: 'Titre', prix: 'Prix (FCFA)', qte_annoncee: 'Quantité proposée', qte_reelle: 'Quantité réellement disponible', info_tarifaire: 'Information tarifaire',
  conditions_retrait: 'Conditions de retrait', date_dispo_prevue: 'Début de disponibilité', date_dispo_fin: 'Fin de disponibilité', prevision: 'Prévision du lot' };
const OBJ = { produit: 'Produit', offre: 'Offre', presentation: 'Présentation' };
const historique = async () => {
  const l = await api('/api/commerce/historique');
  return `<h2>Historique commercial</h2><p class="sm mu">Les 200 dernières modifications. Les prix et quantités déjà associés à des réservations restent consultables dans chaque réservation.</p>${l.length ? tbl(['Date', 'Objet', 'Champ', 'Avant', 'Après', 'Par'], l.map((h) => [esc(horodatage(h.cree_le)), esc(OBJ[h.objet] + (h.objet_id ? ' n° ' + h.objet_id : '')), esc(CH[h.champ] || h.champ), esc(h.ancienne_valeur ?? '—'), esc(h.nouvelle_valeur ?? '—'), esc(h.acteur || 'Système')])) : '<p class="mu">Aucune modification enregistrée.</p>'}`;
};

export const pages = { 's-commerce': hub, 's-produits': produits, 's-presentation': presentation, 's-commerce-historique': historique };
