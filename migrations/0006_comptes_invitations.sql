-- Champ de Réserve – migration 0006 : gestion des utilisateurs (invitations, superviseur principal, comptes en attente d'activation)
-- Additive : aucune table, ligne ni colonne existante n'est supprimée ou réécrite. Retour arrière : scripts/rollback/0006_annuler_comptes.sql (hors de ce dossier, jamais appliqué automatiquement).
-- Données existantes : tous les comptes actuels restent actifs avec leurs droits. Un seul changement de donnée est fait (voir 3) : le plus ancien superviseur actif devient « principal ».

-- 1) Colonnes ajoutées à utilisateurs (valeurs par défaut = comportement actuel : compte normal, déjà activé).
ALTER TABLE utilisateurs ADD COLUMN telephone TEXT;                                                                     -- coordonnées professionnelles (facultatif) ; l'e-mail existe déjà (colonne email)
ALTER TABLE utilisateurs ADD COLUMN en_attente INTEGER NOT NULL DEFAULT 0 CHECK (en_attente IN (0,1));                  -- 1 = invité, n'a pas encore défini son mot de passe : aucun accès
ALTER TABLE utilisateurs ADD COLUMN active_le TEXT;                                                                     -- date d'activation par invitation (NULL pour les comptes créés avant cette migration)
ALTER TABLE utilisateurs ADD COLUMN principal INTEGER NOT NULL DEFAULT 0 CHECK (principal IN (0,1));                    -- superviseur principal (un seul, garanti par l'index unique ci-dessous)
ALTER TABLE utilisateurs ADD COLUMN delegue_superviseurs INTEGER NOT NULL DEFAULT 0 CHECK (delegue_superviseurs IN (0,1)); -- délégation explicite du droit d'inviter des superviseurs (accordée par le principal seul)

-- 2) Invitations : le jeton n'est JAMAIS stocké, seulement son empreinte SHA-256. Un seul lien non utilisé et non révoqué par compte.
CREATE TABLE invitations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  utilisateur_id INTEGER NOT NULL REFERENCES utilisateurs(id),
  jeton_hash TEXT NOT NULL UNIQUE,
  cree_par INTEGER REFERENCES utilisateurs(id),
  cree_le TEXT NOT NULL DEFAULT (datetime('now')),
  expire_le TEXT NOT NULL,
  utilise_le TEXT,
  revoquee_le TEXT,
  revoquee_par INTEGER REFERENCES utilisateurs(id));
CREATE INDEX idx_invitations_user ON invitations(utilisateur_id, id);
CREATE UNIQUE INDEX ux_invitation_ouverte ON invitations(utilisateur_id) WHERE utilise_le IS NULL AND revoquee_le IS NULL;
CREATE INDEX idx_journal_acteur ON journal(acteur_id, action, id);

-- 3) Superviseur principal des bases existantes : le plus ancien superviseur actif (à vérifier par le propriétaire avant déploiement, voir docs/16).
UPDATE utilisateurs SET principal = 1
 WHERE id = (SELECT MIN(id) FROM utilisateurs WHERE role_id = (SELECT id FROM roles WHERE code = 'superviseur') AND actif = 1)
   AND NOT EXISTS (SELECT 1 FROM utilisateurs WHERE principal = 1);
CREATE UNIQUE INDEX ux_superviseur_principal ON utilisateurs(principal) WHERE principal = 1;

-- 4) Garde-fous AU NIVEAU BASE (en plus des contrôles du serveur) : même une requête fautive ne peut pas
--    changer le rôle d'un compte, créer un « principal » qui n'est pas superviseur, désactiver ou rétrograder le principal,
--    ni activer un compte invité qui n'a pas défini son mot de passe.
CREATE TRIGGER trg_role_immuable BEFORE UPDATE OF role_id ON utilisateurs
WHEN NEW.role_id <> OLD.role_id
BEGIN SELECT RAISE(ABORT, 'ROLE_IMMUABLE'); END;

CREATE TRIGGER trg_principal_ins BEFORE INSERT ON utilisateurs
WHEN NEW.principal = 1 AND NEW.role_id <> (SELECT id FROM roles WHERE code = 'superviseur')
BEGIN SELECT RAISE(ABORT, 'PRINCIPAL_INVALIDE'); END;

CREATE TRIGGER trg_principal_upd BEFORE UPDATE OF principal ON utilisateurs
WHEN (NEW.principal = 1 AND NEW.role_id <> (SELECT id FROM roles WHERE code = 'superviseur')) OR (OLD.principal = 1 AND NEW.principal = 0)
BEGIN SELECT RAISE(ABORT, 'PRINCIPAL_INVALIDE'); END;

CREATE TRIGGER trg_principal_protege BEFORE UPDATE OF actif ON utilisateurs
WHEN OLD.principal = 1 AND NEW.actif = 0
BEGIN SELECT RAISE(ABORT, 'PRINCIPAL_PROTEGE'); END;

CREATE TRIGGER trg_attente_ins BEFORE INSERT ON utilisateurs
WHEN NEW.en_attente = 1 AND NEW.actif = 1
BEGIN SELECT RAISE(ABORT, 'COMPTE_NON_ACTIVE'); END;

CREATE TRIGGER trg_attente_upd BEFORE UPDATE OF actif, en_attente ON utilisateurs
WHEN NEW.en_attente = 1 AND NEW.actif = 1
BEGIN SELECT RAISE(ABORT, 'COMPTE_NON_ACTIVE'); END;
