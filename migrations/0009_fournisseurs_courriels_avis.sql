-- Champ de Réserve – migration 0009 : rôle fournisseur, file d'e-mails, avis (plateforme et réservations).
-- Additive : aucune table, ligne ni colonne existante n'est supprimée ou réécrite. Les comptes, rôles et droits actuels ne changent pas.
-- Retour arrière : scripts/rollback/0009_annuler_fournisseurs_courriels_avis.sql (hors de ce dossier, jamais appliqué automatiquement).

-- 1) Rôle fournisseur et droits (explicites, rien ne s'hérite).
--    fournisseur.profil : son propre profil et sa propre position (jamais ceux d'un autre fournisseur : le serveur n'accepte aucun identifiant dans ces routes).
--    fournisseur.gerer  : superviseurs — créer, inviter, consulter, modifier, désactiver, réactiver.
INSERT INTO roles(id,code,libelle) VALUES (4,'fournisseur','Fournisseur');
INSERT INTO permissions(code,libelle) VALUES
 ('fournisseur.profil','Gérer son propre profil et sa propre position (fournisseur)'),
 ('fournisseur.gerer','Créer, inviter, consulter, modifier et désactiver les fournisseurs'),
 ('avis.plateforme.donner','Donner son avis sur la plateforme'),
 ('avis.reservation.donner','Donner son avis sur une réservation livrée'),
 ('avis.voir','Consulter les avis et les problèmes signalés'),
 ('avis.traiter','Marquer un problème signalé comme traité');
INSERT INTO role_permissions(role_id,permission) VALUES
 (4,'fournisseur.profil'),(4,'avis.plateforme.donner'),
 (1,'avis.plateforme.donner'),(1,'avis.reservation.donner'),
 (2,'avis.plateforme.donner'),
 (3,'fournisseur.gerer'),(3,'avis.voir'),(3,'avis.traiter');

-- 2) Profil fournisseur. Nom du contact = utilisateurs.nom ; e-mail = utilisateurs.email ; téléphone = utilisateurs.telephone (une seule source chacun).
--    La localisation en texte (pays, région, localité, adresse) vit ici ; la position GPS vit dans sites_geographiques (catégorie « fournisseur »).
CREATE TABLE fournisseurs (
  utilisateur_id INTEGER PRIMARY KEY REFERENCES utilisateurs(id),
  raison_sociale TEXT NOT NULL CHECK (length(trim(raison_sociale)) >= 2),
  activite TEXT,
  description TEXT,
  pays TEXT NOT NULL DEFAULT 'Côte d''Ivoire',
  region TEXT,
  localite TEXT,
  adresse TEXT,
  modifie_par INTEGER REFERENCES utilisateurs(id),
  cree_le TEXT NOT NULL DEFAULT (datetime('now')),
  modifie_le TEXT NOT NULL DEFAULT (datetime('now')));

-- Garde-fous AU NIVEAU BASE : un profil fournisseur n'existe que pour un compte de rôle fournisseur ; une position « fournisseur » que pour un compte fournisseur
-- (et « client » que pour un partenaire). Même une requête fautive ne peut pas mélanger les catégories.
CREATE TRIGGER trg_fournisseur_role BEFORE INSERT ON fournisseurs
WHEN (SELECT role_id FROM utilisateurs WHERE id = NEW.utilisateur_id) IS NOT (SELECT id FROM roles WHERE code = 'fournisseur')
BEGIN SELECT RAISE(ABORT, 'FOURNISSEUR_INVALIDE'); END;

CREATE TRIGGER trg_site_categorie BEFORE INSERT ON sites_geographiques
WHEN (NEW.categorie = 'fournisseur' AND (SELECT role_id FROM utilisateurs WHERE id = NEW.utilisateur_id) IS NOT (SELECT id FROM roles WHERE code = 'fournisseur'))
  OR (NEW.categorie = 'client' AND (SELECT role_id FROM utilisateurs WHERE id = NEW.utilisateur_id) IS NOT (SELECT id FROM roles WHERE code = 'partenaire'))
BEGIN SELECT RAISE(ABORT, 'SITE_CATEGORIE_INVALIDE'); END;

-- 3) Adresse e-mail facultative du client d'une réservation (pour les e-mails de suivi). Les réservations existantes n'en ont pas : aucun e-mail ne leur est envoyé.
ALTER TABLE reservation_contacts ADD COLUMN email TEXT;

-- 4) File d'e-mails (« boîte d'envoi »). Une ligne = un e-mail à un destinataire. cle_unique UNIQUE = jamais deux fois le même e-mail pour le même événement.
--    Statuts : a_envoyer → en_cours → envoye, ou echec (tentatives épuisées / refus définitif), ou non_configure (le service d'envoi n'était pas configuré :
--    la ligne n'est JAMAIS renvoyée plus tard, pour ne pas expédier des messages périmés le jour où le service est activé).
--    Aucun jeton, lien personnel ni mot de passe n'est conservé ici : les e-mails qui contiennent un lien personnel sont envoyés directement, sans file.
CREATE TABLE courriels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cle_unique TEXT NOT NULL UNIQUE,
  evenement TEXT NOT NULL,
  destinataire TEXT NOT NULL,
  utilisateur_id INTEGER,
  charge TEXT,
  statut TEXT NOT NULL DEFAULT 'a_envoyer' CHECK (statut IN ('a_envoyer','en_cours','envoye','echec','non_configure')),
  tentatives INTEGER NOT NULL DEFAULT 0,
  prochaine_tentative TEXT NOT NULL DEFAULT (datetime('now')),
  derniere_erreur TEXT,
  id_fournisseur TEXT,
  cree_le TEXT NOT NULL DEFAULT (datetime('now')),
  traite_le TEXT);
CREATE INDEX idx_courriels_file ON courriels(statut, prochaine_tentative);

-- 5) Avis sur la plateforme : une ligne par avis, l'auteur est toujours un compte connecté (identifié par le serveur, jamais par le corps de la requête).
CREATE TABLE avis_plateforme (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  utilisateur_id INTEGER NOT NULL REFERENCES utilisateurs(id),
  role TEXT NOT NULL,
  note INTEGER NOT NULL CHECK (note BETWEEN 1 AND 5),
  commentaire TEXT CHECK (commentaire IS NULL OR length(commentaire) <= 1000),
  probleme INTEGER NOT NULL DEFAULT 0 CHECK (probleme IN (0,1)),
  probleme_description TEXT CHECK (probleme_description IS NULL OR length(probleme_description) <= 1000),
  cree_le TEXT NOT NULL DEFAULT (datetime('now')),
  traite_le TEXT,
  traite_par INTEGER REFERENCES utilisateurs(id),
  CHECK (probleme = 0 OR (probleme_description IS NOT NULL AND length(trim(probleme_description)) >= 5)));
CREATE INDEX idx_avis_pf_user ON avis_plateforme(utilisateur_id, cree_le);
CREATE INDEX idx_avis_pf_probleme ON avis_plateforme(probleme, traite_le);

-- 6) Avis sur une réservation : UN SEUL avis par réservation (UNIQUE). Deux manières de prouver l'association à la réservation :
--    « compte » (le compte propriétaire de la réservation) ou « code_suivi » (réservation sans compte : référence + code de suivi, comme la page Suivi).
CREATE TABLE avis_reservation (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id INTEGER NOT NULL UNIQUE REFERENCES reservations(id),
  utilisateur_id INTEGER REFERENCES utilisateurs(id),
  origine TEXT NOT NULL CHECK (origine IN ('compte','code_suivi')),
  note_qualite INTEGER CHECK (note_qualite IS NULL OR note_qualite BETWEEN 1 AND 5),
  note_conformite INTEGER CHECK (note_conformite IS NULL OR note_conformite BETWEEN 1 AND 5),
  note_quantites INTEGER CHECK (note_quantites IS NULL OR note_quantites BETWEEN 1 AND 5),
  note_delais INTEGER CHECK (note_delais IS NULL OR note_delais BETWEEN 1 AND 5),
  note_generale INTEGER NOT NULL CHECK (note_generale BETWEEN 1 AND 5),
  commentaire TEXT CHECK (commentaire IS NULL OR length(commentaire) <= 1000),
  probleme INTEGER NOT NULL DEFAULT 0 CHECK (probleme IN (0,1)),
  probleme_description TEXT CHECK (probleme_description IS NULL OR length(probleme_description) <= 1000),
  cree_le TEXT NOT NULL DEFAULT (datetime('now')),
  traite_le TEXT,
  traite_par INTEGER REFERENCES utilisateurs(id),
  CHECK ((origine = 'compte' AND utilisateur_id IS NOT NULL) OR (origine = 'code_suivi' AND utilisateur_id IS NULL)),
  CHECK (probleme = 0 OR (probleme_description IS NOT NULL AND length(trim(probleme_description)) >= 5)));
CREATE INDEX idx_avis_resa_probleme ON avis_reservation(probleme, traite_le);

-- Une réservation non livrée ne peut pas recevoir d'avis, et un compte ne peut évaluer que SA réservation (réservation sans compte : utilisateur_id NULL des deux côtés).
CREATE TRIGGER trg_avis_resa_ins BEFORE INSERT ON avis_reservation
WHEN (SELECT statut FROM reservations WHERE id = NEW.reservation_id) IS NOT 'livree'
  OR (SELECT utilisateur_id FROM reservations WHERE id = NEW.reservation_id) IS NOT NEW.utilisateur_id
BEGIN SELECT RAISE(ABORT, 'AVIS_RESERVATION_INVALIDE'); END;

-- Un avis publié ne se modifie plus (seuls « traité le » et « traité par » changent, et seulement pour un problème signalé).
CREATE TRIGGER trg_avis_resa_immuable BEFORE UPDATE ON avis_reservation
WHEN NEW.reservation_id IS NOT OLD.reservation_id OR NEW.utilisateur_id IS NOT OLD.utilisateur_id OR NEW.origine IS NOT OLD.origine
  OR NEW.note_qualite IS NOT OLD.note_qualite OR NEW.note_conformite IS NOT OLD.note_conformite OR NEW.note_quantites IS NOT OLD.note_quantites
  OR NEW.note_delais IS NOT OLD.note_delais OR NEW.note_generale IS NOT OLD.note_generale OR NEW.commentaire IS NOT OLD.commentaire
  OR NEW.probleme IS NOT OLD.probleme OR NEW.probleme_description IS NOT OLD.probleme_description OR NEW.cree_le IS NOT OLD.cree_le
  OR (NEW.traite_le IS NOT OLD.traite_le AND OLD.probleme = 0)
BEGIN SELECT RAISE(ABORT, 'AVIS_IMMUABLE'); END;

CREATE TRIGGER trg_avis_pf_immuable BEFORE UPDATE ON avis_plateforme
WHEN NEW.utilisateur_id IS NOT OLD.utilisateur_id OR NEW.role IS NOT OLD.role OR NEW.note IS NOT OLD.note OR NEW.commentaire IS NOT OLD.commentaire
  OR NEW.probleme IS NOT OLD.probleme OR NEW.probleme_description IS NOT OLD.probleme_description OR NEW.cree_le IS NOT OLD.cree_le
  OR (NEW.traite_le IS NOT OLD.traite_le AND OLD.probleme = 0)
BEGIN SELECT RAISE(ABORT, 'AVIS_IMMUABLE'); END;
