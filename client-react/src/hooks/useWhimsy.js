import { useState, useEffect, useCallback, useRef } from 'react';
import { isWhimsyEnabled, persistWhimsyEnabled } from '../whimsy';

// Whimsy Mode, Phase 1: the toggle itself, floating reactions, and confetti
// (on peer join + a host "celebrate" trigger). Deliberately does NOT touch
// playback sync in any way — every event here is purely cosmetic and never
// affects VIDEO_STATE or timing, per the spec's own top-line principle.
//
// The on/off toggle is a ROOM-WIDE state (see messageTypes.js's WHIMSY_SET
// comment) — it used to be purely per-device (each person's own local
// toggle, never shared), which real testing showed reads as a bug for a
// shared-viewing feature: one person turning it on didn't turn it on for
// anyone else, so reactions/confetti they triggered just silently never
// appeared for peers who hadn't separately flipped their own switch.
// Toggling it now round-trips through the server (WHIMSY_SET) and applies
// to everyone in the room; a (re)joiner picks up the room's current value
// from ROOM_JOINED/ROOM_CREATED. isWhimsyEnabled()/persistWhimsyEnabled()
// (localStorage) are now used only as: (a) this device's best-guess
// starting value before any server round trip has happened yet, and (b)
// the seed value sent when actually CREATING a brand new room (see
// Lobby.jsx's handleCreate) — once connected, the server is the single
// source of truth.
//
// Minimum time between confetti bursts actually starting, regardless of
// source (host button spam, a flood of PEER_JOINED, or a rapid run of
// incoming CONFETTI broadcasts from other peers). ConfettiLayer appends
// each triggered batch on top of whatever's still falling rather than
// replacing it (see that file's own comment for why — it's needed for
// correct restart behavior), so without a floor here, N triggers within
// a few seconds means N full 180-piece batches animating concurrently —
// this was the confirmed source of the reported spam-lag. 350ms caps
// bursts at roughly 3/sec, which still reads as "rapid celebrating"
// rather than a rate limit, while keeping concurrent batches low.
const CONFETTI_COOLDOWN_MS = 350;

export function useWhimsy(ws, code) {
  const [enabled, setEnabled] = useState(() => ws.roomSnapshot?.whimsyEnabled ?? isWhimsyEnabled());
  const [bursts, setBursts] = useState([]); // [{ id, emoji, x }]
  const [confettiKey, setConfettiKey] = useState(0); // bump to trigger a new confetti run
  const lastConfettiAtRef = useRef(0);
  const burstTimers = useRef(new Set());
  const lastBurstAt = useRef(0);
  useEffect(() => () => { burstTimers.current.forEach(clearTimeout); burstTimers.current.clear(); }, []);

  // Shared by every trigger path below so the cooldown is global, not
  // per-source — a host click right after a peer's own celebrate still
  // respects the same floor.
  function bumpConfetti() {
    const now = Date.now();
    if (now - lastConfettiAtRef.current < CONFETTI_COOLDOWN_MS) return false;
    lastConfettiAtRef.current = now;
    setConfettiKey(k => k + 1);
    return true;
  }

  // Sends the request; doesn't set local state directly. The WHIMSY_SET
  // subscription below is what actually applies the change, whether it's
  // confirming your own click (server echoes it back to everyone,
  // sender included) or reflecting someone else's toggle — a single
  // code path for both, rather than an optimistic local set that could
  // end up disagreeing with the echo.
  function toggle() {
    ws.send({ type: 'WHIMSY_SET', enabled: !enabled, code });
  }

  const spawnBurst = useCallback((emoji) => {
    if (Date.now() - lastBurstAt.current < 100) return;
    lastBurstAt.current = Date.now();
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    // Random horizontal start position (as a % of the reaction layer's own
    // width) so a flurry of the same emoji doesn't stack in one column.
    const x = 8 + Math.random() * 78;
    setBursts(prev => [...prev, { id, emoji, x }].slice(-20));
    // Matches FloatingReactions' own rise/fade animation duration — cleans
    // up state for a burst once it's no longer visible, not before.
    const timer = setTimeout(() => { burstTimers.current.delete(timer); setBursts(prev => prev.filter(b => b.id !== id)); }, 2400);
    burstTimers.current.add(timer);
  }, []);

  const sendReaction = useCallback((emoji) => {
    if (!enabled) return;
    ws.send({ type: 'REACTION_BURST', emoji, code });
    spawnBurst(emoji);
  }, [enabled, ws, code, spawnBurst]);

  const triggerConfetti = useCallback(() => {
    if (!enabled) return;
    // Under cooldown: skip the WS send too, not just the local animation —
    // a mashed button shouldn't flood peers with a burst of CONFETTI
    // messages they'd each independently discard anyway.
    if (!bumpConfetti()) return;
    ws.send({ type: 'CONFETTI', code });
  }, [enabled, ws, code]);

  // Keep a ref mirror of `enabled` for the subscription effect below, so
  // that effect doesn't need to re-subscribe every time enabled flips —
  // same pattern already used elsewhere in this app (see useSync.js's
  // checkBridgeRef) for a value read inside a stable, mount-once effect.
  const enabledRef = useRef(enabled);
  useEffect(() => { enabledRef.current = enabled; }, [enabled]);

  useEffect(() => {
    const offReaction = ws.on('REACTION_BURST', (msg) => {
      if (!enabledRef.current) return;
      spawnBurst(msg.emoji);
    });
    const offConfetti = ws.on('CONFETTI', () => {
      if (!enabledRef.current) return;
      bumpConfetti();
    });
    // Confetti on a new participant joining — each client detects this
    // independently from the same PEER_JOINED broadcast usePeers.js
    // already listens to (ws.on supports multiple independent
    // subscribers per message type), rather than needing its own
    // dedicated server round-trip.
    const offPeerJoined = ws.on('PEER_JOINED', () => {
      if (!enabledRef.current) return;
      bumpConfetti();
    });
    // The room-wide toggle itself — applies whether this is confirming
    // OUR OWN toggle() call above or reflecting a peer's. Also updates
    // this device's local preference, so the next time THIS person
    // creates a brand new room, it starts with whatever was last agreed
    // on rather than a stale, unrelated older preference.
    const offWhimsySet = ws.on('WHIMSY_SET', (msg) => {
      setEnabled(!!msg.enabled);
      persistWhimsyEnabled(!!msg.enabled);
    });
    // Picks up the room's CURRENT whimsy state on join/rejoin — without
    // this, a joining peer would sit at their own local default (often
    // off) until the next time someone happens to toggle it, rather than
    // starting already in sync with everyone already in the room.
    // typeof-checked rather than truthy-checked because `false` is a
    // meaningful, common value here (a room with Whimsy off) that must
    // not be skipped.
    const offRoomJoined = ws.on('ROOM_JOINED', (msg) => {
      if (typeof msg.whimsyEnabled === 'boolean') {
        setEnabled(msg.whimsyEnabled);
        persistWhimsyEnabled(msg.whimsyEnabled);
      }
    });
    const offRoomCreated = ws.on('ROOM_CREATED', (msg) => {
      if (typeof msg.whimsyEnabled === 'boolean') {
        setEnabled(msg.whimsyEnabled);
        persistWhimsyEnabled(msg.whimsyEnabled);
      }
    });
    return () => {
      offReaction(); offConfetti(); offPeerJoined();
      offWhimsySet(); offRoomJoined(); offRoomCreated();
    };
  }, [ws, spawnBurst]);

  return { enabled, toggle, bursts, sendReaction, confettiKey, triggerConfetti };
}
