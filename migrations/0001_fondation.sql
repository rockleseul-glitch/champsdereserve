-- Champ de Réserve – migration 0001 : fondation (comptes, rôles, filières, annonces, réservations)

CREATE TABLE roles (id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, libelle TEXT NOT NULL);
CREATE TABLE permissions (code TEXT PRIMARY KEY, libelle TEXT NOT NULL);
CREATE TABLE role_permissions (
  role_id INTEGER NOT NULL REFERENCES roles(id),
  permission TEXT NOT NULL REFERENCES permissions(code),
  PRIMARY KEY (role_id, permission));

CREATE TABLE utilisateurs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  identifiant TEXT UNIQUE NOT NULL COLLATE NOCASE,
  email TEXT, nom TEXT NOT NULL,
  role_id INTEGER NOT NULL REFERENCES roles(id),
  mdp_hash TEXT NOT NULL, mdp_sel TEXT NOT NULL,
  actif INTEGER NOT NULL DEFAULT 1 CHECK (actif IN (0,1)),
  cree_le TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE sessions (
  jeton_hash TEXT PRIMARY KEY,
  utilisateur_id INTEGER NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
  expire_le TEXT NOT NULL, cree_le TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE tentatives_connexion (
  id INTEGER PRIMARY KEY AUTOINCREMENT, identifiant TEXT NOT NULL,
  cree_le TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX idx_tentatives ON tentatives_connexion(identifiant, cree_le);

CREATE TABLE partenaires (
  utilisateur_id INTEGER PRIMARY KEY REFERENCES utilisateurs(id) ON DELETE CASCADE,
  structure TEXT, promoteur TEXT, telephone TEXT, localite TEXT);

CREATE TABLE filieres (id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, nom TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0,1)));
CREATE TABLE produits (id INTEGER PRIMARY KEY AUTOINCREMENT,
  filiere_id INTEGER NOT NULL REFERENCES filieres(id), nom TEXT NOT NULL, unite TEXT NOT NULL,
  UNIQUE (filiere_id, nom));
CREATE TABLE lots (id INTEGER PRIMARY KEY AUTOINCREMENT,
  filiere_id INTEGER NOT NULL REFERENCES filieres(id),
  produit_id INTEGER NOT NULL REFERENCES produits(id),
  reference TEXT UNIQUE NOT NULL, description TEXT,
  cree_le TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE previsions (id INTEGER PRIMARY KEY AUTOINCREMENT,
  lot_id INTEGER NOT NULL REFERENCES lots(id),
  qte_estimee INTEGER NOT NULL CHECK (qte_estimee >= 0),
  marge_securite INTEGER NOT NULL DEFAULT 0 CHECK (marge_securite >= 0),
  qte_annoncable INTEGER NOT NULL CHECK (qte_annoncable >= 0),
  date_dispo_prevue TEXT, auteur_id INTEGER REFERENCES utilisateurs(id),
  cree_le TEXT NOT NULL DEFAULT (datetime('now')));

-- Annonce = stock commun. Les CHECK interdisent, au niveau base, tout dépassement du stock annoncé.
CREATE TABLE annonces (id INTEGER PRIMARY KEY AUTOINCREMENT,
  filiere_id INTEGER NOT NULL REFERENCES filieres(id),
  produit_id INTEGER NOT NULL REFERENCES produits(id),
  lot_id INTEGER NOT NULL REFERENCES lots(id),
  titre TEXT NOT NULL, description TEXT,
  unite TEXT NOT NULL, prix INTEGER CHECK (prix IS NULL OR prix >= 0),
  date_dispo_prevue TEXT,
  qte_annoncee INTEGER NOT NULL CHECK (qte_annoncee >= 0),
  qte_bloquee INTEGER NOT NULL DEFAULT 0 CHECK (qte_bloquee >= 0),
  qte_confirmee INTEGER NOT NULL DEFAULT 0 CHECK (qte_confirmee >= 0),
  qte_livree INTEGER NOT NULL DEFAULT 0 CHECK (qte_livree >= 0),
  statut TEXT NOT NULL DEFAULT 'brouillon'
    CHECK (statut IN ('brouillon','proposee','publiee','suspendue','close')),
  auteur_id INTEGER REFERENCES utilisateurs(id),
  cree_le TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (qte_bloquee + qte_confirmee <= qte_annoncee),
  CHECK (qte_livree <= qte_confirmee));

CREATE TABLE reservations (id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT UNIQUE NOT NULL,
  annonce_id INTEGER NOT NULL REFERENCES annonces(id),
  lot_id INTEGER NOT NULL REFERENCES lots(id),
  utilisateur_id INTEGER REFERENCES utilisateurs(id),
  quantite INTEGER NOT NULL CHECK (quantite > 0),
  statut TEXT NOT NULL DEFAULT 'en_attente'
    CHECK (statut IN ('en_attente','confirmee','rejetee','annulee','livree')),
  suivi_hash TEXT,
  cree_le TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX idx_resa_annonce ON reservations(annonce_id, statut);

-- Données personnelles : table séparée, jamais lue par les routes du technicien.
CREATE TABLE reservation_contacts (
  reservation_id INTEGER PRIMARY KEY REFERENCES reservations(id) ON DELETE CASCADE,
  nom TEXT NOT NULL, structure TEXT, promoteur TEXT, telephone TEXT NOT NULL,
  localite TEXT, commentaire TEXT);

CREATE TABLE statuts_historique (id INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id),
  ancien TEXT, nouveau TEXT NOT NULL, acteur_id INTEGER REFERENCES utilisateurs(id), motif TEXT,
  cree_le TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE journal (id INTEGER PRIMARY KEY AUTOINCREMENT,
  acteur_id INTEGER REFERENCES utilisateurs(id), action TEXT NOT NULL, objet TEXT, detail TEXT,
  cree_le TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE notifications (id INTEGER PRIMARY KEY AUTOINCREMENT,
  destinataire TEXT NOT NULL, canal TEXT NOT NULL DEFAULT 'email', evenement TEXT NOT NULL,
  charge TEXT, statut TEXT NOT NULL DEFAULT 'a_envoyer', cree_le TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE parametres (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL);

CREATE VIEW v_annonces_publiques AS
  SELECT a.id, f.code AS filiere, a.titre, a.description, a.unite, a.prix, a.date_dispo_prevue,
         a.qte_annoncee, (a.qte_annoncee - a.qte_bloquee - a.qte_confirmee) AS qte_restante,
         CASE WHEN a.qte_annoncee - a.qte_bloquee - a.qte_confirmee = 0 THEN 'entierement_reserve'
              ELSE 'ouverte' END AS etat
  FROM annonces a JOIN filieres f ON f.id = a.filiere_id WHERE a.statut = 'publiee';
CREATE VIEW v_reservations_anonymes AS
  SELECT reference, annonce_id, lot_id, quantite, statut, cree_le FROM reservations;

INSERT INTO roles(id,code,libelle) VALUES (1,'partenaire','Partenaire'),(2,'technicien','Technicien'),(3,'superviseur','Superviseur / Promoteur');
INSERT INTO permissions(code,libelle) VALUES
 ('annonce.proposer','Créer une proposition d''annonce'),('annonce.publier','Publier ou suspendre une annonce'),
 ('prevision.ecrire','Saisir et actualiser les prévisions'),
 ('reservation.creer','Réserver avec son compte'),('reservation.voir_propres','Voir ses propres réservations'),
 ('reservation.annuler_propre','Annuler sa propre demande'),
 ('reservation.voir_anonymisees','Voir les réservations anonymisées'),
 ('reservation.voir_complet','Voir les réservations avec coordonnées'),
 ('reservation.valider','Confirmer ou rejeter'),('reservation.annuler','Annuler une réservation'),
 ('reservation.corriger','Corriger une quantité (tracé)'),
 ('utilisateur.gerer','Gérer les comptes'),('stats.voir','Consulter les statistiques'),
 ('parametres.gerer','Gérer les paramètres'),('journal.voir','Consulter le journal');
INSERT INTO role_permissions(role_id,permission) VALUES
 (1,'reservation.creer'),(1,'reservation.voir_propres'),(1,'reservation.annuler_propre'),
 (2,'annonce.proposer'),(2,'prevision.ecrire'),(2,'reservation.voir_anonymisees');
INSERT INTO role_permissions(role_id,permission) SELECT 3, code FROM permissions
 WHERE code NOT IN ('reservation.creer','reservation.voir_propres','reservation.annuler_propre');
INSERT INTO filieres(id,code,nom,active) VALUES (1,'pisciculture','Pisciculture',1),(2,'aviculture','Aviculture',0),
 (3,'pintades','Pintades',0),(4,'cuniculture','Cuniculture',0);
INSERT INTO produits(filiere_id,nom,unite) VALUES (1,'Alevins','unité'),(1,'Poissons marchands','kg');
