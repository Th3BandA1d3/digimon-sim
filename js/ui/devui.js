// Dev menu (owner only): text the game couldn't automate, local rule fixes with a builder and a live check,
// keyword status, wording tips, and sending fixes to Claude as GitHub issues.
import { $, $$, h, toast, sheet, download } from './dom.js';
import { parseEffectText, parseText, KEYWORDS, TIMING_TAGS } from '../cards.js';
// "onPlay" → "[On Play]" for the check lists.
const TAG_NAME = Object.fromEntries(Object.entries(TIMING_TAGS).map(([k, v]) => [v, `[${k.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/'S\b/, "'s")}]`]));
const tagName = (t) => TAG_NAME[t] || t;
const whyLine = (x) => { const p = diagnose(x).problems[0]; return p ? `<div class="explain">↳ ${h(kindWord(p.kind))}: ${h(p.why)}</div>` : ''; };
import { APP_VERSION, devOn, devUnlocked, lockDev, setDev, checkDevCode, listFound, saveFound, localFixes, saveLocalFixes, upsertFix, normRule, fixFor, setPreviewFix, wildcardFix, exportBundle,
  TEMPLATES, TIMINGS, CONDITIONS, REPO, ghToken, setGhToken, sendFixToClaude, manualIssueUrl, sentStatus, deckIssue, sendIssue, recordFound } from '../devfixes.js';
import { makeDef } from '../cards.js';
import { cardDetails } from './board.js';
import { explainEffect, explainCond, explainEvent, explainStatic } from './explain.js';
import { diagnose, kindWord } from '../devadvice.js';
import { listCardOverrides, saveCardOverride, cardOverride, cardEditIssue, DEV_OPTION_LIST, devOptions, setDevOption } from '../devfixes.js';
let TOOLS = {}; // set by devScreen: { decks, cardsFor, test, lookup, sandbox }

// Dev login (from Settings: tap the version number seven times). Same passcode and behaviour as Commander Realms:
// the menu stays open until the app is closed, then needs the passcode again.
export function devUnlock(onDone, onCancel) {
  let done = false;
  const s = sheet(`<h3>Developer</h3><p class="hint">Enter the dev passcode${devOn() ? ' to open the Dev menu (it locks again when the app is reopened)' : ' to turn on the Dev menu on this device'}.</p>
    <form><input name="c" type="password" autocomplete="off" placeholder="Passcode"><div class="acts"><button class="btn go">Unlock</button></div></form>`, { onClose: () => { if (!done) onCancel?.(); } });
  const inp = s.el.querySelector('[name=c]'); setTimeout(() => inp?.focus(), 250);
  s.el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    if (!(await checkDevCode(inp.value))) { toast('Wrong passcode'); inp.select(); return; }
    done = true; setDev(true); s.close(); toast('Dev menu unlocked'); onDone?.();
  };
}

function check(text) {
  const t = String(text || '').trim();
  if (!t) return { ok: true, html: '<p class="ok">Empty: this text will be ignored.</p>' };
  const hasTag = /\[(on play|when digivolving|when attacking|on deletion|main|security|your turn|opponent's turn|all turns|start of your|end of your)/i.test(t) || /^<[^>]+>$/.test(t);
  if (hasTag) {
    const p = parseText(t);
    const rows = p.abilities.map((ab) => {
      const ok = !ab.unhandled.length;
      const what = ab.statics ? ab.statics.map(explainStatic) : ab.effects.map(explainEffect);
      return `<li class="${ok ? 'ok' : 'warnline'}">${ok ? '✓' : '✗'} ${h(ab.timings.map(tagName).join(' '))}${ab.event ? ` · when ${h(explainEvent(ab.event, ab.eventWho || {}))}` : ''}${ab.once ? ' · once per turn' : ''}<div class="explain">${what.map(h).join('<br>')}${ab.unhandled.length ? `<br>Not understood: ${ab.unhandled.map(h).join(' / ')}` : ''}</div>${ab.unhandled.map(whyLine).join('')}</li>`;
    });
    const kw = Object.keys(p.kw).length ? `<li class="ok">✓ keywords: ${h(JSON.stringify(p.kw))}</li>` : '';
    const un = p.unhandled.map((x) => `<li class="warnline">✗ ${h(x)}</li>`).join('');
    return { ok: !p.unhandled.length && p.abilities.every((a) => !a.unhandled.length), html: `<ul class="devcheck">${kw}${rows.join('')}${un}</ul>` };
  }
  const r = parseEffectText(t);
  const ok = !r.unhandled.length && r.effects.length;
  return { ok, html: `<ul class="devcheck">${r.effects.map((e) => `<li class="ok">✓ ${h(explainEffect(e))}</li>`).join('')}${r.unhandled.map((x) => `<li class="warnline">✗ ${h(x)}${whyLine(x)}</li>`).join('')}</ul>` };
}

// Ways to simplify a sentence so it parses (a starting point for a fix).
function suggestions(text) {
  const t = text.trim(); const out = [];
  const tries = [
    t.replace(/^if [^,]+, /i, ''),
    t.replace(/^by [^,]+, /i, ''),
    t.replace(/, and .+$/, '.'),
    t.replace(/ (?:for each|for every) .+$/i, '.'),
    t.replace(/ with (?:\[[^\]]+\] in (?:its|their) (?:name|traits?))/i, ''),
  ];
  for (const x of tries) if (x !== t && x.trim()) { const r = parseEffectText(x); if (!r.unhandled.length && r.effects.length && !out.includes(x)) out.push(x); }
  return out.slice(0, 4);
}

// "How to fix it": what part the game can't read, why, the closest wordings it knows and rewrites that work.
export function adviceHtml(text, info = {}, { buttons = true } = {}) {
  const d = diagnose(text, info);
  if (d.ok) return { d, html: '<p class="ok">✓ The game reads this line now (a fix or a newer version handles it).</p>' };
  const probs = d.problems.map((p) => `<li><span class="tag todo">${h(kindWord(p.kind))}</span> ${h(p.why)}<div class="explain">${h(p.tip)}</div></li>`).join('');
  const near = d.nearest.length ? `<h4>Closest wordings the game knows</h4><div class="acts col">${d.nearest.map((x, i) => buttons ? `<button class="btn ghost small left" data-near="${i}"><span class="tag mine">${h(kindWord(x.kind))}</span> ${h(x.text)}</button>` : `<p class="ctext">${h(x.text)}</p>`).join('')}</div>` : '';
  return { d, html: `<div class="advice"><h4>How to fix it</h4><ul class="devlist plain">${probs}</ul>${near}</div>` };
}
export function fixEditor(text, info, onSaved) {
  const adv = adviceHtml(text, info);
  const sug = [...new Set([...adv.d.rewrites, ...suggestions(text)])].slice(0, 5);
  const s = sheet(`<h3>Fix a rule</h3><p class="hint">${h(info.card || '')}${info.id ? ` (${h(info.id)})` : ''}</p>
    <div class="devorig"><small>Not automated</small><p class="orig">${h(text)}</p><a class="simlink" target="_blank" rel="noopener" href="https://digimoncard.io/api-public/search?series=Digimon%20Card%20Game&desc=${encodeURIComponent(text.replace(/\.$/, '').slice(0, 50))}">Cards with this wording (raw data) ↗</a></div>
    ${adv.html}
    <ol class="steps-guide"><li>Pick a wording below or write one in <b>Replacement</b> — the ✓/✗ list checks it as you type.</li><li><b>Save fix</b>: it works on this device straight away.</li><li>${info.id ? '<button class="btn ghost small" data-k="sandbox">▶ Test this card</button> in a quick game, or play' : 'Play'} a game to check it.</li><li>Add a note so Claude builds it in for everyone.</li></ol>
    ${sug.length ? `<h4>Rewrites that already work</h4><div class="acts col">${sug.map((x, i) => `<button class="btn ghost" data-sug="${i}">${h(x)}</button>`).join('')}</div>` : ''}
    <label class="field">Replacement (what the game should read instead; leave empty to ignore)<textarea name="rep" rows="3">${h(fixFor(text) ?? '')}</textarea></label>
    <div class="chk"></div>
    <details class="builder"><summary>Builder</summary>
      <div class="brow"><select data-b="timing"><option value="">(just the effect)</option>${TIMINGS.map((t) => `<option>${h(t)}</option>`).join('')}</select>
      <select data-b="cond"><option value="">(no condition)</option>${CONDITIONS.map((c) => `<option>${h(c)}</option>`).join('')}</select></div>
      <div class="brow"><select data-b="tpl">${TEMPLATES.map((t, i) => `<option value="${i}">${h(t.label)}</option>`).join('')}</select></div>
      <div class="bfields"></div>
      <div class="acts"><button class="btn ghost" data-k="add">Add to replacement</button></div>
    </details>
    <label class="check"><input type="checkbox" name="wild"> Any numbers (one fix for "−2000 DP", "−3000 DP"…)</label>
    <label class="field">Notes for Claude <small>(what it should really do — writing a note also <b>sends this fix to Claude</b> to build in for everyone)</small><textarea name="notes" rows="3"></textarea></label><div class="acts"><button class="btn ghost small" data-k="draft">Start a note for me</button></div>
    <div class="acts"><button class="btn go" data-k="save">Save fix</button>${fixFor(text) != null ? '<button class="btn ghost danger" data-k="del">Delete fix</button>' : ''}</div>`, { tall: true });
  const rep = $('[name=rep]', s.el); const chk = $('.chk', s.el);
  const upd = () => { const c = check(rep.value); chk.innerHTML = c.html; setPreviewFix({ match: text, replace: rep.value }); };
  const fields = () => {
    const t = TEMPLATES[+$('[data-b=tpl]', s.el).value];
    $('.bfields', s.el).innerHTML = t.fields.map((f) => f.type === 'select' ? `<label class="field">${h(f.label)}<select data-f="${f.name}">${f.options.map((o) => `<option>${h(o)}</option>`).join('')}</select></label>` : `<label class="field">${h(f.label)}<input data-f="${f.name}" type="number" value="${f.def ?? 1}" step="${f.step || 1}"></label>`).join('');
  };
  fields(); upd();
  rep.addEventListener('input', upd);
  $('[data-b=tpl]', s.el).onchange = fields;
  s.el.addEventListener('click', async (e) => {
    const sg = e.target.closest('[data-sug]'); if (sg) { rep.value = sug[+sg.dataset.sug]; upd(); return; }
    const nr = e.target.closest('[data-near]'); if (nr) { const w = adv.d.nearest[+nr.dataset.near].text; const hasTag = /^\[/.test(text.trim()); rep.value = hasTag ? w : w.replace(/^(?:\[[^\]]+\]\s*)+/, ''); upd(); toast('Inserted — now change the numbers and names to match the card'); return; }
    if (e.target.closest('[data-k=draft]')) { const n = $('[name=notes]', s.el); if (!n.value.trim()) n.value = adv.d.note; n.focus(); n.setSelectionRange(n.value.length, n.value.length); return; }
    if (e.target.closest('[data-k=sandbox]')) { setPreviewFix(null); s.close(); TOOLS.sandbox?.(info.id); return; }
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k === 'add') {
      const t = TEMPLATES[+$('[data-b=tpl]', s.el).value]; const v = {}; $$('[data-f]', s.el).forEach((i) => { v[i.dataset.f] = i.type === 'number' ? +i.value : i.value; });
      let line = t.make(v); const cond = $('[data-b=cond]', s.el).value; const tm = $('[data-b=timing]', s.el).value;
      if (cond && line) line = `${cond} ${line[0].toLowerCase()}${line.slice(1)}`;
      if (tm) line = `${tm} ${line}`;
      rep.value = (rep.value.trim() ? rep.value.trim() + ' ' : '') + line; upd(); return;
    }
    if (k === 'del') { saveLocalFixes(localFixes().filter((f) => normRule(f.match) !== normRule(text))); setPreviewFix(null); s.close(); toast('Fix deleted'); onSaved?.(); return; }
    if (k === 'save') {
      let match = text; let replace = rep.value.trim();
      const wild = $('[name=wild]', s.el).checked;
      if (wild) { const w = wildcardFix(match, replace); match = w.match; replace = w.replace; }
      const notes = $('[name=notes]', s.el).value.trim();
      const fix = { match, replace, card: info.card || '', id: info.id || '', full: info.full || '', notes, wildcard: wild, enabled: true };
      upsertFix(fix); setPreviewFix(null);
      if (notes) {
        if (!ghToken()) { window.open(manualIssueUrl(fix), '_blank'); upsertFix({ ...fix, sent: { manual: true, at: Date.now() } }); toast('Fix saved. GitHub opened with it filled in — tap Submit to send it to Claude.', 6000); }
        else { const r = await sendFixToClaude(fix); if (r.ok) { upsertFix({ ...fix, sent: { n: r.number, at: Date.now() } }); toast(`Fix saved and sent to Claude (#${r.number}).`, 4500); } else toast(`Saved here, but sending failed: ${r.error}`, 5000); }
      } else toast('Fix saved — it works on this device now. Add a note to have it built in for everyone.', 4000);
      s.close(); onSaved?.();
    }
  });
}

// Card editor (like Commander Realms' Dev → Cards → Edit): rewrite a card's whole text on this device, checked live.
export function cardEditor(raw, onDone) {
  const ov = cardOverride(raw.id) || {};
  const val = (k) => ov[k] ?? raw[k] ?? '';
  const s = sheet(`<h3>Edit text — ${h(raw.name)} <small>${h(raw.id)}</small></h3>
    <p class="hint">Write how the game should read this card. It replaces the fetched text <b>on this device</b>; the ✓/✗ lists check it as you type. The card's real text and the rules always win — add a note to have Claude build it in properly.</p>
    ${[['main', 'Main text'], ['inherited', 'Inherited effect'], ['security', 'Security effect']].map(([k, l]) => `<label class="field">${l}<textarea data-ed="${k}" rows="${k === 'main' ? 4 : 2}">${h(val(k))}</textarea></label><div class="chk" data-chk="${k}"></div>`).join('')}
    <label class="field">Notes for Claude <small>(optional — saving with a note sends it to Claude)</small><textarea name="notes" rows="2">${h(ov.notes || '')}</textarea></label>
    <div class="acts"><button class="btn go" data-k="save">Save</button>${cardOverride(raw.id) ? '<button class="btn ghost danger" data-k="reset">Back to real text</button>' : ''}</div>`, { tall: true });
  const upd = (k) => { const t = $(`[data-ed=${k}]`, s.el).value.trim(); const box = $(`[data-chk=${k}]`, s.el); if (!t) { box.innerHTML = ''; return; } box.innerHTML = check(/^\[|^</.test(t) ? t : `[Main] ${t}`).html; };
  for (const k of ['main', 'inherited', 'security']) { upd(k); $(`[data-ed=${k}]`, s.el).addEventListener('input', () => upd(k)); }
  s.el.addEventListener('click', async (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k === 'reset') { saveCardOverride(raw.id, null); s.close(); toast('Back to the real card text'); onDone?.(); return; }
    if (k !== 'save') return;
    const o = { main: $('[data-ed=main]', s.el).value.trim(), inherited: $('[data-ed=inherited]', s.el).value.trim(), security: $('[data-ed=security]', s.el).value.trim(), notes: $('[name=notes]', s.el).value.trim() };
    saveCardOverride(raw.id, o); s.close();
    if (o.notes) { const r = await sendIssue(cardEditIssue(raw.id, raw.name, o, raw)); if (r.manual) { window.open(r.url, '_blank'); toast('Saved. GitHub opened with it filled in — tap Submit to send it to Claude.', 6000); } else if (r.ok) toast(`Saved and sent to Claude (#${r.number})`, 4500); else toast(`Saved here, but sending failed: ${r.error}`, 5000); }
    else toast('Saved — new games use your text on this device', 4000);
    onDone?.();
  });
}

const KW_INFO = [
  ['Blocker', 'blocker', 'Can suspend to become the target of an opponent\'s attack.'],
  ['Security A. +N', 'sa', 'Checks N more (or fewer) security cards when attacking the player.'],
  ['Rush', 'rush', 'Can attack the turn it is played.'],
  ['Piercing', 'piercing', 'After deleting a Digimon in battle while attacking, checks one security card.'],
  ['Jamming', 'jamming', 'Isn\'t deleted by battling security Digimon.'],
  ['Reboot', 'reboot', 'Unsuspends during the opponent\'s unsuspend phase.'],
  ['Retaliation', 'retaliation', 'When deleted in battle, the Digimon it battled is deleted too.'],
  ['Recovery +N (Deck)', 'recovery', 'Puts the top N cards of your deck on top of your security stack.'],
  ['Draw N', 'draw', 'Draws N cards.'],
  ['De-Digivolve N', 'deDigivolve', 'Trashes up to N top cards of a Digimon (not below level 3).'],
  ['Armor Purge', 'armorPurge', 'When it would be deleted, trash its top card instead.'],
  ['Evade', 'evade', 'When it would be deleted, suspend it instead.'],
  ['Barrier', 'barrier', 'When it would be deleted in battle, trash your top security card instead.'],
  ['Fortitude', 'fortitude', 'When deleted with digivolution cards under it, it comes back into play.'],
  ['Alliance', 'alliance', 'When attacking, suspend another Digimon to add its DP and +1 security check.'],
  ['Tokens', 'token', 'Play N [Name] Token: stats come from the card\'s reminder text; tokens leave the game instead of going to the trash.'],
  ['Raid', 'raid', 'When attacking, switch the target to the opponent\'s highest-DP unsuspended Digimon.'],
  ['Blitz', 'blitz', 'May attack when the opponent has memory.'],
  ['Digisorption -N', 'digisorption', 'Suspend one of your Digimon to reduce a digivolve cost.', true],
  ['Collision', 'collision', 'While it attacks, opposing Digimon gain Blocker and must block.'],
  ['Decoy', 'decoy', 'Delete it to save another of your Digimon from an opponent\'s effect.'],
  ['Vortex / Overclock', 'vortex', 'End-of-turn attacks.'],
  ['Execute', 'execute', 'End-of-turn attack, then it is deleted.', true],
  ['Iceclad', 'iceclad', 'Battles compare digivolution card counts instead of DP.'],
  ['Progress', 'progress', 'Unaffected by opponent effects while attacking.'],
  ['Save / Scapegoat / Fragment', 'save', 'Card-placing and protection effects.'],
  ['Mind Link / Partition / Digi-Burst / Training / Link', 'misc', 'Not automated yet: shown as a manual step.', true],
];
const SYNTAX = [
  ['Timing first', 'Start each ability with its timing in square brackets: <code>[On Play]</code>, <code>[When Digivolving]</code>, <code>[When Attacking]</code>, <code>[On Deletion]</code>, <code>[Main]</code>, <code>[Security]</code>, <code>[Your Turn]</code>, <code>[All Turns]</code>, <code>[Start of Your Turn]</code>, <code>[End of Your Turn]</code>. Add <code>[Once Per Turn]</code> right after.'],
  ['Keywords', 'Write keywords in angle brackets on their own: <code>&lt;Blocker&gt;</code>, <code>&lt;Security A. +1&gt;</code>, <code>&lt;Rush&gt;</code>. As effects: <code>&lt;Draw 1&gt;</code>, <code>&lt;Recovery +1 (Deck)&gt;</code>, <code>&lt;De-Digivolve 1&gt; 1 of your opponent\'s Digimon.</code>'],
  ['Which Digimon', '<code>1 of your opponent\'s Digimon with 4000 DP or less</code>, <code>up to 2 of your opponent\'s level 3 Digimon</code>, <code>all of your Digimon</code>, <code>1 of your other Digimon</code>, <code>1 of your opponent\'s suspended Digimon</code>, <code>… with the lowest DP</code>, <code>… with [Greymon] in its name</code>.'],
  ['Continuous effects', 'Inside <code>[Your Turn]</code> / <code>[All Turns]</code>: <code>This Digimon gets +1000 DP.</code>, <code>This Digimon gains &lt;Blocker&gt;.</code>, <code>While you have a Tamer, this Digimon gets +2000 DP.</code>'],
  ['Events', 'Inside <code>[Your Turn]</code>: <code>When this Digimon attacks, …</code>, <code>When one of your Digimon digivolves, …</code>, <code>When an opponent\'s Digimon is deleted, …</code>.'],
  ['Conditions and costs', 'Put them first: <code>If you have a Tamer, …</code>, <code>If you have 3 or fewer security cards, …</code>, <code>By suspending this Tamer, …</code>, <code>You may …</code>.'],
  ['Durations', '<code>for the turn</code> or <code>until the end of your opponent\'s turn</code>.'],
];

// tools (from app.js): { decks(): [{ key, title, group }], cardsFor(key, onProgress) → { deck, cards: Map id→raw }, test(key), lookup(id) → raw|null }
export function devScreen(app, go, tools = {}) {
  if (!devUnlocked()) { app.innerHTML = '<div class="screen"><p class="hint center">The Dev menu is locked.</p></div>'; devUnlock(() => devScreen(app, go, tools), () => go('home')); return; }
  TOOLS = tools;
  const state = devScreen.state ||= { tab: 'found', q: '', todo: true };
  if (state.tab === 'syntax') state.tab = 'guide';
  // Check one deck card by card: every line of text the game leaves to you.
  const checkDeck = async (key) => {
    const w = sheet('<h3>Checking deck…</h3><p class="hint prog">Loading cards</p>', { dismissable: false });
    try {
      const { deck, cards } = await tools.cardsFor(key, (m) => { const el = $('.prog', w.el); if (el) el.textContent = m; });
      const rows = [...deck.eggs.map((e) => ({ ...e, egg: true })), ...deck.main].map((e) => {
        const raw = cards.get(e.id); if (!raw) return { id: e.id, name: e.name || e.id, qty: e.qty, texts: [], missing: true };
        const d = makeDef(raw);
        for (const t of d.manual) recordFound({ card: d.name, text: t.replace(/^\(inherited\) /, ''), full: [d.main, d.inheritedText && `Inherited: ${d.inheritedText}`].filter(Boolean).join('\n'), id: d.id, where: 'deck check' });
        return { id: e.id, name: d.name, qty: e.qty, egg: !!e.egg, texts: d.manual, full: [d.main, d.inheritedText && `Inherited: ${d.inheritedText}`, d.securityText && `Security: ${d.securityText}`].filter(Boolean).join('\n') };
      });
      state.dres = { key, title: deck.title, rows }; w.close(); render();
    } catch (err) { w.close(); toast(err.message || 'Could not load the cards', 5000); }
  };
  const render = () => {
    const found = listFound(); const fixes = localFixes();
    let body = '';
    if (state.tab === 'found') {
      const list = found.filter((f) => (!state.todo || fixFor(f.text) == null) && (!state.q || (f.text + f.cards.join(' ')).toLowerCase().includes(state.q.toLowerCase())));
      body = `<p class="hint">Text the game couldn't automate, from your games and deck checks. Tap one to fix it.</p><div class="acts"><button class="btn ghost small" data-k="scan">Scan all my decks</button><button class="btn ghost small" data-k="clearfound">Clear fixed ones</button></div><div class="devfilter"><input class="search" placeholder="Search" value="${h(state.q)}"><label class="check"><input type="checkbox" data-k="todo" ${state.todo ? 'checked' : ''}> Needs fix only</label></div>
        <ul class="devlist">${list.map((f) => { const why = fixFor(f.text) == null ? diagnose(f.text).problems[0] : null; return `<li data-i="${found.indexOf(f)}"><div class="dt">${h(f.text)}</div><small>${h(f.cards.slice(0, 3).join(', '))} · seen ${f.count}×</small>${why ? `<small class="why"><span class="tag todo">${h(kindWord(why.kind))}</span> ${h(why.why)}</small>` : ''}${fixFor(f.text) != null ? '<span class="tag ok">fixed here</span>' : parseEffectText(f.text).unhandled.length ? '<span class="tag todo">needs fix</span>' : '<span class="tag ok">automated now</span>'}</li>`; }).join('') || '<p class="hint">Nothing yet. Play games — text the game can\'t do is collected here.</p>'}</ul>`;
    } else if (state.tab === 'decks') {
      const opts = tools.decks ? tools.decks() : []; const groups = [...new Set(opts.map((o) => o.group))];
      const r = state.dres; const bad = r ? r.rows.filter((x) => x.texts.length) : []; const rows = r ? (state.donly ? bad : r.rows) : [];
      body = `<p class="hint">Check a whole deck card by card: <b>✓</b> means every line of its text is automated, <b>⚠</b> lists the text the game leaves to you. Fix a card here, test the deck against the AI, or send the deck to Claude.</p>
        <div class="devfilter"><select data-dsel><option value="">Choose a deck…</option>${groups.map((g) => `<optgroup label="${h(g)}">${opts.filter((o) => o.group === g).map((o) => `<option value="${h(o.key)}" ${state.dsel === o.key ? 'selected' : ''}>${h(o.title)}</option>`).join('')}</optgroup>`).join('')}</select>
          <button class="btn ghost small" data-k="dcheck" ${state.dsel ? '' : 'disabled'}>${r && r.key === state.dsel ? 'Check again' : 'Check it'}</button></div>
        ${r ? `<p><b>${h(r.title)}</b>: <b>${r.rows.length - bad.length} of ${r.rows.length}</b> cards fully automated${bad.length ? ` · <b>${bad.length}</b> with ⚠ text` : ' — nothing left to fix'}.</p>
          ${r.rows.some((x) => x.missing) ? `<p class="warnline">Not found on DigimonCard.io: ${h(r.rows.filter((x) => x.missing).map((x) => x.id).join(', '))}</p>` : ''}
          <div class="acts"><button class="btn go small" data-k="dtest">▶ Test vs AI</button><button class="btn ghost small" data-k="dsend">${bad.length ? 'Send all to Claude' : 'Send deck to Claude'}</button><button class="btn ghost small" data-k="dcopy">Copy for Claude</button></div>
          <label class="field">Note for Claude <small>(optional, sent with the deck)</small><textarea data-dnote rows="2" placeholder="e.g. tokens should be able to block">${h(state.dnote || '')}</textarea></label>
          <label class="check"><input type="checkbox" data-k="donly" ${state.donly ? 'checked' : ''}> ⚠ only</label>
          <ul class="devlist">${rows.map((x) => `<li data-drow="${h(x.id)}"><div class="dt"><b>${h(x.name)}</b> <small>${h(x.id)}${x.qty > 1 ? ` ×${x.qty}` : ''}${x.egg ? ' · egg' : ''}</small></div>
            ${x.texts.length ? `<small class="warnline">${h(x.texts.join(' · '))}</small>` : ''}<span class="tag ${x.missing ? 'todo' : x.texts.length ? 'todo' : 'ok'}">${x.missing ? 'not found' : x.texts.length ? `⚠ ${x.texts.length}` : '✓'}</span>
            <span class="acts">${x.texts.length ? '<button class="btn ghost small" data-da="fix">Fix</button>' : ''}${x.missing ? '' : '<button class="btn ghost small" data-da="card">How it reads</button>'}</span></li>`).join('')}</ul>` : '<p class="hint">Pick one of your decks or a starter deck, then tap <b>Check it</b>. Text it finds also goes to Found.</p>'}`;
    } else if (state.tab === 'cards') {
      const recent = [...new Set(found.flatMap((f) => (f.ids ? Object.values(f.ids) : [])).filter(Boolean))].slice(0, 16);
      body = `<p class="hint">Look up any card by its number to see exactly how the game reads it — each ability, what it does, and any text it can't do yet — and fix lines from there.</p>
        <form class="cardsearch devfilter"><input name="cq" placeholder="Card number, e.g. BT22-064" autocomplete="off" value="${h(state.cq || '')}" style="flex:1"><button class="btn go small">Open</button></form>
        ${recent.length ? `<h4>Cards from Found</h4><div class="acts">${recent.map((id) => `<button type="button" class="btn ghost small" data-cardid="${h(id)}">${h(id)}</button>`).join('')}</div>` : ''}`;
    } else if (state.tab === 'fixes') {
      body = `<ul class="devlist">${fixes.map((f, i) => `<li><div class="dt">${h(f.match)}</div><small>→ ${h(f.replace || '(ignored)')}${f.card ? ` · ${h(f.card)}` : ''}</small>${f.sent ? `<span class="tag mine">${f.sent.n ? (state.issueState?.[f.sent.n] === 'closed' ? 'built in ✓' : `sent #${f.sent.n}`) : 'sent via GitHub'}</span>` : f.notes ? '<span class="tag todo">not sent</span>' : ''}
        <span class="acts"><button class="btn ghost small" data-edit="${i}">Edit</button><button class="btn ghost small" data-tog="${i}">${f.enabled === false ? 'Turn on' : 'Turn off'}</button>${f.notes && !f.sent?.n ? `<button class="btn ghost small" data-resend="${i}">Send to Claude</button>` : ''}</span></li>`).join('') || '<p class="hint">No fixes yet.</p>'}</ul>`;
      const nums = fixes.map((f) => f.sent?.n).filter(Boolean);
      if (nums.length && !state.issueState && !state.loading) { state.loading = true; sentStatus(nums).then((st) => { state.issueState = st; if (state.tab === 'fixes') render(); }); }
    } else if (state.tab === 'keywords') {
      body = `<ul class="devlist">${KW_INFO.map(([n, k, d, manual]) => `<li><div class="dt"><b>${h(n)}</b></div><small>${h(d)}</small><span class="tag ${manual ? 'todo' : 'ok'}">${manual ? 'not automated' : 'automated'}</span></li>`).join('')}</ul>`;
    } else if (state.tab === 'options') {
      const o = devOptions(); const edits = Object.entries(listCardOverrides());
      body = `<p class="hint">Testing switches. They only work while the Dev menu is unlocked, so players never see them.</p>
        <ul class="devlist plain">${DEV_OPTION_LIST.map((d) => `<li><label class="${d.type === 'number' ? 'field' : 'check'}">${d.type === 'number' ? `${h(d.label)}<input type="number" data-opt="${d.key}" value="${h(String(o[d.key] ?? ''))}" placeholder="random">` : `<input type="checkbox" data-opt="${d.key}" ${o[d.key] ? 'checked' : ''}> ${h(d.label)}`}</label><small>${h(d.hint)}</small></li>`).join('')}</ul>
        <h4>Cards with your own text (${edits.length})</h4><p class="hint">Made with <b>Edit text</b> on a card under Cards. They replace the fetched text on this device.</p>
        <ul class="devlist">${edits.map(([id, e]) => `<li><div class="dt"><b>${h(id)}</b> ${e.notes ? `<small>${h(e.notes.slice(0, 80))}</small>` : ''}</div><span class="acts"><button class="btn ghost small" data-cardid="${h(id)}">Open</button><button class="btn ghost small" data-cedtog="${h(id)}">${e.enabled === false ? 'Turn on' : 'Turn off'}</button><button class="btn ghost small danger" data-ceddel="${h(id)}">Remove</button></span></li>`).join('') || '<p class="hint">None yet.</p>'}</ul>`;
    } else if (state.tab === 'guide') {
      body = `<h4>How to fix a card, step by step</h4><ol class="steps-guide">
        <li><b>Find it.</b> Found collects every line the game left to you; Decks checks a whole deck; Cards opens any card number.</li>
        <li><b>Read the advice.</b> Each line says which part the game can't read — the <i>trigger</i> (“When …,”), a <i>condition</i> (“If …,”), a <i>cost</i> (“By …,”), <i>which Digimon</i>, a <i>keyword</i>, or the <i>action</i> — and shows the closest wordings it already knows.</li>
        <li><b>Rewrite it.</b> Tap a closest wording or a rewrite, then change the numbers and names to match the card. The ✓/✗ list checks every sentence as you type and says in plain words what it will do.</li>
        <li><b>Or edit the whole card.</b> Cards → Edit text rewrites a card's main, inherited and security text at once (good when the wording is spread over several lines).</li>
        <li><b>Test it.</b> ▶ Test this card starts a quick game with the card in your hand and memory to spend (Options sets how much). Turn on “Log every ability” to see exactly what ran.</li>
        <li><b>Send it to Claude.</b> A note (Start a note for me fills one in) sends the fix as a GitHub issue; Claude builds the wording into the game for everyone and closes it — Fixes shows <i>built in ✓</i>.</li></ol>
        <h4>Tips</h4><ul class="devlist plain"><li>Fix the <b>first</b> problem the advice lists — later parts often start working once it does.</li><li>A replacement can be several sentences, or whole abilities with timings (“[Your Turn] When …”).</li><li><b>Any numbers</b> makes one fix cover the same wording with other numbers (−2000/−3000 DP …).</li><li>Leave Replacement empty to make the game ignore a line (for reminders or flavour).</li><li>The real card text and the comprehensive rules always win over a fix.</li></ul>
        <h4>Wording the game knows</h4><dl class="syntax">${SYNTAX.map(([t, d]) => `<dt>${h(t)}</dt><dd>${d}</dd>`).join('')}</dl>`;
    } else {
      body = `<p class="hint">Saving a fix with a note for Claude sends it as a GitHub issue on ${h(REPO)}. Without a token, GitHub opens with it filled in and you tap Submit.</p>
        <label class="field">GitHub token <small>(fine-grained, this repo only, Issues: read and write — kept on this device)</small><input name="tok" type="password" value="${h(ghToken())}" placeholder="github_pat_…"></label>
        <div class="acts"><button class="btn ghost" data-k="tok">Save token</button><button class="btn ghost" data-k="json">Download all fixes (JSON)</button><button class="btn ghost" data-k="copy">Copy all fixes for Claude</button></div>
        <h4>Developer mode</h4><p class="hint">The Dev menu locks every time the app is reopened; enter the passcode again to come back.</p><div class="acts"><button class="btn ghost" data-k="relock">Lock now</button><button class="btn ghost danger" data-k="lock">Turn off Dev menu on this device</button></div><p class="hint">App ${APP_VERSION}</p>`;
    }
    app.innerHTML = `<div class="screen"><div class="bar"><button class="icon" data-k="back">←</button><h2>Dev</h2><span></span></div>
      <div class="tabs devtabs">${[['found', 'Found'], ['decks', 'Decks'], ['cards', 'Cards'], ['fixes', `Fixes (${fixes.length})`], ['options', 'Options'], ['guide', 'Guide'], ['keywords', 'Keywords'], ['send', 'Send']].map(([k, l]) => `<button class="${state.tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>${body}</div>`;
    const sb = $('.search', app); if (sb) sb.oninput = () => { state.q = sb.value; const p = sb.selectionStart; render(); const n = $('.search', app); n.focus(); n.setSelectionRange(p, p); };
  };
  const openCard = async (id) => {
    id = String(id || '').trim().toUpperCase(); if (!id) return;
    const w = sheet('<p class="hint">Looking up the card…</p>', { dismissable: false });
    let raw = null; try { raw = await tools.lookup(id); } catch { /* offline */ } w.close();
    if (!raw) { toast(`${id} wasn't found (check the number, or your connection)`, 4000); return; }
    const d = makeDef(raw); const ov = cardOverride(d.id);
    const part = (label, text) => { if (!text) return ''; const c = check(/^\[|^</.test(text.trim()) ? text : `[Main] ${text}`); return `<h4>${label}</h4><p class="ctext">${h(text)}</p>${c.html}`; };
    const s = sheet(`${cardDetails(d)}<h3>How the game reads it</h3>${part('Main text', d.main)}${part('Inherited', d.inheritedText)}${part('Security', d.securityText)}
      ${Object.keys(d.kw).length ? `<p class="ok">Keywords: ${h(Object.keys(d.kw).join(', '))}</p>` : ''}${d.evo.some((x) => x.name) ? `<p class="hint">Special digivolve: ${h(d.evo.filter((x) => x.name).map((x) => `[${x.name}] → ${x.cost}`).join(', '))}</p>` : ''}
      ${d.manual.length ? `<h4>Not automated (${d.manual.length})</h4><ul class="devlist plain">${d.manual.map((t, i) => { const p = diagnose(t.replace(/^\(inherited\) /, ''), { card: d.name, id: d.id }).problems[0]; return `<li><div class="dt">${h(t)}</div>${p ? `<small class="why"><span class="tag todo">${h(kindWord(p.kind))}</span> ${h(p.why)}</small>` : ''}<span class="acts"><button class="btn ghost small" data-fixline="${i}">Fix this line</button></span></li>`; }).join('')}</ul>` : '<p class="ok">✓ Everything on this card is automated.</p>'}
      ${ov ? '<p class="hint"><span class="tag mine">your text</span> This card uses the text you wrote (Options lists your edited cards).</p>' : ''}
      <div class="acts"><button class="btn go small" data-k="csand">▶ Test this card</button><button class="btn ghost small" data-k="cedit">✎ Edit text</button></div>`, { tall: true });
    s.el.onclick = (ev) => {
      if (ev.target.closest('[data-k=csand]')) { ev.stopPropagation(); s.close(); return TOOLS.sandbox?.(d.id); }
      if (ev.target.closest('[data-k=cedit]')) { ev.stopPropagation(); s.close(); return cardEditor(raw, () => openCard(d.id)); }
      const b = ev.target.closest('[data-fixline]'); if (!b) return; s.close(); fixEditor(d.manual[+b.dataset.fixline].replace(/^\(inherited\) /, ''), { card: d.name, id: d.id, full: [d.main, d.inheritedText].filter(Boolean).join('\n') }, render); };
  };
  app.onchange = (e) => { const op = e.target.closest('[data-opt]'); if (op && op.type === 'number') { setDevOption(op.dataset.opt, op.value === '' ? '' : +op.value); toast('Saved'); return; } const sel = e.target.closest('[data-dsel]'); if (sel) { state.dsel = sel.value || null; return render(); } const n = e.target.closest('[data-dnote]'); if (n) state.dnote = n.value; };
  app.onsubmit = (e) => { if (!e.target.closest('.cardsearch')) return; e.preventDefault(); state.cq = new FormData(e.target).get('cq'); openCard(state.cq); };
  app.onclick = async (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k === 'back') return go('home');
    if (k === 'scan') {
      const list = tools.decks ? tools.decks().filter((d) => d.group === 'My decks') : [];
      if (!list.length) return toast('No saved decks yet — import one under My decks');
      for (const d of list) { await checkDeck(d.key); }
      state.dres = null; toast(`Scanned ${list.length} deck${list.length > 1 ? 's' : ''}`); return render();
    }
    if (k === 'clearfound') { saveFound(listFound().filter((f) => fixFor(f.text) == null && parseEffectText(f.text).unhandled.length)); toast('Cleared'); return render(); }
    if (k === 'dcheck' && state.dsel) return checkDeck(state.dsel);
    if (k === 'donly') { state.donly = e.target.checked; return render(); }
    if (k === 'dtest' && state.dres) return tools.test?.(state.dres.key);
    if ((k === 'dsend' || k === 'dcopy') && state.dres) {
      const issue = deckIssue(state.dres.title, state.dres.rows, (state.dnote || '').trim());
      if (k === 'dcopy') { try { await navigator.clipboard.writeText(`${issue.title}\n\n${issue.body}`); toast('Copied — paste it into a chat with Claude'); } catch { download('deck-check.md', `${issue.title}\n\n${issue.body}`); } return; }
      const r = await sendIssue(issue);
      if (r.manual) { window.open(r.url, '_blank'); toast(r.cut ? 'GitHub opened (list shortened) — tap Submit' : 'GitHub opened — tap Submit new issue', 5000); }
      else if (r.ok) toast(`Sent as issue #${r.number}`, 4000); else toast(r.error, 5000);
      return;
    }
    const da = e.target.closest('[data-da]');
    if (da && state.dres) {
      const row = state.dres.rows.find((x) => x.id === da.closest('[data-drow]').dataset.drow);
      if (da.dataset.da === 'card') return openCard(row.id);
      if (da.dataset.da === 'fix') { const t = row.texts[0].replace(/^\(inherited\) /, ''); return fixEditor(t, { card: row.name, id: row.id, full: row.full }, () => checkDeck(state.dres.key)); }
    }
    const cid = e.target.closest('[data-cardid]'); if (cid) return openCard(cid.dataset.cardid);
    const ct = e.target.closest('[data-cedtog]'); if (ct) { const o = listCardOverrides()[ct.dataset.cedtog]; saveCardOverride(ct.dataset.cedtog, { ...o, enabled: o.enabled === false }); return render(); }
    const cdl = e.target.closest('[data-ceddel]'); if (cdl) { saveCardOverride(cdl.dataset.ceddel, null); toast('Your text removed — the card reads its real text again'); return render(); }
    const op = e.target.closest('[data-opt]'); if (op && op.type === 'checkbox') { setDevOption(op.dataset.opt, op.checked); toast('Saved'); return; }
    if (k === 'todo') { state.todo = e.target.checked; return render(); }
    const tab = e.target.closest('[data-tab]'); if (tab) { state.tab = tab.dataset.tab; return render(); }
    if (k === 'tok') { setGhToken($('[name=tok]', app).value); toast('Saved'); return render(); }
    if (k === 'json') return download('digimon-sim-fixes.json', JSON.stringify(exportBundle(), null, 1), 'application/json');
    if (k === 'copy') { try { await navigator.clipboard.writeText(JSON.stringify(exportBundle(), null, 1)); toast('Copied'); } catch { toast('Copy not allowed — use Download'); } return; }
    if (k === 'lock') { setDev(false); toast('Dev menu turned off'); return go('settings'); }
    if (k === 'relock') { lockDev(); toast('Dev menu locked'); return go('home'); }
    const li = e.target.closest('[data-i]'); if (li) { const f = listFound()[+li.dataset.i]; const card = f.cards[0]; return fixEditor(f.text.replace(/^\(inherited\) /, ''), { card, id: f.ids?.[card], full: f.full?.[card] }, render); }
    const ed = e.target.closest('[data-edit]'); if (ed) { const f = localFixes()[+ed.dataset.edit]; return fixEditor(f.match, f, render); }
    const tg = e.target.closest('[data-tog]'); if (tg) { const l = localFixes(); const f = l[+tg.dataset.tog]; f.enabled = f.enabled === false; saveLocalFixes(l); return render(); }
    const rs = e.target.closest('[data-resend]'); if (rs) { const f = localFixes()[+rs.dataset.resend]; if (!ghToken()) { window.open(manualIssueUrl(f), '_blank'); upsertFix({ ...f, sent: { manual: true, at: Date.now() } }); return render(); } const r = await sendFixToClaude(f); if (r.ok) upsertFix({ ...f, sent: { n: r.number, at: Date.now() } }); else toast(r.error); return render(); }
  };
  render();
}
export { saveFound };
