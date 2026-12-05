// App colour theme, the same system as Commander Realms: 'dark' (the original digital-world look),
// 'light' (bright surfaces, blue accent) or 'custom' (your own accent, background, panel and text colours;
// the rest is worked out from those four). Stored in settings.theme / settings.customTheme and applied to
// <html> as data-theme plus CSS variables. Safe to import in Node (applyTheme is only called in the browser).

export const CUSTOM_DEFAULT = { accent: '#2fd4ff', bg: '#08131f', panel: '#0f2133', ink: '#e7f2fb' };
export const CUSTOM_PRESETS = [
  { name: 'Digital', accent: '#2fd4ff', bg: '#08131f', panel: '#0f2133', ink: '#e7f2fb' },
  { name: 'Courage', accent: '#ff8a2a', bg: '#1a0f08', panel: '#2a1a10', ink: '#fbeadc' },
  { name: 'Friendship', accent: '#4f8cff', bg: '#0b1226', panel: '#15203d', ink: '#e4ecff' },
  { name: 'Sincerity', accent: '#6fd86a', bg: '#0d1a10', panel: '#172a1a', ink: '#e6f5e2' },
  { name: 'Light', accent: '#ffd23f', bg: '#17140a', panel: '#272212', ink: '#fbf4dc' },
  { name: 'Virus', accent: '#c05cff', bg: '#120a1c', panel: '#20142e', ink: '#f0e6ff' },
  { name: 'Crest', accent: '#0a84ff', bg: '#f2f7ff', panel: '#ffffff', ink: '#0f1c2e' },
  { name: 'Sakura', accent: '#e0407a', bg: '#fff4f7', panel: '#ffffff', ink: '#2a1420' },
];

// Every variable a theme may set (cleared before a new theme is applied).
const VARS = ['--bg', '--panel', '--panel2', '--line', '--ink', '--muted', '--accent', '--accent2', '--accent-ink', '--accent-dim',
  '--tint', '--bg-glow', '--warn', '--soft-ink'];

const hex = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(c || '').trim()); return m ? '#' + m[1].toLowerCase() : null; };
const rgb = (c) => { const n = parseInt(hex(c).slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const toHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
// Mix a into b: t = share of b (0..1).
export const mix = (a, b, t) => { const x = rgb(a); const y = rgb(b); return toHex(...x.map((v, i) => v + (y[i] - v) * t)); };
// Relative luminance (WCAG), 0 = black, 1 = white.
export const luminance = (c) => { const l = rgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
export const validHex = hex;

// Every theme variable for a custom palette. Light or dark styling follows the background's brightness.
export function customVars(c) {
  const accent = hex(c.accent) || CUSTOM_DEFAULT.accent; const bg = hex(c.bg) || CUSTOM_DEFAULT.bg;
  const panel = hex(c.panel) || CUSTOM_DEFAULT.panel; let ink = hex(c.ink) || CUSTOM_DEFAULT.ink;
  const light = luminance(bg) > 0.4;
  if (contrast(ink, panel) < 4.5) ink = light ? '#111418' : '#f4f4f4'; // keep text readable whatever was picked
  return {
    light,
    vars: {
      '--bg': bg, '--panel': panel, '--panel2': mix(panel, ink, 0.07), '--line': mix(panel, ink, 0.2),
      '--ink': ink, '--muted': mix(ink, bg, 0.4), '--accent': accent, '--accent2': light ? '#e08a00' : '#ffb43a',
      '--accent-dim': mix(accent, '#000000', 0.25),
      '--accent-ink': contrast('#ffffff', accent) >= contrast('#111111', accent) ? '#ffffff' : '#111111',
      '--tint': light ? '20 30 60' : '255 255 255', '--bg-glow': mix(bg, accent, 0.14),
      '--warn': light ? '#b0621a' : '#f0b36a', '--soft-ink': mix(ink, panel, 0.12),
    },
  };
}

export const themeMode = (settings = {}) => (['light', 'custom', 'dark'].includes(settings.theme) ? settings.theme : 'dark');

// Apply the theme from settings to the page (call on start and whenever the setting changes).
export function applyTheme(settings = {}, root = document.documentElement) {
  const mode = themeMode(settings);
  for (const v of VARS) root.style.removeProperty(v);
  let bar;
  if (mode === 'custom') {
    const { light, vars } = customVars({ ...CUSTOM_DEFAULT, ...(settings.customTheme || {}) });
    root.dataset.theme = light ? 'light' : 'dark';
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    root.style.colorScheme = light ? 'light' : 'dark';
    bar = vars['--bg'];
  } else {
    root.dataset.theme = mode;
    root.style.removeProperty('color-scheme');
    bar = mode === 'light' ? '#eef5fc' : '#08131f';
  }
  root.dataset.themeMode = mode;
  const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.setAttribute('content', bar);
}
