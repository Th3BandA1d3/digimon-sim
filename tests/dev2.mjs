// Dev menu tests: advice for unautomated text, plain words for every parsed kind, card text overrides, dev options.
import assert from 'node:assert/strict';
import fs from 'node:fs';
const mem = new Map(); const fake = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.localStorage = fake; globalThis.sessionStorage = { ...fake, getItem: (k) => (k === 'digisim.dev.session' ? '1' : null) };
const { WORDINGS, parses, diagnose, nearest, rewrites } = await import('../js/devadvice.js');
const { explainEffect, explainCond, explainEvent, explainStatic } = await import('../js/ui/explain.js');
const { makeDef } = await import('../js/cards.js');
const { saveCardOverride, cardOverride, setDev, devOpt, setDevOption, lockDev, cardEditIssue } = await import('../js/devfixes.js');
let pass = 0; let fail = 0;
async function test(name, fn) { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n   ', e.message); } }

await test('every known wording in the advice list parses', () => { for (const [, w] of WORDINGS) assert.ok(parses(w), w); });
await test('advice names the part that fails: trigger, condition, cost, keyword, who, scaling', () => {
  const k = (t) => diagnose(t).problems[0]?.kind;
  assert.equal(k("When a player's memory changes, gain 1 memory."), 'event');
  assert.equal(k('If you have 2 or more Tamers named Bob, gain 1 memory.'), 'cond');
  assert.equal(k('By returning this card to the hand, gain 2 memory.'), 'cost');
  assert.equal(k('<Shimmerstep>'), 'keyword');
  assert.equal(k("Delete 1 of your opponent's Digimon with 4000 DP or less for each of your Tamers."), 'effect');
  assert.equal(diagnose('Gain 1 memory.').ok, true);
});
await test('closest wordings and rewrites are real, parseable game wording', () => {
  const n = nearest("Delete 1 of your opponent's Digimon with 5000 DP or less for each Tamer.");
  assert.ok(n.length && n[0].text.startsWith('Delete')); for (const x of n) assert.ok(parses(x.text));
  const r = rewrites('If you have 2 or more Tamers named Bob, gain 1 memory.'); assert.ok(r.includes('Gain 1 memory.'));
  assert.match(diagnose('Swap two things.', { card: 'Glimmon', id: 'X1-001' }).note, /Glimmon \(X1-001\)/);
});
await test('every effect, condition and trigger kind the parser makes has plain words', () => {
  const src = fs.readFileSync(new URL('../js/cards.js', import.meta.url), 'utf8');
  const types = [...new Set([...src.matchAll(/type: '([a-zA-Z]+)'/g)].map((m) => m[1]))].filter((t) => !['Digimon', 'Tamer', 'Option'].includes(t));
  for (const t of types) assert.notEqual(explainEffect({ type: t, f: {}, kw: {}, who: { count: 1, side: 'opp', f: {} } }), t, `effect ${t}`);
  const conds = [...new Set([...src.matchAll(/k: '([a-zA-Z]+)'/g)].map((m) => m[1]))];
  for (const c of conds) assert.ok(!explainCond({ k: c }).startsWith('condition “'), `condition ${c}`);
  const events = [...new Set([...src.matchAll(/^ {2}\[\/.*\/, '([a-zA-Z]+)'/gm)].map((m) => m[1]))];
  assert.ok(events.length > 8); for (const ev of events) assert.ok(!explainEvent(ev).startsWith('event “'), `event ${ev}`);
  assert.match(explainStatic({ kind: 'self', dp: 1000, cond: { k: 'myTurn' } }), /\+1000 DP.*your turn/);
});
await test('card editor: an override replaces the fetched text in makeDef (dev on), and a note builds an issue', () => {
  setDev(true);
  const raw = { id: 'XX1-001', name: 'Glimmon', type: 'Digimon', level: 3, dp: 2000, playCost: 3, main: '[On Play] Do a strange dance.' };
  assert.ok(makeDef(raw).manual.length);
  saveCardOverride('xx1-001', { main: '[On Play] Gain 1 memory.', notes: 'it should gain memory' });
  assert.ok(cardOverride('XX1-001')); const d = makeDef(raw); assert.deepEqual(d.manual, []); assert.equal(d.edited, true);
  const iss = cardEditIssue('XX1-001', 'Glimmon', cardOverride('XX1-001'), raw); assert.match(iss.title, /Card edit: Glimmon/); assert.match(iss.body, /digimon-sim-card-edit/);
  saveCardOverride('XX1-001', null); assert.ok(makeDef(raw).manual.length);
});
await test('dev options apply only while the Dev menu is unlocked', () => {
  setDev(true); setDevOption('showOppHand', true); assert.equal(devOpt('showOppHand'), true);
  globalThis.sessionStorage.getItem = () => null; assert.equal(devOpt('showOppHand'), false);
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
