// Dev menu advice: why a line of card text isn't automated, the closest wordings the game already knows,
// rewrites that would work, and a draft note for Claude. Pure functions (no DOM), so they're tested in Node.
import { parseEffectText, parseText, parseCond, parseWho, splitSentences, normText, KEYWORDS, TIMING_TAGS } from './cards.js';

// Wordings the game understands, grouped by kind. A test checks every one of them parses.
export const WORDINGS = [
  // actions
  ['effect', '<Draw 1>.'], ['effect', 'Gain 1 memory.'], ['effect', 'Lose 2 memory.'],
  ['effect', "Delete 1 of your opponent's Digimon with 4000 DP or less."],
  ['effect', "Delete 1 of your opponent's Digimon with a play cost of 4 or less."],
  ['effect', "Delete 1 of your opponent's level 3 Digimon."],
  ['effect', "Delete 1 of your opponent's Digimon with the lowest level."],
  ['effect', "1 of your opponent's Digimon gets -3000 DP for the turn."],
  ['effect', '1 of your Digimon gets +2000 DP for the turn.'],
  ['effect', "This Digimon gets +1000 DP until the end of your opponent's turn."],
  ['effect', '1 of your Digimon gains <Rush> for the turn.'],
  ['effect', "1 of your Digimon gains <Security A. +1> until the end of your opponent's turn."],
  ['effect', "Suspend 1 of your opponent's Digimon."], ['effect', 'Unsuspend 1 of your Digimon.'], ['effect', 'Unsuspend this Digimon.'],
  ['effect', "Return 1 of your opponent's Digimon to the hand."],
  ['effect', "Return 1 of your opponent's level 4 or lower Digimon to the bottom of the deck."],
  ['effect', "<De-Digivolve 1> 1 of your opponent's Digimon."],
  ['effect', '<Recovery +1 (Deck)>.'], ['effect', "Trash your opponent's top security card."],
  ['effect', 'Trash the top 2 cards of your deck.'], ['effect', 'Trash 1 card in your hand.'],
  ['effect', 'Your opponent trashes 1 card in their hand.'],
  ['effect', 'Reveal the top 3 cards of your deck.'],
  ['effect', 'Add 1 card with the [Dragon] trait among them to the hand.'],
  ['effect', 'Trash the rest.'], ['effect', 'Return the rest to the bottom of the deck.'],
  ['effect', 'You may play 1 level 3 Digimon card from your hand without paying the cost.'],
  ['effect', 'You may play 1 Digimon card with [Spark] in its name from your trash without paying the cost.'],
  ['effect', "Trash the bottom digivolution card of 1 of your opponent's Digimon."],
  ['effect', 'Return 1 Digimon card from your trash to the hand.'],
  ['effect', 'This Digimon may attack.'],
  ['effect', 'Shuffle your security stack.'],
  // conditions (put first, then a comma)
  ['cond', 'If you have a Tamer, gain 1 memory.'],
  ['cond', 'If you have 3 or fewer security cards, gain 1 memory.'],
  ['cond', 'If your opponent has 3 or more security cards, <Draw 1>.'],
  ['cond', 'If you have 2 or less memory, gain 1 memory.'],
  ['cond', 'If this Digimon has 4 or more digivolution cards, gain 1 memory.'],
  ['cond', 'If this Digimon has [Spark] in its name, gain 1 memory.'],
  ['cond', 'If this Digimon has the [Dragon] trait, gain 1 memory.'],
  ['cond', 'If your opponent has a Digimon, gain 1 memory.'],
  ['cond', "If it's your turn, gain 1 memory."],
  // costs
  ['cost', 'By suspending this Tamer, gain 1 memory.'],
  ['cost', "By trashing 1 card in your hand, delete 1 of your opponent's Digimon with 3000 DP or less."],
  ['cost', 'By deleting 1 of your other Digimon, <Draw 2>.'],
  // triggers (inside a [Your Turn] / [All Turns] / [Opponent's Turn] ability)
  ['event', '[Your Turn] When this Digimon attacks, gain 1 memory.'],
  ['event', "[Your Turn] When this Digimon deletes your opponent's Digimon in battle, gain 1 memory."],
  ['event', '[All Turns] When this Digimon is deleted, gain 1 memory.'],
  ['event', "[Your Turn] When one of your Digimon digivolves, this Digimon gets +1000 DP for the turn."],
  ['event', "[Opponent's Turn] When one of your opponent's Digimon attacks, you may change the attack target to this Digimon."],
  ['event', "[All Turns] When an opponent's Digimon is deleted, gain 1 memory."],
  ['event', '[All Turns] When an effect of yours trashes a card in your hand, gain 1 memory.'],
  ['event', '[All Turns] When a card is removed from your security stack, gain 1 memory.'],
  // always on
  ['static', '[Your Turn] This Digimon gets +1000 DP.'],
  ['static', '[All Turns] This Digimon gains <Blocker>.'],
  ['static', '[Your Turn] While you have a Tamer, this Digimon gets +2000 DP.'],
  ['static', '[Your Turn] While this Digimon is suspended, it gets +1000 DP.'],
  ['static', "[Your Turn] All of your opponent's Security Digimon get -2000 DP."],
  // timings
  ['timing', '[On Play] <Draw 1>.'], ['timing', '[When Digivolving] Gain 1 memory.'], ['timing', '[When Attacking] [Once Per Turn] Gain 1 memory.'],
  ['timing', '[On Deletion] Gain 1 memory.'], ['timing', '[Start of Your Turn] If you have 2 or less memory, gain 1 memory.'],
  ['timing', '[End of Your Turn] Unsuspend this Digimon.'], ['timing', '[Start of Your Main Phase] If your opponent has a Digimon, gain 1 memory.'],
  ['timing', '[Security] Activate this card\'s [Main] effect.'], ['timing', '[Security] Add this card to the hand.'],
];

const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'your', 'you', 'this', 'it', 'its', 'and', 'or', 'for', 'in', 'with', 'from', 'that', 'on', 'is', 'be', 'by', 'may', 'their', 'all', 'n', 'x']);
const words = (t) => new Set(normText(t).toLowerCase().replace(/\[[^\]]+\]/g, ' x ').replace(/[+-]?\d+/g, ' n ').split(/[^a-z']+/).filter((w) => w && !STOP.has(w)));

// Does this text parse completely? (works for a single sentence, a sentence list, or whole tagged abilities)
export function parses(text) {
  const t = String(text || '').trim(); if (!t) return true;
  if (/^\[|^</.test(t) && !/^<(draw|recovery|de-digivolve)/i.test(t)) { const p = parseText(t); return !p.unhandled.length && p.abilities.every((a) => !a.unhandled.length); }
  const r = parseEffectText(t); return !r.unhandled.length && r.effects.length > 0;
}

// The closest known wordings to a sentence (word overlap, numbers and [names] ignored).
export function nearest(text, n = 3) {
  const a = words(text); if (!a.size) return [];
  return WORDINGS.map(([kind, w]) => { const b = words(w); let inter = 0; for (const x of a) if (b.has(x)) inter++; return { kind, text: w, score: inter / (a.size + b.size - inter || 1) }; })
    .filter((x) => x.score > 0.08).sort((x, y) => y.score - x.score).slice(0, n);
}

const KIND_WORDS = { effect: 'action', cond: 'condition', cost: 'cost', event: 'trigger', static: 'always-on effect', timing: 'timing' };
export const kindWord = (k) => KIND_WORDS[k] || k;

// Why one sentence (no timing tags) doesn't parse: the first part that the game can't read.
function whySentence(s) {
  const low = normText(s).toLowerCase().replace(/\.$/, '').trim();
  let m;
  if ((m = /^when (.+?), (.+)$/.exec(low))) {
    const restOk = parses(m[2]);
    if (restOk) return { part: `When ${m[1]}`, kind: 'event', why: `The game doesn't know the trigger “when ${m[1]}”. The part after the comma is fine.`, tip: 'Rewrite the trigger as one of the known ones (see the closest wordings), or send it to Claude to add the trigger.' };
    return { part: m[2], kind: 'effect', why: `The trigger may be fine, but the game can't read what happens: “${m[2]}”.`, tip: 'Fix the part after the comma first.' };
  }
  if ((m = /^(?:if|while) (.+?), (.+)$/.exec(low))) {
    if (!parseCond(m[1])) return { part: m[1], kind: 'cond', why: `The game doesn't know the condition “${m[1]}”.`, tip: 'Use a known condition (If you have a Tamer / If you have 3 or fewer security cards / If this Digimon has [X] in its name …), or drop it if it almost always holds.' };
    if (!parses(m[2])) return { part: m[2], kind: 'effect', why: `The condition is fine, but the game can't read “${m[2]}”.`, tip: 'Fix the part after the comma.' };
  }
  if ((m = /^by (.+?), (.+)$/.exec(low))) {
    if (!parses(m[2])) return { part: m[2], kind: 'effect', why: `The game can't read what you get for the cost: “${m[2]}”.`, tip: 'Fix the part after the comma.' };
    return { part: `by ${m[1]}`, kind: 'cost', why: `The game doesn't know the cost “by ${m[1]}”.`, tip: 'Known costs: by suspending this Tamer/Digimon, by trashing 1 card in your hand, by deleting 1 of your other Digimon.' };
  }
  const kw = [...s.matchAll(/<([^>]+)>/g)].map((x) => x[1]).filter((k) => !KEYWORDS[k.toLowerCase().replace(/\s*[+-]?\d+.*$/, '').trim()] && !/^(draw|recovery|de-digivolve|security a\.|blocker|rush|jamming|piercing|reboot|retaliation|delay|alliance|barrier|evade|raid|fortitude|armor purge|digisorption|overflow|blast digivolve)/i.test(k));
  if (kw.length) return { part: `<${kw[0]}>`, kind: 'keyword', why: `The keyword <${kw[0]}> isn't automated yet.`, tip: 'Write out what the keyword does in plain game wording, or send it to Claude to build the keyword in.' };
  if ((m = /((?:up to )?\d+ of (?:your|your opponent's|their) [^,]+?(?:digimon|tamers?))/.exec(low)) && !parseWho(m[1])) return { part: m[1], kind: 'who', why: `The game can't tell which cards “${m[1]}” means.`, tip: "Describe them with known filters: level, DP, play cost, colour, suspended, [X] in its name, the [X] trait, 'other', 'with the lowest DP'." };
  if (/ for each | for every /.test(low)) return { part: 'for each …', kind: 'effect', why: '“For each …” scaling isn’t supported in this wording.', tip: 'If the number is usually the same, write the usual number; otherwise send it to Claude.' };
  return { part: s, kind: 'effect', why: 'The game doesn’t know this action.', tip: 'Compare with the closest wordings below and use one of them, or send it to Claude with a note on what it should do.' };
}

// Simpler versions of a sentence that do parse (a starting point for a fix).
export function rewrites(text) {
  const t = normText(text).trim().replace(/\.?$/, '.'); const out = [];
  const tries = [
    t.replace(/^if [^,]+, /i, ''), t.replace(/^while [^,]+, /i, ''), t.replace(/^by [^,]+, /i, ''),
    t.replace(/, and .+$/, '.'), t.replace(/ (?:for each|for every) [^.]+\./i, '.'),
    t.replace(/ with (?:the )?\[[^\]]+\] (?:in (?:its|their) (?:names?|traits?)|traits?)/i, ''),
    t.replace(/ (?:except|other than) [^.,]+/i, ''),
    t.replace(/^(?:then, )?you may /i, ''),
    t.replace(/ (?:and|or) [^.]*$/i, '.'),
  ];
  for (const x of tries) { const y = x.replace(/^./, (c) => c.toUpperCase()); if (y !== t && y.trim().length > 3 && parses(y) && !out.includes(y)) out.push(y); }
  return out.slice(0, 4);
}

// Full advice for a line of card text (may include timing tags and several sentences).
export function diagnose(text, info = {}) {
  const raw = String(text || '').trim();
  const out = { ok: parses(raw), problems: [], nearest: [], rewrites: [], note: '' };
  const tags = [...raw.matchAll(/\[([^\]]+)\]/g)].map((x) => x[1]).filter((t) => /^(on|when|start|end|your|opponent|all|main|security|once|twice|counter|hand|breeding|rule|digivolve)/i.test(t));
  for (const t of tags) if (!(t.toLowerCase() in TIMING_TAGS) && !/^(digivolve|rule|dna digivolve|digixros)/i.test(t)) out.problems.push({ part: `[${t}]`, kind: 'timing', why: `The timing [${t}] isn't one the game runs yet.`, tip: 'Use a known timing, or send it to Claude.' });
  const body = raw.replace(/\[[^\]]+\]\s*/g, (x) => (/\[(on |when |start |end |your turn|opponent's turn|all turns|main|security|once per turn|twice per turn|counter|hand)/i.test(x) ? '' : x)).trim();
  for (const s of splitSentences(normText(body))) if (!parses(s) && !parses(`[All Turns] ${s}`) && !parses(`[Your Turn] ${s}`)) out.problems.push(whySentence(s));
  if (!out.ok && !out.problems.length) out.problems.push({ part: raw, kind: 'effect', why: 'Each sentence reads fine on its own, but not together (often a “Then, …” that depends on the sentence before).', tip: 'Try joining or splitting the sentences, or send it to Claude.' });
  const focus = out.problems[0]?.part || raw;
  out.nearest = nearest(focus.length > 12 ? focus : raw);
  out.rewrites = splitSentences(normText(body)).length === 1 ? rewrites(body) : [];
  const card = info.card ? `${info.card}${info.id ? ` (${info.id})` : ''}` : 'a card';
  out.note = `On ${card}: “${raw}” isn't automated${out.problems[0] ? ` — ${out.problems[0].why}` : ''}\nIt should: `;
  return out;
}
