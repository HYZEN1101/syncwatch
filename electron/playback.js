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
const { ElectronBlocker } = require('@ghostery/adblocker-electron');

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
      if (!v.__syncwatchGuardInstalled) {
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
async function waitForVideoAndRun(webContents, script, attempts = 40, interval = 250) {
  for (let i = 0; i < attempts; i++) {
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
async function setupAdBlocking(webContentsSession) {
  const cachePath = path.join(app.getPath('userData'), 'adblock-engine-cache.bin');

  let blocker;
  try {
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

  blocker.enableBlockingInSession(webContentsSession);
  console.log('[ad-block] active for the playback view');
}


function createPlaybackController(win) {
  if (initialized) {
    throw new Error('createPlaybackController() called more than once — SyncWatch only expects one playback view per app.');
  }
  initialized = true;

  const view = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      // Lets the listener-installation script (and its reportEvent bridge)
      // run in nested iframes too, not just the top document — needed for
      // the aggregator/CDN-player case where the actual <video> lives in a
      // child frame the outer page doesn't control.
      nodeIntegrationInSubFrames: true,
      preload: path.join(__dirname, 'playback-preload.js'),
      // Dedicated session, isolated from the main window's default one —
      // means the ad-blocking rules set up below apply ONLY to whatever
      // third-party streaming site is loaded here, never to the app's own
      // UI/asset requests. 'persist:' keeps things like site login state
      // across restarts, same as a normal browser tab would.
      partition: 'persist:playback',
    },
  });
  // Third-party movie pages must not acquire a camera/microphone.
  view.webContents.session.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(!['media', 'display-capture'].includes(permission));
  });
  view.webContents.session.setPermissionCheckHandler((_contents, permission) => permission !== 'media');
  win.contentView.addChildView(view);
  // Starts collapsed — Player.jsx's ResizeObserver reports the real bounds
  // once the placeholder element it tracks actually mounts and has a size.
  view.setBounds({ x: 0, y: 0, width: 0, height: 0 });

  // Ad/popup blocking — see setupAdBlocking's own comment above for the
  // full rationale. The popup blocker is synchronous and active
  // immediately; the filter-list engine loads asynchronously (fetching or
  // reading its cache) and simply activates a moment later once ready —
  // no need to delay anything else on it.
  view.webContents.setWindowOpenHandler(({ url }) => {
    console.log('[ad-block] blocked a new window/tab attempt ->', url);
    return { action: 'deny' };
  });
  setupAdBlocking(view.webContents.session).catch((e) => {
    console.warn('[ad-block] unexpected setup error, continuing without it:', e.message);
  });

  // Phase 3: forward every reported video event straight through to the
  // renderer. No buffering/coalescing here — buildEventListenerScript
  // already throttles the high-frequency timeupdate case client-side, so
  // whatever arrives here is meant to be sent as-is.
  view.webContents.on('ipc-message', (_event, channel, payload) => {
    if (channel !== 'playback:internal-video-event') return;
    win.webContents.send('playback:video-event', payload);
  });

  // Installs the persistent listener script once a page (or a nested frame
  // within it) finishes loading. Reuses the same retry-budget helper as
  // commands do, since a lazily-rendered player may not have its <video> tag
  // in the DOM yet right when the navigation event fires.
  //
  // Phase 4: if the full retry budget (~10s) is exhausted with no video
  // ever found, that's a real, distinct failure mode worth surfacing —
  // "the page loaded fine but there's nothing to play" is a different
  // problem (and likely a different fix) than "the page didn't load at
  // all" (handled separately, by playback:load-url's own try/catch below).
  // Reuses the existing 'playback:video-event' channel with a synthetic
  // type rather than adding a whole separate channel for one message.
  function installEventListeners() {
    waitForVideoAndRun(view.webContents, buildEventListenerScript())
      .then((result) => {
        if (!result || !result.found) {
          win.webContents.send('playback:video-event', { type: 'no-video-found', timestamp: Date.now() });
        }
      })
      .catch(() => {
        // Best-effort — a failed install here just means sync stays on
        // whatever state it last had; it doesn't block commands from working.
      });
  }
  view.webContents.on('did-finish-load', installEventListeners);
  view.webContents.on('did-frame-finish-load', (_event, isMainFrame) => {
    if (isMainFrame) return; // already covered by did-finish-load above
    installEventListeners();
  });

  ipcMain.handle('playback:load-url', async (_event, url) => {
    if (typeof url !== 'string' || !url) return { ok: false, error: 'invalid url' };
    try {
      await view.webContents.loadURL(url);
      return { ok: true };
    } catch (e) {
      // Don't swallow this — Phase 4 owns turning this into a real "site
      // failed to load" UI state, but the signal needs to exist now.
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle('playback:command', async (_event, { action, seconds } = {}) => {
    if (!action) return { found: false };
    const script = buildControlScript(action, seconds);
    return waitForVideoAndRun(view.webContents, script);
  });

  ipcMain.handle('playback:get-current-time', async () => {
    const script = buildControlScript('__read__', 0);
    // Single attempt, no retry budget — this is a poll, not a command that
    // must land; Phase 3 replaces this whole path with real pushed events.
    return runOnFirstFrameWithVideo(view.webContents, script) ?? { found: false };
  });

  ipcMain.handle('playback:debug-pause-test', async () => {
    return waitForVideoAndRun(view.webContents, buildDebugPauseTestScript(), 10, 250);
  });

  ipcMain.handle('playback:set-bounds', (_event, rect) => {
    if (!rect) return false;
    view.setBounds({
      x: Math.round(rect.x || 0),
      y: Math.round(rect.y || 0),
      width: Math.max(0, Math.round(rect.width || 0)),
      height: Math.max(0, Math.round(rect.height || 0)),
    });
    return true;
  });

  // Phase 3: real event forwarding is wired above (ipc-message listener +
  // installEventListeners). This handler is left in place as a cheap
  // on-demand poll for anything that wants a one-off "what's the actual
  // state right now" read without waiting for the next pushed event —
  // useSync.js's ongoing sync no longer depends on it, but it's harmless
  // and potentially useful for future reconnect-recovery logic.

  return {
    view,
    // Opens DevTools for the ACTUAL video view — separate from the main
    // window's own DevTools, since WebContentsView is a fully independent
    // webContents. Needed for diagnosing site-specific playback behavior
    // (e.g. a site auto-resuming after a programmatic pause) — inspecting
    // the main window's console won't see this view's <video> element at
    // all. Opens detached so it doesn't fight for space with the app.
    openDevTools: () => view.webContents.openDevTools({ mode: 'detach' }),
  };
}

module.exports = { createPlaybackController };
