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

function peerInfo(p) {
  return { id: p.id, displayName: p.displayName, role: p.role, voiceJoined: !!p.voiceJoined,
    voiceMuted: !!p.voiceMuted, hostMuted: !!p.member.hostMuted, latencyMs: p.latencyMs };
}
function roomPeers(code, ws) { return [...rooms.get(code).peers].filter(p => p !== ws).map(peerInfo); }
function snapshot(ws, type) {
  const room = rooms.get(ws.roomCode);
  return { type, code: ws.roomCode, peerId: ws.id, role: ws.role, resumeToken: ws.member.token, returnToken:ws.member.returnToken,
    peers: roomPeers(ws.roomCode, ws), iceServers, chatEnabled: room.chatEnabled, voiceEnabled: room.voiceEnabled,
    hostMuted: ws.member.hostMuted, streamUrl: room.streamUrl,
    admissions:ws.role==='host'?[...room.admissions.values()].map(p=>({id:p.id,name:p.member.name})):[],
    chatHistory: room.chatHistory.map(m=>chatFor(m,ws)),
    lastVideoState: room.lastVideoState, whimsyEnabled: room.whimsyEnabled };
}
function roomState(code) {
  const room = rooms.get(code);
  if (!room) return;
  for (const peer of room.peers) send(peer, { type: MSG.ROOM_SETTINGS, role: peer.role,
    chatEnabled: room.chatEnabled, voiceEnabled: room.voiceEnabled, hostMuted: peer.member.hostMuted,
    peers: roomPeers(code, peer) });
  notifyAdmissions(room);
}
function leaveRoom(ws, preserveHost = false, kicked = false) {
  const code = ws.roomCode;
  if (!code) return;
  broadcast(code, { type: MSG.PEER_LEFT, peerId: ws.id, displayName: ws.displayName }, ws);
  rooms.leave(code, ws, preserveHost, kicked);
  ws.roomCode = null;
  roomState(code);
}

// Reactions are stored by stable member ID; credentials and internal IDs
// never leave the server. Each recipient receives its own selected state.
const MESSAGE_EMOJIS = new Set(['❤️','🔥','✨','😂','😮','👏','👍','😢']);
function reactionSummary(message,ws) {
  return Object.entries(message.reactions || {}).map(([emoji,ids])=>({emoji,count:ids.length,self:ids.includes(ws.member.id)}));
}
function chatFor(message,ws) {
  const {memberId,reactions,...publicMessage}=message;
  return {...publicMessage,self:memberId===ws.member.id,reactions:reactionSummary(message,ws)};
}
function notifyAdmissions(room) {
  if(room.host)send(room.host,{type:'ROOM_ADMISSIONS',requests:[...room.admissions.values()].map(p=>({id:p.id,name:p.member.name}))});
}
function clearAdmission(ws, reason) {
  const pending=ws.pendingAdmission;
  if(!pending)return;
  clearTimeout(pending.timer);pending.room.admissions.delete(pending.id);ws.pendingAdmission=null;
  notifyAdmissions(pending.room);
  if(reason)send(ws,{type:'ERROR',reason});
}
function joinAccepted(ws, code, result) {
  send(ws, snapshot(ws, ws.role === 'host' ? MSG.ROOM_CREATED : MSG.ROOM_JOINED));
  if (result.staleEvictedId) broadcast(code, { type: MSG.PEER_LEFT, peerId: result.staleEvictedId, displayName: ws.displayName }, ws);
  broadcast(code, {type:MSG.PEER_JOINED,...peerInfo(ws),peerId:ws.id},ws);
  roomState(code);
}
function awaitAdmission(ws, code, member) {
  const room=rooms.get(code);
  if(!room.host || room.admissions.size>=10 || [...room.admissions.values()].some(p=>p.member===member))
    return send(ws,{type:'ERROR',reason:'Host unavailable or rejoin request already pending.'});
  const pending={id:require('crypto').randomUUID(),room,code,member,ws};
  pending.timer=setTimeout(()=>{member.denyUntil=Date.now()+30000;clearAdmission(ws,'Host approval timed out.');},45000);pending.timer.unref?.();
  room.admissions.set(pending.id,pending);ws.pendingAdmission=pending;
  send(ws,{type:'ROOM_ADMISSION_PENDING'});notifyAdmissions(room);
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
  ws.on('pong', () => {
    ws.isAlive = true;
    if (ws.pingAt) {
      ws.latencyMs = Date.now() - ws.pingAt;
      if (ws.roomCode) broadcast(ws.roomCode, { type: MSG.PEER_LATENCY, peerId: ws.id, latencyMs: ws.latencyMs });
    }
  });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg && typeof msg === 'object' && !Array.isArray(msg)) handle(ws, msg);
  });

  ws.on('close', () => {
    clearAdmission(ws);
    leaveRoom(ws, true);
  });
});

// Native WebSocket ping/pong measures each participant's round trip to
// the room server and removes silently disconnected peers.
const HEARTBEAT_MS = 5000;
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
    ws.pingAt = Date.now();
    ws.ping();
  });
}, HEARTBEAT_MS);
heartbeatInterval.unref();
wss.on('close', () => clearInterval(heartbeatInterval));

function handle(ws, msg) {
  switch (msg.type) {

    case MSG.CREATE_ROOM:
    case MSG.JOIN_ROOM: {
      if(ws.pendingAdmission)return;
      if (typeof msg.displayName !== 'string' || !msg.displayName.trim()) return send(ws, { type: MSG.ERROR, reason: 'Name required.' });
      const code = String(msg.code || msg.previousCode || '').trim().toUpperCase().slice(0, 6);
      if (ws.roomCode) {
        if (ws.roomCode === code && (!msg.resumeToken || msg.resumeToken === ws.member.token)) {
          send(ws, snapshot(ws, ws.role === 'host' ? MSG.ROOM_CREATED : MSG.ROOM_JOINED));
          return;
        }
        leaveRoom(ws);
      }
      if (msg.type === MSG.CREATE_ROOM && !code) {
        rooms.create(ws, msg.displayName, !!msg.whimsyEnabled);
        send(ws, snapshot(ws, MSG.ROOM_CREATED));
        return;
      }
      const result = rooms.join(code, ws, msg.displayName, msg.resumeToken, msg.returnToken);
      if(result.admission){awaitAdmission(ws,code,result.member);return;}
      if (!result.ok) return send(ws, { type: MSG.ERROR, reason: result.reason });
      joinAccepted(ws,code,result);
      break;
    }
    case MSG.PING:
      send(ws, { type: MSG.PONG, nonce: msg.nonce });
      break;
    case MSG.ROOM_MODERATE: {
      const room = rooms.get(ws.roomCode);
      if (!room || room.host !== ws || !room.peers.has(ws)) return;
      const target = [...room.peers].find(p => p.id === msg.targetId && p !== ws);
      if (msg.action === 'chat' && typeof msg.enabled === 'boolean') room.chatEnabled = msg.enabled;
      else if (msg.action === 'voice' && typeof msg.enabled === 'boolean') {
        room.voiceEnabled = msg.enabled;
        if (!msg.enabled) for (const p of room.peers) { p.voiceJoined = false; p.voiceMuted = false; }
      } else if (msg.action === 'transfer' && target) rooms.transfer(room, target);
      else if (msg.action === 'mute' && target && typeof msg.enabled === 'boolean') {
        target.member.hostMuted = msg.enabled;
        if (msg.enabled) target.voiceMuted = true;
      } else if (msg.action === 'kick' && target) {
        send(target, { type: MSG.ROOM_KICKED, reason: 'You were removed by the host.' });
        leaveRoom(target,false,true);
        return;
      } else return;
      roomState(ws.roomCode);
      break;
    }

    case 'ROOM_ADMISSION_DECIDE': {
      const room=rooms.get(ws.roomCode);if(!room||room.host!==ws)return;
      const pending=room.admissions.get(msg.requestId);if(!pending)return;
      clearAdmission(pending.ws);
      if(msg.allow!==true){pending.member.denyUntil=Date.now()+30000;send(pending.ws,{type:'ERROR',reason:'Host declined your rejoin request.'});return;}
      const result=rooms.join(pending.code,pending.ws,pending.member.name,null,pending.member.returnToken,true);
      if(!result.ok){send(pending.ws,{type:'ERROR',reason:result.reason});return;}
      joinAccepted(pending.ws,pending.code,result);return;
    }
    case MSG.LEAVE_ROOM: {
      clearAdmission(ws);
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
      if (!room?.voiceEnabled || !room.peers.has(ws) || !signal || !['offer', 'answer', 'ice'].includes(signal.type)) return;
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
      if (!rooms.get(ws.roomCode)?.chatEnabled) return;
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
        id: require('crypto').randomUUID(),
        ts:       Date.now(),
        ...(replyTo ? { replyTo } : {}),
      };
      rooms.addChatMessage(ws.roomCode, { ...payload, memberId: ws.member.id }); // remember it for future (re)joiners
      broadcast(ws.roomCode, payload, ws);
      send(ws, { ...payload, self: true });
      break;
    }

    case 'CHAT_REACTION': {
      const room=rooms.get(ws.roomCode);
      if(!room?.chatEnabled || !room.peers.has(ws) || !MESSAGE_EMOJIS.has(msg.emoji))return;
      const message=room.chatHistory.find(m=>m.id===msg.messageId);
      if(!message)return;
      const reactions=message.reactions ||= {};
      const ids=reactions[msg.emoji] ||= [];
      const index=ids.indexOf(ws.member.id);
      if(index===-1){if(ids.length>=100)return;ids.push(ws.member.id);}else ids.splice(index,1);
      if(!ids.length)delete reactions[msg.emoji];
      for(const peer of room.peers)send(peer,{type:'CHAT_REACTION',messageId:message.id,reactions:reactionSummary(message,peer)});
      break;
    }
    case MSG.REACTION_BURST: {
      if (!rooms.get(ws.roomCode)?.chatEnabled) return;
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
      ws.voiceJoined = !!msg.voiceJoined && !!rooms.get(ws.roomCode)?.voiceEnabled;
      ws.voiceMuted  = ws.voiceJoined && (!!msg.voiceMuted || ws.member.hostMuted);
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
  if (token && !process.versions.electron) {
    try {
      const ngrok    = require('@ngrok/ngrok');
      const listener = await ngrok.forward({ addr: PORT, authtoken: token });
      const pub      = listener.url();
      const wsUrl    = pub.replace('https://', 'wss://').replace('http://', 'ws://');
      publicConfig   = { publicUrl: pub, wsUrl };
      console.log(`🌐  ngrok tunnel → ${pub}\n`);
    } catch (err) {
      console.warn('⚠️   ngrok failed. Check the token and network.');
    }
  }
}

if (require.main === module || process.versions.electron) {
  start().catch(err => { console.error('Server error:', err); process.exit(1); });
}

module.exports = { broadcast, send, server, rooms, wss };
