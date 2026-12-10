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
