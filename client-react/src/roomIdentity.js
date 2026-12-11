import { normalizeServerUrl } from './ws';
function key(address,code){return 'sw_return:'+normalizeServerUrl(address)+':'+code;}
export function rememberRoomIdentity(address,code,token){
  if(!token)return;
  try{sessionStorage.setItem(key(address,code),token);}catch{}
}
export function savedRoomIdentity(address,code){
  try{return sessionStorage.getItem(key(address,code));}catch{return null;}
}
export function forgetRoomIdentity(address,code){try{sessionStorage.removeItem(key(address,code));}catch{}}
