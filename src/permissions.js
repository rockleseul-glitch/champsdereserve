// Contrôle d'accès côté serveur. Chaque route protégée commence par exiger(...).
export function peut(utilisateur, permission) {
  return !!utilisateur && utilisateur.permissions.includes(permission);
}
// Renvoie null si l'accès est autorisé, sinon la réponse d'erreur à retourner.
export function exiger(utilisateur, permission, json) {
  if (!utilisateur) return json({ erreur: 'Connexion requise.' }, 401);
  if (!peut(utilisateur, permission)) return json({ erreur: 'Accès non autorisé.' }, 403);
  return null;
}
