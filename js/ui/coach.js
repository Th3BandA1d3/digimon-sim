// Learning: an interactive "How to play" carousel, and coach marks for the guided first match.
import { $, h, sheet } from './dom.js';
import { getSettings, saveSettings } from '../storage.js';

// ---------- How to play carousel ----------
const pips = (on, mine = true) => Array.from({ length: 11 }, (_, i) => `<i class="${i === 5 ? 'z' : i > 5 ? 'm' : 't'} ${i === on ? 'on' : ''} ${!mine && i === on ? 'bad' : ''}"></i>`).join('');
const SLIDES = [
  { t: 'Win the game', art: '<div class="hx-sec"><i></i><i></i><i></i><i></i><i></i><b>→ 🏆</b></div>',
    p: 'Each player has 5 face-down <b>security</b> cards. Attack your opponent to check them one by one. When they have none left, one more successful attack wins.' },
  { t: 'Memory is shared', art: `<div class="hx-gauge">${pips(7)}</div><div class="hx-gauge">${pips(3, false)}</div>`,
    p: 'One gauge for both players. Paying for cards moves the marker toward your opponent. Your turn ends when it crosses to <b>their</b> side — and they get what you overspent. Cheap plays keep your turn going.' },
  { t: 'Raise a Digimon', art: '<div class="hx-row"><span class="hx-egg"></span><b>→</b><span class="hx-card">Lv.2</span><b>→</b><span class="hx-card hot">Battle</span></div>',
    p: 'Each turn, in the breeding phase, you may <b>hatch</b> a Digi-Egg, or <b>move</b> the Digimon in your raising area into battle. Nothing can attack it while it is raising — a safe place to digivolve.' },
  { t: 'Play and digivolve', art: '<div class="hx-row"><span class="hx-card">Lv.3</span><b>↑</b><span class="hx-card hot">Lv.4</span><small>+1 card</small></div>',
    p: '<b>Drag</b> a glowing card up onto your battle area to play it, or onto one of your Digimon to <b>digivolve</b>: same colour, one level higher, a small cost — and you draw a card. Cards underneath give the new Digimon their <b>inherited</b> effects.' },
  { t: 'Attack', art: '<div class="hx-row"><span class="hx-card hot">5000</span><b>⚔</b><span class="hx-card">4000</span></div>',
    p: 'Drag an unsuspended Digimon onto your opponent\'s side to attack. It suspends, then checks a security card: a Digimon there battles yours (lower or equal DP is deleted). <b>Blockers</b> can step in instead.' },
  { t: 'Handy tricks', art: '<div class="hx-row"><span class="hx-card">✋ hold</span><span class="hx-card">👆 tap</span><span class="hx-card">☰</span></div>',
    p: '<b>Hold</b> any card to read it. <b>Tap</b> one of your Digimon to see the cards under it. <b>Log</b> shows everything that happened, and ☰ → Tools fixes anything the game couldn\'t do by itself.' },
];
export function howToPlay({ onGuided } = {}) {
  let i = 0;
  const s = sheet('<div class="howto" aria-roledescription="carousel"></div>', { tall: true });
  const box = $('.howto', s.el);
  const draw = () => {
    const sl = SLIDES[i]; const last = i === SLIDES.length - 1;
    box.innerHTML = `<div class="hx-slide" aria-live="polite"><div class="hx-art">${sl.art}</div><h3>${h(sl.t)}</h3><p>${sl.p}</p></div>
      <div class="hx-dots">${SLIDES.map((_, j) => `<button class="${j === i ? 'on' : ''}" data-j="${j}" aria-label="Page ${j + 1}"></button>`).join('')}</div>
      <div class="acts"><button class="btn ghost" data-k="prev" ${i ? '' : 'disabled'}>Back</button>${last ? `${onGuided ? '<button class="btn go" data-k="guided">▶ Guided match</button>' : ''}<button class="btn ${onGuided ? 'ghost' : 'go'}" data-k="close">Done</button>` : '<button class="btn go" data-k="next">Next</button>'}</div>`;
  };
  draw();
  box.onclick = (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k; const j = e.target.closest('[data-j]')?.dataset.j;
    if (j != null) { i = +j; return draw(); }
    if (k === 'next') { i = Math.min(SLIDES.length - 1, i + 1); draw(); }
    if (k === 'prev') { i = Math.max(0, i - 1); draw(); }
    if (k === 'close') s.close();
    if (k === 'guided') { s.close(); onGuided?.(); }
  };
  // Swipe left/right between pages.
  let x0 = null;
  box.addEventListener('pointerdown', (e) => { x0 = e.clientX; });
  box.addEventListener('pointerup', (e) => { if (x0 == null) return; const dx = e.clientX - x0; x0 = null; if (Math.abs(dx) > 50) { i = Math.max(0, Math.min(SLIDES.length - 1, i + (dx < 0 ? 1 : -1))); draw(); } });
}

// ---------- coach marks for the guided first match ----------
// Each step shows once, when it becomes useful, pointing at the thing to touch.
const STEPS = [
  { id: 'gauge', sel: () => '.gauge2', text: 'This is the <b>memory gauge</b>. Your side is on the right. Paying for cards moves the marker left; once it crosses 0 your turn ends.', when: (v) => v.myMove },
  { id: 'play', sel: () => '.hand .hc.can', text: 'Glowing cards can be played now. <b>Drag one up</b> onto your battle area — or tap it for options. Press and hold any card to read it.', when: (v) => v.myMove && v.acts.some((a) => a.type === 'play') },
  { id: 'digivolve', sel: (v) => { const a = v.acts.find((x) => x.type === 'digivolve'); const i = a ? v.me.hand.indexOf(a.card) : -1; return i >= 0 ? `[data-hand="${i}"]` : null; }, text: 'This card can <b>digivolve</b> one of your Digimon. Drag it onto the Digimon: it costs little and you draw a card.', when: (v) => v.myMove && v.acts.some((a) => a.type === 'digivolve') },
  { id: 'attack', sel: (v) => { const a = v.acts.find((x) => x.type === 'attack'); return a ? `[data-st="${a.st.uid}"]` : null; }, text: 'This Digimon can <b>attack</b>. Drag it onto your opponent\'s side to check one of their security cards.', when: (v) => v.myMove && v.acts.some((a) => a.type === 'attack') },
  { id: 'pass', sel: () => '[data-ui=pass]', text: 'Nothing useful left? <b>Pass</b> ends your turn and gives your opponent 3 memory.', when: (v) => v.myMove && v.onlyPass },
];
// Tips shown inside sheets (mulligan, breeding, blocking) the first time they come up.
const SHEET_TIPS = {
  mulligan: 'Guided match: a hand with a level 3 Digimon is a good keep.',
  breed: 'Guided match: hatch an egg on your first turn; next turn you can move it into battle — or keep it safe and digivolve it first.',
  block: 'Guided match: block if your Blocker survives, or if the attack would cost you your last security cards.',
};

export class Coach {
  constructor(view) { this.view = view; this.seen = new Set(); this.el = null; this.t = null; this.off = false; }
  tip(key) { if (this.off || this.seen.has('tip:' + key)) return ''; this.seen.add('tip:' + key); return `<p class="coachtip">💡 ${h(SHEET_TIPS[key] || '')}</p>`; }
  // Called after every board render.
  check(state) {
    if (this.off || this.el) return;
    clearTimeout(this.t);
    this.t = setTimeout(() => this.tryShow(state), 450);
  }
  tryShow(state) {
    if (this.off || this.el) return;
    if (document.querySelector('.sheet-wrap, .turnbanner, .secreveal, .holdview, .dragghost')) { this.check(state); return; }
    const v = { ...state(), me: this.view.me };
    if (!v.myMove) return;
    const step = STEPS.find((s) => !this.seen.has(s.id) && s.when(v));
    if (!step) { if (STEPS.every((s) => this.seen.has(s.id))) this.finish(); return; }
    const sel = step.sel(v); const target = sel && this.view.root.querySelector(sel);
    if (!target) return;
    this.seen.add(step.id);
    this.show(target, step.text, STEPS.filter((s) => this.seen.has(s.id)).length);
  }
  show(target, text, n) {
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    const r = target.getBoundingClientRect(); const pad = 6;
    const el = document.createElement('div'); el.className = 'coach';
    const below = r.top + r.height / 2 < innerHeight / 2;
    el.innerHTML = `<div class="coach-hole" style="transform:translate(${r.left - pad}px,${r.top - pad}px);width:${r.width + pad * 2}px;height:${r.height + pad * 2}px"></div>
      <div class="coach-bubble ${below ? 'below' : 'above'}" style="${below ? `top:${r.bottom + 14}px` : `bottom:${innerHeight - r.top + 14}px`}" role="dialog" aria-label="Tip ${n} of ${STEPS.length}">
        <small>Step ${n} of ${STEPS.length}</small><p>${text}</p><div class="acts"><button class="btn go small" data-c="ok">Got it</button><button class="btn ghost small" data-c="skip">Skip tutorial</button></div></div>`;
    document.body.appendChild(el); this.el = el;
    requestAnimationFrame(() => el.classList.add('on'));
    el.onclick = (e) => {
      const c = e.target.closest('[data-c]')?.dataset.c;
      if (c === 'skip') { this.close(); this.finish(); return; }
      if (c === 'ok' || e.target === el || e.target.classList.contains('coach-hole')) this.close();
    };
  }
  close() { const el = this.el; this.el = null; if (!el) return; el.classList.remove('on'); setTimeout(() => el.remove(), 180); }
  finish() { this.off = true; clearTimeout(this.t); this.close(); const s = getSettings(); if (!s.coachDone) saveSettings({ ...s, coachDone: true }); }
}
