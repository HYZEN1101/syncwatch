import { prefs } from './session';
import { DEFAULT_CUSTOM, validatePalette, customTokens, ensureContrast, readableOn, luminance, validHex } from './contrast';

// Central theme registry. "style" drives the .theme-dark class (see
// index.css's comment at the top of the Themes section) — everything else
// about a theme's actual colors lives in index.css's [data-theme="X"]
// blocks; this file only knows IDs, display labels, and light/dark style.
export const THEMES = [
  { id: 'legacy-light',   label: 'Legacy Light',   style: 'light' },
  { id: 'legacy-dark',    label: 'Legacy Dark',    style: 'dark'  },
  { id: 'rosewater-noir', label: 'Rosewater Noir', style: 'light' },
  { id: 'violet-noir',    label: 'Violet Noir',    style: 'dark'  },
  { id: 'midnight-mauve', label: 'Midnight Mauve', style: 'dark'  },
  { id: 'cotton-candy',   label: 'Cotton Candy',   style: 'light' },
  { id: 'amber-dusk',     label: 'Amber Dusk',     style: 'dark'  },
  { id: 'peach-sorbet',   label: 'Peach Sorbet',   style: 'light' },
  { id: 'blush-cream',    label: 'Blush Cream',    style: 'light' },
  { id: 'slate-teal',     label: 'Slate Teal',     style: 'dark'  },
  { id: 'custom', label:'Custom theme', style:'dark' },
];

const THEME_IDS = THEMES.map(t => t.id);

// Reads the stored theme, migrating old pre-multi-theme values ('dark'/
// 'light', from when this was a plain boolean toggle) to their renamed
// equivalents. Anything unrecognized (a future downgrade, corrupted
// storage, etc.) falls back to legacy-light rather than erroring. If
// nothing has ever been saved (a brand new user), falls back to the OS's
// prefers-color-scheme instead of always defaulting to light.
export function getInitialTheme() {
  const stored = prefs.get('sw-theme');
  if (stored === 'dark') return 'legacy-dark';
  if (stored === 'light') return 'legacy-light';
  if (stored && THEME_IDS.includes(stored)) return stored;
  if (!stored) {
    const prefersDark = typeof window !== 'undefined'
      && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    return prefersDark ? 'legacy-dark' : 'legacy-light';
  }
  return 'legacy-light';
}

// Applies a theme to the document and persists it. Called both on mount
// (so a theme picked on one page is already active when another page
// mounts) and whenever the user actually changes it.
export function getCustomPalette() {
  try { return validatePalette(JSON.parse(prefs.get('sw-custom-theme') || 'null')); }
  catch { return {...DEFAULT_CUSTOM}; }
}
export function saveCustomPalette(palette) {
  prefs.set('sw-custom-theme',JSON.stringify(validatePalette(palette)));
  return applyTheme('custom');
}
const appliedKeys = new Set();
export function applyTheme(themeId, preview = null) {
  const theme = THEMES.find(t => t.id === themeId) || THEMES[0];
  const root=document.documentElement;
  appliedKeys.forEach(key=>root.style.removeProperty('--color-'+key));appliedKeys.clear();
  root.setAttribute('data-theme',theme.id==='custom'?'legacy-dark':theme.id);
  const put=(key,value)=>{root.style.setProperty('--color-'+key,value);appliedKeys.add(key);};
  const custom=theme.id==='custom'?customTokens(preview||getCustomPalette()):null;
  if(custom)for(const [key,value] of Object.entries(custom))if(key!=='custom-dark')put(key,value);
  root.classList.toggle('theme-dark',custom?custom['custom-dark']:theme.style==='dark');
  const style=getComputedStyle(root);
  const get=(key,fallback)=>{const value=style.getPropertyValue('--color-'+key).trim();return validHex(value)?value:fallback;};
  const surface=get('surface','#ffffff'), panel=get('surface-container-low',surface), high=get('surface-container-highest',panel);
  const primary=get('primary','#a72e4a'), secondary=get('secondary','#814b7f');
  const text=get('on-surface',readableOn(surface));
  put('on-surface',ensureContrast(text,high));
  put('on-surface-variant',ensureContrast(get('on-surface-variant',text),high));
  put('outline',ensureContrast(get('outline',text),panel));
  put('outline-variant',ensureContrast(get('outline-variant',text),panel,3));
  put('primary',ensureContrast(primary,surface));
  put('secondary',ensureContrast(secondary,surface));
  put('on-primary',readableOn(ensureContrast(primary,surface)));
  put('on-secondary',readableOn(ensureContrast(secondary,surface)));
  put('error',ensureContrast('#ba1a1a',surface));
  put('on-error',readableOn(ensureContrast('#ba1a1a',surface)));
  put('warning',ensureContrast('#a15c00',surface));
  put('quality-good',ensureContrast('#16803d',surface));
  put('quality-fair',ensureContrast('#b45309',surface));
  put('quality-weak',ensureContrast('#dc2626',surface));
  const own=custom?.['bubble-own']||primary,peer=custom?.['bubble-peer']||high;
  put('bubble-own',own);put('bubble-own-text',readableOn(own));
  put('bubble-peer',peer);put('bubble-peer-text',ensureContrast(text,peer));
  put('on-background',ensureContrast(get('on-background',text),get('background',surface)));
  if(!preview)prefs.set('sw-theme',theme.id);
  return theme.id;
}

export function cycleTheme(currentId, direction) {
  const idx = Math.max(0, THEME_IDS.indexOf(currentId));
  const nextIdx = (idx + direction + THEME_IDS.length) % THEME_IDS.length;
  return THEME_IDS[nextIdx];
}
