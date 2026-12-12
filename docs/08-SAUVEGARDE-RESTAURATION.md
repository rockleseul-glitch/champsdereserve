# Sauvegarde, restauration, surveillance, incident

## Politique de sauvegarde D1
| Moyen | Fréquence | Détail |
|---|---|---|
| **Time Travel** (intégré, toujours actif) | continu | restauration à la minute près : **30 jours (plan Workers Payant), 7 jours (plan Gratuit)** — vérifié dans la documentation Cloudflare. Pas de coût de stockage. |
| **Export SQL** | avant chaque migration ; puis chaque semaine | `npx wrangler d1 export champ-de-reserve-db --remote --output=sauvegarde-AAAA-MM-JJ.sql`. À garder **hors Cloudflare** (ordinateur + autre support). Seule protection au-delà de 7/30 jours. |
| Photos (R2) | selon `07` | pas de Time Travel : conserver les originaux |

Les exports contiennent des données personnelles (coordonnées des clients) : stockage protégé, jamais envoyé par messagerie ouverte.

## Procédure de restauration
**A. Erreur récente (migration ratée, suppression par erreur)** — Time Travel :
1. `npx wrangler d1 time-travel info champ-de-reserve-db --timestamp="2026-12-10T08:00:00Z"` → note le bookmark.
2. **Noter le bookmark actuel** (il permet d'annuler).
3. `npx wrangler d1 time-travel restore champ-de-reserve-db --bookmark=<bookmark>`. Opération **destructive** : elle écrase la base en place ; elle renvoie le bookmark précédent pour annuler.
4. Contrôler (`GET /api/superviseur/diagnostic`, `npm run test:reel` sur un lot d'essai, tableau de bord).

**B. Sinistre ou donnée plus ancienne que la fenêtre** — depuis un export SQL :
1. `npx wrangler d1 create champ-de-reserve-db-restauration` ; mettre son identifiant dans une copie de `wrangler.toml`.
2. `npx wrangler d1 execute champ-de-reserve-db-restauration --remote --file=sauvegarde-….sql`.
3. Vérifier le contenu ; puis soit basculer le binding `DB` (identifiant) et redéployer, soit réinjecter les lignes nécessaires.
4. Après restauration, les sessions restaurées peuvent être périmées : les utilisateurs se reconnectent.

**C. Cohérence photos/base** : après toute restauration, lancer `POST /api/superviseur/maintenance` : les objets R2 sans ligne en base (de plus d'1 h) sont supprimés ; les lignes dont l'objet manque affichent une photo introuvable (404) → les re-téléverser.

## Test de restauration (obligatoire avant l'ouverture publique) — NON FAIT à la livraison
1. Sur la base réelle (avec les données d'essai de `test:reel`), exporter ; noter un bookmark.
2. Supprimer volontairement une annonce d'essai (SQL) ; restaurer par **A** ; constater son retour.
3. Importer l'export dans une base jetable par **B** ; lancer le diagnostic sur cette copie (`schema.ok`) et compter les lignes de `reservations`.
4. Consigner la date, la durée et le résultat dans le journal d'exploitation. **Critère : les deux restaurations réussissent et les compteurs concordent.**

## Surveillance
- **Diagnostic** `GET /api/superviseur/diagnostic` : schéma/déclencheurs, migrations, R2, secret, file de notifications, **échecs de réservation sur 24 h par type** (`stock_ou_annonce`, `limite_telephone`, `limite_ip`, `invalide`, `indisponible`) et **erreurs Worker 500**. À consulter chaque jour pendant les premières semaines.
- **Erreurs Worker** : tableau de bord Cloudflare → Workers → champ-de-reserve → Observability (journaux `console.error`). Une alerte e-mail sur les erreurs peut être configurée dans Notifications (à faire par vous).
- **Traçabilité** : table `journal` (consultation des coordonnées, validations, annulations, corrections, photos, réglages, maintenance, créations de comptes) ; historique de statut et corrections versionnés. Visible dans « Journal ».
- **Signaux d'alerte** : le type `worker` (erreurs 500) qui augmente ; `indisponible` > 0 ; `limite_ip` en hausse (attaque ou NAT partagé : relever la limite) ; notifications `echec` ; `r2_a_purger` qui ne se vide pas.

## Stratégie en cas d'incident
| Incident | Réaction |
|---|---|
| Stock incohérent suspecté | Suspendre les annonces concernées (superviseur) ; diagnostic ; comparer `qte_bloquee`/`qte_confirmee` aux sommes des réservations (requêtes de `test-concurrence-fichier.mjs`) ; restaurer par **A** si besoin. |
| Attaque de réservations en masse | Baisser `limite_reservations_ip_heure` ; règle WAF ; rejeter en lot les demandes fautives (libère le stock). |
| Panne R2 | Les annonces restent visibles sans photo ; envois refusés avec message clair ; la maintenance rattrape. |
| Déploiement défectueux | `npx wrangler rollback` (version précédente du Worker) ; la base n'est pas affectée. |
| Fuite de compte | Désactiver le compte (révoque ses sessions) ; changer l'`IP_SALT` n'est pas nécessaire. |
