import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Game} from './inhabitant.mjs';
import {exchange,counts,equipped} from './items.mjs';
import {blockedTiles} from './building.mjs';

function fixture() {
  const world={side:16,seed:'17',seaLevel:5000,tick:0,agents:[{x:6,y:6}],chunkBudget:20,
    chunks:[{x:0,y:0,terrain:Array(256).fill(2),capacity:Array(256).fill(5),corners:Array(289).fill(5500)}]};
  const game=new Game(world,{verticalScale:96,climbAngle:43,capacity:12,hotbar:6,stackLimit:8});
  const p=game.player;
  const act=(action,bridge=async()=> 'true')=>game.act({id:p.id,seq:p.seq+1,steps:[],action},bridge);
  return {game,p,world,act};
}

test('slot operations, drop and replay preserve item quantities', async()=>{
  const {game,p,act}=fixture();
  exchange(p,{},{wood:12,axe:2});
  assert.deepEqual(p.slots.slice(0,4).map(s=>s.qty),[8,4,1,1]);
  await act({type:'move',from:0,to:4,qty:3});
  assert.equal(p.slots[4].qty,3);
  await act({type:'move',from:4,to:1,qty:3});
  assert.equal(p.slots[1].qty,7);
  await act({type:'move',from:2,to:0,qty:1});
  assert.equal(equipped(p),'axe');
  for (const qty of [0,-1,1.5,99]) await act({type:'drop',from:1,qty});
  assert.equal(game.drops.length,0);
  await act({type:'drop',from:1,qty:2});
  assert.equal(counts(p.slots).wood,10);
  const pickup={type:'pickup',id:game.drops[0].id};
  await act(pickup);
  await act(pickup);
  assert.equal(counts(p.slots).wood,12);
  assert.equal(counts(p.slots).axe,2);
  const before=structuredClone(p.slots);
  await act({type:'craft',kind:'pick'});
  assert.deepEqual(p.slots,before);
});

test('gather, equip, extract, assemble a shelter, dismantle and revisit',async()=>{
  const {game,p,world,act}=fixture();
  game.nodes.clear();
  const kinds=['stones','stones','stones','stones','branches','branches','branches','wood','wood','rock'];
  for (const [i,kind] of kinds.entries()) {
    const id=String(i);
    game.nodes.set(id,{id,x:p.body.x+(i%3)-1,z:p.body.z+Math.floor(i/3)-1,kind,ready:0});
  }
  for (let i=0;i<7;i++) await act(String(i));
  assert.match(await act('7'),/axe/);
  for (const [kind,id] of [['axe','7'],['pick','9']]) {
    assert.match(await act({type:'craft',kind}),/Crafted/);
    await act({type:'select',from:p.slots.findIndex(s=>s?.kind===kind)});
    assert.match(await act(id),/^\+/);
    if (kind==='axe') await act('8');
  }
  assert.equal(p.items.wood,12);
  assert.equal(p.items.stones,4);
  assert.equal(p.items.branches,0);
  game.add(world);
  assert.equal(await act('7'),'Already gathered');
  const start=counts(p.slots);
  const build=(kind,x,z,turn=0)=>({type:'build',kind,x,z,turn,snap:false});
  const floor=build('floor',6.5,9.5);
  assert.match(await act(floor,async()=> 'false'),/forager/);
  assert.deepEqual(counts(p.slots),start);
  assert.match(await act(floor),/Placed/);
  assert.match(await act(floor),/occupied/);
  assert.match(await act(build('floor',13,13)),/reach/);
  for (const action of [build('wall',5.5,9.5,1),build('wall',7.5,9.5,1),
    build('wall',6.5,10.5),build('doorway',6.5,8.5),build('roof',6.5,9.5)]) {
    assert.match(await act(action),/Placed/);
  }
  assert.equal(p.items.wood,0);
  assert.ok(blockedTiles(game.pieces).length>0);
  assert.ok(game.surface.blocked(5.5,9.5,p.body.y));
  assert.ok(!game.surface.blocked(6.5,8.5,p.body.y));
  assert.ok(game.pieces.at(-1).connections.length>=2);
  for (const piece of [...game.pieces].reverse()) {
    const action={type:'remove',id:piece.id};
    assert.match(await act(action),/recovered/);
    assert.match(await act(action),/unavailable/);
  }
  assert.deepEqual(counts(p.slots),start);
});

test('bounded proactive radius prioritizes travel and retains depleted chunks',()=>{
  const {game,world,p}=fixture();
  p.body.x=8;
  p.body.z=8;
  game.heading={x:1,z:0};
  assert.deepEqual(game.nextChunk(),{x:1,z:0});
  const depleted=game.visible()[0];
  depleted.ready=Infinity;
  for (let i=0;i<8;i++) {
    const next=game.nextChunk();
    game.add({...world,chunks:[{...world.chunks[0],x:next.x,y:next.z}]});
  }
  assert.equal(game.nextChunk(),undefined);
  assert.equal(game.surface.chunks.size,9);
  game.add(world);
  assert.equal(game.nodes.get(depleted.id).ready,Infinity);
});

test('a long out-and-back walk streams incrementally and never reloads a depleted node', async()=>{
  const {game,p,world,act}=fixture();
  game.budget=64;
  const node=game.visible().find(n=>n.kind==='stones');
  Object.assign(p.body,{x:node.x,z:node.z});
  await act(node.id);
  const start=p.body.x;
  const before=performance.now();
  let requests=0;
  for (const vx of [6,-6]) {
    for (let i=0;i<96;i++) {
      const next=game.nextChunk();
      if (next) {
        requests++;
        game.add({...world,chunks:[{...world.chunks[0],x:next.x,y:next.z}]});
      }
      // Supply 1/3 second of movement credit without a real-time wait.
      game.credit=40;
      await game.act({id:p.id,seq:p.seq+1,steps:Array.from({length:40},()=>({vx,vz:0,jump:false}))});
    }
    if (vx>0) assert.ok(p.body.x-start>191);
  }
  assert.ok(Math.abs(p.body.x-start)<.001);
  assert.equal(await act(node.id),'Already gathered');
  assert.equal(game.surface.chunks.size,requests+1);
  console.log('384 units, generated chunks',requests+1,'elapsed ms',performance.now()-before);
});

test('snapping connects a foundation, supports, a beam and a campfire',async()=>{
  const {game,p,act}=fixture();
  game.nodes.clear();
  exchange(p,{},{wood:8,stones:4,branches:2});
  for (const [kind,x,z] of [['foundation',6.5,9.5],['support',5.5,8.5],['support',7.5,8.5],
    ['beam',6.5,8.5],['campfire',6.5,9.5]]) {
    assert.match(await act({type:'build',kind,x,z,turn:0,snap:true}),/Placed/,kind);
  }
  assert.equal(game.pieces[3].connections.length,2);
});
