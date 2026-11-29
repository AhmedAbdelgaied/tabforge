/** Every module is independently switchable. Rule schema is documented at the bottom of this file. */
export const DEFAULTS = {
  modules: { lazy: true, suspend: true, network: true, media: true, xvideo: true, history: true, sessions: true, catalogue: true, menus: true },
  lazy: { scope: 'all', startupActiveOnly: false, autoRestore: true, skipPinned: true },
  suspend: {
    action: 'suspend', inactivityMin: 30, blacklistMin: 5,
    skipPinned: true, skipAudible: true, skipDirtyForms: true, protectGroups: false, protectFromChrome: true,
    keepLoadedMax: 0,
    memoryEnabled: false, memoryAvailableMB: 1500, memoryAction: 'discard', memoryMaxPerRun: 5, memoryMinIdleMin: 2
  },
  network: { blockBackground: 'off', excludeAudible: true, excludePinned: false, blockWhileLoading: false, hooks: true },
  media: { autoplay: 'block', preload: 'none', strictDefer: true, quality: 'auto' },
  xvideo: { inlinePlayer: true, guard: true, quality: 'auto', debug: false },
  history: { retainDays: 365, idleSec: 60, ignoreHosts: [], categoryRules: [] },
  sessions: { autoSnapshotMin: 10, keepAuto: 30, recoverOnStartup: true },
  tabs: { closeSkipPinned: true },
  catalogue: {
    captureThumbs: true, thumbWidth: 480, thumbQuality: 0.7, keepThumbs: 400,
    pdf: {
      pageSize: 'A4', orientation: 'portrait', layout: 'grid', columns: 2, rows: 4, thumbW: 230, thumbH: 140, margin: 36,
      sort: 'window', sortDir: 'asc', title: 'Tab Catalogue', author: '', subject: '', keywords: '',
      includeRam: true, includeTimes: true, includeUrl: true, currentWindowOnly: false, includeSuspended: true, forcePreviews: false,
      filename: 'tab-catalogue-{date}', autoDownload: false
    }
  },
  downloader: {
    engine: 'auto', outDir: '', template: '', concurrency: 2, autoStart: true, ytdlpPath: '', ffmpegPath: '', cookiesFrom: '', cookiesFile: '', proxy: '', rateLimit: '', aria2c: false, fragments: 4,
    container: 'mp4', accurateCuts: false, merge: 'merge', subs: '', embedSubs: false, embedThumb: false, embedMeta: true, embedChapters: true, sponsorblock: '', audioFormat: 'mp3', extra: '', browserFolder: 'TabForge', presets: []
  },
  rules: []
};
/* Rule: {id, pattern, mode:'normal'|'whitelist'|'blacklist', enabled, note,
          lazy:''|'default'|'always'|'never', suspendAfterMin:''|number, autoplay:''|'block'|'allow',
          strictDefer:''|'on'|'off', preload:''|'none'|'allow', quality:''|'auto'|'2160'..'144',
          network:''|'off'|'safe'|'aggressive', thumbnails:''|'off'} */
