// Tests de la phase 6 : photos (R2 simulé), limitation par IP, notifications, diagnostic, maintenance, conservation des données à la migration.
// Lancer : node scripts/test-phase6.mjs
import { readFileSync } from 'node:fs';
import { creerHarnais } from './harnais.mjs';
import { creerD1 } from './d1-simule.mjs';
import * as N from '../src/notifications.js';
import { analyser } from '../src/images.js';

const fx = (n) => new Uint8Array(readFileSync(new URL('./fixtures/' + n, import.meta.url)));
const H = creerHarnais();
const { db, r2, env, Client, comptes, annoncePubliee, verif, bilan } = H;
const C = await comptes();
const { sup, tech, p1, p2 } = C;
const visiteur = () => new Client();
const IP = (a) => ({ 'CF-Connecting-IP': a });
const nbR2 = (prefixe = 'annonces/') => [...r2.objets.keys()].filter((k) => k.startsWith(prefixe)).length;
const n = async (sql, ...a) => (await db.prepare(sql).bind(...a).first()).n;

// =====================================================================================
// A. PHOTOS
// =====================================================================================
const A = await annoncePubliee(C, { ref: 'LOT-PH1', estimee: 500, annoncee: 300, titre: 'Alevins photos' });
const up = (c, id, champs, opts) => c.fichier('POST', `/api/superviseur/annonces/${id}/photos`, champs, opts);

let r = await up(sup, A.id, { grand: fx('photo.jpg'), mini: fx('mini.jpg') });
verif(r.s === 201 && r.d.photos.length === 1 && r.d.photos[0].principale === true, 'téléversement JPEG + miniature : 201, première photo = principale', JSON.stringify(r.d));
const P1 = r.d.id;
verif(nbR2() === 2, 'deux objets écrits dans R2 (grand + mini)');
verif((await db.prepare('SELECT photo_url FROM annonces WHERE id = ?').bind(A.id).first()).photo_url === `/api/photos/${P1}/mini`, 'photo_url historique synchronisée sur la photo principale');
let pub = await visiteur().get('/api/annonces/' + A.id);
verif(pub.s === 200 && pub.d.photos.length === 1 && pub.d.photos[0].mini === `/api/photos/${P1}/mini` && pub.d.photos[0].largeur === 640 && pub.d.photo_url === `/api/photos/${P1}/mini`, 'fiche publique : photos[] avec dimensions et chemins', JSON.stringify(pub.d.photos));
const liste = await visiteur().get('/api/annonces');
verif(liste.d.find((a) => a.id === A.id).photos.length === 1, 'catalogue public : photos présentes dans la liste');
let img = await visiteur().octets(`/api/photos/${P1}/grand`);
verif(img.s === 200 && img.h.get('Content-Type') === 'image/jpeg' && img.b.length === fx('photo.jpg').length && Buffer.compare(Buffer.from(img.b), Buffer.from(fx('photo.jpg'))) === 0, 'image publique servie telle quelle (octets identiques)');
verif(img.h.get('X-Content-Type-Options') === 'nosniff' && /sandbox/.test(img.h.get('Content-Security-Policy')) && /immutable/.test(img.h.get('Cache-Control')) && img.h.get('Cross-Origin-Resource-Policy') === 'same-origin', 'en-têtes : nosniff, CSP sandbox, cache immuable, CORP');
const mini = await visiteur().octets(`/api/photos/${P1}/mini`);
verif(mini.s === 200 && mini.b.length === fx('mini.jpg').length, 'variante mini servie (plus légère)');
const e304 = await visiteur().octets(`/api/photos/${P1}/grand`, { 'If-None-Match': img.h.get('ETag') });
verif(e304.s === 304, 'revalidation conditionnelle : 304');

// plusieurs photos, principale, remplacement, suppression
r = await up(sup, A.id, { grand: fx('photo.png'), mini: fx('mini.png') });
const P2 = r.d.id;
verif(r.s === 201 && r.d.photos.length === 2 && r.d.photos.find((p) => p.id === P2).principale === false, 'deuxième photo (PNG) ajoutée, non principale');
r = await sup.post(`/api/superviseur/photos/${P2}/principale`);
verif(r.s === 200 && r.d.photos[0].id === P2 && r.d.photos[0].principale && r.d.photos.filter((p) => p.principale).length === 1, 'changement de photo principale (une seule principale, listée en premier)');
verif((await db.prepare('SELECT photo_url FROM annonces WHERE id = ?').bind(A.id).first()).photo_url === `/api/photos/${P2}/mini`, 'photo_url suit la nouvelle principale');
r = await up(sup, A.id, { grand: fx('photo.webp'), mini: fx('mini.webp'), remplace: String(P2) });
const P3 = r.d.id;
verif(r.s === 201 && r.d.remplace === P2 && r.d.photos.length === 2 && r.d.photos.find((p) => p.id === P3).principale === true && !r.d.photos.some((p) => p.id === P2), 'remplacement : nouvelle photo, rang de principale conservé, ancienne retirée');
verif(nbR2() === 4, 'anciens objets R2 supprimés après remplacement (4 objets restants pour 2 photos)', String(nbR2()));
verif((await visiteur().octets(`/api/photos/${P2}/grand`)).s === 404, 'ancienne photo remplacée : 404');
r = await sup.del(`/api/superviseur/photos/${P3}`);
verif(r.s === 200 && r.d.photos.length === 1 && r.d.photos[0].id === P1 && r.d.photos[0].principale === true, 'suppression de la principale : la suivante est promue');
verif(nbR2() === 2, 'objets R2 de la photo supprimée effacés');
r = await sup.del(`/api/superviseur/photos/${P1}`);
verif(r.s === 200 && r.d.photos.length === 0 && nbR2() === 0, 'dernière photo supprimée : plus aucun objet R2');
verif((await db.prepare('SELECT photo_url FROM annonces WHERE id = ?').bind(A.id).first()).photo_url === null, 'photo_url remise à vide');
pub = await visiteur().get('/api/annonces/' + A.id);
verif(pub.s === 200 && pub.d.photos.length === 0 && !pub.d.photo_url, 'annonce sans photo : fonctionne normalement');
const resaSansPhoto = await visiteur().post('/api/reservations', { annonce_id: A.id, quantite: 2, nom: 'Client Sans Photo', telephone: '0501020399' });
verif(resaSansPhoto.s === 201, 'réservation possible sur une annonce sans photo');
verif((await sup.del(`/api/superviseur/photos/${P1}`)).s === 404, 'suppression d\'une photo inexistante : 404');

// adresse saisie à la main (compat.) conservée quand on ajoute puis retire une photo téléversée
await sup.patch(`/api/superviseur/annonces/${A.id}`, { photo_url: '/img/logo-fleurichamps-480.webp' });
r = await up(sup, A.id, { grand: fx('photo.jpg'), mini: fx('mini.jpg') });
await sup.del(`/api/superviseur/photos/${r.d.id}`);
verif((await db.prepare('SELECT photo_url FROM annonces WHERE id = ?').bind(A.id).first()).photo_url === '/img/logo-fleurichamps-480.webp', 'adresse /img/… saisie à la main non écrasée');

// validations de contenu
const rejet = async (nom, champs, statut, opts) => { const x = await up(sup, A.id, champs, opts); verif(x.s === statut, 'refus : ' + nom, `${x.s} ${x.d.erreur || ''}`); return x; };
await rejet('texte déguisé en image', { grand: new TextEncoder().encode('ceci n\'est pas une image '.repeat(50)) }, 415);
await rejet('SVG', { grand: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') }, 415);
await rejet('GIF', { grand: new Uint8Array([...new TextEncoder().encode('GIF89a'), ...new Array(200).fill(0)]) }, 415);
await rejet('JPEG tronqué', { grand: fx('photo.jpg').subarray(0, 3000) }, 415);
await rejet('JPEG avec données ajoutées après la fin', { grand: new Uint8Array([...fx('photo.jpg'), ...new TextEncoder().encode('<?php system($_GET[0]); ?>')]) }, 415);
await rejet('PNG avec données ajoutées', { grand: new Uint8Array([...fx('photo.png'), 1, 2, 3]) }, 415);
const polyglotte = fx('photo.jpg').slice(); // commentaire JPEG contenant du script, structure par ailleurs valide
const com = new TextEncoder().encode('<script>alert(1)</script>');
const avecCom = new Uint8Array([...polyglotte.subarray(0, 2), 0xff, 0xfe, 0, com.length + 2, ...com, ...polyglotte.subarray(2)]);
await rejet('JPEG valide contenant du script', { grand: avecCom }, 415);
const grosPng = fx('photo.png').slice(); new DataView(grosPng.buffer).setUint32(16, 5000); new DataView(grosPng.buffer).setUint32(20, 5000);
await rejet('dimensions excessives (5000×5000)', { grand: grosPng }, 413);
await rejet('fichier trop lourd', { grand: new Uint8Array([...fx('photo.jpg').subarray(0, 7362), ...new Array(1_600_000).fill(0), 0xff, 0xd9]) }, 413);
await rejet('champ photo absent', { mini: fx('mini.jpg') }, 400);
await rejet('miniature d\'un autre format', { grand: fx('photo.jpg'), mini: fx('mini.png') }, 400);
await rejet('miniature trop grande (3000×2000 > 800 px)', { grand: fx('photo.jpg'), mini: fx('grande.jpg') }, 413);
await rejet('Content-Length absent', { grand: fx('photo.jpg') }, 411, { longueur: null });
await rejet('envoi annoncé trop volumineux', { grand: fx('photo.jpg') }, 413, { longueur: 5_000_000 });
await rejet('remplacement d\'une photo inexistante', { grand: fx('photo.jpg'), remplace: '99999' }, 404);
verif(nbR2() === 0, 'aucun objet R2 laissé par les envois refusés');
const jsonEnvoi = await sup.post(`/api/superviseur/annonces/${A.id}/photos`, { grand: 'x' });
verif(jsonEnvoi.s === 415, 'envoi non multipart refusé (415)');

// permissions et origine
verif((await up(p1, A.id, { grand: fx('photo.jpg') })).s === 403, 'partenaire : téléversement interdit (403)');
verif((await up(tech, A.id, { grand: fx('photo.jpg') })).s === 403, 'technicien : téléversement interdit (403)');
verif((await up(visiteur(), A.id, { grand: fx('photo.jpg') })).s === 401, 'visiteur : téléversement interdit (401)');
verif((await p1.del('/api/superviseur/photos/1')).s === 403 && (await visiteur().del('/api/superviseur/photos/1')).s === 401, 'suppression : 403 partenaire, 401 visiteur');
verif((await up(sup, A.id, { grand: fx('photo.jpg') }, { entetes: { Origin: 'https://autre-site.example' } })).s === 403, 'téléversement depuis une autre origine refusé (403)');
verif((await sup.del('/api/superviseur/photos/1', { Origin: 'https://autre-site.example' })).s === 403, 'suppression depuis une autre origine refusée (403)');
verif((await up(sup, A.id, { grand: fx('photo.jpg') }, { entetes: { Origin: 'pas une url' } })).s === 403, 'Origin illisible : 403 (et non une erreur 500)');

// visibilité d'une annonce non publiée
const Prop = await tech.post('/api/lots', { produit_id: 1, reference: 'LOT-PH2' });
await tech.post('/api/previsions', { lot_id: Prop.d.id, qte_estimee: 100, date_dispo_prevue: '2027-04-01' });
const brouillon = await tech.post('/api/propositions', { lot_id: Prop.d.id, titre: 'Annonce non publiée', qte_annoncee: 50 });
r = await up(sup, brouillon.d.id, { grand: fx('photo.jpg'), mini: fx('mini.jpg') });
const PB = r.d.id;
verif(r.s === 201, 'photo ajoutée à une annonce encore « proposée »');
verif((await visiteur().octets(`/api/photos/${PB}/grand`)).s === 404 && (await p1.octets(`/api/photos/${PB}/mini`)).s === 404, 'annonce non publiée : photo invisible du public et des partenaires');
verif((await tech.octets(`/api/photos/${PB}/mini`)).s === 200 && (await sup.octets(`/api/photos/${PB}/grand`)).s === 200, 'annonce non publiée : photo visible du technicien et du superviseur');
verif((await visiteur().get('/api/annonces')).d.every((a) => a.id !== brouillon.d.id), 'annonce non publiée absente du catalogue');
await sup.post(`/api/superviseur/annonces/${brouillon.d.id}/statut`, { action: 'cloturer' });
verif((await up(sup, brouillon.d.id, { grand: fx('photo.jpg') })).s === 409, 'annonce clôturée : téléversement refusé (409)');

// maximum par annonce
const M8 = await annoncePubliee(C, { ref: 'LOT-PH3', estimee: 100, annoncee: 50, titre: 'Annonce 8 photos' });
for (let i = 0; i < 8; i++) await up(sup, M8.id, { grand: fx('photo.jpg'), mini: fx('mini.jpg') });
const avant = nbR2();
r = await up(sup, M8.id, { grand: fx('photo.jpg'), mini: fx('mini.jpg') });
verif(r.s === 409 && /8/.test(r.d.erreur) && nbR2() === avant, '9ᵉ photo refusée (409) sans laisser d\'objet R2', `${r.s} ${nbR2()} vs ${avant}`);
verif((await n('SELECT COUNT(*) AS n FROM annonce_photos WHERE annonce_id = ? AND principale = 1', M8.id)) === 1, 'une seule photo principale (index unique partiel)');
r = await up(sup, M8.id, { grand: fx('photo.png'), mini: fx('mini.png'), principale: '1' });
verif(r.s === 409 && (await n('SELECT COUNT(*) AS n FROM annonce_photos WHERE annonce_id = ? AND principale = 1', M8.id)) === 1, 'refus à 8 photos : la photo principale existante n\'est pas perdue');

// pannes R2
r2.panne = true;
r = await up(sup, A.id, { grand: fx('photo.jpg'), mini: fx('mini.jpg') });
verif(r.s === 502 && (await n('SELECT COUNT(*) AS n FROM annonce_photos WHERE annonce_id = ?', A.id)) === 0, 'R2 indisponible : erreur claire (502), aucune référence enregistrée');
r2.panne = false;
r = await up(sup, A.id, { grand: fx('photo.jpg'), mini: fx('mini.jpg') });
const PD = r.d.id;
r2.panneSuppression = true;
const cles = (await db.prepare('SELECT cle_grand, cle_mini FROM annonce_photos WHERE id = ?').bind(PD).first());
r = await sup.del(`/api/superviseur/photos/${PD}`);
verif(r.s === 200 && (await n('SELECT COUNT(*) AS n FROM r2_a_purger')) === 2 && r2.objets.has(cles.cle_grand), 'suppression R2 en échec : photo retirée de la base, objets mis en file de purge');
r2.panneSuppression = false;
const mt = await sup.post('/api/superviseur/maintenance');
verif(mt.s === 200 && mt.d.photos.purgees === 2 && !r2.objets.has(cles.cle_grand) && (await n('SELECT COUNT(*) AS n FROM r2_a_purger')) === 0, 'maintenance : objets en file de purge supprimés de R2', JSON.stringify(mt.d));
// objets orphelins
r2.objets.set('annonces/999/orphelin-ancien.jpg', { octets: new Uint8Array([1]), uploaded: new Date(Date.now() - 2 * 3600_000), etag: '"o"' });
r2.objets.set('annonces/999/orphelin-recent.jpg', { octets: new Uint8Array([1]), uploaded: new Date(), etag: '"r"' });
const mt2 = await sup.post('/api/superviseur/maintenance');
verif(mt2.d.photos.orphelins === 1 && !r2.objets.has('annonces/999/orphelin-ancien.jpg') && r2.objets.has('annonces/999/orphelin-recent.jpg'), 'objet orphelin ancien supprimé, orphelin récent (téléversement en cours) conservé', JSON.stringify(mt2.d));
r2.objets.delete('annonces/999/orphelin-recent.jpg');
// R2 non lié
const envSansR2 = { ...env, PHOTOS: undefined };
const w = (await import('../src/index.js')).default;
const resp = await w.fetch(new Request('https://t.local/api/photos/1/mini'), envSansR2);
verif(resp.status === 503, 'binding R2 absent : 503 explicite');

// =====================================================================================
// B. LIMITATION PAR IP (les limites par IP ne s'appliquent que lorsque Cloudflare fournit l'IP)
// =====================================================================================
// Connexion : un tiers ne peut plus verrouiller le compte d'autrui depuis une autre connexion
const mauvais = (ip, id = 'p1@test') => visiteur().post('/api/auth/connexion', { identifiant: id, motDePasse: 'mauvais' }, IP(ip));
for (let i = 0; i < 5; i++) await mauvais('203.0.113.7');
verif((await mauvais('203.0.113.7')).s === 429, 'connexion : la 6ᵉ erreur depuis la même IP est bloquée (429)');
const legit = await visiteur().post('/api/auth/connexion', { identifiant: 'p1@test', motDePasse: 'motdepasse1' }, IP('198.51.100.20'));
verif(legit.s === 200, 'connexion : le vrai titulaire se connecte malgré l\'attaque (autre IP)');
const bloqueIp = await visiteur().post('/api/auth/connexion', { identifiant: 'p1@test', motDePasse: 'motdepasse1' }, IP('203.0.113.7'));
verif(bloqueIp.s === 429, 'connexion : l\'IP fautive reste bloquée même avec le bon mot de passe pendant 15 min');
for (let i = 0; i < 20; i++) await mauvais('203.0.113.9', 'inconnu' + i + '@x.y');
verif((await mauvais('203.0.113.9', 'autre@x.y')).s === 429, 'connexion : 20 échecs depuis une IP (identifiants variés) → IP bloquée');
// Sans IP (hors Cloudflare) : comportement historique conservé
for (let i = 0; i < 5; i++) await visiteur().post('/api/auth/connexion', { identifiant: 'p2@test', motDePasse: 'mauvais' });
verif((await visiteur().post('/api/auth/connexion', { identifiant: 'p2@test', motDePasse: 'motdepasse2' })).s === 429, 'sans IP : blocage par identifiant conservé (comportement de la phase 5)');

// Suivi public
const S = await annoncePubliee(C, { ref: 'LOT-LIM', estimee: 5000, annoncee: 4000, titre: 'Annonce limites' });
const resa = (await visiteur().post('/api/reservations', { annonce_id: S.id, quantite: 3, nom: 'Cliente Suivi', telephone: '0501020311' }, IP('192.0.2.50'))).d;
const suivi = (ip, code) => visiteur().post('/api/suivi', { reference: resa.reference, code }, IP(ip));
for (let i = 0; i < 5; i++) await suivi('203.0.113.77', 'FAUX-CODE');
verif((await suivi('203.0.113.77', 'FAUX-CODE')).s === 429, 'suivi : un tiers bloqué après 5 essais depuis son IP');
const vrai = await suivi('192.0.2.50', resa.codeSuivi);
verif(vrai.s === 200 && vrai.d.reference === resa.reference, 'suivi : le vrai client consulte sa réservation malgré l\'attaque (autre IP)');
verif((await suivi('203.0.113.77', resa.codeSuivi)).s === 429, 'suivi : l\'IP fautive reste bloquée');
for (let i = 0; i < 20; i++) await visiteur().post('/api/suivi', { reference: 'R-AAAA' + (i % 9 + 1) + 'A', code: 'X' }, IP('203.0.113.88'));
verif((await visiteur().post('/api/suivi', { reference: 'R-ZZZZZ2', code: 'X' }, IP('203.0.113.88'))).s === 429, 'suivi : 20 échecs depuis une IP (références variées) → IP bloquée');
// plafond par référence contre la force brute distribuée
for (let i = 0; i < 100; i++) await db.prepare('INSERT INTO tentatives_connexion(identifiant) VALUES (?)').bind('suivi:' + resa.reference).run();
verif((await suivi('192.0.2.51', resa.codeSuivi)).s === 429, 'suivi : plafond de 100 échecs/15 min par référence (force brute distribuée)');
await db.prepare("DELETE FROM tentatives_connexion WHERE identifiant = ?").bind('suivi:' + resa.reference).run();

// Réservation : limite par connexion, réglable, sans effet hors Cloudflare
await sup.put('/api/superviseur/parametres', { limite_reservations_ip_heure: '3' });
const rIp = (ip, tel) => visiteur().post('/api/reservations', { annonce_id: S.id, quantite: 1, nom: 'Client IP', telephone: tel }, IP(ip));
for (let i = 0; i < 3; i++) await rIp('203.0.113.100', '05010203' + (20 + i));
const bloque = await rIp('203.0.113.100', '0501020330');
verif(bloque.s === 429 && /connexion/.test(bloque.d.erreur), 'réservation : 4ᵉ demande en 1 h depuis la même IP refusée (limite réglée à 3)', JSON.stringify(bloque.d));
verif((await rIp('203.0.113.101', '0501020331')).s === 201, 'réservation : une autre IP n\'est pas affectée');
await sup.put('/api/superviseur/parametres', { limite_reservations_ip_heure: '50' });
verif((await rIp('203.0.113.100', '0501020332')).s === 201, 'réservation : limite relevée par le superviseur → l\'IP peut de nouveau réserver');
for (let i = 0; i < 6; i++) await visiteur().post('/api/reservations', { annonce_id: S.id, quantite: 1, nom: 'Sans IP', telephone: '05010204' + (10 + i) });
verif((await n("SELECT COUNT(*) AS n FROM reservations r JOIN reservation_contacts c ON c.reservation_id = r.id WHERE c.nom = 'Sans IP'")) >= 5, 'réservation sans IP connue : pas de limite par IP (hors Cloudflare)');
verif((await sup.put('/api/superviseur/parametres', { limite_reservations_ip_heure: '0' })).s === 400 && (await sup.put('/api/superviseur/parametres', { limite_reservations_ip_heure: 'abc' })).s === 400, 'limite par IP : valeurs invalides refusées');
await sup.put('/api/superviseur/parametres', { limite_reservations_ip_heure: '' });
// Inscription
for (let i = 0; i < 10; i++) await visiteur().post('/api/auth/inscription', { nom: 'Spam ' + i, identifiant: 'spam' + i + '@x.fr', motDePasse: 'motdepasse1' }, IP('203.0.113.200'));
verif((await visiteur().post('/api/auth/inscription', { nom: 'Spam 11', identifiant: 'spam11@x.fr', motDePasse: 'motdepasse1' }, IP('203.0.113.200'))).s === 429, 'inscription : 11ᵉ inscription en 1 h depuis la même IP refusée');
// L'adresse IP n'est jamais stockée en clair
verif((await n("SELECT COUNT(*) AS n FROM limites WHERE cle LIKE '%203.0.113%' OR cle LIKE '%192.0.2.%'")) === 0, 'adresses IP absentes de la base (empreintes salées seulement)');
// Purge
await db.prepare("INSERT INTO limites(portee,cle,cree_le) VALUES ('login-ip','vieux',datetime('now','-2 days'))").run();
await db.prepare("INSERT INTO tentatives_connexion(identifiant,cree_le) VALUES ('vieux',datetime('now','-2 days'))").run();
await db.prepare("INSERT INTO sessions(jeton_hash,utilisateur_id,expire_le) VALUES ('expiree',1,datetime('now','-1 day'))").run();
const mt3 = await sup.post('/api/superviseur/maintenance');
verif(mt3.d.purge.limites >= 1 && mt3.d.purge.tentatives >= 1 && mt3.d.purge.sessions >= 1 && (await n("SELECT COUNT(*) AS n FROM sessions WHERE jeton_hash = 'expiree'")) === 0, 'maintenance : compteurs, tentatives et sessions expirés purgés', JSON.stringify(mt3.d.purge));
verif((await n("SELECT COUNT(*) AS n FROM sessions WHERE expire_le > datetime('now')")) >= 1, 'maintenance : les sessions valides sont conservées');

// =====================================================================================
// C. NOTIFICATIONS
// =====================================================================================
const NT = await annoncePubliee(C, { ref: 'LOT-NT', estimee: 1000, annoncee: 800, titre: 'Annonce notifications' });
const dest = (d, ev) => n('SELECT COUNT(*) AS n FROM notifications WHERE destinataire = ? AND evenement = ? AND canal = \'interne\'', d, ev);
const rp = await p1.post('/api/reservations', { annonce_id: NT.id, quantite: 10, nom: 'Partenaire Un', telephone: '0707070701' });
const ref = rp.d.reference;
verif(await dest('superviseur', 'nouvelle_demande') >= 1, 'nouvelle réservation → notification interne au superviseur');
let box = await sup.get('/api/superviseur/notifications');
verif(box.s === 200 && box.d.non_lues >= 1 && box.d.notifications.some((x) => x.evenement === 'nouvelle_demande' && x.reference === ref && /examiner/.test(x.texte)), 'boîte du superviseur : événement lisible, avec référence');
const SANS_COORD = JSON.stringify((await db.prepare('SELECT charge FROM notifications').all()).results);
verif(!/0707070701|0501020311|Cliente Suivi/.test(SANS_COORD), 'aucune coordonnée client dans les notifications enregistrées');
await sup.post(`/api/superviseur/reservations/${ref}/action`, { action: 'confirmer' });
verif(await dest('client:' + ref, 'reservation_confirmee') === 1 && await dest('partenaire:' + (await n("SELECT id AS n FROM utilisateurs WHERE identifiant = 'p1@test'")), 'reservation_confirmee') === 1, 'confirmation → client + espace du partenaire');
await sup.post(`/api/superviseur/reservations/${ref}/action`, { action: 'disponible' });
await sup.post(`/api/superviseur/reservations/${ref}/action`, { action: 'disponible' });
verif(await dest('client:' + ref, 'produit_disponible') === 1, 'produit disponible signalé deux fois → une seule notification (pas de doublon)');
await sup.post(`/api/superviseur/reservations/${ref}/action`, { action: 'livrer' });
verif(await dest('client:' + ref, 'reservation_livree') === 1, 'livraison → notification');
const rr = (await p1.post('/api/reservations', { annonce_id: NT.id, quantite: 5, nom: 'Partenaire Un', telephone: '0707070701' })).d.reference;
await sup.post(`/api/superviseur/reservations/${rr}/action`, { action: 'rejeter', motif: 'Stock réservé' });
verif(await dest('client:' + rr, 'reservation_rejetee') === 1, 'rejet → notification');
const ra = (await p1.post('/api/reservations', { annonce_id: NT.id, quantite: 5, nom: 'Partenaire Un', telephone: '0707070701' })).d.reference;
await p1.post(`/api/partenaire/reservations/${ra}/annuler`);
verif(await dest('client:' + ra, 'reservation_annulee') === 1 && (await sup.get('/api/superviseur/notifications')).d.notifications.some((x) => x.evenement === 'reservation_annulee' && x.reference === ra && /partenaire a annulé/.test(x.texte)), 'annulation par le partenaire → client, partenaire ET superviseur');
const rc = (await visiteur().post('/api/reservations', { annonce_id: NT.id, quantite: 4, nom: 'Client Anonyme', telephone: '0501020388' })).d.reference;
await sup.post(`/api/superviseur/reservations/${rc}/action`, { action: 'annuler', motif: 'Demande du client' });
verif(await dest('client:' + rc, 'reservation_annulee') === 1 && await n("SELECT COUNT(*) AS n FROM notifications WHERE destinataire LIKE 'partenaire:%' AND charge LIKE ?", '%' + rc + '%') === 0, 'annulation par le superviseur d\'une demande sans compte : pas de boîte partenaire');
// corrections successives (A → B → A) : trois notifications distinctes
const rk = (await visiteur().post('/api/reservations', { annonce_id: NT.id, quantite: 6, nom: 'Client K', telephone: '0501020377' })).d.reference;
for (const q of [7, 6, 7]) await sup.post(`/api/superviseur/reservations/${rk}/action`, { action: 'corriger', quantite: q, motif: 'ajustement' });
verif(await dest('client:' + rk, 'quantite_modifiee') === 3, 'corrections A→B→A : chaque correction est notifiée');
// boîtes
box = await p1.get('/api/partenaire/notifications');
verif(box.s === 200 && box.d.notifications.length >= 4 && box.d.notifications.every((x) => !/Client Anonyme/.test(JSON.stringify(x))), 'boîte du partenaire : ses propres événements');
verif((await p2.get('/api/partenaire/notifications')).d.notifications.length === 0, 'un autre partenaire ne voit pas ces notifications');
verif((await tech.get('/api/superviseur/notifications')).s === 403 && (await visiteur().get('/api/partenaire/notifications')).s === 401, 'technicien refusé (403), visiteur refusé (401)');
await p1.post('/api/partenaire/notifications/lues');
verif((await p1.get('/api/partenaire/notifications')).d.non_lues === 0, 'marquage « lues » du partenaire');
await sup.post('/api/superviseur/notifications/lues');
verif((await sup.get('/api/superviseur/notifications')).d.non_lues === 0, 'marquage « lues » du superviseur');

// File externe : refusée tant qu'aucun fournisseur n'est branché ; testée avec un faux fournisseur injecté
let rep = await sup.put('/api/superviseur/parametres', { notif_canal_externe: 'sms' });
verif(rep.s === 409 && /fournisseur/.test(rep.d.erreur), 'canal externe : activation refusée tant qu\'aucun fournisseur n\'est branché');
verif((await sup.put('/api/superviseur/parametres', { notif_canal_externe: 'telegram' })).s === 400, 'canal externe inconnu refusé');
const envoyes = [];
let panne = true;
N.fournisseurs.sms = async (notif) => { if (panne) throw new Error('fournisseur injoignable (simulation)'); envoyes.push({ tel: notif.telephone, msg: notif.message }); };
rep = await sup.put('/api/superviseur/parametres', { notif_canal_externe: 'sms' });
verif(rep.s === 200, 'canal externe : activé une fois un fournisseur branché');
const rx = (await visiteur().post('/api/reservations', { annonce_id: NT.id, quantite: 2, nom: 'Client SMS', telephone: '0501020366' })).d.reference;
await sup.post(`/api/superviseur/reservations/${rx}/action`, { action: 'confirmer' });
verif(await n("SELECT COUNT(*) AS n FROM notifications WHERE canal = 'sms' AND statut = 'a_envoyer'") === 1, 'événement client → une ligne dans la file SMS (pas pour le superviseur)');
let m1 = await sup.post('/api/superviseur/maintenance');
let ligne = await db.prepare("SELECT statut, tentatives, derniere_erreur FROM notifications WHERE canal = 'sms'").first();
verif(ligne.statut === 'a_envoyer' && ligne.tentatives === 1 && /injoignable/.test(ligne.derniere_erreur), 'échec d\'envoi : tentative comptée, erreur conservée, nouvel essai prévu', JSON.stringify(ligne));
panne = false;
await sup.post('/api/superviseur/maintenance');
await sup.post('/api/superviseur/maintenance');
ligne = await db.prepare("SELECT statut, tentatives FROM notifications WHERE canal = 'sms'").first();
verif(ligne.statut === 'envoye' && envoyes.length === 1 && envoyes[0].tel === '+2250501020366' && /confirmée/.test(envoyes[0].msg), 'envoi réussi une seule fois (pas de doublon malgré plusieurs exécutions)', JSON.stringify([ligne, envoyes]));
panne = true;
await sup.post(`/api/superviseur/reservations/${rx}/action`, { action: 'livrer' });
for (let i = 0; i < 7; i++) await sup.post('/api/superviseur/maintenance');
ligne = await db.prepare("SELECT statut, tentatives, derniere_erreur FROM notifications WHERE canal = 'sms' AND evenement = 'reservation_livree'").first();
verif(ligne.statut === 'echec' && ligne.tentatives === 5, 'après 5 échecs : statut « echec » conservé avec sa trace (plus de nouvel essai)', JSON.stringify(ligne));
// un réservation ne doit jamais échouer à cause des notifications
await db.prepare('DROP INDEX ux_notif_unique').run();
await db.prepare('ALTER TABLE notifications RENAME TO notifications_x').run();
verif((await visiteur().post('/api/reservations', { annonce_id: NT.id, quantite: 1, nom: 'Client Resilient', telephone: '0501020355' })).s === 201, 'table de notifications indisponible : la réservation aboutit quand même');
await db.prepare('ALTER TABLE notifications_x RENAME TO notifications').run();
await db.prepare("CREATE UNIQUE INDEX ux_notif_unique ON notifications(canal, destinataire, evenement, cle_unique) WHERE cle_unique IS NOT NULL").run();
delete N.fournisseurs.sms;
await sup.put('/api/superviseur/parametres', { notif_canal_externe: '' });

// =====================================================================================
// D. DIAGNOSTIC D'ENVIRONNEMENT ET SURVEILLANCE
// =====================================================================================
let dg = await sup.get('/api/superviseur/diagnostic', IP('198.51.100.1'));
verif(dg.s === 200 && dg.d.schema.ok === true && dg.d.schema.manquants.length === 0, 'diagnostic : schéma complet (tables, déclencheurs, index, vues)', JSON.stringify(dg.d.schema));
verif(dg.d.r2.lie === true && dg.d.r2.aller_retour === true && nbR2('diagnostic/') === 0, 'diagnostic : aller-retour R2 réussi, objet de test supprimé');
verif(dg.d.ip_visible === true && dg.d.secrets.IP_SALT === false, 'diagnostic : IP visible, secret IP_SALT signalé absent (aucune valeur divulguée)');
verif(!/IP_SALT\"\s*:\s*\"/.test(JSON.stringify(dg.d)), 'diagnostic : aucune valeur de secret dans la réponse');
verif(Array.isArray(dg.d.echecs_24h) && dg.d.echecs_24h.some((x) => x.type === 'limite_ip'), 'surveillance : échecs de réservation comptés par type (limite IP vue)', JSON.stringify(dg.d.echecs_24h));
await visiteur().post('/api/reservations', { annonce_id: NT.id, quantite: 99999, nom: 'Trop Gros', telephone: '0501020344' });
dg = await sup.get('/api/superviseur/diagnostic');
verif(dg.d.echecs_24h.some((x) => x.type === 'stock_ou_annonce' && x.n >= 1), 'surveillance : refus pour stock insuffisant comptés');
await db.prepare('DROP TRIGGER trg_lot_stock_ins').run();
dg = await sup.get('/api/superviseur/diagnostic');
verif(dg.d.schema.ok === false && dg.d.schema.manquants.includes('trigger:trg_lot_stock_ins'), 'diagnostic : un déclencheur manquant est détecté');
env.PHOTOS = undefined;
dg = await sup.get('/api/superviseur/diagnostic');
verif(dg.d.r2.lie === false, 'diagnostic : binding R2 absent détecté');
env.PHOTOS = r2;
verif((await tech.get('/api/superviseur/diagnostic')).s === 403 && (await p1.post('/api/superviseur/maintenance')).s === 403, 'diagnostic et maintenance : superviseur uniquement');
// erreurs Worker comptées
const casse = await w.fetch(new Request('https://t.local/api/annonces'), { ...env, DB: { prepare: () => { throw new Error('boum'); }, batch: async () => { throw new Error('boum'); } } });
verif(casse.status === 500 && !/boum/.test(await casse.text()), 'erreur interne : réponse 500 sans détail technique');

// =====================================================================================
// E. MIGRATIONS : ordre, conservation des données, requalification des anciennes notifications
// =====================================================================================
const vieux = creerD1({ jusqua: 3 }); // base de la phase 5 : migrations 0001 à 0003
const raw = vieux.raw;
raw.exec("INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel) VALUES ('s','Sup',3,'h','s'),('t','Tec',2,'h','s')");
raw.exec("INSERT INTO lots(filiere_id,produit_id,reference) VALUES (1,1,'LOT-V')");
raw.exec("INSERT INTO previsions(lot_id,qte_estimee,qte_annoncable) VALUES (1,100,90)");
raw.exec("INSERT INTO annonces(filiere_id,produit_id,lot_id,titre,unite,qte_annoncee,statut,photo_url) VALUES (1,1,1,'Annonce ancienne','unité',80,'publiee','/img/logo-fleurichamps-480.webp')");
raw.exec("INSERT INTO reservations(reference,annonce_id,lot_id,quantite,statut) VALUES ('R-OLDAAA',1,1,5,'en_attente')");
raw.exec("UPDATE annonces SET qte_bloquee = 5 WHERE id = 1");
raw.exec("INSERT INTO reservation_contacts(reservation_id,nom,telephone) VALUES (1,'Ancien Client','+2250707070707')");
raw.exec("INSERT INTO notifications(destinataire,canal,evenement,charge) VALUES ('superviseur','email','nouvelle_demande','{}'),('client:R-OLDAAA','email','reservation_confirmee','{}')");
raw.exec("INSERT INTO parametres(cle,valeur) VALUES ('contact_telephone','+2250707070707')");
const comptesAvant = ['utilisateurs', 'lots', 'previsions', 'annonces', 'reservations', 'reservation_contacts', 'notifications', 'parametres', 'statuts_historique', 'journal'].map((t) => [t, raw.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]);
const fs = await import('node:fs');
raw.exec(fs.readFileSync(new URL('../migrations/0004_phase6.sql', import.meta.url), 'utf8'));
const comptesApres = comptesAvant.map(([t]) => [t, raw.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]);
verif(JSON.stringify(comptesAvant) === JSON.stringify(comptesApres), 'migration 0004 sur une base de phase 5 : aucune ligne perdue', JSON.stringify([comptesAvant, comptesApres]));
verif(raw.prepare("SELECT photo_url, qte_bloquee FROM annonces WHERE id = 1").get().photo_url === '/img/logo-fleurichamps-480.webp' && raw.prepare("SELECT telephone FROM reservation_contacts").get().telephone === '+2250707070707', 'données existantes inchangées (photo, coordonnées)');
verif(raw.prepare("SELECT COUNT(*) AS n FROM notifications WHERE canal = 'interne' AND statut = 'recue'").get().n === 2, 'anciennes notifications « à envoyer » (jamais envoyées) requalifiées en notifications internes');
verif(raw.prepare("SELECT COUNT(*) AS n FROM role_permissions WHERE permission = 'photo.gerer' AND role_id = 3").get().n === 1 && raw.prepare("SELECT COUNT(*) AS n FROM role_permissions WHERE permission = 'photo.gerer' AND role_id <> 3").get().n === 0, 'permission photo.gerer : superviseur uniquement');
verif(raw.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'trg_lot_stock_%'").get().n === 2, 'déclencheurs du garde-fou de lot toujours présents');
let refuse = false; try { raw.exec("UPDATE annonces SET qte_annoncee = 500 WHERE id = 1"); } catch (e) { refuse = /STOCK_LOT/.test(String(e.message)); }
verif(refuse, 'garde-fou de lot toujours actif après migration (500 > 90 commercialisables)');
let rej2 = false; try { raw.exec("INSERT INTO annonce_photos(annonce_id,cle_grand,type_mime,largeur,hauteur,octets,principale) VALUES (1,'a','image/gif',1,1,1,0)"); } catch (e) { rej2 = /CHECK/.test(String(e.message)); }
verif(rej2, 'base : type MIME hors JPEG/PNG/WebP refusé par contrainte');
raw.exec("INSERT INTO annonce_photos(annonce_id,cle_grand,type_mime,largeur,hauteur,octets,principale) VALUES (1,'k1','image/jpeg',1,1,1,1)");
let rej3 = false; try { raw.exec("INSERT INTO annonce_photos(annonce_id,cle_grand,type_mime,largeur,hauteur,octets,principale) VALUES (1,'k2','image/jpeg',1,1,1,1)"); } catch (e) { rej3 = /UNIQUE/.test(String(e.message)); }
verif(rej3, 'base : deux photos principales sur une même annonce refusées par index unique');
verif(analyser(fx('photo.jpg')).largeur === 640, 'analyseur d\'images : dimensions réelles lues dans le fichier');

bilan('Tests phase 6');
