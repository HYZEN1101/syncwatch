import { useEffect, useRef, useState } from 'react';

const DEFAULT_ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];

// Both users must explicitly join voice. The lower peer ID is the only
// offerer, including for ICE restarts, so simultaneous joins cannot glare.
export function useVoice(ws) {
  const actions = useRef({});
  const [micActive, setMicActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [status, setStatus] = useState('Click to join voice');
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    let disposed = false;
    let stream = null;
    let pending = false;
    let isMuted = false;
    const connections = new Map();
    const send = (message) => ws.status === 'open' && ws.roomSnapshot &&
      ws.send({ ...message, code: ws.roomSnapshot.code });
    const signal = (id, payload) => send({ type: 'VOICE_SIGNAL', targetId: id, signal: payload });
    const presence = () => send({ type: 'VOICE_STATE', voiceJoined: !!stream, voiceMuted: isMuted });
    const allowed = () => !!ws.roomSnapshot && ws.roomSnapshot.voiceEnabled !== false;
    const locked = () => !!ws.roomSnapshot?.hostMuted;
    const current = (id, entry) => !disposed && connections.get(id) === entry;
    const updateStatus = () => {
      if (!stream || disposed) return;
      const entries = [...connections.values()];
      if (ws.status !== 'open' || !ws.roomSnapshot) setStatus('Voice waiting for room reconnect');
      else if (entries.some(e => e.blocked)) setStatus('Audio blocked — click to enable playback');
      else if (entries.some(e => e.timedOut || e.pc.connectionState === 'failed')) setStatus('Voice connection failed — TURN relay may be needed');
      else if (entries.some(e => e.pc.connectionState === 'connected')) setStatus(isMuted ? 'Muted · voice connected' : 'Voice connected');
      else if (entries.length) setStatus('Connecting voice…');
      else setStatus(isMuted ? 'Muted · waiting for peers' : 'Mic active · waiting for peers');
    };
    function close(id) {
      const e = connections.get(id);
      if (!e) return;
      connections.delete(id);
      clearTimeout(e.retryTimer);
      clearTimeout(e.deadline);
      e.pc.ontrack = e.pc.onicecandidate = e.pc.onconnectionstatechange = null;
      e.pc.close();
      if (e.audio) { e.audio.srcObject = null; e.audio.remove(); }
    }
    function closeAll() { for (const id of connections.keys()) close(id); }
    function enqueue(id, entry, work) {
      entry.chain = entry.chain.then(async () => {
        if (current(id, entry)) await work();
      }).catch(err => {
        if (current(id, entry)) {
          console.warn('[voice] negotiation failed:', id, err);
          setStatus('Voice negotiation failed — leave and rejoin voice');
        }
      });
    }
    function offer(id, e, restart = false) {
      enqueue(id, e, async () => {
        if (e.pc.signalingState !== 'stable') return;
        await e.pc.setLocalDescription(await e.pc.createOffer(restart ? { iceRestart: true } : {}));
        if (current(id, e)) signal(id, { type: 'offer', sdp: e.pc.localDescription });
      });
    }
    function play(id, e) {
      e.audio?.play().then(() => {
        if (current(id, e)) { e.blocked = false; updateStatus(); }
      }).catch(err => {
        if (current(id, e)) {
          e.blocked = true;
          console.warn('[voice] playback blocked:', err);
          updateStatus();
        }
      });
    }
    function create(id) {
      const pc = new RTCPeerConnection({ iceServers: ws.roomSnapshot?.iceServers || DEFAULT_ICE });
      const e = { pc, chain: Promise.resolve(), candidates: [], audio: null, blocked: false, retries: 0 };
      connections.set(id, e);
      // Some networks produce no ICE candidates at all and never transition
      // to 'failed'. Give users a useful timeout instead of infinite connecting.
      e.deadline = setTimeout(() => {
        if (current(id, e) && pc.connectionState !== 'connected') {
          e.timedOut = true;
          updateStatus();
        }
      }, 20000);
      stream.getAudioTracks().forEach(track => pc.addTrack(track, stream));
      pc.onicecandidate = ({ candidate }) => {
        if (candidate && current(id, e)) signal(id, { type: 'ice', candidate });
      };
      pc.ontrack = ({ streams, track }) => {
        if (!current(id, e)) return;
        if (!e.audio) {
          e.audio = document.createElement('audio');
          e.audio.autoplay = true;
          e.audio.dataset.voicePeer = id;
          document.body.appendChild(e.audio);
        }
        e.audio.muted = !!ws.roomSnapshot?.peers.get(id)?.hostMuted;
        e.audio.srcObject = streams[0] || new MediaStream([track]);
        play(id, e);
      };
      pc.onconnectionstatechange = () => {
        if (!current(id, e)) return;
        console.log('[voice]', id, pc.connectionState, pc.iceConnectionState);
        if (pc.connectionState === 'connected') {
          clearTimeout(e.retryTimer);
          clearTimeout(e.deadline);
          e.timedOut = false;
          e.retries = 0;
        }
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          // Only the designated offerer restarts. Give temporary disconnects time to recover.
          if (ws.roomSnapshot?.peerId < id && e.retries < 2) {
            clearTimeout(e.retryTimer);
            e.retryTimer = setTimeout(() => {
              if (current(id, e) && pc.connectionState !== 'connected') {
                e.retries++;
                offer(id, e, true);
              }
            }, pc.connectionState === 'failed' ? 1000 : 5000);
          }
        }
        updateStatus();
      };
      return e;
    }
    function reconcile() {
      const room = ws.roomSnapshot;
      if (room && !allowed() && stream) { leave(); return; }
      if (stream && locked() && !isMuted) {
        isMuted = true;
        stream.getAudioTracks().forEach(t => { t.enabled = false; });
        setMuted(true);
        presence();
      }
      for (const [id, entry] of connections) if (entry.audio) entry.audio.muted = !!room?.peers.get(id)?.hostMuted;
      const peers = stream && room ? [...room.peers.values()].filter(p => p.voiceJoined && p.id !== room.peerId) : [];
      const wanted = new Set(peers.map(p => p.id));
      for (const id of connections.keys()) if (!wanted.has(id)) close(id);
      for (const { id } of peers) {
        if (!connections.has(id)) {
          const e = create(id);
          if (room.peerId < id) offer(id, e);
        }
      }
      updateStatus();
    }
    function receive({ fromId, signal: incoming }) {
      if (!stream || !ws.roomSnapshot?.peers.get(fromId)?.voiceJoined || !incoming) return;
      reconcile();
      const e = connections.get(fromId);
      if (!e) return;
      enqueue(fromId, e, async () => {
        const pc = e.pc;
        if (incoming.type === 'ice') {
          if (!pc.remoteDescription) e.candidates.push(incoming.candidate);
          else await pc.addIceCandidate(incoming.candidate);
          return;
        }
        const initiator = ws.roomSnapshot.peerId < fromId;
        if (incoming.type === 'offer' && initiator) return;
        if (incoming.type === 'answer' && (!initiator || pc.signalingState !== 'have-local-offer')) return;
        if (!['offer', 'answer'].includes(incoming.type)) return;
        await pc.setRemoteDescription(incoming.sdp);
        for (const candidate of e.candidates.splice(0)) {
          try { await pc.addIceCandidate(candidate); }
          catch (err) { console.warn('[voice] ICE candidate rejected:', err); }
        }
        if (incoming.type === 'offer') {
          await pc.setLocalDescription(await pc.createAnswer());
          if (current(fromId, e)) signal(fromId, { type: 'answer', sdp: pc.localDescription });
        }
      });
    }
    function leave() {
      closeAll();
      stream?.getTracks().forEach(t => t.stop());
      stream = null;
      isMuted = false;
      presence();
      setMicActive(false);
      setMuted(false);
      setStatus('Click to join voice');
    }
    actions.current = {
      async joinVoice() {
        if (disposed || pending || stream || !allowed()) return;
        if (!navigator.mediaDevices?.getUserMedia) {
          setStatus('Microphone requires HTTPS or localhost');
          return;
        }
        pending = true;
        setJoining(true);
        try {
          const filter=localStorage.getItem('sw_voice_filter')!=='off';
          const audio={echoCancellation:filter,noiseSuppression:filter,autoGainControl:filter};
          const acquired = await navigator.mediaDevices.getUserMedia({ audio, video: false });
          if (disposed || !allowed()) { acquired.getTracks().forEach(t => t.stop()); return; }
          stream = acquired;
          if (locked()) { isMuted = true; setMuted(true); stream.getAudioTracks().forEach(t => { t.enabled = false; }); }
          stream.getAudioTracks().forEach(t => t.addEventListener('ended', () => {
            if (!disposed && stream === acquired) { leave(); setStatus('Microphone disconnected — join again'); }
          }));
          setMicActive(true);
          presence();
          reconcile();
        } catch (err) {
          if (!disposed) {
            console.warn('[voice] mic error:', err);
            setStatus(({ NotAllowedError: 'Microphone permission denied', NotFoundError: 'No microphone found', NotReadableError: 'Microphone unavailable' })[err.name] || 'Mic error: ' + err.name);
          }
        } finally {
          pending = false;
          if (!disposed) setJoining(false);
        }
      },
      toggleMute() {
        if (!stream || locked()) return;
        isMuted = !isMuted;
        stream.getAudioTracks().forEach(t => { t.enabled = !isMuted; });
        setMuted(isMuted);
        presence();
        updateStatus();
      },
      leaveVoice: leave,
    };
    const retryPlayback = () => {
      for (const [id, e] of connections) if (e.blocked) play(id, e);
    };
    document.addEventListener('click', retryPlayback);
    const unsub = [
      ws.on('VOICE_SIGNAL', receive),
      ...['PEER_JOINED', 'PEER_LEFT', 'VOICE_STATE', 'ROOM_SETTINGS'].map(type => ws.on(type, reconcile)),
      ...['ROOM_CREATED', 'ROOM_JOINED'].map(type => ws.on(type, () => {
        closeAll();
        if (stream && allowed()) presence();
        reconcile();
      })),
      ws.onStatus(state => { if (state !== 'open') { closeAll(); updateStatus(); } }, false),
    ];
    return () => {
      disposed = true;
      unsub.forEach(fn => fn());
      document.removeEventListener('click', retryPlayback);
      closeAll();
      if (stream) {
        stream.getTracks().forEach(t => t.stop());
        stream = null;
        presence();
      }
    };
  }, [ws]);

  return { micActive, muted, status, joining,
    joinVoice: () => actions.current.joinVoice?.(),
    toggleMute: () => actions.current.toggleMute?.(),
    leaveVoice: () => actions.current.leaveVoice?.() };
}
