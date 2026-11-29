# Chrome platform limitations (and how TabForge works around them)

## Background network interception
* MV3 has no blocking `webRequest`. TabForge uses `declarativeNetRequest` **session rules with `tabIds`**: requests of *other* resource types from chosen tabs are blocked at the network layer. Rules are rebuilt on tab activation/updates (<1 s), so a tab can issue a few requests right after being backgrounded and right before being shown.
* "Safe" mode blocks media, beacons, WebSockets, WebTransport, prefetch-type (`other`). "Aggressive" also blocks XHR/fetch, images and fonts, which **breaks background polling apps** (mail, chat, dashboards). Use whitelist rules.
* DNR cannot block the *main frame* navigation of an existing tab without breaking it; requests made by Workers/ServiceWorkers have no tab ID and are not covered.

## Terminating connections
* No API closes another tab's sockets. "Stop connections" combines `window.stop()`, page-world hooks (`WebSocket`, `EventSource`, `fetch`, `XMLHttpRequest`, `sendBeacon`) and a DNR block. Hooks exist only in pages loaded **after** the network module/hooks were enabled and cannot see Workers, WebRTC, WebTransport, or sockets created before injection; `window.stop()` and DNR still apply.
* Already-established HTTP/2/3 connections stay in Chrome's pool; only new requests are prevented.

## Per-tab RAM
* `chrome.processes` is Dev/Canary only; Task-Manager data is not available to stable extensions. TabForge reports **JS heap** (`performance.memory`, coarse and renderer-wide for same-process tabs) per tab and **system free RAM** via `system.memory`. "RAM while active" in PDFs is the average/max of JS-heap samples taken once a minute while the tab was active.

## Media buffering / resolution
* Prevention is page-world: patched `play`, `src`, `preload`, `autoplay`, `load`, `Audio()`, plus a MutationObserver for parser-inserted elements. Elements created in closed shadow roots, media driven by Web Audio/WebRTC/Workers, and players that fetch segments without a `<video>` element are not covered. Race: the policy arrives asynchronously (~ms), so `play()` calls are queued until then.
* Resolution is player-specific: YouTube (storage key + player API) and Twitch (best effort). Other sites need an adapter in `media-main.js`.

## Lazy loading
* Chrome notifies extensions after tab creation; the first request of a middle-clicked tab may already be in flight. TabForge navigates the tab to its placeholder immediately; the document never commits, so no page scripts or subresources run. Server logs may still show one aborted request.
* Placeholders add a history entry (back from a restored tab returns to the same page).
* `chrome://`, extension pages, Web Store and `file://` URLs are not parked.

## Other
* Thumbnails: `captureVisibleTab` only captures the visible tab, rate-limited to ~2/s; suspended tabs reuse the last stored thumbnail for that URL.
* PDF text: standard Helvetica (Latin-1/WinAnsi) is native/selectable; other scripts (Arabic, CJK, ...) are rendered as images by canvas.
* Vertical tabs: "close left/above" uses tab index order, which is the strip order in both layouts.
* Page scripts are injected at `document_start` for new navigations only; reload existing tabs after enabling Media/Network hooks.

## X / Twitter
* Written against documented behaviour (immersive viewer opens on click; video served as HLS from `video.twimg.com`) but **not tested against the live site** - X's markup is obfuscated and changes. The inline-player mode relies on `data-testid="videoPlayer"` / `videoComponent`; if it stops working, turn on *Debug logging* and check the console. If X opens the viewer from a different element, the selector list in `x-main.js` is the one place to adjust.
* Resolution control only affects HLS streams. Progressive MP4 and GIF-style videos are untouched, and the setting cannot raise quality above what the tweet provides.
* The immersive viewer cannot be removed from X's code; the extension prevents the click that opens it.

## Forced previews
* Chrome only captures a visible tab, so forcing previews visibly switches tabs for ~3-4 s each, resets their "last accessed" time (idle timers restart) and loads suspended/discarded tabs temporarily (they are suspended/discarded again afterwards). Rate limit ~2 captures/s.

## Downloader
* Chrome extensions cannot run yt-dlp/ffmpeg or write to arbitrary folders. Full features need the small native helper (`native/`). Without it only the built-in HLS engine is available, saving into a subfolder of your Downloads folder (the `downloads` API cannot write elsewhere).
* Built-in engine: HLS only (no DASH/progressive sections), AES-encrypted/DRM streams unsupported, cuts snap to segment boundaries (typically 2-6 s), output is `.ts` (or `.mp4` for fragmented-MP4 streams) with no remuxing, and different-resolution sections are joined by raw concatenation (timestamps may jump at the joins). Everything is assembled in memory before saving, so very long downloads are better done with the helper.
* yt-dlp sections use ffmpeg's seeking; some sites only serve a continuous stream, in which case more than the section is transferred.
* "Without buffering": the downloader never plays the video; the media gate keeps the page itself from buffering while you pick sections. The page's video is never needed for downloading.
* X: yt-dlp may require `--cookies-from-browser` for some tweets. The built-in engine only knows videos X's page has already loaded (read from X's own API responses; no extra requests).

## Media gate (browser-level layer)
* In addition to the page hooks, video/segment requests of a gated tab are blocked by `declarativeNetRequest` until you interact with a player. The unlock is acknowledged by the browser before playback starts (a few ms). One interaction unlocks the whole tab (all frames).
* If a site still buffers, open the toolbar popup: it reports whether the gate script is present, and Settings -> Diagnostics shows script registration errors.
