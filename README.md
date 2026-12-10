# SyncWatch 🎬

Watch movies together, perfectly in sync — with voice chat, text chat, and shared playback control.

---

## Download (for your friends)

Build the installer once on your machine, then send the file:

| Platform | Command | Output |
|---|---|---|
| Windows | `npm run electron:pack` | `dist/SyncWatch Setup 1.0.0.exe` |
| macOS   | `npm run electron:pack` | `dist/SyncWatch-1.0.0.dmg` |
| Linux   | `npm run electron:pack` | `dist/SyncWatch-1.0.0.AppImage` |

Friends **double-click the installer** — no Node.js, no terminal, nothing else required.

---

## How to watch together

### You are the host
1. Open SyncWatch.
2. Pick how friends connect:
   - **Same Wi-Fi** → share the `ws://192.168.x.x:3000` address shown in the app.
   - **Different city/network** → click **▶ Start internet tunnel** → share the `wss://...` URL.
3. Enter your name → **Create room** → share the 6-character room code.
4. Paste a streaming embed URL (e.g. `https://vidsrc.to/embed/movie/tt0111161`) → **Load**.
5. Press **▶ Play** when everyone is ready.

### You are joining
1. Open SyncWatch.
2. Paste the host's address into the server field → **↺** to connect.
3. Enter your name → paste the room code → **Join room**.

---

## One-time bridge setup (required for play/pause/seek)

The app needs a userscript to control the video player inside the embedded page.
Everyone installs it once:

1. Install [Tampermonkey](https://www.tampermonkey.net/) (Chrome/Edge) or [Violentmonkey](https://violentmonkey.github.io/) (Firefox).
2. Open the app and go to **install-bridge.html** (linked in the warning bar).
3. Click **Install SyncWatch Bridge** and confirm.
4. Reload the room.

---

## Run from source (development)

```bash
# 1. Install dependencies
npm install
cd client-react && npm install && cd ..

# 2a. Web mode (no Electron)
npm start              # server on http://localhost:3000
cd client-react && npm run dev   # UI on http://localhost:5173

# 2b. Electron dev mode
npm run electron:dev   # builds React + opens Electron window

# 2c. Build installer
npm run electron:pack  # output in dist/
```

---

## Internet tunnel notes

- Uses [localtunnel](https://github.com/localtunnel/localtunnel) — **free, no account needed**.
- Tunnel is active as long as the host's SyncWatch window is open.
- If localtunnel is slow or unreliable, alternatively set `NGROK_AUTHTOKEN=your_token` and run `npm start` in web mode for a more stable ngrok tunnel.

---

## Firewall note

Port **3000** must be reachable on the host machine. Most home networks allow this automatically. Corporate or university networks may block it — use the internet tunnel in that case.

## Voice chat (WebRTC)

Both people must explicitly click **Join Voice**. The microphone stays off
until that click. Click the mic again to mute/unmute, or **Leave voice** to
release the microphone and disconnect all audio connections. All participants
should run the same updated build; older builds use a different negotiation
flow.

The WebSocket connection (including an ngrok or localtunnel connection) only
carries signaling and room presence. Audio travels directly between peers via
WebRTC when possible. Some mobile, corporate, CGNAT or restrictive home
networks cannot establish a direct route. The signaling tunnel does **not**
relay the audio.

For reliable cross-network fallback, obtain a TURN service (or run coturn on
a publicly reachable server) and set these environment variables on the
**host's** machine before starting SyncWatch from VS Code PowerShell:

```powershell
$env:TURN_URLS = "turn:your-turn-server.example:3478,turns:your-turn-server.example:5349"
$env:TURN_USERNAME = "your-turn-user"
$env:TURN_CREDENTIAL = "your-turn-credential"
npm run electron:dev
```

Use your provider's actual URLs and credentials. Room members receive these
credentials to establish their WebRTC connections; prefer limited-lifetime,
scoped credentials, not a privileged service or account secret. Do not commit
them. No TURN service is bundled or activated by default. TURN-relayed calls
are not strictly peer-to-peer; relay availability depends on your provider.

For browser mode, use HTTPS or localhost: plain HTTP LAN addresses may not
expose the microphone API. Electron's normal localhost renderer is suitable.

### Regression tests

```bash
npm test                 # WebSocket signaling and socket lifecycle
npm run build:client      # production frontend build
npm start                # run built web app at localhost:3000
```

Optional real Chromium audio smoke test, in a second terminal:

```bash
python -m pip install playwright
python -m playwright install chromium
python tests/voice_browser.py
```

The browser test uses a synthetic microphone, checks actual received audio RTP
and playback time, verifies mute/leave/rejoin, and forces a host WebSocket
reconnect while a guest stays in the room. It does not replace a physical
microphone test on two separate Windows/Electron machines or a TURN relay test.

For debugging, the room-list endpoint is disabled by default because it
exposes room codes and display names. Set `SYNCWATCH_DEBUG_ROOMS=1` only
in a trusted local development environment; don't expose it through a public tunnel.
