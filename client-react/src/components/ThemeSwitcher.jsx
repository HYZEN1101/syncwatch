import { useState, useRef, useEffect } from 'react';
import { CustomThemeEditor } from './CustomThemeEditor';
import { THEMES, getInitialTheme, applyTheme, cycleTheme } from '../theme';

const CLOSE_MS = 160; // must match .theme-dropdown-anim.closing's animation-duration in index.css

// anchorSafe: when true, the dropdown right-aligns under the button instead
// of centering under it. Centering can drift the dropdown's left edge out
// past the button — fine most places, but Room.jsx's switcher sits directly
// above the video column, and the video is an Electron WebContentsView
// composited ABOVE all regular DOM content, so any part of the dropdown
// that drifted over it would silently render behind it (see
// HANDOFF_PROJECT_STATE.md's "video is not a normal web element" section).
// Right-aligning keeps the whole dropdown anchored to the button's own
// horizontal position and growing away from the video. Still directly
// attached under the button either way — just a different horizontal
// anchor, not a detached fixed position. Lobby.jsx has no video/collision
// risk, so it keeps the simpler default (anchorSafe not passed → centered).
export function ThemeSwitcher({ anchorSafe = false, onEditor = ()=>{} }) {
  const [themeId, setThemeId] = useState(() => getInitialTheme());
  const [editing,setEditing]=useState(false);
  const [open, setOpen] = useState(false);
  // The dropdown needs to stay mounted for CLOSE_MS after `open` goes false
  // so its closing animation can actually play — React unmounting it
  // immediately (the old `{open && <div>}` pattern) meant "closed" always
  // just vanished instantly, no matter what CSS was attached to it.
  const [mounted, setMounted] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeTimerRef = useRef(null);
  const wrapRef = useRef(null);

  // Re-applies on mount so the DOM is guaranteed to match this component's
  // own state — matters when navigating between Lobby and Room, since each
  // mounts its own ThemeSwitcher instance rather than sharing one.
  useEffect(() => { applyTheme(themeId); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => clearTimeout(closeTimerRef.current), []);

  function requestOpen() {
    clearTimeout(closeTimerRef.current);
    setClosing(false);
    setMounted(true);
    setOpen(true);
  }
  function requestClose() {
    setOpen(false);
    setClosing(true);
    clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => { setMounted(false); setClosing(false); }, CLOSE_MS);
  }

  useEffect(() => {
    if (!open) return;
    function onDocClick(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) requestClose();
    }
    function onKey(e) { if (e.key === 'Escape') requestClose(); }
    const doc=wrapRef.current?.ownerDocument||document;
    doc.addEventListener('mousedown', onDocClick);
    doc.addEventListener('keydown', onKey);
    return () => {
      doc.removeEventListener('mousedown', onDocClick);
      doc.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function go(direction) {
    const next = cycleTheme(themeId, direction);
    setThemeId(next);
    applyTheme(next);
  }
  function select(id) {
    if(id==='custom'){requestClose();setEditing(true);onEditor(true);return;}
    setThemeId(id);
    applyTheme(id);
    requestClose();
  }

  const current = THEMES.find(t => t.id === themeId) || THEMES[0];
  const arrowStyle = {
    background: 'none', border: 'none', cursor: 'pointer', display: 'flex',
    padding: 5, borderRadius: '50%', color: 'var(--color-on-surface-variant)', transition: 'all 0.15s',
  };

  return (
    <div ref={wrapRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 2 }}>
      <button onClick={() => go(-1)} title="Previous theme" style={arrowStyle}
        onMouseEnter={e => { e.currentTarget.style.background = 'rgba(167,46,74,0.08)'; e.currentTarget.style.color = 'var(--color-primary)'; }}
        onMouseLeave={e => { e.currentTarget.style.background = 'none'; e.currentTarget.style.color = 'var(--color-on-surface-variant)'; }}
      >
        <span className="material-symbols-outlined" style={{ fontSize: 16 }}>chevron_left</span>
      </button>

      <button onClick={() => (open ? requestClose() : requestOpen())} title="Choose a theme" className="font-button"
        style={{
          padding: '4px 12px', borderRadius: 999, border: 'none', cursor: 'pointer',
          background: 'var(--color-primary-fixed)', color: 'var(--color-on-primary-fixed)',
          fontSize: 11, whiteSpace: 'nowrap', transition: 'transform 0.15s',
        }}
        onMouseEnter={e => e.currentTarget.style.transform = 'scale(1.04)'}
        onMouseLeave={e => e.currentTarget.style.transform = 'scale(1)'}
      >
        {current.label}
      </button>

      <button onClick={() => go(1)} title="Next theme" style={arrowStyle}
        onMouseEnter={e => { e.currentTarget.style.background = 'rgba(167,46,74,0.08)'; e.currentTarget.style.color = 'var(--color-primary)'; }}
        onMouseLeave={e => { e.currentTarget.style.background = 'none'; e.currentTarget.style.color = 'var(--color-on-surface-variant)'; }}
      >
        <span className="material-symbols-outlined" style={{ fontSize: 16 }}>chevron_right</span>
      </button>

      {editing && <CustomThemeEditor previous={themeId} onClose={()=>{setEditing(false);onEditor(false);}} onSave={()=>{setThemeId('custom');setEditing(false);onEditor(false);}}/>}
      {mounted && (
        <div data-overlay-hit className={`glass-card theme-dropdown-anim${closing ? ' closing' : ''}`} style={anchorSafe ? {
          position: 'absolute', top: 'calc(100% + 8px)', right: 0,
          zIndex: 50, borderRadius: 12, padding: 6, minWidth: 168,
          display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 280, overflowY: 'auto',
        } : {
          position: 'absolute', top: 'calc(100% + 8px)', left: '50%', transform: 'translateX(-50%)',
          zIndex: 50, borderRadius: 12, padding: 6, minWidth: 168,
          display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 280, overflowY: 'auto',
        }}>
          {THEMES.map(t => (
            <button key={t.id} onClick={() => select(t.id)}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                padding: '7px 10px', borderRadius: 8, border: 'none', cursor: 'pointer',
                background: t.id === themeId ? 'rgba(167,46,74,0.10)' : 'transparent',
                color: 'var(--color-on-surface)', fontSize: 12.5, fontWeight: t.id === themeId ? 700 : 500,
                textAlign: 'left', transition: 'background 0.15s',
              }}
              onMouseEnter={e => { if (t.id !== themeId) e.currentTarget.style.background = 'rgba(167,46,74,0.06)'; }}
              onMouseLeave={e => { if (t.id !== themeId) e.currentTarget.style.background = 'transparent'; }}
            >
              {t.label}
              {t.id === themeId && <span className="material-symbols-outlined" style={{ fontSize: 15, color: 'var(--color-primary)' }}>check</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
