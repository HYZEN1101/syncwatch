// Accept copied HTTP(S) invites as well as WebSocket addresses.
export function normalizeServerUrl(input) {
  const url = new URL(input.trim());
  if (url.protocol === 'https:') url.protocol = 'wss:';
  if (url.protocol === 'http:') url.protocol = 'ws:';
  if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password || url.hash)
    throw new Error('Enter a valid HTTP(S) or WS(S) server address.');
  return url.href;
}

export class SyncWatchWS {
  constructor(url, autoConnect = true) {
    this._url = url;
    this._handlers = {};
    this._queue = [];
    this._ws = null;
    this._status = 'connecting';
    this._statusCbs = [];
    this._timer = null;
    this.roomSnapshot = null;
    if (autoConnect) this._connect();
  }

  start() { if (!this._ws) this._connect(); }

  _connect() {
    clearTimeout(this._timer);
    this._setStatus('connecting');
    let socket;
    try { socket = new WebSocket(this._url); }
    catch { this._timer = setTimeout(() => this._connect(), 3000); return; }
    this._ws = socket;
    socket.onopen = () => {
      if (this._ws !== socket) return;
      this._setStatus('open');
      this._queue.splice(0).forEach(m => socket.send(m));
    };
    socket.onmessage = (e) => {
      if (this._ws !== socket) return;
      let msg; try { msg = JSON.parse(e.data); } catch { return; }
      this._updateRoom(msg);
      (this._handlers[msg.type] || []).forEach(fn => fn(msg));
    };
    socket.onclose = () => {
      if (this._ws !== socket) return;
      this._resetRoom();
      this._setStatus('closed');
      this._timer = setTimeout(() => this._connect(), 2000);
    };
    socket.onerror = () => {};
  }

  // Bind a lobby action to the address actually entered, not the previous socket.
  // Never replay a create/join after an ambiguous disconnect.
  requestRoom(address, message, timeoutMs = 15000) {
    let target;
    try { target = normalizeServerUrl(address); }
    catch { return Promise.reject(new Error('Enter a valid HTTP(S) or WS(S) server address.')); }
    if (this._roomRequest) return Promise.reject(new Error('A room request is already in progress.'));
    let current;
    try { current = normalizeServerUrl(this._url); } catch {}
    if (current !== target || this.status === 'closed') this.reconnect(target);
    return new Promise((resolve, reject) => {
      let sent = false;
      let done = false;
      const finish = (error, reply) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        offStatus(); offCreated(); offJoined(); offError(); offPending();
        this._roomRequest = null;
        if (error) reject(error); else resolve(reply);
      };
      const offCreated = this.on('ROOM_CREATED', msg => { if (sent) finish(null,msg); });
      const offJoined = this.on('ROOM_JOINED', msg => { if (sent) finish(null,msg); });
      const offError = this.on('ERROR', msg => { if (sent) finish(new Error(msg.reason || 'Room request failed.')); });
      const sendWhenOpen = status => {
        if (status === 'closed') {
          finish(new Error(sent ? 'Connection lost during room request. Please try again.' : 'Could not reach that server. Check the tunnel address and host connection.'));
        } else if (status === 'open' && !sent) {
          sent = true;
          try { this._ws.send(JSON.stringify(message)); }
          catch { finish(new Error('Connection lost. Please try again.')); }
        }
      };
      const offStatus = this.onStatus(sendWhenOpen, false);
      function timeout() {
        finish(new Error(sent ? 'Server did not respond. Please try again.' : 'Connection timed out. Check the tunnel address and host connection.'));
        // Retire the socket so a late success cannot change room state.
        retire();
      }
      const retire = ()=>this.reconnect(target);
      let timer=setTimeout(timeout,timeoutMs);
      const offPending=this.on('ROOM_ADMISSION_PENDING',()=>{if(sent){clearTimeout(timer);timer=setTimeout(timeout,60000);}});
      this._roomRequest = true;
      sendWhenOpen(this.status);
    });
  }

  _resetRoom() {
    this.roomSnapshot = null;
    this._joinedOnThisConnection = false;
  }

  // Maintain the live snapshot even between Lobby unmount and Room mount.
  _updateRoom(msg) {
    if (msg.type === 'ROOM_JOINED' || msg.type === 'ROOM_CREATED') {
      this.roomSnapshot = { code: msg.code, peerId: msg.peerId, iceServers: msg.iceServers, role: msg.role, admissions:msg.admissions||[], chatEnabled: msg.chatEnabled !== false, voiceEnabled: msg.voiceEnabled !== false, hostMuted: !!msg.hostMuted, whimsyEnabled: msg.whimsyEnabled,
        peers: new Map((msg.peers || []).map(p => [p.id, p])) };
    } else if (this.roomSnapshot) {
      if (msg.type === 'ROOM_KICKED') { this._resetRoom(); return; }
      if(msg.type==='ROOM_ADMISSIONS')this.roomSnapshot.admissions=msg.requests||[];
      if (msg.type === 'ROOM_SETTINGS') {
        Object.assign(this.roomSnapshot, { role: msg.role, chatEnabled: msg.chatEnabled, voiceEnabled: msg.voiceEnabled,
          hostMuted: msg.hostMuted, peers: new Map(msg.peers.map(p => [p.id, p])) });
      }
      const peers = this.roomSnapshot.peers;
      if (msg.type === 'PEER_LATENCY' && peers.has(msg.peerId)) peers.get(msg.peerId).latencyMs = msg.latencyMs;
      if (msg.type === 'PEER_JOINED') peers.set(msg.peerId, { ...msg, id: msg.peerId });
      if (msg.type === 'PEER_LEFT') peers.delete(msg.peerId);
      if (msg.type === 'VOICE_STATE' && peers.has(msg.peerId)) {
        Object.assign(peers.get(msg.peerId), { voiceJoined: msg.voiceJoined, voiceMuted: msg.voiceMuted });
      }
    }
  }

  reconnect(newUrl) {
    if (newUrl) this._url = newUrl;
    this.close();
    this._connect();
  }

  close() {
    clearTimeout(this._timer);
    const old = this._ws;
    this._ws = null;
    this._queue = [];
    this._resetRoom();
    old?.close();
    this._setStatus('closed');
  }

  _setStatus(s) {
    this._status = s;
    this._statusCbs.forEach(fn => fn(s));
  }

  onStatus(fn, immediate = true) {
    this._statusCbs.push(fn);
    if (immediate) fn(this._status);
    return () => { this._statusCbs = this._statusCbs.filter(f => f !== fn); };
  }

  on(type, fn) {
    if (!this._handlers[type]) this._handlers[type] = [];
    this._handlers[type].push(fn);
    return () => { this._handlers[type] = this._handlers[type].filter(f => f !== fn); };
  }

  send(obj) {
    const str = JSON.stringify(obj);
    if (this._ws?.readyState === WebSocket.OPEN) this._ws.send(str);
    else if (['CREATE_ROOM', 'JOIN_ROOM'].includes(obj.type)) this._queue.push(str);
    if (obj.type === 'LEAVE_ROOM') { this._queue = []; this._resetRoom(); }
  }

  get status() { return this._status; }
}
