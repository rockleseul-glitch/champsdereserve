// Simulateur minimal de R2 (en mémoire) pour les tests locaux : mêmes méthodes que le binding R2 (put, get, delete, list).
// Ne prouve PAS le comportement de Cloudflare R2 : voir scripts/test-reel.mjs pour l'essai dans l'environnement réel.
export function creerR2() {
  const m = new Map();
  const r2 = {
    objets: m, panne: false, panneSuppression: false,
    async put(cle, valeur, opts = {}) {
      if (r2.panne) throw new Error('R2 indisponible (simulation)');
      const octets = valeur instanceof Uint8Array ? valeur.slice() : new Uint8Array(await new Response(valeur).arrayBuffer());
      m.set(cle, { octets, type: opts.httpMetadata?.contentType, cache: opts.httpMetadata?.cacheControl, uploaded: new Date(), etag: '"' + octets.length + '-' + cle.length + '-' + (m.size + 1) + '"' });
    },
    async get(cle) {
      if (r2.panne) throw new Error('R2 indisponible (simulation)');
      const o = m.get(cle); if (!o) return null;
      return { key: cle, size: o.octets.length, httpEtag: o.etag, body: new Response(o.octets).body, arrayBuffer: async () => o.octets.slice().buffer, httpMetadata: { contentType: o.type } };
    },
    async delete(cles) {
      if (r2.panneSuppression) throw new Error('suppression R2 impossible (simulation)');
      for (const c of [].concat(cles)) m.delete(c);
    },
    async list({ prefix = '', limit = 1000 } = {}) {
      const objects = [...m.entries()].filter(([k]) => k.startsWith(prefix)).slice(0, limit).map(([key, o]) => ({ key, size: o.octets.length, uploaded: o.uploaded }));
      return { objects, truncated: false };
    },
  };
  return r2;
}
