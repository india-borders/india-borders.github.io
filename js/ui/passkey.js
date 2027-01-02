// The window that asks for the passkey of the booths and the taluk to village maps (data/lock.js): once per device with "Remember me", else once per visit.
import { unlock } from '../data/lock.js';

let asking = null;   // one window, however many ask

/** Resolves to true once they are open, to false when the visitor closes the window. `what`: what was asked for, its title. */
export function askPasskey(what) {
  asking ||= new Promise((done) => {
    const d = document.createElement('dialog');
    d.className = 'passdlg';
    d.setAttribute('aria-labelledby', 'passTitle');
    d.innerHTML = `<form method="dialog"><h2 class="h2" id="passTitle">${what}</h2>
      <label class="pk-l" for="passkey">Enter the passkey</label>
      <input class="sd-filter" id="passkey" type="password" autocomplete="current-password" autocapitalize="none" spellcheck="false" required>
      <p class="pk-bad" role="alert"></p>
      <label class="pk-r"><input type="checkbox" checked> Remember me on this device</label>
      <div class="pk-b"><button type="button" data-no>Cancel</button><button type="submit" class="pk-go">Open</button></div></form>`;
    document.body.append(d);
    const [pass, box] = d.querySelectorAll('input'); const bad = d.querySelector('.pk-bad'); const go = d.querySelector('.pk-go');
    let ok = false;
    d.addEventListener('keydown', (e) => e.stopPropagation());   // no map shortcuts while typing
    d.querySelector('[data-no]').onclick = () => d.close();
    d.onclick = (e) => { if (e.target === d) d.close(); };
    d.onclose = () => { d.remove(); asking = null; done(ok); };
    pass.oninput = () => { bad.textContent = ''; };
    d.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      if (go.disabled) return;
      go.disabled = true; go.textContent = 'Opening…';
      try { ok = await unlock(pass.value, box.checked); bad.textContent = ok ? '' : 'Wrong passkey'; } catch (x) { console.error(x); bad.textContent = 'This browser cannot open it'; }
      go.disabled = false; go.textContent = 'Open';
      if (ok) d.close(); else pass.select();
    };
    d.showModal();
    pass.focus();
  });
  return asking;
}
