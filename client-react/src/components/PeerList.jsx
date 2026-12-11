import { ConnectionQuality } from './ConnectionQuality';
import { session } from '../session';
import { usePeers } from '../hooks/usePeers';

// myVoiceJoined/myVoiceMuted: this client's OWN voice status (from
// useVoice.js, via Room.jsx) — shown next to the self row. Everyone
// ELSE's voice status comes from usePeers() below, which tracks it from
// server-relayed VOICE_STATE broadcasts; your own is already known
// locally and doesn't need a round trip.
export function PeerList({ ws, code, role, myId, initialPeers = [], myVoiceJoined = false, myVoiceMuted = false, moderate, latency, connected, showLatency = false, confirmAction }) {
  // Single source of truth for who's in the room — previously this
  // component had its OWN separate, duplicated ROOM_JOINED/PEER_JOINED/
  // PEER_LEFT listeners running independently of usePeers.js (which,
  // until this fix, was dead code — never actually called anywhere).
  // Having two independent places tracking "who's here" was the real
  // cause of the reported "member doesn't get removed when they leave,
  // duplicate entry on rejoin" bug: this component's own copy used a
  // hardcoded, WRONG role string ('member' instead of 'watcher'/'host'),
  // and receiving the same ROOM_JOINED/PEER_JOINED events through two
  // independent effects created exactly the kind of inconsistent,
  // stale-entry state that report described.
  const { peers } = usePeers(ws, code, myId, initialPeers);
  const myName = session.get('sw_name') || 'You';

  function Avatar({ name, isHost }) {
    const initials = (name||'?').slice(0,2).toUpperCase();
    return (
      <div className={`peer-avatar ${isHost?'host-avatar':'member-avatar'}`}>
        {initials}
        <span className="online-dot" />
      </div>
    );
  }

  // Mic icon: greyed/absent when not in voice at all, filled + primary
  // color when in voice and unmuted, filled + error color with a
  // "muted" glyph when in voice but muted. Nothing rendered at all if
  // they've never joined voice — avoids cluttering the list with a
  // permanently-greyed icon for people just watching without voice.
  function VoiceIndicator({ joined, muted }) {
    if (!joined) return null;
    return (
      <span
        title={muted ? 'Muted' : 'In voice'}
        className="material-symbols-outlined"
        style={{ fontSize: 15, color: muted ? 'var(--color-error)' : 'var(--color-primary)', flexShrink: 0 }}
      >
        {muted ? 'mic_off' : 'mic'}
      </span>
    );
  }

  const total = peers.length + 1;

  return (
    <div id="tour-peer-list" className="room-viewers" style={{ padding:'14px 14px 12px', borderBottom:'1px solid rgba(222,191,194,0.2)', flexShrink:0 }}>
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12 }}>
        <h3 style={{ margin:0, fontSize:13, fontWeight:700, color:'var(--color-on-surface-variant)', display:'flex', alignItems:'center', gap:6, letterSpacing:'0.02em' }}>
          <span className="material-symbols-outlined" style={{ fontSize:16 }}>group</span>
          Viewers
        </h3>
        <span style={{ fontSize:11, fontWeight:800, padding:'2px 10px', background:'var(--color-primary-fixed)', color:'var(--color-on-primary-fixed)', borderRadius:9999 }}>
          {total}
        </span>
      </div>
      <div style={{ display:'flex', flexDirection:'column', gap:9 }}>
        {/* Self */}
        <div style={{ display:'flex', alignItems:'center', gap:10 }}>
          <Avatar name={myName} isHost={role==='host'} />
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:13, fontWeight:700, color:'var(--color-on-surface)', display:'flex', alignItems:'center', gap:5, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
              {myName}
              <span style={{ color:'var(--color-secondary)', fontSize:11 }}>✦</span>
              <VoiceIndicator joined={myVoiceJoined} muted={myVoiceMuted} />
              <ConnectionQuality latency={latency} connected={connected} compact />
            </div>
            {role==='host' && (
              <span style={{ fontSize:9, fontWeight:800, color:'var(--color-primary)', textTransform:'uppercase', letterSpacing:'0.08em' }}>Host</span>
            )}
          </div>
        </div>
        {peers.map(peer => (
          <div key={peer.id} style={{ display:'flex', alignItems:'center', gap:10 }}>
            <Avatar name={peer.displayName} isHost={peer.role==='host'} />
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ fontSize:13, fontWeight:500, color:'var(--color-on-surface-variant)', display:'flex', alignItems:'center', gap:5, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{peer.displayName}</span>
                <VoiceIndicator joined={peer.voiceJoined} muted={peer.voiceMuted} />
                <ConnectionQuality latency={peer.latencyMs} compact={!showLatency} hideValue={!showLatency} />
              </div>
              {role === 'host' && moderate && <div className="room-peer-controls">
                <button className="room-control-button" onClick={() => moderate('mute', !peer.hostMuted, peer.id)}>{peer.hostMuted ? 'Allow unmute' : 'Mute'}</button>
                <button className="room-control-button" onClick={() => { confirmAction('Transfer hosting to '+peer.displayName+'?',()=>moderate('transfer',true,peer.id)); }}>Make host</button>
                <button className="room-control-button" onClick={() => { confirmAction('Remove '+peer.displayName+' from the room?',()=>moderate('kick',true,peer.id)); }}>Kick</button>
              </div>}
              {peer.role==='host' && (
                <span style={{ fontSize:9, fontWeight:800, color:'var(--color-primary)', textTransform:'uppercase', letterSpacing:'0.08em' }}>Host</span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
