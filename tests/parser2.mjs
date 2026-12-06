// Parser tests, part 2 (digivolve requirements, colour DNA, new keywords, conditions, new effects): node tests/parser2.mjs
// Every card here is invented.
import assert from 'node:assert/strict';
import { AIController } from '../js/ai.js';
import { splitSentences, parseCond } from '../js/cards.js';
import { newGame, card } from './helpers.mjs';

let pass = 0; let fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n   ', e.stack.split('\n').slice(0, 3).join('\n    ')); }
}
class Script extends AIController { constructor(o = {}) { super('normal'); Object.assign(this, o); } }
async function setup({ ctrlA, ctrlB, mem = 3 } = {}) {
  const logs = [];
  const g = newGame({ ctrlA, ctrlB, io: { log: (m) => logs.push(m) } }); await g.start();
  const [a, b] = g.players; g.active = a; g.turn = 5; g.setMem(a, mem); a.field = []; b.field = [];
  g.logs = logs; return { g, a, b };
}
const stackOf = (g, pl, defs, { suspended = false, entered = -1 } = {}) => {
  const st = g.newStack(defs.map((d) => g.inst(d, pl)), pl); st.suspended = suspended; st.enteredTurn = entered; pl.field.push(st); return st;
};
const run = (g, pl, def, st, ctx = {}) => g.runAbility(pl, def.abilities[0], st, st ? g.top(st) : g.inst(def, pl), ctx);

await test('"Lv." does not end a sentence', () => {
  assert.deepEqual(splitSentences('[Digivolve] Lv.4 w/[Foo] trait: Cost 3'), ['[Digivolve] Lv.4 w/[Foo] trait: Cost 3']);
});

await test('special digivolve requirements: trait lists, name-or-trait, w/o, colours, name in any level', async () => {
  const d = card({ name: 'Spikemon', level: 5, dp: 7000, main: '[Digivolve] Lv.4 w/[Rock]/[Metal] trait: Cost 2\n[Digivolve] Lv.4 w/[Pebble] in name or w/[Hero] trait: Cost 3\n[Digivolve] Lv.4 w/[Stone] in name w/o [Fake] trait: Cost 1\n[Digivolve] Purple [Gloommon]: Cost 1\n[Digivolve] [Twig] in name: Cost 4' });
  assert.deepEqual(d.manual, []);
  const { g, a } = await setup();
  const mk = (o) => stackOf(g, a, [card({ level: 4, dp: 3000, ...o })]);
  const rock = mk({ name: 'Boulder', traits: ['Rock'] }); const peb = mk({ name: 'Pebblemon' }); const hero = mk({ name: 'Brave', traits: ['Hero'] });
  const stone = mk({ name: 'Stonemon' }); const fake = mk({ name: 'Stonemon', traits: ['Fake'] }); const plain = mk({ name: 'Plain' });
  const gloomP = mk({ name: 'Gloommon', level: 6, colors: ['Purple'] }); const gloomR = mk({ name: 'Gloommon', level: 6, colors: ['Red'] });
  const twig = mk({ name: 'Twigling', level: 2 });
  const ts = new Map(g.digivolveTargets(a, g.inst(d, a)).map((t) => [t.st, t.cost]));
  assert.equal(ts.get(rock), 2); assert.equal(ts.get(peb), 3); assert.equal(ts.get(hero), 3); assert.equal(ts.get(stone), 1);
  assert.equal(ts.get(gloomP), 1); assert.equal(ts.get(twig), 4);
  for (const x of [fake, plain, gloomR]) assert.ok(!ts.has(x));
});

await test('colour DNA: "[DNA Digivolve] Red Lv.4 + Blue/Yellow Lv.4" offers and performs the DNA digivolution', async () => {
  const fused = card({ name: 'Fusemon', level: 5, dp: 9000, main: '[DNA Digivolve] Red Lv.4 + Blue/Yellow Lv.4 : Cost 0\nStack the 2 specified Digimon and digivolve unsuspended.' });
  assert.deepEqual(fused.manual, []); assert.equal(fused.dna.fa.colors[0], 'Red');
  const { g, a } = await setup();
  const r = stackOf(g, a, [card({ name: 'Ra', level: 4, dp: 4000, colors: ['Red'] })], { suspended: true });
  a.hand.push(g.inst(fused, a));
  assert.ok(!g.legalActions(a).some((x) => x.type === 'dna'), 'only one side present');
  const y = stackOf(g, a, [card({ name: 'Ya', level: 4, dp: 4000, colors: ['Yellow'] })]);
  const act = g.legalActions(a).find((x) => x.type === 'dna'); assert.ok(act);
  await g.doAction(a, act);
  assert.equal(g.top(r).def.name, 'Fusemon'); assert.equal(r.cards.length, 3); assert.ok(!r.suspended); assert.ok(!a.field.includes(y));
});

await test('keywords: <Save>, <Scapegoat>, <Decoy (Black)>, <Decoy ([X] trait)>, [When Digivolving] <Blitz>, [On Deletion] <Save>', () => {
  assert.equal(card({ name: 'S', main: '<Save>' }).kw.save, true);
  assert.equal(card({ name: 'S', main: '<Scapegoat>' }).kw.scapegoat, true);
  assert.equal(card({ name: 'D', main: '<Decoy (Black)>' }).kw.decoy, 'black');
  assert.deepEqual(card({ name: 'D', main: '<Decoy ([Imp] or [Gremlin] trait)>' }).kw.decoy, ['imp', 'gremlin']);
  const bl = card({ name: 'B', main: '[When Digivolving] <Blitz>' }); assert.deepEqual(bl.manual, []); assert.equal(bl.abilities[0].effects[0].type, 'blitz');
  const sv = card({ name: 'V', main: '[On Deletion] <Save>' }); assert.equal(sv.abilities[0].effects[0].type, 'save');
});

await test('Decoy with a trait list saves the right Digimon', async () => {
  const { g, a, b } = await setup({ ctrlA: new Script({ confirm: async () => true }) });
  const dec = stackOf(g, a, [card({ name: 'Bait', level: 3, dp: 1000, main: '<Decoy ([Imp] or [Gremlin] trait)>' })]);
  const imp = stackOf(g, a, [card({ name: 'Impy', level: 4, dp: 4000, traits: ['Gremlin'] })]);
  await g.deleteStack(imp, { effect: true, by: b });
  assert.ok(a.field.includes(imp) && !a.field.includes(dec));
});

await test('conditions: digivolution cards, field counts, totals, colours', async () => {
  assert.deepEqual(parseCond('[Alpha] or [Beta] is in this Digimon\'s digivolution cards'), { k: 'srcHas', f: { names: ['alpha', 'beta'] } });
  const { g, a, b } = await setup();
  const st = stackOf(g, a, [card({ name: 'Beta', level: 3, dp: 1000 }), card({ name: 'Top', level: 4, dp: 3000 })]);
  assert.ok(g.condMet(a, parseCond("[Alpha] or [Beta] is in this digimon's digivolution cards"), st));
  assert.ok(!g.condMet(a, parseCond("a card with the [Rock] trait is in this digimon's digivolution cards"), st));
  assert.ok(!g.condMet(a, parseCond('you have a blue digimon in play'), st));
  stackOf(g, a, [card({ name: 'Bl', level: 3, dp: 1000, colors: ['Blue'] })]);
  assert.ok(g.condMet(a, parseCond('you have a blue digimon in play'), st));
  assert.ok(g.condMet(a, parseCond('your opponent has no digimon with digivolution cards'), st));
  stackOf(g, b, [card({ name: 'x' }), card({ name: 'Opp', level: 4, dp: 3000 })]);
  assert.ok(!g.condMet(a, parseCond('your opponent has no digimon with digivolution cards'), st));
  assert.ok(g.condMet(a, parseCond('you have 1 or fewer tamers'), st));
  a.security.length = 2; b.security.length = 3;
  assert.ok(g.condMet(a, parseCond("the total cards in both players' security stacks is 6 or less"), st));
  assert.ok(g.condMet(a, parseCond('you have 3 or more memory'), st)); assert.ok(!g.condMet(a, parseCond('your opponent has 1 or more memory'), st));
});

await test('"While you have a [X] trait Digimon, you can ignore this card\'s color requirements."', async () => {
  const opt = card({ name: 'Trick', type: 'Option', colors: ['Purple'], playCost: 1, main: "[Main] <Draw 1>\nWhile you have a [Clown] trait Digimon, you can ignore this card's color requirements." });
  assert.deepEqual(opt.manual, []);
  const { g, a } = await setup();
  stackOf(g, a, [card({ name: 'R', level: 3, dp: 1000, colors: ['Red'] })]);
  assert.ok(!g.optionColorsOk(a, opt));
  stackOf(g, a, [card({ name: 'Jester', level: 3, dp: 1000, colors: ['Red'], traits: ['Clown'] })]);
  assert.ok(g.optionColorsOk(a, opt));
});

await test('leading durations, "may attack", shuffle security, reveal lists, play among them, DP up to this Digimon', async () => {
  const d1 = card({ name: 'Dur', main: "[On Play] Until the end of your opponent's next turn, 1 of your Digimon gains <Blocker>." });
  assert.deepEqual(d1.manual, []); assert.equal(d1.abilities[0].effects[0].dur, 'oppTurn');
  const atk = card({ name: 'Go', main: '[On Play] Then, 1 of your Digimon may attack.' }); assert.deepEqual(atk.manual, []);
  const sh = card({ name: 'Sh', main: '[Main] Then, shuffle your security stack.' }); assert.deepEqual(sh.manual, []);
  const rv = card({ name: 'Rv', main: '[On Play] Reveal the top 3 cards of your deck. Add 1 card with the [Rock] trait, or [Gem] or [Ore] among them to the hand. Return the rest to the top of the deck.' });
  assert.deepEqual(rv.manual, []);
  const pl = card({ name: 'Pl', main: '[On Play] Reveal the top 3 cards of your deck. You may play 1 [Pebble], [Gem] or [Ore] among them without paying the cost. Place the rest at the bottom of your deck.' });
  assert.deepEqual(pl.manual, []);
  const kill = card({ name: 'Kl', level: 5, dp: 6000, main: "[When Attacking] Delete 1 of your opponent's Digimon with DP less than or equal to this Digimon's DP." });
  assert.deepEqual(kill.manual, []);
  const { g, a, b } = await setup({ ctrlA: new Script({ confirm: async () => true }) });
  // reveal list + rest on top
  const gem = card({ name: 'Gem', level: 3, dp: 1000 }); const junk = card({ name: 'Junk', level: 3, dp: 1000 });
  a.deck.push(g.inst(junk, a), g.inst(gem, a), g.inst(junk, a));
  const n = a.deck.length;
  await run(g, a, rv, stackOf(g, a, [rv]));
  assert.ok(a.hand.some((c) => c.def.name === 'Gem')); assert.equal(a.deck.length, n - 1); assert.equal(a.deck[a.deck.length - 1].def.name, 'Junk');
  // play among them
  a.deck.push(g.inst(gem, a)); const before = a.field.length;
  await run(g, a, pl, null);
  assert.equal(a.field.length, before + 1); assert.ok(a.field.some((s) => g.top(s).def.name === 'Gem'));
  // DP relative to this Digimon
  const me = stackOf(g, a, [kill]); const small = stackOf(g, b, [card({ name: 'Sm', level: 4, dp: 6000 })]); const bigS = stackOf(g, b, [card({ name: 'Bg', level: 5, dp: 7000 })]);
  assert.deepEqual(g.candidates(a, kill.abilities[0].effects[0].who, me), [small]);
  assert.ok(bigS);
});

await test('"[Security] At the end of the battle, play this card" plays it after the security battle', async () => {
  const sec = card({ name: 'Guard', level: 4, dp: 9000, security: '[Security] At the end of the battle, play this card without paying the cost.' });
  assert.deepEqual(sec.manual, []);
  const { g, a, b } = await setup();
  b.security.push(g.inst(sec, b));
  const at = stackOf(g, a, [card({ name: 'Att', level: 4, dp: 4000 })]);
  await g.securityCheck(a, at);
  assert.ok(!a.field.includes(at), 'lost the security battle');
  assert.ok(b.field.some((s) => g.top(s).def.name === 'Guard'), 'Guard came into play');
  assert.ok(!b.trash.some((c) => c.def.name === 'Guard'));
});

await test('"When this Digimon would digivolve into a card with the [X] trait, reduce the digivolution cost by 1" (once per turn)', async () => {
  const base = card({ name: 'Seed', level: 3, dp: 2000, colors: ['Green'], main: '[Your Turn][Once Per Turn] When this Digimon would digivolve into a Digimon card with the [Plant] or [Tree] trait, reduce the digivolution cost by 1.' });
  assert.deepEqual(base.manual, []);
  const up = card({ name: 'Sprout', level: 4, dp: 4000, colors: ['Green'], traits: ['Tree'], evo: [{ color: 'Green', level: 3, cost: 2 }] });
  const other = card({ name: 'Rocky', level: 4, dp: 4000, colors: ['Green'], evo: [{ color: 'Green', level: 3, cost: 2 }] });
  const { g, a } = await setup({ mem: 5 });
  const st = stackOf(g, a, [base]); a.hand.push(g.inst(up, a), g.inst(other, a));
  const acts = g.legalActions(a).filter((x) => x.type === 'digivolve');
  assert.equal(acts.find((x) => x.card.def.name === 'Sprout').cost, 1);
  assert.equal(acts.find((x) => x.card.def.name === 'Rocky').cost, 2);
  await g.doAction(a, acts.find((x) => x.card.def.name === 'Sprout'));
  assert.equal(g.mem(a), 4); assert.equal(g.top(st).def.name, 'Sprout');
});

await test('evoReduce also discounts effect digivolutions ("digivolve into [X] in the hand")', async () => {
  const base = card({ name: 'Seed', level: 3, dp: 2000, colors: ['Green'], main: '[Your Turn][Once Per Turn] When this Digimon would digivolve into a Digimon card with the [Tree] trait, reduce the digivolution cost by 1.\n[Main] This Digimon may digivolve into [Sprout] in the hand.' });
  assert.deepEqual(base.manual, []);
  const up = card({ name: 'Sprout', level: 4, dp: 4000, colors: ['Green'], traits: ['Tree'], evo: [{ color: 'Green', level: 3, cost: 2 }] });
  const { g, a } = await setup({ mem: 5, ctrlA: new Script({ confirm: async () => true }) });
  const st = stackOf(g, a, [base]); a.hand.push(g.inst(up, a));
  const ab = base.abilities.find((x) => x.effects.some((e) => e.type === 'digivolveInto'));
  await g.runAbility(a, ab, st, g.top(st), {});
  assert.equal(g.top(st).def.name, 'Sprout'); assert.equal(g.mem(a), 4);
});

await test('"You may play 1 [X] from this Digimon\'s digivolution cards" and "if this effect didn\'t delete"', async () => {
  const d = card({ name: 'Shell', level: 5, dp: 6000, main: "[When Digivolving] You may play 1 [Pearl] from this Digimon's digivolution cards without paying the cost." });
  assert.deepEqual(d.manual, []);
  const del = card({ name: 'Snap', level: 5, dp: 6000, main: "[On Play] Delete 1 of your opponent's Digimon with 3000 DP or less. If this effect didn't delete, <Draw 1>." });
  assert.deepEqual(del.manual, []);
  const { g, a, b } = await setup({ ctrlA: new Script({ confirm: async () => true }) });
  const st = stackOf(g, a, [card({ name: 'Pearl', level: 3, dp: 1000 }), d]);
  await run(g, a, d, st);
  assert.equal(st.cards.length, 1); assert.ok(a.field.some((s) => g.top(s).def.name === 'Pearl'));
  const h = a.hand.length; await run(g, a, del, stackOf(g, a, [del]));
  assert.equal(a.hand.length, h + 1, 'nothing deleted → draw');
  stackOf(g, b, [card({ name: 'Tiny', level: 3, dp: 2000 })]);
  const h2 = a.hand.length; await run(g, a, del, stackOf(g, a, [del]));
  assert.equal(a.hand.length, h2, 'deleted → no draw');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
