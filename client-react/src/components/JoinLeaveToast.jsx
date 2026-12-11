import { useState, useEffect, useRef } from 'react';

// Lightweight, self-dismissing "X joined the room" / "X left the room"
// bubbles — separate from (and in addition to) the same information
// already appearing as a system message in the chat log (see
// useChat.js). This is for visibility without needing the chat panel
// open at all — a brief notification regardless of what's currently on
// screen, matching the explicit request for a "notification bubble that
// disappears after a while" alongside the existing chat-log entry, not
// instead of it.
const TOAST_MS = 4000;

export function JoinLeaveToast({ ws }) {
  const [toasts, setToasts] = useState([]); // { id, text, kind }
  const idRef = useRef(0);

  useEffect(() => {
    const timers=new Set();
    function push(text, kind) {
      const id = idRef.current++;
      setToasts(prev => [...prev, { id, text, kind }].slice(-5));
      if(timers.size>=20){const old=timers.values().next().value;clearTimeout(old);timers.delete(old);}
      const timer=setTimeout(()=>{timers.delete(timer);setToasts(prev=>prev.filter(t=>t.id!==id));},TOAST_MS);timers.add(timer);
    }
    const offJoined = ws.on('PEER_JOINED', msg => push(`${msg.displayName || 'Someone'} joined the room`, 'joined'));
    const offLeft   = ws.on('PEER_LEFT',   msg => push(`${msg.displayName || 'Someone'} left the room`, 'left'));
    return () => { offJoined(); offLeft(); timers.forEach(clearTimeout);timers.clear(); };
  }, [ws]);

  if (toasts.length === 0) return null;

  return (
    // Fixed, sidebar-safe position — same anchor point already used for
    // the theme dropdown's anchorSafe mode, chosen for the same reason:
    // the video is an Electron WebContentsView composited ABOVE all
    // regular DOM content (see HANDOFF_PROJECT_STATE.md), so anything
    // meant to be visible needs to stay clear of that area rather than
    // risk silently rendering behind it.
    <div style={{
      position: 'fixed', top: 62, right: 16, zIndex: 60,
      display: 'flex', flexDirection: 'column', gap: 6,
      pointerEvents: 'none', // never blocks clicks on whatever's underneath
    }}>
      {toasts.map(t => (
        <div key={t.id} className="join-leave-toast" style={{
          background: 'var(--color-surface-container-high)',
          border: '1px solid rgba(222,191,194,0.3)',
          borderRadius: 20, padding: '7px 14px',
          fontSize: 12, fontWeight: 600, color: 'var(--color-on-surface)',
          boxShadow: '0 4px 14px rgba(0,0,0,0.14)',
          display: 'flex', alignItems: 'center', gap: 6,
          maxWidth: 240,
        }}>
          <span className="material-symbols-outlined" style={{ fontSize: 15, flexShrink: 0, color: t.kind === 'joined' ? 'var(--color-primary)' : 'var(--color-outline)' }}>
            {t.kind === 'joined' ? 'login' : 'logout'}
          </span>
          <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{t.text}</span>
        </div>
      ))}
    </div>
  );
}
