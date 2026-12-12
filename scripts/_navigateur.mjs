// Ouvre Chromium pour les tests d'interface. JAMAIS de succès silencieux : si Playwright ou Chromium manque, message explicite et code de sortie 3
// (3 = « NON EXÉCUTÉ, dépendance manquante »), distinct de 1 (test échoué) et de 0 (tous les contrôles exécutés et réussis).
import { createRequire } from 'node:module';
import { readdirSync, existsSync } from 'node:fs';

const MANQUE = 3;
const stop = (msg) => { console.error(`✖ TESTS D'INTERFACE NON EXÉCUTÉS : ${msg}\n  Installation : npm install && npx playwright install chromium   (puis relancer). Code de sortie ${MANQUE} : ce n'est PAS un succès.`); process.exit(MANQUE); };

export async function ouvrirNavigateur() {
  let chromium;
  // Playwright déclaré dans package.json (node_modules du projet) ; chemin d'outils partagé en repli pour certains environnements.
  for (const base of [import.meta.url, 'file:///opt/npm-tools/node_modules/']) { try { ({ chromium } = createRequire(base)('playwright')); break; } catch { /* essai suivant */ } }
  if (!chromium) stop('le module « playwright » est introuvable.');
  const dossiers = [process.env.PLAYWRIGHT_BROWSERS_PATH, '/opt/pw-browsers'].filter((d) => d && existsSync(d));
  // Navigateur installé par `npx playwright install` (emplacement par défaut de Playwright) ou, à défaut, Chromium « headless shell » trouvé dans les dossiers connus.
  const exe = dossiers.flatMap((d) => readdirSync(d).filter((x) => x.startsWith('chromium_headless_shell')).map((x) => `${d}/${x}/chrome-headless-shell-linux64/chrome-headless-shell`)).find(existsSync);
  try { return await chromium.launch(exe ? { executablePath: exe } : {}); }
  catch (e) { stop(`Chromium ne démarre pas (${String(e.message).split('\n')[0]}).`); }
}
