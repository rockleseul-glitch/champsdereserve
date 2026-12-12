-- Retour arrière de la migration 0009. À n'exécuter qu'APRÈS sauvegarde (docs/08) : supprime les profils fournisseurs, la file d'e-mails et TOUS les avis.
-- Les comptes de rôle fournisseur doivent être supprimés avant (la ligne du rôle est retirée en dernier) :
--   le script s'arrête sur une erreur de clé étrangère s'il en reste, sans rien casser d'autre.
DROP TRIGGER IF EXISTS trg_avis_pf_immuable;
DROP TRIGGER IF EXISTS trg_avis_resa_immuable;
DROP TRIGGER IF EXISTS trg_avis_resa_ins;
DROP TRIGGER IF EXISTS trg_site_categorie;
DROP TRIGGER IF EXISTS trg_fournisseur_role;
DROP INDEX IF EXISTS idx_avis_resa_probleme;
DROP INDEX IF EXISTS idx_avis_pf_probleme;
DROP INDEX IF EXISTS idx_avis_pf_user;
DROP INDEX IF EXISTS idx_courriels_file;
DROP TABLE IF EXISTS avis_reservation;
DROP TABLE IF EXISTS avis_plateforme;
DROP TABLE IF EXISTS courriels;
DROP TABLE IF EXISTS fournisseurs;
ALTER TABLE reservation_contacts DROP COLUMN email;
DELETE FROM sites_geographiques WHERE categorie = 'fournisseur';
DELETE FROM role_permissions WHERE permission IN ('fournisseur.profil','fournisseur.gerer','avis.plateforme.donner','avis.reservation.donner','avis.voir','avis.traiter');
DELETE FROM permissions WHERE code IN ('fournisseur.profil','fournisseur.gerer','avis.plateforme.donner','avis.reservation.donner','avis.voir','avis.traiter');
DELETE FROM roles WHERE code = 'fournisseur';
