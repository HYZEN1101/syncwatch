# SyncWatch — consolidated implementation and deferred bulk test

All phases of the 11 December user-testing backlog have an initial implementation or, for performance, instrumentation and resource cleanup. Do not mark individual issues resolved until the relevant acceptance tests pass. No release has been pushed from the work environment.

## Setup (both PCs, same build)

- Apply either the cumulative patch against the backlog commit or the incremental patch if Phase 1 was already applied. Do not apply both.
- Root: `npm ci`; client-react: `npm ci`. Root: `npm test`, `npm run electron:dev`, then `npm run electron:pack:x64` if testing the installed app.
- Start a fresh room with two Windows PCs on different networks. Both should use the same build. Retain the original pre-patch build for identical performance comparison.
- If an issue fails, record issue ID, build hash, role, steps, expected/actual, relevant non-secret error code, and screenshot. Never include tokens or private chat.

## End-to-end checklist

| Issue | Verification | Pass |
| --- | --- | --- |
| SW-01 | Paste host HTTPS or WSS URL and code into guest lobby. Enter and Join both connect first time without refresh; wrong code and unreachable server produce distinct errors. | [ ] |
| SW-02 | Missing/invalid token gives useful error, never LocalTunnel. Save valid token and activate without restart; restart and retry. Host uses local socket and guest uses shared link. | [ ] |
| SW-03 | Enter via embed native fullscreen control; movie fills monitor, title/taskbar and app chrome disappear. Exit via embed/Esc; repeat 5 times, restore bounds and playback state. | [ ] |
| SW-04 | Load reported https://www.youtube.com/embed/5kUo1dCzHOI?si=9Rw6ZFxe0XioF0jD and another permitted embed on both PCs. Verify playback, seek, pause and synchronization. Record provider errors; no overlay in YouTube fullscreen. | [ ] |
| SW-05 | Follow the controlled profiling protocol in HANDOFF_PHASE_1_BACKLOG.md. Measure idle before/after, playback, voice, effects, chat, fullscreen and 5 load/leave cycles. Verify playback renderer and ad-blocking engine session detach on leave. | [ ] |
| SW-06 | Fullscreen generic supported embed: click floating bubble; drag both chat and bubble separately; close/reopen chat. Movie does not resize. Composer draft survives transitions. Click player outside overlay. | [ ] |
| SW-07 | All built-in dark/light themes, especially Violet Noir: read header, controls, voice states, dialog, chat quotes and timestamps. Check focus and muted/disabled states. | [ ] |
| SW-08 | Chat settings/viewers are collapsed at entry; open/close each, verify moderation and composer accessible; history uses remaining height at narrow widths. | [ ] |
| SW-09 | Launch room tour with video loaded. Native playback is temporarily hidden, tour visible/interactive. Close tour; video returns without reload or loss of sync. | [ ] |
| SW-10 | Move pointer near top/bottom in generic fullscreen, verify corresponding bar slides in/out; collapse/reveal bottom bar with arrow, click through to native player outside overlays. | [ ] |
| SW-11 | Set custom background/text/accent/bubble colors; deliberately choose poor contrast, check feedback and auto-adjustment. Save, restart, switch preset, reselect saved custom. Inspect actual rendered contrast. | [ ] |
| SW-12 | With chat closed, receive 3 messages; unread count appears on bubble, open clears it, self-message not counted. Repeat fullscreen. | [ ] |
| SW-13 | Send chat then voluntarily leave and rejoin same room from same session and server URL; own history remains own, same-name separate participant remains incoming. Ctrl+R retains identity. | [ ] |
| SW-14 | Kick/transfer dialogs use theme-aware confirmation and keyboard focus; kicked guest sees styled notice; OS permission prompts remain native. | [ ] |
| SW-15 | Join above Create; keyboard order and Enter behavior correct. | [ ] |
| SW-16 | Play/pause centered on player area at different docked widths. | [ ] |
| SW-17 | Tour shows Esc hint; Escape exits tour, arrows go through tour without seeking. | [ ] |
| SW-18 | Toggle peer latency values; other users' numerical values appear/disappear, signal bars remain. | [ ] |
| SW-19 | Resize and collapse docked chat, reopen; independent fullscreen width/height cap at half display; long messages and replies wrap and reply focus preserved. | [ ] |
| SW-20 | Kick guest; recognized same-session rejoin prompts host. While pending no room/chat/voice access. Deny, retry cooldown, admit after 30 seconds. Verify stale resume token doesn't reclaim membership. | [ ] |
| SW-21 | Add/remove reactions on individual messages, check counts and own selection on both PCs and replay after refresh; disabled chat blocks reactions. | [ ] |
| SW-22 | Join voice with filtering on/off (leave/rejoin voice to apply). Compare noise, echo, clarity, latency and CPU with different microphones, verify mute/kick/leave. | [ ] |
| SW-23 | Message color cycle renamed; Everyone/Mine only/Off and Low effects persist across reload. | [ ] |
| SW-24 | Shortcut legend absent; Space/arrow/Shift+arrow still function (when not typing). | [ ] |

## Additional lifecycle and security checks

- Host transfers role while room server remains on original PC; moderators cannot act after transfer. Reconnection and voice negotiation continue.
- Fullscreen: alt-tab, minimize/restore, multi-monitor/DPI, click native controls, chat drag/resize, rapid enter/exit, leave room during fullscreen, close app. Overlay should not remain on top of unrelated applications or consume clicks on video.
- Verify both peers' audio streams, restrictive networks/TURN fallback, opt-in capture and release after leaving voice/room.
- Room-scoped return tokens are private and distinct from active resume tokens. They persist within the current app/browser session and server URL; anonymous users with new identities can still join using the room code. Recognition is not a permanent ban.
- A pending rejoin times out after 45 seconds; denial/timeout has a 30-second cooldown. Only current host can decide.
- Direct YouTube fullscreen and ordinary browser iframe fullscreen intentionally use the provider/browser fullscreen surface without app overlays. Native desktop transparent overlays have platform-specific behavior and need live Windows validation.
- The native tour/modal temporarily hides the playback view so it cannot steal clicks or cover controls; video isn't unloaded. Fullscreen overlay is created only during supported native fullscreen; settings editing is windowed.
- Browser tone/voice capture filtering uses standard browser constraints, not a custom DSP; hardware/browser may ignore unsupported constraints.
- Ratios are computed from colors; complete visually rendered accessibility audit is still pending, including animated effects and varying displays.

## Automated results in work environment

- `npm test`: 9 passing tests, including actual local WebSocket traffic, credential rotation, admission authorization, synchronized reactions, simulated native fullscreen bounds/overlay pointer routing, ngrok simulation, and contrast calculation.
- `npm run build:client`: passed.
- `git diff --check`: passed.
- Chromium UI and fake-microphone scripts were attempted but could not launch: Chromium wrapper exists, underlying browser executable is missing. Electron executable and Windows desktop are unavailable. Live ngrok, YouTube, fullscreen layering, actual microphone audio, and multi-PC performance are intentionally deferred to the bulk test. No measured memory savings or guarantee of external playback is asserted.
