# Champ de Réserve — livraison phase 6

**État honnête : version consolidée, testée en local, NON validée en environnement réel.** Les essais sur le vrai D1, le vrai R2, les en-têtes Cloudflare et de vrais téléphones Android n'ont pas pu être faits (aucun accès à un compte Cloudflare ni à un appareil). Le script `npm run test:reel` fait ces essais dès que le Worker est déployé : **le projet ne doit être déclaré prêt qu'après sa réussite** (voir `09-CHECKLIST-MISE-EN-PRODUCTION.md`).

| Livrable demandé | Fichier |
|---|---|
| 1. ZIP final consolidé | `champ-de-reserve-phase6.zip` |
| 2. Rapport d'audit initial | `01-RAPPORT-AUDIT-INITIAL.md` |
| 3. Rapport des corrections | `02-RAPPORT-CORRECTIONS.md` |
| 4. Tests exécutés et résultats | `03-TESTS.md` |
| 5. Problèmes non résolus | `04-PROBLEMES-NON-RESOLUS.md` |
| 6. Configuration Cloudflare | `05-CONFIGURATION-CLOUDFLARE.md` |
| 7. Migration D1 | `06-MIGRATION-D1.md` |
| 8. Configuration R2 | `07-CONFIGURATION-R2.md` |
| 9. Sauvegarde et restauration | `08-SAUVEGARDE-RESTAURATION.md` |
| 10. Checklist de mise en production | `09-CHECKLIST-MISE-EN-PRODUCTION.md` |
| Étude des réservations en attente | `10-PROPOSITION-RESERVATIONS-EN-ATTENTE.md` |
| Étude des notifications | `11-NOTIFICATIONS.md` |
| Audit de sécurité | `12-SECURITE.md` |

Mon Technicien : aucune intégration ajoutée (ni API, ni synchronisation, ni dépendance). Les quantités prévisionnelles se reportent à la main dans Champ de Réserve.


**Phase 6.1** : gestion commerciale autonome (onglet Commerce), navigation, thèmes clair/sombre/automatique, réserves de l'audit traitées. À lire : `13-RAPPORT-PHASE-6.1.md` (bilan, tests réels, réserves) puis `14-GUIDE-CLOUDFLARE-PROPRIETAIRE.md` (déploiement, que vous réalisez vous-même). Toujours **non validé sur un vrai Cloudflare**.

- `16-GESTION-UTILISATEURS.md` — création, invitation et gestion des comptes (rapport technique, limites, opérations avant déploiement).
- `17-RECUPERATION-URGENCE.md` — mot de passe oublié, transfert du superviseur principal, procédure d'urgence.

**Mission sécurisation, fournisseurs, e-mails, avis (migration 0009)** : lire dans l'ordre `20-RAPPORT-MISSION-SECURISATION.md` (bilan, tests, limites, déploiement), `19-FOURNISSEURS-ET-AVIS.md` et `18-EMAILS.md` (configuration : **aucun e-mail ne part tant que RESEND_API_KEY, EMAIL_EXPEDITEUR et APP_URL ne sont pas renseignés**).
