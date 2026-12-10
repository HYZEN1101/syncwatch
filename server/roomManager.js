// Unambiguous alphabet — excludes 0/O and 1/I/L to avoid codes that are
// hard to read aloud or copy correctly between friends.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const GRACE_PERIOD_MS = 180000; // 3 minutes — was 30s. Bumped after a real
// request for "room code shouldn't reset on host refresh/disconnect" (like
// Zoom/Meet). Important limit this does NOT and CANNOT remove: each host
// runs the server inside their OWN Electron process (electron/main.js's
// startServer() → require('../server/index.js')) — there's no separate
// always-on backend the way Zoom/Meet have. This grace period only covers
// the host's APP STAYING RUNNING through a network interruption (a WiFi
// blip, an ngrok tunnel restart, a laptop sleeping for a few minutes) — if
// the host's app fully closes, even briefly, the room is gone immediately,
// no matter how long this timer is, since nothing else is holding the room
// state in memory. 3 minutes is a deliberate middle ground: long enough to
// survive a real interruption, short enough that a genuinely abandoned
// room doesn't linger holding memory indefinitely.

function generateRoomCode(length = 6) {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

const CHAT_HISTORY_LIMIT = 50; // cap how much chat we replay to a (re)joining peer

class RoomManager {
  constructor() {
    this.rooms = new Map(); // code → { host, peers, emptyTimer, streamUrl, chatHistory }
  }

  create(ws, displayName, whimsyEnabled = false) {
    let code = generateRoomCode();
    while (this.rooms.has(code)) code = generateRoomCode();

    ws.id = require('crypto').randomUUID();
    ws.roomCode = code;
    ws.displayName = displayName;
    ws.role = 'host';
    ws.hasControl = false;
    ws.voiceJoined = false; // voice presence, for PeerList.jsx's indicators
    ws.voiceMuted  = false;

    this.rooms.set(code, {
      host: ws,
      peers: new Set([ws]),
      emptyTimer: null,
      streamUrl: null,       // current embed URL, so a refreshing/late-joining
                              // peer can be brought up to speed automatically
      chatHistory: [],       // recent messages, replayed to (re)joiners
      lastVideoState: null,  // { state, currentTime, timestamp } — Phase 4:
                              // lets a (re)joining peer resume near the
                              // actual playback position instead of from
                              // zero. Additive only; a room that never
                              // received a VIDEO_STATE message simply has
                              // this stay null, which callers already
                              // handle the same way they handle a null
                              // streamUrl.
      whimsyEnabled,          // room-wide, not per-device (see messageTypes.js's
                              // WHIMSY_SET comment) — seeded from whoever
                              // creates the room's own last-used local
                              // preference, then shared from here on.
    });
    return code;
  }

  join(code, ws, displayName) {
    const room = this.rooms.get(code);
    if (!room) return { ok: false, reason: 'Room not found' };

    // Same reconnect-duplicate risk as rejoinAsHost, for a returning
    // watcher (refresh, brief network blip) — an old connection for the
    // same person can still be sitting in room.peers if the server hasn't
    // noticed it died yet (see index.js's heartbeat comment). Evict it
    // before adding the new one. Matched by displayName rather than a
    // persistent id — watchers don't carry anything like the host's
    // previousCode across a reconnect — so this is an imperfect heuristic
    // (two real people sharing a display name in the same room would
    // collide), but it's what's actually available here, and false
    // positives are rare and low-stakes (worst case, a genuinely different
    // same-named peer gets disconnected and has to rejoin). Restricted to
    // role === 'watcher' specifically so this can never accidentally
    // evict the host via a name collision.
    const stale = [...room.peers].find(p => p !== ws && p.role === 'watcher' && p.displayName === displayName);
    let staleEvictedId = null;
    if (stale) {
      staleEvictedId = stale.id;
      room.peers.delete(stale);
      // Cleared before terminate() so this connection's OWN close handler
      // (index.js) sees roomCode already null and skips broadcasting its
      // own redundant PEER_LEFT — we already broadcast one synchronously
      // above the caller (see index.js's staleEvictedId handling), and
      // without this, both fire: harmless (PEER_LEFT is idempotent
      // client-side), but a needless duplicate message.
      stale.roomCode = null;
      try { stale.terminate ? stale.terminate() : stale.close(); } catch {}
    }

    // Checked AFTER dedup above — otherwise a room sitting exactly at
    // capacity only because of its own leftover stale entry for THIS
    // SAME person would wrongly reject their own reconnect as "full".
    if (room.peers.size >= 10) return { ok: false, reason: 'Room full' };

    // Someone is joining — cancel any pending deletion timer
    if (room.emptyTimer) {
      clearTimeout(room.emptyTimer);
      room.emptyTimer = null;
    }

    ws.id = require('crypto').randomUUID();
    ws.roomCode = code;
    ws.displayName = displayName;
    ws.role = 'watcher';
    ws.hasControl = false;
    ws.voiceJoined = false;
    ws.voiceMuted  = false;
    room.peers.add(ws);

    const peers = [...room.peers]
      .filter(p => p !== ws)
      .map(p => ({ id: p.id, displayName: p.displayName, role: p.role, voiceJoined: !!p.voiceJoined, voiceMuted: !!p.voiceMuted }));
    return {
      ok: true,
      peers,
      staleEvictedId,                      // let the caller broadcast PEER_LEFT for this
                                            // BEFORE PEER_JOINED for the new connection —
                                            // see the comment above `stale` for why
                                            // relying solely on the terminated connection's
                                            // own eventual close event left a window where
                                            // other clients briefly saw BOTH the old and new
                                            // entry for the same person at once.
      streamUrl: room.streamUrl,         // let the caller resend STREAM_URL
      chatHistory: room.chatHistory,     // let the caller replay recent chat
      lastVideoState: room.lastVideoState, // let the caller resume near the actual position
      whimsyEnabled: room.whimsyEnabled,   // so a (re)joiner starts synced, not off-by-default
    };
  }

  // Record the room's current stream URL so future (re)joiners can be
  // brought up to speed without the host needing to reload it manually.
  setStreamUrl(code, url) {
    const room = this.rooms.get(code);
    if (room) room.streamUrl = url;
  }

  // Room-wide Whimsy Mode on/off — see messageTypes.js's WHIMSY_SET
  // comment. Whoever toggles it updates this for everyone.
  setWhimsyEnabled(code, enabled) {
    const room = this.rooms.get(code);
    if (room) room.whimsyEnabled = enabled;
  }

  // Record the room's most recent play/pause/seek so a (re)joining peer
  // can resume near the actual position instead of from zero. Called
  // alongside the existing VIDEO_STATE broadcast in server/index.js —
  // purely additive, doesn't change what's broadcast to already-connected
  // peers, just remembers it for whoever joins/rejoins next.
  setVideoState(code, state, currentTime, timestamp) {
    const room = this.rooms.get(code);
    if (room) room.lastVideoState = { state, currentTime, timestamp };
  }

  // Append a chat message to the room's short replay buffer.
  addChatMessage(code, payload) {
    const room = this.rooms.get(code);
    if (!room) return;
    room.chatHistory.push(payload);
    if (room.chatHistory.length > CHAT_HISTORY_LIMIT) {
      room.chatHistory.shift();
    }
  }

  leave(code, ws, preserveHost = false) {
    const room = this.rooms.get(code);
    if (!room) return;
    room.peers.delete(ws);

    if (room.peers.size === 0) {
      // GRACE PERIOD FIX: don't delete the room immediately.
      // A lone host's WebSocket can drop for reasons that have nothing
      // to do with actually leaving — a Chrome DevTools "paused in
      // debugger" state freezes JS execution (so no ping/pong gets
      // answered and the socket times out), a backgrounded tab being
      // throttled, a brief Wi-Fi blip, or the page simply reloading.
      // In every one of those cases the SAME browser tab reconnects
      // moments later expecting its room to still exist.
      //
      // We keep the empty room alive for GRACE_PERIOD_MS. If nobody
      // reconnects in that window, only then do we actually delete it.
      if (room.emptyTimer) clearTimeout(room.emptyTimer); // safety, shouldn't happen
      room.emptyTimer = setTimeout(() => {
        const stillEmpty = this.rooms.get(code);
        if (stillEmpty && stillEmpty.peers.size === 0) {
          this.rooms.delete(code);
        }
      }, GRACE_PERIOD_MS);
      room.emptyTimer.unref?.();
      return;
    }

    // A disconnected host can resume its room; only an explicit leave transfers ownership.
    if (room.host === ws && !preserveHost) {
      room.host = [...room.peers][0];
      room.host.role = 'host';
    }
  }

  // Called when the ORIGINAL host's connection re-establishes
  // (e.g. same browser tab reconnecting after a debugger pause).
  // This lets the reconnecting client rejoin the SAME room+code
  // instead of being told "Room not found" or silently creating a
  // brand new one.
  rejoinAsHost(code, ws, displayName) {
    const room = this.rooms.get(code);
    if (!room) return { ok: false };
    if (room.emptyTimer) { clearTimeout(room.emptyTimer); room.emptyTimer = null; }

    // The OLD host connection (from before this reconnect) may still be
    // sitting in room.peers — the server might not have noticed it died
    // yet (see index.js's heartbeat comment for why a connection can go
    // silently dead without ever firing 'close'). Evict it explicitly
    // here, in the same tick as the reconnect, rather than waiting for
    // the heartbeat's next sweep — this is what actually fixes "two host
    // peers after reconnecting, every chat message doubled, one copy
    // showing an undefined name": without this, room.peers briefly (or,
    // pre-heartbeat, indefinitely) held BOTH connections at once, and the
    // stale one was still "open" enough from the server's point of view
    // to receive a broadcast.
    const staleHost = room.host;
    let staleEvictedId = null;
    if (staleHost && staleHost !== ws) {
      if (room.peers.delete(staleHost)) staleEvictedId = staleHost.id;
      // See join()'s identical comment on this — avoids a redundant
      // second PEER_LEFT broadcast when this connection's own close
      // handler eventually fires too.
      staleHost.roomCode = null;
      try { staleHost.terminate ? staleHost.terminate() : staleHost.close(); } catch {}
    }

    ws.id = require('crypto').randomUUID();
    ws.roomCode = code;
    // This was missing entirely before — every chat message sent right
    // after a host reconnect had `fromName: undefined` baked into its own
    // broadcast payload, which is the other half of the "undefined name"
    // symptom (the CORRECTLY-named copy a sender sees locally comes from
    // its own optimistic self-render, not from this payload at all).
    ws.displayName = displayName;
    ws.role = 'host';
    ws.hasControl = false;
    // A reconnect means a fresh WebRTC/mic state too — the old connection's
    // voice presence doesn't carry over (there's no live mic stream tied
    // to this new `ws` yet). The client re-sends VOICE_STATE if it
    // reacquires voice after reconnecting, same as anyone else joining.
    ws.voiceJoined = false;
    ws.voiceMuted  = false;
    room.host = ws;
    room.peers.add(ws);
    return { ok: true, streamUrl: room.streamUrl, chatHistory: room.chatHistory, lastVideoState: room.lastVideoState, whimsyEnabled: room.whimsyEnabled, staleEvictedId };
  }

  get(code) {
    return this.rooms.get(code);
  }
}

module.exports = { RoomManager };
