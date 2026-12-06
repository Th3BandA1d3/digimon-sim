// Digimon Card Game rules engine (two players). No DOM: runs in the browser and in Node tests.
// Controllers (human UI, AI) make every choice through async methods; `io` hooks let the UI show logs and manual steps.
import { uid, makeRng, shuffle } from './util.js';
import { abilityLabel, tokenDef } from './cards.js';

export const MEM_MAX = 10;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// "You goes first." → "You go first." (the human player's default name is "You").
const YOU_VERB = { goes: 'go', has: 'have', does: 'do', is: 'are', was: 'were' };
export function youGrammar(m) {
  return String(m).replace(/(^|[.:—] )You (\w+)\b/g, (all, pre, v) => {
    if (YOU_VERB[v]) return `${pre}You ${YOU_VERB[v]}`;
    if (/(?:ss|sh|ch|x|z)es$/.test(v)) return `${pre}You ${v.slice(0, -2)}`;
    if (/s$/.test(v) && !/ss$/.test(v) && v.length > 3) return `${pre}You ${v.slice(0, -1)}`;
    return all;
  }).replace(/\bYou's\b/g, 'Your');
}
export class Game {
  // opts: { players: [{ name, ctrl, main: [def], eggs: [def], isAI }], seed, io, first }
  constructor(opts) {
    this.rng = makeRng(opts.seed);
    this.io = opts.io || {};
    this.memory = 0; // positive = player 0's side
    this.turn = 0; this.winner = null; this.reason = '';
    this.players = opts.players.map((p, idx) => {
      const pl = { idx, name: p.name, ctrl: p.ctrl, isAI: !!p.isAI, deck: [], eggs: [], hand: [], security: [], trash: [], breeding: null, field: [], firstTurnDone: false, stats: { digivolves: 0, checks: 0, deleted: 0, maxLevel: 0 } };
      pl.deck = shuffle(p.main.map((def) => this.inst(def, pl)), this.rng);
      pl.eggs = shuffle(p.eggs.map((def) => this.inst(def, pl)), this.rng);
      return pl;
    });
    this.first = opts.first ?? (this.rng() < 0.5 ? 0 : 1);
    this.active = this.players[this.first];
    this.usedOnce = new Map(); // ability key → times used this turn ([Once Per Turn] / [Twice Per Turn])
    this.memo = {};
    this._kwBusy = new Set(); // stacks whose keywords are being computed (kw → statics → condMet → kw guard)
  }
  inst(def, owner) { return { uid: uid('c'), def, owner }; }
  opp(pl) { return this.players[1 - pl.idx]; }
  log(msg, kind = '') { this.io.log?.(youGrammar(msg), kind); }
  async pace(kind) { await this.io.pace?.(kind); }

  // ---------- memory ----------
  mem(pl) { return pl.idx === 0 ? this.memory : -this.memory; }
  setMem(pl, v) { const n = clamp(v, -MEM_MAX, MEM_MAX); this.memory = pl.idx === 0 ? n : -n; this.io.changed?.(); }
  gainMem(pl, n) { this.setMem(pl, this.mem(pl) + n); }

  // ---------- stacks (a Digimon/Tamer in play: cards[0] is the bottom, the last card is on top) ----------
  top(st) { return st.cards[st.cards.length - 1]; }
  sources(st) { return st.cards.slice(0, -1); }
  newStack(cards, owner) { return { uid: uid('s'), cards, owner, suspended: false, enteredTurn: this.turn, temp: [] }; }
  isDigimon(st) { const d = this.top(st)?.def; return !!d && (d.isDigimon || d.isEgg); }
  allStacks() { return this.players.flatMap((p) => p.field); }

  // DP and keywords, including inherited effects, [Your Turn]-style statics and temporary boosts.
  // Continuous effects a stack's own card text has right now (top card + inherited).
  liveStatics(st) {
    const out = []; const owner = st.owner;
    const live = (ab) => ab.statics && (ab.timings.includes('allTurns') || (ab.timings.includes('yourTurn') && this.active === owner) || (ab.timings.includes('oppTurn') && this.active !== owner));
    for (const ab of this.top(st).def.abilities) if (live(ab)) out.push(...ab.statics);
    for (const c of this.sources(st)) for (const ab of c.def.inherited) if (live(ab)) out.push(...ab.statics);
    return out;
  }
  statics(st) {
    const out = [];
    const top = this.top(st); const owner = st.owner;
    const live = (ab) => ab.statics && (ab.timings.includes('allTurns') || (ab.timings.includes('yourTurn') && this.active === owner) || (ab.timings.includes('oppTurn') && this.active !== owner));
    // A group effect ("all of your other Digimon …") doesn't apply to its own source; "all of your opponent's" never does.
    const selfOk = (s) => !['noUnsuspend', 'noWD', 'secDp'].includes(s.kind) && (s.kind !== 'group' || (!s.other && s.side !== 'opp' && (!s.f || this.matches(st, s.f))));
    for (const ab of top.def.abilities) if (live(ab)) for (const s of ab.statics) if (selfOk(s)) out.push({ s, src: st, self: true });
    for (const c of this.sources(st)) for (const ab of c.def.inherited) if (live(ab)) for (const s of ab.statics) if (selfOk(s)) out.push({ s, src: st, self: true });
    for (const other of this.allStacks()) {
      if (other === st) continue;
      const lv = (ab) => ab.statics && (ab.timings.includes('allTurns') || (ab.timings.includes('yourTurn') && this.active === other.owner) || (ab.timings.includes('oppTurn') && this.active !== other.owner));
      const theirs = [...this.top(other).def.abilities, ...this.sources(other).flatMap((c) => c.def.inherited)];
      for (const ab of theirs) if (lv(ab)) for (const s of ab.statics) if (s.kind === 'group') {
        const mine = other.owner === st.owner;
        if (s.f && !this.matches(st, s.f)) continue;
        if (s.sameName && this.top(other).def.name !== this.top(st).def.name) continue;
        if (s.side === 'opp' && !mine && this.shielded(st, other.owner)) continue; // isn't affected by the opponent's effects
        if ((s.side === 'mine' && mine) || (s.side === 'opp' && !mine)) out.push({ s, src: other, self: false });
      }
    }
    return out.filter(({ s, src }) => !s.cond || this.condMet(src.owner, s.cond, src));
  }
  dp(st) {
    const top = this.top(st); if (top.def.dp == null) return 0;
    let v = top.def.dp;
    for (const { s } of this.statics(st)) v += s.dp || 0;
    for (const t of st.temp) v += t.dp || 0;
    return Math.max(0, v);
  }
  kw(st) {
    const k = { sa: 0 };
    const addK = (o) => { for (const [n, v] of Object.entries(o || {})) { if (n === 'sa') k.sa += v; else k[n] = v; } };
    addK(this.top(st).def.kw);
    for (const c of this.sources(st)) addK(c.def.inhKw);
    // Re-entry (a static's condition asks for this stack's keywords while they're being worked out): base keywords only.
    if (!this._kwBusy.has(st)) {
      this._kwBusy.add(st);
      try { for (const { s } of this.statics(st)) addK(s.kw); } finally { this._kwBusy.delete(st); }
    }
    for (const t of st.temp) addK(t.kw);
    return k;
  }
  // Is this stack out of reach of `by`'s effects? (isn't affected by the opponent's effects; <Progress> while attacking)
  shielded(st, by) {
    if (!st || !by || st.owner === by) return false;
    const k = this.kw(st);
    return !!(k.unaffected || (k.progress && this.curAttack?.st === st));
  }
  // [Once Per Turn] / [Twice Per Turn]
  canUse(ab, key) { const lim = ab.twice ? 2 : ab.once ? 1 : Infinity; return (this.usedOnce.get(key) || 0) < lim; }
  markUsed(ab, key) { if (ab.once || ab.twice) this.usedOnce.set(key, (this.usedOnce.get(key) || 0) + 1); }
  // The turn player's things first, then the other player's (simultaneous effects resolve in that order).
  byTurnOrder(list, ownerOf = (x) => x.owner) { return [...list.filter((x) => ownerOf(x) === this.active), ...list.filter((x) => ownerOf(x) !== this.active)]; }
  checks(st) { return Math.max(0, 1 + this.kw(st).sa); }

  condMet(pl, c, st, ctx) {
    if (!c) return true;
    const o = this.opp(pl);
    switch (c.k) {
      case 'haveTamer': return pl.field.some((s) => this.top(s).def.isTamer && (!c.color || this.top(s).def.colors.includes(c.color)));
      case 'mySec': return (c.max == null || pl.security.length <= c.max) && (c.min == null || pl.security.length >= c.min);
      case 'oppSec': return (c.max == null || o.security.length <= c.max) && (c.min == null || o.security.length >= c.min);
      case 'mem': return this.mem(pl) <= c.max;
      case 'sources': return !!st && st.cards.length - 1 >= c.min;
      case 'myDigimon': return pl.field.filter((s) => this.isDigimon(s)).length >= c.min;
      case 'oppDigimon': return o.field.filter((s) => this.isDigimon(s)).length >= c.min;
      case 'myTurn': return c.not ? this.active !== pl : this.active === pl;
      case 'hand': return (c.max == null || pl.hand.length <= c.max) && (c.min == null || pl.hand.length >= c.min);
      case 'srcHas': return !!st && this.sources(st).some((x) => this.cardFits(x.def, c.f));
      case 'fieldCount': { const n = (c.side === 'opp' ? o : pl).field.filter((x) => this.matches(x, c.f, pl, st)).length; return (c.min == null || n >= c.min) && (c.max == null || n <= c.max); }
      case 'memMin': return this.mem(pl) >= c.min;
      case 'oppMemMin': return -this.mem(pl) >= c.min;
      case 'totalSec': return pl.security.length + o.security.length <= c.max;
      case 'selfNameIs': return !!st && this.top(st).def.name.toLowerCase() === c.name.toLowerCase();
      case 'selfColors': return !!st && this.top(st).def.colors.filter((x) => x !== 'Colorless').length >= c.min;
      case 'selfNameOrTrait': return !!st && (this.top(st).def.name.toLowerCase().includes(c.name) || this.top(st).def.traits.some((t) => t.includes(c.trait)));
      case 'noneDeleted': return !this.memo?.deletedN;
      case 'haveName': { const has = pl.field.some((s) => this.top(s).def.name.toLowerCase().includes(c.name)); return c.not ? !has : has; }
      case 'trashTrait': return pl.trash.some((x) => (!c.type || x.def.type === c.type) && x.def.traits.some((t) => t.includes(c.trait)));
      case 'subjectLevel': return !!ctx?.subject && (this.top(ctx.subject).def.level || 0) >= c.min;
      case 'noSources': return !!st && st.cards.length <= 1;
      case 'dna': return !!ctx?.dna;
      case 'selfTrait': return !!st && this.top(st).def.traits.some((t) => t.includes(c.trait));
      case 'selfName': return !!st && this.top(st).def.name.toLowerCase().includes(c.name);
      case 'selfNameAny': return !!st && c.names.some((n) => this.top(st).def.name.toLowerCase().includes(n));
      case 'selfTraitAny': return !!st && this.top(st).def.traits.some((t) => c.traits.some((x) => t.includes(x)));
      case 'selfText': return !!st && c.any.some((x) => this.cardText(this.top(st).def).includes(x));
      case 'selfSuspended': return !!st && (c.not ? !st.suspended : !!st.suspended);
      case 'oppTrash': return o.trash.length >= c.min;
      case 'oppHand': return (c.min == null || o.hand.length >= c.min) && (c.max == null || o.hand.length <= c.max);
      case 'oppNoUnsuspended': return !o.field.some((x) => this.isDigimon(x) && !x.suspended);
      case 'selfLevel': return !!st && this.top(st).def.level === c.level;
      case 'selfKw': return !!st && !!this.kw(st)[c.kw];
      case 'mySecEq': return pl.security.length === c.n;
      case 'myTrash': return pl.trash.length >= c.min;
      default: return true;
    }
  }

  // ---------- moving cards ----------
  async draw(pl, n = 1) {
    for (let i = 0; i < n; i++) { const c = pl.deck.pop(); if (!c) return false; pl.hand.push(c); }
    this.io.changed?.(); return true;
  }
  // Tokens leave the game instead of going to the trash (or anywhere else).
  overflow(st) { for (const c of st.cards) if (c.def.kw?.overflow) { this.gainMem(st.owner, -c.def.kw.overflow); this.log(`${c.def.name}: Overflow — ${st.owner.name} loses ${c.def.kw.overflow} memory.`); } }
  trashStack(st) { this.overflow(st); const pl = st.owner; pl.field = pl.field.filter((x) => x !== st); if (pl.breeding === st) pl.breeding = null; for (const c of st.cards) if (!c.def.token) pl.trash.push(c); }
  // Text of a card for "[X] in its text": name and every effect.
  // Is this card anywhere in its owner's zones? (null if it's in limbo, e.g. revealed and not yet placed)
  whereIs(c) {
    const pl = c.owner;
    for (const z of ['deck', 'hand', 'trash', 'security', 'eggs']) if (pl[z].includes(c)) return z;
    if (pl.breeding?.cards.includes(c)) return 'breeding';
    if (this.allStacks().some((st) => st.cards.includes(c))) return 'field';
    return null;
  }
  cardText(def) { return [def.name, def.main, def.inheritedText, def.securityText].join(' ').toLowerCase(); }

  // ---------- setup and turns ----------
  async start() {
    for (const pl of this.players) {
      await this.draw(pl, 5);
      if (await pl.ctrl.mulligan?.(this, pl)) {
        pl.deck.push(...pl.hand.splice(0)); shuffle(pl.deck, this.rng); await this.draw(pl, 5);
        this.log(`${pl.name} redraws their opening hand.`);
      }
    }
    for (const pl of this.players) { for (let i = 0; i < 5; i++) { const c = pl.deck.pop(); if (c) pl.security.push(c); } }
    if (this.testSetup) await this.testSetup(this); // Dev → Test this card: put the card in hand, set memory
    this.log(`${this.active.name} goes first.`, 'turn');
    this.io.changed?.();
  }
  async run() {
    await this.start();
    let guard = 0;
    while (!this.winner && guard++ < 200) await this.takeTurn();
    if (!this.winner) { this.winner = null; this.reason = 'turn limit'; }
    return this.winner;
  }
  lose(pl, why) { if (this.winner) return; this.winner = this.opp(pl); this.reason = why; this.log(`${this.winner.name} wins — ${why}.`, 'win'); this.io.changed?.(); }
  win(pl, why) { this.lose(this.opp(pl), why); }

  async takeTurn() {
    const pl = this.active; const o = this.opp(pl);
    this.turn++; this.phase = 'unsuspend'; this.usedOnce = new Map();
    this.log(`Turn ${this.turn}: ${pl.name}`, 'turn');
    const locks = this.allStacks().filter((x) => this.liveStatics(x).some((s) => s.kind === 'noUnsuspend'));
    for (const st of pl.field) if (!locks.some((l) => l !== st)) st.suspended = false;
    for (const st of o.field) if (this.kw(st).reboot) st.suspended = false;
    await this.triggerTiming(pl, 'startOfYourTurn');
    if (this.winner) return;
    await this.triggerTiming(o, 'startOfOppTurn');
    if (this.winner) return;
    this.phase = 'draw';
    const skipDraw = this.turn === 1;
    if (!skipDraw) { if (!pl.deck.length) return this.lose(pl, `${pl.name} can't draw`); await this.draw(pl, 1); }
    this.phase = 'breeding'; this.io.changed?.();
    await this.breedingPhase(pl);
    if (this.winner) return;
    this.phase = 'main'; this.io.changed?.();
    await this.triggerTiming(pl, 'startOfMain');
    for (let loops = 0; loops < 3 && !this.winner; loops++) {
      await this.mainPhase(pl);
      if (this.winner) return;
      await this.overclock(pl);
      await this.vortex(pl);
      if (this.winner) return;
      await this.triggerTiming(pl, 'endOfYourTurn');
      if (this.winner) return;
      await this.triggerTiming(o, 'endOfOppTurn');
      if (this.winner) return;
      await this.endOfAllTurnsDelay();
      if (this.mem(pl) < 0) break; // memory came back during the end of turn: keep going
    }
    // Effects "for the turn" end now; effects "until the end of your opponent's turn" end after the next turn.
    for (const st of this.allStacks()) st.temp = st.temp.filter((t) => t.expires > this.turn);
    pl.firstTurnDone = true;
    this.active = o;
    if (this.mem(o) < 0) this.setMem(o, 0);
  }
  // <Overclock ([Trait] Trait)>: at the end of your turn, by deleting 1 of your Tokens or other [Trait] Digimon, this Digimon attacks a player without suspending.
  async overclock(pl) {
    for (const st of [...pl.field]) {
      const tr = this.kw(st).overclock; if (!tr || this.winner || !pl.field.includes(st)) continue;
      const fodder = pl.field.filter((x) => x !== st && this.isDigimon(x) && (this.top(x).def.token || this.top(x).def.traits.some((t) => t.includes(tr))));
      if (!fodder.length || !(await pl.ctrl.confirm(this, pl, `Overclock: delete one of your Digimon so ${this.top(st).def.name} attacks?`, { kind: 'overclock' }))) continue;
      const f = await pl.ctrl.chooseTarget(this, pl, fodder, 'Overclock: delete which?', { kind: 'sacrifice', side: 'mine' }); if (!f) continue;
      await this.deleteStack(f, { effect: true, by: pl }); if (!pl.field.includes(st) || this.winner) continue;
      const was = st.suspended; await this.attack(pl, st, 'player'); st.suspended = was;
    }
  }
  // <Vortex>: at the end of your turn this Digimon may attack an opponent's Digimon, even the turn it was played.
  async vortex(pl) {
    for (const st of [...pl.field]) {
      if (this.winner || !pl.field.includes(st) || !this.kw(st).vortex) continue;
      const acts = this.attackActs(pl, st, { anyTurn: true, digimonOnly: true }); if (!acts.length) continue;
      if (!(await pl.ctrl.confirm(this, pl, `Vortex: ${this.top(st).def.name} may attack one of your opponent's Digimon. Attack?`, { kind: 'vortex' }))) continue;
      const a = await pl.ctrl.chooseAction(this, pl, [...acts, { type: 'pass', label: "Don't attack" }], { kind: 'vortex' });
      if (a && a.type === 'attack' && acts.includes(a)) await this.attack(pl, a.st, a.target);
      await this.checkDeaths();
    }
  }
  // <Blitz>: when played or digivolved, if the opponent has 1 or more memory, this Digimon may attack right away.
  async blitz(pl, st) {
    if (this.winner || this.active !== pl || this.curAttack || !pl.field.includes(st) || this.mem(pl) >= 0) return;
    const acts = this.attackActs(pl, st); if (!acts.length) return;
    if (!(await pl.ctrl.confirm(this, pl, `Blitz: ${this.top(st).def.name} may attack now. Attack?`, { kind: 'blitz' }))) return;
    const a = await pl.ctrl.chooseAction(this, pl, [...acts, { type: 'pass', label: "Don't attack" }], { kind: 'blitz' });
    if (a && a.type === 'attack' && acts.includes(a)) { this.log(`${this.top(st).def.name} attacks with Blitz!`); await this.attack(pl, a.st, a.target); await this.checkDeaths(); }
  }
  // Attacks one Digimon can make now (anyTurn: ignore "entered this turn"; digimonOnly: no attacks on the player).
  attackActs(pl, st, { anyTurn = false, digimonOnly = false } = {}) {
    const acts = []; const top = this.top(st);
    if (!pl.field.includes(st) || !this.isDigimon(st) || st.suspended || top.def.dp == null) return acts;
    if (!(anyTurn || st.enteredTurn < this.turn || this.kw(st).rush)) return acts;
    if (!digimonOnly && !st.temp.some((t) => t.noAttackPlayer)) acts.push({ type: 'attack', st, target: 'player', label: `Attack with ${top.def.name}` });
    const any = this.kw(st).attackUnsuspended;
    for (const t of this.opp(pl).field) if ((t.suspended || any) && this.isDigimon(t)) acts.push({ type: 'attack', st, target: t, label: `${top.def.name} attacks ${this.top(t).def.name}` });
    return acts;
  }
  // "[End of All Turns] <Delay>" Options placed in the battle area.
  async endOfAllTurnsDelay() {
    for (const pl of this.players) for (const st of [...pl.field]) {
      const top = this.top(st); if (!top.def.isOption || st.enteredTurn >= this.turn) continue;
      const i = top.def.abilities.findIndex((ab) => ab.delay && ab.timings.includes('endOfAllTurns')); if (i < 0) continue;
      const ab = top.def.abilities[i];
      if (!(await pl.ctrl.confirm(this, pl, `${top.def.name}: <Delay> — trash it to use its effect?`, { kind: 'delay', effect: ab.effects[0] }))) continue;
      pl.field = pl.field.filter((x) => x !== st); pl.trash.push(top); this.log(`${pl.name} trashes ${top.def.name} (<Delay>).`);
      await this.runAbility(pl, { ...ab, effects: ab.effects.map((e) => ({ ...e, optional: false })) }, null, top, {});
    }
  }
  async breedingPhase(pl) {
    const opts = ['skip'];
    if (!pl.breeding && pl.eggs.length) opts.unshift('hatch');
    if (pl.breeding && this.top(pl.breeding).def.dp != null) opts.unshift('move');
    if (opts.length === 1) return;
    const ch = await pl.ctrl.breeding(this, pl, opts);
    if (ch === 'hatch') { const egg = pl.eggs.pop(); pl.breeding = this.newStack([egg], pl); this.log(`${pl.name} hatches ${egg.def.name}.`); this.io.fx?.('hatch', pl.breeding); }
    else if (ch === 'move') { const st = pl.breeding; pl.breeding = null; pl.field.push(st); this.log(`${pl.name} moves ${this.top(st).def.name} to the battle area.`); this.io.fx?.('move', st); this.io.changed?.(); await this.pace('breed'); await this.triggerOn(st, 'whenMoving'); await this.fireEvent('moved', st); return; }
    this.io.changed?.(); await this.pace('breed');
  }
  async mainPhase(pl) {
    let guard = 0;
    while (!this.winner && this.mem(pl) >= 0 && guard++ < 80) {
      this.io.checkpoint?.();
      const acts = this.legalActions(pl);
      const a = await pl.ctrl.chooseAction(this, pl, acts);
      if (!a || a.type === 'pass') { this.setMem(pl, -3); this.log(`${pl.name} passes.`); break; }
      await this.doAction(pl, a);
      await this.checkDeaths();
      this.io.changed?.();
    }
  }

  // ---------- legal actions ----------
  optionColorsOk(pl, def) {
    if (def.ignoreColorTamer && pl.field.some((s) => this.top(s).def.isTamer && this.top(s).def.name.toLowerCase().includes(def.ignoreColorTamer))) return true;
    if (def.ignoreColorCond && this.condMet(pl, def.ignoreColorCond, null)) return true;
    if (def.ignoreColor && pl.field.some((s) => this.top(s).def.traits.some((t) => t.includes(def.ignoreColor)))) return true;
    const have = new Set([...pl.field, ...(pl.breeding ? [pl.breeding] : [])].flatMap((s) => this.top(s).def.colors));
    return def.colors.every((c) => c === 'Colorless' || have.has(c));
  }
  digivolveTargets(pl, card) {
    const out = [];
    for (const st of [...pl.field, ...(pl.breeding ? [pl.breeding] : [])]) {
      const t = this.top(st).def; if (!(t.isDigimon || t.isEgg) || t.token) continue;
      for (const e of card.def.evo) {
        if (this.evoFits(t, e) && (!e.srcName || this.sources(st).some((c) => c.def.name.toLowerCase().includes(e.srcName)))) { out.push({ st, cost: e.cost }); break; }
      }
    }
    return out;
  }
  // Does the Digimon card `t` meet one digivolution requirement `e` (colour + level, or a special "[Digivolve] …" one)?
  evoFits(t, e) {
    if (!e.special && !e.name) return t.level === e.level && t.colors.some((c) => String(e.color).split(/[\s/]+/).includes(c));
    const nm = t.name.toLowerCase(); const has = (x) => t.traits.some((y) => y.includes(x));
    if (e.name && nm !== e.name.toLowerCase()) return false;
    if (!e.name && e.level == null && e.minLevel == null && !e.nameIncl && !e.nameAny && !e.textIncl && !e.colors && !e.trait && !e.traitAny) return false;
    if (e.level != null && t.level !== e.level) return false;
    if (e.minLevel != null && !((t.level || 0) >= e.minLevel)) return false;
    if (e.trait && !has(e.trait)) return false;
    if (e.traitAny && !e.traitAny.some(has)) return false;
    if (e.notTrait && has(e.notTrait)) return false;
    if (e.nameIncl && !nm.includes(e.nameIncl)) return false;
    if (e.nameAny && !e.nameAny.some((x) => nm.includes(x))) return false;
    if (e.textIncl && !this.cardText(t).includes(e.textIncl)) return false;
    if (e.colors && !t.colors.some((c) => e.colors.includes(c))) return false;
    if (e.colorCount != null && t.colors.filter((c) => c !== 'Colorless').length !== e.colorCount) return false;
    if (e.minCost != null && !((t.playCost ?? -1) >= e.minCost)) return false;
    if (e.maxCost != null && !((t.playCost ?? 99) <= e.maxCost)) return false;
    return true;
  }
  // "[Your Turn] When this Digimon would digivolve into a card with the [X] trait, reduce the digivolution cost by 1."
  evoReduction(st, card) {
    let n = 0; const used = []; const owner = st.owner;
    const live = (ab) => ab.timings.includes('allTurns') || (ab.timings.includes('yourTurn') && this.active === owner) || (ab.timings.includes('oppTurn') && this.active !== owner);
    const top = this.top(st);
    const list = [];
    top.def.abilities.forEach((ab, i) => { if (ab.evoReduce) list.push({ ab, key: `${st.uid}:${top.uid}:r${i}` }); });
    for (const c of this.sources(st)) c.def.inherited.forEach((ab, i) => { if (ab.evoReduce) list.push({ ab, key: `${st.uid}:${c.uid}:ir${i}` }); });
    for (const { ab, key } of list) if (live(ab) && this.canUse(ab, key) && this.cardFits(card.def, ab.evoReduce.f)) { n += ab.evoReduce.n; used.push({ ab, key }); }
    return { n, used };
  }
  // One side of a [DNA Digivolve] requirement: a name ("[Chimera]") or a filter ("Red Lv.4", "Lv.6 w/[X] in name").
  dnaSide(pl, dna, side) {
    const f = side === 'a' ? dna.fa : dna.fb; const name = dna[side];
    return pl.field.filter((x) => { const t = this.top(x).def; return t.isDigimon && !t.token && (f ? this.evoFits(t, { ...f, special: true }) : t.name.toLowerCase() === name.toLowerCase()); });
  }
  legalActions(pl) {
    const acts = [];
    for (const c of pl.hand) {
      const d = c.def;
      if ((d.isDigimon || d.isTamer) && d.playCost != null) {
        acts.push({ type: 'play', card: c, cost: d.playCost, label: `Play ${d.name} (${d.playCost})` });
        if (d.playReduce && this.candidates(pl, d.playReduce.who, null).length) { const cost = Math.max(0, d.playCost - d.playReduce.n); acts.push({ type: 'play', card: c, cost, reduce: 'delete', label: `Play ${d.name} (${cost}) by deleting one of your Digimon` }); }
        if (d.playReduceTrash) { const n = Math.min(d.playReduceTrash.max, d.playCost, this.reduceTrashCards(pl, d.playReduceTrash).length); if (n) acts.push({ type: 'play', card: c, cost: d.playCost - n, reduce: 'trash', n, label: `Play ${d.name} (${d.playCost - n}) by returning ${n} card${n > 1 ? 's' : ''} from your trash` }); }
      }
      if (d.isDigimon) for (const t of this.digivolveTargets(pl, c)) { const r = this.evoReduction(t.st, c); const cost = Math.max(0, t.cost - r.n); acts.push({ type: 'digivolve', card: c, st: t.st, cost, reduceKeys: r.used, label: `Digivolve ${this.top(t.st).def.name} → ${d.name} (${cost})` }); }
      if (d.isOption && d.playCost != null && this.optionColorsOk(pl, d)) { const cost = d.optionReduce ? Math.max(0, d.playCost - this.opp(pl).field.filter((x) => this.isDigimon(x)).length) : d.playCost; acts.push({ type: 'option', card: c, cost, label: `Use ${d.name} (${cost})` }); }
      // [DNA Digivolve] [A] + [B]: two of your Digimon become this card
      for (const dna of d.dnas || (d.dna ? [d.dna] : [])) {
        const A = this.dnaSide(pl, dna, 'a'); const B = this.dnaSide(pl, dna, 'b');
        if (A.length && B.some((b) => A.some((x) => x !== b))) acts.push({ type: 'dna', card: c, dna, cost: dna.cost, label: `DNA digivolve ${dna.a} + ${dna.b} → ${d.name} (${dna.cost})` });
      }
      if (d.assembly && d.playCost != null && this.assemblyCards(pl, d.assembly).length === d.assembly.count) acts.push({ type: 'play', card: c, cost: Math.max(0, d.playCost - d.assembly.n), reduce: 'assembly', label: `Play ${d.name} (${Math.max(0, d.playCost - d.assembly.n)}) with Assembly` });
    }
    for (const st of pl.field) {
      const top = this.top(st);
      acts.push(...this.attackActs(pl, st));
      // <Delay> Options placed in the battle area: trash it (not on the turn it was placed) for its effect.
      if (top.def.isOption && st.enteredTurn < this.turn) top.def.abilities.forEach((ab, i) => { if (ab.delay && ab.timings.includes('main')) acts.push({ type: 'delay', st, index: i, label: `${top.def.name}: <Delay> ${ab.effects.map(describe).join(', ')}` }); });
      top.def.abilities.forEach((ab, i) => {
        if (!ab.timings.includes('main') || top.def.isOption) return;
        if (!this.canUse(ab, `${st.uid}:${top.uid}:${i}`)) return;
        if (ab.effects.some((e) => e.cond?.costSuspendSelf) && st.suspended) return;
        acts.push({ type: 'activate', st, index: i, label: `${top.def.name}: ${abilityLabel(ab)} ${ab.text.slice(0, 40)}` });
      });
    }
    acts.push({ type: 'pass', label: 'Pass turn' });
    return acts;
  }

  async doAction(pl, a) {
    if (a.type === 'dna') return this.dnaDigivolve(pl, a.card, null, a.cost, a.dna);
    if (a.type === 'play' && a.reduce === 'assembly') {
      const under = this.assemblyCards(pl, a.card.def.assembly); pl.trash = pl.trash.filter((x) => !under.includes(x));
      const st = await this.playFromHand(pl, a.card, a.cost); if (st) { st.cards.unshift(...under); this.log(`Assembly: ${under.map((x) => x.def.name).join(', ')} go under ${a.card.def.name}.`); }
      return st;
    }
    if (a.type === 'play' && a.reduce === 'delete') {
      const d = a.card.def; const [t] = await this.pick(pl, { ...d.playReduce.who, upTo: false }, null, `${d.name}: delete one of your Digimon to reduce the cost`, 'sacrifice');
      if (!t) return; await this.deleteStack(t, { effect: true, by: pl }); return this.playFromHand(pl, a.card, a.cost);
    }
    if (a.type === 'play' && a.reduce === 'trash') {
      const back = this.reduceTrashCards(pl, a.card.def.playReduceTrash).slice(0, a.n);
      for (const c of back) { pl.trash = pl.trash.filter((x) => x !== c); pl.deck.unshift(c); }
      this.log(`${pl.name} returns ${back.length} card${back.length > 1 ? 's' : ''} from the trash to the bottom of the deck.`);
      return this.playFromHand(pl, a.card, a.cost);
    }
    if (a.type === 'delay') {
      const top = this.top(a.st); const ab = top.def.abilities[a.index];
      pl.field = pl.field.filter((x) => x !== a.st); pl.trash.push(top); this.log(`${pl.name} trashes ${top.def.name} (<Delay>).`);
      return this.runAbility(pl, { ...ab, unhandled: ab.unhandled }, null, top, {});
    }
    if (a.type === 'play') return this.playFromHand(pl, a.card, a.cost);
    if (a.type === 'digivolve') { for (const { ab, key } of a.reduceKeys || []) this.markUsed(ab, key); return this.digivolve(pl, a.card, a.st, a.cost); }
    if (a.type === 'option') return this.useOption(pl, a.card, a.cost);
    if (a.type === 'attack') return this.attack(pl, a.st, a.target);
    if (a.type === 'activate') { const top = this.top(a.st); const ab = top.def.abilities[a.index]; this.markUsed(ab, `${a.st.uid}:${top.uid}:${a.index}`); return this.runAbility(pl, ab, a.st, top, {}); }
  }
  // Assembly: N Digimon cards from the trash with one of the traits and different levels.
  assemblyCards(pl, as) {
    const out = []; const levels = new Set();
    for (const c of pl.trash) if (c.def.isDigimon && !levels.has(c.def.level) && c.def.traits.some((t) => as.traitAny.some((x) => t.includes(x)))) { out.push(c); levels.add(c.def.level); if (out.length === as.count) break; }
    return out;
  }
  // DNA digivolution: both stacks go under the new card, which is unsuspended; draw 1; [When Digivolving] knows it was DNA.
  async dnaDigivolve(pl, card, pair, cost, dna = card.def.dna) {
    const d = card.def; let a = pair?.[0]; let b = pair?.[1];
    if (!a) {
      const Ball = this.dnaSide(pl, dna, 'b');
      const A = this.dnaSide(pl, dna, 'a').filter((x) => Ball.some((y) => y !== x));
      a = A.length > 1 ? await pl.ctrl.chooseTarget(this, pl, A, `DNA: choose your ${dna.a}`, { kind: 'buff', side: 'mine' }) : A[0];
      if (!A.includes(a)) a = A[0];
      const B = Ball.filter((x) => x !== a);
      b = B.length > 1 ? await pl.ctrl.chooseTarget(this, pl, B, `DNA: choose your ${dna.b}`, { kind: 'buff', side: 'mine' }) : B[0];
      if (!B.includes(b)) b = B[0];
    }
    if (!a || !b) return;
    pl.hand = pl.hand.filter((x) => x !== card); if (cost) this.gainMem(pl, -cost);
    const cards = Array.isArray(b) ? [...a.cards, ...b, card] : [...a.cards, ...b.cards, card];
    if (!Array.isArray(b)) pl.field = pl.field.filter((x) => x !== b);
    a.cards = cards; a.suspended = false;
    pl.stats.digivolves++; pl.stats.maxLevel = Math.max(pl.stats.maxLevel, d.level || 0);
    this.log(`${pl.name} DNA digivolves into ${d.name}${cost ? ` for ${cost}` : ''}.`); this.io.fx?.('digivolve', a); this.io.changed?.();
    await this.draw(pl, 1); await this.pace('digivolve');
    await this.triggerOn(a, 'whenDigivolving', { dna: true });
    await this.fireEvent('digivolve', a);
    return a;
  }
  // Card filters used by plays and returns from the hand or trash.
  cardFits(d, f = {}) {
    if (f.anyOf) return f.anyOf.some((x) => this.cardFits(d, x));
    if (f.type && d.type !== f.type) return false;
    if (f.maxLevel != null && !((d.level || 0) <= f.maxLevel)) return false;
    if (f.minLevel != null && !((d.level || 0) >= f.minLevel)) return false;
    if (f.level != null && d.level !== f.level) return false;
    if (f.color && !d.colors.includes(f.color)) return false;
    if (f.maxCost != null && !((d.playCost ?? 99) <= f.maxCost)) return false;
    if (f.trait && !d.traits.some((t) => t.includes(f.trait))) return false;
    if (f.traitAny && !d.traits.some((t) => f.traitAny.some((x) => t.includes(x)))) return false;
    if (f.name && d.name.toLowerCase() !== f.name) return false;
    if (f.names && !f.names.includes(d.name.toLowerCase())) return false;
    if (f.nameAny && !f.nameAny.some((n) => d.name.toLowerCase().includes(n))) return false;
    if (f.nameIncl && !d.name.toLowerCase().includes(f.nameIncl)) return false;
    if (f.types && !f.types.includes(d.type)) return false;
    if (f.textIncl && !this.cardText(d).includes(f.textIncl.toLowerCase())) return false;
    if (f.traitAll && !f.traitAll.every((x) => d.traits.some((t) => t.includes(x)))) return false;
    if (f.hasInherited && !String(d.inheritedText || '').trim()) return false;
    if (f.colorCount != null && d.colors.filter((c) => c !== 'Colorless').length !== f.colorCount) return false;
    return true;
  }
  reduceTrashCards(pl, r) { return pl.trash.filter((c) => c.def.traits.some((t) => t.includes(r.trait)) || this.cardText(c.def).includes(r.textIncl)); }
  async playFromHand(pl, card, cost, free = false) {
    pl.hand = pl.hand.filter((c) => c !== card);
    if (!free) this.gainMem(pl, -cost);
    return this.putIntoPlay(pl, card, free ? ' without paying the cost' : ` for ${cost}`, { byEffect: false });
  }
  async putIntoPlay(pl, card, how = '', { byEffect = true } = {}) {
    if (byEffect && pl.noEffectPlayUntil >= this.turn && card.def.isDigimon) { this.log(`${pl.name} can't play Digimon by effects right now.`); if (!card.def.token) pl.trash.push(card); return null; }
    const st = this.newStack([card], pl); pl.field.push(st);
    this.log(`${pl.name} plays ${card.def.name}${how}.`); this.io.fx?.('play', st); this.io.changed?.();
    await this.pace('play');
    await this.triggerOn(st, 'onPlay');
    await this.fireEvent('played', st, null, { byEffect });
    if (this.kw(st).blitz) await this.blitz(pl, st);
    return st;
  }
  async digivolve(pl, card, st, cost, free = false) {
    pl.hand = pl.hand.filter((c) => c !== card);
    if (!free) this.gainMem(pl, -cost);
    const from = this.top(st).def.name;
    st.cards.push(card);
    pl.stats.digivolves++; pl.stats.maxLevel = Math.max(pl.stats.maxLevel, card.def.level || 0);
    this.log(`${pl.name} digivolves ${from} into ${card.def.name}${free ? '' : ` for ${cost}`}.`); this.io.fx?.('digivolve', st); this.io.changed?.();
    await this.draw(pl, 1);
    await this.pace('digivolve');
    if (pl.breeding === st) return st; // effects don't activate in the breeding area
    const blockWD = this.allStacks().some((x) => this.liveStatics(x).some((s) => s.kind === 'noWD' && s.level === card.def.level));
    if (blockWD) this.log(`${card.def.name}'s [When Digivolving] effects don't activate.`); else await this.triggerOn(st, 'whenDigivolving');
    await this.fireEvent('digivolve', st);
    if (this.kw(st).blitz) await this.blitz(pl, st);
    return st;
  }
  async useOption(pl, card, cost) {
    pl.hand = pl.hand.filter((c) => c !== card);
    this.gainMem(pl, -cost);
    this.log(`${pl.name} uses ${card.def.name}.`); this.io.fx?.('option', card);
    await this.pace('play');
    let placed = false;
    for (const ab of card.def.abilities) if (ab.timings.includes('main') && !ab.delay) { const r = await this.runAbility(pl, ab, null, card, {}); if (r?.placed) placed = true; }
    await this.fireEvent('option', null, pl);
    if (!placed) pl.trash.push(card); this.io.changed?.();
  }

  // ---------- attacking ----------
  async attack(pl, st, target) {
    try { await this.attackInner(pl, st, target); } finally { st.temp = st.temp.filter((t) => !t.attack); this.curAttack = null; }
    if (pl.field.includes(st) && !this.winner) { await this.triggerOn(st, 'endOfAttack'); await this.checkDeaths(); }
  }
  async attackInner(pl, st, target) {
    const o = this.opp(pl);
    if (!this.kw(st).noSuspend) st.suspended = true;
    this.curAttack = { st, target };
    const name = this.top(st).def.name;
    this.log(`${name} attacks ${target === 'player' ? o.name : this.top(target).def.name}!`, 'combat'); this.io.fx?.('attack', st, target);
    await this.pace('attack');
    // <Alliance>: suspend 1 of your other Digimon; this one gets its DP and <Security A. +1> for the attack.
    if (this.kw(st).alliance) {
      const helpers = pl.field.filter((x) => x !== st && !x.suspended && this.isDigimon(x));
      if (helpers.length && await pl.ctrl.confirm(this, pl, `Alliance: suspend another Digimon to add its DP and <Security A. +1> to ${name}?`, { kind: 'alliance' })) {
        const h = await pl.ctrl.chooseTarget(this, pl, helpers, `${name}: Alliance — choose a Digimon to suspend`, { kind: 'buff', side: 'mine' });
        if (h) { h.suspended = true; const add = this.dp(h); st.temp.push({ dp: add, kw: { sa: 1 }, expires: this.turn, attack: true }); this.log(`${this.top(h).def.name} joins the attack (Alliance): +${add} DP and <Security A. +1>.`); }
      }
    }
    // <Raid>: switch the attack to the opponent's unsuspended Digimon with the highest DP.
    if (this.kw(st).raid) {
      const un = o.field.filter((x) => !x.suspended && this.isDigimon(x) && !this.shielded(x, pl)); const top = Math.max(...un.map((x) => this.dp(x)));
      const best = un.filter((x) => this.dp(x) === top);
      if (best.length && best[0] !== target && await pl.ctrl.confirm(this, pl, `Raid: attack ${this.top(best[0]).def.name} (${top} DP) instead?`, { kind: 'raid', dp: top, mine: this.dp(st) })) { target = best[0]; this.curAttack.target = target; this.log(`${this.top(st).def.name} raids ${this.top(target).def.name}!`, 'combat'); }
    }
    await this.triggerOn(st, 'whenAttacking');
    await this.fireEvent('attack', st, null, { target });
    if (this.curAttack?.st === st && this.curAttack.target !== target) target = this.curAttack.target;
    await this.checkDeaths();
    if (!pl.field.includes(st) || this.winner) return;
    if (target !== 'player' && !o.field.includes(target)) { this.log('The attack target is gone.'); return; }
    await this.counterTiming(o, st);
    if (!pl.field.includes(st) || this.winner) return;
    if (this.curAttack?.st === st && this.curAttack.target !== target) target = this.curAttack.target;
    if (target !== 'player' && !o.field.includes(target)) { this.log('The attack target is gone.'); return; }
    // Block. <Collision>: all the opponent's Digimon gain <Blocker> for this attack, and they must block if able.
    const collision = !!this.kw(st).collision;
    const blockers = o.field.filter((b) => b !== target && !b.suspended && this.isDigimon(b) && (this.kw(b).blocker || (collision && !this.shielded(b, pl))));
    if (blockers.length) {
      let b = await o.ctrl.chooseBlocker(this, o, st, target, blockers, { forced: collision });
      if (collision && !blockers.includes(b)) {
        b = blockers.length > 1 ? await o.ctrl.chooseTarget(this, o, blockers, `Collision: ${name} forces a block — choose a blocker`, { kind: 'block', side: 'mine' }) : blockers[0];
        if (!blockers.includes(b)) b = blockers[0];
      }
      if (b && blockers.includes(b)) {
        b.suspended = true; target = b;
        this.log(`${this.top(b).def.name} blocks!`, 'combat'); this.io.fx?.('block', b, st);
        await this.pace('block'); await this.fireEvent('block', b); await this.fireEvent('switched', b, o);
      }
    }
    if (!pl.field.includes(st)) return;
    if (target === 'player') {
      const n = this.checks(st);
      if (!o.security.length) { if (n > 0) this.win(pl, `${name} broke through with no security left`); return; }
      for (let i = 0; i < n && pl.field.includes(st) && o.security.length && !this.winner; i++) await this.securityCheck(pl, st);
      return;
    }
    const defender = target;
    const deletedTarget = await this.battle(st, defender);
    if (deletedTarget && pl.field.includes(st) && this.kw(st).piercing && o.security.length) { this.log(`${name} pierces through!`); await this.securityCheck(pl, st); }
  }
  // Counter timing: the attacked player may use one [Counter] effect per attack (<Blast Digivolve> first, then any
  // other [Counter] ability on their field or in their hand).
  async counterTiming(o, attacker) {
    for (const c of [...o.hand].filter((x) => x.def.blast)) {
      const ts = this.digivolveTargets(o, c).map((t) => t.st).filter((t) => o.field.includes(t));
      if (!ts.length || !(await o.ctrl.confirm(this, o, `Blast Digivolve into ${c.def.name}?`, { kind: 'blast' }))) continue;
      const t = await o.ctrl.chooseTarget(this, o, ts, `Blast Digivolve: which Digimon becomes ${c.def.name}?`, { kind: 'buff', side: 'mine' });
      if (t) { await this.digivolve(o, c, t, 0, true); return true; }
    }
    const opts = [];
    for (const st of o.field) for (const it of this.abilitiesOf(st, 'counter')) if (it.ab.effects.length && !it.ab.effects.some((e) => e.type === 'blast')) opts.push({ ...it, st, from: 'field' });
    for (const c of o.hand) {
      if (c.def.blast) continue;
      c.def.abilities.forEach((ab, i) => {
        if (!ab.timings.includes('counter') || !ab.effects.length || ab.effects.some((e) => e.type === 'blast')) return;
        // A [Counter] Option is used from the hand (pay its cost, colours must match); other cards activate from the hand.
        if (c.def.isOption && (!this.optionColorsOk(o, c.def) || c.def.playCost == null)) return;
        opts.push({ ab, card: c, key: `hand:${c.uid}:${i}`, st: null, from: 'hand' });
      });
    }
    for (const it of opts) {
      if (this.winner || !this.canUse(it.ab, it.key)) continue;
      if (it.from === 'hand' && !o.hand.includes(it.card)) continue;
      if (it.st && !o.field.includes(it.st)) continue;
      const cost = it.from === 'hand' && it.card.def.isOption ? it.card.def.playCost : 0;
      if (!(await o.ctrl.confirm(this, o, `[Counter] ${it.card.def.name}: ${it.ab.text.slice(0, 80)}${cost ? ` (cost ${cost})` : ''}?`, { kind: 'counter', effect: it.ab.effects[0] }))) continue;
      this.markUsed(it.ab, it.key);
      if (cost) { o.hand = o.hand.filter((x) => x !== it.card); this.gainMem(o, -cost); this.log(`${o.name} uses ${it.card.def.name} ([Counter]).`); }
      else this.log(`${it.card.def.name}: [Counter].`);
      const r = await this.runAbility(o, it.ab, it.st, it.card, { counter: true, attacker });
      if (cost && !r?.placed) o.trash.push(it.card);
      await this.checkDeaths();
      return true;
    }
    return false;
  }
  // Returns true if the defender was deleted.
  async battle(a, d) {
    const da = this.dp(a); const dd = this.dp(d);
    const kA = this.kw(a); const kD = this.kw(d);
    let delA; let delD;
    if (kA.iceclad || kD.iceclad) {
      // <Iceclad>: compare digivolution cards instead of DP; a tie means both lose.
      const na = a.cards.length - 1; const nd = d.cards.length - 1;
      this.log(`Battle (Iceclad — digivolution cards): ${this.top(a).def.name} (${na}) vs ${this.top(d).def.name} (${nd}).`, 'combat');
      delA = na <= nd; delD = nd <= na;
    } else {
      this.log(`Battle: ${this.top(a).def.name} (${da}) vs ${this.top(d).def.name} (${dd}).`, 'combat');
      delA = da <= dd; delD = dd <= da;
    }
    const list = []; if (delD) list.push({ st: d, why: { battle: true, by: a } }); if (delA) list.push({ st: a, why: { battle: true, by: d } });
    const gone = await this.deleteMany(list);
    const goneD = delD && gone.get(d); const goneA = delA && gone.get(a);
    if (goneD && a.owner.field.includes(a)) await this.fireEvent('battleWin', a);
    if (goneA && d.owner.field.includes(d)) await this.fireEvent('battleWin', d);
    // <Retaliation>: when only this Digimon is deleted in battle, the Digimon it battled is deleted too.
    if (goneA && !goneD && kA.retaliation && d.owner.field.includes(d)) { this.log(`${this.top(a).def.name}'s Retaliation takes ${this.top(d).def.name} down too.`); await this.deleteStack(d, { effect: true, by: a.owner, retaliation: true }); }
    if (goneD && !goneA && kD.retaliation && a.owner.field.includes(a)) { this.log(`${this.top(d).def.name}'s Retaliation takes ${this.top(a).def.name} down too.`); await this.deleteStack(a, { effect: true, by: d.owner, retaliation: true }); }
    return !d.owner.field.includes(d);
  }
  async securityCheck(pl, st) {
    const o = this.opp(pl);
    const card = o.security.pop(); if (!card) return;
    pl.stats.checks++;
    await this.fireEvent('secRemoved', null, o);
    this.log(`Security check: ${card.def.name} (${card.def.type}).`, 'combat'); this.io.fx?.('security', card, st); this.io.changed?.();
    await this.pace('security');
    let placed = false; const prevAfter = this._secAfter; const after = this._secAfter = [];
    for (const ab of card.def.abilities) if (ab.timings.includes('security')) {
      const r = await this.runAbility(o, ab, null, card, { security: true });
      if (r?.placed) placed = true;
    }
    if (card.def.isDigimon && card.def.dp != null && pl.field.includes(st)) {
      const da = this.dp(st); const ds = Math.max(0, card.def.dp + pl.field.reduce((n, x) => n + this.liveStatics(x).filter((q) => q.kind === 'secDp' && (!q.cond || this.condMet(pl, q.cond, x))).reduce((a, q) => a + q.dp, 0), 0));
      this.log(`Security battle: ${this.top(st).def.name} (${da}) vs ${card.def.name} (${ds}).`, 'combat');
      if (da <= ds) {
        if (this.kw(st).jamming) this.log(`${this.top(st).def.name} has Jamming and survives.`);
        else await this.deleteStack(st, { battle: true, security: true });
      }
    }
    this._secAfter = prevAfter;
    // "[Security] At the end of the battle, play this card without paying the cost."
    for (const c of after) if (!this.whereIs(c) && !this.winner) await this.putIntoPlay(o, c, ' from security');
    if (!placed) o.trash.push(card);
    this.io.changed?.();
  }

  // ---------- deletion ----------
  async deleteStack(st, why = {}) { const r = await this.deleteMany([{ st, why }]); return !!r.get(st); }
  // Ways to avoid deletion (the controller decides). True if the Digimon is saved.
  async saveFromDeletion(st, why = {}) {
    const pl = st.owner; const k = this.kw(st); const name = this.top(st).def.name;
    if (k.armorPurge && st.cards.length > 1 && await pl.ctrl.confirm(this, pl, `Armor Purge: trash ${name} to save the Digimon under it?`, { kind: 'save' })) { const c = st.cards.pop(); pl.trash.push(c); this.cardLeft(c, pl); this.log(`${name} uses Armor Purge.`); return true; }
    if (k.evade && !st.suspended && await pl.ctrl.confirm(this, pl, `Evade: suspend ${name} instead of deleting it?`, { kind: 'save' })) { st.suspended = true; this.log(`${name} evades.`); return true; }
    // <Barrier>: any battle, security battles included (the attacker trashes its own top security card).
    if (k.barrier && why.battle && pl.security.length && await pl.ctrl.confirm(this, pl, `Barrier: trash your top security card to save ${name}?`, { kind: 'save' })) { pl.trash.push(pl.security.pop()); this.log(`${name} uses Barrier.`); await this.fireEvent('secRemoved', null, pl); return true; }
    if (k.fragment && st.cards.length - 1 >= k.fragment && await pl.ctrl.confirm(this, pl, `Fragment: trash ${k.fragment} of ${name}'s digivolution cards so it isn't deleted?`, { kind: 'save' })) {
      const srcs = this.sources(st);
      let gone = await pl.ctrl.chooseCards(this, pl, srcs, `${name}: Fragment — trash ${k.fragment} digivolution card${k.fragment > 1 ? 's' : ''}`, { min: k.fragment, max: k.fragment, kind: 'discard' });
      gone = (gone || []).filter((c) => srcs.includes(c));
      if (gone.length !== k.fragment) gone = srcs.slice(0, k.fragment);
      st.cards = st.cards.filter((c) => !gone.includes(c)); pl.trash.push(...gone); for (const c of gone) this.cardLeft(c, pl);
      this.log(`${name} uses Fragment (${gone.map((c) => c.def.name).join(', ')} trashed).`); return true;
    }
    // <Scapegoat>: when this Digimon would be deleted other than by your effects, delete 1 of your other Digimon instead.
    if (k.scapegoat && !(why.effect && why.by === pl)) {
      const list = pl.field.filter((x) => x !== st && this.isDigimon(x));
      if (list.length && await pl.ctrl.confirm(this, pl, `Scapegoat: delete another of your Digimon so ${name} isn't deleted?`, { kind: 'save' })) {
        const pick = await pl.ctrl.chooseTarget(this, pl, list, `${name}: Scapegoat — delete which?`, { kind: 'sacrifice', side: 'mine' });
        if (pick && list.includes(pick)) { this.log(`${name} uses Scapegoat: ${this.top(pick).def.name} is deleted instead.`); await this.deleteStack(pick, { effect: true, by: pl }); return true; }
      }
    }
    // <Decoy (X)>: when another of your [X] Digimon would be deleted by an opponent's effect, delete this Digimon instead.
    if (why.effect && why.by && why.by !== pl && this.isDigimon(st)) {
      const top = this.top(st).def;
      const fits = (v) => v === true || (Array.isArray(v) && v.some((x) => fits(x))) || (typeof v === 'string' && (top.colors.some((c) => c.toLowerCase() === v.toLowerCase()) || top.traits.some((t) => t.includes(v.toLowerCase())) || top.name.toLowerCase().includes(v.toLowerCase())));
      for (const x of pl.field.filter((y) => y !== st && this.isDigimon(y) && this.kw(y).decoy && fits(this.kw(y).decoy))) {
        if (!(await pl.ctrl.confirm(this, pl, `Decoy: delete ${this.top(x).def.name} so ${name} isn't deleted?`, { kind: 'save' }))) continue;
        this.log(`${this.top(x).def.name} uses Decoy for ${name}.`);
        if (await this.deleteStack(x, { effect: true, by: pl })) return true;
      }
    }
    return this.preventLeave(st);
  }
  // Delete several Digimon at once (battles, 0 DP): the turn player's first. Their [On Deletion] effects resolve after
  // every one has left, the turn player's first. Returns Map(stack → deleted?).
  async deleteMany(list) {
    const res = new Map(); const done = [];
    for (const { st, why = {} } of this.byTurnOrder(list, (x) => x.st.owner)) {
      const pl = st.owner;
      if (res.get(st) || !pl.field.includes(st)) { if (!res.has(st)) res.set(st, false); continue; }
      if (await this.saveFromDeletion(st, why) || !pl.field.includes(st)) { res.set(st, false); continue; }
      await this.fireEvent('leave', st);
      if (!pl.field.includes(st)) { res.set(st, false); continue; }
      const k = this.kw(st); const hadSources = st.cards.length > 1; const top = this.top(st);
      this.log(`${top.def.name} is deleted.`, 'delete'); this.io.fx?.('delete', st);
      this.opp(pl).stats.deleted++;
      // [On Deletion] effects (the top card's and inherited ones) still resolve after it leaves.
      const abs = this.abilitiesOf(st, 'onDeletion').map((x) => ({ ...x, st }));
      this.trashStack(st); this.io.changed?.();
      res.set(st, true); done.push({ st, pl, k, hadSources, top, abs });
    }
    if (!done.length) return res;
    await this.pace('delete');
    for (const p of this.byTurnOrder(this.players, (x) => x)) {
      const mine = done.filter((d) => d.pl === p);
      const items = await this.orderTriggers(p, mine.flatMap((d) => d.abs));
      for (const { ab, st, card, key } of items) {
        if (this.winner) break;
        if (!this.canUse(ab, key)) continue; this.markUsed(ab, key);
        await this.runAbility(p, ab, st, card, { deleted: true });
      }
    }
    for (const { st } of done) await this.fireEvent('deleted', st);
    for (const { pl, k, hadSources, top } of done) {
      if (k.save && pl.trash.includes(top)) await this.saveUnder(pl, top);
      if (k.fortitude && hadSources && pl.trash.includes(top)) { pl.trash = pl.trash.filter((c) => c !== top); this.log(`${top.def.name} returns with Fortitude.`); await this.putIntoPlay(pl, top, ' (Fortitude)'); }
    }
    return res;
  }
  // <Save>: you may place this card (from the trash) under one of your Tamers.
  async saveUnder(pl, card) {
    const tamers = pl.field.filter((x) => this.top(x).def.isTamer);
    if (!tamers.length || !pl.trash.includes(card)) return;
    if (!(await pl.ctrl.confirm(this, pl, `Save: place ${card.def.name} under one of your Tamers?`, { kind: 'saveCard' }))) return;
    const t = tamers.length > 1 ? await pl.ctrl.chooseTarget(this, pl, tamers, `Save: place ${card.def.name} under which Tamer?`, { kind: 'buff', side: 'mine' }) : tamers[0];
    if (!t || !tamers.includes(t)) return;
    pl.trash = pl.trash.filter((x) => x !== card); t.cards.unshift(card);
    this.log(`${card.def.name} is placed under ${this.top(t).def.name} (Save).`);
  }
  // A card left a stack (De-Digivolve, Armor Purge, stripped source, …): <Overflow> costs its owner memory.
  cardLeft(c, pl) { if (c?.def.kw?.overflow) { this.gainMem(pl, -c.def.kw.overflow); this.log(`${c.def.name}: Overflow — ${pl.name} loses ${c.def.kw.overflow} memory.`); } }
  // "[All Turns] [Once Per Turn] When this Digimon would leave the battle area, by deleting 1 of your other [X], it doesn't leave."
  async preventLeave(st) {
    const pl = st.owner; const top = this.top(st);
    const abs = [];
    top.def.abilities.forEach((ab, i) => { if (ab.saveLeave) abs.push({ ab, key: `${st.uid}:${top.uid}:L${i}` }); });
    for (const c of this.sources(st)) c.def.inherited.forEach((ab, i) => { if (ab.saveLeave) abs.push({ ab, key: `${st.uid}:${c.uid}:iL${i}` }); });
    for (const { ab, key } of abs) {
      if (!this.canUse(ab, key)) continue;
      if (ab.saveLeave.textIncl && !this.cardText(top.def).includes(ab.saveLeave.textIncl)) continue;
      const list = this.candidates(pl, { ...ab.saveLeave.who, f: { ...ab.saveLeave.who.f, other: true } }, st);
      if (!list.length) continue;
      if (!(await pl.ctrl.confirm(this, pl, `${top.def.name} would leave the battle area. Delete another Digimon so it stays?`, { kind: 'save' }))) continue;
      const pick = await pl.ctrl.chooseTarget(this, pl, list, `${top.def.name}: delete one of your Digimon so it stays`, { kind: 'sacrifice', side: 'mine' });
      if (!pick) continue;
      this.markUsed(ab, key);
      this.log(`${top.def.name} stays: ${this.top(pick).def.name} is deleted instead.`);
      await this.deleteStack(pick, { effect: true, by: pl });
      return true;
    }
    return false;
  }
  async checkDeaths() {
    for (let i = 0; i < 5; i++) {
      const dead = this.allStacks().filter((st) => this.isDigimon(st) && this.top(st).def.dp != null && this.dp(st) <= 0);
      if (!dead.length) return;
      await this.deleteMany(dead.map((st) => ({ st, why: { dp0: true } })));
    }
  }

  // ---------- triggers ----------
  abilitiesOf(st, timing) {
    const out = [];
    const top = this.top(st);
    top.def.abilities.forEach((ab, i) => { if (ab.timings.includes(timing) && !ab.event) out.push({ ab, card: top, key: `${st.uid}:${top.uid}:${i}` }); });
    if (!['onPlay', 'whenDigivolving', 'whenMoving'].includes(timing)) for (const c of this.sources(st)) c.def.inherited.forEach((ab, i) => { if (ab.timings.includes(timing) && !ab.event) out.push({ ab, card: c, key: `${st.uid}:${c.uid}:i${i}` }); });
    st.temp.forEach((t, i) => { if (t.grantAb?.timings.includes(timing)) out.push({ ab: t.grantAb, card: top, key: `${st.uid}:g${i}` }); });
    return out;
  }
  async triggerOn(st, timing, ctx = {}) {
    const items = await this.orderTriggers(st.owner, this.abilitiesOf(st, timing).map((x) => ({ ...x, st })));
    for (const { ab, card, key } of items) {
      if (this.winner) return;
      if (!st.owner.field.includes(st) && timing !== 'onDeletion') return;
      if (!this.canUse(ab, key)) continue; this.markUsed(ab, key);
      await this.runAbility(st.owner, ab, st, card, ctx);
    }
  }
  async triggerTiming(pl, timing) {
    const items = await this.orderTriggers(pl, pl.field.flatMap((st) => this.abilitiesOf(st, timing).map((x) => ({ ...x, st }))));
    for (const { ab, st, card, key } of items) {
      if (this.winner) return;
      if (!pl.field.includes(st)) continue;
      if (!this.canUse(ab, key)) continue; this.markUsed(ab, key);
      await this.runAbility(pl, ab, st, card, {});
    }
  }
  // 2+ abilities of one player that trigger at the same moment: that player picks the order
  // (ctrl.chooseOrder(g, pl, [{ label, cardName, types }]) → indices in resolve order; nothing/invalid → default order).
  async orderTriggers(pl, items) {
    if (items.length < 2 || !pl.ctrl.chooseOrder) return items;
    let ord;
    try { ord = await pl.ctrl.chooseOrder(this, pl, items.map(({ ab, card }) => ({ label: `${abilityLabel(ab)} ${ab.text}`.trim(), cardName: card.def.name, types: ab.effects.map((e) => e.type) }))); }
    catch { return items; }
    if (!Array.isArray(ord)) return items;
    const seen = new Set(); const out = [];
    for (const i of ord) if (Number.isInteger(i) && i >= 0 && i < items.length && !seen.has(i)) { seen.add(i); out.push(items[i]); }
    items.forEach((it, i) => { if (!seen.has(i)) out.push(it); }); // anything left out keeps its default place at the end
    return out;
  }
  // [Your Turn] When one of your Digimon digivolves, … — abilities waiting for an event.
  // Everything that triggers is collected first; the turn player's abilities resolve before the opponent's.
  async fireEvent(ev, subject, actor, info = {}) {
    const trig = new Map(this.players.map((p) => [p, []]));
    for (const st of this.byTurnOrder(this.allStacks())) {
      const live = (ab) => ab.timings.includes('allTurns') || (ab.timings.includes('yourTurn') && this.active === st.owner) || (ab.timings.includes('oppTurn') && this.active !== st.owner);
      const list = [];
      const top = this.top(st);
      const is = (ab) => (ab.event === ev || ab.events?.includes(ev)) && live(ab);
      top.def.abilities.forEach((ab, i) => { if (is(ab)) list.push({ ab, card: top, key: `${st.uid}:${top.uid}:e${i}` }); });
      for (const c of this.sources(st)) c.def.inherited.forEach((ab, i) => { if (is(ab)) list.push({ ab, card: c, key: `${st.uid}:${c.uid}:ie${i}` }); });
      for (const { ab, card, key } of list) {
        const w = ab.eventWho || {};
        const owner = subject ? subject.owner : actor;
        if (w.self && subject !== st) continue;
        if (w.mine && owner !== st.owner) continue;
        if (w.opp && owner === st.owner) continue;
        if (w.other && subject === st) continue;
        if (w.byEffect && !info.byEffect) continue;
        if (w.atPlayer && info.target !== 'player') continue;
        if (w.myAttack && !(this.curAttack && this.curAttack.st === st)) continue;
        if (w.atDigimon && (!info.target || info.target === 'player')) continue;
        if (w.minLevel && !(subject && (this.top(subject).def.level || 0) >= w.minLevel)) continue;
        if (w.hasSources && !(subject && subject.cards.length > 1)) continue;
        if (w.traitAny && !(subject && this.top(subject).def.traits.some((t) => w.traitAny.some((x) => t.includes(x))))) continue;
        if (w.sameName && !(subject && this.top(subject).def.name === top.def.name)) continue;
        if (w.nameIncl && !(subject && this.top(subject).def.name.toLowerCase().includes(w.nameIncl))) continue;
        if (w.trait && !(subject && this.top(subject).def.traits.some((t) => t.includes(w.trait)))) continue;
        if (!this.canUse(ab, key)) continue;
        trig.get(st.owner).push({ ab, card, key, st });
      }
    }
    for (const p of this.byTurnOrder(this.players, (x) => x)) {
      const items = await this.orderTriggers(p, trig.get(p));
      for (const { ab, card, key, st } of items) {
        if (this.winner) return;
        if (!this.canUse(ab, key)) continue;
        if (!st.owner.field.includes(st)) continue;
        this.markUsed(ab, key);
        await this.runAbility(st.owner, ab, st, card, { subject });
      }
    }
  }

  // ---------- running effects ----------
  async runAbility(pl, ab, st, card, ctx) {
    const res = {};
    try { this.io.ability?.(pl, ab, card, st, ctx); } catch { /* UI hook is cosmetic */ }
    if (ab.unhandled?.length) await this.io.manual?.(pl, card, ab, st);
    if (!ab.effects.length) return res;
    // Each ability gets its own scratch memo, so an effect fired in the middle of another one can't wipe the outer
    // ability's revealed cards / trashed counts; the outer memo comes back afterwards.
    const outer = this.memo; this.memo = { revealed: [] };
    try { await this.runEffects(pl, ab, st, card, ctx, res); }
    finally {
      // Revealed cards nothing else placed go to the bottom of the deck instead of vanishing.
      const left = (this.memo.revealed || []).filter((c) => !this.whereIs(c));
      if (left.length) { for (const c of left) c.owner.deck.unshift(c); this.log(`${left.map((c) => c.def.name).join(', ')} ${left.length > 1 ? 'go' : 'goes'} to the bottom of the deck.`); }
      this.memo = outer;
    }
    return res;
  }
  async runEffects(pl, ab, st, card, ctx, res) {
    for (const e of ab.effects) {
      if (this.winner) break;
      if (e.cond) {
        if (e.cond.costSuspendSelf) { if (!st || st.suspended || !pl.field.includes(st)) break; }
        if (e.cond.k && !this.condMet(pl, e.cond, st, ctx)) break;
      }
      if (e.optional && !(await pl.ctrl.confirm(this, pl, `${card.def.name}: ${describe(e)}?`, { kind: 'optional', effect: e }))) break;
      if (e.cond?.costSuspendSelf) st.suspended = true;
      const r = await this.effect(pl, e, st, card, ctx);
      if (r?.placed) res.placed = true;
      if (r?.stop) break;
      await this.checkDeaths();
      this.io.changed?.();
    }
  }
  matches(st, f, viewer, source) {
    const top = this.top(st).def;
    if (f.kind === 'digimon' && !this.isDigimon(st)) return false;
    if (f.kind === 'any' && !(this.isDigimon(st) || top.isTamer)) return false;
    if (f.colorsAny && !f.colorsAny.some((c) => top.colors.includes(c))) return false;
    if (f.traitAny && !top.traits.some((t) => f.traitAny.some((x) => t.includes(x)))) return false;
    if (f.hasSources && st.cards.length <= 1) return false;
    if (f.maxLevelDeleted && !((top.level || 0) <= (this.memo?.deletedLevel ?? -1))) return false;
    if (f.kwAny && !f.kwAny.some((k) => this.kw(st)[k])) return false;
    if (f.maxCostPer && viewer) { const extra = viewer.field.filter((x) => this.top(x).def.name.toLowerCase().includes(f.maxCostPer.name)).length * f.maxCostPer.n; if (!((top.playCost ?? 0) <= (f.maxCost ?? 0) + extra)) return false; }
    if (f.kind === 'tamer' && !top.isTamer) return false;
    if (f.other && st === source) return false;
    if (f.suspended && !st.suspended) return false;
    if (f.unsuspended && st.suspended) return false;
    if (f.maxDp != null && this.dp(st) > f.maxDp) return false;
    if (f.maxDpSelf && !(source && this.allStacks().includes(source) && this.dp(st) <= this.dp(source))) return false;
    if (f.minDp != null && this.dp(st) < f.minDp) return false;
    if (f.level != null && top.level !== f.level) return false;
    if (f.maxLevel != null && !(top.level <= f.maxLevel)) return false;
    if (f.minLevel != null && !(top.level >= f.minLevel)) return false;
    if (f.maxCost != null && !(top.playCost <= f.maxCost)) return false;
    if (f.color && !top.colors.includes(f.color)) return false;
    if (f.trait && !top.traits.some((t) => t.includes(f.trait))) return false;
    if (f.nameIncl && !top.name.toLowerCase().includes(f.nameIncl)) return false;
    if (f.noSources && st.cards.length > 1) return false;
    return true;
  }
  candidates(pl, w, source) {
    const fields = w.side === 'any' ? [...pl.field, ...this.opp(pl).field] : (w.side === 'opp' ? this.opp(pl) : pl).field;
    let list = fields.filter((st) => !this.shielded(st, pl)).filter((st) => this.matches(st, w.f.maxCostPer ? { ...w.f, maxCost: undefined } : w.f, pl, source) && (!w.f.maxCostPer || this.matches(st, { maxCostPer: w.f.maxCostPer, maxCost: w.f.maxCost }, pl, source)));
    if (w.f.pick) {
      const key = /Dp/.test(w.f.pick) ? (s) => this.dp(s) : /Cost/.test(w.f.pick) ? (s) => this.top(s).def.playCost ?? 0 : (s) => this.top(s).def.level || 0;
      const best = list.reduce((b, s) => (b == null ? key(s) : /lowest/.test(w.f.pick) ? Math.min(b, key(s)) : Math.max(b, key(s))), null);
      list = list.filter((s) => key(s) === best);
    }
    return list;
  }
  async pick(pl, w, source, prompt, kind) {
    const list = this.candidates(pl, w, source);
    if (w.all) return list;
    if (!list.length) return [];
    const out = [];
    for (let i = 0; i < w.count && list.length; i++) {
      const s = await pl.ctrl.chooseTarget(this, pl, list.filter((x) => !out.includes(x)), prompt, { optional: w.upTo, kind, side: w.side });
      if (!s) break; out.push(s);
      if (out.length >= list.length) break;
    }
    return out;
  }
  async effect(pl, e, st, card, ctx) {
    const o = this.opp(pl); const name = card.def.name;
    const expires = (d) => this.turn + (d === 'oppTurn' && this.active === pl ? 1 : 0);
    switch (e.type) {
      case 'noop': return;
      case 'draw': await this.draw(pl, e.n); this.log(`${pl.name} draws ${e.n}.`); return;
      case 'memory': this.gainMem(pl, e.n); this.log(`${pl.name} ${e.n >= 0 ? 'gains' : 'loses'} ${Math.abs(e.n)} memory.`); return;
      case 'setMemory': if (this.mem(pl) < e.n) { this.setMem(pl, e.n); this.log(`${pl.name}'s memory is set to ${e.n}.`); } return;
      case 'discard': {
        const n = Math.min(e.n, pl.hand.length); this.memo.trashed = 0; if (!n) return;
        const cs = await pl.ctrl.chooseCards(this, pl, pl.hand, e.upTo ? `Trash up to ${n} card${n > 1 ? 's' : ''} from your hand` : `Trash ${n} card${n > 1 ? 's' : ''} from your hand`, { min: e.upTo ? 0 : n, max: n, kind: 'discard' });
        for (const c of cs) { pl.hand = pl.hand.filter((x) => x !== c); pl.trash.push(c); }
        this.memo.trashed = cs.length; if (!cs.length) return;
        this.log(`${pl.name} trashes ${cs.map((c) => c.def.name).join(', ')}.`);
        await this.fireEvent('handTrash', null, pl); return;
      }
      case 'memPerTrashed': { const k = (this.memo.trashed || 0) * e.n; if (k) { this.gainMem(pl, k); this.log(`${pl.name} ${k > 0 ? 'gains' : 'loses'} ${Math.abs(k)} memory.`); } return; }
      case 'forceAttack': {
        if (!st || !pl.field.includes(st) || st.suspended || !this.isDigimon(st) || this.winner) return;
        if (st.temp.some((t) => t.noAttackPlayer)) return;
        this.log(`${this.top(st).def.name} has to attack.`); await this.attack(pl, st, 'player'); return;
      }
      case 'grantAb': {
        const ts = e.self ? (st && st.owner.field.includes(st) ? [st] : []) : await this.pick(pl, e.who, st, `${name}: choose a Digimon`, e.who.side === 'opp' ? 'debuff' : 'buff');
        for (const t of ts) { t.temp.push({ grantAb: e.ab, expires: expires(e.dur) }); this.log(`${this.top(t).def.name} gains "${e.ab.text}".`); }
        return;
      }
      case 'oppDiscard': {
        const n = Math.min(e.n, o.hand.length); if (!n) return;
        const cs = await o.ctrl.chooseCards(this, o, o.hand, `Trash ${n} card${n > 1 ? 's' : ''} from your hand`, { min: n, max: n, kind: 'discard' });
        for (const c of cs) { o.hand = o.hand.filter((x) => x !== c); o.trash.push(c); }
        this.log(`${o.name} trashes ${cs.map((c) => c.def.name).join(', ')}.`); return;
      }
      case 'mill': for (let i = 0; i < e.n; i++) { const c = pl.deck.pop(); if (c) pl.trash.push(c); } return;
      case 'recovery': for (let i = 0; i < e.n; i++) { const c = pl.deck.pop(); if (c) pl.security.push(c); } this.log(`${pl.name} adds ${e.n} card${e.n > 1 ? 's' : ''} to their security stack.`); return;
      case 'trashSecurity': { let k = 0; for (let i = 0; i < e.n; i++) { const c = o.security.pop(); if (c) { k++; o.trash.push(c); this.log(`${name} trashes ${o.name}'s top security card (${c.def.name}).`); } } if (k) await this.fireEvent('secRemoved', null, o); return; }
      case 'delete': { const ts = await this.pick(pl, e.who, st, `${name}: choose a Digimon to delete`, 'delete'); let k = 0; for (const t of ts) if (await this.deleteStack(t, { effect: true, by: pl })) k++; this.memo.deletedN = (this.memo.deletedN || 0) + k; return; }
      case 'dp': {
        const ts = e.self ? (st && st.owner.field.includes(st) ? [st] : []) : await this.pick(pl, e.who, st, `${name}: choose a Digimon to get ${e.n > 0 ? '+' : ''}${e.n} DP`, e.n < 0 ? 'debuff' : 'buff');
        for (const t of ts) { t.temp.push({ dp: e.n, expires: expires(e.dur) }); this.log(`${this.top(t).def.name} gets ${e.n > 0 ? '+' : ''}${e.n} DP.`); }
        return;
      }
      case 'grant': {
        const ts = e.self ? (st && st.owner.field.includes(st) ? [st] : []) : await this.pick(pl, e.who, st, `${name}: choose a Digimon`, 'buff');
        for (const t of ts) { t.temp.push({ kw: e.kw, expires: expires(e.dur) }); this.log(`${this.top(t).def.name} gains ${kwText(e.kw)}.`); }
        return;
      }
      case 'suspend': { const ts = e.self ? [st] : await this.pick(pl, e.who, st, `${name}: choose a Digimon to suspend`, 'suspend'); for (const t of ts) if (t && !this.kw(t).noSuspend) { t.suspended = true; this.log(`${this.top(t).def.name} is suspended.`); await this.fireEvent('suspended', t); } return; }
      case 'unsuspend': { const ts = e.self ? [st] : await this.pick(pl, e.who, st, `${name}: choose a Digimon to unsuspend`, 'unsuspend'); for (const t of ts) if (t) { t.suspended = false; this.log(`${this.top(t).def.name} is unsuspended.`); } return; }
      case 'bounce': case 'bottom': {
        const ts = await this.pick(pl, e.who, st, `${name}: choose a Digimon to ${e.type === 'bounce' ? 'return to hand' : 'put at the bottom of the deck'}`, 'remove');
        for (const t of ts) {
          const owner = t.owner; const top = this.top(t);
          if (await this.preventLeave(t)) continue;
          owner.field = owner.field.filter((x) => x !== t);
          await this.fireEvent('leave', t);
          this.overflow(t);
          for (const c of this.sources(t)) owner.trash.push(c);
          if (top.def.token) { this.log(`${top.def.name} token leaves the game.`); continue; }
          if (e.type === 'bounce') owner.hand.push(top); else owner.deck.unshift(top);
          this.log(`${top.def.name} returns to ${e.type === 'bounce' ? `${owner.name}'s hand` : `the bottom of ${owner.name}'s deck`}.`);
        }
        return;
      }
      case 'deDigivolve': {
        const ts = await this.pick(pl, e.who, st, `${name}: choose a Digimon to de-digivolve`, 'debuff');
        for (const t of ts) for (let i = 0; i < e.n && t.cards.length > 1 && (this.top(t).def.level || 0) > 3; i++) { const c = t.cards.pop(); t.owner.trash.push(c); this.log(`${c.def.name} is trashed (De-Digivolve).`); this.cardLeft(c, t.owner); }
        return;
      }
      case 'reveal': { this.memo.revealed = []; for (let i = 0; i < e.n; i++) { const c = pl.deck.pop(); if (c) this.memo.revealed.push(c); } this.log(`${pl.name} reveals ${this.memo.revealed.map((c) => c.def.name).join(', ') || 'nothing'}.`); return; }
      case 'revealAdd': {
        const ok = (this.memo.revealed || []).filter((c) => this.cardFits(c.def, e.f));
        if (!ok.length) return;
        const cs = e.auto ? ok.slice(0, e.n) : await pl.ctrl.chooseCards(this, pl, ok, 'Add to your hand', { min: 0, max: e.n, kind: 'take' });
        for (const c of cs) { pl.hand.push(c); this.memo.revealed = this.memo.revealed.filter((x) => x !== c); this.log(`${pl.name} adds ${c.def.name} to their hand.`); }
        return;
      }
      case 'revealPlay': {
        for (let i = 0; i < e.n; i++) {
          const ok = (this.memo.revealed || []).filter((c) => (c.def.isDigimon || c.def.isTamer) && this.cardFits(c.def, e.f));
          if (!ok.length) return;
          const [c] = await pl.ctrl.chooseCards(this, pl, ok, 'Play without paying the cost', { min: 0, max: 1, kind: 'play' });
          if (!c || !ok.includes(c)) return;
          this.memo.revealed = this.memo.revealed.filter((x) => x !== c);
          await this.putIntoPlay(pl, c, ' without paying the cost');
        }
        return;
      }
      case 'revealRest': { for (const c of this.memo.revealed || []) (e.where === 'bottom' ? pl.deck.unshift(c) : e.where === 'top' ? pl.deck.push(c) : pl.trash.push(c)); this.memo.revealed = []; return; }
      case 'shuffleSec': shuffle(pl.security, this.rng); this.log(`${pl.name} shuffles their security stack.`); return;
      case 'mayAttack': {
        if (this.winner || this.active !== pl) return;
        const ts = e.self ? (st && pl.field.includes(st) ? [st] : []) : this.candidates(pl, e.who, st);
        const acts = ts.flatMap((t) => this.attackActs(pl, t, { digimonOnly: e.to === 'digimon' })).filter((a) => e.to !== 'player' || a.target === 'player');
        if (!acts.length) return;
        const a = await pl.ctrl.chooseAction(this, pl, [...acts, { type: 'pass', label: "Don't attack" }], { kind: 'mayAttack' });
        if (a && a.type === 'attack' && acts.includes(a)) { await this.attack(pl, a.st, a.target); await this.checkDeaths(); }
        return;
      }
      case 'playSelfAfterBattle': if (ctx.security && this._secAfter) { this._secAfter.push(card); return { placed: true }; } return;
      case 'playFree': {
        const zones = e.from === 'hand or trash' ? ['hand', 'trash'] : [e.from];
        if (e.from === 'sources' && !(st && pl.field.includes(st))) return;
        const zoneCards = (z) => (z === 'sources' ? this.sources(st) : pl[z]);
        const ok = zones.flatMap((z) => zoneCards(z).map((c) => ({ c, z }))).filter(({ c }) => c !== card && (c.def.isDigimon || c.def.isTamer) && this.cardFits(c.def, e.f));
        if (!ok.length) return;
        const picked = []; const levels = new Set();
        for (let i = 0; i < e.n; i++) {
          const left = ok.filter((x) => !picked.includes(x) && (!e.distinctLevels || !levels.has(x.c.def.level)));
          if (!left.length) break;
          const [c] = await pl.ctrl.chooseCards(this, pl, left.map((x) => x.c), e.reduce ? `Play with the cost reduced by ${e.reduce}` : 'Play without paying the cost', { min: 0, max: 1, kind: 'play' });
          if (!c) break; const it = left.find((x) => x.c === c); picked.push(it); levels.add(c.def.level);
        }
        for (const { c, z } of picked) {
          if (z === 'sources') { if (!st.cards.includes(c)) continue; st.cards = st.cards.filter((x) => x !== c); } else pl[z] = pl[z].filter((x) => x !== c);
          if (e.reduce != null) { const cost = Math.max(0, (c.def.playCost || 0) - e.reduce); this.gainMem(pl, -cost); await this.putIntoPlay(pl, c, ` from the ${z} for ${cost}`); }
          else await this.putIntoPlay(pl, c, ` from the ${z} without paying the cost`);
        }
        return;
      }
      case 'token': {
        for (let i = 0; i < e.n; i++) { const c = this.inst(tokenDef(e.name), pl); await this.putIntoPlay(pl, c, ' (token)'); }
        return;
      }
      case 'costDiscard': {
        const ok = pl.hand.filter((c) => c !== card && (!e.f.type || c.def.type === e.f.type) && (e.f.minLevel == null || (c.def.level || 0) >= e.f.minLevel) && (!e.f.traitAny || c.def.traits.some((t) => e.f.traitAny.some((x) => t.includes(x.toLowerCase())))));
        if (ok.length < e.n) { this.log(`${name}: nothing to trash, so the effect doesn't happen.`); return { stop: true }; }
        const cs = await pl.ctrl.chooseCards(this, pl, ok, `${name}: trash ${e.n} card${e.n > 1 ? 's' : ''} from your hand`, { min: e.n, max: e.n, kind: 'discard' });
        if (cs.length < e.n) return { stop: true };
        for (const c of cs) { pl.hand = pl.hand.filter((x) => x !== c); pl.trash.push(c); }
        this.log(`${pl.name} trashes ${cs.map((c) => c.def.name).join(', ')}.`);
        await this.fireEvent('handTrash', null, pl); return;
      }
      case 'recover': {
        const ok = pl.trash.filter((c) => this.cardFits(c.def, e.f));
        if (!ok.length) return;
        const cs = await pl.ctrl.chooseCards(this, pl, ok, `${name}: return to your hand`, { min: 0, max: e.n, kind: 'take' });
        for (const c of cs) { pl.trash = pl.trash.filter((x) => x !== c); pl.hand.push(c); this.log(`${c.def.name} returns to ${pl.name}'s hand.`); }
        return;
      }
      case 'costReturnTrash': {
        let pickCards = [];
        if (e.names) { for (const { n, name: nm } of e.names) { const have = pl.trash.filter((c) => c.def.name.toLowerCase() === nm.toLowerCase() && !pickCards.includes(c)).slice(0, n); if (have.length < n) { pickCards = null; break; } pickCards.push(...have); } }
        else { const ok = pl.trash.filter((c) => c.def.traits.some((t) => e.traitAny.some((x) => t.includes(x.toLowerCase())))); pickCards = ok.length >= e.n ? (await pl.ctrl.chooseCards(this, pl, ok, `${name}: return ${e.n} cards to the bottom of your deck`, { min: e.n, max: e.n, kind: 'discard' })) : null; }
        if (!pickCards || !pickCards.length) { this.log(`${name}: not enough cards in the trash.`); return { stop: true }; }
        for (const c of pickCards) { pl.trash = pl.trash.filter((x) => x !== c); pl.deck.unshift(c); }
        this.log(`${pl.name} returns ${pickCards.map((c) => c.def.name).join(', ')} to the bottom of the deck.`); return;
      }
      case 'returnOppLevels': {
        const by = new Map(); for (const c of o.trash) if (c.def.isDigimon && !by.has(c.def.level)) by.set(c.def.level, c);
        const cs = [...by.values()]; if (!cs.length) return;
        for (const c of cs) { o.trash = o.trash.filter((x) => x !== c); o.deck.push(c); }
        this.gainMem(pl, cs.length); this.log(`${pl.name} returns ${cs.length} card${cs.length > 1 ? 's' : ''} from ${o.name}'s trash to the top of their deck and gains ${cs.length} memory.`); return;
      }
      case 'costOppTrashTop': {
        const ok = o.trash.filter((c) => c.def.isDigimon); if (!ok.length) { this.log(`${name}: no Digimon card in ${o.name}'s trash.`); return { stop: true }; }
        const [c] = await pl.ctrl.chooseCards(this, pl, ok, `${name}: return a card from ${o.name}'s trash to the top of their deck`, { min: 1, max: 1, kind: 'take' });
        if (!c) return { stop: true }; o.trash = o.trash.filter((x) => x !== c); o.deck.push(c); this.log(`${c.def.name} goes back on top of ${o.name}'s deck.`); return;
      }
      case 'revealUnder': {
        const ok = (this.memo.revealed || []).filter((c) => c.def.traits.some((t) => t.includes(e.f.trait)));
        const targets = this.candidates(pl, e.who, st); if (!ok.length || !targets.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, ok, 'Place under one of your Digimon', { min: 0, max: 1, kind: 'take' }); if (!c) return;
        const t = targets.length > 1 ? await pl.ctrl.chooseTarget(this, pl, targets, 'Place it under which Digimon?', { kind: 'buff', side: 'mine' }) : targets[0]; if (!t) return;
        this.memo.revealed = this.memo.revealed.filter((x) => x !== c); t.cards.unshift(c); this.log(`${c.def.name} goes under ${this.top(t).def.name}.`); return;
      }
      case 'hatch': if (!pl.breeding && pl.eggs.length) { const egg = pl.eggs.pop(); pl.breeding = this.newStack([egg], pl); this.log(`${pl.name} hatches ${egg.def.name}.`); } return;
      case 'oppDiscardTo': {
        const n = Math.max(0, o.hand.length - e.n); this.memo.trashed = n; if (!n) return;
        const cs = await o.ctrl.chooseCards(this, o, o.hand, `Trash ${n} card${n > 1 ? 's' : ''} from your hand`, { min: n, max: n, kind: 'discard' });
        for (const c of cs) { o.hand = o.hand.filter((x) => x !== c); o.trash.push(c); }
        this.log(`${o.name} trashes ${cs.length} card${cs.length > 1 ? 's' : ''} from their hand.`); return;
      }
      case 'deleteTamersPer': {
        const k = Math.floor((this.memo.trashed || 0) / e.per);
        for (let i = 0; i < k; i++) { const ts = o.field.filter((x) => this.top(x).def.isTamer && !this.shielded(x, pl)); if (!ts.length) break; const t = await pl.ctrl.chooseTarget(this, pl, ts, `${name}: delete a Tamer`, { kind: 'delete', side: 'opp' }); if (t) await this.deleteStack(t, { effect: true, by: pl }); }
        return;
      }
      case 'noEffectPlay': o.noEffectPlayUntil = this.active === pl ? this.turn + 1 : this.turn; this.log(`${o.name} can't play Digimon by effects until the end of their turn.`); return;
      case 'redirect': {
        if (!this.curAttack || this.curAttack.st.owner === pl) return;
        if (e.self) { if (!st || !pl.field.includes(st) || this.curAttack.target === st) return; this.curAttack.target = st; this.log(`The attack is redirected to ${this.top(st).def.name}.`, 'combat'); await this.fireEvent('switched', st, pl); return; }
        const list = this.candidates(pl, e.who, st).filter((x) => x !== this.curAttack.target); if (!list.length) return;
        const t = await pl.ctrl.chooseTarget(this, pl, list, `${name}: the attack targets which of your Digimon?`, { kind: 'buff', side: 'mine' }); if (!t) return;
        this.curAttack.target = t; this.log(`The attack is redirected to ${this.top(t).def.name}.`, 'combat'); await this.fireEvent('switched', t, pl); return;
      }
      case 'handUnder': {
        if (!st || !pl.field.includes(st) || !pl.hand.length) return;
        const [c] = await pl.ctrl.chooseCards(this, pl, pl.hand, `${name}: place a card from your hand under this Digimon`, { min: 0, max: 1, kind: 'discard' }); if (!c) return;
        pl.hand = pl.hand.filter((x) => x !== c); st.cards.unshift(c); this.log(`${pl.name} places a card face down under ${name}.`); return;
      }
      case 'dnaTrash': {
        const into = pl.hand.filter((c) => c.def.isDigimon && c.def.name.toLowerCase().includes(e.into));
        const a = pl.field.filter((x) => this.top(x).def.name.toLowerCase() === e.field);
        const b = pl.trash.filter((c) => c.def.name.toLowerCase() === e.trash);
        if (!into.length || !a.length || !b.length) { this.log(`${name}: can't DNA digivolve right now.`); return; }
        const [c] = into.length > 1 ? await pl.ctrl.chooseCards(this, pl, into, 'DNA digivolve into…', { min: 1, max: 1, kind: 'play' }) : into;
        const fa = a.length > 1 ? await pl.ctrl.chooseTarget(this, pl, a, `Which ${e.field}?`, { kind: 'buff', side: 'mine' }) : a[0];
        if (!c || !fa) return; const tb = b[0]; pl.trash = pl.trash.filter((x) => x !== tb);
        await this.dnaDigivolve(pl, c, [fa, [tb]], 0); return;
      }
      case 'noAttackPlayer': {
        const ts = await this.pick(pl, e.who, st, `${name}: choose a Digimon that can't attack players`, 'debuff');
        for (const t of ts) { t.temp.push({ noAttackPlayer: true, expires: e.dur === 'oppTurn' && this.active === pl ? this.turn + 1 : this.turn }); this.log(`${this.top(t).def.name} can't attack players.`); }
        return;
      }
      case 'deleteTotal': {
        let left = e.n; const picked = [];
        for (;;) {
          const list = o.field.filter((t) => this.isDigimon(t) && !picked.includes(t) && (this.top(t).def.playCost ?? 0) <= left);
          if (!list.length) break;
          const t = await pl.ctrl.chooseTarget(this, pl, list, `${name}: delete Digimon with a total play cost up to ${e.n} (${left} left)`, { optional: true, kind: 'delete', side: 'opp' });
          if (!t) break; picked.push(t); left -= this.top(t).def.playCost ?? 0;
        }
        for (const t of picked) await this.deleteStack(t, { effect: true, by: pl });
        return;
      }
      case 'placeSelf': {
        if (!card.def.isOption) return;
        pl.hand = pl.hand.filter((x) => x !== card);
        const ps = this.newStack([card], pl); pl.field.push(ps); this.log(`${card.def.name} is placed in ${pl.name}'s battle area.`);
        return { placed: true };
      }
      case 'suspendAll': {
        for (const t of this.allStacks()) if (t !== st && (this.isDigimon(t) || this.top(t).def.isTamer)) t.suspended = true;
        this.log(`${name} suspends all other Digimon and Tamers.`); return;
      }
      case 'memPerSuspended': { const n = this.allStacks().filter((t) => t.suspended && (this.isDigimon(t) || this.top(t).def.isTamer)).length; const g = Math.floor(n / e.per) * e.n; if (g) { this.gainMem(pl, g); this.log(`${pl.name} gains ${g} memory.`); } return; }
      case 'secPerSuspended': { const n = Math.floor(this.allStacks().filter((t) => t.suspended && (this.isDigimon(t) || this.top(t).def.isTamer)).length / e.per); for (let i = 0; i < n; i++) { const c = o.security.pop(); if (c) { o.trash.push(c); this.log(`${name} trashes ${o.name}'s top security card.`); } } return; }
      case 'blast': return;
      // "[When Digivolving] <Blitz>" written as an effect
      case 'blitz': if (st) await this.blitz(pl, st); return;
      // "[On Deletion] <Save>" written as an effect: the deleted card may go under one of your Tamers
      case 'save': if (ctx.deleted) await this.saveUnder(pl, card); return;
      case 'costDelete': {
        const list = this.candidates(pl, e.who, st);
        if (!list.length) { this.log(`${name}: nothing to delete, so the effect doesn't happen.`); return { stop: true }; }
        const ts = await this.pick(pl, { ...e.who, upTo: false }, st, `${name}: choose a Digimon to delete`, 'sacrifice');
        if (!ts.length) return { stop: true };
        let gone = 0; for (const t of ts) { const lvl = this.top(t).def.level || 0; if (await this.deleteStack(t, { effect: true, by: pl })) { gone++; this.memo.deletedLevel = lvl; } }
        return gone ? undefined : { stop: true };
      }
      case 'digivolveInto': {
        if (!st || !pl.field.includes(st)) return;
        const lv = this.top(st).def.level || 0;
        const ok = pl.hand.filter((c) => c.def.isDigimon && c.def.name.toLowerCase().includes(e.name) && (e.ignore || (c.def.level || 0) === lv + 1));
        if (!ok.length) { this.log(`${name}: no ${e.name} to digivolve into.`); return; }
        const [c] = await pl.ctrl.chooseCards(this, pl, ok, `Digivolve ${this.top(st).def.name} into…`, { min: 1, max: 1, kind: 'play' });
        if (!c) return;
        let cost = e.free ? 0 : e.cost ?? (c.def.evo[0]?.cost ?? 0);
        // "reduce the digivolution cost" abilities (evoReduce) apply to effect digivolutions too
        if (!e.free && cost > 0) { const r = this.evoReduction(st, c); if (r.n) { cost = Math.max(0, cost - r.n); for (const { ab, key } of r.used) this.markUsed(ab, key); } }
        await this.digivolve(pl, c, st, cost, e.free);
        return;
      }
      case 'activateTiming': {
        if (!st || !pl.field.includes(st)) return;
        const top = this.top(st); const abs = top.def.abilities.filter((ab) => ab.timings.includes(e.timing));
        if (abs.length) await this.runAbility(pl, abs[0], st, top, {});
        return;
      }
      case 'stripSource': {
        const ts = await this.pick(pl, e.who, st, `${name}: choose a Digimon to lose a digivolution card`, 'debuff');
        for (const t of ts) { if (!t || t.cards.length < 2) continue; const [c] = t.cards.splice(e.where === 'top' ? t.cards.length - 2 : 0, 1); t.owner.trash.push(c); this.log(`${this.top(t).def.name} loses ${c.def.name} from under it.`); this.cardLeft(c, t.owner); }
        return;
      }
      case 'playSelf':
        if (ctx.security) { await this.putIntoPlay(pl, card, ' from security'); return { placed: true }; }
        // a granted "[On Deletion] Play this card without paying its cost.": the deleted card comes back
        if (ctx.deleted && pl.trash.includes(card) && card.def.isDigimon) { pl.trash = pl.trash.filter((x) => x !== card); await this.putIntoPlay(pl, card, ' from the trash without paying the cost'); }
        return;
      case 'activateMain': { let placed = false; for (const ab of card.def.abilities) if (ab.timings.includes('main') && !ab.delay) { const r = await this.runAbility(pl, ab, null, card, ctx); if (r?.placed) placed = true; } return placed ? { placed: true } : undefined; }
      case 'toHand': if (ctx.security) { pl.hand.push(card); this.log(`${card.def.name} goes to ${pl.name}'s hand.`); return { placed: true }; } return;
      default: this.log(`(${name}: "${e.type}" isn't automated yet.)`);
    }
  }
}

export function kwText(k) {
  return Object.entries(k || {}).filter(([n, v]) => v && !(n === 'sa' && v === 0)).map(([n, v]) => (n === 'sa' ? `<Security A. ${v > 0 ? '+' : ''}${v}>` : `<${n[0].toUpperCase()}${n.slice(1).replace(/([A-Z])/g, ' $1')}>`)).join(' ');
}
export function describe(e) {
  switch (e.type) {
    case 'draw': return `draw ${e.n}`;
    case 'memory': return `${e.n >= 0 ? 'gain' : 'lose'} ${Math.abs(e.n)} memory`;
    case 'delete': return 'delete a Digimon';
    case 'playFree': return `play a card from your ${e.from} for free`;
    case 'dp': return `${e.n > 0 ? '+' : ''}${e.n} DP`;
    default: return e.type;
  }
}
