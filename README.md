# TabForge

Modular Manifest V3 Chrome extension for tab, memory, network and media management. 100 % local: no telemetry, no analytics, no sync, no remote code, no third-party servers. Requires Chrome 121+.

## Install
`chrome://extensions` -> Developer mode -> **Load unpacked** -> select this folder. Pin the icon; right-click it for the full menu. Shortcuts: `Alt+Shift+S` suspend tab, `Alt+Shift+D` dashboard (rebind at `chrome://extensions/shortcuts`). Omnibox: type `tf` + Space + text to search open tabs.

## Tab states (what each action really does)
| State | What happens | Memory | Survives restart | Page state kept |
|---|---|---|---|---|
| **Close** | Tab removed | all freed | no | no |
| **Discard** | Native `tabs.discard`; tab stays, renderer freed; reloads on activation | freed | Chrome-dependent | no |
| **Suspend** | Page replaced by a tiny extension placeholder; remembers URL, title, favicon, scroll | freed | **yes** (placeholder is a normal URL) | scroll only |
| **Unload** | Forced, stateless suspend: `window.stop()`, ignores forms/media, no scroll. Also the state of *lazy* tabs that never loaded | freed | **yes** | no |
| **Stop connections** | Page stays loaded; `window.stop()`, WebSocket/EventSource closed, fetch/XHR aborted, new requests blocked until Resume | partial | no | yes |
| **Restore** | Placeholder -> real page; discarded -> reload; stopped -> resume | - | - | scroll |

## Modules (each can be disabled; disabled modules register no page scripts)
- **Lazy** (`lazy.js`): background tabs are parked on creation (`tabs.onCreated`, backed by `webNavigation.onBeforeNavigate`). Optional "load only active tab on startup".
- **Suspend/Memory** (`suspend.js`, `tabops.js`): inactivity timeout, keep-N-loaded, low-free-RAM policy; skips pinned/audible/dirty-form/grouped tabs; per-site timeouts.
- **Network** (`network.js`, `net-main.js`): session `declarativeNetRequest` rules scoped to inactive tab IDs (safe / aggressive type sets) plus page hooks for "stop connections".
- **Media** (`media-main.js`, `bridge.js`): blocks `play()`, `autoplay`, forces `preload=none`, and (strict mode) defers `src`/`<source>`/MediaSource blob attachment until a trusted gesture hits that element. Held back as well: media segment/manifest downloads (fetch/XHR) until the first interaction with a player. Resolution defaults: YouTube, Twitch, X. Popup shows whether the gate is active on the current page.
- **X / Twitter video** (`x-main.js`, runs only on x.com/twitter.com): *classic inline player* - a click on a tweet's video plays/pauses it in the feed instead of opening the full-screen reels viewer (controls keep working); *default resolution for all X videos* - HLS master playlists from `video.twimg.com` are trimmed to one variant (short side <= chosen height).
- **Downloader** (`downloader.js`, `pages/downloads.*`, `downloader/*`, `native/*`): queue with autosave and resume, section editor (timeline with draggable ranges, per-section resolution, "start/end from player", chapters as sections), merge/keep parts, presets, playlists. Two engines: **yt-dlp helper** (native messaging; any site, subtitles, audio extraction, SponsorBlock, cookies, proxy, aria2c, exact cuts, re-encoded merges) and **built-in HLS** (no install; X videos and any HLS; segment-accurate cuts). Needs optional permissions that are only requested when you press *Allow*. Helper setup: `native/README.md`.
- **History** (`history.js`): visits with timestamps, title, active time, tab events, categories; search/filter/export (CSV/JSON/PDF).
- **Sessions** (`sessions.js`): automatic + manual snapshots, lazy restore, tab-group save/restore, recovery banner after a crash with far fewer tabs than the last snapshot.
- **Window menu**: right-click the toolbar icon -> *This window*: save this window's tabs as a snapshot, export only this window as a PDF catalogue, generate missing previews, suspend/discard inactive tabs here, group by domain. *All windows* holds the global equivalents.
- **Catalogue** (`catalogue.js`, `lib/pdf.js`, `lib/reports.js`): thumbnails captured while a tab is visible; dependency-free PDF writer with clickable thumbnails/URLs, configurable layout (grid/list/compact), page size, orientation, thumbnail size, sort, metadata. Library page with search, preview, download, rename, delete. **Force previews**: for tabs without a thumbnail, TabForge briefly activates each one (loading suspended/discarded tabs), captures it, puts the tab back in its previous state and returns you to your original tab (cancelable; option to run automatically before export).
- **Backup** (`lib/backup.js`): JSON export/import (settings, rules, groups, snapshots), merge or replace, weekly rolling auto-copy.

## Site rules
Patterns: `example.com` (+subdomains), `*.example.com`, `example.com/path/*`, `https://x.com/a*`. Most specific rule wins per field. **Whitelist** = never touched by automation. **Blacklist** = always lazy, quick release, aggressive network blocking. Per-rule overrides: lazy, idle minutes, autoplay, strict defer, preload, resolution, background network, thumbnails.

## Permissions (all justified)
| Permission | Why |
|---|---|
| `tabs`, `tabGroups` | read tab URLs/state, discard/suspend, group |
| `scripting` + `<all_urls>` | memory/media probe, stop connections, page-world media & network hooks |
| `declarativeNetRequest` | block background requests (no `webRequest`, no `webRequestBlocking`) |
| `webNavigation` | earliest hook to park a background tab before it loads |
| `storage`, `unlimitedStorage` | settings; IndexedDB for history, thumbnails and PDFs |
| `alarms`, `idle` | 1-minute policy tick; stop counting active time when idle |
| `contextMenus` | toolbar-icon menu |
| `system.memory` | free/total RAM |
| `favicon` | favicons from Chrome's local cache (no requests to sites) |
| *optional:* `nativeMessaging`, `downloads`, `offscreen` | only requested when you enable the Downloader: talk to the yt-dlp helper, autosave files, assemble segments in the background |

No `downloads`, `history`, `bookmarks`, `cookies`, `notifications`, no `externally_connectable`, no remote scripts, no `eval`.

## Privacy
Everything lives in `chrome.storage.local/session` and IndexedDB on this device. Incognito tabs are never recorded, parked, thumbnailed or catalogued. Thumbnails can be disabled per site. See `LIMITATIONS.md` for what Chrome does not allow.

## Layout
`manifest.json` · `src/background/index.js` (listener wiring) · `src/modules/*` (features) · `src/lib/*` (settings, rules, db, state, pdf, reports, backup) · `src/content/*` (page scripts, registered dynamically) · `src/pages/*` (popup, dashboard, settings, history, PDF library, parked placeholder).

## Verification status (updated)
Also verified here: native host end to end against a local two-resolution HLS stream (probe; two sections at different resolutions; only 4 of 10 segments fetched for a 6 s section; lossless and re-encoded merges; stop leaves resumable files); installer + launcher protocol; built-in HLS engine (variant picking, segment-only download, merge); media gate behaviour in a DOM simulator; X click classification against a stub.

## Earlier verification status
Verified in a sandbox: all JS parses; rule matching unit tests; PDF writer output passes `qpdf --check`, opens with correct metadata and link annotations, renders correctly in poppler. **Not verified:** runtime behaviour inside Chrome (no browser was available). Expect to shake out edge cases when you first load it; start with `chrome://extensions` -> *Service worker* console for errors.
