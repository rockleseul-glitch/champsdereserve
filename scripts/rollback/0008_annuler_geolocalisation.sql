-- Retour arrière de la migration 0008. À n'exécuter qu'après sauvegarde (docs/08) : supprime les positions saisies.
DELETE FROM role_permissions WHERE permission IN ('carte.voir','carte.gerer','site.propre');
DELETE FROM permissions WHERE code IN ('carte.voir','carte.gerer','site.propre');
DROP INDEX IF EXISTS idx_sites_categorie;
DROP TABLE IF EXISTS sites_geographiques;
