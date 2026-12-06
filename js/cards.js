// Card text parser: turns Digimon Card Game effect text into data the engine can run.
// Text is split into abilities by timing tags ([On Play], [When Digivolving], [Your Turn] …), each ability into
// sentences, and each sentence is matched against rule(...) patterns below. Anything not understood is kept in
// `unhandled` so the game can hand it to the player as a manual step (and the Dev menu can collect it).
import { fixFor, cardOverride } from './devfixes.js';

export const COLORS = ['Red', 'Blue', 'Yellow', 'Green', 'Black', 'Purple', 'White'];
export const TIMING_TAGS = {
  'on play': 'onPlay', 'when digivolving': 'whenDigivolving', 'when attacking': 'whenAttacking', 'on deletion': 'onDeletion',
  main: 'main', security: 'security', 'your turn': 'yourTurn', "opponent's turn": 'oppTurn', 'all turns': 'allTurns',
  'start of your turn': 'startOfYourTurn', 'end of your turn': 'endOfYourTurn', 'start of your main phase': 'startOfMain',
  'when moving': 'whenMoving', "start of opponent's turn": 'startOfOppTurn', "end of opponent's turn": 'endOfOppTurn', 'end of all turns': 'endOfAllTurns', counter: 'counter',
  'end of attack': 'endOfAttack', 'once per turn': 'once', 'twice per turn': 'twice', hand: 'hand', breeding: 'breeding', trash: 'trash',
};
const TAG_RE = new RegExp(`\\[(${Object.keys(TIMING_TAGS).map((k) => k.replace(/'/g, "'")).join('|')})\\]`, 'gi');
// Keywords a card can have. Value: how the engine stores it.
export const KEYWORDS = {
  blocker: 'blocker', rush: 'rush', piercing: 'piercing', jamming: 'jamming', reboot: 'reboot', retaliation: 'retaliation',
  alliance: 'alliance', barrier: 'barrier', evade: 'evade', raid: 'raid', fortitude: 'fortitude', 'armor purge': 'armorPurge',
  blitz: 'blitz', collision: 'collision', progress: 'progress', vortex: 'vortex', iceclad: 'iceclad', save: 'save', scapegoat: 'scapegoat',
};

const NUMW = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, all: 99 };
const num = (s) => (s == null ? 1 : /^\d+$/.test(s) ? +s : NUMW[s] ?? 1);

// ---------- tokens ----------
// "play 1 [Diaboromon] Token … (Digimon/Cost 14/Lv.6/White/Mega/Unknown/Unidentified/3000 DP)". The stats are reminder
// text, which normText drops, so they're read from the raw text first (rememberTokens) and kept here by name.
// Known tokens are listed so a card still works when its text leaves the reminder out.
export const TOKENS = new Map([
  ['diaboromon', { name: 'Diaboromon', type: 'Digimon', playCost: 14, level: 6, colors: ['White'], dp: 3000, traits: ['mega', 'unknown', 'unidentified'] }],
]);
export function parseTokenSpec(name, spec) {
  const parts = String(spec).split('/').map((x) => x.trim()).filter(Boolean);
  if (!parts.length || !/^(digimon|tamer|option)$/i.test(parts[0])) return null;
  const t = { name, type: parts[0][0].toUpperCase() + parts[0].slice(1).toLowerCase(), playCost: null, level: null, colors: [], dp: null, traits: [] };
  for (const p of parts.slice(1)) {
    let m;
    if ((m = /^cost\s*(\d+)$/i.exec(p))) t.playCost = +m[1];
    else if ((m = /^lv\.?\s*(\d+)$/i.exec(p))) t.level = +m[1];
    else if ((m = /^(\d+)\s*dp$/i.exec(p))) t.dp = +m[1];
    else if (COLORS.includes(p[0].toUpperCase() + p.slice(1).toLowerCase())) t.colors.push(p[0].toUpperCase() + p.slice(1).toLowerCase());
    else t.traits.push(p.toLowerCase());
  }
  if (!t.colors.length) t.colors = ['Colorless'];
  return t;
}
export function rememberTokens(text) {
  const re = /\[([^\]]+)\]\s*Tokens?\b[^(\[]{0,80}?\((?=(?:Digimon|Tamer|Option)\s*[/.])([^)]*)\)/gi; let m;
  while ((m = re.exec(String(text || '')))) { const t = parseTokenSpec(m[1], m[2].replace(/^(Digimon|Tamer|Option)\.\s*/i, '$1/')); if (t) TOKENS.set(m[1].toLowerCase(), t); }
}
export function tokenDef(name) {
  const t = TOKENS.get(String(name).toLowerCase()) || { name, type: 'Digimon', playCost: 0, level: null, colors: ['Colorless'], dp: 0, traits: [] };
  return { id: `TOKEN-${t.name}`, name: t.name, type: t.type, level: t.level, playCost: t.playCost, dp: t.dp, colors: t.colors, evo: [], traits: t.traits, image: '',
    main: '', inheritedText: '', securityText: '', kw: {}, abilities: [], unhandled: [], inhKw: {}, inherited: [], manual: [], token: true,
    isDigimon: t.type === 'Digimon', isTamer: t.type === 'Tamer', isOption: t.type === 'Option', isEgg: false };
}

// ---------- normalising ----------
export function normText(t) {
  let s = String(t || '').replace(/[＜〈]/g, '<').replace(/[＞〉]/g, '>').replace(/[［]/g, '[').replace(/[］]/g, ']').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\r/g, '');
  // Keep "(Deck)" etc. inside <...>, drop reminder text in parentheses elsewhere.
  const keep = [];
  s = s.replace(/<[^>]*>/g, (m) => { keep.push(m); return `\u0001${keep.length - 1}\u0002`; });
  s = s.replace(/\s*\([^)]*\)/g, '');
  s = s.replace(/\u0001(\d+)\u0002/g, (_, i) => keep[+i]);
  return s.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}
export function splitSentences(s) {
  const out = []; let cur = ''; let depth = 0; let inQ = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]; cur += c;
    if (c === '"') { inQ = !inQ; if (inQ) depth++; else depth = Math.max(0, depth - 1); }
    if (c === '<' || c === '[') depth++;
    if (c === '>' || c === ']') depth = Math.max(0, depth - 1);
    if (c === '.' && /\blv\.$/i.test(cur)) continue; // "Lv.4" is not the end of a sentence
    if ((c === '.' || c === '\n') && depth === 0) { const t = cur.replace(/\n/g, ' ').trim(); if (t && t !== '.') out.push(t); cur = ''; }
  }
  if (cur.trim()) out.push(cur.trim());
  // "<Draw 1>" written with no full stop before the next sentence.
  return out.flatMap((x) => x.split(/(?<=>)\s+(?=[A-Z])/)).map((x) => x.trim()).filter(Boolean);
}

// ---------- who / which Digimon ----------
// "1 of your opponent's Digimon with 4000 DP or less", "up to 2 of your opponent's level 3 Digimon", "1 of your other Digimon",
// "all of your opponent's suspended Digimon", "1 of your Tamers". Returns null when a word isn't understood.
export function parseWho(phrase) {
  let p = ` ${phrase.toLowerCase().trim()} `;
  const w = { side: null, count: 1, upTo: false, all: false, f: {} };
  let m;
  if ((m = /^ (up to )?(\d+|one|two|three|all) of /.exec(p))) { w.upTo = !!m[1]; if (m[2] === 'all') w.all = true; else w.count = num(m[2]); p = ' ' + p.slice(m[0].length); }
  else if ((m = /^ all /.exec(p))) { w.all = true; p = ' ' + p.slice(m[0].length); }
  else if ((m = /^ (\d+) (?=level |digimon\b|tamers?\b)/.exec(p))) { w.count = +m[1]; p = ' ' + p.slice(m[0].length); }
  else return null;
  const take = (re, fn) => { const r = re.exec(p); if (!r) return; fn(r); p = p.slice(0, r.index) + ' ' + p.slice(r.index + r[0].length); };
  take(/ your opponent's /, () => { w.side = 'opp'; });
  take(/ your /, () => { w.side = w.side || 'mine'; });
  take(/ their /, () => { w.side = w.side || 'opp'; });
  take(/ with (\d+) dp or less\b/, (r) => { w.f.maxDp = +r[1]; });
  take(/ with dp less than or equal to this digimon's dp\b/, () => { w.f.maxDpSelf = true; });
  take(/ with (\d+) dp or more\b/, (r) => { w.f.minDp = +r[1]; });
  take(/ with the (lowest|highest) dp\b/, (r) => { w.f.pick = r[1] + 'Dp'; });
  take(/ with the (lowest|highest) level\b/, (r) => { w.f.pick = r[1] + 'Level'; });
  take(/ (lowest|highest) level (?=digimon\b)/, (r) => { w.f.pick = r[1] + 'Level'; });
  take(/ with the (lowest|highest) play cost\b/, (r) => { w.f.pick = r[1] + 'Cost'; });
  take(/ with a play cost (?:of )?(\d+) or (?:less|lower)\b/, (r) => { w.f.maxCost = +r[1]; });
  take(/ play cost (?:of )?(\d+) or (?:less|lower)\b/, (r) => { w.f.maxCost = +r[1]; });
  take(/ with <([^>]+)>(?: or <([^>]+)>)?/, (r) => { const ks = [r[1], r[2]].filter(Boolean).map((k) => Object.keys(kwKey(k) || {})[0]).filter(Boolean); if (ks.length) w.f.kwAny = ks; });
  take(/ digimon or tamers?\b/, () => { w.f.kind = 'any'; });
  take(/ with (?:as many or )?(?:no|0) digivolution cards\b/, () => { w.f.noSources = true; });
  take(/ with \[([^\]]+)\] in (?:its|their) names?\b/, (r) => { w.f.nameIncl = r[1].toLowerCase(); });
  take(/ with (?:the )?((?:\[[^\]]+\](?:, | or |\/)?)+) traits?\b/, (r) => { const ts = [...r[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1].toLowerCase()); if (ts.length > 1) w.f.traitAny = ts; else w.f.trait = ts[0]; });
  take(/ with \[([^\]]+)\] in (?:its|their) traits?\b/, (r) => { w.f.trait = r[1].toLowerCase(); });
  take(/ ((?:\[[^\]]+\](?:, | or |\/)?)+) trait digimon\b/, (r) => { w.f.traitAny = [...r[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1].toLowerCase()); w.f.kind = 'digimon'; });
  take(/ with digivolution cards\b/, () => { w.f.hasSources = true; });
  take(/ ((?:red|blue|yellow|green|black|purple|white)(?:,? (?:or )?(?:red|blue|yellow|green|black|purple|white))+) /, (r) => { w.f.colorsAny = r[1].split(/,? or |, /).map((c) => c[0].toUpperCase() + c.slice(1)); });
  take(/ level (\d+) or (?:lower|less)\b/, (r) => { w.f.maxLevel = +r[1]; });
  take(/ level (\d+) or (?:higher|more)\b/, (r) => { w.f.minLevel = +r[1]; });
  take(/ level (\d+)\b/, (r) => { w.f.level = +r[1]; });
  take(/ \[([^\]]+)\] ?$/, (r) => { w.f.nameIncl = r[1].toLowerCase(); w.f.kind = w.f.kind || 'digimon'; });
  for (const word of p.trim().split(/\s+/).filter(Boolean)) {
    if (word === 'other') w.f.other = true;
    else if (word === 'suspended') w.f.suspended = true;
    else if (word === 'unsuspended') w.f.unsuspended = true;
    else if (/^digimon$/.test(word)) w.f.kind = w.f.kind || 'digimon';
    else if (/^tamers?$/.test(word)) w.f.kind = 'tamer';
    else if (COLORS.map((c) => c.toLowerCase()).includes(word)) w.f.color = word[0].toUpperCase() + word.slice(1);
    else return null;
  }
  if (!w.f.kind) return null;
  if (!w.side) w.side = 'any'; // "Delete 1 level 5 or lower Digimon": either player's
  return w;
}

// ---------- conditions ----------
export function parseCond(c) {
  c = c.toLowerCase().trim().replace(/,$/, ''); let m;
  if (/^you have a tamer$/.test(c)) return { k: 'haveTamer' };
  if ((m = /^you have (\d+) or (?:fewer|less) security cards?$/.exec(c))) return { k: 'mySec', max: +m[1] };
  if ((m = /^you have (\d+) or more security cards?$/.exec(c))) return { k: 'mySec', min: +m[1] };
  if ((m = /^your opponent has (\d+) or more security cards?$/.exec(c))) return { k: 'oppSec', min: +m[1] };
  if ((m = /^your opponent has (\d+) or (?:fewer|less) security cards?$/.exec(c))) return { k: 'oppSec', max: +m[1] };
  if ((m = /^you have (\d+) or (?:less|fewer) memory$/.exec(c))) return { k: 'mem', max: +m[1] };
  if ((m = /^this digimon has (\d+) or more digivolution cards$/.exec(c))) return { k: 'sources', min: +m[1] };
  if ((m = /^you have (\d+) or more digimon$/.exec(c))) return { k: 'myDigimon', min: +m[1] };
  if ((m = /^your opponent has (\d+) or more digimon(?: in play)?$/.exec(c))) return { k: 'oppDigimon', min: +m[1] };
  if ((m = /^your opponent has (\d+) or (more|fewer|less) cards in (?:their|your opponent's) hand$/.exec(c))) return m[2] === 'more' ? { k: 'oppHand', min: +m[1] } : { k: 'oppHand', max: +m[1] };
  if (/^your opponent has no unsuspended digimon(?: in play)?$/.test(c)) return { k: 'oppNoUnsuspended' };
  if ((m = /^this digimon is level (\d+)$/.exec(c))) return { k: 'selfLevel', level: +m[1] };
  if ((m = /^you have (\d+) security cards?$/.exec(c))) return { k: 'mySecEq', n: +m[1] };
  if ((m = /^this digimon has <([^>]+)>$/.exec(c))) { const kk = kwKey(m[1]); const n = kk && Object.keys(kk)[0]; if (n && n !== 'sa') return { k: 'selfKw', kw: n }; }
  if (/^it'?s your turn$/.test(c)) return { k: 'myTurn' };
  if (/^you have an? tamer in play$|^you have a tamer on (?:the|your) field$/.test(c)) return { k: 'haveTamer' };
  if (/^this digimon is suspended$/.test(c)) return { k: 'selfSuspended' };
  if (/^this digimon is unsuspended$/.test(c)) return { k: 'selfSuspended', not: true };
  if ((m = /^this digimon (?:had|has) ((?:\[[^\]]+\](?:, | or |\/)?)+) in (?:its|their) names?$/.exec(c))) { const ns = [...m[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1]); if (ns.length > 1) return { k: 'selfNameAny', names: ns }; }
  if ((m = /^this digimon (?:had|has) ((?:(?:<[^>]+>|\[[^\]]+\])(?:, | or |\/)?)+) in (?:its|their) texts?$/.exec(c))) return { k: 'selfText', any: [...m[1].matchAll(/<[^>]+>|\[[^\]]+\]/g)].map((x) => x[0].replace(/^\[|\]$/g, '')) };
  if ((m = /^this digimon (?:had|has) (?:the )?((?:\[[^\]]+\](?:, | or |\/)?)+) traits?$/.exec(c))) { const ts = [...m[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1]); if (ts.length > 1) return { k: 'selfTraitAny', traits: ts }; }
  if ((m = /^there are (\d+) or more cards in your opponent's trash$/.exec(c))) return { k: 'oppTrash', min: +m[1] };
  if ((m = /^there are (\d+) or more cards in your trash$/.exec(c))) return { k: 'myTrash', min: +m[1] };
  if (/^your opponent has an? digimon(?: in play)?$/.test(c)) return { k: 'oppDigimon', min: 1 };
  if (/^you have an? digimon(?: in play)?$/.test(c)) return { k: 'myDigimon', min: 1 };
  if (/^dna digivolving$|^this digimon dna digivolved$/.test(c)) return { k: 'dna' };
  if ((m = /^you have an? \[([^\]]+)\](?: card)? in play$/.exec(c))) return { k: 'haveName', name: m[1].toLowerCase() };
  if ((m = /^you don't have an? \[([^\]]+)\](?: card)? in play$/.exec(c))) return { k: 'haveName', name: m[1].toLowerCase(), not: true };
  if ((m = /^an? (digimon|tamer|option)? ?card with (?:the )?\[([^\]]+)\] trait is in your trash$|^you have an? (digimon|tamer|option)? ?card with (?:the )?\[([^\]]+)\] (?:trait|in its type) in your trash$|^an? (digimon|tamer|option)? ?card with \[([^\]]+)\] in its type is in your trash$/.exec(c))) return { k: 'trashTrait', type: (m[1] || m[3] || m[5] || '').replace(/^./, (x) => x.toUpperCase()) || null, trait: (m[2] || m[4] || m[6]).toLowerCase() };
  if ((m = /^that digimon is level (\d+) or higher$|^it is level (\d+) or higher$/.exec(c))) return { k: 'subjectLevel', min: +(m[1] || m[2]) };
  if ((m = /^this digimon (?:had|has) (?:the )?\[([^\]]+)\] trait$|^this digimon (?:had|has) \[([^\]]+)\] in (?:its|their) traits?$/.exec(c))) return { k: 'selfTrait', trait: (m[1] || m[2]).toLowerCase() };
  if ((m = /^this digimon (?:had|has) \[([^\]]+)\] in (?:its|their) names?$/.exec(c))) return { k: 'selfName', name: m[1].toLowerCase() };
  if ((m = /^you have (\d+) or (?:fewer|less) cards in your hand$/.exec(c))) return { k: 'hand', max: +m[1] };
  if ((m = /^you have a (red|blue|yellow|green|black|purple|white) tamer$/.exec(c))) return { k: 'haveTamer', color: m[1][0].toUpperCase() + m[1].slice(1) };
  return parseCond2(c);
}
// Cards under this Digimon: "[A] or [B] is in this Digimon's digivolution cards", "a card with the [X] trait is in …",
// "this Digimon has [A] in its digivolution cards", "a Tamer card with the [X] trait is in …".
function srcDesc(d) {
  let m; d = d.trim();
  if ((m = /^((?:\[[^\]]+\](?:, | or |\/)?)+)$/.exec(d))) return { names: [...m[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1].toLowerCase()) };
  if ((m = /^an? (?:(digimon|tamer|option) )?card with (?:the )?((?:\[[^\]]+\](?:, | or |\/)?)+) traits?(?: or ((?:\[[^\]]+\](?: or )?)+))?$/.exec(d))) {
    const f = { traitAny: [...m[2].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1].toLowerCase()) }; if (m[1]) f.type = m[1][0].toUpperCase() + m[1].slice(1);
    return m[3] ? { anyOf: [f, { names: [...m[3].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1].toLowerCase()) }] } : f;
  }
  if ((m = /^an? (?:(digimon|tamer|option) )?card with ((?:\[[^\]]+\](?: or )?)+) in (?:its|their) names?$/.exec(d))) { const f = { nameAny: [...m[2].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1].toLowerCase()) }; if (m[1]) f.type = m[1][0].toUpperCase() + m[1].slice(1); return f; }
  return null;
}
// "you have a blue Digimon in play", "your opponent has no Digimon with digivolution cards", "you have 1 or fewer Tamers"
function fieldCond(side, rest) {
  let m; let min = 1; let max = null; let d = rest.replace(/ (?:in play|on (?:the|your|their) field)$/, '');
  if ((m = /^(\d+) or more (.+)$/.exec(d))) { min = +m[1]; d = m[2]; }
  else if ((m = /^(\d+) or (?:fewer|less) (.+)$/.exec(d))) { min = null; max = +m[1]; d = m[2]; }
  else if ((m = /^no (.+)$/.exec(d))) { min = null; max = 0; d = m[1]; }
  else if ((m = /^(?:an?|any) (.+)$/.exec(d))) d = m[1];
  else if (!/^\[[^\]]+\] trait /.test(d)) return null;
  d = d.replace(/^(\[[^\]]+\] trait) (tamers?)$/, '$2 with the $1').replace(/^((?:red|blue|yellow|green|black|purple|white) )?tamer with/, '$1tamers with');
  const w = parseWho(`1 of ${side === 'opp' ? "your opponent's" : 'your'} ${d}`);
  if (!w || w.f.pick) return null;
  return { k: 'fieldCount', side, f: w.f, min, max };
}
function parseCond2(c) {
  let m;
  if ((m = /^(.+?) (?:is|are) (?:in|among) this digimon's digivolution cards$/.exec(c)) || (m = /^this digimon has (.+?) (?:in|among) its digivolution cards$/.exec(c))) { const f = srcDesc(m[1]); if (f) return { k: 'srcHas', f }; }
  if ((m = /^this digimon has (\d+) or more digivolution cards$/.exec(c))) return { k: 'sources', min: +m[1] };
  if ((m = /^you (don't )?have \[([^\]]+)\](?: in play)?$/.exec(c))) return { k: 'haveName', name: m[2], ...(m[1] ? { not: true } : {}) };
  if ((m = /^you don't have (an? .+)$/.exec(c))) { const r = fieldCond('mine', m[1]); if (r) return { ...r, min: null, max: 0 }; }
  if ((m = /^you have (.+)$/.exec(c)) && !/memory$|cards? in your (?:hand|trash)$|security cards?$/.test(m[1])) { const r = fieldCond('mine', m[1]); if (r) return r; }
  if ((m = /^your opponent has (.+)$/.exec(c)) && !/memory$|cards? in their (?:hand|trash)$|security cards?$/.test(m[1])) { const r = fieldCond('opp', m[1]); if (r) return r; }
  if ((m = /^(?:you have|there are) (\d+) or more cards in your trash$/.exec(c))) return { k: 'myTrash', min: +m[1] };
  if ((m = /^your opponent has (\d+) or more cards in their trash$/.exec(c))) return { k: 'oppTrash', min: +m[1] };
  if ((m = /^you have (\d+) or more memory$/.exec(c))) return { k: 'memMin', min: +m[1] };
  if ((m = /^your opponent has (\d+) or more memory$/.exec(c))) return { k: 'oppMemMin', min: +m[1] };
  if ((m = /^you have (\d+) or more cards in your hand$/.exec(c))) return { k: 'hand', min: +m[1] };
  if (/^it'?s (?:your opponent's|their) turn$/.test(c)) return { k: 'myTurn', not: true };
  if ((m = /^(?:there(?:'re| are) (\d+) or (?:fewer|less) total cards in both players' security stacks|the total cards in both players' security stacks (?:is|are) (\d+) or (?:less|fewer))$/.exec(c))) return { k: 'totalSec', max: +(m[1] || m[2]) };
  if ((m = /^this digimon is \[([^\]]+)\]$/.exec(c))) return { k: 'selfNameIs', name: m[1] };
  if ((m = /^this digimon has (\d+) or more colou?rs$/.exec(c))) return { k: 'selfColors', min: +m[1] };
  if ((m = /^this digimon has \[([^\]]+)\] in its name or (?:the )?\[([^\]]+)\] trait$/.exec(c))) return { k: 'selfNameOrTrait', name: m[1], trait: m[2] };
  if (/^(?:this effect didn't delete(?: a digimon)?|no digimon (?:was|is|were) deleted by this effect)$/.test(c)) return { k: 'noneDeleted' };
  return null;
}

// ---------- effect sentences ----------
const R = [];
const rule = (re, fn) => R.push([re, fn]);
const DUR = "(for the turn|until the end of your opponent's (?:next )?turn|until the end of their (?:next )?turn|until (?:your opponent's|their) (?:next )?turn ends|until end of turn|this turn)";
const dur = (d) => (/opponent|their/.test(d || '') ? 'oppTurn' : 'turn');
const kwKey = (k) => {
  const s = k.toLowerCase().trim(); let m;
  if ((m = /^security a(?:ttack|\.)? ?([+-]\d+)$/.exec(s))) return { sa: +m[1] };
  if (KEYWORDS[s]) return { [KEYWORDS[s]]: true };
  // <Decoy (Black)>, <Decoy ([Bagra Army] trait)>, <Decoy ([Deva] or [Four Sovereigns] trait)>
  if ((m = /^decoy\s*\((.+)\)$/.exec(s))) {
    const inner = m[1].trim(); const br = [...inner.matchAll(/\[([^\]]+)\]/g)].map((x) => x[1]);
    if (br.length) return { decoy: br.length > 1 ? br : br[0] };
    if (/^(red|blue|yellow|green|black|purple|white)$/.test(inner)) return { decoy: inner };
  }
  return null;
};

rule(/^(?:then, )?shuffle your security stack$/, () => ({ type: 'shuffleSec' }));
rule(/^(?:return|place) the (?:rest|remaining cards) (?:to|on|at) the top of (?:the|your) deck(?: in any order)?$/, () => ({ type: 'revealRest', where: 'top' }));
// "1 of your Digimon may attack", "this Digimon may attack your opponent's Digimon", "… may attack a player"
rule(/^(this digimon|(?:\d+|up to \d+) of your .+?) may attack(?: (your opponent's digimon|(?:a|your opponent as a|the) player))?$/, (m) => {
  const to = !m[2] ? 'any' : /player/.test(m[2]) ? 'player' : 'digimon';
  if (m[1] === 'this digimon') return { type: 'mayAttack', self: true, to };
  const w = parseWho(m[1]); return w && w.side === 'mine' && { type: 'mayAttack', who: w, to };
});
rule(/^(?:at the end of the battle, )?play this card without paying (?:the|its) (?:memory )?cost(?: at the end of the battle)?$/, (m) => (/end of the battle/.test(m[0]) ? { type: 'playSelfAfterBattle' } : null));
rule(/^<draw (\d+)>$|^draw (\d+) cards?$/, (m) => ({ type: 'draw', n: +(m[1] || m[2]) }));
rule(/^gain (\d+) memory$/, (m) => ({ type: 'memory', n: +m[1] }));
rule(/^lose (\d+) memory$/, (m) => ({ type: 'memory', n: -m[1] }));
rule(/^set your memory to (\d+)$/, (m) => ({ type: 'setMemory', n: +m[1] }));
rule(/^trash (\d+) cards? (?:in|from) your hand$/, (m) => ({ type: 'discard', n: +m[1] }));
rule(/^trash up to (\d+) cards? (?:in|from) your hand$/, (m) => ({ type: 'discard', n: +m[1], upTo: true }));
rule(/^for each card trashed by this effect, (gain|lose) (\d+) memory$|^gain (\d+) memory for each card trashed by this effect$/, (m) => ({ type: 'memPerTrashed', n: m[3] ? +m[3] : (m[1] === 'lose' ? -m[2] : +m[2]) }));
rule(/^(?:this digimon|it) attacks$/, () => ({ type: 'forceAttack' }));
// "1 of your Digimon with [X] in its name isn't affected by your opponent's Digimon's effects until the end of your opponent's turn"
rule(new RegExp(`^(.+?) (?:isn't|is not|aren't) affected by (?:your opponent's|their)(?: digimon's)? effects(?: ${DUR})?$`), (m) => {
  const d = dur(m[2]);
  if (/^this (?:digimon|card)$/.test(m[1])) return { type: 'grant', self: true, kw: { unaffected: true }, dur: d };
  const w = parseWho(m[1]); return w && { type: 'grant', who: w, kw: { unaffected: true }, dur: d };
});
// "1 of your opponent's Digimon gains "[Start of Your Main Phase] This Digimon attacks." until the end of their turn"
function grantAb(whoText, quoted, d) {
  const inner = parseText(quoted.replace(/(^|\[)([a-z])/g, (x, a, b) => a + b.toUpperCase()));
  if (inner.unhandled.length || inner.abilities.length !== 1 || inner.abilities[0].unhandled.length) return null;
  const ab = inner.abilities[0];
  if (/^this (?:digimon|card)$/.test(whoText)) return { type: 'grantAb', self: true, ab, dur: d };
  const w = parseWho(whoText); return w && { type: 'grantAb', who: w, ab, dur: d };
}
rule(new RegExp(`^(.+?) gains? "(.+?)\\.?"(?: ${DUR})?$`), (m) => grantAb(m[1], m[2], dur(m[3])));
rule(new RegExp(`^${DUR}, (.+?) gains? "(.+?)\\.?"$`), (m) => grantAb(m[2], m[3], dur(m[1])));
rule(/^your opponent trashes (\d+) cards? (?:in|from) their hand$/, (m) => ({ type: 'oppDiscard', n: +m[1] }));
rule(/^trash the top (\d+) cards? of your deck$/, (m) => ({ type: 'mill', n: +m[1] }));
rule(/^<recovery \+(\d+) \(deck\)>$/, (m) => ({ type: 'recovery', n: +m[1] }));
rule(/^trash the top (?:card|(\d+) cards) of your opponent's security stack$/, (m) => ({ type: 'trashSecurity', n: +(m[1] || 1) }));
rule(/^delete ((?:\d+ of (?:your opponent's|their) [^,]+?, )+(?:and )?\d+ of (?:your opponent's|their) .+)$/, (m) => {
  const parts = m[1].split(/,? and |, /).map((x) => parseWho(x.replace(/\btheir\b/, "your opponent's"))); return parts.every(Boolean) ? parts.map((w) => ({ type: 'delete', who: w })) : null;
});
rule(/^delete (\d+ of your .+?) and (all of your opponent's .+)$/, (m) => { const a = parseWho(m[1]); const b = parseWho(m[2]); return a && b ? [{ type: 'delete', who: a }, { type: 'delete', who: b }] : null; });
rule(/^delete (.+?)$/, (m) => { const w = parseWho(m[1]); return w && { type: 'delete', who: w }; });
rule(new RegExp(`^(.+?) (?:gets|get) ([+-]\\d+) dp(?: ${DUR})?$`), (m) => {
  const n = +m[2]; const d = dur(m[3]);
  if (/^(?:this (?:digimon|card)|it)$/.test(m[1])) return { type: 'dp', self: true, n, dur: d };
  const w = parseWho(m[1]); return w && { type: 'dp', who: w, n, dur: d };
});
rule(new RegExp(`^${DUR}, (.+?) (?:gains|gain) <([^>]+)>$`), (m) => { const k = kwKey(m[3]); const w = parseWho(m[2]); return k && w && { type: 'grant', who: w, kw: k, dur: dur(m[1]) }; });
rule(new RegExp(`^(.+?) (?:gains|gain) <([^>]+)>(?: and <([^>]+)>)?(?: ${DUR})?$`), (m) => {
  const k = { ...kwKey(m[2]), ...(m[3] ? kwKey(m[3]) : {}) }; if (!kwKey(m[2]) || (m[3] && !kwKey(m[3]))) return null;
  const d = dur(m[4]);
  if (/^this (?:digimon|card)$/.test(m[1])) return { type: 'grant', self: true, kw: k, dur: d };
  const w = parseWho(m[1]); return w && { type: 'grant', who: w, kw: k, dur: d };
});
rule(/^(un)?suspend it$/, (m) => ({ type: m[1] ? 'unsuspend' : 'suspend', self: true }));
rule(/^(?:you may )?change the attack target to this digimon$/, () => ({ type: 'redirect', self: true }));
rule(/^trash the (top|bottom) digivolution card of (.+)$/, (m) => { const w = parseWho(m[2]); return w && { type: 'stripSource', where: m[1], who: { ...w, f: { ...w.f, hasSources: true } } }; });
rule(/^trash (?:their|your opponent's) top security card$/, () => ({ type: 'trashSecurity', n: 1 }));
rule(/^suspend (.+)$/, (m) => { if (/^this (digimon|tamer)$/.test(m[1])) return { type: 'suspend', self: true }; const w = parseWho(m[1]); return w && { type: 'suspend', who: w }; });
rule(/^unsuspend (.+)$/, (m) => { if (/^this (digimon|tamer)$/.test(m[1])) return { type: 'unsuspend', self: true }; const w = parseWho(m[1]); return w && { type: 'unsuspend', who: w }; });
rule(/^return (.+?) to (?:the|its owner's|their owner's|the owner's) hands?$/, (m) => { const w = parseWho(m[1]); return w && { type: 'bounce', who: w }; });
rule(/^(?:return|place) (.+?) (?:to|at) the bottom of (?:the|its owner's|their owner's) decks?$/, (m) => { const w = parseWho(m[1]); return w && { type: 'bottom', who: w }; });
rule(/^<de-digivolve (\d+)> (.+)$/, (m) => { const w = parseWho(m[2]); return w && { type: 'deDigivolve', n: +m[1], who: w }; });
rule(/^reveal the top (\d+) cards? of your deck$|^reveal the top card of your deck$/, (m) => ({ type: 'reveal', n: +(m[1] || 1) }));
// One "N <kind of card>" phrase from "Add 1 Tamer or Option card with [X] in its text and 1 card with the [Y] trait among them".
function revealPick(n, s) {
  const f = {};
  const tr = /with \[([^\]]+)\] in (?:its|their) traits?|with the \[([^\]]+)\] trait/.exec(s); if (tr) { f.trait = (tr[1] || tr[2]).toLowerCase(); s = s.replace(tr[0], '').trim(); }
  const nm = /with \[([^\]]+)\] in (?:its|their) names?/.exec(s); if (nm) { f.nameIncl = nm[1].toLowerCase(); s = s.replace(nm[0], '').trim(); }
  const tx = /with \[([^\]]+)\] in (?:its|their) texts?/.exec(s); if (tx) { f.textIncl = tx[1].toLowerCase(); s = s.replace(tx[0], '').trim(); }
  if (/^cards?$/.test(s)) return { type: 'revealAdd', n, f };
  const ty = /^(?:(red|blue|yellow|green|black|purple|white) )?(?:(digimon|tamer|option)(?: (?:cards? )?or (digimon|tamer|option))? ?)?cards?$/.exec(s); if (!ty) return null;
  if (ty[1]) f.color = ty[1][0].toUpperCase() + ty[1].slice(1);
  const cap = (x) => x[0].toUpperCase() + x.slice(1);
  if (ty[2] && ty[3]) f.types = [cap(ty[2]), cap(ty[3])]; else if (ty[2]) f.type = cap(ty[2]);
  return { type: 'revealAdd', n, f };
}
// General card phrase: "level 4 or higher Digimon card", "card with the [A], [B] or [C] trait", "[A] or [B]",
// "card with [X] or [Y] in its name", "yellow card with [X] in any of its traits", "Tamer card with [X] in its text".
function cardPhrase(s) {
  const L = (x) => [...x.matchAll(/\[([^\]]+)\]/g)].map((y) => y[1].toLowerCase());
  const LIST = '((?:\\[[^\\]]+\\](?:, | or |,? or )?)+)';
  const f = {}; let m; s = s.trim();
  if ((m = new RegExp(`^${LIST}$`).exec(s))) return { names: L(m[1]) };
  if ((m = /^play cost (\d+) or (lower|less) /.exec(s))) { f.maxCost = +m[1]; s = s.slice(m[0].length); }
  if ((m = /^(red|blue|yellow|green|black|purple|white) (?=level )/.exec(s))) { f.color = m[1][0].toUpperCase() + m[1].slice(1); s = s.slice(m[0].length); }
  if ((m = /^level (\d+)(?: or (higher|more|lower|less))? /.exec(s))) { if (!m[2]) f.level = +m[1]; else if (/higher|more/.test(m[2])) f.minLevel = +m[1]; else f.maxLevel = +m[1]; s = s.slice(m[0].length); }
  if ((m = /^(\d+)-colou?r /.exec(s))) { f.colorCount = +m[1]; s = s.slice(m[0].length); }
  if ((m = /^(red|blue|yellow|green|black|purple|white) /.exec(s))) { f.color = m[1][0].toUpperCase() + m[1].slice(1); s = s.slice(m[0].length); }
  if ((m = new RegExp(`^${LIST} trait `).exec(s))) { f.traitAny = L(m[1]); s = s.slice(m[0].length); }
  else if ((m = /^(\[[^\]]+\]) (?=(?:digimon|tamer|option) cards?$)/.exec(s))) { f.names = L(m[1]); s = s.slice(m[0].length); }
  if ((m = /^(?:(digimon|tamer|option)(?: cards?)?(?: or (digimon|tamer|option)(?: cards?)?)?|cards?)(?= |$)/.exec(s))) {
    const cap = (x) => x[0].toUpperCase() + x.slice(1);
    if (m[1] && m[2]) f.types = [cap(m[1]), cap(m[2])]; else if (m[1]) f.type = cap(m[1]);
    s = s.slice(m[0].length).trim();
  } else return null;
  while (s) {
    if ((m = new RegExp(`^with (?:the )?${LIST} traits?`).exec(s))) f.traitAny = L(m[1]);
    else if ((m = new RegExp(`^with ${LIST} in (?:its|their) names?`).exec(s))) f.nameAny = L(m[1]);
    else if ((m = new RegExp(`^with ${LIST} in (?:its|their) (?:traits?|any of (?:its|their) traits)`).exec(s))) f.traitAny = L(m[1]);
    else if ((m = /^with (\[[^\]]+\]|<[^>]+>) in (?:its|their) texts?/.exec(s))) f.textIncl = /^</.test(m[1]) ? m[1] : m[1].slice(1, -1);
    else if ((m = /^(?:with|and) a play cost of (\d+) or (?:less|lower)/.exec(s))) f.maxCost = +m[1];
    else if ((m = /^with (?:an )?inherited effects?/.exec(s))) f.hasInherited = true;
    else if ((m = /^and /.exec(s))) { /* "with [X] in its name and [Y] trait" */ }
    else return null;
    s = s.slice(m[0].length).trim();
    if (/^and \[/.test(s)) { const t = new RegExp(`^and ${LIST} traits?`).exec(s); if (!t) return null; f.traitAll = L(t[1]); s = s.slice(t[0].length).trim(); }
  }
  return f;
}
// "card with the [X] trait, or [Y] or [Z]", "Tamer card or 1 Digimon card with [X] in its name"
function cardPhraseOr(s) {
  const f = cardPhrase(s); if (f) return f;
  const parts = s.split(/,? or (?:\d+ )?(?=\[|card|digimon|tamer|option|level|red|blue|yellow|green|black|purple|white)/);
  if (parts.length < 2) return null;
  const fs = parts.map(cardPhrase); return fs.every(Boolean) ? { anyOf: fs } : null;
}
rule(/^add (?:up to )?(\d+) (.+?) among them to (?:the|your) hand$/, (m) => {
  const parts = m[2].split(/ and (?=\d+ )/); const out = [];
  const pick = (n, t) => revealPick(n, t) || ((f) => f && { type: 'revealAdd', n, f })(cardPhraseOr(t));
  out.push(pick(+m[1], parts[0]));
  for (const p of parts.slice(1)) { const r = /^(\d+) (.+)$/.exec(p); out.push(r && pick(+r[1], r[2])); }
  return out.every(Boolean) ? (out.length === 1 ? out[0] : out) : null;
});
rule(/^play (\d+) (.+?) among them without paying (?:the|its) (?:memory )?costs?$/, (m) => { const f = cardPhraseOr(m[2]); return f && { type: 'revealPlay', n: +m[1], f }; });
rule(/^(?:trash|place|return) the (?:rest|remaining cards)(?: (?:at|on|to) the bottom of (?:the|your) deck(?: in any order)?)?$/, (m) => ({ type: 'revealRest', where: /bottom/.test(m[0]) ? 'bottom' : 'trash' }));
rule(/^among them, add (\d+) (.+?) to (?:the|your) hand and place (\d+) card with (?:the )?\[([^\]]+)\] trait face down as the bottom digivolution card of (.+)$/, (m) => {
  const a = revealPick(+m[1], m[2]); const w = parseWho(m[5].replace(/^any of /, '1 of ')); return a && w ? [a, { type: 'revealUnder', n: +m[3], f: { trait: m[4].toLowerCase() }, who: w }] : null;
});
function cardDesc(s) {
  const f = {}; let m;
  if ((m = /^level (\d+)(?: or (lower|less|higher|more))? /.exec(s))) { if (/lower|less/.test(m[2] || '')) f.maxLevel = +m[1]; else if (m[2]) f.minLevel = +m[1]; else f.level = +m[1]; s = s.slice(m[0].length); }
  if ((m = /^((?:\[[^\]]+\](?:, | or )?)+) trait /.exec(s)) || (m = /^((?:\[[^\]]+\](?:, | or )?)+) (?=digimon cards?$)/.exec(s))) { f.traitAny = [...m[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1].toLowerCase()); s = s.slice(m[0].length); }
  if ((m = / with (?:the )?((?:\[[^\]]+\](?:, | or )?)+) traits?$/.exec(s))) { f.traitAny = [...m[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1].toLowerCase()); s = s.slice(0, m.index); }
  if ((m = / with ((?:\[[^\]]+\](?:, | or )?)+) in (?:its|their) names?$/.exec(s))) { f.nameAny = [...m[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1].toLowerCase()); s = s.slice(0, m.index); }
  if ((m = /^((?:\[[^\]]+\](?: or )?)+)$/.exec(s))) { f.names = [...m[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1].toLowerCase()); return f; }
  if (/^(digimon) cards?$/.test(s)) { f.type = 'Digimon'; return f; }
  if (/^tamer cards?$/.test(s)) { f.type = 'Tamer'; return f; }
  if ((m = /^(digimon|tamer) cards? with \[([^\]]+)\] in (?:its|their) names?$/.exec(s))) { f.type = m[1] === 'tamer' ? 'Tamer' : 'Digimon'; f.nameAny = [m[2].toLowerCase()]; return f; }
  if (/^cards?$/.test(s)) return f;
  return null;
}
rule(/^play (\d+) (.+?) from (?:this digimon's|its) digivolution cards without paying (?:the|its) (?:memory )?costs?$/, (m) => { const f = cardDesc(m[2]) || cardPhraseOr(m[2]); return f && { type: 'playFree', from: 'sources', n: +m[1], f }; });
rule(/^play (\d+) (.+?) from your (hand or trash|hand|trash) without paying (?:the|its) (?:memory )?costs?$/, (m) => {
  if (!cardDesc(m[2]) && !/ or \d+ /.test(m[2])) { const f = cardPhraseOr(m[2]); return f && { type: 'playFree', from: m[3], n: +m[1], f }; }
  const parts = m[2].split(/ or \d+ /);
  if (parts.length > 1) { const fs = parts.map(cardDesc); return fs.every(Boolean) && { type: 'playFree', from: m[3], n: +m[1], f: { anyOf: fs } }; }
  const f = cardDesc(m[2]); return f && { type: 'playFree', from: m[3], n: +m[1], f };
});
rule(/^play (\d+) (.+?) from your (hand or trash|hand|trash) with the play cost reduced by (\d+)$/, (m) => { const f = cardDesc(m[2]); return f && { type: 'playFree', from: m[3], n: +m[1], f, reduce: +m[4] }; });
rule(/^return (?:up to )?(\d+) (.+?) from your trash to (?:the|your) hand$/, (m) => { const f = cardDesc(m[2].replace(/^card with (?:the )?((?:\[[^\]]+\](?:, | or )?)+) traits?$/, '$1 trait card')); return f && { type: 'recover', n: +m[1], f }; });
rule(/^play (\d+) (.+?) from your (hand|trash) without paying (?:the|its) (?:memory )?cost$/, (m) => {
  const f = {}; let s = m[2];
  const col0 = /^(red|blue|yellow|green|black|purple|white) /.exec(s); if (col0) { f.color = col0[1][0].toUpperCase() + col0[1].slice(1); s = s.slice(col0[0].length); }
  const lv = /^level (\d+)(?: or (lower|less))? /.exec(s); if (lv) { if (lv[2]) f.maxLevel = +lv[1]; else f.level = +lv[1]; s = s.slice(lv[0].length); }
  const col = /^(red|blue|yellow|green|black|purple|white) /.exec(s); if (col) { f.color = col[1][0].toUpperCase() + col[1].slice(1); s = s.slice(col[0].length); }
  const cost = / with a play cost of (\d+) or less$/.exec(s); if (cost) { f.maxCost = +cost[1]; s = s.slice(0, cost.index); }
  const tr = / with \[([^\]]+)\] in (?:its|their) traits?$| with the \[([^\]]+)\] trait$/.exec(s); if (tr) { f.trait = (tr[1] || tr[2]).toLowerCase(); s = s.slice(0, tr.index); }
  const nm = /^\[([^\]]+)\]$/.exec(s); if (nm) { f.name = nm[1].toLowerCase(); s = 'digimon card'; }
  if (!/^(digimon|tamer) cards?$/.test(s)) return null;
  f.type = /tamer/.test(s) ? 'Tamer' : 'Digimon';
  return { type: 'playFree', from: m[3], n: +m[1], f };
});
rule(/^play this card without paying (?:the|its) (?:memory )?cost$/, () => ({ type: 'playSelf' }));
rule(/^play (\d+|up to \d+) \[([^\]]+)\] tokens?(?: without paying (?:the|its) (?:memory )?cost)?$/, (m) => ({ type: 'token', n: +m[1].replace(/\D/g, '') || 1, name: m[2] }));
rule(/^(?:this digimon (?:may )?digivolves?|digivolve this digimon) into (?:a |an )?\[([^\]]+)\](?: digimon card)? (?:in|from) (?:your|the) hand(,? ignoring (?:its )?digivolution (?:requirements|conditions))?(?:,? (?:and )?(without paying the cost|for a digivolution cost of (\d+)))?(,? ignoring (?:its )?digivolution (?:requirements|conditions))?$/, (m) => ({ type: 'digivolveInto', name: m[1].toLowerCase(), free: !!m[3] && m[4] == null, cost: m[4] != null ? +m[4] : null, ignore: !!(m[2] || m[5]), optional: true }));
rule(/^activate (?:1|one) of this digimon's \[(when digivolving|on play|when attacking)\] effects$/, (m) => ({ type: 'activateTiming', timing: TIMING_TAGS[m[1]] }));
rule(/^activate this card's \[main\] effects?$/, () => ({ type: 'activateMain' }));
rule(/^add this card to (?:the|your|its owner's) hand$/, () => ({ type: 'toHand' }));
rule(/^set it to (\d+)$/, (m) => ({ type: 'setMemory', n: +m[1] }));
rule(/^(?:then, )?(?:you may )?hatch(?: 1 digi-egg card)? in(?:to)? (?:an empty space in )?your breeding area$|^hatch 1 digi-egg card to an empty space in your breeding area$/, () => ({ type: 'hatch' }));
rule(/^trash your opponent's top security card$/, () => ({ type: 'trashSecurity', n: 1 }));
rule(/^your opponent trashes cards in their hand until they have (\d+) left$|^your opponent trashes cards in their hand so that (\d+) remain$/, (m) => ({ type: 'oppDiscardTo', n: +(m[1] || m[2]) }));
rule(/^for every (\d+) (?:cards )?trashed by this effect, delete 1 of (?:your opponent's|their) tamers$/, (m) => ({ type: 'deleteTamersPer', per: +m[1] }));
rule(/^your opponent can't play digimon by effects until the end of their (?:next )?turn$/, () => ({ type: 'noEffectPlay' }));
rule(/^(?:you may )?change the attack target to (.+)$/, (m) => { const w = parseWho(m[1]); return w && { type: 'redirect', who: w }; });
rule(/^(?:you may )?place 1 card (?:in|from) your hand face down as this digimon's bottom digivolution card$/, () => ({ type: 'handUnder' }));
rule(/^(?:you may )?dna digivolve 1 of your \[([^\]]+)\] in play and 1 \[([^\]]+)\] in the trash into \[([^\]]+)\] in the hand$/, (m) => ({ type: 'dnaTrash', field: m[1].toLowerCase(), trash: m[2].toLowerCase(), into: m[3].toLowerCase() }));
rule(/^1 of your \[([^\]]+)\](?: in play)? and 1 \[([^\]]+)\] in the trash may dna digivolve into \[([^\]]+)\] in the hand$/, (m) => ({ type: 'dnaTrash', field: m[1].toLowerCase(), trash: m[2].toLowerCase(), into: m[3].toLowerCase(), optional: true }));
rule(/^this effect can't play cards of the same level$/, () => ({ type: 'noop' }));
rule(/^(?:you may )?delete 1 of your digimon to delete 1 of your opponent's unsuspended digimon with a level (?:is )?less than or equal to the deleted digimon's level$/, () => [
  { type: 'costDelete', who: { side: 'mine', count: 1, upTo: false, all: false, f: { kind: 'digimon' } }, optional: true },
  { type: 'delete', who: { side: 'opp', count: 1, upTo: false, all: false, f: { kind: 'digimon', unsuspended: true, maxLevelDeleted: true } } }]);
rule(/^<draw (\d+)>,? and (.+)$/, (m) => { const r = parseEffectSentence(m[2].replace(/^[a-z]/, (c) => c.toUpperCase())); return r.ok ? [{ type: 'draw', n: +m[1] }, ...r.effects] : null; });
rule(/^(.+?) can't attack players(?: until the end of (?:their|your opponent's) (?:next )?turn| for the turn)?$/, (m) => { const w = parseWho(m[1]); return w && { type: 'noAttackPlayer', who: w, dur: /their|opponent/.test(m[0]) ? 'oppTurn' : 'turn' }; });
rule(/^delete any of your opponent's digimon with a total play cost (?:up to|of up to) (\d+)$|^delete up to (\d+) play cost's total worth of your opponent's digimon$/, (m) => ({ type: 'deleteTotal', n: +(m[1] || m[2]) }));
rule(/^for each of your \[([^\]]+)\], add (\d+) to the maximum play cost for this effect$/, (m) => ({ type: 'modMaxCost', name: m[1].toLowerCase(), n: +m[2] }));
rule(/^(?:then, )?place this card in (?:your|its owner's|the) battle area$/, () => ({ type: 'placeSelf' }));
rule(/^<blast digivolve>$/, () => ({ type: 'blast' }));
rule(/^<blitz>$/, () => ({ type: 'blitz' }));
rule(/^<save>$/, () => ({ type: 'save' }));
rule(/^suspend all other digimon and all tamers$/, () => ({ type: 'suspendAll' }));
rule(/^(?:then, )?for every (\d+) suspended digimon and\/or tamers, gain (\d+) memory$/, (m) => ({ type: 'memPerSuspended', per: +m[1], n: +m[2] }));
rule(/^(?:then, )?trash the top card of your opponent's security stack for every (\d+) suspended digimon and(?:\/or)? tamers$/, (m) => ({ type: 'secPerSuspended', per: +m[1] }));
// Parts with no game effect for a simulator.
rule(/^(?:then, )?shuffle your deck$/, () => ({ type: 'noop' }));

export function parseEffectSentence(sentence) {
  let s = sentence.replace(/\.$/, '').trim();
  const fixed = fixFor(sentence); if (fixed != null) { if (!fixed.trim()) return { effects: [{ type: 'noop' }], ok: true }; const r = parseEffectText(fixed, 1); return { effects: r.effects, ok: !r.unhandled.length }; }
  const low0 = s.toLowerCase();
  let opt = false; let cond = null; let low = low0;
  { // "If you don't have an [Arata Sanada] card in play, you may play one from your hand without paying its memory cost."
    const mm = /^if you don't have an? \[([^\]]+)\](?: cards?)? in play, you may play one from your hand without paying (?:its|the) (?:memory )?cost$/.exec(low);
    if (mm) return { effects: [{ type: 'playFree', from: 'hand', n: 1, f: { name: mm[1], type: null }, cond: { k: 'haveName', name: mm[1], not: true }, optional: true }], ok: true };
  }
  { // "You may suspend this Tamer to play 1 [Diaboromon] Token …"
    const mm = /^(?:you may )?suspend this (?:tamer|digimon) to (.+)$/.exec(low);
    if (mm) { const r = parseEffectSentence(mm[1].replace(/^[a-z]/, (c) => c.toUpperCase())); if (!r.ok) return r; r.effects[0].cond = { ...(r.effects[0].cond || {}), costSuspendSelf: true }; r.effects[0].optional = true; return r; }
  }
  low = low.replace(/^then,? /, '');
  low = low.replace(/^if you do, /, ''); // follows an optional cost: the ability already stops when it isn't paid
  let m;
  if ((m = /^if (?:it'?s|it is) an? (.+?), add it to (?:the|your) hand$/.exec(low))) { const r = revealPick(1, m[1]); if (r) return { effects: [{ ...r, auto: true }], ok: true }; }
  { const dd = new RegExp(`^${DUR}, (.+?) (gains?|gets?|can't) (.+)$`).exec(low); if (dd && !/"/.test(low)) { const r = parseEffectSentence(`${dd[2]} ${dd[3]} ${dd[4]} ${dd[1]}`); if (r.ok) return r; } }
  if ((m = /^if (.+?), (.+)$/.exec(low))) { const c = parseCond(m[1]); if (!c) return { effects: [], ok: false }; cond = c; low = m[2]; }
  if ((m = /^by suspending this (tamer|digimon), (.+)$/.exec(low))) { low = m[2]; cond = { ...(cond || {}), costSuspendSelf: true }; opt = true; }
  if ((m = /^if you do, (.+)$/.exec(low))) low = m[1];
  {
    const mm = /^(.+?), then,? (.+)$/.exec(low);
    if (mm && !/^by /.test(low)) { const a = parseEffectSentence(mm[1]); const b = parseEffectSentence(mm[2]); if (a.ok && b.ok) { if (cond) a.effects[0].cond = cond; if (opt) a.effects[0].optional = true; return { effects: [...a.effects, ...b.effects], ok: true }; } }
  }
  if (/^(?:you may )?suspend this (?:tamer|digimon)$/.test(low)) return { effects: [{ type: 'noop', cond: { ...(cond || {}), costSuspendSelf: true }, optional: true }], ok: true };
  if ((m = /^by trashing up to (\d+) cards? (?:in|from) your hand, gain (\d+) memory for each(?: card)? trashed$/.exec(low))) {
    const head = { type: 'discard', n: +m[1], upTo: true }; if (cond) head.cond = cond;
    return { effects: [head, { type: 'memPerTrashed', n: +m[2] }], ok: true };
  }
  if ((m = /^by trashing (\d+) (.+?) (?:in|from) your hand, (.+)$/.exec(low))) {
    let d = m[2]; const f = {}; let mm;
    if ((mm = /^level (\d+) or higher /.exec(d))) { f.minLevel = +mm[1]; d = d.slice(mm[0].length); }
    if ((mm = /^((?:\[[^\]]+\](?:, | or )?)+) trait /.exec(d))) { f.traitAny = [...mm[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1]); d = d.slice(mm[0].length); }
    if ((mm = / with (?:the )?((?:\[[^\]]+\](?:, | or )?)+) traits?$/.exec(d))) { f.traitAny = [...mm[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1]); d = d.slice(0, mm.index); }
    if (/^digimon cards?$/.test(d)) f.type = 'Digimon'; else if (!/^cards?$/.test(d)) return { effects: [], ok: false };
    const rest = parseEffectSentence(m[3].replace(/^[a-z<]/, (ch) => ch.toUpperCase()));
    if (!rest.ok) return { effects: [], ok: false };
    for (const e of rest.effects) delete e.optional;
    const head = { type: 'costDiscard', n: +m[1], f, optional: true }; if (cond) head.cond = cond;
    return { effects: [head, ...rest.effects], ok: true };
  }
  if ((m = /^by returning ((?:\d+ \[[^\]]+\](?:,? and )?)+) from your trash to the bottom of the deck, (.+)$/.exec(low))) {
    const names = [...m[1].matchAll(/(\d+) \[([^\]]+)\]/g)].map((x) => ({ n: +x[1], name: x[2] }));
    const rest = parseEffectSentence(m[2]); if (!rest.ok) return { effects: [], ok: false }; for (const e of rest.effects) delete e.optional;
    return { effects: [{ type: 'costReturnTrash', names, optional: true }, ...rest.effects], ok: true };
  }
  if ((m = /^by returning (\d+) ((?:\[[^\]]+\](?:, | or )?)+) cards from your trash to the bottom of the deck, (.+)$/.exec(low))) {
    const traits = [...m[2].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1]);
    const rest = parseEffectSentence(m[3]); if (!rest.ok) return { effects: [], ok: false }; for (const e of rest.effects) delete e.optional;
    if (rest.effects[0]?.type === 'playFree' && rest.effects[0].n > 1) rest.effects[0].distinctLevels = true;
    return { effects: [{ type: 'costReturnTrash', traitAny: traits, n: +m[1], optional: true }, ...rest.effects], ok: true };
  }
  if (/^by returning 1 of each digimon card with different levels from your opponent's trash to the top of the deck, gain 1 memory for each (?:card returned|returned card)$/.test(low)) {
    const e = { type: 'returnOppLevels', optional: true }; if (cond) e.cond = cond; return { effects: [e], ok: true };
  }
  if ((m = /^by returning 1 digimon card from your opponent's trash to the top of the deck, (.+)$/.exec(low))) {
    const rest = parseEffectSentence(m[1]); if (!rest.ok) return { effects: [], ok: false }; for (const e of rest.effects) delete e.optional;
    const head = { type: 'costOppTrashTop', optional: true }; if (cond) head.cond = cond; return { effects: [head, ...rest.effects], ok: true };
  }
  // "By deleting 1 of your Digimon with [X] in its name, <effect>": the deletion is the price of the effect.
  if ((m = /^by deleting (.+?), (.+)$/.exec(low))) {
    const w = parseWho(m[1]); if (!w) return { effects: [], ok: false };
    const rest = parseEffectSentence(m[2].replace(/^[a-z]/, (ch) => ch.toUpperCase()));
    if (!rest.ok) return { effects: [], ok: false };
    const head = { type: 'costDelete', who: w, optional: true }; if (cond) head.cond = cond;
    for (const e of rest.effects) delete e.optional; // the single choice is whether to pay the price
    return { effects: [head, ...rest.effects], ok: true };
  }
  if (/^you may /.test(low)) { opt = true; low = low.replace(/^you may /, ''); }
  for (const [re, fn] of R) {
    const mm = re.exec(low); if (!mm) continue;
    const e = fn(mm); if (!e) continue;
    const effs = Array.isArray(e) ? e : [e];
    if (cond) effs[0].cond = cond; if (opt) effs[0].optional = true;
    return { effects: effs, ok: true };
  }
  return { effects: [], ok: false };
}
export function parseEffectText(text, depth = 0) {
  const effects = []; const unhandled = [];
  for (const s of splitSentences(normText(text))) {
    const r = depth > 2 ? { ok: false, effects: [] } : parseEffectSentence(s);
    if (r.ok) {
      for (const e of r.effects) {
        if (e.type === 'modMaxCost') { const prev = [...effects].reverse().find((x) => x.who); if (prev) { prev.who.f.maxCostPer = { name: e.name, n: e.n }; continue; } unhandled.push(s); continue; }
        effects.push(e);
      }
    } else unhandled.push(s);
  }
  return { effects, unhandled };
}

// ---------- continuous effects inside [Your Turn] / [All Turns] / [Opponent's Turn] ----------
function parseStatic(body) {
  let low = body.toLowerCase().replace(/\.$/, '').trim(); let cond = null; let m;
  if ((m = /^(?:while|if|when) (.+?), (.+)$/.exec(low))) { cond = parseCond(m[1]); if (!cond) return null; low = m[2]; }
  if ((m = /^all of your opponent's security digimon get ([+-]\d+) dp$/.exec(low))) return { kind: 'secDp', dp: +m[1], kw: {}, cond };
  if ((m = /^this digimon with (?:the )?\[([^\]]+)\] trait (gets [+-]\d+ dp|gains <[^>]+>)$/.exec(low))) { cond = { k: 'selfTrait', trait: m[1] }; low = 'this digimon ' + m[2]; }
  if ((m = /^this digimon with \[([^\]]+)\] in its name (gets [+-]\d+ dp|gains <[^>]+>)$/.exec(low))) { cond = { k: 'selfName', name: m[1] }; low = 'this digimon ' + m[2]; }
  if ((m = /^(?:this digimon|it) gets ([+-]\d+) dp(?: and gains <([^>]+)>)?$/.exec(low))) { const k = m[2] ? kwKey(m[2]) : {}; if (!k) return null; return { kind: 'self', dp: +m[1], kw: k, cond }; }
  if ((m = /^(?:this digimon|it) gains <([^>]+)>(?: and <([^>]+)>)?$/.exec(low))) { const k = { ...kwKey(m[1]), ...(m[2] ? kwKey(m[2]) : {}) }; if (!kwKey(m[1])) return null; return { kind: 'self', dp: 0, kw: k, cond }; }
  if ((m = /^(all of your (?:other )?digimon|all of your opponent's digimon|your opponent's digimon) gets? ([+-]\d+) dp$/.exec(low))) return { kind: 'group', side: /opponent/.test(m[1]) ? 'opp' : 'mine', other: /other/.test(m[1]), dp: +m[2], kw: {}, cond };
  if ((m = /^all of your (other )?digimon with the same name as this digimon gains? <([^>]+)>(?:,? and <([^>]+)>)?$/.exec(low))) { const k = { ...kwKey(m[2]), ...(m[3] ? kwKey(m[3]) : {}) }; if (!kwKey(m[2])) return null; return { kind: 'group', side: 'mine', other: !!m[1], sameName: true, dp: 0, kw: k, cond }; }
  if (/^(?:all other digimon and tamers|other than this digimon, all digimon and tamers) (?:don't|do not|can't) unsuspend$/.test(low)) return { kind: 'noUnsuspend', dp: 0, kw: {}, cond };
  if (/^this digimon with no digivolution cards can't (?:be suspended|suspend),? and isn't affected by your opponent's effects$/.test(low)) return { kind: 'self', dp: 0, kw: { unaffected: true, noSuspend: true }, cond: { k: 'noSources' } };
  if (/^this digimon can (?:also )?attack your opponent's unsuspended digimon$/.test(low)) return { kind: 'self', dp: 0, kw: { attackUnsuspended: true }, cond };
  if ((m = /^the \[when digivolving\] effects (?:on|of) level (\d+) digimon don't activate$/.exec(low))) return { kind: 'noWD', level: +m[1], dp: 0, kw: {}, cond };
  // "All of your other Digimon with [X] in its name gain <Jamming> and <Blocker>." (also "get +1000 DP and gain <…>")
  if ((m = /^all of your (other )?digimon(?: with \[([^\]]+)\] in (?:its|their) names?| with (?:the )?\[([^\]]+)\] trait)? (?:gets? ([+-]\d+) dp and )?gains? <([^>]+)>(?:,? and <([^>]+)>)?$/.exec(low))) {
    const k = { ...kwKey(m[5]), ...(m[6] ? kwKey(m[6]) : {}) }; if (!kwKey(m[5]) || (m[6] && !kwKey(m[6]))) return null;
    return { kind: 'group', side: 'mine', other: !!m[1], f: { ...(m[2] ? { nameIncl: m[2] } : {}), ...(m[3] ? { trait: m[3] } : {}) }, dp: m[4] ? +m[4] : 0, kw: k, cond };
  }
  return null;
}
const EVENT_RE = [
  [/^when this digimon attacks, (.+)$/, 'attack', { self: true }],
  [/^when this digimon's attack target is switched, (.+)$/, 'switched', { myAttack: true }],
  [/^when (?:an effect plays one of your digimon|you play a digimon by an effect|one of your digimon is played by an effect), (.+)$/, 'played', { mine: true, byEffect: true }],
  [/^when an effect plays (?:an|one of your) opponent's digimon, (.+)$/, 'played', { opp: true, byEffect: true }],
  [/^when you play a digimon with \[([^\]]+)\] in (?:its|their) names?, (.+)$/, 'played', { mine: true, nameIncl: 1 }],
  [/^when your opponent's security stack is removed from, (.+)$|^when a card is removed from your opponent's security stack, (.+)$/, 'secRemoved', { opp: true }],
  [/^when your security stack is removed from, (.+)$|^when a card is removed from your security stack, (.+)$/, 'secRemoved', { mine: true }],
  [/^when an opponent's digimon becomes suspended, (.+)$|^when one of your opponent's digimon becomes suspended, (.+)$/, 'suspended', { opp: true }],
  [/^when this digimon deletes (?:an|your|one of your) opponent's digimon in battle(?: and survives(?: the battle)?)?, (.+)$/, 'battleWin', { self: true }],
  [/^when this digimon attacks (?:a|your opponent as a|the) player, (.+)$/, 'attack', { self: true, atPlayer: true }],
  [/^when this digimon attacks (?:a|an|your opponent's) digimon, (.+)$/, 'attack', { self: true, atDigimon: true }],
  [/^when (?:an effect of yours|one of your effects|your effects?) trash(?:es)? (?:a card|cards) (?:in|from) your hand, (.+)$|^when (?:a card is|cards are) trashed from your hand by (?:your|one of your) effects?, (.+)$|^when you trash (?:a card|cards) (?:in|from) your hand (?:using|with|by) (?:one of )?your effects?, (.+)$/, 'handTrash', { mine: true }],
  [/^when (?:a|either|any) player's security stack is removed from, (.+)$|^when (?:a card is|cards are) removed from (?:a|either player's|any player's) security stack, (.+)$|^when (?:either|any) player's security stack (?:is reduced|decreases), (.+)$/, 'secRemoved', {}],
  [/^when this digimon becomes suspended, (.+)$/, 'suspended', { self: true }],
  [/^when this digimon is deleted, (.+)$/, 'deleted', { self: true }],
  [/^when this digimon blocks, (.+)$/, 'block', { self: true }],
  [/^when one of your digimon digivolves, (.+)$/, 'digivolve', { mine: true }],
  [/^when one of your digimon attacks, (.+)$/, 'attack', { mine: true }],
  [/^when an opponent's digimon attacks, (.+)$/, 'attack', { opp: true }],
  [/^when one of your digimon is played, (.+)$/, 'played', { mine: true }],
  [/^when an opponent's digimon is played, (.+)$/, 'played', { opp: true }],
  [/^when an opponent's digimon is played or digivolves, (.+)$/, ['played', 'digivolve'], { opp: true }],
  [/^when you play another digimon with the same name as this digimon, (.+)$/, 'played', { mine: true, other: true, sameName: true }],
  [/^when (?:you play another digimon|another of your digimon) with \[([^\]]+)\] in (?:its|their) names?(?: is played)?, (.+)$/, 'played', { mine: true, other: true, nameIncl: 1 }],
  [/^when an effect plays another digimon, (.+)$/, 'played', { other: true, byEffect: true }],
  [/^when another digimon is played by an effect, (.+)$/, 'played', { other: true, byEffect: true }],
  [/^when one of your digimon digivolves into \[([^\]]+)\], (.+)$/, 'digivolve', { mine: true, nameIncl: 1 }],
  [/^when you digivolve your digimon into \[([^\]]+)\], (.+)$/, 'digivolve', { mine: true, nameIncl: 1 }],
  [/^when an attack target is switched, (.+)$/, 'switched', {}],
  [/^when (?:any of|one of) your opponent's digimon attacks?, (.+)$/, 'attack', { opp: true }],
  [/^when one of your level (\d+) or higher digimon with digivolution cards is deleted, (.+)$/, 'deleted', { mine: true, minLevel: 1, hasSources: true }],
  [/^when (?:any|one) of your ((?:\[[^\]]+\](?: or )?)+) trait digimon (?:is|are) deleted, (.+)$/, 'deleted', { mine: true, traitList: 1 }],
  [/^when other digimon or tamers are deleted, (.+)$/, 'deleted', { other: true }],
  [/^when one of your digimon moves from (?:the )?breeding area to the battle area, (.+)$/, 'moved', { mine: true }],
  [/^when this digimon would leave the battle area, (.+)$/, 'leave', { self: true }],
  [/^when (?:one|any) of your other digimon with \[([^\]]+)\] in (?:its|their) names? (?:is|are) played, (.+)$/, 'played', { mine: true, other: true, nameIncl: 1 }],
  [/^when (?:one|any) of your other digimon with (?:the )?\[([^\]]+)\] trait (?:is|are) played, (.+)$/, 'played', { mine: true, other: true, trait: 1 }],
  [/^when (?:one|any) of your other digimon (?:is|are) played, (.+)$/, 'played', { mine: true, other: true }],
  [/^when an opponent's digimon is deleted, (.+)$/, 'deleted', { opp: true }],
  [/^when one of your digimon is deleted, (.+)$/, 'deleted', { mine: true }],
  [/^when you use an option card, (.+)$/, 'option', { mine: true }],
];

// "a Digimon card with the [A] or [B] trait", "a card with [X] in its name", "[X]", "a [X] trait Digimon card" → card filter
function evoTargetDesc(d) {
  const L = (x) => [...x.matchAll(/\[([^\]]+)\]/g)].map((y) => y[1].toLowerCase());
  const one = (x) => {
    let m; x = x.trim().replace(/^(?:a|an) /, '');
    if ((m = /^((?:\[[^\]]+\](?:, | or )?)+)$/.exec(x))) return { names: L(m[1]) };
    if ((m = /^((?:\[[^\]]+\](?:, | or )?)+) trait (?:digimon )?card$/.exec(x))) return { traitAny: L(m[1]) };
    if ((m = /^(?:digimon )?(?:card|digimon) with (?:the )?((?:\[[^\]]+\](?:, | or )?)+) trait(?: trait)?$/.exec(x))) return { traitAny: L(m[1]) };
    if ((m = /^(?:digimon )?(?:card|digimon) with ((?:\[[^\]]+\](?:, | or )?)+) in its name$/.exec(x))) return { nameAny: L(m[1]) };
    if ((m = /^(?:digimon )?(?:card|digimon) with (\[[^\]]+\]) in its name or (?:the )?(\[[^\]]+\]) trait$/.exec(x))) return { anyOf: [{ nameAny: L(m[1]) }, { traitAny: L(m[2]) }] };
    return null;
  };
  const parts = d.split(/ or (?=a |an )/); const fs = parts.map(one);
  return fs.every(Boolean) ? (fs.length === 1 ? fs[0] : { anyOf: fs }) : null;
}
// One ability: its timings, whether it's once per turn, and either effects (triggered/activated/security) or a static.
function parseAbility(tags, body) {
  const timings = tags.map((t) => TIMING_TAGS[t.toLowerCase()]).filter(Boolean);
  const ab = { timings: timings.filter((t) => !['once', 'twice'].includes(t)), once: timings.includes('once'), twice: timings.includes('twice'), text: body.trim(), effects: [], unhandled: [] };
  const continuous = ab.timings.length && ab.timings.every((t) => ['yourTurn', 'oppTurn', 'allTurns'].includes(t));
  if (continuous) {
    // Text that isn't understood here is reported as the whole ability ("[Your Turn] When …"), so a fix can replace all of it.
    const whole = `${tags.map((t) => `[${t}]`).join('')} ${normText(body)}`.trim();
    const orig = normText(body).replace(/\s*\n\s*/g, ' ').replace(/\.$/, '');
    const er = /^when this digimon would digivolve into (.+?)(?: (?:in|from) your hand)?, reduce the (?:memory cost of the digivolution|digivolution cost|cost of the digivolution) by (\d+)$/i.exec(orig);
    if (er) { const f = evoTargetDesc(er[1].toLowerCase()); if (f) { ab.evoReduce = { f, n: +er[2] }; return ab; } }
    const lv = /^when this digimon(?: with \[([^\]]+)\] in its text)? would leave the battle area(?: by an opponent's effect| other than (?:by )?your effects)?, by deleting (.+?), (?:it|this digimon) (?:doesn't|does not) leave$/i.exec(orig);
    if (lv) { const w = parseWho(lv[2]); if (w) { ab.saveLeave = { textIncl: lv[1]?.toLowerCase() || null, who: w }; return ab; } }
    for (const [re, ev, who] of EVENT_RE) {
      const m = new RegExp(re.source, 'i').exec(orig); if (!m) continue;
      ab.event = Array.isArray(ev) ? ev[0] : ev; if (Array.isArray(ev)) ab.events = ev; ab.eventWho = { ...who };
      if (who.nameIncl) ab.eventWho.nameIncl = m[1].toLowerCase(); if (who.trait) ab.eventWho.trait = m[1].toLowerCase();
      if (who.minLevel) ab.eventWho.minLevel = +m[1]; if (who.traitList) ab.eventWho.traitAny = [...m[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1].toLowerCase());
      const body = [...m].slice(1).reverse().find((x) => x != null);
      const r = parseEffectText(body.replace(/^[a-z]/, (c) => c.toUpperCase()));
      ab.effects = r.effects; ab.unhandled = r.unhandled.length ? [whole] : []; return ab;
    }
    const statics = []; let bad = false;
    for (const s of splitSentences(normText(body))) { const st = parseStatic(s); if (st) statics.push(st); else bad = true; }
    ab.statics = statics; ab.unhandled = bad ? [whole] : []; return ab;
  }
  const dl = /^\s*<delay>\s*(.*)$/is.exec(normText(body));
  if (dl) { ab.delay = true; body = dl[1].replace(/[•・]/g, ' ').trim(); }
  const r = parseEffectText(body); ab.effects = r.effects; ab.unhandled = r.unhandled;
  return ab;
}

// Whole text block → keywords, abilities and plain text that wasn't understood.
export function parseText(text, depth = 0) {
  const out = { kw: {}, abilities: [], unhandled: [] };
  const t = normText(text); if (!t) return out;
  const fixedAll = fixFor(t); const src = fixedAll != null ? normText(fixedAll) : t;
  const parts = []; let last = 0; let m; const re = new RegExp(TAG_RE.source, 'gi');
  let tags = null; let tagEnd = 0;
  while ((m = re.exec(src))) {
    // A tag only starts an ability at the start of the text or a sentence ("activate this card's [Main] effect" is not one).
    const before = src.slice(0, m.index).trimEnd();
    const adjacent = tags && !src.slice(tagEnd, m.index).trim(); // "[All Turns] [Once Per Turn]": tags next to each other
    if (before && !/[.\n\]>)]$/.test(before) && !adjacent) continue;
    const between = src.slice(last, m.index);
    if (adjacent) { tags.push(m[1]); tagEnd = re.lastIndex; last = re.lastIndex; continue; }
    if (tags) parts.push({ tags, body: between }); else if (between.trim()) parts.push({ tags: null, body: between });
    tags = [m[1]]; tagEnd = re.lastIndex; last = re.lastIndex;
  }
  const rest = src.slice(last);
  if (tags) parts.push({ tags, body: rest }); else if (rest.trim()) parts.push({ tags: null, body: rest });
  for (const p of parts) {
    if (p.tags && /\n/.test(p.body)) {
      const lines = p.body.split('\n'); const keep = [lines[0]];
      for (const ln of lines.slice(1)) { const ks = /^\s*(?:<[^>]+>\s*)+\.?\s*$/.test(ln) ? [...ln.matchAll(/<([^>]+)>/g)].map((x) => kwKey(x[1])) : null; if (ks && ks.every(Boolean)) ks.forEach((k) => Object.assign(out.kw, k)); else keep.push(ln); }
      p.body = keep.join('\n');
    }
    if (!p.tags) {
      for (const s of splitSentences(p.body)) {
        const all = /^(?:<[^>]+>\s*)+\.?$/.test(s) ? [...s.matchAll(/<([^>]+)>/g)].map((x) => x[1]) : null;
        if (all && all.length > 1 && all.every((x) => kwKey(x) || /^digisorption/i.test(x))) { for (const x of all) Object.assign(out.kw, kwKey(x) || { digisorption: +(/-(\d+)/.exec(x)?.[1] || 1) }); continue; }
        const of = /^(?:ace\s+)?overflow\s*[<"']?\s*-(\d+)\s*[>"']?\.?$/i.exec(s); if (of) { out.kw.overflow = +of[1]; continue; }
        if (/^ace\.?$/i.test(s)) continue;
        const k = /^<([^>]+)>\.?$/.exec(s); const kk = k && kwKey(k[1]);
        if (kk) Object.assign(out.kw, kk);
        else if (k && /^digisorption/i.test(k[1])) out.kw.digisorption = +(/-(\d+)/.exec(k[1])?.[1] || 1);
        else if (fixFor(s) === '') continue;
        else out.unhandled.push(s);
      }
      continue;
    }
    const whole = `${p.tags.map((t) => `[${t}]`).join('')} ${normText(p.body)}`.trim();
    const fx = fixFor(whole);
    if (fx != null) { if (fx.trim() && depth < 2) { const r = parseText(fx, depth + 1); Object.assign(out.kw, r.kw); out.abilities.push(...r.abilities); out.unhandled.push(...r.unhandled); } continue; }
    const ab = parseAbility(p.tags, p.body);
    out.abilities.push(ab);
  }
  return out;
}

// ---------- card definitions ----------
// raw: { id, name, type, level, playCost, dp, colors, evo:[{color, level, cost}], traits, main, inherited, security, image }
// Real card data can carry no-break spaces, full-width brackets and section headings
// ("Inherited Effect …", "Security Effect …") inside one text field: tidy that up first.
const tidy = (t) => String(t || '').replace(/[\u00a0\u2000-\u200b\u202f\u3000]/g, ' ').replace(/[＜〈]/g, '<').replace(/[＞〉]/g, '>').replace(/\r/g, '');
const HEAD = /(?:^|\n)\s*(Inherited Effect|Digivolve Effect|Evolution Source Effect|Source Effect|Security Effect)\s*:?\s*(?=[\[<])/gi;
const MAIN_LINE = /^\s*(?:\[?\[(?:Digivolve|DNA Digivolve|DigiXros|Assembly|Link)\b|(?:DigiXros|Link|Assembly) Requirements)/i;
function splitHeadings(raw) {
  const out = { main: [], inherited: [], security: [] };
  for (const [field, text] of [['main', raw.main], ['inherited', raw.inherited], ['security', raw.security]]) {
    let where = field; let last = 0; const t = tidy(text);
    for (const m of t.matchAll(HEAD)) {
      out[where].push(t.slice(last, m.index));
      where = /security/i.test(m[1]) ? 'security' : 'inherited'; last = m.index + m[0].length;
    }
    out[where].push(t.slice(last));
  }
  for (const k of ['inherited', 'security']) {
    const lines = out[k].join('\n').split('\n'); out[k] = [];
    for (const ln of lines) (MAIN_LINE.test(ln) ? out.main : out[k]).push(ln);
  }
  const j = (a) => a.map((x) => x.trim()).filter(Boolean).join('\n');
  return { ...raw, main: j(out.main), inherited: j(out.inherited), security: j(out.security) };
}
// "[Digivolve] …" / "[DNA Digivolve] …" requirement text → list of alternatives (a filter each), or null if not understood.
const EVO_COL = '(?:red|blue|yellow|green|black|purple|white)';
const capW = (x) => x[0].toUpperCase() + x.slice(1).toLowerCase();
const bracketList = (x) => [...x.matchAll(/\[([^\]]+)\]/g)].map((y) => y[1].toLowerCase());
function evoAlt(s, base) {
  const f = { ...base }; let m;
  s = s.trim();
  if ((m = /^play cost (\d+) or (higher|more|lower|less)\s+/i.exec(s))) { if (/higher|more/i.test(m[2])) f.minCost = +m[1]; else f.maxCost = +m[1]; s = s.slice(m[0].length); }
  if ((m = new RegExp(`^(${EVO_COL}(?:\\s*(?:/|,|,? or)\\s*${EVO_COL})*)\\s+(?=lv|\\[)`, 'i').exec(s))) { f.colors = m[1].split(/\s*(?:\/|,? or|,)\s*/i).map(capW); s = s.slice(m[0].length); }
  if ((m = /^lv\.\s?(\d+)( or higher)?\s*/i.exec(s))) { if (m[2]) f.minLevel = +m[1]; else f.level = +m[1]; s = s.slice(m[0].length); }
  if ((m = /^(\d+)[- ]colou?r\s*/i.exec(s))) { f.colorCount = +m[1]; s = s.slice(m[0].length); }
  if ((m = /^(\[[^\]]+\](?:\s*or\s*\[[^\]]+\])*) in (?:its )?name$/i.exec(s))) { const ns = bracketList(m[1]); if (ns.length > 1) f.nameAny = ns; else f.nameIncl = ns[0]; return f; }
  if ((m = /^\[([^\]]+)\]$/.exec(s))) { f.name = m[1]; return f; }
  while (s) {
    if ((m = /^(?:w\/|and)\s*((?:\[[^\]]+\]\s*\/?\s*)+) traits?\s*/i.exec(s))) { const ts = bracketList(m[1]); if (ts.length > 1) f.traitAny = ts; else f.trait = ts[0]; }
    else if ((m = /^w\/o\s*\[([^\]]+)\] traits?\s*/i.exec(s))) f.notTrait = m[1].toLowerCase();
    else if ((m = /^(?:w\/|and)\s*((?:\[[^\]]+\]\s*\/?\s*)+) in (?:its )?names?\s*/i.exec(s))) { const ns = bracketList(m[1]); if (ns.length > 1) f.nameAny = ns; else f.nameIncl = ns[0]; }
    else if ((m = /^w\/\s*(<[^>]+>|\[[^\]]+\]) in (?:its )?text\s*/i.exec(s))) f.textIncl = /^</.test(m[1]) ? m[1].toLowerCase() : m[1].slice(1, -1).toLowerCase();
    else if ((m = /^and play cost (\d+) or (less|lower)\s*/i.exec(s))) f.maxCost = +m[1];
    else if ((m = new RegExp(`^w\\/\\s*(${EVO_COL})\\s*`, 'i').exec(s))) f.colors = [capW(m[1])];
    else return null;
    s = s.slice(m[0].length);
  }
  return Object.keys(f).length ? f : null;
}
export function parseEvoSpec(spec) {
  spec = String(spec).replace(/[＜〈]/g, '<').replace(/[＞〉]/g, '>').trim();
  if (/^while\b|\bunder\b/i.test(spec)) return null; // conditional, or onto a Tamer with cards under it
  { const m = /^\[([^\]]+)\] w\/\s*\[([^\]]+)\] (?:digivolution card|in (?:its )?digivolution cards)$/i.exec(spec); if (m) return [{ name: m[1], srcName: m[2].toLowerCase() }]; }
  if (/digivolution cards?\b/i.test(spec)) return null;
  const whole = /^(\[[^\]]+\](?:\s*or\s*\[[^\]]+\])+) in (?:its )?name$/i.exec(spec);
  if (whole) return [{ nameAny: bracketList(whole[1]) }];
  const out = []; let base = {};
  for (let alt of spec.split(/\s+or\s+(?=w\/|lv\.|\[|\d+[- ]colou?r|play cost)/i)) {
    let m;
    while ((m = /^\[([^\]]+)\]\s*\/\s*(?=\[|lv\.)/i.exec(alt))) { out.push({ name: m[1] }); alt = alt.slice(m[0].length); }
    // "… in name or w/[Y] trait": the second half keeps the first half's level and colours
    const f = evoAlt(alt, /^w\//i.test(alt) ? base : {}); if (!f) return null;
    base = Object.fromEntries(Object.entries(f).filter(([k]) => ['level', 'minLevel', 'colors', 'colorCount'].includes(k)));
    out.push(f);
  }
  return out.length ? out : null;
}
export function makeDef(raw) {
  // Dev → Cards → Edit text: the owner's own text for this card, used instead of the fetched text (this device only).
  const ov = raw?.id ? cardOverride(raw.id) : null;
  if (ov) raw = { ...raw, main: ov.main ?? raw.main, inherited: ov.inherited ?? raw.inherited, security: ov.security ?? raw.security, edited: true };
  raw = splitHeadings(raw);
  rememberTokens([raw.main, raw.inherited, raw.security].filter(Boolean).join('\n'));
  const def = {
    id: raw.id, name: raw.name, type: raw.type || 'Digimon', level: raw.level ?? null, playCost: raw.playCost ?? null, dp: raw.dp ?? null,
    colors: raw.colors?.length ? raw.colors : ['Colorless'], evo: raw.evo || [], traits: (raw.traits || []).map((x) => x.toLowerCase()), image: raw.image || '',
    main: raw.main || '', inheritedText: raw.inherited || '', securityText: raw.security || '', demo: !!raw.demo, edited: !!raw.edited,
  };
  // Special digivolution conditions: "[Digivolve] [Keramon]: Cost 0", "[Digivolve] [Infermon]/Lv.5 w/[CS] trait: Cost 3".
  const ALT = /\[?\[Digivolve\]\s*(?:((?:\[[^\]]+\]\s*\/?\s*)+?)(?:\/?\s*Lv\.?\s?(\d+))?|Lv\.?\s?(\d+))(?:\s*w\/\s*\[([^\]]+)\] trait)?\s*:\s*Cost\s*(\d+)\]?/gi;
  let mainText = def.main;
  for (const m of def.main.matchAll(ALT)) {
    const names = m[1] ? [...m[1].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1]) : [null];
    for (const name of names) def.evo = [...def.evo, { name, level: m[2] || m[3] ? +(m[2] || m[3]) : null, trait: m[4]?.toLowerCase() || null, cost: +m[5], special: true }];
    mainText = mainText.replace(m[0], ' ');
  }
  for (const m of mainText.matchAll(/\[?\[Digivolve\]\s*Lv\.?\s?(\d+)\s*w\/\s*(<[^>]+>|\[[^\]]+\])\s*in (?:its )?(text|name)\s*:\s*Cost\s*(\d+)\]?/gi)) {
    const inner = m[2].replace(/^\[|\]$/g, '').toLowerCase();
    def.evo = [...def.evo, { name: null, level: +m[1], ...(m[3].toLowerCase() === 'name' ? { nameIncl: inner } : { textIncl: m[2].toLowerCase() }), cost: +m[4], special: true }];
    mainText = mainText.replace(m[0], ' ');
  }
  // Every other "[Digivolve] <who>: Cost N" line ("Lv.4 w/[A]/[B] trait", "Lv.5 w/[X] in name or w/[Y] trait",
  // "Purple [Cherubimon]", "Lv.4 2-color w/Green" …): one special entry per alternative, or left for the player.
  for (const m of mainText.matchAll(/\[?\[Digivolve\]\s*([^\n:]+?)\s*:\s*Cost\s*(\d+)\]?/gi)) {
    const alts = parseEvoSpec(m[1]); if (!alts) continue;
    for (const f of alts) def.evo = [...def.evo, { name: f.name || null, level: f.level ?? null, ...Object.fromEntries(Object.entries(f).filter(([k]) => !['name', 'level'].includes(k))), cost: +m[2], special: true }];
    mainText = mainText.replace(m[0], ' ');
  }
  let fragment = 0; let overclock = null;
  { let m;
    // "[DNA Digivolve] [A] + [B]: Cost 0", "Red Lv.4 + Blue/Yellow Lv.4 : Cost 0", "Lv.6 w/[Greymon] in name + …". A card can
    // have more than one: def.dnas lists them all, def.dna is the first.
    const dnas = [];
    for (const m of mainText.matchAll(/\[?\[DNA Digivolve\]\s*([^\n+]+?)\s*\+\s*([^\n+:]+?)\s*:\s*Cost\s*(\d+)(?:\s*Stack the 2 specified Digimon and digivolve unsuspended\.?)?\]?/gi)) {
      const na = /^\[([^\]]+)\]$/.exec(m[1].trim()); const nb = /^\[([^\]]+)\]$/.exec(m[2].trim());
      if (na && nb) { dnas.push({ a: na[1], b: nb[1], cost: +m[3] }); mainText = mainText.replace(m[0], ' '); continue; }
      const fa = parseEvoSpec(m[1]); const fb = parseEvoSpec(m[2]);
      if (fa?.length === 1 && fb?.length === 1) { dnas.push({ a: m[1].trim(), b: m[2].trim(), fa: fa[0], fb: fb[0], cost: +m[3] }); mainText = mainText.replace(m[0], ' '); }
    }
    if (dnas.length) { def.dna = dnas[0]; if (dnas.length > 1) def.dnas = dnas; }
    if ((m = /\[?\[Assembly\s*-(\d+)\]\s*(\d+)\s*((?:\[[^\]]+\]\/?)+) trait Digimon cards w\/different levels\]?[^\n]*/i.exec(mainText))) { def.assembly = { n: +m[1], count: +m[2], traitAny: [...m[3].matchAll(/\[([^\]]+)\]/g)].map((x) => x[1].toLowerCase()) }; mainText = mainText.replace(m[0], ' '); }
    mainText = mainText.replace(/\[?\[DigiXros\s*-?\d+\][^\n]*/gi, ' ');
    mainText = mainText.replace(/DigiXros Requirements:?/gi, ' ').replace(/When this would be played, you may place specified cards from your hand\/battle area under it\.\s*Each one reduces the play cost\.?/gi, ' ');
    if ((m = /\[Rule\]\s*Trait: Has \[([^\]]+)\] Type\.?/i.exec(mainText))) { def.traits = [...def.traits, m[1].toLowerCase()]; mainText = mainText.replace(m[0], ' '); }
    if ((m = /While you have a Digimon or Tamer with the \[([^\]]+)\] trait on the field, you can ignore this card's color requirements\.?/i.exec(mainText))) { def.ignoreColor = m[1].toLowerCase(); mainText = mainText.replace(m[0], ' '); }
    if ((m = /While you have a Tamer with \[([^\]]+)\] in its name,? you can (?:use this card without meeting its|ignore this card's) color requirements\.?/i.exec(mainText))) { def.ignoreColorTamer = m[1].toLowerCase(); mainText = mainText.replace(m[0], ' '); }
    if ((m = /While ([^,.\n]+), you (?:can|may) (?:ignore this card's colou?r requirements|use this card without meeting its colou?r requirements)\.?/i.exec(mainText))) { const c = parseCond(m[1]); if (c) { def.ignoreColorCond = c; mainText = mainText.replace(m[0], ' '); } }
    if ((m = /Reduce the memory cost of this card in your hand by 1 for each Digimon your opponent has in play\.?/i.exec(mainText))) { def.optionReduce = 'oppDigimon'; mainText = mainText.replace(m[0], ' '); }
    if ((m = /<Fragment\s*[<"'(]?\s*(\d+)\s*[>"')]?>(?:\s*\([^)]*\))?/i.exec(mainText))) { fragment = +m[1]; mainText = mainText.replace(m[0], ' '); }
    if ((m = /<Overclock\s*\(\[([^\]]+)\] Trait\)>(?:\s*\([^)]*\))?|\[Overclock\s*["']\[([^\]]+)\] Trait["']\](?:\s*\([^)]*\))?/i.exec(mainText))) { overclock = (m[1] || m[2]).toLowerCase(); mainText = mainText.replace(m[0], ' '); }
  }
  // ACE: "Overflow <-4> (…)" — lose that much memory when the card leaves the field or a stack.
  let overflow = 0;
  mainText = mainText.replace(/(?:^|\s)(?:ACE\s+)?Overflow\s*[<"'《]?\s*-(\d+)\s*[>"'》]?(?:\s*\([^)]*\))?\.?/i, (m0, n) => { overflow = +n; return '\n'; });
  // Play-cost reductions written before the effects.
  { let m;
    if ((m = /when (?:you would play this card(?: from (?:your|the) hand)?|this card would be played(?: from (?:your|the) hand)?|playing this card from your hand),? (?:you may delete|by deleting) (1 of your [^,]+?)(?:,| to) reduce (?:this card's |the )?play cost by (\d+)\.?/i.exec(mainText))) {
      const w = parseWho(m[1].replace(/^(1 of your) (\[[^\]]+\])$/i, '$1 $2')); if (w) { def.playReduce = { who: w, n: +m[2] }; mainText = mainText.replace(m[0], ''); }
    }
    if ((m = /when (?:you would play this card from (?:your|the) hand|this card would be played from (?:your|the) hand),? by (?:placing|returning) up to (\d+) cards with (?:the )?\[([^\]]+)\] trait or \[([^\]]+)\] in (?:its|their) texts? from your trash (?:at|to|as) the bottom of (?:your|the) deck, reduce the (?:play )?cost by 1 for each(?: card| one)?\.?/i.exec(mainText))) {
      def.playReduceTrash = { max: +m[1], trait: m[2].toLowerCase(), textIncl: m[3].toLowerCase() }; mainText = mainText.replace(m[0], '');
    }
  }
  const main = parseText(mainText);
  def.kw = main.kw; if (overflow) def.kw.overflow = overflow; if (fragment) def.kw.fragment = fragment; if (overclock) def.kw.overclock = overclock; def.abilities = main.abilities; def.unhandled = [...main.unhandled];
  const inh = parseText(def.inheritedText);
  def.inhKw = inh.kw; def.inherited = inh.abilities; def.unhandled.push(...inh.unhandled.map((x) => '(inherited) ' + x));
  if (def.securityText) { const sec = parseText(/\[security\]/i.test(def.securityText) ? def.securityText : `[Security] ${def.securityText}`); def.abilities.push(...sec.abilities); def.unhandled.push(...sec.unhandled); }
  // Plain-English list of what the game can't do on its own for this card.
  def.manual = [...def.unhandled, ...def.abilities.flatMap((a) => a.unhandled), ...def.inherited.flatMap((a) => a.unhandled.map((x) => '(inherited) ' + x))];
  def.blast = def.abilities.some((a) => a.timings.includes('counter') && a.effects.some((e) => e.type === 'blast'));
  def.isDigimon = def.type === 'Digimon'; def.isTamer = def.type === 'Tamer'; def.isOption = def.type === 'Option'; def.isEgg = def.type === 'Digi-Egg';
  return def;
}
export function abilityLabel(ab) {
  const names = { onPlay: 'On Play', whenDigivolving: 'When Digivolving', whenAttacking: 'When Attacking', onDeletion: 'On Deletion', main: 'Main', security: 'Security', yourTurn: 'Your Turn', oppTurn: "Opponent's Turn", allTurns: 'All Turns', startOfYourTurn: 'Start of Your Turn', endOfYourTurn: 'End of Your Turn', startOfMain: 'Start of Your Main Phase', counter: 'Counter' };
  return ab.timings.map((t) => `[${names[t] || t}]`).join('');
}
