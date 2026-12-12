# Problèmes non résolus et décisions attendues

## Bloquants pour la mise en production
1. **Validation en environnement réel non faite** (D1, R2, `_headers`, cron, IP) : lancer `npm run test:reel` après déploiement.
2. **Essai sur de vrais téléphones Android non fait** : parcours à dérouler selon la checklist (`09`).
3. **Procédure de restauration à tester** avant ouverture publique (`08`). Non testable sans base réelle.
4. **Secret `IP_SALT` à définir** (sans lui, une valeur par défaut publique sert de sel : les empreintes d'IP sont moins protégées).

## Informations de Fleurichamps à fournir (jamais inventées)
Numéro officiel de contact, conditions de retrait, prix, unités, descriptions, photos réelles, quantités disponibles. Tant qu'elles manquent : « Prix communiqué par la ferme », « Photo du produit (à fournir) », rien d'affiché pour le numéro.

## Décisions à prendre
- **Réservations en attente** qui bloquent le stock : voir `10`. Comportement actuel conservé.
- **E-mails** : intégration Resend complète mais **jamais essayée en réel** ; il manque la clé (secret), l'expéditeur, `APP_URL` et un domaine vérifié (voir `18`). **SMS/WhatsApp** : aucun fournisseur choisi ; rien n'est envoyé. Les notifications internes fonctionnent.
- **Mission 0009** : limites listées dans `20-RAPPORT-MISSION-SECURISATION.md` §7 (carte Côte d'Ivoire seulement, avis sans pagination, `batch` D1 et `waitUntil` à confirmer en préproduction).
- **Qui peut téléverser des photos** : superviseur seul. Pour y ajouter le technicien : `INSERT INTO role_permissions(role_id,permission) VALUES (2,'photo.gerer');` puis étendre la vérification d'accès de la page (aujourd'hui l'éditeur d'annonce n'existe que côté superviseur). Pour les partenaires : déconseillé (comptes ouverts à tous).
- Technicien notifié ? Non pour l'instant (il n'a ni coordonnées ni rôle de validation).

## Améliorations connues, non faites (hors périmètre ou non indispensables)
- Pas de changement/réinitialisation de mot de passe.
- Le superviseur peut désactiver un autre superviseur, y compris le dernier.
- Listes limitées à 500 lignes, sans pagination.
- Pas de CAPTCHA (Cloudflare Turnstile possible) ; règle de limitation Cloudflare (WAF) recommandée en complément (`12`).
- Re-encodage des images côté serveur impossible sans le service Cloudflare Images (non activé) : la réduction se fait dans le navigateur, le serveur ne fait que valider.
- Capture de la console navigateur : un 401 sur `/api/moi` pour les visiteurs non connectés (anodin).
- Liste d'attente, exports, statistiques avancées : reportés (§11 du cahier).


## Mise à jour phase 6.1
Voir `13-RAPPORT-PHASE-6.1.md` §E pour les trois listes (levées localement / à vérifier sur Cloudflare / décisions du propriétaire). Toujours ouverts : validation sur D1 et R2 réels ; limite par téléphone du moteur non atomique ; pas de changement de mot de passe ; blocage d'un identifiant par un tiers (30 échecs/15 min) ; aucun fournisseur de notification externe.
