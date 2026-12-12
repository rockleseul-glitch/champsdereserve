# Guide de déploiement Cloudflare — pour le propriétaire

**Vous réalisez vous-même ces opérations. Ne me transmettez jamais un mot de passe, un jeton Cloudflare, le secret `IP_SALT` ni un export de base.** Rien de ce guide n'a été exécuté par moi sur Cloudflare : les commandes correspondent aux fichiers du projet (scripts de `package.json`, `wrangler.toml`), mais leur effet réel reste à constater.

Ordre recommandé : **1 → 2 → 3 : d'abord une PRÉPRODUCTION** (copie séparée, pour les essais complets), puis la production. Une préproduction coûte peu et évite de polluer les vraies données.

## Avant de commencer (sur votre machine)
`npm install` (génère `package-lock.json`, à conserver) puis `npx playwright install chromium` si vous voulez rejouer les tests d'interface (`npm run test:complet`). Sans Playwright/Chromium ces tests s'arrêtent avec le **code 3** et un message : ce n'est jamais un succès.

## Deux façons de travailler
- **A. Avec un ordinateur** (ou Termux sur Android) : toutes les commandes ci-dessous, avec Node 20+ et Wrangler ≥ 4.20 (`npm i -D wrangler@latest`, puis `npx wrangler login`).
- **B. Depuis le téléphone seul** : tableau de bord Cloudflare + dépôt GitHub (comme pour vos autres applications). Voir §B en fin de guide ; je n'ai pas pu vérifier chaque écran du tableau de bord (leurs noms changent).

## 1. Créer les ressources
Production :
```
npx wrangler d1 create champ-de-reserve-db            # affiche l'identifiant (database_id)
npx wrangler r2 bucket create champ-de-reserve-photos
```
Préproduction :
```
npx wrangler d1 create champ-de-reserve-db-preprod
npx wrangler r2 bucket create champ-de-reserve-photos-preprod
```
Collez chaque `database_id` dans `wrangler.toml` : la ligne `database_id` du haut du fichier (production) et celle de la section `[[env.preproduction.d1_databases]]` (préproduction). Ne laissez aucune valeur `A_REMPLACER…` : le déploiement la refuse.

## 2. Secret (jamais dans un fichier du projet)
Choisissez vous-même une chaîne aléatoire d'au moins 32 caractères (gestionnaire de mots de passe).
```
npx wrangler secret put IP_SALT                          # production
npx wrangler secret put IP_SALT --env preproduction      # préproduction (une autre valeur)
```
Aucune autre variable ni clé n'est nécessaire. **Sans ce secret, les limites par IP fonctionnent avec un sel par défaut public (moins protégé) et `test:reel` / `verifier:production` échouent : ne sautez pas cette étape.** La variable `ENVIRONNEMENT` est déjà dans `wrangler.toml` (« production » en haut, « preproduction » dans la section dédiée) : **ne la modifiez pas pour contourner un refus du script d'essai**.

> Wrangler peut afficher un avertissement indiquant que plusieurs environnements sont définis quand vous lancez une commande sans `--env` (production) : c'est attendu (non vérifié par moi). Ne passez jamais `--env preproduction` pour la production, ni l'inverse.

## 3. Migrations (ordre : 0001 → 0002 → 0003 → 0004 → 0005)
**Base neuve** :
```
npx wrangler d1 migrations apply champ-de-reserve-db-preprod --remote --env preproduction     # = npm run migrer:preprod
npx wrangler d1 migrations apply champ-de-reserve-db --remote                                 # = npm run migrer
```
**Base déjà existante** (créée à la main, ou déjà en phase 6) : ne lancez **pas** `migrations apply` tout de suite. Suivez `docs/06-MIGRATION-D1.md` : `npm run migrations:requetes`, puis `node scripts/migrations.mjs analyser objets.json [migrations.json]`. Le verdict indique la marche à suivre exacte ; ne supprimez et ne réinitialisez jamais la base.
Vérification : `npx wrangler d1 migrations list champ-de-reserve-db --remote` doit répondre qu'il n'y a plus rien à appliquer.

## 4. Premier compte superviseur
```
MDP='un-mot-de-passe-d-au-moins-12-caracteres' node scripts/creer-superviseur.mjs "Nom Prénom" "identifiant"
```
Le script affiche une instruction SQL (seul le hash est écrit). Exécutez-la :
```
npx wrangler d1 execute champ-de-reserve-db --remote --command "<le SQL affiché>"
```
Idem pour la préproduction avec `champ-de-reserve-db-preprod --remote --env preproduction`. Notez que le mot de passe apparaît dans votre historique de commandes : changez-le dès qu'une fonction de changement de mot de passe existera (décision en attente), ou utilisez un mot de passe dédié à l'initialisation.

## 5. Déployer la préproduction puis l'essayer
```
npm run deploy:preprod
```
Ouvrez `https://champ-de-reserve-preproduction.<votre-sous-domaine>.workers.dev/api/sante` : la réponse doit contenir `"environnement":"preproduction"`.
Essai complet (écrit des données d'essai, puis les supprime) :
```
BASE_URL=https://champ-de-reserve-preproduction.<votre-sous-domaine>.workers.dev SUP_ID='identifiant' SUP_MDP='mot de passe' npm run test:reel
```
Attendu sur le vrai déploiement : **tous les contrôles réussis** (schéma, migrations 0001→0005 enregistrées, R2, IP Cloudflare, `IP_SALT`, en-têtes, permissions, photos, réservations simultanées, limitation). Tout échec : ne déployez pas en production ; notez le message exact.

## 6. Déployer la production
```
npm run deploy
```
Puis, **sans rien écrire** dans la base de production :
```
BASE_URL=https://champ-de-reserve.<votre-sous-domaine>.workers.dev SUP_ID='identifiant' SUP_MDP='mot de passe' npm run verifier:production
```
(Le script refuse d'écrire des données d'essai sur la production ; ce mode lit seulement. Il ouvre une session de connexion, qui laisse une entrée au journal.) Les 3 contrôles d'infrastructure (IP Cloudflare, `IP_SALT`, migrations enregistrées) doivent être au vert.

## 7. Tests après déploiement (à faire vous-même, sur téléphone Android et ordinateur)
- Accueil, catalogue, fiche, suivi : lisibles en thème clair, sombre et automatique ; le choix reste après rechargement.
- Connexion superviseur → **Commerce** : créer un produit, une offre (sans inventer de prix : saisissez vos vrais prix), publier, vérifier dans un navigateur sans connexion.
- Réservation d'essai depuis un autre appareil ; confirmer ; **changer le prix de l'offre** ; vérifier que la réservation affiche toujours l'ancien prix (détail de la réservation).
- Photo : téléverser une photo prise avec le téléphone (position activée), la rouvrir (clic droit → enregistrer l'image, ou outil EXIF) : aucune position GPS ne doit subsister.
- Désactiver puis réactiver un produit : l'offre disparaît puis reste à republier.
- Taper dans un formulaire puis tenter de quitter : un avertissement doit apparaître.
- Supprimer ensuite vos données d'essai de production **à la main** (offres/réservations d'essai) : le nettoyage automatique est volontairement refusé en production.

## 8. Sauvegarde et restauration
Voir `docs/08-SAUVEGARDE-RESTAURATION.md` (commandes exactes : `d1 export`, `d1 time-travel info/restore`, restauration depuis un export dans une base séparée, contrôle des photos). **Avant toute opération sur une base existante** : `npx wrangler d1 export champ-de-reserve-db --remote --output=sauvegarde-AAAA-MM-JJ.sql`, à garder hors Cloudflare. À tester une fois sur la préproduction.

## 9. Recommandé
Règle de limitation de débit Cloudflare (WAF) sur `/api/auth/*` et `/api/suivi` (docs/05 §7) : elle couvre le cas où quelqu'un bloque un compte en multipliant les échecs depuis plusieurs adresses.

## B. Depuis le téléphone seul (GitHub + tableau de bord) — non vérifié par moi
1. Dans le tableau de bord Cloudflare (navigateur du téléphone, mode « ordinateur » si besoin) : créer la base D1 et le bucket R2 (noms du §1), noter le `database_id`.
2. Dans votre dépôt GitHub : modifier `wrangler.toml` (database_id) et déposer le projet.
3. Workers et Pages → Créer → importer le dépôt GitHub (« Workers Builds »). Dans la configuration du build, la **commande de déploiement** peut être personnalisée ; Cloudflare documente `npx wrangler deploy` par défaut. Pour appliquer les migrations avant chaque déploiement : `npx wrangler d1 migrations apply champ-de-reserve-db --remote && npx wrangler deploy`. **À vérifier** : que le jeton du build a bien le droit d'écrire dans D1 (sinon la commande échoue : lisez le journal du build).
4. Le secret `IP_SALT` se définit dans les paramètres du Worker (Variables et secrets → type « Secret »).
5. Les commandes `npm run test:reel` / `verifier:production` et la création du premier superviseur (§4) demandent Node : sans ordinateur, exécutez le SQL du superviseur dans la console D1 du tableau de bord (générez-le une fois sur un ordinateur ou un service de confiance ; ne l'envoyez à personne).
