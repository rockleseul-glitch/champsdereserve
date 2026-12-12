// Tests : notifications par e-mail (service d'envoi SIMULÉ) et système d'avis. VRAI Worker + SQLite en mémoire (migrations 0001 → 0009).
// Limite : aucun e-mail réel n'est envoyé. Le service Resend est simulé en remplaçant fetch : on vérifie notre adaptateur (en-têtes, corps, classement des erreurs, reprises),
// PAS la délivrabilité, le domaine d'envoi ni les clés réelles — cela exige un essai réel en préproduction (docs/18).
import worker from '../src/index.js';
import { creerHarnais } from './harnais.mjs';
import * as Courriel from '../src/courriel.js';
import * as N from '../src/notifications.js';

const { db, env, Client, connecter, comptes, annoncePubliee, verif, bilan } = creerHarnais();
const raw = db.raw, un = (q, ...a) => raw.prepare(q).get(...a), tous = (q, ...a) => raw.prepare(q).all(...a), nb = (q, ...a) => un(q, ...a).n;
const anon = () => new Client();
const idDe = (ident) => un('SELECT id FROM utilisateurs WHERE identifiant = ?', ident).id;
const { sup, tech, p1, p2 } = await comptes();
raw.prepare("UPDATE utilisateurs SET email = 'superviseur@exemple.test' WHERE identifiant = 'sup@test'").run();

// ---- Service d'envoi simulé ----
const vraiFetch = globalThis.fetch;
const appels = []; let comportement = () => ({ status: 200, corps: { id: 'msg_' + (appels.length) } });
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://api.resend.com/')) return vraiFetch(url, init);
  const c = comportement(appels.length, init); appels.push({ url: String(url), init, corps: JSON.parse(init.body) });
  if (c.reseau) throw new Error(c.reseau);
  if (c.delai) await new Promise((r) => setTimeout(r, c.delai));
  return new Response(JSON.stringify(c.corps ?? {}), { status: c.status, headers: { 'Content-Type': 'application/json' } });
};
const CLE = 're_TestCleSecrete1234567890';
const configurer = () => { env.RESEND_API_KEY = CLE; env.EMAIL_EXPEDITEUR = 'Champ de Réserve <notifications@exemple.test>'; env.APP_URL = 'https://champ.exemple.test'; };
const deconfigurer = () => { delete env.RESEND_API_KEY; delete env.EMAIL_EXPEDITEUR; delete env.APP_URL; };
const reinit = () => { appels.length = 0; comportement = () => ({ status: 200, corps: { id: 'msg_' + appels.length } }); };
const nouvelleResa = async (annonceId, corps = {}, client = anon()) => client.post('/api/reservations', { annonce_id: annonceId, quantite: 2, nom: 'Client Mail', telephone: '0707070' + String(Math.floor(Math.random() * 900) + 100), ...corps });
const action = (ref, a, c = sup) => c.post(`/api/superviseur/reservations/${ref}/action`, { action: a });

console.log('1. Configuration : rien n\'est prétendu');
verif(Courriel.configuration({}).ok === false && Courriel.configuration({}).manquants.length === 3, 'sans clé, expéditeur ni adresse du site : 3 éléments manquants listés');
verif(!Courriel.configure({ RESEND_API_KEY: CLE, EMAIL_EXPEDITEUR: 'pas une adresse', APP_URL: 'https://x.test' }) && !Courriel.configure({ RESEND_API_KEY: CLE, EMAIL_EXPEDITEUR: 'a@b.test', APP_URL: 'ftp://x.test' }) && !Courriel.configure({ RESEND_API_KEY: CLE, EMAIL_EXPEDITEUR: 'a@b.test', APP_URL: 'http://exemple.test' }) && !Courriel.configure({ RESEND_API_KEY: 'court', EMAIL_EXPEDITEUR: 'a@b.test', APP_URL: 'https://x.test' }), 'expéditeur invalide, site non https (hors localhost), clé trop courte : non configuré');
verif(Courriel.configure({ RESEND_API_KEY: CLE, EMAIL_EXPEDITEUR: 'Nom <a@b.test>', APP_URL: 'https://x.test' }) && Courriel.configure({ RESEND_API_KEY: CLE, EMAIL_EXPEDITEUR: 'a@b.test', APP_URL: 'http://localhost:8787' }), 'configuration valide reconnue (https ou localhost)');

console.log('2. Service non configuré : traçabilité sans faux envoi');
const A1 = await annoncePubliee({ sup, tech }, { ref: 'LOT-MAIL-1', estimee: 500, annoncee: 400, titre: 'Alevins <b>"spéciaux"</b> & co' });
verif(nb("SELECT COUNT(*) AS n FROM courriels WHERE evenement = 'proposition_annonce'") === 1, 'proposition d\'annonce d\'un technicien : alerte e-mail du superviseur mise en file'); raw.exec('DELETE FROM courriels');
let r = await nouvelleResa(A1.id, { email: 'client1@exemple.test' });
verif(r.s === 201 && r.d.reference, 'réservation avec adresse e-mail facultative', JSON.stringify(r.d));
const REF1 = r.d.reference, CODE1 = r.d.codeSuivi;
verif(nb("SELECT COUNT(*) AS n FROM courriels WHERE statut = 'a_envoyer'") === 2, 'en boîte d\'envoi : accusé de réception du client + alerte du superviseur', JSON.stringify(tous('SELECT evenement, destinataire FROM courriels')));
reinit(); let b = await Courriel.traiter(db, env);
verif(b.non_configure === 2 && appels.length === 0 && nb("SELECT COUNT(*) AS n FROM courriels WHERE statut = 'non_configure'") === 2 && nb("SELECT COUNT(*) AS n FROM courriels WHERE statut = 'a_envoyer'") === 0, 'non configuré : AUCUN appel réseau, lignes marquées « non_configure » (jamais renvoyées plus tard)', JSON.stringify(b));
configurer(); b = await Courriel.traiter(db, env); verif(b.envoyes === 0 && appels.length === 0, 'une fois configuré, les anciennes lignes « non_configure » ne sont PAS expédiées (messages périmés)');
deconfigurer();
r = await nouvelleResa(A1.id, { email: 'pas-un-email' }); verif(r.s === 400 && /e-mail/i.test(r.d.erreur), 'adresse e-mail invalide dans le formulaire : refusée');
r = await nouvelleResa(A1.id, {}); verif(r.s === 201, 'e-mail facultatif : réservation sans adresse acceptée');
const REFSANS = r.d.reference;
verif(nb("SELECT COUNT(*) AS n FROM courriels WHERE evenement = 'demande_enregistree'") === 1, 'sans adresse connue : aucun e-mail au client (seule l\'alerte du superviseur est mise en file)');
raw.exec("UPDATE courriels SET statut = 'non_configure'");

console.log('3. Service configuré : envoi, contenu, en-têtes');
configurer(); reinit(); raw.exec('DELETE FROM courriels');
r = await nouvelleResa(A1.id, { email: 'Client2@Exemple.TEST', nom: 'Client <i>Deux</i>' });
const REF2 = r.d.reference, CODE2 = r.d.codeSuivi;
b = await Courriel.traiter(db, env);
verif(b.envoyes === 2 && appels.length === 2, 'accusé au client et alerte au superviseur envoyés', JSON.stringify(b));
{ const c = appels.find((x) => x.corps.to[0] === 'client2@exemple.test'), s = appels.find((x) => x.corps.to[0] === 'superviseur@exemple.test');
  verif(c && s, 'adresses normalisées en minuscules, un message par destinataire');
  verif(c.url === 'https://api.resend.com/emails' && c.init.method === 'POST' && c.init.headers.Authorization === `Bearer ${CLE}` && c.init.headers['Content-Type'] === 'application/json' && /^cdr-[a-f0-9]{48}$/.test(c.init.headers['Idempotency-Key']) && c.init.headers['User-Agent'], 'appel Resend : URL, Authorization, JSON, Idempotency-Key stable, User-Agent');
  verif(c.corps.from === 'Champ de Réserve <notifications@exemple.test>' && c.corps.subject === `Demande ${REF2} enregistrée` && c.corps.html.includes(REF2) && c.corps.text.includes(REF2), 'expéditeur, sujet, HTML et texte brut présents', c.corps.subject);
  verif(!JSON.stringify(c.corps).includes(CLE) && !JSON.stringify(c.corps).includes(CODE2) && !JSON.stringify(s.corps).includes(CODE2), 'ni la clé API ni le code de suivi ne figurent dans un e-mail');
  verif(c.corps.html.includes('&lt;b&gt;') && !c.corps.html.includes('<b>"spéciaux"') && c.corps.html.includes('&amp; co'), 'HTML : le texte saisi (titre de produit) est échappé, aucune balise injectée');
  verif(/<a href="https:\/\/champ\.exemple\.test\/#suivi"/.test(c.corps.html) && /doctype/i.test(c.corps.html), 'HTML complet avec lien construit sur APP_URL (jamais sur l\'en-tête Host)');
  verif(!JSON.stringify(s.corps).includes('0707070') && !s.corps.text.includes('Client'), 'e-mail du superviseur : aucune coordonnée du client (nom, téléphone)');
  verif(s.corps.subject === `Nouvelle demande ${REF2} à examiner` && s.corps.html.includes(`#s-resa-${REF2}`), 'e-mail du superviseur : sujet et lien vers la réservation'); }
verif(nb("SELECT COUNT(*) AS n FROM courriels WHERE statut = 'envoye' AND id_fournisseur IS NOT NULL") === 2, 'chaque ligne envoyée garde l\'identifiant du message chez le prestataire (traçabilité)');
b = await Courriel.traiter(db, env); verif(b.envoyes === 0 && appels.length === 2, 'une seconde exécution n\'envoie rien de plus (aucun doublon)');

console.log('4. Cycle de vie de la réservation : un e-mail par événement, jamais deux');
reinit();
await action(REF2, 'confirmer'); await action(REF2, 'confirmer'); // deuxième tentative refusée par le moteur
await Courriel.traiter(db, env);
verif(appels.length === 1 && appels[0].corps.subject === `Réservation ${REF2} confirmée`, 'confirmation : un seul e-mail au client (même si l\'action est répétée)', JSON.stringify(appels.map((x) => x.corps.subject)));
reinit(); await action(REF2, 'disponible'); await Courriel.traiter(db, env);
verif(appels.length === 1 && appels[0].corps.subject.includes('disponible'), 'produit disponible : e-mail au client');
reinit(); r = await action(REF2, 'corriger', sup); // sans quantité : refusée
reinit(); r = await sup.post(`/api/superviseur/reservations/${REF2}/action`, { action: 'corriger', quantite: 1, motif: 'essai' }); await Courriel.traiter(db, env);
verif(r.s === 200 && appels.length === 1 && /Quantité modifiée/.test(appels[0].corps.subject), 'quantité corrigée : e-mail au client', String(r.s));
reinit(); await action(REF2, 'livrer'); b = await Courriel.traiter(db, env);
{ const sujets = appels.map((x) => x.corps.subject).sort();
  verif(appels.length === 2 && sujets.some((x) => /livrée/.test(x)) && sujets.some((x) => /Donnez votre avis/.test(x)), 'livraison : e-mail « commande livrée » ET invitation à donner un avis', JSON.stringify(sujets));
  const inv = appels.find((x) => /Donnez votre avis/.test(x.corps.subject));
  verif(inv.corps.html.includes(`https://champ.exemple.test/avis.html#r=${REF2}`) && !inv.corps.html.includes(CODE2), 'l\'invitation mène à la page d\'avis (référence seulement, jamais le code de suivi)'); }
reinit(); await action(REF2, 'livrer'); await action(REF2, 'annuler'); await Courriel.traiter(db, env);
verif(appels.length === 0 && nb("SELECT COUNT(*) AS n FROM courriels WHERE evenement = 'invitation_avis'") === 1, 'invitation à donner un avis : envoyée une seule fois par réservation, jamais répétée');
{ const A = await annoncePubliee({ sup, tech }, { ref: 'LOT-MAIL-2', estimee: 100, annoncee: 50 }); reinit();
  r = await nouvelleResa(A.id, { email: 'client3@exemple.test' }); const R = r.d.reference; await Courriel.traiter(db, env); reinit();
  await action(R, 'rejeter'); await Courriel.traiter(db, env);
  verif(appels.length === 1 && /non retenue/.test(appels[0].corps.subject) && nb("SELECT COUNT(*) AS n FROM courriels WHERE evenement = 'invitation_avis' AND destinataire = 'client3@exemple.test'") === 0, 'demande rejetée : e-mail au client, et AUCUNE invitation à donner un avis (réservation non livrée)');
  r = await nouvelleResa(A.id, { email: 'client4@exemple.test' }); const R2 = r.d.reference; await Courriel.traiter(db, env); reinit();
  await action(R2, 'annuler'); await Courriel.traiter(db, env);
  verif(appels.length === 1 && /annulée/.test(appels[0].corps.subject) && appels[0].corps.to[0] === 'client4@exemple.test', 'annulation par le superviseur : e-mail au client seulement (pas de message aux superviseurs)'); }

console.log('5. Client avec compte : adresse du profil, annulation signalée aux superviseurs');
raw.prepare("UPDATE utilisateurs SET email = 'p1@exemple.test' WHERE identifiant = 'p1@test'").run();
{ const A = await annoncePubliee({ sup, tech }, { ref: 'LOT-MAIL-3', estimee: 100, annoncee: 50 }); reinit();
  r = await p1.post('/api/reservations', { annonce_id: A.id, quantite: 3 }); await Courriel.traiter(db, env);
  verif(r.s === 201 && appels.some((x) => x.corps.to[0] === 'p1@exemple.test' && /enregistrée/.test(x.corps.subject)), 'compte client sans e-mail dans le formulaire : l\'adresse du profil est utilisée');
  reinit(); r = await p1.post(`/api/partenaire/reservations/${r.d.reference}/annuler`); await Courriel.traiter(db, env);
  verif(r.s === 200 && appels.some((x) => x.corps.to[0] === 'p1@exemple.test' && /annulée/.test(x.corps.subject)) && appels.some((x) => x.corps.to[0] === 'superviseur@exemple.test' && /annulée par le client/.test(x.corps.subject)), 'annulation par le client : confirmation au client + alerte du superviseur');
  verif(nb("SELECT COUNT(*) AS n FROM courriels WHERE destinataire LIKE 'p2%'") === 0, 'aucun e-mail pour un autre compte client');
  r = await p1.put('/api/partenaire/profil', { nom: 'Partenaire Un', structure: 'Ferme 1', telephone: '0707070701', email: 'Nouveau@Exemple.Test' }); verif(r.s === 200 && un("SELECT email FROM utilisateurs WHERE identifiant = 'p1@test'").email === 'nouveau@exemple.test', 'le client peut renseigner son adresse e-mail dans son profil');
  r = await p1.put('/api/partenaire/profil', { nom: 'Partenaire Un', structure: 'Ferme 1', telephone: '0707070701', email: 'faux' }); verif(r.s === 400, 'profil : e-mail invalide refusé');
  r = await p1.get('/api/partenaire/profil'); verif(r.d.email === 'nouveau@exemple.test', 'le profil renvoie l\'adresse'); }

console.log('6. Alertes aux superviseurs : seulement les comptes actifs avec adresse');
raw.exec("INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel,principal,email,actif) SELECT 'sec1@test','Sec 1',3,mdp_hash,mdp_sel,0,'sec1@exemple.test',1 FROM utilisateurs WHERE identifiant = 'sup@test'");
raw.exec("INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel,principal,email,actif) SELECT 'sec2@test','Sec 2',3,mdp_hash,mdp_sel,0,'sec2@exemple.test',0 FROM utilisateurs WHERE identifiant = 'sup@test'");
raw.exec("INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel,principal,actif) SELECT 'sec3@test','Sec 3',3,mdp_hash,mdp_sel,0,1 FROM utilisateurs WHERE identifiant = 'sup@test'");
{ const A = await annoncePubliee({ sup, tech }, { ref: 'LOT-MAIL-4', estimee: 100, annoncee: 50 }); raw.exec('DELETE FROM courriels'); reinit();
  await nouvelleResa(A.id, {}); await Courriel.traiter(db, env);
  const dest = appels.map((x) => x.corps.to[0]).sort();
  verif(JSON.stringify(dest) === JSON.stringify(['sec1@exemple.test', 'superviseur@exemple.test']), 'nouvelle demande : tous les superviseurs ACTIFS avec adresse, ni le désactivé ni celui sans adresse', JSON.stringify(dest)); }

console.log('7. Échecs : temporaires, définitifs, cadence, reprises');
raw.exec('DELETE FROM courriels'); reinit();
{ const A = await annoncePubliee({ sup, tech }, { ref: 'LOT-MAIL-5', estimee: 100, annoncee: 50 }); raw.exec('DELETE FROM courriels');
  raw.exec("DELETE FROM utilisateurs WHERE identifiant IN ('sec1@test','sec2@test','sec3@test')");
  await nouvelleResa(A.id, { email: 'echec1@exemple.test' }); reinit();
  comportement = () => ({ status: 500, corps: { message: 'Erreur interne' } });
  b = await Courriel.traiter(db, env);
  verif(b.reportes === 2 && b.envoyes === 0 && nb("SELECT COUNT(*) AS n FROM courriels WHERE statut = 'a_envoyer' AND tentatives = 1") === 2, 'erreur 500 : temporaire, les 2 lignes sont reportées (tentative 1)', JSON.stringify(b));
  const cle1 = appels[0].init.headers['Idempotency-Key'], dest1 = appels[0].corps.to[0];
  verif(un("SELECT derniere_erreur AS e FROM courriels WHERE statut = 'a_envoyer' LIMIT 1").e.includes('Resend 500') && !un("SELECT derniere_erreur AS e FROM courriels LIMIT 1").e.includes(CLE), 'erreur enregistrée sans la clé API');
  const n0 = appels.length; b = await Courriel.traiter(db, env); verif(appels.length === n0, 'le report est respecté : pas de nouvelle tentative immédiate');
  raw.exec("UPDATE courriels SET prochaine_tentative = datetime('now','-1 minute')"); reinit(); b = await Courriel.traiter(db, env);
  verif(b.envoyes === 2 && appels.some((x) => x.init.headers['Idempotency-Key'] === cle1 && x.corps.to[0] === dest1), 'après le délai : renvoi réussi avec la MÊME clé d\'idempotence (pas de doublon chez le prestataire)');
  // Erreur 429 : on s'arrête, le reste attend
  raw.exec('DELETE FROM courriels'); reinit();
  await nouvelleResa(A.id, { email: 'echec2@exemple.test' }); await nouvelleResa(A.id, { email: 'echec3@exemple.test' }); reinit();
  comportement = () => ({ status: 429, corps: { name: 'rate_limit_exceeded', message: 'Too many requests' } });
  b = await Courriel.traiter(db, env, { lot: 10 });
  verif(appels.length === 1 && nb("SELECT COUNT(*) AS n FROM courriels WHERE statut = 'a_envoyer' AND tentatives = 0") >= 1, '429 (cadence ou quota) : le traitement s\'arrête, les autres e-mails ne sont pas martelés', `${appels.length} appels`);
  // Erreurs définitives
  for (const [code, nom] of [[422, 'adresse ou champ invalide'], [403, 'domaine non vérifié'], [401, 'clé invalide'], [400, 'requête invalide']]) {
    raw.exec('DELETE FROM courriels'); reinit(); comportement = () => ({ status: code, corps: { name: 'validation_error', message: `Refus ${code} avec ${CLE}` } });
    raw.prepare("INSERT INTO courriels(cle_unique,evenement,destinataire,charge) VALUES (?,?,?,?)").run('essai-' + code, 'reservation_confirmee', 'x@exemple.test', JSON.stringify({ reference: 'R-AAAAAA' }));
    b = await Courriel.traiter(db, env); const l = un('SELECT * FROM courriels');
    verif(b.echecs === 1 && l.statut === 'echec' && l.tentatives === 1 && !l.derniere_erreur.includes(CLE), `erreur ${code} (${nom}) : échec définitif, aucune nouvelle tentative, clé masquée dans l'erreur`, l.derniere_erreur);
    const n = appels.length; await Courriel.traiter(db, env); verif(appels.length === n, `erreur ${code} : jamais rejouée`);
  }
  // Réseau coupé puis épuisement des tentatives
  raw.exec('DELETE FROM courriels'); reinit(); comportement = () => ({ reseau: 'ECONNRESET' });
  raw.prepare("INSERT INTO courriels(cle_unique,evenement,destinataire,charge) VALUES (?,?,?,?)").run('essai-reseau', 'reservation_confirmee', 'x@exemple.test', JSON.stringify({ reference: 'R-AAAAAA' }));
  for (let i = 0; i < 6; i++) { raw.exec("UPDATE courriels SET prochaine_tentative = datetime('now','-1 minute') WHERE statut = 'a_envoyer'"); await Courriel.traiter(db, env); }
  { const l = un('SELECT * FROM courriels'); verif(l.statut === 'echec' && l.tentatives === Courriel.MAX_TENTATIVES && appels.length === Courriel.MAX_TENTATIVES && /réseau/.test(l.derniere_erreur), `réseau indisponible : abandon après ${Courriel.MAX_TENTATIVES} tentatives, jamais plus`, JSON.stringify(l)); }
  // Exécution interrompue : ligne « en_cours » reprise après 15 minutes avec la même clé
  raw.exec('DELETE FROM courriels'); reinit();
  raw.prepare("INSERT INTO courriels(cle_unique,evenement,destinataire,charge,statut,tentatives,traite_le) VALUES (?,?,?,?, 'en_cours', 1, datetime('now','-20 minutes'))").run('essai-coince', 'reservation_confirmee', 'x@exemple.test', JSON.stringify({ reference: 'R-AAAAAA' }));
  raw.prepare("INSERT INTO courriels(cle_unique,evenement,destinataire,charge,statut,tentatives,traite_le) VALUES (?,?,?,?, 'en_cours', 1, datetime('now','-1 minutes'))").run('essai-recent', 'reservation_confirmee', 'y@exemple.test', JSON.stringify({ reference: 'R-AAAAAA' }));
  await Courriel.traiter(db, env);
  verif(appels.length === 1 && appels[0].corps.to[0] === 'x@exemple.test' && un("SELECT statut FROM courriels WHERE cle_unique = 'essai-recent'").statut === 'en_cours', 'ligne bloquée depuis 20 min reprise ; ligne en cours depuis 1 min laissée tranquille'); }
// Concurrence : deux exécutions simultanées n'envoient jamais deux fois
raw.exec('DELETE FROM courriels'); reinit(); comportement = () => ({ status: 200, corps: { id: 'ok' }, delai: 15 });
for (let i = 0; i < 6; i++) raw.prepare("INSERT INTO courriels(cle_unique,evenement,destinataire,charge) VALUES (?,?,?,?)").run('conc-' + i, 'reservation_confirmee', `c${i}@exemple.test`, JSON.stringify({ reference: 'R-AAAAAA' }));
await Promise.all([Courriel.traiter(db, env, { lot: 6 }), Courriel.traiter(db, env, { lot: 6 }), Courriel.traiter(db, env, { lot: 6 })]);
verif(appels.length === 6 && new Set(appels.map((x) => x.corps.to[0])).size === 6 && nb("SELECT COUNT(*) AS n FROM courriels WHERE statut = 'envoye'") === 6, '3 traitements simultanés de 6 e-mails : exactement 6 envois, aucun doublon', `${appels.length}`);
// Unicité
verif((await Courriel.emettre(db, { cle: 'u1', evenement: 'reservation_confirmee', destinataire: 'z@exemple.test', charge: { reference: 'R-AAAAAA' } })).emis === true && (await Courriel.emettre(db, { cle: 'u1', evenement: 'reservation_confirmee', destinataire: 'z@exemple.test', charge: {} })).raison === 'deja_emis', 'même clé d\'événement : un seul e-mail en file');
verif((await Courriel.emettre(db, { cle: 'u2', evenement: 'reservation_confirmee', destinataire: 'a\nBcc: pirate@x.test' })).raison === 'adresse_invalide' && (await Courriel.emettre(db, { cle: 'u3', evenement: 'inexistant', destinataire: 'z@exemple.test' })).emis === false && (await Courriel.emettre(db, { cle: 'u4', evenement: 'invitation_compte', destinataire: 'z@exemple.test' })).emis === false, 'adresse avec saut de ligne, événement inconnu et message à lien personnel : jamais mis en file');
{ const m = Courriel.rendre('reservation_confirmee', { reference: 'R-AAAAAA', titre: 'Titre\r\nBcc: x@y.z' }, env); verif(!/[\r\n]/.test(m.sujet), 'sujet toujours sur une seule ligne'); }
{ const m = Courriel.rendre('reservation_livree', { reference: '"><script>x</script>' }, env); verif(!m.html.includes('<script>') && !m.html.includes('/#p-resa-"'), 'référence malveillante : ni balise ni lien construit avec'); }

console.log('8. Envoi immédiat après une écriture (hors réponse) et tâche planifiée');
raw.exec('DELETE FROM courriels'); reinit();
{ const A = await annoncePubliee({ sup, tech }, { ref: 'LOT-MAIL-6', estimee: 100, annoncee: 50 }); reinit(); const attente = [];
  const rep = await worker.fetch(new Request('https://t.local/api/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ annonce_id: A.id, quantite: 1, nom: 'Immédiat', telephone: '0707070888', email: 'immediat@exemple.test' }) }), env, { waitUntil: (p) => attente.push(p) });
  verif(rep.status === 201 && attente.length === 1, 'après une écriture réussie, l\'envoi est planifié hors de la réponse (waitUntil)');
  await Promise.all(attente); verif(appels.some((x) => x.corps.to[0] === 'immediat@exemple.test'), 'et le client reçoit son accusé sans attendre la tâche planifiée');
  const n = attente.length; const lecture = await worker.fetch(new Request('https://t.local/api/annonces'), env, { waitUntil: (p) => attente.push(p) }); verif(lecture.status === 200 && attente.length === n, 'une lecture (GET) ne déclenche aucun envoi');
  const refus = await worker.fetch(new Request('https://t.local/api/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ annonce_id: A.id, quantite: 1 }) }), env, { waitUntil: (p) => attente.push(p) }); verif(refus.status === 400 && attente.length === n, 'une requête refusée ne déclenche aucun envoi'); }
{ deconfigurer(); const attente = []; const A = tous('SELECT id FROM annonces WHERE statut = \'publiee\' LIMIT 1')[0];
  await worker.fetch(new Request('https://t.local/api/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ annonce_id: A.id, quantite: 1, nom: 'Sans config', telephone: '0707070889', email: 'sansconfig@exemple.test' }) }), env, { waitUntil: (p) => attente.push(p) });
  verif(attente.length === 0, 'service non configuré : aucune tentative d\'envoi n\'est même planifiée');
  const m = await worker.scheduled({}, env, { waitUntil: (p) => attente.push(p) }); await Promise.all(attente);
  verif(nb("SELECT COUNT(*) AS n FROM courriels WHERE destinataire = 'sansconfig@exemple.test' AND statut = 'non_configure'") === 1, 'tâche planifiée sans configuration : les lignes en attente passent en « non_configure »'); void m; }
configurer();

console.log('9. Messages à lien personnel : envoi direct, lien jamais stocké');
raw.exec('DELETE FROM courriels'); reinit();
{ const F = { raison_sociale: 'Fournisseur Mail', nom: 'Fanta Diallo', identifiant: 'fanta@fournisseur.test', email: 'fanta@fournisseur.test', telephone: '0707070766' };
  r = await sup.post('/api/superviseur/fournisseurs', F);
  verif(r.s === 201 && r.d.courriel.envoye === true && appels.length === 1 && appels[0].corps.to[0] === 'fanta@fournisseur.test' && appels[0].corps.html.includes(r.d.lien) && /Invitation/.test(appels[0].corps.subject), 'invitation d\'un fournisseur : e-mail envoyé avec le lien personnel', JSON.stringify(r.d.courriel));
  verif(nb("SELECT COUNT(*) AS n FROM courriels WHERE evenement = 'invitation_compte' AND statut = 'envoye' AND charge IS NULL") === 1 && !JSON.stringify(tous('SELECT * FROM courriels')).includes(r.d.lien.split('#t=')[1]), 'le lien n\'est PAS stocké : la boîte d\'envoi garde seulement la trace (pas de charge)');
  verif(/activation\.html#t=[a-f0-9]{64}/.test(appels[0].corps.text) && /valable 7 jours/.test(appels[0].corps.html) && /Fanta Diallo/.test(appels[0].corps.html), 'contenu : lien, durée de validité, nom du destinataire');
  reinit(); comportement = () => ({ status: 500, corps: { message: 'panne' } });
  r = await sup.post('/api/superviseur/fournisseurs', { ...F, identifiant: 'fanta2@fournisseur.test', email: 'fanta2@fournisseur.test' });
  verif(r.s === 201 && r.d.courriel.envoye === false && r.d.courriel.raison === 'echec' && /activation\.html#t=/.test(r.d.lien) && appels.length === 1, 'panne du prestataire : « non envoyé » dit honnêtement, AUCUNE nouvelle tentative automatique, lien toujours affiché au superviseur');
  verif(nb("SELECT COUNT(*) AS n FROM courriels WHERE evenement = 'invitation_compte' AND statut = 'echec'") === 1, 'l\'échec est tracé');
  reinit(); r = await sup.post('/api/superviseur/fournisseurs', { ...F, identifiant: 'sansmail@fournisseur.test', email: undefined }); verif(r.d.courriel.envoye === false && r.d.courriel.raison === 'sans_adresse' && appels.length === 0, 'sans adresse e-mail : aucun envoi, raison indiquée');
  reinit(); r = await sup.post('/api/superviseur/invitations/technicien', { nom: 'Tech Invité', identifiant: 'techinv@exemple.test', email: 'techinv@exemple.test' }); verif(r.s === 201 && r.d.courriel.envoye === true && appels[0].corps.to[0] === 'techinv@exemple.test', 'invitation d\'un technicien : e-mail envoyé');
  reinit(); r = await sup.post('/api/superviseur/invitations/superviseur', { nom: 'Sup Invité', identifiant: 'supinv@exemple.test', email: 'supinv@exemple.test' }); verif(r.s === 201 && r.d.courriel.envoye === true, 'invitation d\'un superviseur : e-mail envoyé');
  reinit(); r = await sup.post(`/api/superviseur/comptes/${r.d.id}/invitation`); verif(r.s === 201 && r.d.courriel.envoye === true && appels.length === 1, 'invitation renouvelée : nouvel e-mail avec le nouveau lien');
  reinit(); comportement = () => ({ status: 200, corps: { id: 'x' } });
  raw.prepare("UPDATE utilisateurs SET email = 'paula@exemple.test' WHERE identifiant = 'p2@test'").run(); await anon().post('/api/auth/mot-de-passe-oublie', { identifiant: 'p2@test' });
  verif(appels.length === 1 && appels[0].corps.to[0] === 'paula@exemple.test' && /#t=[a-f0-9]{64}/.test(appels[0].corps.text) && /60 minutes/.test(appels[0].corps.text) && nb("SELECT COUNT(*) AS n FROM courriels WHERE evenement = 'reinitialisation_mdp' AND charge IS NULL AND statut = 'envoye'") === 1, 'mot de passe oublié : lien envoyé par le nouveau service, jamais stocké'); }

console.log('10. Journal et confidentialité');
{ const j = JSON.stringify(tous('SELECT * FROM journal')) + JSON.stringify(tous('SELECT * FROM notifications')); verif(!j.includes(CLE) && !j.includes('@exemple.test'), 'ni clé API ni adresse e-mail dans le journal ni dans les notifications internes'); }
{ r = await sup.get('/api/superviseur/courriels'); verif(r.s === 200 && r.d.recents.every((x) => /^.\*\*\*@/.test(x.destinataire)) && !JSON.stringify(r.d).includes(CLE) && r.d.configure === true && r.d.comptes.envoye > 0, 'état des e-mails : adresses masquées, jamais de clé, compteurs par statut'); }
{ const T = await Courriel.purger(db); raw.exec("UPDATE courriels SET cree_le = datetime('now','-200 days') WHERE id IN (SELECT id FROM courriels LIMIT 3)"); const av = nb('SELECT COUNT(*) AS n FROM courriels'); await Courriel.purger(db); verif(nb('SELECT COUNT(*) AS n FROM courriels') === av - 3, 'purge : les lignes de plus de 180 jours (adresses comprises) sont supprimées'); void T; }

console.log('11. Avis sur une réservation');
raw.exec('DELETE FROM courriels'); reinit();
const AV = await annoncePubliee({ sup, tech }, { ref: 'LOT-AVIS-1', estimee: 300, annoncee: 200 });
r = await p1.post('/api/reservations', { annonce_id: AV.id, quantite: 4 }); const RC = r.d.reference;
r = await nouvelleResa(AV.id, { email: 'invite@exemple.test', nom: 'Invité Sans Compte' }); const RG = r.d.reference, CG = r.d.codeSuivi;
const avis = { note_generale: 4, note_qualite: 5, note_conformite: 4, note_quantites: 3, note_delais: 4, commentaire: 'Très bon lot' };
r = await p1.post(`/api/partenaire/reservations/${RC}/avis`, avis); verif(r.s === 409 && /livrée/.test(r.d.erreur), 'réservation non livrée : avis refusé');
await action(RC, 'confirmer'); r = await p1.post(`/api/partenaire/reservations/${RC}/avis`, avis); verif(r.s === 409, 'réservation confirmée mais non livrée : avis refusé');
r = await p1.get(`/api/partenaire/reservations/${RC}/avis`); verif(r.d.avis_possible === false && r.d.statut === 'confirmee', 'état avant livraison : avis pas encore possible');
await action(RC, 'livrer');
r = await p1.get(`/api/partenaire/reservations/${RC}/avis`); verif(r.s === 200 && r.d.avis_possible === true && r.d.avis_donne === false, 'après livraison : avis possible');
for (const [n, c] of [['note 0', { note_generale: 0 }], ['note 6', { note_generale: 6 }], ['note décimale', { note_generale: 4.5 }], ['note texte', { note_generale: 'excellent' }], ['note booléenne', { note_generale: true }], ['note générale absente', { note_qualite: 5 }], ['sous-note invalide', { note_generale: 4, note_delais: 9 }], ['problème sans description', { note_generale: 2, probleme: true }], ['problème description courte', { note_generale: 2, probleme: true, probleme_description: 'ab' }]]) {
  r = await p1.post(`/api/partenaire/reservations/${RC}/avis`, c); verif(r.s === 400, 'avis refusé : ' + n, JSON.stringify(r.d));
}
verif(nb('SELECT COUNT(*) AS n FROM avis_reservation') === 0, 'aucun avis partiel enregistré après les refus');
r = await p2.post(`/api/partenaire/reservations/${RC}/avis`, avis); verif(r.s === 404 && !/p1|Partenaire/.test(JSON.stringify(r.d)), 'un autre client ne peut pas évaluer cette réservation (404, rien révélé)');
r = await p2.get(`/api/partenaire/reservations/${RC}/avis`); verif(r.s === 404, 'ni consulter son état');
r = await anon().post(`/api/partenaire/reservations/${RC}/avis`, avis); verif(r.s === 401, 'visiteur : connexion requise');
r = await tech.post(`/api/partenaire/reservations/${RC}/avis`, avis); verif(r.s === 403, 'technicien : refusé');
r = await sup.post(`/api/partenaire/reservations/${RC}/avis`, avis); verif(r.s === 403, 'superviseur : ne donne pas d\'avis à la place d\'un client');
r = await p1.post(`/api/partenaire/reservations/${RC}/avis`, { ...avis, utilisateur_id: idDe('p2@test'), origine: 'code_suivi', reservation_id: 999, traite_le: '2020-01-01', cree_le: '2000-01-01' });
verif(r.s === 201, 'avis du propriétaire enregistré', JSON.stringify(r.d));
{ const l = un('SELECT * FROM avis_reservation'); verif(l.utilisateur_id === idDe('p1@test') && l.origine === 'compte' && l.traite_le === null && l.cree_le.startsWith(new Date().getUTCFullYear()) && l.note_generale === 4 && l.note_quantites === 3, 'auteur, origine et dates fixés par le serveur (valeurs du corps ignorées), notes enregistrées'); }
r = await p1.post(`/api/partenaire/reservations/${RC}/avis`, { ...avis, note_generale: 1 }); verif(r.s === 409, 'second avis pour la même réservation : refusé (même différent)');
r = await p1.get(`/api/partenaire/reservations/${RC}/avis`); verif(r.d.avis_donne === true && r.d.avis_possible === false, 'état après avis : déjà donné');
for (const m of ['put', 'patch']) { r = await p1[m](`/api/partenaire/reservations/${RC}/avis`, { note_generale: 1 }); verif(r.s === 404, `aucune route ${m.toUpperCase()} : un avis publié ne se modifie pas`); }
r = await p1.del(`/api/partenaire/reservations/${RC}/avis`); verif(r.s === 404, 'aucune route de suppression');
verif(leve('UPDATE avis_reservation SET note_generale = 1', 'AVIS_IMMUABLE') && leve("UPDATE avis_reservation SET commentaire = 'x'", 'AVIS_IMMUABLE') && leve('UPDATE avis_reservation SET utilisateur_id = 4', 'AVIS_IMMUABLE') && leve("UPDATE avis_reservation SET cree_le = '2000-01-01'", 'AVIS_IMMUABLE') && leve("UPDATE avis_reservation SET traite_le = datetime('now')", 'AVIS_IMMUABLE'), 'base : notes, commentaire, auteur, dates et « traité » (sans problème) ne peuvent plus être modifiés');
function leve(sql, motif, ...a) { try { raw.prepare(sql).run(...a); return false; } catch (e) { return new RegExp(motif).test(String(e.message)); } }
verif(leve("INSERT INTO avis_reservation(reservation_id,utilisateur_id,origine,note_generale) SELECT id, utilisateur_id, 'compte', 3 FROM reservations WHERE statut = 'en_attente' AND utilisateur_id IS NOT NULL LIMIT 1", 'AVIS_RESERVATION_INVALIDE') || nb("SELECT COUNT(*) AS n FROM reservations WHERE statut = 'en_attente' AND utilisateur_id IS NOT NULL") === 0, 'base : insertion directe d\'un avis sur une réservation non livrée refusée (si une telle réservation existe)');
{ const idG = un('SELECT id FROM reservations WHERE reference = ?', RG).id; await action(RG, 'confirmer'); await action(RG, 'livrer');
  verif(leve("INSERT INTO avis_reservation(reservation_id,utilisateur_id,origine,note_generale) VALUES (?, ?, 'compte', 3)", 'AVIS_RESERVATION_INVALIDE', idG, idDe('p2@test')), 'base : un compte ne peut pas évaluer la réservation d\'un client sans compte');
  verif(leve("INSERT INTO avis_reservation(reservation_id,utilisateur_id,origine,note_generale) VALUES (?, NULL, 'compte', 3)", 'CHECK', idG), 'base : origine « compte » sans utilisateur refusée');
  const idC = un('SELECT id FROM reservations WHERE reference = ?', RC).id;
  verif(leve("INSERT INTO avis_reservation(reservation_id,utilisateur_id,origine,note_generale) VALUES (?, ?, 'compte', 3)", 'UNIQUE', idC, idDe('p1@test')), 'base : un seul avis par réservation (UNIQUE)'); }
{ const idC = un('SELECT id FROM reservations WHERE reference = ?', RC).id; verif(leve("INSERT INTO avis_reservation(reservation_id,utilisateur_id,origine,note_generale) VALUES (?, ?, 'compte', 9)", 'CHECK', idC, idDe('p1@test')), 'base : note hors de 1 à 5 refusée'); }

console.log('12. Avis d\'un client SANS compte : référence + code de suivi');
r = await anon().post('/api/avis/reservation/verifier', { reference: RG, code: CG }); verif(r.s === 200 && r.d.avis_possible === true && r.d.titre && !('utilisateur_id' in r.d), 'référence + code corrects : état de la réservation (sans donnée personnelle)', JSON.stringify(r.d));
r = await anon().post('/api/avis/reservation', { reference: RG, code: 'FAUX99', ...avis }); verif(r.s === 404 && !un('SELECT 1 AS x FROM avis_reservation WHERE reservation_id = (SELECT id FROM reservations WHERE reference = ?)', RG), 'mauvais code : refusé, aucun avis');
r = await anon().post('/api/avis/reservation', { reference: RC, code: CG, ...avis }); verif(r.s === 404, 'code d\'une autre réservation : refusé');
{ const codeCompte = (await p1.post('/api/reservations', { annonce_id: AV.id, quantite: 1 })).d.codeSuivi; await action(un('SELECT reference FROM reservations ORDER BY id DESC LIMIT 1').reference, 'confirmer');
  r = await anon().post('/api/avis/reservation/verifier', { reference: un('SELECT reference FROM reservations ORDER BY id DESC LIMIT 1').reference, code: codeCompte }); verif(r.s === 403 && /connectez-vous/.test(r.d.erreur), 'réservation rattachée à un compte : l\'avis passe par la connexion, pas par le code'); }
{ const A2 = await annoncePubliee({ sup, tech }, { ref: 'LOT-AVIS-2', estimee: 100, annoncee: 50 }); const x = (await nouvelleResa(A2.id, {})).d;
  r = await anon().post('/api/avis/reservation', { reference: x.reference, code: x.codeSuivi, ...avis }); verif(r.s === 409 && /livrée/.test(r.d.erreur), 'client sans compte : réservation non livrée → avis refusé'); }
r = await anon().post('/api/avis/reservation', { reference: RG, code: CG, ...avis, note_generale: 7 }); verif(r.s === 400, 'note invalide refusée aussi sans compte');
r = await anon().post('/api/avis/reservation', { reference: RG, code: CG, ...avis, probleme: true, probleme_description: 'Quantité reçue inférieure à ce qui était réservé' });
verif(r.s === 201, 'avis du client sans compte, avec problème signalé', JSON.stringify(r.d));
{ const l = un('SELECT * FROM avis_reservation WHERE origine = \'code_suivi\''); verif(l.utilisateur_id === null && l.probleme === 1, 'origine « code_suivi », sans utilisateur'); }
r = await anon().post('/api/avis/reservation', { reference: RG, code: CG, ...avis }); verif(r.s === 409, 'second avis sans compte : refusé');
r = await anon().post('/api/avis/reservation/verifier', { reference: RG, code: CG }); verif(r.d.avis_donne === true && r.d.avis_possible === false, 'état : avis déjà donné');
{ const x = anon(); let derniers = []; for (let i = 0; i < 8; i++) derniers.push((await x.post('/api/avis/reservation/verifier', { reference: RC, code: 'ESSAI' + i })).s);
  verif(derniers.includes(429) && derniers.indexOf(429) <= 5, 'tentatives de devinette du code : bloquées au bout de quelques essais (429)', derniers.join(',')); }
verif(nb("SELECT COUNT(*) AS n FROM notifications WHERE evenement = 'avis_probleme' AND destinataire = 'superviseur'") === 1, 'le problème signalé alerte les superviseurs (notification interne)');
{ reinit(); await Courriel.traiter(db, env, { lot: 100 }); verif(appels.some((x) => x.corps.to[0] === 'superviseur@exemple.test' && /Problème signalé/.test(x.corps.subject)), 'et par e-mail'); }

console.log('13. Avis sur la plateforme');
r = await p1.post('/api/avis/plateforme', { note: 5, commentaire: 'Simple et rapide' }); verif(r.s === 201, 'client : avis enregistré', JSON.stringify(r.d));
r = await p1.post('/api/avis/plateforme', { note: 5, commentaire: 'Simple et rapide' }); verif(r.s === 409, 'avis identique dans la journée : refusé (409)');
r = await p1.post('/api/avis/plateforme', { note: 4 }); verif(r.s === 201, 'avis différent : accepté');
r = await p1.post('/api/avis/plateforme', { note: 3, probleme: true, probleme_description: 'La carte se charge lentement sur mon téléphone' }); verif(r.s === 201, 'signalement d\'un problème avec note');
r = await p1.post('/api/avis/plateforme', { note: 2 }); verif(r.s === 429, 'au plus 3 avis par compte et par 24 h : le 4ᵉ est refusé (429)');
for (const [n, c] of [['sans note', {}], ['note 0', { note: 0 }], ['note 6', { note: 6 }], ['note texte', { note: 'bien' }], ['problème sans description', { note: 3, probleme: true }]]) { r = await p2.post('/api/avis/plateforme', c); verif(r.s === 400, 'avis plateforme refusé : ' + n, JSON.stringify(r.d)); }
r = await p2.post('/api/avis/plateforme', { note: 4, utilisateur_id: idDe('p1@test'), role: 'superviseur', cree_le: '2000-01-01' });
verif(r.s === 201 && un('SELECT * FROM avis_plateforme WHERE id = ?', r.d.id).utilisateur_id === idDe('p2@test') && un('SELECT role FROM avis_plateforme WHERE id = ?', r.d.id).role === 'partenaire' && !un('SELECT cree_le FROM avis_plateforme WHERE id = ?', r.d.id).cree_le.startsWith('2000'), 'auteur, rôle et date fixés par le serveur (valeurs du corps ignorées)');
r = await tech.post('/api/avis/plateforme', { note: 5, commentaire: 'Pratique pour les prévisions' }); verif(r.s === 201, 'technicien : peut donner son avis');
{ const lien = (await sup.post('/api/superviseur/fournisseurs', { raison_sociale: 'Four Avis', nom: 'Four Avis', identifiant: 'four.avis@test.test' })).d.lien; await anon().post('/api/invitations/activer', { jeton: lien.split('#t=')[1], motDePasse: 'Fournisseur-Avis-12345' });
  const fa = await connecter('four.avis@test.test', 'Fournisseur-Avis-12345'); r = await fa.post('/api/avis/plateforme', { note: 4, commentaire: 'Espace clair' }); verif(r.s === 201 && un('SELECT role FROM avis_plateforme WHERE id = ?', r.d.id).role === 'fournisseur', 'fournisseur : peut donner son avis, rôle enregistré');
  r = await fa.post(`/api/partenaire/reservations/${RC}/avis`, avis); verif(r.s === 403, 'fournisseur : ne peut pas évaluer une réservation (403)'); }
r = await anon().post('/api/avis/plateforme', { note: 5 }); verif(r.s === 401, 'visiteur : connexion requise');
r = await sup.post('/api/avis/plateforme', { note: 5 }); verif(r.s === 403, 'superviseur : ne note pas sa propre plateforme (403)');
r = await p1.get('/api/avis/plateforme/mes-avis'); verif(r.s === 200 && r.d.length === 3 && r.d.every((x) => !('utilisateur_id' in x)), 'chacun ne voit que ses propres avis');
r = await p2.get('/api/avis/plateforme/mes-avis'); verif(r.d.length === 1, 'un autre compte ne voit pas ceux d\'autrui');
verif(leve('UPDATE avis_plateforme SET note = 1', 'AVIS_IMMUABLE') && leve("UPDATE avis_plateforme SET commentaire = 'x'", 'AVIS_IMMUABLE') && leve('UPDATE avis_plateforme SET utilisateur_id = 1', 'AVIS_IMMUABLE'), 'base : un avis sur la plateforme ne se modifie plus');
verif(leve("UPDATE avis_plateforme SET traite_le = datetime('now') WHERE probleme = 0", 'AVIS_IMMUABLE'), 'base : on ne « traite » pas un avis sans problème');
verif(leve("INSERT INTO avis_plateforme(utilisateur_id,role,note,probleme) VALUES (1,'x',3,1)", 'CHECK'), 'base : problème signalé sans description refusé');

console.log('14. Superviseur : consultation, statistiques séparées, traitement');
r = await sup.get('/api/superviseur/avis/synthese'); const S = r.d;
{ const pf = tous('SELECT note FROM avis_plateforme').map((x) => x.note), rs = tous('SELECT note_generale, note_qualite FROM avis_reservation');
  verif(S.plateforme.total === pf.length && Math.abs(S.plateforme.moyenne - pf.reduce((a, b) => a + b, 0) / pf.length) < 0.01, 'moyenne plateforme = calcul indépendant sur la base', JSON.stringify(S.plateforme));
  verif(S.reservations.total === rs.length && S.reservations.total === 2 && Math.abs(S.reservations.moyenne - rs.reduce((a, x) => a + x.note_generale, 0) / rs.length) < 0.01, 'moyenne des réservations = calcul indépendant', JSON.stringify(S.reservations));
  verif(S.plateforme.moyenne !== S.reservations.moyenne || S.plateforme.total !== S.reservations.total, 'statistiques plateforme et réservations séparées (jeux de données distincts)');
  verif(S.reservations.moyennes.qualite === 5 && S.reservations.moyennes.quantites === 3 && S.reservations.repartition['4'] === 2 && S.plateforme.repartition['5'] === 2, 'moyennes par critère et répartition par note');
  verif(S.reservations.livrees >= 2 && S.reservations.sans_avis === S.reservations.livrees - S.reservations.total, 'livraisons sans avis comptées'); }
verif(S.plateforme.problemes === 1 && S.plateforme.problemes_ouverts === 1 && S.reservations.problemes === 1 && S.reservations.problemes_ouverts === 1, 'problèmes signalés comptés séparément pour chaque famille');
verif(S.plateforme.par_role.some((x) => x.role === 'partenaire' && x.total === 4) && S.plateforme.par_role.some((x) => x.role === 'technicien') && S.plateforme.par_role.some((x) => x.role === 'fournisseur'), 'moyenne par type d\'utilisateur');
r = await sup.get('/api/superviseur/avis/plateforme'); verif(r.s === 200 && r.d.length === 6 && r.d.every((x) => x.auteur && x.role_libelle) && r.d.some((x) => x.commentaire === 'Simple et rapide'), 'liste des avis plateforme avec auteur, rôle et commentaire');
r = await sup.get('/api/superviseur/avis/plateforme?filtre=ouverts'); verif(r.d.length === 1 && r.d[0].probleme && /carte/.test(r.d[0].probleme_description), 'filtre « problèmes ouverts »');
r = await sup.get('/api/superviseur/avis/reservations'); verif(r.s === 200 && r.d.length === 2 && r.d.every((x) => x.reference && x.client && x.titre) && r.d.some((x) => x.origine === 'code_suivi' && x.client === 'Invité Sans Compte'), 'liste des avis réservations : référence, produit, client, origine');
verif(!JSON.stringify(r.d).includes('0707070') && !JSON.stringify(r.d).includes('suivi_hash'), 'aucun téléphone ni secret dans la liste des avis');
for (const [nom, c, att] of [['visiteur', anon(), 401], ['client', p1, 403], ['technicien', tech, 403]]) {
  const codes = []; for (const u of ['/api/superviseur/avis/synthese', '/api/superviseur/avis/plateforme', '/api/superviseur/avis/reservations']) codes.push((await c.get(u)).s); codes.push((await c.post('/api/superviseur/avis/plateforme/1/traiter')).s);
  verif(codes.every((s) => s === att), `consultation et traitement des avis fermés au ${nom}`, codes.join(','));
}
const idProb = un('SELECT id FROM avis_plateforme WHERE probleme = 1').id, idOk = un('SELECT id FROM avis_plateforme WHERE probleme = 0 LIMIT 1').id;
r = await sup.post(`/api/superviseur/avis/plateforme/${idOk}/traiter`); verif(r.s === 409, 'traiter un avis sans problème : refusé');
r = await sup.post(`/api/superviseur/avis/plateforme/${idProb}/traiter`); verif(r.s === 200 && un('SELECT traite_par FROM avis_plateforme WHERE id = ?', idProb).traite_par === idDe('sup@test'), 'problème marqué comme traité (qui, quand)');
r = await sup.post(`/api/superviseur/avis/plateforme/${idProb}/traiter`); verif(r.s === 409, 'déjà traité : refusé');
r = await sup.post('/api/superviseur/avis/plateforme/999999/traiter'); verif(r.s === 404, 'avis inexistant : 404');
r = await sup.post('/api/superviseur/avis/inconnu/1/traiter'); verif(r.s === 404, 'type d\'avis inconnu : route inexistante');
r = await sup.post(`/api/superviseur/avis/reservation/${un('SELECT id FROM avis_reservation WHERE probleme = 1').id}/traiter`); verif(r.s === 200, 'problème d\'une réservation marqué comme traité');
r = await sup.get('/api/superviseur/avis/synthese'); verif(r.d.plateforme.problemes_ouverts === 0 && r.d.reservations.problemes_ouverts === 0 && r.d.plateforme.problemes === 1, 'compteurs : ouverts 0, total conservé');
r = await sup.get('/api/superviseur/avis/plateforme?filtre=problemes'); verif(r.d.length === 1 && r.d[0].traite_le && r.d[0].traite_par, 'filtre « tous les problèmes » : le traité reste consultable');
r = await sup.get('/api/superviseur/pilotage'); verif(r.d.problemesAvisOuverts === 0, 'le tableau de bord reflète les problèmes d\'avis ouverts');
{ const j = JSON.stringify(tous('SELECT * FROM journal')); verif(j.includes('avis_plateforme') && j.includes('avis_reservation') && j.includes('avis_probleme_traite') && !j.includes('Simple et rapide') && !j.includes('Très bon lot') && !j.includes('La carte se charge'), 'avis journalisés sans jamais recopier les commentaires'); }

globalThis.fetch = vraiFetch;
bilan('Tests e-mails et avis');
