# Audit de sécurité

| Point | Constat | Mesure / état |
|---|---|---|
| Authentification | PBKDF2-SHA256 100 000 itérations (plafond Workers), sel unique, comparaison à temps constant, même durée pour identifiant inconnu | Conservé |
| Sessions | Jeton aléatoire 256 bits stocké haché, cookie HttpOnly/Secure/SameSite=Lax, 7 jours, révoquées à la désactivation du compte | Conservé ; **purge des expirées ajoutée** ; pas de rotation ni de changement de mot de passe (`04`) |
| Permissions des 3 rôles | Relues en base à chaque requête ; contrôles côté serveur ; refus testés par rôle (API et interface) | Conservé ; permission `photo.gerer` ajoutée (superviseur) |
| Requêtes modifiant les données | JSON obligatoire, SameSite, contrôle d'Origin | **Renforcé** (Origin illisible/`null`/étranger → 403, DELETE inclus, multipart seulement sur la route d'envoi) |
| Formulaires publics | Validation serveur (téléphone, dates, quantités), limite 5/h par numéro | **+ limite par IP** (réservation 15/h réglable, inscription 10/h) |
| Limitation des connexions | Verrouillage par identifiant = déni de service possible | **Corrigé** : par (IP + identifiant) et par IP ; plafond par identifiant |
| Suivi public | Verrouillage par référence = déni de service possible ; force brute du code (32⁸ ≈ 10¹² combinaisons) | **Corrigé** : blocage de l'IP fautive ; plafond 100/15 min par référence contre la force brute distribuée |
| Fichiers téléversés | Inexistants | Validation des octets, plafonds, clés aléatoires, service avec `nosniff` + CSP `sandbox`, bucket non public, permission superviseur seul |
| Politique de sécurité du contenu | Stricte, sans script/style en ligne | Conservée ; `blob:` autorisé pour les aperçus locaux ; HSTS et COOP ajoutés ; `https:` pour les images reste ouvert (compatibilité `photo_url`) |
| Erreurs et réponses API | Messages métier clairs ; 500 générique sans détail | Conservé ; erreurs 500 comptées ; journaux Worker |
| Données personnelles | Coordonnées séparées et jamais visibles du technicien ; consultations journalisées | Conservé ; **IP jamais stockée en clair** ; notifications sans coordonnées |

**Risque résiduel** : derrière un réseau mobile à adresse partagée (NAT d'opérateur), plusieurs clients partagent une IP ; les seuils (15 réservations/h, 20 échecs/15 min) sont volontairement larges et la première est réglable. **Recommandation** : règle de limitation WAF Cloudflare (`05` §7) et, si des abus apparaissent, Cloudflare Turnstile sur la réservation.


## Phase 6.1
- **Limitation atomique** : contrôle et enregistrement en une instruction ; créneau réservé avant la vérification, rendu si elle réussit. Risques résiduels : verrouillage temporaire d'un identifiant par un tiers (30 échecs/15 min depuis plusieurs IP) → règle WAF/Turnstile ; limite par téléphone du moteur non atomique (bornée par la limite par IP).
- **Images** : métadonnées (EXIF/GPS, XMP, commentaires, miniatures intégrées) supprimées côté serveur avant stockage ; l'orientation EXIF n'est pas conservée.
- **Droit `commerce.gerer`** : superviseur seul, contrôlé côté serveur sur chaque route ; historique des modifications avec auteur.
- **Essais** : `test:reel` refusé hors préproduction/test ; nettoyage d'essai refusé en production et limité aux lots `ESSAI-…`.
- Mots de passe : plus de 200 caractères refusés avant hachage.
