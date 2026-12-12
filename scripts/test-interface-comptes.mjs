// Tests d'interface de la gestion des utilisateurs : vrai Chromium + vrai Worker + SQLite en mémoire (parcours complet d'invitation et d'activation).
// Prérequis : Playwright + Chromium. Sans eux : message explicite et code de sortie 3 (jamais 0).
import { demarrer } from './serveur-local.mjs';
import { ouvrirNavigateur } from './_navigateur.mjs';

const nav = await ouvrirNavigateur();
const S = await demarrer({ port: 0, demo: true }), U = S.url;
let ok = 0, ko = 0;
const verif = (c, n, i = '') => { if (c) ok++; else { ko++; console.log('ÉCHEC :', n, i); } };
const erreurs = [];
async function page(largeur = 390) {
  const ctx = await nav.newContext({ viewport: { width: largeur, height: 844 }, locale: 'fr-FR', permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.route(/tile\.(openstreetmap|opentopomap)\.org/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') })); // fond de carte simulé : ces tests ne dépendent pas d'internet
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|403|404|409|410|429)|net::ERR_FAILED/.test(m.text())) erreurs.push(m.text()); });
  p.on('pageerror', (e) => erreurs.push('pageerror: ' + e.message));
  p.on('dialog', (d) => d.accept());
  return p;
}
const texte = async (p) => { await p.waitForLoadState('networkidle'); await p.waitForTimeout(250); return p.locator('body').innerText(); };
const aller = async (p, h) => { await p.goto(U + '/#' + h); await p.reload(); await p.waitForLoadState('networkidle'); await p.waitForTimeout(200); };
const debordement = (p) => p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
async function connecter(p, id, mdp, attendu) { await p.goto(U + '/connexion.html'); await p.fill('#i', id); await p.fill('#m', mdp); await p.click('#b'); await p.waitForURL('**' + attendu, { timeout: 8000 }); await p.waitForLoadState('networkidle'); await p.waitForTimeout(200); }
const statut = (p, url, m = 'GET', corps) => p.evaluate(async ([u, mm, c]) => (await fetch(u, { method: mm, headers: c ? { 'Content-Type': 'application/json' } : {}, body: c ? JSON.stringify(c) : undefined })).status, [url, m, corps]);
async function inviter(p, role, nom, id) {
  await p.click(`button:has-text("Ajouter un ${role}")`); await p.fill('#iv_n', nom); await p.fill('#iv_i', id);
  await p.click('#md button:has-text("générer le lien")'); await p.waitForSelector('#lien_v');
  return p.inputValue('#lien_v');
}
async function activer(lien, mdp) {
  const p = await page(); await p.goto(lien); await p.waitForSelector('#c-activation:not([hidden]), #c-invalide:not([hidden])');
  if (await p.locator('#c-activation').isVisible()) { await p.fill('#m1', mdp); await p.fill('#m2', mdp); await p.click('#b'); await p.waitForSelector('#c-ok:not([hidden])'); }
  return p;
}

const su = await page();
await connecter(su, 'superviseur@demo.local', 'Superviseur-Demo-1', '/#superviseur');
await aller(su, 's-utilisateurs');
let t = await texte(su);
verif(/Gestion des utilisateurs/.test(t) && /Ajouter un technicien/.test(t) && /Ajouter un superviseur/.test(t) && /Technicien démo/.test(t) && /Principal/.test(t), 'principal : rubrique, boutons, listes');
const lien = await inviter(su, 'technicien', 'Yao Technicien', 'yao@demo.local');
verif(/^http:\/\/127\.0\.0\.1:\d+\/activation\.html#t=[a-f0-9]{64}$/.test(lien), 'lien personnel affiché dans la fenêtre', lien);
await su.click('button:has-text("Copier le lien")'); await su.waitForTimeout(200);
verif(/Lien copié|sélectionné/.test(await su.locator('#lien_msg').innerText()), 'copie du lien : confirmation ou repli');
verif((await su.locator('a:has-text("WhatsApp")').getAttribute('href')).includes(encodeURIComponent(lien)), 'bouton WhatsApp contenant le lien');
await su.click('#md button:has-text("Terminer")'); await su.waitForTimeout(400);
t = await texte(su);
verif(/Yao Technicien/.test(t) && /En attente d'activation/.test(t) && /Renouveler le lien/.test(t) && /Lien valide/.test(t), 'compte en attente et invitation valide listés');
verif(!t.includes(lien.split('#t=')[1]), 'le lien n\'est plus affiché après fermeture');

const tp = await activer(lien, 'Yao-Secret-2026');
verif(await tp.evaluate(() => location.hash) === '', 'jeton retiré de la barre d\'adresse');
const rejeu = await page(); await rejeu.goto(lien); await rejeu.waitForSelector('#c-invalide:not([hidden])');
verif(/Lien non valable/.test(await rejeu.locator('body').innerText()), 'lien déjà utilisé : page « Lien non valable »');
const inc = await page(); await inc.goto(U + '/activation.html'); await inc.waitForSelector('#c-invalide:not([hidden])'); verif(true, 'page sans jeton : message clair');
const mm = await page(); await mm.goto(lien.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a'))); await mm.waitForSelector('#c-invalide:not([hidden])'); verif(true, 'lien modifié : refusé');

await connecter(tp, 'yao@demo.local', 'Yao-Secret-2026', '/#technicien');
await aller(tp, 's-utilisateurs'); t = await texte(tp);
verif(/Accès non autorisé/.test(t) && !/Ajouter un technicien/.test(t), 'technicien : rubrique de gestion inaccessible');
verif(await statut(tp, '/api/superviseur/comptes') === 403 && await statut(tp, '/api/superviseur/invitations/superviseur', 'POST', { nom: 'Pirate Un', identifiant: 'pirate@demo.local' }) === 403, 'technicien : API de gestion refusée (403)');

await aller(su, 's-utilisateurs'); t = await texte(su);
verif(/Yao Technicien/.test(t) && /Actif/.test(t) && /Utilisée/.test(t), 'après activation : statut Actif, invitation Utilisée');
await su.locator('tr:has-text("Yao Technicien") button:has-text("Désactiver")').click(); await su.waitForTimeout(500);
verif(/Désactivé/.test(await texte(su)) && await statut(tp, '/api/moi') === 401, 'désactivation : compte désactivé et session coupée');

const lienS = await inviter(su, 'superviseur', 'Ama Superviseur', 'ama@demo.local');
await su.click('#md button:has-text("Terminer")');
const sp = await activer(lienS, 'Ama-Secret-2026');
await connecter(sp, 'ama@demo.local', 'Ama-Secret-2026', '/#superviseur');
await aller(sp, 's-utilisateurs'); t = await texte(sp);
verif(/Gestion des utilisateurs/.test(t) && !/Ajouter un superviseur/.test(t) && /Seul le superviseur principal/.test(t) && /Ajouter un technicien/.test(t), 'superviseur secondaire : pas de bouton « Ajouter un superviseur »');
verif(await statut(sp, '/api/superviseur/invitations/superviseur', 'POST', { nom: 'Pirate Deux', identifiant: 'pirate2@demo.local' }) === 403, 'superviseur secondaire : API d\'invitation de superviseur refusée');
verif(await sp.locator('tr:has-text("Superviseur démo") button').count() === 0 && /Compte protégé/.test(t), 'le principal est protégé (aucun bouton de désactivation)');
await aller(su, 's-utilisateurs');
await su.locator('tr:has-text("Ama Superviseur") button:has-text("Autoriser à inviter")').click(); await su.waitForTimeout(500);
verif(/peut inviter/.test(await texte(su)), 'délégation accordée par le principal');
await aller(sp, 's-utilisateurs'); verif(/Ajouter un superviseur/.test(await texte(sp)), 'le superviseur délégué voit le bouton');

// ---- Mot de passe oublié, réinitialisation par lien, transfert du principal ----
const oubli = await page(); await oubli.goto(U + '/connexion.html#oubli'); await oubli.fill('#hi', 'inconnu@demo.local'); await oubli.click('#hb'); await oubli.waitForSelector('#hmsg.ok');
const msgInconnu = await oubli.locator('#hmsg').innerText();
await oubli.fill('#hi', 'ama@demo.local'); await oubli.click('#hb'); await oubli.waitForTimeout(500);
verif(/Si ce compte existe/.test(msgInconnu) && await oubli.locator('#hmsg').innerText() === msgInconnu, 'mot de passe oublié : message identique pour un compte inconnu et un compte existant');
await aller(su, 's-utilisateurs');
await su.locator('tr:has-text("Ama Superviseur") button:has-text("Réinitialiser le mot de passe")').click(); await su.waitForSelector('#lien_v');
const lienR = await su.inputValue('#lien_v'); verif(/\/reinitialisation\.html#t=[a-f0-9]{64}$/.test(lienR) && /60 minutes/.test(await su.locator('#md').innerText()), 'principal : lien de réinitialisation (60 minutes) affiché une fois');
await su.click('#md button:has-text("Terminer")');
const rp = await page(); await rp.goto(lienR); await rp.waitForSelector('#c-activation:not([hidden])');
verif(await rp.evaluate(() => location.hash) === '' && /Ama Superviseur/.test(await rp.locator('body').innerText()), 'page de réinitialisation : jeton retiré de l\'adresse, nom affiché');
await rp.fill('#m1', 'Ama-Nouveau-2027'); await rp.fill('#m2', 'Ama-Nouveau-2027'); await rp.click('#b'); await rp.waitForSelector('#c-ok:not([hidden])');
verif(await statut(sp, '/api/moi') === 401, 'après réinitialisation : les sessions ouvertes du compte sont fermées');
await connecter(sp, 'ama@demo.local', 'Ama-Nouveau-2027', '/#superviseur'); verif(true, 'connexion avec le nouveau mot de passe');
await aller(su, 's-utilisateurs');
await su.locator('tr:has-text("Ama Superviseur") button:has-text("Transférer le statut de principal")').click(); await su.waitForSelector('#tr_c');
await su.fill('#tr_c', 'ama@demo.local'); await su.fill('#tr_m', 'MauvaisMotDePasse'); await su.click('#md button:has-text("Transférer le statut")'); await su.waitForTimeout(600);
verif(/incorrect/.test(await su.locator('body').innerText()) && await su.locator('#tr_c').count() === 1, 'transfert : mauvais mot de passe refusé, la fenêtre reste ouverte, rien ne change');
await su.fill('#tr_c', 'ama@demo.local'); await su.fill('#tr_m', 'Superviseur-Demo-1'); await su.click('#md button:has-text("Transférer le statut")'); await su.waitForTimeout(800);
await aller(su, 's-utilisateurs'); t = await texte(su);
verif(!/Ajouter un superviseur/.test(t) && /Seul le superviseur principal/.test(t), 'transfert réussi : l\'ancien principal perd les droits (interface)');
await aller(sp, 's-utilisateurs'); verif(/Ajouter un superviseur/.test(await texte(sp)), 'le nouveau principal voit « Ajouter un superviseur »');
await aller(sp, 's-notifications'); verif(/transféré le statut de superviseur principal/.test(await texte(sp)), 'notification du transfert visible par le destinataire');
await aller(su, 's-notifications'); verif(/Vous êtes désormais superviseur secondaire/.test(await texte(su)), 'notification du transfert visible par l\'ancien principal');
for (const [p, n] of [[su, 'ancien principal'], [sp, 'principal']]) { await aller(p, 's-utilisateurs'); verif(!(await debordement(p)), `téléphone : pas de défilement horizontal (${n})`); }
await tp.goto(U + '/activation.html'); verif(!(await debordement(tp)), 'téléphone : page d\'activation sans défilement horizontal');
verif(erreurs.length === 0, 'aucune erreur console ni violation de la politique de sécurité du contenu', JSON.stringify(erreurs.slice(0, 5)));
await nav.close(); await S.fermer();
console.log(`\nTests interface gestion des utilisateurs : ${ok} réussis, ${ko} échec(s).`);
process.exit(ko ? 1 : 0);
