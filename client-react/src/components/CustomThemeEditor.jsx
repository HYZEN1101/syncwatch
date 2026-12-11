import { useEffect, useRef, useState } from 'react';
import { getCustomPalette, applyTheme, saveCustomPalette } from '../theme';
import { contrastRatio, ensureContrast, readableOn, DEFAULT_CUSTOM } from '../contrast';
const fields={background:'Background',surface:'Panels',text:'Text',accent:'Accent',own:'Own messages',peer:'Other messages'};
export function CustomThemeEditor({previous,onSave,onClose}) {
  const [palette,setPalette]=useState(getCustomPalette);
  const dialog=useRef(null);
  useEffect(()=>{dialog.current?.showModal();},[]);
  useEffect(()=>{applyTheme('custom',palette);},[palette]);
  function cancel(){applyTheme(previous);onClose();}
  const checks=[
    ['Text / panels',palette.text,palette.surface],
    ['Text / background',palette.text,palette.background],
    ['Accent / panels',palette.accent,palette.surface],
    ['Own message text',readableOn(palette.own),palette.own],
    ['Other message text',ensureContrast(palette.text,palette.peer),palette.peer],
    ['Accent button text',readableOn(ensureContrast(palette.accent,palette.surface)),ensureContrast(palette.accent,palette.surface)],
    ['Message cycle · representative own', '#ffffff','#85234e'],
    ['Message cycle · representative peer', '#2a2438','#b7efdc'],
  ];
  return <dialog ref={dialog} className="sw-dialog theme-editor" onCancel={e=>{e.preventDefault();cancel();}}>
    <h2>Custom theme</h2>
    <div className="theme-color-grid">{Object.entries(fields).map(([key,label])=><label key={key}>{label}<input type="color" value={palette[key]} onChange={e=>setPalette(p=>({...p,[key]:e.target.value}))}/><code>{palette[key]}</code></label>)}</div>
    <p>Target: 4.5:1 for text, 3:1 for large text and UI boundaries. Low-contrast text/accent colors are automatically adjusted in the rendered theme.</p>
    <div className="contrast-list">{checks.map(([label,fg,bg])=>{const ratio=contrastRatio(fg,bg);return <div key={label}><span>{label}</span><strong style={{color:ratio>=4.5?'var(--color-quality-good)':'var(--color-error)'}}>{ratio.toFixed(2)}:1 {ratio>=4.5?'✓':'→ '+contrastRatio(ensureContrast(fg,bg),bg).toFixed(2)+':1'}</strong></div>;})}</div>
    <div className="theme-preview"><span style={{background:'var(--color-bubble-own)',color:'var(--color-bubble-own-text)'}}>Your message</span><span style={{background:'var(--color-bubble-peer)',color:'var(--color-bubble-peer-text)'}}>Their message</span></div>
    <div className="dialog-actions"><button className="room-control-button" onClick={()=>setPalette({...DEFAULT_CUSTOM})}>Reset colors</button><button className="room-control-button" onClick={cancel}>Cancel</button><button className="btn-primary" onClick={()=>{saveCustomPalette(palette);onSave();}}>Save theme</button></div>
  </dialog>;
}
