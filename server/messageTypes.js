module.exports = {
  // Room lifecycle
  CREATE_ROOM:  'CREATE_ROOM',
  ROOM_CREATED: 'ROOM_CREATED',
  JOIN_ROOM:    'JOIN_ROOM',
  ROOM_JOINED:  'ROOM_JOINED',
  LEAVE_ROOM:   'LEAVE_ROOM',
  PEER_JOINED:  'PEER_JOINED',
  PEER_LEFT:    'PEER_LEFT',
  ERROR:        'ERROR',
  ROOM_MODERATE: 'ROOM_MODERATE',
  ROOM_SETTINGS: 'ROOM_SETTINGS',
  ROOM_KICKED: 'ROOM_KICKED',
  PEER_LATENCY: 'PEER_LATENCY',
  PING: 'PING',
  PONG: 'PONG',

  // Phase 2
  VIDEO_STATE:  'VIDEO_STATE',
  STREAM_URL:   'STREAM_URL',

  // Phase 3
  CHAT_MSG:     'CHAT_MSG',
  VOICE_SIGNAL: 'VOICE_SIGNAL',

  // Phase 4
  PERMISSION_GRANT:  'PERMISSION_GRANT',
  PERMISSION_REVOKE: 'PERMISSION_REVOKE',

  // Whimsy Mode — purely cosmetic, ephemeral (never persisted, never
  // affects playback timing/state). Relayed to the room the same way
  // CHAT_MSG is, just with no history kept.
  REACTION_BURST: 'REACTION_BURST',
  CONFETTI:       'CONFETTI',
  // The on/off toggle itself, as a room-wide state — added after testing
  // showed this was purely per-device before (each person's own toggle,
  // never shared), which isn't what "Whimsy Mode" should mean for a
  // shared-viewing feature. Whoever flips it updates it for everyone in
  // the room; a (re)joiner picks up the room's current value via
  // ROOM_JOINED/ROOM_CREATED (see roomManager.js), the same way they pick
  // up streamUrl/chatHistory/lastVideoState.
  WHIMSY_SET: 'WHIMSY_SET',

  // Voice presence — whether a peer has joined voice at all, and whether
  // they're currently muted. Broadcast whenever either changes, and
  // included per-peer in ROOM_JOINED/PEER_JOINED so PeerList.jsx can show
  // a live mic/muted indicator next to each name without needing to infer
  // it from the WebRTC layer directly (which a client has no visibility
  // into for peers it isn't itself connected to, e.g. in a 3+ person room
  // before everyone's mesh has fully formed).
  VOICE_STATE: 'VOICE_STATE',
};
