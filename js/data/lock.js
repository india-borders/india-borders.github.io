// The passkey on the booths and on the taluk to village maps (owner, 30 Dec 2026). Their published files are encrypted (pipeline/booth_lock.py): each is a
//   nonce of 12 bytes and AES-GCM over the packed JSON. Their key comes with config.json ("booth_lock"), wrapped by the passkey.
//   "Remember me" keeps the unwrapped key on this device, else it lasts as long as the tab; never the passkey. A new passkey
//   has a new key, so a remembered one no longer fits and the page asks again. Local copies have no lock.
let LOCK = null;
let KEY = null;
const NAME = 'borders.booths';
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const aes = (raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);

export async function initLock(lock) {
  LOCK = lock || null;
  if (!LOCK) return;
  for (const s of ['localStorage', 'sessionStorage']) {
    try {
      const [id, k] = (window[s].getItem(NAME) || '').split(':');
      if (id === LOCK.id) { KEY = await aes(bytes(k)); return; }
      if (id) window[s].removeItem(NAME);
    } catch { /* private mode */ }
  }
}
export const locked = () => !!LOCK && !KEY;
export const sealed = (path) => !!LOCK && /^data\/[^/]+\/(booths|areas)\//.test(path);

/** Try a passkey: true when it fits. */
export async function unlock(passkey, remember) {
  const pass = await crypto.subtle.importKey('raw', new TextEncoder().encode(passkey.normalize('NFKC').trim()), 'PBKDF2', false, ['deriveKey']);
  const wrap = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(LOCK.salt), iterations: LOCK.rounds }, pass, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  let raw;
  try { raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(LOCK.iv), additionalData: new TextEncoder().encode('booths') }, wrap, bytes(LOCK.key)); } catch { return false; }
  KEY = await aes(raw);
  try { window[remember ? 'localStorage' : 'sessionStorage'].setItem(NAME, `${LOCK.id}:${btoa(String.fromCharCode(...new Uint8Array(raw)))}`); } catch { /* private mode */ }
  return true;
}
/** The JSON in an encrypted file; `path` is its name before encryption. */
export async function open(path, buf) {
  if (!KEY) throw new Error('Locked');
  const packed = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12), additionalData: new TextEncoder().encode(path) }, KEY, buf.slice(12));
  return new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}
