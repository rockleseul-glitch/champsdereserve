-- Champ de Réserve – migration 0004 : phase 6 (photos R2, limitation par IP, file de notifications)
-- Aucune donnée existante n'est supprimée. Seules les anciennes notifications « à envoyer »
-- (jamais envoyées : il n'existait aucun canal) sont requalifiées en notifications internes reçues.

-- 1) Permission dédiée aux photos : superviseur uniquement (les partenaires s'inscrivent librement,
--    ils ne doivent pas pouvoir téléverser de fichiers).
INSERT INTO permissions(code,libelle) VALUES ('photo.gerer','Gérer les photos des annonces');
INSERT INTO role_permissions(role_id,permission) VALUES (3,'photo.gerer');

-- 2) Photos des annonces (références R2). Plusieurs photos par annonce, une seule principale (index unique partiel).
CREATE TABLE annonce_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  annonce_id INTEGER NOT NULL REFERENCES annonces(id),
  cle_grand TEXT NOT NULL UNIQUE,
  cle_mini TEXT UNIQUE,
  type_mime TEXT NOT NULL CHECK (type_mime IN ('image/jpeg','image/png','image/webp')),
  largeur INTEGER NOT NULL CHECK (largeur > 0),
  hauteur INTEGER NOT NULL CHECK (hauteur > 0),
  octets INTEGER NOT NULL CHECK (octets > 0),
  principale INTEGER NOT NULL DEFAULT 0 CHECK (principale IN (0,1)),
  auteur_id INTEGER REFERENCES utilisateurs(id),
  cree_le TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX idx_photos_annonce ON annonce_photos(annonce_id, id);
CREATE UNIQUE INDEX ux_photo_principale ON annonce_photos(annonce_id) WHERE principale = 1;

-- Objets R2 à supprimer dont la suppression a échoué (réessayée par la tâche planifiée).
CREATE TABLE r2_a_purger (
  cle TEXT PRIMARY KEY,
  tentatives INTEGER NOT NULL DEFAULT 0,
  cree_le TEXT NOT NULL DEFAULT (datetime('now')));

-- 3) Limitation de débit par portée (empreinte d'adresse IP salée, jamais l'adresse en clair).
CREATE TABLE limites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  portee TEXT NOT NULL,
  cle TEXT NOT NULL,
  cree_le TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX idx_limites ON limites(portee, cle, cree_le);
CREATE INDEX idx_tentatives_date ON tentatives_connexion(cree_le);
CREATE INDEX idx_sessions_expire ON sessions(expire_le);

-- 4) Notifications : canal « interne » (toujours disponible) + file pour un canal externe (SMS, WhatsApp, e-mail)
--    avec dédoublonnage, nombre de tentatives, dernière erreur et date de traitement.
ALTER TABLE notifications ADD COLUMN cle_unique TEXT;
ALTER TABLE notifications ADD COLUMN tentatives INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notifications ADD COLUMN derniere_erreur TEXT;
ALTER TABLE notifications ADD COLUMN traite_le TEXT;
ALTER TABLE notifications ADD COLUMN lue INTEGER NOT NULL DEFAULT 0 CHECK (lue IN (0,1));
CREATE UNIQUE INDEX ux_notif_unique ON notifications(canal, destinataire, evenement, cle_unique) WHERE cle_unique IS NOT NULL;
CREATE INDEX idx_notif_statut ON notifications(statut, id);
CREATE INDEX idx_notif_dest ON notifications(destinataire, id);
UPDATE notifications SET canal = 'interne', statut = 'recue' WHERE canal = 'email' AND statut = 'a_envoyer';
