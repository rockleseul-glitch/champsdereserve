# 16 – Gestion des utilisateurs : rapport technique (création, invitation, comptes)

Évolution ciblée de l'application existante (aucune reconstruction, aucune dépendance ajoutée, moteur de prévisions, stocks et commerce inchangés, aucun lien avec Mon Technicien).

## 1. Ce qui a été ajouté

- **Premier superviseur** : `scripts/creer-superviseur.mjs` (demande nom, identifiant, mot de passe masqué ; produit un SQL qui ne contient que le hachage). Le SQL n'insère le compte **que s'il n'existe aucun superviseur** : exécutable une seule fois. Aucune inscription publique ni route d'API ne crée de superviseur.
- **Superviseur principal** : colonne `principal` + index unique (un seul possible). Seul le principal invite des superviseurs, gère les secondaires et accorde la délégation (`delegue_superviseurs`) du droit d'inviter.
- **Invitations** (table `invitations`) : jeton aléatoire de 256 bits, **seule l'empreinte SHA-256 est stockée**, usage unique, validité 7 jours (`VALIDITE_HEURES` dans `src/comptes.js`), révocable, renouvelable (le renouvellement révoque l'ancien lien). Un seul lien ouvert par compte. Le lien (`/activation.html#t=…`) place le jeton dans le fragment : jamais envoyé au serveur dans l'URL ni en Referer ; il n'est affiché qu'à la création/au renouvellement.
- **Activation** (`/activation.html`) : le titulaire choisit son mot de passe (10 caractères minimum), haché comme partout (PBKDF2). Compte et lien sont mis à jour dans un lot atomique : deux activations simultanées → une seule réussit. Tant que le compte n'est pas activé : `actif = 0`, `en_attente = 1`, mot de passe aléatoire inconnu de tous → aucun accès.
- **Rubrique « Gestion des utilisateurs »** (`#s-utilisateurs`, depuis « Comptes ») : listes techniciens et superviseurs (statut, date de création, dernière connexion, invitant), « Ajouter un technicien », « Ajouter un superviseur » (principal ou délégué), liste des invitations (valide / utilisée / expirée / révoquée), copie du lien + envoi WhatsApp, activer/désactiver, révoquer/renouveler, délégation. La page « Comptes » ne gère plus que les partenaires (le formulaire ne crée plus de technicien avec mot de passe).
- **Sécurité côté serveur** : les droits sont relus en base à chaque requête ; le rôle d'un compte invité est fixé par la route, jamais par le corps de la requête ; `principal`, `delegue`, `role`, `actif` envoyés par le navigateur sont ignorés. Garde-fous **dans la base** (déclencheurs) : rôle immuable, « principal » obligatoirement superviseur, principal ni désactivable ni rétrogradable, compte non activé jamais rendu actif sans activation.
- **Traçabilité** (table `journal`, visible des superviseurs) : `initialisation_superviseur`, `creation_compte`, `invitation_creee`, `invitation_renouvelee`, `invitation_revoquee`, `activation_compte`, `compte_active`, `compte_desactive`, `delegation_accordee`, `delegation_retiree`. Ni mot de passe ni jeton n'y figurent. Le rôle d'un compte n'étant modifiable par aucune route (et bloqué en base), il n'existe pas d'événement « changement de rôle » ; la seule évolution de privilège est la délégation, tracée.
- **Désactivation** : coupe immédiatement les sessions. Un superviseur secondaire ne peut désactiver aucun superviseur ; personne ne peut désactiver le principal.
- Limitation des essais de lien : 30 par 15 minutes et par connexion (429 ensuite).

## 2. Routes

Supervision (permission `utilisateur.gerer` + contrôles ci-dessus) : `GET /api/superviseur/comptes`, `GET /api/superviseur/invitations`, `POST …/invitations/technicien`, `POST …/invitations/superviseur`, `POST …/comptes/:id/invitation` (renouveler), `POST …/comptes/:id/invitation/revoquer`, `POST …/superviseurs/:id/delegation`, `POST …/utilisateurs/:id/actif` (durcie). Publiques : `POST /api/invitations/verifier`, `POST /api/invitations/activer`. La route existante `POST /api/superviseur/utilisateurs` (création directe avec mot de passe, partenaire/technicien, jamais superviseur) est conservée pour compatibilité mais n'est plus utilisée par l'interface.

## 3. Fichiers

Ajoutés : `migrations/0006_comptes_invitations.sql`, `scripts/rollback/0006_annuler_comptes.sql`, `src/comptes.js`, `public/activation.html`, `public/js/activation.js`, `scripts/test-comptes.mjs`, `scripts/test-interface-comptes.mjs`, ce document.
Modifiés : `src/index.js` (import, routes, diagnostic), `src/auth.js` (2 colonnes lues, compte en attente refusé), `public/js/pages-superviseur.js`, `public/js/app.js` (navigation), `scripts/creer-superviseur.mjs` (réécrit), `scripts/harnais.mjs` et `scripts/serveur-local.mjs` (le premier superviseur est principal), `scripts/migrations.mjs` (empreinte 0006), `scripts/test-migrations.mjs`, `scripts/test-statique.mjs`, `scripts/test-interface.mjs` (parcours « Comptes » adapté), `package.json`.

## 4. Migration 0006 (additive, rejouable après retour arrière)

Ajoute 5 colonnes à `utilisateurs` (`telephone`, `en_attente`, `active_le`, `principal`, `delegue_superviseurs`), la table `invitations`, 3 index, 6 déclencheurs. Aucune donnée supprimée, aucune base réinitialisée. **Un seul changement de donnée** : le plus ancien superviseur actif devient « principal ». Conséquence : les autres superviseurs existants gardent tous leurs droits de supervision mais ne peuvent plus désactiver le principal ni inviter de superviseurs. Retour arrière : `scripts/rollback/0006_annuler_comptes.sql` (manuel, après sauvegarde, testé).

## 5. Tests exécutés (réels, dans cet environnement)

`npm test` : tous verts — auth/permissions OK, moteur 66, consolidation 76, phase 6 125, concurrence 8 threads 38, phase 6.1 170, limiteur 3, **gestion des utilisateurs 136**, métadonnées 75, migrations 29, statiques 127, configuration 39, garde-fous test:reel 17.
Interface (Chromium réel) : phase 6.1 49, interface 89, **gestion des utilisateurs 23**.

Les 12 tests demandés : (1) création du premier superviseur, (2) refus d'une 2e initialisation, (3) création d'un technicien, (4) activation par lien, (5) lien expiré, (6) lien déjà utilisé, (7) invitation d'un secondaire par le principal, (8) refus pour un superviseur non autorisé (et pour un délégué révoqué), (9) accès partagé et travail simultané de deux superviseurs, (10) technicien/partenaire/visiteur refusés sur 20 routes de supervision, (11) élévation par API (champs de rôle, en-têtes, cookie inventé, Origin étranger) et par SQL direct (déclencheurs), (12) non-régression : toute la suite existante. S'y ajoutent : activations concurrentes, limitation, journal sans secret, migration d'une base remplie (données identiques, connexions existantes, retour arrière, réapplication).

## 6. Limites restantes

- D1 est **simulé** (node:sqlite) ; la migration, le lot atomique et les déclencheurs n'ont pas été exécutés sur un **vrai D1** : à faire en préproduction (`wrangler d1 migrations apply … --remote` sur une copie, puis rejouer les parcours).
- La saisie masquée du mot de passe du script d'initialisation (mode interactif, terminal réel) n'a pas pu être testée ici ; le mode non interactif (`MDP=…`) l'est.
- Pas de transfert du rôle de principal (les déclencheurs l'interdisent ; procédure manuelle à définir si besoin), ni de suppression d'un compte invité jamais activé (il peut être révoqué ; son identifiant reste réservé).
- Les liens d'invitation sont transmis par le superviseur lui-même : qui intercepte le lien avant le titulaire peut activer le compte (risque inhérent à ce mode, limité par l'usage unique, l'expiration et la révocation). Prévenir le titulaire de vérifier son nom sur la page d'activation.
- Pas de réinitialisation de mot de passe oublié (hors périmètre) : un compte activé dont le mot de passe est perdu n'a pas de procédure autonome.
- Pas de test sur appareils réels ; Chromium (390 px) seulement.

## 7. Avant le déploiement

1. Sauvegarde D1 (docs/08). 2. Vérifier quel superviseur deviendra principal : `SELECT id, identifiant FROM utilisateurs WHERE role_id = (SELECT id FROM roles WHERE code='superviseur') ORDER BY id;` (le plus petit id actif ; sinon corriger après migration par `UPDATE` unique en suspendant temporairement le déclencheur, avec l'aide d'un technicien). 3. Appliquer 0006 sur une copie, puis en production. 4. `GET /api/superviseur/diagnostic` doit afficher le schéma complet. 5. Sur une **nouvelle** base : exécuter le script d'initialisation, supprimer le fichier SQL produit. 6. Parcours réel : inviter un technicien et un superviseur depuis un autre téléphone, activer, se connecter.
