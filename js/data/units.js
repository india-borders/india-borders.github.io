// Seats of every map version: data/<state>/units.json
//   {state, name, bbox, years: {<variable>: [years]}, versions: {<ver>: {ac: [unit], pc: [unit]}}}
// unit: {id, no, name, alt?, res, res_printed?, pc? (AC: PC id), district?, hidden?, why?, caution?, bbox?,
//        lp?, area?, v?: {<variable>: [value per year]}, h8?, src, note?, x?: {<other ver>: [[id, pop, km2], ...]}}
// A unit is addressed as {ver, level, id}; ids are positions in its list (sorted by number).
import { getJSON } from './net.js';

let U = null;

/** A state's seats, read but not yet in use (another state opening in place keeps the shown one until it is ready). */
export async function fetchUnits(state) {
  const u = await getJSON(`data/${state}/units.json`);
  // the 2008 shape file marks some district names with a trailing "*" (its own convention); shown without it
  for (const v of Object.values(u.versions || {})) {
    for (const l of Object.values(v)) for (const x of l) if (x.district) x.district = String(x.district).replace(/\s*\*+\s*$/, '');
  }
  return u;
}
export function useUnits(u) { U = u; return U; }
export async function loadUnits(state) { return useUnits(await fetchUnits(state)); }

export const units = () => U;
// level 'dt': districts, the same for every version (kept under U.dt_ver for links): today's or those of 2001, one
// list in use at a time (E40)
let DY = 'now';
export const hasNow = () => !!(U && U.now && U.now.length);
export const dtYear = () => (DY === 'now' && hasNow() ? 'now' : '2001');
export const setDtYear = (y) => { DY = y === '2001' ? '2001' : 'now'; };
export const dtList = (y) => (y === 'now' ? U.now || [] : U.districts || []);
export const list = (ver, level) => (level === 'dt' ? dtList(dtYear()) : U.versions[ver][level]);
export const unit = (sel) => (sel ? list(sel.ver, sel.level)[sel.id] : null);
export const byNo = (ver, level, no) => list(ver, level).find((u) => u.no === no) || null;
export const dtVer = () => U.dt_ver;
export const hasDistricts = () => !!(U && ((U.districts && U.districts.length) || hasNow()));
// a Union territory without an Assembly has Lok Sabha seats only
export const hasAssembly = () => !!(U && Object.values(U.versions).some((v) => v.ac && v.ac.length));
export const pcOf = (ver, ac) => (ac && ac.pc != null ? U.versions[ver].pc[ac.pc] : null);
export const acsOf = (ver, pc) => U.versions[ver].ac.filter((a) => a.pc === pc.id);

/** One variable's value for every unit of a version-level in one year (index = id), NaN where unknown. */
export function unitVals(ver, level, varId, year) {
  const yi = (U.years[varId] || []).indexOf(year);
  return Float64Array.from(list(ver, level), (u) => {
    const a = u.v && u.v[varId];
    return a && yi >= 0 && a[yi] != null ? a[yi] : NaN;
  });
}

/** "Poona (Pune)": the name as printed, with the later spelling in brackets when it differs. */
export const fullName = (u) => (u.alt ? `${u.name} (${u.alt})` : u.name);
// the reservation at the election colouring the map (`rx`: elections held under another one), else today's
let resKey = null;
export function setResElection(key) { resKey = key || null; }
export const resOf = (u) => (resKey && u.rx && u.rx[resKey]) || u.res;
export const resTag = (u) => { const r = resOf(u); return r && r !== 'GEN' ? r : ''; };
