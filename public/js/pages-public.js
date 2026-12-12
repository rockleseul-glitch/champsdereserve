// Espace public : accueil, catalogue, fiche produit + réservation en 3 étapes, suivi, infos. Données 100 % issues de l'API.
import { api } from './api.js';
import { etat, actions, formulaires } from './etat.js';
import { esc, nb, unite, dateCourte, jourHorodatage, dispo, badges, barrePublique, pill, frise, champ, zone, val, erreurHtml, tbl, modal } from './ui.js';
import { blocApparence } from './theme.js';

const FM = {}; // état des formulaires en mémoire (jamais écrit sur le disque : le code de suivi n'est montré qu'ici)
export const prix = (a) => (a.prix == null ? 'Prix communiqué par la ferme' : `${nb(a.prix)} FCFA / ${a.unite === 'kg' ? 'kg' : a.unite}`);
export const retrait = (a) => a.conditions_retrait || etat.config.conditions_retrait_defaut || 'Précisés par la ferme après confirmation';
const icone = (a) => (/alevin/i.test(a.produit || '') ? '🐟' : '🐠');
const contact = () => (etat.config.contact_telephone ? `<a class="ul" href="tel:${esc(etat.config.contact_telephone)}">${esc(etat.config.contact_telephone)}</a>` : '');
// Numéro valide côté interface (le serveur reste l'autorité) : 10 chiffres ivoiriens, ou indicatif explicite.
export const telOk = (t) => { const s = String(t).replace(/[^\d+]/g, ''), d = s.replace(/\D/g, ''); return s.startsWith('+') || s.startsWith('00') ? d.length >= 11 && d.length <= 15 : d.length === 10 || (d.length >= 11 && d.length <= 15); };

export const photo = (a) => `<div class="ph">${a.photos && a.photos[0] ? `<img src="${esc(a.photos[0].mini)}" alt="${esc(a.titre)}" loading="lazy" decoding="async">` : a.photo_url ? `<img src="${esc(a.photo_url)}" alt="${esc(a.titre)}" loading="lazy" decoding="async">` : `<span aria-hidden="true">${icone(a)}</span><small>Photo du produit (à fournir)</small>`}</div>`;

export function carte(a, prefixe = '') {
  return `<article class="cd pi">${photo(a)}${badges(a, etat.config.seuil_presque_reserve_pct)}<h3>${esc(a.titre)}</h3>
<p class="mu sm m0">${esc(a.produit)}${a.espece ? ' · ' + esc(a.espece) : ''}</p>${barrePublique(a)}
<div class="g3"><span>Annoncé<b>${nb(a.qte_annoncee)}</b></span><span>Réservé<b>${nb(a.qte_reservee)}</b></span><span>Réservable<b>${nb(a.qte_restante)}</b></span></div>
<p class="sm">${esc(prix(a))}${a.info_tarifaire ? `<br><span class="mu">${esc(a.info_tarifaire)}</span>` : ''}<br>Disponibilité : ${esc(dispo(a))}</p>
<a class="btn w" href="#${prefixe}annonce-${a.id}">Voir les détails</a></article>`;
}

let CAT = 'Tout';
export function catalogue(annonces, prefixe = '') {
  const cats = ['Tout', ...new Set(annonces.map((a) => a.produit))];
  if (!cats.includes(CAT)) CAT = 'Tout';
  const L = annonces.filter((a) => CAT === 'Tout' || a.produit === CAT);
  return `<h2>Productions annoncées</h2>
<div class="row mb">${cats.map((c) => `<button class="ch ${CAT === c ? 'on' : ''}" data-act="categorie" data-c="${esc(c)}">${esc(c)}</button>`).join('')}</div>
<p class="sm mu">Statuts : <span class="bd ouvert">Réservations ouvertes</span> <span class="bd presque">Stock presque réservé</span> <span class="bd complet">Entièrement réservé</span> <span class="bd bientot">Bientôt disponible</span> <span class="bd dispo">Disponible</span></p>
${L.length ? `<div class="g2">${L.map((a) => carte(a, prefixe)).join('')}</div>` : `<div class="cd"><p class="m0">Aucune production n'est ouverte à la réservation pour le moment.${contact() ? ' Contactez Fleurichamps : ' + contact() + '.' : ''}</p></div>`}`;
}
actions.categorie = (el) => { CAT = el.dataset.c; etat.rendre(); };

const accueil = async () => {
  const annonces = await api('/api/annonces');
  const prochaine = (p) => { const l = annonces.filter((a) => a.produit === p).sort((x, y) => (x.date_dispo_prevue || '9999').localeCompare(y.date_dispo_prevue || '9999')); return l[0] ? `Prochaine disponibilité : ${dispo(l[0])}` : 'Aucune annonce ouverte pour le moment'; };
  const bloc = (p, ico) => `<div class="cd pi"><h3>${ico} ${esc(p)}</h3><p class="sm mu">${esc(prochaine(p))}</p><a class="btn w" href="#catalogue" data-act="categorie" data-c="${esc(p)}">Voir : ${esc(p.toLowerCase())}</a></div>`;
  const noms = [...new Set(annonces.map((a) => a.produit))]; // produits réellement proposés (catalogue dynamique géré par Fleurichamps)
  return `<div class="hero"><img class="logo" src="/img/logo-fleurichamps-192.webp" srcset="/img/logo-fleurichamps-192.webp 192w, /img/logo-fleurichamps-480.webp 480w" sizes="120px" width="120" height="120" alt="Logo Fleurichamps SARL"><h1>Champ de Réserve : réservez vos productions avant leur disponibilité</h1>
<p>${esc(etat.config.presentation || 'Fleurichamps SARL propose des produits frais issus de ses champs et bassins. La pisciculture est la première production ouverte à la réservation anticipée.')}</p>
<div class="row"><a class="btn au" href="#catalogue">Découvrir les productions</a><a class="btn ln" href="#catalogue">Effectuer une réservation</a></div>
<p class="mt m0"><a class="ul" href="#suivi">Consulter une réservation existante</a></p></div>
${noms.length ? `<div class="g2">${noms.map((p) => bloc(p, icone({ produit: p }))).join('')}</div>` : `<div class="cd"><p class="m0">Aucune production n'est ouverte à la réservation pour le moment.${contact() ? ' Contactez Fleurichamps : ' + contact() + '.' : ''}</p></div>`}
<div class="cd"><h3>Le principe</h3><ol class="sm"><li>Choisissez une production annoncée.</li><li>Envoyez votre demande, avec ou sans compte. Aucun acompte n'est demandé.</li><li>Fleurichamps valide, puis vous suivez votre demande avec votre référence et votre code.</li></ol><p class="sm mu m0">Les quantités et les dates sont prévisionnelles jusqu'à confirmation par Fleurichamps.</p></div>
<div class="row"><span class="ch on">Pisciculture</span><span class="ch">Aviculture · bientôt</span><span class="ch">Pintades · bientôt</span><span class="ch">Cuniculture · bientôt</span></div>`;
};
const cat = async () => catalogue(await api('/api/annonces'));

// ---------- Fiche produit et réservation
// Galerie : image principale (légère) + vignettes ; la version grand format ne se charge qu'à l'ouverture de la visionneuse.
let GAL = { photos: [], i: 0, titre: '' };
const galerie = (a) => {
  const l = a.photos || [];
  if (!l.length) return photo(a);
  return `<button class="ph gd" type="button" data-act="galerie" data-i="0" aria-label="Agrandir la photo : ${esc(a.titre)}"><img src="${esc(l[0].mini)}" alt="${esc(a.titre)}" width="${l[0].largeur}" height="${l[0].hauteur}" decoding="async"></button>`
    + (l.length > 1 ? `<div class="mn">${l.map((p, i) => `<button type="button" data-act="galerie" data-i="${i}" aria-label="Photo ${i + 1} sur ${l.length}"><img src="${esc(p.mini)}" alt="" loading="lazy" decoding="async"></button>`).join('')}</div>` : '');
};
const visionneuse = () => {
  const p = GAL.photos[GAL.i], n = GAL.photos.length;
  modal(`<div class="lb"><img src="${esc(p.grand)}" alt="${esc(GAL.titre)} (${GAL.i + 1}/${n})" width="${p.largeur}" height="${p.hauteur}"><div class="row">${n > 1 ? '<button class="btn ln" data-act="gal-prec" aria-label="Photo précédente">‹</button>' : ''}<span class="sm">${GAL.i + 1} / ${n}</span>${n > 1 ? '<button class="btn ln" data-act="gal-suiv" aria-label="Photo suivante">›</button>' : ''}</div><div class="mt"><button class="btn w" data-act="fermer">Fermer</button></div></div>`);
};
actions.galerie = (el) => { GAL.i = Number(el.dataset.i); visionneuse(); };
actions['gal-prec'] = () => { GAL.i = (GAL.i + GAL.photos.length - 1) % GAL.photos.length; visionneuse(); };
actions['gal-suiv'] = () => { GAL.i = (GAL.i + 1) % GAL.photos.length; visionneuse(); };
function tete(a, prefixe) {
  GAL = { photos: a.photos || [], i: 0, titre: a.titre };
  return `<a class="sm" href="#${prefixe}catalogue">← Productions</a><div class="cd pi mt">${galerie(a)}${badges(a, etat.config.seuil_presque_reserve_pct)}<h2 class="m0">${esc(a.titre)}</h2>
<p class="mu sm">${esc(a.produit)}${a.espece ? ' · ' + esc(a.espece) : ''}</p>${a.description ? `<p class="sm">${esc(a.description)}</p>` : ''}
<dl><dt>Unité</dt><dd>${esc(a.unite)}</dd><dt>Prix</dt><dd>${esc(prix(a))}${a.info_tarifaire ? `<br><span class="mu">${esc(a.info_tarifaire)}</span>` : ''}</dd><dt>Disponibilité</dt><dd>${esc(dispo(a))} (prévisionnelle)</dd><dt>Retrait / livraison</dt><dd>${esc(retrait(a))}</dd></dl>
${barrePublique(a)}<div class="g3"><span>Annoncé<b>${nb(a.qte_annoncee)}</b></span><span>Réservé<b>${nb(a.qte_reservee)}</b></span><span>Réservable<b>${nb(a.qte_restante)}</b></span></div>
${a.qte_reelle > 0 ? `<p class="sm">Quantité réellement disponible : <b>${nb(a.qte_reelle)} ${esc(a.unite)}</b></p>` : ''}
<p class="nt">Date et quantités prévisionnelles jusqu'à confirmation par Fleurichamps. Aucun acompte n'est demandé.</p></div>`;
}
export async function ficheAnnonce(id, partenaire = false) {
  const prefixe = partenaire ? 'p-' : '';
  let a;
  try { a = await api('/api/annonces/' + id); } catch (e) { if (e.status === 404) return `<a class="sm" href="#${prefixe}catalogue">← Productions</a><div class="cd mt"><p class="m0">Cette annonce n'existe pas ou n'est plus ouverte aux réservations.</p></div>`; throw e; }
  let f = FM[id];
  if (!f) { f = FM[id] = { step: 1, v: {} }; if (partenaire) { try { const p = await api('/api/partenaire/profil'); f.v = { n: p.nom || '', t: p.telephone || '', e: p.email || '', f: p.structure || '', pr: p.promoteur || '', l: p.localite || '', q: '', x: '' }; } catch { /* le formulaire reste vide */ } } }
  const v = f.v, head = tete(a, prefixe);
  if (f.step === 3) return head + `<div class="cd"><h3>✅ Demande reçue</h3><p>Votre demande attend la validation de Fleurichamps. La quantité demandée est déjà mise de côté.</p>
<dl><dt>Référence</dt><dd><b class="code">${esc(f.ref)}</b></dd><dt>Code de suivi</dt><dd><b class="code">${esc(f.code)}</b></dd></dl>
<p class="al"><b>Notez ces deux éléments maintenant.</b> Le code de suivi ne sera plus affiché après avoir quitté cette page.</p>${f.v && f.v.e ? '<p class="sm mu">Un e-mail de confirmation de réception sera envoyé à l\'adresse indiquée dès que le service d\'e-mails est actif. Il ne contient jamais votre code de suivi.</p>' : ''}
<a class="btn w" href="#${partenaire ? 'p-resa-' + esc(f.ref) : 'suivi'}" data-act="fin-reservation" data-id="${id}">${partenaire ? 'Voir ma réservation' : 'Suivre ma réservation'}</a></div>`;
  if (f.step === 2) return head + `<div class="cd"><h3>Récapitulatif</h3><dl><dt>Produit</dt><dd>${esc(a.titre)}</dd><dt>Quantité</dt><dd>${nb(v.q)} ${esc(unite(a.unite, v.q))}</dd><dt>Nom</dt><dd>${esc(v.n)}</dd><dt>Téléphone</dt><dd>${esc(v.t)}</dd><dt>E-mail</dt><dd>${esc(v.e || '—')}</dd><dt>Structure</dt><dd>${esc(v.f || '—')}</dd><dt>Promoteur</dt><dd>${esc(v.pr || '—')}</dd><dt>Localité</dt><dd>${esc(v.l || '—')}</dd></dl>
${f.err ? `<div class="er" role="alert">${esc(f.err)}</div>` : ''}<p class="sm mu">Aucun paiement n'est demandé à cette étape.</p>
<div class="row"><button class="btn ln" data-act="reserver-modifier" data-id="${id}">Modifier</button><button class="btn" data-act="reserver-envoyer" data-id="${id}" data-pm="${partenaire ? 1 : 0}">Envoyer ma demande</button></div></div>`;
  const champs = [['n', 'Nom et prénom', { autocomplete: 'name', required: '' }], ['t', 'Téléphone', { type: 'tel', autocomplete: 'tel', placeholder: '07 07 07 07 07', inputmode: 'tel', required: '' }], ['e', 'Adresse e-mail pour recevoir les notifications (facultatif)', { type: 'email', autocomplete: 'email', maxlength: 254 }], ['f', 'Ferme ou structure (facultatif)', {}], ['pr', 'Promoteur ou responsable (facultatif)', {}], ['l', 'Localité de retrait', {}]];
  return head + `<form class="cd" data-form="reserver-recap" data-id="${id}" data-pm="${partenaire ? 1 : 0}" novalidate><h3>Réserver</h3>${partenaire ? '<p class="sm mu">Informations préremplies depuis votre profil partenaire.</p>' : ''}
${f.err ? `<div class="er" role="alert">${esc(f.err)}</div>` : ''}${champs.map(([k, l, o]) => champ('f_' + k, l, v[k] || '', o) + (k === 't' ? '<p class="sm mu m0">Numéro ivoirien à 10 chiffres, ou avec l\'indicatif du pays (ex. +225).</p>' : '')).join('')}
${champ('f_q', `Quantité (${unite(a.unite, 2)}) · maximum ${nb(a.qte_restante)}`, v.q || '', { type: 'number', min: 1, max: a.qte_restante, step: 1, inputmode: 'numeric', required: '', ...(a.qte_restante ? {} : { disabled: '' }) })}
${zone('f_x', 'Commentaire (facultatif)', v.x || '')}
<div class="mt">${a.qte_restante ? `<div class="barre-form"><a class="btn ln" href="#${prefixe}catalogue">Annuler</a><button class="btn" type="submit">Continuer</button></div>` : `<p class="er">Entièrement réservé.${contact() ? ' Contactez Fleurichamps pour la liste d\'attente : ' + contact() + '.' : ''}</p>`}</div></form>`;
}
formulaires['reserver-recap'] = (form) => {
  const id = Number(form.dataset.id), g = (k) => val('f_' + k), v = { n: g('n'), t: g('t'), e: g('e'), f: g('f'), pr: g('pr'), l: g('l'), q: g('q'), x: g('x') }, q = Number(v.q);
  const max = Number(document.getElementById('f_q').max || 0);
  let err = '';
  if (v.n.length < 2) err = 'Indiquez votre nom et prénom.'; else if (!telOk(v.t)) err = 'Indiquez un numéro de téléphone valide (10 chiffres, ou avec l\'indicatif du pays).';
  else if (v.e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.e)) err = 'Adresse e-mail invalide (laissez le champ vide si vous n\'en avez pas).'; else if (!Number.isInteger(q) || q < 1) err = 'Indiquez une quantité valide.'; else if (q > max) err = `Quantité supérieure au stock réservable (${nb(max)}).`;
  FM[id] = { step: err ? 1 : 2, v, err }; etat.rendre();
};
actions['reserver-modifier'] = (el) => { FM[el.dataset.id].step = 1; FM[el.dataset.id].err = ''; etat.rendre(); };
actions['reserver-envoyer'] = async (el) => {
  const id = Number(el.dataset.id), f = FM[id], v = f.v; el.disabled = true;
  try {
    const r = await api('/api/reservations', { methode: 'POST', corps: { annonce_id: id, quantite: Number(v.q), nom: v.n, telephone: v.t, email: v.e, structure: v.f, promoteur: v.pr, localite: v.l, commentaire: v.x } });
    FM[id] = { step: 3, v, ref: r.reference, code: r.codeSuivi };
  } catch (e) { FM[id] = { step: 1, v, err: e.message }; } // le stock affiché est relu depuis le serveur au rendu
  etat.rendre();
};
actions['fin-reservation'] = (el) => { const f = FM[el.dataset.id]; if (f && f.ref && !el.getAttribute('href').startsWith('#p-')) FM.suivi = { r: f.ref, k: f.code }; delete FM[el.dataset.id]; };

// ---------- Suivi public
export const texteSuite = (r) => ({ en_attente: "Votre demande est en cours d'examen par Fleurichamps. La quantité demandée reste mise de côté pendant ce temps.",
  confirmee: r.prete ? 'Votre produit est disponible : suivez les informations de retrait ci-dessus.' : 'Votre réservation est confirmée. Revenez sur cette page avec votre code pour suivre la disponibilité.',
  rejetee: "Cette demande n'a pas été retenue. La quantité a été libérée : vous pouvez effectuer une nouvelle demande.", annulee: 'Cette réservation est annulée. La quantité a été libérée.', livree: 'Commande livrée. Merci de votre confiance.' }[r.statut]);
const suivi = async () => {
  const x = FM.suivi || {};
  const res = x.res ? `<div class="cd"><div class="row sb"><b>${esc(x.res.reference)}</b>${pill(x.res.statut)}</div>
<dl><dt>Produit</dt><dd>${esc(x.res.titre)}</dd><dt>Quantité</dt><dd>${nb(x.res.quantite)} ${esc(unite(x.res.unite, x.res.quantite))}</dd><dt>Demande</dt><dd>${esc(jourHorodatage(x.res.cree_le))}</dd>
<dt>Disponibilité</dt><dd>${esc(dispo(x.res))} (prévisionnelle)</dd><dt>Retrait</dt><dd>${['confirmee', 'livree'].includes(x.res.statut) ? esc(retrait(x.res)) : 'Précisé après confirmation'}</dd></dl>
${frise(x.res, x.res.qte_reelle > 0)}<p class="nt">${esc(texteSuite(x.res))}</p>${x.res.statut === 'livree' ? `<a class="btn w" href="/avis.html#r=${esc(x.res.reference)}">⭐ Donner mon avis sur cette commande</a>` : ''}</div>` : '';
  return `<h2>Suivez votre réservation</h2><form class="cd" data-form="suivi" data-sans-garde>${champ('sr', 'Référence', x.r || '', { placeholder: 'R-ABC123', autocapitalize: 'characters', required: '' })}${champ('sk', 'Code de suivi', x.k || '', { placeholder: 'ABCD-EFGH', autocapitalize: 'characters', required: '' })}
<p class="sm mu">La référence et le code vous ont été remis à la fin de votre demande.</p><button class="btn w" type="submit">Consulter ma réservation</button></form>${x.err ? `<div class="er" role="alert">${esc(x.err)}</div>` : ''}${res}`;
};
formulaires.suivi = async () => {
  const r = val('sr').toUpperCase(), k = val('sk').toUpperCase();
  try { FM.suivi = { r, k, res: await api('/api/suivi', { methode: 'POST', corps: { reference: r, code: k } }) }; } catch (e) { FM.suivi = { r, k, err: e.message }; }
  etat.rendre();
};

const bloc = (t, v) => (v ? `<div class="cd"><h3>${esc(t)}</h3><p class="sm m0">${esc(v).replace(/\n/g, '<br>')}</p></div>` : '');
const infos = async () => {
  const c = etat.config;
  const mail = c.contact_email ? `<a class="ul" href="mailto:${esc(c.contact_email)}">${esc(c.contact_email)}</a>` : '';
  const lignes = [contact() && `Téléphone / WhatsApp : ${contact()}`, mail && `E-mail : ${mail}`, c.contact_adresse && `Adresse : ${esc(c.contact_adresse)}`, c.contact_horaires && `Horaires : ${esc(c.contact_horaires)}`].filter(Boolean);
  return `<h2>À propos et conditions</h2>
<div class="cd"><h3>Fleurichamps SARL</h3><p class="sm m0">${esc(c.presentation || "Fleurichamps SARL produit et commercialise des produits frais issus de ses champs et bassins. Champ de Réserve est la plateforme qui permet de réserver ces productions avant leur disponibilité. La pisciculture (alevins et poissons marchands) est la première production ouverte ; l'aviculture, les pintades et la cuniculture viendront ensuite.").replace(/\n/g, '<br>')}</p></div>
${bloc("L'exploitation", c.description_exploitation)}${bloc('Informations commerciales', c.infos_commerciales)}
<div class="cd"><h3>Conditions de réservation</h3><ul class="sm"><li>Vous pouvez réserver sans créer de compte. Aucun acompte n'est demandé.</li><li>Les quantités et les dates de disponibilité sont prévisionnelles jusqu'à leur confirmation par Fleurichamps.</li><li>Chaque demande est examinée par Fleurichamps avant d'être confirmée ou rejetée. La quantité demandée est mise de côté pendant l'examen.</li><li>Les conditions de retrait ou de livraison sont indiquées sur chaque fiche produit, et précisées par la ferme après confirmation.</li><li>Votre référence et votre code de suivi permettent de consulter uniquement votre réservation.</li></ul></div>
${bloc('Retrait', c.conditions_retrait_defaut)}${bloc('Livraison', c.info_livraison)}${bloc('À savoir', c.autres_infos)}
${lignes.length ? `<div class="cd"><h3>Contact</h3><p class="sm m0">${lignes.join('<br>')}</p></div>` : ''}${blocApparence()}`;
};

export const pages = { accueil, catalogue: cat, suivi, infos };
