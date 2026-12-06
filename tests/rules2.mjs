// Rules-engine tests, part 2 (trigger order, keywords, deletion hooks, deck legality): node tests/rules2.mjs
// Every card here is invented.
import assert from 'node:assert/strict';
import { checkDeck, splitDeck, copyLimit, isDeckLegal } from '../js/deckparse.js';
import { AIController, GoldfishController } from '../js/ai.js';
import { MEM_MAX } from '../js/engine.js';
import { newGame, place, defOf, card } from './helpers.mjs';

let pass = 0; let fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n   ', e.stack.split('\n').slice(0, 3).join('\n    ')); }
}

// AI controller with per-test overrides.
class Script extends AIController {
  constructor(o = {}) { super('normal'); Object.assign(this, o); }
}
// A fresh game in the main phase of A's turn with empty fields; logs are collected in g.logs.
async function setup({ ctrlA, ctrlB, mem = 3 } = {}) {
  const logs = [];
  const g = newGame({ ctrlA, ctrlB, io: { log: (m) => logs.push(m) } }); await g.start();
  const [a, b] = g.players; g.active = a; g.turn = 5; g.setMem(a, mem); a.field = []; b.field = [];
  g.logs = logs; return { g, a, b };
}
const stackOf = (g, pl, defs, { suspended = false, entered = -1 } = {}) => {
  const st = g.newStack(defs.map((d) => g.inst(d, pl)), pl); st.suspended = suspended; st.enteredTurn = entered; pl.field.push(st); return st;
};
const zoneCount = (pl) => pl.deck.length + pl.hand.length + pl.security.length + pl.trash.length + pl.eggs.length + pl.field.reduce((n, s) => n + s.cards.length, 0) + (pl.breeding ? pl.breeding.cards.length : 0);

await test('P0.1 revealed cards nothing placed go to the bottom of the deck', async () => {
  const { g, a } = await setup();
  const before = zoneCount(a);
  const top3 = a.deck.slice(-3);
  const src = card({ name: 'Peeker', level: 3, dp: 2000 });
  await g.runAbility(a, { timings: ['main'], effects: [{ type: 'reveal', n: 3 }], unhandled: [], text: '' }, null, g.inst(src, a), {});
  assert.equal(zoneCount(a), before, 'no card vanished');
  assert.deepEqual(new Set(a.deck.slice(0, 3)), new Set(top3), 'the 3 revealed cards are at the bottom');
  assert.ok(g.logs.some((l) => /bottom of the deck/.test(l)));
});

await test('P0.1 nested effects keep their own memo (outer reveal survives an inner ability)', async () => {
  const { g, a } = await setup();
  const tam = card({ name: 'Helper', type: 'Tamer', playCost: 2 });
  a.deck.push(g.inst(tam, a), g.inst(card({ name: 'Filler', level: 3, dp: 1000 }), a)); // top two: Filler, Helper
  const before = zoneCount(a);
  const src = g.inst(card({ name: 'Outer', level: 3, dp: 1000 }), a);
  const orig = g.effect.bind(g);
  g.effect = async (pl, e, st, c, ctx) => {
    if (e.type === 'nested') { await g.runAbility(pl, { timings: ['main'], effects: [{ type: 'reveal', n: 1 }], unhandled: [], text: '' }, null, c, {}); return; }
    return orig(pl, e, st, c, ctx);
  };
  await g.runAbility(a, { timings: ['main'], effects: [{ type: 'reveal', n: 2 }, { type: 'nested' }, { type: 'revealAdd', n: 1, f: { type: 'Tamer' } }], unhandled: [], text: '' }, null, src, {});
  assert.ok(a.hand.some((c) => c.def.name === 'Helper'), 'the outer ability still found its revealed Tamer');
  assert.equal(zoneCount(a), before);
});

await test('P0.2 keywords whose static depends on the same keywords do not recurse forever', async () => {
  const { g, a, b } = await setup();
  const loop = card({ name: 'Loopmon', level: 4, dp: 5000, main: '<Rush>' });
  loop.abilities.push({ timings: ['allTurns'], statics: [{ kind: 'self', dp: 1000, kw: { piercing: true }, cond: { k: 'selfKw', kw: 'piercing' } }], effects: [], unhandled: [], text: '' });
  loop.abilities.push({ timings: ['allTurns'], statics: [{ kind: 'self', dp: 0, kw: { blocker: true }, cond: { k: 'selfKw', kw: 'rush' } }], effects: [], unhandled: [], text: '' });
  const st = stackOf(g, a, [loop]);
  const mirror = card({ name: 'Mirror', level: 4, dp: 4000 });
  mirror.abilities.push({ timings: ['allTurns'], statics: [{ kind: 'group', side: 'opp', dp: -1000, kw: {}, cond: { k: 'selfKw', kw: 'blocker' } }], effects: [], unhandled: [], text: '' });
  stackOf(g, b, [mirror]);
  const k = g.kw(st);
  assert.ok(k.rush && k.blocker, 'the rush-conditioned static still applies');
  assert.equal(typeof g.dp(st), 'number');
});

await test('P0.3 Retaliation only fires when the deletion really happened', async () => {
  const { g, a, b } = await setup();
  const ret = card({ name: 'Spite', level: 4, dp: 3000, main: '<Retaliation>' });
  const big = card({ name: 'Bigmon', level: 5, dp: 6000 });
  let at = stackOf(g, a, [ret]); let d = stackOf(g, b, [big]);
  await g.battle(at, d);
  assert.ok(!a.field.includes(at) && !b.field.includes(d), 'only the Retaliation Digimon lost → both go');
  // Saved by Fragment: Retaliation must not fire.
  const fr = card({ name: 'SpiteFrag', level: 4, dp: 3000, main: '<Retaliation> <Fragment <1>> (reminder)' });
  at = stackOf(g, a, [card({ name: 'under' }), fr]); d = stackOf(g, b, [big]);
  await g.battle(at, d);
  assert.ok(a.field.includes(at), 'Fragment saved it'); assert.ok(b.field.includes(d), 'no Retaliation without a deletion');
});

await test('P0.4 [Start/End of Opponent\'s Turn] trigger for the non-turn player', async () => {
  const { g, a, b } = await setup({ ctrlA: new GoldfishController(), ctrlB: new GoldfishController() });
  const watcher = card({ name: 'Watcher', level: 3, dp: 2000, main: "[Start of Opponent's Turn] <Draw 1> [End of Opponent's Turn] <Draw 1>" });
  assert.deepEqual(watcher.manual, []);
  stackOf(g, b, [watcher]);
  const h = b.hand.length;
  await g.takeTurn(); // A's turn
  assert.equal(b.hand.length, h + 2, 'B drew at the start and at the end of A\'s turn');
});

await test('P0.5 the turn player\'s triggers resolve first (events and simultaneous deletions)', async () => {
  const { g, a, b } = await setup();
  const ev = () => { const d = card({ name: 'Ear', level: 3, dp: 2000 }); d.abilities.push({ timings: ['allTurns'], event: 'played', eventWho: {}, effects: [{ type: 'draw', n: 1 }], unhandled: [], text: '' }); return d; };
  stackOf(g, a, [ev()]); stackOf(g, b, [ev()]);
  g.active = b; g.logs.length = 0;
  await g.fireEvent('played', b.field[0]);
  const draws = g.logs.filter((l) => /draws 1/.test(l));
  assert.deepEqual(draws, ['B draws 1.', 'A draws 1.']);
  // battle: both deleted; A is the turn player, so A's [On Deletion] goes first
  g.active = a; a.field = []; b.field = []; g.logs.length = 0;
  const od = (n) => card({ name: n, level: 4, dp: 4000, main: '[On Deletion] <Draw 1>' });
  const x = stackOf(g, a, [od('Ax')]); const y = stackOf(g, b, [od('By')]);
  await g.battle(x, y);
  assert.deepEqual(g.logs.filter((l) => /draws 1/.test(l)), ['A draws 1.', 'B draws 1.']);
});

await test('P0.6 [Twice Per Turn] can be used twice, [Once Per Turn] once', async () => {
  const { g, a } = await setup();
  const tw = card({ name: 'Twicer', type: 'Tamer', playCost: 2, main: '[Main] [Twice Per Turn] <Draw 1>' });
  const on = card({ name: 'Oncer', type: 'Tamer', playCost: 2, main: '[Main] [Once Per Turn] <Draw 1>' });
  const t1 = stackOf(g, a, [tw]); const t2 = stackOf(g, a, [on]);
  const act = (st) => g.legalActions(a).find((x) => x.type === 'activate' && x.st === st);
  await g.doAction(a, act(t1)); await g.doAction(a, act(t1));
  assert.equal(act(t1), undefined, 'third use not offered');
  await g.doAction(a, act(t2)); assert.equal(act(t2), undefined);
});

await test('P0.7 Blitz: attacks right away when the opponent has memory', async () => {
  const ctrlA = new Script({ chooseAction: async (g, pl, acts, o) => (o?.kind === 'blitz' ? acts.find((x) => x.type === 'attack' && x.target === 'player') : acts.find((x) => x.type === 'pass')) });
  const { g, a, b } = await setup({ ctrlA, mem: 2 });
  const base = card({ name: 'Bolt', level: 3, dp: 2000, colors: ['Red'] });
  const bl = card({ name: 'BoltDramon', level: 4, dp: 5000, colors: ['Red'], evo: [{ level: 3, color: 'Red', cost: 4 }], main: '<Blitz>' });
  assert.ok(bl.kw.blitz);
  const st = stackOf(g, a, [base]); const c = g.inst(bl, a); a.hand.push(c);
  const sec = b.security.length;
  await g.digivolve(a, c, st, 4);
  assert.ok(g.mem(a) < 0); assert.ok(st.suspended, 'it attacked'); assert.equal(b.security.length, sec - 1);
  // no Blitz when the opponent has no memory
  const { g: g2, a: a2, b: b2 } = await setup({ ctrlA, mem: 6 });
  const st2 = stackOf(g2, a2, [base]); const c2 = g2.inst(bl, a2); a2.hand.push(c2);
  await g2.digivolve(a2, c2, st2, 4); assert.ok(!st2.suspended); assert.equal(b2.security.length, 5);
});

await test('P0.7 Collision: every opposing Digimon can block and one must', async () => {
  const ctrlB = new Script({ chooseBlocker: async () => null });
  const { g, a, b } = await setup({ ctrlB });
  const col = card({ name: 'Rammon', level: 5, dp: 7000, main: '<Collision>' }); assert.ok(col.kw.collision);
  const at = stackOf(g, a, [col]); const plain = stackOf(g, b, [card({ name: 'Plain', level: 3, dp: 2000 })]);
  const sec = b.security.length;
  await g.attack(a, at, 'player');
  assert.equal(b.security.length, sec, 'the attack was blocked'); assert.ok(!b.field.includes(plain), 'the forced blocker lost');
});

await test('P0.7 Progress: the opponent\'s effects can\'t touch it while it attacks', async () => {
  const { g, a, b } = await setup();
  const pr = card({ name: 'Marcher', level: 5, dp: 7000, main: '<Progress>' }); assert.ok(pr.kw.progress);
  const st = stackOf(g, a, [pr]);
  const w = { side: 'opp', count: 1, upTo: false, all: false, f: { kind: 'digimon' } };
  assert.equal(g.candidates(b, w, null).length, 1, 'not attacking: targetable');
  g.curAttack = { st, target: 'player' };
  assert.equal(g.candidates(b, w, null).length, 0, 'attacking: not targetable');
  assert.equal(g.candidates(a, { ...w, side: 'mine' }, null).length, 1, 'its own player can still choose it');
  g.curAttack = null;
});

await test('P0.7 Vortex: attacks an opponent\'s Digimon at the end of turn, even the turn it was played', async () => {
  const ctrlA = new Script({ chooseAction: async (g, pl, acts) => acts.find((x) => x.type === 'attack') || acts.find((x) => x.type === 'pass') });
  const { g, a, b } = await setup({ ctrlA });
  const vx = card({ name: 'Whirlmon', level: 5, dp: 8000, main: '<Vortex>' }); assert.ok(vx.kw.vortex);
  const st = stackOf(g, a, [vx], { entered: g.turn });
  const prey = stackOf(g, b, [card({ name: 'Prey', level: 3, dp: 2000 })], { suspended: true });
  assert.ok(!g.legalActions(a).some((x) => x.type === 'attack' && x.st === st), 'no normal attack on its first turn');
  await g.vortex(a);
  assert.ok(!b.field.includes(prey));
});

await test('P0.7 Iceclad: battles compare digivolution cards; a tie deletes both', async () => {
  const { g, a, b } = await setup();
  const ice = card({ name: 'Frostmon', level: 5, dp: 1000, main: '<Iceclad>' }); assert.ok(ice.kw.iceclad);
  const big = card({ name: 'Hugemon', level: 6, dp: 12000 });
  let x = stackOf(g, a, [card({ name: 's1' }), card({ name: 's2' }), ice]); let y = stackOf(g, b, [big]);
  await g.battle(x, y); assert.ok(a.field.includes(x)); assert.ok(!b.field.includes(y));
  x = stackOf(g, a, [card({ name: 's1' }), ice]); y = stackOf(g, b, [card({ name: 's3' }), big]);
  await g.battle(x, y); assert.ok(!a.field.includes(x) && !b.field.includes(y), 'tie: both lose');
});

await test('P1.8 simultaneous triggers: the controller picks the order', async () => {
  const ctrlA = new Script({ chooseOrder: async (g, pl, items) => { assert.ok(items.every((i) => i.label && i.cardName)); return items.map((_, i) => i).reverse(); } });
  const { g, a } = await setup({ ctrlA });
  const two = card({ name: 'Duo', level: 3, dp: 2000, main: '[On Play] Gain 1 memory. [On Play] <Draw 1>' });
  await g.putIntoPlay(a, g.inst(two, a));
  const i1 = g.logs.findIndex((l) => /draws 1/.test(l)); const i2 = g.logs.findIndex((l) => /gains 1 memory/.test(l));
  assert.ok(i1 >= 0 && i2 >= 0 && i1 < i2, 'reversed: draw first');
  const ai = new AIController();
  assert.deepEqual(await ai.chooseOrder(g, a, [{ label: 'x', types: ['delete'] }, { label: 'y', types: ['draw'] }]), [1, 0]);
});

await test('P1.9 Barrier works in security battles; Fragment lets the owner pick the cards', async () => {
  const { g, a, b } = await setup();
  const bar = card({ name: 'Shieldmon', level: 4, dp: 3000, main: '<Barrier>' }); assert.ok(bar.kw.barrier);
  const st = stackOf(g, a, [bar]);
  b.security.push(g.inst(card({ name: 'Guard', level: 6, dp: 12000 }), b));
  const mySec = a.security.length;
  await g.attack(a, st, 'player');
  assert.ok(a.field.includes(st), 'Barrier saved it'); assert.equal(a.security.length, mySec - 1);
  let offered = null;
  const ctrl = new Script({ chooseCards: async (g2, pl, cards, p, o) => { offered = cards; return [cards[1]]; } });
  a.ctrl = ctrl;
  const fr = card({ name: 'Shard', level: 5, dp: 6000, main: '<Fragment <1>> (reminder)' });
  const s1 = g.inst(card({ name: 'keep' }), a); const s2 = g.inst(card({ name: 'lose' }), a);
  const fs = g.newStack([s1, s2, g.inst(fr, a)], a); a.field.push(fs);
  assert.equal(await g.deleteStack(fs, { effect: true }), false);
  assert.equal(offered.length, 2); assert.ok(fs.cards.includes(s1) && !fs.cards.includes(s2) && a.trash.includes(s2));
});

await test('P1.10 Overflow costs memory when the card leaves a stack (De-Digivolve, stripped source)', async () => {
  const { g, a, b } = await setup({ mem: 0 });
  const of = card({ name: 'Ace', level: 6, dp: 11000, main: 'Overflow <-3> (reminder)' }); assert.equal(of.kw.overflow, 3);
  const t = stackOf(g, b, [card({ name: 'Low', level: 4, dp: 4000 }), of]);
  const dd = card({ name: 'Shrink', type: 'Option', playCost: 1, main: "[Main] <De-Digivolve 1> 1 of your opponent's Digimon." });
  await g.runAbility(a, dd.abilities[0], null, g.inst(dd, a), {});
  assert.equal(g.top(t).def.name, 'Low'); assert.equal(g.mem(b), -3, 'B lost 3 memory');
  g.setMem(a, 0);
  const t2 = stackOf(g, b, [of, card({ name: 'Top', level: 6, dp: 9000 })]);
  await g.effect(a, { type: 'stripSource', who: { side: 'opp', count: 1, upTo: false, all: false, f: { kind: 'digimon', nameIncl: 'top' } }, where: 'bottom' }, null, g.inst(dd, a), {});
  assert.equal(t2.cards.length, 1); assert.equal(g.mem(b), -3);
});

await test('P1.11 a Digimon unaffected by the opponent\'s effects ignores their group statics', async () => {
  const { g, a, b } = await setup();
  g.active = b;
  const aura = card({ name: 'Aura', level: 5, dp: 7000, main: "[Your Turn] All of your opponent's Digimon get -2000 DP." });
  stackOf(g, b, [aura]);
  const x = stackOf(g, a, [card({ name: 'Normal', level: 4, dp: 5000 })]);
  const y = stackOf(g, a, [card({ name: 'Proof', level: 4, dp: 5000 })]); y.temp.push({ kw: { unaffected: true }, expires: 99 });
  assert.equal(g.dp(x), 3000); assert.equal(g.dp(y), 5000);
});

await test('P1.12 [Counter] abilities on the field are offered when attacked (one per attack)', async () => {
  const { g, a, b } = await setup();
  const ctr = card({ name: 'Parry', level: 4, dp: 4000, main: '[Counter] <Draw 1>' });
  stackOf(g, b, [ctr]); stackOf(g, b, [ctr]);
  const at = stackOf(g, a, [card({ name: 'Hitter', level: 4, dp: 5000 })]);
  const h = b.hand.length;
  await g.attack(a, at, 'player');
  assert.equal(b.hand.length, h + 1, 'only one [Counter] per attack');
});

await test('P1.13 <Save>, <Decoy> and <Scapegoat> hooks', async () => {
  const { g, a, b } = await setup();
  // Save (keyword key 'save', the parser doesn't produce it yet)
  const sv = card({ name: 'Keeper', level: 3, dp: 2000 }); sv.kw.save = true;
  const tam = stackOf(g, a, [card({ name: 'Trainer', type: 'Tamer', playCost: 2 })]);
  const s = stackOf(g, a, [sv]);
  await g.deleteStack(s, { effect: true, by: b });
  assert.equal(tam.cards.length, 2); assert.equal(tam.cards[0].def.name, 'Keeper');
  // Decoy (Red): another red Digimon would be deleted by the opponent's effect → the decoy goes instead
  const dc = card({ name: 'Bait', level: 3, dp: 1000 }); dc.kw.decoy = 'red';
  const bait = stackOf(g, a, [dc]); const vip = stackOf(g, a, [card({ name: 'Vip', level: 5, dp: 6000, colors: ['Red'] })]);
  assert.equal(await g.deleteStack(vip, { effect: true, by: b }), false);
  assert.ok(a.field.includes(vip) && !a.field.includes(bait));
  // Scapegoat: not when it's your own effect
  const sg = card({ name: 'Goat', level: 5, dp: 6000 }); sg.kw.scapegoat = true;
  const goat = stackOf(g, a, [sg]); const fod = stackOf(g, a, [card({ name: 'Fodder', level: 3, dp: 1000 })]);
  assert.equal(await g.deleteStack(goat, { battle: true, by: b.field[0] }), false); assert.ok(!a.field.includes(fod));
  const fod2 = stackOf(g, a, [card({ name: 'Fodder2', level: 3, dp: 1000 })]);
  assert.equal(await g.deleteStack(goat, { effect: true, by: a }), true); assert.ok(a.field.includes(fod2));
});

await test('P2.14 checkDeck blocks illegal decks', async () => {
  const e = (id, qty, x = {}) => ({ id, qty, name: id, ...x });
  const ok = { main: [...Array(12)].map((_, i) => e(`BT1-0${10 + i}`, 4)).concat([e('BT1-099', 2)]), eggs: [e('BT1-001', 4)] };
  assert.deepEqual(checkDeck(ok), []); assert.ok(isDeckLegal(ok));
  assert.equal(checkDeck({ ...ok, main: [...ok.main.slice(0, -1), e('BT1-099', 1)] }).length, 1, '49 cards');
  assert.equal(checkDeck({ ...ok, eggs: [e('BT1-001', 4), e('BT1-002', 2)] }).length, 1, '6 eggs');
  assert.equal(checkDeck({ ...ok, eggs: [] }).length, 0, 'no eggs is fine');
  const five = { main: [...ok.main.slice(0, -2), e('BT1-021', 5), e('BT1-099', 1)], eggs: [] };
  assert.equal(checkDeck(five).length, 1, '5 copies');
  // the same card number split over two lines still counts together
  assert.equal(checkDeck({ main: [...ok.main.slice(0, -1), e('BT1-010', 2)], eggs: [] }).length, 1);
  const anyText = { id: 'T-1', name: 'Swarm', type: 'Digimon', main: 'You can include any number of copies of this card in your deck.' };
  assert.equal(copyLimit(anyText), Infinity);
  const sp = splitDeck([{ id: 'T-1', qty: 50 }], new Map([['T-1', anyText]]));
  assert.deepEqual(checkDeck(sp), []);
  assert.deepEqual(checkDeck({ main: [e('T-1', 50)], eggs: [] }, new Map([['T-1', anyText]])), []);
});

await test('P2.15 memory stays within ±10', async () => {
  const { g, a, b } = await setup();
  g.gainMem(a, 50); assert.equal(g.mem(a), MEM_MAX);
  g.gainMem(a, -50); assert.equal(g.mem(a), -MEM_MAX); assert.equal(g.mem(b), MEM_MAX);
  await g.effect(a, { type: 'memory', n: 30 }, null, g.inst(defOf('DEMO-B02'), a), {}); assert.equal(g.mem(a), MEM_MAX);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
