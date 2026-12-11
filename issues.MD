# SyncWatch — Open issues and feature backlog

**Recorded:** 11 December 2026 · Windows multi-PC user testing

This backlog records reported behavior and requested improvements only. All items are open; no application fixes are included in this documentation change. Causes and effort estimates are provisional until reproduced and profiled. Existing chat moderation, resizing, voice and color-cycle functionality should not regress.

## Classification

- **Impact:** Critical = blocks joining or core playback; High = substantially affects reliability, accessibility or watching/chatting; Medium = notable usability or optional capabilities; Low = polish.
- **Difficulty:** Easy = localized UI/text change; Medium = coordinated UI/state or connection changes; Hard = cross-process, protocol, identity, performance or embed integration work.
- **Type:** Bug, Feature, Polish or Investigation. Optional items are explicitly marked for evaluation.
- IDs are stable references for later commits. Check an item off only after its acceptance criteria are verified.

## Priority matrix

| Impact | Easy | Medium | Hard |
| --- | --- | --- | --- |
| Critical | — | SW-01, SW-02 | SW-03, SW-04 |
| High | — | SW-07, SW-08, SW-09 | SW-05, SW-06, SW-10, SW-11 |
| Medium | SW-15, SW-16, SW-17 | SW-12, SW-13, SW-14, SW-18, SW-19 | SW-20, SW-21, SW-22 |
| Low | SW-23, SW-24 | — | — |

## Critical impact — core functionality

### SW-01 — Joining fails until tunnel connection is refreshed
- [ ] **Bug · Medium difficulty**
- **Reproduction:** As a member, paste the host's tunnel URL and room code, then press Enter. The app reports "room not found". Refresh/reconnect using the icon without changing the URL or room code; the same room connects.
- **Investigate:** Connection readiness, stale socket/server selection, URL normalization and Enter/button submission paths. Root cause unconfirmed.
- **Acceptance:** First submission waits for the intended connection and joins a valid room; Enter and clicking Join behave equivalently. Distinguish unreachable server, connecting and genuine room-not-found errors. Verify across separate PCs and after changing tunnels.

### SW-02 — ngrok token ignored or LocalTunnel selected unexpectedly
- [ ] **Bug · Medium difficulty**
- **Reproduction:** Tester pasted the ngrok token, closed and relaunched the app, then received a LocalTunnel URL instead of an ngrok URL. LocalTunnel links consistently failed in reported testing.
- **Investigate:** Token persistence and startup loading, tunnel provider selection, authentication failures, startup timing and fallback behavior.
- **Acceptance:** A valid saved token selects ngrok reliably after restart; show a clear failure if ngrok cannot start. Do not silently fall back to a nonworking URL or expose tokens in logs/invites. Evaluate removing LocalTunnel entirely (preferred if it cannot be made reliable); validate host/client invites on different machines.

### SW-03 — Fullscreen is not truly fullscreen
- [ ] **Bug · Hard difficulty**
- **Reproduction:** Both the SyncWatch fullscreen button and the embedded player's fullscreen button behave incorrectly. Screenshots show the video confined to part of the window, with the app background, controls, title bar or taskbar still visible.
- **Acceptance:** Embedded-player fullscreen occupies the complete display area (respecting video aspect ratio), without reserved chat/header/control space. Enter/exit works consistently for supported players and restores the regular layout, video playback and room state. Test repeated fullscreen transitions on host and member PCs. Coordinate with SW-06 and SW-10; the desired final fullscreen entry point is the embed, not a redundant app toggle.

### SW-04 — YouTube embedded playback fails with error 153
- [ ] **Bug · Hard difficulty**
- **Reproduction URL:** https://www.youtube.com/embed/5kUo1dCzHOI?si=9Rw6ZFxe0XioF0jD
- **Observed:** YouTube embeds return error 153 instead of playing.
- **Investigate:** Embed configuration and request context in the Electron player, using provider-supported integration methods. The cause has not been verified.
- **Acceptance:** The supplied embeddable video and representative permitted YouTube videos play normally when available; supported playback synchronization remains functional. Clearly explain provider restrictions or network errors without attempting to bypass them.

## High impact — reliability, accessibility and main viewing experience

### SW-05 — Excessive memory and CPU consumption across PCs
- [ ] **Investigation / Bug · Hard difficulty**
- **Evidence:** Windows Task Manager screenshots show six SyncWatch processes totaling 548.1 MB RAM and 27.4% CPU in one capture, and 798.7 MB RAM and 12.9% CPU in another (80% overall system memory at that moment). Earlier testing showed 485.3 MB. These are snapshots, not proof of a leak; embedded content, hardware and workload may differ.
- **Investigate:** Profile main/renderer/embed/GPU processes, video decoding, chat rendering, effects, voice resources, timers and lifecycle cleanup. Measure idle lobby, room, paused/playing video, voice on/off, low-effects mode, fullscreen, repeated load/reload and leave/rejoin on multiple PCs.
- **Acceptance:** Establish comparable baseline measurements and realistic improvement targets before optimization. Reduce unnecessary steady-state CPU/RAM and demonstrate no sustained unexplained growth over repeated cycles without weakening playback, voice, synchronization or security. Record before/after results and test low-spec PCs.

### SW-06 — Draggable fullscreen floating chat and bubble
- [ ] **Feature · Hard difficulty**
- **Observed:** Floating chat currently appears beside the video or in reserved space rather than truly overlaying it.
- **Acceptance:** In true fullscreen, only a floating chat bubble is permanently visible by default. Clicking it opens a floating chat window; clicking again or closing collapses it back into the bubble. Both bubble and window can be independently dragged/repositioned above the video without resizing it. Retain independent fullscreen chat sizing (existing maximum half the screen), keep overlays within display bounds, preserve messages and composer state, and restore docked chat on exit. Coordinate with SW-03, SW-10 and SW-12.

### SW-07 — Dark themes have unreadable or hidden text
- [ ] **Bug · Medium difficulty**
- **Evidence:** Violet Noir screenshots show insufficient contrast in header branding, buttons, status labels, voice panel, muted text, host labels and bottom controls.
- **Acceptance:** Text, icons, message bubbles, reply quotes, placeholders, disabled/focus states and dialogs remain legible across all built-in themes and normal/fullscreen layouts. Use the proposed contrast targets in SW-11 for applicable foreground/background pairs; test actual rendered colors rather than only palette values.

### SW-08 — Chat message history occupies too little vertical space
- [ ] **UX Bug · Medium difficulty**
- **Observed:** Settings, viewer list, moderation controls and voice controls use a large portion of the chat panel, leaving little room for conversation.
- **Acceptance:** Move configurations into a compact settings dropdown/menu and use collapsible or compact viewer/moderation sections where appropriate. Keep frequently used chat/voice controls and host actions discoverable. Prioritize the message history and keep the composer visible at supported panel dimensions; no horizontal scrolling or clipped controls.

### SW-09 — Room tour is obscured by embedded player
- [ ] **Bug · Medium difficulty**
- **Observed:** Reported layering/priority conflict between the room tour and embedded content; the exact overlap direction should be verified during reproduction.
- **Acceptance:** Tour highlights, instructions and navigation remain visible and interactive over the relevant room content, including when an embed is loaded. The embed must not obscure the tour or steal its interactions. Restore normal layering and playback interaction on tour exit. Pair with SW-17.

### SW-10 — Fullscreen chrome and controls should auto-hide
- [ ] **Feature · Hard difficulty**
- **Preferred design:** Use the embedded player's fullscreen control as the fullscreen toggle. Replace the redundant SyncWatch fullscreen icon with an arrow for collapsing the control bar in fullscreen.
- **Acceptance:** In fullscreen, moving the pointer near the top slides the SyncWatch banner down; moving near the bottom raises the bottom control panel. Moving away hides both again. The bars overlay rather than shrink the movie. Floating chat remains accessible independently. Preserve keyboard/focus access, avoid blocking embedded controls, and restore the normal non-fullscreen layout on exit. Define behavior for pointer interaction within the revealed bars and verify mouse tracking over the embedded player. Depends on SW-03/SW-06.

### SW-11 — Custom configurable themes with contrast ratios
- [ ] **Feature · Hard difficulty**
- **Acceptance:** Users can edit and preview theme colors (backgrounds, surfaces, text, accents and message bubbles), save and restore their preferences, and reset to a built-in theme. Show calculated foreground/background contrast ratios for relevant pairs, including dynamic message colors and controls.
- **Proposed targets:** At least 4.5:1 for normal readable text, 3:1 for large text and meaningful UI component/icon boundaries. Clearly warn about combinations below target and provide accessible alternatives; include hover/focus and composited backgrounds where relevant. Ensure light/dark presets and overlays use the same semantic theme rules. Address SW-07 first or alongside this work.

## Medium impact — usability, chat and optional features

### SW-12 — Unread-message indicator on floating chat bubble
- [ ] **Feature · Medium difficulty**
- **Acceptance:** Show a visible unread dot or count when new messages arrive while chat is collapsed, including during fullscreen. Clear or update it when the relevant messages are read; do not count the user's own messages as unread. Keep the indicator readable across themes and while dragging the bubble.

### SW-13 — Own historical chat messages become third-person messages after rejoining
- [ ] **Bug · Medium difficulty (initial estimate; may become Hard if identity/protocol changes are required)**
- **Reproduction:** Send messages; voluntarily leave a room and rejoin while its history still exists. Old personal messages are rendered as incoming messages with the sender name; new messages are rendered as one's own. Also regression-test the previous Ctrl+R refresh issue.
- **Investigate:** Whether a new connection/session identifier is being used for message ownership rather than a durable, authenticated client identity.
- **Acceptance:** A returning legitimate user sees their retained messages as their own after refresh or voluntary rejoin, while other users' messages remain incoming. Do not merge identities by display name alone or let ownership persistence bypass kick/revocation or room access checks. Define scope/lifetime of identity and retained history. If earlier messages cannot be safely attributed, document the behavior rather than guessing. Coordinate with SW-20.

### SW-14 — Style native-looking popups to match SyncWatch
- [ ] **Polish · Medium difficulty**
- **Evidence:** The kicked-member notification appears as a default Windows/system-style alert.
- **Acceptance:** Replace applicable app-generated alerts, confirmations and errors with theme-aware dialogs/toasts. Preserve clear actions, keyboard navigation, focus restoration, accessible contrast and host moderation messages. Do not attempt to replace required OS security/permission prompts.

### SW-15 — Put Join Room above Create Room
- [ ] **Polish · Easy difficulty**
- **Acceptance:** Lobby presents Join Room first, Create Room below it; keyboard/tab order follows visual order and neither flow changes functionally.

### SW-16 — Center playback play/pause button
- [ ] **Polish · Easy difficulty**
- **Acceptance:** The SyncWatch bottom control bar's play/pause button is visually centered relative to the playback/control area, rather than aligned at the far left. Seek controls remain usable at different window/chat widths and in fullscreen.

### SW-17 — Explicit Esc-to-exit instruction in room tour
- [ ] **UX Bug · Easy difficulty**
- **Acceptance:** Display a clear "Esc to exit tour" hint while the tour is active; pressing Esc exits the tour and restores normal interaction. Do not unexpectedly close the room or fullscreen when Escape is intended for the tour. Coordinate with SW-09.

### SW-18 — Optional numerical latency values for other participants
- [ ] **Feature · Medium difficulty**
- **Acceptance:** Add a local preference for viewing other members' latency in milliseconds alongside their existing connection-quality indicators. Turning it off hides peer numbers without removing bars or one's own latency. Unknown/stale measurements are not displayed as zero; label what the measurement represents. Persist the preference.

### SW-19 — Verify normal and floating chat sizing/collapsibility
- [ ] **Regression check · Medium difficulty**
- **Context:** Previous work added resizing and chat collapse; screenshots show resizing alongside the video. Preserve these behaviors during the new fullscreen/settings layout.
- **Acceptance:** Normal docked chat slides/collapses to the side and can reopen. Docked and fullscreen sizes remain independently configurable, capped at half the screen as previously requested. Long messages/replies wrap without horizontal overflow; replying keeps composer focus. Treat any reproduced regressions as separate fixes under this item.

### SW-20 — Host approval for kicked members attempting to rejoin (optional)
- [ ] **Feature / Investigation · Hard difficulty**
- **Acceptance if adopted:** A recognized kicked participant's fresh join attempt is held pending host approval; host can Admit or Deny from a clear prompt. No access to playback/chat/voice until admitted. Avoid relying on display name alone, define expiration and room-scoped behavior, and prevent reconnect spam or stale approvals. Preserve existing kick, mute and host-transfer enforcement. Decide identity and rejoin policy together with SW-13; this is not a request for permanent bans.

### SW-21 — Emoji reactions to individual messages
- [ ] **Feature · Hard difficulty**
- **Acceptance:** Users can add/remove emoji reactions on specific messages, see reaction counts and synchronized state across room members, and retain them with room history across reconnects. Prevent duplicate reactions per person/emoji and respect disabled-chat/moderation rules. Distinguish message reactions from existing room-wide animated emoji effects. Ensure no overflow at narrow chat widths.

### SW-22 — Voice filtering / microphone processing (optional)
- [ ] **Investigation · Hard difficulty**
- **Evaluate:** User-configurable noise suppression, echo cancellation and automatic gain control, with an option to disable filtering. Assess the existing WebRTC capture pipeline before adding processing.
- **Acceptance if adopted:** Test voice intelligibility, background noise, echo, latency, CPU and microphone compatibility on multiple PCs; preserve mute and host voice restrictions. Avoid adding costly processing that worsens SW-05. Document trade-offs and supported settings.

## Low impact — wording and cleanup

### SW-23 — Rename Whimsy bubbles
- [ ] **Polish · Easy difficulty**
- **Acceptance:** Rename the chat-specific setting to "Message Color Cycle" (or equivalent clear wording). Preserve existing Mine only / Everyone behavior and saved settings. Do not unintentionally rename or disable unrelated Whimsy effects.

### SW-24 — Remove redundant shortcut legend from bottom controls
- [ ] **Polish · Easy difficulty**
- **Acceptance:** Remove the visible Space / arrow / Shift+arrow seek text from the bottom control panel. Keep the actual shortcuts functional and available through help/tour if appropriate. Reclaim the space without disrupting layout.

## Implementation progress

Initial implementation across phases 1–5 is now present. **All issue checkboxes remain open** until bulk acceptance testing. SW-05 has additional resource release improvements and diagnostics but remains a profiling/optimization investigation. SW-03/SW-06/SW-10 rely on native Electron fullscreen and the owned transparent overlay; actual Windows interaction and fullscreen provider compatibility remain unverified. YouTube direct fullscreen intentionally has no overlay, and web-native iframe fullscreen has no overlay. SW-09 uses a temporarily hidden native playback view while the tour is active (playback is not unloaded). SW-20 is room-scoped approval for recognized returning identities, not an anonymous-user ban system. See [Phase 1 handoff](HANDOFF_PHASE_1_BACKLOG.md) and [bulk test checklist](HANDOFF_BULK_TEST.md).

## Suggested implementation sequence

1. **Connectivity and playback blockers:** SW-01, SW-02, SW-04; establish performance baseline SW-05 in parallel with later work.
2. **Fullscreen architecture:** SW-03 → SW-06 → SW-10, then SW-12 and SW-19. Verify SW-09/SW-17 with embedded content.
3. **Readability and chat layout:** SW-07, SW-08, SW-13; then SW-11 and SW-14.
4. **Quick polish:** SW-15, SW-16, SW-17, SW-18, SW-23, SW-24.
5. **Additional chat and optional features:** SW-21, SW-20, SW-22; finalize identity and moderation dependencies first.

## Regression and release checklist for future fixes

- Test packaged Windows app on at least two PCs and distinct network connections; test host/member, fresh join, reload, leave/rejoin and moderation.
- Test both embedded and direct supported media, windowed/fullscreen, docked/floating chat and different display sizes.
- Test voice and chat enabled/disabled, host mute/kick/transfer, long replies, existing color-cycle options and low-effects mode.
- Record measurable before/after performance results and contrast checks. Keep private tokens, tunnel credentials and conversation content out of reports.
- Reference issue IDs in the eventual consolidated git commit message and close only verified items.
