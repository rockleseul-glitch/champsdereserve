// Avis : tout compte connecté peut juger la plateforme ; un client juge SES réservations livrées ; le superviseur consulte, avec deux familles de statistiques séparées.
// Tous les contrôles sont faits par le serveur (propriétaire de la réservation, statut « livrée », un seul avis, limites) : cette interface ne fait qu'afficher et envoyer.
import { api } from './api.js';
import { etat, actions, formulaires, saisies } from './etat.js';
import { esc, nb, horodatage, tbl, kp, toast, barreForm, appliquerLargeurs, SL, unite } from './ui.js';
import { champsPlateforme, champsReservation, lirePlateforme, lireReservation, basculerProbleme, moyenneTexte, etoilesTexte } from './avis-form.js';

saisies['av-probleme'] = basculerProbleme;

// ---------- Avis sur la plateforme (client, technicien, fournisseur) ----------
const plateforme = async () => {
  const mes = await api('/api/avis/plateforme/mes-avis');
  return `<h2>Mon avis sur la plateforme</h2><form class="cd" data-form="avis-plateforme"><p class="sm mu m0">Votre avis nous aide à améliorer Champ de Réserve. Il est lié à votre compte et lu par l'équipe de Fleurichamps. Vous pouvez aussi signaler un problème.</p>
${champsPlateforme()}${barreForm('Envoyer mon avis', false)}</form>
<div class="cd"><h3>Mes avis précédents</h3>${mes.length ? `<ul class="sm">${mes.map((a) => `<li><span class="av-et" aria-label="${a.note} sur 5">${etoilesTexte(a.note)}</span> ${esc(horodatage(a.cree_le))}${a.probleme ? ' · problème signalé' : ''}${a.commentaire ? `<br><span class="mu">${esc(a.commentaire)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="sm mu m0">Vous n\'avez pas encore donné d\'avis.</p>'}</div>`;
};
formulaires['avis-plateforme'] = async () => {
  const corps = lirePlateforme();
  await api('/api/avis/plateforme', { methode: 'POST', corps });
  toast('Merci pour votre avis !'); etat.rendre();
};

// ---------- Avis sur une réservation livrée (client avec compte) ----------
export async function avisReservation(ref) {
  const r = await api(`/api/partenaire/reservations/${ref}/avis`);
  const entete = `<a class="sm" href="#p-resa-${esc(ref)}">← Ma réservation</a><h2 class="mt">Avis sur ${esc(ref)}</h2><div class="cd"><p class="m0"><b>${esc(r.titre)}</b> · ${nb(r.quantite)} ${esc(unite(r.unite, r.quantite))} · ${esc(SL[r.statut] || r.statut)}</p></div>`;
  if (r.avis_donne) return `${entete}<div class="cd"><p class="message ok m0" role="status">Vous avez déjà donné votre avis sur cette commande. Merci !</p></div>`;
  if (!r.avis_possible) return `${entete}<div class="cd"><p class="m0">Vous pourrez donner votre avis <b>une fois la commande livrée</b>.</p></div>`;
  return `${entete}<form class="cd" data-form="avis-reservation" data-ref="${esc(ref)}"><p class="sm mu m0">Un seul avis par commande, qui ne pourra plus être modifié après l'envoi.</p>${champsReservation()}${barreForm('Envoyer mon avis', false)}</form>`;
}
formulaires['avis-reservation'] = async (f) => {
  const ref = f.dataset.ref, corps = lireReservation();
  await api(`/api/partenaire/reservations/${ref}/avis`, { methode: 'POST', corps });
  toast('Merci pour votre avis !'); etat.rendre();
};

// ---------- Superviseur : consultation des avis ----------
const V = { onglet: 'plateforme', filtre: '' };
const FILTRES = [['', 'Tous'], ['ouverts', 'Problèmes à traiter'], ['problemes', 'Tous les problèmes']];
const repartition = (rep, total) => `<ul class="av-rep">${[5, 4, 3, 2, 1].map((n) => `<li><span>${n} ★</span><div class="bar"><i class="c" data-w="${total ? (rep[n] || 0) / total * 100 : 0}"></i></div><b>${nb(rep[n] || 0)}</b></li>`).join('')}</ul>`;
const traitement = (x, type) => (!x.probleme ? '' : x.traite_le ? `<p class="sm mu m0">Problème traité le ${esc(horodatage(x.traite_le))}${x.traite_par ? ' par ' + esc(x.traite_par) : ''}.</p>`
  : `<button class="btn ln" data-act="avis-traiter" data-type="${type}" data-id="${Number(x.id)}">Marquer le problème comme traité</button>`);
const carteAvis = (x, type) => `<div class="cd av-carte ${x.probleme && !x.traite_le ? 'av-pb' : ''}"><div class="row sb"><b>${type === 'plateforme' ? esc(x.auteur) + ` · ${esc(x.role_libelle)}` : esc(x.reference) + ' · ' + esc(x.client)}</b><span class="av-et" aria-label="${type === 'plateforme' ? x.note : x.note_generale} sur 5">${etoilesTexte(type === 'plateforme' ? x.note : x.note_generale)}</span></div>
<p class="sm mu m0">${esc(horodatage(x.cree_le))}${type === 'reservation' ? ` · ${esc(x.titre)} · ${x.origine === 'compte' ? 'client avec compte' : 'client sans compte (code de suivi)'}` : ''}</p>
${type === 'reservation' ? `<p class="sm m0">Qualité ${x.note_qualite ?? '—'} · Conformité ${x.note_conformite ?? '—'} · Quantités ${x.note_quantites ?? '—'} · Délais ${x.note_delais ?? '—'}</p>` : ''}
${x.commentaire ? `<p class="m0">${esc(x.commentaire)}</p>` : ''}${x.probleme ? `<p class="message erreur">⚠️ Problème signalé : ${esc(x.probleme_description)}</p>` : ''}${traitement(x, type)}</div>`;
export const avisSuperviseur = async () => {
  const [s, liste] = await Promise.all([api('/api/superviseur/avis/synthese'), api(`/api/superviseur/avis/${V.onglet === 'plateforme' ? 'plateforme' : 'reservations'}${V.filtre ? '?filtre=' + V.filtre : ''}`)]);
  const p = s.plateforme, r = s.reservations, ong = V.onglet === 'plateforme';
  const stats = ong
    ? `${kp([[moyenneTexte(p.moyenne), 'Note moyenne'], [p.total, 'Avis'], [p.problemes_ouverts, 'Problèmes à traiter']])}${repartition(p.repartition, p.total)}${p.par_role.length ? `<p class="sm">Par type d'utilisateur : ${p.par_role.map((x) => `${esc(x.libelle)} ${moyenneTexte(x.moyenne)} (${nb(x.total)})`).join(' · ')}</p>` : ''}`
    : `${kp([[moyenneTexte(r.moyenne), 'Satisfaction générale'], [r.total, 'Avis'], [r.problemes_ouverts, 'Problèmes à traiter'], [r.sans_avis, 'Livrées sans avis']])}${tbl(['Critère', 'Moyenne'], [['Qualité des produits', moyenneTexte(r.moyennes.qualite)], ['Conformité avec la réservation', moyenneTexte(r.moyennes.conformite)], ['Quantités reçues', moyenneTexte(r.moyennes.quantites)], ['Respect des délais', moyenneTexte(r.moyennes.delais)]])}${repartition(r.repartition, r.total)}`;
  return `<h2>Avis et satisfaction</h2><p class="sm mu">Deux familles d'avis, comptées séparément : la <b>plateforme</b> (l'application) et les <b>produits et réservations</b> (commandes livrées).</p>
<div class="row mb" role="tablist">${[['plateforme', `Plateforme${p.problemes_ouverts ? ` (${p.problemes_ouverts})` : ''}`], ['reservation', `Produits et réservations${r.problemes_ouverts ? ` (${r.problemes_ouverts})` : ''}`]].map(([k, l]) => `<button type="button" role="tab" aria-selected="${V.onglet === k}" class="ch ${V.onglet === k ? 'on' : ''}" data-act="avis-onglet" data-o="${k}">${l}</button>`).join('')}</div>
<div class="cd">${stats}</div><div class="row mb">${FILTRES.map(([k, l]) => `<button type="button" class="ch ${V.filtre === k ? 'on' : ''}" aria-pressed="${V.filtre === k}" data-act="avis-filtre" data-f="${k}">${l}</button>`).join('')}</div>
${liste.length ? liste.map((x) => carteAvis(x, V.onglet)).join('') : '<p class="mu">Aucun avis pour ce filtre.</p>'}<p class="sm mu">Les ${nb(200)} avis les plus récents sont affichés. Les commentaires ne sont jamais recopiés dans le journal d'activité.</p>`;
};
avisSuperviseur.apres = (app) => appliquerLargeurs(app);
actions['avis-onglet'] = (el) => { V.onglet = el.dataset.o; V.filtre = ''; etat.rendre(); };
actions['avis-filtre'] = (el) => { V.filtre = el.dataset.f; etat.rendre(); };
actions['avis-traiter'] = async (el) => { await api(`/api/superviseur/avis/${el.dataset.type}/${el.dataset.id}/traiter`, { methode: 'POST', corps: {} }); toast('Problème marqué comme traité.'); etat.rendre(); };

export const pages = { 'p-avis': plateforme, 't-avis': plateforme, 'f-avis': plateforme, 's-avis': avisSuperviseur };
