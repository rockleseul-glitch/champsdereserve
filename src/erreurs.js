// Erreur métier : message destiné à l'utilisateur + code HTTP. Module séparé pour éviter les imports circulaires.
export class ErreurMetier extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }
