// Harnais commun aux nouveaux tests : Worker + base D1 simulée + clients avec cookies.
import worker from '../src/index.js';
import { creerD1 } from './d1-simule.mjs';
import { hacher } from '../src/auth.js';
import { creerR2 } from './r2-simule.mjs';

export function creerHarnais() {
  const db = creerD1();
  const r2 = creerR2();
  const env = { DB: db, PHOTOS: r2, ASSETS: { fetch: async () => new Response('asset') } };
  let ok = 0, ko = 0;
  const verif = (cond, nom, info = '') => { if (cond) ok++; else { ko++; console.log('ÉCHEC :', nom, info); } };

  class Client {
    constructor() { this.cookie = ''; }
    async appel(methode, chemin, corps, entetes = {}) {
      const r = await worker.fetch(new Request('https://t.local' + chemin, {
        method: methode, headers: { 'Content-Type': 'application/json', ...(this.cookie ? { Cookie: this.cookie } : {}), ...entetes },
        body: corps ? JSON.stringify(corps) : undefined }), env);
      const sc = r.headers.get('Set-Cookie'); if (sc) this.cookie = sc.split(';')[0].replace(/session=$/, '') ? sc.split(';')[0] : '';
      return { s: r.status, d: await r.json().catch(() => ({})), h: r.headers };
    }
    // Envoi de fichiers (multipart) : le Content-Length est calculé comme le fait un navigateur.
    async fichier(methode, chemin, champs, { entetes = {}, longueur } = {}) {
      const fd = new FormData();
      for (const [k, v] of Object.entries(champs)) { if (v instanceof Uint8Array) fd.append(k, new Blob([v], { type: 'application/octet-stream' }), k + '.bin'); else fd.append(k, String(v)); }
      const brut = new Response(fd), corps = new Uint8Array(await brut.arrayBuffer()), type = brut.headers.get('Content-Type');
      const h = { 'Content-Type': type, ...(longueur === null ? {} : { 'Content-Length': String(longueur ?? corps.length) }), ...(this.cookie ? { Cookie: this.cookie } : {}), ...entetes };
      const r = await worker.fetch(new Request('https://t.local' + chemin, { method: methode, headers: h, body: corps }), env);
      return { s: r.status, d: await r.json().catch(() => ({})), h: r.headers };
    }
    // Lecture brute (images) : renvoie aussi les octets.
    async octets(chemin, entetes = {}) {
      const r = await worker.fetch(new Request('https://t.local' + chemin, { headers: { ...(this.cookie ? { Cookie: this.cookie } : {}), ...entetes } }), env);
      return { s: r.status, h: r.headers, b: new Uint8Array(await r.arrayBuffer()) };
    }
    del(c, h) { return this.appel('DELETE', c, undefined, h); }
    get(c, h) { return this.appel('GET', c, undefined, h); } post(c, b = {}, h) { return this.appel('POST', c, b, h); }
    put(c, b = {}) { return this.appel('PUT', c, b); } patch(c, b = {}) { return this.appel('PATCH', c, b); }
  }
  const connecter = async (id, mdp) => { const c = new Client(); const r = await c.post('/api/auth/connexion', { identifiant: id, motDePasse: mdp }); verif(r.s === 200, 'connexion ' + id, r.d.erreur); return c; };
  // Le premier superviseur créé est le superviseur principal (comme après l'initialisation réelle) ; les suivants sont secondaires.
  const creerSuperviseur = async (id = 'sup@test', mdp = 'SuperMotDePasse-1', nom = 'Superviseur Test') => {
    const h = await hacher(mdp), principal = db.raw.prepare('SELECT COUNT(*) AS n FROM utilisateurs WHERE principal = 1').get().n === 0 ? 1 : 0;
    db.raw.prepare("INSERT INTO utilisateurs(identifiant,nom,role_id,mdp_hash,mdp_sel,principal) VALUES (?,?,3,?,?,?)").run(id, nom, h.hash, h.sel, principal);
    return connecter(id, mdp);
  };
  // Comptes types : superviseur, technicien, deux partenaires.
  const comptes = async () => {
    const sup = await creerSuperviseur();
    await sup.post('/api/superviseur/utilisateurs', { role: 'technicien', nom: 'Tech Test', identifiant: 'tech@test', motDePasse: 'MotDePasseTech-1' });
    const tech = await connecter('tech@test', 'MotDePasseTech-1');
    await new Client().post('/api/auth/inscription', { nom: 'Partenaire Un', identifiant: 'p1@test', motDePasse: 'motdepasse1', structure: 'Ferme 1', telephone: '0707070701' });
    await new Client().post('/api/auth/inscription', { nom: 'Partenaire Deux', identifiant: 'p2@test', motDePasse: 'motdepasse2', structure: 'Ferme 2', telephone: '0707070702' });
    return { sup, tech, p1: await connecter('p1@test', 'motdepasse1'), p2: await connecter('p2@test', 'motdepasse2') };
  };
  // Lot + prévision + annonce publiée, renvoie les identifiants.
  const annoncePubliee = async ({ sup, tech }, { ref, estimee, marge = 0, annoncee, titre = 'Annonce ' + ref, produit = 1, date = '2027-03-01', prix = null }) => {
    const lot = await tech.post('/api/lots', { produit_id: produit, reference: ref });
    await tech.post('/api/previsions', { lot_id: lot.d.id, qte_estimee: estimee, marge_securite: marge, date_dispo_prevue: date });
    const p = await tech.post('/api/propositions', { lot_id: lot.d.id, titre, qte_annoncee: annoncee, prix });
    const pub = await sup.post(`/api/superviseur/annonces/${p.d.id}/statut`, { action: 'publier' });
    return { lotId: lot.d.id, id: p.d.id, prop: p, pub };
  };
  const bilan = (titre) => { console.log(`\n${titre} : ${ok} réussis, ${ko} échec(s).`); process.exit(ko ? 1 : 0); };
  return { db, env, r2, Client, connecter, creerSuperviseur, comptes, annoncePubliee, verif, bilan };
}
