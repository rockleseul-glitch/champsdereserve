# Rapport des corrections réalisées (étapes B et C)

Principe : aucune refonte. Routes API conservées ; ajouts uniquement, sauf modifications ci-dessous. Les 142 tests existants passent sans changement.

## Photos (Cloudflare R2)
- Migration `0004` : table `annonce_photos` (plusieurs photos par annonce, **une seule principale** garantie par index unique, types limités à JPEG/PNG/WebP par contrainte), table `r2_a_purger`, permission `photo.gerer` (superviseur).
- `src/photos.js`, `src/images.js` ; routes : `POST /api/superviseur/annonces/:id/photos` (multipart : `grand`, `mini`, `remplace`, `principale`), `GET …/photos`, `DELETE /api/superviseur/photos/:id`, `POST …/photos/:id/principale`, `GET /api/photos/:id/(mini|grand)`.
- **Validation côté serveur** : lecture des octets (signature, structure, dimensions réelles, fin de fichier cohérente), JPEG/PNG/WebP uniquement ; refus de SVG, GIF, fichiers tronqués, données ajoutées après la fin, contenu actif (`<script`, `<?php`…), plus de 4000 px, 1,5 Mo (grand) / 300 Ko (mini), 8 photos par annonce ; extension et type déclarés par le navigateur **ignorés**. Noms de fichiers : clés aléatoires (UUID), jamais le nom d'origine.
- **Optimisation** : dans le navigateur (canvas) avant envoi — réduction à 1600 px / 480 px, WebP (JPEG en repli), suppression des métadonnées GPS ; envoi léger sur réseau mobile limité. Le serveur ne fait pas confiance à ce traitement : il revalide tout.
- **Sécurité des clés** : le navigateur envoie le fichier au Worker, qui écrit dans R2 via le binding `PHOTOS`. Aucune clé R2 n'existe, nulle part.
- **Service** : images servies par le Worker avec `nosniff`, `CSP: default-src 'none'; sandbox`, `CORP: same-origin`, ETag/304, cache immuable. Publiques seulement si l'annonce est publiée.
- **Suppression des images inutiles** : à la suppression/remplacement ; en cas d'échec R2, mise en file `r2_a_purger` ; tâche planifiée qui efface aussi les objets orphelins de plus d'une heure.
- **Interface** : espace superviseur (formulaire « Modifier ») : sélection multiple, aperçu avant envoi, remplacement, suppression, photo principale. Public : miniature dans les cartes, image + vignettes dans la fiche, visionneuse grand format avec navigation. Annonce sans photo inchangée.

## Sécurité
- `src/limites.js` : limitation par **empreinte salée de l'IP** (`CF-Connecting-IP`, jamais stockée en clair). Connexion : 5 échecs par (IP + identifiant), 20 par IP, plafond 30 par identifiant — **le vrai titulaire n'est plus verrouillé par un tiers**. Suivi : 5 par (IP + référence), 20 par IP, plafond 100 par référence. Réservation : 15/h par IP, **réglable** par le superviseur (`limite_reservations_ip_heure`). Inscription : 10/h par IP. Sans IP (tests locaux) : comportement de la phase 5.
- Purge des sessions expirées, tentatives et compteurs (tâche planifiée).
- Contrôle d'`Origin` renforcé (illisible → 403, DELETE couvert). HSTS et COOP ajoutés aux pages.
- Surveillance : compteurs d'échecs de réservation par type, compteur d'erreurs 500, `GET /api/superviseur/diagnostic` (schéma, déclencheurs, migrations, aller-retour R2, présence des secrets sans valeur), `POST /api/superviseur/maintenance`.

## Notifications (voir `11-NOTIFICATIONS.md`)
Canal **interne opérationnel** : chaque événement est enregistré une seule fois (clé de dédoublonnage), visible par le superviseur (cloche) et par le partenaire concerné. Destinataires : nouvelle demande → superviseur ; confirmation, rejet, annulation, mise à disposition, livraison, correction → client et partenaire ; annulation faite par le partenaire → aussi superviseur. File **externe** prête (tentatives, dernière erreur, date, 5 essais max, pas de double envoi), **inactive** : aucun fournisseur n'est branché, l'activation est refusée (409) tant qu'il n'y en a pas. Rien n'est prétendu envoyé.

## Configuration
`wrangler.toml` complet (R2, cron, observabilité, `migrations_dir`, `binding` ASSETS) ; `npm run deploy` exécute `scripts/verifier-config.mjs` qui **refuse de déployer avec une valeur fictive**. `PRAGMA foreign_keys` retiré de la migration 0001 (sans effet sémantique : D1 l'applique toujours). Migration 0004 : requalifie les anciennes notifications jamais envoyées en notifications internes ; ne supprime aucune donnée (testé).

## Non modifié volontairement
Moteur de réservation, règles du stock, identité visuelle, trois espaces et permissions, routes existantes (`photo_url` reste accepté et conservé). Réservations en attente : comportement actuel conservé (`10-…`).
