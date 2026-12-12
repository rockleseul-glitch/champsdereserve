// Simulateur minimal de D1 au-dessus de node:sqlite, pour tester sans Cloudflare.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
// options : fichier (base sur disque, partageable entre plusieurs connexions/threads), migrer (false = base déjà migrée),
// immediat (BEGIN IMMEDIATE : verrou d'écriture pris dès le début du lot, comme la sérialisation des écritures de D1).
export function creerD1({ fichier = ':memory:', migrer = true, immediat = false, jusqua = Infinity } = {}) {
  const db = new DatabaseSync(fichier);
  db.exec('PRAGMA foreign_keys = ON');
  if (fichier !== ':memory:') { db.exec('PRAGMA busy_timeout = 20000'); if (migrer) db.exec('PRAGMA journal_mode = WAL'); }
  if (migrer) for (const f of readdirSync(new URL('../migrations/', import.meta.url)).sort().slice(0, jusqua)) db.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8'));
  const nettoyer = (a) => a.map((x) => (x === undefined ? null : x));
  // Paramètres numérotés (?1, ?2…) : D1 les accepte, mais la liaison par position de node:sqlite varie selon les versions de Node
  // (audit : « column index out of range »). Le simulateur les ramène donc à des « ? » anonymes en dépliant les valeurs dans l'ordre
  // d'apparition : même résultat pour tous les moteurs, sans toucher aux requêtes qui n'en utilisent pas.
  const aplatir = (sql) => {
    const ordre = [...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1]));
    return ordre.length ? { sql: sql.replace(/\?\d+/g, '?'), ordre } : { sql, ordre: null };
  };
  const stmt = (sqlBrut) => {
    const { sql, ordre } = aplatir(sqlBrut);
    let args = [];
    const liees = () => {
      if (!ordre) return args;
      const max = Math.max(...ordre);
      if (args.length !== max) throw new Error(`Paramètres numérotés : ${max} valeur(s) attendue(s), ${args.length} fournie(s).`); // erreur claire plutôt qu'un décalage silencieux
      return ordre.map((n) => args[n - 1]);
    };
    const o = {
      bind(...a) { args = nettoyer(a); return o; },
      _run() { const i = db.prepare(sql).run(...liees()); return { success: true, results: [], meta: { changes: Number(i.changes), last_row_id: Number(i.lastInsertRowid) } }; },
      async run() { return o._run(); },
      async first() { return db.prepare(sql).get(...liees()) ?? null; },
      async all() { return { results: db.prepare(sql).all(...liees()), success: true }; },
    };
    return o;
  };
  return {
    raw: db,
    prepare: stmt,
    async batch(list) { // transaction : tout ou rien, comme db.batch de D1
      db.exec(immediat ? 'BEGIN IMMEDIATE' : 'BEGIN');
      try { const out = list.map((s) => s._run()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}
