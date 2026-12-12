// Page publique d'avis sur une commande LIVRÉE. Deux preuves possibles, vérifiées par le serveur :
//  - compte connecté propriétaire de la commande ;
//  - client sans compte : référence + code de suivi (mêmes limites de tentatives que la page Suivi).
// Le lien reçu par e-mail ne contient que la référence (jamais le code de suivi).
import { api } from '/js/api.js';
import { appliquer, choisir, selecteurHtml, suivreSysteme } from '/js/theme.js';
import { champsReservation, lireReservation, basculerProbleme } from '/js/avis-form.js';
const $ = (s) => document.querySelector(s);
$('#outils').innerHTML = selecteurHtml(); appliquer(); suivreSysteme();
$('#theme-sel').addEventListener('change', (e) => choisir(e.target.value));
document.addEventListener('input', (e) => { if (e.target.dataset && e.target.dataset.in === 'av-probleme') basculerProbleme(e.target); });
const REF = /^R-[A-Z0-9]{6}$/;
const m = /^#r=(R-[A-Z0-9]{6})$/.exec(location.hash), refUrl = m ? m[1] : '';
if (location.hash) history.replaceState(null, '', location.pathname);
const montrer = (id) => { for (const c of ['c-verif', 'c-code', 'c-avis', 'c-fin']) $('#' + c).hidden = c !== id; };
const message = (sel, t) => { const e = $(sel); e.className = 'message ' + (t ? 'erreur' : ''); e.textContent = t; };
let mode = null, ref = '', code = '';

function afficherFormulaire(r) {
  const produit = `${r.titre} · ${Number(r.quantite).toLocaleString('fr-FR')} ${r.unite === 'kg' ? 'kg' : Number(r.quantite) > 1 ? 'unités' : 'unité'}`;
  $('#resume').textContent = `Commande ${r.reference} : ${produit}`;
  if (r.avis_donne) { $('#fin-msg').textContent = `Un avis a déjà été enregistré pour la commande ${r.reference}. Merci !`; return montrer('c-fin'); }
  if (!r.avis_possible) { message('#msg-code', 'Cette commande n\'est pas encore livrée : vous pourrez donner votre avis dès sa livraison.'); return montrer('c-code'); }
  $('#champs').innerHTML = champsReservation(); ref = r.reference; montrer('c-avis');
}
async function verifierCompte() {
  try { const u = await api('/api/moi'); if (u.role !== 'partenaire' || !refUrl) return false;
    const r = await api(`/api/partenaire/reservations/${refUrl}/avis`); mode = 'compte'; afficherFormulaire(r); return true;
  } catch { return false; } // pas connecté, pas propriétaire, ou commande introuvable : on passe à la preuve par code
}
(async () => {
  if (refUrl) $('#ref').value = refUrl;
  if (!(await verifierCompte())) { montrer('c-code'); (refUrl ? $('#code') : $('#ref')).focus(); }
})();

$('#f-code').addEventListener('submit', async (e) => {
  e.preventDefault(); message('#msg-code', '');
  const r = $('#ref').value.trim().toUpperCase(), k = $('#code').value.trim().toUpperCase();
  if (!REF.test(r)) return message('#msg-code', 'La référence ressemble à R-ABC123.');
  if (k.length < 4) return message('#msg-code', 'Indiquez le code de suivi remis avec la référence.');
  $('#b-code').disabled = true;
  try { const d = await api('/api/avis/reservation/verifier', { methode: 'POST', corps: { reference: r, code: k } }); mode = 'code'; code = k; afficherFormulaire(d); }
  catch (er) { message('#msg-code', er.message); }
  $('#b-code').disabled = false;
});
$('#f-avis').addEventListener('submit', async (e) => {
  e.preventDefault(); message('#msg-avis', '');
  let corps; try { corps = lireReservation(); } catch (er) { return message('#msg-avis', er.message); }
  $('#b-avis').disabled = true;
  try {
    if (mode === 'compte') await api(`/api/partenaire/reservations/${ref}/avis`, { methode: 'POST', corps });
    else await api('/api/avis/reservation', { methode: 'POST', corps: { ...corps, reference: ref, code } });
    $('#fin-msg').textContent = `Merci ! Votre avis sur la commande ${ref} a bien été enregistré.`; montrer('c-fin');
  } catch (er) { message('#msg-avis', er.message); if (er.status === 409) { $('#b-avis').disabled = true; return; } }
  $('#b-avis').disabled = false;
});
