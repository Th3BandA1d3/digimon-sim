// Deck Lab: deck statistics and opening-hand odds, like Commander Realms' Deck Lab but for the Digimon Card Game.
// Pure functions over a deck ({ main, eggs: [{ id, qty }] }) and looked-up cards (Map id → raw card); no DOM.
import { shuffle, makeRng } from './util.js';

// Chance of drawing at least one of `hits` cards in `draws` cards from a deck of `size` (hypergeometric).
export function atLeastOne(size, hits, draws) {
  if (hits <= 0) return 0; if (draws >= size) return 1;
  let none = 1; for (let i = 0; i < draws; i++) none *= (size - hits - i) / (size - i);
  return Math.max(0, Math.min(1, 1 - none));
}

export function analyseDeck(deck, cards) {
  const get = (e) => cards.get(e.id);
  const main = deck.main.filter(get); const eggs = deck.eggs.filter(get);
  const n = (list, pred) => list.reduce((s, e) => s + (pred(get(e)) ? e.qty : 0), 0);
  const size = deck.main.reduce((s, e) => s + e.qty, 0);
  const types = { Digimon: n(main, (c) => c.type === 'Digimon'), Tamer: n(main, (c) => c.type === 'Tamer'), Option: n(main, (c) => c.type === 'Option') };
  const levels = {}; for (const e of main) { const c = get(e); if (c.type === 'Digimon' && c.level) levels[c.level] = (levels[c.level] || 0) + e.qty; }
  const costs = {}; for (const e of main) { const c = get(e); if (c.playCost != null) { const k = Math.min(c.playCost, 13); costs[k] = (costs[k] || 0) + e.qty; } }
  const colors = {}; for (const e of [...main, ...eggs]) for (const col of get(e).colors || []) colors[col] = (colors[col] || 0) + e.qty;
  const eggCount = eggs.reduce((s, e) => s + e.qty, 0);
  const lv3 = levels[3] || 0;
  const text = (c) => [c.main, c.inherited, c.security].join(' ').toLowerCase();
  const memory = n(main, (c) => /gain \d+ memory|memory boost/.test(text(c)));
  const draw = n(main, (c) => /<draw \d+>|draw \d+ cards?/.test(text(c)));
  const removal = n(main, (c) => /delete|de-digivolve|return .* to .* hand|bottom of .* deck/.test(text(c)));
  const blockers = n(main, (c) => /<blocker>/.test(text(c)));
  const security = n(main, (c) => !!c.security || /\[security\]/.test(text(c)));
  // Digivolution lines: each level 4+ Digimon needs a lower level it can digivolve from in the deck.
  const gaps = [];
  for (const e of main) {
    const c = get(e); if (c.type !== 'Digimon' || !c.level || c.level <= 3 || !c.evo?.length) continue;
    const ok = c.evo.some((ev) => main.some((x) => { const d = get(x); return d.type === 'Digimon' && d.level === ev.level && (!ev.color || String(ev.color).split(/[\s/]+/).some((col) => (d.colors || []).includes(col))); }));
    if (!ok) gaps.push(`${c.name} (${c.id}) has nothing in the deck to digivolve from`);
  }
  if (eggCount && !main.some((e) => get(e).type === 'Digimon' && get(e).level === 3)) gaps.push('No level 3 Digimon for your Digi-Eggs to digivolve into');
  const odds = {
    lv3: atLeastOne(size, lv3, 5),
    lv3By2: atLeastOne(size, lv3, 7), // opening hand + 2 draws
    tamer: atLeastOne(size, types.Tamer, 5),
    memory: atLeastOne(size, memory, 5),
    security: Math.min(1, 5 * (security / Math.max(1, size))), // expected security cards with an effect (of 5)
  };
  return { size, eggCount, types, levels, costs, colors, roles: { memory, draw, removal, blockers, security }, gaps, odds };
}

// A sample opening: 5 cards in hand and 5 face-down security cards (shown here for practice).
export function sampleHand(deck, cards, seed = Date.now()) {
  const pool = deck.main.filter((e) => cards.get(e.id)).flatMap((e) => Array.from({ length: e.qty }, () => e.id));
  const s = shuffle(pool, makeRng(seed >>> 0));
  return { hand: s.slice(0, 5), security: s.slice(5, 10), next: s.slice(10, 13) };
}
