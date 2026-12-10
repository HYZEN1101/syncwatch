const express    = require('express');
const { WebSocketServer } = require('ws');
const http       = require('http');
const path       = require('path');
const { RoomManager } = require('./roomManager');
const MSG        = require('./messageTypes');

const app  = express();
app.use(express.static(path.join(__dirname, '../client-react/dist')));
app.use('/install-bridge.html',      (_req, res) => res.sendFile(path.join(__dirname, '../client/install-bridge.html')));
app.use('/syncwatch-bridge.user.js', (_req, res) => res.sendFile(path.join(__dirname, '../client/syncwatch-bridge.user.js')));

let publicConfig = { publicUrl: null, wsUrl: null };
app.get('/_syncwatch/config', (_req, res) => res.json(publicConfig));

// Debug endpoint — visit http://localhost:3000/_syncwatch/rooms in a browser
// to see exactly what the server thinks exists right now. If you open this
// from BOTH machines/windows and they show DIFFERENT room lists for what
// you believe is the same room, you have two separate server processes —
// not a code bug.
app.get('/_syncwatch/rooms', (_req, res) => {
  if (process.env.SYNCWATCH_DEBUG_ROOMS !== '1') return res.sendStatus(404);
  const snapshot = [...rooms.rooms.entries()].map(([code, room]) => ({
    code,
    peerCount: room.peers.size,
    peers: [...room.peers].map(p => ({ id: p.id, name: p.displayName, role: p.role })),
  }));
  res.json({ pid: process.pid, port: process.env.PORT || 3000, activeRooms: snapshot });
});

const server = http.createServer(app);
const wss    = new WebSocketServer({ server, maxPayload: 128 * 1024 });
const rooms  = new RoomManager();

// STUN discovers direct routes; TURN is optional for networks that cannot
// establish a direct connection. These credentials are sent to room members.
const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
if (process.env.TURN_URLS && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
  iceServers.push({
    urls: process.env.TURN_URLS.split(',').map(url => url.trim()).filter(url => /^turns?:/.test(url)),
    username: process.env.TURN_USERNAME,
    credential: process.env.TURN_CREDENTIAL,
  });
  if (!iceServers.at(-1).urls.length) iceServers.pop();
}

function roomPeers(code, ws) {
  return [...rooms.get(code).peers].filter(p => p !== ws).map(p => ({
    id: p.id, displayName: p.displayName, role: p.role,
    voiceJoined: !!p.voiceJoined, voiceMuted: !!p.voiceMuted,
  }));
}

function leaveRoom(ws, preserveHost = false) {
  const code = ws.roomCode;
  if (!code) return;
  broadcast(code, { type: MSG.PEER_LEFT, peerId: ws.id, displayName: ws.displayName }, ws);
  rooms.leave(code, ws, preserveHost);
  ws.roomCode = null;
}

function send(ws, obj) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
}

function broadcast(code, obj, except = null) {
  const room = rooms.get(code);
  if (!room) return;
  for (const peer of room.peers) {
    if (peer !== except) send(peer, obj);
  }
}

wss.on('connection', (ws) => {
  ws.roomCode = null;
  ws.isAlive  = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg && typeof msg === 'object' && !Array.isArray(msg)) handle(ws, msg);
  });

  ws.on('close', () => {
    leaveRoom(ws, true);
  });
});

// Heartbeat — periodically pings every open connection and terminates any
// that didn't pong since the last sweep. This exists because a connection
// can die silently (a network blip, an ngrok tunnel restarting, a laptop
// sleeping) without the server ever getting a proper 'close' event for
// it — TCP doesn't always surface a broken connection promptly, or at
// all, without something actively probing it. Without this, a dead
// connection can sit in a room's `peers` Set indefinitely, looking
// perfectly "open" (readyState never flips) to anything that later tries
// to broadcast to it.
//
// This is the general-purpose backstop for that whole class of problem —
// roomManager.js's rejoinAsHost/join also now explicitly evict a stale
// same-identity connection the moment a reconnect arrives (a same-tick
// fix, not waiting up to HEARTBEAT_MS for this sweep), which is what
// actually resolved the reported "duplicate host peer, every message
// doubled, one copy shows an undefined name" bug. This heartbeat instead
// covers everything that fix doesn't: a peer who reconnects as a NEW room
// entirely, a tab that's just closed with no clean disconnect, etc. —
// so `room.peers` (and the empty-room grace-period timer in
// roomManager.js's leave()) stay accurate even without a matching
// reconnect ever happening.
const HEARTBEAT_MS = 30000;
const heartbeatInterval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) {
      // terminate() forces the socket closed immediately (unlike
      // close(), which waits for a graceful handshake a truly-dead
      // connection will never complete) — this fires the 'close' handler
      // above synchronously enough to run rooms.leave() for it right away.
      return ws.terminate();
    }
    ws.isAlive = false;
    ws.ping();
  });
}, HEARTBEAT_MS);
heartbeatInterval.unref();
wss.on('close', () => clearInterval(heartbeatInterval));

function handle(ws, msg) {
  switch (msg.type) {

    case MSG.CREATE_ROOM: {
      if (typeof msg.displayName !== 'string' || !msg.displayName.trim()) return send(ws, { type: MSG.ERROR, reason: 'Name required.' });
      if (ws.roomCode && ws.roomCode === msg.previousCode && ws.role === 'host') {
        const room = rooms.get(ws.roomCode);
        send(ws, { type: MSG.ROOM_CREATED, code: ws.roomCode, peerId: ws.id, role: 'host', peers: roomPeers(ws.roomCode, ws), iceServers,
          streamUrl: room.streamUrl, chatHistory: room.chatHistory, lastVideoState: room.lastVideoState, whimsyEnabled: room.whimsyEnabled });
        return;
      }
      if (ws.roomCode) leaveRoom(ws);
      // RECONNECT/REFRESH PATH: if this client previously hosted a room
      // and that room still exists (within its grace period — e.g. the
      // tab got paused in DevTools, or the page was simply refreshed),
      // put them back into the SAME room instead of creating a brand
      // new one with a different code. The client tells us which code
      // to try via msg.previousCode.
      if (msg.previousCode) {
        const existing = rooms.get(msg.previousCode);
        if (existing && existing.host.displayName === msg.displayName) {
          const result = rooms.rejoinAsHost(msg.previousCode, ws, msg.displayName);
          if (result.ok) {
            send(ws, {
              type: MSG.ROOM_CREATED, code: msg.previousCode, peerId: ws.id, role: 'host', rejoined: true, peers: roomPeers(msg.previousCode, ws), iceServers,
              streamUrl: result.streamUrl, chatHistory: result.chatHistory, lastVideoState: result.lastVideoState,
              whimsyEnabled: result.whimsyEnabled,
            });
            // Tell existing watchers the host's identity changed —
            // previously nothing broadcast this at all, so a watcher's
            // own peer list kept showing the OLD (now-dead) host entry
            // indefinitely, with no new one ever appearing to replace it.
            // PEER_LEFT for the old id first, THEN PEER_JOINED for the
            // new one — both synchronous, in this exact order, so no
            // other client can ever see both at once even briefly.
            if (result.staleEvictedId) {
              broadcast(msg.previousCode, { type: MSG.PEER_LEFT, peerId: result.staleEvictedId, displayName: msg.displayName });
            }
            broadcast(msg.previousCode, { type: MSG.PEER_JOINED, peerId: ws.id, displayName: msg.displayName, role: 'host', voiceJoined: false, voiceMuted: false }, ws);
            return;
          }
        }
      }

      // whimsyEnabled seeds the room's starting state from whoever creates
      // it — see roomManager.js's create() and messageTypes.js's
      // WHIMSY_SET comment. Defaults to false (via roomManager's own
      // default param) if the client didn't send one at all.
      const code = rooms.create(ws, msg.displayName, !!msg.whimsyEnabled);
      send(ws, { type: MSG.ROOM_CREATED, code, peerId: ws.id, role: 'host', peers: [], iceServers, whimsyEnabled: !!msg.whimsyEnabled });
      break;
    }

    case MSG.JOIN_ROOM: {
      if (typeof msg.displayName !== 'string' || !msg.displayName.trim()) return send(ws, { type: MSG.ERROR, reason: 'Name required.' });
      const code = String(msg.code || '').trim().toUpperCase().slice(0, 6);
      if (!code) { send(ws, { type: MSG.ERROR, reason: 'Invalid room code.' }); return; }
      if (ws.roomCode) leaveRoom(ws);
      const result = rooms.join(code, ws, msg.displayName);
      if (!result.ok) { send(ws, { type: MSG.ERROR, reason: result.reason }); return; }
      send(ws, {
        type: MSG.ROOM_JOINED, code, peerId: ws.id, role: 'watcher', peers: result.peers, iceServers,
        // Bring a (re)joining peer up to speed automatically — this is
        // what makes a watcher's page refresh actually recoverable: they
        // get the current movie URL, recent chat, and last known playback
        // position/state without the host needing to do anything.
        streamUrl: result.streamUrl, chatHistory: result.chatHistory, lastVideoState: result.lastVideoState,
        whimsyEnabled: result.whimsyEnabled,
      });
      // Same ordering guarantee as the host-rejoin path above — evict the
      // stale entry (if any) BEFORE announcing the new one, so no other
      // client can ever observe both at once, even for a brief window
      // while waiting on the stale connection's own eventual close event.
      if (result.staleEvictedId) {
        broadcast(code, { type: MSG.PEER_LEFT, peerId: result.staleEvictedId, displayName: msg.displayName });
      }
      broadcast(code, { type: MSG.PEER_JOINED, peerId: ws.id, displayName: msg.displayName, voiceJoined: false, voiceMuted: false }, ws);
      break;
    }

    case MSG.LEAVE_ROOM: {
      leaveRoom(ws);
      break;
    }

    case MSG.VIDEO_STATE: {
      if (!ws.roomCode) return;
      if (!['play','pause','seek'].includes(msg.state)) return;
      const timestamp = Date.now();
      const currentTime = Number(msg.currentTime) || 0;
      // Purely additive — doesn't change what's broadcast to already-
      // connected peers below, just remembers it for whoever (re)joins next.
      rooms.setVideoState(ws.roomCode, msg.state, currentTime, timestamp);
      broadcast(ws.roomCode, {
        type:        MSG.VIDEO_STATE,
        state:       msg.state,
        currentTime,
        timestamp,
      }, ws);
      break;
    }

    case MSG.STREAM_URL: {
      if (!ws.roomCode || ws.role !== 'host') return;
      const url = String(msg.url || '').trim();
      if (!url.startsWith('http')) { send(ws, { type: MSG.ERROR, reason: 'Invalid stream URL.' }); return; }
      rooms.setStreamUrl(ws.roomCode, url); // remember it for future (re)joiners
      broadcast(ws.roomCode, { type: MSG.STREAM_URL, url }, ws);
      break;
    }

    case MSG.VOICE_SIGNAL: {
      if (!ws.roomCode || !ws.voiceJoined) return;
      const room = rooms.get(ws.roomCode);
      const signal = msg.signal;
      if (!room?.peers.has(ws) || !signal || !['offer', 'answer', 'ice'].includes(signal.type)) return;
      if (signal.type === 'ice' ? !signal.candidate || typeof signal.candidate.candidate !== 'string' :
          signal.sdp?.type !== signal.type || typeof signal.sdp.sdp !== 'string') return;
      const target = [...room.peers].find(p => p.id === msg.targetId && p !== ws && p.voiceJoined);
      if (target) send(target, {
        type:     MSG.VOICE_SIGNAL,
        signal:   msg.signal,
        fromId:   ws.id,
        fromName: ws.displayName,
      });
      break;
    }

    case MSG.CHAT_MSG: {
      if (!ws.roomCode) return;
      const text = String(msg.text || '').trim();
      if (!text) return;
      // Reply reference, if the client attached one (see ChatPanel.jsx's
      // reply feature) — re-built from scratch here rather than trusted
      // as-is, same as `text` above, since it's still user-influenced
      // data crossing the wire. Only the two fields actually rendered are
      // kept; anything else the client sent is dropped.
      let replyTo = null;
      if (msg.replyTo && typeof msg.replyTo === 'object') {
        const rFromName = String(msg.replyTo.fromName || '').slice(0, 60);
        const rText     = String(msg.replyTo.text || '').slice(0, 140);
        if (rText) replyTo = { fromName: rFromName, text: rText };
      }
      const payload = {
        type:     MSG.CHAT_MSG,
        text:     text.slice(0, 500),
        fromName: ws.displayName,
        fromId:   ws.id,
        ts:       Date.now(),
        ...(replyTo ? { replyTo } : {}),
      };
      rooms.addChatMessage(ws.roomCode, payload); // remember it for future (re)joiners
      broadcast(ws.roomCode, payload, ws);
      send(ws, { ...payload, self: true });
      break;
    }

    case MSG.REACTION_BURST: {
      if (!ws.roomCode) return;
      const emoji = String(msg.emoji || '').slice(0, 8); // small cap, just a sanity bound
      if (!emoji) return;
      // No persistence (unlike chat) — a reaction burst that arrived while
      // you were mid-refresh just isn't something worth replaying later.
      broadcast(ws.roomCode, { type: MSG.REACTION_BURST, emoji, fromName: ws.displayName }, ws);
      break;
    }

    case MSG.CONFETTI: {
      if (!ws.roomCode) return;
      broadcast(ws.roomCode, { type: MSG.CONFETTI, fromName: ws.displayName }, ws);
      break;
    }

    case MSG.WHIMSY_SET: {
      if (!ws.roomCode) return;
      const enabled = !!msg.enabled;
      rooms.setWhimsyEnabled(ws.roomCode, enabled);
      // Unlike REACTION_BURST/CONFETTI above (which exclude the sender —
      // their own trigger already fires a local effect immediately, see
      // useWhimsy.js's spawnBurst), this one does NOT exclude the sender.
      // There's no separate "local echo" for a toggle the way there is
      // for a burst; broadcasting to everyone including whoever flipped
      // it is what makes the client's own state simple — one incoming
      // WHIMSY_SET handler is the single source of truth for `enabled`,
      // whether it's confirming your own click or reflecting someone
      // else's, rather than needing an optimistic-local-set-that-might-
      // disagree-with-the-echo scheme.
      broadcast(ws.roomCode, { type: MSG.WHIMSY_SET, enabled });
      break;
    }

    case MSG.VOICE_STATE: {
      if (!ws.roomCode) return;
      ws.voiceJoined = !!msg.voiceJoined;
      ws.voiceMuted  = ws.voiceJoined && !!msg.voiceMuted;
      // Excludes the sender — unlike WHIMSY_SET, there IS a simple local
      // echo here: the sender already knows their own state instantly
      // from their own click (see useVoice.js), no round-trip needed to
      // update their own indicator.
      broadcast(ws.roomCode, { type: MSG.VOICE_STATE, peerId: ws.id, voiceJoined: ws.voiceJoined, voiceMuted: ws.voiceMuted }, ws);
      break;
    }

    case MSG.PERMISSION_GRANT: {
      if (!ws.roomCode || ws.role !== 'host') return;
      const room = rooms.get(ws.roomCode);
      if (!room) return;
      for (const peer of room.peers) {
        if (peer.hasControl && peer.id !== msg.targetId) {
          peer.hasControl = false;
          broadcast(ws.roomCode, { type: MSG.PERMISSION_REVOKE, peerId: peer.id }, null);
        }
      }
      const target = [...room.peers].find(p => p.id === msg.targetId);
      if (!target || target.role === 'host') return;
      target.hasControl = true;
      broadcast(ws.roomCode, { type: MSG.PERMISSION_GRANT, peerId: target.id, displayName: target.displayName }, null);
      break;
    }

    case MSG.PERMISSION_REVOKE: {
      if (!ws.roomCode || ws.role !== 'host') return;
      const room = rooms.get(ws.roomCode);
      if (!room) return;
      const target = [...room.peers].find(p => p.id === msg.targetId);
      if (target) target.hasControl = false;
      broadcast(ws.roomCode, { type: MSG.PERMISSION_REVOKE, peerId: msg.targetId }, null);
      break;
    }
  }
}

app.get('*', (_req, res) =>
  res.sendFile(path.join(__dirname, '../client-react/dist/index.html'))
);

async function start() {
  const PORT = process.env.PORT || 3000;
  await new Promise((resolve, reject) => {
    server.listen(PORT, '0.0.0.0', resolve);
    server.once('error', err => {
      if (err.code === 'EADDRINUSE') {
        console.error(`\n❌  Port ${PORT} is already in use by another process.`);
        console.error(`    This usually means a PREVIOUS "npm start" is still running`);
        console.error(`    in another terminal window (closing the window doesn't`);
        console.error(`    always kill it). Find and stop it before starting again:`);
        console.error(`    Windows:  netstat -ano | findstr :${PORT}   (then taskkill /PID <pid> /F)`);
        console.error(`    Mac/Linux: lsof -i :${PORT}                  (then kill -9 <pid>)\n`);
        reject(err);
      } else {
        reject(err);
      }
    });
  });
  console.log(`\n✅  SyncWatch server → http://localhost:${PORT}  (pid ${process.pid})`);
  console.log(`💡  Empty rooms are kept alive for 3 minutes before deletion, so a`);
  console.log(`    brief disconnect (DevTools pause, tab switch, network blip)`);
  console.log(`    won't destroy your room.`);
  console.log(`    If two browser windows can't see each other despite the same`);
  console.log(`    room code, check you only have ONE of these server processes`);
  console.log(`    running — the pid above should be the only "node" process`);
  console.log(`    bound to port ${PORT}.\n`);

  const token = process.env.NGROK_AUTHTOKEN;
  if (token) {
    try {
      const ngrok    = require('@ngrok/ngrok');
      const listener = await ngrok.forward({ addr: PORT, authtoken: token });
      const pub      = listener.url();
      const wsUrl    = pub.replace('https://', 'wss://').replace('http://', 'ws://');
      publicConfig   = { publicUrl: pub, wsUrl };
      console.log(`🌐  ngrok tunnel → ${pub}\n`);
    } catch (err) {
      console.warn('⚠️   ngrok failed:', err.message);
    }
  }
}

if (require.main === module || process.versions.electron) {
  start().catch(err => { console.error('Server error:', err); process.exit(1); });
}

module.exports = { broadcast, send, server, rooms, wss };
