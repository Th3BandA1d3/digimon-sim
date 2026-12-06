// Saved decks, settings and match records live in the browser's localStorage.
// Card data is cached separately in IndexedDB by carddb.js.
const DECKS = 'digisim.decks.v1';
const SETTINGS = 'digisim.settings.v1';
const RECORDS = 'digisim.records.v1';

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

// deck: { id, title, main: [{ id, qty, name }], eggs: [{ id, qty, name }], updated }
export function listDecks() { return read(DECKS, []).sort((a, b) => (b.updated || 0) - (a.updated || 0)); }
export function getDeck(id) { return listDecks().find((d) => d.id === id); }
export function saveDeck(deck) {
  const all = read(DECKS, []);
  deck.id = deck.id || 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  deck.updated = Date.now();
  const i = all.findIndex((d) => d.id === deck.id);
  if (i >= 0) all[i] = deck; else all.push(deck);
  write(DECKS, all);
  return deck;
}
export function deleteDeck(id) { write(DECKS, read(DECKS, []).filter((d) => d.id !== id)); }

export const DEFAULT_SETTINGS = {
  name: 'You',
  aiSpeed: 650,          // ms pause after each AI action
  showImages: true,      // card images from DigimonCard.io when online
  aiManual: 'notice',    // 'notice' | 'skip': manual steps from AI cards
  confirmPass: true,
  tips: true,
  haptics: true,          // short vibrations on attacks, security checks and wins (phones)
  playmat: 'duel',        // 'duel' (orange/blue halves) | 'theme' (theme colours) | 'plain'
  motion: true,           // animations (off = reduce motion)
  theme: 'dark',         // 'dark' | 'light' | 'custom' (customTheme: { accent, bg, panel, ink }) — see js/theme.js
  pace: 'normal',         // animation pace: 'off' | 'fast' | 'normal' (motion is kept in step: off ⇔ motion false)
  autoOrder: true,        // when two of my effects trigger together, resolve them in the default order without asking
  warnCostly: true,       // ask before an action that would end my turn while cheaper plays are left
  chips: true,            // show "[When Digivolving] Greymon" chips when an effect resolves
  coachDone: false,       // the guided first match was finished or skipped
  deckView: 'grid',       // deck page: 'grid' | 'list'
  deckSort: 'level',      // deck page: 'level' (then colour) | 'cost' | 'name'
};
export function getSettings() {
  const saved = read(SETTINGS, {});
  const s = { ...DEFAULT_SETTINGS, ...saved };
  if (!('pace' in saved) && saved.motion === false) s.pace = 'off'; // older saves only had the motion switch
  s.motion = s.pace !== 'off';
  return s;
}
export function saveSettings(s) { write(SETTINGS, s); }

export function addRecord(r) { const all = read(RECORDS, []); all.unshift({ ...r, date: Date.now() }); write(RECORDS, all.slice(0, 300)); }
export function listRecords() { return read(RECORDS, []); }
