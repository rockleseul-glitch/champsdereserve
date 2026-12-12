// Espace superviseur : toutes les opérations sont exécutées par le serveur (validation, rejet, annulation, publication, journal).
import { api, televerser } from './api.js';
import { etat, actions, formulaires, saisies } from './etat.js';
import { $, esc, nb, unite, dateCourte, horodatage, delai, pill, pillA, frise, tbl, kp, champ, zone, val, modal, fermer, toast, barreForm, SL } from './ui.js';
import { blocApparence } from './theme.js';

export const bordProduction = async () => {
  const d = await api('/api/superviseur/tableau-de-bord');
  const actives = d.annonces.filter((a) => ['publiee', 'suspendue'].includes(a.statut));
  const rows = actives.map((a) => [esc(a.titre), nb(a.qte_annoncee), nb(a.qte_en_attente), nb(a.qte_confirmee), a.statut === 'publiee' ? nb(a.qte_restante) : '— (suspendue)', nb(a.qte_livree)]);
  const foot = Object.entries(d.totauxParUnite).map(([u, t]) => `<tr><td data-l="Total">Total ${esc(u === 'kg' ? 'kg' : 'unités')}</td><td data-l="Annoncé">${nb(t.annonce)}</td><td data-l="En attente">${nb(t.en_attente)}</td><td data-l="Confirmé">${nb(t.confirmee)}</td><td data-l="Réservable">${nb(t.reservable ?? t.restante)}</td><td data-l="Livré">${nb(t.livree)}</td></tr>`).join('');
  const k = [[d.productionsActives, 'Productions actives'], [d.nbAnnonces, 'Annonces'], [d.nbReservations, 'Réservations'], [d.nbClients, 'Demandeurs distincts'], [d.reservationsParStatut.en_attente || 0, 'À valider']];
  if (d.enRetard !== null) k.push([d.enRetard, 'En retard de traitement']);
  return `${kp(k)}${d.enRetard > 0 ? `<p class="al">⏱️ ${d.enRetard} demande(s) en attente depuis plus longtemps que le délai de traitement. <a class="ul" href="#s-reservations" data-act="filtre-resa" data-f="en_attente">Voir</a></p>` : ''}
${actives.length ? tbl(['Annonce', 'Annoncé', 'En attente', 'Confirmé', 'Réservable', 'Livré'], rows, `<tfoot>${foot}</tfoot>`) : '<p class="mu">Aucune annonce active.</p>'}<p class="sm mu">Les totaux sont séparés par unité : on n'additionne pas des alevins et des kilogrammes.</p>
<div class="cd"><h3>Prochaines disponibilités</h3>${d.prochainesDisponibilites.length ? `<ul class="sm">${d.prochainesDisponibilites.map((p) => `<li>${esc(p.titre)} · ${esc(delai(p.date))}</li>`).join('')}</ul>` : '<p class="sm mu m0">Aucune date prévue.</p>'}</div>`;
};

// ---------- Réservations
let FILT = 'tous';
actions['filtre-resa'] = (el) => { FILT = el.dataset.f; etat.rendre(); };
const reservations = async () => {
  const l = await api('/api/superviseur/reservations' + (FILT === 'tous' ? '' : '?statut=' + FILT));
  return `<h2>Réservations</h2><div class="row mb">${['tous', 'en_attente', 'confirmee', 'rejetee', 'annulee', 'livree'].map((f) => `<button class="ch ${FILT === f ? 'on' : ''}" data-act="filtre-resa" data-f="${f}">${f === 'tous' ? 'Toutes' : SL[f]}</button>`).join('')}</div>
${l.length ? tbl(['Réf.', 'Date', 'Client', 'Structure', 'Promoteur', 'Téléphone', 'Produit', 'Qté', 'Statut', 'Disponibilité'], l.map((r) => [`<a class="ul" href="#s-resa-${esc(r.reference)}"><b>${esc(r.reference)}</b></a>`, esc(horodatage(r.cree_le)), esc(r.nom), esc(r.structure || '—'), esc(r.promoteur || '—'), `<a href="tel:${esc(r.telephone)}">${esc(r.telephone)}</a>`, esc(r.titre), `${nb(r.quantite)} ${esc(unite(r.unite, r.quantite))}${r.prete ? ' ✓' : ''}`, pill(r.statut), esc(delai(r.date_dispo_prevue))])) : '<p class="mu">Aucune réservation pour ce filtre.</p>'}`;
};
export async function detailReservation(ref) {
  const r = await api('/api/superviseur/reservations/' + ref), s = r.statut;
  const b = (k, l, c = '') => `<button class="btn ${c}" data-act="resa-action" data-ref="${esc(ref)}" data-k="${k}">${l}</button>`;
  return `<a class="sm" href="#s-reservations">← Réservations</a><h2 class="mt">${esc(r.reference)} ${pill(s)}</h2><div class="cd"><dl><dt>Client</dt><dd>${esc(r.nom)}</dd><dt>Structure</dt><dd>${esc(r.structure || '—')}</dd><dt>Promoteur</dt><dd>${esc(r.promoteur || '—')}</dd>
<dt>Téléphone</dt><dd><a class="ul" href="tel:${esc(r.telephone)}">${esc(r.telephone)}</a></dd><dt>Localité</dt><dd>${esc(r.localite || '—')}</dd>${r.commentaire ? `<dt>Commentaire</dt><dd>${esc(r.commentaire)}</dd>` : ''}
<dt>Produit</dt><dd>${esc(r.titre)}</dd><dt>Quantité</dt><dd>${nb(r.quantite)} ${esc(unite(r.unite, r.quantite))}</dd><dt>Prix à la date de la demande</dt><dd>${r.prix_unitaire == null ? 'Non enregistré (prix communiqué par la ferme, ou réservation antérieure)' : `${nb(r.prix_unitaire)} FCFA / ${esc(unite(r.unite_vente || r.unite, 1))} · total indicatif ${nb(r.prix_unitaire * r.quantite)} FCFA`}</dd><dt>Demande</dt><dd>${esc(horodatage(r.cree_le))}</dd><dt>Disponibilité</dt><dd>${esc(delai(r.date_dispo_prevue))}${r.prete ? ' · <b>produit marqué disponible</b>' : ''}</dd></dl>${frise(r)}
<div class="row">${s === 'en_attente' ? b('confirmer', 'Confirmer') + b('rejeter', 'Rejeter', 'ko') + b('annuler', 'Annuler', 'ln') + b('corriger', 'Corriger la quantité', 'ln') : ''}${s === 'confirmee' ? (r.prete ? '' : b('disponible', 'Marquer comme disponible', 'au')) + b('livrer', 'Marquer comme livrée') + b('annuler', 'Annuler', 'ko') + b('corriger', 'Corriger la quantité', 'ln') : ''}</div></div>
<div class="cd"><h3>Historique</h3>${tbl(['Date', 'De', 'Vers', 'Par', 'Motif'], r.historique.map((h) => [esc(horodatage(h.cree_le)), esc(SL[h.ancien] || '—'), esc(SL[h.nouveau] || h.nouveau), esc(h.acteur || 'Client'), esc(h.motif || '—')]))}
${r.corrections.length ? `<h3 class="mt">Corrections de quantité</h3>${tbl(['Date', 'Avant', 'Après', 'Motif'], r.corrections.map((c) => [esc(horodatage(c.cree_le)), nb(c.ancienne_qte), nb(c.nouvelle_qte), esc(c.motif)]))}` : ''}</div>`;
}
const TITRES = { confirmer: 'Confirmer', rejeter: 'Rejeter', annuler: 'Annuler', livrer: 'Marquer comme livrée', disponible: 'Marquer comme disponible', corriger: 'Corriger la quantité' };
actions['resa-action'] = (el) => {
  const k = el.dataset.k, ref = el.dataset.ref;
  modal(`<h3>${TITRES[k]} ${esc(ref)} ?</h3><form data-form="resa-action" data-ref="${esc(ref)}" data-k="${k}">
${['rejeter', 'annuler'].includes(k) ? '<p class="sm mu">La quantité redevient réservable pour tous les clients.</p>' : ''}${k === 'corriger' ? champ('ra_q', 'Nouvelle quantité', '', { type: 'number', min: 1, step: 1, required: '' }) : ''}
${zone('ra_m', k === 'corriger' ? 'Motif (obligatoire)' : 'Motif (facultatif)')}${barreForm('Valider')}</form>`);
};
formulaires['resa-action'] = async (f) => {
  const k = f.dataset.k, corps = { action: k, motif: val('ra_m') };
  if (k === 'corriger') corps.quantite = Number(val('ra_q'));
  await api(`/api/superviseur/reservations/${f.dataset.ref}/action`, { methode: 'POST', corps });
  fermer(); toast(TITRES[k] + ' : ' + f.dataset.ref); etat.rendre();
};

// ---------- Annonces
let ANN = [];
const annonces = async () => {
  ANN = await api('/api/commerce/offres');
  const bt = (id, k, l, c = 'ln') => `<button class="btn ${c} pt" data-act="ann-statut" data-id="${id}" data-k="${k}">${l}</button>`; // suspendre = indisponible temporairement ; republier = remise en vente
  return `<h2>Offres, prix et stocks</h2><p class="sm mu">Prix, quantités réservables, périodes de disponibilité et photos des offres. « Suspendre » = indisponible temporairement : les réservations existantes sont conservées.</p><button class="btn au mb" data-act="offre-nouvelle">+ Nouvelle offre</button>${tbl(['Annonce', 'Statut', 'Annoncé', 'En attente', 'Confirmé', 'Rejeté / annulé', 'Réservable', 'Livré', 'Disponible réel', 'Actions'], ANN.map((a) => [
    `<b>${esc(a.titre)}</b>${a.produit_actif === 0 ? ' <span class="s close">produit désactivé</span>' : ''}<br><span class="sm mu">${esc(a.produit)} · ${a.prix == null ? 'prix non renseigné' : nb(a.prix) + ' FCFA / ' + esc(unite(a.unite, 1))} · Lot ${esc(a.lot)}${a.qte_estimee != null ? ` · estimée ${nb(a.qte_estimee)}, marge ${nb(a.marge_securite)}` : ''}</span>`, pillA(a.statut), nb(a.qte_annoncee), nb(a.qte_en_attente), nb(a.qte_confirmee), nb(a.qte_liberee), nb(a.qte_restante), nb(a.qte_livree), a.qte_reelle != null ? `${nb(a.qte_reelle)} ${esc(unite(a.unite, a.qte_reelle))}` : '—',
    `<span class="row">${a.statut === 'proposee' ? bt(a.id, 'publier', 'Valider et publier', '') : a.statut === 'publiee' ? bt(a.id, 'suspendre', 'Déclarer indisponible') + bt(a.id, 'cloturer', 'Clôturer') : a.statut === 'suspendue' ? bt(a.id, 'publier', 'Remettre en vente') + bt(a.id, 'cloturer', 'Clôturer') : ''}${a.statut !== 'close' ? bt(a.id, 'modifier', 'Modifier') : ''}</span>`]))}`;
};
annonces.apres = () => { if (etat.ouvrirOffre) { const a = ANN.find((x) => x.id === etat.ouvrirOffre); etat.ouvrirOffre = null; if (a) editerAnnonce(a); } };
actions['ann-statut'] = async (el) => {
  const id = Number(el.dataset.id), k = el.dataset.k, a = ANN.find((x) => x.id === id);
  if (k === 'modifier') return editerAnnonce(a);
  if (k === 'cloturer' && !window.confirm(`Clôturer « ${a.titre} » ? Les quantités non réservées ne seront plus vendables.`)) return;
  await api(`/api/superviseur/annonces/${id}/statut`, { methode: 'POST', corps: { action: k } });
  toast({ publier: 'Annonce publiée', suspendre: 'Annonce suspendue', cloturer: 'Annonce clôturée' }[k] + '.'); etat.rendre();
};
export async function editerAnnonce(a) {
  let photos = a.photos || [];
  try { photos = await api(`/api/superviseur/annonces/${a.id}/photos`); } catch { /* la liste de la page sert de repli */ } // toujours la liste à jour
  PH = { annonceId: a.id, photos, choix: [], etat: '' };
  const reservee = a.qte_en_attente + a.qte_confirmee, max = a.qte_annoncable == null ? null : Math.max(0, a.qte_annoncable - (a.qte_engagee_lot - a.qte_annoncee));
  const u = unite(a.unite, 2);
  modal(`<h3>Modifier · ${esc(a.titre)}</h3><form data-form="ann-edit" data-id="${a.id}">${champ('ae_t', 'Titre', a.titre, { required: '', maxlength: 120 })}${champ('ae_e', 'Espèce (sinon celle du produit)', a.espece || '', { maxlength: 80 })}
<h3 class="mt">Prix</h3>${champ('ae_p', `Prix (FCFA par ${a.unite === 'kg' ? 'kg' : a.unite})`, a.prix ?? '', { type: 'number', min: 0, step: 1, inputmode: 'numeric' })}<p class="sm mu m0">Un changement de prix ne modifie jamais les réservations déjà enregistrées : elles gardent le prix de leur date.</p>${champ('ae_i', 'Information tarifaire affichée aux clients', a.info_tarifaire || '', { maxlength: 300 })}
<h3 class="mt">Stock</h3><p class="sm mu m0">Réservé : <b>${nb(a.qte_en_attente)}</b> en attente + <b>${nb(a.qte_confirmee)}</b> confirmé(s) = ${nb(reservee)} ${esc(u)}. La quantité proposée ne peut pas descendre sous ce total.</p>
${champ('ae_q', `Quantité proposée à la réservation (minimum ${nb(reservee)}${max == null ? '' : `, maximum ${nb(max)}`})`, a.qte_annoncee, { type: 'number', min: reservee, ...(max == null ? {} : { max }), step: 1, required: '', inputmode: 'numeric' })}
${champ('ae_r', 'Quantité réellement disponible (facultatif)', a.qte_reelle ?? '', { type: 'number', min: 0, step: 1, inputmode: 'numeric' })}<button class="btn ln pt mt" type="button" data-act="ann-prevision" data-id="${a.id}">Actualiser la prévision de production du lot</button>
<h3 class="mt">Disponibilité</h3>${champ('ae_d', 'Disponible à partir du', a.date_dispo_prevue || '', { type: 'date' })}${champ('ae_f', 'Jusqu\'au (facultatif)', a.date_dispo_fin || '', { type: 'date' })}
<h3 class="mt">Présentation</h3>${zone('ae_x', 'Description (sinon celle du produit)', a.description || '')}${zone('ae_c', 'Conditions de retrait ou de livraison', a.conditions_retrait || '')}
${barreForm()}</form>\n<h3 class="mt">Photos</h3><div id="ae_ph">${htmlPhotos()}</div>`);
}
actions['ann-prevision'] = (el) => {
  const a = ANN.find((x) => x.id === Number(el.dataset.id));
  modal(`<h3>Prévision du lot · ${esc(a.lot)}</h3><p class="sm mu">Quantité commercialisable = estimée − marge. Si la production estimée baisse en dessous de ce qui est déjà proposé, rien n'est annulé : une alerte d'écart est créée.</p><form data-form="ann-prevision" data-id="${a.id}">
${champ('ap_e', 'Production estimée', a.qte_estimee ?? '', { type: 'number', min: 0, step: 1, required: '', inputmode: 'numeric' })}${champ('ap_m', 'Marge de sécurité', a.marge_securite ?? 0, { type: 'number', min: 0, step: 1, inputmode: 'numeric' })}${champ('ap_d', 'Date de disponibilité prévue', a.date_dispo_prevue || '', { type: 'date' })}${barreForm('Enregistrer la prévision')}</form>`);
};
formulaires['ann-prevision'] = async (f) => {
  const r = await api(`/api/commerce/offres/${f.dataset.id}/prevision`, { methode: 'POST', corps: { qte_estimee: Number(val('ap_e')), marge_securite: Number(val('ap_m') || 0), date_dispo_prevue: val('ap_d') } });
  fermer(); toast(r.alerte_ecart ? 'Prévision enregistrée — écart signalé : arbitrez les quantités.' : 'Prévision enregistrée.'); etat.rendre();
};
formulaires['ann-edit'] = async (f) => {
  const id = Number(f.dataset.id), num = (k) => (val(k) === '' ? null : Number(val(k)));
  const r = await api('/api/commerce/offres/' + id, { methode: 'PATCH', corps: { titre: val('ae_t'), espece: val('ae_e'), prix: num('ae_p'), info_tarifaire: val('ae_i'), qte_annoncee: Number(val('ae_q')), qte_reelle: num('ae_r'), date_dispo_prevue: val('ae_d'), date_dispo_fin: val('ae_f'), description: val('ae_x'), conditions_retrait: val('ae_c') } });
  fermer(); toast(r.modifications.length ? 'Annonce enregistrée.' : 'Aucune modification.'); etat.rendre();
};


// ---------- Photos d'une annonce : sélection, aperçu, réduction dans le navigateur, envoi, remplacement, suppression, photo principale
// Les images sont réduites ici (téléphones : envoi léger sur réseau limité, métadonnées GPS retirées) ; le serveur revalide tout.
let PH = { annonceId: 0, photos: [], choix: [], etat: '' };
const MAXPH = 8;
const htmlPhotos = () => {
  const p = PH, place = MAXPH - p.photos.length;
  return `${p.photos.length ? `<div class="pg">${p.photos.map((x) => `<figure><img src="${esc(x.mini)}" alt="Photo ${x.principale ? 'principale' : ''}" loading="lazy"><figcaption>${x.principale ? '★ Principale' : 'Photo'}</figcaption>${x.principale ? '' : `<button class="btn ln" type="button" data-act="ph-principale" data-id="${x.id}">Définir principale</button>`}<button class="btn ln" type="button" data-act="ph-remplacer" data-id="${x.id}">Remplacer</button><button class="btn ln" type="button" data-act="ph-supprimer" data-id="${x.id}">Supprimer</button></figure>`).join('')}</div>` : '<p class="sm mu">Aucune photo. L\'annonce reste publiable sans photo.</p>'}
${p.choix.length ? `<p class="sm">À téléverser (${p.choix.length}) :</p><div class="pg">${p.choix.map((c, i) => `<figure><img src="${esc(c.apercu)}" alt="Aperçu ${i + 1}"><figcaption>${esc(c.nom).slice(0, 24)}</figcaption><button class="btn ln" type="button" data-act="ph-retirer" data-i="${i}">Retirer</button></figure>`).join('')}</div><div class="row"><button class="btn" type="button" data-act="ph-envoyer">Téléverser ${p.choix.length} photo(s)</button></div>` : ''}
${place > 0 ? `<label for="ph_f">Ajouter des photos (JPEG, PNG ou WebP, ${place} maximum)</label><input id="ph_f" type="file" accept="image/jpeg,image/png,image/webp" multiple data-in="ph-choix">` : '<p class="sm mu">Maximum de 8 photos atteint.</p>'}
<input id="ph_r" class="cache" type="file" accept="image/jpeg,image/png,image/webp" data-in="ph-remplace" hidden>
<p class="sm ${/^✅/.test(p.etat) ? 'nt ok' : 'mu'}" role="status">${esc(p.etat)}</p>`;
};
const majPhotos = () => { const z = $('#ae_ph'); if (z) z.innerHTML = htmlPhotos(); };

async function bitmap(fichier) {
  if (window.createImageBitmap) { try { return await createImageBitmap(fichier, { imageOrientation: 'from-image' }); } catch { /* repli ci-dessous */ } }
  const url = URL.createObjectURL(fichier);
  try { return await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error('Image illisible : ' + fichier.name)); i.src = url; }); } finally { URL.revokeObjectURL(url); }
}
const versBlob = (canvas, type, q) => new Promise((ok) => canvas.toBlob(ok, type, q));
async function reduire(fichier) {
  const img = await bitmap(fichier);
  const L = img.width || img.naturalWidth, H = img.height || img.naturalHeight;
  if (!L || !H) throw new Error('Image illisible : ' + fichier.name);
  const faire = async (max, q, type) => {
    const k = Math.min(1, max / Math.max(L, H)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(L * k)); c.height = Math.max(1, Math.round(H * k));
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
    return versBlob(c, type, q);
  };
  let type = 'image/webp', test = await faire(64, 0.8, type);
  if (!test || test.type !== 'image/webp') type = 'image/jpeg'; // navigateurs sans encodage WebP
  let grand = await faire(1600, 0.82, type), q = 0.82;
  while (grand && grand.size > 1_400_000 && q > 0.4) { q -= 0.12; grand = await faire(1600, q, type); }
  const mini = await faire(480, 0.75, type);
  if (!grand || !mini) throw new Error('Réduction impossible : ' + fichier.name);
  return { grand, mini, type };
}
saisies['ph-choix'] = (el) => {
  const restant = MAXPH - PH.photos.length - PH.choix.length;
  const l = [...el.files].slice(0, Math.max(0, restant));
  for (const f of l) PH.choix.push({ fichier: f, nom: f.name, apercu: URL.createObjectURL(f) });
  PH.etat = el.files.length > l.length ? `Seules ${l.length} photo(s) ont été retenues (maximum ${MAXPH} par annonce).` : '';
  majPhotos();
};
actions['ph-retirer'] = (el) => { const [c] = PH.choix.splice(Number(el.dataset.i), 1); if (c) URL.revokeObjectURL(c.apercu); majPhotos(); };
async function envoyer(fichier, extra = {}) {
  const r = await reduire(fichier), fd = new FormData(), ext = r.type === 'image/webp' ? 'webp' : 'jpg';
  fd.append('grand', r.grand, 'photo.' + ext); fd.append('mini', r.mini, 'mini.' + ext);
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  return televerser(`/api/superviseur/annonces/${PH.annonceId}/photos`, fd);
}
actions['ph-envoyer'] = async (el) => {
  el.disabled = true; let ok = 0, derniere = null;
  const total = PH.choix.length;
  for (const c of [...PH.choix]) {
    PH.etat = `Envoi ${ok + 1} / ${total}…`; majPhotos();
    try { derniere = await envoyer(c.fichier); ok++; URL.revokeObjectURL(c.apercu); PH.choix = PH.choix.filter((x) => x !== c); PH.photos = derniere.photos; }
    catch (e) { PH.etat = `Échec pour « ${c.nom} » : ${e.message}`; majPhotos(); return; } // les photos restantes restent à envoyer : « Téléverser » relance
  }
  PH.etat = `✅ ${ok} photo(s) téléversée(s).`; majPhotos(); toast('Photos téléversées.');
};
actions['ph-remplacer'] = (el) => { const i = $('#ph_r'); i.dataset.id = el.dataset.id; i.hidden = false; i.click(); i.hidden = true; };
saisies['ph-remplace'] = async (el) => {
  const f = el.files[0]; if (!f) return;
  PH.etat = 'Remplacement en cours…'; majPhotos();
  try { const r = await envoyer(f, { remplace: el.dataset.id }); PH.photos = r.photos; PH.etat = '✅ Photo remplacée.'; } catch (e) { PH.etat = 'Échec : ' + e.message; }
  majPhotos();
};
actions['ph-supprimer'] = async (el) => {
  if (!window.confirm('Supprimer cette photo ? Elle disparaîtra de l\'annonce et du stockage.')) return;
  const r = await api('/api/superviseur/photos/' + el.dataset.id, { methode: 'DELETE' });
  PH.photos = r.photos; PH.etat = '✅ Photo supprimée.'; majPhotos();
};
actions['ph-principale'] = async (el) => {
  const r = await api(`/api/superviseur/photos/${el.dataset.id}/principale`, { methode: 'POST', corps: {} });
  PH.photos = r.photos; PH.etat = '✅ Photo principale mise à jour.'; majPhotos();
};

// ---------- Notifications internes
const notifications = async () => {
  const d = await api('/api/superviseur/notifications');
  return `<h2>Notifications</h2>${d.non_lues ? `<button class="btn ln mb" data-act="notif-lues">Tout marquer comme lu (${d.non_lues})</button>` : ''}
${d.notifications.length ? `<ul class="notif cd">${d.notifications.map((n) => `<li class="${n.lue ? '' : 'nl'}">${esc(n.texte)}<small>${esc(horodatage(n.cree_le))}${n.reference ? ` · <a class="ul" href="#s-resa-${esc(n.reference)}">${esc(n.reference)}</a>` : ''}</small></li>`).join('')}</ul>` : '<p class="mu">Aucune notification.</p>'}
<p class="sm mu">Ces notifications sont conservées dans l'application. L'envoi par SMS, WhatsApp ou e-mail n'est pas activé tant qu'un fournisseur n'a pas été choisi.</p>`;
};
actions['notif-lues'] = async () => { await api('/api/superviseur/notifications/lues', { methode: 'POST', corps: {} }); etat.rendre(); };

// ---------- Comptes partenaires
const comptes = async () => {
  const p = await api('/api/superviseur/partenaires');
  const bt = (u) => `<button class="btn ln pt" data-act="compte-actif" data-id="${u.id}" data-a="${u.actif ? 0 : 1}">${u.actif ? 'Désactiver' : 'Réactiver'}</button>${u.actif ? ` <button class="btn ln pt" data-act="partenaire-reinit" data-id="${u.id}" data-nom="${esc(u.nom)}">Mot de passe</button>` : ''}`;
  return `<h2>Comptes</h2><div class="cd"><p class="sm m0">Techniciens et superviseurs (invitations par lien personnel) : <a class="ul" href="#s-utilisateurs">Gestion des utilisateurs</a>.</p></div><button class="btn au mb" data-act="compte-nouveau">+ Nouveau compte partenaire</button><h3>Partenaires</h3>
${p.length ? tbl(['Partenaire', 'Structure', 'Promoteur', 'Téléphone', 'Localité', 'Réservations', 'Compte'], p.map((u) => [esc(u.nom), esc(u.structure || '—'), esc(u.promoteur || '—'), esc(u.telephone || '—'), esc(u.localite || '—'), nb(u.nb_reservations), u.actif ? bt(u) : `<span class="mu">Désactivé</span> ${bt(u)}`])) : '<p class="mu">Aucun partenaire inscrit.</p>'}`;
};
actions['partenaire-reinit'] = async (el) => {
  if (!window.confirm(`Générer un lien de réinitialisation pour ${el.dataset.nom} ?`)) return;
  afficherLien(await api(`/api/superviseur/comptes/${el.dataset.id}/reinitialisation`, { methode: 'POST', corps: {} }));
};
actions['compte-actif'] = async (el) => { await api(`/api/superviseur/utilisateurs/${el.dataset.id}/actif`, { methode: 'POST', corps: { actif: el.dataset.a === '1' } }); toast('Compte mis à jour.'); etat.rendre(); };
actions['compte-nouveau'] = () => modal(`<h3>Nouveau compte partenaire</h3><form data-form="compte-nouveau">
${champ('cn_n', 'Nom et prénom', '', { required: '' })}${champ('cn_i', 'Identifiant (e-mail ou téléphone)', '', { required: '', autocomplete: 'off' })}${champ('cn_m', 'Mot de passe provisoire (10 caractères minimum)', '', { type: 'password', required: '', minlength: 10, autocomplete: 'new-password' })}
${barreForm('Créer le compte')}</form>`);
formulaires['compte-nouveau'] = async () => { await api('/api/superviseur/utilisateurs', { methode: 'POST', corps: { role: 'partenaire', nom: val('cn_n'), identifiant: val('cn_i'), motDePasse: $('#cn_m').value } }); fermer(); toast('Compte créé.'); etat.rendre(); };

// ---------- Gestion des utilisateurs : techniciens et superviseurs, invitations par lien personnel
// L'interface n'est qu'un confort : chaque action est revérifiée par le serveur (droits relus en base), qui refuse tout ce que le compte connecté n'a pas le droit de faire.
const STATUT = { en_attente: ['en_attente', "En attente d'activation"], actif: ['confirmee', 'Actif'], desactive: ['close', 'Désactivé'] };
const ETAT_INV = { valide: ['en_attente', 'Lien valide'], utilisee: ['confirmee', 'Utilisée'], expiree: ['close', 'Expirée'], revoquee: ['rejetee', 'Révoquée'] };
let CMP = { droits: {}, techniciens: [], superviseurs: [] };
const utilisateurs = async () => {
  const [c, inv] = await Promise.all([api('/api/superviseur/comptes'), api('/api/superviseur/invitations')]);
  CMP = c; const d = c.droits;
  const pillS = (u) => `<span class="s ${STATUT[u.statut][0]}">${STATUT[u.statut][1]}</span>`;
  const bt = (act, id, l, c2 = 'ln') => `<button class="btn ${c2} pt" data-act="${act}" data-id="${id}">${l}</button>`;
  const peutInvitation = (u) => u.role === 'technicien' || d.principal || (d.peut_inviter_superviseurs && u.invite_par_id === d.id);
  const act = (u) => {
    if (u.id === d.id) return '<span class="mu">Votre compte</span>';
    if (u.principal) return '<span class="mu">Compte protégé</span>';
    if (u.statut === 'en_attente') return peutInvitation(u) ? `<span class="row">${bt('inv-renouveler', u.id, 'Renouveler le lien')}${bt('inv-revoquer', u.id, 'Révoquer')}</span>` : '<span class="mu">—</span>';
    if (u.role === 'superviseur' && !d.principal) return '<span class="mu">Réservé au principal</span>';
    const l = [bt('cmp-actif', u.id, u.statut === 'actif' ? 'Désactiver' : 'Réactiver')];
    if (u.statut === 'actif') l.push(bt('cmp-reinit', u.id, 'Réinitialiser le mot de passe'));
    if (u.role === 'superviseur' && d.principal && u.statut === 'actif') l.push(bt('cmp-transfert', u.id, 'Transférer le statut de principal'));
    if (u.role === 'superviseur' && d.principal && u.statut === 'actif') l.push(bt('cmp-delegation', u.id, u.delegue ? "Retirer l'autorisation d'inviter" : "Autoriser à inviter"));
    return `<span class="row">${l.join('')}</span>`;
  };
  const coord = (u) => [u.identifiant, u.telephone, u.email].filter(Boolean).map(esc).join('<br>');
  const T = ['Nom', 'Coordonnées', 'Statut', 'Créé le'];
  const lignesT = c.techniciens.map((u) => [`<b>${esc(u.nom)}</b>`, coord(u), pillS(u), esc(horodatage(u.cree_le)), act(u)]);
  const lignesS = c.superviseurs.map((u) => [`<b>${esc(u.nom)}</b>`, coord(u), u.principal ? 'Principal' : 'Secondaire' + (u.delegue ? ' · peut inviter' : ''), pillS(u), esc(horodatage(u.cree_le)), esc(u.derniere_connexion ? horodatage(u.derniere_connexion) : '—'), act(u)]);
  return `<a class="sm" href="#s-partenaires">← Comptes</a><h2 class="mt">Gestion des utilisateurs</h2>
<p class="sm mu">Chaque nouvel utilisateur reçoit un <b>lien d'invitation personnel</b> (à usage unique, valable 7 jours) et choisit lui-même son mot de passe. Tant qu'il n'a pas activé son compte, il n'a aucun accès. Tous les superviseurs partagent les mêmes données.</p>
<div class="row mb"><button class="btn au" data-act="inv-nouvelle" data-role="technicien">+ Ajouter un technicien</button>${d.peut_inviter_superviseurs ? '<button class="btn au" data-act="inv-nouvelle" data-role="superviseur">+ Ajouter un superviseur</button>' : ''}</div>
<h3>Techniciens</h3>${c.techniciens.length ? tbl([...T, 'Actions'], lignesT) : '<p class="mu">Aucun technicien.</p>'}
<h3 class="mt">Superviseurs</h3>${!d.peut_inviter_superviseurs ? '<p class="sm mu">Seul le superviseur principal (ou un superviseur qu\'il autorise) peut inviter de nouveaux superviseurs.</p>' : ''}${tbl(['Nom', 'Coordonnées', 'Rôle', 'Statut', 'Créé le', 'Dernière connexion', 'Actions'], lignesS)}
<h3 class="mt">Invitations</h3>${inv.length ? tbl(['Personne', 'Rôle', 'Créée le', 'Par', 'Expire le', 'État'], inv.map((i) => [`<b>${esc(i.nom)}</b>`, esc({ superviseur: 'Superviseur', technicien: 'Technicien', fournisseur: 'Fournisseur' }[i.role] || i.role), esc(horodatage(i.cree_le)), esc(i.cree_par || '—'), esc(horodatage(i.expire_le)), `<span class="s ${ETAT_INV[i.etat][0]}">${ETAT_INV[i.etat][1]}</span>`])) : '<p class="mu">Aucune invitation.</p>'}
<p class="sm mu">Un lien n'est affiché qu'au moment de sa création : il n'est conservé nulle part sous forme lisible. En cas de perte, « Renouveler le lien » révoque l'ancien et en crée un nouveau.</p>`;
};
const MSG_COURRIEL = { sans_adresse: "Aucune adresse e-mail n'est enregistrée pour ce compte : aucun e-mail n'a été envoyé.", non_configure: "L'envoi d'e-mails n'est pas encore configuré : aucun e-mail n'a été envoyé.", echec: "L'e-mail n'a pas pu être envoyé (voir Réglages › E-mails)." };
export const courrielHtml = (c) => (!c ? '' : c.envoye ? '<p class="message ok" role="status">✅ Un e-mail contenant ce lien vient d\'être envoyé à l\'adresse enregistrée.</p>' : `<p class="message erreur" role="status">✉️ ${esc(MSG_COURRIEL[c.raison] || 'Aucun e-mail envoyé.')} Transmettez le lien vous-même.</p>`);
export const afficherLien = (r) => modal(`<h3>${r.validite_minutes ? 'Lien de réinitialisation' : "Lien d'invitation"} · ${esc(r.nom)}</h3><p class="sm">Transmettez ce lien <b>uniquement à ${esc(r.nom)}</b> (WhatsApp ou autre). Il ne peut servir qu'une fois et expire dans ${r.validite_minutes ? r.validite_minutes + ' minutes' : Math.round(r.validite_heures / 24) + ' jours'}. <b>Il ne sera plus affiché après la fermeture de cette fenêtre.</b></p>${courrielHtml(r.courriel)}
<label for="lien_v">Lien personnel</label><input id="lien_v" readonly value="${esc(r.lien)}" data-sans-garde>
<div class="row mt"><button class="btn" type="button" data-act="lien-copier">Copier le lien</button><a class="btn ln" target="_blank" rel="noopener noreferrer" href="https://wa.me/?text=${encodeURIComponent(r.validite_minutes ? `Bonjour ${r.nom}, voici votre lien personnel pour choisir un nouveau mot de passe sur Champ de Réserve (valable ${r.validite_minutes} minutes) : ${r.lien}` : `Bonjour ${r.nom}, voici votre lien personnel pour activer votre compte ${r.role} sur Champ de Réserve : ${r.lien}`)}">Envoyer par WhatsApp</a></div>
<p id="lien_msg" class="sm" role="status"></p><button class="btn w mt" type="button" data-act="fermer">Terminer</button>`);
actions['lien-copier'] = async () => {
  const i = $('#lien_v'), m = $('#lien_msg');
  try { await navigator.clipboard.writeText(i.value); m.textContent = '✅ Lien copié.'; } catch { i.focus(); i.select(); m.textContent = 'Copie automatique impossible : le lien est sélectionné, copiez-le (appui long sur téléphone).'; }
};
actions['inv-nouvelle'] = (el) => {
  const r = el.dataset.role, sup = r === 'superviseur';
  modal(`<h3>${sup ? 'Ajouter un superviseur' : 'Ajouter un technicien'}</h3><form data-form="inv-nouvelle" data-role="${r}">
${champ('iv_n', 'Nom et prénom', '', { required: '', maxlength: 100, autocomplete: 'off' })}${champ('iv_i', sup ? 'Identifiant de connexion (e-mail ou téléphone)' : 'Identifiant de connexion (e-mail ou téléphone, sans espace)', '', { required: '', maxlength: 120, autocomplete: 'off' })}
${champ('iv_t', 'Téléphone professionnel (facultatif)', '', { type: 'tel', placeholder: '07 07 07 07 07' })}${champ('iv_e', "E-mail professionnel (facultatif : le lien lui est aussi envoyé si le service d'e-mails est configuré)", '', { type: 'email', maxlength: 120 })}
<p class="sm mu">Le compte sera créé en attente. ${esc(sup ? 'Le superviseur' : 'Le technicien')} définira son mot de passe en ouvrant le lien.</p>${barreForm('Créer le compte et générer le lien')}</form>`);
};
formulaires['inv-nouvelle'] = async (f) => {
  const r = await api(`/api/superviseur/invitations/${f.dataset.role}`, { methode: 'POST', corps: { nom: val('iv_n'), identifiant: val('iv_i'), telephone: val('iv_t'), email: val('iv_e') } });
  afficherLien(r); etat.rendre();
};
actions['inv-renouveler'] = async (el) => {
  const u = [...CMP.techniciens, ...CMP.superviseurs].find((x) => x.id === Number(el.dataset.id));
  if (!window.confirm(`Renouveler le lien de ${u.nom} ? L'ancien lien ne fonctionnera plus.`)) return;
  const r = await api(`/api/superviseur/comptes/${u.id}/invitation`, { methode: 'POST', corps: {} });
  afficherLien(r); etat.rendre();
};
actions['inv-revoquer'] = async (el) => {
  const u = [...CMP.techniciens, ...CMP.superviseurs].find((x) => x.id === Number(el.dataset.id));
  if (!window.confirm(`Révoquer l'invitation de ${u.nom} ? Le lien cessera de fonctionner (vous pourrez en créer un nouveau).`)) return;
  await api(`/api/superviseur/comptes/${u.id}/invitation/revoquer`, { methode: 'POST', corps: {} });
  toast('Invitation révoquée.'); etat.rendre();
};
actions['cmp-actif'] = async (el) => {
  const u = [...CMP.techniciens, ...CMP.superviseurs].find((x) => x.id === Number(el.dataset.id)), desactiver = u.statut === 'actif';
  if (desactiver && !window.confirm(`Désactiver le compte de ${u.nom} ? Ses connexions en cours seront coupées immédiatement.`)) return;
  await api(`/api/superviseur/utilisateurs/${u.id}/actif`, { methode: 'POST', corps: { actif: !desactiver } });
  toast(desactiver ? 'Compte désactivé.' : 'Compte réactivé.'); etat.rendre();
};
actions['cmp-reinit'] = async (el) => {
  const u = [...CMP.techniciens, ...CMP.superviseurs].find((x) => x.id === Number(el.dataset.id));
  if (!window.confirm(`Générer un lien de réinitialisation pour ${u.nom} ? Un éventuel lien précédent sera invalidé.`)) return;
  afficherLien(await api(`/api/superviseur/comptes/${u.id}/reinitialisation`, { methode: 'POST', corps: {} }));
};
actions['cmp-transfert'] = (el) => {
  const u = CMP.superviseurs.find((x) => x.id === Number(el.dataset.id));
  modal(`<h3>Transférer le statut de principal</h3><form data-form="transfert" data-id="${u.id}" data-ident="${esc(u.identifiant)}">
<p class="message erreur">Action sensible. ${esc(u.nom)} deviendra superviseur principal et vous deviendrez superviseur secondaire (sans délégation). Seul le nouveau principal pourra ensuite inviter des superviseurs et gérer leurs comptes.</p>
${champ('tr_c', `Pour confirmer, saisissez l'identifiant du destinataire : ${u.identifiant}`, '', { required: '', autocomplete: 'off' })}${champ('tr_m', 'Votre mot de passe', '', { type: 'password', required: '', autocomplete: 'current-password' })}
${barreForm('Transférer le statut')}</form>`);
};
formulaires['transfert'] = async (f) => {
  await api(`/api/superviseur/superviseurs/${f.dataset.id}/transfert-principal`, { methode: 'POST', corps: { confirmation: val('tr_c'), motDePasse: $('#tr_m').value } });
  fermer(); toast('Statut de principal transféré.'); etat.rendre();
};
actions['cmp-delegation'] = async (el) => {
  const u = CMP.superviseurs.find((x) => x.id === Number(el.dataset.id)), accorder = !u.delegue;
  if (!window.confirm(accorder ? `Autoriser ${u.nom} à inviter d'autres superviseurs ?` : `Retirer à ${u.nom} l'autorisation d'inviter des superviseurs ?`)) return;
  await api(`/api/superviseur/superviseurs/${u.id}/delegation`, { methode: 'POST', corps: { delegue: accorder } });
  toast(accorder ? 'Autorisation accordée.' : 'Autorisation retirée.'); etat.rendre();
};

// ---------- Journal et réglages
const journal = async () => { const l = await api('/api/superviseur/journal'); return `<h2>Journal des actions</h2>${l.length ? tbl(['Date', 'Utilisateur', 'Action', 'Objet', 'Détail'], l.map((j) => [esc(horodatage(j.cree_le)), esc(j.acteur || 'Système'), esc(j.action), esc(j.objet || '—'), esc(j.detail || '—')])) : '<p class="mu">Aucune opération enregistrée.</p>'}`; };
const ETAT_COURRIEL = { a_envoyer: 'en attente', en_cours: 'en cours', envoye: 'envoyés', echec: 'en échec', non_configure: 'non envoyés (service non configuré)' };
const blocCourriels = async () => {
  let c; try { c = await api('/api/superviseur/courriels'); } catch (e) { return `<div class="cd"><h3>E-mails</h3><p class="sm m0">État indisponible : ${esc(e.message)}</p></div>`; }
  const n = Object.entries(c.comptes).map(([k, v]) => `${nb(v)} ${ETAT_COURRIEL[k] || k}`).join(' · ');
  return `<div class="cd"><h3>✉️ E-mails</h3>${c.configure ? "<p class=\"message ok m0\" role=\"status\">Service d'envoi configuré (clé, expéditeur et adresse du site renseignés). Cela ne prouve pas que le domaine d'envoi soit vérifié chez le prestataire : faites un essai réel.</p>"
    : `<p class="message erreur m0" role="status"><b>Aucun e-mail ne part pour l'instant.</b> Il manque : ${c.manquants.map((m) => esc(m)).join(' ; ')}. Voir docs/18-EMAILS.md.</p>`}
<p class="sm">${n ? "Boîte d'envoi : " + esc(n) + '.' : "Aucun e-mail dans la boîte d'envoi."}${!c.configure && c.comptes.a_envoyer ? " Tant que le service n'est pas configuré, la tâche planifiée marque ces e-mails « non envoyés » : ils ne seront jamais expédiés plus tard." : ''}${c.derniere_erreur ? ` Dernier échec : ${esc(c.derniere_erreur.message || '')}` : ''}</p>
${c.recents.length ? `<details><summary class="sm">Derniers e-mails (adresses masquées)</summary>${tbl(['Date', 'Événement', 'Destinataire', 'État', 'Essais'], c.recents.slice(0, 20).map((x) => [esc(horodatage(x.cree_le)), esc(String(x.evenement).replace(/_/g, ' ')), esc(x.destinataire), esc(ETAT_COURRIEL[x.statut] || x.statut), nb(x.tentatives)]))}</details>` : ''}</div>`;
};
const parametres = async () => {
  const p = await api('/api/superviseur/parametres');
  return `<h2>Réglages</h2><form class="cd" data-form="parametres">${champ('pa_t', 'Numéro officiel de Fleurichamps (affiché au public)', p.contact_telephone || '', { type: 'tel', placeholder: '07 07 07 07 07' })}${zone('pa_c', 'Conditions de retrait par défaut', p.conditions_retrait_defaut || '')}
${champ('pa_d', 'Délai de traitement d’une demande (heures)', p.delai_traitement_heures || '', { type: 'number', min: 1, step: 1 })}<p class="sm mu m0">Au-delà de ce délai, une demande en attente est signalée sur le tableau de bord. Elle n'est jamais expirée automatiquement.</p>
${champ('pa_s', 'Seuil « stock presque réservé » (% du stock annoncé)', p.seuil_presque_reserve_pct || '', { type: 'number', min: 1, max: 99, step: 1, placeholder: '15' })}${barreForm('Enregistrer', false)}</form>
<p class="sm">Le numéro public, les conditions de retrait et la présentation de Fleurichamps se gèrent dans <a class="ul" href="#s-presentation">Commerce › Présentation</a>.</p>
<div class="cd"><h3>Notifications</h3><p class="sm m0">Les <b>notifications dans l'application</b> (cloche du superviseur, espace client) fonctionnent toujours. <b>Aucun SMS ni WhatsApp</b> n'est envoyé : aucun fournisseur de ce type n'est configuré. Les <b>e-mails</b> dépendent de la configuration ci-dessous. Les clients sans compte suivent leur réservation avec leur référence et leur code.</p></div>${await blocCourriels()}${blocApparence()}`;
};
formulaires.parametres = async () => { await api('/api/superviseur/parametres', { methode: 'PUT', corps: { contact_telephone: val('pa_t'), conditions_retrait_defaut: val('pa_c'), delai_traitement_heures: val('pa_d'), seuil_presque_reserve_pct: val('pa_s') } }); toast('Réglages enregistrés.'); etat.rendre(); };

export const pages = { 's-reservations': reservations, 's-annonces': annonces, 's-partenaires': comptes, 's-utilisateurs': utilisateurs, 's-historique': journal, 's-parametres': parametres, 's-notifications': notifications };
