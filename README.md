# Champ de Réserve – phase 6 (audit, photos R2, sécurité, préparation au déploiement)

> **Lire d'abord `docs/00-LISEZ-MOI.md`.** Cette version est testée en local mais **pas validée en environnement réel** : le déploiement exige `npm run test:reel` (voir `docs/09-CHECKLIST-MISE-EN-PRODUCTION.md`). Historique de la phase 5 : `RAPPORT.md`.

Cloudflare Worker + D1 (SQLite) + interfaces statiques (`public/`). Cette version conserve le moteur de réservation de la phase 4 et lui branche les interfaces de la maquette. Le détail des changements, des tests et des points à vérifier est dans `RAPPORT.md`.

## Mise en route (production Cloudflare) — détail dans `docs/05` à `docs/09`
1. `npx wrangler d1 create champ-de-reserve-db` → coller l'identifiant dans `wrangler.toml` ; `npx wrangler r2 bucket create champ-de-reserve-photos` ; `npx wrangler secret put IP_SALT`. Wrangler ≥ 4.20.0.
2. `npx wrangler d1 migrations apply champ-de-reserve-db --remote` (0001 → 0005, suivies dans `d1_migrations`). Base déjà existante : voir `docs/06-MIGRATION-D1.md` (sauvegarde d'abord).
3. Premier superviseur : définir le secret Cloudflare `INITIALISATION_SUPERVISEUR` (32 caractères minimum), puis ouvrir `/initialisation-superviseur.html` sur le site. Après création, retirer le secret. La méthode CLI `scripts/creer-superviseur.mjs` reste disponible en secours (voir docs/16).
4. `npm run deploy` (refuse les valeurs fictives), puis `BASE_URL=… SUP_ID=… SUP_MDP=… npm run test:reel`.
5. Espace superviseur → « Réglages » : numéro officiel, conditions de retrait, délai de traitement, limite de réservations par IP. Rien n'est affiché au public tant que ce n'est pas renseigné.

## Essayer en local, sans Cloudflare (Node 22+)
- `npm run demo` → http://127.0.0.1:8787 avec des données de **démonstration** locales (en mémoire, jamais pour la production). Comptes affichés au démarrage.
- `node scripts/serveur-local.mjs` → même serveur, base vide.

## Tests
- `npm test` : authentification, moteur (66), consolidation (76), phase 6 (125), concurrence 8 threads (35 à 39). Aucune installation.
- `npm run test:interface` : 87 vérifications dans un vrai navigateur. Nécessite `npm i -D playwright && npx playwright install chromium`.
- Les tests simulent D1 avec `node:sqlite` : à compléter par une vérification sur un vrai D1 (voir `RAPPORT.md`).

## Écrans (ancre `#…`)
Public : `accueil`, `catalogue`, `annonce-N`, `suivi`, `infos` · Connexion / inscription partenaire : `/connexion.html` · Partenaire : `partenaire`, `p-catalogue`, `p-annonce-N`, `p-reservations`, `p-historique`, `p-resa-REF`, `p-profil` · Technicien : `technicien`, `t-reservations` · Superviseur : `superviseur`, `s-reservations`, `s-resa-REF`, `s-annonces`, `s-partenaires`, `s-historique`, `s-parametres`.

## Routes API
Public : `GET /api/config`, `GET /api/annonces[/ID]`, `POST /api/reservations` (avec ou sans compte), `POST /api/suivi`.
Auth : `POST /api/auth/inscription|connexion|deconnexion`, `GET /api/moi`.
Partenaire : `GET /api/partenaire/reservations[/REF]`, `POST …/REF/annuler` (en attente seulement), `GET|PUT /api/partenaire/profil`.
Technicien : `GET|POST /api/lots`, `GET /api/produits`, `POST /api/previsions`, `GET /api/technicien/previsions[/LOT]`, `POST /api/propositions`, `GET /api/technicien/reservations|annonces` (anonymisé).
Superviseur : `/api/superviseur/reservations[/REF[/action]]` (confirmer, rejeter, annuler, livrer, disponible, corriger), `/annonces` (+ `/ID/statut`, `PATCH /ID`), `/tableau-de-bord`, `/journal`, `/partenaires`, `/techniciens`, `/utilisateurs` (+ `/ID/actif`), `GET|PUT /parametres`.

## Règles du stock
- Annonce = stock commun : annoncée, bloquée (en attente), confirmée, livrée. Restant = annoncée − bloquée − confirmée.
- Création : la quantité est bloquée dans le même lot atomique que l'insertion. Rejet/annulation : libérée.
- Garde-fous en base : CHECK (bloquée + confirmée ≤ annoncée) ; index uniques sur l'historique (une seule transition par état de départ) ; corrections versionnées.
- **Nouveau – garde-fou de lot** : la somme des annonces d'un même lot ne peut jamais dépasser la quantité commercialisable de sa dernière prévision (déclencheurs `trg_lot_stock_*`, en plus du contrôle applicatif). Une annonce clôturée ne retient que ses réservations.

## Ajouts de la phase 6
Photos : `POST /api/superviseur/annonces/ID/photos` (multipart `grand`, `mini`, `remplace`, `principale`), `GET …/photos`, `DELETE /api/superviseur/photos/ID`, `POST …/photos/ID/principale`, `GET /api/photos/ID/mini|grand` (publique si l'annonce est publiée). Notifications : `GET|POST /api/superviseur/notifications[/lues]`, `GET|POST /api/partenaire/notifications[/lues]`. Exploitation : `GET /api/superviseur/diagnostic`, `POST /api/superviseur/maintenance`. Ancre : `s-notifications`. Aucune intégration avec Mon Technicien.

## Confidentialité du technicien
Table `reservation_contacts` séparée ; les routes technicien ne la lisent jamais (la vue anonymisée est remplacée par une requête sans jointure sur les contacts, qui ajoute le titre et l'unité de l'annonce) ; permission relue en base à chaque requête ; consultations de coordonnées journalisées.


## Phase 6.1
Nouveautés : onglet **Commerce** (produits, offres, prix, stocks, présentation, historique), navigation Retour/Accueil/Tableau de bord, thèmes clair/sombre/automatique, suppression des métadonnées d'images côté serveur, limiteur atomique, préproduction séparée, vérification des migrations (`npm run migrations:requetes`). Lire `docs/13-RAPPORT-PHASE-6.1.md` et `docs/14-GUIDE-CLOUDFLARE-PROPRIETAIRE.md`. `npm test` (backend + contrôles statiques), `npm run test:interface` et `npm run test:interface61` (Chromium + Playwright).

Mission finale : `docs/15-RAPPORT-CORRECTION-FINAL.md` (verdict : prêt pour la préproduction, pas pour la production). `npm run test:complet` rejoue tout en local.

## Gestion des utilisateurs
Invitations par lien personnel (technicien, superviseur), superviseur principal, délégation, traçabilité : voir `docs/16-GESTION-UTILISATEURS.md`. Migration `0006` à appliquer avant déploiement.

Mot de passe oublié, transfert du principal, récupération d'urgence : `docs/17-RECUPERATION-URGENCE.md`. Migrations `0006` puis `0007` à appliquer avant déploiement.
