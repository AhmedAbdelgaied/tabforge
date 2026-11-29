import { DEFAULTS } from './defaults.js';
let cache = null;
const listeners = new Set();
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
export function merge(base, over) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const k of Object.keys(over || {})) out[k] = isObj(over[k]) && isObj(base?.[k]) ? merge(base[k], over[k]) : over[k];
  return out;
}
export async function getSettings() {
  if (cache) return cache;
  const { settings } = await chrome.storage.local.get('settings');
  return (cache = merge(DEFAULTS, settings || {}));
}
export async function saveSettings(patch) {
  cache = merge(await getSettings(), patch);
  await chrome.storage.local.set({ settings: cache });
  return cache;
}
export async function replaceSettings(full) { cache = merge(DEFAULTS, full); await chrome.storage.local.set({ settings: cache }); return cache; }
chrome.storage.onChanged.addListener((c, area) => {
  if (area === 'local' && c.settings) { cache = merge(DEFAULTS, c.settings.newValue || {}); listeners.forEach((f) => f(cache)); }
});
export const onSettings = (f) => listeners.add(f);
