// État partagé de l'interface (session, réglages publics) et registres d'actions.
export const etat = { user: null, config: { contact_telephone: null, conditions_retrait_defaut: null, seuil_presque_reserve_pct: 15, indicatif: '+225' }, rendre: () => {} };
export const actions = {};   // data-act="nom"  → (element, evenement) => void | Promise
export const formulaires = {}; // data-form="nom" → (formulaire, evenement) => void | Promise
export const saisies = {};     // data-in="nom"   → (element) => void (aperçu en direct, sans appel serveur)
