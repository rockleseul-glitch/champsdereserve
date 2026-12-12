// Point d'entrée : routeur par ancre (#), session, navigation par espace. Les pages vivent dans pages-*.js.
import { api } from './api.js';
import { etat, actions, formulaires, saisies } from './etat.js';
import { $, esc, appliquerLargeurs, fermer, erreurHtml, toast } from './ui.js';
import * as pub from './pages-public.js';
import * as par from './pages-partenaire.js';
import * as tec from './pages-technicien.js';
import * as sup from './pages-superviseur.js';
import * as com from './pages-commerce.js';
import * as pil from './pages-pilotage.js';
import * as fou from './pages-fournisseur.js';
import * as avi from './pages-avis.js';
import * as thm from './theme.js';

const ESPACES = {
  pub: { n: 'Public', h: 'accueil', role: null, m: [['accueil', '🏠', 'Accueil'], ['catalogue', '🐟', 'Productions'], ['suivi', '🔎', 'Suivi'], ['infos', 'ℹ️', 'Infos']] },
  part: { n: 'Partenaire', h: 'partenaire', role: 'partenaire', m: [['partenaire', '📊', 'Bord'], ['p-catalogue', '🐟', 'Catalogue'], ['p-reservations', '📋', 'Réserv.'], ['p-historique', '🕘', 'Historique'], ['p-profil', '👤', 'Profil']] },
  four: { n: 'Fournisseur', h: 'fournisseur', role: 'fournisseur', m: [['fournisseur', '🏠', 'Accueil'], ['f-profil', '👤', 'Profil'], ['f-position', '📍', 'Position'], ['f-avis', '⭐', 'Avis']] },
  tech: { n: 'Technicien', h: 'technicien', role: 'technicien', m: [['technicien', '📈', 'Prévisions'], ['t-reservations', '🔒', 'Réservations'], ['t-avis', '⭐', 'Avis'], ['t-compte', '⚙️', 'Compte']] },
  sup: { n: 'Superviseur', h: 'superviseur', role: 'superviseur', m: [['superviseur', '📊', 'Bord'], ['s-carte', '🗺️', 'Carte'], ['s-reservations', '📋', 'Réserv.'], ['s-partenaires', '🤝', 'Comptes'], ['s-plus', '☰', 'Plus']] },
};
const espaceDe = (h) => (/^p-|^partenaire$/.test(h) ? 'part' : /^t-|^technicien$/.test(h) ? 'tech' : /^s-|^superviseur$/.test(h) ? 'sup' : /^f-|^fournisseur$/.test(h) ? 'four' : 'pub');
// Espace propre à chaque rôle (pour renvoyer un compte vers SON espace).
const ESPACE_DU_ROLE = { superviseur: 'sup', technicien: 'tech', fournisseur: 'four', partenaire: 'part' };

// Table des pages : chaque fonction renvoie le HTML (ou lève une erreur affichée proprement).
const STATIQUES = { ...pub.pages, ...par.pages, ...tec.pages, ...sup.pages, ...com.pages, ...pil.pages, ...fou.pages, ...avi.pages };
// Pages rattachées à un onglet du bas (ex. les offres et les produits relèvent de « Commerce »).
const ONGLET = { 's-commerce': 's-plus', 's-annonces': 's-plus', 's-produits': 's-plus', 's-presentation': 's-plus', 's-commerce-historique': 's-plus', 's-historique': 's-plus', 's-parametres': 's-plus', 's-notifications': 'superviseur', 's-utilisateurs': 's-partenaires', 'p-site': 'p-profil', 's-fournisseurs': 's-plus', 's-avis': 's-plus', 'p-avis': 'p-profil' };
const DYNAMIQUES = [
  [/^(p-)?annonce-(\d+)$/, (m) => ({ f: m[1] ? par.ficheAnnonce_ : pub.ficheAnnonce, a: [Number(m[2])], actif: m[1] ? 'p-catalogue' : 'catalogue' })],
  [/^p-resa-(R-[A-Z0-9]{6})$/, (m) => ({ f: par.detailReservation, a: [m[1]], actif: 'p-reservations' })],
  [/^p-avis-(R-[A-Z0-9]{6})$/, (m) => ({ f: avi.avisReservation, a: [m[1]], actif: 'p-reservations' })],
  [/^s-fournisseur-(\d+)$/, (m) => ({ f: fou.ficheFournisseur, a: [Number(m[1])], actif: 's-plus' })],
  [/^s-site-(\d+)$/, (m) => ({ f: pil.ficheSite, a: [Number(m[1])], actif: 's-carte' })],
  [/^s-resa-(R-[A-Z0-9]{6})$/, (m) => ({ f: sup.detailReservation, a: [m[1]], actif: 's-reservations' })],
];
function resoudre(h) {
  if (STATIQUES[h]) return { f: STATIQUES[h], a: [], actif: ONGLET[h] || h };
  for (const [re, fn] of DYNAMIQUES) { const m = re.exec(h); if (m) return fn(m); }
  return { f: STATIQUES.accueil, a: [], actif: 'accueil' };
}

function entete() {
  const u = etat.user;
  $('#outils').innerHTML = thm.selecteurHtml();
  $('#compte').innerHTML = u ? `<span>${esc(u.nom)}</span><br><button class="ch" data-act="deconnexion">Se déconnecter</button>` : `<a class="ch" href="/connexion.html">Se connecter</a>`;
}
function barres(sp, actif) {
  const u = etat.user;
  const chips = [ESPACES.pub, ...(u ? Object.values(ESPACES).filter((e) => e.role === u.role) : [])];
  $('#esp').innerHTML = chips.map((e) => `<a class="ch ${e === ESPACES[sp] ? 'on' : ''}" href="#${e.h}">${e.n}</a>`).join('');
  $('#nav').innerHTML = ESPACES[sp].m.map(([k, i, l]) => `<a href="#${k}" class="${actif === k ? 'a' : ''}" ${actif === k ? 'aria-current="page"' : ''}>${i}<span>${l}</span></a>`).join('');
}

// ---------- Navigation : Retour, Accueil, tableau de bord ; avertissement avant de quitter un formulaire modifié
// Page « parente » : destination logique du bouton Retour quand l'historique du navigateur ne contient rien d'utile (lien direct, rechargement).
const parent = (h, sp) => /^p-avis-R-/.test(h) ? 'p-reservations' : /^s-fournisseur-/.test(h) ? 's-fournisseurs' : ['s-fournisseurs', 's-avis'].includes(h) ? 's-plus' : /^p-resa-/.test(h) ? 'p-reservations' : /^s-resa-/.test(h) ? 's-reservations' : /^p-annonce-/.test(h) ? 'p-catalogue' : /^annonce-/.test(h) ? 'catalogue'
  : ['s-annonces', 's-produits', 's-presentation', 's-commerce-historique'].includes(h) ? 's-commerce' : ['s-commerce', 's-historique', 's-parametres'].includes(h) ? 's-plus' : /^s-site-/.test(h) ? 's-carte' : h === 'p-site' ? 'p-profil' : h === 's-notifications' ? 'superviseur' : h === 's-utilisateurs' ? 's-partenaires' : ESPACES[sp].h;
let rang = 0, premier = true; // position dans l'historique de CETTE application (0 = première page ouverte)
function majRang() {
  const st = history.state;
  if (st && Number.isInteger(st.cdr)) rang = st.cdr;
  else { rang = premier ? 0 : rang + 1; history.replaceState({ cdr: rang }, ''); }
  premier = false;
}
function fil(sp, h) {
  const e = ESPACES[sp], accueilEspace = h === e.h, l = [];
  if (h !== 'accueil' && !accueilEspace) l.push('<button class="btn ln" type="button" data-act="retour" aria-label="Retour à la page précédente">← Retour</button>');
  if (h !== 'accueil') l.push('<a class="btn ln" href="#accueil">🏠 Accueil</a>');
  if (e.role && !accueilEspace) l.push(`<a class="btn ln" href="#${e.h}">📊 Tableau de bord</a>`); // espaces connectés : accès permanent au tableau de bord
  $('#fil').innerHTML = l.join('');
}
const sale = () => document.querySelector('form[data-modifie="1"]');
// Une seule confirmation par sortie : une fois acceptée, les saisies sont déclarées abandonnées (sinon le changement de page redemanderait).
const sortieOk = () => { if (!sale()) return true; if (!window.confirm('Des modifications ne sont pas enregistrées. Quitter et les perdre ?')) return false; for (const f of document.querySelectorAll('form[data-modifie]')) delete f.dataset.modifie; return true; };
let hashCourant = '';
addEventListener('beforeunload', (e) => { if (sale()) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('click', (e) => { // liens internes (#…) : avertissement avant de perdre une saisie
  const a = e.target.closest('a[href^="#"]'); if (a && !sortieOk()) e.preventDefault();
}, true);
actions.retour = () => { if (!sortieOk()) return; if (rang > 0) history.back(); else location.hash = '#' + parent(hashCourant, espaceDe(hashCourant)); };
actions['annuler-form'] = () => { if (sortieOk()) go(); }; // recharge la page : les valeurs enregistrées reviennent

let jeton = 0;
async function go() {
  const h = decodeURIComponent(location.hash.slice(1)) || 'accueil', sp = espaceDe(h), { f, a, actif } = resoudre(h), mon = ++jeton;
  hashCourant = h; barres(sp, actif); fil(sp, h);
  const app = $('#app');
  const role = ESPACES[sp].role;
  if (role && !etat.user) { app.innerHTML = `<div class="carte"><h2>Connexion requise</h2><p>Cet espace est réservé aux comptes ${esc(ESPACES[sp].n.toLowerCase())}s.</p><a class="btn plein" href="/connexion.html">Se connecter</a></div>`; return; }
  if (role && etat.user.role !== role) { app.innerHTML = `<div class="carte"><h2>Accès non autorisé</h2><p>Votre compte n'a pas accès à cet espace.</p><a class="btn plein" href="#${ESPACES[ESPACE_DU_ROLE[etat.user.role] || 'pub'].h}">Aller à mon espace</a></div>`; return; }
  app.innerHTML = '<p class="chargement" role="status">Chargement…</p>';
  try {
    const html = await f(...a);
    if (mon !== jeton) return; // une navigation plus récente a pris le relais
    app.innerHTML = html; appliquerLargeurs(app);
    if (f.apres) f.apres(app);
  } catch (e) {
    if (mon !== jeton) return;
    if (e.status === 401) { etat.user = null; entete(); barres('pub', null); fil('pub', 'accueil'); app.innerHTML = `<div class="carte"><h2>Session expirée</h2><p>Reconnectez-vous pour continuer.</p><a class="btn plein" href="/connexion.html">Se connecter</a></div>`; return; }
    app.innerHTML = erreurHtml(e.message);
  }
}
etat.rendre = go;

// Événements délégués (aucun gestionnaire en ligne : la politique de sécurité du contenu l'interdit).
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const nom = el.dataset.act;
  if (nom === 'fermer-fond') { if (e.target === el && sortieOk()) fermer(); return; }
  if (nom === 'fermer') { if (sortieOk()) fermer(); return; }
  if (nom === 'recharger') return go();
  if (nom === 'deconnexion') { try { await api('/api/auth/deconnexion', { methode: 'POST', corps: {} }); } catch { /* la session sera purgée à l'expiration */ } etat.user = null; entete(); location.hash = '#accueil'; return go(); }
  const fn = actions[nom]; if (!fn) return;
  try { await fn(el, e); } catch (er) { toast(er.message); }
});
document.addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-form]'); if (!f) return;
  e.preventDefault();
  const fn = formulaires[f.dataset.form]; if (!fn) return;
  const bouton = f.querySelector('button[type=submit]'); if (bouton) bouton.disabled = true;
  try { await fn(f, e); } catch (er) { toast(er.message); } finally { if (bouton && document.contains(bouton)) bouton.disabled = false; }
});
saisies['theme-select'] = (el) => thm.choisir(el.value);
saisies['theme-radio'] = (el) => thm.choisir(el.value);
document.addEventListener('input', (e) => {
  const f = e.target.closest && e.target.closest('form'); if (f && !f.hasAttribute('data-sans-garde')) f.dataset.modifie = '1'; // saisie à protéger
  const n = e.target.dataset && e.target.dataset.in; if (n && saisies[n]) saisies[n](e.target);
});
addEventListener('hashchange', () => {
  const h = decodeURIComponent(location.hash.slice(1)) || 'accueil';
  if (h !== hashCourant && !sortieOk()) { history.replaceState(history.state, '', '#' + hashCourant); return; } // retour/avance du navigateur annulé : on reste, saisies intactes
  majRang(); fermer(); go(); scrollTo(0, 0);
});

(async () => {
  const [cfg, moi] = await Promise.allSettled([api('/api/config'), api('/api/moi')]);
  if (cfg.status === 'fulfilled') Object.assign(etat.config, cfg.value);
  if (moi.status === 'fulfilled') etat.user = moi.value;
  thm.appliquer(); thm.suivreSysteme(); majRang(); hashCourant = decodeURIComponent(location.hash.slice(1)) || 'accueil';
  entete();
  go();
  if (etat.user) thm.accorderAvecCompte(etat.user); // le thème du compte (autre appareil) prime sur le choix local
})();
