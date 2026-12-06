// Node tests: node tests/run.mjs
import assert from 'node:assert/strict';
import { parseText, makeDef } from '../js/cards.js';
import { parseDeckText, checkDeck, splitDeck } from '../js/deckparse.js';
import { DEMO_CARDS, DEMO_DECKS } from '../js/data/demo.js';
import { fromApi } from '../js/carddb.js';
import { STARTER_DECKS } from '../js/data/starters.js';
import { AIController } from '../js/ai.js';
import { setPreviewFix } from '../js/devfixes.js';
import { newGame, place, defOf, demoDeck, card } from './helpers.mjs';

let pass = 0; let fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '\n   ', e.stack.split('\n').slice(0, 3).join('\n    ')); }
}
const quiet = { log: () => {} };

await test('every demo card parses with nothing left manual', () => {
  for (const raw of Object.values(DEMO_CARDS)) { const d = makeDef(raw); assert.deepEqual(d.manual, [], `${raw.name}: ${d.manual.join(' / ')}`); }
});
await test('demo decks are legal: 50 main + 5 eggs, max 4 copies', () => {
  for (const d of DEMO_DECKS) {
    const parsed = parseDeckText(d.text);
    const split = splitDeck(parsed.cards, new Map(Object.entries(DEMO_CARDS)));
    assert.deepEqual(checkDeck(split), [], d.key);
  }
});
await test('deck list formats', () => {
  const a = parseDeckText('// Digi-Egg\n4 Koromon BT1-001\nBT1-010 x3\n2x Agumon (BT1-010)\n4 (ST1-03)\nTamers:\n1 Tai Kamiya P-001');
  const by = Object.fromEntries(a.cards.map((c) => [c.id, c.qty]));
  assert.equal(by['BT1-001'], 4); assert.equal(by['BT1-010'], 5); assert.equal(by['ST1-03'], 4); assert.equal(by['P-001'], 1);
  const j = parseDeckText('["Exported from digimoncard.dev","BT1-001","BT1-010","BT1-010"]');
  assert.equal(j.cards.find((c) => c.id === 'BT1-010').qty, 2);
});
await test('API rows become cards (colours, evo, inherited, security)', () => {
  const c = fromApi({ name: 'Testmon', type: 'Digimon', id: 'BT9-999', level: 4, play_cost: 5, evolution_cost: 2, evolution_color: 'Red', evolution_level: 3, color: 'Red', color2: 'Yellow', digi_type: 'Dragon', form: 'Champion', attribute: 'Vaccine', dp: 5000, main_effect: "[On Play] Delete 1 of your opponent's Digimon with 3000 DP or less.", source_effect: '[Your Turn] This Digimon gets +1000 DP.', alt_effect: '' });
  assert.deepEqual(c.colors, ['Red', 'Yellow']); assert.equal(c.evo[0].cost, 2); assert.equal(c.inherited, '[Your Turn] This Digimon gets +1000 DP.');
  const d = makeDef(c); assert.deepEqual(d.manual, []);
  const t = fromApi({ name: 'Tamer', type: 'Tamer', id: 'BT9-998', play_cost: 2, color: 'Red', main_effect: '[Start of Your Turn] If you have 2 or less memory, set your memory to 3.', alt_effect: '[Security] Play this card without paying the cost.' });
  const td = makeDef(t); assert.ok(td.abilities.some((ab) => ab.timings.includes('security')));
});
await test('parser: keywords, timings, statics, events', () => {
  const p = parseText("<Blocker> (reminder)\n<Security A. +1> <Rush>\n[When Digivolving] 1 of your opponent's Digimon gets -3000 DP for the turn.\n[Your Turn] While you have a Tamer, this Digimon gets +2000 DP.\n[Your Turn] When this Digimon attacks, gain 1 memory.");
  assert.equal(p.kw.blocker, true); assert.equal(p.kw.sa, 1); assert.equal(p.kw.rush, true);
  assert.equal(p.abilities.length, 3); assert.equal(p.abilities[2].event, 'attack');
  assert.equal(p.abilities[1].statics[0].cond.k, 'haveTamer'); assert.deepEqual(p.unhandled, []);
  const q = parseText("[Security] Activate this card's [Main] effect.");
  assert.equal(q.abilities.length, 1); assert.equal(q.abilities[0].effects[0].type, 'activateMain');
});
await test('memory: costs move the gauge and passing gives the opponent 3', async () => {
  const g = newGame(); await g.start(); const [a, b] = g.players;
  g.active = a; g.setMem(a, 2); g.gainMem(a, -5); assert.equal(g.mem(a), -3); assert.equal(g.mem(b), 3);
});
await test('digivolve: requirements, cost, draw 1 and [When Digivolving]', async () => {
  const g = newGame(); await g.start(); const [a, b] = g.players; g.active = a; g.turn = 3; g.setMem(a, 5);
  const pup = place(g, a, 'DEMO-R01');
  const small = place(g, b, 'DEMO-B02');
  const hound = g.inst(defOf('DEMO-R03'), a); a.hand.push(hound);
  const hand0 = a.hand.length;
  const acts = g.legalActions(a).filter((x) => x.type === 'digivolve' && x.card === hound);
  assert.equal(acts.length, 1); assert.equal(acts[0].cost, 2);
  await g.doAction(a, acts[0]);
  assert.equal(g.top(pup).def.name, 'Blazehound'); assert.equal(g.mem(a), 3); assert.equal(a.hand.length, hand0); // -1 played, +1 drawn
  assert.ok(!b.field.includes(small), 'When Digivolving deleted the 1000 DP Digimon');
  assert.equal(g.dp(pup), 6000, 'inherited +1000 DP on my turn');
});
await test('attack: security check, security Digimon battle, Jamming', async () => {
  const g = newGame(); await g.start(); const [a, b] = g.players; g.active = a; g.turn = 3;
  const att = place(g, a, 'DEMO-R05'); // 7000
  b.security = [g.inst(defOf('DEMO-R06'), b)]; // 12000 security Digimon
  await g.attack(a, att, 'player');
  assert.ok(!a.field.includes(att), 'lost the security battle'); assert.equal(b.security.length, 0);
  const j = place(g, a, ['DEMO-B00', 'DEMO-B02', 'DEMO-B04']); // Frostfin with inherited Jamming
  b.security = [g.inst(defOf('DEMO-R06'), b)];
  await g.attack(a, j, 'player');
  assert.ok(a.field.includes(j), 'Jamming survives');
});
await test('winning: attacking with no security left', async () => {
  const g = newGame(); await g.start(); const [a, b] = g.players; g.active = a; g.turn = 3;
  const att = place(g, a, 'DEMO-R01'); b.security = [];
  await g.attack(a, att, 'player');
  assert.equal(g.winner, a);
});
await test('blocking and battles (tie deletes both, Piercing checks)', async () => {
  const g = newGame(); await g.start(); const [a, b] = g.players; g.active = a; g.turn = 3;
  const att = place(g, a, 'DEMO-R04'); // 4000
  const blk = place(g, b, 'DEMO-B04'); // 4000 Blocker
  await g.attack(a, att, 'player');
  assert.ok(!a.field.includes(att) && !b.field.includes(blk), 'tie deletes both');
  const p = place(g, a, ['DEMO-R10', 'DEMO-R05']); // Pyrewolf 7000, inherited Piercing from Emberling
  const tgt = place(g, b, 'DEMO-B01', { suspended: true });
  const sec0 = b.security.length;
  await g.attack(a, p, tgt);
  assert.ok(!b.field.includes(tgt)); assert.equal(b.security.length, sec0 - 1, 'Piercing checked security');
});
await test('Tamer from security is played; Option security effects run', async () => {
  const g = newGame(); await g.start(); const [a, b] = g.players; g.active = a; g.turn = 3;
  const att = place(g, a, 'DEMO-R05');
  b.security = [g.inst(defOf('DEMO-B07'), b)];
  await g.attack(a, att, 'player');
  assert.ok(b.field.some((s) => g.top(s).def.name === 'Mira the Diver'));
  const att2 = place(g, a, 'DEMO-R01');
  b.security = [g.inst(defOf('DEMO-B08'), b)]; // Tidal Pull: return a Digimon with 5000 DP or less
  await g.attack(a, att2, 'player');
  assert.ok(!a.field.includes(att2), 'bounced by the security Option');
});
await test('statics: [Your Turn] only on your turn; group DP minus', async () => {
  const g = newGame(); await g.start(); const [a, b] = g.players;
  const st = place(g, a, ['DEMO-R01', 'DEMO-R03']); // Blazehound 5000 + inherited +1000 on my turn
  g.active = a; assert.equal(g.dp(st), 6000); g.active = b; assert.equal(g.dp(st), 5000);
});
await test('full AI games finish without errors (both decks, many seeds)', async () => {
  let wins = [0, 0];
  for (let seed = 1; seed <= 30; seed++) {
    const g = newGame({ seed, io: quiet, first: seed % 2 });
    const w = await g.run();
    assert.ok(w, `seed ${seed}: no winner (${g.reason})`);
    wins[w.idx]++;
  }
  console.log('     red/blue wins:', wins.join(' / '));
});
await test('easy AI loses more often than normal', async () => {
  let normal = 0;
  for (let seed = 100; seed < 120; seed++) {
    const g = newGame({ seed, io: quiet, ctrlA: new AIController('normal'), ctrlB: new AIController('easy'), a: 'demo-red', b: 'demo-red', first: seed % 2 });
    const w = await g.run(); if (w?.idx === 0) normal++;
  }
  assert.ok(normal >= 11, `normal won ${normal}/20`);
});

await test('rule fixes: sentence-level and whole-ability replacements', () => {
  setPreviewFix({ match: 'Your opponent does something odd.', replace: 'Gain 1 memory.' });
  let p = parseText('[On Play] Your opponent does something odd.');
  assert.equal(p.abilities[0].effects[0].type, 'memory'); assert.deepEqual(p.abilities[0].unhandled, []);
  const ab = '[Your Turn] When this Digimon becomes suspended, this Digimon gets +1000 DP for the turn and something odd happens.';
  setPreviewFix({ match: ab, replace: '[Your Turn] When this Digimon becomes suspended, this Digimon gets +1000 DP for the turn.' });
  p = parseText(ab);
  assert.equal(p.abilities[0].event, 'suspended'); assert.deepEqual(p.abilities[0].unhandled, []);
  setPreviewFix(null);
});

await test('tokens: play, stats from reminder text, leave the game, no digivolving onto them', async () => {
  const g = newGame(); await g.start(); const [a, b] = g.players; g.active = a; g.turn = 3; g.setMem(a, 3);
  const spawner = card({ name: 'Glitchling', level: 3, dp: 2000, playCost: 3, main: '[On Play] You may play 1 [Bugmon] Token without paying the cost. (Digimon/Cost 9/Lv.5/White/Ultimate/Virus/Glitch/4000 DP)' });
  assert.deepEqual(spawner.manual, []);
  const c = g.inst(spawner, a); a.hand.push(c);
  await g.doAction(a, { type: 'play', card: c, cost: 3 });
  const tok = a.field.find((s) => g.top(s).def.token);
  assert.ok(tok, 'a token was played'); assert.equal(g.top(tok).def.name, 'Bugmon'); assert.equal(g.dp(tok), 4000); assert.equal(g.top(tok).def.level, 5);
  assert.ok(g.top(tok).def.traits.includes('glitch'));
  const up = g.inst(card({ name: 'Bigger', level: 6, dp: 9000, colors: ['White'], evo: [{ color: 'White', level: 5, cost: 1 }] }), a);
  assert.equal(g.digivolveTargets(a, up).filter((t) => t.st === tok).length, 0, "can't digivolve onto a token");
  const trash0 = a.trash.length; await g.deleteStack(tok, { effect: true });
  assert.ok(!a.field.includes(tok)); assert.equal(a.trash.length, trash0, 'token left the game, not the trash');
});
await test('Diaboromon-style wordings: had-trait on deletion, played events, cost deletion, leave protection, lowest play cost', async () => {
  // Invented cards using the same sentence shapes as the real Diaboromon line.
  const egg = card({ name: 'Wormy', level: 3, dp: 1000, colors: ['Black'], traits: ['Glitch'], inherited: '[On Deletion] If this Digimon had the [Glitch] trait, you may play 1 [Bugmon] Token without paying the cost.' });
  const boss = card({ name: 'Bugmon Prime', level: 6, dp: 12000, colors: ['Black'], traits: ['Glitch'], main: "[All Turns] [Once Per Turn] When any of your other Digimon with the [Glitch] trait are played, delete 1 of your opponent's Digimon with the lowest play cost.\n[All Turns] All of your other Digimon with [Bugmon] in its name gain <Jamming> and <Blocker>." });
  const mid = card({ name: 'Crawlmon', level: 5, dp: 7000, colors: ['Black'], traits: ['Glitch'], main: '[On Play] [When Digivolving] By deleting 1 of your Digimon with [Bugmon] in its name, this Digimon may digivolve into [Bugmon] in your hand without paying the cost.', inherited: "[All Turns] [Once Per Turn] When one of your other Digimon with [Bugmon] in its name is played, <De-Digivolve 1> 1 of your opponent's Digimon." });
  const keeper = card({ name: 'Keepmon', level: 3, dp: 1000, colors: ['Black'], inherited: '[All Turns] [Once Per Turn] When this Digimon with [Bugmon] in its text would leave the battle area, by deleting 1 of your other [Bugmon], it doesn\'t leave.' });
  const finder = card({ name: 'Findmon', level: 3, dp: 1000, colors: ['Black'], main: '[On Play] Reveal the top 3 cards of your deck. Add 1 Tamer or Option card with [Bugmon] in its text and 1 card with the [Glitch] trait among them to the hand. Trash the rest.' });
  for (const d of [egg, boss, mid, keeper, finder]) assert.deepEqual(d.manual, [], d.name);
  assert.equal(boss.abilities[1].statics[0].f.nameIncl, 'bugmon');
  const tokenMaker = card({ name: 'Spawnmon', level: 3, dp: 1000, main: '[On Play] You may play 1 [Bugmon] Token without paying the cost. (Digimon/Cost 14/Lv.6/White/Mega/Unknown/Glitch/3000 DP)' });

  const g = newGame(); await g.start(); const [a, b] = g.players; g.active = a; g.turn = 3; g.setMem(a, 10);
  b.field = []; const cheap = place(g, b, 'DEMO-B02'); const pricey = place(g, b, 'DEMO-B05');
  const bossSt = g.newStack([g.inst(boss, a)], a); a.field.push(bossSt);
  // played event with a trait filter → deletes the opponent's lowest play cost Digimon
  const sp = g.inst(tokenMaker, a); a.hand.push(sp); await g.doAction(a, { type: 'play', card: sp, cost: 3 });
  const tok = a.field.find((s) => g.top(s).def.token);
  assert.ok(tok); assert.ok(!b.field.includes(cheap), 'lowest play cost deleted'); assert.ok(b.field.includes(pricey));
  assert.ok(g.kw(tok).jamming && g.kw(tok).blocker, 'group keywords by name'); assert.ok(!g.kw(bossSt).blocker, 'not the source itself');
  // had-trait on deletion (inherited) → plays a token
  const wormSt = g.newStack([g.inst(egg, a), g.inst(card({ name: 'Lv4', level: 4, dp: 4000, traits: ['Glitch'] }), a)], a); a.field.push(wormSt);
  const n0 = a.field.filter((s) => g.top(s).def.token).length;
  await g.deleteStack(wormSt, { effect: true });
  assert.equal(a.field.filter((s) => g.top(s).def.token).length, n0 + 1, 'had the trait → token');
  // cost deletion + digivolve into from hand
  const crawl = g.inst(mid, a); const prime = g.inst(card({ name: 'Bugmon Omega', level: 6, dp: 11000, colors: ['Black'] }), a); a.hand.push(crawl, prime);
  const tokens0 = a.field.filter((s) => g.top(s).def.token).length;
  const crawlSt = await g.playFromHand(a, crawl, 0);
  assert.equal(g.top(crawlSt).def.name, 'Bugmon Omega', 'digivolved for free'); assert.equal(a.field.filter((s) => g.top(s).def.token).length, tokens0 - 1, 'a token paid for it');
  // leave protection: a stack with Keepmon under it survives by deleting another Bugmon
  const kept = g.newStack([g.inst(keeper, a), g.inst(card({ name: 'Bugmon Rex', level: 6, dp: 11000, colors: ['Black'] }), a)], a); a.field.push(kept);
  const before = a.field.filter((s) => g.top(s).def.name.includes('Bugmon') && s !== kept).length;
  assert.equal(await g.deleteStack(kept, { effect: true }), false); assert.ok(a.field.includes(kept));
  assert.equal(a.field.filter((s) => g.top(s).def.name.includes('Bugmon') && s !== kept).length, before - 1);
  // reveal: "1 Tamer or Option card with [X] in its text and 1 card with the [Y] trait"
  const opt = g.inst(card({ name: 'Bug Burst', type: 'Option', main: '[Main] Play 1 [Bugmon] Token.' }), a); const gl = g.inst(card({ name: 'Glitchy', traits: ['Glitch'] }), a); const junk = g.inst(card({ name: 'Junk' }), a);
  a.deck.push(junk, gl, opt); const h0 = a.hand.length; const fs = g.inst(finder, a); a.hand.push(fs); await g.playFromHand(a, fs, 0);
  assert.equal(a.hand.length, h0 + 2); assert.ok(a.hand.includes(opt) && a.hand.includes(gl)); assert.ok(a.trash.includes(junk));
});

await test('same-name inherited effects, play-cost reductions, <Delay> Options, Overflow, Blast Digivolve', async () => {
  const g = newGame(); await g.start(); const [a, b] = g.players; g.active = a; g.turn = 3; g.setMem(a, 10);
  a.field = []; b.field = [];
  // "When you play another Digimon with the same name as this Digimon, gain 1 memory" on a source card
  const src = card({ name: 'Grub', level: 4, dp: 4000, inherited: '[Your Turn] When you play another Digimon with the same name as this Digimon, gain 1 memory.' });
  const big = card({ name: 'Bugmon', level: 6, dp: 11000 }); const st = g.newStack([g.inst(src, a), g.inst(big, a)], a); a.field.push(st);
  g.setMem(a, 3); const m0 = g.mem(a); await g.effect(a, { type: 'token', n: 1, name: 'Bugmon' }, st, st.cards[1], {});
  assert.equal(g.mem(a), m0 + 1, 'token named like the top card triggers it');
  // "you may delete 1 of your [Bugmon] to reduce this card's play cost by 12"
  const giant = card({ name: 'Giant', level: 7, dp: 15000, playCost: 15, main: "When you would play this card from your hand, you may delete 1 of your [Bugmon] to reduce this card's play cost by 12. <Rush>" });
  assert.deepEqual(giant.manual, []); assert.ok(giant.kw.rush);
  const gc = g.inst(giant, a); a.hand.push(gc);
  const cheap = g.legalActions(a).find((x) => x.card === gc && x.reduce === 'delete'); assert.equal(cheap.cost, 3);
  const nBug = a.field.filter((x) => g.top(x).def.name === 'Bugmon').length; g.setMem(a, 5);
  await g.doAction(a, cheap); assert.equal(a.field.filter((x) => g.top(x).def.name === 'Bugmon').length, nBug - 1); assert.equal(g.mem(a), 2);
  // <Delay> Option: placed in the battle area, trashed next turn for memory
  const boost = card({ name: 'Boost', type: 'Option', playCost: 1, colors: ['Black'], main: '[Main] Then, place this card in your battle area. [Main] <Delay> (reminder) • Gain 2 memory.' });
  assert.deepEqual(boost.manual, []);
  const bc = g.inst(boost, a); a.hand.push(bc); await g.useOption(a, bc, 1);
  const placed = a.field.find((x) => g.top(x) === bc); assert.ok(placed, 'stays in the battle area');
  assert.ok(!g.legalActions(a).some((x) => x.type === 'delay'), 'not the turn it was placed');
  g.turn++; const d = g.legalActions(a).find((x) => x.type === 'delay'); assert.ok(d); const mm = g.mem(a); await g.doAction(a, d);
  assert.equal(g.mem(a), mm + 2); assert.ok(a.trash.includes(bc));
  // Overflow
  const ace = card({ name: 'Ace', level: 6, dp: 11000, main: 'Overflow <-4> (reminder)' }); assert.equal(ace.kw.overflow, 4);
  const as = g.newStack([g.inst(ace, a)], a); a.field.push(as); const mo = g.mem(a); await g.deleteStack(as, { effect: true }); assert.equal(g.mem(a), mo - 4);
  // Blast Digivolve when attacked
  const blaster = card({ name: 'Blaster', level: 5, dp: 9000, colors: ['Blue'], evo: [{ color: 'Blue', level: 4, cost: 3 }], main: '[Hand] [Counter] <Blast Digivolve> (reminder)' });
  assert.ok(blaster.blast);
  const def4 = g.newStack([g.inst(card({ name: 'Def', level: 4, dp: 4000, colors: ['Blue'] }), b)], b); b.field.push(def4);
  b.hand.push(g.inst(blaster, b)); const atk = g.newStack([g.inst(card({ name: 'Atk', level: 5, dp: 6000 }), a)], a); atk.enteredTurn = 0; a.field.push(atk);
  await g.attack(a, atk, 'player'); assert.equal(g.top(def4).def.name, 'Blaster');
});

await test('DNA digivolution, trash DNA, Assembly, Fragment, Overclock, redirect, trash costs', async () => {
  const g = newGame(); await g.start(); const [a, b] = g.players; g.active = a; g.turn = 5; g.setMem(a, 5); a.field = []; b.field = [];
  const chim = card({ name: 'Chimera', level: 5, dp: 8000, colors: ['Purple'], traits: ['Composite'], main: '[On Deletion] You may DNA digivolve 1 of your [Mecha] in play and 1 [Chimera] in the trash into [Thousand] in the hand.' });
  const mecha = card({ name: 'Mecha', level: 6, dp: 11000, colors: ['Black'], traits: ['Machine'] });
  const thousand = card({ name: 'Thousand', level: 7, dp: 14000, colors: ['Black'], traits: ['Composite'], main: "[DNA Digivolve] [Chimera] + [Mecha]: Cost 0 [On Play] [When Digivolving] Delete 1 of your opponent's Digimon. Then, if DNA digivolving, by returning 1 of each Digimon card with different levels from your opponent's trash to the top of the deck, gain 1 memory for each card returned." });
  for (const d of [chim, thousand]) assert.deepEqual(d.manual, [], d.name);
  assert.deepEqual(thousand.dna, { a: 'Chimera', b: 'Mecha', cost: 0 });
  const cs = g.newStack([g.inst(chim, a)], a); const ms = g.newStack([g.inst(mecha, a)], a); a.field.push(cs, ms);
  const victim = place(g, b, 'DEMO-B02'); b.trash.push(g.inst(defOf('DEMO-B05'), b), g.inst(defOf('DEMO-B02'), b));
  const t1 = g.inst(thousand, a); a.hand.push(t1);
  const dna = g.legalActions(a).find((x) => x.type === 'dna'); assert.ok(dna, 'DNA action offered');
  const m0 = g.mem(a); await g.doAction(a, dna);
  assert.equal(a.field.length, 1); assert.equal(g.top(a.field[0]).def.name, 'Thousand'); assert.equal(a.field[0].cards.length, 3);
  assert.ok(!b.field.includes(victim)); assert.equal(g.mem(a), m0 + 2, 'two levels returned from the trash → 2 memory');
  // On Deletion DNA from the trash
  a.field = []; const cs2 = g.newStack([g.inst(chim, a)], a); const ms2 = g.newStack([g.inst(mecha, a)], a); a.field.push(cs2, ms2); a.hand.push(g.inst(thousand, a));
  await g.deleteStack(cs2, { effect: true });
  assert.equal(g.top(ms2).def.name, 'Thousand', 'Mecha + Chimera from the trash became Thousand');
  // Assembly
  const big = card({ name: 'Assembler', level: 7, dp: 14000, playCost: 14, colors: ['Black'], main: '[Assembly -6] 3 [Composite]/[Ver.3] trait Digimon cards w/different levels' });
  assert.deepEqual(big.manual, []); a.trash = [3, 4, 5].map((lv) => g.inst(card({ name: 'C' + lv, level: lv, dp: 1000, traits: ['Composite'] }), a));
  const bc = g.inst(big, a); a.hand.push(bc); g.setMem(a, 10);
  const asm = g.legalActions(a).find((x) => x.card === bc && x.reduce === 'assembly'); assert.equal(asm.cost, 8);
  const ast = await g.doAction(a, asm); assert.equal(ast.cards.length, 4); assert.equal(a.trash.length, 0);
  // Fragment
  const frag = card({ name: 'Frag', level: 5, dp: 7000, main: "<Fragment <2>> (reminder)" }); assert.equal(frag.kw.fragment, 2);
  const fs = g.newStack([g.inst(card({ name: 'x' }), a), g.inst(card({ name: 'y' }), a), g.inst(frag, a)], a); a.field.push(fs);
  assert.equal(await g.deleteStack(fs, { effect: true }), false); assert.equal(fs.cards.length, 1);
  // "By trashing 1 card with the [X] trait in your hand, <Draw 2>"
  const giz = card({ name: 'Giz', level: 3, dp: 1000, main: '[On Play] By trashing 1 card with the [Composite] or [Wicked God] trait in your hand, <Draw 2>' });
  assert.deepEqual(giz.manual, []);
  a.hand = [g.inst(card({ name: 'Junk' }), a)]; const gz = g.inst(giz, a); a.hand.push(gz); const h0 = a.hand.length; await g.playFromHand(a, gz, 0);
  assert.equal(a.hand.length, h0 - 1, 'no matching card to trash → no draw');
  a.hand.push(g.inst(card({ name: 'Comp', traits: ['Composite'] }), a)); const gz2 = g.inst(giz, a); a.hand.push(gz2); const h1 = a.hand.length; await g.playFromHand(a, gz2, 0);
  assert.equal(a.hand.length, h1 - 2 + 2, 'trashed the Composite card and drew 2');
  // Overclock
  const zeed = card({ name: 'Zeed', level: 7, dp: 16000, main: '<Overclock ([Composite] Trait)> (reminder)' }); assert.equal(zeed.kw.overclock, 'composite');
  a.field = []; const zs = g.newStack([g.inst(zeed, a)], a); zs.enteredTurn = 0; const fod = g.newStack([g.inst(card({ name: 'Fod', level: 4, dp: 4000, traits: ['Composite'] }), a)], a); a.field.push(zs, fod);
  b.field = []; const sec0 = b.security.length; await g.overclock(a);
  assert.ok(!a.field.includes(fod)); assert.equal(b.security.length, sec0 - 1); assert.equal(zs.suspended, false, 'attacked without suspending');
  // Redirect on the opponent's turn
  const guard = card({ name: 'Guard', level: 6, dp: 11000, traits: ['Composite'], inherited: "[Opponent's Turn] [Once Per Turn] When any of your opponent's Digimon attack, you may change the attack target to 1 of your Digimon with the [Composite] or [Wicked God] trait." });
  assert.deepEqual(guard.manual, []);
  b.field = []; const gs = g.newStack([g.inst(guard, b), g.inst(card({ name: 'Top', level: 7, dp: 15000, traits: ['Composite'] }), b)], b); const other = g.newStack([g.inst(card({ name: 'Wall', level: 6, dp: 12000, traits: ['Composite'] }), b)], b); b.field.push(gs, other);
  const atk = g.newStack([g.inst(card({ name: 'Hitter', level: 5, dp: 6000 }), a)], a); atk.enteredTurn = 0; a.field.push(atk); const s1 = b.security.length;
  await g.attack(a, atk, 'player'); assert.equal(b.security.length, s1, 'attack went to a Digimon instead of the player');
});

await test('official starter decks: 54 cards (4 eggs + 50), max 4 copies, card numbers only', () => {
  const keys = new Set();
  for (const d of STARTER_DECKS) {
    assert.ok(!keys.has(d.key), d.key); keys.add(d.key);
    const p = parseDeckText(d.text);
    assert.deepEqual(p.errors, [], d.code); assert.deepEqual(p.named, [], d.code);
    assert.equal(p.cards.reduce((s, c) => s + c.qty, 0), 54, d.code);
    for (const c of p.cards) assert.ok(c.qty <= 4, `${d.code} ${c.id}`);
    const prefix = d.code.replace('-', '');
    assert.equal(p.cards.find((c) => c.id === `${prefix}-01`)?.qty, 4, `${d.code}: 4 Digi-Eggs`);
  }
});

await test('starter-style wordings: hand-trash events, granted abilities, forced attacks, named-Tamer colour ignore', async () => {
  const g = newGame(); await g.start(); const [a, b] = g.players; g.active = a; g.turn = 5; g.setMem(a, 3); a.field = []; b.field = [];
  // "[All Turns] When an effect of yours trashes a card in your hand, by suspending this Tamer, gain 1 memory."
  const coach = card({ name: 'Coach Rin', type: 'Tamer', main: '[All Turns] When an effect of yours trashes a card in your hand, by suspending this Tamer, gain 1 memory.' });
  const wolf = card({ name: 'Frostfang', level: 6, dp: 11000, main: '[When Digivolving] Trash up to 3 cards in your hand. For each card trashed by this effect, gain 1 memory. [When Attacking] [Once Per Turn] By trashing 1 card in your hand, delete 1 of your opponent\'s lowest level Digimon.' });
  const pup = card({ name: 'Snowpup', level: 3, dp: 2000, main: '[Start of Your Main Phase] If your opponent has a Digimon, gain 1 memory.' });
  const toy = card({ name: 'Windup', level: 3, dp: 3000, main: '[Your Turn] When this Digimon attacks a player, lose 2 memory.' });
  for (const d of [coach, wolf, pup, toy]) assert.deepEqual(d.manual, [], d.name);
  const cs = g.newStack([g.inst(coach, a)], a); a.field.push(cs);
  const base = g.newStack([g.inst(pup, a)], a); base.enteredTurn = 0; a.field.push(base);
  a.hand = [1, 2, 3].map((i) => g.inst(card({ name: 'Junk' + i }), a));
  const m0 = g.mem(a); await g.triggerOn(base, 'whenDigivolving'); // nothing yet: Snowpup has no WD
  base.cards.push(g.inst(wolf, a)); await g.triggerOn(base, 'whenDigivolving');
  const trashed = 3 - a.hand.length; assert.ok(trashed >= 1); assert.equal(g.mem(a), m0 + trashed + 1, 'each trashed card → +1, and the Tamer adds 1');
  assert.equal(cs.suspended, true);
  const small = place(g, b, 'DEMO-B02'); const big = g.newStack([g.inst(card({ name: 'Tall', level: 6, dp: 12000 }), b)], b); b.field.push(big);
  a.hand = [g.inst(card({ name: 'Spare' }), a)]; await g.attack(a, base, big);
  assert.ok(!b.field.includes(small), 'lowest level Digimon deleted');
  // condition and attack-a-player event
  a.field = []; const p = g.newStack([g.inst(pup, a)], a); a.field.push(p); const m1 = g.mem(a); await g.triggerTiming(a, 'startOfMain'); assert.equal(g.mem(a), m1 + 1);
  b.field = []; const m2 = g.mem(a); await g.triggerTiming(a, 'startOfMain'); assert.equal(g.mem(a), m2, 'no opposing Digimon → no memory');
  const w = g.newStack([g.inst(toy, a)], a); w.enteredTurn = 0; a.field.push(w); const m3 = g.mem(a); await g.attack(a, w, 'player'); assert.equal(g.mem(a), m3 - 2);
  // Granted "[Start of Your Main Phase] This Digimon attacks." and granted [On Deletion]
  const arm = card({ name: 'Spear Order', type: 'Option', main: '[Main] Then, 1 of your opponent\'s Digimon gains "[Start of Your Main Phase] This Digimon attacks." until the end of their turn.' });
  const lament = card({ name: 'Wolf Oath', type: 'Option', colors: ['Blue'], main: 'While you have a Tamer with [Rin] in its name, you can use this card without meeting its color requirements. [Main] Until the end of your opponent\'s turn, 1 of your Digimon with [Frost] in its name gains "[On Deletion] You may play 1 Digimon card from your hand without paying the cost."' });
  for (const d of [arm, lament]) assert.deepEqual(d.manual, [], d.name);
  a.field.push(cs);   assert.equal(lament.ignoreColorTamer, 'rin'); assert.ok(g.optionColorsOk(a, lament), 'Coach Rin lets it ignore colours');
  b.field = []; const foe = g.newStack([g.inst(card({ name: 'Brute', level: 4, dp: 5000 }), b)], b); foe.enteredTurn = 0; b.field.push(foe);
  await g.runAbility(a, arm.abilities[0], null, g.inst(arm, a), {});
  const sec0 = a.security.length; g.active = b; await g.triggerTiming(b, 'startOfMain'); assert.equal(a.security.length, sec0 - 1, 'forced to attack');
  g.active = a; a.field = []; const fz = g.newStack([g.inst(wolf, a)], a); a.field.push(fz); a.hand = [g.inst(card({ name: 'Backup', level: 4, dp: 4000 }), a)];
  await g.runAbility(a, lament.abilities[0], null, g.inst(lament, a), {});
  await g.deleteStack(fz, { effect: true }); assert.ok(a.field.some((x) => g.top(x).def.name === 'Backup'), 'granted On Deletion played a card');
});

await test('real-data formatting: no-break spaces, "Inherited Effect"/"Security Effect" headings, keyword lines, special digivolve lines', async () => {
  const nb = ' ';
  const egg = card({ name: 'Blobmon', type: 'Digi-Egg', level: 2, main: `Inherited Effect [On Deletion] If this Digimon had the [Glitch]${nb} trait, gain 1 memory.` });
  assert.deepEqual(egg.manual, []); assert.equal(egg.inherited.length, 1, 'moved to inherited');
  const tam = card({ name: 'Rook', type: 'Tamer', main: `[Start of Your Turn] If a Digimon card with the [Glitch]${nb} trait is in your trash, gain 1 memory.`, inherited: 'Security Effect [Security] Play this card without paying the cost.' });
  assert.deepEqual(tam.manual, []); assert.ok(tam.abilities.some((a) => a.timings.includes('security')));
  const dino = card({ name: 'Horndrake', level: 4, main: '[Security] You may play 1 [Hornling] or 1 Tamer card with [Rook] in its name from your hand or trash without paying the cost.\r\n＜Blocker＞ (reminder)\n[Digivolve] Lv.3 w/[Horn] in name: Cost 2' });
  assert.deepEqual(dino.manual, []); assert.equal(dino.kw.blocker, true);
  assert.deepEqual(dino.evo.find((e) => e.special), { name: null, level: 3, nameIncl: 'horn', cost: 2, special: true });
  const big = card({ name: 'Crystalmon', level: 7, main: `[Digivolve] Lv.5 w/＜Save＞${nb} in text: Cost 9` });
  assert.deepEqual(big.manual, []); assert.equal(big.evo[0].textIncl, '<save>');
  const g = newGame(); await g.start(); const [a] = g.players; a.field = [];
  const st = g.newStack([g.inst(card({ name: 'Hornling', level: 3, dp: 2000 }), a)], a); a.field.push(st);
  assert.ok(g.digivolveTargets(a, g.inst(dino, a)).some((t) => t.st === st && t.cost === 2), 'name-based special digivolve');
});

await test('inherited wordings: battle wins, End of Attack, name/text/suspended conditions, security Digimon DP, source trashing', async () => {
  const g = newGame(); await g.start(); const [a, b] = g.players; g.active = a; g.turn = 5; g.setMem(a, 3); a.field = []; b.field = [];
  const fang = card({ name: 'Fangling', level: 3, dp: 2000, inherited: '[All Turns] [Once Per Turn] When this Digimon deletes your opponent\'s Digimon in battle, trash their top security card.' });
  const knot = card({ name: 'Knotling', level: 3, dp: 2000, inherited: '[End of Attack] [Once Per Turn] If this Digimon has [Alpha] in its name, unsuspend it.' });
  const nap = card({ name: 'Napling', level: 3, dp: 2000, inherited: '[All Turns] While this Digimon is suspended, it gets +1000 DP.' });
  const tag = card({ name: 'Tagling', level: 3, dp: 2000, inherited: '[Your Turn] While this Digimon has [Alpha] or [Omega] in its name, it gets +2000 DP.' });
  const sec = card({ name: 'Secling', level: 3, dp: 2000, inherited: "[Your Turn] All of your opponent's Security Digimon get -3000 DP." });
  const strip = card({ name: 'Stripling', level: 3, dp: 2000, inherited: "[When Attacking] Trash the bottom digivolution card of 1 of your opponent's Digimon." });
  const guard = card({ name: 'Guardling', level: 3, dp: 2000, inherited: "[Opponent's Turn] [Once Per Turn] When one of your opponent's Digimon attacks, you may change the attack target to this Digimon." });
  for (const d of [fang, knot, nap, tag, sec, strip, guard]) assert.deepEqual(d.manual, [], d.name);
  const mk = (pl, srcs, top) => { const st = g.newStack([...srcs.map((d) => g.inst(d, pl)), g.inst(top, pl)], pl); st.enteredTurn = 0; pl.field.push(st); return st; };
  const alpha = card({ name: 'Alphaclaw', level: 5, dp: 7000 });
  const s1 = mk(a, [fang, knot, tag], alpha); assert.equal(g.dp(s1), 9000, 'name condition gives +2000');
  const weak = mk(b, [], card({ name: 'Weak', level: 3, dp: 1000 })); const sec0 = b.security.length;
  await g.attack(a, s1, weak);
  assert.ok(!b.field.includes(weak)); assert.equal(b.security.length, sec0 - 1, 'battle win trashed a security card');
  assert.equal(s1.suspended, false, '[End of Attack] unsuspended it');
  const s2 = mk(a, [nap], card({ name: 'Plain', level: 4, dp: 4000 })); assert.equal(g.dp(s2), 4000); s2.suspended = true; assert.equal(g.dp(s2), 5000);
  // security Digimon DP
  a.field = []; const s3 = mk(a, [sec], card({ name: 'Mid', level: 4, dp: 4000 })); b.security.push(g.inst(card({ name: 'SecGuy', level: 4, dp: 6000 }), b));
  await g.securityCheck(a, s3); assert.ok(a.field.includes(s3), '6000 - 3000 = 3000 loses to 4000');
  // trash a bottom digivolution card
  const big = mk(b, [card({ name: 'Under' })], card({ name: 'Over', level: 4, dp: 4000 })); const s4 = mk(a, [strip], card({ name: 'Hit', level: 4, dp: 3000 }));
  await g.triggerOn(s4, 'whenAttacking'); assert.equal(big.cards.length, 1);
  // redirect to itself on the opponent's turn
  b.field = []; const bodyguard = mk(b, [guard], card({ name: 'Wall', level: 5, dp: 9000 })); const att = mk(a, [], card({ name: 'Bash', level: 4, dp: 5000 }));
  const before = b.security.length; await g.attack(a, att, 'player'); assert.equal(b.security.length, before, 'attack went to the guard');
  assert.ok(b.field.includes(bodyguard));
});

console.log(`\n${pass} passed, ${fail} failed`);
// The other test files (rules, parser, UI logic) run as their own scripts.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
let more = 0;
for (const f of ['rules2.mjs', 'parser2.mjs', 'ui2.mjs', 'dev2.mjs']) {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL(f, import.meta.url))], { encoding: 'utf8' });
  console.log(`${f}: ${(r.stdout.trim().split('\n').pop() || '')}`); if (r.status) { more++; console.log(r.stdout, r.stderr); }
}
process.exit(fail || more ? 1 : 0);
