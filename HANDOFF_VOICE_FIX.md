# Voice and reliability fix

Base revision: 40cefd46c6267ad29e190041887963fba6396a57.

## Fixed

- The lobby consumed the initial room snapshot before the voice hook mounted.
  WebSocket now stores an authoritative peer/voice snapshot across the transition.
- Voice requires explicit opt-in from both peers. Only the lower peer ID offers;
  signaling operations are serialized and early ICE candidates are buffered.
- Remote media plays through explicit audio elements; a blocked playback can
  retry on user click. Leave voice stops local tracks and closes everything.
- Fresh connection IDs and peer lists are applied on room reconnect; current
  microphone/mute state is re-advertised and audio connections are rebuilt.
- STUN defaults remain, with host-configured optional TURN fallback.
- Leaving the room sends LEAVE_ROOM; stale sockets cannot re-trigger reconnects
  or replay outdated voice messages. Host reconnect keeps the original room
  even with guests still in it. Vite development now proxies signaling.
- Server validates voice relay messages, rejects relays to non-opted-in peers,
  ignores malformed JSON payloads, and limits message size. Room debugging
  exposure is opt-in.
- Electron microphone permission is restricted to the trusted top-level local
  app; playback pages are denied media capture. Packaged bridge assets included
  and updater owner set to the repository owner.

## Verified

- npm test: signaling and socket lifecycle tests.
- npm run build:client: production build.
- Real Chromium with a synthetic mic on a local loopback connection:
  both directions received audio RTP, remote playback advanced, opt-in worked,
  mute/unmute worked, voice leave/rejoin worked, host socket reconnect retained
  the room and recovered voice, room leave removed the audio.
- Electron/Windows physical audio and actual cross-network TURN routing have
  not been tested. Both clients must update; old signaling is incompatible.

## Remaining audit items

- The server still identifies returning people by display name, allowing
  accidental duplicate-name eviction and an untrusted participant to claim a
  known host name. Replace with opaque resume credentials/authentication.
- Explicit host departure promotes another peer server-side, but the receiver's
  UI does not yet fully support host-role handoff. Temporary disconnect is
  handled by preserving host ownership instead.
- Existing ESLint issues in unrelated UI and playback code remain; don't
  suppress them wholesale.
- Legacy static client files are not the active renderer; voice changes target
  the React renderer served by the current server and Electron.
- A host app shutdown still stops its embedded server and destroys its rooms.
  Full persistence requires a separately hosted backend.
