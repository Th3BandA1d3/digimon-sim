// UI helper tests (no DOM): node tests/ui2.mjs
import assert from 'node:assert/strict';
import { memAfter, costlyWarning, costNote, predictBattle, orderFromTaps, logToText, sortEntries, filterEntries, deckExportText, deckExportTTS, kwChips, paceOf, paceMs } from '../js/ui/uilogic.js';

let pass = 0; let fail = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n   ', e.message); } };

test('memory after paying', () => {
  assert.deepEqual(memAfter(3, 2), { left: 1, endsTurn: false, oppGets: 0 });
  assert.deepEqual(memAfter(3, 3), { left: 0, endsTurn: false, oppGets: 0 });
  assert.deepEqual(memAfter(2, 5), { left: -3, endsTurn: true, oppGets: 3 });
  assert.equal(memAfter(0, 20).left, -10);
  assert.equal(costNote(5, 2), 'ends turn · opp. +3'); assert.equal(costNote(1, 2), '1 left');
});
test('costly warning only when cheaper plays exist', () => {
  const big = { type: 'play', cost: 7 }; const small = { type: 'play', cost: 2 }; const pass = { type: 'pass' };
  assert.deepEqual(costlyWarning(big, [big, small, pass], 3), { oppGets: 4, cheaper: 1 });
  assert.equal(costlyWarning(big, [big, pass], 3), null);
  assert.equal(costlyWarning(small, [big, small, pass], 3), null);
  assert.equal(costlyWarning(pass, [big, small, pass], 3), null);
  assert.equal(costlyWarning({ type: 'attack' }, [small], 3), null);
});
test('blocker outcome', () => {
  assert.equal(predictBattle(5000, 6000).text, 'Blocker survives · attacker deleted');
  assert.equal(predictBattle(5000, 5000).text, 'Both deleted');
  assert.equal(predictBattle(5000, 3000).text, 'Blocker deleted');
  assert.match(predictBattle(5000, 3000, { piercing: true }).text, /Piercing/);
});
test('effect order from taps', () => {
  assert.equal(orderFromTaps(3, [2]), null);
  assert.deepEqual(orderFromTaps(3, [2, 0]), [2, 0, 1]);
  assert.deepEqual(orderFromTaps(2, [1]), [1, 0]);
  assert.deepEqual(orderFromTaps(3, [1, 1, 2]), [1, 2, 0]);
});
test('log text', () => {
  const t = logToText([{ m: 'Turn 1: A', kind: 'turn' }, { m: 'A plays Pebblemon.' }], { players: ['A', 'B'], turn: 1, winner: 'A', reason: 'x' });
  assert.match(t, /A vs B/); assert.match(t, /== Turn 1: A ==/); assert.match(t, /- A plays Pebblemon\./); assert.match(t, /A wins \(x\)/);
});
test('deck sort, filter and export', () => {
  const cards = new Map([
    ['X-1', { name: 'Zed', type: 'Digimon', level: 4, colors: ['Blue'], playCost: 5 }],
    ['X-2', { name: 'Amy', type: 'Digimon', level: 4, colors: ['Red'], playCost: 6 }],
    ['X-3', { name: 'Bo', type: 'Digimon', level: 3, colors: ['Blue'], playCost: 3, traits: ['Rookie'] }],
    ['X-4', { name: 'Opt', type: 'Option', colors: ['Red'], playCost: 1 }],
  ]);
  const es = ['X-4', 'X-1', 'X-2', 'X-3'].map((id) => ({ id, qty: 1, name: cards.get(id).name }));
  assert.deepEqual(sortEntries(es, cards, 'level').map((e) => e.id), ['X-3', 'X-2', 'X-1', 'X-4']);
  assert.deepEqual(sortEntries(es, cards, 'cost').map((e) => e.id), ['X-4', 'X-3', 'X-1', 'X-2']);
  assert.deepEqual(sortEntries(es, cards, 'name').map((e) => e.id), ['X-2', 'X-3', 'X-4', 'X-1']);
  assert.deepEqual(filterEntries(es, cards, 'rookie').map((e) => e.id), ['X-3']);
  const deck = { title: 'T', eggs: [{ id: 'E-1', qty: 4, name: 'Egg' }], main: [{ id: 'X-1', qty: 2, name: 'Zed' }] };
  assert.match(deckExportText(deck), /Digi-Egg deck \(4\)\n4 Egg E-1\n\/\/ Main deck \(2\)\n2 Zed X-1/);
  assert.equal(JSON.parse(deckExportTTS(deck)).length, 7);
});
test('keyword chips and pace', () => {
  const c = kwChips({ blocker: true, sa: 1, rush: false, overflow: -4 });
  assert.deepEqual(c.map((x) => x.label), ['Blocker', 'Security A. +1', 'Overflow -4']);
  assert.ok(c[0].tip);
  assert.equal(paceOf({ motion: false }), 'off'); assert.equal(paceOf({ pace: 'fast' }), 'fast'); assert.equal(paceOf({}), 'normal');
  assert.equal(paceMs({ pace: 'off' }, 500), 0);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
