# Configuration R2

1. Activer R2 dans le tableau de bord Cloudflare (peut demander un moyen de paiement même pour le palier gratuit — à vérifier sur votre compte).
2. `npx wrangler r2 bucket create champ-de-reserve-photos`.
3. **Ne pas** rendre le bucket public (ni domaine personnalisé, ni accès `r2.dev`) : les images ne sont servies que par le Worker (`/api/photos/…`), qui applique les droits et les en-têtes de sécurité.
4. **Aucune clé d'API R2 à créer.** Le binding `PHOTOS` de `wrangler.toml` suffit ; rien n'est exposé au navigateur.
5. Pas de configuration CORS (même origine).
6. Vérification : `GET /api/superviseur/diagnostic` → `r2.lie = true`, `r2.aller_retour = true` (écrit, relit et supprime un objet `diagnostic/ping-…`).
7. Les objets sont rangés sous `annonces/<id annonce>/<uuid>-grand|mini.<ext>`. La tâche planifiée supprime les objets `annonces/…` absents de la base depuis plus d'une heure.

Limites appliquées par l'application : 8 photos par annonce, 1,5 Mo (grand) + 300 Ko (mini), 4000 px, JPEG/PNG/WebP.

**Sauvegarde des photos** : R2 n'a pas de restauration à un instant donné équivalente à D1 Time Travel. Conservez les photos d'origine de la ferme, ou programmez une copie périodique du bucket (outil compatible S3, avec une clé R2 *côté ordinateur* — jamais dans l'application). Non testé ici.
