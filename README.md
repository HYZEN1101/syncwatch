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

- Hosts use [ngrok](https://ngrok.com/) for internet rooms. Save the host authtoken in Tunnel Settings and activate the internet link. LocalTunnel fallback has been removed.
- Tunnel is active as long as the host's SyncWatch window is open.
- Share only the internet link and six-character room code, never the token. Members paste the link and code, then click Join or press Enter; no manual reconnect is required. LAN rooms still work without ngrok. Web mode supports `NGROK_AUTHTOKEN` on the server; Electron uses saved settings (or the environment token if not saved). Internet hosting requires a supported ngrok native package; use the 64-bit build.

---

## Firewall note

Port **3000** must be reachable on the host machine. Most home networks allow this automatically. Corporate or university networks may block it — use the internet tunnel in that case.

## Voice chat (WebRTC)

Both people must explicitly click **Join Voice**. The microphone stays off
until that click. Click the mic again to mute/unmute, or **Leave voice** to
release the microphone and disconnect all audio connections. All participants
should run the same updated build; older builds use a different negotiation
flow.

The WebSocket connection (including an ngrok connection) only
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

## Room controls and chat layout

- Open **Chat settings** to choose **Message color cycle** (Everyone / Mine only / Off), optional peer latency values and browser microphone filtering (applied on next voice join).
  This preference is local to your device; the room Whimsy toggle still applies
  to everyone. **Low effects** reduces animated decorations.
- Drag the left edge of the sidebar to resize it (maximum half the window
  width). Collapse the panel using the chat button, or reopen from the player
  controls. Use the embedded player to enter fullscreen. In Electron, supported non-YouTube embeds have a draggable floating chat bubble/window and independent width and height (each capped at half the display); drag the right/bottom edges to resize. Move the pointer to the screen edges to reveal SyncWatch controls. YouTube and browser-native iframe fullscreen remain overlay-free.
- The signal bars measure WebSocket round-trip latency to the room server;
  they are not bandwidth measurements or guarantees of WebRTC audio quality.
- The host can open Chat settings or Viewers / moderation to enable or disable room chat and voice, mute an individual,
  permit them to unmute themselves, transfer host privileges, or kick a peer.
  Host transfer changes the room role, not the machine running the WebSocket
  server or tunnel. Keep the original server running.
- A kick revokes the current room session and returns that peer to the lobby;
  recognized returning identities require host approval. This is not a permanent ban or authenticated account system: a new anonymous identity can still join if it knows the room code.
- Both participants need the updated build. Names are no longer used as
  reconnect credentials. Private session tokens and separate room-scoped return credentials preserve chat ownership
  across refreshes and voluntary leave/rejoin in the same app session and prevent a same-name peer claiming host privileges.
  Existing sessions from earlier builds should start a new room.

Run `npm test` and, with the built server running, optionally
`python tests/chat_browser.py` and `python tests/voice_browser.py` to check
chat, moderation, and real synthetic microphone audio in Chromium.

Custom themes are available from the theme menu (windowed mode). The editor shows contrast ratios and adjusts weak foreground colors. Message reactions are per-message and synchronized within retained room history. See [bulk test checklist](HANDOFF_BULK_TEST.md) before release.
