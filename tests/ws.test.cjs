const { test } = require('node:test');
const assert = require('node:assert/strict');

test('room snapshot survives listener gaps and stale reconnect sockets are ignored', async () => {
  const { SyncWatchWS } = await import('../client-react/src/ws.js');
  class FakeSocket {
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 1; this.sent = []; }
    send(message) { this.sent.push(JSON.parse(message)); }
    close() { this.readyState = 3; }
    receive(msg) { this.onmessage({ data: JSON.stringify(msg) }); }
  }
  global.WebSocket = FakeSocket;
  const ws = new SyncWatchWS('ws://first');
  try {
    const first = ws._ws;
    first.onopen();
    first.receive({ type: 'ROOM_JOINED', code: 'ABCDEF', peerId: 'self', peers: [{ id: 'host', voiceJoined: false }] });
    first.receive({ type: 'VOICE_STATE', peerId: 'host', voiceJoined: true, voiceMuted: false });
    assert.equal(ws.roomSnapshot.peers.get('host').voiceJoined, true);
    ws.reconnect('ws://second');
    const second = ws._ws;
    first.onclose();
    first.receive({ type: 'ROOM_CREATED', code: 'STALE', peerId: 'old' });
    assert.equal(ws.roomSnapshot, null);
    second.onopen();
    second.receive({ type: 'ROOM_CREATED', code: 'NEW', peerId: 'new', peers: [] });
    assert.equal(ws.roomSnapshot.code, 'NEW');
    ws.send({ type: 'LEAVE_ROOM' });
    assert.equal(ws.roomSnapshot, null);
    assert.equal(second.sent.at(-1).type, 'LEAVE_ROOM');
  } finally { ws.close(); delete global.WebSocket; }
});

test('first room request uses the pasted server, waits for open, and cannot leak to old socket', async () => {
  const { SyncWatchWS, normalizeServerUrl } = await import('../client-react/src/ws.js');
  class FakeSocket {
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; }
    send(message) { this.sent.push(JSON.parse(message)); }
    close() { this.readyState = 3; }
    open() { this.readyState = 1; this.onopen(); }
    receive(msg) { this.onmessage({data:JSON.stringify(msg)}); }
  }
  global.WebSocket = FakeSocket;
  const ws = new SyncWatchWS('ws://localhost:3000');
  const msg = {type:'JOIN_ROOM',code:'ABCDEF',displayName:'Guest'};
  try {
    const old = ws._ws; old.open();
    const request = ws.requestRoom(' https://friend.ngrok-free.app ',msg);
    const active = ws._ws;
    assert.equal(active.url,'wss://friend.ngrok-free.app/');
    assert.deepEqual(old.sent,[]);
    assert.deepEqual(active.sent,[]);
    await assert.rejects(ws.requestRoom(active.url,msg), /already in progress/);
    old.receive({type:'ERROR',reason:'Room not found'});
    active.open();
    assert.deepEqual(active.sent,[msg]);
    active.receive({type:'ROOM_JOINED',code:'ABCDEF',peerId:'guest',peers:[]});
    assert.equal((await request).peerId,'guest');
    assert.equal(normalizeServerUrl('http://localhost:3000'),'ws://localhost:3000/');
    await assert.rejects(ws.requestRoom('javascript:alert(1)',msg),/valid/);
    const notFound = ws.requestRoom(active.url,msg);
    active.receive({type:'ERROR',reason:'Room not found'});
    await assert.rejects(notFound,/Room not found/);
    const unreachable = ws.requestRoom('wss://unreachable.example',msg);
    ws._ws.onclose();
    await assert.rejects(unreachable,/Could not reach/);
    const timed = ws.requestRoom('wss://slow.example',msg,10);
    const stale = ws._ws;
    await assert.rejects(timed,/timed out/);
    stale.open();
    assert.deepEqual(stale.sent,[]);
    assert.notEqual(ws._ws,stale);
  } finally { ws.close(); delete global.WebSocket; }
});

test('connecting to a real second WebSocket server submits the room request there only', async () => {
  const {SyncWatchWS} = await import('../client-react/src/ws.js');
  const {WebSocket, WebSocketServer} = require('ws');
  const {once} = require('node:events');
  global.WebSocket = WebSocket;
  const local = new WebSocketServer({port:0});
  const host = new WebSocketServer({port:0});
  await Promise.all([once(local,'listening'),once(host,'listening')]);
  const received = [];
  local.on('connection', socket => socket.on('message',value => received.push(['local',JSON.parse(value)])));
  host.on('connection', socket => socket.on('message',value => {
    const request = JSON.parse(value);
    received.push(['host',request]);
    socket.send(JSON.stringify({type:'ROOM_JOINED',code:request.code,peerId:'guest',peers:[]}));
  }));
  const ws = new SyncWatchWS('ws://127.0.0.1:'+local.address().port);
  try {
    await new Promise(resolve=>ws.onStatus(status=>{if(status==='open')resolve();}));
    const msg = {type:'JOIN_ROOM',code:'ABCDEF',displayName:'Guest'};
    const joined = await ws.requestRoom('http://127.0.0.1:'+host.address().port,msg);
    assert.equal(joined.code,'ABCDEF');
    assert.deepEqual(received,[['host',msg]]);
  } finally {
    ws.close();
    for (const server of [local,host]) { for (const socket of server.clients) socket.terminate(); await new Promise(resolve=>server.close(resolve)); }
    delete global.WebSocket;
  }
});
