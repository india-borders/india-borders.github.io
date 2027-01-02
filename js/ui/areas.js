// Taluks, hoblis, gram panchayats and villages (owner, 29 Dec 2026): the finer divisions under "Districts", drawn as outlines over
//   whatever is shown. A state has them where config.json says `areas`.
//   st.ar: null | 'tk' | 'hb' | 'gp' | 'vl', the kind chosen. st.area: the chosen area, "<kind>.<taluk code>.<code>", or null.
//   Fine kinds show from a zoom of their own (FROM); further out the next coarser one stands in, so the map is never empty.
//   Published, all of it is encrypted and opens with the booths' passkey (data/lock.js), asked for when a kind is chosen.
//   Data (pipeline/areas.py): data/<state>/areas/index.json (kinds, taluks and their boxes), taluks.json and hoblis.json (the whole
//   state), <taluk>_gp.json and <taluk>_vl.json (one taluk each, with its own outline), read when the taluk comes into view.
import { esc } from '../scales.js';
import { getJSON } from '../data/net.js';
import { unit, fullName } from '../data/units.js';
import { locked } from '../data/lock.js';
import { askPasskey } from './passkey.js';

let CTX = null;
const DOCS = new Map();   // path -> its data | Promise
const KINDS = ['tk', 'hb', 'gp', 'vl'];
const NAME = { tk: 'Taluk', hb: 'Hobli', gp: 'Gram panchayat', vl: 'Village' };
const SHORT = { tk: 'Taluk', hb: 'Hobli', gp: 'Panchayat', vl: 'Village' };
const MANY = { tk: 'taluks', hb: 'hoblis', gp: 'gram panchayats', vl: 'villages' };
const FROM = { tk: 0, hb: 7.5, gp: 8.5, vl: 9.5 };    // zoom from which a kind is drawn
const NAMED = { tk: 7, hb: 9, gp: 10.2, vl: 11.6 };   // and from which it is named
const EMPTY = { type: 'FeatureCollection', features: [] };
const NONE = ['==', ['get', 'c'], ''];
const LINES = ['ar-fill', 'ar-case', 'ar-line', 'ar-tk'];
const LAYERS = [...LINES, 'ar-names', 'ar-sel'];
let shown = null;         // what is drawn: {code, kind, parts: Set(taluk codes, or '*' for the whole state)}
let tok = 0;
let hover = null;
const num = (n) => Math.round(n).toLocaleString('en-IN');

export function initAreas(ctx) { CTX = ctx; }
export const hasAreas = () => !!CTX?.STATE.areas;
export const areasOn = (st = CTX.S.get()) => !!st.ar && !st.compare && !st.states && hasAreas() && !locked();

/** A file of the state's areas: its data, or a promise of it. */
function doc(file, code = CTX.STATE.code) {
  const path = `data/${code}/areas/${file}`;
  if (!DOCS.has(path)) DOCS.set(path, getJSON(path).then((d) => { DOCS.set(path, d); return d; }, (e) => { DOCS.delete(path); throw e; }));
  return DOCS.get(path);
}
/** The same, only if it has been read; else null, and `ready` is called once it is. */
function held(file, ready) {
  const d = doc(file);
  if (!(d instanceof Promise)) return d;
  const code = CTX.STATE.code;
  d.then(() => { if (ready && CTX.STATE.code === code) ready(); }, () => {});
  return null;
}
const taluk = (c) => { const d = DOCS.get(`data/${CTX.STATE.code}/areas/index.json`); return d && !(d instanceof Promise) ? d.taluks.find((t) => t.c === c) || null : null; };

// ---- on the map --------------------------------------------------------------------------------------
function addLayers(m) {
  if (m.getSource('areas')) return;
  shown = null; hover = null;
  m.addSource('areas', { type: 'geojson', data: EMPTY, tolerance: 0.2 });
  m.addSource('areanames', { type: 'geojson', data: EMPTY });
  m.addSource('areasel', { type: 'geojson', data: EMPTY });
  const line = (id, source, before) => m.addLayer({ id, type: 'line', source, layout: { 'line-join': 'round' }, paint: {} }, before);
  m.addLayer({ id: 'ar-fill', type: 'fill', source: 'areas', paint: {} }, 'z-lines');
  line('ar-case', 'areas', 'z-lines');
  line('ar-line', 'areas', 'z-lines');
  line('ar-tk', 'areas', 'z-lines');
  m.addLayer({
    id: 'ar-names', type: 'symbol', source: 'areanames',
    layout: { 'text-field': ['get', 'n'], 'text-font': [CTX.view.vs ? 'Noto Sans Regular' : 'Noto Sans Medium'], 'text-size': ['interpolate', ['linear'], ['zoom'], 7, 10.5, 12, 11.5, 15, 13.5], 'text-max-width': 7, 'text-padding': 4, 'symbol-sort-key': ['-', 0, ['get', 'a']] },
    paint: { 'text-halo-width': 1.3 },
  }, 'z-symbols');
  line('ar-sel', 'areasel', 'z-symbols');
}
/** The kind that can be drawn at the zoom the map has. */
export function areaKind(st = CTX.S.get(), zoom = CTX.view.map.getZoom()) {
  let i = KINDS.indexOf(st.ar);
  while (i > 0 && zoom < FROM[KINDS[i]]) i -= 1;
  return KINDS[i] || null;
}
function style(m, st) {
  const p = CTX.view.pal;
  const [col, edge] = p.ward;
  const k = shown.kind;
  const w = (a, b, c) => ['interpolate', ['linear'], ['zoom'], 7, a, 11, b, 15, c];
  const hov = ['boolean', ['feature-state', 'hover'], false];
  const own = ['==', ['get', 't'], k];
  m.setFilter('ar-fill', own);
  m.setFilter('ar-case', own);
  m.setFilter('ar-line', own);
  m.setFilter('ar-tk', k === 'tk' ? NONE : ['==', ['get', 't'], 'tk']);
  m.setPaintProperty('ar-fill', 'fill-color', 'rgba(242,196,109,1)');
  m.setPaintProperty('ar-fill', 'fill-opacity', ['case', hov, 0.18, 0]);
  const set = (id, c, width, o = 1) => { m.setPaintProperty(id, 'line-color', c); m.setPaintProperty(id, 'line-width', width); m.setPaintProperty(id, 'line-opacity', o); };
  const thin = { tk: w(0.9, 1.6, 2.8), hb: w(0.6, 1.2, 2.2), gp: w(0.5, 0.95, 1.8), vl: w(0.4, 0.7, 1.4) }[k];
  const wide = { tk: w(1.8, 3.2, 5), hb: w(1.2, 2.6, 4.2), gp: w(1, 2, 3.6), vl: w(0.8, 1.6, 3) }[k];
  set('ar-case', edge, wide, k === 'tk' ? 0.7 : ['interpolate', ['linear'], ['zoom'], 8, 0.25, 11.5, 0.7]);
  set('ar-line', col, thin, k === 'tk' ? 0.95 : ['interpolate', ['linear'], ['zoom'], 8, 0.65, 11.5, 0.95]);
  set('ar-tk', col, w(1.1, 2.1, 3.6));
  set('ar-sel', (st.colour && p.selection_data) || p.selection, w(2.4, 3.4, 5));
  m.setPaintProperty('ar-names', 'text-color', p.label);
  m.setPaintProperty('ar-names', 'text-halo-color', p.label_halo);
  m.setLayerZoomRange('ar-names', NAMED[k], 24);
}
/** The taluks in view, those nearest to the middle first. */
function inView(taluks) {
  const [[w, s], [e, n]] = CTX.view.map.getBounds().toArray(); const px = (e - w) * 0.08; const py = (n - s) * 0.08;
  const cx = (w + e) / 2; const cy = (s + n) / 2;
  const far = ({ bbox: b }) => Math.hypot((b[0] + b[2]) / 2 - cx, (b[1] + b[3]) / 2 - cy);
  return taluks.filter(({ bbox: b }) => b[0] < e + px && b[2] > w - px && b[1] < n + py && b[3] > s - py).sort((a, b) => far(a) - far(b)).map((t) => t.c);
}
function clear(m) {
  m.removeFeatureState({ source: 'areas' });
  for (const id of ['areas', 'areanames', 'areasel']) m.getSource(id).setData(EMPTY);
  for (const id of LAYERS) m.setLayoutProperty(id, 'visibility', 'none');
}
/** Draw the kind chosen for what is in view, or take it all away: called when the kind, the area, the base map or the view change. */
export async function applyAreas() {
  const t = ++tok;
  const m = CTX.view.map;
  const s0 = CTX.S.get();
  if (s0.ar && !s0.compare && !s0.states && hasAreas() && locked()) {
    const ok = await askPasskey('Taluk to village maps');
    if (t === tok) { CTX.S.set({ ar: null, ...(ok ? {} : { area: null }) }); if (ok) CTX.S.set({ ar: s0.ar }); }   // off and on: all that follows the choice is drawn again
    return;
  }
  if (!areasOn()) {
    if (shown) clear(m);
    shown = null; hover = null;
    return;
  }
  const code = CTX.STATE.code;
  const I = await doc('index.json', code);
  if (t !== tok) return;
  addLayers(m);
  const kind = areaKind();
  const local = kind === 'gp' || kind === 'vl';
  const want = local ? inView(I.taluks) : ['*'];
  const same = shown?.code === code && shown.kind === kind;
  if (!same || want.some((c) => !shown.parts.has(c))) {
    // a file that cannot be read leaves its taluk out; the next move of the map asks for it again
    const files = local ? want.map((c) => `${c}_${kind}.json`) : [...new Set([kind === 'hb' ? 'hoblis.json' : 'taluks.json', 'taluks.json'])];
    const got = await Promise.allSettled(files.map(async (f) => doc(f, code)));
    if (t !== tok) return;
    if (got.every((r) => r.status === 'rejected')) { if (files.length) throw got[0].reason; }
    const fs = new Map();   // a gram panchayat that reaches into a second taluk is in both files: drawn once
    for (const r of got) if (r.status === 'fulfilled') for (const f of r.value.features) if (!fs.has(f.id)) fs.set(f.id, f);
    m.removeFeatureState({ source: 'areas' }); hover = null;
    shown = { code, kind, parts: new Set(want.filter((_, i) => got[i].status === 'fulfilled')) };
    const all = [...fs.values()];
    m.getSource('areas').setData({ type: 'FeatureCollection', features: all });
    m.getSource('areanames').setData({
      type: 'FeatureCollection',
      features: all.filter(({ properties: q }) => q.t === kind && q.n && q.lp).map(({ properties: q }) => ({ type: 'Feature', properties: { n: q.n, a: q.a || 0 }, geometry: { type: 'Point', coordinates: q.lp } })),
    });
  }
  const st = CTX.S.get();
  for (const id of LAYERS) m.setLayoutProperty(id, 'visibility', id !== 'ar-names' || st.labels !== false ? 'visible' : 'none');
  style(m, st);
  ring(m, st);
  CTX.act.areasDrawn?.();
}
/** The map has moved: other taluks, or another kind. */
export const nearAreas = () => (areasOn() ? applyAreas() : Promise.resolve());

/** The outline of the chosen area. */
function ring(m, st) {
  const code = CTX.STATE.code;
  const f = areaOf(st.area, () => { if (shown && CTX.STATE.code === code) ring(m, CTX.S.get()); });
  m.getSource('areasel').setData(f ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: f.geometry }] } : EMPTY);
}
/** The area under a screen point: its feature, or null. */
export function areaAt(point) {
  if (!shown || !areasOn()) return null;
  return CTX.view.map.queryRenderedFeatures([point.x, point.y], { layers: ['ar-fill'] })[0] || null;
}
export function hoverArea(f) {
  const id = f ? f.id : null;
  if (id === hover) return;
  const m = CTX.view.map;
  if (!m.getSource('areas')) { hover = null; return; }
  if (hover != null) m.setFeatureState({ source: 'areas', id: hover }, { hover: false });
  hover = id;
  if (id != null) m.setFeatureState({ source: 'areas', id }, { hover: true });
}

// ---- the area chosen ----------------------------------------------------------------------------------
const parse = (s) => { const [t, k, ...c] = String(s || '').split('.'); return KINDS.includes(t) && k && c.length ? { t, k, c: c.join('.') } : null; };
/** A feature's key, for st.area. */
export const areaKey = (f) => { const q = f.properties; return `${q.t}.${q.k || q.c}.${q.c}`; };
export const isAreaKey = (s) => typeof s === 'string' && s.length < 60 && !!parse(s);
const fileOf = ({ t, k }) => ({ tk: 'taluks.json', hb: 'hoblis.json' }[t] || `${k}_${t}.json`);
/** The feature of a key: null while its file is read (then `ready`), undefined where there is none. */
function areaOf(key, ready) {
  const a = parse(key);
  if (!a || !hasAreas() || locked()) return undefined;
  const d = held(fileOf(a), ready);
  return d ? d.features.find((f) => f.properties.t === a.t && f.properties.c === a.c) : null;
}
/** The box of a key's area, for the camera: [[w, s], [e, n]], or null. */
export async function areaBox(key) {
  const a = parse(key);
  if (!a || !hasAreas() || locked()) return null;
  const f = (await doc(fileOf(a))).features.find((x) => x.properties.t === a.t && x.properties.c === a.c);
  if (!f) return null;
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) for (const [x, y] of poly[0]) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  return [[b[0], b[1]], [b[2], b[3]]];
}

// ---- in words -----------------------------------------------------------------------------------------
/** What an area lies in, nearest first: [[kind, name]]. */
function within(q) {
  const T = q.t === 'tk' ? null : taluk(q.k);
  const d = q.d || T?.d;
  return [q.gn ? ['Gram panchayat', q.gn + (q.gm ? `, ${q.gm}` : '')] : null, q.hn ? ['Hobli', q.hn] : null, T ? ['Taluk', T.n] : null, d ? ['District', d] : null].filter(Boolean);
}
const small = (s) => s[0].toLowerCase() + s.slice(1);
/** `seat`: the seat under the pointer. */
export function areaTipHTML(f, seat = null) {
  const q = f.properties;
  return `<span class="tv-pc"><b>${esc(q.n || '')}</b></span><span class="tv-ac">${[NAME[q.t], ...within(q).filter(([k]) => k !== 'District' || q.t === 'tk').map(([k, n]) => `${small(k)} ${esc(n)}`)].join(' · ')}</span>${seat && unit(seat) ? `<span class="tv-ac">${seat.level.toUpperCase()} ${esc(fullName(unit(seat)))}</span>` : ''}`;
}
const km2 = (a) => (a >= 100 ? num(a) : a >= 1 ? a.toFixed(1) : a.toFixed(2));
export function areaCardHTML(st) {
  if (!areasOn(st) || !parse(st.area)) return '';
  const f = areaOf(st.area, () => CTX.act.areasDrawn?.());
  if (f === undefined) return '';
  const close = '<button class="wx" data-area="" title="Close" aria-label="Close">✕</button>';
  if (!f) return `<section class="wcard acard">${close}<p class="note">Loading…</p></section>`;
  const q = f.properties;
  const T = q.t === 'tk' ? taluk(q.c) : null;
  const s = q.t === 'tk' ? null : CTX.rt.areaSeat; const seat = s ? unit(s) : null;   // the seat where the map was pressed
  const count = T ? ['hb', 'gp', 'vl'].map((t) => [MANY[t], T[t]]) : q.v ? [[MANY.vl, q.v]] : [];
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  const rows = [...within(q), ...(q.a ? [['Area', `${km2(q.a)} km²`]] : []), ...count.map(([k, n]) => [cap(k), num(n)])];
  return `<section class="wcard acard">${close}<div class="kicker">${NAME[q.t]}</div><h2 class="title small">${esc(q.n)}</h2>
    <dl>${rows.map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join('')}${seat ? `<dt>${s.level.toUpperCase()}</dt><dd><button class="nm-btn" data-sel="${s.ver}:${s.level}:${s.id}">${esc(seat.name)}</button></dd>` : ''}</dl></section>`;
}
/** The four kinds as buttons; the lit one pressed again turns them off. Under them, what to do when the kind chosen is not drawn yet. */
export function areasDropHTML(st) {
  if (!hasAreas()) return '';
  const wait = areasOn(st) && areaKind(st) !== st.ar;
  return `<div class="seg" role="group" aria-label="Areas">${KINDS.map((k) => `<button data-ar="${k}" class="${st.ar === k ? 'on' : ''}" aria-pressed="${st.ar === k}">${SHORT[k]}</button>`).join('')}</div>${wait ? `<span class="bnote">Zoom in to see ${MANY[st.ar]}</span>` : ''}`;
}
