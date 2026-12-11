const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('syncwatch', {
  getPerformanceMetrics: () => ipcRenderer.invoke('get-performance-metrics'),
  getLanIP:     () => ipcRenderer.invoke('get-lan-ip'),
  getTunnelUrl: () => ipcRenderer.invoke('get-tunnel-url'),
  startTunnel:  () => ipcRenderer.invoke('start-tunnel'),
  // Tunnel Settings (Lobby.jsx): a free ngrok authtoken, entered once by
  // whoever is hosting. Persisted in a small JSON file in the main
  // process (electron/main.js's configPath()), not renderer storage.
  getNgrokToken: () => ipcRenderer.invoke('get-ngrok-token'),
  setNgrokToken: (token) => ipcRenderer.invoke('set-ngrok-token', token),
  version:      process.env.npm_package_version || '1.0.0',
  platform:     process.platform,

  // Phase 2 — replaces postMessage/iframe/Tampermonkey playback control.
  // client-react/src/hooks/useSync.js and client-react/src/components/
  // Player.jsx feature-detect this object's presence to decide whether to
  // use this path or fall back to the browser/iframe path.
  overlay: {
    setRegions: (regions, dragging) => ipcRenderer.invoke('overlay:regions', regions, dragging),
    onEdge: callback => {
      const listener=(_event,edge)=>callback(edge);
      ipcRenderer.on('overlay:edge',listener);
      return ()=>ipcRenderer.removeListener('overlay:edge',listener);
    },
  },
  playback: {
    setObscured: value => ipcRenderer.invoke('playback:set-obscured',value),
    exitFullscreen: () => ipcRenderer.invoke('playback:exit-fullscreen'),
    onFullscreen: callback => {
      const listener=(_event,state)=>callback(state);
      ipcRenderer.on('playback:fullscreen',listener);
      return ()=>ipcRenderer.removeListener('playback:fullscreen',listener);
    },
    unload: () => ipcRenderer.invoke('playback:unload'),
    loadUrl:        (url)      => ipcRenderer.invoke('playback:load-url', url),
    command:        (action, seconds) => ipcRenderer.invoke('playback:command', { action, seconds }),
    getCurrentTime: ()         => ipcRenderer.invoke('playback:get-current-time'),
    // Temporary diagnostic — see electron/playback.js's
    // buildDebugPauseTestScript for what this actually does. Callable
    // directly from the MAIN window's regular DevTools console (which,
    // unlike opening a separate DevTools window for the video view itself,
    // works reliably): window.syncwatch.playback.debugPauseTest().then(r => console.log(r))
    debugPauseTest: ()         => ipcRenderer.invoke('playback:debug-pause-test'),
    setBounds:      (rect)     => ipcRenderer.invoke('playback:set-bounds', rect),
    // Phase 3: electron/playback.js forwards real <video> events here
    // (play/pause/seeking/seeked/waiting/playing/ended/timeupdate) as they
    // happen, via an injected listener script + a dedicated preload
    // (electron/playback-preload.js) attached to the WebContentsView itself.
    onVideoEvent: (callback) => {
      const wrapped = (_event, payload) => callback(payload);
      ipcRenderer.on('playback:video-event', wrapped);
      return () => ipcRenderer.removeListener('playback:video-event', wrapped);
    },
  },
});
