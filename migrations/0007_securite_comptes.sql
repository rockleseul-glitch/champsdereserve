-- Champ de Réserve – migration 0007 : récupération de mot de passe et transfert du superviseur principal.
-- Additive : une table pour les jetons de réinitialisation, une table de transferts (marqueur + audit), deux index, un déclencheur remplacé, un ajouté.
-- Aucune donnée existante n'est modifiée. Retour arrière : scripts/rollback/0007_annuler_securite.sql.

-- 1) Jetons de réinitialisation : seule l'empreinte SHA-256 est stockée ; un seul jeton ouvert par compte (une nouvelle demande invalide l'ancien).
CREATE TABLE reinitialisations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  utilisateur_id INTEGER NOT NULL REFERENCES utilisateurs(id),
  jeton_hash TEXT NOT NULL UNIQUE,
  mode TEXT NOT NULL CHECK (mode IN ('courriel','superviseur')),   -- courriel : envoyé par un fournisseur configuré ; superviseur : lien transmis par un superviseur autorisé
  cree_par INTEGER REFERENCES utilisateurs(id),
  cree_le TEXT NOT NULL DEFAULT (datetime('now')),
  expire_le TEXT NOT NULL,
  utilise_le TEXT,
  invalide_le TEXT);
CREATE INDEX idx_reinit_user ON reinitialisations(utilisateur_id, id);
CREATE UNIQUE INDEX ux_reinit_ouverte ON reinitialisations(utilisateur_id) WHERE utilise_le IS NULL AND invalide_le IS NULL;

-- 2) Transferts du statut de principal. Une ligne « en cours » est le seul laissez-passer qui autorise les déclencheurs à rétrograder
--    l'ancien principal et à promouvoir le nouveau ; elle n'existe que le temps d'un lot atomique (application ou procédure d'urgence).
CREATE TABLE transferts_principal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ancien_id INTEGER NOT NULL REFERENCES utilisateurs(id),
  nouveau_id INTEGER NOT NULL REFERENCES utilisateurs(id),
  origine TEXT NOT NULL CHECK (origine IN ('application','urgence')),
  en_cours INTEGER NOT NULL DEFAULT 1 CHECK (en_cours IN (0,1)),
  cree_le TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (ancien_id <> nouveau_id));
CREATE UNIQUE INDEX ux_transfert_en_cours ON transferts_principal(en_cours) WHERE en_cours = 1;

-- Remplace le déclencheur de 0006 : le statut de principal ne change plus que dans un transfert en cours, et seulement vers un superviseur actif.
DROP TRIGGER trg_principal_upd;
CREATE TRIGGER trg_principal_upd BEFORE UPDATE OF principal ON utilisateurs
WHEN NEW.principal <> OLD.principal AND NOT (
  (OLD.principal = 1 AND NEW.principal = 0 AND EXISTS (SELECT 1 FROM transferts_principal WHERE en_cours = 1 AND ancien_id = OLD.id))
  OR (OLD.principal = 0 AND NEW.principal = 1 AND NEW.role_id = (SELECT id FROM roles WHERE code = 'superviseur') AND NEW.actif = 1 AND NEW.en_attente = 0
      AND EXISTS (SELECT 1 FROM transferts_principal WHERE en_cours = 1 AND nouveau_id = NEW.id)))
BEGIN SELECT RAISE(ABORT, 'PRINCIPAL_INVALIDE'); END;

-- Au moment de clore le transfert, il doit exister EXACTEMENT un principal : sinon tout le lot est annulé (jamais zéro, jamais deux).
CREATE TRIGGER trg_transfert_coherent BEFORE UPDATE OF en_cours ON transferts_principal
WHEN NEW.en_cours = 0 AND (SELECT COUNT(*) FROM utilisateurs WHERE principal = 1) <> 1
BEGIN SELECT RAISE(ABORT, 'TRANSFERT_INCOHERENT'); END;
