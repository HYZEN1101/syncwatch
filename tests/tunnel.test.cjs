const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createTunnelManager} = require('../electron/tunnel');

test('ngrok uses the current saved token, single-flights starts, reports errors and retries', async () => {
  let token = '', calls = 0, closed = 0;
  const manager = createTunnelManager({
    port:3000, loadToken:()=>token,
    forward: ({authtoken,addr}) => {
      calls++; assert.equal(addr,3000);
      if (authtoken === 'bad-secret') throw new Error('bad-secret');
      assert.equal(authtoken,'good');
      return {url:()=> 'https://good.ngrok-free.app', close:async()=>{closed++;}};
    },
  });
  assert.match((await manager.start()).error,/Save/);
  assert.equal(calls,0);
  token='bad-secret';
  const failed=await manager.start();
  assert.match(failed.error,/ngrok could not start/);
  assert.ok(!JSON.stringify(failed).includes(token));
  assert.equal(manager.info,null);
  assert.equal(manager.busy,false);
  token='good';
  const [one,two]=await Promise.all([manager.start(),manager.start()]);
  assert.deepEqual(one,two);
  assert.equal(one.provider,'ngrok');
  assert.equal(calls,2);
  await manager.close();
  assert.equal(closed,1);
  assert.equal(manager.info,null);
});

test('closing while a tunnel is starting discards late listener', async () => {
  let resolve, closed=0;
  const manager=createTunnelManager({port:3000,loadToken:()=> 'token',forward:()=>new Promise(r=>{resolve=r;})});
  const start=manager.start();
  await Promise.resolve();
  await manager.close();
  resolve({url:()=> 'https://late.ngrok-free.app',close:async()=>{closed++;}});
  assert.match((await start).error,/cancelled/);
  assert.equal(closed,1);
  assert.equal(manager.info,null);
});
