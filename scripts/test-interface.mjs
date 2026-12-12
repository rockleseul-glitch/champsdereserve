// Tests d'interface : un vrai navigateur (Chromium) pilote les écrans, qui parlent au vrai Worker (src/index.js)
// et à une base SQLite en mémoire. Rien n'est simulé côté interface.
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

// ================= PUBLIC : catalogue, fiche, réservation, suivi =================
const v = await nouvellePage();
await aller(v, 'catalogue');
let t = await texte(v);
verif(/Alevins Clarias/.test(t) && /Alevins Tilapia/.test(t) && /Poissons marchands Clarias/.test(t), 'catalogue : les 3 annonces viennent de l\'API');
verif(/Production disponible/.test(t) && /Réservations ouvertes/.test(t), 'catalogue : badges d\'état');
verif(/150 FCFA/.test(t) && /2[\s\u00a0\u202f]000 FCFA/.test(t), 'catalogue : prix issus des données');
verif(!(await debordement(v)), 'catalogue : pas de défilement horizontal sur téléphone');
await v.click('button.ch:has-text("Poissons marchands")');
t = await texte(v); verif(/Poissons marchands Clarias/.test(t) && !/Alevins Tilapia/.test(t), 'catalogue : filtre par catégorie');

await aller(v, 'annonce-1');
t = await texte(v);
verif(/Annoncé\s*5[\s\u00a0\u202f]000/.test(t) && /Réservé\s*3[\s\u00a0\u202f]000/.test(t) && /Réservable\s*2[\s\u00a0\u202f]000/.test(t), 'fiche : 5 000 annoncés, 3 000 réservés, 2 000 réservables (scénario du cahier)', t.slice(0, 400));
verif(/Retrait à la ferme Fleurichamps/.test(t) && /prévisionnelle/.test(t), 'fiche : retrait et disponibilité prévisionnelle');
// validations du formulaire
await v.click('button:has-text("Continuer")'); t = await texte(v);
verif(/Indiquez votre nom/.test(t), 'formulaire : nom obligatoire');
await v.fill('#f_n', 'Awa Koné'); await v.fill('#f_t', '1234'); await v.fill('#f_q', '10'); await v.click('button:has-text("Continuer")'); t = await texte(v);
verif(/numéro de téléphone valide/.test(t), 'formulaire : téléphone invalide refusé');
await v.fill('#f_t', '07 08 09 10 11'); await v.fill('#f_q', '2001'); await v.click('button:has-text("Continuer")'); t = await texte(v);
verif(/supérieure au stock réservable \(2[\s\u00a0\u202f]000\)/.test(t), 'formulaire : quantité au-delà du stock refusée', t.slice(0, 300));
await v.fill('#f_q', '250'); await v.fill('#f_l', 'Abidjan'); await v.click('button:has-text("Continuer")'); t = await texte(v);
verif(/Récapitulatif/.test(t) && /250 unités/.test(t) && /Aucun paiement/.test(t), 'récapitulatif avant validation');
await v.click('button:has-text("Envoyer ma demande")'); await v.waitForSelector('text=Demande reçue');
const ref = (await v.locator('dd .code').nth(0).innerText()).trim(), code = (await v.locator('dd .code').nth(1).innerText()).trim();
verif(/^R-[A-Z0-9]{6}$/.test(ref) && /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code), 'confirmation : référence unique et code de suivi', ref + ' ' + code);
const enBase = await S.db.prepare('SELECT r.quantite, r.statut, c.telephone, c.nom FROM reservations r JOIN reservation_contacts c ON c.reservation_id = r.id WHERE r.reference = ?').bind(ref).first();
verif(enBase && enBase.quantite === 250 && enBase.statut === 'en_attente' && enBase.telephone === '+2250708091011' && enBase.nom === 'Awa Koné', 'la réservation est réellement enregistrée en base (téléphone en +225)', JSON.stringify(enBase));
verif(await v.evaluate(() => !localStorage.length && !sessionStorage.length), 'le code de suivi n\'est stocké nulle part dans le navigateur');
await v.click('a:has-text("Suivre ma réservation")'); await v.waitForSelector('#sr');
verif((await v.inputValue('#sr')) === ref && (await v.inputValue('#sk')) === code, 'suivi : référence et code préremplis après la réservation');
await v.click('button:has-text("Consulter ma réservation")'); await v.waitForSelector('text=En attente de validation');
t = await texte(v); verif(/250 unités/.test(t) && /En attente/.test(t) && !/Awa|0708|Abidjan/.test(t), 'suivi : statut et quantité, aucune coordonnée affichée', t.slice(0, 400));
await aller(v, 'annonce-1'); t = await texte(v); verif(/Réservé\s*3[\s\u00a0\u202f]250/.test(t) && /Réservable\s*1[\s\u00a0\u202f]750/.test(t), 'stock mis à jour pour tous les visiteurs (1 750 réservables)');
// mauvais code et blocage
await aller(v, 'suivi'); await v.fill('#sr', ref); await v.fill('#sk', 'AAAA-BBBB'); await v.click('button:has-text("Consulter")'); await v.waitForSelector('.er');
verif(/incorrect/.test(await texte(v)), 'suivi : mauvais code refusé');
await aller(v, 'infos'); t = await texte(v); verif(/Aucun acompte/.test(t) && /07 07 07 07 00|\+2250707070700/.test(t), 'infos : conditions et contact officiel (réglage)');
await aller(v, 'accueil'); verif(/Dans \d+ jours/.test(await texte(v)) || /Prochaine disponibilité/.test(await texte(v)), 'accueil : disponibilités calculées à partir de la date du jour');

// ================= Sécurité des espaces =================
await aller(v, 'superviseur'); verif(/Connexion requise/.test(await texte(v)), 'visiteur : #superviseur demande une connexion');
const donnees = await v.evaluate(async () => (await fetch('/api/superviseur/reservations')).status);
verif(donnees === 401, 'visiteur : l\'API superviseur refuse (401)');

// ================= PARTENAIRE =================
const pa = await nouvellePage();
await connecter(pa, 'partenaire@demo.local', 'Partenaire-Demo-1', '/#partenaire');
t = await texte(pa); verif(/Bienvenue, Partenaire démo/.test(t) && /Prochaines disponibilités/.test(t), 'partenaire : tableau de bord');
await aller(pa, 'p-annonce-2');
verif((await pa.inputValue('#f_n')) === 'Partenaire démo' && (await pa.inputValue('#f_t')) === '+2250707070707' && (await pa.inputValue('#f_f')) === 'Ferme démo', 'partenaire : formulaire prérempli depuis le profil');
await pa.fill('#f_q', '100'); await pa.click('button:has-text("Continuer")'); await pa.click('button:has-text("Envoyer ma demande")'); await pa.waitForSelector('text=Demande reçue');
const refP = (await pa.locator('dd .code').nth(0).innerText()).trim();
await pa.click('a:has-text("Voir ma réservation")'); await pa.waitForSelector('text=Annuler ma demande');
t = await texte(pa); verif(t.includes(refP) && /100 unités/.test(t) && /Alevins Tilapia/.test(t), 'partenaire : détail de sa réservation');
await aller(pa, 'p-reservations'); verif((await texte(pa)).includes(refP), 'partenaire : « Mes réservations » liste la demande');
await aller(pa, 'p-resa-' + ref); verif(/introuvable/i.test(await texte(pa)), 'partenaire : ne voit pas la réservation d\'un autre client');
await aller(pa, 'superviseur'); verif(/Accès non autorisé/.test(await texte(pa)), 'partenaire : #superviseur → accès non autorisé');
verif((await pa.evaluate(async () => (await fetch('/api/superviseur/reservations')).status)) === 403 && (await pa.evaluate(async () => (await fetch('/api/technicien/reservations')).status)) === 403, 'partenaire : API interne refusée (403)');
await aller(pa, 'p-profil'); await pa.fill('#pl', 'Yamoussoukro'); await pa.click('button:has-text("Enregistrer")'); await pa.waitForSelector('text=Profil enregistré');
await pa.fill('#pt', '12'); await pa.click('button:has-text("Enregistrer")'); await pa.waitForSelector('text=Numéro de téléphone invalide');
verif(true, 'partenaire : profil enregistré, téléphone invalide refusé');
pa.on('dialog', (d) => d.accept()); // phase 6.1 : quitter le profil avec une saisie refusée demande d'abord une confirmation, puis l'annulation de la demande en demande une autre
await aller(pa, 'p-resa-' + refP); await pa.click('button:has-text("Annuler ma demande")'); await pa.waitForSelector('text=Demande annulée');
await aller(pa, 'p-historique'); verif((await texte(pa)).includes(refP), 'partenaire : demande annulée visible dans l\'historique');
verif((await S.db.prepare("SELECT qte_bloquee b FROM annonces WHERE id = 2").first()).b === 0, 'partenaire : l\'annulation libère la quantité côté serveur');

// ================= TECHNICIEN =================
const te = await nouvellePage();
await connecter(te, 'technicien@demo.local', 'Technicien-Demo-1', '/#technicien');
t = await texte(te);
verif(/LOT-A-CLARIAS/.test(t) && /Estimée\s*5[\s\u00a0\u202f]600/.test(t) && /Marge\s*600/.test(t) && /Annonçable\s*5[\s\u00a0\u202f]000/.test(t), 'technicien : estimée, marge et quantité annonçable par lot', t.slice(0, 500));
// nouveau lot + prévision + proposition
await te.click('button:has-text("Nouveau lot")'); await te.fill('#tl_r', 'LOT-UI-1'); await te.click('button:has-text("Créer le lot")'); await te.waitForSelector('text=LOT-UI-1');
await te.locator('.cd:has-text("LOT-UI-1") button:has-text("Actualiser la prévision")').click();
await te.fill('#tp_e', '1100'); await te.fill('#tp_m', '100'); await te.fill('#tp_d', '2027-06-15');
verif(/Quantité annonçable : 1[\s\u00a0\u202f]000/.test(await te.locator('#tp_c').innerText()), 'technicien : aperçu en direct estimée − marge');
await te.click('button:has-text("Enregistrer")'); await te.waitForSelector('text=Reste à proposer');
await te.locator('.cd:has-text("LOT-UI-1") button:has-text("Proposer une annonce")').click();
await te.fill('#tq_t', 'Alevins UI'); await te.fill('#tq_q', '1500'); await te.click('button:has-text("Envoyer la proposition")'); await te.waitForSelector('text=Toast', { timeout: 500 }).catch(() => {});
await te.waitForTimeout(400); verif(await te.locator('#md .mc').count() === 1, 'technicien : proposition au-delà du reste refusée, fenêtre conservée');
await te.fill('#tq_q', '1000'); await te.click('button:has-text("Envoyer la proposition")'); await te.waitForSelector('td:has-text("Alevins UI")');
verif(/Proposée/.test(await texte(te)), 'technicien : proposition créée (statut proposée)');
await aller(te, 't-reservations'); t = await texte(te);
verif(/R-[A-Z0-9]{6}/.test(t) && !/Client [ABC]|Awa|Koné|0501|0708|Abidjan|\+225/.test(t), 'technicien : réservations anonymisées, aucune coordonnée à l\'écran', t.slice(0, 300));
const brut = await te.evaluate(async () => JSON.stringify([await (await fetch('/api/technicien/reservations')).json(), await (await fetch('/api/technicien/annonces')).json()]));
verif(!/Client [ABC]|Awa|Koné|0501|0708|telephone|localite/i.test(brut), 'technicien : aucune coordonnée dans les réponses réseau');
await aller(te, 's-reservations'); verif(/Accès non autorisé/.test(await texte(te)), 'technicien : #s-reservations → accès non autorisé');
verif((await te.evaluate(async () => (await fetch('/api/superviseur/reservations')).status)) === 403, 'technicien : API superviseur refusée');
verif((await te.evaluate(async () => (await fetch('/api/superviseur/annonces/1/statut', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'publier' }) })).status)) === 403, 'technicien : ne peut pas publier');

// ================= SUPERVISEUR =================
const su = await nouvellePage(1100); su.on('dialog', (d) => d.accept()); // phase 6.1 : fermer une fenêtre dont la saisie n'est pas enregistrée demande une confirmation (testée dans test-interface-phase61.mjs)
await connecter(su, 'superviseur@demo.local', 'Superviseur-Demo-1', '/#superviseur');
t = await texte(su); verif(/Tableau de bord/.test(t) && /Productions actives/.test(t) && /À valider/.test(t), 'superviseur : tableau de bord');
verif(/Total unités/.test(t) && /Total kg/.test(t), 'superviseur : totaux séparés par unité');
await aller(su, 's-reservations');
t = await texte(su); verif(/Client A/.test(t) && t.includes('+2250501020301'), 'superviseur : coordonnées complètes (téléphone +225)', t.slice(0, 300));
await su.click(`a:has-text("${ref}")`); await su.waitForSelector('text=Confirmer');
verif(/Awa Koné/.test(await texte(su)) && /\+2250708091011/.test(await texte(su)), 'superviseur : fiche détaillée avec coordonnées');
await su.click('button:has-text("Confirmer")'); await su.click('#md button:has-text("Valider")'); await su.waitForSelector('text=Marquer comme livrée');
verif((await S.db.prepare('SELECT statut FROM reservations WHERE reference = ?').bind(ref).first()).statut === 'confirmee', 'superviseur : la confirmation est exécutée côté serveur');
await su.click('button:has-text("Corriger la quantité")'); await su.fill('#ra_q', '9999'); await su.fill('#ra_m', 'Test'); await su.click('#md button:has-text("Valider")');
await su.waitForTimeout(400); verif(await su.locator('#ts .t').count() === 1 && /Stock insuffisant/.test(await su.locator('#ts .t').innerText()), 'superviseur : correction au-delà du stock refusée avec message clair');
await su.click('#md button:has-text("Annuler")'); await su.click('button:has-text("Annuler")'); await su.fill('#ra_m', 'Demande du client'); await su.click('#md button:has-text("Valider")'); await su.waitForSelector('text=Demande du client');
verif(/Annulée/.test(await texte(su)), 'superviseur : annulation avec motif, tracée dans l\'historique');
verif((await S.db.prepare('SELECT qte_confirmee c, qte_bloquee b FROM annonces WHERE id = 1').first()).c === 2000, 'superviseur : l\'annulation restitue la quantité');
// publication de la proposition du technicien
await aller(su, 's-annonces'); await su.locator('tr:has-text("Alevins UI") button:has-text("Valider et publier")').click(); await su.waitForSelector('tr:has-text("Alevins UI") :text("Publiée")');
await su.locator('tr:has-text("Alevins UI") button:has-text("Modifier")').click(); await su.fill('#ae_p', '175'); await su.fill('#ae_c', 'Retrait au bassin'); await su.click('#md button:has-text("Enregistrer")'); await su.waitForSelector('text=Annonce enregistrée');
verif(await su.locator('#ae_f').count() === 0, 'superviseur : plus de champ d\'adresse de photo à saisir à la main');
// ---- Téléversement de photos (R2 simulé côté serveur, réduction réelle dans le navigateur)
const annUI = (await S.db.prepare("SELECT id FROM annonces WHERE titre = 'Alevins UI'").first()).id;
const fixt = (n) => new URL('./fixtures/' + n, import.meta.url).pathname;
await su.locator('tr:has-text("Alevins UI") button:has-text("Modifier")').click();
verif(/Aucune photo/.test(await su.locator('#ae_ph').innerText()), 'photos : annonce sans photo → message, annonce reste publiable');
await su.setInputFiles('#ph_f', [fixt('grande.jpg'), fixt('photo.png')]);
await su.waitForSelector('#ae_ph .pg img');
verif(await su.locator('#ae_ph .pg figure').count() === 2 && /Téléverser 2 photo/.test(await su.locator('#ae_ph').innerText()), 'photos : aperçu de 2 fichiers avant publication');
await su.click('#ae_ph button:has-text("Téléverser")'); await su.waitForSelector('#ae_ph :text("2 photo(s) téléversée(s)")', { timeout: 20000 });
const lignes = (await S.db.prepare('SELECT id, largeur, hauteur, octets, type_mime, principale FROM annonce_photos WHERE annonce_id = ? ORDER BY id').bind(annUI).all()).results;
verif(lignes.length === 2 && lignes[0].principale === 1 && lignes[1].principale === 0, 'photos : 2 photos enregistrées, la première est principale', JSON.stringify(lignes));
verif(lignes[0].largeur === 1600 && lignes[0].hauteur === 1067 && lignes[0].octets < 47671 + 20000, 'photos : image de 3000×2000 réduite à 1600 px dans le navigateur avant envoi', JSON.stringify(lignes[0]));
verif(lignes.every((l) => ['image/webp', 'image/jpeg'].includes(l.type_mime)) && [...S.r2.objets.keys()].filter((k) => k.startsWith('annonces/' + annUI + '/')).length === 4, 'photos : 4 objets R2 (grand + mini ×2), format réencodé WebP/JPEG');
await su.click('#ae_ph figure:nth-child(2) button:has-text("Définir principale")'); await su.waitForSelector('#ae_ph :text("Photo principale mise à jour")');
verif((await S.db.prepare('SELECT principale p FROM annonce_photos WHERE id = ?').bind(lignes[1].id).first()).p === 1, 'photos : changement de photo principale depuis l\'interface');
await su.setInputFiles('#ph_r', fixt('photo.png')); // le dernier « Remplacer » cliqué cible la photo choisie
await su.click('#ae_ph figure:nth-child(1) button:has-text("Remplacer")').catch(() => {});
await su.evaluate(() => { document.querySelector('#ph_r').dataset.id = document.querySelector('#ae_ph figure button[data-act="ph-remplacer"]').dataset.id; });
await su.setInputFiles('#ph_r', fixt('photo.webp')); await su.waitForSelector('#ae_ph :text("Photo remplacée")', { timeout: 20000 });
verif((await S.db.prepare('SELECT COUNT(*) n FROM annonce_photos WHERE annonce_id = ?').bind(annUI).first()).n === 2 && [...S.r2.objets.keys()].filter((k) => k.startsWith('annonces/' + annUI + '/')).length === 4, 'photos : remplacement (2 photos, anciens objets R2 supprimés)');
await su.setInputFiles('#ph_f', [fixt('photo.jpg')]); await su.waitForSelector('#ae_ph button:has-text("Téléverser 1")'); await su.click('#ae_ph figure button:has-text("Retirer")');
verif(await su.locator('#ae_ph button:has-text("Téléverser")').count() === 0, 'photos : fichier retiré avant envoi, rien n\'est téléversé');
await su.click('#md button:has-text("Annuler")');
// ---- Affichage public sur téléphone : carte, fiche, galerie, aucune erreur
const mp = await nouvellePage(390);
await aller(mp, 'catalogue');
const imgCarte = mp.locator('article:has-text("Alevins UI") .ph img');
verif(await imgCarte.count() === 1 && /\/api\/photos\/\d+\/mini$/.test(await imgCarte.getAttribute('src')), 'catalogue : la carte affiche la miniature de la photo principale');
await mp.waitForFunction(() => { const i = document.querySelector('article .ph img'); return i && i.complete && i.naturalWidth > 0; });
verif(!(await debordement(mp)), 'catalogue avec photos (téléphone) : pas de défilement horizontal');
await aller(mp, 'annonce-' + annUI);
verif(await mp.locator('.ph.gd img').count() === 1 && await mp.locator('.mn button').count() === 2, 'fiche produit : image principale + 2 vignettes');
verif(!(await debordement(mp)), 'fiche produit avec galerie (téléphone) : pas de défilement horizontal');
await mp.click('.ph.gd'); await mp.waitForSelector('#md .lb img');
const srcGrand = await mp.locator('#md .lb img').getAttribute('src');
verif(/\/grand$/.test(srcGrand), 'galerie : la visionneuse charge la version grand format');
await mp.waitForFunction(() => { const i = document.querySelector('#md .lb img'); return i && i.complete && i.naturalWidth > 0; });
await mp.click('#md button[data-act="gal-suiv"]'); verif(/2 \/ 2/.test(await mp.locator('#md .lb').innerText()), 'galerie : navigation photo suivante');
verif(!(await debordement(mp)), 'visionneuse ouverte (téléphone) : pas de défilement horizontal');
await mp.click('#md button:has-text("Fermer")'); verif(await mp.locator('#md .lb').count() === 0, 'galerie : fermeture');
// suppression depuis l'interface (confirmation navigateur : acceptée par le gestionnaire permanent de cette page)
await su.locator('tr:has-text("Alevins UI") button:has-text("Modifier")').click(); await su.click('#ae_ph figure:nth-child(1) button:has-text("Supprimer")'); await su.waitForSelector('#ae_ph :text("Photo supprimée")');
verif((await S.db.prepare('SELECT COUNT(*) n FROM annonce_photos WHERE annonce_id = ?').bind(annUI).first()).n === 1 && [...S.r2.objets.keys()].filter((k) => k.startsWith('annonces/' + annUI + '/')).length === 2, 'photos : suppression (1 photo, objets R2 effacés)');
await su.click('#md button:has-text("Annuler")');
// annonce sans photo : fonctionne
await aller(mp, 'catalogue'); verif(await mp.locator('article:has-text("Alevins Clarias") .ph small').count() === 1, 'catalogue : annonce sans photo → emplacement « à fournir » conservé');
// notifications internes
await aller(su, 'superviseur'); verif(/Notifications/.test(await texte(su)), 'superviseur : accès aux notifications depuis le tableau de bord');
await aller(su, 's-notifications'); t = await texte(su); verif(/Nouvelle demande/.test(t) && /SMS, WhatsApp ou e-mail n'est pas activé/.test(t), 'notifications : liste lisible + mention honnête sur l\'envoi externe');
const apiPub = await su.evaluate(async () => (await (await fetch('/api/annonces')).json()).find((a) => a.titre === 'Alevins UI'));
verif(apiPub && apiPub.prix === 175 && apiPub.conditions_retrait === 'Retrait au bassin', 'superviseur : la fiche modifiée est visible publiquement');
// annonce du même lot ne peut pas dépasser : déjà couvert par l'API ; l'interface affiche le message
await aller(su, 's-partenaires'); t = await texte(su); verif(/Partenaire démo/.test(t) && /Gestion des utilisateurs/.test(t), 'superviseur : comptes partenaires et accès à la gestion des utilisateurs');
await aller(su, 's-utilisateurs'); t = await texte(su); verif(/Technicien démo/.test(t) && /Ajouter un technicien/.test(t) && /Ajouter un superviseur/.test(t), 'superviseur principal : techniciens, superviseurs et boutons d\'ajout');
await aller(su, 's-partenaires');
await su.click('button:has-text("Nouveau compte")'); await su.fill('#cn_n', 'Partenaire Deux'); await su.fill('#cn_i', 'part2@demo.local'); await su.fill('#cn_m', 'court'); await su.click('#md button:has-text("Créer le compte")');
await su.waitForTimeout(300); verif(await su.locator('#md .mc').count() === 1, 'comptes : mot de passe trop court refusé (champ requis côté navigateur ou serveur)');
await su.fill('#cn_m', 'MotDePasse-Long-1'); await su.click('#md button:has-text("Créer le compte")'); await su.waitForSelector('td:has-text("Partenaire Deux")');
await aller(su, 's-historique'); t = await texte(su); verif(/reservation_confirmer/.test(t) && /reservation_annuler/.test(t) && /annonce_publier/.test(t) && /creation_compte/.test(t), 'journal : opérations sensibles enregistrées');
await aller(su, 's-parametres'); await su.fill('#pa_t', 'abc'); await su.click('button:has-text("Enregistrer")'); await su.waitForSelector('text=Numéro de contact invalide');
verif(true, 'réglages : numéro invalide refusé');
verif(!(await debordement(su)), 'superviseur (ordinateur) : pas de défilement horizontal');
const sm = await nouvellePage(390); await connecter(sm, 'superviseur@demo.local', 'Superviseur-Demo-1', '/#superviseur');
for (const h of ['superviseur', 's-reservations', 's-annonces', 's-partenaires', 's-utilisateurs', 's-historique', 's-parametres']) { await aller(sm, h); verif(!(await debordement(sm)), 'superviseur (téléphone) : pas de défilement horizontal sur #' + h); }
// déconnexion
await sm.click('button:has-text("Se déconnecter")'); await sm.waitForTimeout(400);
verif((await sm.evaluate(async () => (await fetch('/api/moi')).status)) === 401, 'déconnexion : session coupée côté serveur');

// ================= Pannes réseau =================
const ho = await nouvellePage(); await aller(ho, 'accueil');
await ho.route('**/api/annonces', (r) => r.abort()); await aller(ho, 'catalogue');
verif(/Connexion impossible/.test(await texte(ho)) && (await ho.locator('button:has-text("Réessayer")').count()) === 1, 'réseau coupé : message clair et bouton Réessayer');
await ho.unroute('**/api/annonces'); await ho.route('**/api/annonces', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<html>oups</html>' }));
await ho.click('button:has-text("Réessayer")'); await ho.waitForTimeout(300); verif(/Réponse invalide/.test(await texte(ho)), 'réponse invalide : message clair');
await ho.unroute('**/api/annonces'); await ho.click('button:has-text("Réessayer")'); await ho.waitForSelector('text=Productions annoncées');
verif(true, 'reprise après panne');

// ================= Politique de sécurité du contenu =================
verif(erreurs.length === 0, 'aucune erreur console ni violation de la politique de sécurité du contenu', JSON.stringify(erreurs.slice(0, 5)));

await nav.close(); await S.fermer();
console.log(`\nTests interface : ${ok} réussis, ${ko} échec(s).`);
process.exit(ko ? 1 : 0);
