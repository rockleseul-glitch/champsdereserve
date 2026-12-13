import { api } from '/js/api.js';
import { etat } from '/js/etat.js';
import { appliquer, choisir, accorderAvecCompte, selecteurHtml, suivreSysteme } from '/js/theme.js';
const $ = (s) => document.querySelector(s);
$('#outils').innerHTML = selecteurHtml(); appliquer(); suivreSysteme();
$('#theme-sel').addEventListener('change', (e) => choisir(e.target.value));
// Le lien de première initialisation n'apparaît que tant qu'aucun superviseur n'existe et que le secret serveur est configuré.
api('/api/auth/initialisation-superviseur').then((d) => {
  if (d.disponible) $('#l-init').hidden = false;
  if (!d.adminInitialisee) { $('#p-inscription').hidden = true; $('#inscription-fermee').hidden = false; }
}).catch(() => {});
const ESPACE = { partenaire: '/#partenaire', technicien: '/#technicien', superviseur: '/#superviseur', fournisseur: '/#fournisseur' };
function vue() { const ins = location.hash === '#inscription', ou = location.hash === '#oubli'; $('#c-connexion').hidden = ins || ou; $('#c-inscription').hidden = !ins; $('#c-oubli').hidden = !ou; }
addEventListener('hashchange', vue); vue();
const montrer = (el, texte, ok = false) => { el.className = 'message ' + (texte ? (ok ? 'ok' : 'erreur') : ''); el.textContent = texte; };
async function connecter(identifiant, motDePasse, msg) {
  await api('/api/auth/connexion', { methode: 'POST', corps: { identifiant, motDePasse } });
  const u = await api('/api/moi'); etat.user = u; await accorderAvecCompte(u); // le thème du compte est repris avant la redirection
  montrer(msg, 'Connecté : ' + u.nom + '. Redirection…', true);
  location.href = ESPACE[u.role] || '/';
}
$('#f').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#b').disabled = true; montrer($('#msg'), '');
  try { await connecter($('#i').value.trim(), $('#m').value, $('#msg')); } catch (er) { montrer($('#msg'), er.message); }
  $('#b').disabled = false;
});
$('#g').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#gb').disabled = true; montrer($('#gmsg'), '');
  const id = $('#gi').value.trim(), mdp = $('#gm').value;
  try {
    await api('/api/auth/inscription', { methode: 'POST', corps: { nom: $('#gn').value.trim(), identifiant: id, motDePasse: mdp, structure: $('#gs').value.trim(), promoteur: $('#gp').value.trim(), email: $('#ge').value.trim(), telephone: $('#gt').value.trim(), localite: $('#gl').value.trim() } });
    await connecter(id, mdp, $('#gmsg'));
  } catch (er) { montrer($('#gmsg'), er.message); }
  $('#gb').disabled = false;
});
$('#h').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#hb').disabled = true; montrer($('#hmsg'), '');
  try { const r = await api('/api/auth/mot-de-passe-oublie', { methode: 'POST', corps: { identifiant: $('#hi').value.trim() } }); montrer($('#hmsg'), r.message, true); }
  catch (er) { montrer($('#hmsg'), er.message); }
  $('#hb').disabled = false;
});
