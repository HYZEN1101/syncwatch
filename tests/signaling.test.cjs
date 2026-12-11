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
    assert.ok(host.resumeToken);
    a.send({type:'CHAT_MSG', text:'host message'});
    assert.equal((await a.wait('CHAT_MSG')).self, true);
    b.send({ type: 'JOIN_ROOM', code: host.code, displayName: 'Bob' });
    const guest = await b.wait('ROOM_JOINED');
    assert.equal(guest.peers[0].id, host.peerId);
    assert.equal(guest.chatHistory[0].self, false);
    assert.equal(guest.chatHistory[0].memberId, undefined);
    assert.equal(guest.peers[0].resumeToken, undefined);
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
      replacement.send({ type: 'CREATE_ROOM', previousCode: host.code, displayName: 'Alice', resumeToken: host.resumeToken });
      const resumed = await replacement.wait('ROOM_CREATED');
      assert.equal(resumed.code, host.code);
      assert.deepEqual(resumed.peers.map(p => p.id), [third.peerId]);
      assert.equal(resumed.chatHistory[0].self, true);
      assert.equal(resumed.resumeToken, host.resumeToken);
      // Non-host moderation requests have no effect.
      c.send({type:'ROOM_MODERATE', action:'chat', enabled:false});
      c.send({type:'PING', nonce:'barrier'});
      await c.wait('PONG');
      assert.equal(rooms.get(host.code).chatEnabled, true);
      replacement.send({type:'ROOM_MODERATE', action:'chat', enabled:false});
      await c.wait('ROOM_SETTINGS', m => !m.chatEnabled);
      c.send({type:'CHAT_MSG', text:'blocked'});
      c.send({type:'PING', nonce:'barrier'});
      await c.wait('PONG');
      assert.equal(rooms.get(host.code).chatHistory.length, 1);
      replacement.send({type:'ROOM_MODERATE', action:'voice', enabled:false});
      await c.wait('ROOM_SETTINGS', m => !m.voiceEnabled);
      c.send({type:'VOICE_STATE', voiceJoined:true});
      assert.equal((await replacement.wait('VOICE_STATE', m => m.peerId === third.peerId)).voiceJoined, false);
      replacement.send({type:'ROOM_MODERATE', action:'voice', enabled:true});
      await c.wait('ROOM_SETTINGS', m => m.voiceEnabled);
      replacement.send({type:'ROOM_MODERATE', action:'mute', targetId:third.peerId, enabled:true});
      await c.wait('ROOM_SETTINGS', m => m.hostMuted);
      c.send({type:'VOICE_STATE', voiceJoined:true, voiceMuted:false});
      assert.equal((await replacement.wait('VOICE_STATE', m => m.peerId === third.peerId && m.voiceJoined)).voiceMuted, true);
      replacement.send({type:'ROOM_MODERATE', action:'transfer', targetId:third.peerId});
      await c.wait('ROOM_SETTINGS', m => m.role === 'host');
      await replacement.wait('ROOM_SETTINGS', m => m.role === 'watcher');
      // Old host cannot kick the new host or reclaim ownership by nickname.
      replacement.send({type:'ROOM_MODERATE', action:'kick', targetId:third.peerId});
      replacement.send({type:'PING', nonce:'barrier'});
      await replacement.wait('PONG');
      assert.equal(rooms.get(host.code).peers.size, 2);
      c.send({type:'ROOM_MODERATE', action:'kick', targetId:resumed.peerId});
      await replacement.wait('ROOM_KICKED');
      replacement.send({type:'JOIN_ROOM', code:host.code, displayName:'Alice', resumeToken:host.resumeToken});
      assert.match((await replacement.wait('ERROR')).reason, /expired|removed/);
      // A new member with the same nickname is a separate watcher.
      replacement.send({type:'JOIN_ROOM', code:host.code, displayName:'Carol'});
      const fresh = await replacement.wait('ROOM_JOINED');
      assert.equal(fresh.role, 'watcher');
      assert.equal(fresh.chatHistory[0].self, false);
      c.send({type:"ROOM_MODERATE",action:"chat",enabled:true});
      await replacement.wait("ROOM_SETTINGS",m=>m.chatEnabled);
      assert.ok(fresh.returnToken);
      assert.notEqual(fresh.returnToken,fresh.resumeToken);
      // A voluntary leave keeps authorship, not the old active resume token.
      replacement.send({type:'CHAT_MSG',text:'returning message'});
      const own=await replacement.wait('CHAT_MSG',m=>m.text==='returning message');
      await c.wait('CHAT_MSG',m=>m.id===own.id);
      c.send({type:'CHAT_REACTION',messageId:own.id,emoji:'❤️'});
      const react=await c.wait('CHAT_REACTION',m=>m.messageId===own.id);
      assert.deepEqual(react.reactions,[{emoji:'❤️',count:1,self:true}]);
      assert.deepEqual((await replacement.wait('CHAT_REACTION',m=>m.messageId===own.id)).reactions,[{emoji:'❤️',count:1,self:false}]);
      replacement.send({type:'LEAVE_ROOM'});
      await c.wait('PEER_LEFT',m=>m.peerId===fresh.peerId);
      replacement.send({type:'JOIN_ROOM',code:host.code,displayName:'Carol',resumeToken:fresh.resumeToken});
      assert.match((await replacement.wait('ERROR')).reason,/expired|removed/);
      replacement.send({type:'JOIN_ROOM',code:host.code,displayName:'Carol',returnToken:fresh.returnToken});
      const returned=await replacement.wait('ROOM_JOINED');
      assert.notEqual(returned.resumeToken,fresh.resumeToken);
      const history=returned.chatHistory.find(m=>m.id===own.id);
      assert.equal(history.self,true);
      assert.deepEqual(history.reactions,[{emoji:'❤️',count:1,self:false}]);
      assert.equal(history.memberId,undefined);
      c.send({type:'CHAT_REACTION',messageId:own.id,emoji:'❤️'});
      assert.deepEqual((await c.wait('CHAT_REACTION',m=>m.messageId===own.id)).reactions,[]);
      c.send({type:'ROOM_MODERATE',action:'kick',targetId:returned.peerId});
      await replacement.wait('ROOM_KICKED');
      replacement.send({type:'JOIN_ROOM',code:host.code,displayName:'Carol',returnToken:fresh.returnToken});
      await replacement.wait('ROOM_ADMISSION_PENDING');
      const prompt=await c.wait('ROOM_ADMISSIONS',m=>m.requests.length>0);
      const requestId=prompt.requests[0].id;
      replacement.send({type:'CHAT_MSG',text:'not admitted'});
      replacement.send({type:'ROOM_ADMISSION_DECIDE',requestId,allow:true});
      replacement.send({type:'PING',nonce:'waiting'});
      await replacement.wait('PONG',m=>m.nonce==='waiting');
      assert.equal(rooms.get(host.code).peers.size,1);
      assert.ok(!rooms.get(host.code).chatHistory.some(m=>m.text==='not admitted'));
      c.send({type:'ROOM_ADMISSION_DECIDE',requestId,allow:true});
      const admitted=await replacement.wait('ROOM_JOINED');
      assert.equal(admitted.chatHistory.find(m=>m.id===own.id).self,true);
      assert.equal(admitted.role,'watcher');
      c.send({type:'ROOM_MODERATE',action:'kick',targetId:admitted.peerId});
      await replacement.wait('ROOM_KICKED');
      replacement.send({type:'JOIN_ROOM',code:host.code,displayName:'Carol',returnToken:fresh.returnToken});
      await replacement.wait('ROOM_ADMISSION_PENDING');
      const nextPrompt=await c.wait('ROOM_ADMISSIONS',m=>m.requests.length>0&&m.requests[0].id!==requestId);
      c.send({type:'ROOM_ADMISSION_DECIDE',requestId:nextPrompt.requests[0].id,allow:false});
      assert.match((await replacement.wait('ERROR')).reason,/declined/);
      replacement.send({type:'JOIN_ROOM',code:host.code,displayName:'Carol',returnToken:fresh.returnToken});
      assert.match((await replacement.wait('ERROR')).reason,/declined/);

    } finally { replacement.ws.terminate(); }
  } finally {
    for (const client of [a,b,c]) client.ws.terminate();
    await new Promise(resolve => server.close(resolve));
    wss.close();
    for (const room of rooms.rooms.values()) clearTimeout(room.emptyTimer);
  }
});
