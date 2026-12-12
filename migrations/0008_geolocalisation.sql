-- Champ de Réserve – migration 0008 : géolocalisation des établissements (carte de la Côte d'Ivoire).
-- Additive : une table, un index, trois permissions. Aucune donnée existante n'est modifiée ni supprimée.
-- Retour arrière : scripts/rollback/0008_annuler_geolocalisation.sql (jamais appliqué automatiquement).
-- Il s'agit de SITES PROFESSIONNELS (établissements, exploitations). Aucune trace de déplacement de personnes n'est conservée :
-- une seule position par compte, saisie volontairement et confirmée avant enregistrement.

CREATE TABLE sites_geographiques (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  utilisateur_id INTEGER NOT NULL UNIQUE REFERENCES utilisateurs(id),
  categorie TEXT NOT NULL CHECK (categorie IN ('client','fournisseur')),
  nom_site TEXT NOT NULL,
  promoteur TEXT,
  telephone TEXT,
  localite TEXT,
  region TEXT,
  adresse TEXT,
  latitude REAL NOT NULL CHECK (latitude BETWEEN 4.0 AND 11.0),          -- boîte large autour de la Côte d'Ivoire ; le serveur applique la même vérification
  longitude REAL NOT NULL CHECK (longitude BETWEEN -9.5 AND -2.0),
  source_position TEXT NOT NULL CHECK (source_position IN ('gps','manuelle')),
  position_verifiee_le TEXT NOT NULL DEFAULT (datetime('now')),
  modifie_par INTEGER REFERENCES utilisateurs(id),
  cree_le TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX idx_sites_categorie ON sites_geographiques(categorie, region, localite);

-- Droits explicites (rien ne s'hérite) : lecture de la carte et saisie pour autrui = superviseur ; saisie de SA propre position = partenaire.
INSERT INTO permissions(code,libelle) VALUES
 ('carte.voir','Consulter la carte des clients et fournisseurs'),
 ('carte.gerer','Enregistrer ou corriger la position d''un client'),
 ('site.propre','Enregistrer la position de son propre établissement');
INSERT INTO role_permissions(role_id,permission) VALUES (3,'carte.voir'),(3,'carte.gerer'),(1,'site.propre');
