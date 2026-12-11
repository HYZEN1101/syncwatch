import { useState, useEffect, useRef } from 'react';
import { session } from '../session';
import { normalizeServerUrl } from '../ws';
import { rememberRoomIdentity,savedRoomIdentity,forgetRoomIdentity } from '../roomIdentity';
import { HelpTour } from '../components/HelpTour';
import { ThemeSwitcher } from '../components/ThemeSwitcher';
import { isWhimsyEnabled } from '../whimsy';

function FloralDeco() {
  const items = [
    { icon:'local_florist', top:'12%', left:'8%',  size:28, delay:'0s',   cls:'float-deco' },
    { icon:'eco',           top:'70%', left:'5%',  size:22, delay:'2.5s', cls:'float-deco secondary' },
    { icon:'local_florist', top:'25%', right:'6%', size:24, delay:'1.2s', cls:'float-deco spin secondary' },
    { icon:'eco',           top:'80%', right:'8%', size:26, delay:'3.8s', cls:'float-deco' },
    { icon:'local_florist', top:'50%', left:'3%',  size:18, delay:'5s',   cls:'float-deco' },
    { icon:'spa',           top:'15%', right:'20%',size:20, delay:'0.8s', cls:'float-deco secondary' },
    { icon:'spa',           top:'85%', left:'25%', size:16, delay:'4.2s', cls:'float-deco spin' },
    { icon:'local_florist', top:'40%', right:'3%', size:20, delay:'6s',   cls:'float-deco' },
  ];
  return (
    <>
      {items.map((it, i) => (
        <span key={i} className={`material-symbols-outlined ${it.cls}`}
          style={{
            top: it.top, left: it.left, right: it.right,
            fontSize: it.size,
            animationDelay: it.delay,
            animationDuration: `${6 + i * 1.3}s`,
          }}
        >{it.icon}</span>
      ))}
    </>
  );
}

function ConnPill({ status, host }) {
  const map = {
    open:       { dot:'#22c55e', label:'Connected',    bg:'rgba(34,197,94,0.09)',  color:'var(--color-quality-good)', border:'rgba(34,197,94,0.25)' },
    connecting: { dot:'#f59e0b', label:'Connecting…',  bg:'rgba(245,158,11,0.09)', color:'var(--color-quality-fair)', border:'rgba(245,158,11,0.25)' },
    closed:     { dot:'#ef4444', label:'Disconnected', bg:'rgba(239,68,68,0.09)',  color:'var(--color-quality-weak)', border:'rgba(239,68,68,0.25)' },
  };
  const cfg = map[status] || map.connecting;
  return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center' }}>
      <div style={{ display:'flex', alignItems:'center', gap:7, padding:'5px 14px', borderRadius:9999, background:cfg.bg, border:`1px solid ${cfg.border}`, fontSize:11, fontWeight:700, color:cfg.color }}>
        <span style={{ width:7, height:7, borderRadius:'50%', background:cfg.dot, flexShrink:0, animation: status==='connecting' ? 'pulse-dot 1s ease-in-out infinite' : 'none', display:'block' }} />
        {cfg.label}
        {status==='open' && host && <span style={{ opacity:0.55, fontWeight:500, marginLeft:3 }}>· {host}</span>}
      </div>
    </div>
  );
}

function CopyBtn({ text, label='Copy' }) {
  const [copied, setCopied] = useState(false);
  function copy() { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); }
  return (
    <button onClick={copy} style={{ fontSize:11, padding:'4px 10px', background:'rgba(167,46,74,0.10)', border:'1px solid rgba(167,46,74,0.18)', borderRadius:6, color:'var(--color-primary)', cursor:'pointer', fontWeight:700, transition:'all 0.15s', flexShrink:0 }}
      onMouseEnter={e => e.currentTarget.style.background='rgba(167,46,74,0.18)'}
      onMouseLeave={e => e.currentTarget.style.background='rgba(167,46,74,0.10)'}
    >{copied ? '✓ Copied!' : label}</button>
  );
}

export function Lobby({ ws, onJoined }) {
  const [name,       setName]       = useState('');
  const [code,       setCode]       = useState('');
  const [serverUrl,  setServerUrl]  = useState(ws._url);
  const [connStatus, setConnStatus] = useState(ws._status);
  const [error,      setError]      = useState('');
  const [pending, setPending] = useState(false);
  const [waitingApproval,setWaitingApproval]=useState(false);
  useEffect(()=>ws.on('ROOM_ADMISSION_PENDING',()=>setWaitingApproval(true)),[ws]);
  const pendingRef = useRef(false);
  const [shareUrl,   setShareUrl]   = useState(null);
  const [lanIP,      setLanIP]      = useState('');
  const [tunnelUrl,  setTunnelUrl]  = useState('');
  const [tunnelInfo, setTunnelInfo] = useState(null); // { provider, warning? } from the last startTunnel() call
  const [tunneling,  setTunneling]  = useState(false);
  const [showTunnelSettings, setShowTunnelSettings] = useState(false);
  const [networkOpen, setNetworkOpen] = useState(false);
  const [showTour, setShowTour] = useState(false);
  const tunnelSettingsRef = useRef(null);

  useEffect(() => {
    if (!showTunnelSettings) return;
    function onDocClick(e) {
      if (tunnelSettingsRef.current && !tunnelSettingsRef.current.contains(e.target)) setShowTunnelSettings(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [showTunnelSettings]);
  const [ngrokToken, setNgrokTokenInput] = useState('');
  const [ngrokTokenSaved, setNgrokTokenSaved] = useState(false);

  // Sync conn status
  useEffect(() => ws.onStatus(s => setConnStatus(s)), [ws]);

  // Fetch tunnel/LAN config
  useEffect(() => {
    if (window.syncwatch) {
      window.syncwatch.getLanIP().then(ip => ip && setLanIP(ip));
      window.syncwatch.getTunnelUrl().then(info => {
        if (info && info.url) { setTunnelUrl(info.url); setTunnelInfo(info); }
      });
      window.syncwatch.getNgrokToken().then(t => t && setNgrokTokenInput(t));
    } else {
      fetch('/_syncwatch/config').then(r=>r.json()).then(cfg => { if (cfg.publicUrl) setShareUrl(cfg.publicUrl); }).catch(()=>{});
    }
  }, []);

  function handleReconnect() {
    if (pendingRef.current) return;
    try { ws.reconnect(normalizeServerUrl(serverUrl)); setError(''); }
    catch { setError('Enter a valid HTTP(S) or WS(S) server address.'); }
  }
  async function handleTunnel() {
    if (!window.syncwatch || tunneling) return;
    setTunneling(true); setError('');
    try {
      const info = await window.syncwatch.startTunnel();
      if (!info?.url) { setError(info?.error || 'Could not start ngrok.'); return; }
      setTunnelInfo(info); setTunnelUrl(info.url);
      // Hosts connect locally, friends use the shared public link.
      const local = normalizeServerUrl(window.location.origin);
      setServerUrl(local); ws.reconnect(local);
    } catch { setError('Could not start ngrok. Check Tunnel Settings and try again.'); }
    finally { setTunneling(false); }
  }
  async function saveNgrokToken() {
    if (!window.syncwatch) return;
    try {
      const result = await window.syncwatch.setNgrokToken(ngrokToken.trim());
      if (!result?.ok) { setError(result?.error || 'Could not save token.'); return; }
      setError(''); setNgrokTokenSaved(true);
      setTimeout(() => setNgrokTokenSaved(false), 2000);
    } catch { setError('Could not save token.'); }
  }
  async function submitRoom(join) {
    if (pendingRef.current || tunneling) return;
    const displayName = name.trim();
    if (!displayName) { setError('Enter your name first.'); return; }
    if (join && code.trim().length !== 6) { setError('Enter the six-character room code.'); return; }
    pendingRef.current = true; setPending(true); setError('');
    try {
      const msg = await ws.requestRoom(serverUrl, join
        ? { type:'JOIN_ROOM', code:code.trim().toUpperCase(), displayName, returnToken:savedRoomIdentity(serverUrl,code.trim().toUpperCase()) }
        : { type:'CREATE_ROOM', displayName, whimsyEnabled:isWhimsyEnabled() });
      rememberRoomIdentity(ws._url,msg.code,msg.returnToken);
      session.set('sw_role',msg.role || (msg.type === 'ROOM_CREATED' ? 'host' : 'watcher'));
      session.set('sw_code',msg.code);
      session.set('sw_resume_token',msg.resumeToken || '');
      session.set('sw_id',msg.peerId); session.set('sw_name',displayName);
      session.set('sw_server',ws._url);
      session.set('sw_initial_peers',JSON.stringify(msg.peers || []));
      session.set('sw_initial_stream_url',msg.streamUrl || '');
      session.set('sw_initial_chat',JSON.stringify(msg.chatHistory || []));
      session.set('sw_initial_video_state',JSON.stringify(msg.lastVideoState || null));
      ws._joinedOnThisConnection = true;
      onJoined();
    } catch (err) { setError(err.message); if(err.message.includes('Saved room identity expired'))forgetRoomIdentity(serverUrl,code.trim().toUpperCase()); }
    finally { pendingRef.current = false; setPending(false);setWaitingApproval(false); }
  }
  const createRoom = () => submitRoom(false);
  const joinRoom = () => submitRoom(true);

  const hostPart = ws._url.replace(/^wss?:\/\//,'').split('/')[0];
  const wssTunnel = tunnelUrl ? tunnelUrl.replace('https://','wss://').replace('http://','ws://') : '';

  return (
    <div style={{ height:'100vh', display:'flex', alignItems:'center', justifyContent:'center', padding:'24px 16px', position:'relative', overflow:'hidden' }}>
      <div className="floral-bg" />
      <div className="blob-tl" /><div className="blob-br" /><div className="blob-tr" />
      <FloralDeco />

      {/* maxHeight here — not just on the card below — matters for the
          flexbox overflow trick to work: a flex child's overflow:auto only
          properly kicks in once its flex container itself has a real
          height constraint to shrink against. */}
      <main style={{ position:'relative', zIndex:10, width:'100%', maxWidth:420, maxHeight:'calc(100vh - 48px)', display:'flex' }}>
        {/* The single-window requirement: this used to be minHeight:100vh
            on the OUTER div, which is a floor, not a ceiling — once
            content grew past the viewport (e.g. an error message
            appearing), the whole page silently scrolled with no visual
            cue anything was below the fold, which is exactly how a missed
            field's error ended up invisible until a manual scroll. Now the
            outer container is a hard height:100vh, and THIS card is the
            scroll boundary instead — if content ever still doesn't fit
            (a very short window), it scrolls within this visibly-bounded
            card, not the whole page silently. */}
        <div className="glass-card" style={{ borderRadius:20, padding:20, display:'flex', flexDirection:'column', gap:10, width:'100%', overflowY: showTour ? 'hidden' : 'auto' }}>

          {/* Logo */}
          <header style={{ textAlign:'center', paddingBottom:4, position:'relative' }}>
            <button onClick={() => setShowTour(true)} title="Show me around"
              style={{ position:'absolute', top:-6, right:-6, background:'none', border:'none', cursor:'pointer', color:'var(--color-outline)', display:'flex', padding:6, borderRadius:'50%', transition:'all 0.15s' }}
              onMouseEnter={e=>{e.currentTarget.style.color='var(--color-primary)';e.currentTarget.style.background='rgba(167,46,74,0.08)';}}
              onMouseLeave={e=>{e.currentTarget.style.color='var(--color-outline)';e.currentTarget.style.background='none';}}
            >
              <span className="material-symbols-outlined" style={{ fontSize:20 }}>help</span>
            </button>
            <div className="font-logo" style={{ fontSize:28, color:'var(--color-primary)', display:'flex', alignItems:'center', justifyContent:'center', lineHeight:1 }}>
              SyncWatch
            </div>
            <p style={{ margin:'6px 0 0', fontSize:12, color:'var(--color-on-surface-variant)', letterSpacing:'0.01em' }}>Watch together, anywhere.</p>
          </header>

          {/* Conn status */}
          <div id="tour-conn-pill">
            <ConnPill status={connStatus} host={connStatus==='open' ? hostPart : null} />
          </div>

          {/* Internet tunnel — now the prominent, always-visible default.
              Previously this lived behind a collapsed "Connect with a
              friend" toggle alongside the LAN option, to keep the lobby
              compact — but tunnel (not LAN) is actually the common case
              for friends on different networks, so it shouldn't need an
              extra click to even see. The LAN option is now the
              secondary, tucked-away one instead (see below), since it's
              the less common case here. */}
          {window.syncwatch && (
            <div className="info-box info-box-secondary" id="tour-tunnel-box">
              <div style={{ color:'var(--color-on-surface-variant)', fontSize:11, marginBottom:7, display:'flex', alignItems:'center', justifyContent:'space-between', gap:5 }}>
                <span style={{ display:'flex', alignItems:'center', gap:5 }}>
                  <span className="material-symbols-outlined" style={{ fontSize:14 }}>travel_explore</span> Internet link — share with friends:
                </span>
                <div ref={tunnelSettingsRef} style={{ position:'relative' }}>
                  <button onClick={() => setShowTunnelSettings(s => !s)} title="Tunnel settings"
                    style={{ background:'none', border:'none', cursor:'pointer', color:'var(--color-on-surface-variant)', display:'flex', padding:0 }}>
                    <span className="material-symbols-outlined" style={{ fontSize:15 }}>settings</span>
                  </button>
                  {/* Floating popover instead of an inline-expanding
                      panel — settings shouldn't cost layout height just
                      for existing, only while actually open, and even
                      then it shouldn't push anything else around
                      underneath it. */}
                  {showTunnelSettings && (
                    <div className="glass-card" style={{ position:'absolute', top:'calc(100% + 8px)', right:0, zIndex:60, width:250, padding:12, borderRadius:12 }}>
                      <p style={{ margin:'0 0 6px', fontSize:10.5, color:'var(--color-on-surface-variant)', lineHeight:1.5 }}>
                        A free <a href="https://dashboard.ngrok.com/get-started/your-authtoken" target="_blank" rel="noreferrer" style={{ color:'var(--color-secondary)' }}>ngrok authtoken</a> gives
                        friends a link that works on their very first join — one-time setup, only you (the host) ever need it.
                      </p>
                      <div style={{ display:'flex', gap:6 }}>
                        <input className="sw-input" type="password" value={ngrokToken}
                          onChange={e => setNgrokTokenInput(e.target.value)}
                          placeholder="Paste ngrok authtoken"
                          style={{ flex:1, padding:'7px 10px', fontSize:11, borderRadius:8 }} />
                        <button onClick={saveNgrokToken}
                          style={{ padding:'7px 12px', background:'rgba(129,75,127,0.12)', border:'1.5px solid rgba(129,75,127,0.25)', borderRadius:8, color:'var(--color-secondary)', cursor:'pointer', fontWeight:700, fontSize:11, flexShrink:0 }}>
                          {ngrokTokenSaved ? '✓' : 'Save'}
                        </button>
                      </div>
                      <p style={{ margin:'6px 0 0', fontSize:9.5, color:'var(--color-outline)' }}>
                        Save before activating the internet link. Only ngrok is supported. Restart the app before changing an active tunnel token.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {wssTunnel
                ? <>
                    <div style={{ display:'flex', gap:6, alignItems:'center' }}>
                      <code style={{ flex:1, fontSize:11, color:'var(--color-secondary)', background:'rgba(129,75,127,0.08)', padding:'5px 9px', borderRadius:7, wordBreak:'break-all' }}>{wssTunnel}</code>
                      <CopyBtn text={wssTunnel} />
                    </div>
                    <p style={{ margin:'6px 0 0', fontSize:10, color:'var(--color-on-surface-variant)' }}>
                      via ngrok
                    </p>
                    {tunnelInfo?.warning && (
                      <p style={{ margin:'4px 0 0', fontSize:10, color:'var(--color-warning)', background:'rgba(200,140,0,0.08)', padding:'6px 8px', borderRadius:6 }}>
                        ⚠ {tunnelInfo.warning}
                      </p>
                    )}
                  </>
                : <button onClick={handleTunnel} disabled={tunneling || pending}
                    style={{ padding:'8px 16px', background:'var(--color-secondary)', color:'var(--color-on-secondary)', border:'none', borderRadius:8, fontSize:12, fontWeight:700, cursor:tunneling?'not-allowed':'pointer', opacity:tunneling?0.6:1, transition:'all 0.2s', width:'100%' }}>
                    {tunneling ? '⏳ Starting tunnel…' : '▶ Activate internet link'}
                  </button>
              }

              {/* Same-Wi-Fi is the secondary/less common case here — a
                  small tucked-away toggle instead of its own always-open
                  box, so it doesn't compete for space with the tunnel
                  link above. */}
              {lanIP && (
                <div style={{ marginTop:8, paddingTop:8, borderTop:'1px solid rgba(129,75,127,0.12)' }} id="tour-lan-toggle">
                  <button onClick={() => setNetworkOpen(o => !o)}
                    style={{ display:'flex', alignItems:'center', gap:5, background:'none', border:'none', cursor:'pointer', color:'var(--color-on-surface-variant)', fontSize:10.5, padding:0 }}>
                    <span className="material-symbols-outlined" style={{ fontSize:13 }}>wifi</span>
                    Same Wi-Fi as your friend instead?
                    <span className="material-symbols-outlined" style={{ fontSize:14, transform: networkOpen ? 'rotate(180deg)' : 'none', transition:'transform 0.2s' }}>expand_more</span>
                  </button>
                  {networkOpen && (
                    <div style={{ display:'flex', gap:6, alignItems:'center', marginTop:6 }} id="tour-lan-box">
                      <code style={{ flex:1, fontSize:11, color:'var(--color-primary)', background:'rgba(167,46,74,0.08)', padding:'5px 9px', borderRadius:7 }}>ws://{lanIP}:3000</code>
                      <CopyBtn text={`ws://${lanIP}:3000`} />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Share (web build only) */}
          {shareUrl && (
            <div className="info-box info-box-primary">
              <div style={{ fontWeight:700, color:'var(--color-primary)', marginBottom:7, display:'flex', alignItems:'center', gap:6 }}>
                <span className="material-symbols-outlined" style={{ fontSize:15 }}>public</span> Share with friends:
              </div>
              <div style={{ display:'flex', gap:6, alignItems:'center' }}>
                <input className="sw-input" readOnly value={shareUrl} onClick={e=>e.target.select()} style={{ fontSize:11, padding:'6px 10px' }} />
                <CopyBtn text={shareUrl} />
              </div>
            </div>
          )}

          {/* Server + reconnect */}
          <div style={{ display:'flex', flexDirection:'column', gap:5 }} id="tour-server-address">
            <div style={{ display:'flex', gap:6 }}>
              <input className="sw-input" value={serverUrl} disabled={pending} onChange={e=>setServerUrl(e.target.value)}
                onKeyDown={e=>e.key==='Enter'&&(code.trim() ? joinRoom() : handleReconnect())}
                placeholder="ws://localhost:3000"
                style={{ flex:1, padding:'8px 12px', fontSize:12, borderRadius:9 }} />
              <button onClick={handleReconnect} disabled={pending} title="Reconnect"
                style={{ padding:'8px 14px', background:'rgba(167,46,74,0.09)', border:'1.5px solid rgba(167,46,74,0.2)', borderRadius:9, color:'var(--color-primary)', cursor:'pointer', fontWeight:800, fontSize:16, flexShrink:0, transition:'all 0.2s' }}
                onMouseEnter={e=>e.currentTarget.style.background='rgba(167,46,74,0.16)'}
                onMouseLeave={e=>e.currentTarget.style.background='rgba(167,46,74,0.09)'}
              >↺</button>
            </div>
            <p style={{ margin:0, fontSize:10, color:'var(--color-outline)', paddingLeft:2 }}>This is which SyncWatch server you're connected to — paste a friend's tunnel or LAN link here to join their room instead of your own.</p>
          </div>

          {/* Name */}
          <div style={{ display:'flex', flexDirection:'column', gap:6 }} id="tour-name-field">
            <label style={{ fontSize:13, fontWeight:700, color:'var(--color-on-surface-variant)', paddingLeft:2, display:'flex', alignItems:'center', gap:5 }}>
              <span className="material-symbols-outlined" style={{ fontSize:15 }}>person</span> Your name
            </label>
            <input className="sw-input" value={name} disabled={pending} onChange={e=>setName(e.target.value)}
              placeholder="Enter your nickname" onKeyDown={e=>e.key==='Enter'&&(code.trim() ? joinRoom() : createRoom())} />
          </div>

          {/* Join */}
          <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
            <div style={{ display:'flex', flexDirection:'column', gap:6 }} id="tour-code-field">
              <label style={{ fontSize:13, fontWeight:700, color:'var(--color-on-surface-variant)', paddingLeft:2, display:'flex', alignItems:'center', gap:5 }}>
                <span className="material-symbols-outlined" style={{ fontSize:15 }}>tag</span> Room code
              </label>
              <input className="sw-input room-code-input" value={code} disabled={pending}
                onChange={e=>setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,''))}
                placeholder="ABCDEF" maxLength={6} onKeyDown={e=>e.key==='Enter'&&joinRoom()} />
            </div>
            <button className="btn-secondary" onClick={joinRoom} disabled={pending || tunneling} id="tour-join-btn">{pending ? waitingApproval ? 'Waiting for host approval…' : 'Connecting / requesting…' : 'Join room'}</button>
          </div>

          <button className="btn-primary" onClick={createRoom} disabled={pending || tunneling} id="tour-create-btn">
            Create room <span style={{ fontSize:15 }}>✦</span>
          </button>

          {/* Divider */}
          <div className="petal-divider">
            <span className="material-symbols-outlined" style={{ color:'var(--color-outline-variant)', fontSize:16, animation:'floatUp 5s ease-in-out infinite' }}>local_florist</span>
          </div>

          {/* Error */}
          {error && (
            <p style={{ margin:0, textAlign:'center', fontSize:12, color:'var(--color-error)', fontWeight:600, background:'rgba(186,26,26,0.06)', padding:'9px 12px', borderRadius:9, border:'1px solid rgba(186,26,26,0.15)' }}>
              ⚠ {error}
            </p>
          )}

          {/* Theme switcher */}
          <div style={{ display:'flex', justifyContent:'center', paddingTop:4 }}>
            <ThemeSwitcher />
          </div>

          {/* Build watermark — if two open tabs show different times here,
              one of them is running a stale JS bundle. Hard refresh
              (Ctrl+Shift+R) the one with the older timestamp. */}
          <p style={{ margin:0, textAlign:'center', fontSize:9, color:'var(--color-outline-variant)', opacity:0.6 }}>
            build {typeof __BUILD_TIME__ !== 'undefined' ? new Date(__BUILD_TIME__).toLocaleTimeString() : 'dev'}
          </p>
        </div>
      </main>

      {showTour && (
        <HelpTour steps={tourSteps} onClose={() => setShowTour(false)} />
      )}
    </div>
  );
}

// Roughly top-to-bottom order of the Lobby card — steps whose target isn't
// currently in the DOM (e.g. the LAN/tunnel boxes only exist in the
// Electron build, and only once a value is actually available) are
// filtered out automatically by HelpTour itself.
const tourSteps = [
  {
    selector: '#tour-conn-pill',
    title: 'Connection status',
    text: 'Shows whether you\'re currently connected to a SyncWatch server — yours, or a friend\'s if you\'ve pointed this app at their link below.',
  },
  {
    selector: '#tour-tunnel-box',
    title: 'Your internet link',
    text: 'Click "Activate internet link" to get a link that works for friends on any network — then copy and send it. Same Wi-Fi as your friend instead? There\'s a smaller option for that right below.',
  },
  {
    selector: '#tour-server-address',
    title: 'Which server you\'re on',
    text: 'This is which SyncWatch server you\'re connected to — normally your own. Paste a friend\'s tunnel or LAN link here then submit the room code to connect automatically.',
  },
  {
    selector: '#tour-name-field',
    title: 'Your name',
    text: 'This is what your friends will see next to your messages and in the viewer list once you\'re in a room.',
  },
  {
    selector: '#tour-code-field',
    title: 'Got a room code?',
    text: 'Type the 6-character code a friend sent you here to join their room.',
  },
  {
    selector: '#tour-join-btn',
    title: 'Join a room',
    text: 'Click here after entering a friend\'s room code above.',
  },
  {
    selector: '#tour-create-btn',
    title: 'Start a room',
    text: 'Creates a new room and gives you a code to share with friends — you\'ll be the host.',
  },
];
