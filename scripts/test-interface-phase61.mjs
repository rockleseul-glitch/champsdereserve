// Tests d'interface de la PHASE 6.1 (thèmes, navigation, avertissement de sortie, gestion commerciale) : vrai Chromium + vrai Worker + SQLite en mémoire.
// ÉCRIT MAIS NON EXÉCUTÉ par le développeur : Playwright et Chromium n'étaient pas installés dans son environnement (et sans réseau pour les installer).
// Prérequis : Playwright (devDependency) + Chromium → npm install && npx playwright install chromium. Sans eux : message explicite et code de sortie 3 (jamais 0).
import { demarrer } from './serveur-local.mjs';
import { ouvrirNavigateur } from './_navigateur.mjs';

const nav = await ouvrirNavigateur(); // échoue explicitement (code 3) si Playwright/Chromium manque : jamais de succès silencieux
const S = await demarrer({ port: 0, demo: true }), U = S.url;
let ok = 0, ko = 0;
const verif = (c, n, i = '') => { if (c) ok++; else { ko++; console.log('ÉCHEC :', n, i); } };
const erreurs = [];
async function nouvellePage(largeur = 390) {
  const ctx = await nav.newContext({ viewport: { width: largeur, height: 844 }, locale: 'fr-FR' });
  await ctx.route(/tile\.(openstreetmap|opentopomap)\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') })); // fond de carte simulé : ces tests ne dépendent pas d'internet
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|403|404|409|429)|net::ERR_FAILED/.test(m.text())) erreurs.push(m.text()); }); // 401/403/404… = refus volontairement provoqués par les tests ; les violations de CSP, elles, restent comptées
  p.on('pageerror', (e) => erreurs.push('pageerror: ' + e.message));
  return p;
}
const texte = async (p) => { await p.waitForLoadState('networkidle'); await p.waitForTimeout(250); return p.locator('body').innerText(); };
const aller = async (p, h) => { await p.goto(U + '/#' + h); await p.waitForLoadState('networkidle'); await p.waitForTimeout(150); };
const debordement = (p) => p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
async function connecter(p, id, mdp, attendu) {
  await p.goto(U + '/connexion.html'); await p.fill('#i', id); await p.fill('#m', mdp); await p.click('#b');
  await p.waitForURL('**' + attendu, { timeout: 8000 }); await p.waitForLoadState('networkidle'); await p.waitForTimeout(200);
}

const SOMBRE = 'rgb(15, 26, 19)', CLAIR = 'rgb(242, 247, 243)';
const fond = (p) => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
const attr = (p) => p.evaluate(() => document.documentElement.getAttribute('data-theme'));
const hash = (p) => p.evaluate(() => location.hash);

// ---------- Thèmes (visiteur)
const v = await nouvellePage();
await aller(v, 'accueil');
verif(await attr(v) === null && await fond(v) === CLAIR, 'thème automatique par défaut (système clair) : fond clair');
await v.selectOption('#theme-sel', 'sombre');
verif(await attr(v) === 'sombre' && await fond(v) === SOMBRE, 'thème sombre appliqué sans rechargement');
for (const h of ['catalogue', 'suivi', 'infos']) { await aller(v, h); verif(await fond(v) === SOMBRE, `thème sombre conservé sur #${h}`); }
await v.reload(); await v.waitForLoadState('networkidle'); verif(await fond(v) === SOMBRE, 'thème sombre conservé après rechargement (pas de flash clair)');
await v.selectOption('#theme-sel', 'clair'); verif(await attr(v) === 'clair' && await fond(v) === CLAIR, 'thème clair forcé');
await v.selectOption('#theme-sel', 'auto'); verif(await attr(v) === null, 'retour en automatique');
const ctxSombre = await nav.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR', colorScheme: 'dark' }); await ctxSombre.route(/tile\.(openstreetmap|opentopomap)\.org/, (r) => r.abort()); const vs = await ctxSombre.newPage();
await vs.goto(U + '/#accueil'); await vs.waitForLoadState('networkidle'); verif(await fond(vs) === SOMBRE, 'automatique + système sombre : fond sombre');
await vs.emulateMedia({ colorScheme: 'light' }); await vs.waitForTimeout(200); verif(await fond(vs) === CLAIR, 'automatique : suit le changement du système en direct');
await vs.goto(U + '/connexion.html'); await vs.emulateMedia({ colorScheme: 'dark' }); await vs.waitForTimeout(200); verif(await fond(vs) === SOMBRE, 'page de connexion aussi thématisée');
await aller(v, 'infos'); await v.click('input[name="theme"][value="sombre"]'); verif(await attr(v) === 'sombre', 'réglage d\'apparence de la page Infos');

// ---------- Thème du compte : conservé après déconnexion et sur un autre appareil
const su = await nouvellePage(); await connecter(su, 'superviseur@demo.local', 'Superviseur-Demo-1', '/#superviseur');
await aller(su, 's-parametres'); await su.click('input[name="theme"][value="sombre"]'); await su.waitForTimeout(400);
await su.click('button:has-text("Déconnexion")').catch(() => {}); await su.waitForTimeout(500);
await aller(su, 'accueil'); verif(await attr(su) === 'sombre', 'thème conservé après déconnexion');
const autre = await nouvellePage(); await connecter(autre, 'superviseur@demo.local', 'Superviseur-Demo-1', '/#superviseur'); await autre.waitForTimeout(500);
verif(await attr(autre) === 'sombre', 'thème du compte retrouvé sur un autre appareil (stockage local vide)');
await autre.close();

// ---------- Navigation
await connecter(su, 'superviseur@demo.local', 'Superviseur-Demo-1', '/#superviseur');
await aller(su, 's-produits'); verif(await su.locator('#fil a:has-text("Tableau de bord")').count() === 1 && await su.locator('#fil button:has-text("Retour")').count() === 1, 'espace superviseur : Retour, Accueil et Tableau de bord présents');
await su.click('#fil a:has-text("Tableau de bord")'); await su.waitForTimeout(200); verif(await hash(su) === '#superviseur', 'Tableau de bord ramène à l\'accueil de l\'espace');
await aller(su, 's-commerce'); await su.click('a[href="#s-produits"]'); await su.waitForTimeout(200); await su.click('#fil button:has-text("Retour")'); await su.waitForTimeout(200); verif(await hash(su) === '#s-commerce', 'Retour revient à la page précédente du parcours');
await su.goto(U + '/#s-presentation'); await su.waitForLoadState('networkidle'); await su.click('#fil button:has-text("Retour")'); await su.waitForTimeout(250); verif(await hash(su) === '#s-commerce', 'Retour sans historique : page parente logique');
await su.click('#fil a:has-text("Accueil")'); await su.waitForTimeout(200); verif(await hash(su) === '#accueil', 'Accueil');
const vp = await nouvellePage(); await vp.goto(U + '/#annonce-1'); await vp.waitForLoadState('networkidle'); await vp.click('#fil button:has-text("Retour")'); await vp.waitForTimeout(250);
verif(await hash(vp) === '#catalogue', 'public : Retour depuis une fiche ouverte directement → catalogue');

// ---------- Avertissement avant de perdre une saisie
await aller(su, 's-presentation'); await su.fill('#pp_presentation', 'Texte non enregistré');
let dialogue = null; su.once('dialog', (d) => { dialogue = d.message(); d.dismiss(); });
await su.click('#fil a:has-text("Accueil")'); await su.waitForTimeout(300);
verif(!!dialogue && /enregistr/.test(dialogue) && await hash(su) === '#s-presentation' && await su.inputValue('#pp_presentation') === 'Texte non enregistré', 'refus de quitter : on reste, la saisie est conservée');
su.once('dialog', (d) => d.accept()); await su.click('#fil a:has-text("Accueil")'); await su.waitForTimeout(300); verif(await hash(su) === '#accueil', 'confirmation : on quitte');
await aller(su, 's-presentation'); await su.fill('#pp_presentation', 'Texte X'); su.once('dialog', (d) => d.dismiss()); await su.goBack(); await su.waitForTimeout(300);
verif(await hash(su) === '#s-presentation' && await su.inputValue('#pp_presentation') === 'Texte X', 'bouton Retour du navigateur : même protection');
await su.click('button:has-text("Enregistrer les modifications")'); await su.waitForSelector('text=Présentation enregistrée');
su.removeAllListeners('dialog'); await su.click('#fil a:has-text("Accueil")'); await su.waitForTimeout(200); verif(await hash(su) === '#accueil', 'après enregistrement : plus d\'avertissement');

// ---------- Gestion commerciale (parcours complet par l'interface)
await aller(su, 's-produits'); await su.click('button:has-text("Nouveau produit")'); await su.fill('#pr_n', 'Produit UI'); await su.fill('#pr_u', 'kg'); await su.fill('#pr_d', 'Description UI');
await su.click('#md button:has-text("Créer le produit")'); await su.waitForSelector('td:has-text("Produit UI")');
await su.locator('tr:has-text("Produit UI") button:has-text("Nouvelle offre")').click(); await su.fill('#of_t', 'Offre UI'); await su.fill('#of_en', '100'); await su.fill('#of_q', '40'); await su.fill('#of_pr', '1800'); await su.check('#of_pub');
await su.click('#md button:has-text("Créer l\'offre")'); await su.waitForSelector('#md h3:has-text("Modifier")'); // la fiche s'ouvre pour ajouter des photos
await su.click('#md button:has-text("Annuler")');
const vc = await nouvellePage(); await aller(vc, 'catalogue'); verif(/Offre UI/.test(await texte(vc)) && /1[\s\u00a0\u202f]?800 FCFA/.test(await texte(vc)), 'produit + offre créés dans l\'interface : visibles dans le catalogue public');
await aller(su, 's-produits'); su.once('dialog', (d) => d.accept()); await su.locator('tr:has-text("Produit UI") button:has-text("Désactiver")').click(); await su.waitForSelector('tr:has-text("Produit UI") :text("Désactivé")');
await vc.reload(); verif(!/Offre UI/.test(await texte(vc)), 'produit désactivé : retiré du catalogue public');

// ---------- Téléphone : pas de débordement horizontal, cibles tactiles, en thème sombre
const sm = await nouvellePage(390); await connecter(sm, 'superviseur@demo.local', 'Superviseur-Demo-1', '/#superviseur'); await sm.selectOption('#theme-sel', 'sombre');
for (const h of ['s-commerce', 's-produits', 's-annonces', 's-presentation', 's-commerce-historique', 's-parametres']) { await aller(sm, h); verif(!(await debordement(sm)), `téléphone, thème sombre : pas de débordement horizontal sur #${h}`); }
await aller(sm, 's-produits'); const hauteurs = await sm.$$eval('#fil .btn', (l) => l.map((e) => e.getBoundingClientRect().height)); verif(hauteurs.length >= 2 && hauteurs.every((x) => x >= 40), 'boutons Retour/Accueil : cible tactile ≥ 40 px', JSON.stringify(hauteurs));

// ---------- Ordinateur : mêmes pages en thème sombre, sans débordement ; barre de navigation visible
const dk = await nouvellePage(1280); await connecter(dk, 'superviseur@demo.local', 'Superviseur-Demo-1', '/#superviseur'); await dk.selectOption('#theme-sel', 'sombre');
for (const h of ['s-commerce', 's-produits', 's-annonces', 's-presentation', 's-commerce-historique', 's-parametres']) { await aller(dk, h); verif(!(await debordement(dk)) && await fond(dk) === SOMBRE, `ordinateur, thème sombre : #${h} sans débordement, fond sombre`); }
await aller(dk, 's-produits'); verif(await dk.locator('#fil a:has-text("Tableau de bord")').isVisible() && await dk.locator('#theme-sel').isVisible(), 'ordinateur : navigation et sélecteur de thème visibles');

// ---------- Techniciens et partenaires : pas d'accès à la gestion commerciale par l'interface
for (const [id, mdp, dest, nom] of [['partenaire@demo.local', 'Partenaire-Demo-1', '/#partenaire', 'partenaire'], ['technicien@demo.local', 'Technicien-Demo-1', '/#technicien', 'technicien']]) {
  const q = await nouvellePage(); await connecter(q, id, mdp, dest);
  for (const h of ['s-commerce', 's-produits', 's-presentation']) { await aller(q, h); await q.waitForTimeout(300); verif(!/Gestion commerciale|Nouveau produit|Présentation et informations publiques/.test(await texte(q)), `${nom} : #${h} n'affiche pas la gestion commerciale`); }
  const r = await q.evaluate(async () => (await fetch('/api/commerce/produits')).status); verif(r === 403, `${nom} : l'API commerce répond 403 même en contournant l'interface`, String(r));
}

// ---------- Politique de sécurité du contenu
verif(erreurs.length === 0, 'aucune erreur console ni violation de la politique de sécurité du contenu', JSON.stringify(erreurs.slice(0, 5)));

await nav.close(); await S.fermer();
console.log(`\nTests interface phase 6.1 : ${ok} réussis, ${ko} échec(s).`);
process.exit(ko ? 1 : 0);
