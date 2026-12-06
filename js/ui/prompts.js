// Bigger in-game questions, each in its own bottom sheet: effect order and blocking.
import { h, sheet } from './dom.js';
import { orderFromTaps, predictBattle } from './uilogic.js';

// items: [{ label, cardName }]. Tap the effects in the order they should resolve (the last one joins by itself).
// Resolves to an array of indices, or null for "Auto" (the engine keeps its own order).
export function orderSheet(items) {
  return new Promise((res) => {
    const taps = [];
    const rows = () => items.map((it, i) => { const n = taps.indexOf(i); return `<button class="orow ${n >= 0 ? 'on' : ''}" data-o="${i}" aria-pressed="${n >= 0}"><i class="onum">${n >= 0 ? n + 1 : ''}</i><span><b>${h(it.cardName || '')}</b><small>${h(it.label || '')}</small></span></button>`; }).join('');
    const s = sheet(`<h3>Choose which effect resolves first</h3><p class="hint">Tap them in order. These all triggered at the same time.</p>
      <div class="orows">${rows()}</div>
      <div class="acts"><button class="btn ghost" data-k="reset">Reset</button><button class="btn ghost" data-k="auto">Auto</button></div>`, { dismissable: false });
    const done = (v) => { s.close(); res(v); };
    s.el.onclick = (e) => {
      const k = e.target.closest('[data-k]')?.dataset.k;
      if (k === 'auto') return done(null);
      if (k === 'reset') { taps.length = 0; s.el.querySelector('.orows').innerHTML = rows(); return; }
      const b = e.target.closest('[data-o]'); if (!b) return;
      const i = +b.dataset.o; if (!taps.includes(i)) taps.push(i);
      s.el.querySelector('.orows').innerHTML = rows();
      const order = orderFromTaps(items.length, taps);
      if (order) setTimeout(() => done(order), 180); // let the numbers show for a moment
    };
  });
}

// Block? The attacker against each eligible Blocker, DP side by side, with what would happen.
// face(def, opts) draws a card; info: { name, dp, checks, piercing, targetText, def }; blockers: [{ def, dp, name }].
export function blockerSheet(info, blockers, face) {
  return new Promise((res) => {
    const rows = blockers.map((b, i) => {
      const p = predictBattle(info.dp, b.dp, { piercing: info.piercing });
      return `<button class="brow2 ${p.tone}" data-b="${i}">${face(b.def, { small: true, dp: b.dp })}<span class="bvs"><b>${h(b.name)}</b><small>${b.dp} DP vs ${info.dp} DP</small><em>${h(p.text)}</em></span></button>`;
    }).join('');
    const s = sheet(`<h3>${info.forced ? 'Collision — you must block' : 'Block?'}</h3>
      <div class="battacker">${face(info.def, { small: true, dp: info.dp })}<span><b>${h(info.name)}</b><small>${info.dp} DP${info.checks > 1 ? ` · checks ${info.checks}` : ''}${info.piercing ? ' · Piercing' : ''}</small><em>is attacking ${h(info.targetText)}</em></span></div>
      <p class="hint">A Blocker suspends and battles the attacker instead. Lower or equal DP is deleted.</p>${info.tip || ''}
      <div class="brows">${rows}</div>
      ${info.forced ? '<p class="hint">The attacker has Collision: one of your Digimon has to block it.</p>' : `<div class="acts"><button class="btn ghost big" data-b="">Don't block<small>&nbsp;${h(info.noBlockText || '')}</small></button></div>`}`, { dismissable: false });
    s.el.onclick = (e) => { const b = e.target.closest('[data-b]'); if (!b) return; s.close(); res(b.dataset.b === '' ? null : +b.dataset.b); };
  });
}
