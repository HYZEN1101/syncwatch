# HANDOFF_ACTIVE_BUGS.md — Current Open Items

> **Update from a later session — big batch of follow-up testing feedback. Six items addressed:**
>
> **1. Room code persistence on host disconnect (analyzed first, as requested).** A grace period already existed for exactly this — bumped from 30s to 3 minutes. Important limit that's NOT fixable without a real architecture change: each host runs the server *inside their own Electron process* (`electron/main.js` → `require('../server/index.js')`), unlike Zoom/Meet's always-on central backend. This grace period only covers the host's app staying running through a network interruption — if the app fully closes, even briefly, the room is gone regardless of any timer, since nothing else holds the state in memory. Said this plainly rather than pretending a config bump gives full Zoom-like behavior.
>
> **2. Confetti button restricted to host — removed.** Was purely a client-side UI gate (`isHost &&`); the server never restricted `CONFETTI` by role at all. Now available to everyone, per request.
>
> **3. Mic/voice still not working ("shows connected, but no one can hear one another").** Traced the entire perfect-negotiation/glare logic from the previous session again by hand — it holds up. The far more likely culprit, given connections genuinely reach `'connected'`: the remote `<audio>` element was only ever given `autoplay=true` as an attribute, never an explicit `.play()` call — unreliable for a dynamically-created, script-manipulated element, and the single most common real-world "WebRTC connects but nobody hears anything" cause. Added an explicit `.play()` with rejection logging and a retry-on-next-click fallback, plus much richer console diagnostics (`ontrack` firing, `iceConnectionState`, `connectionState`, all peer-tagged) so the NEXT test gives concrete data regardless of whether this was the actual cause. **Still could not functionally verify** — `RTCPeerConnection` doesn't exist in Node, same limitation as before. This remains the least-verified fix in the project; next test's console output is what actually resolves it either way.
>
> **4. Voice presence indicators (joined/muted/unmuted in the member list) — implemented.** New `VOICE_STATE` message type; server tracks `voiceJoined`/`voiceMuted` per connection (`roomManager.js`), broadcasts on change, includes it in `ROOM_JOINED`'s peer list for late joiners. `PeerList.jsx` renders a mic icon per peer (absent if never joined voice, primary-colored if unmuted, error-colored `mic_off` if muted). **Server-side relay verified with a real functional test** (spun up the actual server, confirmed a real WS client receives the correct `VOICE_STATE` broadcast). Client-side rendering logic reviewed carefully but not independently executable-tested.
>
> **5. Autoscroll not always scrolling down — fixed.** Previous fix only force-scrolled on the very first message/history-load, then used an "only if already near bottom" threshold for everything after, which apparently wasn't reliably triggering. Simplified to unconditional: always scroll to bottom on any message change. Matches what was actually asked for, and removes a threshold calculation that could get things wrong for reasons that were hard to isolate.
>
> **6. Member not removed on leave, duplicate entry + doubled/undefined-name messages on rejoin — root-caused and fixed, and it's a DIFFERENT bug than the one fixed last session.** Discovered `PeerList.jsx` had its own **separate, duplicated** peer-tracking logic — completely independent WS listeners running alongside (not instead of) `usePeers.js`, which turned out to be **dead code, never actually imported or called anywhere in the app**. `PeerList`'s own copy had a real bug too: it hardcoded `role: 'member'` on newly-joined peers instead of the real `'watcher'`/`'host'` values. Consolidated to one source of truth — `PeerList.jsx` now uses `usePeers.js` (rewritten to also track voice state and guard against duplicate ids). Also found and fixed a genuine server-side race while tracing this: a reconnecting peer's stale old connection was evicted from `room.peers` immediately, but the `PEER_LEFT` notifying OTHER clients only ever came from that stale connection's own **asynchronous** eventual close event — meaning a fast reconnect could have its `PEER_JOINED` broadcast arrive and render BEFORE the stale entry's removal caught up, briefly (or, without the heartbeat, longer) showing both. Fixed by having `roomManager.js`'s `join()`/`rejoinAsHost()` return which stale peer they evicted, so `index.js` broadcasts `PEER_LEFT` for it **synchronously, before** the new `PEER_JOINED` — guaranteeing correct order every time. Also closed a related gap: a reconnecting **host's** identity change was never broadcast to existing watchers at all before this fix (only the watcher-reconnect path was) — watchers would keep showing the host's stale, dead entry indefinitely with nothing to replace it. **Verified with two real functional tests**: one confirming `[PEER_LEFT, PEER_JOINED]` arrive in that exact order with no redundant duplicate broadcasts, one re-confirming the original reconnect test still passes with no regressions.
>
> **Also implemented, not from this feedback batch but done alongside it:** a lightweight, self-dismissing "X joined/left the room" toast notification (`JoinLeaveToast.jsx`) — separate from and in addition to the existing chat-log system message, per the explicit request that both should exist.

> **Update from a later session — real root cause of #3 (voice) found by code tracing, real testing confirmed everything ELSE now works.** Testing reported: spam-lag fixed, confetti-behind-movie fixed, connection/reconnect/whimsy-sync all confirmed working — and mic "basically non-functional both solo and across networks."
>
> `joinVoice()` only ever called `ensureMic()` — it never actually called anyone. The only paths that created a real `RTCPeerConnection` depended on a specific timing accident (a peer joining the *room*, not voice, while you already happened to have mic access active from before). The realistic case — two people already in a room together, both clicking "Join Voice" — never connected at all. `useVoice.js` had no local peer-list tracking at all, so `joinVoice()` had nothing to call even if it tried.
>
> **Fixed:** `useVoice.js` now tracks a peer-id set independently (its own `ROOM_JOINED`/`PEER_JOINED`/`PEER_LEFT` subscriptions), and `joinVoice()` actually calls everyone already known to be in the room. Since both sides can now legitimately send each other an offer at close to the same moment, also implemented the standard WebRTC "perfect negotiation" pattern in `handleSignal` (deterministic polite/impolite roles via comparing peer ids) to resolve that glare cleanly rather than both sides getting stuck. `myId` is now threaded into `useVoice(ws, code, myId)` from `Room.jsx` for this tie-break.
>
> **Genuinely could not functionally verify this one** — unlike the server-side reconnect bug (tested with real WebSocket clients), `RTCPeerConnection` doesn't exist in Node.js at all, so there's no way to spin up a real negotiation outside an actual browser here. Verified by careful manual tracing through every code path (both join orders, both tie-break outcomes, the glare-collision case), not an executed test — flagging that distinction explicitly. The two-tab local test (host in Electron + a second browser tab joining via `http://localhost:3000`) is the way to actually confirm this works, since it needs a second real peer but not a second machine.

> **Update from a later session — real two-person cross-network testing happened.** Three concrete, root-caused bugs found and fixed:
>
> **1. Duplicate host on reconnect (root-caused and fixed).** `roomManager.js`'s `rejoinAsHost()` had two real bugs: it never set `ws.displayName` on the reconnecting connection at all (every chat sent right after a host reconnect had `fromName: undefined` baked into its own broadcast payload), and it never removed the OLD host connection from `room.peers` before adding the new one — so after a reconnect, the room briefly (or, without a heartbeat, indefinitely) held BOTH connections, and the stale one was still "open" enough server-side to receive a broadcast. Together this produced exactly the reported symptom: two host peer entries, one correctly named, one `undefined`, every message doubled. Fixed by explicitly evicting the stale connection and actually setting displayName. Applied the same stale-eviction fix to watcher reconnects in `join()` too (matched by displayName, since watchers don't carry anything like the host's `previousCode`). Also added a ping/pong heartbeat (`index.js`) as a general backstop — a connection that dies silently (network blip, tunnel restart) doesn't always fire a `close` event on its own. **Verified with a real functional test**: spun up the actual server, connected real WS clients, manually injected a stale-but-still-"open" host connection to reproduce the exact original race condition, and confirmed the fix evicts it, sets the name correctly, and a third peer receives exactly one copy of a chat message sent after reconnect (not the reported two). Test file was deleted after verification, not shipped.
>
> **2. Whimsy Mode was purely per-device, never actually a room state — now fixed.** Confirmed via testing that this is a real, separate bug, not something that "resolves itself" once the connection works (which the original bug doc's own hypothesis assumed) — reactions/confetti transmit fine when both sides already have Whimsy on, but the on/off toggle itself was never shared at all. Now a genuine room-wide state: toggling it (by anyone) sends `WHIMSY_SET`, which the server stores on the room and broadcasts to everyone; a (re)joiner picks up the room's current value via `ROOM_JOINED`/`ROOM_CREATED` (same pattern as `streamUrl`/`chatHistory`). `isWhimsyEnabled()`/`persistWhimsyEnabled()` (localStorage) are now used only as this device's starting guess before any server round-trip, and as the seed value when actually creating a brand new room.
>
> **3. "Room not found" for one direction only, when joining over the reporter's own ngrok tunnel** — not independently root-caused (this one is inherently hard to prove without live reproduction), but there's now a strong, coherent unifying theory: bug #1 above (pre-fix) could silently corrupt `room.host.displayName` to `undefined` on any host reconnect blip. The rejoin path's own displayName-match check (`existing.host.displayName === msg.displayName`) would then fail on any LATER reconnect attempt, silently spinning up a brand new room with a new code — orphaning whoever still had the old code, exactly matching "friend saw connected, then room not found." Both testing sessions being asymmetric (one direction worked, the other didn't) is consistent with one host machine having hit a reconnect blip at some point and the other not. Worth a clean retest now that #1 is fixed — genuinely can't confirm this was THE cause without that.
>
> Also implemented from the same testing round's suggestions: chat now correctly auto-scrolls to the bottom on initial load/history replay (previously only auto-scrolled on new messages if already near the bottom — a joining peer with existing chat history landed at the TOP, not the bottom), a reply feature (hover-to-reply, quoted snippet shown above the input and inside the sent bubble — deliberately NOT full threading, just a lightweight quote-and-reference), and "X joined the room"/"X left the room" system messages interleaved directly into the chat log.
>
> Everything below reflects the state before this update — read the current code for anything superseded above.

> **Update from this session:** Bug #1's fix has now been **written to `electron/main.js`** exactly as specified below (verified with `node --check`, still genuinely untested end-to-end — this sandbox still can't run Electron or reach ngrok). Bug #4's fix has also been implemented (`ThemeSwitcher.jsx` now takes an `anchorSafe` prop; `Room.jsx` passes it, `Lobby.jsx` doesn't — verified with a clean `npm run build`). Both need a real retest on your machine.
>
> **New this session (perf, not in the original list):** spamming Whimsy's confetti (mashing Celebrate, or a burst of joins/peer celebrations) noticeably lagged the app. Root cause: no rate-limit on triggering, and `ConfettiLayer.jsx` appends each new 180-piece batch on top of whatever's still falling with no ceiling — rapid triggers stacked into thousands of concurrently-animating DOM nodes. Fixed with a shared 350ms cooldown across all three trigger paths in `useWhimsy.js` (host click, incoming `CONFETTI`, `PEER_JOINED`) plus a hard cap of 480 concurrent pieces in `ConfettiLayer.jsx` (oldest trimmed first on overflow) as a backstop regardless of trigger source. Needs a real retest — mash the Celebrate button and confirm it stays smooth.
>
> **Bug #3 (mic), partial progress — no peer needed to test:** did NOT guess at a fix (per this doc's own instruction to get real symptom details first). Instead made the failure mode diagnosable: `useVoice.js`'s `ensureMic()` used to swallow the real error behind one generic "Mic denied" status; it now distinguishes permission-denied / no-device / device-in-use / insecure-context and logs the raw error to the console. Also added an explicit `session.setPermissionRequestHandler`/`setPermissionCheckHandler` in `electron/main.js` — Electron currently auto-approves permission requests with no handler registered, but its own docs mark that as legacy behavior subject to change, so this makes mic approval explicit rather than relying on an implicit default. **This doesn't claim to fix #3** — it's diagnostics + one plausible contributing factor ruled in/out. Testable solo: click "Join Voice" in your own room (no peer required, since `ensureMic()` runs the same way either way) and report back what status text / console warning actually appears now.
>
> **Bug #6 (confetti behind movie) re-checked, not touched:** the landing-bounds logic (`Room.jsx`'s `confettiBounds` + `ConfettiLayer.jsx`'s `fallDistance`) only depends on `getBoundingClientRect()` geometry, which z-index doesn't affect, and `ConfettiLayer`'s own z-index (2500) is well above the header's new z-index (30, bumped this session for the theme-dropdown layering fix). No regression introduced. Still just needs a retest on your build to confirm, same as before.
>
> Everything else below is unchanged.

## How to use this document
These are the exact bugs reported from the most recent round of real cross-network testing (host + friend, different networks, via ngrok). Read `HANDOFF_PROJECT_STATE.md` first if you need architecture context. This file is ordered by priority — #1 is the one to fix first, everything else is smaller and mostly independent.

---

## 1. [IMPLEMENTED THIS SESSION, NEEDS REAL RETEST] Electron-to-Electron connection over ngrok fails with "room not found"

### Exact reported symptoms
- Host: activated the tunnel, saw "connected," *then* created the room, sent the ngrok link (`wss://...ngrok-free.dev`) + room code to a friend on a different network. Confirmed correct order — this is not the old "room created before tunnel" mistake from earlier in the project.
- Friend: entered both correctly into their own **Electron app** → **"room not found."**
- Friend then manually visited the *same* ngrok link as `https://` (not `wss://`) in a **regular Chrome browser tab** instead → this loaded the plain web version of SyncWatch (served over HTTP by the same embedded server) → **joined the room successfully and chatted fine.**
- So: the tunnel and the room both genuinely work. The failure is specific to **app-to-app (Electron-to-Electron) connections that never went through a browser first.**

### Root cause (confirmed via ngrok's own documentation, not just guessed)
ngrok's free tier shows visitors a browser-warning interstitial page. ngrok's docs state this "does not impact users... accessing ngrok endpoints programmatically" — but the practical evidence here says otherwise for a *fresh, never-visited* connection: the friend's browser only succeeded because visiting `https://` first let them click through the warning once (likely setting a cookie/session marker for that tunnel+device), after which that same browser's internal WebSocket connection went through cleanly. The Electron app's WebSocket connection never visits any HTML page at all — it's a bare `new WebSocket('wss://...')` call from the renderer — so it never gets the chance to clear that gate, and something about ngrok's edge (despite the docs) evidently still blocks it.

The **documented, official bypass** is an HTTP header: `ngrok-skip-browser-warning: true`. Confirmed two important constraints via ngrok's own docs while researching this:
- **The tunnel/server side cannot auto-inject this header.** ngrok's Traffic Policy docs explicitly state: *"You may not use this action to add the ngrok-skip-browser-warning header to skip the ngrok browser warning on free accounts."* So this cannot be fixed from `electron/main.js`'s `startTunnel()` / the ngrok SDK call at all.
- **A plain browser's `WebSocket` API cannot set custom headers on the handshake request.** This is a standard, unfixable browser API limitation — so the renderer's own `client-react/src/ws.js` (which just does `new WebSocket(url)`) can never send this header no matter how it's modified.

### The fix — and why it's uniquely possible here
Electron's **main process** can intercept and modify outgoing request headers at the network level, via `session.webRequest.onBeforeSendHeaders` — a capability no plain browser page has, and it applies to WebSocket upgrade requests too (Electron's `webRequest` filters support `ws://`/`wss://` schemes). This lets us inject the exact header ngrok needs, from the Electron side, without touching ngrok's config or the browser-limited WebSocket API at all.

### Exact code to add (not yet written to disk — confirmed via `grep` before this handoff was written)
In `electron/main.js`, inside `app.whenReady().then(async () => { ... })`, near where `Menu.setApplicationMenu(null)` already is (early in startup, before any connection could possibly happen):

```js
const { session } = require('electron'); // add to the top-level destructure if not already imported

// Ngrok's free tier shows a browser-warning interstitial to new visitors.
// The documented bypass is a request header (ngrok-skip-browser-warning),
// which ngrok's own docs confirm CANNOT be auto-injected server-side for
// free accounts, and which a plain browser WebSocket API can't set at all
// — but Electron's main process can inject it at the network level, which
// is exactly what this does. Scoped to ngrok's domains specifically so it
// doesn't affect any other traffic.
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
```

**Important scoping note:** this must apply to `session.defaultSession` (the main window's own session — it has no custom partition). Do NOT apply this to the playback view's session (`persist:playback`, set up in `electron/playback.js` for the ad-blocker) — that's unrelated traffic to third-party streaming sites, not to the app's own tunnel connection.

### What's confirmed vs. not
- **Confirmed via ngrok's own documentation:** the header is the correct, official bypass mechanism; the server-side can't auto-add it; a plain browser API can't set it.
- **Confirmed via Electron's own API docs:** `webRequest.onBeforeSendHeaders` can intercept and modify headers including on `ws`/`wss` scheme requests.
- **NOT yet confirmed:** that this specific combination actually resolves the reported bug end-to-end. This sandbox cannot run a real Electron GUI or reach ngrok's actual servers, so this fix is well-reasoned from documentation but genuinely untested. Needs a real cross-network retest after implementing.

### How to test after implementing
1. Add the code above, `npm run electron:pack`, reinstall.
2. Host: start tunnel, create room, send the link + code to a friend who has **never visited that specific tunnel URL in any browser before** (important — testing with a friend who already clicked through the interstitial once wouldn't prove anything, since their browser already has whatever bypass ngrok granted).
3. Friend: paste the link straight into their **Electron app's** server-address field, reconnect, join with the room code — should work now without ever needing to open a browser first.
4. If it still fails: the next thing to check is whether Electron's `webRequest` filter is actually matching ngrok's specific hostname pattern (the free-tier subdomain format has changed before — verify the actual tunnel URL's domain suffix matches one of the patterns above, adjust if ngrok has since changed their domain scheme).

---

## 2. Whimsy Mode reactions/confetti not syncing to the peer ("whimsy is local")
Reported in the same testing session as bug #1, most likely **the same root cause** — if the underlying cross-network WebSocket connection wasn't actually working end-to-end, `REACTION_BURST`/`CONFETTI` messages (which ride the exact same connection as chat/sync) would never reach the peer either, while still working fine for the person triggering them locally (since local effects fire immediately, before/independent of the network round-trip — see `useWhimsy.js`'s `spawnBurst`/`triggerConfetti`, both fire a local effect *and* send over WS).

**Don't build a separate fix for this without retesting bug #1 first.** If fixing the ngrok header issue resolves the underlying connection, this likely resolves itself too. Only chase this as a separate bug if it's still broken after a friend successfully joins and can chat/sync normally.

---

## 3. Voice chat / mic not working ("no mic rn")
Reported with no further detail — genuinely just a note, not a diagnosed bug. Needs more specifics before it can be fixed: does joining voice fail silently, does it show an error, does the mic icon never activate, is this WebRTC/ICE connectivity (plausible given it's the same cross-network testing session — WebRTC has its own separate connectivity requirements, typically via STUN/TURN, distinct from the WebSocket signaling layer bug #1 covers), or something else? **Ask for the exact symptom before attempting a fix** — this is exactly the kind of thing that's wasted effort to guess at blindly, per this project's established pattern of real bugs needing real repro details.

---

## 4. [IMPLEMENTED THIS SESSION, NEEDS REAL RETEST] Theme dropdown renders over the video area ("Themes list on top of movie")
`ThemeSwitcher.jsx`'s dropdown used to open centered directly under its bubble button (`position: 'absolute', top: 'calc(100% + 8px)', left: '50%', transform: 'translateX(-50%)'`), which — since the switcher lives in Room's header, directly above the player — extended the dropdown down into the video's screen area.

**Fix implemented:** `ThemeSwitcher` now takes an `anchorSafe` prop (default `false`). When `true`, the dropdown switches to `position: 'fixed', top: 62, right: 16` — anchored within the sidebar's horizontal range, below the header, matching the same "stay in the safe zone" pattern already used for `FloatingReactions`/`WhimsySprites`/`AmbientParticles`. `Room.jsx` now passes `<ThemeSwitcher anchorSafe />`; `Lobby.jsx`'s usage is untouched, so it keeps the original centered-under-button behavior (no video, no collision risk there). Verified with `npm run build` (clean) — actual on-screen positioning over a real video view still needs a real retest, since this sandbox can't render Electron's WebContentsView.

---

## 5. Voice button color ("Colour of voice wala button if you want")
Softer/optional ask, not a clear bug — phrased as "if you want" in the original feedback. `VoiceBar.jsx`'s mic button already uses `var(--color-primary)` (flat, already de-gradiented from the earlier gradient-removal pass) with `var(--color-error)` when muted. If there's a specific color problem (clashes with a particular theme, hard to see, etc.), get more specific feedback before changing anything — as given, this doesn't describe an actual defect.

---

## 6. Confetti possibly still falling behind the movie ("Confetti also goes down from behind the movie which doesn't make sense for the aesthetics")
**Likely already fixed, needs a retest to confirm** — not a fresh bug to chase blindly. The "land at the video's top edge / fall to the bottom of the chat panel" logic (`Room.jsx`'s `confettiBounds` computation + `ConfettiLayer.jsx`'s per-piece `fallDistance`) was built and shipped in this same conversation, and this specific feedback note may predate that fix (testing notes were compiled informally, timing vs. the fix's delivery isn't fully certain). Confirmed the landing-logic code is still present and intact as of this handoff (checked directly). If a retest on the latest build still shows this, treat it as a real regression and dig into whether `sync.frameRef.current` or the sidebar ref might be `null` at the exact moment a burst fires (the fallback in that case is `window.innerHeight`, which would reproduce exactly this symptom — falling all the way down instead of landing on the video).

---

## Suggested order of attack in the next session
1. ~~Implement and ship the ngrok header fix (#1)~~ — **done this session**, written to `electron/main.js`. **Next step: real cross-network retest** (a friend who's never visited that tunnel URL in a browser before, straight into the Electron app).
2. Ask the user to retest cross-network play as a whole after #1 — this will likely also resolve or clarify #2.
3. Ask for specifics on #3 (mic) before touching anything.
4. ~~Fix #4 (theme dropdown position)~~ — **done this session**, `anchorSafe` prop added. **Next step: retest** — open the theme dropdown in Room while a stream is loaded, confirm it now sits in the sidebar's column instead of over the video.
5. Confirm #6 (confetti) is actually still broken on the latest build before spending time on it; skip if it turns out already fixed.
6. Leave #5 alone unless more specific feedback comes in.
