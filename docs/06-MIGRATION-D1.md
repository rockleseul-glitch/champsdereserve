# Migrations D1 : état attendu, vérification, rattrapage

## État attendu
Cinq migrations, dans cet ordre : `0001_fondation` → `0002_moteur_reservation` → `0003_consolidation` → `0004_phase6` (photos, limites, notifications) → `0005_phase61` (gestion commerciale, historique, thème). Chaque fichier est enregistré par Wrangler dans la table `d1_migrations` (colonne `name` = nom du fichier) quand on utilise `wrangler d1 migrations apply`.

## Le risque
Une base initialisée avec `wrangler d1 execute --file=…` contient les objets mais **aucune ligne** dans `d1_migrations`. Un `migrations apply` voudrait alors rejouer 0001… et échouerait sur les `CREATE TABLE` déjà faits. Il ne faut ni supprimer, ni réinitialiser la base pour s'en sortir.

## Méthode (lecture seule d'abord)
1. `npm run migrations:requetes` affiche deux commandes. Exécutez-les :
   - objets : `npx wrangler d1 execute champ-de-reserve-db --remote --json --command "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'" > objets.json`
   - suivi : `npx wrangler d1 execute champ-de-reserve-db --remote --json --command "SELECT name FROM d1_migrations ORDER BY id" > migrations.json`. Si elle répond *no such table: d1_migrations*, c'est une information (base initialisée à la main) : ne créez pas `migrations.json`.
2. `node scripts/migrations.mjs analyser objets.json [migrations.json]` compare ce que contient la base à l'empreinte de chaque migration et donne un **verdict** :

| Verdict | Signification | Action |
|---|---|---|
| VIDE | aucune migration | `migrations apply` applique tout |
| A_JOUR | schéma et suivi cohérents | rien |
| A_APPLIQUER | suivi cohérent, il reste des fichiers | `migrations apply` n'applique que les manquants |
| A_RATTRAPER | objets présents, suivi absent ou incomplet | **ne pas** lancer `migrations apply` ; sauvegarde (docs/08), puis le SQL de rattrapage affiché : il crée `d1_migrations` si besoin et enregistre les fichiers déjà appliqués (`INSERT OR IGNORE`), sans rien rejouer ni toucher aux données ; ensuite seul le reste sera appliqué |
| INCOHERENTE | migration partielle, suite non continue, suivi annonçant des objets absents | **s'arrêter**, ne rien exécuter ; sauvegarde ; décision avec le développeur |

3. Après un rattrapage : `npx wrangler d1 migrations list champ-de-reserve-db --remote` ne doit lister que `0005_phase61.sql` (ou rien). Puis `npx wrangler d1 migrations apply champ-de-reserve-db --remote`.
4. Contrôle final : `GET /api/superviseur/diagnostic` (schéma complet) et `npm run test:reel` en préproduction.

## Ce qui est vérifié, et ce qui ne l'est pas
Vérifié localement (`node scripts/test-migrations.mjs`, 15 contrôles) : tous les cas ci-dessus sur des bases SQLite, rattrapage sans doublon ni perte, migration 0005 appliquée ensuite. **Non vérifié** : le comportement réel de D1 avec ce SQL (le schéma de `d1_migrations` utilisé dans le `CREATE TABLE IF NOT EXISTS` est celui de la documentation Wrangler ; s'il existe déjà, il est conservé tel quel). Faites d'abord l'essai sur la préproduction.

## Rappels
- **Sauvegarde d'abord** : `npx wrangler d1 export champ-de-reserve-db --remote --output=sauvegarde-avant-0005.sql` et notez le bookmark Time Travel (docs/08).
- La migration 0005 est additive : colonnes ajoutées, une table, une permission, la vue publique recréée. Aucune donnée n'est supprimée ni modifiée ; les réservations déjà enregistrées gardent `prix_unitaire` vide (« non enregistré »).
- **Appliquez les migrations AVANT de déployer le nouveau code** : le moteur écrit maintenant le prix dans la réservation (colonnes de 0005).

## Migration 0009 (fournisseurs, e-mails, avis)
Neuvième et dernière migration : `0009_fournisseurs_courriels_avis.sql`, **additive** (testée sur une base remplie : toutes les données existantes strictement identiques ; retour arrière testé : `scripts/rollback/0009_…sql`). **À appliquer avant le nouveau code** (le code lit les nouvelles tables). Empreinte reconnue par `scripts/migrations.mjs` (verdicts A_APPLIQUER / A_RATTRAPER inchangés).
