// One transparent, owned popup only while native fullscreen is active.
// It hosts DOM portals from the trusted UI; no remote page is loaded here.
const { screen } = require('electron');
function createOverlayManager(win) {
  let popup = null, timer = null, rects = [], dragging = false, ignored = true, lastEdge = '';
  function close() {
    clearInterval(timer); timer = null; rects = []; dragging = false; lastEdge = '';
    if (popup && !popup.isDestroyed()) popup.destroy();
    popup = null;
  }
  function syncBounds() {
    if (popup && !popup.isDestroyed() && !win.isDestroyed()) popup.setBounds(win.getContentBounds());
  }
  function tick() {
    if (!popup || popup.isDestroyed() || win.isDestroyed()) return;
    if (!win.isFullScreen()) {if(popup.isVisible())popup.hide();return;}
    const active = win.isFocused() || popup.isFocused();
    if (!active) { if (popup.isVisible()) popup.hide(); return; }
    if (!popup.isVisible()) popup.showInactive();
    const b = win.getContentBounds(), cursor = screen.getCursorScreenPoint();
    const x=cursor.x-b.x, y=cursor.y-b.y;
    const inside = x>=0 && x<b.width && y>=0 && y<b.height;
    const edge = inside && y<48 ? 'top' : inside && y>b.height-48 ? 'bottom' : '';
    if (edge !== lastEdge) { lastEdge=edge; win.webContents.send('overlay:edge',edge); }
    const hit = inside && rects.some(r => x>=r.x && y>=r.y && x<r.x+r.width && y<r.y+r.height);
    const ignore = !dragging && !hit;
    if (ignore !== ignored) { ignored=ignore; popup.setIgnoreMouseEvents(ignore,{forward:true}); }
  }
  function attach(child) {
    if (popup) close();
    popup=child; ignored=true; popup.setIgnoreMouseEvents(true,{forward:true});
    syncBounds();
    popup.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    popup.webContents.on('will-navigate',event=>event.preventDefault());
    popup.on('closed',()=>{if(popup!==child)return;clearInterval(timer);timer=null;popup=null;rects=[];dragging=false;});
    timer=setInterval(tick,40);
    timer.unref?.();
  }
  function update(regions, held) {
    rects=Array.isArray(regions) ? regions.slice(0,24).filter(r=>['x','y','width','height'].every(k=>Number.isFinite(r?.[k])) && r.width>0 && r.height>0) : [];
    dragging=held===true; tick();
  }
  win.on('resize',syncBounds); win.on('move',syncBounds);
  win.on('leave-full-screen',()=>{ if(popup&&!popup.isDestroyed()) popup.hide(); });
  win.on('closed',close);
  return {attach, update, close};
}
module.exports={createOverlayManager};
