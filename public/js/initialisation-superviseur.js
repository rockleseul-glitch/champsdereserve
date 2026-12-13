import { api } from '/js/api.js';
import { appliquer, choisir, selecteurHtml, suivreSysteme } from '/js/theme.js';
const $ = (s) => document.querySelector(s);
$('#outils').innerHTML = selecteurHtml(); appliquer(); suivreSysteme();
$('#theme-sel').addEventListener('change', (e) => choisir(e.target.value));
const message = (el, t, ok = false) => { el.className = 'message ' + (t ? (ok ? 'ok' : 'erreur') : ''); el.textContent = t; };
(async () => {
  try {
    const d = await api('/api/auth/initialisation-superviseur');
    if (!d.configure) return message($('#etat'), 'Initialisation indisponible : le code secret n’a pas encore été configuré par l’administrateur technique.');
    if (!d.disponible) return message($('#etat'), 'L’administration a déjà été initialisée. Cette page est désormais verrouillée.', true);
    $('#etat').hidden = true; $('#f').hidden = false; $('#n').focus();
  } catch (e) { message($('#etat'), e.message || 'Impossible de vérifier la disponibilité.'); }
})();
$('#f').addEventListener('submit', async (e) => {
  e.preventDefault(); message($('#msg'), '');
  if ($('#m').value.length < 10) return message($('#msg'), 'Le mot de passe doit contenir au moins 10 caractères.');
  if ($('#m').value !== $('#m2').value) return message($('#msg'), 'Les deux mots de passe ne sont pas identiques.');
  $('#b').disabled = true;
  try {
    await api('/api/auth/initialisation-superviseur', { methode: 'POST', corps: {
      nom: $('#n').value.trim(), identifiant: $('#i').value.trim(), email: $('#e').value.trim(), telephone: $('#t').value.trim(),
      motDePasse: $('#m').value, cleInitialisation: $('#k').value
    } });
    $('#m').value = ''; $('#m2').value = ''; $('#k').value = '';
    message($('#msg'), 'Le compte superviseur principal est créé. Ouverture de votre espace…', true);
    location.href = '/#superviseur';
  } catch (er) { message($('#msg'), er.message || 'La création a échoué.'); }
  $('#b').disabled = false;
});
