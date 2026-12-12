// Éléments communs aux formulaires d'avis (application et page publique avis.html). Aucun style ni gestionnaire en ligne.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Notation de 1 à 5 étoiles : boutons radio (clavier, lecteurs d'écran), étoiles remplies par CSS.
// Le DOM est écrit de 5 à 1 et affiché dans l'ordre inverse : « input:checked ~ label » colore ainsi toutes les étoiles jusqu'à la note choisie.
export const etoiles = (nom, libelle, requis = false) => `<fieldset class="etoiles"><legend>${esc(libelle)}${requis ? ' <span class="mu">(obligatoire)</span>' : ' <span class="mu">(facultatif)</span>'}</legend>
<div class="et-ligne">${[5, 4, 3, 2, 1].map((n) => `<input type="radio" name="${esc(nom)}" id="${esc(nom)}-${n}" value="${n}"><label for="${esc(nom)}-${n}"><span class="sr">${n} sur 5</span></label>`).join('')}</div></fieldset>`;

export const blocProbleme = () => `<label class="choix-l"><input type="checkbox" id="av_probleme" data-in="av-probleme"> Je souhaite signaler un problème</label>
<div id="av_probleme_zone" hidden><label for="av_probleme_desc">Décrivez le problème (5 caractères minimum)</label><textarea id="av_probleme_desc" rows="3" maxlength="1000"></textarea></div>`;
export const basculerProbleme = (el) => { const z = document.getElementById('av_probleme_zone'); if (z) z.hidden = !el.checked; };

export const champsPlateforme = () => `${etoiles('av_note', 'Votre appréciation de la plateforme', true)}<label for="av_commentaire">Commentaire</label><textarea id="av_commentaire" rows="3" maxlength="1000" placeholder="Ce qui vous plaît, ce qu'on peut améliorer…"></textarea>${blocProbleme()}`;
export const champsReservation = () => `${etoiles('av_generale', 'Satisfaction générale', true)}${etoiles('av_qualite', 'Qualité des produits')}${etoiles('av_conformite', 'Conformité avec ce qui avait été réservé')}${etoiles('av_quantites', 'Quantités reçues')}${etoiles('av_delais', 'Respect des délais')}
<label for="av_commentaire">Commentaire (facultatif)</label><textarea id="av_commentaire" rows="3" maxlength="1000"></textarea>${blocProbleme()}`;

const note = (nom) => { const e = document.querySelector(`input[name="${nom}"]:checked`); return e ? Number(e.value) : null; };
const texte = (id) => { const e = document.getElementById(id); return e ? e.value.trim() : ''; };
function probleme() {
  const p = !!(document.getElementById('av_probleme') || {}).checked, d = texte('av_probleme_desc');
  if (p && d.length < 5) throw new Error('Décrivez le problème en quelques mots (5 caractères minimum).');
  return { probleme: p, probleme_description: p ? d : undefined };
}
export function lirePlateforme() {
  const n = note('av_note'); if (!n) throw new Error('Choisissez une note de 1 à 5 étoiles.');
  return { note: n, commentaire: texte('av_commentaire') || undefined, ...probleme() };
}
export function lireReservation() {
  const g = note('av_generale'); if (!g) throw new Error('Choisissez une note de 1 à 5 étoiles pour la satisfaction générale.');
  return { note_generale: g, note_qualite: note('av_qualite') ?? undefined, note_conformite: note('av_conformite') ?? undefined, note_quantites: note('av_quantites') ?? undefined, note_delais: note('av_delais') ?? undefined, commentaire: texte('av_commentaire') || undefined, ...probleme() };
}
export const moyenneTexte = (m) => (m === null || m === undefined ? '—' : `${Number(m).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 2 })} / 5`);
export const etoilesTexte = (n) => '★'.repeat(Number(n) || 0) + '☆'.repeat(5 - (Number(n) || 0));
