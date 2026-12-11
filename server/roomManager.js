const { randomUUID, randomInt } = require('crypto');
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const GRACE_PERIOD_MS = 180000;
const CHAT_HISTORY_LIMIT = 50;

class RoomManager {
  constructor() { this.rooms = new Map(); }
  create(ws, name, whimsyEnabled = false) {
    let code;
    do { code = Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join(''); }
    while (this.rooms.has(code));
    const room = { peers: new Set(), members: new Map(), returning: new Map(), admissions: new Map(), host: null, hostMember: null,
      emptyTimer: null, streamUrl: null, chatHistory: [], lastVideoState: null, whimsyEnabled,
      chatEnabled: true, voiceEnabled: true };
    this.rooms.set(code, room);
    const member = this.newMember(room, name, 'host');
    room.hostMember = member;
    this.attach(room, code, ws, member);
    return code;
  }
  newMember(room, name, role = 'watcher') {
    const member = { id: randomUUID(), token: randomUUID(), returnToken:randomUUID(), kicked:false, name: name.trim().slice(0, 60), role, hostMuted: false };
    room.members.set(member.token, member);
    room.returning.set(member.returnToken,member);
    return member;
  }
  attach(room, code, ws, member) {
    clearTimeout(room.emptyTimer);
    room.emptyTimer = null;
    Object.assign(ws, { id: randomUUID(), roomCode: code, member, displayName: member.name,
      role: member.role, hasControl: false, voiceJoined: false, voiceMuted: false, latencyMs: null });
    room.peers.add(ws);
    if (member.role === 'host') room.host = ws;
  }
  join(code, ws, name, token, returnToken, admitted=false) {
    const room = this.rooms.get(code);
    if (!room) return { ok: false, reason: 'Room not found' };
    let member = token ? room.members.get(token) : null;
    if (!token && returnToken) {
      member=room.returning.get(returnToken);
      if(!member)return {ok:false,reason:'Saved room identity expired. Clear it and join again.'};
      if([...room.peers].some(p=>p.member===member))return {ok:false,reason:'This room identity is already connected.'};
      if(member.kicked && !admitted){
        if(member.denyUntil>Date.now())return {ok:false,reason:'Host declined your rejoin request. Please wait before requesting again.'};
        return {ok:false,admission:true,member};
      }
    }
    if (token && !member) return { ok: false, reason: 'Room session expired or removed. Join again from the lobby.' };
    const stale = member && [...room.peers].find(p => p.member === member);
    if (!stale && room.peers.size >= 10) return { ok: false, reason: 'Room full' };
    if (!member && room.returning.size >= 100) {
      // Only evict old offline non-host identities; keep active tokens and the host.
      const old = [...room.returning.values()].find(m => m !== room.hostMember && !m.kicked && ![...room.peers].some(p => p.member === m));
      if (!old) return { ok: false, reason: 'Room full' };
      room.members.delete(old.token); room.returning.delete(old.returnToken);
    }
    let staleEvictedId = null;
    if (stale && stale !== ws) {
      staleEvictedId = stale.id;
      room.peers.delete(stale);
      stale.roomCode = null;
      stale.terminate();
    }
    if(member && !token) {
      // A return credential is not a resume credential: rotate the latter,
      // retaining chat authorship but never returning a revoked socket token.
      room.members.delete(member.token);
      member.token=randomUUID(); member.kicked=false; member.denyUntil=0;
      room.members.set(member.token,member);
    }
    this.attach(room, code, ws, member || this.newMember(room, name));
    return { ok: true, staleEvictedId };
  }
  transfer(room, target) {
    if (!target || !room.peers.has(target)) return false;
    if (room.hostMember) room.hostMember.role = 'watcher';
    if (room.host && room.peers.has(room.host)) room.host.role = 'watcher';
    target.member.role = target.role = 'host';
    target.member.hostMuted = false;
    room.host = target;
    room.hostMember = target.member;
    return true;
  }
  leave(code, ws, preserveHost = false, kicked = false) {
    const room = this.rooms.get(code);
    if (!room) return;
    room.peers.delete(ws);
    if (room.host === ws) {
      room.host = null;
      if (!preserveHost && room.peers.size) this.transfer(room, [...room.peers][0]);
    }
    if (!preserveHost && ws.member) {
      room.members.delete(ws.member.token);
      if(kicked){ws.member.kicked=true;ws.member.role='watcher';ws.member.denyUntil=0;}
    }
    if (!room.peers.size) {
      clearTimeout(room.emptyTimer);
      room.emptyTimer = setTimeout(() => { if (!room.peers.size) this.rooms.delete(code); }, GRACE_PERIOD_MS);
      room.emptyTimer.unref?.();
    }
  }
  setStreamUrl(code, url) { const room = this.get(code); if (room) room.streamUrl = url; }
  setWhimsyEnabled(code, enabled) { const room = this.get(code); if (room) room.whimsyEnabled = enabled; }
  setVideoState(code, state, currentTime, timestamp) { const room = this.get(code); if (room) room.lastVideoState = { state, currentTime, timestamp }; }
  addChatMessage(code, payload) {
    const room = this.get(code);
    if (room) { room.chatHistory.push(payload); if (room.chatHistory.length > CHAT_HISTORY_LIMIT) room.chatHistory.shift(); }
  }
  get(code) { return this.rooms.get(code); }
}
module.exports = { RoomManager };
