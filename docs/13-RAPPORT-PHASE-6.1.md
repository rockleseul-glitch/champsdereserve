# Phase 6.1 — Rapport final

> **Mis à jour par `15-RAPPORT-CORRECTION-FINAL.md`** (campagne finale : totaux de tests, anomalies corrigées, verdict). En cas d'écart de chiffres, ce dernier fait foi.

**État honnête : tout ce qui pouvait être vérifié localement l'a été (voir §C). Rien n'a été vérifié sur un vrai compte Cloudflare** (D1, R2, Workers, `_headers`, IP réelle, téléphone Android). Les tests locaux n'autorisent pas la mise en production à eux seuls.

## 0. Diagnostic et plan (début de mission)
Le projet reçu (phase 6) était sain : 66 + 76 + 125 + 39 contrôles backend passaient. Constats : le catalogue public dépendait de produits codés en dur (accueil), les coordonnées/retrait n'étaient qu'en partie en base, le superviseur ne pouvait pas créer d'offre sans compte technicien, la réservation ne conservait pas le prix, il n'y avait ni thème choisi ni bouton Retour, et les cinq réserves de l'audit restaient ouvertes. Plan retenu : migration additive `0005` (aucune donnée modifiée), un module `commerce.js`, correction ciblée du limiteur, nettoyage serveur des images, scripts de vérification, puis interface.

**Correction de ma part.** J'ai d'abord écrit que Playwright/Chromium n'étaient pas installés : c'était faux, ma vérification n'avait pas regardé les chemins utilisés par le test d'interface (`/opt/…`). Les tests d'interface ont donc bien été exécutés, en vrai Chromium.

## A. Bilan des améliorations

### A1. Gestion commerciale autonome (« Commerce », superviseur)
Accès : onglet **Commerce** de l'espace superviseur → Produits, Offres/prix/stocks (écran « Annonces » enrichi), Présentation, Historique.
- **Produits** : créer, modifier (nom, espèce, description, unité), désactiver, réactiver. L'unité est libre (kg, unité, autre) ; changer l'unité ne touche pas les offres déjà vendues. Désactiver un produit le retire du catalogue public et **suspend ses offres publiées** (plus de nouvelle réservation) ; les réservations existantes sont conservées et restent traitables ; réactiver ne republie rien automatiquement. Un technicien ne peut plus créer de lot ni de proposition sur un produit désactivé.
- **Offres** (prix, stocks, disponibilités) : création d'une offre complète (lot + prévision + annonce, tout ou rien), publication immédiate ou non ; modification du prix, de l'information tarifaire, de la quantité proposée, de la quantité réellement disponible, de la période de disponibilité (début **et fin**), des conditions de retrait, de la description ; « Déclarer indisponible » / « Remettre en vente » ; actualisation de la prévision du lot. Les photos restent gérées dans la fiche de l'offre (ajout, remplacement, principale, suppression).
- **Réservations existantes préservées** : (1) la quantité proposée ne peut pas descendre sous les quantités réservées (contrôle explicite avec chiffres + contrainte en base) ; (2) le prix et l'unité sont **enregistrés sur chaque réservation au moment de la demande** (colonnes `prix_unitaire`, `unite_vente`, écrites dans la même instruction que la réservation) : un changement de prix n'affecte que les nouvelles ; (3) une baisse de prévision ne annule rien, elle crée une alerte d'écart ; (4) l'historique `commerce_historique` garde valeur avant/après et auteur (produits, offres, présentation, y compris les modifications faites par l'ancienne route).
- **Présentation** : présentation, description de l'exploitation, informations commerciales, téléphone, e-mail, adresse, horaires, retrait par défaut, livraison, autres informations. Rien d'affiché si vide. Les pages publiques (accueil, Infos, fiches) les lisent en base, immédiatement.
- **Droits** : nouvelle permission `commerce.gerer`, attribuée au seul rôle superviseur ; 11 routes testées (visiteur 401, partenaire 403, technicien 403).
- **Aucune donnée commerciale inventée** : la migration n'insère ni prix, ni stock, ni nouveau produit (testé). Les deux produits d'origine (« Alevins », « Poissons marchands ») sont conservés et modifiables.

### A2. Navigation
Barre **Retour / Accueil / Tableau de bord** sous l'en-tête (Tableau de bord dans les espaces connectés). Retour utilise l'historique de l'application ; sans historique (lien direct, rechargement) il va à la **page parente logique**. Formulaires : **Annuler** et **Enregistrer / Enregistrer les modifications** (barre collante en bas des longues fenêtres). **Avertissement avant de perdre une saisie** : liens, bouton Retour de l'application, bouton Retour du navigateur, fermeture de fenêtre, rechargement ; une seule confirmation par sortie ; en cas de refus la saisie est intacte. Cibles tactiles ≥ 40–44 px ; en-tête qui se replie sur téléphone.

### A3. Thèmes clair, sombre, automatique
Sélecteur dans l'en-tête (toutes les pages, y compris la connexion) et bloc « Apparence » dans les réglages (partenaire : Profil ; superviseur : Réglages ; technicien : nouvelle page Compte ; public : page Infos). Changement immédiat sans rechargement ; script `theme-init.js` appliqué avant l'affichage (pas de flash) ; automatique = réglage du système, suivi en direct. Choix gardé **dans le navigateur** (survit à la déconnexion) **et sur le compte** (`utilisateurs.theme`, retrouvé sur un autre appareil). Toutes les couleurs passent par des variables (plus aucune couleur en dur dans les composants : contrôlé par script) ; contrastes WCAG AA calculés pour 19 paires dans chaque thème.

### Fichiers
**Créés** : `migrations/0005_phase61.sql`, `src/commerce.js`, `src/metadonnees.js`, `public/js/pages-commerce.js`, `public/js/theme.js`, `public/js/theme-init.js`, `scripts/migrations.mjs`, `scripts/test-phase61.mjs`, `scripts/test-limites-concurrence.mjs`, `scripts/limites-worker.mjs`, `scripts/test-migrations.mjs`, `scripts/test-statique.mjs`, `scripts/test-interface-phase61.mjs`, `scripts/fixtures/exif-gps.{jpg,png,webp}`, `docs/13…`, `docs/14…`.
**Modifiés** : `src/index.js`, `src/moteur.js` (INSERT de réservation : prix/unité ; `suivre` ; colonnes du tableau de bord ; aucune règle de stock modifiée), `src/limites.js` (réécrit), `src/photos.js`, `src/auth.js` (colonne thème), `public/index.html`, `public/connexion.html`, `public/css/theme.css`, `public/js/{app,ui,connexion,pages-public,pages-superviseur,pages-partenaire,pages-technicien}.js`, `wrangler.toml`, `package.json`, `scripts/{verifier-config,test-reel,serveur-local,test-interface}.mjs`, documentation.

## B. Corrections techniques
| Réserve | Problème | Correction | État |
|---|---|---|---|
| **A. Limitation** | contrôle (SELECT) puis enregistrement (INSERT) séparés : N requêtes simultanées passaient toutes | contrôle + enregistrement en **une seule instruction** SQL ; créneau **réservé avant** la vérification du mot de passe / de la référence, **rendu** si elle réussit ; refus sans écriture (la table ne grossit pas) ; mot de passe > 200 caractères refusé avant hachage | **Logique levée localement** ; garantie sur D1 = documentation Cloudflare (une base traite une requête à la fois) → **à constater sur D1** |
| **B. Photos** | EXIF/GPS non supprimés côté serveur | `src/metadonnees.js` : réécriture du conteneur (JPEG, PNG, WebP), sans re-encodage, liste blanche ; revalidation puis contrôle « plus de métadonnées » avant stockage ; contrôles existants conservés | **Levée et vérifiée** (relecture depuis le R2 simulé + ImageMagick + Pillow) ; R2 réel à constater |
| **C. Migrations** | base initialisée à la main ≠ table de suivi | `scripts/migrations.mjs` : deux requêtes en lecture seule, verdict (VIDE / A_JOUR / A_APPLIQUER / **A_RATTRAPER** / INCOHERENTE) et SQL de rattrapage qui **enregistre sans rejouer** ; rien n'est supprimé ni réinitialisé (docs/06) | **Levée localement** ; à exécuter sur la vraie base |
| **D. test:reel** | crée des données | le Worker déclare `ENVIRONNEMENT` (`/api/sante`) ; mode complet **refusé** hors « preproduction/test » (avant toute écriture) ; `npm run verifier:production` en lecture seule ; nettoyage des lots `ESSAI-…` (route refusée en production) ; préproduction séparée dans `wrangler.toml` avec contrôle « pas la même base/bucket que la production » | **Levée et vérifiée** (4 scénarios joués) |
| **E. Authentification** | course sur les essais (voir A) ; hachage sans borne | voir A. Risques résiduels ci-dessous | Partiellement levée |
| **F. Notifications externes** | risque de laisser croire à des SMS/e-mails | audit : seules les notifications internes existent ; l'écran Réglages le dit explicitement ; activation d'un canal externe refusée (409) ; aucun fournisseur, clé ou configuration inventés | **Levée** (honnêteté) ; fournisseur = décision du propriétaire |

**Points non corrigés, et pourquoi** : limite par téléphone (5/heure) dans le moteur — la vérification reste non atomique (le plafond par IP, lui, l'est) : la rendre atomique demande de modifier la requête de réservation elle-même, jugé trop risqué pour cette phase ; l'orientation EXIF n'est pas conservée (retirée avec le reste ; l'interface l'applique déjà avant l'envoi) ; aucun changement/réinitialisation de mot de passe n'existe (fonctionnalité, pas correction) ; un tiers peut encore **bloquer 15 minutes** un identifiant en multipliant les échecs depuis plusieurs IP (30 par 15 min) : atténuation = règle WAF/Turnstile Cloudflare (docs/05 §7).

## C. Résultats des tests (réellement exécutés, base SQLite simulée / vrai Chromium, aucun service Cloudflare)
| Test | Commande | Résultat |
|---|---|---|
| Fondation, moteur de réservation | `npm test` (1ʳᵉ et 2ᵉ étapes) | 66 réussis, 0 échec |
| Consolidation | idem | 76 réussis, 0 échec |
| Phase 6 (photos, notifications, limites, sécurité) | idem | 125 réussis, 0 échec |
| Concurrence 8 threads, base partagée sur disque | idem | 33 à 39 réussis selon les passages, 0 échec (le nombre de contrôles dépend du nombre de réservations acceptées ; constaté aussi sur le code d'origine) |
| **Phase 6.1** : droits, produits, offres, prix, stocks, réservations préservées, désactivation, présentation, thème, environnement, nettoyage, limiteur, notifications, images | `node scripts/test-phase61.mjs` | **158 réussis, 0 échec** |
| **Limiteur sous contention** : 8 threads × 12 essais simultanés | `node scripts/test-limites-concurrence.mjs --controle-negatif` | 3 réussis ; exactement 5 essais autorisés sur 96, 91 refusés ; **contrôle négatif** : l'ancien algorithme en a accordé 12 pour une limite de 5 (la faille est bien détectée) |
| **Migrations** : base vide, à jour, initialisée à la main, décalée, partielle, incohérente | `node scripts/test-migrations.mjs` | 15 réussis, 0 échec |
| **Statique** : syntaxe de 12 modules, CSP, aucune couleur en dur, contrastes (2 thèmes × 19 paires), navigation, rendu HTML des pages avec le vrai Worker, injection HTML échappée | `node scripts/test-statique.mjs` | 120 réussis, 0 échec ; contrôle négatif joué (les assertions échouent si on casse le prix) |
| **Interface existante** (Chromium, téléphone et ordinateur) | `npm run test:interface` | **87 réussis, 0 échec** (après adaptation du test aux nouveaux boutons « Annuler » et aux confirmations de sortie : le comportement testé a changé volontairement) |
| **Interface phase 6.1** : thèmes (clair/sombre/auto, système en direct, rechargement, connexion, compte, autre appareil), navigation, avertissement de sortie (liens, Retour navigateur), parcours produit→offre→catalogue→désactivation, 6 pages sans débordement sur téléphone en sombre, cibles tactiles | `npm run test:interface61` | **34 réussis, 0 échec** |
| `test:reel` — garde-fous | contre le serveur local, 4 scénarios | environnement non déclaré → refus ; production, mode complet → refus ; production, lecture seule → 10 réussis ; préproduction complet → 24 réussis |
| Vérif. de configuration | `node scripts/verifier-config.mjs [--env preproduction]` | refuse les valeurs fictives (constaté), accepte des identifiants bien formés, refuse une préproduction qui partage la base ou le bucket de la production |
| Vérif. indépendante des images | ImageMagick `identify`, Pillow | EXIF/GPS/XMP/commentaires absents après nettoyage, pixels strictement identiques (JPEG, PNG, WebP) |

**`test:reel` : 3 « échecs » attendus contre le serveur local** (migrations non suivies, IP Cloudflare absente, secret `IP_SALT` absent) : ils n'ont de sens que sur le vrai déploiement.

**Non exécutés** : tout ce qui touche un vrai service (D1, R2, Workers, `_headers` servis par Cloudflare, cron, `CF-Connecting-IP`, concurrence réseau), les tests sur **téléphone Android réel**, les tests de sauvegarde/restauration sur l'environnement déployé, Firefox/Safari (seul Chromium a été utilisé), lecteur d'écran. Aucune capture n'a été comparée à une maquette : j'ai regardé trois captures du mode sombre sur téléphone (catalogue, hub commerce, fiche d'offre) : lisibles, barre Annuler/Enregistrer visible.

## E. Réserves

### 1. Levées et vérifiées localement
Suppression EXIF/GPS côté serveur · logique atomique du limiteur (jusqu'à 96 requêtes simultanées) · détection et rattrapage du décalage migrations/suivi (SQL fourni) · protection de `test:reel` + nettoyage + préproduction séparée · notifications : plus aucune ambiguïté dans l'interface · droits `commerce.gerer` · conservation du prix des réservations · navigation et thèmes (Chromium).

### 2. À vérifier sur Cloudflare
Atomicité du limiteur sur D1 (`npm run test:reel`, section 4–5, sur la **préproduction** d'abord) · `meta.changes` de D1 pour l'`INSERT … SELECT` de limitation (la logique repose dessus) · SQL de rattrapage et `migrations apply` sur la vraie base (`wrangler d1 migrations list` doit répondre « rien à appliquer » avant 0005) · nettoyage EXIF sur un vrai envoi vers R2 · `_headers` (CSP) · `CF-Connecting-IP` et `IP_SALT` · cron · affichage sur téléphone Android réel (thèmes, barre collante, clavier) · Workers Builds si vous déployez depuis le téléphone (non vérifié par moi).

### 3. Intervention ou décision du propriétaire
Tout le déploiement (docs/14) · saisie des produits, prix, stocks, présentation (rien n'est pré-rempli) · **les photos sont rattachées à l'offre, pas au produit** : confirmer que c'est voulu (sinon, galerie par produit à développer) · **le prix de la réservation est-il engageant pour le client ?** (il est conservé et visible du superviseur ; non affiché au client) · unité de vente : kg et unité sont proposées, d'autres sont libres · un produit sans offre n'est pas visible du public (une offre porte la quantité et le prix) · choix d'un fournisseur de SMS/WhatsApp/e-mail si souhaité · règle WAF/Turnstile · mot de passe : changement/réinitialisation à décider · report manuel des quantités de *Mon Technicien* vers les prévisions (aucune connexion entre les deux applications, conformément à la consigne) · domaine personnalisé.
