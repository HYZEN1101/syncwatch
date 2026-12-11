// Single-flight ngrok manager. Never publish a fallback URL or log a credential.
function createTunnelManager({ loadToken, forward, port }) {
  let listener = null, info = null, pending = null, generation = 0;
  async function start() {
    if (info) return info;
    if (pending) return pending;
    const token = loadToken()?.trim();
    if (!token) return { error:'Save your ngrok authtoken in Tunnel Settings first.' };
    const current = generation;
    pending = Promise.resolve().then(async () => {
      let candidate;
      try {
        candidate = await forward({ addr:port, authtoken:token });
        const url = candidate.url();
        if (!url || new URL(url).protocol !== 'https:') throw new Error('Invalid public URL');
        if (current !== generation) { await candidate.close(); return {error:'Tunnel start cancelled.'}; }
        listener = candidate;
        info = { url, provider:'ngrok' };
        return info;
      } catch {
        if (candidate) { try { await candidate.close(); } catch {} }
        return {error:'ngrok could not start. Check your token, network, active ngrok sessions and app architecture (64-bit recommended).'};
      } finally { if (current === generation) pending = null; }
    });
    return pending;
  }
  async function close() {
    generation++;
    const old = listener;
    listener = null; info = null; pending = null;
    try { await old?.close(); } catch {}
  }
  return {start, close, get info(){return info;}, get busy(){return Boolean(info || pending);}};
}
module.exports = {createTunnelManager};
