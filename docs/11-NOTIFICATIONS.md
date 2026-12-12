# Notifications — état, étude des canaux, prérequis

## Opérationnel aujourd'hui (aucun service externe)
Chaque événement est enregistré **une seule fois** et lisible dans l'application.
| Événement | Destinataires |
|---|---|
| Nouvelle réservation | superviseur |
| Confirmation, rejet, annulation, produit disponible, livraison, quantité modifiée | client (trace) et **partenaire** concerné (sa boîte, s'il a réservé avec son compte) |
| Annulation par le partenaire lui-même | + superviseur |
| Proposition d'annonce, écart de prévision | superviseur |
Le client **sans compte** n'a pas de boîte : il voit son état dans « Suivi ». Les notifications ne contiennent jamais de coordonnées. Une notification qui échoue à s'enregistrer ne fait jamais échouer une réservation.

## File d'envoi externe (prête, inactive)
Statuts `a_envoyer → en_cours → envoye` ou `echec` (5 tentatives max), `derniere_erreur`, `traite_le`, réservation de la ligne avant envoi (pas de double envoi si deux exécutions se chevauchent), reprise des lignes bloquées après 15 min, exécution par la tâche planifiée. L'activation (`notif_canal_externe`) est **refusée** tant qu'aucun fournisseur n'est branché dans `src/notifications.js` (`fournisseurs`). Testée avec un faux fournisseur : succès, échec, 5 échecs, absence de doublon.

## Canaux possibles (étude, sans engagement)
| Canal | Atouts | Prérequis | Points d'attention |
|---|---|---|---|
| **SMS** | Joint tout téléphone, aucune application | Compte chez un fournisseur couvrant **votre pays et vos opérateurs** ; expéditeur/numéro ; solde prépayé | Coût par message ; règles d'identifiant d'expéditeur selon le pays ; à comparer avant choix (aucun tarif vérifié ici) |
| **WhatsApp** | Très utilisé localement | Compte Meta Business, numéro dédié, **modèles de messages approuvés** pour écrire en premier ; accès via l'API officielle ou un revendeur | Délai d'approbation ; le numéro de la ferme ne doit pas servir à la fois à l'API et à l'application WhatsApp personnelle |
| **E-mail** | Gratuit ou presque | Domaine, SPF/DKIM/DMARC, service d'envoi | Peu de clients ruraux le consultent ; il faudrait collecter l'adresse (champ absent) |

**Informations dont j'ai besoin avant d'activer quoi que ce soit** : le canal souhaité ; le fournisseur choisi et son compte (identifiants à placer en **secrets** Wrangler, jamais dans le code ni dans le chat) ; le numéro ou le nom d'expéditeur ; le budget mensuel acceptable ; les textes à valider ; pour le superviseur, le numéro/l'e-mail à notifier (non stocké aujourd'hui). Je n'écrirai l'adaptateur du fournisseur qu'une fois ces éléments connus, pour pouvoir le tester réellement.


## Phase 6.1 : ce qui est réellement opérationnel
Seules les **notifications internes** existent (notifications du superviseur et de l’espace partenaire). **Aucun SMS, WhatsApp ou e-mail n'est envoyé** : aucun fournisseur n'est configuré, l'activation d'un canal externe est refusée (409) et l'écran Réglages l'indique. Les clients sans compte suivent leur demande avec leur référence et leur code. Pour ajouter un canal externe il faudra : choisir un fournisseur, créer son compte, définir les secrets correspondants (noms et valeurs fournis par ce fournisseur, jamais écrits dans le code), brancher le module de `src/notifications.js` prévu pour cela et l'essayer en préproduction. Rien de cela n'est préparé avec un fournisseur précis : c'est une décision du propriétaire.

## Mise à jour (migration 0009) : e-mails
Les **e-mails** ont désormais leur propre service (boîte d'envoi `courriels`, Resend, modèles, reprises, aucun doublon) : voir `18-EMAILS.md`. L'adresse e-mail est collectée (formulaire de réservation, inscription, profil). Ils restent **inactifs tant que la configuration n'est pas faite**. Le canal « email » de la file externe ci-dessus n'est plus configurable (réservé à sms et whatsapp). Aucun WhatsApp n'a été développé.
