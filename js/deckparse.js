// Deck list import. Understands the common formats:
//   "4 Agumon BT1-010", "4 BT1-010", "BT1-010 x4", "4x Agumon (BT1-010)", "Agumon BT1-010 4"
//   Tabletop Simulator / digimoncard.dev JSON: ["Exported from …", "BT1-001", "BT1-010", "BT1-010", …]
// Headers ("Digi-Egg", "// Main deck", "Tamers:") and blank lines are ignored.
const ID_RE = /\b((?:BT|EX|ST|RB|LM|P|BO|DEMO-[A-Z])\d*-?\d+[A-Z]?|DEMO-[A-Z]\d{2})\b/i;

export function parseDeckText(text) {
  const t = String(text || '').trim();
  const out = new Map(); const named = new Map(); const errors = [];
  const add = (id, qty, name) => {
    if (id) { const k = id.toUpperCase(); const e = out.get(k) || { id: k, qty: 0, name }; e.qty += qty; out.set(k, e); return; }
    const k = name.toLowerCase(); const e = named.get(k) || { name, qty: 0 }; e.qty += qty; named.set(k, e);
  };
  if (/^\[/.test(t)) {
    try { for (const x of JSON.parse(t)) { const m = ID_RE.exec(String(x)); if (m) add(m[1], 1); } return finish(); } catch { /* not JSON: fall through */ }
  }
  for (let line of t.split(/\r?\n/)) {
    line = line.replace(/\/\/.*$/, '').replace(/#.*$/, '').trim();
    if (!line || /^(digi-?egg|eggs?|main( deck)?|digimon|tamers?|options?|deck|side ?deck)s?\s*[:(]?.*$/i.test(line) && !/\d/.test(line.replace(/\(\d+\)/, ''))) continue;
    let qty = 1; let m;
    if ((m = /^(\d+)\s*x?\s+(.+)$/i.exec(line))) { qty = +m[1]; line = m[2]; }
    else if ((m = /^(.+?)\s+x?(\d+)$/i.exec(line)) && !ID_RE.test(m[2])) { qty = +m[2]; line = m[1]; }
    const idm = ID_RE.exec(line);
    const id = idm ? idm[1] : null;
    const name = line.replace(ID_RE, '').replace(/[()[\]]/g, '').replace(/\s{2,}/g, ' ').trim();
    if (!id && !name) { errors.push(line); continue; }
    add(id, qty, name);
  }
  return finish();
  function finish() { return { cards: [...out.values()], named: [...named.values()], errors }; }
}

// Build a playable deck from looked-up cards: Digi-Eggs go to the egg deck, everything else to the main deck.
// A card whose text allows more copies (e.g. "any number of copies") carries `maxCopies` (Infinity or N).
export function splitDeck(entries, cardsById) {
  const main = []; const eggs = []; const missing = [];
  for (const e of entries) {
    const c = cardsById.get(e.id); if (!c) { missing.push(e); continue; }
    const out = { id: c.id, qty: e.qty, name: c.name }; const mc = copyLimit(c); if (mc !== 4) out.maxCopies = mc;
    (c.type === 'Digi-Egg' ? eggs : main).push(out);
  }
  return { main, eggs, missing };
}
// Copies allowed of one card number: 4, unless its text says otherwise.
export function copyLimit(c) {
  const t = [c?.main, c?.main_effect, c?.text, c?.inherited, c?.source_effect, c?.security, c?.alt_effect].filter(Boolean).join(' ');
  if (/any number of copies|as many copies/i.test(t)) return Infinity;
  const m = /(?:up to|a maximum of) (\d+) copies of (?:this card|cards? with this card number)/i.exec(t);
  return m ? +m[1] : 4;
}
// Deck legality. Every message is a rule the deck breaks (the game shouldn't start with any of them):
// main deck exactly 50, Digi-Egg deck 0-5, at most 4 copies of a card number (unless its text allows more).
// cardsById (optional): Map id → card, to read copy limits for decks saved before `maxCopies` existed.
export function checkDeck(deck, cardsById) {
  const errs = [];
  const n = deck.main.reduce((s, e) => s + e.qty, 0); const ne = deck.eggs.reduce((s, e) => s + e.qty, 0);
  if (n !== 50) errs.push(`The main deck has ${n} cards (it must have exactly 50).`);
  if (ne > 5) errs.push(`The Digi-Egg deck has ${ne} cards (5 at most).`);
  const by = new Map();
  for (const e of [...deck.main, ...deck.eggs]) { const k = String(e.id).toUpperCase(); const x = by.get(k) || { id: e.id, name: e.name, qty: 0, max: e.maxCopies }; x.qty += e.qty; if (e.maxCopies != null) x.max = e.maxCopies; by.set(k, x); }
  for (const x of by.values()) {
    const max = x.max ?? (cardsById?.get?.(x.id) ? copyLimit(cardsById.get(x.id)) : 4);
    if (x.qty > max) errs.push(`${x.name || x.id} (${x.id}): ${x.qty} copies (${max} at most).`);
  }
  return errs;
}
export const isDeckLegal = (deck, cardsById) => checkDeck(deck, cardsById).length === 0;
export function deckToText(deck) {
  return ['// Digi-Egg deck', ...deck.eggs.map((e) => `${e.qty} ${e.name} ${e.id}`), '// Main deck', ...deck.main.map((e) => `${e.qty} ${e.name} ${e.id}`)].join('\n');
}
