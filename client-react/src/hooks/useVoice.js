import { useRef, useState, useEffect, useCallback } from 'react';

const ICE = [
  { urls: 'stun:stun.l.google.com:19302'  },
  { urls: 'stun:stun1.l.google.com:19302' },
];

// myId: this client's own peer id (Room.jsx's `session.get('sw_id')`) —
// needed for the polite/impolite tie-break below. Without a stable id to
// compare, there'd be no deterministic way to decide which side backs off
// when both peers happen to send each other an offer at close to the same
// time (see handleSignal's own comment on this).
export function useVoice(ws, code, myId) {
  const pcs         = useRef({});        // peerId → RTCPeerConnection
  const streamRef   = useRef(null);
  // Everyone currently known to be in the room, tracked independently of
  // voice-join state — this is what makes joinVoice() below actually able
  // to call people who were already in the room before you clicked Join
  // Voice. Previously this hook had no concept of "who's here" at all; it
  // only ever reacted to a PEER_JOINED/ROOM_JOINED event happening to fire
  // AFTER mic access was already granted, which meant two people already
  // in the same room who both clicked "Join Voice" never actually called
  // each other — nothing in the old code ever initiated a connection to
  // someone already present. That was the actual root cause of voice
  // being "basically non-functional": mic access worked fine on its own
  // (see ensureMic's own diagnostics), but the connection to a peer that
  // makes that mic audible to anyone was never being established at all
  // in the realistic case.
  const peerIdsRef  = useRef(new Set());
  const [micActive, setMicActive] = useState(false);
  const [muted,     setMuted]     = useState(false);
  const [status,    setStatus]    = useState('Click to join voice');

  // -- Mic -----------------------------------------------------------------
  //
  // Distinguishes WHY getUserMedia failed instead of collapsing everything
  // into one generic "Mic denied" — this was previously a bare `catch {}`,
  // which is exactly why the "no mic rn" report (HANDOFF_ACTIVE_BUGS.md #3)
  // couldn't be diagnosed further: there was no way to tell permission-
  // denied apart from no-device-found, device-already-in-use, or the API
  // being unavailable at all. Testable solo — click "Join Voice" in your
  // own room; no peer needed since this all happens before any signaling.
  async function ensureMic() {
    if (streamRef.current) return true;
    if (!navigator.mediaDevices?.getUserMedia) {
      // Would mean the page isn't in a secure context (getUserMedia is
      // unavailable outside https/localhost) — shouldn't happen here since
      // the app always loads from http://localhost, but worth a distinct
      // message rather than falling through to a confusing generic one.
      setStatus('Mic unavailable (no getUserMedia API)');
      console.warn('[voice] navigator.mediaDevices.getUserMedia is unavailable in this context');
      return false;
    }
    try {
      streamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      setMicActive(true);
      setStatus('Mic active');
      return true;
    } catch (err) {
      console.warn('[voice] getUserMedia failed:', err.name, err.message);
      const messages = {
        NotAllowedError:     'Mic permission denied — check the app/OS mic permission settings',
        NotFoundError:       'No microphone found on this device',
        NotReadableError:    'Mic is in use by another app',
        OverconstrainedError:'No mic matches the requested settings',
        SecurityError:       'Mic blocked — insecure context',
      };
      setStatus(messages[err.name] || `Mic error: ${err.name || 'unknown'}`);
      return false;
    }
  }

  // -- Peer connection ------------------------------------------------------
  // Use a ref-wrapped factory so closures always see the latest stream
  const createPC = useCallback((peerId) => {
    if (pcs.current[peerId]) return pcs.current[peerId];
    const pc = new RTCPeerConnection({ iceServers: ICE });
    pcs.current[peerId] = pc;

    // Add local tracks
    streamRef.current?.getTracks().forEach(t => pc.addTrack(t, streamRef.current));

    // Remote audio — create element fresh, always clean up on track end
    pc.ontrack = (e) => {
      console.log(`[voice] ontrack from ${peerId} — ${e.streams[0]?.getTracks().length ?? 0} track(s)`);
      const audioId = `sw-audio-${peerId}`;
      let el = document.getElementById(audioId);
      if (!el) {
        el = document.createElement('audio');
        el.id = audioId;
        el.autoplay = true;
        el.muted = false; // explicit — never want a "silently defaults to muted" surprise
        el.volume = 1.0;
        document.body.appendChild(el);
      }
      el.srcObject = e.streams[0];
      // Relying on the `autoplay` ATTRIBUTE alone isn't reliable for an
      // element created and wired up dynamically via script — this is the
      // single most common "the connection succeeds but nobody hears
      // anything" cause in WebRTC apps generally. Calling play()
      // explicitly means any autoplay-policy block actually surfaces as a
      // rejected promise we can see and react to, instead of silently
      // never producing sound with zero trace of why.
      el.play().catch(err => {
        console.warn(`[voice] audio playback blocked for peer ${peerId}:`, err.name, err.message);
        setStatus('Voice connected, but playback blocked — click anywhere in the window');
        // Fallback: browsers that block an unprompted play() will still
        // allow one immediately after a genuine user gesture. Retry once
        // on the next click anywhere, rather than requiring the person to
        // find and click something voice-specific.
        const retry = () => { el.play().catch(() => {}); document.removeEventListener('click', retry); };
        document.addEventListener('click', retry, { once: true });
      });
      e.streams[0].getTracks().forEach(t => {
        t.onended = () => { el.remove(); };
      });
    };

    pc.onicecandidate = (e) => {
      if (e.candidate)
        ws.send({ type: 'VOICE_SIGNAL', targetId: peerId, code, signal: { type: 'ice', candidate: e.candidate } });
    };

    // Logged separately from connectionState below — iceConnectionState is
    // finer-grained and can surface ICE-specific trouble (e.g. stuck in
    // 'checking', meaning candidates are being exchanged but never
    // pairing up successfully — common with strict NATs neither STUN
    // server here can help with) even in cases where connectionState's
    // own aggregate reporting lags or is ambiguous.
    pc.oniceconnectionstatechange = () => {
      console.log(`[voice] iceConnectionState for ${peerId} → ${pc.iceConnectionState}`);
    };

    pc.onconnectionstatechange = () => {
      console.log(`[voice] connectionState for ${peerId} → ${pc.connectionState}`);
      if (pc.connectionState === 'connected')   setStatus('Voice connected');
      if (pc.connectionState === 'failed')       { setStatus('Voice failed — retrying…'); pc.restartIce(); }
      if (pc.connectionState === 'disconnected') setStatus('Peer disconnected');
    };

    return pc;
  }, [ws, code]);

  const callPeer = useCallback(async (peerId) => {
    if (!await ensureMic()) return;
    const pc    = createPC(peerId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    ws.send({ type: 'VOICE_SIGNAL', targetId: peerId, code, signal: { type: 'offer', sdp: offer } });
  }, [ws, code, createPC]);

  const handleSignal = useCallback(async (fromId, signal) => {
    if (signal.type === 'offer') {
      if (!await ensureMic()) return;
      // Perfect-negotiation glare handling: both sides calling each other
      // at close to the same time (the exact scenario joinVoice() below
      // now creates — everyone calls everyone they already know about)
      // means it's entirely possible we're ABOUT to receive an offer from
      // someone we ALSO just sent one to. Without handling this, both
      // connections would fight over the same RTCPeerConnection's
      // signaling state and one (or both) sides would throw / end up
      // stuck. The standard resolution: pick a deterministic "polite"
      // side (here, whoever's peer id sorts higher) who backs off — rolls
      // back their own outgoing offer and accepts the incoming one
      // instead — while the "impolite" side just ignores the incoming
      // offer entirely and keeps waiting for its own to be answered. Both
      // sides compare the same two ids, so they always agree on who's
      // which, with no coordination message needed.
      let pc = pcs.current[fromId];
      const haveCollision = pc && pc.signalingState !== 'stable';
      const polite = String(myId) > String(fromId);
      if (haveCollision && !polite) return; // impolite: ignore, keep our own offer in flight

      if (!pc) pc = createPC(fromId);
      if (haveCollision) {
        // Polite side: abandon our own in-flight offer, accept theirs.
        await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      }
      await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      ws.send({ type: 'VOICE_SIGNAL', targetId: fromId, code, signal: { type: 'answer', sdp: answer } });
    } else if (signal.type === 'answer') {
      const pc = pcs.current[fromId];
      // Only valid to apply an answer while we're actually waiting on one
      // (we sent an offer and haven't gotten a response yet) — anything
      // else (already stable, or mid-rollback from the glare handling
      // above) means this answer arrived for an offer we've since
      // abandoned, and applying it would just throw.
      if (pc && pc.signalingState === 'have-local-offer') {
        await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp)).catch(() => {});
      }
    } else if (signal.type === 'ice') {
      const pc = pcs.current[fromId];
      if (pc && pc.remoteDescription) {
        await pc.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => {});
      }
    }
  }, [ws, code, createPC, myId]);

  function disconnectPeer(peerId) {
    const pc = pcs.current[peerId];
    if (pc) { try { pc.close(); } catch {} delete pcs.current[peerId]; }
    // Clean up audio element
    document.getElementById(`sw-audio-${peerId}`)?.remove();
  }

  const toggleMute = useCallback(async () => {
    if (!streamRef.current) { await ensureMic(); return; }
    const next = !muted;
    streamRef.current.getAudioTracks().forEach(t => (t.enabled = !next));
    setMuted(next);
    setStatus(next ? 'Muted' : 'Mic active');
    ws.send({ type: 'VOICE_STATE', voiceJoined: true, voiceMuted: next, code });
  }, [muted, ws, code]);

  const joinVoice = useCallback(async () => {
    const ok = await ensureMic();
    if (!ok) return;
    // The actual fix: call everyone already known to be in the room, not
    // just wait for a future arrival. Safe to call all of them
    // unconditionally (rather than needing our own tie-break on the
    // calling side) because handleSignal's glare handling above already
    // resolves the case where they're doing the exact same thing back to
    // us at the same moment.
    peerIdsRef.current.forEach(peerId => callPeer(peerId));
    // Let everyone's member-list indicator know we've joined voice — see
    // messageTypes.js's VOICE_STATE comment for why this can't just be
    // inferred from the WebRTC layer alone (a peer you're not yet
    // connected to has no other way to know).
    ws.send({ type: 'VOICE_STATE', voiceJoined: true, voiceMuted: false, code });
  }, [callPeer, ws, code]);

  // Wire up WS events
  useEffect(() => {
    const offSig  = ws.on('VOICE_SIGNAL', msg => handleSignal(msg.fromId, msg.signal));
    const offJoin = ws.on('PEER_JOINED',  msg => {
      peerIdsRef.current.add(msg.peerId);
      if (micActive) callPeer(msg.peerId);
    });
    const offLeft = ws.on('PEER_LEFT',    msg => {
      peerIdsRef.current.delete(msg.peerId);
      disconnectPeer(msg.peerId);
    });
    const offRoom = ws.on('ROOM_JOINED',  msg => {
      (msg.peers || []).forEach(p => {
        peerIdsRef.current.add(p.id);
        if (micActive) callPeer(p.id);
      });
    });
    return () => { offSig(); offJoin(); offLeft(); offRoom(); };
  }, [ws, micActive, callPeer, handleSignal]);

  // Cleanup all peers on unmount
  useEffect(() => () => {
    Object.keys(pcs.current).forEach(disconnectPeer);
    streamRef.current?.getTracks().forEach(t => t.stop());
  }, []);

  return { micActive, muted, status, toggleMute, joinVoice };
}
