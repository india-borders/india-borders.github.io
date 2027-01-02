// Cities' ward maps (owner, 21 Dec 2026; decision E28), a layer of its own since 25 Dec 2026 (E75): the "Wards" switch in the
//   top bar lays them over whatever is shown (Assembly, Lok Sabha, districts, seats coloured by results) and only the switch
//   takes them away. Every city and town in view shows all its wards; a chosen seat is outlined and never hides any.
//   st.wards: the ward map ("blr_2025") of the place in focus, the one the side panel tells about; null: wards off.
//   st.ward: the chosen ward's key in it. st.wpan: the side panel shows the wards (else the seat or the state). st.wsel: the
//   panel counts only the chosen seat's wards. st.wcol: the council election (year) whose winners colour the place in focus;
//   the places around it take their own newest council's. st.wlines, st.wpc: the level's own lines, and Lok Sabha lines on top.
//   Data: data/<state>/wards/ (pipeline/wards.py), read when first asked for.
//   st.cities: the list of every city with ward maps, in the side panel and as pins on the map (E34, 21 Dec 2026). It opens from
//   "Wards" when no city is in view, the "City wards" part of a state's or India's panel, or the search box;
//   config.json names the cities of each state ({k: key, n: name, m: ward maps, w: wards, b: box, y: council elections}).
import { esc } from '../scales.js';
import { list, unit } from '../data/units.js';
import { getJSON } from '../data/net.js';
import { ensureIndex, partyColour, partyName, fallbackColour } from './results.js';

let CTX = null;
let IDX = null; let idxFor = null; let idxP = null;
const IDXS = new Map();  // state -> its index, also of the states around
const FCS = new Map();   // "<state>/<map>" -> Promise(feature collection)
let shown = null;        // what is drawn: {key: the map in focus, pl: its place, by: its wards by key, all: its features, set: Map(place -> {st, k, n, id, fc, idx})}
let own = { at: '', keys: new Set() };   // the wards of the place in focus that lie in the chosen seat
const NEAR = 9;          // from this zoom on: every place in view is drawn, and a pointer meets wards before seats
const MOST = 90;         // places drawn at once
/* Towns now inside a neighbour's own map (Anand, Pataudi, Kota, Hyderabad): drawn when chosen. */
const WITHIN = new Set([...['karamsad', 'vallabhvidyana'].map((k) => `24/${k}`), '06/haileymandi', '08/kaithoon',
  ...'adibatla badangpet boduppal bollaram dhammaiguda gundlapochampa jalpally jawaharnagar kompally medchal meerpet nagaram peddaamberpet peerzadiguda shamshabad thukkuguda turkayamjal'.split(' ').map((k) => `36/${k}`)]);
let hover = null;
let tok = 0;
const EMPTY = { type: 'FeatureCollection', features: [] };
const isWard = (q) => q.t === 'w' || q.t === 't';
const RES = { GEN: 'General', SC: 'Scheduled Caste', ST: 'Scheduled Tribe', BCA: 'Backward Class A', BCB: 'Backward Class B' };
const T = (...ts) => ['in', ['get', 't'], ['literal', ts]];

export function initWards(ctx) { CTX = ctx; }
export const hasWards = () => !!CTX?.STATE.wards;
const mapsOf = () => (IDX?.cities || []).flatMap((c) => c.maps.map((m) => ({ ...m, city: c, key: `${c.key}_${m.id}` })));
export const wardMap = (key) => (idxFor === CTX.STATE.code ? mapsOf().find((m) => m.key === key) || null : null);
const indexOf = (code) => {
  if (!IDXS.has(code)) IDXS.set(code, getJSON(`data/${code}/wards/index.json`).catch((e) => { IDXS.delete(code); throw e; }));
  return IDXS.get(code);
};
/** The wards are on the map (they rest while two maps are swiped). */
export const wardsOn = (st = CTX.S.get()) => !!st.wards && !st.compare && !st.states && hasWards();
/** The state's list of ward maps. */
export function ensureWardIndex() {
  const code = CTX.STATE.code;
  if (idxFor !== code || !idxP) {
    idxFor = code; IDX = null;
    idxP = indexOf(code).then((d) => { if (idxFor === code) IDX = d; return d; }).catch((e) => { idxP = null; throw e; });
  }
  return idxP;
}
/** The smaller towns (22 Dec 2026, E43): a list of its own, read once the page stands, then part of every state's cities ({..., t: 1}). */
let townsP = null;
export const ensureTowns = () => (townsP ??= getJSON('data/IN/wards/towns.json').then((d) => {
  for (const s of CTX.cfg.states) if (d[s.code]) s.wards = [...(s.wards || []), ...d[s.code].map(([k, n, y, w, b, ys]) => ({ k, n, m: [y].flat(), w, b, ...(ys ? { y: ys } : {}), t: 1 }))];
  CTX.view.map.getSource('citypins')?.setData(pinData());
  CTX.act.townsReady();
  nearWards();
}).catch((e) => { townsP = null; console.warn('the list of towns could not be read', e); }));
/** Every city with ward maps: [{state, c}], the state shown first, then by the state's name. */
export const cityStates = () => CTX.cfg.states.filter((s) => s.wards?.length).sort((a, b) => (b.code === CTX.STATE.code) - (a.code === CTX.STATE.code) || a.name.localeCompare(b.name));
const cityCount = () => CTX.cfg.states.reduce((n, s) => n + (s.wards?.length || 0), 0);
export const findCity = (code, key) => CTX.cfg.states.find((s) => s.code === code)?.wards?.find((c) => c.k === key) || null;
const newestOf = (c) => `${c.key}_${c.maps[c.maps.length - 1].id}`;
/** The ward map to open at once: the city or town holding most of the chosen seat's ward ground, else the one nearest to the
 *  seat; with no seat, the one in the middle of the map or nearest to it, once zoomed in; else the state's only city.
 *  {key, far: nothing of it lies in the seat}, or null: the visitor picks one from the list. */
export async function firstWardMap(sel, centre, zoom) {
  const cs = IDX?.cities || [];
  if (!cs.length) return null;
  const box = (c) => c.maps[c.maps.length - 1].bbox;
  const off = (c, b) => { const x = box(c); return Math.hypot(Math.max(0, x[0] - b[2], b[0] - x[2]), Math.max(0, x[1] - b[3], b[1] - x[3])); };
  const mid = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  const nearest = (b) => { const m = mid(b); const d = (c) => Math.hypot(mid(box(c))[0] - m[0], mid(box(c))[1] - m[1]); return [...cs].sort((a, c) => off(a, b) - off(c, b) || d(a) - d(c))[0]; };
  if (sel) {
    const b = unit(sel)?.bbox || CTX.STATE.bbox;
    const at = await Promise.all(cs.filter((c) => !off(c, b)).map(async (c) => {
      const fs = (await within(await ensureMap(newestOf(c)), c, sel)).features;
      const sum = (t) => fs.reduce((n, f) => n + (f.properties.t === t ? areaOf(f.geometry) : 0), 0);
      return { c, w: sum('w'), t: sum('t') };
    }));
    const best = at.sort((x, y) => y.w - x.w || y.t - x.t)[0];
    return best && (best.w || best.t) ? { key: newestOf(best.c), far: false } : { key: newestOf(nearest(b)), far: true };
  }
  if (zoom >= 8.5) return { key: newestOf(nearest([...centre, ...centre])), far: false };
  return cs.length === 1 ? { key: newestOf(cs[0]), far: false } : null;
}
function ensureMap(key, code = CTX.STATE.code) {
  const k = `${code}/${key}`;
  if (!FCS.has(k)) FCS.set(k, getJSON(`data/${code}/wards/${key}.json`).catch((e) => { FCS.delete(k); throw e; }));
  return FCS.get(k);
}
const propsOf = (key) => shown?.by.get(key)?.properties || null;
const scopeKey = (sel) => (sel ? `${sel.ver}:${sel.level}:${sel.id}` : '');
/** The part of a ward map in a chosen seat or district (for counting; the map always shows all of it): a ward with an Assembly seat number belongs by that number, anything
 *  else (an older map's seats, districts, towns, villages) by where its middle lies. No seat chosen: all of it. */
async function within(fc, city, sel) {
  if (!sel) return fc;
  const f = await CTX.act.seatShape(sel);
  const here = (q) => !!f && polysOf(f.geometry).some((r) => inRing(r[0], ...q.lp) && !r.slice(1).some((h) => inRing(h, ...q.lp)));
  const byNo = sel.ver === city.ac_ver && sel.level !== 'dt'
    ? new Set((sel.level === 'ac' ? [unit(sel)] : list(sel.ver, 'ac').filter((a) => a.pc === sel.id)).map((a) => a.no)) : null;
  return { type: 'FeatureCollection', features: fc.features.filter(({ properties: q }) => q.t !== 'c' && (byNo && q.ac ? byNo.has(q.ac) : here(q))) };
}
const ringArea = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return Math.abs(a) / 2; };
const areaOf = (g) => polysOf(g).reduce((t, p) => t + p.reduce((a, r, i) => a + (i ? -1 : 1) * ringArea(r), 0), 0);

const SHAPES = ['wd-fill', 'wd-vline', 'wd-case', 'wd-tline', 'wd-dot', 'wd-line', 'wd-corp', 'wd-sel'];
const NAMES = ['wd-labels', 'wd-names'];
const NONE = ['==', ['get', 'k'], ''];
/** All ward layers on or off at once (clearing a big map's shapes takes a moment longer). */
function show(m, on, labels = on) {
  for (const id of SHAPES) m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  for (const id of NAMES) m.setLayoutProperty(id, 'visibility', on && labels ? 'visible' : 'none');
}

function addLayers(m) {
  if (m.getSource('wards')) return;
  m.addSource('wards', { type: 'geojson', data: EMPTY, tolerance: 0.2 });
  m.addSource('wardnames', { type: 'geojson', data: EMPTY });
  const line = (id, filter, before = 'z-lines') => m.addLayer({ id, type: 'line', source: 'wards', filter, layout: { 'line-join': 'round' }, paint: {} }, before);
  m.addLayer({ id: 'wd-fill', type: 'fill', source: 'wards', filter: T('w', 't', 'v'), paint: {} }, 'z-lines');
  line('wd-vline', T('v'));
  line('wd-case', T('w', 't'));
  line('wd-tline', T('t'));
  line('wd-dot', ['all', T('w'), ['==', ['get', 'a'], 1]]);   // wards whose lines are the least sure: dotted
  line('wd-line', ['all', T('w'), ['!=', ['get', 'a'], 1]]);
  line('wd-corp', T('c'));
  line('wd-sel', NONE, 'z-symbols');   // over the Assembly lines
  const font = [CTX.view.vs ? 'Noto Sans Regular' : 'Noto Sans Medium'];
  m.addLayer({
    id: 'wd-names', type: 'symbol', source: 'wardnames', filter: ['==', ['get', 'big'], 1], maxzoom: 11.6,
    layout: { 'text-field': ['get', 'n'], 'text-font': font, 'text-size': 12, 'text-transform': 'uppercase', 'text-letter-spacing': 0.06, 'text-max-width': 8, 'text-padding': 4 },
    paint: { 'text-halo-width': 1.4 },
  }, 'z-symbols');
  m.addLayer({
    id: 'wd-labels', type: 'symbol', source: 'wardnames', filter: ['!=', ['get', 'big'], 1], minzoom: 11.6,
    layout: { 'text-field': ['get', 'n'], 'text-font': font, 'text-size': ['interpolate', ['linear'], ['zoom'], 11.6, 10, 15, 13], 'text-max-width': 7, 'text-padding': 4, 'symbol-sort-key': ['get', 'r'] },
    paint: { 'text-halo-width': 1.3 },
  }, 'z-symbols');
}

function style(m, st) {
  const p = CTX.view.pal;
  const [col, edge, town, village] = p.ward;
  const w = (a, b, c) => ['interpolate', ['linear'], ['zoom'], 8, a, 11, b, 15, c];
  const key = wardMap(st.wards)?.wins?.includes(st.wcol) ? `w${st.wcol}` : null;
  const hov = ['boolean', ['feature-state', 'hover'], false];
  const paint = !!st.wcol && !st.colour;   // the place in focus by the year chosen, the places around by their newest council election
  const won = key && paint ? [...new Set(shown.all.map((f) => f.properties[key]).filter(Boolean))] : [];
  const here = ['==', ['get', 'pl'], shown.pl];
  const tint = 'rgba(242,196,109,1)';
  const own = won.length ? ['match', ['get', key], ...won.flatMap((x) => [x, colourOf(x, st.wcol)]), tint] : tint;
  m.setPaintProperty('wd-fill', 'fill-color', paint ? ['case', here, own, ['coalesce', ['get', 'cn'], tint]] : tint);
  m.setPaintProperty('wd-fill', 'fill-opacity', paint ? ['case', ['case', here, won.length ? ['has', key] : false, ['has', 'cn']], ['case', hov, 0.85, 0.62], hov, 0.16, 0] : ['case', hov, 0.18, 0]);
  const set = (id, c, width, o = 1) => { m.setPaintProperty(id, 'line-color', c); m.setPaintProperty(id, 'line-width', width); m.setPaintProperty(id, 'line-opacity', o); };
  set('wd-vline', village, w(0.75, 0.75, 1), ['interpolate', ['linear'], ['zoom'], 9, 0, 10.5, 0.55]);
  const calm = ['interpolate', ['linear'], ['zoom'], 9, 0.45, 11.5, 1];   // hundreds of small wards at city scale: lighter
  set('wd-case', edge, w(1.2, 2.4, 4), ['interpolate', ['linear'], ['zoom'], 9, 0.3, 11.5, 0.8]);
  set('wd-tline', town, w(0.75, 1, 1.8), calm);
  set('wd-line', col, w(0.75, 1.1, 2.2), calm);
  set('wd-dot', col, w(0.75, 1.1, 2.2), calm);
  m.setPaintProperty('wd-dot', 'line-dasharray', [1, 1.6]);
  set('wd-corp', col, w(1.5, 2.8, 4.6));
  set('wd-sel', ((paint || st.colour) && p.selection_data) || p.selection, w(2.4, 3.6, 5));
  for (const id of NAMES) { m.setPaintProperty(id, 'text-color', p.label); m.setPaintProperty(id, 'text-halo-color', p.label_halo); }
}

function namePoints(fc) {
  const pt = (n, big, r, c) => ({ type: 'Feature', properties: { n, big, r }, geometry: { type: 'Point', coordinates: c } });
  const out = []; const towns = new Map();
  for (const { properties: q } of fc.features) {
    if (q.t === 'v') continue;
    out.push(pt(q.n || String(q.no), q.t === 'c' ? 1 : 0, q.t === 'w' ? 0 : 1, q.lp));
    if (q.t === 't') { const a = towns.get(q.g) || [0, 0, 0]; towns.set(q.g, [a[0] + q.lp[0], a[1] + q.lp[1], a[2] + 1]); }
  }
  for (const [n, [x, y, k]] of towns) out.push(pt(n, 1, 2, [x / k, y / k]));
  return { type: 'FeatureCollection', features: out };
}

/** A place's features as drawn: its place on each, a number of their own, and the colour of its newest council election. */
function placed({ pl, idx, k, id, fc }, n0, names) {
  const mp = idx?.cities.find((c) => c.key === k)?.maps.find((x) => x.id === id);
  const y = mp?.wins ? Math.max(...mp.wins) : null;
  const out = [];
  for (const f of fc.features) {
    const q = f.properties;
    if (q.t === 't' && names.has(q.g.toLowerCase())) continue;   // a town round the city that has a map of its own
    const w = y && q[`w${y}`];
    out.push({ type: 'Feature', id: n0 + out.length, geometry: f.geometry, properties: { ...q, pl, ...(w ? { cn: colourOf(w, y, idx) } : {}) } });
  }
  return out;
}
/** Put the places chosen on the map. */
function draw(set, focus) {
  const m = CTX.view.map;
  const names = new Set([...set.values()].map((p) => `${p.n}`.toLowerCase()));
  const fs = [];
  for (const p of set.values()) { p.at = fs.length; fs.push(...placed(p, fs.length, names)); p.end = fs.length; }
  m.removeFeatureState({ source: 'wards' }); hover = null;
  const all = fs.slice(focus.at, focus.end);
  shown = { key: `${focus.k}_${focus.id}`, pl: focus.pl, set, fs, all, by: new Map(all.map((f) => [f.properties.k, f])) };
  m.getSource('wards').setData({ type: 'FeatureCollection', features: fs });
  m.getSource('wardnames').setData(namePoints({ features: fs }));
}
/** A place's ward map, read: {pl, st, k, n, id, idx, fc}. */
async function place(st, k, id, n) {
  const [idx, fc] = await Promise.all([indexOf(st).catch(() => null), ensureMap(`${k}_${id}`, st)]);
  return { pl: `${st}/${k}`, st, k, n, id, idx, fc };
}
/** Every city and town in view, those nearest to the middle first: [{st, c}]. */
function inView() {
  const m = CTX.view.map;
  if (m.getZoom() < NEAR) return [];
  const [[w, s], [e, n]] = m.getBounds().toArray(); const px = (e - w) * 0.05; const py = (n - s) * 0.05;
  const cx = (w + e) / 2; const cy = (s + n) / 2;
  const far = ({ c: { b } }) => Math.hypot((b[0] + b[2]) / 2 - cx, (b[1] + b[3]) / 2 - cy);
  const out = [];
  for (const x of CTX.cfg.states) for (const c of x.wards || []) if (c.b[0] < e + px && c.b[2] > w - px && c.b[1] < n + py && c.b[3] > s - py && !WITHIN.has(`${x.code}/${c.k}`)) out.push({ st: x.code, c });
  return out.sort((a, b) => far(a) - far(b)).slice(0, MOST);
}
/** The places around the one in focus: read and drawn as the map moves; kept while they are in view. */
let nearTok = 0;
export async function nearWards() {
  const t = ++nearTok;
  if (!wardsOn() || !shown) return;
  await ensureTowns();
  const want = inView();
  if (t !== nearTok || !shown || !wardsOn() || want.every(({ st, c }) => shown.set.has(`${st}/${c.k}`))) return;
  const got = (await Promise.allSettled(want.map(({ st, c }) => shown.set.get(`${st}/${c.k}`) || place(st, c.k, c.m[c.m.length - 1], c.n)))).filter((r) => r.status === 'fulfilled').map((r) => r.value);
  if (t !== nearTok || !shown || !wardsOn()) return;
  const focus = shown.set.get(shown.pl);
  draw(new Map([focus, ...got.filter((p) => p.pl !== focus.pl)].map((p) => [p.pl, p])), focus);
  const st = CTX.S.get();
  style(CTX.view.map, st);
  CTX.act.wardsNear?.();
}
/** Draw the ward maps (or take them away): called when the place in focus, the base map, the labels or the ward change. */
export async function applyWards() {
  const t = ++tok;
  const m = CTX.view.map;
  let st = CTX.S.get();
  if (!wardsOn(st)) {
    if (shown) { show(m, false); m.removeFeatureState({ source: 'wards' }); m.getSource('wards').setData(EMPTY); m.getSource('wardnames').setData(EMPTY); m.setFilter('wd-sel', NONE); }
    shown = null; hover = null;
    return;
  }
  await Promise.all([ensureWardIndex(), ensureIndex()]);
  if (t !== tok) return;
  st = CTX.S.get();
  const mp = wardMap(st.wards);
  if (!mp) { CTX.S.set({ wards: null, ward: null }); return; }
  const code = CTX.STATE.code; const pl = `${code}/${mp.city.key}`;
  const same = shown?.pl === pl && shown.key === mp.key;
  const focus = same ? shown.set.get(pl) : shown?.set.get(pl)?.id === mp.id ? shown.set.get(pl) : await place(code, mp.city.key, mp.id, mp.city.name);
  if (t !== tok) return;
  addLayers(m);
  if (!same) {
    const had = shown?.set.get(pl) === focus;   // a neighbour already on the map takes the focus: nothing is drawn again
    if (had) { const all = shown.fs.slice(focus.at, focus.end); shown = { ...shown, key: mp.key, pl, all, by: new Map(all.map((f) => [f.properties.k, f])) }; } else draw(new Map([focus, ...[...(shown?.set.values() || [])].filter((p) => p.pl !== pl)].map((p) => [p.pl, p])), focus);
  }
  const at = `${mp.key}|${scopeKey(st.sel)}`;
  if (own.at !== at) {
    const keys = st.sel ? new Set((await within(focus.fc, mp.city, st.sel)).features.map((f) => f.properties.k)) : new Set();
    if (t !== tok) return;
    own = { at, keys };
  }
  st = CTX.S.get();
  if (st.ward && !shown.by.has(st.ward)) { CTX.S.set({ ward: null }); st = CTX.S.get(); }
  m.setFilter('wd-sel', st.ward ? ['all', ['==', ['get', 'k'], st.ward], ['==', ['get', 'pl'], pl]] : NONE);
  show(m, true, st.labels);
  style(m, st);
  CTX.act.wardsDrawn?.();
  nearWards();
}
/** The place in focus is off the screen: the one now nearest to the middle, for the city menu ({key}), or null. */
export function focusInView() {
  if (!shown || !wardsOn()) return null;
  const v = inView().filter((x) => x.st === CTX.STATE.code);
  return !v.length || v.some((x) => `${x.st}/${x.c.k}` === shown.pl) ? null : `${v[0].c.k}_${v[0].c.m[v[0].c.m.length - 1]}`;
}
/** The places on the map with wards in a chosen seat: [{key, n}]. */
export function placesIn(sel) {
  if (!shown || !sel) return [];
  const nos = sel.level === 'dt' ? null : new Set((sel.level === 'ac' ? [unit(sel)] : list(sel.ver, 'ac').filter((a) => a.pc === sel.id)).map((a) => a.no));
  return [...shown.set.values()].filter((p) => p.st === CTX.STATE.code && (p.pl === shown.pl ? own.keys.size
    : nos && p.idx?.cities.find((c) => c.key === p.k)?.ac_ver === sel.ver && p.fc.features.some((f) => f.properties.t === 'w' && nos.has(f.properties.ac)))).map((p) => ({ key: `${p.k}_${p.id}`, n: p.n }));
}

// ---- every city: pins on the map ---------------------------------------------------------------------
let pins = false;
const pinData = () => ({ type: 'FeatureCollection', features: CTX.cfg.states.flatMap((s) => (s.wards || []).map((c) => ({ type: 'Feature', properties: { st: s.code, k: c.k, n: c.n, w: c.w, ...(c.t ? { t: 1 } : {}) }, geometry: { type: 'Point', coordinates: [(c.b[0] + c.b[2]) / 2, (c.b[1] + c.b[3]) / 2] } }))) });
/** The pins of the list of cities, on or off; drawn again after the base map changes. */
export function applyCities() {
  const m = CTX.view.map; const st = CTX.S.get();
  if (!st.cities && !m.getSource('citypins')) { pins = false; return; }
  if (!m.getSource('citypins')) {
    const near = ['step', ['zoom'], ['!', ['has', 't']], 5.6, true];   // the smaller towns from a state's view on
    m.addSource('citypins', { type: 'geojson', data: pinData() });
    m.addLayer({ id: 'ct-dot', type: 'circle', source: 'citypins', filter: near, layout: { 'circle-sort-key': ['get', 'w'] }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, ['case', ['has', 't'], 2, 4.5], 8, ['case', ['has', 't'], 4.5, 7]], 'circle-stroke-width': 1.6 } });
    m.addLayer({ id: 'ct-name', type: 'symbol', source: 'citypins', filter: near, layout: { 'text-field': ['get', 'n'], 'text-font': [CTX.view.vs ? 'Noto Sans Regular' : 'Noto Sans Medium'], 'text-size': ['interpolate', ['linear'], ['zoom'], 4, 11.5, 8, 14], 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.7, 'text-justify': 'auto', 'symbol-sort-key': ['-', 0, ['get', 'w']] }, paint: { 'text-halo-width': 1.6 } });
  }
  const p = CTX.view.pal;
  m.setPaintProperty('ct-dot', 'circle-color', p.ward[0]); m.setPaintProperty('ct-dot', 'circle-stroke-color', p.label_halo);
  m.setPaintProperty('ct-name', 'text-color', p.label); m.setPaintProperty('ct-name', 'text-halo-color', p.label_halo);
  for (const id of ['ct-dot', 'ct-name']) m.setLayoutProperty(id, 'visibility', st.cities ? 'visible' : 'none');
  pins = !!st.cities;
}
/** The city whose pin or name is under a screen point: {st, k, n, w}, or null. */
export function cityAt(point) {
  if (!pins) return null;
  const m = CTX.view.map; const r = 5;
  const at = [[point.x - r, point.y - r], [point.x + r, point.y + r]];
  const far = (f) => { const q = m.project(f.geometry.coordinates); return Math.hypot(q.x - point.x, q.y - point.y); };
  const near = m.queryRenderedFeatures(at, { layers: ['ct-dot'] }).sort((a, b) => far(a) - far(b))[0];   // neighbouring cities' pins touch (Mumbai, Thane, Navi Mumbai): the closest
  return (near || m.queryRenderedFeatures(at, { layers: ['ct-name'] })[0])?.properties || null;
}
export const cityTipHTML = (c) => `<span class="tv-pc"><b>${esc(c.n)}</b></span><span class="tv-ac">${c.w} wards</span>`;

/** The ward, town ward or village under a screen point. */
export const wardAt = (point) => (shown && CTX.view.map.getZoom() >= NEAR ? CTX.view.map.queryRenderedFeatures(point, { layers: ['wd-fill'] })[0] || null : null);
export function hoverWard(f) {
  const id = f ? f.id : null;
  if (id === hover) return;
  const m = CTX.view.map;
  if (hover != null) m.setFeatureState({ source: 'wards', id: hover }, { hover: false });
  hover = id;
  if (id != null) m.setFeatureState({ source: 'wards', id }, { hover: true });
}

const inRing = (r, x, y) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  }
  return c;
};
const polysOf = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
/** Another ward map of the same city: the ward there that holds the middle of the ward now chosen. */
export async function sameGround(key) {
  const p = propsOf(CTX.S.get().ward);
  if (!p) return null;
  const fc = await ensureMap(key);
  const f = fc.features.find((g) => g.properties.t === 'w' && polysOf(g.geometry).some((q) => inRing(q[0], ...p.lp) && !q.slice(1).some((h) => inRing(h, ...p.lp))));
  return f?.properties.k || null;
}
export function wardBox(k) {
  const f = shown?.by.get(k);
  return f ? boxOf([f]) : null;
}
function boxOf(fs) {
  if (!fs.length) return null;
  const b = [180, 90, -180, -90];
  for (const f of fs) for (const q of polysOf(f.geometry)) for (const [x, y] of q[0]) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  return b;
}

// ---- words ----------------------------------------------------------------------------------------
const nameOf = (p) => p.n || `Ward ${p.no}`;
const cityOf = (p, mp) => (p.g ? `${mp.city.name} ${p.g}` : mp.city.name);
/** What a ward's own name leaves to say: its number, and the city where the name is only the number. */
const placeOf = (p, mp, city = true) => (p.t === 'v' ? `Village${p.g ? ` · ${p.g}` : ''}` : [p.t === 't' ? p.g : city || p.g || !p.n ? cityOf(p, mp) : '', p.n ? `Ward ${p.no}` : ''].filter(Boolean).join(' · '));
const seatOf = (p, mp) => (p.ac ? list(mp.city.ac_ver, 'ac').find((u) => u.no === p.ac) || null : null);
const lsOf = (seat, mp) => (seat && seat.pc != null ? unit({ ver: mp.city.ac_ver, level: 'pc', id: seat.pc }) || null : null);
const reserved = (p) => `${RES[p.r] || p.r}${p.f ? ' (women)' : ''}`;
const TIE = 'TIE';   // a ward electing several councillors, its top parties level
const NK = 'NK';   // a seat the lists of winners leave out
/** A party's colour in a council election; `pcol`: where a party's colour depends on the year (Shiv Sena before and after 2022). */
const colourOf = (w, y, I = IDX) => (w === TIE ? '#8d877b' : w === NK ? '#d9d4c8' : I?.pcol?.[y]?.[w] || partyColour(w) || I?.parties?.[w]?.[1] || fallbackColour(w));
const wonName = (w) => { if (w === NK) return 'Not known'; const n = partyName(w); return n === w ? IDX?.parties?.[w]?.[0] || w : n; };   // a council's party may have won nothing in the state's own elections
/** A ward's councillors by party in a year, where a ward elects several: [['BJP', 3], ['INC', 1]]; else null. */
const sharesOf = (p, y) => (p[`s${y}`] ? p[`s${y}`].split('|').map((x) => { const i = x.lastIndexOf(':'); return [x.slice(0, i), +x.slice(i + 1)]; }) : null);
/** Who won a ward: the party's name, or each party with its councillors. */
const wonHTML = (p, y) => {
  const s = sharesOf(p, y);
  return s ? s.map(([w, k]) => `${dot(w, y)}<b>${esc(s.length > 1 && w !== NK ? w : wonName(w))}</b> ${k}`).join(' &nbsp;') : `${dot(p[`w${y}`], y)}<b>${esc(wonName(p[`w${y}`]))}</b>`;
};
const dot = (w, y, I) => `<i class="wdot" style="background:${colourOf(w, y, I)}"></i>`;
/** The same in letters, for the hover box: "BJP", "BJP 3 INC 1". */
const wonShort = (p, y, I) => (sharesOf(p, y) || [[p[`w${y}`], 0]]).map(([w, k]) => `${dot(w, y, I)}<b>${esc(w === TIE ? 'Level' : w === NK ? 'Not known' : w)}</b>${k ? ` ${k}` : ''}`).join(' ');

/** The winners of a ward's council elections, the one colouring the map first. */
const winsOf = (p, mp, first = null) => (mp.wins || []).filter((y) => p[`w${y}`]).sort((a, b) => (b === first) - (a === first) || a - b).map((y) => [y, p[`w${y}`]]);

/** The hover box of a ward, of the place in focus or one around it: who won it, its name, its seats. */
export function wardTipHTML(f, under = null) {   // `under`: the seats at the pointer, for a ward that lies in more than one
  const st = CTX.S.get();
  const p = f.properties;
  const at = shown?.set.get(p.pl);
  const city = at?.idx?.cities.find((c) => c.key === at.k);
  const m = city?.maps.find((x) => x.id === at.id);
  if (!m) return '';
  const mp = { ...m, city };
  const id = under?.[city.ac_ver]?.ac;
  const seat = at.st !== CTX.STATE.code ? null : seatOf(p, mp) || (id != null ? list(city.ac_ver, 'ac')[id] : null);   // a state next door: its seats are not the ones shown
  const ls = lsOf(seat, mp);
  const wins = winsOf(p, mp, p.pl === shown.pl ? st.wcol : null);
  return `${wins.length ? `<div class="wtp">${wins.map(([y]) => `<span>${y} ${wonShort(p, y, at.idx)}</span>`).join('')}</div>` : ''}<span class="tv-pc"><b>${esc(nameOf(p))}</b></span><span class="tv-ac">${esc(placeOf(p, mp))}</span>${seat ? `<span class="tv-ac">AC ${esc(seat.name)}${ls ? ` · PC ${esc(ls.name)}` : ''}</span>` : ''}`;
}

function cardHTML(p, mp) {
  const seat = seatOf(p, mp);
  const rows = [
    ...winsOf(p, mp).map(([y]) => [`Council ${y}`, wonHTML(p, y)]),
    seat ? ['AC', `<button class="nm-btn" data-sel="${mp.city.ac_ver}:ac:${seat.id}">${esc(seat.name)}</button>`] : null,
    lsOf(seat, mp) ? ['PC', `<button class="nm-btn" data-sel="${mp.city.ac_ver}:pc:${seat.pc}">${esc(lsOf(seat, mp).name)}</button>`] : null,
    p.r ? ['Reservation', esc(reserved(p))] : null,
  ].filter(Boolean);
  return `<div class="wcard"><button class="wx" data-ward="" title="Close" aria-label="Close">✕</button>
    <div class="kicker">${esc(placeOf(p, mp, false))}</div><h2 class="title small">${esc(nameOf(p))}</h2>
    ${rows.length ? `<dl>${rows.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${b}</dd>`).join('')}</dl>` : ''}</div>`;
}

/** Each party's result in one council election (owner, 23 Dec 2026): a small table under the years. A ward electing one councillor is
 *  one seat; where wards elect several, the councillors each party won and the wards where it won most of them. */
function resultTable(wards, mp, year, head) {   // `head`: what the buttons above do not say
  const n = {}; const led = {}; let several = false;
  const own = wards.filter((q) => q.t === 'w');
  for (const q of own) {
    const s = sharesOf(q, year);
    if (s) several = true;
    for (const [w, k] of s || [[q[`w${year}`] || NK, 1]]) n[w] = (n[w] || 0) + k;
    const lead = q[`w${year}`];
    if (s && lead) led[lead] = (led[lead] || 0) + 1;
  }
  const total = Object.values(n).reduce((a, b) => a + b, 0);
  if (!total || total === (n[NK] || 0)) return '';
  const rows = Object.entries(n).sort((a, b) => (a[0] === NK) - (b[0] === NK) || b[1] - a[1] || a[0].localeCompare(b[0]));
  const pc = (k) => { const x = (100 * k) / total; return x < 1 ? '<1%' : `${Math.round(x)}%`; };
  const name = (w) => { const full = wonName(w); return w === NK ? 'Not known' : full === w ? `<b>${esc(w)}</b>` : `<b>${esc(w)}</b><small>${esc(full)}</small>`; };
  return `<table class="wtable"${head ? '' : ` aria-label="${year}"`}>${head ? `<caption>${esc(head)}</caption>` : ''}
    <thead><tr><th scope="col">Party</th><th scope="col">${several ? 'Councillors' : 'Wards won'}</th>${several ? '<th scope="col">Wards led</th>' : ''}<th scope="col">Share</th></tr></thead>
    <tbody>${rows.map(([w, k]) => `<tr><th scope="row"><div>${dot(w, year)}<span>${name(w)}</span></div></th><td>${k}</td>${several ? `<td>${led[w] || (w === NK ? '' : 0)}</td>` : ''}<td>${pc(k)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><th scope="row">Total</th><td>${total}</td>${several ? `<td>${own.length}</td>` : ''}<td></td></tr></tfoot></table>${several && led[TIE] ? `<p class="note wused">In ${led[TIE]} ward${led[TIE] === 1 ? '' : 's'} the top parties won the same number of councillors, so no party led there.</p>` : ''}`;
}

const andList = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : `${a[0]}`);
/** The city's council elections, always in view: which ward map they were held on, and a button for each year's winners. */
function electionsHTML(wards, mp, st, seat) {
  const on = mp.city.maps.filter((m) => m.wins);
  if (!on.length) return '';
  const many = mp.city.maps.length > 1;
  const held = mp.city.t ? '' : on.map((m) => {   // only where an election's year is not its map's; `moved`: a few of the map's wards had moved a little
    const same = many ? m.wins.filter((y) => !m.moved?.[y] && !String(m.id).startsWith(String(y))) : [];
    return [same.length ? `${andList(same)}: on the ${m.id} ward map.` : '',
      ...m.wins.filter((y) => m.moved?.[y]).map((y) => `${y}: the ${m.id} wards, ${m.moved[y]} of them slightly changed.`)].join(' ').trim();
  }).filter(Boolean).join(' ');
  const year = mp.wins?.includes(st.wcol) ? st.wcol : null;
  const told = year || (mp.wins ? Math.max(...mp.wins) : null);   // the table: the year chosen, else the newest election held on the map shown
  const note = `${esc(held)}${on.some((m) => m.seats) ? ` ${esc(on.find((m) => m.seats).seats)} councillors a ward; coloured by the party with most, grey where level.` : ''}`.trim();
  return `<h2 class="h2 wh">Council elections</h2>
    <div class="rhouse wpaint"><i></i>Colour by winning party</div>
    <div class="ryears nat">${on.flatMap((m) => m.wins).map((y) => `<button data-wcol="${y}" class="${y === year ? 'on' : ''}" aria-pressed="${y === year}" title="${y === year ? 'Clear the colours' : `Who won each ward in ${y}`}">${y}</button>`).join('')}${year ? `<button class="chip mini wclear" data-wcol="${year}">Clear colours</button>` : ''}</div>
    ${told ? resultTable(wards, mp, told, [year || on.flatMap((m) => m.wins).length < 2 ? '' : told, seat?.name].filter(Boolean).join(' · ')) : ''}
    ${note ? `<p class="note wused">${note}</p>` : ''}`;
}

/** "21 of 110 wards", and for a seat reaching past the city ", 215 in 9 nearby towns". */
function countText(wards, mp) {
  const n = wards.filter((q) => q.t === 'w').length;
  const towns = [...new Set(wards.filter((q) => q.t === 't').map((q) => q.g))].sort();
  return `${n} of ${mp.n} wards${towns.length ? `, ${wards.length - n} in ${towns.length > 3 ? `${towns.length} nearby towns` : andList(towns)}` : ''}`;
}

const FEW = 12;   // cities shown as buttons before the way to all of them
const yearsOf = (c) => [c.t && c.m.length < 2 ? '' : c.m.length > 1 ? `maps ${c.m[0]}–${c.m[c.m.length - 1]}` : `map ${c.m[0]}`, c.y ? `council ${c.y.join(', ')}` : ''].filter(Boolean).join(' · ');
const chip = (s, c) => `<button data-city="${s.code}:${c.k}" title="${c.w} wards">${esc(c.n)}</button>`;
/** "City wards" in a state's or India's own panel: its cities one click away, and the way to all of them. */
export function citySectionHTML() {
  const n = cityCount();
  if (!n) return '';
  const own = CTX.STATE.wards || [];
  const big = own.length ? own.slice(0, FEW).map((c) => chip(CTX.STATE, c))
    : CTX.STATE.national ? cityStates().flatMap((s) => s.wards.map((c) => [c.w, chip(s, c)])).sort((a, b) => b[0] - a[0]).slice(0, 10).map((x) => x[1]) : [];
  const here = CTX.STATE.national ? '' : own.length ? '' : `<p class="note">No city of ${esc(CTX.STATE.name)} yet.</p>`;
  return `<h2 class="h2">City wards</h2>${here}<div class="ryears nat cts">${big.join('')}<button class="chip mini callb" data-act="cities">All ${n.toLocaleString('en-IN')} cities and towns</button></div>`;
}
/** The side panel of the list: every city, by state, the state shown first; a word filters cities and states. */
export function citiesPanelHTML(st) {
  const q = st.filter.toLowerCase().trim();
  const S = cityStates();
  const part = S.map((s) => {
    const cs = s.wards.filter((c) => !q || c.n.toLowerCase().includes(q) || s.name.toLowerCase().includes(q));
    const top = q || s === CTX.STATE ? cs : cs.slice(0, FEW);
    return cs.length ? `<div class="rhouse cth">${esc(s.name)}${cs.length > 1 ? ` <small>${cs.length}</small>` : ''}<small class="r">Wards</small></div><div class="rows">${top.map((c) => `<button class="row city" data-city="${s.code}:${c.k}"><span class="nm">${esc(c.n)}<small>${esc(yearsOf(c))}</small></span><span class="vl"><small>${c.w}</small></span></button>`).join('')}</div>${top.length < cs.length ? `<button class="more" data-act="cfilter:${esc(s.name)}">All ${cs.length} of ${esc(s.name)}</button>` : ''}` : '';
  }).join('');
  return `<h1 class="title" style="margin-top:6px">City wards</h1>
    <p class="lede">${cityCount().toLocaleString('en-IN')} cities and towns</p>
    <input class="filter" id="listFilter" placeholder="Filter by city, town or state" value="${esc(st.filter)}">
    ${part || '<div class="note">No match.</div>'}`;
}
/** The city menu beside the line switches, under "Wards" in the top bar. */
export function cityMenuHTML(st) {
  const now = st.wards ? st.wards.split('_')[0] : '';
  const opt = (s, c) => `<option value="${s.code}:${c.k}"${s.code === CTX.STATE.code && c.k === now ? ' selected' : ''}>${esc(c.n)}</option>`;
  return `<label class="wcity"><span class="lw">City</span><select data-citypick aria-label="Choose a city">${now ? '' : '<option value="" selected>Choose a city</option>'}${cityStates().map((s) => `<optgroup label="${esc(s.name)}">${s.wards.filter((c) => !c.t || s === CTX.STATE).map((c) => opt(s, c)).join('')}</optgroup>`).join('')}</select></label>`;
}

/** The side panel while it tells about the wards: the chosen ward's card, the place in focus, its maps by year, its council
 *  elections and the list. The whole city; with a seat chosen, a switch counts only the seat's wards (the map stays whole). */
export function wardsPanelHTML(st) {
  const mp = wardMap(st.wards);
  if (!mp || shown?.key !== mp.key) return '<p class="lede">Loading…</p>';
  const c = mp.city;
  const sel = st.sel && own.at === `${mp.key}|${scopeKey(st.sel)}` && own.keys.size && shown.all.some((f) => f.properties.t === 'w' && !own.keys.has(f.properties.k)) ? unit(st.sel) : null;   // all of it in the seat: nothing to choose
  const seat = sel && st.wsel ? sel : null;
  const all = shown.all.map((f) => f.properties);
  const inSeat = sel ? all.filter((p) => own.keys.has(p.k) && isWard(p)) : [];
  const wards = seat ? inSeat : all.filter((p) => p.t === 'w');
  const p = propsOf(st.ward);
  const q = st.filter.toLowerCase().trim();
  const hit = (x) => !q || String(x.no).toLowerCase() === q || `${x.n || ''} ${x.g || ''}`.toLowerCase().includes(q);
  const rows = wards.filter(hit).sort((a, b) => (a.t === b.t ? 0 : a.t === 'w' ? -1 : 1) || (a.g || '').localeCompare(b.g || '') || parseInt(a.no, 10) - parseInt(b.no, 10) || String(a.no).localeCompare(String(b.no)));
  const lim = st.limit || 60;
  const spread = new Set(wards.map((x) => x.ac)).size > 1;   // one seat for all: not said on every line
  const side = (x) => x.g || (spread && seatOf(x, mp)?.name) || '';
  const row = (x) => `<button class="row${x.k === st.ward ? ' on' : ''}" data-ward="${esc(x.k)}"><span class="rk">${x.no}</span><span class="nm">${esc(nameOf(x))}</span><span class="vl"><small>${esc(side(x))}</small></span></button>`;
  const corps = mp.corps ? ` in ${{ 3: 'three', 5: 'five' }[mp.corps] || mp.corps} corporations` : '';
  const cities = `<div class="ryears nat cts wcts"><button class="chip mini callb" data-act="cities">All ${cityCount().toLocaleString('en-IN')} cities and towns</button>${IDX.cities.slice(0, FEW + 1).filter((x) => x !== c).map((x) => `<button data-wmap="${newestOf(x)}">${esc(x.name)}</button>`).join('')}</div>`;
  const scope = sel ? `<div class="seg sm wscope">${[['0', c.t ? 'Whole town' : 'Whole city'], ['1', `Only in ${esc(sel.name)}`]].map(([v, n]) => `<button data-wsel="${v}" class="${(v === '1') === !!seat ? 'on' : ''}" aria-pressed="${(v === '1') === !!seat}">${n}</button>`).join('')}</div>` : '';
  const from = [mp.body, mp.used].filter(Boolean).join(', ');
  return `${p ? cardHTML(p, mp) : ''}${cities}
    <h1 class="title">${esc(c.name)}</h1>
    <p class="lede">${seat ? esc(countText(wards, mp)) : `${mp.n} wards${corps}`}</p>${scope}
    ${c.maps.length > 1 ? `<h2 class="h2 wh">Ward map</h2><div class="ryears nat">${c.maps.map((m) => `<button data-wmap="${c.key}_${m.id}" class="${m.id === mp.id ? 'on' : ''}" aria-pressed="${m.id === mp.id}" title="${m.n} wards">${esc(m.id)}</button>`).join('')}</div>` : ''}
    ${from || (!c.t && c.maps.length < 2) ? `<p class="note wused">${esc([c.maps.length < 2 && !mp.used ? `${mp.id} map` : '', from].filter(Boolean).join(' · '))}</p>` : ''}
    ${electionsHTML(wards, mp, st, seat)}
    ${wards.length ? `<h2 class="h2">Wards</h2>${wards.length > 12 ? `<input class="filter" id="listFilter" placeholder="Filter by name or number" value="${esc(st.filter)}">` : ''}
    <div class="rows">${rows.slice(0, lim).map(row).join('') || '<div class="note">No match.</div>'}</div>
    ${rows.length > lim ? `<button class="more" data-act="more">Show all ${rows.length}</button>` : ''}` : ''}`;
}
