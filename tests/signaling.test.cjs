const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket } = require('ws');
const { server, rooms, wss } = require('../server');

function connect(url) {
  const ws = new WebSocket(url);
  const inbox = [];
  ws.on('message', raw => inbox.push(JSON.parse(raw)));
  const wait = async (type, predicate = () => true) => {
    for (let i = 0; i < 200; i++) {
      const index = inbox.findIndex(m => m.type === type && predicate(m));
      if (index !== -1) return inbox.splice(index, 1)[0];
      await new Promise(r => setTimeout(r, 10));
    }
    throw new Error('Timed out waiting for ' + type);
  };
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve({ ws, inbox, wait, send: msg => ws.send(JSON.stringify(msg)) }));
    ws.once('error', reject);
  });
}

test('real WebSocket room snapshots, opt-in signaling, mute and leave', async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'ws://127.0.0.1:' + server.address().port;
  const a = await connect(url);
  const b = await connect(url);
  const c = await connect(url);
  try {
    a.ws.send('null'); // valid JSON but not a message; must not crash
    a.send({ type: 'CREATE_ROOM', displayName: 'Alice' });
    const host = await a.wait('ROOM_CREATED');
    assert.deepEqual(host.peers, []);
    assert.ok(host.iceServers.length);
    b.send({ type: 'JOIN_ROOM', code: host.code, displayName: 'Bob' });
    const guest = await b.wait('ROOM_JOINED');
    assert.equal(guest.peers[0].id, host.peerId);
    await a.wait('PEER_JOINED');
    a.send({ type: 'VOICE_STATE', voiceJoined: true });
    await b.wait('VOICE_STATE', m => m.voiceJoined);
    const offer = { type: 'offer', sdp: { type: 'offer', sdp: 'test' } };
    a.send({ type: 'VOICE_SIGNAL', targetId: guest.peerId, signal: offer });
    b.send({ type: 'VOICE_STATE', voiceJoined: true });
    await a.wait('VOICE_STATE', m => m.voiceJoined);
    assert.equal(b.inbox.some(m => m.type === 'VOICE_SIGNAL'), false, 'no signal before both opt in');
    a.send({ type: 'VOICE_SIGNAL', targetId: guest.peerId, signal: offer });
    const forwarded = await b.wait('VOICE_SIGNAL');
    assert.deepEqual(forwarded.signal, offer);
    assert.equal(forwarded.fromId, host.peerId);
    b.send({ type: 'VOICE_SIGNAL', targetId: host.peerId, signal: { type: 'ice', candidate: { candidate: 'test' } } });
    assert.equal((await a.wait('VOICE_SIGNAL')).signal.type, 'ice');

    c.send({ type: 'JOIN_ROOM', code: host.code, displayName: 'Carol' });
    const third = await c.wait('ROOM_JOINED');
    assert.ok(third.peers.every(p => p.voiceJoined));
    b.send({ type: 'VOICE_STATE', voiceJoined: true, voiceMuted: true });
    assert.equal((await a.wait('VOICE_STATE', m => m.peerId === guest.peerId)).voiceMuted, true);
    b.send({ type: 'VOICE_STATE', voiceJoined: false });
    assert.equal((await a.wait('VOICE_STATE', m => m.peerId === guest.peerId)).voiceJoined, false);
    b.send({ type: 'LEAVE_ROOM' });
    assert.equal((await a.wait('PEER_LEFT')).peerId, guest.peerId);
    // Host disconnect with a watcher still present must preserve the room.
    a.ws.terminate();
    await c.wait('PEER_LEFT', m => m.peerId === host.peerId);
    const replacement = await connect(url);
    try {
      replacement.send({ type: 'CREATE_ROOM', previousCode: host.code, displayName: 'Alice' });
      const resumed = await replacement.wait('ROOM_CREATED');
      assert.equal(resumed.code, host.code);
      assert.deepEqual(resumed.peers.map(p => p.id), [third.peerId]);
    } finally { replacement.ws.terminate(); }
  } finally {
    for (const client of [a,b,c]) client.ws.terminate();
    await new Promise(resolve => server.close(resolve));
    wss.close();
    for (const room of rooms.rooms.values()) clearTimeout(room.emptyTimer);
  }
});
