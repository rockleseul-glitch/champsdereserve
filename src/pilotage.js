// Tableau de bord de pilotage : uniquement des comptages calculés sur les données réelles de la base (aucune valeur de démonstration).
export async function pilotage(db) {
  const g = (sql) => db.prepare(sql).all().then((r) => r.results);
  const roles = await g(`SELECT r.code, COALESCE(SUM(CASE WHEN u.actif = 1 AND u.en_attente = 0 THEN 1 ELSE 0 END),0) AS actifs,
      COALESCE(SUM(CASE WHEN u.en_attente = 1 THEN 1 ELSE 0 END),0) AS en_attente,
      COALESCE(SUM(CASE WHEN u.actif = 0 AND u.en_attente = 0 THEN 1 ELSE 0 END),0) AS desactives
    FROM roles r LEFT JOIN utilisateurs u ON u.role_id = r.id GROUP BY r.code`);
  const parRole = Object.fromEntries(roles.map((r) => [r.code, r]));
  const z = { actifs: 0, en_attente: 0, desactives: 0 };
  const cat = (c) => ({ ...z, ...(parRole[c] || {}) });
  const comptes = { clients: cat('partenaire'), fournisseurs: cat('fournisseur'), techniciens: cat('technicien'), superviseurs: cat('superviseur') };
  const tous = Object.values(comptes);
  const resa = Object.fromEntries((await g('SELECT statut, COUNT(*) AS n FROM reservations GROUP BY statut')).map((x) => [x.statut, x.n]));
  const offres = (await db.prepare("SELECT COUNT(*) AS n FROM annonces WHERE statut = 'publiee'").first()).n;
  const stocks = await g("SELECT unite, SUM(qte_annoncee - qte_bloquee - qte_confirmee) AS disponible FROM annonces WHERE statut = 'publiee' GROUP BY unite ORDER BY unite");
  const sites = Object.fromEntries((await g('SELECT categorie, COUNT(*) AS n FROM sites_geographiques GROUP BY categorie')).map((x) => [x.categorie, x.n]));
  // Localisation réelle : combien de comptes ACTIFS sont effectivement placés sur la carte (un site rattaché à un compte désactivé ne compte pas comme localisé).
  const loc = await g(`SELECT CASE r.code WHEN 'fournisseur' THEN 'fournisseur' ELSE 'client' END AS categorie, COUNT(*) AS actifs,
      COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM sites_geographiques s WHERE s.utilisateur_id = u.id) THEN 1 ELSE 0 END),0) AS localises
    FROM utilisateurs u JOIN roles r ON r.id = u.role_id WHERE r.code IN ('partenaire','fournisseur') AND u.actif = 1 AND u.en_attente = 0 GROUP BY categorie`);
  const localisation = Object.fromEntries(['client', 'fournisseur'].map((k) => { const x = loc.find((y) => y.categorie === k) || { actifs: 0, localises: 0 }; return [k, { actifs: x.actifs, localises: x.localises, sans_position: x.actifs - x.localises }]; }));
  const avisOuverts = (await db.prepare('SELECT (SELECT COUNT(*) FROM avis_plateforme WHERE probleme = 1 AND traite_le IS NULL) + (SELECT COUNT(*) FROM avis_reservation WHERE probleme = 1 AND traite_le IS NULL) AS n').first()).n;
  // Activité récente : libellé de l'action, date, acteur. Le détail du journal n'est volontairement pas renvoyé ici.
  const activite = await g('SELECT j.cree_le, j.action, u.nom AS acteur FROM journal j LEFT JOIN utilisateurs u ON u.id = j.acteur_id ORDER BY j.id DESC LIMIT 8');
  return {
    comptes, totalComptes: { actifs: tous.reduce((n, c) => n + c.actifs, 0), en_attente: tous.reduce((n, c) => n + c.en_attente, 0), desactives: tous.reduce((n, c) => n + c.desactives, 0) },
    reservations: { total: Object.values(resa).reduce((n, x) => n + x, 0), par_statut: resa }, offresPubliees: offres, stocksParUnite: stocks,
    sites: { client: sites.client || 0, fournisseur: sites.fournisseur || 0 }, localisation, problemesAvisOuverts: avisOuverts, activite,
  };
}
