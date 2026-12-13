// Parcours de première initialisation depuis le site : vrai Worker + D1 simulé et migrations complètes.
import worker from '../src/index.js';
import { creerD1 } from './d1-simule.mjs';
import { creerR2 } from './r2-simule.mjs';

const secret = ['Test-Secret-Initialisation-', 'Superviseur-2026'].join('');
const db = creerD1();
const env = { DB: db, PHOTOS: creerR2(), INITIALISATION_SUPERVISEUR: secret, ASSETS: { fetch: async () => new Response('asset') } };
let ok = 0, ko = 0;
const verif = (c, nom, detail = '') => { if (c) ok++; else { ko++; console.error('ÉCHEC :', nom, detail); } };
async function appel(path, body, method = 'POST', cookie = '') {
  const r = await worker.fetch(new Request('https://t.local' + path, {
    method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
  }), env);
  return { status: r.status, data: await r.json().catch(() => ({})), cookie: r.headers.get('Set-Cookie') };
}

const etat0 = await appel('/api/auth/initialisation-superviseur', null, 'GET');
verif(etat0.status === 200 && etat0.data.disponible && !etat0.data.adminInitialisee, 'première initialisation disponible sur base sans superviseur');
const clientAvant = await appel('/api/auth/inscription', { nom: 'Client Test', identifiant: 'client@test.test', motDePasse: 'Client-Secret-123' });
verif(clientAvant.status === 403, 'inscription partenaire bloquée avant initialisation');
const faux = await appel('/api/auth/initialisation-superviseur', { nom: 'Intrus', identifiant: 'intrus@test.test', motDePasse: 'Intrus-Secret-123', cleInitialisation: 'mauvaise-cle' });
verif(faux.status === 403, 'clé d’initialisation incorrecte refusée');
const init = await appel('/api/auth/initialisation-superviseur', { nom: 'Superviseur Principal', identifiant: 'principal@test.test', motDePasse: 'Admin-Secret-123', cleInitialisation: secret });
verif(init.status === 201 && !!init.cookie, 'création du superviseur principal et ouverture de session');
const cookie = init.cookie?.split(';')[0] || '';
const moi = await appel('/api/moi', null, 'GET', cookie);
verif(moi.status === 200 && moi.data.role === 'superviseur', 'compte créé avec le rôle superviseur');
const principal = db.raw.prepare("SELECT principal, actif, en_attente FROM utilisateurs WHERE identifiant = 'principal@test.test'").get();
verif(principal?.principal === 1 && principal.actif === 1 && principal.en_attente === 0, 'compte créé actif et principal en base');
const seconde = await appel('/api/auth/initialisation-superviseur', { nom: 'Autre', identifiant: 'autre@test.test', motDePasse: 'Autre-Secret-123', cleInitialisation: secret });
verif(seconde.status === 409, 'seconde initialisation refusée');
const etat1 = await appel('/api/auth/initialisation-superviseur', null, 'GET');
verif(!etat1.data.disponible && etat1.data.adminInitialisee, 'page d’initialisation verrouillée après création');
const clientApres = await appel('/api/auth/inscription', { nom: 'Client Test', identifiant: 'client@test.test', motDePasse: 'Client-Secret-123' });
verif(clientApres.status === 201, 'inscription partenaire ouverte après initialisation');
console.log(`Tests initialisation web : ${ok} réussis, ${ko} échec(s).`);
if (ko) process.exit(1);
