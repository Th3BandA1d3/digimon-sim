// App shell: screens (home, play setup, watch, decks, learn, settings, dev) and starting games.
import { $, h, toast, sheet, download } from './ui/dom.js';
import { listDecks, getDeck, saveDeck, deleteDeck, getSettings, saveSettings, addRecord, listRecords } from './storage.js';
import { parseDeckText, splitDeck, checkDeck, deckToText } from './deckparse.js';
import { getCards } from './carddb.js';
import { makeDef } from './cards.js';
import { DEMO_CARDS, DEMO_DECKS } from './data/demo.js';
import { STARTER_DECKS } from './data/starters.js';
import { analyseDeck, sampleHand } from './analysis.js';
import { Game } from './engine.js';
import { AIController, GoldfishController } from './ai.js';
import { GameView, HumanController, cardFace, cardDetails } from './ui/board.js';
import { devOn, devUnlocked, lockDev, APP_VERSION, recordFound, devOpt } from './devfixes.js';
import { applyTheme, themeMode, CUSTOM_DEFAULT, CUSTOM_PRESETS, validHex } from './theme.js';
import { devScreen, devUnlock } from './ui/devui.js';
import { howToPlay } from './ui/coach.js';
import { sortEntries, filterEntries, deckExportText, deckExportTTS, paceOf } from './ui/uilogic.js';

const app = $('#app');
function applyPrefs(s = getSettings()) { applyTheme(s); const r = document.documentElement; r.dataset.mat = s.playmat || 'duel'; const pace = paceOf(s); r.dataset.pace = pace; r.dataset.motion = pace === 'off' ? 'off' : 'on'; }
applyPrefs();
const screens = {};
export function go(name, arg) { window.scrollTo(0, 0); app.onclick = null; (screens[name] || screens.home)(arg); }

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

// ---------- decks: saved + demo ----------
function allDeckChoices() {
  return [...listDecks().map((d) => ({ key: d.id, title: d.title, saved: true, group: 'My decks' })),
    ...STARTER_DECKS.map((d) => ({ key: d.key, title: d.title, group: 'Official starter decks' })),
    ...DEMO_DECKS.map((d) => ({ key: d.key, title: d.title, demo: true, group: 'Demo decks (offline)' }))];
}
// <option>s grouped by My decks / Official starter decks / Demo decks.
function deckOptions(choices, sel) {
  const groups = new Map(); for (const c of choices) { if (!groups.has(c.group)) groups.set(c.group, []); groups.get(c.group).push(c); }
  return [...groups].map(([g, list]) => `<optgroup label="${h(g)}">${list.map((c) => `<option value="${h(c.key)}" ${sel === c.key ? 'selected' : ''}>${h(c.title)}</option>`).join('')}</optgroup>`).join('');
}
// Official starter decks: card numbers only. Digi-Eggs are sorted out once the cards are looked up (sortEggs).
function starterAsDeck(key) {
  const d = STARTER_DECKS.find((x) => x.key === key);
  return { id: key, title: d.title, main: parseDeckText(d.text).cards.map((e) => ({ id: e.id, qty: e.qty, name: e.id })), eggs: [], starter: true, blurb: d.blurb };
}
function sortEggs(deck, cards) {
  const isEgg = (e) => cards.get(e.id)?.type === 'Digi-Egg';
  const named = (e) => ({ ...e, name: cards.get(e.id)?.name || e.name });
  return { ...deck, main: deck.main.filter((e) => !isEgg(e)).map(named), eggs: [...deck.eggs, ...deck.main.filter(isEgg)].map(named) };
}
function demoAsDeck(key) {
  const d = DEMO_DECKS.find((x) => x.key === key);
  const s = splitDeck(parseDeckText(d.text).cards, new Map(Object.entries(DEMO_CARDS)));
  return { id: key, title: d.title, main: s.main, eggs: s.eggs };
}
const deckByKey = (k) => getDeck(k) || (DEMO_DECKS.some((d) => d.key === k) ? demoAsDeck(k) : STARTER_DECKS.some((d) => d.key === k) ? starterAsDeck(k) : null);
async function loadDefs(deck, onProgress) {
  const ids = [...deck.main, ...deck.eggs].map((e) => e.id);
  const cards = await getCards(ids, onProgress);
  deck = sortEggs(deck, cards);
  const defs = new Map(); const missing = [];
  for (const id of new Set(ids)) { const c = cards.get(id); if (c) defs.set(id, makeDef(c)); else missing.push(id); }
  // Dev: collect every piece of text the game can't do yet, so it shows up in Dev → Found right away.
  if (devOn()) for (const d of defs.values()) for (const t of d.manual) recordFound({ card: d.name, text: t.replace(/^\(inherited\) /, ''), full: [d.main, d.inheritedText && `Inherited: ${d.inheritedText}`].filter(Boolean).join('\n'), id: d.id, where: 'deck' });
  const expand = (list) => list.flatMap((e) => (defs.get(e.id) ? Array.from({ length: e.qty }, () => defs.get(e.id)) : []));
  return { main: expand(deck.main), eggs: expand(deck.eggs), missing, sorted: deck, cards };
}
// A game only starts with legal decks: show why not, with a way to fix it.
function illegalSheet(deck, errs) {
  const mine = !!getDeck(deck.id);
  const s = sheet(`<h3>${h(deck.title)} can't be played yet</h3><p class="hint">A deck needs exactly 50 cards, at most 5 Digi-Eggs and at most 4 copies of a card (unless the card says otherwise).</p>
    <ul class="warns">${errs.map((x) => `<li>${h(x)}</li>`).join('')}</ul>
    <div class="acts">${mine ? '<button class="btn go" data-x="edit">✎ Edit cards</button>' : ''}<button class="btn ${mine ? 'ghost' : 'go'}" data-x="lab">Deck Lab</button><button class="btn ghost" data-x="close">Close</button></div>`);
  s.el.onclick = (e) => { const x = e.target.closest('[data-x]')?.dataset.x; if (!x) return; s.close(); if (x === 'edit') go('deckedit', deck.id); if (x === 'lab') go('decklab', deck.id); };
}

// ---------- home ----------
screens.home = () => {
  const recs = listRecords(); const w = recs.filter((r) => r.won).length;
  const fresh = !getSettings().coachDone;
  app.innerHTML = `<div class="screen home"><div class="logo"><img src="icon.svg" alt=""><h1>Digimon Sim</h1><p class="hint">Practise your Digimon Card Game decks against an AI.</p></div>
    ${fresh ? '<div class="newhere"><b>New to the Digimon Card Game?</b><p class="hint">Play a guided first match: tips pop up as you go. About 10 minutes, skip any time.</p><div class="acts"><button class="btn go" data-go="guided">▶ Guided first match</button><button class="btn ghost" data-go="howto">How to play</button><button class="btn ghost" data-go="notnow">Not now</button></div></div>' : ''}
    <div class="acts col big">
      <button class="btn big go" data-go="play">▶ Play</button>
      <button class="btn big ghost" data-go="watch">👀 Watch two AIs</button>
      <button class="btn big ghost" data-go="decks">🗂 My decks</button>
      <button class="btn big ghost" data-go="learn">📘 Learn to play</button>
      <button class="btn big ghost" data-go="howto">❓ How to play</button>
      <button class="btn big ghost" data-go="settings">⚙ Settings</button>
      ${devUnlocked() ? '<button class="btn big ghost devbtn" data-go="dev">🛠 Dev <small>until you close the app</small></button>' : ''}
    </div>
    ${recs.length ? `<p class="hint center">Record: ${w} won · ${recs.length - w} lost</p>` : ''}
    <p class="hint center small">Unofficial fan-made practice tool, free and non-commercial. Not affiliated with or endorsed by Bandai. Digimon and the Digimon Card Game are trademarks of their owners. Card data and images: DigimonCard.io.</p></div>`;
  app.onclick = (e) => {
    const b = e.target.closest('[data-go]'); if (!b) return;
    if (b.dataset.go === 'howto') return helpSheet();
    if (b.dataset.go === 'guided') return guidedMatch();
    if (b.dataset.go === 'notnow') { saveSettings({ ...getSettings(), coachDone: true }); return go('home'); }
    go(b.dataset.go);
  };
};
// The guided first match: demo decks, a fixed shuffle, an Easy AI, you go first, and coach marks on.
function guidedMatch() { startGame({ mine: 'demo-red', theirs: 'demo-blue', level: 'easy', first: 'me', seed: 20261205, coach: true }); }

// ---------- play setup ----------
screens.play = (pre = {}) => {
  const choices = allDeckChoices();
  const st = { mine: pre.mine || choices[0]?.key, theirs: pre.theirs || 'random', level: pre.level || 'normal', first: 'random' };
  const opt = (sel) => deckOptions(choices, sel);
  app.innerHTML = `<div class="screen"><div class="bar"><button class="icon" data-k="back">←</button><h2>New game</h2><span></span></div>
    <label class="field">Your deck<select name="mine">${opt(st.mine)}</select></label>
    <label class="field">Opponent's deck<select name="theirs"><option value="random">Random demo deck</option>${opt(st.theirs)}<option value="fish">Goldfish (does nothing)</option></select></label>
    <label class="field">Opponent<select name="level"><option value="normal">Normal AI</option><option value="easy">Easy AI</option></select></label>
    <label class="field">Who goes first<select name="first"><option value="random">Random</option><option value="me">Me</option><option value="them">Opponent</option></select></label>
    <div class="acts"><button class="btn big go" data-k="start">Start</button></div>
    <p class="hint">Import your own decks under My decks. Official starter decks load their cards from DigimonCard.io (online the first time, then saved on this device). The demo decks use invented practice cards and work offline.</p></div>`;
  app.onclick = async (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k === 'back') return go('home');
    if (k !== 'start') return;
    const v = (n) => $(`[name=${n}]`, app).value;
    let theirs = v('theirs'); const fish = theirs === 'fish';
    if (theirs === 'random' || fish) theirs = DEMO_DECKS[Math.floor(Math.random() * DEMO_DECKS.length)].key;
    startGame({ mine: v('mine'), theirs, level: v('level'), fish, first: v('first') });
  };
};
async function prepare(keys) {
  const s = sheet('<h3>Getting cards…</h3><p class="hint prog">Loading</p>', { dismissable: false });
  try {
    const out = [];
    for (const k of keys) {
      const deck = deckByKey(k); if (!deck) throw new Error('That deck is missing.');
      const d = await loadDefs(deck, (m) => { $('.prog', s.el).textContent = m; });
      if (!d.main.length) throw new Error(`${deck.title} has no cards the game could load.`);
      const errs = [...d.missing.map((id) => `${id}: couldn't be found on DigimonCard.io.`), ...checkDeck(d.sorted, d.cards)];
      if (errs.length) { s.close(); illegalSheet(deck, errs); return null; }
      out.push({ deck, ...d });
    }
    s.close(); return out;
  } catch (err) { s.close(); toast(err.message || 'Could not load cards (are you offline?)', 5000); return null; }
}
async function startGame(cfg) {
  const loaded = await prepare([cfg.mine, cfg.theirs]); if (!loaded) return;
  const [m, t] = loaded; const set = getSettings();
  const firstIdx = cfg.first === 'me' ? 0 : cfg.first === 'them' ? 1 : undefined;
  let view;
  const human = { name: set.name || 'You', main: m.main, eggs: m.eggs };
  // Dev → Test this card: 4 copies go into your deck; one starts in your hand with memory to spend.
  let testDef = null;
  if (cfg.sandbox) { testDef = makeDef(cfg.sandbox); if (testDef.type === 'Digi-Egg') human.eggs = [testDef, testDef, ...m.eggs]; else human.main = [...m.main, testDef, testDef, testDef, testDef]; }
  const devSeed = devOpt('seed'); if (cfg.seed == null && devSeed !== '' && devSeed != null && Number.isFinite(+devSeed)) cfg = { ...cfg, seed: +devSeed };
  const ai = { name: cfg.fish ? 'Goldfish' : `AI (${cfg.level})`, ctrl: cfg.fish ? new GoldfishController() : new AIController(cfg.level), main: t.main, eggs: t.eggs, isAI: true };
  const game = new Game({ seed: cfg.seed ?? ((Date.now() ^ (Math.random() * 1e9)) >>> 0), first: firstIdx, players: [human, ai], io: {} });
  view = new GameView(game, { root: app, coach: !!cfg.coach, onExit: () => go('home'), onAgain: () => startGame({ ...cfg, seed: undefined, coach: false }), onHelp: () => helpSheet() });
  human.ctrl = new HumanController(view); game.players[0].ctrl = human.ctrl;
  if (testDef) game.testSetup = (g) => {
    const pl = g.players[0]; const zone = testDef.type === 'Digi-Egg' ? pl.eggs : pl.deck;
    const i = zone.findIndex((c) => c.def === testDef);
    if (i >= 0) { const [c] = zone.splice(i, 1); if (testDef.type === 'Digi-Egg') zone.push(c); else pl.hand.push(c); }
    const mem = Math.max(0, Math.min(10, +devOpt('sandboxMemory') || 0)); g.memory = mem;
    g.log(`Test game: ${testDef.name} is in your ${testDef.type === 'Digi-Egg' ? 'Digi-Egg deck (top)' : 'hand'}, with ${mem} memory to start.`, 'turn');
  };
  game.io = view.io();
  view.mount();
  try { await game.run(); } catch (err) { console.error(err); toast('Something went wrong: ' + err.message, 6000); }
  view.coach?.finish();
  if (view.closed) return;
  if (game.winner) addRecord({ won: game.winner === game.players[0], mine: m.deck.title, theirs: t.deck.title, turns: game.turn });
  view.render(); view.end();
}

// ---------- watch ----------
screens.watch = () => {
  const choices = allDeckChoices();
  const opt = (sel) => deckOptions(choices, sel);
  app.innerHTML = `<div class="screen"><div class="bar"><button class="icon" data-k="back">←</button><h2>Watch</h2><span></span></div>
    <p class="hint">Two AIs play each other. Pause any time, step through one move at a time with Next, and see a match summary at the end.</p>
    <label class="field">Bottom player<select name="a">${opt('demo-red')}</select></label>
    <label class="field">Top player<select name="b">${opt('demo-blue')}</select></label>
    <label class="field">Mode<select name="mode"><option value="auto">Auto-play (pause any time)</option><option value="step">Step by step (press Next)</option></select></label>
    <div class="acts"><button class="btn big go" data-k="start">Start watching</button></div></div>`;
  app.onclick = async (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k === 'back') return go('home');
    if (k === 'start') startWatch({ a: $('[name=a]', app).value, b: $('[name=b]', app).value, step: $('[name=mode]', app).value === 'step' });
  };
};
async function startWatch(cfg) {
  const loaded = await prepare([cfg.a, cfg.b]); if (!loaded) return;
  const [a, b] = loaded;
  const game = new Game({ seed: (Date.now() ^ (Math.random() * 1e9)) >>> 0, players: [
    { name: `${a.deck.title.replace(/^Demo: /, '')}`, ctrl: new AIController('normal'), main: a.main, eggs: a.eggs, isAI: true },
    { name: `${b.deck.title.replace(/^Demo: /, '')}`, ctrl: new AIController('normal'), main: b.main, eggs: b.eggs, isAI: true }], io: {} });
  const view = new GameView(game, { root: app, watch: true, onExit: () => go('home'), onAgain: () => startWatch(cfg), onHelp: () => helpSheet() });
  view.paused = !!cfg.step;
  game.io = view.io(); view.mount();
  try { await game.run(); } catch (err) { console.error(err); toast('Something went wrong: ' + err.message, 6000); }
  if (!view.closed) { view.render(); view.end(); }
}

// ---------- decks ----------
screens.decks = () => {
  const decks = listDecks();
  app.innerHTML = `<div class="screen"><div class="bar"><button class="icon" data-k="back">←</button><h2>My decks</h2><span></span></div>
    <div class="acts"><button class="btn go" data-k="import">+ Import a deck</button></div>
    <ul class="decklist">${decks.map((d) => `<li data-d="${h(d.id)}"><b>${h(d.title)}</b><small>${d.main.reduce((s, e) => s + e.qty, 0)} cards + ${d.eggs.reduce((s, e) => s + e.qty, 0)} eggs</small></li>`).join('') || '<p class="hint">No decks yet. Import one from a deck list (card numbers like BT1-010 work best).</p>'}
    </ul><h4>Official starter decks</h4><ul class="decklist">${STARTER_DECKS.map((d) => `<li data-d="${h(d.key)}"><b>${h(d.title)}</b><small>${h(d.colors)} · ${h(d.blurb)}</small></li>`).join('')}</ul>
    <h4>Demo decks (offline)</h4><ul class="decklist">${DEMO_DECKS.map((d) => `<li data-d="${h(d.key)}"><b>${h(d.title)}</b><small>${h(d.blurb)}</small></li>`).join('')}</ul></div>`;
  app.onclick = (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k === 'back') return go('home');
    if (k === 'import') return go('import');
    const li = e.target.closest('[data-d]'); if (li) go('deck', li.dataset.d);
  };
};
screens.import = () => {
  app.innerHTML = `<div class="screen"><div class="bar"><button class="icon" data-k="back">←</button><h2>Import deck</h2><span></span></div>
    <label class="field">Deck name<input name="title" placeholder="My deck"></label>
    <label class="field">Deck list<textarea name="list" rows="12" placeholder="4 Koromon BT1-001\n4 Agumon BT1-010\n…\n\nAlso works: BT1-010 x4, or a Tabletop Simulator list [&quot;BT1-010&quot;, …]"></textarea></label>
    <div class="acts"><button class="btn go" data-k="go">Import</button><button class="btn ghost" data-k="paste">Paste</button></div>
    <p class="hint">Cards are looked up on DigimonCard.io by card number (names without numbers are matched to the newest card with that exact name). Digi-Eggs go to the egg deck automatically.</p><div class="res"></div></div>`;
  app.onclick = async (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k === 'back') return go('decks');
    if (k === 'paste') { try { $('[name=list]', app).value = await navigator.clipboard.readText(); } catch { toast('Paste not allowed — long-press the box instead'); } return; }
    if (k !== 'go') return;
    const parsed = parseDeckText($('[name=list]', app).value);
    if (!parsed.cards.length && !parsed.named.length) { toast('No cards found in that list'); return; }
    const res = $('.res', app); res.innerHTML = '<p class="hint">Looking up cards…</p>';
    const st = { entries: [], cards: new Map(), problems: [] };
    try { await lookupInto(st, parsed, (m) => { res.innerHTML = `<p class="hint">${h(m)}</p>`; }); }
    catch (err) { res.innerHTML = `<p class="warnline">${h(err.message || 'Lookup failed')} — check your connection and try again.</p>`; return; }
    const save = () => {
      const split = splitDeck(st.entries, st.cards);
      const title = $('[name=title]', app).value.trim() || guessTitle(split, st.cards);
      const deck = saveDeck({ title, main: split.main, eggs: split.eggs, notes: [] });
      const warns = checkDeck(deck, st.cards); if (warns.length) toast(`Saved with ${warns.length} note(s) — see the deck page.`, 4000);
      go('deck', deck.id);
    };
    if (!st.problems.length) return save();
    // Some lines weren't found: fix them here instead of losing the whole import.
    const review = () => {
      const ok = st.entries.reduce((n, x) => n + x.qty, 0);
      res.innerHTML = `<div class="importfix"><h4>${st.problems.length} line${st.problems.length > 1 ? 's' : ''} need a look</h4><p class="hint">${ok} cards were found. Fix a card number or name below and look them up again, or save without them.</p>
        <ul>${st.problems.map((p, i) => `<li><input data-p="${i}" value="${h(p.text)}" aria-label="Deck line ${i + 1}"><small>${h(p.why)}</small><button class="btn ghost small" data-rm="${i}" aria-label="Remove line">✕</button></li>`).join('')}</ul>
        <div class="acts"><button class="btn go" data-fx="retry">Look up again</button><button class="btn ghost" data-fx="save">Save without them</button></div></div>`;
    };
    review();
    res.onclick = async (ev) => {
      ev.stopPropagation();
      const rm = ev.target.closest('[data-rm]'); if (rm) { st.problems.splice(+rm.dataset.rm, 1); return st.problems.length ? review() : save(); }
      const fx = ev.target.closest('[data-fx]')?.dataset.fx;
      if (fx === 'save') return save();
      if (fx !== 'retry') return;
      const lines = [...res.querySelectorAll('[data-p]')].map((x) => x.value.trim()).filter(Boolean);
      st.problems = [];
      try { await lookupInto(st, parseDeckText(lines.join('\n')), () => {}); } catch (err) { toast(err.message || 'Lookup failed', 4000); }
      if (st.problems.length) review(); else save();
    };
  };
};
// Look up a parsed list and add what was found to st.entries / st.cards; what wasn't goes to st.problems as an editable line.
async function lookupInto(st, parsed, onProgress) {
  const { findByName } = await import('./carddb.js');
  for (const n of parsed.named) { const c = await findByName(n.name); if (c) { parsed.cards.push({ id: c.id, qty: n.qty, name: c.name }); st.cards.set(c.id, c); } else st.problems.push({ text: `${n.qty} ${n.name}`, why: 'No card with this exact name' }); }
  for (const x of parsed.errors) st.problems.push({ text: String(x), why: 'Not understood' });
  const need = parsed.cards.map((c) => c.id).filter((id) => !st.cards.has(id));
  const local = need.filter((id) => DEMO_CARDS[id]); for (const id of local) st.cards.set(id, DEMO_CARDS[id]);
  const got = await getCards(need.filter((id) => !DEMO_CARDS[id]), onProgress);
  for (const [id, c] of got) st.cards.set(id, c);
  for (const e of parsed.cards) {
    if (!st.cards.has(e.id)) { st.problems.push({ text: `${e.qty} ${e.name ? e.name + ' ' : ''}${e.id}`, why: 'Card number not found' }); continue; }
    const have = st.entries.find((x) => x.id === e.id); if (have) have.qty += e.qty; else st.entries.push({ ...e });
  }
}
function guessTitle(split, cards) {
  const top = [...split.main].map((e) => cards.get(e.id)).filter((c) => c?.type === 'Digimon').sort((a, b) => (b.level || 0) - (a.level || 0))[0];
  return top ? `${top.name} deck` : 'My deck';
}
screens.deck = async (key) => {
  let deck = deckByKey(key); if (!deck) return go('decks');
  const isDemo = !getDeck(key);
  const head = `<div class="bar"><button class="icon" data-k="back">←</button><h2>${h(deck.title)}</h2><span></span></div>`;
  app.innerHTML = `<div class="screen">${head}<p class="hint prog">Loading cards…</p></div>`;
  app.onclick = (e) => { if (e.target.closest('[data-k=back]')) go('decks'); };
  let cards; let err = '';
  try { cards = await getCards([...deck.main, ...deck.eggs].map((e) => e.id), (m) => { const el = $('.prog', app); if (el) el.textContent = m; }); }
  catch (e) { cards = new Map(); err = e.message || 'Card lookup failed.'; }
  if (!cards.size && (deck.main.length || deck.eggs.length) && !deck.main.every((e) => DEMO_CARDS[e.id])) {
    app.innerHTML = `<div class="screen">${head}<p class="warnline">${h(err || "DigimonCard.io didn't return any of these cards.")}</p>
      <div class="acts"><button class="btn go" data-k="retry">Try again</button></div>
      <p class="hint">Cards are saved on this device once they load, so this is only needed the first time.</p></div>`;
    app.onclick = (e) => { const k = e.target.closest('[data-k]')?.dataset.k; if (k === 'back') go('decks'); if (k === 'retry') go('deck', key); };
    return;
  }
  if (deck.starter) deck = sortEggs(deck, cards);
  if (err) toast(err, 5000);
  const warns = [...checkDeck(deck, cards), ...(deck.notes || [])];
  const manual = new Set(); for (const e of [...deck.main, ...deck.eggs]) { const c = cards.get(e.id); if (c && makeDef(c).manual.length) manual.add(c.name); }
  // View state: grid/list and sort are saved settings; the search box is kept per deck while the app is open.
  const vs = { view: getSettings().deckView || 'grid', sort: getSettings().deckSort || 'level', q: DECK_SEARCH.get(key) || '' };
  const cell = (e) => {
    const c = cards.get(e.id);
    if (!c) return vs.view === 'list' ? `<li class="drow missing"><b>${e.qty}×</b><span>${h(e.name || e.id)}</span><small>${h(e.id)} · not found</small></li>` : `<div class="card missing">${h(e.name || e.id)} ×${e.qty}</div>`;
    if (vs.view === 'list') return `<li><button class="drow" data-id="${h(e.id)}"><b>${e.qty}×</b><i class="cdot" style="--c:${COLOR_DOT[c.colors?.[0]] || '#888'}"></i><span>${h(c.name)}</span><small>${h(e.id)}${c.level != null ? ` · Lv.${c.level}` : ''}${c.playCost != null ? ` · ${c.playCost}` : ''}</small></button></li>`;
    return `<button class="card dk" data-id="${h(e.id)}">${cardFace(makeDef(c), { small: true })}<i class="qty">×${e.qty}</i></button>`;
  };
  const group = (label, list) => (list.length ? `<h4>${label} (${list.reduce((n, e) => n + e.qty, 0)})</h4>${vs.view === 'list' ? `<ul class="dlist">${list.map(cell).join('')}</ul>` : `<div class="cardrow wrap">${list.map(cell).join('')}</div>`}` : '');
  const cardsHtml = () => {
    const f = (l) => sortEntries(filterEntries(l, cards, vs.q), cards, vs.sort);
    const main = f(deck.main); const eggs = f(deck.eggs);
    if (!main.length && !eggs.length) return '<p class="hint">No cards match.</p>';
    if (vs.sort !== 'level') return group('Digi-Eggs', eggs) + group('Main deck', main);
    const t = (x) => cards.get(x.id)?.type;
    const levels = [...new Set(main.filter((x) => t(x) === 'Digimon').map((x) => cards.get(x.id).level ?? 0))].sort((a, b) => a - b);
    return group('Digi-Eggs', eggs) + levels.map((n) => group(n ? `Level ${n}` : 'Digimon', main.filter((x) => t(x) === 'Digimon' && (cards.get(x.id).level ?? 0) === n))).join('')
      + group('Tamers', main.filter((x) => t(x) === 'Tamer')) + group('Options', main.filter((x) => t(x) === 'Option')) + group('Other', main.filter((x) => !['Digimon', 'Tamer', 'Option'].includes(t(x))));
  };
  app.innerHTML = `<div class="screen"><div class="bar"><button class="icon" data-k="back">←</button><h2>${h(deck.title)}</h2><span></span></div>
    <div class="acts"><button class="btn go" data-k="play">▶ Play with this deck</button><button class="btn go" data-k="lab">Deck Lab</button>${isDemo ? '' : '<button class="btn ghost" data-k="edit">✎ Edit cards</button>'}<button class="btn ghost" data-k="export">Export</button>${deck.starter ? '<button class="btn ghost" data-k="copy">Save a copy</button>' : ''}${isDemo ? '' : '<button class="btn ghost" data-k="rename">Rename</button><button class="btn ghost danger" data-k="del">Delete</button>'}</div>
    ${deck.blurb ? `<p class="hint">${h(deck.blurb)}</p>` : ''}
    ${warns.length ? `<ul class="warns">${warns.map((w) => `<li>${h(w)}</li>`).join('')}</ul>` : ''}
    ${manual.size ? `<p class="hint">${manual.size} card${manual.size > 1 ? 's have' : ' has'} text the game can't do by itself yet (shown as a manual step in play): ${h([...manual].slice(0, 8).join(', '))}${manual.size > 8 ? '…' : ''}</p>` : '<p class="hint ok">Every card in this deck is automated.</p>'}
    <div class="decktools"><input type="search" name="dq" placeholder="Search name, number, trait…" value="${h(vs.q)}" aria-label="Search this deck">
      <select name="dsort" aria-label="Sort"><option value="level" ${vs.sort === 'level' ? 'selected' : ''}>Level, then colour</option><option value="cost" ${vs.sort === 'cost' ? 'selected' : ''}>Cost</option><option value="name" ${vs.sort === 'name' ? 'selected' : ''}>Name</option></select>
      <div class="seg" role="group" aria-label="View"><button data-view="grid" class="${vs.view === 'grid' ? 'on' : ''}" aria-pressed="${vs.view === 'grid'}">▦ Grid</button><button data-view="list" class="${vs.view === 'list' ? 'on' : ''}" aria-pressed="${vs.view === 'list'}">☰ List</button></div></div>
    <div class="deckcards">${cardsHtml()}</div></div>`;
  const redraw = () => { $('.deckcards', app).innerHTML = cardsHtml(); };
  $('[name=dq]', app).oninput = (e) => { vs.q = e.target.value; DECK_SEARCH.set(key, vs.q); redraw(); };
  $('[name=dsort]', app).onchange = (e) => { vs.sort = e.target.value; saveSettings({ ...getSettings(), deckSort: vs.sort }); redraw(); };
  app.onclick = async (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k === 'back') return go('decks');
    if (k === 'play') return go('play', { mine: key });
    if (k === 'lab') return go('decklab', key);
    if (k === 'edit') return go('deckedit', key);
    const vb = e.target.closest('[data-view]');
    if (vb) { vs.view = vb.dataset.view; saveSettings({ ...getSettings(), deckView: vs.view }); app.querySelectorAll('[data-view]').forEach((b) => { b.classList.toggle('on', b === vb); b.setAttribute('aria-pressed', b === vb); }); return redraw(); }
    if (k === 'export') return exportSheet(deck);
    if (k === 'copy') { const copy = saveDeck({ title: deck.title.replace(/^ST-\d+: /, '') + ' (my copy)', main: deck.main, eggs: deck.eggs, notes: [] }); toast('Saved to My decks — edit it from there'); return go('deck', copy.id); }
    if (k === 'rename') { const n = prompt('Deck name', deck.title); if (n) { deck.title = n; saveDeck(deck); go('deck', key); } return; }
    if (k === 'del') { if (confirm(`Delete ${deck.title}?`)) { deleteDeck(key); go('decks'); } return; }
    const c = e.target.closest('[data-id]'); if (c) sheet(cardDetails(makeDef(cards.get(c.dataset.id))), { tall: true });
  };
};

const DECK_SEARCH = new Map();
const COLOR_DOT = { Red: '#e0483e', Blue: '#2f7fd8', Yellow: '#e8c43a', Green: '#3aa35b', Black: '#3b3f46', Purple: '#7d4bbf', White: '#d9dde3' };
// Export: the egg deck and the main deck as text, or a Tabletop Simulator list.
function exportSheet(deck) {
  const n = (l) => l.reduce((t, e) => t + e.qty, 0);
  const s = sheet(`<h3>Export ${h(deck.title)}</h3><p class="hint">${n(deck.main)} cards + ${n(deck.eggs)} Digi-Egg${n(deck.eggs) === 1 ? '' : 's'}. Card numbers and names only.</p>
    <div class="acts col"><button class="btn go" data-x="text">Copy deck list (with Digi-Eggs)</button><button class="btn ghost" data-x="tts">Copy Tabletop Simulator list</button><button class="btn ghost" data-x="file">Download .txt</button></div>`);
  s.el.onclick = async (e) => {
    const x = e.target.closest('[data-x]')?.dataset.x; if (!x) return;
    const text = x === 'tts' ? deckExportTTS(deck) : deckExportText(deck);
    if (x === 'file') { download(`${deck.title}.txt`, text); s.close(); return; }
    try { await navigator.clipboard.writeText(text); toast(x === 'tts' ? 'TTS list copied' : 'Deck list copied'); } catch { download(`${deck.title}.txt`, text); }
    s.close();
  };
}

// ---------- learn ----------
const HOW = `<h3>How to play (the short version)</h3>
  <p><b>Goal:</b> attack your opponent when they have no security cards left. You also win if they can't draw at the start of their turn.</p>
  <p><b>Setup:</b> each player has a 50-card deck and up to 5 Digi-Eggs. Draw 5 (you may redraw once), then put 5 cards face down as your security stack.</p>
  <p><b>Memory:</b> one shared gauge. Paying for cards moves it toward your opponent. Your turn ends when it reaches 1 or more on their side — so cheap plays let you keep going. Passing gives them 3.</p>
  <p><b>Your turn:</b> unsuspend → draw (not on the first player's first turn) → breeding (hatch an egg, or move the Digimon there into battle, or nothing) → main (play, digivolve, use Options, attack).</p>
  <p><b>Digivolving:</b> put a Digimon from your hand on top of one of yours that matches the colour and level, pay the small digivolve cost, and draw a card. The cards underneath give their <i>inherited</i> effects to the new top card.</p>
  <p><b>Attacking:</b> suspend an unsuspended Digimon (not one played this turn, unless it has Rush) to attack the player or one of their suspended Digimon. Attacking the player checks their top security card: Digimon there battle yours (higher DP wins), Tamers and Options use their [Security] effect.</p>
  <p><b>Keywords:</b> Blocker (can take an attack instead), Security A. +1 (check one more card), Rush, Piercing, Jamming, Recovery, De-Digivolve…</p>`;
function helpSheet() { howToPlay({ onGuided: guidedMatch }); }
screens.learn = () => {
  app.innerHTML = `<div class="screen"><div class="bar"><button class="icon" data-k="back">←</button><h2>Learn</h2><span></span></div>
    <div class="acts"><button class="btn go" data-k="guided">▶ Guided first match</button><button class="btn ghost" data-k="howto">How to play (6 cards)</button></div>${HOW}
    <h4>Practice</h4><div class="acts col">${DEMO_DECKS.map((d) => `<button class="btn ghost" data-demo="${d.key}"><b>${h(d.title)}</b>&nbsp;<small>${h(d.blurb)}</small></button>`).join('')}</div>
    <p class="hint">Practice games use invented demo cards and an Easy AI.</p></div>`;
  app.onclick = (e) => {
    if (e.target.closest('[data-k=back]')) return go('home');
    if (e.target.closest('[data-k=guided]')) return guidedMatch();
    if (e.target.closest('[data-k=howto]')) return helpSheet();
    const d = e.target.closest('[data-demo]'); if (d) startGame({ mine: d.dataset.demo, theirs: DEMO_DECKS.find((x) => x.key !== d.dataset.demo).key, level: 'easy', first: 'me' });
  };
};

// ---------- settings ----------
screens.settings = () => {
  const s = getSettings(); let taps = 0; let tapT = 0;
  app.innerHTML = `<div class="screen"><div class="bar"><button class="icon" data-k="back">←</button><h2>Settings</h2><span></span></div>
    <label class="field">Your name<input name="name" value="${h(s.name)}"></label>
    <label class="field">AI speed<select name="aiSpeed">${[[300, 'Fast'], [650, 'Normal'], [1200, 'Slow']].map(([v, l]) => `<option value="${v}" ${+s.aiSpeed === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="check"><input type="checkbox" name="showImages" ${s.showImages ? 'checked' : ''}> Show card images (from DigimonCard.io)</label>
    <label class="field">Playmat<select name="playmat">${[['duel', 'Duel (orange and blue halves)'], ['theme', 'Match my theme'], ['plain', 'Plain']].map(([v, l]) => `<option value="${v}" ${(s.playmat || 'duel') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="check"><input type="checkbox" name="haptics" ${s.haptics !== false ? 'checked' : ''}> Vibrate on attacks, security checks and wins</label>
    <label class="field">Animation pace<select name="pace">${[['normal', 'Normal'], ['fast', 'Fast'], ['off', 'Off (no animations)']].map(([v, l]) => `<option value="${v}" ${paceOf(s) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="check"><input type="checkbox" name="chips" ${s.chips !== false ? 'checked' : ''}> Show effect chips (“[When Digivolving] Greymon”) as effects resolve</label>
    <h4>Gameplay warnings</h4>
    <label class="check"><input type="checkbox" name="confirmPass" ${s.confirmPass ? 'checked' : ''}> Ask before passing with memory left</label>
    <label class="check"><input type="checkbox" name="warnCostly" ${s.warnCostly !== false ? 'checked' : ''}> Warn before a play that ends my turn while cheaper plays are left</label>
    <label class="check"><input type="checkbox" name="autoOrder" ${s.autoOrder !== false ? 'checked' : ''}> Auto-order my effects (off: I choose which resolves first)</label>
    <label class="check"><input type="checkbox" name="coachAgain" ${s.coachDone ? '' : 'checked'}> Offer the guided first match on the home screen</label>
    <label class="field">AI cards with text the game can't do<select name="aiManual"><option value="notice" ${s.aiManual === 'notice' ? 'selected' : ''}>Tell me</option><option value="skip" ${s.aiManual === 'skip' ? 'selected' : ''}>Skip quietly</option></select></label>
    <div class="acts"><button class="btn go" data-k="save">Save</button></div>
    ${themePickerHtml(s)}
    ${devOn() ? `<div class="devlock"><b>🛠 Developer</b><p class="hint">${devUnlocked() ? 'The Dev menu is open until you close the app.' : 'The Dev menu is locked. Tap below and enter the passcode to open it.'}</p><div class="acts">${devUnlocked() ? '<button class="btn ghost" data-k="devopen">Open Dev menu</button><button class="btn ghost" data-k="devlock">Lock now</button>' : '<button class="btn ghost" data-k="devlogin">Log in to Dev</button>'}</div></div>` : ''}
    <p class="hint center ver">Version ${APP_VERSION}</p></div>`;
  bindThemePicker($('.themepick', app));
  app.onclick = (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k === 'back') return go('home');
    if (e.target.closest('.ver')) {
      const now = Date.now(); taps = now - tapT < 800 ? taps + 1 : 1; tapT = now;
      if (taps >= 7) { taps = 0; if (devUnlocked()) { lockDev(); toast('Dev menu locked'); return go('home'); } return devUnlock(() => go('dev')); }
      return;
    }
    if (k === 'devopen') return go('dev');
    if (k === 'devlogin') return devUnlock(() => go('dev'));
    if (k === 'devlock') { lockDev(); toast('Dev menu locked'); return go('settings'); }
    if (k === 'save') {
      const v = (n) => $(`[name=${n}]`, app);
      saveSettings({ ...getSettings(), name: v('name').value.trim() || 'You', aiSpeed: +v('aiSpeed').value, showImages: v('showImages').checked, playmat: v('playmat').value, haptics: v('haptics').checked, pace: v('pace').value, motion: v('pace').value !== 'off', chips: v('chips').checked, confirmPass: v('confirmPass').checked, warnCostly: v('warnCostly').checked, autoOrder: v('autoOrder').checked, coachDone: !v('coachAgain').checked, aiManual: v('aiManual').value });
      applyPrefs(); toast('Saved'); go('home');
    }
  };
};
// What the Dev menu needs from the app: deck choices, card lookups and a quick test game.
async function deckCards(key, onProgress) {
  let deck = deckByKey(key); if (!deck) throw new Error('That deck is missing.');
  const ids = [...deck.main, ...deck.eggs].map((e) => e.id);
  const cards = DEMO_DECKS.some((d) => d.key === key) ? new Map(ids.map((id) => [id, DEMO_CARDS[id]])) : await getCards(ids, onProgress);
  if (deck.starter) deck = sortEggs(deck, cards);
  return { deck, cards };
}
const devTools = {
  decks: allDeckChoices,
  cardsFor: deckCards,
  test: (key) => startGame({ mine: key, theirs: DEMO_DECKS[Math.floor(Math.random() * DEMO_DECKS.length)].key, level: 'normal', first: 'me' }),
  // Dev → Test this card: a quick game vs the easy AI with the card in hand (demo decks, so it works offline too).
  sandbox: async (id) => {
    const raw = DEMO_CARDS[id] || (await getCards([id]).catch(() => new Map())).get(id);
    if (!raw) return toast(`${id} couldn't be loaded (are you offline?)`, 4000);
    startGame({ mine: 'demo-red', theirs: 'demo-blue', level: 'easy', first: 'me', sandbox: raw });
  },
  lookup: async (id) => DEMO_CARDS[id] || (await getCards([id])).get(id) || null,
};
screens.dev = () => (devOn() ? devScreen(app, go, devTools) : go('home'));

// ---------- deck tools: edit the list, Deck Lab ----------
screens.deckedit = (key) => {
  const deck = getDeck(key); if (!deck) return go('decks');
  app.innerHTML = `<div class="screen"><div class="bar"><button class="icon" data-k="back">←</button><h2>Edit ${h(deck.title)}</h2><span></span></div>
    <p class="hint">One card per line: <code>4 Keramon BT2-053</code>. Change numbers, delete lines or paste new ones; Digi-Eggs are sorted out for you.</p>
    <label class="field">Deck list<textarea name="list" rows="18">${h(deckToText(deck))}</textarea></label>
    <div class="acts"><button class="btn go" data-k="save">Save</button><button class="btn ghost" data-k="back">Cancel</button></div><div class="res"></div></div>`;
  app.onclick = async (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k === 'back') return go('deck', key);
    if (k !== 'save') return;
    const parsed = parseDeckText($('[name=list]', app).value);
    const res = $('.res', app); res.innerHTML = '<p class="hint">Looking up cards…</p>';
    try {
      const { findByName } = await import('./carddb.js');
      for (const n of parsed.named) { const c = await findByName(n.name); if (c) parsed.cards.push({ id: c.id, qty: n.qty, name: c.name }); else parsed.errors.push(n.name); }
      const cards = await getCards(parsed.cards.map((c) => c.id).filter((id) => !DEMO_CARDS[id]), (m) => { res.innerHTML = `<p class="hint">${h(m)}</p>`; });
      for (const c of parsed.cards) if (DEMO_CARDS[c.id]) cards.set(c.id, DEMO_CARDS[c.id]);
      const split = splitDeck(parsed.cards, cards);
      saveDeck({ ...deck, main: split.main, eggs: split.eggs, notes: [...split.missing.map((m) => `Not found: ${m.id}`), ...parsed.errors.map((x) => `Not found or not understood: ${x}`)] });
      toast('Deck saved'); go('deck', key);
    } catch (err) { res.innerHTML = `<p class="warnline">${h(err.message || 'Lookup failed')} — check your connection and try again.</p>`; }
  };
};
screens.decklab = async (key) => {
  app.innerHTML = '<div class="screen"><p class="hint prog">Loading cards…</p></div>';
  let r; try { r = await deckCards(key, (m) => { const el = $('.prog', app); if (el) el.textContent = m; }); } catch (err) { toast(err.message, 4000); return go('deck', key); }
  const { deck, cards } = r; const a = analyseDeck(deck, cards);
  const pct = (x) => `${Math.round(x * 100)}%`;
  const bars = (obj, keys, label) => { const max = Math.max(1, ...keys.map((k) => obj[k] || 0)); return `<div class="labbars">${keys.map((k) => `<div class="lb"><i style="height:${((obj[k] || 0) / max) * 100}%"></i><b>${obj[k] || 0}</b><small>${label(k)}</small></div>`).join('')}</div>`; };
  const hand = () => { const s = sampleHand(deck, cards, (Date.now() ^ (Math.random() * 1e9)) >>> 0); const face = (id) => `<div class="card">${cardFace(makeDef(cards.get(id)), { small: true })}</div>`; return `<h4>Opening hand</h4><div class="cardrow wrap">${s.hand.map(face).join('')}</div><h4>Your next draws</h4><div class="cardrow">${s.next.map(face).join('')}</div><p class="hint">Security (face down in a game): ${h(s.security.map((id) => cards.get(id)?.name || id).join(', '))}</p>`; };
  app.innerHTML = `<div class="screen"><div class="bar"><button class="icon" data-k="back">←</button><h2>Deck Lab</h2><span></span></div>
    <p><b>${h(deck.title)}</b> · ${a.size} cards + ${a.eggCount} Digi-Egg${a.eggCount === 1 ? '' : 's'}</p>
    <div class="labstats"><div><b>${a.types.Digimon}</b><small>Digimon</small></div><div><b>${a.types.Tamer}</b><small>Tamers</small></div><div><b>${a.types.Option}</b><small>Options</small></div></div>
    <h4>Digimon by level</h4>${bars(a.levels, [3, 4, 5, 6, 7], (k) => `Lv.${k}`)}
    <h4>Play costs</h4>${bars(a.costs, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], (k) => (k === 13 ? '13+' : k))}
    <h4>Colours</h4><p>${Object.entries(a.colors).sort((x, y) => y[1] - x[1]).map(([c, n]) => `<span class="tag">${h(c)} ${n}</span>`).join(' ')}</p>
    <h4>Roles <small>(read from card text)</small></h4><ul class="labroles"><li>Memory gain <b>${a.roles.memory}</b></li><li>Card draw <b>${a.roles.draw}</b></li><li>Removal <b>${a.roles.removal}</b></li><li>Blockers <b>${a.roles.blockers}</b></li><li>Security effects <b>${a.roles.security}</b></li></ul>
    <h4>Odds</h4><ul class="labroles"><li>A level 3 in your opening 5 <b>${pct(a.odds.lv3)}</b></li><li>…by your 2nd draw <b>${pct(a.odds.lv3By2)}</b></li><li>A Tamer in your opening 5 <b>${pct(a.odds.tamer)}</b></li><li>A memory card in your opening 5 <b>${pct(a.odds.memory)}</b></li></ul>
    ${a.gaps.length ? `<h4>Digivolution gaps</h4><ul class="warns">${a.gaps.map((x) => `<li>${h(x)}</li>`).join('')}</ul>` : '<p class="ok">✓ Every Digimon has something in the deck to digivolve from.</p>'}
    <div class="samplehand">${hand()}</div><div class="acts"><button class="btn ghost" data-k="again">Draw another hand</button><button class="btn go" data-k="play">▶ Play this deck</button></div></div>`;
  app.onclick = (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k === 'back') return go('deck', key);
    if (k === 'again') { $('.samplehand', app).innerHTML = hand(); return; }
    if (k === 'play') return go('play', { mine: key });
  };
};

// ---------- theme: dark / light / custom (changes apply and save straight away, as in Commander Realms) ----------
function themePickerHtml(s) {
  const mode = themeMode(s);
  const c = { ...CUSTOM_DEFAULT, ...(s.customTheme || {}) };
  const card = (v, l, extra = '') => `<label class="themecard"><input type="radio" name="theme" value="${v}" ${mode === v ? 'checked' : ''}><span class="tprev ${v}" ${extra}><i></i><i></i><b></b></span>${l}</label>`;
  const pick = (k, l) => `<label>${l}<input type="color" data-c="${k}" value="${h(c[k])}"></label>`;
  return `<div class="field themepick">Theme
    <div class="themecards">${card('dark', 'Dark')}${card('light', 'Light')}${card('custom', 'Custom', `style="--cbg:${h(c.bg)};--cpanel:${h(c.panel)};--caccent:${h(c.accent)}"`)}</div>
    ${mode === 'custom' ? `<div class="customcolors">${pick('accent', 'Accent')}${pick('bg', 'Background')}${pick('panel', 'Panels')}${pick('ink', 'Text')}</div>
      <div class="presets">${CUSTOM_PRESETS.map((p, i) => `<button type="button" data-preset="${i}"><i style="background:${p.accent}"></i>${h(p.name)}</button>`).join('')}</div>
      <p class="hint">Pick four colours (or a preset); the rest of the look is worked out from them, and text stays readable.</p>` : ''}
  </div>`;
}
function bindThemePicker(el) {
  if (!el) return;
  let settings = getSettings();
  const commit = (rerender) => {
    saveSettings(settings); applyTheme(settings);
    if (rerender) { const fresh = document.createElement('div'); fresh.innerHTML = themePickerHtml(settings); el.replaceWith(fresh.firstElementChild); bindThemePicker($('.themepick', app)); }
  };
  el.querySelectorAll('input[name=theme]').forEach((r) => (r.onchange = () => { settings = { ...settings, theme: r.value }; commit(true); }));
  el.querySelectorAll('[data-c]').forEach((inp) => (inp.oninput = () => {
    const v = validHex(inp.value); if (!v) return;
    settings = { ...settings, customTheme: { ...CUSTOM_DEFAULT, ...(settings.customTheme || {}), [inp.dataset.c]: v } }; commit(false);
    const prev = el.querySelector('.tprev.custom'); if (prev) prev.style.setProperty(`--c${inp.dataset.c}`, v);
  }));
  el.querySelectorAll('[data-preset]').forEach((b) => (b.onclick = () => { const { name, ...p } = CUSTOM_PRESETS[+b.dataset.preset]; settings = { ...settings, customTheme: p }; commit(true); toast(`${name} theme`); }));
}

go(location.hash.slice(1) || 'home');
