# Developer notes

## Layout
- `js/cards.js` — text parser. `normText` (brackets, reminder text), `parseText` splits text into abilities by timing
  tags (a tag only starts an ability at the start of a sentence), `parseAbility`, `parseEffectSentence` + `rule(...)`
  list, `parseWho` (strict: "1 of your opponent's Digimon with 4000 DP or less" → filter; unknown words → null),
  `parseCond`, `parseStatic` (continuous [Your Turn]/[All Turns] effects), `EVENT_RE` ("When this Digimon attacks, …").
  `makeDef(raw)` builds a card definition with `kw`, `abilities`, `inhKw`, `inherited`, `manual`.
- `js/engine.js` — `Game`: memory (`memory` > 0 is player 0's side; `mem(pl)`), turns and phases, `legalActions`,
  `digivolve`, `attack` → block → `securityCheck` / `battle`, `deleteStack` (Armor Purge / Evade / Barrier /
  Fortitude, [On Deletion]), `statics` / `dp` / `kw` (inherited effects, continuous effects, temporary boosts with an
  `expires` turn), `triggerOn`, `fireEvent`, `runAbility` → `effect`.
  A stack is `{ cards: [bottom … top], suspended, enteredTurn, temp }`.
- Tokens: `play N [Name] Token` (stats from the reminder text, kept in `TOKENS` in js/cards.js); tokens leave the game
  instead of going anywhere. Cost prefixes: "By deleting …, ", "suspend this Tamer to …"; play-cost reductions
  (`playReduce`, `playReduceTrash`); `<Delay>` Options (`ab.delay`, `placeSelf`); `<Blast Digivolve>`; Overflow; Alliance.
- `js/analysis.js` — Deck Lab stats (levels, costs, colours, roles, opening-hand odds, digivolution gaps).
- Dev → Decks checks a deck card by card and sends it to Claude as a GitHub issue ("Deck check: …", labels `rule-fix`,
  `my-deck`): build every ⚠ card in generally, test with the full list, then close the issue.
- `js/ai.js` — `AIController('normal' | 'easy')`, `GoldfishController`.
- `js/carddb.js` — DigimonCard.io lookups (batched card numbers, ~1 request/0.8 s), IndexedDB cache, `fromApi`.
- `js/data/demo.js` — invented demo cards and decks (offline play, tests).
- `js/deckparse.js`, `js/storage.js`, `js/ui/board.js` (board, HumanController, watch mode, Tools),
  `js/ui/devui.js` (Dev menu), `js/ui/explain.js`, `js/app.js` (screens).
- Bump `VERSION` in `sw.js` and `APP_VERSION` in `js/devfixes.js` together on every change; add new files to `SHELL`.

- Hold to preview (v1.07): `js/ui/hold.js`. `cardFace` registers each def in `PREVIEW` under `data-pv`; a 380 ms press opens the big view, letting go closes it, and the click after a hold is swallowed.
- Starter wordings (v1.07): granted abilities in quotes (`grantAb`, kept in `st.temp` and read by `abilitiesOf`), `forceAttack`, `handTrash` / `secRemoved` events, attack events that know their target (`atPlayer` / `atDigimon`), "trash up to N" + `memPerTrashed`, `ignoreColorTamer`, `anyOf` card filters. `runAbility` saves and restores `memo`, so an event inside an effect doesn't wipe it.

- Real card data (v1.08): `makeDef` first runs `splitHeadings` — no-break spaces become spaces, full-width ＜＞ become <>, and "Inherited Effect …" / "Security Effect …" inside a field move to the right place. Keyword-only lines after a tagged ability are keywords. `[Digivolve] Lv.N w/[X] in name|text: Cost C` → special evo with `nameIncl` / `textIncl`.

- Inherited sweep (v1.09): `[End of Attack]` timing (runs after `attackInner`; `curAttack` is cleared there), `battleWin` event from `battle()`, `secDp` statics (opponent's security Digimon DP, applied in `securityCheck`), `stripSource`, self `redirect`, `myAttack` switched events, owner-aware `secRemoved`, more `parseCond` (name/text/trait lists, suspended, level, hand size, trash size). Headings only split at a line start before a tag; `[Digivolve]`/Link/DigiXros lines always go to the main text.

- Drag and drop (v1.10): `js/ui/drag.js`, attached in `BoardView.mount()` (not when watching). It only reads `view.acts` and calls `view.resolveAction`, so it can't do anything a tap can't. A drag starts on a mostly-vertical move (sideways still scrolls); targets come from each act (`digivolve` → its stack, `attack` → its target, everything else from the hand → the battle area). More than one act for the same drop → a short choice sheet.

- Rebuild (v1.11): rules fixes (revealed cards go to the deck bottom, kw recursion guard, turn-player-first triggers with `orderTriggers` → `ctrl.chooseOrder`, `deleteMany`, Twice Per Turn counts, opponent's-turn start/end timings, Blitz/Collision/Progress/Vortex/Iceclad/Save/Decoy/Scapegoat, generic [Counter], `isDeckLegal`); parser coverage 822 → 1120 real cards (`parseEvoSpec`/`evoFits`, colour DNA via `dnaSide`, `parseCond2`/`fieldCount`, `cardPhrase`, `evoReduce`, `mayAttack`, `revealPlay`…); UI: `ui/prompts.js` (order/blocker sheets), `ui/fx.js` (security reveal, timing chips via `io.ability`), `ui/coach.js` (How to play + guided match), `ui/uilogic.js` (costly-play warning, memory preview, log text). `node tests/run.mjs` also runs rules2/parser2/ui2.

- Dev menu v1.12 (after Commander Realms' v28–v1.86 dev tools):
  - `js/devadvice.js` (no DOM): `diagnose(text, info)` → `{ ok, problems: [{ part, kind: event|cond|cost|keyword|who|effect|timing, why, tip }], nearest, rewrites, note }`; `WORDINGS` is the list of known-good game wordings used for "Closest wordings" (a test checks each parses); `rewrites()` simplifies a sentence until it parses.
  - `js/ui/explain.js`: plain words for every effect type, condition (`explainCond`), trigger (`explainEvent`) and always-on kind (`explainStatic`). `tests/dev2.mjs` fails if the parser gains a kind without words.
  - Fix editor: "How to fix it" panel, tap a closest wording to insert it, "Start a note for me", ▶ Test this card. Found and Cards show the reason per line.
  - Card editor (Cards → ✎ Edit text): whole-card overrides `{ main, inherited, security, notes, enabled }` in `digisim.dev.cards.v1`, applied by `makeDef` (via `cardOverride(id)`, only while dev mode is on); a note sends a `digimon-sim-card-edit` issue.
  - Options tab (`DEV_OPTION_LIST`, `devOpt(k)` = value only while unlocked): ⚠ badges on cards with manual text, opponent's hand face up, log every ability in plain words, fixed seed, memory for test games.
  - ▶ Test this card (`devTools.sandbox(id)` in app.js): demo decks, 4 copies added, one in hand, memory from Options, via `game.testSetup` (runs at the end of `start()`).
  - Guide tab replaces Syntax: the fix workflow step by step, tips, then the wording reference. `youGrammar` in engine.js fixes "You goes first" in logs.

## Tests
- `node tests/run.mjs` — parser, deck formats, API mapping, rules (memory, digivolve, security, blocking, Piercing,
  Jamming, security Tamers/Options, statics), fixes, and 30 full AI games.
- `node tools/sim.mjs 60` — AI-vs-AI balance (`A=easy`, `DA=demo-blue` etc. as environment variables).

## Fixes sent straight to Claude (rule-fix issues)
Saving a fix in Dev with a **note for Claude** opens a GitHub issue titled "Rule fix: …" labelled `rule-fix`
(silently with a fine-grained token saved under Dev → Send, otherwise via a prefilled issue page). The body has the
note, the card, the text, the owner's replacement and a JSON block (`kind: 'digimon-sim-rule-fix'`).
To process them: read the note (what the card should really do — the card text and the rules are the final
authority), implement it generally in `js/cards.js` / `js/engine.js` so every card with that wording works (only if
that isn't practical, add it to `SHIPPED_FIXES` in `js/rulefixes.js`), add a test, run the tests, bump the version,
push, then comment on the issue, label it `built-in` and close it.

Fix keys: sentence-level fixes match one sentence; for continuous/event abilities the whole ability
("[Your Turn] When …") is the key, so a replacement can rewrite all of it. `{n1}` placeholders match any number.
