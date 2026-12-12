// Configuration de déploiement : wrangler.toml, package.json, en-têtes, secrets. Exécute le VRAI verifier-config.mjs sur des copies modifiées
// du fichier de configuration (aucun identifiant Cloudflare réel n'est utilisé : les « identifiants valides » ci-dessous sont des motifs bien formés fictifs,
// employés seulement dans un dossier temporaire pour vérifier la logique du contrôle).
import { readFileSync, mkdtempSync, mkdirSync, cpSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
let ok = 0, ko = 0; const verif = (c, n, i = '') => { if (c) ok++; else { ko++; console.log('ÉCHEC :', n, i); } };
const racine = new URL('../', import.meta.url).pathname, toml = readFileSync(racine + 'wrangler.toml', 'utf8'), pkg = JSON.parse(readFileSync(racine + 'package.json', 'utf8'));
const ID_P = '11111111-1111-4111-8111-111111111111', ID_PRE = '22222222-2222-4222-8222-222222222222';
const executer = (contenu, args = [], sansHeaders = false) => {
  const d = mkdtempSync(join(tmpdir(), 'cdr-cfg-')); mkdirSync(join(d, 'scripts')); mkdirSync(join(d, 'public'));
  cpSync(racine + 'scripts/verifier-config.mjs', join(d, 'scripts/verifier-config.mjs')); writeFileSync(join(d, 'wrangler.toml'), contenu); if (!sansHeaders) cpSync(racine + 'public/_headers', join(d, 'public/_headers'));
  const r = spawnSync(process.execPath, [join(d, 'scripts/verifier-config.mjs'), ...args], { encoding: 'utf8' }); return { code: r.status, sortie: r.stdout + r.stderr };
};
const rempli = toml.replace('A_REMPLACER_APRES_wrangler_d1_create_preprod', ID_PRE).replace(/A_REMPLACER_APRES_wrangler_d1_create(?!_preprod)/, ID_P);

console.log('1. Aucune valeur fictive acceptée comme configuration définitive');
verif(/A_REMPLACER/.test(toml), 'le fichier livré contient des marqueurs A_REMPLACER (rien d\'inventé)');
for (const [env, args] of [['production', []], ['préproduction', ['--env', 'preproduction']]]) { const r = executer(toml, args); verif(r.code === 1 && /database_id/.test(r.sortie), `fichier livré, ${env} : REFUSÉ (code 1)`, r.sortie); }
verif(executer(rempli).code === 0 && executer(rempli, ['--env', 'preproduction']).code === 0, 'identifiants bien formés : acceptés (la logique du contrôle fonctionne)');
verif(executer(rempli.replace(ID_P, 'A_REMPLACER')).code === 1 && executer(rempli.replace(ID_P, '123')).code === 1 && executer(rempli.replace(ID_P, 'xxx')).code === 1, 'identifiant D1 invalide (marqueur, trop court, « xxx ») : refusé');
verif(executer(rempli.replace('# Secret à définir', '# TODO CHANGEME\n# Secret à définir').replace('database_name = "champ-de-reserve-db"', 'database_name = "CHANGEME"')).code === 1, 'valeur CHANGEME dans la configuration : refusée');

console.log('2. Production et préproduction : ressources distinctes');
verif(executer(rempli.replace(ID_PRE, ID_P), ['--env', 'preproduction']).code === 1, 'préproduction sur la même base D1 que la production : refusé');
verif(executer(rempli.replace('bucket_name = "champ-de-reserve-photos-preprod"', 'bucket_name = "champ-de-reserve-photos"'), ['--env', 'preproduction']).code === 1, 'préproduction sur le même bucket R2 : refusé');
verif(executer(rempli.replace('name = "champ-de-reserve-preproduction"', 'name = "champ-de-reserve"'), ['--env', 'preproduction']).code === 1, 'préproduction avec le même nom de Worker : refusé');
verif(executer(rempli.replace('ENVIRONNEMENT = "preproduction"', 'ENVIRONNEMENT = "production"'), ['--env', 'preproduction']).code === 1, 'préproduction déclarée « production » : refusé (le garde-fou de test:reel serait contourné)');
verif(executer(rempli.replace('ENVIRONNEMENT = "production"', 'ENVIRONNEMENT = "test"')).code === 1, 'production déclarée « test » : refusé');
const noms = (t) => [...t.matchAll(/^(?:database_name|bucket_name|name)\s*=\s*"([^"]*)"/gm)].map((m) => m[1]); const n = noms(toml);
verif(new Set(n).size === n.length && n.length === 6, 'six noms de ressources tous distincts (Worker, base, bucket × 2 environnements)', n.join(' | '));

console.log('3. Liaisons, variables, en-têtes');
verif(executer(rempli.replace('run_worker_first = ["/api/*"]', 'run_worker_first = true')).code === 1, 'run_worker_first altéré : refusé');
verif(executer(rempli, [], true).code === 1, 'public/_headers manquant : refusé');
verif(executer(rempli.replace(/\[\[r2_buckets\]\][^\[]*/, '')).code === 1, 'binding R2 supprimé : refusé');
verif(executer(rempli.replace(/migrations_dir = "migrations"\n/, '')).code === 1, 'migrations_dir absent : refusé');
verif(executer(rempli, ['--env', 'inconnu']).code === 1, 'environnement inconnu : refusé');
const [prod, pre] = [toml.slice(0, toml.search(/^\[+env\./m)), toml.slice(toml.search(/^\[+env\./m))];
verif(/binding = "DB"/.test(prod) && /binding = "PHOTOS"/.test(prod) && /binding = "DB"/.test(pre) && /binding = "PHOTOS"/.test(pre) && /binding = "ASSETS"/.test(pre), 'bindings DB, PHOTOS et ASSETS déclarés dans les deux environnements (non hérités par Wrangler)');
const h = readFileSync(racine + 'public/_headers', 'utf8');
for (const [re, nom] of [[/default-src 'self'/, 'default-src self'], [/script-src 'self'/, 'script-src self'], [/style-src 'self'/, 'style-src self'], [/object-src 'none'/, 'object-src none'], [/frame-ancestors 'none'/, 'frame-ancestors none'], [/base-uri 'none'/, 'base-uri none'], [/form-action 'self'/, 'form-action self'], [/X-Content-Type-Options: nosniff/, 'nosniff'], [/Strict-Transport-Security/, 'HSTS']]) verif(re.test(h), `en-têtes : ${nom}`);
verif(!/unsafe-inline|unsafe-eval/.test(h) && !/script-src[^;]*https?:/.test(h), 'CSP : ni unsafe-inline, ni unsafe-eval, ni script externe');

console.log('4. Secret IP_SALT et secrets : rien dans le code source');
const fichiers = []; const parcourir = (d) => { for (const f of readdirSync(d)) { if (f === 'node_modules' || f === '.git') continue; const p = join(d, f); statSync(p).isDirectory() ? parcourir(p) : ['.js', '.mjs', '.toml', '.json', '.html', '.md', '.sql', '.css'].includes(extname(f)) && fichiers.push(p); } }; parcourir(racine);
const affectations = fichiers.filter((f) => /IP_SALT["']?\s*[:=]\s*["'`][^"'`\s]{8,}/.test(readFileSync(f, 'utf8')));
verif(affectations.length === 0, 'aucune valeur littérale affectée à IP_SALT dans le dépôt', affectations.join(','));
const suspects = fichiers.filter((f) => !f.includes('/fixtures/') && /(api[_-]?key|secret|token|password)["']?\s*[:=]\s*["'][A-Za-z0-9+\/_-]{24,}["']/i.test(readFileSync(f, 'utf8')) );
verif(suspects.length === 0, 'aucune clé, jeton ou mot de passe littéral long dans le dépôt', suspects.join(','));
verif(!/IP_SALT/.test(toml.replace(/#.*$/gm, '')), 'wrangler.toml : IP_SALT absent des variables (secret Wrangler uniquement)');
verif(/secret put IP_SALT/.test(toml), 'wrangler.toml : la procédure « wrangler secret put IP_SALT » est documentée');
const DEFAUT = /\(env && env\.IP_SALT\) \|\| '([^']+)'/.exec(readFileSync(racine + 'src/limites.js', 'utf8'));
verif(!!DEFAUT, `RISQUE CONNU : sans secret IP_SALT, l'empreinte d'IP utilise un sel par défaut public (« ${DEFAUT && DEFAUT[1]} ») ; test:reel et verifier:production échouent tant que le secret n'est pas défini`);

console.log('5. Cohérence des commandes');
const S = pkg.scripts, base = (t) => /database_name = "([^"]+)"/.exec(t)[1];
verif(/verifier-config\.mjs && wrangler deploy$/.test(S.deploy) && !/--env/.test(S.deploy), 'deploy : contrôle de configuration puis déploiement de la production');
verif(/verifier-config\.mjs --env preproduction && wrangler deploy --env preproduction/.test(S['deploy:preprod']), 'deploy:preprod : contrôle puis déploiement de la préproduction');
verif(S.migrer.includes(base(prod)) && !S.migrer.includes('--env') && S['migrer:preprod'].includes(base(pre)) && S['migrer:preprod'].includes('--env preproduction'), 'migrer / migrer:preprod : bonnes bases, bons environnements');
verif(/--lecture-seule/.test(S['verifier:production']) && !/--lecture-seule/.test(S['test:reel']), 'verifier:production = mode lecture seule ; test:reel = mode complet (protégé)');
verif(pkg.devDependencies && pkg.devDependencies.playwright && pkg.engines && pkg.engines.node, 'playwright déclaré (devDependencies) ; version de Node déclarée (engines)');
const guide = readFileSync(racine + 'docs/14-GUIDE-CLOUDFLARE-PROPRIETAIRE.md', 'utf8');
verif([base(prod), base(pre), /bucket_name = "([^"]+)"/.exec(prod)[1], /bucket_name = "([^"]+)"/.exec(pre)[1]].every((x) => guide.includes(x)) && ['npm run deploy:preprod', 'npm run deploy', 'npm run test:reel', 'npm run verifier:production', 'npm run migrer:preprod'].every((c) => guide.includes(c)), 'guide du propriétaire : mêmes noms de ressources et mêmes commandes que la configuration');
console.log(`\nTests configuration : ${ok} réussis, ${ko} échec(s).`); process.exit(ko ? 1 : 0);
