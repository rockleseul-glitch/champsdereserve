-- Champ de Réserve – migration 0005 : phase 6.1 (gestion commerciale autonome, historique commercial, thème par compte)
-- Aucune donnée existante n'est supprimée ni modifiée. Aucun prix, stock ou produit commercial n'est inséré.

-- 1) Produits : description, espèce, état actif (un produit désactivé n'est plus proposé au public ni aux nouveaux lots).
ALTER TABLE produits ADD COLUMN description TEXT;
ALTER TABLE produits ADD COLUMN espece TEXT;
ALTER TABLE produits ADD COLUMN actif INTEGER NOT NULL DEFAULT 1 CHECK (actif IN (0,1));

-- 2) Annonces (offres) : période de disponibilité et information tarifaire affichée aux clients.
ALTER TABLE annonces ADD COLUMN date_dispo_fin TEXT;
ALTER TABLE annonces ADD COLUMN info_tarifaire TEXT;

-- 3) Réservations : prix et unité au moment de la demande (instantané écrit par le moteur dans la même instruction que la réservation).
--    NULL = réservation antérieure à cette migration ou annonce sans prix : le prix n'est jamais reconstitué après coup.
ALTER TABLE reservations ADD COLUMN prix_unitaire INTEGER;
ALTER TABLE reservations ADD COLUMN unite_vente TEXT;

-- 4) Historique commercial : qui a changé quoi (produits, offres, présentation), valeurs avant/après.
CREATE TABLE commerce_historique (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  objet TEXT NOT NULL CHECK (objet IN ('produit','offre','presentation')),
  objet_id INTEGER,
  champ TEXT NOT NULL,
  ancienne_valeur TEXT,
  nouvelle_valeur TEXT,
  acteur_id INTEGER REFERENCES utilisateurs(id),
  cree_le TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX idx_commerce_hist ON commerce_historique(objet, objet_id, id);

-- 5) Droit dédié : superviseur uniquement (les partenaires s'inscrivent librement, le technicien ne gère pas le commerce).
INSERT INTO permissions(code,libelle) VALUES ('commerce.gerer','Gérer les produits, prix, stocks et la présentation commerciale');
INSERT INTO role_permissions(role_id,permission) VALUES (3,'commerce.gerer');

-- 6) Préférence de thème (clair, sombre, auto) conservée par compte.
ALTER TABLE utilisateurs ADD COLUMN theme TEXT CHECK (theme IS NULL OR theme IN ('clair','sombre','auto'));

-- 7) Vue publique : description et espèce du produit en repli ; produit désactivé = absent du catalogue.
DROP VIEW v_annonces_publiques;
CREATE VIEW v_annonces_publiques AS
  SELECT a.id, f.code AS filiere, p.nom AS produit, COALESCE(a.espece, p.espece) AS espece, a.titre,
         COALESCE(a.description, p.description) AS description, a.unite, a.prix, a.info_tarifaire,
         a.photo_url, a.conditions_retrait, a.date_dispo_prevue, a.date_dispo_fin, a.qte_reelle,
         a.qte_annoncee, (a.qte_bloquee + a.qte_confirmee) AS qte_reservee,
         (a.qte_annoncee - a.qte_bloquee - a.qte_confirmee) AS qte_restante,
         CASE WHEN a.qte_annoncee - a.qte_bloquee - a.qte_confirmee = 0 THEN 'entierement_reserve'
              ELSE 'ouverte' END AS etat
  FROM annonces a JOIN filieres f ON f.id = a.filiere_id JOIN produits p ON p.id = a.produit_id
  WHERE a.statut = 'publiee' AND p.actif = 1;
