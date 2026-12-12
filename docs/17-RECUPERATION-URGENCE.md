# 17 – Mot de passe oublié, transfert du principal, récupération d'urgence (Partie 2)

Migration **0007** (`migrations/0007_securite_comptes.sql`, retour arrière `scripts/rollback/0007_annuler_securite.sql`). À appliquer APRÈS 0006. Additive : 2 tables (`reinitialisations`, `transferts_principal`), 2 index, 1 déclencheur remplacé, 1 ajouté. Aucune donnée existante modifiée.

## 1. Récupération de mot de passe

- Page de connexion → « Mot de passe oublié ? » → l'utilisateur saisit son identifiant. **La réponse est identique** que le compte existe ou non (et que la demande ait abouti ou non).
- Jeton aléatoire 256 bits, **seule l'empreinte SHA-256 est stockée**, 60 minutes, usage unique, **un seul jeton ouvert par compte** (une nouvelle demande invalide l'ancien). Lien : `/reinitialisation.html#t=…` (fragment : jamais dans les journaux serveur).
- Limites : 3 demandes/heure par identifiant (existant ou non), 10/heure par connexion, 30 essais de lien/15 min par connexion.
- Après réinitialisation : le mot de passe est haché (10 caractères minimum), **toutes les sessions du compte sont fermées**, l'opération est journalisée (`reinitialisation_demandee`, `reinitialisation_lien_genere`, `reinitialisation_effectuee`), sans jeton ni mot de passe.
- **Deux voies, sans jamais prétendre qu'un message est parti** :
  1. *Courriel* : uniquement si un fournisseur d'e-mail est branché dans `src/notifications.js` (`fournisseurs.email`, contrat décrit dans docs/11), si le compte a une adresse e-mail et si la variable `APP_URL` est définie (ex. `https://votre-domaine`). Le lien n'est **jamais** construit à partir de l'en-tête Host. En cas de panne du fournisseur, le jeton est invalidé et la demande est signalée aux superviseurs.
  2. *Superviseur* (situation actuelle, aucun fournisseur) : la demande apparaît dans les notifications des superviseurs ; un superviseur autorisé clique « Réinitialiser le mot de passe » (gestion des utilisateurs, ou page Comptes pour les partenaires), copie le lien (affiché une seule fois) et le transmet (WhatsApp…).
- Qui peut générer un lien : tout superviseur pour un technicien ou un partenaire ; le **principal seul** pour un superviseur secondaire ; **personne** via l'application pour le principal (voir §3) ; jamais pour soi-même, ni pour un compte désactivé ou non activé.

### Configurer l'envoi par e-mail (optionnel, à faire seulement avec un fournisseur choisi par vous)
1. Choisir un fournisseur (aucun n'est imposé ni payant par défaut) et créer ses identifiants.
2. Les stocker en secret : `npx wrangler secret put NOM_DU_SECRET` (jamais dans le code ni dans `wrangler.toml`).
3. Définir `APP_URL` (variable non secrète) dans `wrangler.toml` ou le tableau de bord Cloudflare.
4. Brancher une fonction `async (notification, env) => …` dans `fournisseurs.email` (voir docs/11) qui envoie `notification.message` à `notification.destinataire` et **lève une erreur en cas d'échec**.
5. Vérifier en préproduction : demande pour un compte test ayant une adresse ; lien reçu ; usage unique ; expiration. **Non réalisé ici : aucun fournisseur réel n'est branché** ; seule la logique a été testée avec un faux fournisseur.

## 2. Transfert du superviseur principal

- Réservé au principal actuel : « Transférer le statut de principal » sur la ligne d'un **superviseur secondaire actif**.
- **Authentification renforcée** : mot de passe ressaisi (5 essais/15 min) ; **confirmation explicite** : retaper l'identifiant du destinataire. Aucun transfert sans les deux.
- **Atomique** : un lot unique (ligne « transfert en cours » → rétrogradation → promotion → clôture). Chaque étape est conditionnée à la précédente ; le déclencheur de clôture annule TOUT le lot s'il n'y a pas exactement un principal. Deux transferts simultanés : un seul aboutit. L'ancien devient secondaire ; la délégation des deux est remise à zéro.
- Journal d'audit `transfert_principal` ; **notification interne aux deux personnes** (visible dans « Notifications » ; aucun envoi externe).
- Au niveau base, le statut de principal ne peut changer que pendant un transfert en cours, vers un superviseur actif.

## 3. Procédure de récupération administrative d'urgence

**Quand** : le principal a perdu l'accès (mot de passe perdu, personne injoignable) et ne peut pas lancer un transfert lui-même. **Qui** : une personne ayant accès au compte Cloudflare (wrangler authentifié) et à la décision écrite de la direction de Fleurichamps SARL. **Jamais** par l'interface ou l'API : il n'existe aucune route d'urgence, aucun compte caché, aucun mot de passe universel.

Précautions : (1) sauvegarde D1 (docs/08) et vérification qu'elle se restaure ; (2) motif écrit (obligatoire, 15 caractères minimum, inscrit au journal) ; (3) relire le SQL produit avant exécution ; (4) supprimer le fichier SQL après usage.

**Cas A – le principal revient avec un nouveau mot de passe**
```
node scripts/recuperation-urgence.mjs mdp-principal --motif "perte du mot de passe, validée par … le …" --sortie urgence.sql
npx wrangler d1 execute champ-de-reserve-db --remote --file urgence.sql
```
Effet : mot de passe du principal remplacé (haché), ses sessions et jetons en cours révoqués, journal `recuperation_urgence`. Rien d'autre n'est touché.

**Cas B – désigner un autre principal parmi les superviseurs secondaires actifs**
```
node scripts/recuperation-urgence.mjs promouvoir "identifiant-du-superviseur" --motif "…" --sortie urgence.sql
npx wrangler d1 execute champ-de-reserve-db --remote --file urgence.sql
```
Effet : le destinataire devient l'unique principal, l'ancien devient secondaire (sessions révoquées), transfert tracé (origine « urgence »). **Sans effet** si le destinataire n'est pas un superviseur actif.

**Vérifications après intervention** :
```
SELECT identifiant, principal, actif FROM utilisateurs WHERE role_id = 3;      -- exactement un principal
SELECT * FROM journal WHERE action = 'recuperation_urgence' ORDER BY id DESC LIMIT 3;
SELECT COUNT(*) FROM transferts_principal WHERE en_cours = 1;                  -- doit valoir 0
```
puis connexion réelle du principal, contrôle des réservations, stocks et historiques (comptes inchangés), et information des personnes concernées. Si aucun superviseur secondaire actif n'existe et que le principal est définitivement perdu : sauvegarde, puis cas A avec un nouveau mot de passe remis à la personne désignée par la direction (le compte reste celui du principal) ; un changement d'identité du principal est une opération manuelle à décider au cas par cas.

## 4. Tests réellement exécutés (local, D1 simulé)

`scripts/test-securite.mjs` (81) : réponses identiques, limites, jetons (hash, expiration, usage unique, invalidation, concurrence), sessions fermées, permissions par rôle, voie e-mail avec faux fournisseur (jamais de faux « envoyé »), transfert (refus par rôle, mot de passe, confirmation, cibles inéligibles, limitation, succès, droits recalculés, notifications, journal, transferts simultanés, manipulation par API et par SQL), scripts d'urgence (motif, échappement, cibles inéligibles sans effet, journal, aucun compte perdu), retour arrière 0007. Interface (Chromium) : `scripts/test-interface-comptes.mjs`.

## 5. Limites

- D1 réel non testé (transactions des lots, déclencheurs) : à valider en préproduction. Les scripts d'urgence supposent que `wrangler d1 execute --file` applique le fichier dans l'ordre ; vérifier en préproduction que l'échec d'une instruction n'en laisse pas d'autres appliquées (le déclencheur de clôture protège le cas B contre l'état « zéro principal »).
- Aucun fournisseur d'e-mail réel : la voie e-mail n'a pas été testée de bout en bout.
- La saisie interactive du mot de passe du cas A (visible à l'écran) est volontairement simple : préférez `MDP=…` dans un terminal de confiance.
- Pas de changement de mot de passe depuis un compte connecté (hors périmètre).
