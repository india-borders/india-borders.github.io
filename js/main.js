/* global h3 */
// Boot + orchestration (structure from India Hex). State lives in the store (store.js); this file
// reacts to it:
//   lines   (which map versions and level are drawn)                -> applyLines()
//   cells   (which hexagons: resolution, selected seat or viewport) -> updateCells()
//   colours (lens values -> scale -> hexagon fills / seat colours)   -> recolour()
//   chrome  (sidebar, controls) re-render from state.
// Map versions come from config (states[].versions); nothing here names a year or a state.
import { createStore, readHash, writeHash } from './store.js';
import { initWards, ensureTowns, hasWards, ensureWardIndex, firstWardMap, wardMap, applyWards, wardAt, hoverWard, wardTipHTML, wardBox, wardsOn, nearWards, focusInView, sameGround, findCity, applyCities, cityAt, cityTipHTML } from './ui/wards.js';
import { initBooths, boothsOn, hasBooths, boothElection, applyBooths, nearBooths, boothAt, boothTipHTML, boothPlace, openPin } from './ui/booths.js';
import { initAreas, areasOn, applyAreas, nearAreas, areaAt, hoverArea, areaTipHTML, areaKey, areaKind, areaBox, isAreaKey } from './ui/areas.js';
import { initHexStore, cellSet, findCell, chunksFor, manifest, values as hexRaw } from './data/hexstore.js';
import { initNet, getJSON } from './data/net.js';
import { loadUnits, fetchUnits, useUnits, unit, list, byNo, fullName, resTag, setResElection, dtVer, dtYear, setDtYear, dtList, hasNow, hasDistricts, hasAssembly } from './data/units.js';
import { initLens, lensOf, hexValues, unitValues, resAvailable, seriesById } from './lens.js';
import { MapView } from './map/view.js';
import { loadVectorStyle } from './map/overlays.js';
import { rampFor, scaleFromValues, colourOf, position, rgba, fmtValue, esc } from './scales.js';
import { initPanel, renderPanel, showCopied } from './ui/panel.js';
import { initFolds } from './ui/folds.js';
import { initColour, paintResults, resultsTipHTML, colouredElection, colourLevel, stopResultsPlay } from './ui/colour.js';
import { idx, ensureIndex, docOf, resetResults, choose } from './ui/results.js';
import { renderBar, initControls, renderLens, updateLegend, renderTimeline, lineKey, refreshControls } from './ui/controls.js';
import { initLock } from './data/lock.js';
import { initSearch, indexSearch } from './ui/search.js';
import { initStates } from './ui/states.js';
import { initStatusBar } from './ui/statusbar.js';
import { initMeasure } from './ui/measure.js';
import { initMenus, toggleMenu } from './ui/menus.js';
const EX = () => import('./ui/exporter.js'); // loaded on first export only

const $ = (s) => document.querySelector(s);

// ---- boot ---------------------------------------------------------------------------------------
const cfg = await fetch('config.json', { cache: 'no-cache' }).then((r) => r.json());
const bootHash = new URLSearchParams(location.hash.slice(1));
{ // a state since divided on this website (Andhra Pradesh, Telangana): a link made before to a seat, election or city of the other part opens that part
  const g = cfg.states.find((s) => s.code === bootHash.get('st'))?.gave;
  const m = g && /^(\w+\.(?:ac|pc))\.(\d+)$/.exec(bootHash.get('s') || '');
  const r = m && g[m[1]];
  const city = g && cfg.states.find((s) => s.code === g.to)?.wards?.find((c) => (bootHash.get('w') || '').startsWith(`${c.k}_`));
  if (g && ((r && +m[2] >= r[0] && +m[2] <= r[1]) || city || (bootHash.get('cl') || '').startsWith(g.cl))) {
    bootHash.set('st', g.to);
    history.replaceState(null, '', `#${bootHash}`);
  }
}
// the state shown: chosen at boot, and replaced in place when another opens (swapState; no page load)
let STATE = cfg.states.find((s) => s.code === bootHash.get('st')) || cfg.states.find((s) => s.code === cfg.defaults.state) || cfg.states[0];
const LOCATE_ON_BOOT = bootHash.get('loc') === '1';   // older links: Find me opened this state
/** A state's older map: the one the landing shows, not an earlier third map (Uttarakhand's 22 seats of 1976). */
function olderOf(s) { return (s.versions.find((v) => v.landing !== false) || s.versions[0]).id; }
/** Per-state settings: value quantisation and years per resolution; each version's line style. */
function applyStateConfig(s) {
  for (const v of cfg.variables) {
    if (s.q?.[v.id]) v.q = s.q[v.id];
    if (s.res_years?.[v.id]) v.res_years = s.res_years[v.id];
  }
  // line styles are configured for the older map ("1976": dashed) and the newer one ("2008": solid); a state's
  // other versions (Assam's 2023 map, say) take the style of their place in the order, or `style` if given
  const old = olderOf(s);
  s.versions.forEach((v) => {
    const role = v.style || (v.id === old ? '1976' : '2008');
    for (const th of Object.values(cfg.palette)) {
      if (!th[v.id] && th[role]) th[v.id] = th[role];
      if (th.casing && !th.casing[v.id] && th.casing[role]) th.casing[v.id] = th.casing[role];
    }
  });
}
applyStateConfig(STATE);
let VERS = STATE.versions.map((v) => v.id);
let VMETA = Object.fromEntries(STATE.versions.map((v) => [v.id, v]));
let PRIMARY = STATE.primary || VERS[VERS.length - 1];
/** The swipe's left side: the older map; where that is also the newest (Arunachal, not redrawn since 1990), the first one. */
const leftOf = () => (olderOf(STATE) === VERS[VERS.length - 1] ? VERS[0] : olderOf(STATE));
let OLD = leftOf();
document.title = cfg.site.title;
let sideW0 = window.innerWidth <= 1000 ? 330 : cfg.ui.sidebar_width || 392;   // a narrow window: more room for the map
try { const w = +localStorage.getItem('borders.sideW'); if (w >= 300 && w <= 720) sideW0 = w; } catch { /* private mode */ }
document.documentElement.style.setProperty('--side-w', `${sideW0}px`);
if (cfg.ui.accent) document.documentElement.style.setProperty('--accent', cfg.ui.accent);
initNet(cfg.cdn, cfg.version, ...['cdn', 'cdnb', 'cdna', 'cdnv'].map((k) => Object.fromEntries(cfg.states.filter((s) => s[k]).map((s) => [s.code, s[k]]))));
await initLock(cfg.booth_lock);
initHexStore(STATE.code);
initLens(cfg);
const [U, vs] = await Promise.all([loadUnits(STATE.code), loadVectorStyle(cfg.overlays.vector_style)]);

const D = cfg.defaults;
const makeDefaults = () => ({
  ver: D.ver === 'newest' ? VERS[VERS.length - 1] : D.ver || 'both',
  level: (D.level || 'ac') === 'ac' && !hasAssembly() ? 'pc' : D.level || 'ac',   // no Assembly: Lok Sabha seats
  res: !cfg.features.hexagons || D.hex === 'off' || D.hex === 'auto' ? (cfg.features.hexagons ? D.hex : 'off') : +D.hex, scope: D.scope || 'view',
  sel: null, hex: null, basemap: D.basemap, overlays: D.overlays || [], var: D.variable || 'none', year: null, mode: 'value',
  from: null, density: false, threeD: false, compare: false, view: null,
  ramp: 'auto', rev: false, breaks: 'quantile', height: cfg.hex.height_default ?? 1.5, heightBy: 'value',
  state: cfg.defaults.state,
  colour: null, colourBy: 'bloc', shade: false,   // results colouring (Feature 7)
  cities: false,   // the list of cities with ward maps, with their pins (E34, 21 Dec 2026)
  dy: 'now',   // the districts shown: today's or those of 2001 (E40)
  states: false,   // the States view: every state as one piece, to pick another (13 Dec 2026)
  wards: null, ward: null, wcol: null, wlines: true, wpc: false, wpan: true, wsel: false,   // the ward maps (ui/wards.js)
  wac: false, wdt: false,   // over wards or booths: the Assembly and the district lines too
  booths: false, be: null, booth: null,   // the polling booths (ui/booths.js)
  ar: null, area: null,   // taluks, hoblis, gram panchayats, villages (ui/areas.js)
});
let DEFAULTS = makeDefaults();
const hash = sanitize(readHash());

function sanitize(h) {
  if (h.dy !== '2001' && h.dy !== 'now') delete h.dy;
  setDtYear(h.dy || 'now');   // before the selection is looked up
  const ok = {
    ver: (v) => (v === 'both' && VERS.length > 1) || VERS.includes(v),   // one map: no "Both"
    level: (v) => (v === 'ac' && hasAssembly()) || v === 'pc' || (v === 'dt' && hasDistricts()),
    res: (v) => v === 'off' || (!!cfg.features.hexagons && (v === 'auto' || cfg.hex.resolutions.includes(v))),
    scope: (v) => v === 'sel' || v === 'view',
    var: (v) => v === 'none' || cfg.variables.some((s) => s.id === v),
    basemap: (v) => cfg.basemaps.some((b) => b.id === v),
    mode: (v) => v === 'value' || v === 'change',
    year: (v) => Number.isFinite(v), from: (v) => Number.isFinite(v),
    view: (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite),
    hex: (v) => !!cfg.features.hexagons && typeof v === 'string' && h3.isValidCell(v),
    sel: (v) => !!v && VERS.includes(v.ver) && !!byNo(v.ver, v.level, v.no),
    breaks: (v) => ['quantile', 'equal', 'log'].includes(v),
    colour: (v) => typeof v === 'string' && /^[a-z]{2}_(ae|ge)\d{4}[a-z]*$/.test(v) && !!STATE.results,
    colourBy: (v) => v === 'bloc' || v === 'party',
    shade: (v) => typeof v === 'boolean',
    states: (v) => typeof v === 'boolean', cities: (v) => typeof v === 'boolean',
    wards: (v) => !!STATE.wards && /^[a-z]+_\d{4}[a-z]*$/.test(v), ward: (v) => !!STATE.wards && typeof v === 'string' && v.length < 60,
    wcol: (v) => Number.isInteger(v), wlines: (v) => typeof v === 'boolean', wpc: (v) => typeof v === 'boolean', wpan: (v) => typeof v === 'boolean', wsel: (v) => typeof v === 'boolean',
    wac: (v) => typeof v === 'boolean', wdt: (v) => typeof v === 'boolean',
    booths: (v) => typeof v === 'boolean', be: (v) => /^[a-z]{2}_(ae|ge)\d{4}[a-z]*$/.test(v), booth: (v) => /^\d\d\.\d+\.[^<>"]{1,14}$/.test(v),
    ar: (v) => !!STATE.areas && ['tk', 'hb', 'gp', 'vl'].includes(v), area: (v) => !!STATE.areas && isAreaKey(v),
    heightBy: (v) => v === 'value' || v === 'class',
    height: (v) => Number.isFinite(v) && v > 0 && v <= 6,
  };
  const out = { ...h };
  delete out.state;   // chosen at boot (STATE); the store holds it so the link keeps it
  for (const [k, test] of Object.entries(ok)) if (k in out && !test(out[k])) delete out[k];
  if (out.overlays) out.overlays = out.overlays.filter((o) => cfg.overlays.groups?.[o] || cfg.overlays.raster?.[o]);
  return out;
}
let theme = D.theme || 'dark';
let sideOff = false;
try { theme = localStorage.getItem('borders.theme') || theme; sideOff = localStorage.getItem('borders.side') === 'off'; } catch { /* private mode */ }
const sel0 = hash.sel ? { ver: hash.sel.level === 'dt' ? dtVer() : hash.sel.ver, level: hash.sel.level, id: byNo(hash.sel.ver, hash.sel.level, hash.sel.no).id } : null;
if (sel0 && !('level' in hash)) hash.level = sel0.level; // a link to a seat opens at that seat's level

const S = createStore({
  ...DEFAULTS, ...hash, sel: sel0, here: null, state: STATE.code,
  opacity: D.opacity ?? 0.55, theme, mask: false, labels: true, outline: true, hexLines: true, lineScale: 1, cbSafe: false,
  panel: 'place', filter: '', limit: 60, listVer: PRIMARY, comparePos: 0.5, side: sideOff,
});

let BBOX = STATE.bbox;
let initView = { bounds: [[BBOX[0], BBOX[1]], [BBOX[2], BBOX[3]]], fitBoundsOptions: { padding: 30 } };
if (hash.view) initView = { zoom: hash.view[0], center: [hash.view[2], hash.view[1]] };
const view = new MapView('map', { cfg, vs, versions: VERS, view: initView });

const ctx = { cfg, S, view, cview: null, rt: { hexHint: '' }, geo: {}, feat: {}, act: {}, STATE, VERS, VMETA, PRIMARY, OLD };
ctx.activeVer = (st = S.get()) => (st.level === 'dt' ? dtVer() : st.ver === 'both' ? PRIMARY : st.ver);
initBooths(ctx);
initAreas(ctx);
initWards(ctx);   // before the top bar is drawn: it asks whether the state has ward maps
window.borders = { S, view, cfg, ctx }; // debug / test hook (tools/shot.py)
const rt = ctx.rt;
let st0Ready = false;

// ---- helpers ------------------------------------------------------------------------------------
const views = () => (ctx.cview ? [view, ctx.cview] : [view]);
const isMobile = () => window.matchMedia('(max-width: 820px)').matches;
const levelOne = (l) => cfg.boundaries.levels[l].short;
let toastTimer;
function toast(msg, { spin = false, ttl = 0 } = {}) {
  const el = $('#toast');
  clearTimeout(toastTimer);
  if (!msg) { el.hidden = true; return; }
  el.innerHTML = `${spin ? '<span class="spin"></span>' : ''}<span>${msg}</span>`;
  el.hidden = false;
  if (ttl) toastTimer = setTimeout(() => { el.hidden = true; }, ttl);
}
function padding() {
  const bar = wardsOn() || S.get().cities ? 160 : 0;   // the top bar with the wards' options under it
  if (isMobile()) return { top: bar || 70, bottom: Math.round(window.innerHeight * 0.5) + 20, left: 20, right: 60 };
  const lens = $('#lens');
  return { top: bar || 90, bottom: 80, left: lens.classList.contains('closed') ? 40 : lens.offsetWidth + 40, right: 70 };
}
/** How long the map takes to move, in ms: to a seat or ward, to a whole state or India, a turn or a tilt. A new click
 *  takes over at once, and people who ask their device for less movement get no movement (MapLibre sees to it). */
const MOVE = { near: 400, far: 600, turn: 300, find: 900 };   // find: Find me, across states
function fit(b, opts = {}) {
  view.map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: padding(), maxZoom: 13.5, duration: MOVE.near, ...opts });
}

/** The middle of the map not covered by panels (on a phone the side panel hides the lower half). */
function openCentre() {
  const p = padding(); const c = view.map.getContainer();
  const q = view.map.unproject([(p.left + c.clientWidth - p.right) / 2, (p.top + c.clientHeight - p.bottom) / 2]);
  return [q.lng, q.lat];
}

// ---- boundaries ---------------------------------------------------------------------------------
const geoLoading = {};
const NAT = cfg.states.find((x) => x.national);
/** Before a state line moved (the seven mandals of Khammam): '_to2014' while the map or the election shown is from then, else ''. Such a map has an outline of its own; the India page's
 * files of then hold only the shapes that differ (pipeline/national.py). */
const before = (st = S.get()) => {
  const e = STATE.national && st.colour ? colouredElection() : null;
  return (STATE.national ? e?.mid || [st.ver, e?.ver].includes(VERS[0]) : VMETA[labelVer(st)]?.outline) ? NAT?.before || '' : '';
};
const natFiles = {};
const natFile = (name, old = '') => {
  const get = (n) => (natFiles[n] ||= getJSON(`data/${NAT.code}/boundaries/${n}.json`).catch((e) => { delete natFiles[n]; throw e; }));
  return old ? Promise.all([get(name), get(name + old)]).then(([fc, was]) => {
    const by = new Map(was.features.map((f) => [f.id, f]));
    return { ...fc, features: fc.features.map((f) => by.get(f.id) || f) };
  }) : get(name);
};
const geoPath = (code, key) => `data/${code}/boundaries/${key.endsWith('_dt') ? (dtYear() === 'now' ? 'districts_now' : 'districts') : key}.json`;
/** A boundary file of the state shown, loaded once; `ahead` is the same file already being read (swapState). */
function ensureGeo(ver, level, ahead = null) {
  const key = `${ver}_${level}`;
  if (!geoLoading[key]) {
    const code = STATE.code;
    const p = (ahead || (STATE.national && level !== 'dt' && ver === VERS[VERS.length - 1] ? natFile(key, before()) : getJSON(geoPath(code, key)))).then((fc) => {
      if (STATE.code !== code || geoLoading[key] !== p) return fc;   // another state, or the other year's districts, opened meanwhile
      ctx.geo[key] = fc;
      ctx.feat[key] = new Map(fc.features.map((f) => [f.id, f]));
      views().forEach((v) => v.setBoundaryData(ver, level, fc));
      return fc;
    });
    geoLoading[key] = p;
  }
  return geoLoading[key];
}
let outlineFC = null;
const outlineReady = Promise.all([getJSON(`data/${STATE.code}/boundaries/outline.json`), view.ready]).then(([fc]) => {
  if (lineShown) return;   // an older map's own line is drawn already
  outlineFC = fc;
  views().forEach((v) => v.setOutline(fc));
});
// every state's outline (the landing's file): other states are drawn and can be clicked (decision U2)
const natOutline = (old = '') => (NAT ? natFile('outline', old) : Promise.resolve(null));
let lineShown = '';   // before() as drawn
/** The state line of the map shown: the state's border, its neighbours and, on the India page, the seats beside it. */
async function applyStateLine(st) {
  const old = before(st); const { code } = STATE;
  if (old === lineShown) return;
  lineShown = old;
  if (STATE.national) for (const l of ['ac', 'pc']) for (const o of [geoLoading, ctx.geo, ctx.feat]) delete o[`${VERS[VERS.length - 1]}_${l}`];
  const nat = await natOutline(old);
  const fc = STATE.national ? nat : await getJSON(`data/${code}/boundaries/outline${old ? `_${labelVer(st)}` : ''}.json`);
  if (lineShown !== old || STATE.code !== code) return;
  outlineFC = fc; natStates = null;
  view.setOutline(fc);
  setOthers(nat);
}
/** The other states' outlines, drawn as whole pieces around the state shown, with their names; every state on the
 * landing (a press opens it) and in the States view (the one shown tinted). */
function setOthers(fc) {
  ctx.others = fc;
  drawOthers();
}
/** A shape's bounding-box area in square degrees (enough to rank states by size), computed once per shape. */
const boxAreas = new WeakMap();
function boxArea(g) {
  if (boxAreas.has(g)) return boxAreas.get(g);
  let x0 = 180, y0 = 90, x1 = -180, y1 = -90;
  const walk = (c) => { if (typeof c[0] === 'number') { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); } else c.forEach(walk); };
  walk(g.coordinates);
  const a = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  boxAreas.set(g, a);
  return a;
}
function drawOthers(st = S.get()) {
  const fc = ctx.others;
  if (!fc) return;
  const all = !!st.states;
  const feats = fc.features.filter((f) => all || STATE.national || f.properties.st !== STATE.code)   // on the landing: every state, to press
    .map((f) => (all && f.properties.st === STATE.code ? { ...f, properties: { ...f.properties, cur: 1 } } : f));
  views().forEach((v) => v.setOthers(feats.length ? { type: 'FeatureCollection', features: feats } : null));
  // names compete for room: the state shown first, then the larger states (else Daman & Diu can crowd out Maharashtra)
  const big = [...feats].sort((a, b) => boxArea(b.geometry) - boxArea(a.geometry)).map((f) => f.properties.st);
  const names = feats.filter((f) => f.properties.lp).map((f) => ({
    type: 'Feature', properties: { n: f.properties.name, r: f.properties.cur ? 0 : 1 + big.indexOf(f.properties.st) },
    geometry: { type: 'Point', coordinates: f.properties.lp },
  }));
  views().forEach((v) => v.setStateNames(names, all));
}
if (STATE.national) outlineReady.then(() => { ctx.others = outlineFC; drawOthers(); });
else if (NAT) Promise.all([natOutline(), view.ready]).then(([fc]) => { if (!lineShown) setOthers(fc); }).catch(() => {});
const shownVers = (st) => (st.compare ? [OLD] : st.ver === 'both' ? VERS : [st.ver]);
const labelVer = (st) => (st.compare ? OLD : ctx.activeVer(st));

/** Lines and labels for the current version, level and swipe state (both views). */
function applyLines() {
  const st = S.get();
  applyStateLine(st).catch((e) => console.error(e));
  views().forEach((v) => v.setStatesMode(st.states));
  const dt = st.level === 'dt';   // districts: their lines, with the chosen map's Assembly lines faint underneath
  view.setLines({ level: st.level, dtVer: dtVer(), subtle: STATE.national ? (st.colour ? 0.4 : 0.3) : 1, vers: Object.fromEntries(VERS.map((v) => [v, shownVers(st).includes(v)])), outline: st.outline, noLines: layered(st) && !st.wlines, pcBold: layered(st) && lineOn(st, 'ac') && lineOn(st, 'pc'), pcOver: pcOver(st), acOver: layered(st) && st.wac, dtOver: layered(st) && st.wdt && hasDistricts() });
  applyNatSplit(st);
  if (ctx.cview) {
    const right = VERS[VERS.length - 1];
    const cl = dt ? 'ac' : st.level;
    ctx.cview.setLines({ level: cl, vers: Object.fromEntries(VERS.map((v) => [v, v === right])), outline: st.outline });
    ctx.cview.setLabels(list(right, cl), cfg.boundaries.levels[cl].label_minzoom, st.labels, (u) => u.name);
  }
  return Promise.all([...VERS.map((v) => ensureGeo(v, dt ? 'ac' : st.level)), ...(dt ? [ensureGeo(dtVer(), 'dt')] : []), ...(st.level !== 'pc' && pcOver(st) ? VERS.map((v) => ensureGeo(v, 'pc')) : []),
    ...(layered(st) && st.wac && st.level === 'pc' ? VERS.map((v) => ensureGeo(v, 'ac')) : []), ...(layered(st) && st.wdt && !dt && hasDistricts() ? [ensureGeo(dtVer(), 'dt')] : [])]);
}

/**
 * The landing's Lok Sabha colouring in a year when some states voted on their older map (Assam and J&K until 2019):
 * the states of each map, as a set of the older map's states; null otherwise.
 */
let natSplitOn = false;
function natOld(st) {
  if (!STATE.national || !st.colour || st.ver !== 'both' || !['pc', 'ac'].includes(st.level)) return null;
  const e = colouredElection();
  if (!e?.national || e.ver !== 'both') return null;
  return new Set(Object.entries(e.roles || {}).filter(([, r]) => r === VERS[0]).map(([c]) => c));
}
/** Labels for the map shown; on the landing in such a year, each state's lines and labels on its election's map only. */
function applyNatSplit(st = S.get()) {
  const old = natOld(st);
  if (STATE.national && (old || natSplitOn)) {
    const inOld = ['in', ['get', 'st'], ['literal', old ? [...old] : []]];
    views().forEach((v) => v.setStateFilter(old ? { [VERS[0]]: inOld, [VERS[VERS.length - 1]]: ['!', inOld] } : null));
  }
  natSplitOn = !!old;
  const lvl = st.level;
  const L = old
    ? [...list(VERS[VERS.length - 1], lvl).filter((u) => !old.has(u.st)), ...list(VERS[0], lvl).filter((u) => old.has(u.st))]
    : list(labelVer(st), lvl);
  view.setLabels(L, cfg.boundaries.levels[lvl].label_minzoom, st.labels && !st.cities, (u) => u.name);   // the list of cities names its cities
}
/** Lead mode (a Lok Sabha election on Assembly seats): the version whose Lok Sabha lines go over the segments. */
function leadOver(st = S.get()) {
  const e = st.colour ? colouredElection() : null;
  return e && e.house === 'LS' && colourLevel(e, st) === 'ac' ? e.ver : null;
}
/** The map version whose Lok Sabha lines go over the Assembly level: lead mode, or the switch beside the wards (E31). */
const pcOver = (st = S.get()) => (layered(st) && st.wpc ? 'both' : leadOver(st));
/** Wards, booths or areas lie over the map: each level's lines can be switched on or off by itself. */
const layered = (st = S.get()) => wardsOn(st) || boothsOn(st) || areasOn(st);
const lineOn = (st, l) => (l === st.level ? st.wlines : st[{ ac: 'wac', pc: 'wpc', dt: 'wdt' }[l]]);
/** The seat under the pointer on the map shown, for an area's box and card: {ver, level, id}, or null. */
function seatUnder(at, st) {
  const v = st.ver === 'both' ? PRIMARY : st.ver; const level = st.level === 'pc' ? 'pc' : 'ac';
  const id = at[v]?.[level];
  return id == null ? null : { ver: v, level, id };
}
/** The map under the pointer: while the landing shows each state on its own election's map, the one drawn there. */
function pickVer(st, p) {
  if (natSplitOn && st.ver === 'both') {   // the map the seat's state is drawn on in this year (not just any hit)
    const old = natOld(st);
    for (const v of [...VERS].reverse()) {
      const id = p.at[v]?.[st.level];
      if (id == null) continue;
      if (!old || (v === VERS[0]) === old.has(list(v, st.level)[id]?.st)) return v;
    }
  }
  return labelVer(st);
}

// ---- cells ---------------------------------------------------------------------------------------
let cellTok = 0;
function viewBBox(pad = 0.08) {
  const b = view.map.getBounds();
  const w = b.getWest(); const e = b.getEast(); const s = b.getSouth(); const n = b.getNorth();
  const dx = (e - w) * pad; const dy = (n - s) * pad;
  return [w - dx, s - dy, e + dx, n + dy];
}
function autoResForView() {
  const z = view.map.getZoom();
  let res = null;
  for (const [r, minz] of Object.entries(cfg.hex.auto_zoom)) if (z >= minz && cfg.hex.resolutions.includes(+r)) res = Math.max(res ?? 0, +r);
  return res;
}
function autoResForUnit(u) {
  const max = cfg.hex.auto_max_cells || 90000;
  for (const r of [...cfg.hex.resolutions].sort((a, b) => b - a)) if ((u.h8 || 0) / 7 ** (8 - r) <= max) return r;
  return cfg.hex.resolutions[0];
}
const selField = (sel) => `${sel.ver}.${sel.level}`;

async function updateCells() {
  const t = ++cellTok;
  const st = S.get();
  rt.notice = '';
  if (st.res === 'off') { ctx.cs = null; rt.hexHint = ''; rt.shownRes = null; return recolour(); }
  const lens = lensOf(st);
  const u = st.sel ? unit(st.sel) : null;
  const useView = st.scope === 'view' || !u || u.hidden;
  let res; let cs = null;
  const fallback = (r) => { let x = r; while (x > cfg.hex.resolutions[0] && !resAvailable(lens, x)) x--; return x; };
  const viewRes = useView ? (st.res === 'auto' ? autoResForView() : st.res) : null;
  if (useView && viewRes == null) rt.notice = 'zoom in for hexagons';
  if (useView && viewRes != null) {
    res = fallback(viewRes);
    const bb = viewBBox();
    const m = await manifest(res);
    const est = (await chunksFor(res, bb)).length * (m.n / m.parents.length);
    if (est <= cfg.hex.max_cells_view) {
      toast(`Loading H${res} hexagons…`, { spin: true });
      cs = await cellSet(res, bb, { clip: viewBBox(0.15) });
    } else rt.notice = `zoom in for H${res}`;
  }
  if (!cs && u && !u.hidden) {
    res = fallback(st.res === 'auto' ? autoResForUnit(u) : st.res);
    while (res > cfg.hex.resolutions[0] && (u.h8 || 0) / 7 ** (8 - res) > cfg.hex.max_cells_selection) {
      res--; rt.notice = `${u.name} is too large for H${st.res} · showing H${res}`;
    }
    toast(`Loading H${res} hexagons for ${esc(u.name)}…`, { spin: true });
    cs = await cellSet(res, u.bbox, { filter: { field: selField(st.sel), id: st.sel.id } });
  }
  if (t !== cellTok) return;
  toast('');
  ctx.cs = cs;
  rt.shownRes = cs ? cs.res : null;
  if (cs && !cs.n && u) rt.notice = `no H${cs.res} cell has its centre in ${u.name}; try a finer level`;
  rt.hexHint = cs && cs.n ? `H${cs.res} · ${cs.n.toLocaleString('en-IN')} cells` : rt.notice;
  if (cs && cs.n && rt.notice) rt.hexHint = `H${cs.res} · ${cs.n.toLocaleString('en-IN')} · ${rt.notice}`;
  await recolour();
}
let cellTimer;
const updateCellsSoon = (ms = 200) => { clearTimeout(cellTimer); cellTimer = setTimeout(updateCells, ms); };

// ---- colouring ------------------------------------------------------------------------------------
let colTok = 0;
let ver = 0;

function inSelMask(cs, st) {
  if (!st.sel) return null;
  const f = cs.f[selField(st.sel)];
  if (!f) return null;
  const m = new Uint8Array(cs.n);
  for (let i = 0; i < cs.n; i++) m[i] = f[i] === st.sel.id ? 1 : 0;
  return m;
}

function fills(vals, sc, cs, st, mask) {
  const out = new Uint8Array(cs.n * 4);
  const a1 = Math.round(st.opacity * 255);
  const a0 = Math.round(st.opacity * 255 * 0.32);
  for (let i = 0; i < cs.n; i++) {
    const c = vals ? colourOf(vals[i], sc) : null;
    if (!c) { out[4 * i + 3] = 0; continue; }
    const [r, g, b] = rgba(c);
    let a = mask && !mask[i] ? a0 : a1;
    if (sc.faintFirst && vals[i] < sc.breaks[0]) a = Math.round(a * 0.3);
    out[4 * i] = r; out[4 * i + 1] = g; out[4 * i + 2] = b; out[4 * i + 3] = a;
  }
  return out;
}

/**
 * 0..1 height of a value. "value": in proportion to the value (capped at the 99.5th percentile of what is
 * shown, so one outlier cannot flatten the rest) - differences read as they are; "class": by colour class.
 */
function heightFn(pool, sc, st) {
  if (st.heightBy === 'class') return (v) => position(v, sc);
  const a = [];
  for (const x of pool) if (Number.isFinite(x)) a.push(Math.abs(x));
  a.sort((x, y) => x - y);
  const top = a.length ? a[Math.min(a.length - 1, Math.floor(a.length * 0.995))] || a[a.length - 1] : 1;
  return (v) => (Number.isFinite(v) && top > 0 ? Math.min(1, Math.abs(v) / top) : 0);
}

function elevations(vals, sc, cs, st, pool) {
  const k = { 6: 2.2, 7: 1.4, 8: 1 }[cs.res] || 1;
  const f = heightFn(pool, sc, st);
  const e = new Float32Array(cs.n);
  const scale = cfg.hex.extrude_scale * k * st.height;
  for (let i = 0; i < cs.n; i++) e[i] = Number.isFinite(vals[i]) ? 20 + f(vals[i]) * scale : 0;
  return e;
}

async function paint(v, lens, st, cver) {
  const cs = ctx.cs;
  const mask = cs ? inSelMask(cs, st) : null;
  const vals = cs && !lens.none ? await hexValues(cs, lens) : null;
  const uvals = !lens.none && !vals ? unitValues(cver, st.level, lens) : null;
  return (shared) => {
    let sc = null; let scopeLabel = ''; let coverage = null;
    const ramp = rampFor(lens, st.cbSafe, st.ramp, st.rev);
    if (vals) {
      let fin = 0; let n = 0;
      for (let i = 0; i < cs.n; i++) if (!mask || mask[i]) { n++; if (Number.isFinite(vals[i])) fin++; }
      coverage = { fin, n };
      let pool = vals;
      if (mask) { pool = []; for (let i = 0; i < vals.length; i++) if (mask[i]) pool.push(vals[i]); }
      sc = shared || scaleFromValues(pool, lens, ramp, st.breaks) || scaleFromValues(vals, lens, ramp, st.breaks);
      scopeLabel = st.sel ? unit(st.sel).name : 'the hexagons in view';
      v.setHexes({ cs, fill: fills(vals, sc, cs, st, mask), elev: st.threeD ? elevations(vals, sc, cs, st, pool) : null, threeD: st.threeD, lines: st.hexLines, version: ++ver });
      v.setUnitColours(cver, st.level, null);
    } else {
      v.setHexes({ cs, fill: null, elev: null, threeD: false, lines: true, version: ++ver });
      if (uvals) {
        sc = shared || scaleFromValues(Array.from(uvals), lens, ramp, st.breaks);
        scopeLabel = st.level === 'dt' ? (dtYear() === 'now' ? 'today’s districts' : 'the 2001 districts') : `${cfg.boundaries.levels[st.level].label} seats, ${VMETA[cver].label}`;
        const colours = new Map();
        const heights = st.threeD ? new Map() : null;
        const f = st.threeD && sc ? heightFn(Array.from(uvals), sc, st) : null;
        if (sc) {
          list(cver, st.level).forEach((u) => {
            const c = colourOf(uvals[u.id], sc);
            if (!c) return;
            colours.set(u.id, c);
            if (heights) heights.set(u.id, 50 + f(uvals[u.id]) * cfg.hex.extrude_scale * 4 * st.height);
          });
        }
        v.setUnitColours(cver, st.level, colours, heights);
      } else v.setUnitColours(cver, st.level, null);
    }
    return { sc, scopeLabel, coverage };
  };
}

async function recolour() {
  const t = ++colTok;
  const st = S.get();
  if (st.colour) {   // Feature 7: the seats take their winners' colours
    const ok = await paintResults(view);
    if (t !== colTok) return;
    if (ok) { rt.legend = null; if (STATE.national) { if (before() !== lineShown) applyLines().catch((e) => console.error(e)); else applyNatSplit(); } view.setLines({ pcOver: pcOver() }); updateLegend(); renderTimeline(); renderPanel(); return; }
  }
  setResElection(null);
  rt.resLegend = null;
  if (STATE.national && before() !== lineShown) applyLines().catch((e) => console.error(e)); else if (natSplitOn) applyNatSplit();
  if (view.shown?.pcOver) view.setLines({ pcOver: pcOver() });
  views().forEach((v) => v.setFillOpacity(st.opacity));
  const lens = lensOf(st);
  const applyMain = await paint(view, lens, st, labelVer(st));
  const applyCmp = ctx.cview ? await paint(ctx.cview, lens, st, VERS[VERS.length - 1]) : null;
  if (t !== colTok) return;
  const { sc, scopeLabel, coverage } = applyMain();
  if (applyCmp) applyCmp(ctx.cs ? sc : null);
  rt.legend = { sc, lens, scopeLabel, coverage };
  updateLegend();
  renderPanel();
}

// ---- selection ------------------------------------------------------------------------------------
const CP_MIN = 0.01; // counterparts drawn when they hold at least 1% of the seat's people
async function showSelection() {
  const st = S.get();
  if (!st.sel) { views().forEach((v) => { v.setSelection(null, false); v.setCounterparts(null); }); return; }
  const { ver: sv, level, id } = st.sel;
  const u = unit(st.sel);
  await ensureGeo(sv, level);
  rt.selFeat = ctx.feat[`${sv}_${level}`]?.get(id) || null;
  views().forEach((v) => v.setSelection(rt.selFeat, st.mask, lensOf(st).none && !st.wards, !!st.colour));   // no tint over the wards
  views().forEach((v) => v.setCounterparts(null));
  void u; void CP_MIN;
  await showSegments();
}

/** A selected Lok Sabha seat shows its Assembly segments' lines and names, in the map's own Assembly style. */
async function showSegments() {
  const st = S.get();
  if (!st.sel || st.sel.level !== 'pc' || STATE.national) { views().forEach((v) => v.setSegments(null)); return; }
  const { ver: sv, id } = st.sel;
  await ensureGeo(sv, 'ac');
  if (S.get().sel !== st.sel) return;
  const acs = list(sv, 'ac').filter((a) => a.pc === id && !a.hidden);
  const feats = acs.map((a) => ctx.feat[`${sv}_ac`].get(a.id)).filter(Boolean);
  views().forEach((v) => v.setSegments(feats, sv, acs));
}

/** Outline one seat crisply while its row in the panel is hovered (decision O2); null clears it. */
let previewTok = 0;
async function preview(v, level, id) {
  const t = ++previewTok;
  if (id == null || id < 0) { views().forEach((w) => w.setCounterparts(null)); return; }
  await ensureGeo(v, level);
  if (t !== previewTok) return;
  const f = ctx.feat[`${v}_${level}`]?.get(id);
  views().forEach((w) => w.setCounterparts(f ? [f] : null));
}

function select(sv, level, id, { fly = true } = {}) {
  if (STATE.national) {   // the landing's search: open the seat (or district) in its own state, same level and map choice
    const u = list(sv, level)[id];
    if (!u) return;
    const target = cfg.states.find((x) => x.code === u.st);
    const e = S.get().colour ? colouredElection() : null;   // the landing's colouring opens the state coloured the same
    const tver = level === 'dt' ? target.versions[target.versions.length - 1].id : e?.mid?.[u.st] || u.sv;
    const r = e?.national ? docOf(level === 'ac' ? `${e.key}_ac` : e.key)?.[level]?.[sv]?.[String(u.no)] : null;
    ctx.act.openState(u.st, `${tver}.${level === 'dt' && dtYear() === 'now' ? 'dn' : level}.${u.pno}`, { ...(e?.national ? { m: tver, cl: r?.k || null } : {}), box: u.bbox || null });
    return;
  }
  if (level === 'dt') sv = dtVer();   // districts live under one version (their links and hexagon field)
  const st = S.get();
  const patch = { sel: { ver: sv, level, id }, hex: null, here: null, filter: '', panel: 'place', states: false, cities: false, ward: null, wpan: false, wsel: false, booth: null, area: null };   // the wards and booths stay on the map
  if (level !== 'dt' && st.ver !== 'both' && st.ver !== sv && !st.compare) patch.ver = sv;
  if (st.level !== level) patch.level = level;
  S.set(patch);
  const u = list(sv, level)[id];
  const box = u.bbox || (u.pc != null ? list(sv, 'pc')[u.pc].bbox : null);
  if (fly && box) fit(box);
  if (isMobile()) $('#side').classList.remove('peek');
}

function clearSelection() {
  S.set({ sel: null, hex: null, here: null, panel: 'place', filter: '', states: false, cities: false, ward: null, wpan: false, wsel: false, booth: null, area: null });
  fit(BBOX, { maxZoom: 8 });
}

// ---- hexagon card ----------------------------------------------------------------------------------
const hexInfoCache = new Map();
async function hexInfo(h3id) {
  if (hexInfoCache.has(h3id)) return hexInfoCache.get(h3id);
  const c = await findCell(h3id);
  if (!c) return null;
  const cs = { res: c.res, n: 1, parts: [{ c: c.chunk, idx: [c.i] }], area: h3.cellArea(h3id, 'km2') };
  const [lat, lng] = h3.cellToLatLng(h3id);
  const vars = {};
  await Promise.all(cfg.variables.map(async (s) => {
    vars[s.id] = await Promise.all(s.years.map(async (y) => { const v = await hexRaw(cs, s, y); return v ? v[0] : NaN; }));
  }));
  const info = { ...c, area: cs.area, lat, lng, vars };
  hexInfoCache.set(h3id, info);
  return info;
}

async function goToHex(h3id) {
  const c = await findCell(h3id);
  if (!c) { toast(`That hexagon is not in ${STATE.name} (H6–H8 cells only)`, { ttl: 4000 }); return; }
  S.set({ hex: h3id, here: null });
  const [lat, lng] = h3.cellToLatLng(h3id);
  view.map.flyTo({ center: [lng, lat], zoom: { 6: 10, 7: 11.5, 8: 13.5 }[c.res] });
}

// ---- swipe: the first version on the left, the last on the right ------------------------------------
async function setCompare(on) {
  const mapB = $('#mapB');
  if (on && !ctx.cview) {
    mapB.hidden = false;
    const c = view.map.getCenter();
    // registered only once its style exists, so boundary files arriving meanwhile don't hit it
    const cv = new MapView('mapB', { cfg, vs, versions: VERS, interactive: false, view: { center: [c.lng, c.lat], zoom: view.map.getZoom(), pitch: view.map.getPitch(), bearing: view.map.getBearing() } });
    await cv.ready;
    ctx.cview = cv;
    for (const [key, fc] of Object.entries(ctx.geo)) { const [v, l] = key.split('_'); ctx.cview.setBoundaryData(v, l, fc); }
    if (outlineFC) ctx.cview.setOutline(lineShown ? await getJSON(`data/${STATE.code}/boundaries/outline.json`) : outlineFC);   // the newest map's
    view.map.on('move', syncCompare);
    $('#swipe').hidden = false;
    for (const [side, v] of [['left', OLD], ['right', VERS[VERS.length - 1]]]) {
      const tag = document.createElement('div');
      tag.className = `side-tag ${side}`;
      tag.innerHTML = `${lineKey(v)}${esc(VMETA[v].label)}`;
      $('#stage').appendChild(tag);
    }
    mirror();
    positionSwipe();
  } else if (!on && ctx.cview) {
    view.map.off('move', syncCompare);
    ctx.cview.map.remove();
    ctx.cview = null;
    mapB.hidden = true;
    $('#swipe').hidden = true;
    document.querySelectorAll('.side-tag').forEach((e) => e.remove());
  }
  applyLines();
  recolour();
}
function syncCompare() {
  if (!ctx.cview) return;
  const m = view.map;
  ctx.cview.map.jumpTo({ center: m.getCenter(), zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch() });
}
function positionSwipe() {
  const pct = S.get().comparePos * 100;
  $('#mapB').style.clipPath = `inset(0 0 0 ${pct}%)`;
  $('#swipe').style.left = `${pct}%`;
  const l = $('.side-tag.left'); const r = $('.side-tag.right');
  if (l) l.style.left = `calc(${pct}% - ${l.offsetWidth + 12}px)`;
  if (r) r.style.left = `calc(${pct}% + 12px)`;
}
function mirror() {
  const cv = ctx.cview;
  if (!cv) return;
  const st = S.get();
  cv.setBasemap(cfg.basemaps.find((b) => b.id === st.basemap) || cfg.basemaps[0]);
  cv.setOverlays(effectiveOverlays(st, st.basemap));
  cv.setFillOpacity(st.opacity);
  cv.setLineScale(st.lineScale);
  cv.setSelection(st.sel ? rt.selFeat : null, st.mask, lensOf(st).none, !!st.colour);
  cv.setHexSelection(st.hex);
  applyLines();
}

function effectiveOverlays(st, bmId) {
  const off = cfg.basemaps.find((b) => b.id === bmId)?.overlays_off || [];
  return st.overlays.filter((o) => !off.includes(o));
}

// ---- actions used by UI modules ------------------------------------------------------------------
ctx.act = {
  /** The districts of the other year (E40): the same district, or the one that holds most of its people, stays chosen. */
  districtYear(y, id = null) {
    const st = S.get();
    if (y === dtYear()) { if (id != null) select(dtVer(), 'dt', id); return; }
    const key = `${dtVer()}_dt`;
    const u = st.sel?.level === 'dt' ? unit(st.sel) : null;
    const to = u ? ((y === 'now' ? u.now : u.was) || []).find((r) => r[0] >= 0)?.[0] ?? null : null;
    setDtYear(y);
    for (const o of [geoLoading, ctx.geo, ctx.feat]) delete o[key];
    rt.selFeat = null; hover = null;
    S.set({ dy: y, level: 'dt', filter: '', limit: 60, ...(u ? { sel: to != null ? { ver: dtVer(), level: 'dt', id: to } : null } : {}) });
    if (id != null) select(dtVer(), 'dt', id);
  },
  select, clearSelection, goToHex, hexInfo, toast, preview,
  resize() { views().forEach((v) => v.map.resize()); },
  prefetchYear(y) { const st = S.get(); if (ctx.cs) hexValues(ctx.cs, lensOf(st, { year: y })).catch(() => {}); },
  async tool(id) {
    const st = S.get();
    const m = view.map;
    if (id === 'zin') m.zoomIn();
    else if (id === 'zout') m.zoomOut();
    else if (id === 'home') clearSelection();
    else if (id === 'full') { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.(); }
    else if (id === '3d') S.set({ threeD: !st.threeD });
    else if (id === 'compare') S.set({ compare: !st.compare });
    else if (id === 'png') {
      toast('Preparing image…', { spin: true });
      const lens = lensOf(st);
      const place = st.sel ? `${fullName(unit(st.sel))} (${VMETA[st.sel.ver].label})` : STATE.name;
      const what = st.compare ? `${VMETA[OLD].label} | ${VMETA[VERS[VERS.length - 1]].label}` : st.ver === 'both' ? (VERS.length > 2 ? 'all maps' : VERS.map((v) => VMETA[v].label).join(' and ')) : VMETA[st.ver].label;
      await (await EX()).png(ctx, { title: lens.none ? place : `${place}: ${lens.title}`, subtitle: `${st.level === 'dt' ? (dtYear() === 'now' ? 'Districts today' : 'Districts, 2001') : `${cfg.boundaries.levels[st.level].label} seats`}, ${what}${ctx.cs ? ` · H${ctx.cs.res} hexagons` : ''} · ${new Date().toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' })}` });
      toast('');
    } else if (id === 'locate') locate();
    else if (id === 'measure') ctx.measure?.toggle();
    else if (id === 'clean') ctx.act.clean?.();
    else if (id === 'north') m.easeTo({ bearing: 0, pitch: st.threeD ? (cfg.hex.pitch_3d ?? 52) : 0, duration: MOVE.turn });
  },
  run(action) {
    const st = S.get();
    if (action === 'zoom' && st.sel) { const u = unit(st.sel); if (u.bbox) fit(u.bbox); }
    else if (action === 'copy') navigator.clipboard?.writeText(location.href).then(() => { toast('Link copied', { ttl: 1800 }); showCopied(); }, () => toast('The link could not be copied', { ttl: 2500 }));
    else if (action === 'copyhex') navigator.clipboard?.writeText(st.hex).then(() => toast('H3 id copied', { ttl: 1800 }));
    else if (action === 'closehex') S.set({ hex: null, here: null });
    else if (action === 'more') S.set({ limit: 100000 });
    else if (action === 'about') S.set({ panel: 'about' });
    else if (action === 'back') S.set({ panel: 'place' });
    else if (action === 'states') ctx.act.openStates?.();
    else if (action === 'india') ctx.act.india();
    else if (action === 'cities') ctx.act.showCities();
    else if (action === 'wpan') S.set({ wpan: true, filter: '', limit: 60 });
    else if (action.startsWith('cfilter:')) S.set({ filter: action.slice(8) });
  },
  /** A coloured Lok Sabha year: its Lok Sabha seats, or each Assembly segment's lead (18 Dec 2026). */
  segments(on) {
    rt.segs = !!on;
    const e = S.get().colour ? colouredElection() : null;
    if (e?.house === 'LS') S.set({ level: on && e.lead && hasAssembly() ? 'ac' : 'pc' });
  },
  /** Back to the India map (18 Dec 2026), coloured by the same Lok Sabha year when one is shown. */
  india() {
    if (!NAT || STATE.national) return;
    const e = S.get().colour ? colouredElection() : null;
    const key = e?.house === 'LS' ? `in_ge${e.year}` : null;
    const lvl = S.get().level;
    swapState(NAT.code, '', { box: NAT.bbox }).then((ok) => {
      if (!ok) return;
      if (key) ensureIndex().then((I) => { if ((I?.elections || []).some((x) => x.key === key)) { if (lvl === 'ac') S.set({ level: 'ac' }); ctx.act.colourMap(key, true); } });
    }).catch(() => { location.replace(`${location.pathname}${location.search}#`); location.reload(); });
  },
  /** Colour the map by an election (Feature 7): its seats' level and map; the same key again clears it unless `keep`. */
  colourMap(key, keep = false) {
    const st = S.get();
    if (!key || (!keep && st.colour === key)) { S.set({ colour: null }); return; }
    ensureIndex().then((I) => {
      const e = (I?.elections || []).find((x) => x.key === key);
      if (!e) return;
      const now = S.get();
      const patch = { colour: key };
      if (!e.national && e.house === 'LS' && rt.segs == null) {   // first Lok Sabha year: segments only if already shown, or a seat is open
        const cur = now.colour ? colouredElection() : null;
        rt.segs = cur?.house === 'LS' || now.sel ? now.level === 'ac' : false;
      }
      // Assembly seats stay for a Lok Sabha year (its segments' leads); in a state, the visitor's choice of seats or
      // segments holds across years, and a year without segment counts shows its Lok Sabha seats
      const lvl = !e.national && e.house === 'LS' ? (rt.segs && e.lead && hasAssembly() ? 'ac' : 'pc') : colourLevel(e, now);
      if (now.level !== lvl) patch.level = lvl;
      if (e.national) {   // the landing: Lok Sabha seats, each state on the map its election was held on
        if (!now.colour) natBase = now.ver;
        const keepBoth = natBase === 'both' || (natBase == null && now.ver === 'both');
        natVer = e.ver === 'both' || keepBoth ? 'both' : e.ver;
        if (now.ver !== natVer) patch.ver = natVer;
        S.set(patch);
        return;
      }
      if (now.ver !== 'both' && now.ver !== e.ver) patch.ver = e.ver;
      S.set(patch);
    });
  },
  /**
   * Open another state with the same level, map choice (by role: older / both / newer), basemap and labels.
   * extra: {m, cl} to set its map and colour it by one of its elections (from the landing's colouring).
   */
  openState(code, sel = null, extra = {}) {
    if (S.get().states && code === STATE.code && !sel) { ctx.act.leaveStates(); return; }   // the States view: back to its seats
    const bits = stateBits(code, sel, extra);
    if (bits != null) ctx.act.switchState(code, bits, { box: extra.box || null, by: extra.by || null });
  },
  /** The list of every city with ward maps (E34): in the side panel, and as pins over the state shown (over India from the
   *  India page or a state without any). */
  showCities() {
    ensureTowns();
    S.set({ cities: true, ward: null, sel: null, hex: null, here: null, colour: null, compare: false, states: false, panel: 'place', filter: '', limit: 60 });
    if (hasWards()) fit(BBOX, { maxZoom: 8 }); else fit((NAT || STATE).bbox, { maxZoom: 5.6 });
    $('#side').classList.remove('peek');
  },
  /** A city's newest ward map, from anywhere: in the state shown, or by opening its state right there. */
  openCity(code, key, { ward = null, stay = false } = {}) {   // `ward`: one of its wards; `stay`: the camera stays
    const c = findCity(code, key);
    if (!c) return;
    const map = `${key}_${c.m[c.m.length - 1]}`;
    if (code === STATE.code) { if (S.get().sel) S.set({ sel: null }); ctx.act.showWards(map); return; }
    const p = new URLSearchParams(stateBits(code) || '');
    for (const k of ['l', 's', 'cl', 'cb', 'sh', 'cmp']) p.delete(k);
    if (code !== '04') p.set('l', 'ac');   // Chandigarh has no Assembly: its wards lie over the Lok Sabha seat
    p.set('w', map);
    if (ward) p.set('wd', ward);
    swapState(code, p.toString(), { box: c.b, stay }).catch((e) => {
      console.error('in-place switch failed; loading the page', e);
      location.replace(`${location.pathname}${location.search}#st=${code}&${p}`);
      location.reload();
    });
  },
  /** The wards switched on (`key`: a place's map; else the chosen seat's city, or the one in view). They lie over what is
   *  shown: the level, the seat chosen and the seats' colours stay. With no place near the view: the list of cities. */
  async showWards(key = null, year = null) {   // year: a council election to colour that map by
    if (!hasWards()) { ctx.act.showCities(); if (!STATE.national) toast(`No ward map in ${esc(STATE.name)} yet`, { ttl: 5000 }); return; }
    toast('Loading…', { spin: true });
    try { await ensureWardIndex(); } catch { toast('The ward map could not be loaded', { ttl: 3500 }); return; }
    const was = S.get();
    const at = wardMap(key) ? { key, far: false } : await firstWardMap(was.sel, openCentre(), view.map.getZoom()).catch(() => null);
    if (!at) { toast(''); ctx.act.showCities(); return; }   // the whole state in view: the visitor picks a city
    const k = at.key; const mp = wardMap(k);
    const moved = !!was.wards && wardMap(was.wards)?.city !== mp?.city;   // another city: go there
    const same = was.wards && was.ward && was.wards !== k && !moved ? await sameGround(k).catch(() => null) : was.wards === k ? was.ward : null;
    if (S.get().sel !== was.sel || !wardMap(k)) { toast(''); return; }   // another seat, or another state, was picked while the map loaded
    S.set({ wards: k, ward: same, wcol: year || councilYear(mp, was.wcol), wpan: true, ...(moved || !was.wards ? { wsel: false } : {}), ...(year ? { colour: null } : {}), hex: null, here: null, compare: false, states: false, cities: false, panel: 'place', filter: '', limit: 60 });
    const u = was.sel?.level === 'ac' || at.far ? was.sel && unit(was.sel).bbox : null;
    const wide = u && Math.max(u[2] - u[0], u[3] - u[1]) > 4 * Math.max(mp.bbox[2] - mp.bbox[0], mp.bbox[3] - mp.bbox[1]);   // a small town in a large seat: go to the town
    const b = u && (!wide || at.far) ? [Math.min(u[0], mp.bbox[0]), Math.min(u[1], mp.bbox[1]), Math.max(u[2], mp.bbox[2]), Math.max(u[3], mp.bbox[3])] : mp.bbox;   // the whole city, and the chosen seat
    const [x, y] = openCentre();
    const here = !key && !was.sel && view.map.getZoom() >= 10 && x > b[0] && x < b[2] && y > b[1] && y < b[3];   // already looking at it: stay
    if (((!was.wards || moved) && !here) || was.cities) fit(b, { maxZoom: 12 });
    if (at.far) toast(`No ward map in ${esc(unit(was.sel).name)}. Nearest: ${esc(mp.city.name)}.`, { ttl: 5000 });
    else if (was.wards === k) toast('');
  },
  /** The wards switched off; what lies under them stays as it is. */
  wardsOff() { S.set({ wards: null, ward: null, wcol: null, wpan: true, wsel: false, cities: false, filter: '' }); toast(''); },
  /** A council election's winners: on its own ward map, coloured; pressed again, the colours go. */
  wardElection(year) {
    const mp = wardMap(S.get().wards);
    if (S.get().wcol === year && mp?.wins?.includes(year)) { S.set({ wcol: null }); return; }
    const m = mp?.city.maps.find((x) => x.wins?.includes(year));
    if (m) ctx.act.showWards(`${mp.city.key}_${m.id}`, year);
  },
  async seatShape(sel) { await ensureGeo(sel.ver, sel.level); return ctx.feat[`${sel.ver}_${sel.level}`].get(sel.id) || null; },
  /** A ward clicked on the map: the side panel turns to it, and to its city or town if that is another one. */
  wardClick(p) {
    const [code, city] = p.pl.split('/');
    if (code !== STATE.code) { ctx.act.openCity(code, city, { ward: p.k, stay: true }); return; }
    const now = wardMap(S.get().wards);
    if (now?.city.key !== city) {
      const c = findCity(code, city); const key = `${city}_${c.m[c.m.length - 1]}`;
      S.set({ wards: key, wcol: councilYear(wardMap(key), S.get().wcol), wsel: false, filter: '', limit: 60 });
    }
    S.set({ cities: false });
    ctx.act.ward(p.k);
  },
  /** Choose a ward by its key ('' closes its card). */
  ward(k, fly = false) {
    S.set({ ward: k || null, wpan: true, hex: null, panel: 'place' });
    const b = k && fly ? wardBox(k) : null;
    if (b) fit(b, { maxZoom: 14 });
    if (k && isMobile()) $('#side').classList.remove('peek');
  },
  /** The booths' switch. */
  toggleBooths() {
    const on = !S.get().booths;
    S.set(on ? { booths: true, compare: false, states: false, panel: 'place', filter: '', limit: 60 } : { booths: false, booth: null, filter: '' });
    if (!on) toast('');
  },
  /** The election the booths show; while the seats are coloured, both. */
  boothYear(key) {
    const st = S.get(); const e = (idx()?.elections || []).find((x) => x.key === key);
    if (!e) return;
    if (e.ver !== 'both') for (const level of ['ac', 'pc']) choose({ ver: e.ver, level }, key);   // a seat's results open on it too
    if (st.colour) { ctx.act.colourMap(key, true); return; }
    S.set({ be: key, ...(st.ver !== 'both' && e.ver !== 'both' && e.ver !== st.ver ? { ver: e.ver } : {}) });
  },
  /** A booth opened ("<state>.<seat>.<number>"; '' closes it); `fly`: from the list, the map goes to it. */
  booth(k, fly = false) {
    S.set({ booth: k || null, hex: null, panel: 'place' });
    const at = k && fly ? boothPlace() : null;
    if (at) fit([...at, ...at], { maxZoom: Math.max(13.5, view.map.getZoom()) });
    if (k && isMobile()) $('#side').classList.remove('peek');
  },
  /** Taluks, hoblis, gram panchayats or villages; the lit one again: none. */
  areas(k) {
    S.set({ ar: S.get().ar === k ? null : k, area: null, compare: false, states: false, cities: false });
  },
  /** An area opened ('' closes it), with the seat under the point pressed. */
  area(k, seat = null) {
    rt.areaSeat = seat;
    S.set({ area: k || null, booth: null, hex: null, panel: 'place' });
    if (k && isMobile()) $('#side').classList.remove('peek');
  },
  areasDrawn() {
    const k = areasOn() ? areaKind() : null;
    if (k !== rt.areaKind) { rt.areaKind = k; renderBar(); }
    if (S.get().area) renderPanel();
  },
  boothsReady() { renderBar(); renderPanel(); },
  boothsDrawn() { renderPanel(); applyBooths().catch((e) => console.error(e)); },
  wardsDrawn() { if ($('#toast').textContent.startsWith('Loading')) toast(''); renderPanel(); },
  wardsNear() { if (S.get().sel && !S.get().wpan) renderPanel(); },   // a seat's panel names the places whose wards it holds
  townsReady() { indexSearch(ctx); renderPanel(); if (S.get().wards || S.get().cities) renderBar(); },
  /** The States view (13 Dec 2026): every state as one piece with its name, India in view; pick one to open it. */
  showStates() {
    S.set({ states: true, cities: false, sel: null, hex: null, here: null, panel: 'place', filter: '', wards: null, ward: null });
    const b = NAT?.bbox || BBOX;
    if (isMobile()) {   // a phone can't hold all of India: the middle of the state shown (or of India), zoomed out, above the lowered panel
      $('#side').classList.add('peek');
      // India's box takes in the Andaman Islands, so its middle sits too far east: use the states' name points,
      // weighted by size; a state's own middle when one is open
      const fs = (ctx.others?.features || []).filter((f) => f.properties.lp);
      const w = fs.reduce((t, f) => t + boxArea(f.geometry), 0);
      const center = !STATE.national ? [(BBOX[0] + BBOX[2]) / 2, (BBOX[1] + BBOX[3]) / 2]
        : w ? [0, 1].map((i) => fs.reduce((t, f) => t + f.properties.lp[i] * boxArea(f.geometry), 0) / w)
          : [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
      view.map.easeTo({ center, zoom: view.map.getMinZoom(), offset: [0, -70], duration: MOVE.far });
    } else fit(b, { maxZoom: 5.6 });
  },
  /** Back from the States view to the state shown (at `level`, if given), the camera on it. */
  leaveStates(level = null) {
    S.set({ states: false, ...(level ? { level } : {}) });
    fit(BBOX, { maxZoom: STATE.national ? 5.6 : 9 });
  },
  /**
   * Open another state in place: the map stays, the camera glides over, and the new state's lines replace the
   * old ones when they are in (swapState). Falls back to loading its page if that fails. `extra` adds hash keys.
   */
  switchState(code, extra = '', opts = {}) {
    if (code === STATE.code && !extra) return;
    swapState(code, extra, opts).catch((e) => {
      console.error('in-place switch failed; loading the page', e);
      const h = [code === cfg.defaults.state ? '' : `st=${code}`, extra].filter(Boolean).join('&');
      location.replace(`${location.pathname}${location.search}${h ? `#${h}` : '#'}`);
      location.reload();
    });
  },
};

/** The council election that colours a ward map: the year chosen where the map has it, else its newest one. */
const councilYear = (mp, y) => (!y || !mp?.wins || mp.wins.includes(y) ? y : Math.max(...mp.wins));

/** The hash keys another state opens with: same level, map choice (by role), basemap, overlays, swipe; a seat. */
function stateBits(code, sel = null, extra = {}) {
  const st = S.get();
  const target = cfg.states.find((x) => x.code === code);
  if (!target) return null;
  const tv = target.versions.map((v) => v.id);
  const tl = target.versions.filter((v) => v.landing !== false).map((v) => v.id);   // the older/newer roles skip an earlier third map
  const bits = [];
  const lvl = extra.by?.level || st.level;
  if (lvl !== 'pc' && (lvl !== 'dt' || !target.national)) bits.push(`l=${lvl}`);
  if (st.dy === '2001') bits.push('dy=2001');
  const newest = st.ver === VERS[VERS.length - 1];
  const early = target.versions.find((v) => v.landing === false)?.id;
  let m = st.ver === 'both' ? 'both' : newest ? tv[tv.length - 1] : VMETA[st.ver]?.landing === false && early ? early : tl[0];
  let cl = extra.cl;
  const e = STATE.national && st.colour ? colouredElection() : null;
  if (e?.national) {   // the landing's colouring: the state's own election of that year, on its map
    if (cl === undefined) cl = e.keys?.[code]?.[0] || null;
    const role = e.roles?.[code];   // a state with no result that year keeps the map shown
    m = extra.m || e.mid?.[code] || (role ? (role === VERS[0] ? tl[0] : tv[tv.length - 1]) : m);
    if (cl) bits.push(`cl=${cl}`);
    if (cl && st.colourBy === 'party') bits.push('cb=party');
    if (cl && st.shade) bits.push('sh=1');
  }
  if (extra.by) m = extra.by.ver;   // a by-election: the map it was held on
  if (tv.length === 1) m = tv[0];   // a state with one map (Jharkhand) opens on it, whatever was chosen here
  if (m !== tv[tv.length - 1]) bits.push(`m=${m}`);
  if (st.compare && tv.length > 1) bits.push('cmp=1');
  if (st.basemap !== DEFAULTS.basemap) bits.push(`b=${st.basemap}`);
  if (st.overlays?.length) bits.push(`o=${st.overlays.join(',')}`);
  if (sel) bits.push(`s=${sel}`);
  return bits.join('&');
}

// ---- another state, in place (no page load) --------------------------------------------------------------
let swapTok = 0;
const pickKeys = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
/**
 * Replace the state shown without reloading the page. While its files are read, the current state stays on screen
 * and the camera already glides toward the new one (to `box`, a seat's bounds, when known); then its layers,
 * seats, results and settings replace the old ones in one step. `bits` are hash keys as a link would carry them;
 * the visitor's display settings (basemap, overlays, labels, opacity, theme ...) stay. `here`: Find me's position
 * (the camera is left to it). Resolves true once the new state is shown, false if another switch overtook it.
 */
async function swapState(code, bits = '', { box = null, here = null, by = null, stay = false } = {}) {
  const target = cfg.states.find((x) => x.code === code);
  if (!target) return false;
  const t = ++swapTok;
  toast(`${esc(target.name)}…`, { spin: true });
  const h = new URLSearchParams(bits);
  const tv = target.versions.map((v) => v.id);
  const level = ['ac', 'dt'].includes(h.get('l')) ? h.get('l') : 'pc';
  const dn = (/^\w+\.dt\./.test(h.get('s') || '') ? '2001' : /^\w+\.dn\./.test(h.get('s') || '') ? 'now' : h.get('dy') === '2001' ? '2001' : 'now');
  // 1. read ahead (the old state stays on screen); the camera sets off at once
  if (!here && !stay) fit(box || target.bbox, { duration: MOVE.far, ...(box ? {} : { maxZoom: 9 }) });
  const ahead = Object.fromEntries((level === 'dt' ? [...tv.map((v) => `${v}_ac`), 'districts_dt'] : tv.map((v) => `${v}_${level}`))
    .map((k) => [k, getJSON(k === 'districts_dt' ? `data/${code}/boundaries/${dn === 'now' ? 'districts_now' : 'districts'}.json` : geoPath(code, k))]));
  Object.values(ahead).forEach((p) => p.catch(() => {}));
  const cl = h.get('cl');
  const [units, outline, nat, index] = await Promise.all([
    fetchUnits(code),
    getJSON(`data/${code}/boundaries/outline.json`),
    natOutline().catch(() => null),
    target.results ? getJSON(`data/${code}/results/index.json`).catch(() => null) : Promise.resolve(null),
  ]);
  const docs = {};
  if (cl && index) docs[cl] = await getJSON(`data/${code}/results/${cl}.json`).catch(() => null);
  if (t !== swapTok) return false;   // another state was chosen meanwhile

  // 2. one step: the new state's settings, data and layers
  const beWas = boothsOn() ? boothElection()?.key : null;
  if (ctx.cview) await setCompare(false);   // the swipe map belongs to the old state's maps
  stopResultsPlay(renderTimeline);
  STATE = target;
  applyStateConfig(STATE);
  VERS = tv;
  VMETA = Object.fromEntries(STATE.versions.map((v) => [v.id, v]));
  PRIMARY = STATE.primary || VERS[VERS.length - 1];
  OLD = leftOf();
  BBOX = STATE.bbox;
  Object.assign(ctx, { STATE, VERS, VMETA, PRIMARY, OLD });
  useUnits(units);
  setDtYear(dn);
  initHexStore(code);
  resetResults(STATE.results ? index : null, docs);
  if (by) choose(by, by.key);   // the India page's list of by-elections: the seat's card opens on that poll
  for (const o of [geoLoading, ctx.geo, ctx.feat]) for (const k of Object.keys(o)) delete o[k];
  hexInfoCache.clear();
  natSplitOn = false; natBase = null; natVer = null; hover = null; hoverOther = null; rt.segs = null;
  tipVals.key = ''; tipVals.vals = null;
  rt.selFeat = null; ctx.cs = null;
  previewTok++; cellTok++; colTok++;
  views().forEach((v) => { v.setVersions(VERS); v.setSelection(null, false); v.setCounterparts(null); v.setSegments(null); v.setStateFilter(null); });
  for (const [k, p] of Object.entries(ahead)) {   // the files read ahead are the first ones the new lines need
    const [v, l] = k === 'districts_dt' ? [units.dt_ver, 'dt'] : k.split('_');
    ensureGeo(v, l, p).catch(() => { delete geoLoading[`${v}_${l}`]; });
  }
  outlineFC = outline; lineShown = ''; natStates = null;
  views().forEach((v) => v.setOutline(outline));
  ctx.others = STATE.national ? outline : nat;
  drawOthers();
  DEFAULTS = makeDefaults();

  // 3. the store: this state's choices as its link gives them; the visitor's display settings stay
  const hadWards = wardsOn();
  const year = /_(ae|ge)\d{4}[a-z]*$/.exec(beWas || '')?.[0];   // the booths stay on, in the same year's election where there is one
  const be = year && index?.elections?.length ? `${index.elections[0].key.slice(0, 2)}${year}` : null;
  const hp = [code === cfg.defaults.state ? '' : `st=${code}`, bits].filter(Boolean).join('&');
  history.replaceState(null, '', `${location.pathname}${location.search}${hp ? `#${hp}` : '#'}`);
  const hh = sanitize(readHash());
  const sel = hh.sel ? { ver: hh.sel.level === 'dt' ? dtVer() : hh.sel.ver, level: hh.sel.level, id: byNo(hh.sel.ver, hh.sel.level, hh.sel.no).id } : null;
  if (sel && !('level' in hh)) hh.level = sel.level;
  S.set({
    ver: DEFAULTS.ver, level: DEFAULTS.level, colour: null, colourBy: DEFAULTS.colourBy, shade: false,
    dy: 'now', ...pickKeys(hh, ['ver', 'level', 'colour', 'colourBy', 'shade', 'dy']),
    compare: !!hh.compare && VERS.length > 1,
    sel, hex: null, here: here || null, state: code, view: null,
    listVer: PRIMARY, filter: '', limit: 60, panel: 'place', states: false,
    cities: false, wards: null, ward: null, wcol: null, wlines: true, wpc: false, wpan: true, wsel: false, wac: false, wdt: false, be, booth: null, ar: null, area: null, ...pickKeys(hh, ['cities', 'wards', 'ward', 'wcol', 'wlines', 'wpc', 'wpan', 'wsel', 'wac', 'wdt', 'booths', 'be', 'booth', 'ar', 'area']),
  });
  if (hadWards && !hh.wards && !hh.cities && hasWards()) {   // switched on in the state before: on here too, the panel on what was opened
    ensureWardIndex().then(() => firstWardMap(sel, view.map.getCenter().toArray(), 9)).then((at) => { if (t === swapTok && at && !S.get().wards) S.set({ wards: at.key, wpan: false }); }).catch(() => {});
  }
  // whatever the store saw as unchanged is drawn again for the new state
  indexSearch(ctx);
  refreshControls();
  await applyLines().catch((e) => console.error(e));
  if (t !== swapTok) return false;
  showSelection();
  recolour();
  renderPanel();
  if (S.get().compare && !ctx.cview) await setCompare(true);
  if (sel && !box && !here) { const u = unit(sel); const b = u.bbox || (u.pc != null ? list(sel.ver, 'pc')[u.pc].bbox : null); if (b) fit(b); }
  if (t === swapTok && $('#toast').textContent.endsWith('…')) toast('');
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1));
  setTimeout(() => idle(() => { if (t === swapTok) VERS.forEach((v) => ensureGeo(v, S.get().level === 'ac' ? 'pc' : 'ac').catch(() => {})); }), 2500);
  return true;
}

function pointInGeom(g, lng, lat) {
  const inRing = (ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  return (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []).some((poly) => inRing(poly[0]) && !poly.slice(1).some(inRing));
}
/** On the landing, the state under a point where the map shown has no seat of it (Delhi, say, has no older map here). */
let natStates = null;
function natGap(st, ll) {
  if (!STATE.national || st.level === 'dt' || !ctx.others) return null;
  natStates ??= ctx.others.features.map((f) => ({ f, s: cfg.states.find((x) => x.code === f.properties.st) })).filter((x) => x.s);
  const hit = natStates.find(({ f, s }) => {
    const [x0, y0, x1, y1] = s.bbox || [-180, -90, 180, 90];
    return ll.lng >= x0 && ll.lng <= x1 && ll.lat >= y0 && ll.lat <= y1 && pointInGeom(f.geometry, ll.lng, ll.lat);
  });
  return hit ? hit.s : null;
}
/** The seat id at a point on every version and level: {ver: {ac, pc}} (null where none). */
async function seatsAt(lng, lat) {
  const at = {};
  for (const v of VERS) {
    at[v] = {};
    for (const l of ['ac', 'pc']) {
      at[v][l] = null;
      const fc = await ensureGeo(v, l).catch(() => null);
      for (const f of fc?.features || []) {
        const b = list(v, l)[f.id]?.bbox;
        if (b && (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3])) continue;
        if (pointInGeom(f.geometry, lng, lat)) { at[v][l] = f.id; break; }
      }
    }
  }
  return at;
}

/** The other state whose outline holds a point, if any (bbox first, then the outline polygon). */
async function stateAt(lng, lat) {
  if (ctx.others) {   // every state's outline, loaded at start (pipeline/national.py)
    for (const f of ctx.others.features) {
      if (f.properties.st === STATE.code) continue;
      if (pointInGeom(f.geometry, lng, lat)) return cfg.states.find((x) => x.code === f.properties.st) || null;
    }
    return null;
  }
  const inRing = (ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  const inGeom = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).some((poly) => inRing(poly[0]) && !poly.slice(1).some(inRing));
  for (const s of cfg.states) {
    if (s.code === STATE.code || s.national) continue;
    const [x0, y0, x1, y1] = s.bbox;
    if (lng < x0 || lng > x1 || lat < y0 || lat > y1) continue;
    const fc = await getJSON(`data/${s.code}/boundaries/outline.json`).catch(() => null);
    if (fc?.features?.some((f) => inGeom(f.geometry))) return s;
  }
  return null;
}

/**
 * Find me (as on India Hex): one position request, then one smooth move. You get a dot and an accuracy circle, and
 * your seat is selected with its results card. From the India view, or when you are in another state, that state
 * opens in place while the camera flies to you (no page load, no second request). Your position never goes into
 * the link. GPS first; if it times out, a quicker network-based fix.
 */
let locating = false;
function locate() {
  if (!navigator.geolocation) { toast('Location is not available in this browser', { ttl: 3500 }); return; }
  if (!window.isSecureContext) { toast('Location needs a secure (https) page', { ttl: 3500 }); return; }
  if (locating) return;
  locating = true;
  toast('Finding you…', { spin: true });
  natOutline().catch(() => {});   // warm the state lookup while the browser finds the position
  if (!STATE.national) VERS.forEach((v) => ['ac', 'pc'].forEach((l) => ensureGeo(v, l).catch(() => {})));
  const onPos = async (p) => {
    const { latitude: lat, longitude: lng, accuracy } = p.coords;
    try { await placeMe(lat, lng, accuracy); } catch (e) { console.error(e); toast("Couldn't place you on the map", { ttl: 4000 }); } finally { locating = false; }
  };
  const onErr = (e, retried) => {
    if (e.code === 3 && !retried) {   // GPS timed out: a faster, coarser fix
      navigator.geolocation.getCurrentPosition(onPos, (e2) => onErr(e2, true), { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
      return;
    }
    locating = false;
    const msg = { 1: 'Location is blocked. Allow it for this site in the browser settings.', 2: "Your position isn't available right now.", 3: 'Finding your position took too long. Try again.' }[e.code] || "Couldn't get your location.";
    toast(msg, { ttl: 5000 });
  };
  navigator.geolocation.getCurrentPosition(onPos, (e) => onErr(e, false), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
}

/** Your position on the map: in the state shown, or the state you are in, opened in place on the way there. */
async function placeMe(lat, lng, accuracy) {
  const zoom = accuracy > 3000 ? 11 : 13;
  const here = { lat, lng, acc: accuracy };
  let at = STATE.national ? null : await seatsAt(lng, lat);   // by the seats' outlines (no hexagon index here)
  let flying = false;
  if (!at || !VERS.some((v) => at[v].ac != null || at[v].pc != null)) {
    if (!ctx.others) ctx.others = await natOutline().catch(() => null);
    const s = await stateAt(lng, lat).catch(() => null);
    if (!s || s.code === STATE.code) { toast('You seem to be outside the states on this map', { ttl: 4000 }); return; }
    // one move: the camera heads for you while your state's files are read, and the state opens in place
    view.map.flyTo({ center: [lng, lat], zoom: Math.max(view.map.getZoom(), zoom), duration: MOVE.find, padding: padding() });
    flying = true;
    if (!(await swapState(s.code, stateBits(s.code) || '', { here }))) return;   // another switch overtook this one
    at = await seatsAt(lng, lat);
  }
  const names = [...VERS].reverse().map((v) => {
    const a = at[v].ac; const pp = at[v].pc;
    if (a != null) return `${list(v, 'ac')[a].name} (${VMETA[v].label})`;
    return pp != null ? `${list(v, 'pc')[pp].name} Lok Sabha seat (${VMETA[v].label})` : null;
  }).filter(Boolean);
  // your seat on the map shown (its card has the results), then the dot where you are
  const st = S.get();
  const sv = ctx.activeVer(st) || VERS[VERS.length - 1];
  const lvl = st.level === 'pc' || !hasAssembly() ? 'pc' : 'ac';
  const id = at[sv]?.[lvl] ?? at[sv]?.pc;
  if (id != null) select(sv, at[sv]?.[lvl] != null ? lvl : 'pc', id, { fly: false });
  S.set({ here });
  toast(`You are in ${esc(names.join(' · ') || STATE.name)}${accuracy > 1500 ? ` (accurate to about ${Math.round(accuracy / 1000)} km)` : ''}`, { ttl: 5000 });
  if (!flying) view.map.flyTo({ center: [lng, lat], zoom: Math.max(view.map.getZoom(), zoom), duration: MOVE.far, padding: padding() });
  if (isMobile()) $('#side').classList.remove('peek');
}

// ---- hover tooltip: every version at the cursor, the shown one first -------------------------------
function versionOrder(st) {
  const first = st.compare ? OLD : ctx.activeVer(st);
  return [first, ...VERS.filter((v) => v !== first)];
}
function seatText(v, at) {
  const ac = at.ac != null ? list(v, 'ac')[at.ac] : null;
  const pc = at.pc != null ? list(v, 'pc')[at.pc] : null;
  if (!ac && !pc) return `<span class="t2">outside this map</span>`;
  const r = (u) => (resTag(u) ? ` <small>(${resTag(u)})</small>` : '');
  if (STATE.national) { const u = ac || pc; return u ? `<span class="tv-pc"><b>${esc(u.name)}</b>${r(u)}</span><span class="tv-ac">${esc(u.sn)}</span>` : ''; }
  const acTxt = ac ? `AC ${ac.no} ${esc(fullName(ac))}${r(ac)}` : (pc && pc.acs_hidden ? '<span class="t2">AC not drawn here</span>' : '<span class="t2">no AC</span>');
  const pcTxt = pc ? `PC ${pc.no} ${esc(fullName(pc))}${r(pc)}` : '';
  return `<span class="tv-ac">${acTxt}</span><span class="tv-pc">${pcTxt}</span>`;
}
function tipHTML(p, st) {
  const did = hasDistricts() ? p.at[dtVer()]?.dt : null;
  let html = did != null && list(dtVer(), 'dt')[did] ? `<div class="trow"><span class="vtag">District</span><div><b>${esc(list(dtVer(), 'dt')[did].name)}</b> <small>${dtYear() === 'now' ? 'today' : '2001'}</small></div></div>` : '';
  html += versionOrder(st).map((v) => `<div class="trow"><span class="vtag">${lineKey(v)}${esc(v)}</span><div>${seatText(v, p.at[v])}</div></div>`).join('');
  if (st.colour) html += resultsTipHTML(p.at);
  const lens = lensOf(st);
  if (!lens.none) {
    if (p.hex != null && ctx.cs && tipVals.vals) {
      const v = tipVals.vals[p.hex];
      if (Number.isFinite(v)) html += `<div class="t3">H${ctx.cs.res} · <b>${fmtValue(v, lens)}</b> ${esc(lens.unitLabel)}</div>`;
    } else {
      const cv = labelVer(st);
      const id = p.at[cv][st.level];
      if (id != null) {
        const vals = unitValues(cv, st.level, lens);
        html += `<div class="t3">${esc(levelOne(st.level))} ${list(cv, st.level)[id].no} · <b>${fmtValue(vals[id], lens)}</b> ${esc(lens.unitLabel)}</div>`;
      }
    }
  }
  return html;
}
const tipVals = { key: '', vals: null };
function refreshTipVals() {
  const st = S.get();
  const lens = lensOf(st);
  const key = JSON.stringify([ctx.cs?.res, ctx.cs?.n, lens.id, lens.year, lens.mode, lens.from, lens.density]);
  if (key === tipVals.key) return;
  tipVals.key = key; tipVals.vals = null;
  if (ctx.cs && !lens.none) hexValues(ctx.cs, lens).then((v) => { if (tipVals.key === key) tipVals.vals = v; });
}

// ---- map interaction ------------------------------------------------------------------------------
let hover = null;
let hoverOther = null;
let natBase = null;   // the landing's map choice before its colouring began (restored when it is cleared)
let natVer = null;    // the map the landing's colouring last chose
function wireMap() {
  const tip = $('#tip');
  const m = view.map;
  m.on('mousemove', (e) => {
    if (ctx.measure?.active) { tip.hidden = true; return; } // the ruler has the pointer
    const st = S.get();
    const bf = boothsOn(st) && !cityAt(e.point) ? boothAt(e.point) : null;
    rt.boothTip = bf ? bf.id : null;
    if (bf) {   // a booth's pin: before the ward and the seat it stands in
      hoverWard(null); hoverArea(null);
      if (hover) { const [hv, hl, hid] = hover.split('|'); view.setUnitHover(hv, hl, +hid, false); hover = null; }
      m.getCanvas().style.cursor = 'pointer';
      const say = () => {
        tip.innerHTML = boothTipHTML(bf, () => { if (rt.boothTip === bf.id && !tip.hidden) say(); });
        tip.hidden = false;
        const r = m.getContainer().getBoundingClientRect();
        tip.style.left = `${Math.min(e.point.x + 14, r.width - tip.offsetWidth - 8)}px`;
        tip.style.top = `${Math.min(e.point.y + 14, r.height - tip.offsetHeight - 8)}px`;
      };
      say();
      return;
    }
    const wf = wardsOn(st) && !cityAt(e.point) ? wardAt(e.point) : null;
    hoverWard(wf);
    const af = !wf && areasOn(st) && !cityAt(e.point) ? areaAt(e.point) : null;
    hoverArea(af);
    if (wf || af) {   // a ward, a town's ward or a village; elsewhere the seats answer as always
      if (hover) { const [hv, hl, hid] = hover.split('|'); view.setUnitHover(hv, hl, +hid, false); hover = null; }
      m.getCanvas().style.cursor = 'pointer';
      const under = view.pick(e.point).at;
      tip.innerHTML = (wf ? wardTipHTML(wf, under) : areaTipHTML(af, seatUnder(under, st))) + (st.colour ? resultsTipHTML(under, true) : '');
      tip.hidden = false;
      const r = m.getContainer().getBoundingClientRect();
      tip.style.left = `${Math.min(e.point.x + 14, r.width - tip.offsetWidth - 8)}px`;
      tip.style.top = `${Math.min(e.point.y + 14, r.height - tip.offsetHeight - 8)}px`;
      return;
    }
    const pin = cityAt(e.point);
    if (pin) {   // the list of cities: a city's pin
      if (hover) { const [hv, hl, hid] = hover.split('|'); view.setUnitHover(hv, hl, +hid, false); hover = null; }
      m.getCanvas().style.cursor = 'pointer';
      tip.innerHTML = cityTipHTML(pin);
      tip.hidden = false;
      const r = m.getContainer().getBoundingClientRect();
      tip.style.left = `${Math.min(e.point.x + 14, r.width - tip.offsetWidth - 8)}px`;
      tip.style.top = `${Math.min(e.point.y + 14, r.height - tip.offsetHeight - 8)}px`;
      return;
    }
    const p = view.pick(e.point);
    if (st.states) {   // the States view: a state under the pointer, nothing else
      const other = p.other ? p.otherId : null;
      if (hoverOther !== other) { view.setOtherHover(hoverOther, false); hoverOther = other; view.setOtherHover(other, true); }
      m.getCanvas().style.cursor = other != null ? 'pointer' : '';
      if (other == null) { tip.hidden = true; return; }
      const s = cfg.states.find((x) => x.code === p.other);
      tip.innerHTML = `<span class="tv-pc"><b>${esc(s?.name || '')}</b></span>${p.other === STATE.code ? '<span class="tv-ac">open now: back to its seats</span>' : ''}`;
      tip.hidden = false;
      const r = m.getContainer().getBoundingClientRect();
      tip.style.left = `${Math.min(e.point.x + 14, r.width - tip.offsetWidth - 8)}px`;
      tip.style.top = `${Math.min(e.point.y + 14, r.height - tip.offsetHeight - 8)}px`;
      return;
    }
    if (STATE.national) {   // the landing: a state under the pointer, with the seat (or district) there
      const s = cfg.states.find((x) => x.code === p.other) || natGap(st, e.lngLat);
      const oid = s ? p.otherId : null;
      if (hoverOther !== oid) { view.setOtherHover(hoverOther, false); hoverOther = oid; view.setOtherHover(oid, true); }
      m.getCanvas().style.cursor = s ? 'pointer' : '';
      if (!s) { tip.hidden = true; return; }
      const cv = pickVer(st, p);
      const u = p.at[cv]?.[st.level] != null ? list(cv, st.level)[p.at[cv][st.level]] : null;
      tip.innerHTML = `<span class="tv-ac"><b>${esc(s.name)}</b></span>${u ? `<span class="tv-pc">${st.level === 'dt' ? 'District' : esc(levelOne(st.level))} ${esc(u.name)}</span>` : ''}${st.colour ? resultsTipHTML(p.at) : ''}`;
      tip.hidden = false;
      const r = m.getContainer().getBoundingClientRect();
      tip.style.left = `${Math.min(e.point.x + 14, r.width - tip.offsetWidth - 8)}px`;
      tip.style.top = `${Math.min(e.point.y + 14, r.height - tip.offsetHeight - 8)}px`;
      return;
    }
    const cv = pickVer(st, p);
    const id = p.at[cv]?.[st.level] ?? null;
    const key = id == null ? null : `${cv}|${st.level}|${id}`;
    if (hover !== key) {
      if (hover) { const [hv, hl, hid] = hover.split('|'); view.setUnitHover(hv, hl, +hid, false); }
      hover = key;
      if (key) view.setUnitHover(cv, st.level, id, true);
    }
    const any = VERS.some((v) => p.at[v].ac != null || p.at[v].pc != null || p.at[v].dt != null);
    const other = !any && p.other && p.other !== STATE.code ? p.otherId : null;
    if (hoverOther !== other) { view.setOtherHover(hoverOther, false); hoverOther = other; view.setOtherHover(other, true); }
    m.getCanvas().style.cursor = p.hex != null || any || other != null ? 'pointer' : '';
    if (other != null) {
      const s = cfg.states.find((x) => x.code === p.other);
      tip.innerHTML = `<span class="tv-pc"><b>${esc(s?.name || '')}</b></span>`;
      tip.hidden = false;
      const r = m.getContainer().getBoundingClientRect();
      tip.style.left = `${Math.min(e.point.x + 14, r.width - tip.offsetWidth - 8)}px`;
      tip.style.top = `${Math.min(e.point.y + 14, r.height - tip.offsetHeight - 8)}px`;
      return;
    }
    if (!any && p.hex == null) { tip.hidden = true; return; }
    refreshTipVals();
    tip.innerHTML = tipHTML(p, st);
    tip.hidden = false;
    const r = m.getContainer().getBoundingClientRect();
    tip.style.left = `${Math.min(e.point.x + 14, r.width - tip.offsetWidth - 8)}px`;
    tip.style.top = `${Math.min(e.point.y + 14, r.height - tip.offsetHeight - 8)}px`;
  });
  m.getCanvas().addEventListener('mouseleave', () => {
    tip.hidden = true;
    rt.boothTip = null;
    hoverWard(null); hoverArea(null);
    view.setOtherHover(hoverOther, false); hoverOther = null;
    if (hover) { const [hv, hl, hid] = hover.split('|'); view.setUnitHover(hv, hl, +hid, false); hover = null; }
  });

  m.on('click', (e) => {
    if (ctx.measure?.active) return; // clicks add ruler points
    const st = S.get();
    const pin = cityAt(e.point);
    if (pin) { $('#tip').hidden = true; ctx.act.openCity(pin.st, pin.k); return; }
    const bf = boothsOn(st) ? boothAt(e.point, isMobile() ? 9 : 4) : null;
    if (bf) { $('#tip').hidden = true; openPin(bf); return; }
    const wf = wardsOn(st) ? wardAt(e.point) : null;
    if (wf) { ctx.act.wardClick(wf.properties); return; }
    const af = areasOn(st) ? areaAt(e.point) : null;
    const p = view.pick(e.point);
    if (af) { $('#tip').hidden = true; ctx.act.area(areaKey(af), seatUnder(p.at, st)); return; }
    if (st.states) { if (p.other) ctx.act.openState(p.other); return; }   // the States view: open a state (or go back to this one)
    if (STATE.national) {   // the landing: anywhere in a state opens that state, at the same level, map and election (owner, 30 Dec 2026); its seats are pressed there
      const to = p.other || natGap(st, e.lngLat)?.code;
      if (to) { $('#tip').hidden = true; ctx.act.openState(to); }
      return;
    }
    const inSel = p.hex != null && ctx.cs && (!st.sel || ctx.cs.f[selField(st.sel)]?.[p.hex] === st.sel.id);
    if (p.hex != null && inSel) { S.set({ hex: ctx.cs.h[p.hex], here: null }); if (isMobile()) $('#side').classList.remove('peek'); return; }
    const cv = pickVer(st, p);
    let level = st.level;
    let id = p.at[cv][level];
    if (id == null && level === 'ac' && p.at[cv].pc != null) { level = 'pc'; id = p.at[cv].pc; } // no AC drawn here: take the PC
    const anyHere = VERS.some((v) => p.at[v].ac != null || p.at[v].pc != null || p.at[v].dt != null);
    if (id == null && !anyHere && p.other && p.other !== STATE.code) { ctx.act.openState(p.other); return; }   // another state
    if (id == null) return;
    if (st.sel && st.sel.ver === cv && st.sel.level === level && st.sel.id === id) { if (st.hex) S.set({ hex: null }); return; }
    select(cv, level, id, { fly: false });
  });

  m.on('moveend', () => {
    const st = S.get();
    if (st.wards) {   // the places now in view; the city menu follows unless the panel tells about a city
      nearWards().catch((e) => console.error(e));
      const k = st.wpan ? null : focusInView();
      if (k) S.set({ wards: k, wcol: councilYear(wardMap(k), st.wcol) });
    }
    nearBooths();
    nearAreas().catch((e) => console.error(e));
    if (st.res !== 'off' && (st.scope === 'view' || !st.sel)) updateCellsSoon(250);
    if (!st.sel) S.set({ view: [+m.getZoom().toFixed(2), +m.getCenter().lat.toFixed(4), +m.getCenter().lng.toFixed(4)] });
  });

  const grip = $('#swipe .swipe-grip');
  let dragging = false;
  const move = (x) => {
    const r = $('#stage').getBoundingClientRect();
    S.set({ comparePos: Math.min(0.95, Math.max(0.05, (x - r.left) / r.width)) });
  };
  grip.addEventListener('pointerdown', (e) => { dragging = true; grip.setPointerCapture(e.pointerId); });
  grip.addEventListener('pointermove', (e) => { if (dragging) move(e.clientX); });
  grip.addEventListener('pointerup', () => { dragging = false; });
}

// ---- sidebar: collapsible on desktop (the phone layout keeps its bottom sheet) --------------------
function setSide(off) {
  document.getElementById('app').classList.toggle('side-off', !!off);
  try { localStorage.setItem('borders.side', off ? 'off' : 'on'); } catch { /* ignore */ }
  // the map's container changes width: let MapLibre re-measure once the transition has run
  setTimeout(() => views().forEach((v) => v.map.resize()), 260);
}

// ---- menu ------------------------------------------------------------------------------------------
function wireMenu() {
  const menu = $('#menu');
  const items = [['about', 'About'], ...(cfg.site.github ? [['github', 'Source on GitHub']] : []),
    ['theme', 'Light / dark'], ['copy', 'Copy link'], ['reset', 'Reset']];
  menu.innerHTML = items.map(([id, l]) => (id === 'github' ? `<a href="${esc(cfg.site.github)}" target="_blank" rel="noopener">${l}</a>` : `<button data-m="${id}">${l}</button>`)).join('');
  initMenus();
  $('#menuBtn').onclick = () => toggleMenu('menu');
  menu.addEventListener('click', (e) => {
    if (e.target.closest('button, a')) toggleMenu('menu', false);
    const b = e.target.closest('[data-m]');
    if (!b) return;
    const id = b.dataset.m;
    if (id === 'about') S.set({ panel: 'about' });
    if (id === 'theme') S.set({ theme: S.get().theme === 'dark' ? 'light' : 'dark' });
    if (id === 'copy') ctx.act.run('copy');
    if (id === 'reset') { location.hash = ''; location.reload(); }
  });
  $('#home').onclick = (e) => { e.preventDefault(); clearSelection(); };
  $('#sideToggle').onclick = () => S.set({ side: !S.get().side });
  $('#sideOpen').onclick = () => S.set({ side: false });
  wireSheet();
  wireSideResize();
}

/** Desktop: drag the side panel's right edge to set its width (decision W1); remembered; double-click resets. */
function wireSideResize() {
  const side = $('#side');
  const h = document.createElement('div');
  h.className = 'side-resize';
  h.title = 'Drag to resize the panel (double-click to reset)';
  h.setAttribute('role', 'separator');
  h.setAttribute('aria-orientation', 'vertical');
  side.appendChild(h);
  let start = null; let raf = 0;
  const setW = (w) => document.documentElement.style.setProperty('--side-w', `${Math.round(Math.min(720, Math.max(300, w)))}px`);
  const resize = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => views().forEach((v) => v.map.resize())); };
  h.addEventListener('pointerdown', (e) => {
    if (isMobile()) return;
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    start = { x: e.clientX, w: side.getBoundingClientRect().width };
    document.body.classList.add('resizing');
  });
  h.addEventListener('pointermove', (e) => { if (start) { setW(start.w + e.clientX - start.x); resize(); } });
  const end = () => {
    if (!start) return;
    start = null;
    document.body.classList.remove('resizing');
    try { localStorage.setItem('borders.sideW', String(Math.round(side.getBoundingClientRect().width))); } catch { /* private mode */ }
    resize();
  };
  h.addEventListener('pointerup', end);
  h.addEventListener('pointercancel', end);
  h.addEventListener('dblclick', () => { setW(cfg.ui.sidebar_width || 392); try { localStorage.removeItem('borders.sideW'); } catch { /* */ } resize(); });
}

/**
 * Phone bottom sheet: three heights (peek, half, full). Swipe up or down on the handle or the header to move a
 * step; a tap there opens it further (from full, back to peek). Buttons, links and the search box keep their own taps.
 */
function wireSheet() {
  const side = $('#side');
  const now = () => (side.classList.contains('peek') ? 0 : side.classList.contains('full') ? 2 : 1);
  const set = (i) => { side.classList.toggle('peek', i === 0); side.classList.toggle('full', i === 2); };
  let drag = null;
  const end = (y) => {
    if (!drag) return;
    const dy = y - drag.y;
    if (Math.abs(dy) < 12) set(drag.i === 2 ? 0 : drag.i + 1);
    else set(Math.max(0, Math.min(2, drag.i + (dy < 0 ? 1 : -1) * (Math.abs(dy) > 220 ? 2 : 1))));
    drag = null;
  };
  for (const el of [$('#sheetHandle'), side.querySelector('.mast'), $('#crumbs')]) {
    el.addEventListener('pointerdown', (e) => {
      if (!isMobile() || e.target.closest('button, a, input, .menu')) return;
      e.preventDefault();                       // no text selection or native drag, which would cancel the swipe
      el.setPointerCapture?.(e.pointerId);      // the release comes back here, never as a click on the map
      drag = { y: e.clientY, last: e.clientY, i: now() };
    });
    el.addEventListener('pointermove', (e) => { if (drag) drag.last = e.clientY; });
    el.addEventListener('pointerup', (e) => end(e.clientY));
    el.addEventListener('pointercancel', () => end(drag ? drag.last : 0));
  }
  // the search opens the panel: its answers and the phone's keyboard need the room. Afterwards the height comes back, a
  // moment later, so that the tap on an answer still finds it; a chosen seat or city keeps the panel half open
  const box = $('#search'); let was = null;
  box.addEventListener('focus', () => { if (isMobile() && was == null && now() < 2) { was = now(); set(2); } });
  box.addEventListener('blur', () => setTimeout(() => {
    if (was == null || document.activeElement === box) return;
    const st = S.get();
    if (now() === 2) set(st.sel || st.cities ? 1 : was);
    was = null;
  }, 250));
  $('#sheetHandle').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); set(now() === 2 ? 0 : now() + 1); } });
}

// ---- subscriptions -----------------------------------------------------------------------------------
function subscribe() {
  S.on(['theme'], (st) => {
    document.documentElement.dataset.theme = st.theme;
    document.querySelector('meta[name=theme-color]').content = st.theme === 'dark' ? '#131417' : '#f5f3ee';
    try { localStorage.setItem('borders.theme', st.theme); } catch { /* ignore */ }
  });
  S.on(['basemap'], (st, prev) => {
    const bm = cfg.basemaps.find((b) => b.id === st.basemap) || cfg.basemaps[0];
    view.setBasemap(bm);
    if (bm.overlays_off?.length) S.set({ overlays: st.overlays.filter((o) => !bm.overlays_off.includes(o)) });
    else if (!st.overlays.length && cfg.basemaps.find((b) => b.id === prev.basemap)?.overlays_off?.length) S.set({ overlays: D.overlays || [] });
    view.setOverlays(effectiveOverlays(S.get(), st.basemap));
    mirror();
    recolour();
  });
  S.on(['overlays'], (st) => { view.setOverlays(effectiveOverlays(st, st.basemap)); mirror(); });
  S.on(['ver', 'level', 'labels', 'outline', 'states', 'dy'], async (st, prev, changed) => {
    if (changed.has('states')) drawOthers(st);
    if ((changed.has('level') || changed.has('ver')) && !st.states) { toast('Loading…', { spin: true }); }
    await applyLines().catch((e) => console.error(e));
    toast('');
    if (changed.has('level') || changed.has('ver') || (changed.has('states') && !st.states)) recolour();
  });
  S.on(['cities', 'basemap', 'state'], () => { try { applyCities(); } catch (e) { console.error(e); } });
  // anything else chosen leaves the list of cities
  S.on(['sel', 'states', 'wards', 'colour', 'compare', 'level', 'hex', 'state'], (st, prev, changed) => { if (st.cities && !changed.has('cities')) S.set({ cities: false, filter: '' }); });
  S.on(['wards', 'wlines', 'wpc', 'wac', 'wdt', 'booths', 'ar', 'cities', 'compare'], () => { applyLines().catch((e) => console.error(e)); });
  S.on(['wards', 'sel', 'ward', 'wcol', 'colour', 'labels', 'basemap', 'state', 'compare', 'states'], () => {
    applyWards().catch((e) => { console.error(e); S.set({ wards: null, ward: null }); toast('The ward map could not be loaded', { ttl: 3500 }); });
  });
  S.on(['booths', 'be', 'booth', 'colour', 'colourBy', 'sel', 'ver', 'level', 'basemap', 'state', 'compare', 'states'], () => {
    applyBooths().catch((e) => { console.error(e); S.set({ booths: false, booth: null }); toast('The booths could not be loaded', { ttl: 3500 }); });
  });
  S.on(['ar', 'area', 'colour', 'labels', 'basemap', 'state', 'compare', 'states'], () => {
    applyAreas().catch((e) => { console.error(e); S.set({ ar: null, area: null }); toast('The outlines could not be loaded', { ttl: 3500 }); });
  });
  S.on(['colour'], (st) => { if (st.colour && st.wcol) S.set({ wcol: null }); });   // one colouring at a time: the seats' or the wards'
  S.on(['sel', 'wards', 'dy'], () => { showSelection(); mirror(); });
  S.on(['level', 'ver'], () => showSegments());
  S.on(['basemap', 'theme'], (st) => { if (st.colour) setTimeout(recolour, 60); });   // fill strength follows the basemap's darkness
  S.on(['colour', 'colourBy', 'shade'], (st, prev, changed) => {
    if (changed.has('colour') && !st.colour) {
      rt.segs = null;
      stopResultsPlay(renderTimeline);
      if (natBase != null) { const v = natBase; natBase = null; if (st.ver !== v) S.set({ ver: v }); }   // the landing's map before
    }
    recolour();
    renderPanel();
  });
  S.on(['level', 'ver'], (st, prev, changed) => {
    if (changed.has('ver') && st.ver !== natVer) natBase = null;   // the visitor chose a map: keep it
    const e = st.colour ? colouredElection() : null;
    if (e && (st.level !== colourLevel(e, st) || (st.ver !== 'both' && st.ver !== e.ver))) S.set({ colour: null });
  });
  S.on(['mask', 'var', 'colour'], (st) => views().forEach((v) => v.setSelection(st.sel ? rt.selFeat : null, st.mask, lensOf(st).none && !st.wards, !!st.colour)));
  S.on(['hex'], (st) => views().forEach((v) => v.setHexSelection(st.hex)));
  S.on(['here'], (st) => views().forEach((v) => v.setHere(st.here)));
  S.on(['res', 'scope', 'sel'], () => updateCellsSoon(st0Ready ? 50 : 0));
  S.on(['var', 'year', 'mode', 'from', 'density', 'cbSafe', 'hexLines', 'threeD', 'opacity', 'ramp', 'rev', 'breaks', 'height', 'heightBy'], (st) => {
    const lens = lensOf(st);
    if (ctx.cs && !lens.none && !resAvailable(lens, ctx.cs.res)) updateCellsSoon(0);
    else recolour();
  });
  S.on(['opacity'], (st) => views().forEach((v) => v.setFillOpacity(st.opacity)));
  S.on(['lineScale'], (st) => views().forEach((v) => v.setLineScale(st.lineScale)));
  S.on(['threeD'], (st) => {
    view.map.easeTo({ pitch: st.threeD ? (cfg.hex.pitch_3d ?? 52) : 0, duration: MOVE.turn });
    if (st.threeD && lensOf(st).none) S.set({ var: cfg.variables[0].id }); // 3D needs something to measure
  });
  S.on(['side'], (st) => setSide(st.side));
  S.on(['compare'], (st, prev) => { if (!!st.compare !== !!prev.compare) setCompare(!!st.compare); });
  S.on(['comparePos'], positionSwipe);
  S.on(['sel', 'hex', 'here', 'panel', 'filter', 'limit', 'level', 'dy', 'ver', 'listVer', 'theme', 'basemap', 'var', 'states', 'wards', 'cities', 'ward', 'wcol', 'wpan', 'wsel', 'compare', 'booths', 'be', 'booth', 'ar', 'area'], () => renderPanel());
  // your own position (Find me) is never written into shareable links
  S.on(null, (st) => writeHash({ ...st, wpan: !st.wards || st.wpan, wsel: !!st.wards && st.wsel, sel: st.sel ? { ver: st.sel.ver, level: st.sel.level, no: unit(st.sel).no, dy: dtYear() } : null, dy: dtYear() === '2001' && st.level === 'dt' && !st.sel ? '2001' : 'now', view: st.sel || st.here ? null : st.view, hex: st.here ? null : st.hex }, DEFAULTS));
}

// ---- start --------------------------------------------------------------------------------------------
await view.ready;
document.documentElement.dataset.theme = S.get().theme;
if (sideOff) document.getElementById('app').classList.add('side-off');
const st0 = S.get();
view.setBasemap(cfg.basemaps.find((b) => b.id === st0.basemap) || cfg.basemaps[0]);
view.setOverlays(effectiveOverlays(st0, st0.basemap));
view.setFillOpacity(st0.opacity);
// status bar (scale, camera height, pointer coordinates) and the ruler, on the main map
if (cfg.features.coordinates !== false) initStatusBar(view.map, { el: $('#statusbar'), toast });
else $('#statusbar').hidden = true;
if (cfg.features.measure) {
  ctx.measure = initMeasure(view.map, {
    card: $('#measureCard'),
    onChange: (on) => { rt.measuring = on; $('#tip').hidden = true; document.querySelectorAll('[data-tool="measure"]').forEach((b) => b.classList.toggle('on', on)); },
  });
}
initPanel(ctx);
initControls(ctx);
initSearch(ctx);
initStates(ctx);
initFolds(ctx);
initColour(ctx);
toast('Loading…', { spin: true });
applyLines().catch((e) => console.error(e)).then(() => { if ($('#toast').textContent.startsWith('Loading')) toast(''); recolour(); });
await outlineReady;
wireMap();
wireMenu();
subscribe();
if (!hash.ver && !STATE.national && VERS.some((v) => v !== olderOf(STATE) && VMETA[v].outline)) {   // a link from before the 2018 map of Andhra Pradesh and Telangana says 2008 for
  // today's seats, or an election and no map: open it on the election's map, else on the newest; the seat numbers are the same on both
  ensureIndex().then(() => {
    const { sel, colour } = S.get(); const ver = (colour && colouredElection()?.ver) || VERS[VERS.length - 1];
    if (sel && sel.level !== 'dt' && sel.ver !== olderOf(STATE) && sel.ver !== ver) S.set({ ver, sel: { ...sel, ver } });
    else if (!sel && S.get().ver !== ver) S.set({ ver });
  }).catch(() => {});
}
if (st0.sel) { showSelection(); const u = unit(st0.sel); if (!hash.view && u.bbox) fit(u.bbox, { duration: 0 }); }
if (st0.wards) {   // a link to a ward map
  applyWards().then(() => {
    const st = S.get(); const mp = wardMap(st.wards);
    if (!mp || hash.view || !st.wpan) return;
    const b = st.ward && wardBox(st.ward);
    fit(b || mp.bbox, { duration: 0, maxZoom: b ? 14 : 12 });
  })
    .catch((e) => { console.error(e); S.set({ wards: null, ward: null }); });
} else if (st0.cities) applyCities();   // a link to the list of cities
else if (st0.compare) await setCompare(true);
if (st0.ar) {   // a link to taluks, hoblis, gram panchayats or villages
  applyAreas().catch((e) => { console.error(e); S.set({ ar: null, area: null }); });
  if (st0.area && !st0.view) areaBox(st0.area).then((b) => { if (b) fit(b.flat(), { maxZoom: 13 }); }).catch(() => {});
}
if (st0.booths) applyBooths().catch((e) => { console.error(e); S.set({ booths: false, booth: null }); });   // a link to the booths
if (st0.threeD) view.map.setPitch(cfg.hex.pitch_3d ?? 52);
st0Ready = true;
$('#side').classList.toggle('peek', !!(isMobile() && !st0.sel && !st0.cities));   // index.html has set the same before the first picture
renderPanel();
await updateCells();
setTimeout(ensureTowns, 1500);
if (hash.hex && h3.isValidCell(hash.hex)) S.set({ hex: hash.hex });
renderLens();
renderTimeline();
// warm the other level once the first view is drawn
const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1));
setTimeout(() => idle(() => VERS.forEach((v, i) => setTimeout(() => ensureGeo(v, st0.level === 'ac' ? 'pc' : 'ac'), i * 800))), 4000);
if (LOCATE_ON_BOOT) locate();   // Find me opened this state: finish the job here
