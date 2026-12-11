import { useEffect } from 'react';

// Phase 2: feature-detect the Electron playback bridge (same check used in
// useSync.js — kept local here too since this component has no other
// dependency on that hook and shouldn't need to import it just for this flag).
const isElectron = typeof window !== 'undefined' && !!window.syncwatch?.playback;

// Renders the actual video surface: an <iframe> on the browser/web build
// (unchanged, still the Tampermonkey-bridge path), or — on Electron — an
// otherwise-empty positioning <div>. That div renders nothing itself; the
// real content is a native WebContentsView that electron/playback.js draws
// directly over this element's screen coordinates (see HANDOFF_PHASE_1.md
// for why WebContentsView, not <webview>, and HANDOFF_PHASE_2.md for the
// bounds-tracking approach below and its known gaps).
export function Player({ frameRef, canControl, hasFrame, onLoad, onError }) {
  // Native view bounds follow layout without polling every animation frame.
  useEffect(() => {
    if (!isElectron) return;
    const el = frameRef.current;
    if (!el) return;

    let interval = null;
    let last = null; // last bounds actually sent, to skip redundant IPC calls

    function reportBounds() {
      if (!hasFrame) {
        if (!last || last.width !== 0 || last.height !== 0) {
          last = { x: 0, y: 0, width: 0, height: 0 };
          window.syncwatch.playback.setBounds(last);
        }
        return;
      }
      const rect = el.getBoundingClientRect();
      const r = (v) => Math.round(v);
      const next = { x: r(rect.left), y: r(rect.top), width: r(rect.width), height: r(rect.height) };
      if (!last || last.x !== next.x || last.y !== next.y || last.width !== next.width || last.height !== next.height) {
        last = next;
        window.syncwatch.playback.setBounds(next);
      }
    }

    reportBounds();
    const ro = new ResizeObserver(reportBounds);
    if (hasFrame) {
      ro.observe(el);
      window.addEventListener('resize', reportBounds);
      // Position-only changes are rare; keep a low-frequency fallback.
      interval = setInterval(reportBounds, 250);
    }

    return () => {
      clearInterval(interval);
      ro.disconnect();
      window.removeEventListener('resize', reportBounds);
      window.syncwatch.playback.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    };
  }, [frameRef, hasFrame]);

  if (isElectron) {
    return (
      <div
        ref={frameRef}
        className="player-frame"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
      />
    );
  }

  return (
    <iframe
      ref={frameRef}
      className="player-frame"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 'none', display: hasFrame ? 'block' : 'none' }}
      allowFullScreen
      allow="autoplay; fullscreen"
      title="SyncWatch player"
      onLoad={onLoad}
      onError={onError}
    />
  );
}

export { isElectron };
