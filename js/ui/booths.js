// Polling booths (owner, 29 Dec 2026; decision E85): the "Booths" switch in the top bar puts every booth with a known place
//   on the map, over whatever is shown, in the colour of the party or alliance that led there; a pin opens what happened in
//   that booth. In a state and, for the Lok Sabha years, on the India page.
//   st.booths: on or off. st.be: the election chosen for them; while the map is coloured by an election they follow that one.
//   st.booth: the open booth, "<state>.<Assembly seat no>.<booth no>". They rest in the States view and while two maps are swiped.
//   Data (pipeline/booths.py), read when first asked for: data/<state>/booths/index.json (elections, booths counted by seat),
//   <election>/pins.json (all places, small), <election>/<seat>.json (every booth's votes, with or without a place);
//   Published, all of it is encrypted and opens with a passkey (data/lock.js), asked for when the switch is turned on.
//   data/IN/booths/<year>.json: one dot per 4 km square for all of India; closer in, the states in view show their own pins.
import { esc } from '../scales.js';
import { list, unit } from '../data/units.js';
import { getJSON } from '../data/net.js';
import { locked } from '../data/lock.js';
import { askPasskey } from './passkey.js';
import { ensureIndex, idx, partyColour, partyName, fallbackColour, blocColour, blocName, electionLabel, winnerHead, barRow } from './results.js';

let CTX = null;
const IDXS = new Map();   // state (or IN) -> its index | Promise
const PINS = new Map();   // "<state>/<election>" -> Promise(pins)
const SEATS = new Map();  // "<state>/<election>/<seat>" -> its booths | Promise
let shown = null;         // what is drawn: {id, fs, from: Map("<state>.<seat>" -> its first pin), ps: [[party, alliance]], bl, dots}
let tok = 0;
let last = null;          // the election shown before: {c: state, k: its key}
const EMPTY = { type: 'FeatureCollection', features: [] };
const LAYERS = ['bt-pin', 'bt-ring'];
const TOUCH = 9;          // from this zoom on a pointer meets the pins
const CLOSE = 6.4;        // the India page: from this zoom on the states' own pins
const GREY = '#8d877b';
const num = (n) => Math.round(n).toLocaleString('en-IN');
const code = () => CTX.STATE.code;

export function initBooths(ctx) { CTX = ctx; }
export const hasBooths = () => !!CTX?.STATE.booths;
export const boothsOn = (st = CTX.S.get()) => !!st.booths && !st.compare && !st.states && hasBooths() && !locked();
const index = () => { const d = IDXS.get(code()); return d instanceof Promise ? null : d || null; };
export function ensureBoothIndex() {
  const c = code(); const d = IDXS.get(c);
  if (d) return Promise.resolve(d);
  const p = getJSON(`data/${c}/booths/index.json`).then((x) => { IDXS.set(c, x); return x; }).catch((e) => { IDXS.delete(c); throw e; });
  IDXS.set(c, p);
  return p;
}
/** The elections with booths, oldest first: the results' own entries. */
const elections = () => { const I = index(); return I ? (idx()?.elections || []).filter((e) => I.e[e.key]) : []; };
/** The election the booths show: the one that colours the map, else the one chosen, else the newest held on the map shown (Assembly
 *  elections over the Assembly seats, Lok Sabha years over the Lok Sabha seats). */
export function boothElection(st = CTX.S.get()) {
  const all = elections();
  if (st.colour) return all.find((e) => e.key === st.colour) || null;
  const here = all.filter((e) => st.ver === 'both' || e.ver === 'both' || e.ver === st.ver);
  const own = here.filter((e) => e.house === (st.level === 'pc' ? 'LS' : 'VS'));
  return here.find((e) => e.key === st.be) || own[own.length - 1] || here[here.length - 1] || null;
}
/** The states' own elections behind it: [[state, election key]] (one, but for the India page). */
const partsOf = (e) => (e.national ? Object.entries(index().e[e.key].st) : [[code(), e.key]]);
const keyIn = (e, c) => (e.national ? index().e[e.key].st[c] : e.key);
const verIn = (e, c) => (e.national ? e.roles?.[c] : e.ver);
/** An Assembly seat by its state and number, on the election's map. */
const seatOf = (e, c, no) => list(verIn(e, c), 'ac').find((x) => (e.national ? x.st === c && x.pno === no : x.no === no)) || null;

// ---- colours: the alliance where the election has them and the visitor has not chosen parties, else the party ----------
const byBloc = (st, e) => st.colourBy !== 'party' && (e.national ? !!e.blocs : Object.keys(idx()?.blocs?.[e.key] || {}).length > 0);
const partyCol = (p, key) => (!p || p === 'OTH' || p === 'TIE' ? GREY : partyColour(p, key) || fallbackColour(p));
const blocCol = (b, key, bl) => (b && (bl?.[b]?.[1] || blocColour(b, key))) || null;
const colour = ([p, b], e, bloc, bl) => (bloc && blocCol(b, e.key, bl)) || partyCol(p, e.key);
const partyLabel = (p) => ({ OTH: 'Others', TIE: 'Tied', IND: 'Independent' }[p] || p);

function ensurePins(c, key) {
  const id = `${c}/${key}`;
  if (!PINS.has(id)) PINS.set(id, getJSON(c === 'IN' ? `data/IN/booths/${key}.json` : `data/${c}/booths/${key}/pins.json`).catch((e) => { PINS.delete(id); throw e; }));
  return PINS.get(id);
}
/** One seat's booths, or undefined while they are read (then `ready`); null: none. */
function seatDoc(c, key, no, ready) {
  const at = code(); const id = `${c}/${key}/${no}`;
  const d = SEATS.get(id);
  if (d !== undefined && !(d instanceof Promise)) return d;
  const p = d || getJSON(`data/${c}/booths/${key}/${no}.json`).then((x) => { SEATS.set(id, x); }, () => { SEATS.set(id, null); });
  if (!d) SEATS.set(id, p);
  if (ready) p.then(() => { if (code() === at) ready(); });
  return undefined;
}

// ---- on the map --------------------------------------------------------------------------------------
function addLayers(m) {
  if (m.getSource('booths')) return;
  m.addSource('booths', { type: 'geojson', data: EMPTY, buffer: 16, tolerance: 0 });
  m.addSource('boothsel', { type: 'geojson', data: EMPTY });
  m.addLayer({ id: 'bt-pin', type: 'circle', source: 'booths', paint: {} }, 'z-symbols');
  m.addLayer({ id: 'bt-ring', type: 'circle', source: 'boothsel', paint: { 'circle-color': 'rgba(0,0,0,0)' } }, 'z-symbols');
}
/** The Assembly seats whose pins stay strong: the chosen seat's; null: all. */
function seatNos(st, e) {
  if (e.national || !st.sel || st.sel.level === 'dt' || st.sel.ver !== e.ver) return null;
  return st.sel.level === 'ac' ? [unit(st.sel).no] : list(st.sel.ver, 'ac').filter((a) => a.pc === st.sel.id).map((a) => a.no);
}
function style(m, st, e) {
  const p = CTX.view.pal;
  const bloc = byBloc(st, e);
  const w = shown.ps.length ? ['match', ['get', 'w'], ...shown.ps.flatMap((x, i) => [i, colour(x, e, bloc, shown.bl)]), GREY] : GREY;
  const nos = seatNos(st, e);
  const mine = nos ? ['in', ['get', 'a'], ['literal', nos.map((n) => `${code()}.${n}`)]] : true;
  const rough = ['has', 'm'];
  const r = (a, b, c, d, f) => ['interpolate', ['linear'], ['zoom'], 4, a, 6.5, b, 8.5, c, 11, d, 15, f];
  m.setPaintProperty('bt-pin', 'circle-radius', shown.dots ? r(1, 2, 3, 3, 3) : r(0.7, 1.1, 1.9, 4, 7.5));
  m.setPaintProperty('bt-pin', 'circle-color', ['case', rough, 'rgba(0,0,0,0)', w]);   // places known roughly: hollow
  m.setPaintProperty('bt-pin', 'circle-opacity', nos ? ['case', mine, 1, 0.2] : 1);
  m.setPaintProperty('bt-pin', 'circle-stroke-color', ['case', rough, w, p.label_halo]);
  m.setPaintProperty('bt-pin', 'circle-stroke-opacity', nos ? ['case', mine, 1, 0.2] : 1);
  m.setPaintProperty('bt-pin', 'circle-stroke-width', ['interpolate', ['linear'], ['zoom'], 7, ['case', rough, 0.7, 0], 9, ['case', rough, 1.2, 0.5], 13, ['case', rough, 2, 1]]);
  m.setPaintProperty('bt-ring', 'circle-radius', r(4, 5, 6, 9, 13));
  m.setPaintProperty('bt-ring', 'circle-stroke-width', 3);
  m.setPaintProperty('bt-ring', 'circle-stroke-color', p.selection_data);
}
/** The pins of several states' elections in one list (the India page's dots: no seat, not to be pressed). */
function points(ds) {
  const fs = []; const from = new Map(); const ps = []; const pi = new Map(); const bl = {};
  for (const [c, d] of ds) {
    Object.assign(bl, d.bl);
    const to = d.ps.map((q) => { const k = q.join('|'); if (!pi.has(k)) { pi.set(k, ps.length); ps.push(q); } return pi.get(k); });
    const m = new Set(d.m); let x = 0; let y = 0; let i = 0;
    for (const [a, n] of d.a || [[0, d.x.length]]) {
      const k = `${c}.${a}`;
      from.set(k, fs.length);
      for (const end = i + n; i < end; i++) {
        x += d.x[i]; y += d.y[i];
        fs.push({ type: 'Feature', id: fs.length, properties: { w: to[d.w[i]], a: k, ...(m.has(i) ? { m: 1 } : {}) }, geometry: { type: 'Point', coordinates: [x / 1e5, y / 1e5] } });
      }
    }
  }
  return { fs, from, ps, bl };
}
/** What to draw: [id, [[state, election]]]; the India page draws its dots from afar, closer in the pins of the states in view. */
function wanted(e) {
  if (!e.national) return [`${code()}/${e.key}`, partsOf(e), false];
  const m = CTX.view.map;
  if (m.getZoom() < CLOSE) return [`IN/${e.key}`, [['IN', e.key]], true];
  const [[w, s], [x, n]] = m.getBounds().toArray();
  const near = partsOf(e).filter(([c]) => { const b = CTX.cfg.states.find((q) => q.code === c)?.bbox; return b && b[0] < x && b[2] > w && b[1] < n && b[3] > s; });
  return [`IN/${e.key}/${near.map(([c]) => c).join()}`, near, false];
}
/** Draw the pins (or take them away): called when the switch, the election, the seat, the booth, the colours or the base map change. */
export async function applyBooths() {
  const t = ++tok;
  const m = CTX.view.map;
  const s0 = CTX.S.get();
  if (s0.booths && !s0.compare && !s0.states && hasBooths() && locked()) {
    const ok = await askPasskey('Booths');
    if (t === tok) { CTX.S.set({ booths: false, ...(ok ? {} : { booth: null }) }); if (ok) CTX.S.set({ booths: true }); }   // off and on: all that follows the switch is drawn again
    return;
  }
  if (!boothsOn()) {
    if (shown) { m.getSource('booths').setData(EMPTY); m.getSource('boothsel').setData(EMPTY); }
    if (m.getSource('booths')) for (const l of LAYERS) m.setLayoutProperty(l, 'visibility', 'none');
    shown = null;
    return;
  }
  const had = !!index();
  await Promise.all([ensureIndex(), ensureBoothIndex()]);
  if (t !== tok) return;
  if (!had) CTX.act.boothsReady();
  let e = boothElection();
  if (last?.c === code() && last.k !== (e?.key || null) && CTX.S.get().booth) CTX.S.set({ booth: null });   // numbers are not the same booths in another election
  last = { c: code(), k: e?.key || null };
  addLayers(m);
  const [id, parts, dots] = e ? wanted(e) : [null, [], false];
  if (shown?.id !== id) {
    const ds = await Promise.all(parts.map(async ([c, k]) => [c, await ensurePins(c, k)]));
    if (t !== tok) return;
    shown = e ? { id, dots, ...points(ds) } : null;
    m.getSource('booths').setData(shown ? { type: 'FeatureCollection', features: shown.fs } : EMPTY);
  }
  const st = CTX.S.get(); e = boothElection(st);
  for (const l of LAYERS) m.setLayoutProperty(l, 'visibility', shown ? 'visible' : 'none');
  if (!shown || !e) return;
  style(m, st, e);
  const at = boothPlace(st, e);
  m.getSource('boothsel').setData(at ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: at } }] } : EMPTY);
  if (!had) CTX.act.boothsDrawn();
}
/** After the map has moved: on the India page other states may be in view. */
export function nearBooths() { const e = boothsOn() && index() && boothElection(); if (e?.national && wanted(e)[0] !== shown?.id) applyBooths().catch((x) => console.error(x)); }

const parse = (s) => { const x = /^(\w\w)\.(\d+)\.(.+)$/.exec(s || ''); return x ? { c: x[1], ac: +x[2], no: x[3] } : null; };
/** Where the open booth stands: [lng, lat], or null (not known, or not read yet). */
export function boothPlace(st = CTX.S.get(), e = boothElection(st)) {
  const b = parse(st.booth); const k = b && e && keyIn(e, b.c);
  const d = k ? seatDoc(b.c, k, b.ac) : null;
  const at = d?.b.find((x) => x[0] === b.no)?.[1];
  return at >= 0 ? d.l[at].map((v) => v / 1e5) : null;
}
/** The pin under a screen point: its feature, or null. */
export function boothAt(point, r = 3) {
  const m = CTX.view.map;
  if (!shown || shown.dots || m.getZoom() < TOUCH) return null;
  const far = (f) => { const q = m.project(f.geometry.coordinates); return Math.hypot(q.x - point.x, q.y - point.y); };
  return m.queryRenderedFeatures([[point.x - r, point.y - r], [point.x + r, point.y + r]], { layers: ['bt-pin'] }).sort((a, b) => far(a) - far(b))[0] || null;
}
/** The booths at a pin: {c, ac, d, bs: their rows}; d undefined while they are read. */
function atPin(f, ready) {
  const e = boothElection(); const [c, a] = f.properties.a.split('.'); const ac = +a;
  const d = seatDoc(c, keyIn(e, c), ac, ready);
  const n = f.id - shown.from.get(f.properties.a);
  return { c, ac, d, bs: d ? d.b.filter((b) => b[1] === n) : [] };
}
/** A pin pressed: its booth, or the first of several at one place. */
export function openPin(f) {
  const was = shown;
  const go = () => {
    if (shown !== was || !boothElection()) return;
    const { c, ac, d, bs } = atPin(f, go);
    if (d && bs.length) CTX.act.booth(`${c}.${ac}.${bs[0][0]}`);
  };
  go();
}

// ---- in words -----------------------------------------------------------------------------------------
/** A booth's votes in order: {rows: [[name, party, alliance, votes]], total, others, nota, top, lead: [party, alliance], by}. */
function count(d, b) {
  const n = d.c.length; const v = b.slice(2);
  const others = v[n]; const nota = v[n + 1];
  const rows = d.c.map(([name, p, a], i) => [name, p, a, v[i]]).sort((x, y) => y[3] - x[3]);
  const total = v.reduce((t, x) => t + x, 0);
  const top = rows[0]; const next = rows[1]?.[3] ?? 0;
  const lead = d.p && others > (top?.[3] || 0) ? ['OTH', ''] : !top?.[3] ? ['', ''] : top[3] === next ? ['TIE', ''] : [top[1], top[2]];
  return { rows, total, others, nota, top, lead, by: top ? top[3] - next : 0, share: lead[0] === 'OTH' ? others : top?.[3] };
}
const share = (v, t) => (t > 0 ? `${((100 * v) / t).toFixed(1)}%` : '–');
const stationOf = (d, b) => { const i = d.n?.[d.b.indexOf(b)]; return i >= 0 ? d.s[i] : ''; };
const dot = (q, e, bloc) => `<i class="bdot" style="background:${colour(q, e, bloc)}"></i>`;
const ledShort = (c, e, bloc) => `${dot(c.lead, e, bloc)}${esc(partyLabel(c.lead[0]) || 'No votes')}${c.lead[0] && c.lead[0] !== 'TIE' ? ` <small>${share(c.share, c.total)}</small>` : ''}`;

export function boothTipHTML(f, ready) {
  const st = CTX.S.get(); const e = boothElection(st);
  if (!shown || !e) return '';
  const bloc = byBloc(st, e);
  const { c, ac, d, bs } = atPin(f, ready);
  const seat = seatOf(e, c, ac);
  const names = d ? [...new Set(bs.map((b) => stationOf(d, b)).filter(Boolean))] : [];
  const q = shown.ps[f.properties.w];
  return `<span class="tv-pc"><b>${bs.length === 1 ? `Booth ${esc(bs[0][0])}` : bs.length ? `${bs.length} booths` : 'Booth'}</b></span>${names.length ? `<span class="tv-ac bname">${esc(names[0])}</span>` : ''}<span class="tv-ac">AC ${esc(seat?.name || ac)}</span>
    <div class="t3 rtip">${d ? bs.slice(0, 6).map((b) => `<div class="btl">${bs.length > 1 ? `<b>${esc(b[0])}</b>` : ''}${ledShort(count(d, b), e, bloc)}</div>`).join('') + (bs.length > 6 ? `<div class="btl">+${bs.length - 6}</div>` : '') : `<div class="btl">${dot(q, e, bloc)}${esc(partyLabel(q[0]))}</div>`}</div>`;
}

/** The open booth's card: what it is, and every candidate's votes there; other booths at the same place are a press away. */
export function boothCardHTML(st) {
  const b = parse(st.booth);
  if (!b || !boothsOn(st) || !index()) return '';
  const e = boothElection(st); const key = e && keyIn(e, b.c);
  if (!key) return '';
  const d = seatDoc(b.c, key, b.ac, CTX.act.boothsDrawn);
  const seat = seatOf(e, b.c, b.ac); const v = verIn(e, b.c);
  const pc = seat?.pc != null ? list(v, 'pc')[seat.pc] : null;
  const close = '<button class="wx" data-booth="" title="Close" aria-label="Close">✕</button>';
  const kick = `<div class="kicker">${esc(electionLabel(e))}</div>`;
  const x = d?.b.find((q) => q[0] === b.no);
  if (!x) return `<section class="wcard bcard">${close}${kick}<h2 class="title">Booth ${esc(b.no)}</h2><p class="note">${d === undefined ? 'Loading…' : 'No result.'}</p></section>`;
  const bloc = byBloc(st, e);
  const same = x[1] >= 0 ? d.b.filter((q) => q[1] === x[1]) : [];
  const c = count(d, x); const [lp, lb] = c.lead;
  const name = stationOf(d, x);
  const at = x[1] >= 0 ? d.l[x[1]].map((q) => q / 1e5) : null;
  const seatBtn = (u, l) => `<button class="nm-btn" data-sel="${v}:${l}:${u.id}">${esc(u.name)}</button>`;
  const rows = [
    name ? ['Station', esc(name)] : null,
    ['AC', seat ? seatBtn(seat, 'ac') : b.ac], pc ? ['PC', seatBtn(pc, 'pc')] : null,
    e.national ? ['State', esc(CTX.cfg.states.find((q) => q.code === b.c)?.name || '')] : null,
    ['Place', at ? `<a href="https://www.google.com/maps?q=${at[1].toFixed(5)},${at[0].toFixed(5)}" target="_blank" rel="noopener">${at[1].toFixed(4)}, ${at[0].toFixed(4)}</a>${d.m?.includes(x[1]) ? ' <span class="rtag-inc">approximate</span>' : ''}` : 'not on the map'],
    same.length > 1 ? ['Booths here', `<span class="ryears">${same.map((q) => `<button data-booth="${b.c}.${b.ac}.${esc(q[0])}" class="${q === x ? 'on' : ''}" aria-pressed="${q === x}">${esc(q[0])}</button>`).join('')}</span>`] : null,
  ].filter(Boolean);
  const head = lp === 'TIE' || lp === 'OTH' ? `<div class="wparty"><b>${partyLabel(lp)}</b></div>` : winnerHead(['', lp], e.key, false);
  const win = lp ? `<div class="rwin"><i style="background:${partyCol(lp, e.key)}"></i><div>${head}${lb && lb !== lp ? `<div class="rta"><i style="background:${blocCol(lb, e.key, shown?.bl) || GREY}"></i>${esc(blocTitle(lb, e))}</div>` : ''}${lp !== 'TIE' && lp !== 'OTH' ? `<div class="rm">led by <b>${num(c.by)}</b> (${share(c.by, c.total)})</div>` : ''}</div></div>` : '';
  const pct = (n) => (c.total > 0 ? (100 * n) / c.total : NaN);
  const bars = c.rows.map(([n, p, a, n1]) => barRow(esc(n || (p === 'IND' ? 'Independents' : partyName(p, e.key)) || '–'), `${esc(p || '')}${a && a !== p ? ` · ${esc(a)}` : ''}`, num(n1), pct(n1), partyCol(p, e.key), partyName(p, e.key) || '')).join('')
    + (c.others ? barRow('Others', '', num(c.others), pct(c.others), GREY) : '') + (c.nota ? barRow('NOTA', '', num(c.nota), pct(c.nota), '#b5ada0') : '');
  const el = d.e?.[d.b.indexOf(x)];
  const facts = `<div class="rfacts">${el ? `<span><small>Turnout</small>${share(c.total, el)}</span><span><small>Electors</small>${num(el)}</span>` : ''}<span><small>Votes</small>${num(c.total)}</span></div>`;
  return `<section class="wcard bcard">${close}${kick}<h2 class="title">Booth ${esc(x[0])}</h2><dl>${rows.map(([k, t]) => `<dt>${k}</dt><dd>${t}</dd>`).join('')}</dl>${win}<div class="rrows">${bars}</div>${facts}</section>`;
}
const blocTitle = (b, e) => shown?.bl?.[b]?.[0] || blocName(b, e.key);

const counted = (p, n) => (p === n ? `${num(n)} booths on the map` : `${num(p)} of ${num(n)} booths on the map`);
/** Who led in how many booths, as bars: `w` = [[party, alliance, booths]]. */
function ledHTML(w, n, e, bloc) {
  const by = new Map();
  for (const [p, b, k] of w) {
    const a = bloc && b && blocCol(b, e.key, shown?.bl) ? b : '';
    const id = a ? `b:${a}` : p; const t = by.get(id) || { t: a ? blocTitle(a, e) : p === 'OTH' || p === 'TIE' || p === 'IND' ? partyLabel(p) : partyName(p, e.key), c: colour([p, b], e, bloc, shown?.bl), n: 0 };
    t.n += k; by.set(id, t);
  }
  const all = [...by.values()].sort((a, b) => b.n - a.n); const rest = all.slice(5).reduce((t, x) => t + x.n, 0);
  return `<div class="rhouse">Led in</div><div class="rrows bled">${[...all.slice(0, 5), ...(rest ? [{ t: 'All others', c: GREY, n: rest }] : [])].map((x) => barRow(esc(x.t), '', '', (100 * x.n) / n, x.c, '', num(x.n))).join('')}</div>`;
}
/** The side panel's part on booths: India's, a state's, a Lok Sabha seat's or an Assembly seat's (with the list of its booths). */
export function boothsSectionHTML(st) {
  if (!boothsOn(st)) return '';
  const I = index(); const e = I && boothElection(st);
  if (!e) return '';
  const x = I.e[e.key]; const bloc = byBloc(st, e);
  const head = (n) => `<h2 class="h2">Booths <small>${esc(electionLabel(e))}</small></h2><p class="lede-s">${n}</p>`;
  if (!st.sel) return head(counted(x.p, x.n)) + ledHTML(x.w, x.n, e, bloc);
  const nos = seatNos(st, e);
  if (!nos) return '';
  const have = nos.filter((n) => x.ac[n]);
  if (!have.length) return head('None for this seat');
  const line = counted(have.reduce((t, n) => t + x.ac[n][1], 0), have.reduce((t, n) => t + x.ac[n][0], 0));
  const ds = have.map((n) => seatDoc(code(), e.key, n, CTX.act.boothsDrawn));
  if (ds.some((d) => d === undefined)) return `${head(line)}<p class="note">Loading…</p>`;
  const led = new Map(); let all = 0;
  for (const d of ds) for (const b of d?.b || []) { const q = count(d, b).lead; all += 1; if (q[0]) { const k = q.join('|'); led.set(k, [...q, (led.get(k)?.[2] || 0) + 1]); } }
  const sum = ledHTML([...led.values()], all, e, bloc);
  if (st.sel.level !== 'ac' || !ds[0]) return head(line) + sum;
  const d = ds[0]; const ac = have[0];
  const q = (st.filter || '').trim().toUpperCase();
  const names = d.b.map((b) => stationOf(d, b));
  const rows = d.b.map((b, i) => [b, names[i]]).filter(([b, n]) => !q || b[0].toUpperCase().startsWith(q) || (q.length > 2 && n.toUpperCase().includes(q)));
  const lim = st.limit || 60;
  const row = ([b, n]) => {
    const k = `${code()}.${ac}.${b[0]}`; const c = count(d, b);
    return `<button class="row brow${k === st.booth ? ' on' : ''}" data-booth="${esc(k)}" data-fly="1"><span class="rk">${esc(b[0])}</span><span class="nm">${esc(n)}</span><span class="vl${b[1] < 0 ? ' off' : ''}"${b[1] < 0 ? ' title="Not on the map"' : ''}>${ledShort(c, e, bloc)}</span></button>`;
  };
  return `${head(line)}${sum}<input class="filter" id="listFilter" placeholder="${names.some(Boolean) ? 'Booth number or station' : 'Booth number'}" aria-label="Find a booth" value="${esc(st.filter)}">
    <div class="rows">${rows.slice(0, lim).map(row).join('') || '<div class="note">No match.</div>'}</div>
    ${rows.length > lim ? `<button class="more" data-act="more">Show all ${num(rows.length)}</button>` : ''}`;
}

/** The switch's own options: the election, how its booths are coloured, and how many of them are on the map. */
export function boothsDropHTML(st) {
  if (!hasBooths()) return `<span class="bnote">No booths in ${esc(CTX.STATE.name)} yet</span>`;
  if (locked()) return '<span class="bnote">Passkey needed</span>';
  const I = index(); const e = I && idx() && boothElection(st);
  if (!I || !idx()) return '<span class="bnote">Loading…</span>';
  const all = elections().slice().reverse();
  const grp = (h, t) => { const xs = all.filter((x) => x.house === h); return xs.length ? `<optgroup label="${t}">${xs.map((x) => `<option value="${x.key}"${x === e ? ' selected' : ''}>${esc(electionLabel(x))}</option>`).join('')}</optgroup>` : ''; };
  const x = e && I.e[e.key];
  const by = e && !st.colour && (e.national ? e.blocs : Object.keys(idx().blocs?.[e.key] || {}).length) ? `<span class="seg sm">${[['bloc', 'Alliance'], ['party', 'Party']].map(([v, n]) => `<button data-k="colourBy" data-v="${v}" class="${(v === 'party') === (st.colourBy === 'party') ? 'on' : ''}">${n}</button>`).join('')}</span>` : '';   // while the seats are coloured, their own switch does it
  return `<label class="wcity"><span class="lw">Booths</span><select data-bpick aria-label="Election of the booths">${e ? '' : '<option value="" selected>Choose an election</option>'}${grp('VS', 'Assembly')}${grp('LS', 'Lok Sabha')}</select></label>${by}<span class="bnote">${x ? counted(x.p, x.n) : 'No booths for this election'}</span>`;
}
