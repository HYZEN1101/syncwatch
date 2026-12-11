const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

test('native playback is lazy, releases its renderer on leave, and rejects foreign IPC', async () => {
  const handlers = new Map();
  const views = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-playback-'));
  class FakeView {
    constructor(options) {
      this.options = options;
      this.webContents = Object.assign(new EventEmitter(), {
        session: {setPermissionRequestHandler(){},setPermissionCheckHandler(){}},
        setWindowOpenHandler(){}, isDestroyed(){return !!this.closed;},
        close(){this.closed=true;}, async loadURL(url,options){this.url=url;this.loadOptions=options;},
      });
      views.push(this);
    }
    setBounds(bounds) {this.bounds=bounds;}
  }
  const electron = { WebContentsView:FakeView, ipcMain:{handle:(k,v)=>handlers.set(k,v), removeHandler:k=>handlers.delete(k)}, app:{getPath:()=>tmp} };
  const original = Module._load;
  Module._load = function(name,...args) {
    if (name==='electron') return electron;
    if (name==='@ghostery/adblocker-electron') return {ElectronBlocker:{fromPrebuiltAdsAndTracking: async()=>({serialize:()=>Buffer.from('cache'),enableBlockingInSession(){}})}};
    return original.call(this,name,...args);
  };
  let create;
  try { create = require('../electron/playback').createPlaybackController; }
  catch (error) { Module._load=original; throw error; }
  const win = Object.assign(new EventEmitter(), {webContents:{},contentView:{addChildView(){},removeChildView(){}},isDestroyed:()=>false});
  const controller = create(win);
  const call = (name,...args)=>handlers.get('playback:'+name)({sender:win.webContents},...args);
  try {
    assert.equal(views.length,0);
    const bounds = {x:0,y:0,width:500,height:300};
    call('set-bounds',bounds);
    assert.equal(views.length,0);
    assert.equal((await call('load-url','https://example.com')).ok,true);
    assert.equal(views.length,1);
    assert.deepEqual(controller.view.bounds,bounds);
    assert.equal((await handlers.get('playback:unload')({sender:{}})).ok,false);
    assert.equal(controller.view,views[0]);
    call('unload');
    assert.equal(views[0].webContents.closed,true);
    assert.equal(controller.view,null);
    await call('load-url','https://example.com/new');
    assert.equal(views.length,2);
    const youtube = 'https://www.youtube.com/embed/5kUo1dCzHOI?si=9Rw6ZFxe0XioF0jD';
    await call('load-url',youtube);
    assert.equal(views[1].webContents.closed,true);
    assert.equal(views[2].options.webPreferences.partition,'persist:youtube-playback');
    assert.equal(views[2].webContents.loadOptions.httpReferrer.url, 'https://' + require('../package.json').build.appId + '/');
    await call('load-url','https://www.youtube.com.evil.example/embed/5kUo1dCzHOI');
    assert.equal(views[2].webContents.closed,true);
    assert.deepEqual(views[3].webContents.loadOptions,{});

  } finally {
    win.emit('closed');
    assert.equal(views.at(-1).webContents.closed,true);
    assert.equal(handlers.size,0);
    Module._load=original;
    fs.rmSync(tmp,{recursive:true,force:true});
  }
});
