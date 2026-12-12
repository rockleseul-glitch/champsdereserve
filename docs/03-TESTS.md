# Tests exécutés (étape D) — résultats

Commandes : `npm test` (backend), `npm run test:interface` (Chromium, nécessite Playwright).

| Suite | Contenu | Résultat |
|---|---|---|
| Auth / permissions | hachage, sessions, accès par rôle | OK |
| Moteur (phase 4, conservé) | réservation, stock, transitions, corrections | **66 / 66** |
| Consolidation (phase 5, conservé) | garde-fou de lot, validations, routes | **76 / 76** |
| **Phase 6** (`test-phase6.mjs`) | photos (upload, principale, remplacement, suppression, 20 refus de contenu, permissions, origine, 8 max, pannes R2, orphelins), limites par IP, notifications (événements, doublons, file externe avec faux fournisseur, panne), diagnostic, surveillance, **migration 0004 sur une base de phase 5 avec données** | **125 / 125** |
| **Concurrence** (`test-concurrence-fichier.mjs`) | 8 threads, chacun avec sa propre connexion à une base partagée sur disque, démarrage simultané : survente, double rejet, actions contradictoires, réservations et libérations mêlées | **35 à 39 contrôles, tous réussis** (le nombre varie avec la répartition des demandes) |
| Interface (Chromium, mobile 390 px) | parcours des 4 espaces + **photos** : aperçu, réduction réelle 3000→1600 px, envoi, principale, remplacement, suppression, carte, fiche, galerie, absence de débordement horizontal, aucune violation de la politique de sécurité du contenu | **87 / 87** (67 avant) |

Résultat de concurrence observé : 112 demandes simultanées sur 30 unités → 16 acceptées (30 unités), 96 refusées 409, aucune erreur inattendue ; stock bloqué = somme des demandes en attente ; chaque rejet appliqué une seule fois par 8 threads.

Vérifications par mutation : suppression d'un déclencheur détectée par le diagnostic ; table de notifications indisponible → la réservation aboutit.

## Ce que ces tests NE prouvent PAS
- **D1 réel** : les tests utilisent SQLite (`node:sqlite`). La concurrence multi-threads est réelle mais sur SQLite, pas sur D1 ; D1 sérialise les écritures, ce qui est au moins aussi strict, mais cela reste à constater.
- **R2 réel** : simulé en mémoire (même API put/get/delete/list).
- Exécution des migrations par `wrangler`, prise en compte de `_headers`, tâche planifiée, `CF-Connecting-IP`, secrets.
- **Véritables téléphones Android** : seul un Chromium émulé en 390 px a été utilisé.
- Fournisseurs de notification (aucun branché).

## Essai en environnement réel (à lancer par vous)
`BASE_URL=https://… SUP_ID=… SUP_MDP=… npm run test:reel` — exécuté contre le Worker déployé : schéma/déclencheurs, migrations enregistrées, aller-retour R2, IP visible, secret, `_headers`, permissions sans session, photo réelle (envoi/lecture/suppression), **60 réservations simultanées** sur 30 unités (aucune survente), rejets triples simultanés, libération complète, limite du suivi. Validé localement contre le serveur de démonstration : 23 contrôles réussis, 3 échecs attendus (IP Cloudflare, secret, migrations suivies), qui ne peuvent réussir que sur le déploiement réel.


## Phase 6.1 (voir `13-RAPPORT-PHASE-6.1.md` pour les résultats)
`npm test` enchaîne : fondation, moteur, consolidation, phase 6, concurrence, **phase 6.1**, **limiteur sous contention**, **migrations**, **contrôles statiques**. Interface (Chromium, hors `npm test`) : `npm run test:interface` (existante) et `npm run test:interface61` (thèmes, navigation, gestion commerciale). `node scripts/test-limites-concurrence.mjs --controle-negatif` prouve que le test détecte l'ancienne faille. Essais réels : `npm run test:reel` (préproduction seulement) et `npm run verifier:production` (lecture seule).
Le nombre de contrôles du test « concurrence » varie d'un passage à l'autre (il dépend du nombre de réservations acceptées) : ce n'est pas une régression.


## Mission finale phase 6.1 (voir `15-RAPPORT-CORRECTION-FINAL.md`)
`npm test` (12 étapes) comprend désormais : métadonnées d'images (`test-metadonnees`), configuration de déploiement (`test-config`) et garde-fous de `test:reel` (`test-garde-reel`). `npm run test:complet` ajoute les deux suites d'interface. **Codes de sortie des tests d'interface : 0 = tout exécuté et réussi ; 1 = échec ; 3 = non exécuté (Playwright ou Chromium manquant) : jamais un succès.** Le simulateur D1 ramène les paramètres numérotés (`?1`) à des `?` anonymes pour être indépendant de la version de Node.

## Mission 0009 — nouvelles suites
`npm test` enchaîne désormais aussi `test-fournisseurs.mjs` (115 contrôles : rôle fournisseur, permissions route par route, localisation, atomicité avec pannes simulées, carte, tableau de bord) et `test-courriels-avis.mjs` (171 contrôles : e-mails avec service d'envoi simulé, avis). `npm run test:interface-fournisseurs-avis` (175 contrôles, Chromium réel, 360/390/768/1280 px, thème sombre) fait partie de `npm run test:complet`. Résultats et limites : `20-RAPPORT-MISSION-SECURISATION.md` §6.
