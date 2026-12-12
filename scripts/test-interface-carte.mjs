// Tests d'interface de la carte et du tableau de bord de pilotage : Chromium réel + vrai Worker + base SQLite en mémoire (données de démonstration locales).
// Les tuiles de fond sont interceptées (image minimale) pour tester le chargement ; un second contexte les fait échouer pour tester le repli.
// Limite : pas de vrai appareil Android ni de vrai GPS (la géolocalisation est simulée par Chromium) ; les vraies tuiles d'internet ne sont pas chargées.
import { demarrer } from './serveur-local.mjs';
import { ouvrirNavigateur } from './_navigateur.mjs';

const nav = await ouvrirNavigateur();
const S = await demarrer({ port: 0, demo: true }), U = S.url;
let ok = 0, ko = 0;
const verif = (c, n, i = '') => { if (c) ok++; else { ko++; console.log('ÉCHEC :', n, i); } };
const erreurs = [];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const VILLES = [['Abidjan', 'Lagunes', 5.3484, -4.0305], ['Bouaké', 'Gbêkê', 7.6906, -5.0307], ['Yamoussoukro', 'Yamoussoukro', 6.8276, -5.2893], ['Korhogo', 'Poro', 9.458, -5.6296]];
async function api(c, m, p, b) { const r = await fetch(U + p, { method: m, headers: { 'Content-Type': 'application/json', ...(c.k ? { Cookie: c.k } : {}) }, body: b ? JSON.stringify(b) : undefined }); const s = r.headers.get('set-cookie'); if (s) c.k = s.split(';')[0]; return { s: r.status, d: await r.json().catch(() => ({})) }; }
for (const [i, [v, reg, la, lo]] of VILLES.entries()) { const c = {}; await api(c, 'POST', '/api/auth/inscription', { nom: 'Promoteur ' + v, identifiant: `c${i}@demo.local`, motDePasse: 'Partenaire-Demo-1', structure: 'Ferme ' + v, telephone: '07070700' + (10 + i), localite: v });
  await api(c, 'POST', '/api/auth/connexion', { identifiant: `c${i}@demo.local`, motDePasse: 'Partenaire-Demo-1' });
  await api(c, 'PUT', '/api/partenaire/site', { latitude: la, longitude: lo, source: i % 2 ? 'gps' : 'manuelle', confirmee: true, nom_site: 'Ferme ' + v, localite: v, region: reg, promoteur: 'Promoteur ' + v }); }

async function page({ largeur = 390, hauteur = 844, tuiles = 'ok', geo = true, schema = 'light' } = {}) {
  const ctx = await nav.newContext({ viewport: { width: largeur, height: hauteur }, locale: 'fr-FR', colorScheme: schema, ...(geo ? { geolocation: { latitude: 6.9, longitude: -5.2, accuracy: 30 }, permissions: ['geolocation'] } : {}) });
  const p = await ctx.newPage();
  await p.route(/tile\.(openstreetmap|opentopomap)\.org/, (r) => (tuiles === 'ok' ? r.fulfill({ status: 200, contentType: 'image/png', body: PNG }) : r.abort()));
  p.on('console', (m) => { if (m.type() === 'error' && !(tuiles !== 'ok' && /ERR_FAILED|ERR_NAME_NOT_RESOLVED|Failed to load resource/.test(m.text())) && !/status of (400|401|403|404|409)/.test(m.text())) erreurs.push(m.text()); });
  p.on('pageerror', (e) => erreurs.push('pageerror: ' + e.message));
  return p;
}
async function connecter(p, id, mdp, attendu = '/#') { await p.goto(U + '/connexion.html'); await p.fill('#i', id); await p.fill('#m', mdp); await p.click('#b'); await p.waitForURL('**' + attendu + '*', { timeout: 8000 }); await p.waitForLoadState('networkidle'); }
const aller = async (p, h, t = 700) => { await p.goto(U + '/#' + h); await p.waitForLoadState('networkidle'); await p.waitForTimeout(t); };
const deborde = (p) => p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
const marqueurs = (p) => p.locator('.cm-m').count();
const SUP = ['superviseur@demo.local', 'Superviseur-Demo-1'];

console.log('1. Tableau de bord de pilotage');
let p = await page(); await connecter(p, ...SUP); await aller(p, 'superviseur', 1400);
let t = await p.locator('body').innerText();
verif(/Tableau de bord/i.test(t) && /Centre de pilotage/i.test(t), 'titre et bandeau de pilotage');
for (const l of ['Clients', 'Fournisseurs', 'Techniciens', 'Superviseurs', 'Comptes actifs', 'Comptes en attente', 'Réservations', 'En attente', 'Confirmées', 'Offres publiées']) verif(new RegExp(l, 'i').test(await p.locator('.pl-kpis').innerText()), 'indicateur : ' + l);
verif(/Stocks disponibles/.test(t) && /Activité récente/.test(t) && /Répartition géographique/.test(t), 'stocks, activité récente, répartition géographique');
verif(await marqueurs(p) === 4, 'carte du tableau de bord : 4 clients positionnés', String(await marqueurs(p)));
verif(/Production et stocks par annonce/.test(t) && /Annonce|Alevins/.test(t), 'ancien tableau de production conservé');
verif(!(await deborde(p)), 'aucun débordement horizontal (390 px)');
verif(await p.locator('.cm-tu.ok').count() > 0, 'tuiles de fond chargées');
await p.locator('.cm-c').first().click(); await p.waitForTimeout(200);
verif(/Ferme/.test(await p.locator('#fiche-bord').innerText()) && /Itinéraire/.test(await p.locator('#fiche-bord').innerText()), 'clic sur un marqueur : fiche avec itinéraire');
const lien = await p.locator('#fiche-bord a:has-text("Itinéraire")').getAttribute('href'); verif(/^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=-?\d+\.\d+,-?\d+\.\d+$/.test(lien), 'lien d\'itinéraire externe valide', lien);
verif(await p.locator('#fiche-bord a:has-text("Fiche complète")').count() === 1, 'accès à la fiche complète');
await p.screenshot({ path: '/home/claude/captures/test-bord-390.png' });

console.log('2. Navigation du superviseur');
const nv = await p.locator('#nav a').allInnerTexts(); verif(nv.length === 5 && nv.some((x) => /Carte/.test(x)) && nv.some((x) => /Plus/.test(x)), 'barre du bas : 5 entrées dont Carte et Plus', nv.join('|'));
await aller(p, 's-plus'); t = await p.locator('main').innerText();
for (const l of ['Clients', 'Techniciens et superviseurs', 'Offres et stocks', 'Notifications', "Journal d'activité", 'Réglages']) verif(t.includes(l), 'rubrique accessible depuis « Plus » : ' + l);
for (const h of ['s-commerce', 's-historique', 's-parametres', 's-notifications', 's-utilisateurs', 's-partenaires']) { await aller(p, h, 300); verif(!/Accès non autorisé|Une erreur/.test(await p.locator('main').innerText()), 'page accessible : ' + h); }

console.log('3. Carte : filtres, recherche, liste, fond');
await aller(p, 's-carte', 1200);
verif(await marqueurs(p) === 4, 'carte : 4 marqueurs');
await p.click('[data-c=client]'); await p.waitForTimeout(150); verif(await marqueurs(p) === 0, 'filtre clients désactivé : aucun marqueur');
verif(await p.locator('[data-c=client]').getAttribute('aria-pressed') === 'false' && await p.locator('[data-c=fournisseur]').getAttribute('aria-pressed') === 'true', 'filtres indépendants (état accessible)');
await p.click('[data-c=client]'); await p.waitForTimeout(150); verif(await marqueurs(p) === 4, 'clients réactivés');
await p.fill('#carte-q', 'bouak'); await p.waitForTimeout(250); verif(await marqueurs(p) === 1, 'recherche d\'une ville (sans accent, sans casse)');
await p.fill('#carte-q', ''); await p.waitForTimeout(250);
await p.locator('.pl-filtres summary').click(); await p.selectOption('#carte-region', 'Poro'); await p.waitForTimeout(250); verif(await marqueurs(p) === 1, 'filtre par région');
await p.selectOption('#carte-region', ''); await p.selectOption('#carte-localite', 'Abidjan'); await p.waitForTimeout(250); verif(await marqueurs(p) === 1, 'filtre par localité'); await p.selectOption('#carte-localite', ''); await p.waitForTimeout(250);
await p.click('[data-act=carte-vue][data-v=liste]'); await p.waitForTimeout(250); verif(/Ferme Abidjan/.test(await p.locator('#carte-zone').innerText()) && await p.locator('.cm').count() === 0, 'vue liste équivalente');
await p.click('[data-act=carte-vue][data-v=carte]'); await p.waitForTimeout(500);
const z0 = (await p.evaluate(() => document.querySelectorAll('.cm-tu').length));
await p.click('[data-act=carte-fond][data-f=relief]'); await p.waitForTimeout(500); verif(await p.locator('.cm-attr').innerText().then((x) => /OpenTopoMap/.test(x)), 'fond relief : attribution mise à jour');
await p.click('[data-act=carte-fond][data-f=standard]'); await p.waitForTimeout(300);
const avant = await p.locator('.cm-m').first().evaluate((e) => e.style.transform);
await p.click('.cm-ctrl button[aria-label="Zoom avant"]'); await p.waitForTimeout(300);
verif(await p.locator('.cm-m').first().evaluate((e) => e.style.transform) !== avant, 'zoom avant : les marqueurs se repositionnent');
const boite = await p.locator('.cm-page').boundingBox();
await p.mouse.move(boite.x + 200, boite.y + 200); await p.mouse.down(); await p.mouse.move(boite.x + 80, boite.y + 150, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(200);
verif(await p.locator('.cm-m').first().evaluate((e) => e.style.transform) !== avant, 'glisser : la carte se déplace');
await p.locator('.cm-page').focus(); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('-'); await p.waitForTimeout(200); verif(await marqueurs(p) >= 1, 'clavier : flèches et moins');
await p.click('.cm-ctrl button[aria-label^="Revoir"]'); await p.waitForTimeout(300); verif(await marqueurs(p) === 4, 'bouton « toute la Côte d\'Ivoire »');
await p.locator('.cm-c').first().click(); await p.waitForTimeout(200); verif(/Statut du compte/.test(await p.locator('#carte-fiche').innerText()) && /Actif/.test(await p.locator('#carte-fiche').innerText()), 'fiche : statut du compte');
await p.click('#carte-fiche a:has-text("Fiche complète")'); await p.waitForTimeout(800); verif(/Réservations/.test(await p.locator('main').innerText()) && /Promoteur/.test(await p.locator('main').innerText()), 'fiche complète');
verif(!(await deborde(p)), 'fiche complète sans débordement');

console.log('4. Saisie d\'une position par le superviseur : GPS et manuelle');
await aller(p, 's-carte', 800); await p.click('[data-act=carte-ajout]'); await p.waitForSelector('#pos-carte');
const options = await p.locator('#pos-client option').allInnerTexts(); verif(options.length > 1, 'liste des clients proposée');
const cl = await p.locator('#pos-client option:has-text("Partenaire démo"), #pos-client option:has-text("Ferme démo")').first().getAttribute('value'); await p.selectOption('#pos-client', cl);
verif(/Ferme démo|Partenaire démo/.test(await p.inputValue('#pos-nom')), 'nom prérempli depuis le compte');
await p.click('#md button[type=submit]'); await p.waitForTimeout(200); verif(/Choisissez une position/.test(await p.locator('#ts').innerText()), 'refus sans position choisie');
await p.click('[data-act=pos-gps]'); await p.waitForTimeout(700); verif(/Position GPS : 6\.90000, -5\.20000/.test(await p.locator('#pos-info').innerText()), 'GPS (autorisé) : position affichée avant enregistrement', await p.locator('#pos-info').innerText());
await p.click('#md button[type=submit]'); await p.waitForTimeout(200); verif(/Confirmez la position/.test(await p.locator('#ts').innerText()), 'refus sans confirmation explicite');
await p.fill('#pos-reg', 'Lacs'); await p.check('#pos-ok'); await p.click('#md button[type=submit]'); await p.waitForTimeout(900);
verif(/Position enregistrée/.test(await p.locator('#ts').innerText()) || await marqueurs(p) === 5, 'enregistrement après confirmation');
await aller(p, 's-carte', 900); verif(/5 site\(s\) affiché\(s\) sur 5/.test(await p.locator('#carte-note').innerText()), 'le nouveau client apparaît sur la carte (5 sites)', await p.locator('#carte-note').innerText());
await p.click('[data-act=carte-ajout]'); await p.waitForSelector('#pos-carte'); await p.selectOption('#pos-client', cl);
await p.click('[data-act=pos-centre]'); await p.waitForTimeout(150); verif(/placée à la main/.test(await p.locator('#pos-info').innerText()), 'placement manuel au viseur');
await p.click('#md [data-act=fermer]'); await p.waitForTimeout(200);
await p.context().close();

console.log('5. GPS refusé ou indisponible : solution manuelle');
p = await page({ geo: false }); await connecter(p, ...SUP); await aller(p, 's-carte', 800); await p.click('[data-act=carte-ajout]'); await p.waitForSelector('#pos-carte');
await p.click('[data-act=pos-gps]'); await p.waitForTimeout(1200); verif(/refusée|indisponible|placer le viseur|Placez le viseur/i.test(await p.locator('#pos-info').innerText()), 'message clair et alternative manuelle', await p.locator('#pos-info').innerText());
await p.click('[data-act=pos-centre]'); await p.waitForTimeout(150); verif(/placée à la main/.test(await p.locator('#pos-info').innerText()), 'le placement manuel reste possible');
await p.context().close();

console.log('6. Partenaire : sa propre position');
p = await page(); await connecter(p, 'partenaire@demo.local', 'Partenaire-Demo-1'); await aller(p, 'p-profil', 500);
verif(/Position de mon établissement/.test(await p.locator('main').innerText()), 'accès depuis le profil');
await aller(p, 'p-site'); verif(/Position enregistrée/.test(await p.locator('main').innerText()) && /Aucun suivi/.test(await p.locator('main').innerText()), 'position saisie par le superviseur visible par le client, avec le texte de confidentialité');
p.once('dialog', (d) => d.accept()); await p.click('[data-act=site-retirer]'); await p.waitForTimeout(700); verif(/Aucune position enregistrée/.test(await p.locator('main').innerText()), 'retrait de sa position : état vide');
await p.click('[data-act=site-edit]'); await p.waitForSelector('#pos-carte'); verif(await p.locator('#pos-client').count() === 0, 'pas de choix de client : seulement SA position');
await p.click('[data-act=pos-gps]'); await p.waitForTimeout(700); await p.check('#pos-ok'); await p.click('#md button[type=submit]'); await p.waitForTimeout(900);
await aller(p, 'p-site'); verif(/Coordonnées/.test(await p.locator('main').innerText()) && /GPS du téléphone/.test(await p.locator('main').innerText()), 'position enregistrée par le partenaire lui-même (GPS)');
await aller(p, 's-carte'); verif(/Accès non autorisé|Connexion requise/.test(await p.locator('main').innerText()), 'le partenaire n\'accède pas à la carte des superviseurs');
await p.context().close();

console.log('7. Technicien : aucune carte, aucune coordonnée');
p = await page(); await connecter(p, 'technicien@demo.local', 'Technicien-Demo-1'); await aller(p, 's-carte');
verif(/Accès non autorisé/.test(await p.locator('main').innerText()) && !/Ferme/.test(await p.locator('main').innerText()), 'espace carte refusé au technicien, sans fuite');
await aller(p, 'technicien'); verif(!/latitude|longitude|-?\d\.\d{4,}/i.test(await p.locator('main').innerText()), 'aucune coordonnée dans l\'espace technicien');
await p.context().close();

console.log('8. Largeurs d\'écran, thème sombre, réseau coupé');
for (const l of [320, 360, 768, 1280]) { p = await page({ largeur: l }); await connecter(p, ...SUP); for (const h of ['superviseur', 's-carte', 's-plus']) { await aller(p, h, 900); verif(!(await deborde(p)), `${h} : aucun débordement à ${l} px`); } await p.context().close(); }
p = await page({ schema: 'dark' }); await connecter(p, ...SUP); await aller(p, 'superviseur', 1200); verif(await p.locator('.cm-t').evaluate((e) => getComputedStyle(e).filter !== 'none'), 'thème sombre : fond de carte adapté'); await p.screenshot({ path: '/home/claude/captures/test-bord-sombre.png' }); await p.context().close();
p = await page({ tuiles: 'non' }); await connecter(p, ...SUP); await aller(p, 's-carte', 2500);
verif(/Fond de carte indisponible/.test(await p.locator('.cm-etat').innerText()) && await marqueurs(p) === 4, 'fond indisponible : message clair, positions toujours affichées'); await p.screenshot({ path: '/home/claude/captures/test-carte-horsligne.png' }); await p.context().close();

verif(erreurs.length === 0, 'aucune erreur console ni violation de la politique de sécurité du contenu', JSON.stringify(erreurs.slice(0, 5)));
await nav.close(); await S.fermer();
console.log(`\nTests interface carte : ${ok} réussis, ${ko} échec(s).`);
process.exit(ko ? 1 : 0);
