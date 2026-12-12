// Récupération administrative d'URGENCE (perte d'accès au compte du superviseur principal). Voir docs/17-RECUPERATION-URGENCE.md.
// Procédure technique : ne s'exécute qu'avec un accès à l'environnement d'administration Cloudflare (wrangler authentifié). Aucun compte caché, aucun mot de passe
// universel, aucune route d'API : le script PRODUIT du SQL que vous relisez puis exécutez vous-même. Chaque intervention est inscrite au journal d'audit.
//
//   A) Nouveau mot de passe pour le principal (nom/identifiant inchangés ; sessions et jetons en cours révoqués) :
//        node scripts/recuperation-urgence.mjs mdp-principal --motif "perte du mot de passe, demande du 2026-12-08 validée par X" --sortie urgence.sql
//   B) Désigner un superviseur secondaire ACTIF comme nouveau principal (l'ancien devient secondaire ; sessions de l'ancien révoquées) :
//        node scripts/recuperation-urgence.mjs promouvoir "identifiant-du-superviseur" --motif "…" --sortie urgence.sql
// Puis : npx wrangler d1 execute champ-de-reserve-db --remote --file urgence.sql   et SUPPRIMER le fichier. (Sauvegarde D1 AVANT : docs/08.)
import { hacher } from '../src/auth.js';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const SUP = "(SELECT id FROM roles WHERE code = 'superviseur')";
const exige = (motif) => { if (String(motif || '').trim().length < 15) throw new Error('--motif est obligatoire (15 caractères minimum) : il est inscrit au journal d\'audit.'); return String(motif).trim().slice(0, 300); };

export async function sqlMdpPrincipal({ mdp, motif }) {
  motif = exige(motif);
  if (String(mdp || '').length < 10 || String(mdp).length > 200) throw new Error('Mot de passe de 10 à 200 caractères requis.');
  const { hash, sel } = await hacher(mdp);
  return `-- URGENCE A : nouveau mot de passe du superviseur principal. À supprimer après exécution.
INSERT INTO journal(acteur_id,action,objet,detail) SELECT NULL,'recuperation_urgence','utilisateur:' || id,${q('mot de passe du principal : ' + motif)} FROM utilisateurs WHERE principal = 1;
UPDATE utilisateurs SET mdp_hash = '${hash}', mdp_sel = '${sel}' WHERE principal = 1 AND actif = 1 AND en_attente = 0;
DELETE FROM sessions WHERE utilisateur_id IN (SELECT id FROM utilisateurs WHERE principal = 1);
UPDATE reinitialisations SET invalide_le = datetime('now') WHERE utilise_le IS NULL AND invalide_le IS NULL AND utilisateur_id IN (SELECT id FROM utilisateurs WHERE principal = 1);
`;
}
// Le transfert passe par la même ligne « transfert en cours » que l'application : les déclencheurs ne laissent changer le principal qu'ainsi, et le lot est
// annulé en entier s'il ne reste pas exactement un principal. Si le destinataire n'est pas un superviseur actif, rien n'est modifié.
export function sqlPromouvoir({ identifiant, motif }) {
  motif = exige(motif); const id = String(identifiant || '').trim(); if (id.length < 3) throw new Error('Identifiant du futur principal requis.');
  const cible = `(SELECT id FROM utilisateurs WHERE identifiant = ${q(id)} AND principal = 0 AND actif = 1 AND en_attente = 0 AND role_id = ${SUP})`;
  return `-- URGENCE B : désignation d'un nouveau superviseur principal. Sans effet si ${id} n'est pas un superviseur secondaire actif. À supprimer après exécution.
INSERT INTO journal(acteur_id,action,objet,detail) SELECT NULL,'recuperation_urgence','utilisateur:' || ${cible},${q('promotion en principal : ' + motif)} WHERE ${cible} IS NOT NULL AND EXISTS (SELECT 1 FROM utilisateurs WHERE principal = 1);
INSERT INTO transferts_principal(ancien_id,nouveau_id,origine) SELECT p.id,${cible},'urgence' FROM utilisateurs p WHERE p.principal = 1 AND ${cible} IS NOT NULL;
UPDATE utilisateurs SET principal = 0, delegue_superviseurs = 0 WHERE principal = 1 AND EXISTS (SELECT 1 FROM transferts_principal WHERE en_cours = 1 AND ancien_id = utilisateurs.id);
UPDATE utilisateurs SET principal = 1, delegue_superviseurs = 0 WHERE id = ${cible} AND NOT EXISTS (SELECT 1 FROM utilisateurs WHERE principal = 1);
DELETE FROM sessions WHERE utilisateur_id IN (SELECT ancien_id FROM transferts_principal WHERE en_cours = 1);
UPDATE transferts_principal SET en_cours = 0 WHERE en_cours = 1;
`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), prend = (n) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : null; };
  const motif = prend('--motif'), sortie = prend('--sortie'), [cmd, arg] = args;
  try {
    let sql;
    if (cmd === 'mdp-principal') {
      let mdp = process.env.MDP;
      if (!mdp) { if (!process.stdin.isTTY) throw new Error('Variable MDP requise en mode non interactif.'); const rl = createInterface({ input: process.stdin, output: process.stdout }); mdp = await new Promise((ok) => rl.question('Nouveau mot de passe du principal (visible à l\'écran) : ', (r) => { rl.close(); ok(r); })); }
      sql = await sqlMdpPrincipal({ mdp, motif });
    } else if (cmd === 'promouvoir') sql = sqlPromouvoir({ identifiant: arg, motif });
    else throw new Error('Commande : mdp-principal | promouvoir "identifiant"  (voir l\'en-tête du script).');
    if (sortie) { writeFileSync(sortie, sql, { mode: 0o600 }); console.log(`SQL écrit dans ${sortie} (droits 600). Relisez-le, faites une sauvegarde D1, puis :\n  npx wrangler d1 execute champ-de-reserve-db --remote --file ${sortie}\nSupprimez ensuite ce fichier.`); } else console.log(sql);
    console.log("Vérifications après exécution : SELECT identifiant, principal, actif FROM utilisateurs WHERE role_id = 3;  puis  SELECT * FROM journal WHERE action = 'recuperation_urgence' ORDER BY id DESC LIMIT 3;");
  } catch (e) { console.error(e.message); process.exit(1); }
}
