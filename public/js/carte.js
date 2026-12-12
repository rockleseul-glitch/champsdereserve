// Moteur de carte interactive (sans dépendance) : fond de tuiles en projection Web Mercator, déplacement, zoom (molette, pincement, double clic, boutons,
// clavier), marqueurs distincts clients / fournisseurs, regroupement aux faibles zooms, mode « positionnement » (viseur central pour placer un point).
// Les adresses des tuiles viennent du serveur (jamais d'une saisie) ; aucun suivi de position : le GPS n'est lu que par la page de saisie, sur clic.
const R = Math.PI / 180;
const proj = (lat, lon, z) => { const s = 256 * 2 ** z, sn = Math.sin(lat * R); return { x: (lon + 180) / 360 * s, y: (0.5 - Math.log((1 + sn) / (1 - sn)) / (4 * Math.PI)) * s }; };
const inv = (x, y, z) => { const s = 256 * 2 ** z; return { lat: Math.atan(Math.sinh(Math.PI - 2 * Math.PI * y / s)) / R, lon: x / s * 360 - 180 }; };
const el = (t, c, a = {}) => { const e = document.createElement(t); if (c) e.className = c; for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); return e; };
const BOITE_DEF = { latMin: 4.2, latMax: 10.9, lonMin: -8.8, lonMax: -2.4 };
const LIB = { client: 'Client', fournisseur: 'Fournisseur' };

export function creerCarte(racine, opts = {}) {
  const boite = opts.boite || BOITE_DEF;
  let fond = opts.fond || null, sites = [], selId = null, w = 0, h = 0, lat = 7.6, lon = -5.5, zoom = 6, charge = 0, erreurs = 0, vivant = true, planifie = false;
  const tuiles = new Map(), pointeurs = new Map();
  racine.replaceChildren(); racine.classList.add('cm');
  racine.setAttribute('role', 'application'); racine.setAttribute('aria-label', opts.titre || 'Carte interactive de la Côte d\'Ivoire. Flèches pour se déplacer, plus et moins pour zoomer.'); racine.tabIndex = 0;
  const couche = el('div', 'cm-t'), cadre = el('div', 'cm-cadre'), marq = el('div', 'cm-mq'), ctrl = el('div', 'cm-ctrl'), attr = el('div', 'cm-attr'), etat = el('div', 'cm-etat', { role: 'status' });
  racine.append(couche, cadre, marq);
  if (opts.positionnement) racine.append(el('div', 'cm-vis', { 'aria-hidden': 'true' }));
  const bouton = (txt, label, fn) => { const b = el('button', 'cm-b', { type: 'button', 'aria-label': label, title: label }); b.textContent = txt; b.addEventListener('click', fn); return b; };
  ctrl.append(bouton('+', 'Zoom avant', () => zoomer(1)), bouton('−', 'Zoom arrière', () => zoomer(-1)), bouton('⌂', "Revoir toute la Côte d'Ivoire", () => ajuster()));
  racine.append(ctrl, attr, etat);

  const zMax = () => (fond && fond.zoomMax) || 17;
  const ajustementCI = (b, marge = 0.92) => { // zoom pour faire tenir une boîte dans la zone visible
    const a = proj(b.latMax, b.lonMin, 0), c = proj(b.latMin, b.lonMax, 0), dx = c.x - a.x || 1e-6, dy = c.y - a.y || 1e-6;
    return Math.log2(Math.min((w || 320) / dx, (h || 320) / dy) * marge);
  };
  const zMin = () => Math.max(3, ajustementCI(boite) - 0.5);
  const borner = () => {
    zoom = Math.min(zMax(), Math.max(zMin(), zoom));
    lat = Math.min(boite.latMax + 0.8, Math.max(boite.latMin - 0.8, lat)); lon = Math.min(boite.lonMax + 0.8, Math.max(boite.lonMin - 0.8, lon));
  };
  const mesurer = () => { const r = racine.getBoundingClientRect(); w = r.width; h = r.height; };
  function planifier() { if (!planifie && vivant) { planifie = true; requestAnimationFrame(() => { planifie = false; dessiner(); }); } }
  const vers = (px, py) => { const c = proj(lat, lon, zoom); return inv(c.x - w / 2 + px, c.y - h / 2 + py, zoom); };
  const ecran = (la, lo) => { const c = proj(lat, lon, zoom), p = proj(la, lo, zoom); return { x: p.x - c.x + w / 2, y: p.y - c.y + h / 2 }; };
  function viser(la, lo, px, py, z) { // place le point (la, lo) sous le pixel (px, py) au zoom z
    zoom = z; const p = proj(la, lo, zoom), c = inv(p.x - px + w / 2, p.y - py + h / 2, zoom); lat = c.lat; lon = c.lon; borner(); planifier();
  }
  function zoomer(d, px = w / 2, py = h / 2) { const p = vers(px, py); viser(p.lat, p.lon, px, py, zoom + d); }

  function dessiner() {
    if (!vivant) return;
    if (!racine.isConnected) { detruire(); return; }
    mesurer(); if (!w || !h) return; borner();
    const c = proj(lat, lon, zoom), gx = c.x - w / 2, gy = c.y - h / 2;
    if (fond) {
      const zt = Math.min(zMax(), Math.max(0, Math.round(zoom))), ts = 256 * 2 ** (zoom - zt), n = 2 ** zt, vus = new Set();
      for (let x = Math.floor(gx / ts); x <= Math.floor((gx + w) / ts); x++) for (let y = Math.floor(gy / ts); y <= Math.floor((gy + h) / ts); y++) {
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        const k = `${fond.cle}/${zt}/${x}/${y}`; vus.add(k);
        let im = tuiles.get(k);
        if (!im) {
          im = new Image(); im.alt = ''; im.draggable = false; im.decoding = 'async'; im.referrerPolicy = 'origin'; im.className = 'cm-tu';
          im.onload = () => { charge++; im.classList.add('ok'); etat.textContent = ''; }; im.onerror = () => { erreurs++; verifierFond(); };
          im.src = fond.url.replace('{z}', zt).replace('{x}', x).replace('{y}', y).replace('{s}', 'abc'[(x + y) % 3]);
          tuiles.set(k, im); couche.append(im);
        }
        im.style.width = im.style.height = ts + 'px'; im.style.transform = `translate(${x * ts - gx}px,${y * ts - gy}px)`;
      }
      for (const [k, im] of tuiles) if (!vus.has(k)) { im.remove(); tuiles.delete(k); }
    }
    const a = ecran(boite.latMax, boite.lonMin), b = ecran(boite.latMin, boite.lonMax);
    cadre.style.transform = `translate(${a.x}px,${a.y}px)`; cadre.style.width = Math.max(0, b.x - a.x) + 'px'; cadre.style.height = Math.max(0, b.y - a.y) + 'px';
    marqueurs(); attr.textContent = fond ? fond.attribution : '';
    if (opts.onMove) opts.onMove({ lat, lon, zoom });
  }
  function verifierFond() { // fond indisponible (réseau lent ou coupé) : les positions restent visibles
    if (charge === 0 && erreurs >= 3) { racine.classList.add('cm-hs'); etat.textContent = 'Fond de carte indisponible (réseau). Les positions restent affichées ; la vue liste fonctionne toujours.'; }
  }
  function marqueurs() {
    marq.replaceChildren();
    const pts = [];
    for (const s of sites) { const p = ecran(s.latitude, s.longitude); if (p.x > -40 && p.y > -40 && p.x < w + 40 && p.y < h + 40) pts.push({ s, ...p }); }
    const groupes = new Map();
    for (const p of pts) { const k = zoom < 10.5 ? `${Math.floor(p.x / 52)}:${Math.floor(p.y / 52)}` : 'u' + p.s.id; (groupes.get(k) || groupes.set(k, []).get(k)).push(p); }
    for (const g of groupes.values()) {
      if (g.length === 1) {
        const { s, x, y } = g[0], m = el('button', `cm-m ${s.categorie === 'fournisseur' ? 'cm-f' : 'cm-c'}${s.id === selId ? ' cm-sel' : ''}${s.statut !== 'actif' ? ' cm-off' : ''}`, { type: 'button', 'aria-label': `${LIB[s.categorie] || 'Site'} : ${s.nom_site}${s.localite ? ', ' + s.localite : ''}` });
        m.style.transform = `translate(${x}px,${y}px)`; m.append(el('i')); m.addEventListener('click', (e) => { e.stopPropagation(); selId = s.id; marqueurs(); if (opts.onSelect) opts.onSelect(s); });
        marq.append(m);
      } else {
        const x = g.reduce((n, p) => n + p.x, 0) / g.length, y = g.reduce((n, p) => n + p.y, 0) / g.length, m = el('button', 'cm-m cm-g', { type: 'button', 'aria-label': `${g.length} sites regroupés : zoomer` });
        m.style.transform = `translate(${x}px,${y}px)`; m.textContent = g.length;
        m.addEventListener('click', (e) => { e.stopPropagation(); const c = vers(x, y); viser(c.lat, c.lon, w / 2, h / 2, zoom + 2); });
        marq.append(m);
      }
    }
  }

  // ---------- Interactions ----------
  let depart = null, pince = null;
  racine.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.cm-ctrl')) return;
    pointeurs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointeurs.size === 1) depart = { x: e.clientX, y: e.clientY, lat, lon, bouge: false };
    if (pointeurs.size === 2) { const [p, q] = [...pointeurs.values()]; pince = { d: Math.hypot(p.x - q.x, p.y - q.y) || 1, z: zoom }; depart = null; }
  });
  racine.addEventListener('pointermove', (e) => {
    if (!pointeurs.has(e.pointerId)) return;
    pointeurs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const r = racine.getBoundingClientRect();
    if (pince && pointeurs.size >= 2) {
      const [p, q] = [...pointeurs.values()], d = Math.hypot(p.x - q.x, p.y - q.y) || 1, mx = (p.x + q.x) / 2 - r.left, my = (p.y + q.y) / 2 - r.top, c = vers(mx, my);
      viser(c.lat, c.lon, mx, my, pince.z + Math.log2(d / pince.d)); return;
    }
    if (!depart) return;
    const dx = e.clientX - depart.x, dy = e.clientY - depart.y;
    if (!depart.bouge && Math.hypot(dx, dy) < 6) return;
    if (!depart.bouge) { depart.bouge = true; try { racine.setPointerCapture(e.pointerId); } catch { /* capture facultative */ } racine.classList.add('cm-glisse'); }
    const p0 = proj(depart.lat, depart.lon, zoom), c = inv(p0.x - dx, p0.y - dy, zoom); lat = c.lat; lon = c.lon; borner(); planifier();
  });
  const fin = (e) => { pointeurs.delete(e.pointerId); if (pointeurs.size < 2) pince = null; if (!pointeurs.size) { depart = null; racine.classList.remove('cm-glisse'); } };
  racine.addEventListener('pointerup', fin); racine.addEventListener('pointercancel', fin);
  racine.addEventListener('wheel', (e) => { e.preventDefault(); const r = racine.getBoundingClientRect(); zoomer(e.deltaY < 0 ? 0.6 : -0.6, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  racine.addEventListener('dblclick', (e) => { if (e.target.closest('.cm-m,.cm-ctrl')) return; const r = racine.getBoundingClientRect(); zoomer(1, e.clientX - r.left, e.clientY - r.top); });
  racine.addEventListener('keydown', (e) => {
    const pas = 80, p = proj(lat, lon, zoom); let d = null;
    if (e.key === 'ArrowLeft') d = [-pas, 0]; else if (e.key === 'ArrowRight') d = [pas, 0]; else if (e.key === 'ArrowUp') d = [0, -pas]; else if (e.key === 'ArrowDown') d = [0, pas];
    if (d) { e.preventDefault(); const c = inv(p.x + d[0], p.y + d[1], zoom); lat = c.lat; lon = c.lon; borner(); planifier(); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomer(1); } else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomer(-1); }
  });
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => planifier()) : null; if (ro) ro.observe(racine);

  // ---------- Interface publique ----------
  function ajuster(liste) {
    mesurer();
    const l = (liste || sites).filter((s) => Number.isFinite(s.latitude));
    if (!l.length) { lat = (boite.latMin + boite.latMax) / 2; lon = (boite.lonMin + boite.lonMax) / 2; zoom = ajustementCI(boite); }
    else {
      const b = { latMin: Math.min(...l.map((s) => s.latitude)), latMax: Math.max(...l.map((s) => s.latitude)), lonMin: Math.min(...l.map((s) => s.longitude)), lonMax: Math.max(...l.map((s) => s.longitude)) };
      lat = (b.latMin + b.latMax) / 2; lon = (b.lonMin + b.lonMax) / 2; zoom = l.length === 1 ? 13 : Math.min(12, ajustementCI({ latMin: b.latMin - 0.15, latMax: b.latMax + 0.15, lonMin: b.lonMin - 0.15, lonMax: b.lonMax + 0.15 }, 0.85));
    }
    borner(); planifier();
  }
  function detruire() { vivant = false; if (ro) ro.disconnect(); tuiles.clear(); }
  mesurer(); ajuster([]); planifier();
  return {
    setSites(l) { sites = l.filter((s) => Number.isFinite(s.latitude) && Number.isFinite(s.longitude)); planifier(); },
    setFond(f) { fond = f; charge = 0; erreurs = 0; racine.classList.remove('cm-hs'); etat.textContent = ''; for (const im of tuiles.values()) im.remove(); tuiles.clear(); planifier(); },
    selectionner(id, centrer = false) { selId = id; const s = sites.find((x) => x.id === id); if (s && centrer) viser(s.latitude, s.longitude, w / 2, h / 2, Math.max(zoom, 11)); else planifier(); },
    allerA(la, lo, z = 15) { mesurer(); viser(la, lo, w / 2, h / 2, z); }, centre: () => ({ lat, lon, zoom }), zoomer, ajuster, detruire,
  };
}
