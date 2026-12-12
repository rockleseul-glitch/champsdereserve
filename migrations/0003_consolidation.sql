-- Champ de Réserve – migration 0003 : consolidation de la phase 4
-- 1) Fiche produit complète (espèce, photo, conditions de retrait, quantité réellement disponible).
-- 2) Garde-fou de lot : plusieurs annonces d'un même lot ne peuvent jamais annoncer plus que la
--    quantité commercialisable de sa dernière prévision (cahier : « une même production ne doit
--    jamais être vendue plusieurs fois »).
-- 3) Vue publique enrichie. Aucune donnée existante n'est modifiée ni supprimée.

ALTER TABLE annonces ADD COLUMN espece TEXT;
ALTER TABLE annonces ADD COLUMN photo_url TEXT;
ALTER TABLE annonces ADD COLUMN conditions_retrait TEXT;
ALTER TABLE annonces ADD COLUMN qte_reelle INTEGER CHECK (qte_reelle IS NULL OR qte_reelle >= 0);

-- Quantité engagée d'un lot : une annonce clôturée ne retient que ce qui a été réellement réservé.
CREATE TRIGGER trg_lot_stock_ins BEFORE INSERT ON annonces
WHEN NEW.statut <> 'close'
 AND NEW.qte_annoncee + COALESCE((SELECT SUM(CASE WHEN statut = 'close' THEN qte_bloquee + qte_confirmee ELSE qte_annoncee END)
                                  FROM annonces WHERE lot_id = NEW.lot_id), 0)
     > COALESCE((SELECT qte_annoncable FROM previsions WHERE lot_id = NEW.lot_id ORDER BY id DESC LIMIT 1), 0)
BEGIN SELECT RAISE(ABORT, 'STOCK_LOT'); END;

-- Ne se déclenche que lorsque l'exposition augmente ou qu'une annonce (re)devient vendable :
-- suspendre, clôturer ou modifier le prix / la description d'une annonce reste toujours possible.
CREATE TRIGGER trg_lot_stock_upd BEFORE UPDATE OF qte_annoncee, statut, lot_id ON annonces
WHEN NEW.statut <> 'close'
 AND ((NEW.statut <> OLD.statut AND NEW.statut IN ('brouillon', 'proposee', 'publiee')) OR NEW.qte_annoncee > OLD.qte_annoncee OR NEW.lot_id <> OLD.lot_id)
 AND NEW.qte_annoncee + COALESCE((SELECT SUM(CASE WHEN statut = 'close' THEN qte_bloquee + qte_confirmee ELSE qte_annoncee END)
                                  FROM annonces WHERE lot_id = NEW.lot_id AND id <> NEW.id), 0)
     > COALESCE((SELECT qte_annoncable FROM previsions WHERE lot_id = NEW.lot_id ORDER BY id DESC LIMIT 1), 0)
BEGIN SELECT RAISE(ABORT, 'STOCK_LOT'); END;

DROP VIEW v_annonces_publiques;
CREATE VIEW v_annonces_publiques AS
  SELECT a.id, f.code AS filiere, p.nom AS produit, a.espece, a.titre, a.description, a.unite, a.prix,
         a.photo_url, a.conditions_retrait, a.date_dispo_prevue, a.qte_reelle,
         a.qte_annoncee, (a.qte_bloquee + a.qte_confirmee) AS qte_reservee,
         (a.qte_annoncee - a.qte_bloquee - a.qte_confirmee) AS qte_restante,
         CASE WHEN a.qte_annoncee - a.qte_bloquee - a.qte_confirmee = 0 THEN 'entierement_reserve'
              ELSE 'ouverte' END AS etat
  FROM annonces a JOIN filieres f ON f.id = a.filiere_id JOIN produits p ON p.id = a.produit_id
  WHERE a.statut = 'publiee';
