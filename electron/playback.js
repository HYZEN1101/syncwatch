// electron/playback.js
//
// Phase 2 of the Electron migration — replaces the old browser architecture:
//   React UI → postMessage → <iframe> → Tampermonkey → relay through nested
//   iframes → video element
// with:
//   React UI → IPC → WebContentsView → direct per-frame executeJavaScript →
//   video element
//
// Why WebContentsView and not <webview>: see HANDOFF_PHASE_1.md. Short
// version — both bypass X-Frame-Options for a top-level embed in this
// Electron version, but WebContentsView is Electron's currently-supported
// API (BrowserView, which it replaces, was deprecated in Electron 30 — the
// version this project is pinned to); <webview> is explicitly documented by
// Electron as unsupported with no guarantee its current behavior persists.
//
// Why no relay bridge: the old Tampermonkey script had to relay commands
// through nested iframes via postMessage because a normal page script can't
// reach into a cross-origin iframe's DOM (same-origin policy). This module
// uses `webContents.mainFrame.framesInSubtree`, a privileged main-process
// API, to call `executeJavaScript()` directly on any frame in the loaded
// page — including nested ones — without needing the target page to be
// running any injected script of its own. Confirmed working in Phase 1
// testing (frame discovery + per-frame executeJavaScript didn't throw, even
// against a frame whose navigation was itself blocked).
//
// Known open item carried from HANDOFF_PHASE_1.md: the nested-frame test
// used a synthetic worst-case fixture (frame-ancestors 'none'). Real
// aggregator/CDN-player nested iframes are typically more permissive (they
// allow their specific known parent) — this should still be verified
// against a couple of real domains from client/syncwatch-bridge.user.js's
// @match list during manual testing.
//
// Phase 3 adds real event-driven sync: a persistent <video> listener is
// injected once per page load (buildEventListenerScript below), reporting
// play/pause/seeking/seeked/waiting/playing/ended/timeupdate back through
// electron/playback-preload.js + the 'playback:internal-video-event' IPC
// channel, forwarded here to the renderer over 'playback:video-event' (the
// channel client-react/src/hooks/useSync.js already subscribes to via
// preload.js's onVideoEvent — see HANDOFF_PHASE_3.md).
//
// Later addition: those same events also now sync play/pause/seek actions
// taken directly on the embed's OWN native player controls (previously
// only this app's own Play/Pause/Seek buttons synced to peers at all).
// buildControlScript marks a short window (window.__syncwatchProgrammaticUntil)
// whenever IT causes a native event, and buildEventListenerScript's report()
// tags every event with that flag — useSync.js only re-broadcasts events
// NOT caused by our own command, which is what makes this safe without an
// echo loop between peers (see useSync.js's own comment on this for the
// full reasoning).

const path = require('path');
const fs = require('fs');
const { WebContentsView, ipcMain, app } = require('electron');
// Keep in sync with package.json build.appId (packagers may strip build metadata).
const APP_ID = 'com.syncwatch.app';

// ── The injected control script ─────────────────────────────────────────────
//
// Mirrors syncwatch-bridge.user.js's getVideo() heuristic exactly (largest
// visible <video> in the current document) so behavior stays consistent
// with whatever the browser/web build still does via the bridge. Built as a
// function so `action`/`seconds` can be safely embedded as JSON literals
// rather than string-concatenated (avoids injection bugs entirely).
function buildControlScript(action, seconds) {
  const actionLiteral  = JSON.stringify(action);
  const secondsLiteral = JSON.stringify(seconds ?? 0);
  return `
    (function () {
      function getVideo() {
        const videos = [...document.querySelectorAll('video')];
        if (!videos.length) return null;
        return videos.reduce((best, v) => {
          const area = v.offsetWidth * v.offsetHeight;
          const bestArea = best.offsetWidth * best.offsetHeight;
          return area > bestArea ? v : best;
        });
      }
      const v = getVideo();
      if (!v) return { found: false };
      // A single reassertion (below) isn't enough against a site that
      // resumes playback on its own recurring timer rather than as a
      // one-off reaction to our pause call — confirmed in testing: an
      // isolated pause() held perfectly steady, then resumed right at the
      // ~10s mark regardless of whether reassertion was involved, which
      // points to a periodic "resume if paused" watchdog in the site's own
      // code, not a reaction to us specifically. Reasserting a fixed number
      // of times can never out-wait a recurring timer forever — instead,
      // shadow the video's own .play() so ANY call to it (ours or the
      // site's) is refused while we've told it to stay paused, and only
      // let a real play through when WE'RE the one asking.
      if (${actionLiteral} !== '__read__' && !v.__syncwatchGuardInstalled) {
        v.__syncwatchGuardInstalled = true;
        const __syncwatchOriginalPlay = v.play.bind(v);
        v.play = function (...args) {
          if (window.__syncwatchPauseGuardActive) return Promise.resolve();
          return __syncwatchOriginalPlay(...args);
        };
      }
      // Marks a short window during which any native <video> event is
      // attributable to THIS command, not to the user clicking the embed's
      // own controls. buildEventListenerScript's report() reads this same
      // flag (same page/JS context — command script and listener script
      // both run here) to tag each reported event as 'programmatic' or not.
      // useSync.js's onVideoEvent only re-broadcasts non-programmatic
      // play/pause/seeked events — this is what makes it safe to sync off
      // native events at all without an echo loop (a command causing its
      // own resulting event to get re-sent back out, which a receiving
      // peer's OWN resulting event would then do again, forever). 800ms
      // comfortably covers this function's own reassertion setTimeouts
      // (60ms/300ms) plus normal IPC/executeJavaScript round-trip time.
      if (${actionLiteral} !== '__read__') {
        window.__syncwatchProgrammaticUntil = Date.now() + 800;
      }
      switch (${actionLiteral}) {
        case 'play':
          window.__syncwatchPauseGuardActive = false;
          v.play().catch(() => {});
          break;
        // Reasserted a couple times shortly after, on top of the guard
        // above — belt-and-suspenders in case something resumes playback
        // through a path other than calling v.play() directly (e.g.
        // reloading the element's source).
        case 'pause':
          window.__syncwatchPauseGuardActive = true;
          v.pause();
          setTimeout(() => v.pause(), 60);
          setTimeout(() => v.pause(), 300);
          break;
        case 'seek':     v.currentTime = ${secondsLiteral}; break;
        case 'playfrom':
          window.__syncwatchPauseGuardActive = false;
          v.currentTime = ${secondsLiteral};
          v.play().catch(() => {});
          break;
        case 'pauseat':
          window.__syncwatchPauseGuardActive = true;
          v.currentTime = ${secondsLiteral};
          v.pause();
          setTimeout(() => v.pause(), 60);
          setTimeout(() => v.pause(), 300);
          break;
        // '__read__' (or any unrecognized action) falls through here on
        // purpose — used by getCurrentTime() below to read state without
        // touching playback.
      }
      return { found: true, currentTime: v.currentTime, paused: v.paused, duration: v.duration };
    })();
  `;
}

// Injected once per page load (not per command). Attaches real <video>
// event listeners and reports each one back through
// window.syncwatchInternal.reportEvent (exposed by playback-preload.js) —
// this is what makes sync event-driven instead of estimated. Idempotency
// guard (window.__syncwatchListenersInstalled) means calling this more than
// once on the same document (e.g. from both the did-finish-load AND
// did-frame-finish-load triggers below) is harmless.
function buildEventListenerScript() {
  return `
    (function () {
      if (window.__syncwatchListenersInstalled) return { found: true };
      function getVideo() {
        const videos = [...document.querySelectorAll('video')];
        if (!videos.length) return null;
        return videos.reduce((best, v) => {
          const area = v.offsetWidth * v.offsetHeight;
          const bestArea = best.offsetWidth * best.offsetHeight;
          return area > bestArea ? v : best;
        });
      }
      const v = getVideo();
      if (!v) return { found: false };
      if (!window.syncwatchInternal) return { found: false, error: 'preload not attached in this frame' };

      window.__syncwatchListenersInstalled = true;
      function report(type) {
        // See buildControlScript's own comment on __syncwatchProgrammaticUntil
        // for the full rationale — this is the other half of that mechanism.
        const programmatic = !!(window.__syncwatchProgrammaticUntil && Date.now() < window.__syncwatchProgrammaticUntil);
        window.syncwatchInternal.reportEvent({
          type, currentTime: v.currentTime, paused: v.paused,
          duration: v.duration, timestamp: Date.now(), programmatic,
        });
      }
      ['play', 'pause', 'seeking', 'seeked', 'waiting', 'playing', 'ended'].forEach(evt => {
        v.addEventListener(evt, () => report(evt));
      });
      // timeupdate fires very frequently (browser-dependent, often 4-66x/sec)
      // — throttled client-side so we don't flood the IPC channel with a
      // stream update the UI only needs a few times a second at most.
      let lastTimeupdateReport = 0;
      v.addEventListener('timeupdate', () => {
        const now = Date.now();
        if (now - lastTimeupdateReport < 300) return;
        lastTimeupdateReport = now;
        report('timeupdate');
      });
      return { found: true };
    })();
  `;
}

// Temporary diagnostic: calls pause() then samples .paused/.currentTime
// every 500ms for 10s, returning the full timeline. Exists to answer one
// specific question without needing a separate DevTools window (which
// turned out to be unreliable for a WebContentsView — opening it visibly
// broke rendering in testing): does something external call .play() again
// after we pause, and if so, roughly how long does it take? If `paused`
// flips back to `false` partway through the log, that's the site itself
// resuming playback — not a bug in how we're calling pause().
function buildDebugPauseTestScript() {
  return `
    (function () {
      function getVideo() {
        const videos = [...document.querySelectorAll('video')];
        if (!videos.length) return null;
        return videos.reduce((best, v) => {
          const area = v.offsetWidth * v.offsetHeight;
          const bestArea = best.offsetWidth * best.offsetHeight;
          return area > bestArea ? v : best;
        });
      }
      const v = getVideo();
      if (!v) return { found: false };
      v.pause();
      const log = [{ t: 0, paused: v.paused, currentTime: v.currentTime }];
      return new Promise((resolve) => {
        let i = 0;
        const interval = setInterval(() => {
          i += 1;
          log.push({ t: i * 500, paused: v.paused, currentTime: v.currentTime });
          if (i >= 20) { clearInterval(interval); resolve({ found: true, log }); }
        }, 500);
      });
    })();
  `;
}


// bridge's "prefer the top frame's own video" behavior), running the given
// script in each until one reports a video was found. A frame throwing
// (e.g. torn down mid-call) is treated the same as "no video here" and we
// move on to the next one, rather than failing the whole command.
async function runOnFirstFrameWithVideo(webContents, script) {
  let frames;
  try {
    frames = webContents.mainFrame.framesInSubtree;
  } catch (e) {
    return null; // webContents may be mid-navigation/destroyed
  }
  for (const frame of frames) {
    try {
      const result = await frame.executeJavaScript(script);
      if (result && result.found) return result;
    } catch (e) {
      // Cross-origin/blocked/torn-down frame — try the next one.
    }
  }
  return null;
}

// Retries across all frames for a while — a lazily-rendered player (common
// on aggregator sites) may not have inserted its <video> tag yet right after
// navigation finishes. Mirrors the old bridge's waitForVideo() retry budget.
async function waitForVideoAndRun(webContents, script, attempts = 40, interval = 250, cancelled = () => false) {
  for (let i = 0; i < attempts; i++) {
    if (cancelled() || webContents.isDestroyed()) return { found:false };
    const result = await runOnFirstFrameWithVideo(webContents, script);
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, interval));
  }
  return { found: false };
}

// One playback view per app (SyncWatch is single-window) — guards against
// double-registering the IPC handlers if this were ever called twice.
let initialized = false;

// ── Ad / popup blocking ──────────────────────────────────────────────────
//
// Streaming aggregator sites are notoriously aggressive with ads —
// popunders, redirect-to-ad-page hijacks, and heavy tracker/ad-script
// loading. Two independent layers, since they cover different attack
// patterns:
//
// 1. Block ALL new window/tab creation on the playback view. This is the
//    classic "click anywhere → a new tab/window opens to an ad" pattern.
//    Legitimate video playback never needs to open a new window, so this
//    is safe to block unconditionally — no allowlist needed.
//
// 2. A real filter-list-based network blocker (@ghostery/adblocker-electron
//    — the actively maintained continuation of the library formerly known
//    as Cliqz's adblocker, uBlock-Origin/EasyList-compatible, used in real
//    Electron media-player apps for exactly this purpose) applied to the
//    playback view's OWN session — not the app's default session — so
//    blocking rules can never affect the app's own UI/asset loading, only
//    third-party site traffic. This catches ad iframes, tracker beacons,
//    and ad-serving scripts at the network level, before they ever load.
//
// The filter lists are fetched once and cached to disk (userData folder)
// to avoid re-downloading and re-parsing EasyList/EasyPrivacy on every
// launch — subsequent starts just deserialize the cached engine, which is
// fast. If the cache is missing (first run, or after an update) it falls
// back to fetching fresh, which needs the user's own internet connection —
// same as any real ad blocker's filter-list updates.
async function loadAdBlocker() {
  const cachePath = path.join(app.getPath('userData'), 'adblock-engine-cache.bin');

  let blocker;
  try {
    // Loading/parsing the filter engine is unnecessary in the lobby.
    const { ElectronBlocker } = require('@ghostery/adblocker-electron');
    if (fs.existsSync(cachePath)) {
      blocker = ElectronBlocker.deserialize(fs.readFileSync(cachePath));
    } else {
      blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch);
      try {
        fs.writeFileSync(cachePath, blocker.serialize());
      } catch (e) {
        // Non-fatal — just means next launch re-fetches instead of using a
        // cache. Don't let a disk-write hiccup break ad blocking itself.
        console.warn('[ad-block] could not write engine cache (non-fatal):', e.message);
      }
    }
  } catch (e) {
    // Most likely cause: no internet on first run, or the cached file is
    // corrupt/from an incompatible version. Either way, ad blocking simply
    // doesn't activate this session rather than crashing the app over it —
    // core playback doesn't depend on this feature.
    console.warn('[ad-block] setup failed, continuing without it:', e.message);
    return;
  }

  return blocker;
}


// Keep the heavyweight native renderer absent until a stream is actually loaded.
let blockerPending = null;
function getAdBlocker() {
  if (!blockerPending) blockerPending=loadAdBlocker().finally(()=>{blockerPending=null;});
  return blockerPending;
}
function createPlaybackController(win) {
  if (initialized) throw new Error('Playback controller already initialized');
  initialized = true;
  let view = null;
  let activeBlocker=null;
  let blockerSession=null;
  let bounds = { x:0, y:0, width:0, height:0 };
  let generation = 0;
  let viewPartition = null;
  let fullscreen = false;
  let obscured = false;
  function notifyFullscreen() {
    if (!win.isDestroyed()) win.webContents.send('playback:fullscreen', {active:fullscreen, overlayAllowed:viewPartition !== 'persist:youtube-playback'});
  }
  function updateBounds() {
    if (!view || win.isDestroyed()) return;
    const size = fullscreen ? win.getContentBounds() : null;
    view.setBounds(size ? {x:0,y:0,width:size.width,height:size.height} : bounds);
    view.setVisible?.(!obscured);
  }
  function changeFullscreen(next) {
    if (fullscreen === next) return;
    fullscreen = next;
    if(!win.isDestroyed()){win.setFullScreen?.(next);updateBounds();notifyFullscreen();}
  }
  win.on('resize', updateBounds);
  win.on('enter-full-screen', () => { if (fullscreen) {updateBounds(); notifyFullscreen();} });
  win.on('leave-full-screen', () => {
    if (fullscreen) { fullscreen=false; updateBounds(); notifyFullscreen(); void exitHtmlFullscreen(); }
  });
  async function exitHtmlFullscreen() {
    const current=view;
    if(!current || current.webContents.isDestroyed())return;
    let frames=[];try{frames=current.webContents.mainFrame?.framesInSubtree||[];}catch{}
    for(const frame of frames){if(view!==current)return;try{await frame.executeJavaScript('document.fullscreenElement && document.exitFullscreen()');}catch{}}
  }
  let installPending = null;
  function release() {
    changeFullscreen(false);
    obscured=false;
    generation++;
    const old = view;
    view = null;
    if(activeBlocker && blockerSession){
      try{activeBlocker.disableBlockingInSession(blockerSession);}catch{}
    }
    activeBlocker=null;blockerSession=null;
    viewPartition = null;
    if (!old) return;
    try { win.contentView.removeChildView(old); } catch {}
    if (!old.webContents.isDestroyed()) old.webContents.close();
  }
  function ensureView(partition) {
    if (view && viewPartition === partition) return view;
    if (view) release();
    const created = new WebContentsView({
      webPreferences: { contextIsolation:true, nodeIntegration:false,
        nodeIntegrationInSubFrames:true, preload:path.join(__dirname,'playback-preload.js'),
        partition },
    });
    view = created;
    viewPartition = partition;
    const contents = created.webContents;
    contents.session.setPermissionRequestHandler((_contents, permission, callback) =>
      callback(!['media','display-capture'].includes(permission)));
    contents.session.setPermissionCheckHandler((_contents, permission) => permission !== 'media');
    contents.setWindowOpenHandler(() => ({ action:'deny' }));
    if (partition === 'persist:playback') {
      getAdBlocker().then(blocker=>{
        if (!blocker || view!==created || contents.isDestroyed()) return;
        blocker.enableBlockingInSession(contents.session);
        activeBlocker=blocker;blockerSession=contents.session;
        console.log('[ad-block] active for the playback view');
      }).catch(e=>console.warn('[ad-block] setup failed:',e.message));
    }
    win.contentView.addChildView(created);
    updateBounds();
    contents.on('enter-html-full-screen', () => { if (view === created) changeFullscreen(true); });
    contents.on('leave-html-full-screen', () => { if (view === created) changeFullscreen(false); });
    contents.on('ipc-message', (_event, channel, payload) => {
      if (view === created && channel === 'playback:internal-video-event' && !win.isDestroyed())
        win.webContents.send('playback:video-event', payload);
    });
    function install() {
      if (view !== created || installPending === generation) return;
      const current = generation;
      installPending = current;
      const cancelled = () => view !== created || current !== generation;
      waitForVideoAndRun(contents, buildEventListenerScript(), 40, 250, cancelled)
        .then(result => {
          if (!cancelled() && !result?.found && !win.isDestroyed())
            win.webContents.send('playback:video-event', { type:'no-video-found', timestamp:Date.now() });
        }).catch(() => {}).finally(() => { if (installPending === current) installPending = null; });
    }
    contents.on('did-finish-load', install);
    contents.on('did-frame-finish-load', (_event, main) => { if (!main) install(); });
    return created;
  }
  const handlers = [];
  function handle(channel, fn) {
    handlers.push(channel);
    ipcMain.handle(channel, (event, ...args) => event.sender === win.webContents ? fn(...args) : {ok:false});
  }
  handle('playback:set-obscured', value => { obscured=value===true; updateBounds(); return true; });
  handle('playback:exit-fullscreen', async () => {
    if (view && fullscreen) await exitHtmlFullscreen();
    changeFullscreen(false); return true;
  });
  handle('playback:unload', () => { release(); return true; });
  handle('playback:load-url', async url => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return {ok:false,error:'invalid url'};
    changeFullscreen(false);
    generation++;
    try {
      const options = playbackLoadOptions(url);
      // Keep direct YouTube embeds separate from the generic site's ad-block
      // session; do not interfere with YouTube's own player or ads.
      const partition = options.httpReferrer ? 'persist:youtube-playback' : 'persist:playback';
      await ensureView(partition).webContents.loadURL(url, options);
      return {ok:true};
    }
    catch(e) { return {ok:false,error:e.message}; }
  });
  handle('playback:command', async ({action,seconds} = {}) => {
    if (!view || !action) return {found:false};
    const current = generation;
    return waitForVideoAndRun(view.webContents, buildControlScript(action,seconds), 40, 250, () => current !== generation);
  });
  handle('playback:get-current-time', async () => view ? (await runOnFirstFrameWithVideo(view.webContents, buildControlScript('__read__',0))) ?? {found:false} : {found:false});
  handle('playback:debug-pause-test', async () => view ? waitForVideoAndRun(view.webContents,buildDebugPauseTestScript(),10,250) : {found:false});
  handle('playback:set-bounds', rect => {
    if (!rect) return false;
    bounds = { x:Math.round(rect.x || 0), y:Math.round(rect.y || 0), width:Math.max(0,Math.round(rect.width || 0)), height:Math.max(0,Math.round(rect.height || 0)) };
    updateBounds();
    return true;
  });
  win.on('closed', () => { release(); handlers.forEach(channel => ipcMain.removeHandler(channel)); initialized = false; });
  return { get isFullscreen(){return fullscreen;}, get view() { return view; }, openDevTools: () => view?.webContents.openDevTools({mode:'detach'}) };
}

// YouTube requiring the embedding application's identity is distinct from
// content restrictions. Provide the declared app ID only on exact HTTPS embed
// destinations; don't send a fictitious site referrer to unrelated websites.
function playbackLoadOptions(input) {
  const url = new URL(input);
  if (url.protocol === 'https:' &&
      ['www.youtube.com','youtube.com','www.youtube-nocookie.com','youtube-nocookie.com'].includes(url.hostname) &&
      /^\/embed\/[A-Za-z0-9_-]{11}$/.test(url.pathname) && !url.port && !url.username && !url.password) {
    return { httpReferrer: { url: `https://${APP_ID}/`, policy:'strict-origin-when-cross-origin' } };
  }
  return {};
}

module.exports = { createPlaybackController, playbackLoadOptions };
