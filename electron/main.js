const { app, BrowserWindow, shell, dialog, ipcMain, globalShortcut, Menu, session } = require('electron');
const path = require('path');
const fs   = require('fs');
const http = require('http');
const os   = require('os');
const { createOverlayManager } = require('./overlay');
const { createPlaybackController } = require('./playback');
const { autoUpdater } = require('electron-updater');

const PORT = 3000;
let mainWindow = null;
let overlayManager = null;
const { createTunnelManager } = require('./tunnel');

// ── LAN IP ─────────────────────────────────────────────────────────────────

function getLanIP() {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const iface of list) {
      if (iface.family === 'IPv4' && !iface.internal) return iface.address;
    }
  }
  return '127.0.0.1';
}

// Host token stays in userData; failed writes are reported, never silently accepted.
function configPath() {
  return path.join(app.getPath('userData'), 'syncwatch-config.json');
}
function loadConfig() {
  try { return JSON.parse(fs.readFileSync(configPath(), 'utf8')); }
  catch { return {}; }
}
const tunnel = createTunnelManager({
  loadToken: () => loadConfig().ngrokAuthtoken ?? process.env.NGROK_AUTHTOKEN ?? '',
  forward: options => require('@ngrok/ngrok').forward(options),
  port: PORT,
});
function trustedIPC(event) {
  return event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame &&
    event.senderFrame?.url.startsWith(`http://localhost:${PORT}/`);
}
function localHandle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trustedIPC(event)) throw new Error('Unauthorized IPC');
    return fn(...args);
  });
}
localHandle('overlay:regions', (regions, dragging) => overlayManager?.update(regions, dragging));
localHandle('get-lan-ip', () => getLanIP());
localHandle('get-tunnel-url', () => tunnel.info);
localHandle('start-tunnel', () => tunnel.start());
localHandle('get-ngrok-token', () => loadConfig().ngrokAuthtoken || '');
localHandle('set-ngrok-token', token => {
  if (typeof token !== 'string') return {ok:false,error:'Invalid token.'};
  if (tunnel.busy) return {ok:false,error:'Restart SyncWatch before changing the active tunnel token.'};
  try {
    const cfg = { ...loadConfig(), ngrokAuthtoken:token.trim() };
    fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2), {mode:0o600});
    return {ok:true};
  } catch { return {ok:false,error:'Could not save the ngrok token. Check application data permissions.'}; }
});
localHandle('get-performance-metrics', () => ({
  timestamp: new Date().toISOString(),
  processes: app.getAppMetrics().map(({pid,type,cpu,memory}) => ({
    pid,type,cpuPercent:cpu.percentCPUUsage,
    workingSetKiB:memory?.workingSetSize ?? null,
    privateKiB:memory?.privateBytes ?? null,
  })),
}));

// ── Embedded server ────────────────────────────────────────────────────────

function startServer() {
  // server/index.js checks (require.main === module || process.versions.electron)
  // so it will call server.listen() when required from Electron
  require('../server/index.js');
}

// ── Wait for server ────────────────────────────────────────────────────────

function waitForServer(retries = 30) {
  return new Promise((resolve, reject) => {
    function attempt(n) {
      http.get(`http://localhost:${PORT}`, response => { response.resume(); resolve(); })
        .on('error', () => {
          if (n <= 0) reject(new Error('Server did not start — port 3000 may be in use.'));
          else setTimeout(() => attempt(n - 1), 200);
        });
    }
    attempt(retries);
  });
}

// ── Window ─────────────────────────────────────────────────────────────────

function createWindow() {
  mainWindow = new BrowserWindow({
    width:     1280,
    height:    800,
    minWidth:  900,
    minHeight: 600,
    title:     'SyncWatch',
    webPreferences: {
      nodeIntegration:  false,
      contextIsolation: true,
      preload:          path.join(__dirname, 'preload.js'),
    },
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: '#0d0d0d',
  });

  mainWindow.loadURL(`http://localhost:${PORT}`);

  // The single named about:blank popup is owned by the trusted local UI.
  // It stays above the fullscreen native player, with pointer passthrough.
  overlayManager = createOverlayManager(mainWindow);
  mainWindow.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (url === 'about:blank' && frameName === 'syncwatch-fullscreen-overlay' && playback.isFullscreen && mainWindow.webContents.getURL().startsWith(`http://localhost:${PORT}/`)) {
      return {action:'allow', overrideBrowserWindowOptions:{
        parent:mainWindow, frame:false, transparent:true, backgroundColor:'#00000000',
        show:false, skipTaskbar:true, resizable:false, movable:false, hasShadow:false,
        fullscreenable:false, ...mainWindow.getContentBounds(),
      }};
    }
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action:'deny' };
  });
  mainWindow.webContents.on('did-create-window', (child, details) => {
    if (details.frameName === 'syncwatch-fullscreen-overlay') overlayManager.attach(child);
  });
  mainWindow.webContents.on('did-start-navigation', (_e,_url,_inPlace,mainFrame) => {
    if (mainFrame) overlayManager?.close();
  });

  mainWindow.on('closed', () => { mainWindow = null; });

  // Phase 2: the playback surface — a WebContentsView sitting alongside the
  // main window's own page, positioned by Player.jsx's ResizeObserver. See
  // electron/playback.js for the full rationale and HANDOFF_PHASE_1.md for
  // why this API was chosen over <webview>.
  const playback = createPlaybackController(mainWindow);

  // Diagnostic shortcut: attempts to open DevTools for the actual video
  // view (a WebContentsView is a fully separate webContents from the main
  // window, so the regular DevTools on Ctrl+Shift+I can't see into it at
  // all). Note from HANDOFF_PHASE_3.md: this turned out unreliable in
  // testing — opening it visibly broke the view's rendering — and the bug
  // that motivated adding it was actually solved via
  // window.syncwatch.playback.debugPauseTest() instead (callable from the
  // MAIN window's normal, working DevTools console). Kept registered since
  // it's harmless and occasionally still worth trying, but don't rely on it.
  globalShortcut.register('CommandOrControl+Shift+P', () => {
    playback.openDevTools();
  });

  // Menu.setApplicationMenu(null) above removes Electron's default menu
  // entirely, including the keyboard shortcuts that used to come along
  // with it for free (Ctrl+Shift+I for DevTools, Ctrl+R to reload) — worth
  // keeping those explicitly since they're genuinely useful for debugging,
  // same pattern as the playback-DevTools shortcut above.
  globalShortcut.register('CommandOrControl+Shift+I', () => {
    mainWindow?.webContents.toggleDevTools();
  });
  globalShortcut.register('CommandOrControl+R', () => {
    mainWindow?.webContents.reload();
  });
}

// ── Auto-update ────────────────────────────────────────────────────────────
//
// Phase 5. Uses electron-updater against whatever provider is configured in
// package.json's build.publish block — currently a GitHub Releases
// placeholder (see that file: owner/repo need to be filled in with a real
// GitHub repo before this does anything). Until that's configured and an
// actual release is published there, checkForUpdates() will just fail
// quietly (caught below) — this is expected, not a bug, for anyone running
// from source or before release infrastructure exists.
//
// Deliberately NOT run in dev (npm run electron:dev): autoUpdater expects a
// packaged app's structure (app-update.yml etc.) and errors out oddly
// against an unpackaged one — app.isPackaged is the standard guard for this.
function initAutoUpdate() {
  if (!app.isPackaged) return;

  autoUpdater.autoDownload = true;

  autoUpdater.on('error', (err) => {
    // Deliberately quiet — the overwhelmingly common cause is "no
    // publish infrastructure configured yet" or "no internet," neither of
    // which the user can do anything about from an error dialog. Logged
    // for whoever's looking at the console, not surfaced as a popup.
    console.warn('[auto-update] check failed (expected until a release feed is configured):', err.message);
  });

  autoUpdater.on('update-downloaded', (info) => {
    dialog.showMessageBox({
      type: 'info',
      title: 'Update ready',
      message: `SyncWatch ${info.version} has been downloaded.`,
      detail: 'Restart now to install it, or continue and it\'ll install next time you quit.',
      buttons: ['Restart now', 'Later'],
      defaultId: 0,
      cancelId: 1,
    }).then(({ response }) => {
      if (response === 0) autoUpdater.quitAndInstall();
    });
  });

  autoUpdater.checkForUpdates().catch(() => {
    // Same reasoning as the 'error' handler above — checkForUpdates()
    // itself can also reject directly rather than only emitting 'error'.
  });
}

// ── App lifecycle ──────────────────────────────────────────────────────────

app.whenReady().then(async () => {
  // The default Electron menu (File/Edit/View/Window/Help) is pure
  // leftover clutter here — nothing in this app wires up any custom menu
  // items, and it visually clashes with the app's own themed header row
  // right below it. Removing it entirely rather than trying to re-theme a
  // native OS menu bar (which isn't meaningfully stylable anyway).
  Menu.setApplicationMenu(null);
  if (process.platform === 'win32') app.setAppUserModelId('com.syncwatch.app');

  // Ngrok's free tier shows a browser-warning interstitial to new visitors.
  // The documented bypass is a request header (ngrok-skip-browser-warning),
  // which ngrok's own docs confirm CANNOT be auto-injected server-side for
  // free accounts, and which a plain browser WebSocket API can't set at all
  // — but Electron's main process can inject it at the network level, which
  // is exactly what this does. Scoped to ngrok's domains specifically so it
  // doesn't affect any other traffic. This must apply to session.defaultSession
  // (the main window's own session — it has no custom partition), NOT to the
  // playback view's session ('persist:playback', set up in playback.js for
  // the ad-blocker) — that's unrelated third-party streaming-site traffic.
  session.defaultSession.webRequest.onBeforeSendHeaders(
    {
      urls: [
        'http://*.ngrok-free.app/*', 'https://*.ngrok-free.app/*',
        'ws://*.ngrok-free.app/*',   'wss://*.ngrok-free.app/*',
        'http://*.ngrok-free.dev/*', 'https://*.ngrok-free.dev/*',
        'ws://*.ngrok-free.dev/*',   'wss://*.ngrok-free.dev/*',
        'http://*.ngrok.io/*',       'https://*.ngrok.io/*',
        'ws://*.ngrok.io/*',         'wss://*.ngrok.io/*',
        'http://*.ngrok.app/*',      'https://*.ngrok.app/*',
        'ws://*.ngrok.app/*',        'wss://*.ngrok.app/*',
      ],
    },
    (details, callback) => {
      details.requestHeaders['ngrok-skip-browser-warning'] = 'true';
      callback({ requestHeaders: details.requestHeaders });
    }
  );

  // Only the trusted local app's top-level renderer may use the mic.
  // Never grant access to embedded streaming frames or arbitrary pages.
  const appOrigin = `http://localhost:${PORT}`;
  const trusted = (contents, details) => contents === mainWindow?.webContents &&
    details.isMainFrame && details.requestingUrl?.startsWith(appOrigin + '/');
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const audioOnly = permission === 'media' && details.mediaTypes?.length > 0 &&
      details.mediaTypes.every(type => type === 'audio');
    callback(trusted(contents, details) && (audioOnly || ['fullscreen', 'clipboard-sanitized-write'].includes(permission)));
  });
  session.defaultSession.setPermissionCheckHandler((contents, permission, origin, details) => {
    const audioOnly = permission === 'media' && details.mediaType === 'audio';
    return contents === mainWindow?.webContents && details.isMainFrame &&
      origin === appOrigin && (audioOnly || ['fullscreen', 'clipboard-sanitized-write'].includes(permission));
  });

  try {
    startServer();
    await waitForServer();
    createWindow();
    initAutoUpdate();
  } catch (err) {
    dialog.showErrorBox('SyncWatch — startup failed', err.message);
    app.quit();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  globalShortcut.unregisterAll();
  // Close tunnel cleanly
  void tunnel.close();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  void tunnel.close();
});
