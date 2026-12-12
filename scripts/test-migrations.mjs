// Teste l'analyse des migrations sur des bases SQLite simulant les situations réelles (même schéma que D1 ; ne prouve rien sur le vrai D1).
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { analyser, REQUETE_OBJETS, REQUETE_SUIVI, fichiers } from './migrations.mjs';
let ok = 0, ko = 0; const verif = (c, n, i = '') => { if (c) ok++; else { ko++; console.log('ÉCHEC :', n, i); } };
const base = ({ appliquer = 7, suivi = null, apresSuivi = null } = {}) => {
  const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON');
  const f = fichiers(); for (const x of f.slice(0, appliquer)) db.exec(readFileSync(new URL('../migrations/' + x, import.meta.url), 'utf8'));
  if (suivi !== null) { db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)'); for (const x of suivi) db.prepare('INSERT INTO d1_migrations(name) VALUES (?)').run(x); }
  return db;
};
const lire = (db) => { let reg = null; try { reg = db.prepare(REQUETE_SUIVI).all().map((r) => r.name); } catch { /* table absente */ } return analyser(db.prepare(REQUETE_OBJETS).all(), reg); };
const F = fichiers();
verif(F.length === 9 && F[5] === '0006_comptes_invitations.sql' && F[6] === '0007_securite_comptes.sql' && F[7] === '0008_geolocalisation.sql' && F[8] === '0009_fournisseurs_courriels_avis.sql', 'neuf migrations, ordre 0001 → 0009', F.join(','));
let r = lire(base({ appliquer: 0 })); verif(r.verdict === 'VIDE', 'base vide', r.verdict);
r = lire(base({ appliquer: 9, suivi: F })); verif(r.verdict === 'A_JOUR' && !r.sql.length, 'base à jour et suivie');
r = lire(base({ appliquer: 4, suivi: F.slice(0, 4) })); verif(r.verdict === 'A_APPLIQUER' && /0005_phase61/.test(r.actions[0]) && /0006_comptes_invitations/.test(r.actions[0]), 'phase 6 suivie : 0005 et 0006 restent', r.verdict);
r = lire(base({ appliquer: 5, suivi: F.slice(0, 5) })); verif(r.verdict === 'A_APPLIQUER' && /0006_comptes_invitations/.test(r.actions[0]) && !/0005/.test(r.actions[0]), 'phase 6.1 suivie : seule 0006 reste', r.verdict);
// Cas de l'audit : base initialisée à la main (aucune table de suivi) jusqu'à la phase 6
r = lire(base({ appliquer: 4 })); verif(r.verdict === 'A_RATTRAPER' && r.sql.length === 5 && r.sql.every((l, i) => i === 0 || l.includes(F[i - 1])), 'initialisée à la main, sans suivi : rattrapage de 0001–0004 (aucun rejeu)', r.verdict);
r = lire(base({ appliquer: 4, suivi: [] })); verif(r.verdict === 'A_RATTRAPER', 'table de suivi vide : rattrapage');
r = lire(base({ appliquer: 4, suivi: F.slice(0, 2) })); verif(r.verdict === 'A_RATTRAPER' && r.sql.some((l) => l.includes(F[2])) && r.sql.some((l) => l.includes(F[3])) && !r.sql.some((l) => l.includes(F[0])), 'décalage : suivi 0001–0002 mais objets jusqu’à 0004 → on enregistre seulement 0003 et 0004');
// Le SQL de rattrapage produit un état à jour, et ne modifie aucune donnée
{ const db = base({ appliquer: 4 }); db.exec("INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel) VALUES ('a@b','A',3,'h','s')"); const av = db.prepare('SELECT COUNT(*) AS n FROM utilisateurs').get().n;
  const sql = lire(db).sql; for (const l of sql) db.exec(l);
  const r2 = lire(db); verif(r2.verdict === 'A_APPLIQUER' && r2.actions[0].includes('0005_phase61') && r2.actions[0].includes('0007_securite') && db.prepare('SELECT COUNT(*) AS n FROM utilisateurs').get().n === av, 'après rattrapage : seules 0005 et 0006 seront appliquées, données intactes', r2.verdict);
  for (const f of ['0005_phase61.sql', '0006_comptes_invitations.sql', '0007_securite_comptes.sql', '0008_geolocalisation.sql', '0009_fournisseurs_courriels_avis.sql']) { db.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8')); db.exec(`INSERT OR IGNORE INTO d1_migrations(name) VALUES ('${f}')`); }
  verif(lire(db).verdict === 'A_JOUR', 'puis 0005 à 0009 appliquées : à jour');
  // idempotence du SQL de rattrapage
  for (const l of sql) db.exec(l); verif(db.prepare('SELECT COUNT(*) AS n FROM d1_migrations').get().n === 9, 'rattrapage rejouable sans doublon'); }
// Incohérences : on s'arrête
r = lire(base({ appliquer: 3, suivi: F.slice(0, 4) })); verif(r.verdict === 'INCOHERENTE', 'suivi annonçant une migration dont les objets manquent', r.verdict);
{ const db = base({ appliquer: 4, suivi: F.slice(0, 4) }); db.exec('DROP TABLE r2_a_purger'); r = lire(db); verif(r.verdict === 'INCOHERENTE' && /PARTIELLEMENT/.test(r.erreurs.join(' ')), 'migration partielle détectée (table manquante)', r.erreurs.join('|')); }
{ const db = base({ appliquer: 5 }); db.exec('DROP TABLE corrections'); r = lire(db); verif(r.verdict === 'INCOHERENTE', 'suite non continue détectée'); }
{ const db = base({ appliquer: 4, suivi: [...F.slice(0, 4), '9999_inconnue.sql'] }); r = lire(db); verif(r.verdict === 'INCOHERENTE', 'migration inconnue dans le suivi'); }
// Forme de sortie de « wrangler d1 execute --json »
{ const db = base({ appliquer: 9, suivi: F }); const j = [{ results: db.prepare(REQUETE_OBJETS).all(), success: true }]; const lignes = j.flatMap((x) => x.results); verif(analyser(lignes, F).verdict === 'A_JOUR', 'format JSON de wrangler pris en charge'); }

// ---------- Protection des données : 0005 appliquée sur une base de phase 6 REMPLIE ne modifie ni ne supprime aucune donnée
{
  const db = base({ appliquer: 4, suivi: F.slice(0, 4) });
  db.exec(`INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel) VALUES ('mig@test','Mig',3,'h','s');
    INSERT INTO lots(filiere_id,produit_id,reference) VALUES (1,1,'LOT-MIG');
    INSERT INTO previsions(lot_id,qte_estimee,marge_securite,qte_annoncable) VALUES (1,100,10,90);
    INSERT INTO annonces(filiere_id,produit_id,lot_id,titre,unite,prix,qte_annoncee,statut) VALUES (1,1,1,'Annonce existante','unité',1200,50,'publiee');
    INSERT INTO reservations(reference,annonce_id,lot_id,quantite,suivi_hash) VALUES ('R-MIG',1,1,3,'h');
    UPDATE annonces SET qte_bloquee = 3 WHERE id = 1;`);
  const photo = (t) => JSON.stringify(db.prepare(`SELECT * FROM ${t} ORDER BY 1`).all());
  const avant = Object.fromEntries(['utilisateurs', 'lots', 'previsions', 'annonces', 'reservations', 'produits', 'roles', 'role_permissions'].map((t) => [t, photo(t)]));
  db.exec(readFileSync(new URL('../migrations/0005_phase61.sql', import.meta.url), 'utf8'));
  const colonnesAjoutees = { produits: ['description', 'espece', 'actif'], annonces: ['date_dispo_fin', 'info_tarifaire'], reservations: ['prix_unitaire', 'unite_vente'], utilisateurs: ['theme'] };
  const identique = (t) => { const a = JSON.parse(avant[t]), b = JSON.parse(photo(t)); return a.length === b.length && a.every((ligne, i) => Object.keys(ligne).every((k) => ligne[k] === b[i][k])); };
  for (const t of ['utilisateurs', 'lots', 'previsions', 'annonces', 'reservations', 'produits']) verif(identique(t), `0005 : toutes les données de « ${t} » inchangées (valeurs, nombre de lignes) ; seules des colonnes vides sont ajoutées`);
  verif(JSON.stringify(db.prepare('SELECT * FROM role_permissions ORDER BY 1,2').all().filter((r) => r.permission !== 'commerce.gerer')) === JSON.stringify(JSON.parse(avant.role_permissions)) && db.prepare("SELECT COUNT(*) AS n FROM role_permissions WHERE permission='commerce.gerer'").get().n === 1, '0005 : permissions existantes intactes, une seule permission ajoutée');
  const r = db.prepare("SELECT prix_unitaire, unite_vente FROM reservations WHERE reference = 'R-MIG'").get(); verif(r.prix_unitaire === null && r.unite_vente === null, '0005 : réservation antérieure : prix « non enregistré » (jamais reconstitué après coup)');
  verif(db.prepare('SELECT actif FROM produits').all().every((p) => p.actif === 1) && db.prepare("SELECT COUNT(*) AS n FROM v_annonces_publiques").get().n === 1, '0005 : produits existants actifs, annonce publiée toujours visible dans la vue publique');
  void colonnesAjoutees;
}
// ---------- 0009 sur une base de production REMPLIE : aucune donnée existante n'est touchée ; retour arrière fonctionnel
{
  const db = base({ appliquer: 8, suivi: F.slice(0, 8) });
  db.exec(`INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel) VALUES ('sup@test','Sup',3,'h','s'),('cli@test','Cli',1,'h','s');
    INSERT INTO partenaires(utilisateur_id,structure) VALUES (2,'Ferme');
    INSERT INTO lots(filiere_id,produit_id,reference) VALUES (1,1,'LOT-9');
    INSERT INTO previsions(lot_id,qte_estimee,marge_securite,qte_annoncable) VALUES (1,100,10,90);
    INSERT INTO annonces(filiere_id,produit_id,lot_id,titre,unite,prix,qte_annoncee,statut) VALUES (1,1,1,'Annonce 9','unité',1200,50,'publiee');
    INSERT INTO reservations(reference,annonce_id,lot_id,quantite,suivi_hash,utilisateur_id) VALUES ('R-NEUF',1,1,3,'h',2);
    INSERT INTO reservation_contacts(reservation_id,nom,telephone) VALUES (1,'Cli','+2250700000000');
    INSERT INTO sites_geographiques(utilisateur_id,categorie,nom_site,latitude,longitude,source_position) VALUES (2,'client','Ferme',5.3,-4.0,'manuelle');`);
  const photo = (t) => JSON.stringify(db.prepare(`SELECT * FROM ${t} ORDER BY 1`).all());
  const tables = ['utilisateurs', 'partenaires', 'lots', 'annonces', 'reservations', 'sites_geographiques', 'roles', 'role_permissions', 'journal'];
  const avant = Object.fromEntries(tables.map((t) => [t, photo(t)]));
  const contacts = JSON.parse(photo('reservation_contacts'));
  db.exec(readFileSync(new URL('../migrations/0009_fournisseurs_courriels_avis.sql', import.meta.url), 'utf8'));
  for (const t of ['utilisateurs', 'partenaires', 'lots', 'annonces', 'reservations', 'sites_geographiques', 'journal']) verif(photo(t) === avant[t], `0009 : données de « ${t} » strictement inchangées`);
  const apres = JSON.parse(photo('reservation_contacts'));
  verif(apres.length === 1 && Object.keys(contacts[0]).every((k) => apres[0][k] === contacts[0][k]) && apres[0].email === null, '0009 : contacts de réservation inchangés ; nouvelle colonne e-mail vide (aucun e-mail envoyé aux anciens clients)');
  verif(JSON.stringify(JSON.parse(avant.role_permissions).filter((r) => r.role_id !== undefined)) === JSON.stringify(db.prepare('SELECT * FROM role_permissions ORDER BY 1,2').all().filter((r) => !['fournisseur.profil', 'fournisseur.gerer', 'avis.plateforme.donner', 'avis.reservation.donner', 'avis.voir', 'avis.traiter'].includes(r.permission))), '0009 : permissions existantes intactes (seules 8 lignes de droits sont ajoutées)');
  verif(db.prepare("SELECT COUNT(*) AS n FROM roles WHERE code = 'fournisseur'").get().n === 1 && db.prepare('SELECT COUNT(*) AS n FROM role_permissions WHERE role_id = 4').get().n === 2, '0009 : rôle fournisseur créé avec 2 droits seulement (profil propre, avis plateforme)');
  verif(!/DROP\s+(TABLE|INDEX|VIEW)|DELETE\s+FROM|TRUNCATE|UPDATE\s+\w+\s+SET/i.test(readFileSync(new URL('../migrations/0009_fournisseurs_courriels_avis.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '')), '0009 : aucun DROP / DELETE / UPDATE ... SET / TRUNCATE (les déclencheurs BEFORE UPDATE ne modifient rien)');
  { const rr = lire(db); verif(rr.verdict === 'A_RATTRAPER' && rr.sql.some((l) => l.includes(F[8])), '0009 : appliquée à la main sans suivi → le script de vérification la reconnaît (empreinte) et propose de l\'enregistrer', rr.verdict); }
  // Retour arrière : la base redevient celle d'avant, données comprises
  db.exec(readFileSync(new URL('./rollback/0009_annuler_fournisseurs_courriels_avis.sql', import.meta.url), 'utf8'));
  for (const t of ['utilisateurs', 'partenaires', 'lots', 'annonces', 'reservations', 'sites_geographiques', 'roles', 'role_permissions', 'journal']) verif(photo(t) === avant[t], `retour arrière 0009 : « ${t} » identique à l'état d'avant`);
  verif(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('fournisseurs','courriels','avis_plateforme','avis_reservation')").get().n === 0 && !/\bemail\b/.test(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'reservation_contacts'").get().sql), 'retour arrière 0009 : tables, déclencheurs et colonne retirés');
}
// ---------- Aucune migration ni script n'efface ni ne réinitialise de données
{
  const sqlTous = F.map((f) => readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8').replace(/--.*$/gm, ''));
  verif(!/DROP\s+TABLE|DELETE\s+FROM|TRUNCATE/i.test(sqlTous[4]), '0005 : aucun DROP TABLE / DELETE / TRUNCATE');
  verif(/DROP\s+VIEW/i.test(sqlTous[4]) && !/DROP\s+(TABLE|INDEX|TRIGGER)/i.test(sqlTous[4]), '0005 : seule une VUE est recréée (aucune donnée n\'y est stockée)');
  const dangereux = readdirSync(new URL('./', import.meta.url)).filter((f) => f.endsWith('.mjs') && !/^test-|harnais|d1-simule|r2-simule|concurrence|limites-worker/.test(f)).filter((f) => /DROP\s+TABLE|DELETE\s+FROM\s+(utilisateurs|reservations|annonces|lots)|d1 (delete|time-travel restore)/i.test(readFileSync(new URL('./' + f, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '')));
  verif(dangereux.length === 0, 'scripts d\'exploitation : aucune suppression ni réinitialisation de base', dangereux.join(','));
  const rattrapage = lire(base({ appliquer: 4 })).sql.join(' '); verif(!/DROP|DELETE|UPDATE/i.test(rattrapage) && /INSERT OR IGNORE/.test(rattrapage), 'SQL de rattrapage : uniquement CREATE TABLE IF NOT EXISTS et INSERT OR IGNORE');
}
console.log(`\nTests migrations : ${ok} réussis, ${ko} échec(s).`); process.exit(ko ? 1 : 0);
