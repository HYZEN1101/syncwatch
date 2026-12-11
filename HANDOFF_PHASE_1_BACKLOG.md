# User-testing backlog — Phase 1 implementation

Base: the issues backlog on main (c64e28a). This is the first implementation pass, not a claim of Windows acceptance.

| Issue | Change | Status |
| --- | --- | --- |
| SW-01 | Lobby create/join submits against normalized input address, opens correct socket if necessary, waits for connection, suppresses multiple submissions and distinguishes network/timeouts/server errors. Pending requests are not replayed. | Automated fake-socket and real two-WebSocket-server tests; Windows multi-PC verification pending. |
| SW-02 | ngrok only: removed LocalTunnel code/dependency, explicit missing token or startup failure, checked writes, single-flight tunnel startup, local host socket, no duplicate Electron environment-token tunnel, credential-safe errors. | Unit-tested with simulated ngrok; live token, restart and cross-network verification pending. |
| SW-04 | Native direct YouTube embed navigation supplies the package app ID as referrer, only for exact HTTPS embed URLs. Direct embeds use a separate playback session to avoid generic ad-blocker interference. | Mock navigation test; live YouTube playback and synchronization still require confirmation. |
| SW-05 | Deferred import of filter engine until generic playback is loaded; removed playback guard installation during read-only queries; no new background profiling timers. On-demand per-process metrics from Electron. | Profiling instrumentation added. No RAM reduction percentage claimed. Multi-PC benchmark still outstanding. |

Do not close these issues in issues.MD until their acceptance criteria pass.

## Test from VS Code (Windows x64)

1. Install updated dependencies with `npm ci` in the repo root and `npm ci` in client-react. Then run `npm test` and `npm run electron:dev` from the root.
2. Host: save a valid ngrok authtoken in Tunnel Settings, then activate the internet link. No restart is required before first activation after saving. A missing/invalid token must give a useful error and never produce a LocalTunnel link. For changing an active tunnel, restart the app first. Test saving, closing/reopening and activating again.
3. Create room using the host's local server. Share only the generated public link and six-character room code. Member: paste either HTTPS or WSS link, enter name/code and press Enter or Join, without pressing the refresh icon. Retry using wrong room code and an unreachable URL; errors should differ. Test switching from an old link to a new one.
4. Test normal playback, chat and voice as host/member; test reload and leave/rejoin.
5. Load the reported URL: https://www.youtube.com/embed/5kUo1dCzHOI?si=9Rw6ZFxe0XioF0jD. Test on both PCs, then another permitted embed; test play/pause/seek and return to normal player. No bypass of provider access restrictions. Provider errors may still occur; record the actual code. The current integration does not change existing video synchronization methods.
6. Verify native playback release when leaving, switching between ordinary embeds and direct YouTube embeds, and reloading.

YouTube reference: https://developers.google.com/youtube/iframe_api_revision_history (error 153); https://developers.google.com/youtube/terms/required-minimum-functionality (desktop client identification).

## Performance measurements — Windows baseline protocol

Reported Task Manager snapshots: 485.3, 548.1 and 798.7 MB; the latter two show 27.4% and 12.9% CPU respectively. These are different observations, not comparable controlled runs or evidence of a leak.

For each PC, compare pre-patch and patched x64 builds at the same resolution, content, network, theme/effects and voice settings. Record CPU, RAM, app version, OS, hardware and number of participants. Run each stage for at least 60 seconds (use 5 minutes for playback and repeated cycles), sampling every 5 seconds. Repeat three times and note stabilized medians and peaks. Include idle lobby, empty room, paused/playing stream, voice enabled/disabled, low-effects mode, fullscreen, 5 load/reload/leave/rejoin cycles, and final idle lobby. The app's own CPU values are interval-based; discard the first sample. Do not sum shared working-set pages as unique physical RAM; compare Task Manager group totals separately.

Open the main app DevTools (Ctrl+Shift+I), Console:

```js
await window.syncwatch.getPerformanceMetrics()
```

Optional bounded sampling (no URLs, messages or credentials are included):

```js
const samples = [];
for (let i = 0; i < 12; i++) {
  samples.push(await window.syncwatch.getPerformanceMetrics());
  if (i < 11) await new Promise(r => setTimeout(r, 5000));
}
console.table(samples.flatMap(s => s.processes.map(p => ({
  time: s.timestamp, ...p,
  workingSetMiB: p.workingSetKiB == null ? null : +(p.workingSetKiB / 1024).toFixed(1),
}))));
copy(JSON.stringify(samples, null, 2));
```

Copy the results into a local text file per stage. For before-patch measurements use Task Manager (diagnostic API was not yet available). Keep DevTools closed for equivalent Task Manager captures on both builds. Use same conditions and record any unrelated workload. A sustained post-cycle rise needs further investigation.

## Verification limitations

This workspace has no installed Electron executable or Windows desktop, no live ngrok credential and no test access to the supplied YouTube content. The tests exercise the actual WebSocket transport locally and simulate Electron/ngrok calls. They do not prove public networking, embedded playback, GPU memory or Windows CPU/RAM improvements. Do not treat SW-01/SW-02/SW-04/SW-05 as closed until live verification.
