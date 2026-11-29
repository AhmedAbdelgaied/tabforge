import { parseParked, faviconUrl, fmtDate } from '../lib/util.js';
const p = parseParked(location.href); const $ = (i) => document.getElementById(i);
const host = (() => { try { return new URL(p.url).hostname; } catch { return ''; } })();
document.title = p.title || host || 'Suspended tab';
$('t').textContent = p.title || host; $('u').textContent = p.url; $('kind').textContent = p.lazy ? 'Unloaded - not loaded yet' : 'Suspended';
$('st').classList.add(p.lazy ? 's-unloaded' : 's-suspended'); $('meta').textContent = (p.lazy ? 'Placeholder created ' : 'Suspended ') + fmtDate(p.at) + (p.y ? ' - scroll position is remembered' : '') + '. No network request is made until you load it.';
$('icon').href = faviconUrl(p.url, 32);
let done = false;
async function restore() {
  if (done || !/^https?:/i.test(p.url)) return; done = true;
  try { await chrome.runtime.sendMessage({ type: 'tf:parkedRestore', y: p.y }); } catch { /* worker asleep: scroll restore skipped */ }
  location.replace(p.url);
}
$('go').addEventListener('click', restore);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') auto(); });
async function auto() { const { settings } = await chrome.storage.local.get('settings'); if (settings?.lazy?.autoRestore !== false) restore(); }
if (document.visibilityState === 'visible' && !p.manual) auto();
