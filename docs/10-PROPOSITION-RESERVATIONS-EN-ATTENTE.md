# Réservations en attente et stock bloqué — proposition métier

**Problème.** À la création, la quantité demandée est bloquée immédiatement. Une demande non traitée garde donc le stock bloqué, et une seule demande (même anonyme) peut bloquer tout le stock restant. **Rien n'est changé dans le code : le comportement actuel est conservé tant que vous n'avez pas validé une règle.** Déjà disponible, sans effet sur le stock : le réglage « délai de traitement » qui signale sur le tableau de bord les demandes en retard.

| Option | Principe | Avantages | Conséquences / risques |
|---|---|---|---|
| **0. Statu quo** | Aucune limite ni expiration | Simple, aucune demande perdue | Stock bloqué par des demandes abandonnées ou abusives ; clients suivants refusés à tort |
| **1. Quantité maximale par demande** | Ex. plafond fixe (« 500 alevins ») ou pourcentage du reste (« 50 % ») | Un seul client ne peut plus tout bloquer | Les gros acheteurs doivent faire plusieurs demandes ou vous appeler ; il faut choisir le plafond par produit/unité |
| **2. Délai de traitement + rappel** | Engagement interne (ex. 48 h) ; alerte au superviseur au-delà | Aucun stock libéré sans votre accord | Dépend de la discipline de traitement |
| **3. Expiration automatique** | Après N heures sans décision, la demande passe en « annulée » et libère le stock, avec notification au client | Stock jamais bloqué indéfiniment | **Un client peut perdre sa place sans l'avoir su** (SMS/WhatsApp non actifs) ; litiges possibles ; N à fixer |
| **4. Combinaison recommandée à étudier** | 2 d'abord (observer), puis 1 si abus, puis 3 avec notification externe active et un délai long (ex. 72 h) | Progressif, réversible | — |

**Pour décider, j'ai besoin de** : le délai de traitement que Fleurichamps peut tenir, s'il existe de gros acheteurs légitimes (plafond), et si les clients seront joignables par SMS/WhatsApp avant expiration. **Mise en œuvre** (une fois la règle validée) : `delai_traitement_heures` existe déjà ; le plafond serait un réglage superviseur contrôlé dans `creerReservation` ; l'expiration serait une étape de la tâche planifiée utilisant les transitions existantes (annulation tracée « Expirée »), avec tests de concurrence.
