/** Registers page-world scripts only for enabled modules, so disabled modules cost nothing in pages.
 *  Every sync removes all TabForge scripts and registers them again, and records the outcome for the Diagnostics panel. */
export async function syncScripts(s) {
  const base = { matches: ['<all_urls>'], runAt: 'document_start', allFrames: true, matchOriginAsFallback: true, persistAcrossSessions: true };
  const want = [];
  if (s.modules.media) want.push({ id: 'tf-media', js: ['src/content/media-main.js'], world: 'MAIN', ...base });
  if (s.modules.network && s.network.hooks) want.push({ id: 'tf-net', js: ['src/content/net-main.js'], world: 'MAIN', ...base });
  if (s.modules.xvideo) want.push({ id: 'tf-x', js: ['src/content/x-main.js'], world: 'MAIN', ...base, allFrames: false, matches: ['https://x.com/*', 'https://twitter.com/*', 'https://mobile.twitter.com/*'] });
  if (want.length) want.push({ id: 'tf-bridge', js: ['src/content/bridge.js'], world: 'ISOLATED', ...base });
  const errors = [];
  try {
    const have = (await chrome.scripting.getRegisteredContentScripts()).map((x) => x.id).filter((i) => i.startsWith('tf-'));
    if (have.length) await chrome.scripting.unregisterContentScripts({ ids: have });
  } catch (e) { errors.push('unregister: ' + (e?.message || e)); }
  for (const w of want) { try { await chrome.scripting.registerContentScripts([w]); } catch (e) { errors.push(w.id + ': ' + (e?.message || e)); } }
  let registered = []; try { registered = (await chrome.scripting.getRegisteredContentScripts()).map((x) => x.id); } catch { /* */ }
  const status = { at: Date.now(), want: want.map((w) => w.id), registered, errors };
  await chrome.storage.local.set({ scriptStatus: status }).catch(() => {});
  if (errors.length) console.warn('[tf:scripts]', errors);
  return status;
}
