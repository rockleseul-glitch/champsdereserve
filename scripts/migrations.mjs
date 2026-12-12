// Vérification des migrations D1 SANS rien modifier, et SQL de « rattrapage » du suivi si la base a été initialisée à la main.
// Le script ne se connecte à rien : il analyse le résultat de deux requêtes en lecture seule que VOUS exécutez avec wrangler.
//   1) node scripts/migrations.mjs requetes            → affiche les deux commandes à lancer
//   2) node scripts/migrations.mjs analyser objets.json [migrations.json]
// Verdicts : VIDE (tout appliquer), A_JOUR, A_APPLIQUER (suite normale), A_RATTRAPER (objets présents mais non enregistrés :
// on enregistre sans rien rejouer), INCOHERENTE (on s'arrête : aucune action automatique, voir docs/06).
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const DOSSIER = new URL('../migrations/', import.meta.url);
export const fichiers = () => readdirSync(DOSSIER).filter((f) => f.endsWith('.sql')).sort();

// Empreintes : ce que chaque migration laisse dans la base (objets, colonnes ajoutées, déclencheurs).
const EMPREINTES = {
  '0001_fondation.sql': [['table', 'roles'], ['table', 'utilisateurs'], ['table', 'annonces'], ['table', 'reservations'], ['table', 'reservation_contacts'], ['view', 'v_reservations_anonymes']],
  '0002_moteur_reservation.sql': [['table', 'corrections'], ['index', 'ux_hist_jeton'], ['index', 'ux_hist_transition'], ['colonne', 'reservations', 'prete']],
  '0003_consolidation.sql': [['trigger', 'trg_lot_stock_ins'], ['trigger', 'trg_lot_stock_upd'], ['colonne', 'annonces', 'espece'], ['colonne', 'annonces', 'qte_reelle']],
  '0004_phase6.sql': [['table', 'annonce_photos'], ['table', 'r2_a_purger'], ['table', 'limites'], ['index', 'ux_photo_principale'], ['index', 'ux_notif_unique'], ['colonne', 'notifications', 'cle_unique']],
  '0005_phase61.sql': [['table', 'commerce_historique'], ['colonne', 'produits', 'actif'], ['colonne', 'annonces', 'info_tarifaire'], ['colonne', 'reservations', 'prix_unitaire'], ['colonne', 'utilisateurs', 'theme']],
  '0006_comptes_invitations.sql': [['table', 'invitations'], ['index', 'ux_invitation_ouverte'], ['index', 'ux_superviseur_principal'], ['trigger', 'trg_role_immuable'], ['trigger', 'trg_principal_protege'], ['trigger', 'trg_attente_upd'], ['colonne', 'utilisateurs', 'principal'], ['colonne', 'utilisateurs', 'en_attente'], ['colonne', 'utilisateurs', 'delegue_superviseurs']],
  '0007_securite_comptes.sql': [['table', 'reinitialisations'], ['table', 'transferts_principal'], ['index', 'ux_reinit_ouverte'], ['index', 'ux_transfert_en_cours'], ['trigger', 'trg_transfert_coherent']],
  '0008_geolocalisation.sql': [['table', 'sites_geographiques'], ['index', 'idx_sites_categorie']],
  '0009_fournisseurs_courriels_avis.sql': [['table', 'fournisseurs'], ['table', 'courriels'], ['table', 'avis_plateforme'], ['table', 'avis_reservation'], ['index', 'idx_courriels_file'], ['trigger', 'trg_avis_resa_ins'], ['trigger', 'trg_site_categorie'], ['colonne', 'reservation_contacts', 'email']],
};
export const REQUETE_OBJETS = "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'";
export const REQUETE_SUIVI = 'SELECT name FROM d1_migrations ORDER BY id';

const lignes = (j) => { // accepte la sortie de « wrangler d1 execute --json » ([{results:[…]}]) ou une liste de lignes
  if (j == null) return null;
  if (Array.isArray(j) && j.length && j[0] && 'results' in j[0]) return j.flatMap((x) => x.results || []);
  if (Array.isArray(j)) return j;
  if (j.results) return j.results;
  return null;
};
const present = (objets, e) => {
  if (e[0] === 'colonne') { const t = objets.find((o) => o.type === 'table' && o.name === e[1]); return !!t && new RegExp('\\b' + e[2] + '\\b').test(t.sql || ''); }
  return objets.some((o) => o.type === e[0] && o.name === e[1]);
};

// objets : lignes de REQUETE_OBJETS ; enregistrees : noms de d1_migrations (null si la table n'existe pas).
export function analyser(objets, enregistrees) {
  const liste = fichiers(), inconnues = liste.filter((f) => !EMPREINTES[f]);
  const reg = enregistrees === null ? null : [...enregistrees];
  const etat = liste.map((f) => {
    const e = EMPREINTES[f]; if (!e) return { f, presence: 'inconnue' };
    const ok = e.filter((x) => present(objets, x)).length;
    return { f, presence: ok === e.length ? 'complete' : ok === 0 ? 'absente' : 'partielle', manquants: e.filter((x) => !present(objets, x)).map((x) => x.slice(1).join('.')) };
  });
  const out = { etat, enregistrees: reg, verdict: '', actions: [], sql: [], erreurs: [] };
  const complete = etat.filter((x) => x.presence === 'complete').map((x) => x.f);
  const partielles = etat.filter((x) => x.presence === 'partielle');
  if (inconnues.length) out.erreurs.push(`Migrations sans empreinte connue dans ce script : ${inconnues.join(', ')} (mettez le script à jour avant de continuer).`);
  if (partielles.length) out.erreurs.push(...partielles.map((p) => `${p.f} est PARTIELLEMENT appliquée (manque : ${p.manquants.join(', ')}). Ne rien rejouer : restaurer (docs/08) ou corriger à la main.`));
  // Les migrations appliquées doivent former un préfixe : 0003 sans 0002 est incohérent.
  const rang = etat.map((x) => x.presence === 'complete');
  const premierAbsent = rang.indexOf(false);
  if (premierAbsent !== -1 && rang.slice(premierAbsent).some(Boolean)) out.erreurs.push('Les migrations présentes ne forment pas une suite continue : base incohérente.');
  if (reg) {
    const inconnu = reg.filter((r) => !liste.includes(r)); if (inconnu.length) out.erreurs.push(`Le suivi contient des migrations inconnues du projet : ${inconnu.join(', ')}.`);
    const fantomes = reg.filter((r) => liste.includes(r) && !complete.includes(r)); if (fantomes.length) out.erreurs.push(`Suivi incohérent : ${fantomes.join(', ')} enregistrée(s) mais objets absents ou incomplets.`);
  }
  if (out.erreurs.length) { out.verdict = 'INCOHERENTE'; out.actions.push('S\'ARRÊTER. Ne lancez ni « migrations apply » ni aucun SQL. Notez le résultat, faites un export (docs/08) et décidez avec le développeur.'); return out; }
  const aAppliquer = etat.filter((x) => x.presence === 'absente').map((x) => x.f);
  const nonEnregistrees = complete.filter((f) => !reg || !reg.includes(f));
  if (!complete.length && !(reg && reg.length)) { out.verdict = 'VIDE'; out.actions.push('Base vide : « npx wrangler d1 migrations apply champ-de-reserve-db --remote » applique tout, dans l\'ordre.'); return out; }
  if (nonEnregistrees.length) {
    out.verdict = 'A_RATTRAPER';
    out.actions.push(`Les objets de ${nonEnregistrees.join(', ')} existent mais ne sont pas enregistrés dans le suivi (base initialisée à la main, ou suivi incomplet). NE PAS lancer « migrations apply » avant : il rejouerait ces fichiers (les CREATE TABLE échoueraient).`);
    out.actions.push('Sauvegardez (docs/08), puis exécutez le SQL ci-dessous : il enregistre ces migrations SANS les rejouer et sans toucher aux données.');
    out.sql = ['CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP);', ...nonEnregistrees.map((f) => `INSERT OR IGNORE INTO d1_migrations(name) VALUES ('${f}');`)];
    if (aAppliquer.length) out.actions.push(`Ensuite « migrations apply » n'appliquera que : ${aAppliquer.join(', ')}.`);
    return out;
  }
  out.verdict = aAppliquer.length ? 'A_APPLIQUER' : 'A_JOUR';
  out.actions.push(aAppliquer.length ? `Suivi cohérent. « migrations apply » appliquera seulement : ${aAppliquer.join(', ')}.` : 'Suivi et schéma cohérents : rien à appliquer.');
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'requetes') {
    console.log('Exécutez ces deux commandes (lecture seule) et gardez les résultats :\n');
    console.log(`npx wrangler d1 execute champ-de-reserve-db --remote --json --command "${REQUETE_OBJETS}" > objets.json`);
    console.log(`npx wrangler d1 execute champ-de-reserve-db --remote --json --command "${REQUETE_SUIVI}" > migrations.json   # peut échouer « no such table: d1_migrations » : c'est une information (base initialisée à la main) ; ne pas créer migrations.json alors`);
    console.log('\nPuis : node scripts/migrations.mjs analyser objets.json [migrations.json]');
  } else if (cmd === 'analyser' && a) {
    const objets = lignes(JSON.parse(readFileSync(a, 'utf8')));
    let reg = null; if (b) reg = lignes(JSON.parse(readFileSync(b, 'utf8'))).map((x) => x.name);
    const r = analyser(objets || [], reg);
    console.log('Migrations du projet :'); for (const x of r.etat) console.log(`  ${x.f.padEnd(30)} schéma : ${x.presence}${x.manquants?.length ? ' (manque ' + x.manquants.join(', ') + ')' : ''} · suivi : ${r.enregistrees === null ? 'table d1_migrations absente' : r.enregistrees.includes(x.f) ? 'enregistrée' : 'non enregistrée'}`);
    console.log(`\nVERDICT : ${r.verdict}`); for (const e of r.erreurs) console.log('  ✖', e); for (const x of r.actions) console.log('  →', x);
    if (r.sql.length) { console.log('\nSQL de rattrapage (à exécuter UNE fois) :'); for (const l of r.sql) console.log(l); console.log('\nnpx wrangler d1 execute champ-de-reserve-db --remote --command "<le SQL ci-dessus, sur une ligne>"'); }
    process.exit(r.verdict === 'INCOHERENTE' ? 2 : r.verdict === 'A_JOUR' || r.verdict === 'A_APPLIQUER' || r.verdict === 'VIDE' ? 0 : 1);
  } else { console.error('Usage : node scripts/migrations.mjs requetes | analyser objets.json [migrations.json]'); process.exit(64); }
}
