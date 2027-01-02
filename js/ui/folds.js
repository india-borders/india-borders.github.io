// Collapsible map panels (decisions P1 and P2, 22 Nov 2026).
//   Every floating panel (the top bar, Layers, tools, base maps, the status bar) folds to a slim tab with its
//   title; one click on the tab restores it. Folds are remembered per viewer (localStorage).
//   With a mouse the top bar folds by itself and opens again when the pointer comes back to its place (owner, 29 Dec 2026,
//   as Layers does on India Under Hexagon); its pin keeps it open.
//   "Clean map" (key H, or the tool button) hides every panel, the side panel included, and one button (or H
//   again) brings them all back. On the phone the top bar starts folded to a one-line chip with the current choice.
import { esc } from '../scales.js';
import { lensOf } from '../lens.js';
import { colouredElection, colourTitle, resultsPlaying } from './colour.js';

const KEY = 'borders.folds';
const isMobile = () => window.matchMedia('(max-width: 820px)').matches;
let CTX = null;
let folds = {};

const TITLES = {
  lensbar: () => barSummary(),
  tools: () => 'Tools',
  bases: () => 'Base map',
  statusbar: () => 'Scale',
};
const FOLD_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const OPEN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** One line for the folded top bar: which map, which level, and what the map is coloured by. */
function barSummary() {
  const { S, VMETA, VERS, cfg } = CTX;
  const st = S.get();
  const ver = st.compare ? `${VMETA[CTX.OLD].label} | ${VMETA[VERS[VERS.length - 1]].label}` : st.ver === 'both' ? (VERS.length > 2 ? 'All maps' : 'Both maps') : VMETA[st.ver]?.label || '';
  const lv = st.states ? 'States' : st.wards ? 'Wards' : cfg.boundaries.levels[st.level]?.label || '';
  const l = lensOf(st);
  const bt = st.booths ? ' · Booths' : '';
  const ce = colouredElection();
  const what = ce ? ` · ${colourTitle(ce)}` : l.none ? '' : ` · ${l.label} ${l.mode === 'change' ? `${l.from}–${l.year}` : l.year}`;
  return `${ver} · ${lv}${bt}${what}`;
}

function load() {
  try { folds = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { folds = {}; }
  // the top bar starts open everywhere, phone included (decision U1: the map and level controls are visible at once);
  // a viewer who folds it keeps it folded
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(folds)); } catch { /* private mode */ } }
// the phone and the desktop keep separate memories for the top bar (it is much bigger on a phone)
const fkey = (id) => (id === 'lensbar' && isMobile() ? 'lensbar_m' : id);

/** The tab (shown when folded) and the fold button (shown when open) inside a panel; re-added if a render wiped them. */
export function foldControls(id) {
  const t = TITLES[id] ? TITLES[id]() : id;
  return `<button class="fold-btn" data-fold="${id}" title="Fold (H hides all)" aria-label="Fold this panel">${FOLD_SVG}</button>`
    + `<button class="ftab" data-unfold="${id}" title="Show this panel" aria-label="Show ${esc(t)}"><span>${esc(t)}</span>${OPEN_SVG}</button>`;
}

function ensure(id) {
  const el = document.getElementById(id);
  if (!el) return null;
  if (!el.querySelector(`:scope > [data-fold="${id}"]`)) el.insertAdjacentHTML('beforeend', foldControls(id));
  return el;
}

function apply(id) {
  const el = ensure(id);
  if (!el) return;
  if (id === 'lensbar') pinButton(el);
  const on = !!folds[fkey(id)];
  el.classList.toggle('folded', on);
  const tab = el.querySelector(`:scope > [data-unfold="${id}"] span`);
  if (tab && TITLES[id]) tab.textContent = TITLES[id]();
}

export function setFold(id, on) {
  folds[fkey(id)] = !!on;
  save();
  apply(id);
}

/**
 * The top bar hides itself: open at first, it folds to its one-line tab when the pointer has been away for AWAY ms, and opens as it
 * was left when the pointer rests on its place again. Not while its pin is set, a list in it is open, a key press is in it or the
 * years play. Only with a mouse: a finger cannot hover, so on a phone the bar keeps its button.
 */
const AWAY = 2500; const FIRST = 7000; const REST = 140; const NEAR = 12;
const PIN = 'borders.barPin';
const PIN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4h6l-1 6 3.5 3.5h-11L10 10 9 4zM12 13.5V20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const mouse = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches && !isMobile();
let pinned = false;
function pinButton(bar) {
  if (!mouse() || bar.querySelector(':scope > .bar-pin')) return;
  bar.insertAdjacentHTML('beforeend', `<button class="bar-pin${pinned ? ' on' : ''}" aria-pressed="${pinned}" title="${pinned ? 'Kept open' : 'Keep open'}" aria-label="Keep this panel open">${PIN_SVG}</button>`);
}
function autoBar() {
  const bar = document.getElementById('lensbar');
  try { pinned = localStorage.getItem(PIN) === '1'; } catch { /* private mode */ }
  if (!mouse()) return;
  delete folds.lensbar;   // each visit starts with it open
  let away = 0; let back = 0; let raf = 0; let px = -1; let py = -1; let held = false; let armed = true; let box = null; let first = true; const born = performance.now();
  const rects = () => [bar, document.getElementById('wdrop')].filter(Boolean).map((el) => el.getBoundingClientRect()).filter((r) => r.width);
  const at = (r, m) => px >= r.left - m && px <= r.right + m && py >= r.top - m && py <= r.bottom + m;
  const busy = () => held || resultsPlaying() || !!bar.querySelector(':focus-visible, select:focus');
  const isOpen = () => !folds.lensbar;
  const show = (open) => { clearTimeout(away); clearTimeout(back); away = 0; back = 0; folds.lensbar = !open; apply('lensbar'); if (open) { bar.classList.add('pop'); setTimeout(() => bar.classList.remove('pop'), 200); } };
  const fold = () => {
    away = 0;
    if (pinned || !mouse() || !isOpen()) return;
    if (busy() || rects().some((r) => at(r, NEAR))) { away = setTimeout(fold, 800); return; }
    box = bar.getBoundingClientRect(); armed = true;
    show(false);
  };
  const look = () => {
    raf = 0;
    if (pinned || !mouse()) return;
    if (isOpen()) {
      if (rects().some((r) => at(r, NEAR))) { clearTimeout(away); away = 0; } else if (!away || first) { clearTimeout(away); away = setTimeout(fold, first ? Math.max(AWAY, FIRST - performance.now() + born) : AWAY); first = false; }
      return;
    }
    if (!box || !at(box, 0)) { armed = true; clearTimeout(back); back = 0; } else if (armed && !back) back = setTimeout(() => { back = 0; if (at(box, 0)) show(true); }, REST);
  };
  const move = (e) => { if (e.pointerType !== 'mouse') return; px = e.clientX; py = e.clientY; if (!raf) raf = requestAnimationFrame(look); };
  document.addEventListener('pointermove', move, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { px = -1; py = -1; look(); });
  bar.addEventListener('pointerdown', () => { held = true; });
  window.addEventListener('pointerup', () => { held = false; });
  bar.addEventListener('change', (e) => { if (e.target.tagName === 'SELECT') e.target.blur(); });   // chosen: the list no longer holds the bar open
  bar.addEventListener('click', (e) => {
    if (e.target.closest('.bar-pin')) {
      pinned = !pinned;
      try { localStorage.setItem(PIN, pinned ? '1' : '0'); } catch { /* private mode */ }
      bar.querySelector('.bar-pin').remove(); pinButton(bar);
    }
  });
  // folded by its button: it opens once the pointer has been away from its place
  bar.addEventListener('pointerdown', (e) => { if (e.target.closest('[data-fold]')) { box = bar.getBoundingClientRect(); armed = false; clearTimeout(back); back = 0; } });
  away = setTimeout(fold, FIRST);
}

export function refreshFolds() { if (CTX) Object.keys(TITLES).forEach(apply); }

// ---- clean map -------------------------------------------------------------------------------------
function setClean(on) {
  const app = document.getElementById('app');
  if (app.classList.contains('clean') === !!on) return;
  app.classList.toggle('clean', !!on);
  document.getElementById('cleanExit').hidden = !on;
  document.querySelectorAll('[data-tool="clean"]').forEach((b) => b.classList.toggle('on', !!on));
  if (on) document.getElementById('tip').hidden = true;
  // the desktop map widens when the side panel goes: let MapLibre re-measure
  setTimeout(() => CTX.act.resize?.(), 320);
}
export const toggleClean = () => setClean(!document.getElementById('app').classList.contains('clean'));

export function initFolds(ctx) {
  CTX = ctx;
  load();
  const stage = document.getElementById('stage');
  stage.insertAdjacentHTML('beforeend', '<button class="clean-exit" id="cleanExit" hidden title="Show every panel again (H)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg><span>Panels</span></button>');
  document.getElementById('cleanExit').onclick = () => setClean(false);

  stage.addEventListener('click', (e) => {
    const f = e.target.closest('[data-fold]');
    if (f) { e.stopPropagation(); setFold(f.dataset.fold, true); return; }
    const u = e.target.closest('[data-unfold]');
    if (u) { e.stopPropagation(); setFold(u.dataset.unfold, false); }
  }, true);

  // Layers keeps its own header as its tab; remember whether it is open (desktop only: the phone opens it on demand)
  const lens = document.getElementById('lens');
  if (!isMobile() && folds.lens) { lens.classList.add('closed'); document.getElementById('lensToggle').setAttribute('aria-expanded', 'false'); }
  new MutationObserver(() => { if (!isMobile()) { folds.lens = lens.classList.contains('closed'); save(); } }).observe(lens, { attributes: true, attributeFilter: ['class'] });

  // panels whose content is re-rendered get their fold controls back afterwards
  for (const id of ['bases', 'lensbar']) {
    const el = document.getElementById(id);
    if (el) new MutationObserver(() => { if (!el.querySelector(`:scope > [data-fold="${id}"]`)) apply(id); }).observe(el, { childList: true });
  }
  ctx.S.on(null, () => { if (folds[fkey('lensbar')]) apply('lensbar'); });
  autoBar();

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'h' && e.key !== 'H') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    toggleClean();
  });
  ctx.act.clean = toggleClean;
  refreshFolds();
}
