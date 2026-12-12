# Rapport – consolidation de la phase 4 et connexion des interfaces

## 1. Diagnostic initial (avant modification)
**État réel.** Le ZIP contenait un backend complet (Worker + D1) : schéma en 2 migrations, authentification (PBKDF2, sessions hashées, blocage après 5 essais), permissions relues en base, moteur de réservation atomique, 37 routes, 66 tests qui passaient. **Aucune interface réelle** : une seule page `connexion.html` ; le reste n'existait que dans la maquette (données simulées en JavaScript).

**Déjà opérationnel et conservé** : moteur (blocage à la création, libération au rejet/annulation, double confirmation impossible, corrections tracées), suivi public limité (5 essais/15 min), séparation `reservation_contacts`, journal d'audit, notifications enregistrées (non envoyées), tableau de bord.

**Problèmes trouvés**
| # | Constat | Gravité |
|---|---|---|
| 1 | **Une même production pouvait être vendue plusieurs fois** : deux annonces d'un même lot pouvaient chacune annoncer toute la quantité commercialisable. Le test de concurrence de la phase 4 reposait sur ce défaut. | Élevée |
| 2 | Fiche produit incomplète côté serveur : pas d'espèce, de photo, de conditions de retrait, de quantité réellement disponible. | Moyenne |
| 3 | Téléphones : aucun format imposé (+225 demandé), minimum de 8 caractères seulement. | Moyenne |
| 4 | Dates saisies non validées (`2027-02-31` acceptée). | Moyenne |
| 5 | Routes manquantes : détail d'une réservation partenaire, prévisions du technicien (+ historique, alerte d'écart), liste des produits, comptes techniciens, réglages. | Moyenne |
| 6 | Technicien : la liste de ses réservations ne donnait pas le produit ; ses annonces n'affichaient ni estimée ni marge. | Faible |
| 7 | Pas de contrôle d'origine sur les requêtes qui modifient des données (seul SameSite=Lax protégeait) ; pas d'en-têtes de sécurité sur les pages. | Moyenne |
| 8 | Logo de 2,6 Mo servi tel quel (cahier : connexions mobiles limitées). | Faible |
| 9 | Interfaces non connectées (catalogue, formulaire, suivi, 3 espaces). | — (objet de la mission) |

## 2. Modifications réalisées
**Backend** (`migrations/0003_consolidation.sql`, `src/`) : garde-fou de lot en base (déclencheurs) et dans l'API (message indiquant le reste proposable) ; une prévision révisée à la baisse n'annule rien mais déclenche une alerte d'écart (réponse + notification superviseur) et bloque toute nouvelle publication tant que le lot est sur-engagé ; colonnes `espece`, `photo_url`, `conditions_retrait`, `qte_reelle` et vue publique enrichie ; téléphone normalisé en `+225…` (10 chiffres → +225, autre indicatif accepté) ; dates ISO réelles ; photo limitée à `/img/…` ou `https` ; suivi public enrichi (conditions de retrait, historique sans acteur ni motif) ; nouvelles routes (voir README) ; réglages superviseur journalisés ; contrôle d'`Origin` ; `X-Content-Type-Options` sur l'API.
**Interfaces** (`public/`) : application à ancres sans dépendance ni étape de compilation, reprenant les composants, couleurs et parcours de la maquette ; aucune donnée de démonstration dans le code livré ; aucun script ni style en ligne (politique de sécurité du contenu stricte dans `_headers`) ; dates calculées à partir de la date du jour ; erreurs réseau, réponses invalides et sessions expirées gérées avec bouton « Réessayer ».
**Logo** : fichier original inchangé (empreinte identique) ; deux copies WebP proportionnelles (192 et 480 px, 19 et 85 Ko) servies à l'affichage.

## 3. Fonctionnalités réellement connectées à l'API
Catalogue, fiche produit, formulaire de réservation (3 étapes, sans compte ou avec compte), suivi public, connexion et inscription partenaire, tout l'espace partenaire (tableau de bord, catalogue, fiche préremplie, réservations, détail + annulation, historique, profil), tout l'espace technicien (lots, prévisions avec aperçu, historique, propositions, réservations anonymisées), tout l'espace superviseur (tableau de bord, réservations + fiche + confirmer/rejeter/annuler/livrer/disponible/corriger, annonces + publier/suspendre/clôturer/modifier, comptes + création/activation, journal, réglages). Chaque action est exécutée par le serveur.

## 4. Tests exécutés
- `npm test` : 66 (moteur, **conservés**) + 76 (consolidation, nouveaux) + auth. Tous réussis. Un test existant a été corrigé : il créait une 2ᵉ annonce sur un lot déjà entièrement annoncé (le défaut n°1) ; il utilise maintenant son propre lot. Vérification par mutation : sans les déclencheurs, 9 des nouveaux tests échouent.
- `npm run test:interface` : 67 vérifications dans Chromium contre le vrai Worker : parcours complet public → partenaire → technicien → superviseur, refus par rôle (interface **et** API), absence de coordonnées pour le technicien (écran et réponses réseau), annulation qui libère le stock, pannes réseau, absence de défilement horizontal sur téléphone, aucune violation de la politique de sécurité du contenu.
Ces tests ne prouvent pas la préparation à la production (voir §6).

## 5. Contradictions et décisions prises
- **+228 / +225** : la maquette affiche des numéros togolais, le prompt demande +225 → +225 appliqué (les autres indicatifs saisis restent acceptés).
- **Numéro officiel de Fleurichamps** : le cahier prévoit de le montrer, mais il n'est fourni nulle part → réglage superviseur, rien d'affiché tant qu'il est vide.
- **Prix, photos, descriptions, conditions de retrait** : jamais inventés ; le catalogue affiche « Prix communiqué par la ferme », « Photo du produit (à fournir) », « Précisés par la ferme après confirmation ».
- **Polices** : la maquette charge Google Fonts ; remplacé par les polices système (rapidité sur réseau limité, politique de sécurité stricte).
- **Maquette → non repris** : le bouton « Demander des précisions » (absent du cahier et de l'API) et le « guide des écrans » de démonstration.
- Les routes existantes ont été conservées ; seul `GET /api/technicien/reservations` change de contenu (il ajoute `titre`, `unite`, `annonce_id`, `prete`).

## 6. Reste à terminer ou à vérifier
**À vérifier dans l'environnement réel** : exécution des 3 migrations sur un vrai D1 ; comportement du garde-fou et des 20 demandes simultanées sur D1 (les tests séquentiels s'appuient sur les contraintes SQL, pas sur de la vraie concurrence) ; `wrangler deploy` et prise en compte de `_headers` ; essai sur de vrais téléphones.
**Décisions métier à prendre**
1. Une demande anonyme peut bloquer tout le stock restant jusqu'à traitement (inhérent au cahier). À arbitrer : quantité maximale par demande, expiration après le délai (règle à valider, non appliquée).
2. Le blocage du suivi après 5 essais est par référence : un tiers pourrait empêcher temporairement un client légitime de consulter sa réservation. Limitation par adresse IP à envisager (règles de limitation de débit Cloudflare).
3. Aucune limitation de débit sur la réservation publique au-delà de 5 demandes/heure/numéro.
**Techniquement différé** : envoi réel des notifications (enregistrées seulement) ; téléversement de photos (adresse `/img/…` ou https pour l'instant) ; purge des sessions expirées et des tentatives de connexion ; liste d'attente, exports et rapports, expiration automatique, intégration Mon Technicien (conformément au prompt) ; la console du navigateur affiche un 401 anodin pour les visiteurs non connectés (`/api/moi`).
