// Initialisation du PREMIER superviseur (superviseur principal). Procédure technique, exécutée une seule fois par l'administrateur technique.
// Le script ne se connecte à rien : il PRODUIT le SQL (seul le hachage du mot de passe y figure, jamais le mot de passe) que vous exécutez vous-même avec wrangler.
//
// Usage interactif (recommandé : le mot de passe n'apparaît ni à l'écran ni dans l'historique du terminal) :
//   node scripts/creer-superviseur.mjs --sortie init-superviseur.sql
// Usage non interactif : MDP='…' node scripts/creer-superviseur.mjs "Nom Prénom" "identifiant" [--sortie fichier.sql]
// Puis : npx wrangler d1 execute champ-de-reserve-db --remote --file init-superviseur.sql   et SUPPRIMER le fichier produit.
//
// UNE SEULE FOIS : le SQL ne crée le compte que s'il n'existe aucun superviseur dans la base. Rejoué (ou exécuté sur une base qui a déjà un superviseur),
// il n'insère rien. L'index unique ux_superviseur_principal garantit en plus qu'il n'existe jamais deux superviseurs principaux.
// Aucune inscription publique ni requête d'API ne peut créer un superviseur : le seul chemin est cette procédure, puis l'invitation par le principal.
import { hacher } from '../src/auth.js';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
export const MDP_MIN = 10;

export async function genererSql({ nom, identifiant, mdp }) {
  nom = String(nom || '').trim(); identifiant = String(identifiant || '').trim();
  if (nom.length < 2 || identifiant.length < 5 || /\s/.test(identifiant)) throw new Error("Nom (2 caractères minimum) et identifiant (5 caractères minimum, sans espace) requis.");
  if (String(mdp || '').length < MDP_MIN || String(mdp).length > 200) throw new Error(`Mot de passe de ${MDP_MIN} à 200 caractères requis.`);
  const { hash, sel } = await hacher(mdp);
  const SUP = "(SELECT id FROM roles WHERE code = 'superviseur')";
  return `-- Initialisation du premier superviseur (principal). Sans effet si un superviseur existe déjà. À supprimer après exécution.
INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel,actif,principal,active_le)
  SELECT ${q(identifiant)},${q(nom)},${SUP},'${hash}','${sel}',1,1,datetime('now')
  WHERE NOT EXISTS (SELECT 1 FROM utilisateurs WHERE role_id = ${SUP});
INSERT INTO journal(acteur_id,action,objet,detail)
  SELECT id,'initialisation_superviseur','utilisateur:' || id,'premier superviseur principal (procédure technique)' FROM utilisateurs
  WHERE principal = 1 AND identifiant = ${q(identifiant)} AND NOT EXISTS (SELECT 1 FROM journal WHERE action = 'initialisation_superviseur');
`;
}

function demander(question, masque = false) {
  return new Promise((ok) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
    if (masque && process.stdin.isTTY) { rl._writeToOutput = (s) => { if (rl.masque) rl.output.write(s.length === 1 ? '*' : ''); else rl.output.write(s); }; }
    rl.question(question, (r) => { rl.close(); if (masque) process.stdout.write('\n'); ok(r); });
    rl.masque = masque;
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), i = args.indexOf('--sortie'), sortie = i >= 0 ? args.splice(i, 2)[1] : null;
  let [nom, identifiant] = args, mdp = process.env.MDP;
  try {
    if (!nom || !identifiant || !mdp) {
      if (!process.stdin.isTTY) { console.error('Mode non interactif : nom, identifiant et variable MDP sont requis.'); process.exit(1); }
      nom ||= await demander('Nom et prénom du superviseur principal : ');
      identifiant ||= await demander('Identifiant de connexion (e-mail ou téléphone, sans espace) : ');
      if (!mdp) {
        mdp = await demander(`Mot de passe initial (${MDP_MIN} caractères minimum) : `, true);
        if (mdp !== await demander('Confirmez le mot de passe : ', true)) { console.error("Les deux mots de passe sont différents. Rien n'a été produit."); process.exit(1); }
      }
    }
    const sql = await genererSql({ nom, identifiant, mdp });
    if (sortie) { writeFileSync(sortie, sql, { mode: 0o600 }); console.log(`SQL écrit dans ${sortie} (droits 600). Exécutez :\n  npx wrangler d1 execute champ-de-reserve-db --remote --file ${sortie}\npuis supprimez ce fichier.`); }
    else console.log(sql);
    console.log('Vérification après exécution : npx wrangler d1 execute champ-de-reserve-db --remote --command "SELECT identifiant, principal FROM utilisateurs WHERE principal = 1"');
    console.log("Si cette requête ne renvoie pas votre identifiant, un superviseur existait déjà : rien n'a été créé (c'est voulu).");
  } catch (e) { console.error(e.message); process.exit(1); }
}
