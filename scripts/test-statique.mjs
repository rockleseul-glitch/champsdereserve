// Contrôles STATIQUES de l'interface (aucun navigateur requis) : syntaxe, politique de sécurité du contenu, couverture des thèmes,
// contrastes WCAG calculés, et rendu HTML des pages (modules réels + vrai Worker, sans DOM).
// Ce que ce test NE vérifie PAS : l'affichage réel, les clics, le défilement, la navigation au clavier ou au doigt (voir test:interface61, non exécuté ici).
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { creerHarnais } from './harnais.mjs';
let ok = 0, ko = 0; const verif = (c, n, i = '') => { if (c) ok++; else { ko++; console.log('ÉCHEC :', n, i); } };
const lire = (f) => readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');
const JS = readdirSync(new URL('../public/js/', import.meta.url)).filter((f) => f.endsWith('.js'));

console.log('1. Syntaxe');
for (const f of JS) { try { execFileSync(process.execPath, ['--check', new URL('../public/js/' + f, import.meta.url).pathname], { stdio: 'pipe' }); ok++; } catch (e) { ko++; console.log('ÉCHEC syntaxe :', f, String(e.stderr).slice(0, 200)); } }

console.log('2. Politique de sécurité du contenu (aucun script, style ni gestionnaire en ligne)');
for (const f of ['index.html', 'connexion.html', 'activation.html', 'reinitialisation.html', 'avis.html']) {
  const h = lire(f);
  verif(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(h), `${f} : aucun <script> en ligne`);
  verif(!/<style\b/i.test(h) && !/\sstyle\s*=/i.test(h), `${f} : aucun style en ligne`);
  verif(!/\son[a-z]+\s*=/i.test(h), `${f} : aucun gestionnaire d'événement en ligne`);
  verif(/theme-init\.js/.test(h) && /css\/theme\.css/.test(h), `${f} : thème appliqué avant l'affichage (theme-init.js) et feuille de style`);
  verif(/name="theme-color"/.test(h) && /id="outils"/.test(h), `${f} : couleur de barre système et emplacement du sélecteur de thème`);
}
for (const f of JS) { const t = lire('js/' + f); verif(!/\sstyle\s*=\s*["']/.test(t) && !/\son(click|change|input|submit|load|error)\s*=/i.test(t) && !/javascript:/.test(t), `js/${f} : pas de style=, onclick= ni javascript:`); }
const entetes = lire('_headers'); verif(/script-src 'self'/.test(entetes) && /style-src 'self'/.test(entetes) && !/unsafe-inline/.test(entetes), 'CSP stricte conservée (script-src et style-src self, sans unsafe-inline)');

console.log('3. Thèmes : aucune couleur en dur hors variables');
const css = lire('css/theme.css');
const blocs = []; // blocs de définition des variables (seuls endroits autorisés à contenir des couleurs)
const reLum = /(:root\{[^}]*\})|(@media \(prefers-color-scheme:dark\)\{:root:not\(\[data-theme="clair"\]\)\{[^}]*\}\})|(:root\[data-theme="sombre"\]\{[^}]*\})/g;
const horsVariables = css.replace(reLum, (m) => { blocs.push(m); return ''; });
const couleurs = horsVariables.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) || [];
verif(couleurs.length === 0, 'aucune couleur littérale dans les règles des composants (toutes passent par des variables)', couleurs.join(' '));
const vars = (b) => Object.fromEntries([...b.matchAll(/--([a-z0-9-]+):([^;}]+)/g)].map((m) => [m[1], m[2].trim()]));
const clair = vars(blocs.find((b) => b.startsWith(':root{'))), sombreMedia = vars(blocs.find((b) => b.startsWith('@media'))), sombre = vars(blocs.find((b) => b.startsWith(':root[data-theme="sombre"]')));
verif(JSON.stringify(sombreMedia) === JSON.stringify(sombre), 'thème sombre automatique (préférence système) identique au thème sombre choisi', JSON.stringify(Object.keys(sombre).filter((k) => sombre[k] !== sombreMedia[k])));
const jetons = Object.keys(clair).filter((k) => /^#/.test(clair[k]));
const manquants = jetons.filter((k) => !(k in sombre) && !['g', 'gd', 'au', 'b', 'on-g', 'on-au', 'on-b', 'logo-bg', 'hero-ln', 'bs'].includes(k));
verif(manquants.length === 0, 'chaque couleur de thème clair a sa valeur sombre (ou est volontairement fixe : marque, texte sur bouton)', manquants.join(','));
verif(/color-scheme:light/.test(blocs[0]) && /color-scheme:dark/.test(sombre['color-scheme'] ? '' : blocs.find((b) => b.includes('data-theme="sombre"'))), 'color-scheme déclaré (champs, barres de défilement natifs)');
for (const sel of ['.ph', '.bd.ouvert', '.s.en_attente', '.er', '.al', '.mbg', '.t{', '.tl li.ko', '.choix', '.fil', '.barre-form', '.et-ligne', '.av-rep', '.choix-l']) verif(css.includes(sel), `style présent : ${sel}`);
verif(/prefers-color-scheme:dark\)\{:root:not\(\[data-theme="clair"\]\)/.test(css) && /\[data-theme="sombre"\]/.test(css), 'trois modes : automatique (media), clair forcé (exclu du media), sombre forcé');

console.log('4. Contrastes (WCAG 2.1, seuil AA 4,5:1 pour le texte courant) calculés sur les variables');
const lum = (hex) => { const h = hex.replace('#', ''), v = [0, 2, 4].map((i) => parseInt(h.length === 3 ? h[i / 2] + h[i / 2] : h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const PAIRES = [['tx', 'bg', 'texte sur fond'], ['tx', 'card', 'texte sur carte'], ['mu', 'bg', 'texte secondaire sur fond'], ['mu', 'card', 'texte secondaire sur carte'], ['tx', 'sky', 'texte sur encart'], ['mu', 'sky', 'texte secondaire sur encart'], ['ok', 'sky', 'message de succès sur encart'],
  ['oktx', 'okbg', 'badge/message succès'], ['wtx', 'wbg', 'badge/alerte attention'], ['kotx', 'kobg', 'badge/erreur'], ['itx', 'ibg', 'badge information / choix sélectionné'], ['phtx', 'ph2', 'légende de photo manquante'], ['on-g', 'g', 'bouton principal'], ['on-g', 'gd', 'notification et dégradé d\'accueil'],
  ['on-au', 'au', 'bouton doré'], ['on-b', 'bs', 'puce sélectionnée'], ['on-g', 'kobtn', 'bouton de suppression'], ['err', 'card', 'erreur sur carte'], ['tx', 'ibg', 'texte sur choix sélectionné'], ['star', 'card', 'étoiles de notation sur carte'], ['star', 'bg', 'étoiles de notation sur fond']];
for (const [nom, t] of [['clair', clair], ['sombre', { ...clair, ...sombre }]]) for (const [a, b, d] of PAIRES) { const r = ratio(t[a], t[b]); verif(r >= 4.5, `contraste ${nom} · ${d} (${a} ${t[a]} / ${b} ${t[b]}) = ${r.toFixed(2)}`, r.toFixed(2)); }

console.log('5. Navigation et formulaires (code source)');
const app = lire('js/app.js');
for (const [re, nom] of [[/data-act="retour"/, 'bouton Retour'], [/href="#accueil"/, 'bouton Accueil'], [/Tableau de bord/, 'accès au tableau de bord dans les espaces connectés'], [/beforeunload/, 'avertissement avant de fermer/recharger avec saisies non enregistrées'], [/sortieOk\(\)/, 'confirmation avant de quitter un formulaire modifié'], [/history\.back\(\)/, 'Retour par l\'historique'], [/parent\(hashCourant/, 'Retour logique quand l\'historique est vide'], [/data-modifie/, 'suivi des saisies non enregistrées'], [/thm\.choisir/, 'sélecteur de thème câblé']])
  verif(re.test(app), `app.js : ${nom}`);
const ui = lire('js/ui.js'); verif(/Annuler/.test(ui) && /Enregistrer les modifications/.test(ui), 'boutons Annuler / Enregistrer les modifications fournis');
const tousLesJs = JS.map((f) => lire('js/' + f)).join('\n'); verif(!/data-act="fermer">Retour<\/button>/.test(tousLesJs), 'plus de bouton « Retour » ambigu dans les formulaires (remplacés par Annuler)');
const th = lire('js/theme.js'); for (const [re, nom] of [[/localStorage\.setItem/, 'choix conservé localement'], [/\/api\/moi\/theme/, 'choix conservé sur le compte'], [/matchMedia/, 'préférence système détectée'], [/addEventListener\('change'/, 'suivi du changement système en direct'], [/theme-color/, 'couleur de la barre système mise à jour']]) verif(re.test(th), `theme.js : ${nom}`);
verif(/ESPACES\.tech.*t-compte/s.test(app) || /'t-compte'/.test(app), 'technicien : page Compte (réglage d\'apparence)');

console.log('6. Rendu des pages avec le vrai Worker (sans navigateur)');
const { env, comptes, annoncePubliee, connecter, Client } = creerHarnais();
const C = await comptes(); let courant = new Client();
globalThis.fetch = async (url, o = {}) => { const r = await (await import('../src/index.js')).default.fetch(new Request('https://t.local' + url, { method: o.method || 'GET', headers: { ...(o.headers || {}), ...(courant.cookie ? { Cookie: courant.cookie } : {}) }, body: o.body }), env); return r; };
const { etat } = await import('../public/js/etat.js');
const pub = await import('../public/js/pages-public.js'), com = await import('../public/js/pages-commerce.js'), sup = await import('../public/js/pages-superviseur.js'), par = await import('../public/js/pages-partenaire.js'), tec = await import('../public/js/pages-technicien.js');
const comme = async (cl, user) => { courant = cl; etat.user = user; Object.assign(etat.config, await (await fetch('/api/config')).json()); };
await comme(new Client(), null);
let h = await pub.pages.accueil();
verif(/Aucune production n'est ouverte/.test(h) && !/Poissons marchands/.test(h) && !/Alevins/.test(h), 'accueil sans offre : message honnête, plus de produits codés en dur');
await comme(C.sup, { nom: 'Superviseur Test', role: 'superviseur' });
h = await com.pages['s-commerce'](); verif(/Gestion commerciale/.test(h) && /#s-produits/.test(h) && /#s-annonces/.test(h) && /#s-presentation/.test(h) && /#s-commerce-historique/.test(h), 'hub « Gestion commerciale » : produits, offres, présentation, historique');
await C.sup.post('/api/commerce/produits', { nom: 'Produit <img src=x onerror=alert(1)>', unite: 'kg', espece: 'Espèce test' });
const P = (await C.sup.get('/api/commerce/produits')).d.find((x) => x.nom.startsWith('Produit <img'));
h = await com.pages['s-produits'](); verif(/Nouveau produit/.test(h) && /Désactiver/.test(h) && !/<img src=x/.test(h) && /&lt;img/.test(h), 'liste des produits : actions présentes, nom saisi échappé (pas d\'injection HTML)');
const o = await C.sup.post('/api/commerce/offres', { produit_id: P.id, titre: 'Offre <b>test</b>', qte_estimee: 100, qte_annoncee: 40, prix: 1500, info_tarifaire: 'Info tarifaire visible', date_dispo_prevue: '2027-04-01', date_dispo_fin: '2027-04-30', publier: true });
h = await sup.pages['s-annonces'](); verif(/Nouvelle offre/.test(h) && /Déclarer indisponible/.test(h) && /1[\s\u00a0\u202f]?500 FCFA/.test(h) && !/<b>test<\/b>/.test(h), 'offres : prix, bouton indisponible, nouvelle offre, texte échappé');
await comme(new Client(), null);
h = await pub.pages.accueil(); verif(/Espèce test|Produit &lt;img/.test(h) && !/<img src=x/.test(h), 'accueil : le produit publié apparaît (catalogue dynamique), échappé');
h = await pub.pages.catalogue(); verif(/Info tarifaire visible/.test(h) && /jusqu'au|jusqu&#39;au/.test(h) && /1[\s\u00a0\u202f]?500 FCFA/.test(h), 'catalogue : prix, information tarifaire et période affichés');
await C.sup.put('/api/commerce/presentation', { presentation: 'Présentation de test', infos_commerciales: 'Infos commerciales de test', contact_email: 'a@b.test', info_livraison: 'Livraison de test' });
await comme(new Client(), null); h = await pub.pages.infos();
verif(/Présentation de test/.test(h) && /Infos commerciales de test/.test(h) && /Livraison de test/.test(h) && /mailto:a@b.test/.test(h) && /Apparence/.test(h) && /name="theme"/.test(h), 'page Infos : présentation, retrait/livraison, contact dynamiques + réglage d\'apparence');
await comme(C.sup, { nom: 'Superviseur Test', role: 'superviseur' }); h = await com.pages['s-presentation']();
verif(/pp_presentation/.test(h) && /pp_contact_telephone/.test(h) && /pp_info_livraison/.test(h) && /Présentation de test/.test(h) && /Annuler/.test(h) && /Enregistrer les modifications/.test(h), 'formulaire de présentation prérempli, Annuler / Enregistrer les modifications');
h = await com.pages['s-commerce-historique'](); verif(/Prix|Création/.test(h) && /Superviseur Test/.test(h), 'historique commercial affiché');
h = await sup.pages['s-parametres'](); verif(/Apparence/.test(h) && /Aucun SMS ni WhatsApp/.test(h) && /Aucun e-mail ne part pour l'instant/.test(h) && /RESEND_API_KEY/.test(h) && !/Service d'envoi configuré/.test(h) && /s-presentation/.test(h), 'réglages : apparence, notifications décrites honnêtement, e-mails « non configuré » avec ce qui manque, lien vers la présentation');
const R = (await new Client().post('/api/reservations', { annonce_id: o.d.id, quantite: 3, nom: 'Client', telephone: '0707070710' })).d;
h = await sup.detailReservation(R.reference); verif(/Prix à la date de la demande/.test(h) && /1[\s\u00a0\u202f]?500 FCFA/.test(h) && /4[\s\u00a0\u202f]?500 FCFA/.test(h), 'détail réservation : prix à la date de la demande et total indicatif');
await comme(C.p1, { nom: 'Partenaire Un', role: 'partenaire' }); h = await par.pages['p-profil'](); verif(/Apparence/.test(h) && /Annuler/.test(h), 'partenaire : profil avec réglage d\'apparence et Annuler');
await comme(C.tech, { nom: 'Tech Test', role: 'technicien' }); h = await tec.pages['t-compte'](); verif(/Apparence/.test(h) && /technicien/.test(h), 'technicien : page Compte avec réglage d\'apparence');
// ---- Fournisseurs, avis, carte : pages réelles rendues par les vrais modules et le vrai Worker
const fou = await import('../public/js/pages-fournisseur.js'), avi = await import('../public/js/pages-avis.js'), pil = await import('../public/js/pages-pilotage.js');
await comme(C.sup, { nom: 'Superviseur Test', role: 'superviseur', permissions: ['carte.gerer', 'fournisseur.gerer', 'avis.voir'] });
const rf = await C.sup.post('/api/superviseur/fournisseurs', { raison_sociale: 'Four <b>Rendu</b>', nom: 'Contact Rendu', identifiant: 'four.rendu@test.test', email: 'four.rendu@test.test', region: 'Lagunes', localite: 'Abidjan' });
h = await fou.pages['s-fournisseurs']();
verif(/Inviter un fournisseur/.test(h) && /Four &lt;b&gt;Rendu/.test(h) && !/<b>Rendu<\/b>/.test(h) && /Invitation en attente/.test(h) && /#s-fournisseur-\d+/.test(h), 'superviseur : liste des fournisseurs (invitation, statut, fiche), nom saisi échappé');
h = await fou.ficheFournisseur(rf.d.id); verif(/data-form="four-modifier"/.test(h) && /Renouveler le lien d&#39;invitation|Renouveler le lien d'invitation/.test(h) && /Révoquer/.test(h) && /L'identifiant et le rôle ne se modifient pas/.test(h) && !/Désactiver le compte/.test(h), 'fiche d\'un fournisseur en attente : modifier, renouveler/révoquer (pas de désactivation avant activation)');
await new Client().post('/api/invitations/activer', { jeton: rf.d.lien.split('#t=')[1], motDePasse: 'Fournisseur-Rendu-12345' });
h = await fou.ficheFournisseur(rf.d.id); verif(/Désactiver le compte/.test(h) && /Placer la position sur la carte/.test(h) && /Position manquante/.test(h), 'fiche d\'un fournisseur actif : désactiver, placer sur la carte, position manquante signalée');
const four = await connecter('four.rendu@test.test', 'Fournisseur-Rendu-12345');
await comme(four, { nom: 'Contact Rendu', role: 'fournisseur', permissions: ['fournisseur.profil', 'avis.plateforme.donner'] });
h = await fou.pages.fournisseur(); verif(/Bienvenue, Contact Rendu/.test(h) && /Four &lt;b&gt;Rendu/.test(h) && /Non renseignée/.test(h) && /#f-profil/.test(h) && /#f-position/.test(h) && /#f-avis/.test(h), 'fournisseur : accueil (profil, position non renseignée, accès aux rubriques)');
h = await fou.pages['f-profil'](); verif(/data-form="four-profil"/.test(h) && /id="fo_rs"/.test(h) && /id="fo_pays"/.test(h) && /value="Lagunes"/.test(h) && /four.rendu@test.test/.test(h) && /Apparence/.test(h), 'fournisseur : formulaire de profil (coordonnées, activité, pays, région, localité) prérempli + apparence');
h = await fou.pages['f-position'](); verif(/Aucune position enregistrée/.test(h) && /data-act="four-pos-edit"/.test(h) && /profil/.test(h), 'fournisseur : page position (définir la position)');
await four.put('/api/fournisseur/profil', { pays: 'Ghana' }); h = await fou.pages['f-position'](); verif(/ne couvre que la Côte d&#39;Ivoire|ne couvre que la Côte d'Ivoire/.test(h) && !/four-pos-edit/.test(h), 'fournisseur hors pays de la carte : explication, aucun bouton de placement');
await four.put('/api/fournisseur/profil', { pays: "Côte d'Ivoire" });
h = await avi.pages['f-avis'](); verif(/data-form="avis-plateforme"/.test(h) && [1, 2, 3, 4, 5].every((n) => new RegExp(`id="av_note-${n}"`).test(h)) && /type="radio"/.test(h) && /Signaler un problème|signaler un problème/.test(h) && /pas encore donné/.test(h), 'avis plateforme : 5 boutons radio (clavier), commentaire, signalement, historique personnel');
await comme(C.p1, { nom: 'Partenaire Un', role: 'partenaire', permissions: ['avis.plateforme.donner', 'avis.reservation.donner', 'reservation.voir_propres'] });
const ra = (await C.p1.post('/api/reservations', { annonce_id: o.d.id, quantite: 2 })).d;
h = await avi.avisReservation(ra.reference); verif(/une fois la commande livrée/.test(h) && !/data-form="avis-reservation"/.test(h), 'avis réservation : non livrée → formulaire absent, explication');
await C.sup.post(`/api/superviseur/reservations/${ra.reference}/action`, { action: 'confirmer' }); await C.sup.post(`/api/superviseur/reservations/${ra.reference}/action`, { action: 'livrer' });
h = await avi.avisReservation(ra.reference); verif(/data-form="avis-reservation"/.test(h) && ['generale', 'qualite', 'conformite', 'quantites', 'delais'].every((k) => new RegExp(`name="av_${k}"`).test(h)) && /Quantités reçues/.test(h) && /Respect des délais/.test(h) && /Conformité avec ce qui avait été réservé/.test(h), 'avis réservation livrée : satisfaction, qualité, conformité, quantités, délais, commentaire, problème');
h = await par.detailReservation(ra.reference); verif(/#p-avis-R-/.test(h) && /Donner mon avis/.test(h), 'détail d\'une commande livrée : bouton « Donner mon avis »');
await C.p1.post(`/api/partenaire/reservations/${ra.reference}/avis`, { note_generale: 5, commentaire: 'Parfait <script>x</script>', probleme: true, probleme_description: 'Un sac était percé à l\'arrivée' });
h = await avi.avisReservation(ra.reference); verif(/déjà donné votre avis/.test(h) && !/data-form="avis-reservation"/.test(h), 'avis déjà donné : formulaire retiré');
await comme(C.sup, { nom: 'Superviseur Test', role: 'superviseur', permissions: ['avis.voir', 'avis.traiter'] });
h = await avi.pages['s-avis'](); verif(/Plateforme/.test(h) && /Produits et réservations/.test(h) && /Note moyenne/.test(h) && /Problèmes à traiter/.test(h) && /Aucun avis pour ce filtre/.test(h) && !/Un sac était percé/.test(h), 'superviseur : onglet « Plateforme » seul (aucun avis plateforme) : les avis de réservation n\'y sont pas mélangés');
const { actions } = await import('../public/js/etat.js'); etat.rendre = () => {}; actions['avis-onglet']({ dataset: { o: 'reservation' } });
h = await avi.avisSuperviseur(); verif(/Parfait &lt;script&gt;/.test(h) && !/<script>x/.test(h) && /Un sac était percé/.test(h) && /Marquer le problème comme traité/.test(h) && /client sans compte|client avec compte/.test(h), 'superviseur : onglet réservations : commentaire échappé, problème signalé, bouton « traité », origine de l\'avis');
h = await avi.avisSuperviseur(); verif(/Livrées sans avis/.test(h) && /Qualité des produits/.test(h) && /Respect des délais/.test(h) && new RegExp(ra.reference).test(h) && /Conformité avec la réservation/.test(h), 'superviseur : onglet produits et réservations (moyennes par critère, livraisons sans avis)');
await comme(C.sup, { nom: 'Superviseur Test', role: 'superviseur', permissions: ['carte.gerer', 'stats.voir'] });
h = await pil.pages['s-carte'](); verif(/id="carte-sans"/.test(h) && /Localisation incomplète/.test(h) && /ne figurent <b>pas<\/b> sur la carte/.test(h) && /data-act="carte-placer"/.test(h), 'carte : comptes sans position listés à part, jamais présentés comme localisés, bouton « Placer »');
h = await pil.pages.superviseur(); verif(/sans position/.test(h) && /localisé\(s\) sur/.test(h) && /#s-avis/.test(h) && /Fournisseurs/.test(h), 'tableau de bord : résumé de localisation (localisés / actifs / sans position) et accès aux avis');
h = await pil.pages['s-plus'](); verif(/#s-fournisseurs/.test(h) && /#s-avis/.test(h), 'menu « Plus » : Fournisseurs et Avis');
// unités
const { unite } = await import('../public/js/ui.js'); verif(unite('kg', 3) === 'kg' && unite('unité', 1) === 'unité' && unite('unité', 2) === 'unités' && unite('sachet', 2) === 'sachet', 'unités de vente : kg, unité(s), autre unité affichée telle quelle');
console.log(`\nContrôles statiques : ${ok} réussis, ${ko} échec(s).`); process.exit(ko ? 1 : 0);
