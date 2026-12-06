// Drag and drop on the board, on top of tapping (tapping still works the same).
//  • Drag a card from your hand onto your battle area to play it (Options: to use it),
//    or onto one of your Digimon to digivolve it.
//  • Drag one of your Digimon onto an opponent's Digimon to attack it, or onto their side to attack the player.
// A drag starts when you move a card mostly up or down; sideways still scrolls the hand and the field.
// view: the BoardView (needs root, me, acts, resolveAction, findStack, ask).
const START_PX = 12;

export function attachDrag(view) {
  const root = view.root; if (!root || root.dataset.drag) return; root.dataset.drag = '1';
  let p = null; // { el, kind, card|st, acts, x, y, id, ghost, over }
  let swallowClick = false;

  // Which acts a dragged thing can do, and where each one can be dropped.
  const actsFor = (kind, obj) => (view.acts || []).filter((a) => (kind === 'hand' ? a.card === obj : a.st === obj && a.type === 'attack'));
  const targetOf = (a) => (a.type === 'digivolve' ? a.st : a.type === 'attack' ? a.target : a.type === 'pass' ? null : 'field');
  const dropAt = (x, y) => {
    const el = document.elementFromPoint(x, y); if (!el) return null;
    const sb = el.closest('[data-st]'); if (sb) { const st = view.findStack(sb.dataset.st); if (st) return st; }
    if (el.closest('.side.them')) return 'player';
    if (el.closest('.side.me')) return 'field'; // letting go over the hand cancels
    return null;
  };
  const matching = (where) => (p?.acts || []).filter((a) => {
    const t = targetOf(a);
    if (where === 'field') return t === 'field';
    if (where === 'player') return t === 'player';
    return t === where || (t === 'field' && where && where.owner === view.me && p.kind === 'hand' && !p.acts.some((b) => b.st === where));
  });
  const mark = () => {
    for (const el of root.querySelectorAll('.droptarget')) el.classList.remove('droptarget');
    for (const el of root.querySelectorAll('.dvchip')) el.remove();
    if (!p) return;
    const ts = new Set(p.acts.map(targetOf));
    for (const sb of root.querySelectorAll('[data-st]')) {
      const st = view.findStack(sb.dataset.st); if (!st || !ts.has(st)) continue;
      sb.classList.add('droptarget');
      // Digivolve targets show what it costs: "Dv 2".
      const dv = p.acts.find((a) => a.type === 'digivolve' && a.st === st);
      if (dv) { const chip = document.createElement('i'); chip.className = `dvchip ${dv.cost > view.g.mem(view.me) ? 'bad' : ''}`; chip.textContent = `Dv ${dv.cost}`; sb.appendChild(chip); }
    }
    if (ts.has('player')) root.querySelector('.side.them')?.classList.add('droptarget');
    if (ts.has('field')) root.querySelector('.side.me .field')?.classList.add('droptarget');
  };
  const cheapest = (list) => (list.length ? Math.min(...list.map((a) => a.cost ?? 0)) : null);
  const hover = (where) => {
    for (const el of root.querySelectorAll('.dropover')) el.classList.remove('dropover');
    // Memory preview follows the drop target (or the cheapest option while nothing is under the finger).
    if (p?.kind === 'hand') view.previewMem?.(where && matching(where).length ? cheapest(matching(where)) : cheapest(p.acts));
    if (!where || !matching(where).length) return;
    const el = where === 'player' ? root.querySelector('.side.them') : where === 'field' ? root.querySelector('.side.me .field') : root.querySelector(`[data-st="${where.uid}"]`);
    el?.classList.add('dropover');
  };
  const end = () => {
    if (p?.ghost) p.ghost.remove();
    if (p?.el) p.el.classList.remove('dragging');
    p = null; mark(); hover(null); view.previewMem?.(null); document.body.classList.remove('isdragging');
  };

  root.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || !view.resolveAction || document.querySelector('.holdview, .sheet-wrap')) return;
    const hc = e.target.closest('[data-hand]'); const sb = !hc && e.target.closest('.side.me [data-st]');
    let kind; let obj;
    if (hc) { kind = 'hand'; obj = view.me.hand[+hc.dataset.hand]; } else if (sb) { kind = 'stack'; obj = view.findStack(sb.dataset.st); }
    if (!obj) return;
    const acts = actsFor(kind, obj); if (!acts.length) return;
    p = { el: hc || sb, kind, obj, acts, x: e.clientX, y: e.clientY, id: e.pointerId, ghost: null };
  });
  root.addEventListener('pointermove', (e) => {
    if (!p || e.pointerId !== p.id) return;
    const dx = e.clientX - p.x; const dy = e.clientY - p.y;
    if (!p.ghost) {
      if (Math.hypot(dx, dy) < START_PX) return;
      if (Math.abs(dx) > Math.abs(dy)) { p = null; return; } // sideways: let it scroll
      const r = p.el.getBoundingClientRect();
      p.ghost = p.el.cloneNode(true); p.ghost.className += ' dragghost'; p.ghost.removeAttribute('data-hand'); p.ghost.removeAttribute('data-st');
      Object.assign(p.ghost.style, { width: `${r.width}px`, height: `${r.height}px`, left: `${r.left}px`, top: `${r.top}px` });
      p.offX = p.x - r.left; p.offY = p.y - r.top;
      document.body.appendChild(p.ghost); p.el.classList.add('dragging'); document.body.classList.add('isdragging');
      try { p.el.setPointerCapture?.(e.pointerId); } catch { /* fine */ }
      try { navigator.vibrate?.(6); } catch { /* not allowed */ }
      mark();
    }
    e.preventDefault();
    p.ghost.style.left = `${e.clientX - p.offX}px`; p.ghost.style.top = `${e.clientY - p.offY}px`;
    hover(dropAt(e.clientX, e.clientY));
  });
  const finish = async (e) => {
    if (!p || e.pointerId !== p.id) return;
    if (!p.ghost) { p = null; return; } // it was a tap: the click handler takes it
    swallowClick = true; setTimeout(() => { swallowClick = false; }, 400);
    const where = e.type === 'pointerup' ? dropAt(e.clientX, e.clientY) : null;
    const list = where ? matching(where) : []; const name = p.kind === 'hand' ? p.obj.def.name : view.g.top(p.obj).def.name;
    end();
    if (!list.length || !view.resolveAction) return;
    let a = list[0];
    if (list.length > 1) { // e.g. play normally or with a cost reduction
      const r = await view.ask(`<h3>${name}</h3>`, [...list.map((x, i) => [String(i), x.label, 'go']), ['', 'Cancel', 'ghost']]);
      if (!r || !view.resolveAction) return; a = list[+r];
    }
    view.resolveAction(a);
  };
  root.addEventListener('pointerup', finish);
  root.addEventListener('pointercancel', finish);
  root.addEventListener('click', (e) => { if (swallowClick) { swallowClick = false; e.preventDefault(); e.stopPropagation(); } }, true);
}
