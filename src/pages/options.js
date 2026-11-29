import { $, h, send, toast, get, set, download } from './ui.js';
import { getSettings, saveSettings, replaceSettings } from '../lib/settings.js';
import { DEFAULTS } from '../lib/defaults.js';
import { exportBackup, importBackup, listAutoBackups } from '../lib/backup.js';
import { uid, fmtDate } from '../lib/util.js';
import { PAGE_SIZES } from '../lib/pdf.js';

let S = await getSettings(); let pend = {}; let timer;
const flush = async () => { const p = pend; pend = {}; S = await saveSettings(p); };
const commit = (path, v) => { set(pend, path, v); clearTimeout(timer); timer = setTimeout(flush, 350); };
const Q = ['auto', '2160', '1440', '1080', '720', '480', '360', '240', '144'];
const SECTIONS = [
  ['modules', 'Modules', 'Switch features off to remove their listeners and page scripts completely.', [
    ['modules.lazy', 'Lazy tab loading', 'bool'], ['modules.suspend', 'Suspend / discard policies', 'bool'], ['modules.network', 'Network control', 'bool'], ['modules.media', 'Media control', 'bool'], ['modules.xvideo', 'X / Twitter video tweaks', 'bool'],
    ['modules.history', 'History tracking', 'bool'], ['modules.sessions', 'Sessions & recovery', 'bool'], ['modules.catalogue', 'PDF catalogue & thumbnails', 'bool'], ['modules.menus', 'Toolbar context menu', 'bool']]],
  ['lazy', 'Lazy tab loading', 'Background tabs (middle-click, Ctrl+click, "open all") are replaced by a placeholder before they load. They load when you switch to them.', [
    ['lazy.scope', 'Which new background tabs', 'select', [['all', 'All new background tabs'], ['opener', 'Only tabs opened from another tab (links)']]],
    ['lazy.startupActiveOnly', 'Load only the active tab on startup', 'bool', 'Parks every other tab Chrome restores. Placeholders persist across restarts.'],
    ['lazy.autoRestore', 'Load automatically when the tab is shown', 'bool', 'If off, you must press "Load this page".'], ['lazy.skipPinned', 'Never lazy-load pinned tabs', 'bool']]],
  ['suspend', 'Suspension & memory', 'Suspend = placeholder with remembered scroll. Unload = forced stateless placeholder. Discard = native Chrome discard.', [
    ['suspend.action', 'Action after inactivity', 'select', [['suspend', 'Suspend'], ['unload', 'Unload'], ['discard', 'Discard']]], ['suspend.inactivityMin', 'Inactivity timeout (minutes, 0 = never)', 'number'],
    ['suspend.blacklistMin', 'Timeout for blacklisted sites (minutes)', 'number'], ['suspend.skipPinned', 'Skip pinned tabs', 'bool'], ['suspend.skipAudible', 'Skip tabs playing audio/video', 'bool'],
    ['suspend.skipDirtyForms', 'Skip tabs with unsaved form input', 'bool', 'Checked just before acting (suspend and discard).'], ['suspend.protectGroups', 'Skip tabs in tab groups', 'bool'],
    ['suspend.protectFromChrome', 'Also stop Chrome auto-discarding whitelisted sites', 'bool'], ['suspend.keepLoadedMax', 'Keep at most N tabs loaded (0 = off)', 'number', 'Least recently used tabs beyond N are released.'],
    ['suspend.memoryEnabled', 'Memory-pressure policy', 'bool', 'When free system RAM drops below the threshold, release least recently used inactive tabs.'], ['suspend.memoryAvailableMB', 'Free RAM threshold (MB)', 'number'],
    ['suspend.memoryAction', 'Memory-pressure action', 'select', [['discard', 'Discard'], ['suspend', 'Suspend'], ['unload', 'Unload']]], ['suspend.memoryMaxPerRun', 'Max tabs per minute', 'number'], ['suspend.memoryMinIdleMin', 'Only tabs idle for at least (minutes)', 'number']]],
  ['network', 'Network control', 'Chrome cannot freeze a tab\'s network natively. TabForge blocks requests with declarativeNetRequest rules scoped to inactive tab IDs.', [
    ['network.blockBackground', 'Block requests from inactive tabs', 'select', [['off', 'Off'], ['safe', 'Safe: media, beacons, WebSockets, prefetch'], ['aggressive', 'Aggressive: also XHR/fetch, images, fonts']], 'Aggressive mode breaks apps that poll in the background (mail, chat) - whitelist them.'],
    ['network.excludeAudible', 'Never block tabs playing audio', 'bool'], ['network.excludePinned', 'Never block pinned tabs', 'bool'], ['network.blockWhileLoading', 'Also block tabs that are still loading', 'bool'],
    ['network.hooks', 'Install page hooks for "Stop connections"', 'bool', 'Lets TabForge close WebSockets/EventSource and abort fetch/XHR. Applies to pages loaded after enabling.']]],
  ['media', 'Media control', 'Playback, preloading and source loading are held back until you interact with that media element.', [
    ['media.autoplay', 'Autoplay', 'select', [['block', 'Block until interaction'], ['allow', 'Allow']]], ['media.preload', 'Preload / buffering', 'select', [['none', 'Force preload="none"'], ['allow', 'Leave as is']]],
    ['media.strictDefer', 'Strict: defer media source loading', 'bool', 'Holds back src assignment (also MediaSource/blob players) until interaction. Strongest buffering prevention; can confuse a few players - use site rules.'],
    ['media.quality', 'Default video resolution', 'select', Q.map((q) => [q, q === 'auto' ? 'Auto (site decides)' : q + 'p']), 'Supported players: YouTube (reliable), Twitch (best effort). Per-site values live in Site rules.']]],
  ['xvideo', 'X / Twitter video', 'Applies only on x.com / twitter.com. Experimental: X changes its page structure often.', [
    ['xvideo.inlinePlayer', 'Classic inline player', 'bool', 'Clicking a video plays/pauses it in the feed instead of opening the full-screen "reels" viewer. Controls (volume, scrubber, fullscreen button) keep working.'],
    ['xvideo.guard', 'Hide the viewer if it still opens', 'bool', 'Safety net: if a full-screen viewer appears right after a click on a video, it is hidden and the page goes back.'],
    ['xvideo.quality', 'Default resolution for all X videos', 'select', [['auto', 'Auto (X decides)'], ['1080', '1080p'], ['720', '720p'], ['480', '480p'], ['360', '360p'], ['240', '240p']], 'Applied by trimming the stream\'s variant list, so it works without opening the quality menu. Short side of the video is used (portrait videos too).'],
    ['xvideo.debug', 'Debug logging (browser console)', 'bool', 'Logs what a click on a video hits - useful if X changes its markup.']]],
  ['history', 'History', 'Local only. Incognito windows are never recorded.', [
    ['history.retainDays', 'Keep history for (days, 0 = forever)', 'number'], ['history.idleSec', 'Stop counting active time after idle (seconds)', 'number'], ['history.ignoreHosts', 'Do not record these sites', 'list', 'One pattern per line, e.g. bank.example.com']]],
  ['sessions', 'Sessions & recovery', '', [
    ['sessions.autoSnapshotMin', 'Automatic snapshot every (minutes)', 'number'], ['sessions.keepAuto', 'Automatic snapshots to keep', 'number'], ['sessions.recoverOnStartup', 'Offer recovery when far fewer tabs are open than in the last snapshot', 'bool'], ['tabs.closeSkipPinned', 'Close left/right keeps pinned tabs', 'bool']]],
  ['catalogue', 'PDF catalogue defaults', 'Thumbnails are captured locally while a tab is visible. Pages never leave your device.', [
    ['catalogue.captureThumbs', 'Capture thumbnails', 'bool'], ['catalogue.thumbWidth', 'Stored thumbnail width (px)', 'number'], ['catalogue.thumbQuality', 'JPEG quality (0.3 - 0.95)', 'number'], ['catalogue.keepThumbs', 'Thumbnails to keep', 'number'],
    ['catalogue.pdf.pageSize', 'Page size', 'select', Object.keys(PAGE_SIZES).map((k) => [k, k])], ['catalogue.pdf.orientation', 'Orientation', 'select', [['portrait', 'Portrait'], ['landscape', 'Landscape']]],
    ['catalogue.pdf.layout', 'Layout', 'select', [['grid', 'Grid'], ['list', 'List'], ['compact', 'Compact list']]], ['catalogue.pdf.columns', 'Grid columns', 'number'], ['catalogue.pdf.rows', 'Grid rows per page', 'number'],
    ['catalogue.pdf.thumbW', 'Thumbnail width (pt)', 'number'], ['catalogue.pdf.thumbH', 'Thumbnail height (pt)', 'number'], ['catalogue.pdf.margin', 'Page margin (pt)', 'number'],
    ['catalogue.pdf.sort', 'Sort by', 'select', [['window', 'Tab order'], ['title', 'Title'], ['url', 'URL'], ['domain', 'Domain'], ['lastActive', 'Last activated'], ['activeTime', 'Active time'], ['ram', 'RAM while active']]], ['catalogue.pdf.sortDir', 'Direction', 'select', [['asc', 'Ascending'], ['desc', 'Descending']]],
    ['catalogue.pdf.title', 'Document title', 'text'], ['catalogue.pdf.author', 'Author', 'text'], ['catalogue.pdf.subject', 'Subject', 'text'], ['catalogue.pdf.keywords', 'Keywords', 'text'],
    ['catalogue.pdf.includeUrl', 'Show URLs', 'bool'], ['catalogue.pdf.includeTimes', 'Show activation times & active time', 'bool'], ['catalogue.pdf.includeRam', 'Show RAM while active', 'bool'],
    ['catalogue.pdf.currentWindowOnly', 'Current window only', 'bool'], ['catalogue.pdf.includeSuspended', 'Include suspended / unloaded tabs', 'bool'], ['catalogue.pdf.forcePreviews', 'Generate missing previews before exporting', 'bool', 'Briefly switches to each tab that has no preview (loading suspended/discarded ones), captures it, then restores the tab and returns you to where you were.'], ['catalogue.pdf.filename', 'File name pattern', 'text', '{date} is replaced by a timestamp.'], ['catalogue.pdf.autoDownload', 'Download automatically after creating', 'bool']]]
];
const fieldEl = (path, type, opts) => {
  const v = get(S, path);
  if (type === 'bool') return h('input', { type: 'checkbox', checked: !!v, onchange: (e) => commit(path, e.target.checked) });
  if (type === 'number') return h('input', { type: 'number', value: v, step: 'any', onchange: (e) => commit(path, +e.target.value) });
  if (type === 'text') return h('input', { type: 'text', value: v || '', onchange: (e) => commit(path, e.target.value) });
  if (type === 'list') return h('textarea', { rows: 3, value: (v || []).join('\n'), onchange: (e) => commit(path, e.target.value.split('\n').map((x) => x.trim()).filter(Boolean)) });
  return h('select', { onchange: (e) => commit(path, e.target.value) }, ...opts.map(([val, l]) => h('option', { value: val, selected: String(v) === val }, l)));
};
function section([id, title, intro, fields]) {
  return h('section', { id }, h('h2', {}, title), intro && h('p', { class: 'dim' }, intro), ...fields.map(([path, label, type, a, b]) => {
    const opts = type === 'select' ? a : null; const help = type === 'select' ? b : a;
    return h('div', { class: 'f' }, h('label', { for: path }, label), (() => { const e = fieldEl(path, type, opts); e.id = path; return e; })(), help && h('div', { class: 'help' }, help));
  }));
}
/* Site rules */
const R_FIELDS = [['pattern', 'text', 'Site'], ['mode', ['normal', 'whitelist', 'blacklist'], 'List'], ['lazy', ['', 'default', 'always', 'never'], 'Lazy'], ['suspendAfterMin', 'number', 'Idle min'], ['autoplay', ['', 'block', 'allow'], 'Autoplay'], ['strictDefer', ['', 'on', 'off'], 'Strict'], ['preload', ['', 'none', 'allow'], 'Preload'], ['quality', ['', ...Q], 'Resolution'], ['network', ['', 'off', 'safe', 'aggressive'], 'BG network'], ['thumbnails', ['', 'off'], 'Thumbs'], ['note', 'text', 'Note']];
function rulesSection() {
  const body = h('tbody'); const wrap = h('section', { id: 'rules' }, h('h2', {}, 'Site rules, whitelist & blacklist'),
    h('p', { class: 'dim' }, 'Patterns: example.com (includes subdomains), *.example.com, example.com/path/*. Most specific rule wins per field; blank = inherit. Whitelist = never touched by automation (lazy, suspend/discard, background blocking). Blacklist = always lazy, quick release, aggressive network blocking.'),
    h('div', { class: 'row' }, h('input', { type: 'search', id: 'rq', placeholder: 'Filter rules', oninput: draw }), h('select', { id: 'rm', onchange: draw }, h('option', { value: '' }, 'All lists'), h('option', { value: 'whitelist' }, 'Whitelist'), h('option', { value: 'blacklist' }, 'Blacklist'), h('option', { value: 'normal' }, 'Other rules')),
      h('button', { class: 'primary', onclick: async () => { S = await saveSettings({ rules: [...S.rules, { id: uid(), pattern: '', mode: 'normal', enabled: true }] }); draw(); } }, 'Add rule')),
    h('div', { class: 'tw' }, h('table', { class: 'rules' }, h('thead', {}, h('tr', {}, h('th', {}, 'On'), ...R_FIELDS.map((f) => h('th', {}, f[2])), h('th'))), body)));
  function draw() {
    const q = ($('#rq')?.value || '').toLowerCase(), m = $('#rm')?.value || '';
    body.replaceChildren(...S.rules.filter((r) => (!m || r.mode === m) && (!q || (r.pattern + (r.note || '')).toLowerCase().includes(q))).map((r) => {
      const upd = async (k, v) => { S = await saveSettings({ rules: S.rules.map((x) => (x.id === r.id ? { ...x, [k]: v } : x)) }); };
      return h('tr', {}, h('td', {}, h('input', { type: 'checkbox', checked: r.enabled !== false, onchange: (e) => upd('enabled', e.target.checked) })),
        ...R_FIELDS.map(([k, t]) => h('td', {}, Array.isArray(t) ? h('select', { onchange: (e) => upd(k, e.target.value) }, ...t.map((o) => h('option', { value: o, selected: (r[k] ?? '') === o }, o || '-'))) : h('input', { type: t === 'number' ? 'number' : 'text', value: r[k] ?? '', onchange: (e) => upd(k, t === 'number' && e.target.value !== '' ? +e.target.value : e.target.value) }))),
        h('td', {}, h('button', { class: 'ghost danger', 'aria-label': 'Delete rule', onclick: async () => { S = await saveSettings({ rules: S.rules.filter((x) => x.id !== r.id) }); draw(); } }, '✕')));
    }));
  }
  draw(); return wrap;
}
function catRules() {
  const box = h('div'); const draw = () => box.replaceChildren(...(S.history.categoryRules || []).map((r, i) => h('div', { class: 'row' }, h('input', { type: 'text', value: r.pattern, onchange: (e) => upd(i, 'pattern', e.target.value) }), h('input', { type: 'text', value: r.category, onchange: (e) => upd(i, 'category', e.target.value) }), h('button', { class: 'ghost danger', onclick: async () => { S = await saveSettings({ history: { categoryRules: S.history.categoryRules.filter((_, j) => j !== i) } }); draw(); } }, '✕'))));
  const upd = async (i, k, v) => { const l = S.history.categoryRules.map((r, j) => (j === i ? { ...r, [k]: v } : r)); S = await saveSettings({ history: { categoryRules: l } }); };
  draw(); return h('section', { id: 'cats' }, h('h2', {}, 'History categories'), h('p', { class: 'dim' }, 'Pattern -> category. Applied to new visits; built-in categories cover common sites.'), box, h('button', { onclick: async () => { S = await saveSettings({ history: { categoryRules: [...(S.history.categoryRules || []), { pattern: '', category: '' }] } }); draw(); } }, 'Add category rule'));
}
function backupSection() {
  const out = h('div', { class: 'small dim' }); const file = h('input', { type: 'file', accept: '.json,application/json' }); const mode = h('select', {}, h('option', { value: 'merge' }, 'Merge into existing'), h('option', { value: 'replace' }, 'Replace rules, groups, snapshots'));
  const autos = h('div'); (async () => { const l = await listAutoBackups(); autos.replaceChildren(h('h3', {}, 'Automatic weekly copies (last 5)'), ...l.map((b) => h('div', { class: 'row' }, fmtDate(b.at), h('button', { onclick: async () => { const r = await importBackup(b.data, { mode: 'merge' }); S = await getSettings(); toast('Restored ' + JSON.stringify(r)); } }, 'Restore'))), !l.length && h('p', { class: 'dim small' }, 'No automatic copies yet - the first one is made within a day.')); })();
  return h('section', { id: 'backup' }, h('h2', {}, 'Backup & portability'), h('p', { class: 'dim' }, 'A backup contains settings, site rules, saved tab groups and session snapshots. Browsing history and PDFs are exported from their own pages.'),
    h('div', { class: 'row' }, h('button', { class: 'primary', onclick: async () => download(`tabforge-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await exportBackup(), null, 1)) }, 'Export backup'), file, mode,
      h('button', { onclick: async () => { try { const f = file.files[0]; if (!f) return toast('Choose a file first'); const r = await importBackup(JSON.parse(await f.text()), { mode: mode.value }); out.textContent = 'Imported: ' + JSON.stringify(r) + '. Reload this page to see changes.'; } catch (e) { out.textContent = 'Import failed: ' + e.message; } } }, 'Import')),
    out, autos, h('div', { class: 'row', style: { marginTop: '12px' } }, h('button', { class: 'danger', onclick: async () => { if (confirm('Reset all settings and rules to defaults?')) { await replaceSettings(DEFAULTS); location.reload(); } } }, 'Reset settings')));
}
const about = h('section', { id: 'about' }, h('h2', {}, 'Limits of the Chrome platform'), ...[
  'Per-tab RAM: Chrome exposes no stable per-tab memory API. TabForge reports each page\'s JavaScript heap (performance.memory) plus system free RAM. Use Chrome Task Manager (Shift+Esc) for true per-process memory.',
  'Network: Manifest V3 cannot cancel connections of other tabs. TabForge blocks new requests via DNR rules and closes/aborts WebSocket, EventSource, fetch and XHR through page hooks. Workers, WebRTC, service-worker traffic and already-open HTTP/2 streams cannot be touched.',
  'Media buffering: prevented by deferring media sources and forcing preload=none in the page. Players that stream through other mechanisms (Web Audio, WebRTC, Workers) are not covered. Resolution control is player-specific.',
  'Lazy loading: the first request of a middle-clicked tab can reach the network before Chrome lets an extension react; TabForge cancels it immediately and no page content, scripts or subresources load.'].map((t) => h('p', { class: 'warn small' }, t)));
function diagSection() {
  const out = h('pre', { class: 'small' }); const draw = async () => {
    const { scriptStatus: st } = await chrome.storage.local.get('scriptStatus'); let live = []; try { live = (await chrome.scripting.getRegisteredContentScripts()).map((x) => x.id); } catch { /* */ }
    out.textContent = st ? `Last sync: ${new Date(st.at).toLocaleString()}\nExpected: ${st.want.join(', ') || '(none)'}\nRegistered now: ${live.join(', ') || '(none)'}\nErrors: ${st.errors.length ? st.errors.join(' | ') : 'none'}` : 'No registration has run yet - press "Re-register".';
  };
  draw();
  return h('section', { id: 'diag' }, h('h2', {}, 'Diagnostics'), h('p', { class: 'dim' }, 'Media and X features depend on page scripts being registered. Tabs that were open before registration must be reloaded. The toolbar popup shows whether the media gate is active on the current page.'),
    out, h('div', { class: 'row' }, h('button', { onclick: async () => { out.textContent = 'Working...'; try { await send({ type: 'tf:resync' }); } catch (e) { toast(e.message); } draw(); } }, 'Re-register page scripts'), h('button', { onclick: draw }, 'Refresh')));
}
const all = [...SECTIONS.map(section), rulesSection(), catRules(), backupSection(), diagSection(), about];
$('#main').append(...all);
const links = [...SECTIONS.map((s) => [s[0], s[1]]), ['rules', 'Site rules & lists'], ['cats', 'History categories'], ['backup', 'Backup & portability'], ['diag', 'Diagnostics'], ['about', 'Platform limits']];
$('#nav').append(...links.map(([id, t]) => h('a', { href: '#' + id }, t)));
addEventListener('beforeunload', () => { if (Object.keys(pend).length) flush(); });
