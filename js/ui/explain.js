// Plain-English descriptions of parsed effects, so a fix can be checked for what it will actually do.
export function describeWho(w) {
  if (!w) return '?';
  const f = w.f || {}; const bits = [];
  if (f.other) bits.push('other'); if (f.suspended) bits.push('suspended'); if (f.unsuspended) bits.push('unsuspended');
  if (f.color) bits.push(f.color.toLowerCase());
  if (f.level != null) bits.push(`level ${f.level}`); if (f.maxLevel != null) bits.push(`level ${f.maxLevel} or lower`); if (f.minLevel != null) bits.push(`level ${f.minLevel}+`);
  const noun = f.kind === 'tamer' ? 'Tamer' : 'Digimon';
  const tail = [f.maxDp != null && `with ≤${f.maxDp} DP`, f.minDp != null && `with ≥${f.minDp} DP`, f.maxCost != null && `costing ≤${f.maxCost}`, f.pick && `with the ${f.pick.replace(/(Dp|Level)$/, ' $1').toLowerCase()}`, f.trait && `with the ${f.trait} trait`, f.nameIncl && `with “${f.nameIncl}” in its name`].filter(Boolean).join(', ');
  const who = w.side === 'opp' ? "opponent's" : 'your';
  const count = w.all ? 'all' : `${w.upTo ? 'up to ' : ''}${w.count}`;
  return `${count} of ${who} ${bits.join(' ')} ${noun}${tail ? ' ' + tail : ''}`.replace(/\s+/g, ' ');
}
const dur = (d) => (d === 'oppTurn' ? "until the end of the opponent's turn" : 'for the turn');
export function explainEffect(e) {
  const pre = (e.cond ? (e.cond.costSuspendSelf ? 'by suspending this card, ' : `only if ${explainCond(e.cond)}: `) : '') + (e.optional ? '(optional) ' : '');
  const who = e.self ? 'this Digimon' : describeWho(e.who);
  switch (e.type) {
    case 'draw': return `${pre}draw ${e.n}`;
    case 'memory': return `${pre}${e.n >= 0 ? 'gain' : 'lose'} ${Math.abs(e.n)} memory`;
    case 'setMemory': return `${pre}set memory to ${e.n} (if lower)`;
    case 'discard': return `${pre}trash ${e.n} from your hand`;
    case 'oppDiscard': return `${pre}opponent trashes ${e.n} from their hand`;
    case 'mill': return `${pre}trash the top ${e.n} of your deck`;
    case 'recovery': return `${pre}put the top ${e.n} of your deck on your security stack`;
    case 'trashSecurity': return `${pre}trash the opponent's top ${e.n} security card(s)`;
    case 'delete': return `${pre}delete ${who}`;
    case 'dp': return `${pre}${who}: ${e.n > 0 ? '+' : ''}${e.n} DP ${dur(e.dur)}`;
    case 'grant': return `${pre}${who} gains ${Object.keys(e.kw).map((k) => (k === 'sa' ? `Security A. ${e.kw.sa > 0 ? '+' : ''}${e.kw.sa}` : k)).join(', ')} ${dur(e.dur)}`;
    case 'suspend': return `${pre}suspend ${who}`;
    case 'unsuspend': return `${pre}unsuspend ${who}`;
    case 'bounce': return `${pre}return ${who} to the hand (cards under it are trashed)`;
    case 'bottom': return `${pre}put ${who} at the bottom of the deck`;
    case 'deDigivolve': return `${pre}De-Digivolve ${e.n}: ${who}`;
    case 'reveal': return `${pre}reveal the top ${e.n} of your deck`;
    case 'revealAdd': return `${pre}add ${e.n} revealed ${[e.f.color, e.f.type].filter(Boolean).join(' ') || 'card'}${e.f.trait ? ` with the ${e.f.trait} trait` : ''} to the hand`;
    case 'revealRest': return `${pre}${e.where === 'bottom' ? 'put the rest at the bottom of the deck' : 'trash the rest'}`;
    case 'playFree': return `${pre}play ${e.n} ${e.f.color ? e.f.color.toLowerCase() + ' ' : ''}${e.f.type}${e.f.maxLevel != null ? ` (level ≤${e.f.maxLevel})` : e.f.level != null ? ` (level ${e.f.level})` : ''} from your ${e.from} for free`;
    case 'playSelf': return 'play this card for free (security)';
    case 'activateMain': return "use this card's [Main] effect (security)";
    case 'toHand': return 'add this card to the hand (security)';
    case 'noop': return 'nothing (ignored)';
    case 'activateTiming': return `${pre}use this card's ${e.timing || 'other'} effect`;
    case 'blast': return 'Blast Digivolve: digivolve one of your Digimon into this card for free (counter timing)';
    case 'blitz': return `${pre}Blitz: may attack now if the opponent has memory`;
    case 'costDelete': return `cost: delete ${who}`;
    case 'costDiscard': return `cost: trash ${e.n || 1} card(s) from your hand`;
    case 'costOppTrashTop': return "cost: trash the opponent's top deck card(s)";
    case 'costReturnTrash': return 'cost: return card(s) from your trash';
    case 'deleteTamersPer': return `${pre}delete Tamers (one per …)`;
    case 'deleteTotal': return `${pre}delete any number of ${who} with a total DP up to ${e.max ?? '?'}`;
    case 'digivolveInto': return `${pre}digivolve ${who} into a card ${e.free ? 'for free' : 'paying its digivolve cost'}`;
    case 'dnaTrash': return `${pre}trash the DNA-digivolved cards`;
    case 'forceAttack': return `${pre}this Digimon attacks`;
    case 'grantAb': return `${pre}${who} gains an ability ${dur(e.dur)}`;
    case 'handUnder': return `${pre}place card(s) from your hand under ${who}`;
    case 'hatch': return `${pre}hatch a Digi-Egg`;
    case 'mayAttack': return `${pre}${e.self ? 'this Digimon' : `${e.n || 1} of your Digimon`} may attack`;
    case 'memPerSuspended': return `${pre}gain memory for each suspended Digimon`;
    case 'memPerTrashed': return `${pre}${e.n >= 0 ? 'gain' : 'lose'} ${Math.abs(e.n)} memory for each card trashed`;
    case 'modMaxCost': return `${pre}raise the play-cost limit of your deletion effects by ${e.n ?? '?'}`;
    case 'noAttackPlayer': return `${pre}${who} can't attack players ${dur(e.dur)}`;
    case 'noEffectPlay': return `${pre}your opponent can't play cards by effects ${dur(e.dur)}`;
    case 'oppDiscardTo': return `${pre}opponent trashes down to ${e.n} cards in hand`;
    case 'placeSelf': return `${pre}place this card under ${who}`;
    case 'playSelfAfterBattle': return 'play this card for free after the security battle';
    case 'recover': return `${pre}Recovery +${e.n}: top of your deck onto your security stack`;
    case 'redirect': return `${pre}switch the attack target to ${e.self ? 'this Digimon' : who}`;
    case 'returnOppLevels': return `${pre}return the opponent's Digimon by level`;
    case 'revealPlay': return `${pre}play a revealed card for free`;
    case 'revealUnder': return `${pre}place a revealed card under a Digimon`;
    case 'save': return `${pre}Save: place this card under one of your Tamers`;
    case 'secPerSuspended': return `${pre}security changes for each suspended Digimon`;
    case 'shuffleSec': return `${pre}shuffle your security stack`;
    case 'stripSource': return `${pre}trash the ${e.where || 'top'} digivolution card of ${who}`;
    case 'suspendAll': return `${pre}suspend all of ${who}`;
    case 'token': return `${pre}play ${e.n || 1} ${e.name || ''} Token(s)`;
    default: return e.type;
  }
}

// Conditions ("only if …"), triggers ("when …") and always-on effects in plain words.
export function explainCond(c) {
  if (!c) return '';
  if (c.costSuspendSelf) return 'by suspending this card';
  const n = (x) => (x == null ? '' : x);
  const t = {
    dna: 'it was DNA digivolved', fieldCount: `${c.side === 'opp' ? 'your opponent has' : 'you have'} ${c.max === 0 ? 'no' : c.min != null && c.min > 1 ? `${c.min}+` : c.max != null ? `≤${c.max}` : 'a'} matching card(s) in play`,
    hand: `you have ${c.max != null ? `≤${c.max}` : `${n(c.min)}+`} cards in hand`, haveName: `you ${c.not ? "don't " : ''}have [${n(c.name)}] in play`, haveTamer: `you have a ${c.color ? c.color.toLowerCase() + ' ' : ''}Tamer`,
    mem: `you have ≤${n(c.max)} memory`, memMin: `you have ${n(c.min)}+ memory`, myDigimon: 'you have a Digimon', mySec: `you have ≤${n(c.max)} security cards`, mySecEq: `you have exactly ${n(c.n)} security cards`,
    myTrash: `your trash has ${n(c.min)}+ cards`, myTurn: "it's your turn", noSources: 'this Digimon has no digivolution cards', noneDeleted: 'nothing was deleted by this effect',
    oppDigimon: `your opponent has ${c.min > 1 ? `${c.min}+ ` : 'a '}Digimon`, oppHand: `your opponent has ${c.max != null ? `≤${c.max}` : `${n(c.min)}+`} cards in hand`, oppMemMin: `your opponent has ${n(c.min)}+ memory`,
    oppNoUnsuspended: 'your opponent has no unsuspended Digimon', oppSec: `your opponent has ${c.min != null ? `${c.min}+` : `≤${n(c.max)}`} security cards`, oppTrash: `your opponent's trash has ${n(c.min)}+ cards`,
    selfColors: 'this Digimon has the colours', selfKw: `this Digimon has <${n(c.kw)}>`, selfLevel: `this Digimon is level ${n(c.level)}`, selfName: `this Digimon has [${n(c.name)}] in its name`,
    selfNameAny: `this Digimon has ${(c.names || []).map((x) => `[${x}]`).join(' or ')} in its name`, selfNameIs: `this Digimon is [${n(c.name)}]`, selfNameOrTrait: 'this Digimon has the name or trait',
    selfSuspended: `this Digimon is ${c.not ? 'unsuspended' : 'suspended'}`, selfText: `this Digimon has ${(c.any || []).join(' or ')} in its text`, selfTrait: `this Digimon has the [${n(c.trait)}] trait`,
    selfTraitAny: `this Digimon has one of the traits ${(c.traits || []).map((x) => `[${x}]`).join(', ')}`, sources: `this Digimon has ${n(c.min)}+ digivolution cards`, srcHas: 'a matching card is in its digivolution cards',
    subjectLevel: 'that Digimon is the right level', totalSec: 'the total security cards match', trashTrait: 'your trash has a card with the trait',
  }[c.k];
  return t || `condition “${c.k}”`;
}
export function explainEvent(ev, w = {}) {
  const side = w.opp ? "an opponent's" : w.mine ? 'one of your' : w.self ? 'this' : 'a';
  const t = {
    attack: w.self ? `this Digimon attacks${w.atPlayer ? ' a player' : w.atDigimon ? ' a Digimon' : ''}` : `${side} Digimon attacks`, battleWin: 'this Digimon deletes a Digimon in battle', block: `${side} Digimon blocks`,
    deleted: w.self ? 'this Digimon is deleted' : `${side} Digimon is deleted`, digivolve: w.self ? 'this Digimon digivolves' : `${side} Digimon digivolves`, handTrash: 'your effect trashes a card from your hand',
    leave: `${side} Digimon leaves play`, moved: 'a Digimon moves out of the raising area', option: `${w.opp ? 'your opponent uses' : 'you use'} an Option card`, played: `${side} Digimon is played${w.byEffect ? ' by an effect' : ''}`,
    secRemoved: `a card leaves ${w.mine ? 'your' : w.opp ? "your opponent's" : 'a'} security stack`, suspended: `${side} Digimon becomes suspended`, switched: 'an attack target is switched',
  }[ev];
  return t || `event “${ev}”`;
}
export function explainStatic(st) {
  const bits = [];
  if (st.dp) bits.push(`${st.dp > 0 ? '+' : ''}${st.dp} DP`);
  const kws = Object.keys(st.kw || {}); if (kws.length) bits.push(`gains ${kws.join(', ')}`);
  const who = { self: 'this Digimon', group: `${st.side === 'opp' ? "your opponent's" : 'your'}${st.other ? ' other' : ''} matching Digimon`, secDp: "your opponent's security Digimon", noUnsuspend: 'targets', noWD: 'targets', digimon: 'Digimon' }[st.kind] || 'this Digimon';
  const what = st.kind === 'noUnsuspend' ? "can't unsuspend" : st.kind === 'noWD' ? "[When Digivolving] effects don't activate" : bits.join(', ') || 'a continuous effect';
  return `always on: ${who} ${st.kind === 'secDp' ? `${st.dp > 0 ? '+' : ''}${st.dp} DP` : what}${st.cond ? ` — only while ${explainCond(st.cond)}` : ''}`;
}
