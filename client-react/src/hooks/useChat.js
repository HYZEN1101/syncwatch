import { useState, useEffect, useCallback, useRef } from 'react';

const MAX_MESSAGES = 200;
const REACTIONS    = ['👍','❤️','😂','😮','😢','🔥','👏','🎉'];

export function useChat(ws, code, initialMessages = []) {
  // Seeded from the server's chatHistory replay (captured in Room.jsx at
  // the moment ROOM_JOINED/ROOM_CREATED fired — see the comment there
  // for why this can't be caught here directly via our own listener).
  const [messages, setMessages] = useState(initialMessages);
  // Local, incrementing id for system (join/left) entries only — real
  // chat messages are identified by server data (fromId+ts), but a
  // system entry has no natural unique id of its own and React needs
  // *some* stable key for list rendering.
  const systemIdRef = useRef(0);

  useEffect(() => {
    const restore = msg => { if (Array.isArray(msg.chatHistory)) setMessages(msg.chatHistory.slice(-MAX_MESSAGES)); };
    const offCreated = ws.on('ROOM_CREATED', restore);
    const offJoinedRoom = ws.on('ROOM_JOINED', restore);
    const offReaction=ws.on('CHAT_REACTION',msg=>setMessages(prev=>prev.map(m=>m.id===msg.messageId?{...m,reactions:msg.reactions}:m)));
    const offChat = ws.on('CHAT_MSG', (msg) => {
      setMessages(prev => {
        const next = [...prev, msg];
        return next.length > MAX_MESSAGES ? next.slice(-MAX_MESSAGES) : next;
      });
    });
    // "X joined the room" / "X left the room" — interleaved directly into
    // the same message feed (as a `system: true` entry ChatPanel renders
    // without a bubble/avatar) rather than a separate toast/notification
    // layer, so they land in the right chronological spot relative to
    // whatever was being said around the same time.
    const offJoined = ws.on('PEER_JOINED', (msg) => {
      setMessages(prev => {
        const next = [...prev, { system: true, kind: 'joined', id: `sys-${systemIdRef.current++}`, displayName: msg.displayName, ts: Date.now() }];
        return next.length > MAX_MESSAGES ? next.slice(-MAX_MESSAGES) : next;
      });
    });
    const offLeft = ws.on('PEER_LEFT', (msg) => {
      setMessages(prev => {
        const next = [...prev, { system: true, kind: 'left', id: `sys-${systemIdRef.current++}`, displayName: msg.displayName, ts: Date.now() }];
        return next.length > MAX_MESSAGES ? next.slice(-MAX_MESSAGES) : next;
      });
    });
    return () => { offReaction(); offChat(); offJoined(); offLeft(); offCreated(); offJoinedRoom(); };
  }, [ws]);

  // replyTo, if given, is { fromName, text } — a short reference to
  // whichever message the person tapped "reply" on (see ChatPanel.jsx).
  // Sanitized/truncated again server-side (server/index.js's CHAT_MSG
  // handler) since this is still user-influenced data crossing the wire.
  const sendMessage = useCallback((text, replyTo = null) => {
    text = String(text).trim();
    if (!text) return;
    ws.send({ type: 'CHAT_MSG', text, code, ...(replyTo ? { replyTo } : {}) });
  }, [ws, code]);


  const reactToMessage=useCallback((messageId,emoji)=>ws.send({type:'CHAT_REACTION',messageId,emoji}),[ws]);
  return { messages, sendMessage, reactToMessage, reactions: REACTIONS };
}
