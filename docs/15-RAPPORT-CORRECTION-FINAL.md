# Champ de Réserve — Phase 6.1 : rapport de correction finale

**VERDICT : PRÊT POUR LA PRÉPRODUCTION CLOUDFLARE. PAS PRÊT POUR LA PRODUCTION.**
Tout ce qui peut être exécuté localement l'a été et a réussi (voir §4). Aucun test n'a pu être fait sur un vrai D1, un vrai R2, un vrai Worker ni un téléphone Android : la production reste conditionnée à `npm run test:reel` réussi sur la préproduction (§7).

## 1. Anomalies effectivement corrigées
| # | Anomalie | Cause établie | Correction |
|---|---|---|---|
| 1 | « column index out of range » à la consultation de l'historique commercial (audit) | **Non reproduite** ici avec le code d'origine (Node v22.23.5 : l'historique répondait, avec et sans filtres). Le message est reproduit quand le nombre de valeurs liées ne correspond pas aux paramètres : la liaison des paramètres numérotés (`?1`, `?2`, utilisés une seule fois dans l'application) de `node:sqlite` diffère selon les versions de Node. La requête était valide pour D1 : le défaut relève **du simulateur et de son moteur SQLite, pas de la logique applicative** | (a) `scripts/d1-simule.mjs` : les `?N` sont ramenés à des `?` anonymes dans l'ordre d'apparition, avec une erreur claire si le nombre de valeurs est incohérent (plus de décalage silencieux) ; (b) par prudence et sans changer le résultat, la requête de `src/commerce.js` utilise désormais des `?` anonymes (équivalent strict, accepté partout, y compris D1) ; aucun contrôle supprimé. 7 tests de régression ajoutés (§4, section L) |
| 2 | Les tests d'interface se terminaient par un **succès (code 0) quand Playwright ou Chromium manquait** | `process.exit(0)` après un simple message « ignorés » | Nouveau `scripts/_navigateur.mjs` : message explicite et **code de sortie 3** (« non exécuté ») si le module ou Chromium manque ou ne démarre pas. Les deux scripts d'interface l'utilisent. Les deux cas ont été provoqués : code 3 dans les deux. Playwright est déclaré en `devDependencies` (`^1.63.0`), `engines.node` ≥ 22.5. Nouvelle commande `npm run test:complet` |
| 3 | Le nettoyage des données d'essai laissait **une notification du superviseur orpheline** (proposition d'annonce d'essai) | trouvé par le nouveau test « état métier identique avant/après un essai en préproduction » | `nettoyerDonneesEssai` supprime aussi les notifications qui désignent une annonce ou un lot d'essai ; assertion de régression ajoutée |
| 4 | `verifier-config` ne contrôlait pas que la préproduction avait **son propre nom de Worker** | absence de contrôle | refus si le nom est absent ou identique à celui de la production |

Aucune migration, aucune règle métier, aucun mécanisme de connexion ou de hachage, aucun schéma n'a été modifié dans cette mission.

## 2. Fichiers modifiés ou créés (depuis la livraison précédente de la phase 6.1)
**Modifiés** : `src/commerce.js` (requête de l'historique ; nettoyage des notifications d'essai), `scripts/d1-simule.mjs`, `scripts/verifier-config.mjs`, `scripts/test-interface.mjs`, `scripts/test-interface-phase61.mjs`, `scripts/test-phase61.mjs`, `scripts/test-migrations.mjs`, `package.json`, documentation (`docs/03`, `docs/13`, `docs/14`, `README.md`).
**Créés** : `scripts/_navigateur.mjs`, `scripts/test-metadonnees.mjs`, `scripts/test-config.mjs`, `scripts/test-garde-reel.mjs`, `scripts/fixtures/exif-{alpha.png,anime.webp,cmyk.jpg,icc.jpg,progressif.jpg,sans-perte.webp}`, `docs/15-RAPPORT-CORRECTION-FINAL.md`.

## 3. Contrôles demandés : constats
- **Authentification / limiteur** : le comportement est cohérent : sous 96 requêtes simultanées exactement 5 essais sont vérifiés (91 refusés) ; une table qui ne dépasse jamais le plafond (5 lignes, 30 par identifiant) ; purge des lignes de plus d'un jour testée ; un identifiant visé depuis 34 adresses différentes : 30 essais puis refus. **Aucune correction nécessaire.** Mécanisme de blocage d'identifiant conservé : un tiers peut bloquer 15 minutes un identifiant (30 échecs) ; **à compléter par une règle WAF / Turnstile** sur `/api/auth/*` et `/api/suivi` (docs/05 §7, docs/12). Hachage et règles de connexion inchangés.
- **Photos** : code relu et testé sur 9 fichiers aux métadonnées réelles (EXIF avec GPS, XMP, commentaires, texte PNG) : JPEG de base, progressif, avec profil ICC, CMYK/Adobe ; PNG avec alpha ; WebP avec perte, sans perte, animé. Résultat : plus aucun GPS/EXIF/XMP/commentaire dans les octets ; image revalidée avec les mêmes dimensions ; ICC, marqueur Adobe, animation conservés ; nettoyage idempotent ; **pixels identiques sur toutes les images** (vérifiés avec Pillow, y compris chaque image de l'animation) ; entrées tronquées refusées (415). **Mécanisme conservé tel quel.** Test R2 réel : préproduction.
- **Migrations** : 0001→0005 cohérentes ; 0005 appliquée sur une base de phase 6 **remplie** : valeurs et nombre de lignes de toutes les tables inchangés, permissions existantes intactes, réservation antérieure à « prix non enregistré » ; 0005 ne contient ni DROP TABLE, ni DELETE, ni TRUNCATE (seule une vue est recréée) ; aucun script d'exploitation ne supprime ni ne réinitialise de données ; le SQL de rattrapage ne contient que `CREATE TABLE IF NOT EXISTS` et `INSERT OR IGNORE` ; analyse : base vide, à jour, initialisée à la main, décalée, partielle, incohérente.
- **Configuration de déploiement** : six noms de ressources distincts (Worker, base, bucket × 2) ; préproduction refusée si elle partage base, bucket ou nom de Worker avec la production, ou si `ENVIRONNEMENT` est faux ; valeurs fictives (`A_REMPLACER`, `CHANGEME`, `xxx`, identifiant mal formé) refusées ; bindings `DB`, `PHOTOS`, `ASSETS` déclarés dans les deux environnements ; CSP sans `unsafe-inline`/`unsafe-eval`/script externe, `frame-ancestors 'none'`, HSTS ; **aucun secret littéral dans le dépôt** ; commandes `package.json` cohérentes avec `wrangler.toml` et le guide.
- **`IP_SALT`** : jamais dans le code ni dans `wrangler.toml`. **Risque constaté** : si le secret n'est pas défini, `src/limites.js` retombe sur un sel par défaut public (empreintes d'IP moins protégées). `test:reel` et `verifier:production` échouent tant que le secret n'est pas défini ; je n'ai pas modifié ce repli (le supprimer désactiverait les limites par IP si le secret manquait).
- **`verifier:production`** : lecture seule pour les données métier (vérifié : lots, annonces, réservations, produits, paramètres, historique, notifications identiques avant/après). Il laisse tout de même une session et une entrée de journal, et une écriture technique temporaire dans R2 (sonde de diagnostic supprimée aussitôt).
- **Non-régression** : produits, offres, prix/stocks, réservations conservées, prix et unité mémorisés, historique, permissions, techniciens/partenaires (API 403 et interface), navigation et avertissement de sortie, thèmes, mobile **et ordinateur** : tous couverts par les tests ci-dessous, sans régression.

## 4. Résultats des tests réellement exécutés (SQLite simulée, vrai Chromium, aucun service Cloudflare)
Légende : ✅ exécuté et réussi · ❌ échoué · ⏸ non exécuté · 🌐 nécessite l'infrastructure réelle.
| Test | Commande | Résultat |
|---|---|---|
| Moteur | `npm test` (étape 2) | ✅ 66/66 |
| Consolidation | idem | ✅ 76/76 |
| Phase 6 | idem | ✅ 125/125 |
| Concurrence 8 threads, base sur disque | idem | ✅ 37/37 (le nombre varie de 33 à 41 selon les passages, constaté aussi sur le code d'origine) |
| **Phase 6.1** (droits, produits, offres, prix/stocks, réservations, désactivation, présentation, thème, environnement, nettoyage, limiteur, multi-IP, purge, notifications, images, simulateur D1/historique) | `node scripts/test-phase61.mjs` | ✅ 170/170 |
| **Limiteur sous contention** (96 essais simultanés) | `node scripts/test-limites-concurrence.mjs --controle-negatif` | ✅ 3/3 ; exactement 5 autorisés ; contrôle négatif : l'ancien algorithme en accorde 12 |
| **Migrations** | `node scripts/test-migrations.mjs` | ✅ 28/28 |
| **Statique** (syntaxe, CSP, couleurs, contrastes 2 thèmes, navigation, rendu des pages) | `node scripts/test-statique.mjs` | ✅ 120/120 |
| **Métadonnées d'images** | `node scripts/test-metadonnees.mjs` | ✅ 75/75 (comparaison de pixels Pillow exécutée, 0 ignorée) |
| **Configuration de déploiement** | `node scripts/test-config.mjs` | ✅ 39/39 |
| **Garde-fous de `test:reel`** (5 environnements refusés, production en lecture seule sans aucune écriture métier, préproduction complète puis état identique) | `node scripts/test-garde-reel.mjs` | ✅ 17/17 |
| Suite complète (12 étapes) | `npm test` | ✅ code 0 |
| **Interface existante** (Chromium, téléphone et ordinateur) | `npm run test:interface` | ✅ 87/87 |
| **Interface phase 6.1** (thèmes, navigation, avertissement de sortie, parcours commerce, mobile **et ordinateur** en sombre, accès des rôles) | `npm run test:interface61` | ✅ 49/49 |
| Contrôle de configuration livrée | `node scripts/verifier-config.mjs` (et `--env preproduction`) | ✅ **refus voulu** (code 1) : le fichier livré contient des marqueurs `A_REMPLACER` à remplacer par vos vrais identifiants |
| Tests d'interface sans Playwright / sans Chromium | simulations | ✅ code 3 + message explicite (jamais 0) |
| D1 réel : atomicité du limiteur, `meta.changes`, migrations, rattrapage | 🌐 `npm run test:reel` en préproduction | ⏸ non exécuté |
| R2 réel : suppression EXIF d'un vrai envoi, `_headers` servis, `CF-Connecting-IP`, `IP_SALT`, cron | 🌐 idem | ⏸ non exécuté |
| Téléphone Android réel, Firefox/Safari, lecteur d'écran | 🌐 manuel | ⏸ non exécuté |
| Sauvegarde / restauration sur l'environnement déployé | 🌐 docs/08 | ⏸ non exécuté |

Deux limites de preuve : (1) les tests locaux n'ont jamais couvert le simulateur sur d'autres versions de Node que la v22.23.5 ; la correction du simulateur est testée sur cette version et rend la liaison indépendante du moteur ; (2) `package-lock.json` n'existe pas (pas de réseau ici) : lancez `npm install` une fois et conservez le fichier généré.

## 5. Risques encore présents
1. Garanties D1/R2 reposant sur la documentation Cloudflare, non constatées (atomicité, `meta.changes`, rattrapage SQL, R2).
2. Blocage temporaire d'un identifiant par un tiers (30 échecs/15 min) → WAF/Turnstile.
3. Sans secret `IP_SALT`, sel par défaut public.
4. Limite par téléphone (5/heure) du moteur non atomique (plafond par IP, lui, atomique).
5. Orientation EXIF non conservée pour un envoi direct à l'API.
6. Wrangler peut afficher un avertissement « plusieurs environnements définis » pour les commandes de production (non vérifié, attendu sans gravité).
7. Aucun changement/réinitialisation de mot de passe ; aucun fournisseur de notification externe.
8. Décisions du propriétaire encore ouvertes : photos au niveau offre ou produit ; prix de réservation engageant ou non ; fournisseur de SMS/WhatsApp/e-mail.

## 6. Ce que cette mission n'a PAS fait (conformément aux consignes)
Pas de reconstruction, pas de nouvelle fonctionnalité, pas de changement d'architecture, de schéma, de migration, de règle métier ou de donnée commerciale ; aucune connexion avec Mon Technicien (les quantités restent reportées à la main).

## 7. Opérations restant exclusivement à effectuer sur Cloudflare (docs/14)
Créer D1 et R2 (production et préproduction) ; coller les `database_id` dans `wrangler.toml` (`npm run deploy` le refuse tant qu'il reste `A_REMPLACER`) ; `wrangler secret put IP_SALT` (deux valeurs distinctes) ; migrations (ou rattrapage docs/06 si la base existe) ; premier superviseur ; `npm run deploy:preprod` puis **`npm run test:reel` en préproduction : tous les contrôles doivent passer** ; `npm run deploy` puis `npm run verifier:production` ; règle WAF/Turnstile ; essais manuels sur téléphone Android (thèmes, photo avec position activée rouverte sans GPS, avertissement de sortie, réservation puis changement de prix) ; sauvegarde/restauration testées une fois. Sur votre machine : `npm install` puis `npx playwright install chromium` avant `npm run test:complet`.

## 8. Verdict
**PRÊT POUR PRÉPRODUCTION.** Aucune régression, aucun échec local, anomalies corrigées ou précisément isolées (n° 1 : cause côté simulateur, non reproduite avec le code d'origine). **Non prêt pour la production** tant que la préproduction n'a pas passé `npm run test:reel` sur le vrai Cloudflare.
