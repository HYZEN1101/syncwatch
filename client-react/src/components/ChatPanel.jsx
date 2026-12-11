import { memo, useState, useRef, useEffect, useMemo } from 'react';
const REACTIONS = ['❤️','🔥','✨','😂','😮','👏'];

const MessageRow = memo(function MessageRow({ msg, rainbow, onReply, onMessageReact, disabled }) {
  const [picker,setPicker]=useState(false);
  if (msg.system) return <div className="chat-system">{msg.displayName || 'Someone'} {msg.kind === 'left' ? 'left' : 'joined'} the room</div>;
  return <div className={'chat-msg-row' + (msg.self ? ' mine' : '')}>
    {!msg.self && <span className="chat-sender">{msg.fromName}</span>}
    <div className="chat-bubble-line">
      <div className={(msg.self ? 'bubble-self' : 'bubble-peer') + (rainbow ? ' chat-rainbow' : '')}>
        {msg.replyTo && <div className="chat-quote"><strong>{msg.replyTo.fromName}</strong><span>{msg.replyTo.text}</span></div>}
        <div className="chat-message-text">{msg.text}</div>
      </div>
      <button className="chat-reply-btn" title="Reply" aria-label="Reply" disabled={disabled}
        onMouseDown={e => e.preventDefault()} onClick={() => onReply(msg)}>
        <span className="material-symbols-outlined">reply</span>
      </button>
      <button className="chat-reply-btn" title="React to message" aria-label="React to message" disabled={disabled} onClick={()=>setPicker(v=>!v)}><span className="material-symbols-outlined">add_reaction</span></button>
    </div>
    {picker && !disabled && <div className="message-reactions">{REACTIONS.map(emoji=><button key={emoji} onClick={()=>{onMessageReact(msg.id,emoji);setPicker(false);}}>{emoji}</button>)}</div>}
    {!!msg.reactions?.length && <div className="message-reactions">{msg.reactions.map(r=><button key={r.emoji} disabled={disabled} aria-pressed={r.self} onClick={()=>onMessageReact(msg.id,r.emoji)}>{r.emoji} {r.count}</button>)}</div>}
  </div>;
});

export function ChatPanel({ messages, sendMessage, onReact, onMessageReact, whimsyEnabled, rainbowMode = 'all', chatEnabled = true, visible = true, liteEffects = false }) {
  const [input, setInput] = useState('');
  const [replyTo, setReplyTo] = useState(null);
  const logRef = useRef(null);
  const inputRef = useRef(null);
  const onReply = useMemo(() => msg => {
    setReplyTo({ fromName: msg.fromName, text: msg.text });
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    if (visible && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [messages, visible]);
  function submit() {
    if (!chatEnabled || !input.trim()) return;
    sendMessage(input.trim(), replyTo);
    setInput(''); setReplyTo(null);
    inputRef.current?.focus();
  }
  const grouped = useMemo(() => {
    const result = [];
    let minute;
    messages.forEach((msg, i) => {
      const m = Math.floor(msg.ts / 60000);
      if (m !== minute) {
        minute = m;
        result.push({ stamp: new Date(msg.ts).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'}), key: 'stamp-' + m + '-' + i });
      }
      result.push({ msg, key: msg.id || msg.fromId + '-' + msg.ts + '-' + i });
    });
    return result;
  }, [messages]);
  return <div id="tour-chat-panel" className={`chat-panel ${visible && whimsyEnabled && rainbowMode !== "off" && !liteEffects ? "chat-whimsy-motion" : ""}`}>
    <div className="chat-log" ref={logRef}>
      {!messages.length && <div className="chat-empty">No messages yet 🌸</div>}
      {grouped.map(item => item.stamp ? <div className="chat-stamp" key={item.key}>{item.stamp}</div> :
        <MessageRow key={item.key} msg={item.msg} onReply={onReply} onMessageReact={onMessageReact} disabled={!chatEnabled}
          rainbow={whimsyEnabled && (rainbowMode === 'all' || rainbowMode === 'self' && item.msg.self)} />)}
    </div>
    {!chatEnabled && <div className="chat-disabled">Chat disabled by the host</div>}
    <div className="chat-reactions">
      {REACTIONS.map(emoji => <button key={emoji} className="reaction-btn" disabled={!chatEnabled}
        onClick={() => { sendMessage(emoji); if (whimsyEnabled) onReact?.(emoji); }} title={emoji}>{emoji}</button>)}
    </div>
    {replyTo && <div className="chat-reply-preview">
      <span className="material-symbols-outlined">reply</span>
      <div className="chat-quote"><strong>{replyTo.fromName}</strong><span>{replyTo.text}</span></div>
      <button title="Cancel reply" onClick={() => { setReplyTo(null); inputRef.current?.focus(); }}>✕</button>
    </div>}
    <form className="chat-input-row" onSubmit={e => { e.preventDefault(); submit(); }}>
      <input ref={inputRef} value={input} maxLength={500} disabled={!chatEnabled}
        onChange={e => setInput(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape' && replyTo) { e.stopPropagation(); setReplyTo(null); } }}
        placeholder={replyTo ? 'Reply to ' + replyTo.fromName + '…' : 'Type a message…'} />
      <button title="Send" type="submit" disabled={!chatEnabled || !input.trim()}><span className="material-symbols-outlined">send</span></button>
    </form>
  </div>;
}
