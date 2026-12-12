# Carte de la Côte d'Ivoire et centre de pilotage (migration 0008)

## Ce qui existe
- **Migration 0008** (additive) : table `sites_geographiques` (une position par compte client ou fournisseur), 3 permissions (`carte.voir`, `carte.gerer` pour les superviseurs ; `site.propre` pour les partenaires). Retour arrière : `scripts/rollback/0008_annuler_geolocalisation.sql` (à n'exécuter qu'après sauvegarde, il supprime les positions).
- **API** : `GET /api/superviseur/carte`, `GET|DELETE /api/superviseur/carte/sites/:id`, `PUT /api/superviseur/carte/clients/:id/position`, `GET|PUT|DELETE /api/partenaire/site`, `GET /api/superviseur/pilotage`.
- **Interface** : tableau de bord de pilotage, page Carte, fiche de site, saisie de position (GPS ou viseur manuel, aperçu, confirmation), menu « Plus ». Le technicien n'a aucun accès aux coordonnées.
- **Moteur de carte sans dépendance** (`public/js/carte.js`) : déplacement, zoom (molette, pincement, double clic, boutons, clavier), regroupement des marqueurs, repli si le fond est indisponible, vue liste équivalente.

## Fond de carte : à décider avant l'ouverture publique
Par défaut le fond vient de tuiles OpenStreetMap (plan) et OpenTopoMap (relief). **Ces serveurs publics ne sont pas prévus pour un usage soutenu en production** : leurs conditions d'utilisation sont à vérifier. Deux variables facultatives de `wrangler.toml` (`[vars]`) remplacent les adresses sans modifier le code : `CARTE_TUILES_URL` et `CARTE_RELIEF_URL` (https obligatoire, avec `{z}`, `{x}`, `{y}`). Une solution indépendante (tuiles hébergées sur R2) reste possible plus tard, en pointant ces variables vers elle.
Le relief est celui des tuiles OpenTopoMap, pas un relief 3D calculé.

## Limites connues
- Le rôle **fournisseur** existe depuis la migration 0009 (voir `19-FOURNISSEURS-ET-AVIS.md`) : les fournisseurs placés apparaissent sur la carte (losanges) ; les comptes actifs sans position sont listés à part (« Localisation incomplète »).
- Les régions proposées dans les filtres viennent des positions saisies ; aucune liste officielle n'est figée dans le code.
- Les en-têtes ont changé : `Permissions-Policy: geolocation=(self)` (GPS autorisé pour ce site seulement).
- Testé : D1 simulé et Chromium simulé (géolocalisation simulée). Non testé : vrai D1, vrai GPS d'un téléphone Android, vraies tuiles d'internet.
