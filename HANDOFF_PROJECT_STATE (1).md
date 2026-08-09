# HANDOFF_PROJECT_STATE.md — SyncWatch: Full Project State

> **Update from a later session:** play/pause/seek performed directly on the embed's OWN native player controls (not this app's buttons) now also syncs to peers — previously only this app's Play/Pause/Seek buttons ever sent a `VIDEO_STATE` message. Implemented via a `programmatic` flag threaded through `electron/playback.js`'s command/event-listener scripts (a short window after any command we issue, so the resulting native event is distinguishable from a genuine embed-click) and consumed in `client-react/src/hooks/useSync.js`'s `onVideoEvent` handler, which now re-broadcasts only non-programmatic play/pause/seeked events. This is what previously held this back on purpose (see the "Networking" section's Phase 3 history) — the mechanism exists specifically to avoid the feedback-loop risk that decision was about. Verified: outer file syntax (`node --check`) AND the actual injected template-literal script bodies (extracted and parsed standalone via `vm.Script`) both check out; `npm run build` is clean. Genuinely untested end-to-end against a real embed site, same caveat as everything else needing a live Electron window.

> **Update from a later session:** initially tried `win.target[0].arch: ["x64", "ia32"]` to get one auto-detecting universal installer (this is documented electron-builder NSIS behavior). **Real testing on an actual 32-bit Windows 8 machine showed this doesn't work reliably** — the installer ran and "installed" successfully, but the actual extracted app was the 64-bit build (Windows' own "This app can't run on your PC" on launch confirms this — that's the OS-level 64-bit-exe-on-32-bit-OS error specifically). Installer size (~149MB) vs. installed size (~148MB) being nearly identical was the tell — a correctly-detected single-arch extraction should be meaningfully smaller than the combined dual-arch installer, not roughly equal to it.
>
> **Reverted to the simpler, unambiguous approach:** `win.target[0].arch` is back to `["x64"]` only (matches the original/default build, unaffected either way), and two new dedicated scripts were added — `npm run electron:pack:ia32` and `npm run electron:pack:x64` (both just `electron-builder --win --ia32`/`--x64`) — for building a single, unambiguous single-architecture installer with no runtime auto-detection step to go wrong. Use `electron:pack:ia32` specifically for that Windows 8 32-bit test machine going forward.
>
> **Still unverified:** whether a genuinely ia32-only build (no dual-arch bundling at all) actually launches correctly on that machine — this sandbox still can't download Electron's binaries or run a Windows VM to test this directly. The `@ngrok/ngrok`-has-no-ia32-binary caveat from the original note still applies regardless of which build approach is used (falls back to localtunnel gracefully either way).

## What this document is
This conversation covered the full Electron migration (5 phases) plus a long tail of UI/UX polish, a multi-theme system, and a "Whimsy Mode" feature — all in one very long chat that's now being split into a fresh session. This file is the architecture/conventions reference; **`HANDOFF_ACTIVE_BUGS.md`** (companion file) has the exact, current, unresolved bug list — read that one first if you just want to keep fixing things, read this one for the "why" behind how everything is built.

## What SyncWatch is
A synchronized co-watching Electron desktop app: one host pastes a streaming-site embed URL, friends join a room (via LAN or an internet tunnel) and watch in sync — shared play/pause/seek, text chat, voice chat, and a purely-cosmetic "Whimsy Mode" (floating reactions, confetti, ambient effects). Originally a browser + Tampermonkey-bridge app; migrated to Electron across 5 phases (see `HANDOFF_PHASE_1.md` through `HANDOFF_PHASE_5.md` and `HANDOFF_FINAL.md` for that full history). Everything in *this* document covers what happened **after** Phase 5, in the same long chat, which was never written up into a phase doc at the time.

## The one architectural fact everything else depends on
**The video is not a normal web element.** It's an Electron `WebContentsView` (chosen over `<webview>` in Phase 1 — see `HANDOFF_PHASE_1.md` for the full reasoning) that the main process composites directly over specific screen coordinates, **above** all regular DOM/CSS content, at the OS level. This means:
- No z-index, position, or CSS trick can make a DOM element render on top of the video. Ever.
- Anything meant to visually sit "over the movie" (cursor overlays, confetti, dropdowns that extend into that screen region) will silently render **behind** it instead.
- The practical workaround used throughout: confine such UI to the **sidebar** (272px column, right side, never covered by the video) or accept that a full-window effect will naturally disappear wherever the video currently sits (which is actually useful — see the Ambient Particles / Confetti design below).
- `sync.frameRef` (in `Room.jsx`) is the placeholder `<div>` Player.jsx positions the native view over — its `getBoundingClientRect()` gives you the video's true on-screen box (top/left/width/height) even before a stream is loaded (same box shape, just showing the empty-state placeholder instead).
- The header (`zIndex: 10`) and the main layout wrapper (`zIndex: 5`) both sit **below** the fullscreen player (`zIndex: 1000`) and confetti (`zIndex: 2500`) — worth knowing before adding any new overlay, since a stray z-index bug here is exactly what caused the "polka dots invisible" bug (see Active Bugs doc) and the currently-open "theme dropdown over the movie" bug.

## Theme system
`client-react/src/theme.js` is the single source of truth — a flat `THEMES` array of `{ id, label, style }` (`style` is `'light'` or `'dark'`, driving the shared `.theme-dark` CSS class). Adding/removing/renaming a theme means editing exactly two places: this array, and the matching `[data-theme="id"] { ... }` block in `client-react/src/index.css`.

**Current 10 themes:** Legacy Light, Legacy Dark, Rosewater Noir, Violet Noir, Midnight Mauve, Cotton Candy, Amber Dusk, Peach Sorbet, Blush Cream, Slate Teal.

How a theme's colors are derived (not hand-picked per variable): each theme defines a handful of seed colors (background, primary, secondary), and everything else (surface tiers, outline, the `*-fixed`/`*-container` pairs) is computed via fixed-ratio mixes toward black or white depending on whether the theme is light- or dark-styled — mirroring the relationship Legacy Light/Dark already had. This was computed with a Python script during the session (not committed anywhere — if you need to regenerate or add a theme, the ratios are: light themes mix `on-background` toward black at 60% from primary, surface tiers mix background toward primary at 4/8/14/22%; dark themes mix `on-background` toward white at 75% from primary, surface tiers mix background toward white at 4/9/15/22%). Contrast ratios were checked computationally (8:1–14:1 for body text) before shipping.

**Known exception:** Peach Sorbet and Blush Cream needed a **much stronger** surface-mix (~20%+ instead of 8%) because their source palettes are uniformly pale — an 8% mix produced a card that was visually indistinguishable from the page background (contrast ratio ~1.02:1, confirmed by direct measurement, not assumption). If you add another very-pale theme in the future, check this before shipping it, don't assume the standard 8% ratio will look right.

**Gradients:** removed entirely, everywhere, per explicit request — buttons, chat bubbles, the host avatar, the viewer-count badge are all flat `var(--color-primary)` now. If you ever see a hardcoded hex color mixed into a `linear-gradient(...)` anywhere, that's a regression — grep for `linear-gradient` and `#c44060` (the old hardcoded gradient stop) to check.

**The switcher UI** (`client-react/src/components/ThemeSwitcher.jsx`, used in both `Lobby.jsx` and `Room.jsx`'s headers): ‹ arrow / name bubble / › arrow, cycling through `THEMES`; clicking the bubble opens a dropdown to jump directly to any theme. **This dropdown currently has an open bug** — see Active Bugs doc.

## Whimsy Mode (Phase 1 shipped, Phase 2 subset not started)
A separate, purely-cosmetic on/off mode (`client-react/src/whimsy.js` for persisted state, `client-react/src/hooks/useWhimsy.js` for the actual logic) — **never touches playback sync**, deliberately kept as a fully separate WS event channel (`REACTION_BURST`, `CONFETTI` in `server/messageTypes.js`, relayed in `server/index.js`).

**Shipped (Phase 1):**
- Toggle button in Room's header (persisted via `prefs`, same pattern as theme).
- **Floating Reactions** — the existing chat reaction emoji buttons (`ChatPanel.jsx`) also spawn a rising/fading burst (`FloatingReactions.jsx`), synced to peers. Confined to the sidebar (video-occlusion reason above).
- **Confetti** (`ConfettiLayer.jsx`) — fires on peer join + a host "Celebrate" button. Full-window, but lands and settles at the video's top edge if falling over the player column, or falls all the way to the bottom of the chat panel if falling over the sidebar column (per explicit request — "like a shoebox lid"). Rewritten once already to fix a real spam bug (see Active Bugs doc for a related, still-unconfirmed report).
- **Ambient Particles** (`AmbientParticles.jsx`) — vibrant multi-colored "polka dots" rising from the bottom, full-window (moved there from the sidebar after a user complaint; that move introduced then fixed a z-index bug — again, see Active Bugs).
- **Whimsy Sprites** (`WhimsySprites.jsx`) — random fireworks/flowers/plushies/candy/food emoji fading in/out in the sidebar every ~2.5–5.5s. Already wired with a no-op `onSpriteClick` prop specifically so a **future minigame idea** (tap sprites for points, explicitly deferred, not built) can hook in without restructuring.
- **Rainbow hue-cycle** (`.whimsy-rainbow` CSS class in `index.css`, uses `filter: hue-rotate()`) applied to: play/pause, seek buttons, fullscreen, Load button, chat send button, both chat bubble types. Reverts instantly when the class comes off — no special "restore" logic. Respects `prefers-reduced-motion` (disables outright, not a "lighter" version, per the original spec's accessibility principle).

**User-confirmed scope for what's NOT being built:**
- Room Pets — explicitly called "too complicated," skipped.
- Cosmetic Achievements, Scene Stickers — explicitly skipped.
- Cursor Ghosts, Laser Pointer, Attention Ping, Couch Mode — entire "Phase 3" bucket explicitly skipped (these are also the ones the video-occlusion problem hits hardest).
- Theatre Ambience, Fireplace Mode audio, VHS theme, Trivia Cards, full Cinema Mode — entire "Phase 4" bucket explicitly skipped.

**Still open, user confirmed wanting these (the "Phase 2 subset"), not started yet:**
- Crowd Mood, Shared Popcorn Bowl, Host Events (Lights Off / Countdown / Intermission), Time-based themes.

## Networking / tunnel architecture (important context for the active ngrok bug)
Each host runs their **own** embedded Express + `ws` server (`server/index.js`) inside the Electron main process (`electron/main.js` requires it directly). There's no central backend — for a friend on a different network to join, the host must expose their local server via a tunnel.

- **LAN**: `ws://<lan-ip>:3000`, tucked behind a small "Same Wi-Fi instead?" toggle in the Lobby (de-emphasized — the user's actual primary use case is cross-network).
- **Internet tunnel**: the prominent, always-visible default in the Lobby now. Tries **ngrok** first if the user has saved a free authtoken (`electron/main.js`'s `startTunnel()`, token persisted via a small JSON file in `app.getPath('userData')`, settings UI is a popover in `Lobby.jsx` behind a gear icon next to the tunnel box), falling back to **localtunnel** otherwise (with a visible warning, since localtunnel's free tier shows visitors a manual "confirm the host IP" interstitial that a raw WebSocket client can't click through — this was the reason ngrok replaced localtunnel as the default at all).
- **Joining a friend's tunnel**: the "server address" field in the Lobby (`ws://localhost:3000` by default) needs to be replaced with the friend's tunnel link (converting `https://`→`wss://`, `http://`→`ws://` manually — the app does not auto-convert this) and reconnected via the ↺ button, *before* entering the room code. This has been a recurring point of confusion in testing; the copy under that field was rewritten once already to be clearer about it.
- **A currently-open, actively-diagnosed bug**: ngrok's free tier has its own browser-warning interstitial (separate from localtunnel's), and there's strong evidence it's silently blocking Electron-to-Electron connections that never visited the tunnel URL in an actual browser first. Full diagnosis and the exact fix (not yet implemented) is in `HANDOFF_ACTIVE_BUGS.md` — this is the most important unresolved item.

## Key files map
```
electron/
  main.js              — app lifecycle, window creation, LAN IP, tunnel start/stop,
                          ngrok/localtunnel fallback, auto-update, global shortcuts,
                          Menu removal. THE FILE the ngrok header-injection fix goes in.
  playback.js          — WebContentsView creation, playback IPC commands, video event
                          listener injection, ad/popup blocking (own session partition
                          'persist:playback'), debug-pause-test diagnostic tool.
  playback-preload.js  — preload attached to the WebContentsView itself (distinct from
                          preload.js), bridges injected video-event script back to main.
  preload.js           — exposes window.syncwatch.* to the app's own renderer.

server/
  index.js             — Express + ws server, message relay/broadcast, room lifecycle.
  roomManager.js        — in-memory room state (streamUrl, chatHistory, lastVideoState
                          for position-restore, host/peer tracking).
  messageTypes.js       — all WS message type constants, including Whimsy's
                          REACTION_BURST/CONFETTI.

client-react/src/
  theme.js             — THEMES registry + apply/cycle helpers (see Theme System above).
  whimsy.js            — Whimsy Mode's persisted on/off helper.
  index.css            — ALL theme color blocks, Whimsy animations, shared component
                          styles. This file is large; grep before assuming something
                          isn't defined yet.
  pages/Lobby.jsx       — room creation/join, LAN/tunnel UI, tunnel settings popover,
                          onboarding tour trigger, single-viewport layout (no page
                          scroll — the card itself is the scroll boundary if it ever
                          needs one).
  pages/Room.jsx        — the whole in-room UI: header (logo, room code, theme switcher,
                          Whimsy toggle/celebrate, fullscreen), player column, sidebar
                          (peers/voice/chat), all the Whimsy layer mounting, confetti
                          bounds computation.
  components/
    Player.jsx           — renders the video placeholder div (Electron) or <iframe>
                          (browser fallback), rAF-based bounds-tracking loop reporting
                          to the native view.
    ThemeSwitcher.jsx    — the theme cycling UI (has the open dropdown-position bug).
    HelpTour.jsx         — the coach-mark onboarding tour (full pointer-blocking overlay
                          — an earlier version's box-shadow-based spotlight trick did NOT
                          actually block interaction, since box-shadow is purely visual
                          and doesn't extend hit-testing area; fixed with a real
                          full-viewport blocker div underneath the visual spotlight).
    FloatingReactions.jsx, ConfettiLayer.jsx, AmbientParticles.jsx, WhimsySprites.jsx
                          — the four Whimsy visual layers (see Whimsy Mode above).
    ChatPanel.jsx, VoiceBar.jsx, PeerList.jsx — sidebar content.
  hooks/
    useSync.js           — playback sync state machine (event-driven, from Phase 3).
    useWhimsy.js         — Whimsy Mode's reactions/confetti send+receive logic.
    useChat.js, useVoice.js, usePeers.js — sidebar hooks.
```

## Working conventions established across this whole project (worth preserving)
- **The user tests on their own Windows machine**, packaged via `npm run electron:pack` (or `electron:dev` for quicker iteration), with roughly an 8–9 hour turnaround between build and feedback. They've explicitly asked for step-by-step testing instructions after every change — keep doing that.
- **This sandbox cannot run Electron GUI at all** — no display, and the Electron binary download itself is blocked (GitHub release assets aren't reachable here). Verification here is limited to: `npm run build` (client-react), `node --check` (all backend files), and reasoning/computation (e.g. the theme contrast-ratio checks, the confetti landing-Y math). Always be upfront about what's actually been verified vs. reasoned-through when handing back a build.
- **Always re-zip and re-present the full project** after changes — the user replaces their local folder wholesale from each delivered zip, not by hand-patching individual files.
- **Real bugs get found by real testing, repeatedly** — several genuine, non-obvious bugs in this project were only caught because the user actually ran things and reported exact symptoms (the sync-math double-counting bug, the pause-race/hover-resume site behavior, the box-shadow-doesn't-block-clicks tour bug, the z-index-buries-the-dots bug). Don't assume a fix works just because the reasoning sounds right — say so plainly, and ask for a retest.
- When something is diagnosed but not yet implemented (like the current ngrok fix), say so explicitly rather than letting it blend in with confirmed-working features.
