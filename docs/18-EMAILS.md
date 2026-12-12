# Notifications par e-mail (migration 0009)

**État honnête : l'intégration est complète et testée avec un service d'envoi SIMULÉ. Aucun e-mail réel n'a pu être envoyé pendant la mission** (pas de clé, pas de domaine d'envoi, pas d'accès réseau). Tant que les trois éléments ci-dessous ne sont pas renseignés, **aucun e-mail ne part** et l'application le dit (Réglages › E-mails, `GET /api/superviseur/diagnostic`).

## Ce qu'il reste à renseigner (rien n'est inventé dans le code)
| Élément | Où | Rôle |
|---|---|---|
| `RESEND_API_KEY` | **secret** : `npx wrangler secret put RESEND_API_KEY` (et `--env preproduction`) | clé du service Resend. Jamais dans le code, `wrangler.toml` ou un message. |
| `EMAIL_EXPEDITEUR` | variable `[vars]` (voir `wrangler.toml`, lignes commentées) | « Champ de Réserve <notifications@votre-domaine> » : adresse d'un **domaine vérifié** chez Resend (enregistrements DNS SPF/DKIM demandés par Resend). |
| `APP_URL` | variable `[vars]` | adresse publique https du site, sans « / » final. Sert à construire les liens des e-mails (jamais déduite de l'en-tête de la requête). |
| `EMAIL_REPONDRE_A` | variable, facultative | adresse de réponse. |

Contrôle : `npm run verifier-config` signale ce qui manque ; l'application l'affiche aussi. **« Configuré » ne prouve pas que l'envoi fonctionne** (domaine non vérifié, clé révoquée…) : faire l'essai réel ci-dessous.

## Essai réel en préproduction (à faire avant toute mise en production)
1. Renseigner les 3 éléments (préproduction), déployer. 2. Créer un compte client de test avec votre adresse, faire une réservation avec cette adresse : vous devez recevoir « Demande R-… enregistrée ». 3. Confirmer, rendre disponible, livrer : un e-mail par étape, puis « Donnez votre avis ». 4. Inviter un fournisseur avec votre adresse : le lien doit arriver par e-mail. 5. Réglages › E-mails : compteurs « envoyés », aucun « en échec ». 6. En cas d'échec : le message (sans clé) est dans « Derniers e-mails » ; une erreur 403 = domaine non vérifié ou expéditeur différent du domaine.

## Événements
| Événement | Destinataire | Quand |
|---|---|---|
| Demande enregistrée | client (adresse du formulaire, sinon celle du profil) | création de la réservation (ne contient jamais le code de suivi) |
| Réservation confirmée / demande non retenue / annulée / produit disponible / commande livrée / quantité modifiée | client | changement de statut correspondant |
| Invitation à donner un avis | client | à la **livraison** (commande terminée), une seule fois par réservation |
| Nouvelle demande, proposition d'annonce, écart de prévision, demande de réinitialisation, problème signalé dans un avis, annulation par le client | superviseurs **actifs ayant une adresse** | à l'événement |
| Statut de superviseur principal reçu / cédé | le superviseur concerné | transfert |
| Invitation (technicien, superviseur, **fournisseur**) | la personne invitée | création ou renouvellement de l'invitation (**envoi direct**) |
| Mot de passe oublié | titulaire | demande (**envoi direct**) |

Les e-mails destinés aux superviseurs ne contiennent aucune coordonnée de client. Les clients qui n'ont pas laissé d'adresse (et toutes les réservations antérieures à la migration 0009) ne reçoivent pas d'e-mail : les notifications dans l'application et la page Suivi restent leur canal.

## Fonctionnement et garanties
- **Boîte d'envoi** (table `courriels`) : une ligne par e-mail, clé **UNIQUE** par événement et destinataire → jamais deux fois le même e-mail, même si l'action est répétée.
- **Envoi** : après une écriture réussie (en dehors de la réponse, `ctx.waitUntil`) et par la tâche planifiée toutes les 15 minutes.
- **Réservation de la ligne avant envoi** (mise à jour conditionnelle) : deux traitements simultanés n'envoient pas deux fois. Une ligne « en cours » depuis plus de 15 minutes (exécution interrompue) est reprise avec la **même clé d'idempotence** (`Idempotency-Key`, valable 24 h chez Resend) : pas de doublon chez le prestataire.
- **Erreurs temporaires** (réseau, 429 cadence/quota, 5xx, 409) : nouvelle tentative après 5 min, 30 min, 2 h, 6 h ; 5 tentatives au plus. Une erreur 429 interrompt le lot. **Erreurs définitives** (400, 401, 403, 422 : clé, domaine, adresse ou champ invalide) : « échec », jamais rejouées. Le message d'erreur enregistré ne contient jamais la clé.
- **Non configuré** : les lignes passent en « non_configure » et ne sont **jamais** envoyées plus tard (pas de messages périmés le jour de l'activation).
- **Messages à lien personnel** (invitation, mot de passe oublié) : le lien n'est **jamais écrit en base** (ni dans la boîte d'envoi, ni dans le journal). Envoi direct, sans nouvelle tentative automatique ; en cas d'échec le lien reste affiché au superviseur (qui le transmet) ou le jeton est invalidé (mot de passe oublié). L'interface affiche « envoyé » **uniquement** si le prestataire a accepté le message.
- **Contenu** : HTML (tableaux, styles en ligne, couleurs de l'identité vert/or) + texte brut ; toute donnée saisie est échappée ; sujets sur une seule ligne ; adresses avec saut de ligne refusées. Lien d'avis = `/avis.html#r=RÉFÉRENCE` (jamais le code de suivi).
- **Traçabilité** : Réglages › E-mails (état, compteurs, 50 derniers, adresses masquées). Purge des lignes de plus de 180 jours.

## Limites connues
Aucune vérification de délivrabilité (spam, SPF/DKIM) ni de la mise en forme dans les messageries réelles. Pas de gestion des retours (rebonds, désabonnements) : à ajouter si le volume le justifie. Pas de WhatsApp (hors périmètre demandé). Les SMS gardent leur état d'avant (non configurés).
