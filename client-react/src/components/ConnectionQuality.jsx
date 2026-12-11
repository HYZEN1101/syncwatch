import { useEffect, useState } from 'react';
export function ConnectionQuality({ latency, connected = true, compact = false, hideValue = false }) {
  const level = !connected ? 0 : !Number.isFinite(latency) ? 0 : latency <= 80 ? 4 : latency <= 150 ? 3 : latency <= 300 ? 2 : 1;
  const label = !connected ? 'Disconnected' : !Number.isFinite(latency) ? 'Measuring' : ['','Weak','Fair','Good','Excellent'][level];
  const color = level >= 3 ? 'var(--color-quality-good)' : level === 2 ? 'var(--color-quality-fair)' : level === 1 ? 'var(--color-quality-weak)' : 'var(--color-outline)';
  return <span className="connection-quality" title={label + (!hideValue && Number.isFinite(latency) ? ' · ' + latency + ' ms round trip to room server' : '')} style={{ color }}>
    <span className="connection-bars" aria-hidden="true">{[1,2,3,4].map(n => <i key={n} style={{height:3+n*3, opacity:n<=level?1:.22}} />)}</span>
    {!compact && <span>{Number.isFinite(latency) && connected ? latency + ' ms' : label}</span>}
  </span>;
}
export function useConnectionQuality(ws) {
  const [state, setState] = useState({ connected: ws.status === 'open', latency: null });
  useEffect(() => {
    let pending = null;
    const ping = () => {
      if (ws.status !== 'open') return;
      if (pending && performance.now() - pending.start > 10000) setState({connected:false,latency:null});
      if (pending && performance.now() - pending.start <= 10000) return;
      pending = {nonce: Math.random(), start: performance.now()};
      ws.send({type:'PING', nonce:pending.nonce});
    };
    const offPong = ws.on('PONG', msg => {
      if (pending && msg.nonce === pending.nonce) {
        setState({connected:true, latency:Math.round(performance.now()-pending.start)});
        pending = null;
      }
    });
    const offStatus = ws.onStatus(s => { pending = null; setState({connected:s==='open',latency:null}); if(s==='open') ping(); });
    const interval = setInterval(ping, 5000);
    return () => { offPong(); offStatus(); clearInterval(interval); };
  }, [ws]);
  return state;
}
