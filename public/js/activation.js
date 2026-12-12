// Page d'activation d'un compte invité. Le jeton est dans le fragment de l'adresse (#t=…) : il n'est jamais envoyé au serveur dans l'URL,
// ni dans l'en-tête Referer. On le retire de la barre d'adresse dès qu'il est lu ; il n'est envoyé que dans le corps des deux requêtes POST.
import { api } from '/js/api.js';
import { appliquer, choisir, selecteurHtml, suivreSysteme } from '/js/theme.js';
const $ = (s) => document.querySelector(s);
$('#outils').innerHTML = selecteurHtml(); appliquer(); suivreSysteme();
$('#theme-sel').addEventListener('change', (e) => choisir(e.target.value));
const ROLES = { technicien: 'technicien', superviseur: 'superviseur', fournisseur: 'fournisseur' };
const m = /^#t=([a-f0-9]{64})$/.exec(location.hash), jeton = m ? m[1] : null;
if (location.hash) history.replaceState(null, '', location.pathname);
const montrer = (id) => { for (const c of ['c-verif', 'c-invalide', 'c-activation', 'c-ok']) $('#' + c).hidden = c !== id; };
const message = (t, ok = false) => { const e = $('#msg'); e.className = 'message ' + (t ? (ok ? 'ok' : 'erreur') : ''); e.textContent = t; };
const invalide = (t) => { $('#invalide-msg').textContent = t; montrer('c-invalide'); };
(async () => {
  if (!jeton) return invalide("Ce lien est incomplet. Ouvrez-le tel qu'il vous a été envoyé, sans le modifier.");
  try {
    const d = await api('/api/invitations/verifier', { methode: 'POST', corps: { jeton } });
    $('#a-nom').textContent = d.nom; $('#a-id').textContent = d.identifiant; $('#a-role').textContent = ROLES[d.role] || d.role;
    montrer('c-activation'); $('#m1').focus();
  } catch (e) { invalide(e.message); }
})();
$('#f').addEventListener('submit', async (e) => {
  e.preventDefault(); message('');
  const a = $('#m1').value, b = $('#m2').value;
  if (a.length < 10) return message('Le mot de passe doit contenir au moins 10 caractères.');
  if (a !== b) return message('Les deux mots de passe ne sont pas identiques.');
  $('#b').disabled = true;
  try { await api('/api/invitations/activer', { methode: 'POST', corps: { jeton, motDePasse: a } }); $('#m1').value = ''; $('#m2').value = ''; montrer('c-ok'); }
  catch (er) { if (er.status === 410) invalide(er.message); else message(er.message); }
  $('#b').disabled = false;
});
