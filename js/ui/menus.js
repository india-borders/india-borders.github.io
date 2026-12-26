// Menus that open from a button (the main menu, "Labels"): the button says whether its menu is open, a click elsewhere
// or Esc closes it, and Esc gives the keyboard back to the button. And keepFocus(): the panels are drawn again after each
// choice, so the control that was in use takes the keyboard back.
const $id = (id) => document.getElementById(id);
const MENUS = [['menu', 'menuBtn'], ['ovPop', 'ovBtn']];

export function toggleMenu(popId, on = $id(popId)?.hidden) {
  const pop = $id(popId); const btn = $id(MENUS.find(([p]) => p === popId)[1]);
  if (!pop) return;
  pop.hidden = !on;
  pop.classList.toggle('pop', !!on);   // the opening movement, once: a menu that is drawn again while open stays still
  btn?.setAttribute('aria-expanded', String(!!on));
}

export function initMenus() {
  document.addEventListener('click', (e) => {
    for (const [p, b] of MENUS) if (!$id(p)?.hidden && !e.target.closest(`#${p}, #${b}`)) toggleMenu(p, false);
  });
  // before the ruler and the search box hear Esc: one press closes one thing
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    for (const [p, b] of MENUS) {
      if ($id(p) && !$id(p).hidden) { toggleMenu(p, false); $id(b)?.focus(); e.stopImmediatePropagation(); return; }
    }
  }, true);
}

const same = (a, b) => a.tagName === b.tagName && JSON.stringify(a.dataset) === JSON.stringify(b.dataset);
/** Draw `box` again with `draw`; if the keyboard was on a control in it, put it back on the same control. */
export function keepFocus(box, draw) {
  const at = document.activeElement;
  const had = at && at !== box && box.contains(at) && Object.keys(at.dataset).length ? at : null;
  draw();
  if (!had || had.isConnected) return;
  [...box.querySelectorAll(had.tagName)].find((x) => same(x, had))?.focus({ preventScroll: true });
}
