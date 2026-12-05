// Hold to preview: press and hold any card for a big view of it with its full text; let go to close.
// Cards drawn by cardFace() carry data-pv (a key into PREVIEW). A tap still works as a tap.
export const PREVIEW = new Map();
const HOLD_MS = 380; const MOVE_PX = 10;
let timer = null; let start = null; let open = null; let swallow = false;

function show(key, render) {
  const def = PREVIEW.get(key); if (!def) return;
  open = document.createElement('div'); open.className = 'holdview';
  open.innerHTML = `<div class="holdcard">${render(def)}</div><small>Let go to close</small>`;
  document.body.appendChild(open); requestAnimationFrame(() => open?.classList.add('on'));
  try { navigator.vibrate?.(8); } catch { /* not allowed */ }
}
function close() { clearTimeout(timer); timer = null; start = null; if (open) { const el = open; open = null; el.classList.remove('on'); setTimeout(() => el.remove(), 150); } }

export function installHold(render) {
  if (typeof document === 'undefined' || installHold.done) return; installHold.done = true;
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest?.('[data-pv]'); if (!el || e.button > 0) return;
    start = { x: e.clientX, y: e.clientY }; const key = el.dataset.pv;
    timer = setTimeout(() => { timer = null; swallow = true; show(key, render); }, HOLD_MS);
  }, { passive: true });
  document.addEventListener('pointermove', (e) => { if (timer && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_PX) { clearTimeout(timer); timer = null; } }, { passive: true });
  for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, () => { if (open) close(); else { clearTimeout(timer); timer = null; } }, { passive: true });
  // The click that ends a hold doesn't also play the card.
  document.addEventListener('click', (e) => { if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); } }, true);
  document.addEventListener('contextmenu', (e) => { if (e.target.closest?.('[data-pv]')) e.preventDefault(); });
  document.addEventListener('scroll', () => { if (timer) { clearTimeout(timer); timer = null; } }, { passive: true, capture: true });
}
