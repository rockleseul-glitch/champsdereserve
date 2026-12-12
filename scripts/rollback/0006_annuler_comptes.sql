-- Retour arrière de la migration 0006 (À EXÉCUTER MANUELLEMENT, après sauvegarde : docs/08). Ne touche à aucune autre donnée.
-- Conséquences : les invitations non utilisées et la notion de superviseur principal disparaissent ; les comptes déjà activés restent intacts.
-- Les comptes encore « en attente » (jamais activés) seraient inutilisables (mot de passe aléatoire inconnu) : les supprimer à la main si besoin.
-- Si d1_migrations existe : DELETE FROM d1_migrations WHERE name = '0006_comptes_invitations.sql';  (pour pouvoir réappliquer plus tard)
DROP TRIGGER IF EXISTS trg_attente_upd;
DROP TRIGGER IF EXISTS trg_attente_ins;
DROP TRIGGER IF EXISTS trg_principal_protege;
DROP TRIGGER IF EXISTS trg_principal_upd;
DROP TRIGGER IF EXISTS trg_principal_ins;
DROP TRIGGER IF EXISTS trg_role_immuable;
DROP INDEX IF EXISTS ux_superviseur_principal;
DROP INDEX IF EXISTS idx_journal_acteur;
DROP INDEX IF EXISTS ux_invitation_ouverte;
DROP INDEX IF EXISTS idx_invitations_user;
DROP TABLE IF EXISTS invitations;
ALTER TABLE utilisateurs DROP COLUMN delegue_superviseurs;
ALTER TABLE utilisateurs DROP COLUMN principal;
ALTER TABLE utilisateurs DROP COLUMN active_le;
ALTER TABLE utilisateurs DROP COLUMN en_attente;
ALTER TABLE utilisateurs DROP COLUMN telephone;
