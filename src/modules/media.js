import { getSettings, saveSettings } from '../lib/settings.js';
import { mediaPolicy } from '../lib/rules.js';
import { hostOf, uid } from '../lib/util.js';

const isX = (h) => /(^|\.)(x|twitter)\.com$/.test(h);
export async function mediaCfg(url, top) {
  const s = await getSettings(); let c;
  if (!s.modules.media) c = { off: true };
  else { const p = mediaPolicy(top || url, s); const own = mediaPolicy(url, s); c = { ...p, quality: own.quality !== s.media.quality ? own.quality : p.quality }; }
  if (s.modules.xvideo && isX(hostOf(url))) c.x = { inline: s.xvideo.inlinePlayer, quality: s.xvideo.quality, debug: s.xvideo.debug, guard: s.xvideo.guard !== false };
  return c;
}
const REV = { highres: '4320', hd2160: '2160', hd1440: '1440', hd1080: '1080', hd720: '720', large: '480', medium: '360', small: '240', tiny: '144' };
/** Reads the current resolution from the page's player (YouTube only) and stores it as this site's default. */
export async function rememberQuality(tab) {
  let q = null;
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: () => { const p = document.getElementById('movie_player'); return p && p.getPlaybackQuality ? p.getPlaybackQuality() : null; } });
    q = REV[r?.result] || null;
  } catch { /* not injectable */ }
  if (!q) return null;
  await setSiteQuality(tab.url, q); return q;
}
export async function setSiteQuality(url, quality) {
  const s = await getSettings(); const host = hostOf(url).replace(/^www\./, ''); if (!host) return;
  const rules = [...s.rules]; const r = rules.find((x) => x.pattern === host);
  if (r) r.quality = quality; else rules.push({ id: uid(), pattern: host, mode: 'normal', enabled: true, note: 'resolution', quality });
  await saveSettings({ rules });
}
export async function setSiteAutoplay(url, autoplay) {
  const s = await getSettings(); const host = hostOf(url).replace(/^www\./, ''); if (!host) return;
  const rules = [...s.rules]; const r = rules.find((x) => x.pattern === host);
  if (r) r.autoplay = autoplay; else rules.push({ id: uid(), pattern: host, mode: 'normal', enabled: true, note: 'media', autoplay });
  await saveSettings({ rules });
}
