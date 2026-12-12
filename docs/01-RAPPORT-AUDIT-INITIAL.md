# Rapport d'audit initial (étape A)

Base examinée : `champ-de-reserve-etape5.zip` (code lu en entier : 5 modules Worker, 3 migrations, 9 fichiers d'interface, 7 scripts de test) et `RAPPORT-champ-de-reserve.md` (identique au `RAPPORT.md` du ZIP). Tests de départ réexécutés : **auth OK, moteur 66, consolidation 76, interface 67 — tous réussis.** Les « 142 tests » du rapport sont 66 + 76.

## 1. Ce qui fonctionne et est conservé
Moteur de réservation atomique (blocage à la création, libération au rejet/annulation, transitions uniques par index, corrections versionnées) ; garde-fou de lot par déclencheurs SQL ; rôles et permissions relus en base à chaque requête ; confidentialité du technicien (table `reservation_contacts` séparée) ; PBKDF2 + sessions hashées + cookie HttpOnly/Secure/SameSite ; politique de sécurité du contenu stricte sans script ni style en ligne ; interfaces des 4 espaces connectées à l'API ; logo et identité visuelle ; aucune donnée commerciale inventée.

## 2. Défauts réels et manques constatés

| # | Constat | Gravité |
|---|---|---|
| 1 | **La concurrence n'a jamais été testée.** Le simulateur de D1 (`node:sqlite`, synchrone) exécute chaque requête jusqu'au bout avant la suivante : les « 20 demandes simultanées » étaient séquentielles. | Élevée (validation) |
| 2 | **Verrouillage d'un compte par un tiers** : 5 échecs de connexion sur un identifiant bloquent ce compte 15 min pour tout le monde, y compris le superviseur. Aucune limite par IP. | Élevée |
| 3 | **Verrouillage du suivi par référence** (reconnu au rapport) : un tiers peut empêcher le vrai client de consulter sa réservation. | Moyenne à élevée |
| 4 | **Blocage du stock en masse** : la seule limite est 5 demandes/h par numéro ; un attaquant change de numéro. Aucune limite par IP sur la réservation ni sur l'inscription. | Élevée |
| 5 | Les tables `tentatives_connexion` et `sessions` ne sont jamais purgées ; un attaquant peut les faire grossir avec des identifiants arbitraires. | Moyenne |
| 6 | Notifications : enregistrées avec un canal « email » trompeur, jamais envoyées, sans dédoublonnage ni trace d'échec ; le « produit disponible » pouvait être enregistré plusieurs fois. | Moyenne |
| 7 | Pas de téléversement de photos (chemin `/img/…` ou URL https saisie à la main). | Fonction manquante |
| 8 | `wrangler.toml` : identifiant D1 fictif, pas de binding R2, pas de tâche planifiée, pas de `binding` ASSETS, pas de `migrations_dir`. `run_worker_first` en tableau exige Wrangler ≥ 4.20.0 (vérifié dans la documentation Cloudflare). | Moyenne |
| 9 | README : `wrangler d1 execute --file` n'enregistre pas les migrations appliquées ; `wrangler d1 migrations apply` le fait. | Moyenne |
| 10 | Migration 0001 : `PRAGMA foreign_keys = ON` inutile (D1 applique toujours les clés étrangères et l'interdit de changer en migration, d'après la documentation). Risque d'erreur au premier passage. | Faible à moyenne |
| 11 | Contrôle d'`Origin` : un en-tête illisible provoquait une erreur 500 ; la méthode DELETE n'était pas couverte (route inexistante jusqu'ici). | Faible |
| 12 | Aucune surveillance : pas de compteur d'échecs de réservation ni d'erreurs Worker, pas de moyen de vérifier depuis l'application que D1/R2/déclencheurs sont en place. | Moyenne |
| 13 | En-têtes : pas de HSTS ni COOP ; `img-src` permissif (https: quelconque, conservé pour compatibilité). | Faible |

## 3. Constats d'analyse, non corrigés (voir `04-PROBLEMES-NON-RESOLUS.md`)
Réservations en attente qui bloquent le stock (décision métier) ; pas de changement ni de réinitialisation de mot de passe ; un superviseur peut en désactiver un autre (y compris le dernier) ; listes limitées à 500 lignes sans pagination ; session de 7 jours sans rotation ; pas de CAPTCHA.

## 4. Contradiction relevée dans le cahier de la phase 6
Le texte demande le téléversement « dans l'espace partenaire », mais le partenaire n'a aucun droit sur les annonces (le technicien les propose, le superviseur les publie), et les comptes partenaires sont **créés librement par n'importe quel visiteur**. Donner l'envoi de fichiers à ce rôle ouvrirait le stockage à tout le monde. **Décision prise : permission `photo.gerer` accordée au superviseur seul.** Pour l'étendre au technicien : une ligne SQL (voir `04`).
