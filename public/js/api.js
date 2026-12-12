// Client API commun : un seul endroit pour les appels serveur et les messages d'erreur.
export async function api(chemin, { methode = 'GET', corps } = {}) {
  let r;
  try {
    r = await fetch(chemin, { method: methode, headers: corps ? { 'Content-Type': 'application/json' } : {}, body: corps ? JSON.stringify(corps) : undefined, credentials: 'same-origin' });
  } catch {
    const e = new Error('Connexion impossible. Vérifiez votre réseau et réessayez.'); e.reseau = true; throw e;
  }
  const data = await r.json().catch(() => null);
  if (data === null) { const e = new Error(r.ok ? 'Réponse invalide du serveur. Réessayez dans un instant.' : 'Une erreur est survenue. Réessayez dans un instant.'); e.status = r.status; throw e; }
  if (!r.ok) { const e = new Error(data.erreur || 'Une erreur est survenue.'); e.status = r.status; throw e; }
  return data;
}
// Envoi de fichiers (multipart) : le navigateur fixe lui-même le Content-Type et le Content-Length.
export async function televerser(chemin, formData, methode = 'POST') {
  let r;
  try { r = await fetch(chemin, { method: methode, body: formData, credentials: 'same-origin' }); }
  catch { const e = new Error('Connexion impossible. Vérifiez votre réseau et réessayez.'); e.reseau = true; throw e; }
  const data = await r.json().catch(() => null);
  if (data === null || !r.ok) { const e = new Error((data && data.erreur) || 'Envoi impossible. Réessayez dans un instant.'); e.status = r.status; throw e; }
  return data;
}
