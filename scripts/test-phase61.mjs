// Tests de la phase 6.1 : gestion commerciale, historique des prix/quantités, présentation, thème par compte, environnement d'essai,
// limitation atomique (séquentiel), suppression des métadonnées d'images à l'envoi. Base SQLite simulée + R2 simulé : ne remplace pas D1/R2 réels.
import { readFileSync } from 'node:fs';
import { creerHarnais } from './harnais.mjs';
const { db, env, r2, Client, comptes, annoncePubliee, verif, bilan } = creerHarnais();
const fx = (n) => new Uint8Array(readFileSync(new URL('./fixtures/' + n, import.meta.url)));
const n = async (sql, ...a) => (await db.prepare(sql).bind(...a).first()).n;
const C = await comptes(), { sup, tech, p1 } = C, anon = new Client();

// ---------- A. Droits : la gestion commerciale est réservée au superviseur (contrôle côté serveur)
console.log('A. Droits');
const ROUTES = [['GET', '/api/commerce/produits'], ['POST', '/api/commerce/produits'], ['PATCH', '/api/commerce/produits/1'], ['POST', '/api/commerce/produits/1/actif'], ['GET', '/api/commerce/offres'], ['POST', '/api/commerce/offres'],
  ['PATCH', '/api/commerce/offres/1'], ['POST', '/api/commerce/offres/1/prevision'], ['GET', '/api/commerce/presentation'], ['PUT', '/api/commerce/presentation'], ['GET', '/api/commerce/historique']];
for (const [m, c] of ROUTES) {
  const q = (cl) => cl.appel(m, c, ['GET', 'DELETE'].includes(m) ? undefined : {});
  verif((await q(anon)).s === 401, `visiteur refusé : ${m} ${c}`);
  verif((await q(p1)).s === 403, `partenaire refusé : ${m} ${c}`);
  verif((await q(tech)).s === 403, `technicien refusé : ${m} ${c}`);
}
verif((await sup.get('/api/commerce/produits')).s === 200, 'superviseur autorisé');
verif((await sup.get('/api/moi')).d.permissions.includes('commerce.gerer'), 'permission commerce.gerer accordée au superviseur');
verif(!(await tech.get('/api/moi')).d.permissions.includes('commerce.gerer') && !(await p1.get('/api/moi')).d.permissions.includes('commerce.gerer'), 'jamais accordée au technicien ni au partenaire');
verif((await n("SELECT COUNT(*) AS n FROM role_permissions WHERE permission = 'commerce.gerer'")) === 1, 'une seule attribution du droit (rôle superviseur)');

// ---------- B. Produits
console.log('B. Produits');
const avantProduits = (await sup.get('/api/commerce/produits')).d;
verif(avantProduits.length === 2, 'produits de départ conservés (aucun produit commercial inventé par la migration)', JSON.stringify(avantProduits.map((x) => x.nom)));
verif(await n('SELECT COUNT(*) AS n FROM annonces WHERE prix IS NOT NULL') === 0 && await n('SELECT COUNT(*) AS n FROM annonces') === 0, 'aucun prix ni stock inséré par les migrations');
const cr = await sup.post('/api/commerce/produits', { nom: 'Silure de table', espece: 'Clarias gariepinus', description: 'Description saisie par la ferme', unite: 'kg' });
verif(cr.s === 201 && cr.d.id > 0, 'création d\'un produit', JSON.stringify(cr.d));
const PID = cr.d.id;
verif((await sup.post('/api/commerce/produits', { nom: 'silure DE table', unite: 'kg' })).s === 409, 'doublon de nom (insensible à la casse) refusé');
verif((await sup.post('/api/commerce/produits', { nom: 'X', unite: 'kg' })).s === 400, 'nom trop court refusé');
verif((await sup.post('/api/commerce/produits', { nom: 'Produit test', unite: '<b>kg' })).s === 400, 'unité invalide refusée');
verif((await sup.post('/api/commerce/produits', { nom: 'Produit test', unite: 'kg', description: 'x'.repeat(601) })).s === 400, 'description trop longue refusée (pas de troncature silencieuse)');
verif((await sup.post('/api/commerce/produits', { nom: 'Produit test', unite: 'kg', filiere: 'aviculture' })).s === 409, 'filière non ouverte refusée');
const mp = await sup.patch(`/api/commerce/produits/${PID}`, { description: 'Nouvelle description', espece: 'Tilapia du Nil' });
verif(mp.s === 200 && mp.d.modifications.length === 2, 'modification du produit', JSON.stringify(mp.d));
const hp = (await sup.get(`/api/commerce/historique?objet=produit&id=${PID}`)).d;
verif(hp.some((h) => h.champ === 'description' && h.ancienne_valeur === 'Description saisie par la ferme' && h.nouvelle_valeur === 'Nouvelle description' && h.acteur === 'Superviseur Test'), 'historique : valeur avant/après et auteur', JSON.stringify(hp));
verif((await sup.patch(`/api/commerce/produits/${PID}`, { description: 'Nouvelle description' })).d.modifications.length === 0, 'aucune écriture si rien ne change');
verif((await sup.patch('/api/commerce/produits/9999', { nom: 'Zz' })).s === 404, 'produit inconnu : 404');

// ---------- C. Offres : le catalogue public est dynamique
console.log('C. Offres et catalogue public');
const o = await sup.post('/api/commerce/offres', { produit_id: PID, titre: 'Silure 1 kg – lot A', qte_estimee: 400, marge_securite: 40, qte_annoncee: 300, prix: 2500, info_tarifaire: 'Tarif dégressif à partir de 50 kg (à préciser par la ferme)',
  date_dispo_prevue: '2027-02-01', date_dispo_fin: '2027-02-28', conditions_retrait: 'Retrait à la ferme', publier: true });
verif(o.s === 201 && o.d.statut === 'publiee', 'offre créée et publiée', JSON.stringify(o.d));
const OID = o.d.id;
const cat = (await anon.get('/api/annonces')).d.find((a) => a.id === OID);
verif(cat && cat.prix === 2500 && cat.qte_restante === 300 && cat.produit === 'Silure de table', 'le produit ajouté apparaît immédiatement dans le catalogue public', JSON.stringify(cat));
verif(cat.description === 'Nouvelle description' && cat.espece === 'Tilapia du Nil', 'description et espèce du produit en repli dans la vue publique');
verif(cat.info_tarifaire && cat.date_dispo_fin === '2027-02-28', 'information tarifaire et période de disponibilité publiques');
verif((await sup.post('/api/commerce/offres', { produit_id: PID, titre: 'Trop', qte_estimee: 10, marge_securite: 2, qte_annoncee: 9 })).s === 400, 'quantité proposée > estimée − marge refusée');
verif((await sup.post('/api/commerce/offres', { produit_id: PID, titre: 'Dates', qte_estimee: 10, qte_annoncee: 5, date_dispo_prevue: '2027-03-10', date_dispo_fin: '2027-03-01' })).s === 400, 'fin avant début refusée');
verif((await sup.post('/api/commerce/offres', { produit_id: PID, titre: 'Date', qte_estimee: 10, qte_annoncee: 5, date_dispo_prevue: '2027-02-31' })).s === 400, 'date inexistante refusée');
verif((await sup.post('/api/commerce/offres', { produit_id: PID, titre: 'Prix', qte_estimee: 10, qte_annoncee: 5, prix: -5 })).s === 400, 'prix négatif refusé');
verif((await sup.post('/api/commerce/offres', { produit_id: PID, titre: 'Prix', qte_estimee: 10, qte_annoncee: 5, prix: 12.5 })).s === 400, 'prix non entier refusé');
const np = await sup.post('/api/commerce/offres', { produit_id: PID, titre: 'Sans publication', qte_estimee: 50, qte_annoncee: 20 });
verif(np.s === 201 && np.d.statut === 'proposee' && !(await anon.get('/api/annonces')).d.some((a) => a.id === np.d.id), 'offre non publiée : absente du catalogue public');
verif((await sup.post(`/api/superviseur/annonces/${np.d.id}/statut`, { action: 'publier' })).s === 200 && (await anon.get('/api/annonces')).d.some((a) => a.id === np.d.id), 'publication ensuite : visible');

// ---------- D. Prix et stocks : réservations existantes préservées
console.log('D. Prix, stocks et réservations existantes');
const R1 = (await anon.post('/api/reservations', { annonce_id: OID, quantite: 100, nom: 'Client Un', telephone: '0701020301' })).d;
const R2 = (await anon.post('/api/reservations', { annonce_id: OID, quantite: 50, nom: 'Client Deux', telephone: '0701020302' })).d;
verif(R1.reference && R2.reference, 'deux réservations créées au prix de 2500');
await sup.post(`/api/superviseur/reservations/${R1.reference}/action`, { action: 'confirmer' });
const photoDeLaResa = async (ref) => db.prepare('SELECT prix_unitaire, unite_vente, quantite, statut FROM reservations WHERE reference = ?').bind(ref).first();
verif((await photoDeLaResa(R1.reference)).prix_unitaire === 2500 && (await photoDeLaResa(R1.reference)).unite_vente === 'kg', 'prix et unité conservés sur la réservation');
const etatAvant = await db.prepare('SELECT qte_annoncee, qte_bloquee, qte_confirmee FROM annonces WHERE id = ?').bind(OID).first();
const mo = await sup.patch(`/api/commerce/offres/${OID}`, { prix: 3000, titre: 'Silure 1 kg – lot A (nouveau prix)' });
verif(mo.s === 200 && mo.d.modifications.includes('prix') && mo.d.reservations_conservees === 150, 'modification du prix', JSON.stringify(mo.d));
verif((await anon.get('/api/annonces')).d.find((a) => a.id === OID).prix === 3000, 'nouveau prix visible immédiatement au public');
verif((await photoDeLaResa(R1.reference)).prix_unitaire === 2500 && (await photoDeLaResa(R2.reference)).prix_unitaire === 2500, 'les réservations existantes gardent le prix de leur date');
const R3 = (await anon.post('/api/reservations', { annonce_id: OID, quantite: 10, nom: 'Client Trois', telephone: '0701020303' })).d;
verif((await photoDeLaResa(R3.reference)).prix_unitaire === 3000, 'une nouvelle réservation prend le nouveau prix');
const det = (await sup.get(`/api/superviseur/reservations/${R1.reference}`)).d;
verif(det.prix_unitaire === 2500 && det.unite_vente === 'kg', 'détail superviseur : prix à la date de la demande', JSON.stringify([det.prix_unitaire, det.unite_vente]));
const hh = (await sup.get(`/api/commerce/historique?objet=offre&id=${OID}`)).d.find((h) => h.champ === 'prix');
verif(hh && hh.ancienne_valeur === '2500' && hh.nouvelle_valeur === '3000', 'historique du prix (2500 → 3000)');
// réduire le stock sous le réservé : refusé, rien ne change
const bas = await sup.patch(`/api/commerce/offres/${OID}`, { qte_annoncee: 100 });
verif(bas.s === 409 && /160|en attente|confirmées/.test(bas.d.erreur), 'stock inférieur au réservé refusé avec explication', bas.d.erreur);
const apres = await db.prepare('SELECT qte_annoncee, qte_bloquee, qte_confirmee FROM annonces WHERE id = ?').bind(OID).first();
verif(apres.qte_annoncee === etatAvant.qte_annoncee && apres.qte_confirmee === etatAvant.qte_confirmee, 'aucune réservation ni compteur modifié par la tentative');
// réduire au niveau du réservé : accepté, réservations intactes
const egal = await sup.patch(`/api/commerce/offres/${OID}`, { qte_annoncee: 160 });
verif(egal.s === 200, 'stock ramené exactement au réservé : accepté');
verif((await photoDeLaResa(R1.reference)).statut === 'confirmee' && (await photoDeLaResa(R2.reference)).statut === 'en_attente' && (await photoDeLaResa(R3.reference)).statut === 'en_attente', 'réservations confirmée et en attente inchangées');
verif((await anon.get('/api/annonces')).d.find((a) => a.id === OID).qte_restante === 0, 'quantité réservable = 0 affichée');
// augmenter au-delà de la production estimée : refusé avec le maximum ; après actualisation de la prévision : accepté
const trop = await sup.patch(`/api/commerce/offres/${OID}`, { qte_annoncee: 361 });
verif(trop.s === 409 && /360/.test(trop.d.erreur), 'stock > production commercialisable refusé avec le maximum (360)', trop.d.erreur);
const pv = await sup.post(`/api/commerce/offres/${OID}/prevision`, { qte_estimee: 600, marge_securite: 40, date_dispo_prevue: '2027-02-01' });
verif(pv.s === 201 && pv.d.qte_annoncable === 560, 'prévision actualisée (560 commercialisables)', JSON.stringify(pv.d));
verif((await sup.patch(`/api/commerce/offres/${OID}`, { qte_annoncee: 500 })).s === 200, 'stock relevé à 500 après la prévision');
const baisse = await sup.post(`/api/commerce/offres/${OID}/prevision`, { qte_estimee: 100, marge_securite: 0 });
verif(baisse.s === 201 && baisse.d.alerte_ecart === true, 'prévision à la baisse : alerte d\'écart, rien d\'annulé');
verif((await photoDeLaResa(R1.reference)).statut === 'confirmee', 'réservation confirmée toujours confirmée après la baisse de prévision');
// indisponibilité temporaire et réactivation
verif((await sup.post(`/api/superviseur/annonces/${OID}/statut`, { action: 'suspendre' })).s === 200, 'offre déclarée temporairement indisponible');
verif(!(await anon.get('/api/annonces')).d.some((a) => a.id === OID) && (await anon.post('/api/reservations', { annonce_id: OID, quantite: 1, nom: 'Client', telephone: '0701020304' })).s === 409, 'indisponible : absente du catalogue et non réservable');
verif((await photoDeLaResa(R1.reference)).statut === 'confirmee', 'réservations conservées pendant l\'indisponibilité');
// retour à une prévision suffisante pour republier (le garde-fou de lot s'applique à la republication)
await sup.post(`/api/commerce/offres/${OID}/prevision`, { qte_estimee: 600, marge_securite: 40 });
verif((await sup.post(`/api/superviseur/annonces/${OID}/statut`, { action: 'publier' })).s === 200 && (await anon.get('/api/annonces')).d.some((a) => a.id === OID), 'offre remise en vente');
verif((await sup.patch(`/api/commerce/offres/${OID}`, { description: 'd'.repeat(601) })).s === 400, 'texte trop long refusé (aucune troncature silencieuse)');
verif((await sup.patch('/api/commerce/offres/9999', { prix: 1 })).s === 404, 'offre inconnue : 404');
const ferm = (await annoncePubliee(C, { ref: 'LOT-CLOS', estimee: 10, annoncee: 5 })).id;
await sup.post(`/api/superviseur/annonces/${ferm}/statut`, { action: 'cloturer' });
verif((await sup.patch(`/api/commerce/offres/${ferm}`, { prix: 1 })).s === 409, 'offre clôturée non modifiable');
// l'ancienne route PATCH laisse aussi une trace
await sup.patch(`/api/superviseur/annonces/${OID}`, { prix: 3100 });
verif((await sup.get(`/api/commerce/historique?objet=offre&id=${OID}`)).d.some((h) => h.champ === 'prix' && h.nouvelle_valeur === '3100'), 'modification par l\'ancienne route PATCH aussi historisée');

// ---------- E. Désactivation d'un produit
console.log('E. Désactivation et réactivation');
const sp = (await sup.get('/api/commerce/produits')).d.find((x) => x.id === PID);
verif(sp.nb_publiees >= 2 && sp.qte_reservee === 160, 'compteurs du produit (offres publiées, quantité réservée)', JSON.stringify(sp));
const des = await sup.post(`/api/commerce/produits/${PID}/actif`, { actif: false });
verif(des.s === 200 && des.d.offres_suspendues >= 2, 'désactivation : offres publiées suspendues', JSON.stringify(des.d));
verif(!(await anon.get('/api/annonces')).d.some((a) => a.produit === 'Silure de table'), 'produit désactivé absent du catalogue public');
verif((await photoDeLaResa(R1.reference)).statut === 'confirmee' && (await photoDeLaResa(R2.reference)).statut === 'en_attente', 'réservations existantes intactes après désactivation');
verif((await sup.post(`/api/superviseur/reservations/${R2.reference}/action`, { action: 'confirmer' })).s === 200, 'le superviseur peut encore traiter les réservations existantes');
verif((await sup.post(`/api/superviseur/annonces/${OID}/statut`, { action: 'publier' })).s === 409, 'republication refusée tant que le produit est désactivé');
verif((await sup.post('/api/commerce/offres', { produit_id: PID, titre: 'Nouvelle offre', qte_estimee: 10, qte_annoncee: 5 })).s === 409, 'nouvelle offre refusée sur produit désactivé');
verif(!(await tech.get('/api/produits')).d.some((x) => x.id === PID), 'produit désactivé absent de la liste du technicien');
const lotTech = await tech.post('/api/lots', { produit_id: PID, reference: 'LOT-DESACTIVE' });
verif(lotTech.s === 409, 'le technicien ne peut pas créer de lot sur un produit désactivé');
const rea = await sup.post(`/api/commerce/produits/${PID}/actif`, { actif: true });
verif(rea.s === 200 && rea.d.offres_suspendues === 0 && !(await anon.get('/api/annonces')).d.some((a) => a.id === OID), 'réactivation : rien n\'est republié automatiquement');
verif((await sup.post(`/api/superviseur/annonces/${OID}/statut`, { action: 'publier' })).s === 200 && (await anon.get('/api/annonces')).d.some((a) => a.id === OID), 'republication volontaire possible');
const uni = await sup.patch(`/api/commerce/produits/${PID}`, { unite: 'unité' });
verif(uni.d.unite_nouvelles_offres_seulement === true && (await db.prepare('SELECT unite FROM annonces WHERE id = ?').bind(OID).first()).unite === 'kg', 'changer l\'unité du produit ne touche pas les offres déjà vendues');

// ---------- F. Présentation de Fleurichamps
console.log('F. Présentation et informations publiques');
const pr0 = (await anon.get('/api/config')).d;
verif(pr0.presentation === null && pr0.contact_telephone === null && pr0.contact_email === null, 'rien d\'inventé tant que Fleurichamps n\'a rien saisi');
const ep = await sup.put('/api/commerce/presentation', { presentation: 'Texte de présentation', description_exploitation: 'Texte exploitation', infos_commerciales: 'Infos', contact_telephone: '0707070700', contact_email: 'contact@exemple.test', contact_adresse: 'Adresse saisie', contact_horaires: 'Horaires saisis', conditions_retrait_defaut: 'Retrait saisi', info_livraison: 'Livraison saisie', autres_infos: 'Autres' });
verif(ep.s === 200 && ep.d.modifications.length === 10, 'présentation enregistrée', JSON.stringify(ep.d));
const pr1 = (await anon.get('/api/config')).d;
verif(pr1.presentation === 'Texte de présentation' && pr1.contact_telephone === '+2250707070700' && pr1.info_livraison === 'Livraison saisie' && pr1.contact_email === 'contact@exemple.test', 'valeurs immédiatement visibles dans la configuration publique', JSON.stringify(pr1));
verif((await sup.put('/api/commerce/presentation', { contact_email: 'pas-un-email' })).s === 400 && (await sup.put('/api/commerce/presentation', { contact_telephone: '12' })).s === 400, 'e-mail et téléphone invalides refusés');
verif((await sup.put('/api/commerce/presentation', { presentation: 'p'.repeat(1501) })).s === 400, 'texte trop long refusé');
verif((await sup.put('/api/commerce/presentation', { autres_infos: '' })).s === 200 && (await anon.get('/api/config')).d.autres_infos === null, 'vider un champ le retire');
verif((await sup.get('/api/commerce/historique?objet=presentation')).d.some((h) => h.champ === 'contact_telephone'), 'historique de la présentation');
verif((await p1.get('/api/commerce/presentation')).s === 403, 'présentation modifiable par le superviseur seul');

// ---------- G. Thème par compte
console.log('G. Préférence de thème');
verif((await sup.get('/api/moi')).d.theme === null, 'aucun thème imposé par défaut');
verif((await sup.put('/api/moi/theme', { theme: 'sombre' })).s === 200 && (await sup.get('/api/moi')).d.theme === 'sombre', 'thème sombre enregistré pour le compte');
const sup2 = await new Client(); await sup2.post('/api/auth/connexion', { identifiant: 'sup@test', motDePasse: 'SuperMotDePasse-1' });
verif((await sup2.get('/api/moi')).d.theme === 'sombre', 'thème retrouvé après déconnexion / reconnexion (autre session)');
verif((await sup.put('/api/moi/theme', { theme: 'rose' })).s === 400, 'thème inconnu refusé');
verif((await anon.put('/api/moi/theme', { theme: 'clair' })).s === 401, 'visiteur : 401');
verif((await p1.put('/api/moi/theme', { theme: 'auto' })).s === 200 && (await p1.get('/api/moi')).d.theme === 'auto' && (await tech.get('/api/moi')).d.theme === null, 'chaque compte garde son propre thème');

// ---------- H. Environnement d'essai et nettoyage
console.log('H. Environnement et nettoyage des données d\'essai');
verif((await anon.get('/api/sante')).d.environnement === 'inconnu', '/api/sante : environnement « inconnu » si non déclaré');
env.ENVIRONNEMENT = 'production';
verif((await anon.get('/api/sante')).d.environnement === 'production' && (await sup.post('/api/superviseur/nettoyage-essai', {})).s === 403, 'production : nettoyage d\'essai refusé');
env.ENVIRONNEMENT = undefined;
verif((await sup.post('/api/superviseur/nettoyage-essai', {})).s === 403, 'environnement non déclaré : nettoyage refusé (par prudence)');
const reel = await annoncePubliee(C, { ref: 'LOT-REEL', estimee: 100, annoncee: 50 });
const essai = await annoncePubliee(C, { ref: 'ESSAI-123', estimee: 100, annoncee: 50 });
const rr = (await anon.post('/api/reservations', { annonce_id: reel.id, quantite: 5, nom: 'Vrai Client', telephone: '0709090901' })).d;
const re = (await anon.post('/api/reservations', { annonce_id: essai.id, quantite: 5, nom: 'Essai', telephone: '0709090902' })).d;
const fd = await sup.fichier('POST', `/api/superviseur/annonces/${essai.id}/photos`, { grand: fx('photo.jpg'), mini: fx('mini.jpg') });
verif(fd.s === 201, 'photo ajoutée à l\'annonce d\'essai');
const notifsEssai = () => n("SELECT COUNT(*) AS n FROM notifications WHERE CASE WHEN json_valid(charge) THEN json_extract(charge, '$.annonce') END = ?", essai.id);
const notifsAvant = await notifsEssai();
const objetsAvant = r2.objets.size;
env.ENVIRONNEMENT = 'preproduction';
const net = await sup.post('/api/superviseur/nettoyage-essai', {});
verif(net.s === 200 && net.d.lots === 1 && net.d.reservations === 1, 'préproduction : nettoyage effectué', JSON.stringify(net.d));
verif(await n("SELECT COUNT(*) AS n FROM lots WHERE reference = 'ESSAI-123'") === 0 && await n('SELECT COUNT(*) AS n FROM reservations WHERE reference = ?', re.reference) === 0 && await n('SELECT COUNT(*) AS n FROM annonce_photos WHERE annonce_id = ?', essai.id) === 0, 'données d\'essai supprimées (lot, réservation, photo)');
verif(r2.objets.size === objetsAvant - 2, 'objets R2 de l\'essai supprimés');
verif(notifsAvant > 0 && await notifsEssai() === 0, 'notifications liées à l\'annonce d\'essai supprimées (aucune notification orpheline)', String(notifsAvant));
verif(await n("SELECT COUNT(*) AS n FROM lots WHERE reference = 'LOT-REEL'") === 1 && await n('SELECT COUNT(*) AS n FROM reservations WHERE reference = ?', rr.reference) === 1 && (await anon.get('/api/annonces')).d.some((a) => a.id === reel.id), 'données réelles intactes (hors préfixe ESSAI-)');
verif((await sup.post('/api/superviseur/nettoyage-essai', {})).d.lots === 0, 'nettoyage répété : rien à supprimer');
verif((await p1.post('/api/superviseur/nettoyage-essai', {})).s === 403 && (await anon.post('/api/superviseur/nettoyage-essai', {})).s === 401, 'nettoyage réservé aux comptes autorisés');
env.ENVIRONNEMENT = undefined;

// ---------- I. Limitation atomique : comportement séquentiel (la concurrence est testée par test-limites-concurrence.mjs)
console.log('I. Limiteur atomique (séquentiel)');
const L = await import('../src/limites.js');
const ids = []; let refus = 0;
for (let i = 0; i < 8; i++) { try { ids.push(await L.reserver(db, 'essai', 'cle-1', 3, 15, 'trop')); } catch (e) { if (e.status === 429) refus++; else throw e; } }
verif(ids.length === 3 && refus === 5 && await n("SELECT COUNT(*) AS n FROM limites WHERE portee = 'essai'") === 3, 'au plus 3 créneaux accordés, rien n\'est écrit après la limite');
await L.rendre(db, ids[0]); verif(await L.reserver(db, 'essai', 'cle-1', 3, 15, 'trop') > 0, 'un créneau rendu peut être repris');
const ip = { 'CF-Connecting-IP': '198.51.100.7' };
const rs = []; for (let i = 0; i < 7; i++) rs.push((await anon.post('/api/auth/connexion', { identifiant: 'sup@test', motDePasse: 'mauvais-' + i }, ip)).s);
verif(rs.slice(0, 5).every((s) => s === 401) && rs[5] === 429 && rs[6] === 429, 'connexion : 5 échecs puis blocage de cette IP', JSON.stringify(rs));
const ok = await anon.post('/api/auth/connexion', { identifiant: 'sup@test', motDePasse: 'SuperMotDePasse-1' }, { 'CF-Connecting-IP': '198.51.100.8' });
verif(ok.s === 200, 'le vrai titulaire n\'est pas verrouillé par un tiers (autre IP)');
const apresOk = await db.prepare("SELECT COUNT(*) AS n FROM limites WHERE portee IN ('login-ip-id','login-ip') AND cle LIKE ?").bind('%').first();
verif((await anon.post('/api/auth/connexion', { identifiant: 'sup@test', motDePasse: 'x'.repeat(201) }, { 'CF-Connecting-IP': '198.51.100.9' })).s === 401, 'mot de passe démesuré refusé avant tout hachage');
void apresOk;

// ---------- J. Notifications : rien n'est présenté comme envoyé à l'extérieur
console.log('J. Notifications externes');
const nx = await sup.put('/api/superviseur/parametres', { notif_canal_externe: 'sms' });
verif(nx.s === 409, 'activation d\'un canal externe refusée : aucun fournisseur branché');
const dg = (await sup.get('/api/superviseur/diagnostic')).d;
verif(Array.isArray(dg.notifications.fournisseurs_branches) && dg.notifications.fournisseurs_branches.length === 0 && dg.notifications.canal_externe === null, 'diagnostic : aucun fournisseur, aucun canal externe');
verif(await n("SELECT COUNT(*) AS n FROM notifications WHERE canal <> 'interne'") === 0, 'aucune notification en file externe');
verif(dg.environnement === 'inconnu' && dg.schema.ok === true, 'diagnostic : schéma complet (0005 comprise) et environnement');

// ---------- K. Photos : suppression des métadonnées côté serveur
console.log('K. Suppression des métadonnées (EXIF/GPS) à l\'envoi');
const lotPh = await annoncePubliee(C, { ref: 'LOT-PH', estimee: 100, annoncee: 10 });
const contient = (b, s) => Buffer.from(b).includes(Buffer.from(s));
for (const [f, type] of [['exif-gps.jpg', 'jpeg'], ['exif-gps.png', 'png'], ['exif-gps.webp', 'webp']]) {
  const brut = fx(f);
  verif(contient(brut, 'MarqueTest'), `${f} : le fichier d'origine contient bien des métadonnées`);
  const up = await sup.fichier('POST', `/api/superviseur/annonces/${lotPh.id}/photos`, { grand: brut, mini: brut });
  verif(up.s === 201, `${f} : envoi accepté`, JSON.stringify(up.d));
  if (up.s !== 201) continue;
  verif(up.d.metadonnees_retirees.length > 0 && up.d.largeur === 320 && up.d.hauteur === 240, `${f} : catégories retirées annoncées, dimensions inchangées`, JSON.stringify(up.d.metadonnees_retirees));
  const g = await sup.octets(`/api/photos/${up.d.id}/grand`), m = await sup.octets(`/api/photos/${up.d.id}/mini`);
  for (const [nom, b] of [['grand', g.b], ['mini', m.b]]) {
    verif(g.s === 200 && !contient(b, 'MarqueTest') && !contient(b, 'GPS-SECRET') && !contient(b, 'COMMENTAIRE-SECRET') && !contient(b, 'Exif\0\0') && !contient(b, 'EXIF') && !contient(b, 'XMP ') && !contient(b, 'eXIf'), `${f} (${nom}) : aucune métadonnée dans le fichier STOCKÉ (relu depuis R2)`);
    verif(b.length < brut.length, `${f} (${nom}) : fichier stocké plus léger que l'original`);
  }
}
const sain = await sup.fichier('POST', `/api/superviseur/annonces/${lotPh.id}/photos`, { grand: fx('photo.png') });
verif(sain.s === 201 && Array.isArray(sain.d.metadonnees_retirees), 'photo sans EXIF : acceptée');
const faux = await sup.fichier('POST', `/api/superviseur/annonces/${lotPh.id}/photos`, { grand: new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9]) });
verif(faux.s >= 400 && faux.s < 500, 'JPEG tronqué / sans image refusé', String(faux.s));


// ---------- L. Simulateur D1 (paramètres numérotés) et historique commercial : régression « column index out of range »
console.log('L. Simulateur D1 et historique commercial');
const num = await db.prepare('SELECT ?2 AS b, ?1 AS a, ?1 AS a2').bind('A', 'B').first();
verif(num.a === 'A' && num.b === 'B' && num.a2 === 'A', 'simulateur : paramètres numérotés (?1, ?2, ?1) liés par numéro, quel que soit le moteur');
let msg = ''; try { await db.prepare('SELECT ?1, ?2').bind('seul').first(); } catch (e) { msg = e.message; }
verif(/2 valeur\(s\) attendue\(s\), 1 fournie\(s\)/.test(msg), 'simulateur : nombre de valeurs incohérent → erreur claire, pas de décalage silencieux', msg);
const filtre = await db.prepare('SELECT COUNT(*) AS n FROM commerce_historique WHERE (? IS NULL OR objet = ?) AND (? IS NULL OR objet_id = ?)').bind(null, null, null, null).first();
verif(filtre.n > 0, 'requête de production (paramètres anonymes) : sans filtre, tout est renvoyé');
const toutes = (await sup.get('/api/commerce/historique')).d, produitSeul = (await sup.get('/api/commerce/historique?objet=produit')).d, offreN = (await sup.get(`/api/commerce/historique?objet=offre&id=${OID}`)).d, idSeul = (await sup.get(`/api/commerce/historique?id=${OID}`)).d;
verif(toutes.length > 0 && produitSeul.length > 0 && produitSeul.every((h) => h.objet === 'produit') && offreN.length > 0 && offreN.every((h) => h.objet === 'offre' && h.objet_id === OID) && idSeul.every((h) => h.objet_id === OID), 'historique : sans filtre, par objet, par objet + identifiant, par identifiant seul', JSON.stringify([toutes.length, produitSeul.length, offreN.length, idSeul.length]));
verif((await sup.get('/api/commerce/historique?objet=inconnu')).d.length === toutes.length && (await sup.get('/api/commerce/historique?id=abc')).s === 200, 'historique : filtre inconnu ou identifiant non numérique ignoré sans erreur');
verif(toutes.every((h) => h.cree_le && h.champ && 'ancienne_valeur' in h && 'nouvelle_valeur' in h) && toutes.some((h) => h.champ === 'creation' && h.objet === 'offre') && toutes.some((h) => h.champ === 'prix' && h.ancienne_valeur === '2500'), 'historique : événements de création, de modification (avant/après) et de présentation restitués');
const { readFileSync: lireSrc } = await import('node:fs');
verif(!/\?\d/.test(lireSrc(new URL('../src/commerce.js', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '')), 'aucune requête de production n\'utilise de paramètre numéroté');


// ---------- M. Authentification : plusieurs adresses IP visant le même identifiant, cohérence essais/refus, absence d'accumulation
console.log('M. Limitation : identifiant visé depuis plusieurs IP');
const cibleId = 'cible-multi@test', codes = [];
for (let k = 0; k < 34; k++) codes.push((await anon.post('/api/auth/connexion', { identifiant: cibleId, motDePasse: 'faux-' + k }, { 'CF-Connecting-IP': `203.0.113.${k + 1}` })).s);
const n401m = codes.filter((c) => c === 401).length, n429m = codes.filter((c) => c === 429).length;
verif(n401m === 30 && n429m === 4 && codes.slice(0, 30).every((c) => c === 401) && codes.slice(30).every((c) => c === 429), 'identifiant visé depuis 34 adresses différentes : 30 essais vérifiés puis refus (plafond par identifiant)', JSON.stringify({ n401m, n429m }));
verif(await n("SELECT COUNT(*) AS n FROM tentatives_connexion WHERE identifiant = ?", cibleId) === 30, 'table des tentatives : exactement 30 lignes (rien ne s\'accumule au-delà du plafond)');
const rsp = await anon.post('/api/auth/connexion', { identifiant: cibleId, motDePasse: 'autre' }, { 'CF-Connecting-IP': '203.0.113.200' });
verif(rsp.s === 429, 'RISQUE RÉSIDUEL DOCUMENTÉ : même une IP neuve est refusée pendant 15 minutes (blocage d\'identifiant) → règle WAF/Turnstile recommandée');
// purge : les anciennes lignes disparaissent, les récentes restent
db.raw.prepare("INSERT INTO limites(portee,cle,cree_le) VALUES ('vieux','k', datetime('now','-2 days'))").run();
db.raw.prepare("INSERT INTO tentatives_connexion(identifiant,cree_le) VALUES ('vieux', datetime('now','-2 days'))").run();
const pg = await L.purger(db);
verif(pg.limites >= 1 && pg.tentatives >= 1 && await n("SELECT COUNT(*) AS n FROM limites WHERE portee = 'vieux'") === 0 && await n("SELECT COUNT(*) AS n FROM tentatives_connexion WHERE identifiant = ?", cibleId) === 30, 'purge : lignes de plus d\'un jour supprimées, lignes récentes conservées');

bilan('Tests phase 6.1');
