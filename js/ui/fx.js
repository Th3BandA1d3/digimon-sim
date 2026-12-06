// Board effects that sit on top of the game: the security check reveal and the effect timing chips.
// Durations follow Settings → Animation pace (off / fast / normal); all movement is CSS transforms/opacity.
import { h } from './dom.js';
import { getSettings } from '../storage.js';
import { paceMs, paceOf } from './uilogic.js';

const later = (ms) => new Promise((r) => setTimeout(r, ms));

// Security check: one card at a time, big and centred, with "N left" and then what happened.
// show() resolves once the card has flipped (the engine waits on that), and the card stays up while the
// result lines come in; it closes on its own a moment later, or with a tap.
export class SecurityReveal {
  constructor(renderFace) { this.face = renderFace; this.el = null; this.t = null; }
  async show(def, { left = 0, owner = '' } = {}) {
    const s = getSettings(); const off = paceOf(s) === 'off';
    if (!this.el) {
      this.el = document.createElement('div'); this.el.className = 'secreveal';
      this.el.setAttribute('role', 'status'); this.el.setAttribute('aria-live', 'polite');
      this.el.addEventListener('click', () => this.close());
      document.body.appendChild(this.el);
      requestAnimationFrame(() => this.el?.classList.add('on'));
    }
    this.el.innerHTML = `<div class="sr-head"><b>Security check</b><span>${h(owner)}${owner ? ' · ' : ''}${left} left</span></div>
      <div class="sr-card ${off ? '' : 'flip'}">${this.face(def)}</div>
      <ul class="sr-res"><li class="muted">${h(def.name)} · ${h(def.type)}${def.dp != null ? ` · ${def.dp} DP` : ''}</li></ul><small>Tap to close</small>`;
    this.hold();
    await later(Math.max(off ? 250 : 0, paceMs(s, 650)));
  }
  result(text, tone = '') {
    if (!this.el) return;
    const ul = this.el.querySelector('.sr-res'); if (!ul || ul.children.length > 5) return;
    const li = document.createElement('li'); li.className = tone; li.textContent = text; ul.appendChild(li);
    this.hold();
  }
  hold() { clearTimeout(this.t); this.t = setTimeout(() => this.close(), Math.max(900, paceMs(getSettings(), 1700))); }
  get open() { return !!this.el; }
  close() {
    clearTimeout(this.t); const el = this.el; if (!el) return; this.el = null;
    el.classList.remove('on'); setTimeout(() => el.remove(), 220);
  }
}

// "[When Digivolving] Pebblemon" — a short chip near the top of the board when an ability resolves.
export function timingChip(label, name, { mine = true } = {}) {
  const s = getSettings(); if (s.chips === false || typeof document === 'undefined') return;
  let box = document.querySelector('.chipbox');
  if (!box) { box = document.createElement('div'); box.className = 'chipbox'; box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
  while (box.children.length >= 3) box.firstElementChild.remove();
  const el = document.createElement('div'); el.className = `tchip ${mine ? 'mine' : 'them'}`;
  el.innerHTML = `<b>${h(label)}</b> ${h(name)}`;
  box.appendChild(el);
  requestAnimationFrame(() => el.classList.add('on'));
  setTimeout(() => { el.classList.remove('on'); setTimeout(() => el.remove(), 250); }, Math.max(1100, paceMs(s, 1900)));
}
