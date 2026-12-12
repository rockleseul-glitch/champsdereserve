# Checklist de mise en production

Cocher dans l'ordre. **Ne pas ouvrir au public tant qu'une case 🔴 reste vide.**

## Préparation
- [ ] Wrangler ≥ 4.20.0 installé et connecté
- [ ] `wrangler d1 create` fait, identifiant réel dans `wrangler.toml` 🔴
- [ ] `wrangler r2 bucket create champ-de-reserve-photos` fait, bucket **non public** 🔴
- [ ] `wrangler secret put IP_SALT` fait 🔴
- [ ] `npm run verifier-config` réussit
- [ ] Sauvegarde / bookmark Time Travel notés avant migration

## Base
- [ ] `wrangler d1 migrations apply … --remote` réussi (0001→0005, ou rattrapage docs/06) 🔴
- [ ] Diagnostic : `schema.ok = true`, déclencheurs présents 🔴
- [ ] Premier superviseur créé (mot de passe ≥ 12 caractères)
- [ ] Techniciens créés depuis « Comptes »

## Déploiement et essais réels
- [ ] `npm run deploy` réussi
- [ ] `npm run test:reel` **sur la préproduction** : tous les contrôles réussis (D1, R2, concurrence, en-têtes, permissions, limitation) 🔴
- [ ] `npm run verifier:production` après le déploiement de production (lecture seule) 🔴
- [ ] Photo prise au téléphone, rouverte : aucune position GPS 🔴
- [ ] Produits, prix, stocks et présentation saisis par Fleurichamps dans « Commerce » (rien n'est pré-rempli) 🔴
- [ ] `curl -I` sur la page d'accueil : CSP, nosniff, HSTS présents
- [ ] Règles de limitation Cloudflare (WAF) créées
- [ ] Alerte d'erreurs Worker configurée

## Sauvegarde
- [ ] Test de restauration A et B réussi et consigné (`08`) 🔴
- [ ] Premier export SQL conservé hors Cloudflare

## Téléphones Android (au moins deux appareils, Chrome, réseau lent ou 3G simulé)
- [ ] Catalogue : cartes, photos, badges, pas de défilement horizontal
- [ ] Fiche produit : galerie, visionneuse, formulaire de réservation en 3 étapes (clavier numérique pour le téléphone)
- [ ] Suivi avec référence + code ; message d'erreur clair en mode avion puis « Réessayer »
- [ ] Connexion / inscription partenaire ; réservation avec compte
- [ ] Superviseur : validation, rejet, annulation, livraison, correction
- [ ] Superviseur : choisir une photo de l'appareil photo/galerie, aperçu, envoi, principale, remplacement, suppression
- [ ] Technicien : prévisions, aucune coordonnée visible
- [ ] Menus de navigation du bas, rotation d'écran

## Contenu réel (jamais inventé)
- [ ] Numéro officiel (Réglages) · conditions de retrait par défaut · délai de traitement
- [ ] Descriptions, unités, prix, quantités fournis par Fleurichamps
- [ ] Photos réelles téléversées
- [ ] Mentions provisoires conservées pour tout ce qui manque

## Décisions
- [ ] Règle des réservations en attente validée ou statu quo accepté (`10`)
- [ ] Notifications externes : fournisseur choisi ou décision de rester en interne (`11`)
- [ ] Migration 0009 appliquée AVANT le code (`06`, `20` §9) ; `GET /api/superviseur/diagnostic` : schéma complet
- [ ] E-mails : `RESEND_API_KEY`, `EMAIL_EXPEDITEUR`, `APP_URL` renseignés, domaine vérifié chez Resend, **essai réel en préproduction** (`18`) — ou décision de rester sans e-mail
- [ ] Parcours réels sur téléphone Android : fournisseur (invitation, profil, position), réservation avec e-mail, avis, carte, tableau de bord

## Ouverture contrôlée
- [ ] Annonces publiées une à une ; ouverture à un petit groupe de clients
- [ ] Diagnostic consulté chaque jour pendant 2 semaines
