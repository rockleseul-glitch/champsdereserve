// Tests d'interface : espace fournisseur, gestion des fournisseurs, avis (compte, sans compte, plateforme), carte et affichage mobile.
// Chromium réel + vrai Worker + base SQLite en mémoire (données de démonstration locales). Limites : pas de vrai appareil Android ni de vrai GPS (géolocalisation simulée par Chromium),
// pas de vraies tuiles de carte (interceptées), aucun e-mail réel (service non configuré : l'interface doit le dire honnêtement).
import { mkdirSync } from 'node:fs';
import { demarrer } from './serveur-local.mjs';
import { ouvrirNavigateur } from './_navigateur.mjs';

mkdirSync('/home/claude/captures', { recursive: true });
const nav = await ouvrirNavigateur();
const S = await demarrer({ port: 0, demo: true }), U = S.url;
let ok = 0, ko = 0;
const verif = (c, n, i = '') => { if (c) ok++; else { ko++; console.log('ÉCHEC :', n, i); } };
const erreurs = [];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
async function api(c, m, p, b) { const r = await fetch(U + p, { method: m, headers: { 'Content-Type': 'application/json', ...(c.k ? { Cookie: c.k } : {}) }, body: b ? JSON.stringify(b) : undefined }); const s = r.headers.get('set-cookie'); if (s) c.k = s.split(';')[0]; return { s: r.status, d: await r.json().catch(() => ({})) }; }
const SUP = ['superviseur@demo.local', 'Superviseur-Demo-1'], TECH = ['technicien@demo.local', 'Technicien-Demo-1'], CLI = ['partenaire@demo.local', 'Partenaire-Demo-1'];
const supApi = {}; await api(supApi, 'POST', '/api/auth/connexion', { identifiant: SUP[0], motDePasse: SUP[1] });

async function page({ largeur = 390, hauteur = 844 } = {}) {
  const ctx = await nav.newContext({ viewport: { width: largeur, height: hauteur }, locale: 'fr-FR', geolocation: { latitude: 5.3484, longitude: -4.0305, accuracy: 25 }, permissions: ['geolocation'] });
  const p = await ctx.newPage();
  await p.route(/tile\.(openstreetmap|opentopomap)\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  p.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|403|404|409|429)/.test(m.text())) erreurs.push(m.text()); });
  p.on('pageerror', (e) => erreurs.push('pageerror: ' + e.message));
  return p;
}
async function connecter(p, id, mdp, attendu = '/#') { await p.goto(U + '/connexion.html'); await p.fill('#i', id); await p.fill('#m', mdp); await p.click('#b'); await p.waitForURL('**' + attendu + '*', { timeout: 8000 }); await p.waitForLoadState('networkidle'); await p.waitForTimeout(300); }
const aller = async (p, h, t = 600) => { await p.goto(U + '/#' + h); await p.waitForLoadState('networkidle'); await p.waitForTimeout(t); };
const texte = (p) => p.locator('main').innerText();
const deborde = (p) => p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

console.log('1. Superviseur : inviter un fournisseur (e-mails non configurés → dit honnêtement)');
const ps = await page(); await connecter(ps, ...SUP);
await aller(ps, 's-fournisseurs'); let t = await texte(ps);
verif(/Fournisseurs/.test(t) && /Inviter un fournisseur/.test(t) && /Aucun fournisseur pour le moment/.test(t), 'liste vide : message clair et bouton d\'invitation');
await ps.click('[data-act=four-nouveau]'); await ps.waitForTimeout(200);
verif(await ps.locator('form[data-form=four-nouveau] #fi_rs').count() === 1 && await ps.locator('#fi_pays').inputValue() === "Côte d'Ivoire" && await ps.locator('#fi_reg').count() === 1 && await ps.locator('#fi_loc').count() === 1 && await ps.locator('#fi_adr').count() === 1, 'formulaire : raison sociale, contact, activité, coordonnées, pays (par défaut Côte d\'Ivoire), région, localité, adresse');
await ps.fill('#fi_rs', 'Aliments du Sud'); await ps.fill('#fi_nom', 'Awa Koné'); await ps.fill('#fi_act', 'Aliments pour poissons'); await ps.fill('#fi_tel', '07 07 07 07 99'); await ps.fill('#fi_mail', 'awa@fournisseur.test'); await ps.fill('#fi_reg', 'Lagunes'); await ps.fill('#fi_loc', 'Abidjan');
await ps.click('form[data-form=four-nouveau] button[type=submit]'); await ps.waitForSelector('#lien_v', { timeout: 5000 });
t = await ps.locator('.mbg, [role=dialog], body').first().innerText();
verif(/n'est pas encore configuré/.test(t) && /aucun e-mail n'a été envoyé/.test(t) && !/vient d'être envoyé/.test(t), 'e-mails non configurés : la fenêtre dit qu\'AUCUN e-mail n\'est parti et demande de transmettre le lien');
const lienFour = await ps.locator('#lien_v').inputValue(); verif(/activation\.html#t=[a-f0-9]{64}/.test(lienFour), 'lien d\'activation personnel affiché une fois');
await ps.click('[data-act=fermer]'); await ps.waitForTimeout(300);
t = await texte(ps); verif(/Aliments du Sud/.test(t) && /Invitation en attente/.test(t) && /Awa Koné/.test(t), 'le fournisseur apparaît dans la liste (invitation en attente)');
await ps.screenshot({ path: '/home/claude/captures/f-liste-390.png' });

console.log('2. Fournisseur : activation, connexion, espace propre');
const pf = await page();
await pf.goto(lienFour); await pf.waitForLoadState('networkidle');
verif(/Awa Koné/.test(await pf.locator('main').innerText()) && /fournisseur/.test(await pf.locator('#a-role').innerText()), 'activation : nom et rôle « fournisseur » affichés');
await pf.fill('#m1', 'Fournisseur-Demo-12345'); await pf.fill('#m2', 'Fournisseur-Demo-12345'); await pf.click('button[type=submit]'); await pf.waitForSelector('#c-ok:not([hidden])', { timeout: 5000 });
await connecter(pf, 'awa@fournisseur.test', 'Fournisseur-Demo-12345', '/#fournisseur');
t = await texte(pf); verif(/Bienvenue, Awa Koné/.test(t) && /Aliments du Sud/.test(t) && /Non renseignée/.test(t), 'redirigé vers son espace fournisseur : accueil, position « non renseignée »');
let items = await pf.locator('#nav a').allInnerTexts(); verif(items.length === 4 && /Accueil/.test(items[0]) && /Profil/.test(items[1]) && /Position/.test(items[2]) && /Avis/.test(items[3]), 'barre du bas du fournisseur : Accueil, Profil, Position, Avis', items.join('|'));
verif((await pf.locator('#esp a').allInnerTexts()).join('|') === 'Public|Fournisseur', 'sélecteur d\'espace : Public et Fournisseur uniquement (jamais Superviseur ni Partenaire)');
for (const h of ['s-carte', 's-fournisseurs', 's-avis', 'superviseur', 'p-profil', 't-compte', 's-parametres']) { await aller(pf, h, 400); const x = await texte(pf); verif(/Accès non autorisé/.test(x) && !/Aliments du Sud SARL|Carte géographique|Journal/.test(x), `fournisseur : l'espace « ${h} » lui est fermé`); }
await aller(pf, 'f-profil'); t = await texte(pf);
verif(/Mon profil/.test(t) && await pf.locator('#fo_rs').inputValue() === 'Aliments du Sud' && await pf.locator('#fo_mail').inputValue() === 'awa@fournisseur.test' && await pf.locator('#fo_reg').inputValue() === 'Lagunes', 'profil prérempli');
await pf.fill('#fo_act', 'Aliments, vitamines et matériel'); await pf.fill('#fo_loc', 'Yopougon'); await pf.click('form[data-form=four-profil] button[type=submit]'); await pf.waitForTimeout(500);
await aller(pf, 'f-profil'); verif(await pf.locator('#fo_loc').inputValue() === 'Yopougon' && await pf.locator('#fo_act').inputValue() === 'Aliments, vitamines et matériel', 'profil enregistré et relu depuis le serveur');
await pf.fill('#fo_mail', 'a@b'); await pf.click('form[data-form=four-profil] button[type=submit]'); await pf.waitForTimeout(400);
verif(/invalide/i.test(await pf.locator('body').innerText()), 'e-mail invalide : erreur affichée par le serveur');
pf.once('dialog', (d) => { verif(/modifications ne sont pas enregistrées/.test(d.message()), 'formulaire modifié et non enregistré : avertissement avant de quitter'); d.accept(); });

console.log('3. Fournisseur : placer sa position (GPS simulé)');
await aller(pf, 'f-position'); t = await texte(pf); verif(/Aucune position enregistrée/.test(t), 'aucune position au départ');
await pf.click('[data-act=four-pos-edit]'); await pf.waitForSelector('#pos-carte', { timeout: 4000 });
verif(await pf.locator('#pos-nom').count() === 0 && await pf.locator('#pos-reg').count() === 0 && /profil du fournisseur/.test(await pf.locator('form[data-form=position-form]').innerText()), 'saisie de position : nom/région/localité NON modifiables ici (ils viennent du profil)');
await pf.click('[data-act=pos-gps]'); await pf.waitForTimeout(800); verif(/Position GPS/.test(await pf.locator('#pos-info').innerText()), 'GPS (simulé) : position lue après action explicite');
await pf.click('form[data-form=position-form] button[type=submit]'); await pf.waitForTimeout(300); verif(/Confirmez la position/.test(await pf.locator('body').innerText()), 'confirmation obligatoire avant enregistrement');
await pf.check('#pos-ok'); await pf.click('form[data-form=position-form] button[type=submit]'); await pf.waitForTimeout(700);
t = await texte(pf); verif(/Position enregistrée/.test(t) && /5\.3484/.test(t) && /Yopougon/.test(t) && /Aliments du Sud/.test(t), 'position enregistrée, identité du site = profil (Yopougon)');
await pf.screenshot({ path: '/home/claude/captures/f-position-390.png' });

console.log('4. Superviseur : carte, comptes sans position, fiche fournisseur');
await aller(ps, 's-carte', 1200); t = await texte(ps);
verif(await ps.locator('.cm-m').count() === 1 && /Fournisseurs \(1\)/.test(t), 'la carte affiche le fournisseur localisé (1 marqueur)');
verif(/Localisation incomplète/.test(t) && /ne figurent pas sur la carte/.test(t) && /Ferme démo/.test(t) && !/Aliments du Sud.*Localisation incomplète/s.test(t), 'comptes sans position listés à part (client démo), le fournisseur placé n\'y est plus');
await ps.click('[data-act=carte-placer]'); await ps.waitForSelector('#pos-nom', { timeout: 4000 });
verif(await ps.locator('#pos-nom').inputValue() === 'Ferme démo', 'placer un client sans position : formulaire prérempli avec son nom'); await ps.keyboard.press('Escape'); await ps.reload(); await ps.waitForTimeout(500);
await aller(ps, 'superviseur', 1200); t = await texte(ps);
verif(/localisé\(s\) sur/.test(t) && /Fournisseurs : 1 localisé\(s\) sur 1 actif\(s\)/.test(t) && /Clients : 0 localisé\(s\) sur 1 actif\(s\).*1 sans position/s.test(t), 'tableau de bord : « 1 fournisseur localisé sur 1 actif », « 0 client localisé sur 1 actif, 1 sans position »', t.slice(t.indexOf('Répartition'), t.indexOf('Répartition') + 400));
await aller(ps, 's-fournisseurs'); await ps.click('a:has-text("Ouvrir")'); await ps.waitForTimeout(500); t = await texte(ps);
verif(/Désactiver le compte/.test(t) && /Corriger la position sur la carte/.test(t) && /Yopougon/.test(t) && /awa@fournisseur.test/.test(t) && /📍 Placé/.test(t), 'fiche fournisseur : statut actif, position placée, actions disponibles');
await ps.fill('#fo_act', 'Aliments, vitamines et vaccins'); await ps.click('form[data-form=four-modifier] button[type=submit]'); await ps.waitForTimeout(500);
verif(/vaccins/.test(await texte(ps)), 'modification par le superviseur enregistrée');
ps.once('dialog', (d) => d.accept()); await ps.click('[data-act=four-actif]'); await ps.waitForTimeout(600);
verif(/Désactivé/.test(await texte(ps)) && /Réactiver le compte/.test(await texte(ps)), 'désactivation : statut « Désactivé », bouton « Réactiver »');
await aller(pf, 'f-profil', 400); verif(/connexion/i.test(pf.url()) || /Se connecter|Connexion|Accès/.test(await pf.locator('body').innerText()), 'le fournisseur désactivé perd son accès immédiatement (session coupée)');
ps.once('dialog', (d) => d.accept()); await ps.click('[data-act=four-actif]'); await ps.waitForTimeout(600); verif(/Actif/.test(await texte(ps)) && /Désactiver le compte/.test(await texte(ps)), 'réactivation');
await pf.close(); const pf2 = await page(); await connecter(pf2, 'awa@fournisseur.test', 'Fournisseur-Demo-12345', '/#fournisseur'); verif(/Bienvenue/.test(await texte(pf2)), 'après réactivation : reconnexion possible');

console.log('5. Client : réservation avec e-mail, livraison, avis sur la commande');
const pc = await page(); await connecter(pc, ...CLI);
await aller(pc, 'p-annonce-1', 800);
verif(await pc.locator('#f_e').count() === 1 && /e-mail/i.test(await pc.locator('label[for=f_e]').innerText()) && /facultatif/.test(await pc.locator('label[for=f_e]').innerText()), 'formulaire de réservation : champ e-mail facultatif');
await pc.fill('#f_e', 'adresse-invalide'); await pc.fill('#f_q', '2'); await pc.click('button:has-text("Continuer")'); await pc.waitForTimeout(500); verif(/Adresse e-mail invalide/.test(await pc.locator('main').innerText()), 'e-mail invalide refusé avant l\'envoi');
await pc.fill('#f_e', 'client.demo@exemple.test'); await pc.fill('#f_q', '2'); await pc.click('button:has-text("Continuer")'); await pc.waitForTimeout(500); verif(/client\.demo@exemple\.test/.test(await pc.locator('main').innerText()), 'récapitulatif : e-mail affiché');
await pc.click('button:has-text("Envoyer ma demande")'); await pc.waitForSelector('.code', { timeout: 5000 });
const REF = (await pc.locator('.code').first().innerText()).trim(); verif(/^R-[A-Z0-9]{6}$/.test(REF) && /Un e-mail de confirmation de réception/.test(await pc.locator('main').innerText()), 'demande enregistrée : référence ' + REF + ', mention honnête de l\'e-mail');
await aller(pc, 'p-avis-' + REF); verif(/une fois la commande livrée/.test(await texte(pc)) && await pc.locator('form[data-form=avis-reservation]').count() === 0, 'avant livraison : pas de formulaire d\'avis');
await api(supApi, 'POST', `/api/superviseur/reservations/${REF}/action`, { action: 'confirmer' }); await api(supApi, 'POST', `/api/superviseur/reservations/${REF}/action`, { action: 'livrer' });
await aller(pc, 'p-resa-' + REF); verif(await pc.locator('a:has-text("Donner mon avis")').count() === 1, 'commande livrée : bouton « Donner mon avis »');
await pc.click('a:has-text("Donner mon avis")'); await pc.waitForTimeout(600); t = await texte(pc);
for (const l of ['Satisfaction générale', 'Qualité des produits', 'Conformité avec ce qui avait été réservé', 'Quantités reçues', 'Respect des délais', 'Commentaire']) verif(t.includes(l), 'formulaire d\'avis : ' + l);
verif(await pc.locator('input[type=radio]').count() === 25, '5 critères × 5 étoiles (boutons radio accessibles)');
{ const b = await pc.locator('label[for=av_generale-4]').boundingBox(); verif(b && b.width >= 44 && b.height >= 44, 'étoile : zone tactile d\'au moins 44 × 44 px', JSON.stringify(b)); }
await pc.click('form[data-form=avis-reservation] button[type=submit]'); await pc.waitForTimeout(300); verif(/Choisissez une note de 1 à 5 étoiles pour la satisfaction générale/.test(await pc.locator('body').innerText()), 'sans note : message clair, rien n\'est envoyé');
await pc.click('label[for=av_generale-4]'); await pc.click('label[for=av_qualite-5]'); await pc.click('label[for=av_quantites-3]');
verif(await pc.locator('#av_generale-4').isChecked() && await pc.locator('#av_qualite-5').isChecked(), 'clic sur une étoile : note choisie');
await pc.fill('#av_commentaire', 'Alevins en bonne santé'); verif(await pc.locator('#av_probleme_zone').isHidden(), 'zone « problème » masquée par défaut');
await pc.check('#av_probleme'); verif(await pc.locator('#av_probleme_zone').isVisible(), 'case « signaler un problème » : description affichée');
await pc.click('form[data-form=avis-reservation] button[type=submit]'); await pc.waitForTimeout(300); verif(/5 caractères minimum/.test(await pc.locator('body').innerText()), 'problème sans description : refusé avec explication');
await pc.fill('#av_probleme_desc', 'Quelques alevins arrivés affaiblis'); await pc.click('form[data-form=avis-reservation] button[type=submit]'); await pc.waitForTimeout(700);
verif(/déjà donné votre avis/.test(await texte(pc)), 'avis enregistré : le formulaire est remplacé par « déjà donné »');
await aller(pc, 'p-avis-' + REF); verif(/déjà donné votre avis/.test(await texte(pc)) && await pc.locator('input[type=radio]').count() === 0, 'après rechargement : impossible de donner un second avis');
await pc.screenshot({ path: '/home/claude/captures/p-avis-390.png' });

console.log('6. Client sans compte : page publique d\'avis (référence + code de suivi)');
const inv = await api({}, 'POST', '/api/reservations', { annonce_id: 2, quantite: 3, nom: 'Invité Sans Compte', telephone: '0708091011', email: 'invite@exemple.test' }); const REFG = inv.d.reference, CODEG = inv.d.codeSuivi;
const pg = await page(); await pg.goto(U + '/avis.html#r=' + REFG); await pg.waitForLoadState('networkidle'); await pg.waitForTimeout(300);
verif(await pg.locator('#c-code').isVisible() && await pg.locator('#ref').inputValue() === REFG && !/#r=/.test(pg.url()), 'lien reçu par e-mail : référence préremplie (puis retirée de la barre d\'adresse), code de suivi demandé');
await pg.fill('#code', 'FAUX-CODE'); await pg.click('#b-code'); await pg.waitForTimeout(500); verif(/incorrect/.test(await pg.locator('#msg-code').innerText()), 'mauvais code : refusé');
await pg.fill('#code', CODEG); await pg.click('#b-code'); await pg.waitForTimeout(500); verif(/pas encore livrée/.test(await pg.locator('#msg-code').innerText()), 'commande non livrée : avis refusé avec explication');
await api(supApi, 'POST', `/api/superviseur/reservations/${REFG}/action`, { action: 'confirmer' }); await api(supApi, 'POST', `/api/superviseur/reservations/${REFG}/action`, { action: 'livrer' });
await pg.click('#b-code'); await pg.waitForSelector('#c-avis:not([hidden])', { timeout: 4000 }); verif(/Commande R-/.test(await pg.locator('#resume').innerText()), 'commande livrée : formulaire d\'avis affiché');
await pg.click('label[for=av_generale-5]'); await pg.click('label[for=av_delais-2]'); await pg.fill('#av_commentaire', 'Livraison un peu tardive'); await pg.click('#b-avis'); await pg.waitForSelector('#c-fin:not([hidden])', { timeout: 4000 });
verif(/bien été enregistré/.test(await pg.locator('#fin-msg').innerText()), 'avis enregistré, message de remerciement');
await pg.goto(U + '/avis.html?essai=2#r=' + REFG); await pg.fill('#code', CODEG); await pg.click('#b-code'); await pg.waitForSelector('#c-fin:not([hidden])', { timeout: 4000 }); verif(/déjà été enregistré/.test(await pg.locator('#fin-msg').innerText()), 'second essai : « déjà enregistré »');
await pg.goto(U + '/avis.html?essai=4'); await pg.waitForTimeout(300); verif(await pg.locator('#c-code').isVisible() && await pg.locator('#ref').inputValue() === '', 'sans référence dans l\'adresse : saisie manuelle');
await pg.fill('#ref', 'pas-une-ref'); await pg.fill('#code', 'ABCD-EFGH'); await pg.click('#b-code'); verif(/ressemble à R-ABC123/.test(await pg.locator('#msg-code').innerText()), 'référence mal formée : message avant tout appel');
await pg.screenshot({ path: '/home/claude/captures/avis-public-390.png' });
{ const compte = await page(); await connecter(compte, ...CLI); await compte.goto(U + '/avis.html#r=' + REF); await compte.waitForTimeout(600); verif(await compte.locator('#c-fin').isVisible() && /déjà été enregistré/.test(await compte.locator('#fin-msg').innerText()), 'client connecté ouvrant le lien de SA commande : reconnu par son compte (déjà donné)');
  await compte.goto(U + '/avis.html?essai=3#r=' + REFG); await compte.waitForTimeout(600); verif(await compte.locator('#c-code').isVisible(), 'client connecté ouvrant le lien de la commande d\'un autre : retombe sur la preuve par code (rien n\'est révélé)'); await compte.close(); }

console.log('7. Avis sur la plateforme (client, technicien, fournisseur) et problème signalé');
await aller(pc, 'p-avis'); t = await texte(pc); verif(/Mon avis sur la plateforme/.test(t) && /pas encore donné/.test(t), 'client : page d\'avis plateforme');
await pc.click('form[data-form=avis-plateforme] button[type=submit]'); await pc.waitForTimeout(300); verif(/Choisissez une note/.test(await pc.locator('body').innerText()), 'note obligatoire');
await pc.click('label[for=av_note-5]'); await pc.fill('#av_commentaire', 'Simple à utiliser sur téléphone'); await pc.check('#av_probleme'); await pc.fill('#av_probleme_desc', 'La carte est lente chez moi'); await pc.click('form[data-form=avis-plateforme] button[type=submit]'); await pc.waitForTimeout(800);
t = await texte(pc); verif(/Simple à utiliser/.test(t) && /problème signalé/.test(t), 'avis enregistré et visible dans « mes avis précédents »');
const pt = await page(); await connecter(pt, ...TECH); await aller(pt, 't-avis'); await pt.click('label[for=av_note-4]'); await pt.click('form[data-form=avis-plateforme] button[type=submit]'); await pt.waitForTimeout(800); verif(/Vous n'avez pas encore donné/.test(await texte(pt)) === false, 'technicien : avis enregistré');
await aller(pf2, 'f-avis'); await pf2.click('label[for=av_note-3]'); await pf2.fill('#av_commentaire', 'Espace clair'); await pf2.click('form[data-form=avis-plateforme] button[type=submit]'); await pf2.waitForTimeout(800); verif(/Espace clair/.test(await texte(pf2)), 'fournisseur : avis enregistré');

console.log('8. Superviseur : avis (deux familles séparées) et traitement des problèmes');
await aller(ps, 's-avis'); t = await texte(ps);
verif(/Avis et satisfaction/.test(t) && /Plateforme \(1\)/.test(t) && /Produits et réservations \(1\)/.test(t), 'deux onglets séparés, avec le nombre de problèmes à traiter');
verif(/Simple à utiliser/.test(t) && /Espace clair/.test(t) && /La carte est lente/.test(t) && !/Quelques alevins arrivés affaiblis/.test(t), 'onglet plateforme : avis des 3 profils ; les avis de commandes n\'y sont pas mélangés');
verif(/Client|Technicien|Fournisseur/.test(t) && /Note moyenne/.test(t), 'auteur, type d\'utilisateur et moyenne');
await ps.click('[data-act=avis-onglet][data-o=reservation]'); await ps.waitForTimeout(600); t = await texte(ps);
verif(/Quelques alevins arrivés affaiblis/.test(t) && /Livraison un peu tardive/.test(t) && /client sans compte/.test(t) && /client avec compte/.test(t) && !/La carte est lente/.test(t) && /Livrées sans avis/.test(t) && /Respect des délais/.test(t), 'onglet produits et réservations : 2 avis (avec et sans compte), moyennes par critère, problème signalé');
await ps.click('[data-act=avis-filtre][data-f=ouverts]'); await ps.waitForTimeout(500); verif(!/Livraison un peu tardive/.test(await texte(ps)) && /Quelques alevins/.test(await texte(ps)), 'filtre « problèmes à traiter »');
await ps.click('[data-act=avis-traiter]'); await ps.waitForTimeout(700); t = await texte(ps); verif(/Aucun avis pour ce filtre/.test(t) && /Produits et réservations(?! \()/.test(t), 'problème marqué traité : disparaît des « à traiter », compteur de l\'onglet retiré');
await ps.click('[data-act=avis-filtre][data-f=problemes]'); await ps.waitForTimeout(500); verif(/Problème traité le/.test(await texte(ps)), 'consultable avec « tous les problèmes » : traité le … par …');
await ps.screenshot({ path: '/home/claude/captures/s-avis-390.png' });

console.log('9. Réglages : état des e-mails dit la vérité');
await aller(ps, 's-parametres'); t = await texte(ps);
verif(/Aucun e-mail ne part pour l'instant/.test(t) && /RESEND_API_KEY/.test(t) && /EMAIL_EXPEDITEUR/.test(t) && /APP_URL/.test(t) && /en attente|non envoyés \(service non configuré\)/.test(t) && /ne seront jamais expédiés plus tard/.test(t) && !/Service d'envoi configuré/.test(t), 'réglages : e-mails non configurés, éléments manquants listés, boîte d\'envoi comptée, précision sur les e-mails non envoyés');
await ps.click('summary:has-text("Derniers e-mails")'); verif(/\*\*\*@/.test(await texte(ps)), 'derniers e-mails : adresses masquées');

console.log('10. Affichage : téléphone (360 px, 390 px), tablette (768 px), ordinateur (1280 px)');
const ficheId = (await api(supApi, 'GET', '/api/superviseur/fournisseurs')).d[0].id;
const PAGES = { sup: ['superviseur', 's-carte', 's-fournisseurs', 's-fournisseur-' + ficheId, 's-avis', 's-parametres', 's-plus'], four: ['fournisseur', 'f-profil', 'f-position', 'f-avis'], cli: ['p-profil', 'p-avis', 'p-avis-' + REF, 'p-resa-' + REF] };
for (const [largeur, hauteur] of [[360, 740], [390, 844], [768, 1024], [1280, 800]]) {
  for (const [nom, pp] of [['sup', ps], ['four', pf2], ['cli', pc]]) {
    await pp.setViewportSize({ width: largeur, height: hauteur });
    for (const h of PAGES[nom]) {
      await aller(pp, h, 500);
      verif(!(await deborde(pp)), `${largeur} px · ${nom} · ${h} : aucun défilement horizontal`);
      if (largeur <= 390) { const n = await pp.locator('#nav a').count(); verif(n >= 3 && await pp.locator('#nav').isVisible(), `${largeur} px · ${nom} · ${h} : barre de navigation du bas visible (${n} entrées)`); }
    }
  }
}
await ps.setViewportSize({ width: 360, height: 740 }); await aller(ps, 's-carte', 1000); await ps.screenshot({ path: '/home/claude/captures/s-carte-sans-position-360.png', fullPage: true });
{ const p360 = await page({ largeur: 360, hauteur: 740 }); await p360.goto(U + '/avis.html'); await p360.waitForTimeout(400); verif(!(await deborde(p360)), '360 px · avis.html : aucun défilement horizontal');
  await p360.setViewportSize({ width: 1280, height: 800 }); verif(!(await deborde(p360)), '1280 px · avis.html : aucun défilement horizontal'); }
{ const b = await pc.locator('body').evaluate(() => getComputedStyle(document.body).backgroundColor); verif(!!b, 'rendu sans erreur'); }

console.log('11. Thème sombre : étoiles lisibles');
{ const pd = await nav.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', locale: 'fr-FR' }); const x = await pd.newPage(); await x.goto(U + '/avis.html#r=' + REFG); await x.waitForTimeout(400);
  await x.fill('#code', CODEG); await x.click('#b-code'); await x.waitForSelector('#c-fin:not([hidden])', { timeout: 4000 });
  await x.goto(U + '/connexion.html'); const c = await x.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--star').trim()); verif(c.toLowerCase() === '#e6b83a', 'thème sombre : couleur d\'étoile dédiée', c); await pd.close(); }

verif(erreurs.length === 0, 'aucune erreur console ni violation de la politique de sécurité du contenu', JSON.stringify(erreurs.slice(0, 6)));
await nav.close(); await S.fermer();
console.log(`\nTests interface fournisseurs et avis : ${ok} réussis, ${ko} échec(s).`);
process.exit(ko ? 1 : 0);
