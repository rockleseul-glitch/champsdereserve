-- Retour arrière de la migration 0007 (manuel, après sauvegarde). Restaure le déclencheur de 0006 ; ne touche à aucune donnée de comptes.
-- Perd : les jetons de réinitialisation en cours et l'historique des transferts (le journal d'audit, lui, est conservé).
-- Ensuite : DELETE FROM d1_migrations WHERE name = '0007_securite_comptes.sql';
DROP TRIGGER IF EXISTS trg_transfert_coherent;
DROP TRIGGER IF EXISTS trg_principal_upd;
CREATE TRIGGER trg_principal_upd BEFORE UPDATE OF principal ON utilisateurs
WHEN (NEW.principal = 1 AND NEW.role_id <> (SELECT id FROM roles WHERE code = 'superviseur')) OR (OLD.principal = 1 AND NEW.principal = 0)
BEGIN SELECT RAISE(ABORT, 'PRINCIPAL_INVALIDE'); END;
DROP INDEX IF EXISTS ux_transfert_en_cours;
DROP TABLE IF EXISTS transferts_principal;
DROP INDEX IF EXISTS ux_reinit_ouverte;
DROP INDEX IF EXISTS idx_reinit_user;
DROP TABLE IF EXISTS reinitialisations;
