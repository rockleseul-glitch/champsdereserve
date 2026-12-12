# Fournisseurs, avis, carte et tableau de bord (migration 0009)

## Rôle fournisseur
Droits explicites (table `role_permissions`), rien ne s'hérite :
| Rôle | Droits ajoutés |
|---|---|
| fournisseur | `fournisseur.profil` (son propre profil et sa position), `avis.plateforme.donner` — **2 droits seulement** |
| superviseur | `fournisseur.gerer`, `avis.voir`, `avis.traiter` |
| client (partenaire) | `avis.plateforme.donner`, `avis.reservation.donner` |
| technicien | `avis.plateforme.donner` |

**Un fournisseur n'a accès à aucune route client, technicien ou superviseur** (testé route par route) et ne voit que son propre compte : ses routes `/api/fournisseur/*` ne prennent **aucun identifiant** ; l'identité vient de la session relue en base à chaque requête.

## Cycle de vie
1. Superviseur : **Plus › Fournisseurs › Inviter** (raison sociale, contact, activité, téléphone, e-mail, pays, région, localité, adresse). Compte, profil et invitation sont créés dans **un seul lot atomique**.
2. Lien d'invitation personnel (à usage unique, 7 jours, jeton haché en base) : transmis par e-mail si le service est configuré, sinon affiché au superviseur. Le fournisseur choisit son mot de passe.
3. Superviseur : liste, fiche, modification des informations autorisées (jamais l'identifiant, le rôle ni le statut), désactivation (coupe ses sessions immédiatement), réactivation, renouvellement/révocation d'invitation, placement sur la carte.
4. Fournisseur : profil, position (GPS ou à la main, confirmée), avis sur la plateforme.

## Localisation
Pays (défaut Côte d'Ivoire), région, localité, adresse dans le profil ; position GPS dans `sites_geographiques` (catégorie « fournisseur »). **Une seule source de vérité** : nom, contact, localité, région de la carte = profil (mis à jour dans le même lot). La carte et le contrôle des coordonnées ne couvrent que la **Côte d'Ivoire** : un fournisseur situé dans un autre pays reste enregistré en texte, sans position (la position existante est retirée si le pays change). Garde-fous en base : déclencheurs `trg_fournisseur_role` et `trg_site_categorie` (une catégorie ne peut pas être attachée à un mauvais rôle).

## Carte et tableau de bord
- La carte n'affiche que de vrais sites ; les **comptes actifs sans position** sont listés à part (« Localisation incomplète », bouton Placer, mention « hors zone de la carte »). Positions strictement identiques signalées.
- Chiffres de localisation (« X localisés sur Y actifs, Z sans position ») identiques entre carte et tableau de bord ; calcul vérifié contre des requêtes SQL indépendantes.
- Correction : le total **« Réservable »** du tableau de production comptait les offres suspendues ; il ne compte plus que les offres publiées (même chiffre que « Stocks disponibles »).

## Avis
Deux familles **comptées séparément** :
1. **Plateforme** : note 1-5, commentaire, signalement de problème (description obligatoire). Au plus 3 avis par compte et par 24 h, jamais deux avis identiques dans la journée. Droit `avis.plateforme.donner` (client, technicien, fournisseur ; pas le superviseur).
2. **Commande** : satisfaction générale (obligatoire) + qualité, conformité, quantités, délais (facultatifs) + commentaire + problème. **Uniquement sur une réservation livrée**, **un seul avis par réservation** (UNIQUE en base), preuve d'association :
   - compte connecté **propriétaire** (la réservation d'autrui répond « introuvable ») ;
   - client sans compte : **référence + code de suivi** (mêmes limites de tentatives que le Suivi ; une réservation rattachée à un compte doit passer par la connexion).
   L'auteur, l'origine et les dates sont fixés par le serveur (champs du corps ignorés). Un avis publié ne se modifie plus (déclencheurs `AVIS_IMMUABLE` ; aucune route PUT/PATCH/DELETE) ; seul « traité le / par » change, et seulement pour un problème signalé.
3. **Superviseur** (Plus › Avis) : deux onglets, moyennes, répartition, moyenne par type d'utilisateur, moyennes par critère, livraisons sans avis, filtre « problèmes à traiter », bouton « traité ». Les commentaires ne sont jamais recopiés dans le journal. Les 200 avis les plus récents sont affichés (pas de pagination).
4. **Invitation** : e-mail unique à la livraison (voir `18-EMAILS.md`), lien `/avis.html#r=RÉF`.

## Migration 0009 (additive)
Ajoute : rôle fournisseur et 6 droits, tables `fournisseurs`, `courriels`, `avis_plateforme`, `avis_reservation`, colonne `reservation_contacts.email`, 5 déclencheurs, index. **Aucune donnée existante n'est modifiée** (testé sur une base remplie, avant/après identique). Retour arrière : `scripts/rollback/0009_annuler_fournisseurs_courriels_avis.sql` (supprime fournisseurs, e-mails et **tous les avis** : sauvegarde d'abord).
