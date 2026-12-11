# Chat, room moderation and performance update

Base: origin/main at 15ca51159f89fdd0b52b91c5e9187ba87eb26b8c.
This is a single changeset on top of the previous voice patch as applied by
the repository owner.

## Changes
- Reply focuses the textbox immediately; message bodies and clipped quote previews
  no longer expand the chat horizontally. Chat rows have stable message IDs.
- Private per-member resume tokens replace nickname-based reconnect identity.
  Chat replay computes self ownership for each recipient; peer IDs remain
  connection-specific for WebRTC. Host role survives refresh and transfer.
- Local configurable Whimsy bubbles (everyone, own, off), animated through one
  shared hue variable rather than per-bubble GPU filters; Low effects toggle.
- Collapsible, draggable normal sidebar; separate fullscreen popup/dimensions
  capped to 50% of window width and height. Drafts stay mounted when collapsed.
  In web fullscreen the chat is an overlay. In Electron the native video
  view draws above renderer DOM, so it makes room beside the floating window
  while open and returns to full width after collapse. The bubble stays in
  the bottom control strip, below the native video, where it remains clickable.
- WebSocket latency (local and peer indicators); server ping/pong heartbeat.
- Server-authorized chat and voice switches, forced mute/unmute permission,
  transfer and kick. Disabling voice tears down all peer connections; allowing
  unmute never opens the microphone automatically. Kick revokes the session.
- Native playback view created lazily on first media load, destroyed on leave,
  lower-frequency bounds polling, coalesced/cancelled player discovery jobs,
  capped animations, cleanup of diagnostic/animation timers.

## Validation
- Node test suite: signaling, role/permission checks, session revocation and
  identity, stale socket handling, mocked native view lifecycle.
- Production React build.
- Chromium browser tests: reply focus, long quote layout, refresh ownership,
  Whimsy setting, collapse/drag, independent fullscreen dimensions, moderation,
  transfer across refresh, kick, plus actual two-way WebRTC synthetic audio,
  forced mute, voice lock and host reconnect recovery.
- Native Windows Electron / actual video site / Task Manager memory measurements
  still require user testing. Electron remains multiprocess; no specific RAM
  savings or process count is guaranteed. Active streaming sites may use a
  substantial amount of RAM. Actual cross-network TURN still needs testing.
- Host transfer only transfers logical room permissions; the original server
  and tunnel must stay up. Kick is not a ban; a fresh join with the room code
  is allowed. No automatic migration from the previous nickname-only sessions.
