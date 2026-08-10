import { useState, useRef, useEffect, useCallback } from 'react';

const REACTIONS = ['❤️','🔥','✨','😂','😮','👏'];

export function ChatPanel({ messages, sendMessage, onReact, whimsyEnabled }) {
  const [input, setInput] = useState('');
  // The message someone tapped "reply" on — { fromName, text } — shown as
  // a preview strip above the input until sent or cancelled. Kept as a
  // small, deliberately non-navigable snippet (see the reply button's own
  // comment below for why this isn't full threading).
  const [replyTo, setReplyTo] = useState(null);
  const logRef = useRef(null);
  const hasScrolledOnceRef = useRef(false);

  // Two different autoscroll behaviors, not one:
  //  - On the very FIRST time this panel has anything to show (mount with
  //    replayed history, or the first message ever), always jump straight
  //    to the bottom — there's no "was I already at the bottom" question
  //    yet, since there's no prior scroll position to have drifted from.
  //    Without this, joining a room with existing chat history left the
  //    panel sitting at the TOP of that history instead of the most
  //    recent messages.
  //  - On every message AFTER that, only auto-scroll if the person was
  //    already near the bottom — so scrolling up to read older messages
  //    doesn't get yanked back down by a new one arriving.
  useEffect(() => {
    const log = logRef.current;
    if (!log || messages.length === 0) return;
    if (!hasScrolledOnceRef.current) {
      log.scrollTop = log.scrollHeight;
      hasScrolledOnceRef.current = true;
      return;
    }
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    if (atBottom) log.scrollTop = log.scrollHeight;
  }, [messages]);

  const submit = useCallback(() => {
    const text = input.trim();
    if (!text) return;
    sendMessage(text, replyTo);
    setInput('');
    setReplyTo(null);
  }, [input, sendMessage, replyTo]);

  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  // Build message groups with timestamps — computed from messages array, not per-render
  const grouped = [];
  let lastMin = null;
  for (const msg of messages) {
    const d = new Date(msg.ts);
    const mk = `${d.getHours()}:${String(d.getMinutes()).padStart(2,'0')}`;
    if (mk !== lastMin) { grouped.push({ type:'stamp', time: d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}) }); lastMin = mk; }
    grouped.push(msg.system ? { type:'system', msg } : { type:'msg', msg });
  }

  return (
    <div id="tour-chat-panel" style={{ display:'flex', flexDirection:'column', flex:1, overflow:'hidden', minHeight:0 }}>

      {/* Message log */}
      <div ref={logRef} style={{ flex:1, overflowY:'auto', padding:'10px 12px', display:'flex', flexDirection:'column', gap:8, minHeight:0 }}>
        {messages.length === 0 && (
          <div style={{ display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', height:'100%', gap:8, opacity:0.5 }}>
            <span className="material-symbols-outlined" style={{ fontSize:40, color:'var(--color-outline)' }}>chat_bubble</span>
            <span style={{ fontSize:12, color:'var(--color-outline)' }}>No messages yet</span>
            <span style={{ fontSize:11, color:'var(--color-outline-variant)' }}>Say hi! 🌸</span>
          </div>
        )}

        {grouped.map((item, i) => {
          if (item.type === 'stamp') return (
            <div key={`stamp-${i}`} style={{ textAlign:'center', margin:'4px 0' }}>
              <span style={{
                fontSize:10, fontWeight:600, color:'var(--color-outline)',
                background:'rgba(247,218,244,0.4)', padding:'3px 10px',
                borderRadius:9999, display:'inline-block',
              }}>{item.time}</span>
            </div>
          );

          // "X joined the room" / "X left the room" — centered, no bubble,
          // no avatar/hover-reply affordance (there's nothing to reply to).
          if (item.type === 'system') {
            const { msg } = item;
            const label = `${msg.displayName || 'Someone'} ${msg.kind === 'left' ? 'left' : 'joined'} the room`;
            return (
              <div key={msg.id} style={{ textAlign:'center', margin:'2px 0' }}>
                <span style={{ fontSize:11, fontStyle:'italic', color:'var(--color-outline)', opacity:0.8 }}>
                  {label}
                </span>
              </div>
            );
          }

          const { msg } = item;
          return (
            <div key={i} className="chat-msg-row"
              style={{ display:'flex', flexDirection:'column', alignItems: msg.self ? 'flex-end' : 'flex-start', gap:3, position:'relative' }}>
              {!msg.self && (
                <span style={{ fontSize:10, fontWeight:600, color:'var(--color-outline)', marginLeft:4 }}
                  dangerouslySetInnerHTML={{ __html: escHtml(msg.fromName) }} />
              )}
              <div style={{ display:'flex', alignItems:'center', gap:4, flexDirection: msg.self ? 'row-reverse' : 'row' }}>
                <div className={`${msg.self ? 'bubble-self' : 'bubble-peer'}${whimsyEnabled ? ' whimsy-rainbow' : ''}`}>
                  {msg.replyTo && (
                    <div style={{
                      fontSize:11, opacity:0.75, marginBottom:4, paddingLeft:6,
                      borderLeft:'2px solid currentColor', lineHeight:1.3,
                    }}>
                      <div style={{ fontWeight:600 }} dangerouslySetInnerHTML={{ __html: escHtml(msg.replyTo.fromName) }} />
                      <div style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}
                        dangerouslySetInnerHTML={{ __html: escHtml(msg.replyTo.text) }} />
                    </div>
                  )}
                  <div dangerouslySetInnerHTML={{ __html: escHtml(msg.text) }} />
                </div>
                {/* Reply — a lightweight quote-and-reference, not full
                    threading: tapping it just pre-fills a quoted snippet
                    above the input, the same way a text message "swipe to
                    reply" works. There's no click-to-jump-to-original and
                    no reply chains beyond one level; that's a deliberate
                    scope decision, not a limitation to fix later, unless
                    real usage shows it's actually needed. Hidden until
                    hover (via .chat-msg-row:hover in index.css) so the log
                    doesn't get visually noisy with an icon on every line. */}
                <button className="chat-reply-btn" title="Reply"
                  onClick={() => setReplyTo({ fromName: msg.self ? 'You' : msg.fromName, text: msg.text })}
                  style={{
                    background:'none', border:'none', cursor:'pointer', flexShrink:0,
                    color:'var(--color-outline)', display:'flex', padding:3, borderRadius:'50%',
                  }}
                >
                  <span className="material-symbols-outlined" style={{ fontSize:15 }}>reply</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Reaction bar */}
      <div style={{
        display:'flex', justifyContent:'space-around', padding:'6px 10px',
        borderTop:'1px solid rgba(222,191,194,0.15)',
        background:'rgba(255,239,251,0.3)',
        flexShrink:0,
      }}>
        {REACTIONS.map(emoji => (
          <button key={emoji} className="reaction-btn" onClick={() => { sendMessage(emoji); if (whimsyEnabled) onReact?.(emoji); }} title={emoji}>
            {emoji}
          </button>
        ))}
      </div>

      {/* Reply preview strip — shown above the input while replyTo is set */}
      {replyTo && (
        <div style={{
          display:'flex', alignItems:'center', gap:8, padding:'6px 12px',
          borderTop:'1px solid rgba(222,191,194,0.15)',
          background:'var(--color-surface-container-low)', flexShrink:0,
        }}>
          <span className="material-symbols-outlined" style={{ fontSize:16, color:'var(--color-primary)', flexShrink:0 }}>reply</span>
          <div style={{ flex:1, minWidth:0, fontSize:11, lineHeight:1.3 }}>
            <div style={{ fontWeight:600, color:'var(--color-primary)' }}
              dangerouslySetInnerHTML={{ __html: escHtml(replyTo.fromName) }} />
            <div style={{ color:'var(--color-outline)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}
              dangerouslySetInnerHTML={{ __html: escHtml(replyTo.text) }} />
          </div>
          <button onClick={() => setReplyTo(null)} title="Cancel reply"
            style={{ background:'none', border:'none', cursor:'pointer', display:'flex', color:'var(--color-outline)', flexShrink:0 }}
          >
            <span className="material-symbols-outlined" style={{ fontSize:16 }}>close</span>
          </button>
        </div>
      )}

      {/* Input */}
      <div style={{ padding:'8px 10px', borderTop:'1px solid rgba(222,191,194,0.15)', background:'var(--color-surface-container-lowest)', flexShrink:0 }}>
        <div style={{ display:'flex', alignItems:'center', gap:6 }}>
          <input
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key==='Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
              if (e.key==='Escape' && replyTo) setReplyTo(null);
            }}
            placeholder={replyTo ? `Reply to ${replyTo.fromName}…` : 'Type a message…'}
            className={whimsyEnabled ? 'whimsy-rainbow' : ''}
            style={{
              flex:1, border:'1.5px solid var(--color-outline-variant)',
              borderRadius:22, padding:'9px 14px',
              background:'var(--color-surface-container-low)',
              fontSize:13, color:'var(--color-on-surface)',
              outline:'none', fontFamily:'var(--font-sans)',
              transition:'all 0.2s',
            }}
            onFocus={e => { e.target.style.borderColor='var(--color-primary)'; e.target.style.boxShadow='0 0 0 3px rgba(167,46,74,0.10)'; }}
            onBlur={e => { e.target.style.borderColor='var(--color-outline-variant)'; e.target.style.boxShadow='none'; }}
          />
          <button onClick={submit} className={whimsyEnabled ? 'whimsy-rainbow' : ''}
            style={{
              width:36, height:36, borderRadius:'50%', border:'none', flexShrink:0,
              background:'var(--color-primary)',
              color:'#fff', cursor:'pointer',
              display:'flex', alignItems:'center', justifyContent:'center',
              boxShadow:'0 2px 8px color-mix(in srgb, var(--color-primary) 30%, transparent)',
              transition:'all 0.2s',
            }}
            onMouseEnter={e => e.currentTarget.style.transform='scale(1.1)'}
            onMouseLeave={e => e.currentTarget.style.transform='scale(1)'}
          >
            <span className="material-symbols-outlined" style={{ fontSize:17 }}>send</span>
          </button>
        </div>
      </div>
    </div>
  );
}
