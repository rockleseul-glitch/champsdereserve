// Fournisseurs : espace du fournisseur (son propre profil et sa position) et gestion par le superviseur (comptes, invitations, désactivation).
// Aucun identifiant de compte n'est envoyé par l'espace fournisseur : le serveur agit toujours sur le compte de la session. Les droits sont décidés par le serveur.
import { api } from './api.js';
import { etat, actions, formulaires } from './etat.js';
import { esc, nb, horodatage, tbl, kp, champ, zone, val, toast, barreForm, modal } from './ui.js';
import { blocApparence } from './theme.js';
import { ouvrirSaisie } from './pages-pilotage.js';
import { afficherLien } from './pages-superviseur.js';

const PAYS_CARTE = "Côte d'Ivoire";
const STATUT = { actif: ['confirmee', 'Actif'], en_attente: ['en_attente', 'Invitation en attente'], desactive: ['rejetee', 'Désactivé'] };
const pillF = (s) => `<span class="s ${STATUT[s]?.[0] || ''}">${esc(STATUT[s]?.[1] || s)}</span>`;
const PAYS = ["Côte d'Ivoire", 'Burkina Faso', 'Mali', 'Ghana', 'Guinée', 'Liberia', 'Togo', 'Bénin', 'Sénégal'];
const paysList = `<datalist id="fo-pays-l">${PAYS.map((p) => `<option value="${esc(p)}">`).join('')}</datalist>`;
const lieu = (x) => [x.localite, x.region, x.pays].filter(Boolean).join(', ') || '—';
const peutPlacer = () => !!etat.user && etat.user.permissions.includes('carte.gerer');

// Champs de profil communs (espace fournisseur et fiche vue par le superviseur). `p` = valeurs actuelles.
const champsProfil = (p, id = 'fo') => `${champ(id + '_rs', "Nom de l'entreprise ou de l'exploitation", p.raison_sociale || '', { required: '', maxlength: 120 })}${champ(id + '_nom', 'Nom et prénom du contact', p.contact || '', { required: '', maxlength: 100 })}
${champ(id + '_act', 'Activité (ce que vous fournissez)', p.activite || '', { maxlength: 200, placeholder: 'Ex. aliments pour poissons, alevins, matériel…' })}${zone(id + '_desc', 'Présentation (facultatif)', p.description || '')}
${champ(id + '_tel', 'Téléphone', p.telephone || '', { type: 'tel', inputmode: 'tel', placeholder: '07 07 07 07 07' })}${champ(id + '_mail', 'Adresse e-mail', p.email || '', { type: 'email', maxlength: 254, autocomplete: 'email' })}
${champ(id + '_pays', 'Pays', p.pays || PAYS_CARTE, { maxlength: 80, list: 'fo-pays-l' })}${paysList}${champ(id + '_reg', 'Région', p.region || '', { maxlength: 80 })}${champ(id + '_loc', 'Ville ou localité', p.localite || '', { maxlength: 120 })}${champ(id + '_adr', 'Adresse ou description du lieu', p.adresse || '', { maxlength: 300 })}`;
const lireProfil = (id = 'fo') => ({ raison_sociale: val(id + '_rs'), nom: val(id + '_nom'), activite: val(id + '_act'), description: val(id + '_desc'), telephone: val(id + '_tel'), email: val(id + '_mail'), pays: val(id + '_pays'), region: val(id + '_reg'), localite: val(id + '_loc'), adresse: val(id + '_adr') });

// ---------- Espace du fournisseur ----------
const accueil = async () => {
  const p = await api('/api/fournisseur/profil');
  const manque = [!p.activite && 'votre activité', !p.telephone && 'un numéro de téléphone', !p.email && 'une adresse e-mail', (!p.region || !p.localite) && 'votre région et votre localité', p.carte_disponible && !p.localise && 'la position de votre établissement sur la carte'].filter(Boolean);
  return `<h2>Bienvenue, ${esc(etat.user.nom)}</h2><div class="cd"><h3>${esc(p.raison_sociale)}</h3><dl><dt>Activité</dt><dd>${esc(p.activite || '—')}</dd><dt>Localisation</dt><dd>${esc(lieu(p))}</dd><dt>Position sur la carte</dt><dd>${p.localise ? '📍 Enregistrée' : p.carte_disponible ? '⚠️ Non renseignée' : 'Non applicable (hors du pays couvert par la carte)'}</dd></dl>
${manque.length ? `<p class="message erreur m0" role="status">Pour que Fleurichamps puisse vous situer et vous joindre, renseignez : ${manque.map(esc).join(', ')}.</p>` : '<p class="message ok m0" role="status">Votre profil est complet.</p>'}</div>
<div class="hub"><a class="cd" href="#f-profil"><h3>👤 Mon profil</h3><p class="sm mu m0">Coordonnées, activité et localisation.</p></a><a class="cd" href="#f-position"><h3>📍 Ma position</h3><p class="sm mu m0">Placer mon établissement sur la carte (GPS ou à la main).</p></a><a class="cd" href="#f-avis"><h3>⭐ Mon avis</h3><p class="sm mu m0">Donner mon avis sur la plateforme ou signaler un problème.</p></a></div>`;
};
const profil = async () => {
  const p = await api('/api/fournisseur/profil');
  return `<h2>Mon profil</h2><form class="cd" data-form="four-profil">${champsProfil(p)}<p class="sm mu">Identifiant de connexion : ${esc(p.identifiant)} (non modifiable). Vous ne voyez et ne modifiez que votre propre profil.</p>${barreForm('Enregistrer les modifications', false)}</form>${blocApparence()}`;
};
formulaires['four-profil'] = async () => { const r = await api('/api/fournisseur/profil', { methode: 'PUT', corps: lireProfil() }); etat.user.nom = r.contact || etat.user.nom; toast('Profil enregistré.'); etat.rendre(); };

const SOURCE = { gps: 'GPS du téléphone', manuelle: 'Placée à la main sur la carte' };
const position = async () => {
  const [p, d] = await Promise.all([api('/api/fournisseur/profil'), api('/api/fournisseur/site')]);
  const s = d.site;
  if (!p.carte_disponible) return `<h2>Ma position</h2><div class="cd"><p class="m0">La carte de Champ de Réserve ne couvre que la ${esc(PAYS_CARTE)} : votre établissement (${esc(p.pays)}) ne peut pas y être placé. Votre localisation reste enregistrée en texte dans <a class="ul" href="#f-profil">votre profil</a>.</p></div>`;
  return `<h2>Ma position</h2><div class="cd"><p class="m0">Indiquez où se trouve votre établissement. <b>Une seule position</b>, que vous confirmez vous-même, visible uniquement des superviseurs de Fleurichamps. Le GPS n'est lu qu'une fois, quand vous touchez le bouton. Le nom, la localité et la région affichés sur la carte sont ceux de <a class="ul" href="#f-profil">votre profil</a>.</p></div>
${s ? `<div class="cd"><h3>Position enregistrée</h3><dl><dt>Établissement</dt><dd>${esc(s.nom_site)}</dd><dt>Localité</dt><dd>${esc(s.localite || '—')}</dd><dt>Région</dt><dd>${esc(s.region || '—')}</dd><dt>Coordonnées</dt><dd class="pl-mono">${Number(s.latitude).toFixed(5)}, ${Number(s.longitude).toFixed(5)}</dd><dt>Source</dt><dd>${esc(SOURCE[s.source] || s.source)}</dd><dt>Vérifiée le</dt><dd>${esc(horodatage(s.verifiee_le))}</dd></dl><div class="row"><button class="btn" data-act="four-pos-edit">Modifier ma position</button><button class="btn ln" data-act="four-pos-retirer">Retirer ma position</button></div></div>`
    : '<div class="cd"><p>Aucune position enregistrée.</p><button class="btn" data-act="four-pos-edit">📍 Définir la position de mon établissement</button></div>'}`;
};
actions['four-pos-edit'] = async () => {
  const d = await api('/api/fournisseur/site');
  ouvrirSaisie({ titre: 'Position de mon établissement', site: d.site, champsFixes: true, fonds: d.fonds, enregistrer: (corps) => api('/api/fournisseur/site', { methode: 'PUT', corps }) });
};
actions['four-pos-retirer'] = async () => { if (!window.confirm('Retirer la position de votre établissement ?')) return; await api('/api/fournisseur/site', { methode: 'DELETE' }); toast('Position retirée.'); etat.rendre(); };

// ---------- Superviseur : liste, invitation, fiche ----------
const carteCol = (x) => (x.statut !== 'actif' ? '—' : x.localise ? '📍 Placé' : (x.pays || PAYS_CARTE) !== PAYS_CARTE ? 'Hors carte (pays)' : '⚠️ Position manquante');
const liste = async () => {
  const l = await api('/api/superviseur/fournisseurs'), n = (s) => l.filter((x) => x.statut === s).length;
  return `<h2>Fournisseurs</h2>${kp([[l.length, 'Fournisseurs'], [n('actif'), 'Actifs'], [n('en_attente'), 'Invitation en attente'], [n('desactive'), 'Désactivés']])}
<button class="btn au mb" data-act="four-nouveau">+ Inviter un fournisseur</button>
<p class="sm mu">Chaque fournisseur reçoit un <b>lien d'invitation personnel</b> (à usage unique, valable 7 jours) et choisit lui-même son mot de passe. Il n'accède qu'à son propre profil et à sa propre position, jamais à ceux d'un autre fournisseur.</p>
${l.length ? tbl(['Fournisseur', 'Contact', 'Localisation', 'Statut', 'Carte', 'Fiche'], l.map((x) => [`<b>${esc(x.raison_sociale)}</b>${x.activite ? `<br><small class="mu">${esc(x.activite)}</small>` : ''}`, esc(x.contact), esc(lieu(x)), pillF(x.statut), esc(carteCol(x)), `<a class="ul" href="#s-fournisseur-${Number(x.id)}">Ouvrir</a>`])) : '<p class="mu">Aucun fournisseur pour le moment.</p>'}`;
};
actions['four-nouveau'] = () => modal(`<h3>Inviter un fournisseur</h3><form data-form="four-nouveau">${champsProfil({}, 'fi')}
${champ('fi_id', 'Identifiant de connexion (laissez vide pour utiliser l\'e-mail)', '', { maxlength: 120, autocomplete: 'off' })}
<p class="sm mu">Le compte est créé « en attente ». Le fournisseur définit son mot de passe en ouvrant le lien. Si une adresse e-mail est renseignée et que le service d'e-mails est configuré, le lien lui est aussi envoyé par e-mail ; sinon vous le lui transmettez vous-même.</p>${barreForm('Créer le compte et générer le lien')}</form>`);
formulaires['four-nouveau'] = async () => {
  const c = lireProfil('fi'); c.identifiant = val('fi_id');
  const r = await api('/api/superviseur/fournisseurs', { methode: 'POST', corps: c });
  afficherLien({ ...r, role: 'fournisseur' }); etat.rendre();
};

export async function ficheFournisseur(id) {
  const x = await api('/api/superviseur/fournisseurs/' + id);
  const actifsBtn = x.statut === 'actif' ? `<button class="btn ko" data-act="four-actif" data-id="${id}" data-v="0">Désactiver le compte</button>` : x.statut === 'desactive' ? `<button class="btn" data-act="four-actif" data-id="${id}" data-v="1">Réactiver le compte</button>`
    : `<button class="btn ln" data-act="four-renouveler" data-id="${id}">Renouveler le lien d'invitation</button><button class="btn ln" data-act="four-revoquer" data-id="${id}">Révoquer l'invitation</button>`;
  const placer = x.statut === 'actif' && peutPlacer() && (x.pays || PAYS_CARTE) === PAYS_CARTE ? `<button class="btn ln" data-act="four-placer" data-id="${id}">📍 ${x.localise ? 'Corriger' : 'Placer'} la position sur la carte</button>` : '';
  return `<a class="sm" href="#s-fournisseurs">← Fournisseurs</a><div class="cd mt"><div class="row sb"><h2 class="m0">${esc(x.raison_sociale)}</h2>${pillF(x.statut)}</div>
<dl><dt>Contact</dt><dd>${esc(x.contact)}</dd><dt>Identifiant</dt><dd>${esc(x.identifiant)}</dd><dt>Téléphone</dt><dd>${x.telephone ? `<a class="ul" href="tel:${esc(x.telephone)}">${esc(x.telephone)}</a>` : '—'}</dd><dt>E-mail</dt><dd>${esc(x.email || '—')}</dd><dt>Activité</dt><dd>${esc(x.activite || '—')}</dd><dt>Localisation</dt><dd>${esc(lieu(x))}${x.adresse ? '<br>' + esc(x.adresse) : ''}</dd>
<dt>Position sur la carte</dt><dd>${esc(carteCol(x))}</dd><dt>Créé le</dt><dd>${esc(horodatage(x.cree_le))}</dd>${x.active_le ? `<dt>Activé le</dt><dd>${esc(horodatage(x.active_le))}</dd>` : ''}${x.statut === 'en_attente' && x.invitation_expire_le ? `<dt>Invitation</dt><dd>${x.invitation === 'valide' ? 'valide jusqu\'au ' : x.invitation + ' · '}${esc(horodatage(x.invitation_expire_le))}</dd>` : ''}</dl>
<div class="row mt">${actifsBtn}${placer}</div></div>
<form class="cd" data-form="four-modifier" data-id="${id}"><h3>Modifier les informations</h3>${champsProfil(x)}<p class="sm mu">L'identifiant et le rôle ne se modifient pas.</p>${barreForm('Enregistrer les modifications', false)}</form>`;
}
formulaires['four-modifier'] = async (f) => { await api('/api/superviseur/fournisseurs/' + f.dataset.id, { methode: 'PATCH', corps: lireProfil() }); toast('Fournisseur mis à jour.'); etat.rendre(); };
actions['four-actif'] = async (el) => {
  const on = el.dataset.v === '1';
  if (!window.confirm(on ? 'Réactiver ce compte fournisseur ?' : 'Désactiver ce compte fournisseur ? Ses connexions en cours seront coupées immédiatement.')) return;
  await api(`/api/superviseur/fournisseurs/${el.dataset.id}/actif`, { methode: 'POST', corps: { actif: on } }); toast(on ? 'Compte réactivé.' : 'Compte désactivé.'); etat.rendre();
};
actions['four-renouveler'] = async (el) => { if (!window.confirm("Renouveler le lien ? L'ancien lien ne fonctionnera plus.")) return; const r = await api(`/api/superviseur/fournisseurs/${el.dataset.id}/invitation`, { methode: 'POST', corps: {} }); afficherLien({ ...r, role: 'fournisseur' }); etat.rendre(); };
actions['four-revoquer'] = async (el) => { if (!window.confirm("Révoquer l'invitation ? Le lien cessera de fonctionner (vous pourrez en créer un nouveau).")) return; await api(`/api/superviseur/fournisseurs/${el.dataset.id}/invitation/revoquer`, { methode: 'POST', corps: {} }); toast('Invitation révoquée.'); etat.rendre(); };
actions['four-placer'] = (el) => ouvrirSaisie({ titre: 'Position du fournisseur', clientId: Number(el.dataset.id), champsFixes: true, enregistrer: (corps, id) => api(`/api/superviseur/carte/comptes/${id}/position`, { methode: 'PUT', corps }) });

export const pages = { fournisseur: accueil, 'f-profil': profil, 'f-position': position, 's-fournisseurs': liste };
