import { useState, useEffect, useCallback } from 'react';

// initialPeers: seeds this hook's very first render, captured by Lobby.jsx
// at the moment ROOM_JOINED/ROOM_CREATED genuinely fired (see Room.jsx's
// own comment on this for the full mount-order-race explanation — by the
// time this hook's own ROOM_JOINED listener below is registered, that
// one-time event has already fired and been consumed elsewhere). Only
// used as the useState initializer — every update AFTER mount comes
// exclusively from this hook's own listeners below, including on a
// reconnect, since ROOM_JOINED fires again there too.
export function usePeers(ws, code, myId, initialPeers = []) {
  const [peers,      setPeers]      = useState(() => ws.roomSnapshot ? [...ws.roomSnapshot.peers.values()] : initialPeers);  // { id, displayName, role, hasControl, voiceJoined, voiceMuted }
  const [controller, setController] = useState(null); // peerId of current controller

  useEffect(() => {
    // Authoritative snapshot — always replace wholesale, never merge. This
    // fires on every join AND every reconnect (both watcher and host), so
    // it's what keeps this list accurate after a network blip without
    // needing anything more clever.
    const joined = (msg) => {
      setPeers((msg.peers || []).map(p => ({ ...p, hasControl: false, voiceJoined: !!p.voiceJoined, voiceMuted: !!p.voiceMuted })));
      setController(null);
    };
    const offJoined = ws.on('ROOM_JOINED', joined);
    const offCreated = ws.on('ROOM_CREATED', joined);
    const offSettings = ws.on('ROOM_SETTINGS', joined);
    const offLatency = ws.on('PEER_LATENCY', msg => setPeers(prev => prev.map(p => p.id === msg.peerId ? {...p, latencyMs: msg.latencyMs} : p)));
    const offPeerJoined = ws.on('PEER_JOINED', (msg) => {
      setPeers(prev => {
        // Guards against ever showing two rows for the same person. This
        // matters even with the server now broadcasting PEER_LEFT (for
        // any stale connection) synchronously BEFORE PEER_JOINED on a
        // reconnect (see roomManager.js's staleEvictedId) — this is a
        // second, independent layer of protection on the client side,
        // not a fix for a specific known gap.
        if (prev.some(p => p.id === msg.peerId)) return prev;
        return [...prev, {
          id: msg.peerId, displayName: msg.displayName,
          // Defaults to 'watcher' since that's the only role that used to
          // ever appear here — but a reconnecting HOST now also
          // broadcasts through this same PEER_JOINED path (see
          // server/index.js's CREATE_ROOM handler), carrying its own
          // explicit role, so this can't just be hardcoded anymore.
          role: msg.role || 'watcher',
          hasControl: false,
          voiceJoined: !!msg.voiceJoined, voiceMuted: !!msg.voiceMuted, hostMuted: !!msg.hostMuted, latencyMs: msg.latencyMs,
        }];
      });
    });
    const offPeerLeft = ws.on('PEER_LEFT', (msg) => {
      setPeers(prev => prev.filter(p => p.id !== msg.peerId));
      setController(c => c === msg.peerId ? null : c);
    });
    const offGrant = ws.on('PERMISSION_GRANT', (msg) => {
      setPeers(prev => prev.map(p => ({ ...p, hasControl: p.id === msg.peerId })));
      setController(msg.peerId);
    });
    const offRevoke = ws.on('PERMISSION_REVOKE', (msg) => {
      setPeers(prev => prev.map(p => p.id === msg.peerId ? { ...p, hasControl: false } : p));
      setController(c => c === msg.peerId ? null : c);
    });
    // Voice presence — see messageTypes.js's VOICE_STATE comment.
    const offVoiceState = ws.on('VOICE_STATE', (msg) => {
      setPeers(prev => prev.map(p => p.id === msg.peerId ? { ...p, voiceJoined: !!msg.voiceJoined, voiceMuted: !!msg.voiceMuted } : p));
    });

    return () => { offJoined(); offCreated(); offSettings(); offLatency(); offPeerJoined(); offPeerLeft(); offGrant(); offRevoke(); offVoiceState(); };
  }, [ws]);

  const grantControl = useCallback((targetId) => {
    ws.send({ type: 'PERMISSION_GRANT', targetId, code });
  }, [ws, code]);

  const revokeControl = useCallback((targetId) => {
    ws.send({ type: 'PERMISSION_REVOKE', targetId, code });
  }, [ws, code]);

  return { peers, controller, grantControl, revokeControl };
}
