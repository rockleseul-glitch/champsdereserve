// Appliqué AVANT l'affichage (script synchrone dans <head>) pour éviter un flash de thème. Aucun style ni script en ligne : compatible avec la CSP.
(function () {
  try {
    var t = localStorage.getItem('cdr-theme'), r = document.documentElement;
    if (t === 'clair' || t === 'sombre') r.setAttribute('data-theme', t);
    var sombre = t === 'sombre' || (t !== 'clair' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', sombre ? '#0f1a13' : '#147A37');
  } catch (e) { /* stockage indisponible : thème automatique */ }
})();
