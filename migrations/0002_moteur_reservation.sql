-- Champ de Réserve – migration 0002 : garde-fous du moteur de réservation
-- Chaque transition de statut ne peut se produire qu'une fois par réservation (anti double déduction).
ALTER TABLE statuts_historique ADD COLUMN jeton TEXT;
CREATE UNIQUE INDEX ux_hist_jeton ON statuts_historique(jeton) WHERE jeton IS NOT NULL;
CREATE UNIQUE INDEX ux_hist_transition ON statuts_historique(reservation_id, ancien) WHERE ancien IS NOT NULL;

ALTER TABLE reservations ADD COLUMN prete INTEGER NOT NULL DEFAULT 0 CHECK (prete IN (0,1));
ALTER TABLE reservations ADD COLUMN version INTEGER NOT NULL DEFAULT 0;

-- Corrections de quantité, tracées ; une seule correction possible par version de la réservation.
CREATE TABLE corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id),
  version_avant INTEGER NOT NULL,
  ancienne_qte INTEGER NOT NULL, nouvelle_qte INTEGER NOT NULL CHECK (nouvelle_qte > 0),
  acteur_id INTEGER REFERENCES utilisateurs(id), motif TEXT NOT NULL,
  cree_le TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (reservation_id, version_avant));

CREATE INDEX idx_resa_utilisateur ON reservations(utilisateur_id);
CREATE INDEX idx_contacts_tel ON reservation_contacts(telephone);
