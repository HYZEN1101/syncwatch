import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// Keep the SAME portal container across window changes, preserving the chat
// composer, scroll position, component state and websocket subscriptions.
export function Movable({ destination, children }) {
  const slot = useRef(null);
  const [container] = useState(() => {
    const node=document.createElement('div'); node.style.display='contents'; return node;
  });
  useLayoutEffect(() => {
    (destination || slot.current)?.appendChild(container);
    return () => container.remove();
  }, [container,destination]);
  return <div ref={slot} style={{display:'contents'}}>{createPortal(children,container)}</div>;
}

export function useFullscreenOverlay(active) {
  const [destination,setDestination]=useState(null);
  const [edge,setEdge]=useState('');
  const popupRef=useRef(null);
  const generation=useRef(0);
  useEffect(() => {
    if (!active || !window.syncwatch?.overlay) return;
    const current=++generation.current;
    const popup=window.open('about:blank','syncwatch-fullscreen-overlay');
    if (!popup) return;
    popupRef.current=popup;
    const doc=popup.document;
    doc.head.replaceChildren();
    // Resolve styles against the trusted main UI origin, not about:blank.
    const base=doc.createElement('base');base.href=window.location.href;doc.head.append(base);
    document.querySelectorAll('link[rel="stylesheet"],style').forEach(node=>doc.head.append(node.cloneNode(true)));
    const transparent=doc.createElement('style');
    transparent.textContent='html,body{background:transparent!important;margin:0!important;overflow:hidden!important;height:100%;width:100%;}';
    doc.head.append(transparent);
    function theme() {
      const root=document.documentElement;
      doc.documentElement.className=root.className;
      doc.documentElement.setAttribute('data-theme',root.getAttribute('data-theme')||'legacy-light');
      doc.documentElement.style.cssText=root.style.cssText;
    }
    theme();
    const mo=new MutationObserver(theme);mo.observe(document.documentElement,{attributes:true});
    const root=doc.createElement('div');root.style.display='contents';doc.body.append(root);
    const off=window.syncwatch.overlay.onEdge(setEdge);
    let drag=false; let last='';
    function regions() {
      if (popup.closed) return;
      const rects=[...doc.querySelectorAll('[data-overlay-hit]')].filter(el=>el.getClientRects().length && popup.getComputedStyle(el).visibility!=='hidden').map(el=>{
        const {x,y,width,height}=el.getBoundingClientRect();return {x,y,width,height};
      });
      const signature=JSON.stringify([rects,drag]);
      if(signature!==last){last=signature;window.syncwatch.overlay.setRegions(rects,drag).catch(()=>{});}
    }
    const down=()=>{drag=true;regions();};
    const up=()=>{drag=false;regions();};
    const key=e=>{
      if(e.defaultPrevented)return;
      if(e.key==='Escape' && !e.target.closest?.('input,textarea,select')){e.preventDefault();window.syncwatch.playback.exitFullscreen();return;}
      if(!e.target.closest?.('input,textarea,select,button,[contenteditable=true]') && ['Space','ArrowLeft','ArrowRight'].includes(e.code)){
        e.preventDefault();document.dispatchEvent(new KeyboardEvent('keydown',{code:e.code,key:e.key,shiftKey:e.shiftKey,bubbles:true}));
      }
    };
    doc.addEventListener('pointerdown',down,true);doc.addEventListener('pointerup',up,true);doc.addEventListener('pointercancel',up,true);
    popup.addEventListener('blur',up);doc.addEventListener('keydown',key);
    const timer=setInterval(regions,50);
    setDestination(root);
    return ()=>{
      clearInterval(timer);off();mo.disconnect();setDestination(null);setEdge('');
      window.syncwatch.overlay.setRegions([],false).catch(()=>{});
      // Let React move the existing portal containers back before destroying
      // their former owner document.
      setTimeout(()=>{if(!popup.closed && popupRef.current===popup && generation.current===current)popup.close();},100);
    };
  },[active]);
  return {destination,edge};
}
