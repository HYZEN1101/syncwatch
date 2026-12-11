// sRGB relative luminance and contrast; inputs are six-digit hex colors.
export const validHex = value => typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value);
const rgb = hex => [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
export function luminance(hex) {
  return rgb(hex).map(v=>{v/=255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4;}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
}
export function contrastRatio(a,b) {
  const [x,y]=[luminance(a),luminance(b)].sort((a,b)=>b-a);
  return (x+.05)/(y+.05);
}
export function mix(a,b,f) {
  const c=rgb(a).map((v,i)=>Math.round(v+(rgb(b)[i]-v)*f).toString(16).padStart(2,'0'));
  return '#'+c.join('');
}
export function readableOn(bg) {return contrastRatio('#ffffff',bg)>=contrastRatio('#000000',bg)?'#ffffff':'#000000';}
export function ensureContrast(fg,bg,min=4.5) {
  if(contrastRatio(fg,bg)>=min)return fg;
  const end=readableOn(bg);
  for(let i=1;i<=100;i++){const c=mix(fg,end,i/100);if(contrastRatio(c,bg)>=min)return c;}
  return end;
}
export const DEFAULT_CUSTOM={background:'#17131e',surface:'#282332',text:'#f3e9fa',accent:'#cf9bea',own:'#9b6acd',peer:'#3e354d'};
export function validatePalette(value) {
  return Object.fromEntries(Object.entries(DEFAULT_CUSTOM).map(([key,fallback])=>[key,validHex(value?.[key])?value[key]:fallback]));
}
export function customTokens(input) {
  const p=validatePalette(input), dark=luminance(p.surface)<.3;
  return {
    'background':p.background,'on-background':ensureContrast(p.text,p.background),
    'surface':p.surface,'on-surface':ensureContrast(p.text,p.surface),
    'surface-container-lowest':p.surface,'surface-container-low':p.surface,
    'surface-container':p.surface,'surface-container-high':mix(p.surface,readableOn(p.surface),.04),
    'surface-container-highest':mix(p.surface,readableOn(p.surface),.07),
    'surface-variant':mix(p.surface,readableOn(p.surface),.07),
    'primary':p.accent,'secondary':p.accent,'primary-shade':p.accent,
    'primary-fixed':p.own,'on-primary-fixed':readableOn(p.own),
    'secondary-container':p.peer,'on-secondary-container':readableOn(p.peer),
    'bubble-own':p.own,'bubble-peer':p.peer, 'custom-dark':dark,
  };
}
