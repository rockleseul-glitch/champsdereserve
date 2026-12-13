# Configuration Cloudflare

Prérequis : compte Cloudflare, Node 20+, **Wrangler ≥ 4.20.0** (exigé par `run_worker_first` en tableau) : `npm i -D wrangler@latest`, puis `npx wrangler login`.

## 1. Ressources à créer
```
npx wrangler d1 create champ-de-reserve-db        # affiche database_id (UUID)
npx wrangler r2 bucket create champ-de-reserve-photos
```
Collez l'UUID dans `wrangler.toml` (`database_id`). Ne le laissez jamais fictif : `npm run deploy` refuse sinon.

## 2. Fichier `wrangler.toml` (déjà fourni)
| Élément | Valeur | Rôle |
|---|---|---|
| `[assets]` | `./public`, `run_worker_first = ["/api/*"]` | pages statiques directes, Worker pour l'API |
| `[[d1_databases]]` | binding `DB`, `migrations_dir = "migrations"` | base et suivi des migrations |
| `[[r2_buckets]]` | binding `PHOTOS` → `champ-de-reserve-photos` | stockage des photos |
| `[triggers] crons` | toutes les 15 min | notifications, purge, images inutiles |
| `[observability]` | activé | journaux/erreurs du Worker |

## 3. Secret
`npx wrangler secret put IP_SALT` (32 caractères aléatoires ou plus). Pour la première initialisation web, créer aussi le secret `INITIALISATION_SUPERVISEUR` (valeur aléatoire de 32 caractères minimum) dans Workers & Pages > champ-de-reserve > Settings > Variables and Secrets. Ne jamais le mettre dans GitHub ni dans `wrangler.toml`. Ouvrir `/initialisation-superviseur.html` une seule fois ; après création du superviseur principal, supprimer ce secret dans Cloudflare. Aucune clé R2. **Pour les e-mails (facultatif)** : secret `npx wrangler secret put RESEND_API_KEY` et variables `APP_URL`, `EMAIL_EXPEDITEUR` dans `[vars]` (voir `18-EMAILS.md`) ; sans eux, l'application fonctionne et aucun e-mail ne part.

## 4. Variables
Une seule : `ENVIRONNEMENT` (« production » en haut de `wrangler.toml`, « preproduction » dans `[env.preproduction.vars]`), lue par `/api/sante` et exigée par les scripts d'essai. Réglages métier et présentation : dans l'application (superviseur → Commerce, Réglages).

## 4 bis. Préproduction
Section `[env.preproduction]` : Worker `champ-de-reserve-preproduction`, base `champ-de-reserve-db-preprod`, bucket `champ-de-reserve-photos-preprod`. Liaisons et variables répétées explicitement (Wrangler ne les hérite pas). `npm run deploy:preprod` refuse une préproduction qui partage la base ou le bucket de la production. Guide complet : `14-GUIDE-CLOUDFLARE-PROPRIETAIRE.md`.

## 5. Déploiement
```
npm run verifier-config     # refuse les valeurs fictives
npm run deploy
```
Notez l'adresse `https://champ-de-reserve.<sous-domaine>.workers.dev`. Domaine personnalisé : tableau de bord → Workers → champ-de-reserve → Settings → Domains & Routes (le domaine doit être sur Cloudflare). Les cookies sont `Secure` : l'accès se fait en HTTPS.

## 6. En-têtes `_headers`
`public/_headers` s'applique aux fichiers statiques (CSP stricte, nosniff, X-Frame-Options, Referrer-Policy, Permissions-Policy, COOP, HSTS). Les réponses de l'API portent leurs propres en-têtes. **À constater** après déploiement : `curl -I https://…/` doit montrer `content-security-policy` (`npm run test:reel` le contrôle).

## 7. Règles de limitation Cloudflare (recommandé, en complément)
Tableau de bord → Sécurité → WAF → Règles de limitation de débit : par exemple 30 requêtes/minute par IP sur `/api/*` et 10/minute sur `/api/auth/*` et `/api/suivi`. Les limites de l'application sont fines (par compte, référence, téléphone) ; la règle WAF protège avant même l'exécution du Worker.

## 8. Premier superviseur
Définir d'abord le secret Cloudflare `INITIALISATION_SUPERVISEUR` (32 caractères minimum) dans Workers & Pages → `champ-de-reserve` → Settings → Variables and Secrets. Ouvrir ensuite `/initialisation-superviseur.html` sur le site et créer le premier compte. La page est verrouillée dès qu'un superviseur existe ; l'inscription partenaire reste fermée jusque-là. Après confirmation de la création, supprimer le secret dans Cloudflare. Le script `scripts/creer-superviseur.mjs` reste une méthode technique de secours.
