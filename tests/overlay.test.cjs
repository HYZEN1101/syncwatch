const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const Module=require('node:module');
test('overlay forwards clicks except over UI, respects edge/drag and hides outside fullscreen',()=>{
  let cursor={x:500,y:500};
  const original=Module._load;
  Module._load=function(name,...args){if(name==='electron')return {screen:{getCursorScreenPoint:()=>cursor}};return original.call(this,name,...args);};
  let create;try{create=require('../electron/overlay').createOverlayManager;}finally{Module._load=original;}
  const events=[];
  const win=Object.assign(new EventEmitter(),{full:true,isFullScreen(){return this.full;},isDestroyed:()=>false,isFocused:()=>true,getContentBounds:()=>({x:100,y:100,width:800,height:600}),webContents:{send:(...a)=>events.push(a)}});
  const popup=Object.assign(new EventEmitter(),{visible:false,ignore:null,isDestroyed:()=>false,isFocused:()=>false,isVisible(){return this.visible;},showInactive(){this.visible=true;},hide(){this.visible=false;},setBounds(b){this.bounds=b;},setIgnoreMouseEvents(v){this.ignore=v;},destroy(){this.emit('closed');},webContents:Object.assign(new EventEmitter(),{setWindowOpenHandler(){}})});
  const controller=create(win);
  try{
    controller.attach(popup);
    assert.equal(popup.ignore,true);
    controller.update([{x:380,y:380,width:100,height:100}],false);
    assert.equal(popup.ignore,false);
    cursor={x:120,y:110};controller.update([],false);
    assert.equal(popup.ignore,true);assert.deepEqual(events.at(-1),['overlay:edge','top']);
    controller.update([],true);assert.equal(popup.ignore,false);
    win.full=false;controller.update([],false);assert.equal(popup.visible,false);
  }finally{controller.close();}
});
