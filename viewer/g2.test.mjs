import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from './inhabitant.mjs';
import { keyboardMotion } from './player-controls.mjs';
import { cameraPose } from './terrain-surface.mjs';

function flatWorld() {
  const chunk = { x:0, y:0, terrain:Array(4096).fill(3), capacity:Array(4096).fill(5),
    corners:Array(65*65).fill(6000) };
  return { side:64, seaLevel:5000, seed:'17', tick:0, agents:[{x:32,y:32}], chunks:[chunk] };
}
const settings = {verticalScale:96,climbAngle:43,capacity:2};

test('combined diagonal sprint jump in all perspectives', async () => {
  for (const mode of ['first','third','overhead']) {
    const game = new Game(flatWorld(),settings);
    const {body,id} = game.player;
    const pose = cameraPose(mode,body,0,0,game.surface);
    const keys = new Set(['KeyW','KeyD','ShiftLeft','Space']);
    const {vx,vz} = keyboardMotion(keys,0);
    assert.ok(Math.abs(Math.hypot(vx,vz)-6.2)<1e-6);
    assert.ok(pose.target.z>pose.position.z);
    await game.act({id,seq:1,steps:[{vx,vz,jump:keys.has('Space')}]});
    assert.ok(body.vy>0 && body.z>32.5 && body.x<32.5);
  }
});

test('materials persist, full pack rejects transfers, starvation stops actions',async () => {
  const world = flatWorld();
  const game = new Game(world,settings);
  const {id,body,items} = game.player;
  const act = action => game.act({id,seq:game.player.seq+1,steps:[],action},async()=>JSON.stringify({taken:true}));
  for (const kind of ['berries','stones','branches']) {
    const node = game.visible().find(n=>n.kind===kind);
    body.x = node.x;
    body.z = node.z;
    if (kind==='branches') {
      assert.equal(await act(node.id),'Pack full');
      await act({type:'drop',from:1,qty:1});
    }
    await act(node.id);
    assert.equal(items[kind],1);
    game.add(world);
    assert.equal(await act(node.id),'Already gathered');
    assert.equal(items[kind],1);
  }
  game.advance(396);
  assert.equal(game.player.hunger,1);
  game.advance(400);
  assert.equal(game.player.alive,false);
  assert.equal(await act('discard'),'You have starved');
  assert.equal(new Game(world,settings).player.alive,true);
});
