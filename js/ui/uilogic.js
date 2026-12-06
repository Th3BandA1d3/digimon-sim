// Small pure helpers behind the game and deck screens (no DOM, so tests/ui2.mjs can check them in Node).

// ---------- memory ----------
// What paying `cost` does from `mem` (your side is positive). Your turn ends once memory is below 0.
export function memAfter(mem, cost = 0) {
  const raw = mem - (cost || 0); const left = Math.max(-10, Math.min(10, raw));
  return { left, endsTurn: left < 0, oppGets: left < 0 ? -left : 0 };
}
// Should the game warn before this action? Only when it would hand memory to the opponent while
// something cheaper (that keeps your turn going) is still playable. Returns null or { oppGets, cheaper }.
export function costlyWarning(act, acts, mem) {
  if (!act || act.type === 'pass' || act.cost == null) return null;
  const m = memAfter(mem, act.cost); if (!m.endsTurn) return null;
  const cheaper = (acts || []).filter((a) => a !== act && a.type !== 'pass' && (a.cost ?? 0) <= mem).length;
  return cheaper ? { oppGets: m.oppGets, cheaper } : null;
}
// Text for an action button: "2 left" or "ends turn · opp. +1".
export function costNote(cost, mem) {
  if (cost == null) return '';
  const m = memAfter(mem, cost);
  return m.endsTurn ? `ends turn · opp. +${m.oppGets}` : `${m.left} left`;
}

// ---------- battles ----------
// Both Digimon with lower or equal DP are deleted. piercing: attacker checks security if it deletes the defender.
export function predictBattle(atkDp, defDp, { piercing = false } = {}) {
  const atkDies = atkDp <= defDp; const defDies = defDp <= atkDp;
  const text = atkDies && defDies ? 'Both deleted' : defDies ? 'Blocker deleted' : 'Blocker survives · attacker deleted';
  return { atkDies, defDies, text: text + (defDies && !atkDies && piercing ? ' · Piercing still checks security' : ''), tone: atkDies && !defDies ? 'good' : atkDies ? 'even' : 'bad' };
}

// ---------- effect order ----------
// taps: indices in the order tapped. Once all but one are picked, the last one joins on its own.
export function orderFromTaps(n, taps) {
  const seen = []; for (const t of taps) if (t >= 0 && t < n && !seen.includes(t)) seen.push(t);
  if (seen.length === n - 1) for (let i = 0; i < n; i++) if (!seen.includes(i)) seen.push(i);
  return seen.length === n ? seen : null;
}

// ---------- log ----------
// Plain text of the battle log (card names and the game's own lines only, no card text).
export function logToText(lines, { players = [], turn = 0, winner = null, reason = '' } = {}) {
  const head = [`Digimon Sim battle log — ${players.join(' vs ')}`, `${turn} turn${turn === 1 ? '' : 's'}${winner ? ` · ${winner} wins${reason ? ` (${reason})` : ''}` : ''}`, ''];
  const body = lines.map((l) => (l.kind === 'turn' ? `\n== ${l.m} ==` : `- ${l.m}`));
  return [...head, ...body].join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// ---------- decks ----------
const COLOR_ORDER = ['Red', 'Blue', 'Yellow', 'Green', 'Black', 'Purple', 'White', 'Colorless'];
const TYPE_ORDER = { 'Digi-Egg': 0, Digimon: 1, Tamer: 2, Option: 3 };
// entries: [{ id, qty, name }]; cards: Map id → card ({ type, level, colors, playCost, name }).
export function sortEntries(entries, cards, mode = 'level') {
  const info = (e) => cards.get(e.id) || {};
  const col = (c) => { const i = COLOR_ORDER.indexOf((c.colors || [])[0]); return i < 0 ? 99 : i; };
  const by = {
    level: (a, b) => (TYPE_ORDER[a.type] ?? 9) - (TYPE_ORDER[b.type] ?? 9) || (a.level ?? 99) - (b.level ?? 99) || col(a) - col(b) || (a.playCost ?? 99) - (b.playCost ?? 99),
    cost: (a, b) => (a.playCost ?? 99) - (b.playCost ?? 99) || (a.level ?? 99) - (b.level ?? 99),
    name: () => 0,
  }[mode] || (() => 0);
  return [...entries].sort((x, y) => by(info(x), info(y)) || String(info(x).name || x.name).localeCompare(String(info(y).name || y.name)) || x.id.localeCompare(y.id));
}
export function filterEntries(entries, cards, q) {
  const t = String(q || '').trim().toLowerCase(); if (!t) return entries;
  return entries.filter((e) => { const c = cards.get(e.id) || {}; return [e.id, c.name || e.name, ...(c.traits || []), ...(c.colors || []), c.type].join(' ').toLowerCase().includes(t); });
}
// Text export with both decks and their counts; TTS export is one card number per copy.
export function deckExportText(deck) {
  const n = (l) => l.reduce((s, e) => s + e.qty, 0);
  return [`// ${deck.title}`, `// Digi-Egg deck (${n(deck.eggs)})`, ...deck.eggs.map((e) => `${e.qty} ${e.name} ${e.id}`), `// Main deck (${n(deck.main)})`, ...deck.main.map((e) => `${e.qty} ${e.name} ${e.id}`)].join('\n');
}
export function deckExportTTS(deck) {
  return JSON.stringify([`Exported from Digimon Sim: ${deck.title}`, ...[...deck.eggs, ...deck.main].flatMap((e) => Array.from({ length: e.qty }, () => e.id))]);
}

// ---------- keywords: short reminders in our own words (shown as chips in the card preview) ----------
export const KW_TIPS = {
  blocker: 'Can suspend to become the target of an opponent\'s attack.',
  rush: 'Can attack the turn it is played.',
  piercing: 'If it deletes a Digimon in battle while attacking, it also checks security.',
  jamming: 'Isn\'t deleted in battles against security Digimon.',
  reboot: 'Also unsuspends during the opponent\'s unsuspend phase.',
  retaliation: 'When deleted in battle, the Digimon it battled is deleted too.',
  sa: 'Changes how many security cards an attack checks.',
  recovery: 'Puts cards from the top of the deck on top of security.',
  'de-digivolve': 'Trashes cards from the top of a Digimon.',
  alliance: 'When attacking, suspend another Digimon to add its DP and +1 security check.',
  barrier: 'When it would be deleted in battle, trash your top security card instead.',
  evade: 'When it would be deleted, suspend it instead.',
  raid: 'When attacking, can switch the target to the opponent\'s highest-DP unsuspended Digimon.',
  fortitude: 'When deleted with digivolution cards, play it again from the trash.',
  armorPurge: 'When it would be deleted, trash the top card instead.',
  blitz: 'When the opponent has memory, it can attack straight away.',
  collision: 'While attacking, the opponent\'s Digimon must block if they can.',
  progress: 'While attacking, the opponent\'s effects can\'t affect it.',
  vortex: 'At the end of your turn it can attack an opponent\'s Digimon.',
  iceclad: 'Battles compare digivolution card counts instead of DP.',
  overflow: 'When it leaves play, you lose memory.',
  fragment: 'Trash digivolution cards to avoid being deleted.',
  overclock: 'At the end of your turn, delete a matching Digimon to attack a player.',
  digisorption: 'Lower a digivolve cost by suspending one of your Digimon.',
};
export function kwChips(kw) {
  return Object.entries(kw || {}).filter(([k, v]) => v && !(k === 'sa' && v === 0)).map(([k, v]) => ({
    key: k, label: k === 'sa' ? `Security A. ${v > 0 ? '+' : ''}${v}` : `${k[0].toUpperCase()}${k.slice(1).replace(/([A-Z])/g, ' $1')}${typeof v === 'number' && k !== 'sa' ? ` ${v}` : ''}`, tip: KW_TIPS[k] || '',
  }));
}

// ---------- animation pace ----------
export const PACE = { off: 0, fast: 0.55, normal: 1 };
export const paceOf = (s = {}) => (s.pace in PACE ? s.pace : s.motion === false ? 'off' : 'normal');
export const paceMs = (s, ms) => Math.round(ms * PACE[paceOf(s)]);
