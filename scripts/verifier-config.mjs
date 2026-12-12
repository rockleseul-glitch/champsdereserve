// Contrôle avant déploiement : refuse les valeurs fictives et les configurations incomplètes. Lancé par `npm run deploy` (production)
// et `npm run deploy:preprod` (node scripts/verifier-config.mjs --env preproduction).
import { readFileSync, existsSync } from 'node:fs';
const cible = process.argv.includes('--env') ? process.argv[process.argv.indexOf('--env') + 1] : 'production';
const tout = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
const err = [], av = [];
// Découpe par section : la production = tout ce qui précède [env.…] ; la préproduction = les sections [env.preproduction…].
const i = tout.search(/^\[+env\.preproduction/m);
const prod = i === -1 ? tout : tout.slice(0, i), pre = i === -1 ? '' : tout.slice(i);
const t = cible === 'preproduction' ? pre : prod, nomEnv = cible === 'preproduction' ? 'préproduction' : 'production';
if (!['production', 'preproduction'].includes(cible)) err.push(`Environnement inconnu : « ${cible} ».`);
if (!t.trim()) err.push(`wrangler.toml : section ${nomEnv} introuvable.`);
const lire = (k) => (new RegExp('^' + k + '\\s*=\\s*"([^"]*)"', 'm').exec(t) || [])[1];
const id = lire('database_id');
if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) err.push(`wrangler.toml (${nomEnv}) : database_id n'est pas un identifiant D1 réel (« ${id} »). Créez la base avec « wrangler d1 create » et collez l'identifiant.`);
if (!/r2_buckets/.test(t) || !lire('bucket_name')) err.push(`wrangler.toml (${nomEnv}) : binding R2 PHOTOS absent.`);
if (!/run_worker_first\s*=\s*\["\/api\/\*"\]/.test(t)) err.push(`wrangler.toml (${nomEnv}) : run_worker_first doit valoir ["/api/*"].`);
if (!/migrations_dir\s*=\s*"migrations"/.test(t)) err.push(`wrangler.toml (${nomEnv}) : migrations_dir manquant.`);
const attendu = cible === 'preproduction' ? 'preproduction' : 'production';
if (lire('ENVIRONNEMENT') !== attendu) err.push(`wrangler.toml (${nomEnv}) : ENVIRONNEMENT doit valoir « ${attendu} » (valeur lue : « ${lire('ENVIRONNEMENT')} »).`);
if (cible === 'preproduction') { const nomProd = (/^name\s*=\s*"([^"]*)"/m.exec(prod) || [])[1], nomPre = (/^name\s*=\s*"([^"]*)"/m.exec(pre) || [])[1]; if (!nomPre || nomPre === nomProd) err.push(`La préproduction doit avoir son propre nom de Worker (« ${nomPre} » = production « ${nomProd} »).`); }
if (cible === 'preproduction' && id && id === (/^database_id\s*=\s*"([^"]*)"/m.exec(prod) || [])[1]) err.push('La préproduction pointe sur la MÊME base D1 que la production : refusé.');
if (cible === 'preproduction' && lire('bucket_name') === (/^bucket_name\s*=\s*"([^"]*)"/m.exec(prod) || [])[1]) err.push('La préproduction pointe sur le MÊME bucket R2 que la production : refusé.');
if (/A_REMPLACER|CHANGEME|TODO|xxx/i.test(t.replace(/^#.*$/gm, ''))) err.push(`wrangler.toml (${nomEnv}) : valeur fictive détectée.`);
if (!existsSync(new URL('../public/_headers', import.meta.url))) err.push('public/_headers manquant (politique de sécurité du contenu).');
// E-mails : jamais bloquant (le service est facultatif), mais dit clairement ce qui manque pour que des e-mails partent réellement.
{ const url = lire('APP_URL'), exp = lire('EMAIL_EXPEDITEUR');
  if (url !== undefined && !/^https:\/\/[^\s\/]+$/.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url)) err.push(`wrangler.toml (${nomEnv}) : APP_URL doit être une adresse https sans « / » final (valeur lue : « ${url} »).`);
  if (exp !== undefined && !/^([^<>\r\n]{1,100}<[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+>|[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+)$/.test(exp)) err.push(`wrangler.toml (${nomEnv}) : EMAIL_EXPEDITEUR invalide (attendu : « Nom <adresse@domaine> »).`);
  if (!url || !exp) av.push(`E-mails (${nomEnv}) : ${[!url && 'APP_URL', !exp && 'EMAIL_EXPEDITEUR'].filter(Boolean).join(' et ')} non défini(s) dans wrangler.toml → aucun e-mail ne partira (l'application le signale). Voir docs/18-EMAILS.md.`);
  av.push('E-mails : le secret RESEND_API_KEY ne se vérifie pas ici (« wrangler secret list » le montre ; jamais dans le code). Le domaine d\'envoi doit être vérifié chez Resend.'); }
const [maj] = process.versions.node.split('.').map(Number);
if (maj < 20) av.push('Node 20+ recommandé pour Wrangler.');
av.push('Non vérifiable ici : secret IP_SALT, existence du bucket R2, migrations appliquées (npm run migrations:requetes), premier superviseur créé. Voir docs/09-CHECKLIST-MISE-EN-PRODUCTION.md.');
for (const a of av) console.log('ℹ️ ', a);
if (err.length) { for (const e of err) console.error('✖', e); process.exit(1); }
console.log(`✔ Configuration ${nomEnv} cohérente (valeurs non fictives).`);
