import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Game} from './inhabitant.mjs';
import {layout,placement,blockedTiles} from './building.mjs';
import {counts,exchange} from './items.mjs';
import {habitat,seedKey} from './ecology.mjs';

const settings={verticalScale:100,climbAngle:43,capacity:24};
const side=32;
function chunk(x,y) {
  return {x,y,terrain:Array(side**2).fill(3),capacity:Array(side**2).fill(10),
    moisture:Array(side**2).fill(7200),elevation:Array(side**2).fill(5900),
    corners:Array.from({length:(side+1)**2},(_,i)=>5900+(i%(side+1)))};
}
function create(mode='standard',chunks=[chunk(0,0)]) {
  return new Game({side,seed:'17',seaLevel:5000,tick:0,agents:[{x:12,y:9}],chunks},
    {...settings,abundance:mode});
}
function buildFixture() {
  const game=create();
  game.nodes.clear();
  const p=game.player;
  exchange(p,{},{wood:100,stones:40});
  p.items=counts(p.slots);
  const act=action=>game.act({id:p.id,seq:p.seq+1,steps:[],action},async()=> 'true');
  async function place(kind,x,z,turn=0,upper=false) {
    const request={type:'build',snap:true,turn,x,z,kind,upper};
    const preview=placement(game.surface,game.pieces,p,request,game.nodes,game.agents);
    assert.ok(!preview.error,kind+' '+preview.error);
    assert.match(await act(request),/Placed/);
    const result=game.pieces.at(-1);
    const {id,...actual}=result;
    assert.deepEqual(actual,preview.piece);
    return result;
  }
  return {game,p,place,act};
}
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' differs from '+b);

test('shared corners, level adjacent decks and flush roof over sloped ground',async()=>{
  const {game,place,act}=buildFixture();
  const a=await place('foundation',12.5,12.5);
  const b=await place('floor',14.38,12.66);
  close(a.x+2,b.x);
  close(a.y+.4,b.y+.14);
  const front=await place('wall',12.6,11.55);
  const right=await place('doorway',13.47,12.52);
  const extension=await place('wall',14.5,11.5);
  close(front.y,a.y+.4);
  close(extension.y,front.y);
  assert.equal(right.turn%2,1);
  const corner=()=>game.pieces.flatMap(p=>p.collision).filter(box=>box.post && box.x===13.5 && box.z===11.5);
  assert.equal(corner().length,1);
  close(front.collision[0].x+front.collision[0].w/2,corner()[0].x-.07);
  close(extension.collision[0].x-extension.collision[0].w/2,corner()[0].x+.07);
  const roof=await place('roof',12.54,12.55);
  close(roof.y,front.y+2.2);
  close(roof.x,a.x);
  close(roof.z,a.z);
  const roof2=await place('roof',14.47,12.47);
  close(roof2.y,roof.y);
  close(roof2.x,roof.x+2);
  assert.ok(game.surface.blocked(13.5,11.5,front.y));
  assert.ok(blockedTiles(game.pieces).includes('13,11'));
  await act({type:'remove',id:front.id});
  assert.equal(corner().length,1);
  assert.ok(game.surface.blocked(13.5,11.5,front.y));
});

test('all rotations, vertical courses, overlap rejection and free placement',async()=>{
  for (const turn of [0,1,2,3]) {
    const {game,p,place}=buildFixture();
    const deck=await place('floor',12.5,12.5,turn);
    const x=deck.x+(turn%2?1:0),z=deck.z+(turn%2?0:-1);
    const low=await place('wall',x,z,turn);
    const high=await place('wall',x,z,turn,true);
    close(low.y+2.2,high.y);
    assert.equal(high.turn,turn);
    assert.ok(high.connections.includes(low.id));
    const roof=await place('roof',deck.x,deck.z,turn);
    close(roof.y,high.y+2.2);
    const overlap=layout(game.surface,game.pieces,p.body,{kind:'wall',x,z,turn,snap:false});
    assert.equal(overlap.error,'Space occupied');
    const free=layout(game.surface,[],p.body,{kind:'support',x:11.16,z:11.38,turn,snap:false});
    close(free.piece.x,11.16);
    close(free.piece.z,11.38);
  }
});

test('signed chunk order, environmental clustering and nested abundance',async()=>{
  const regions=[];
  for(let x=-2;x<=2;x++) for(let z=-2;z<=2;z++) regions.push(chunk(x,z));
  const game=create('standard',regions);
  const reverse=create('standard',[...regions].reverse());
  assert.deepEqual(game.nodes,reverse.nodes);
  const abundant=create('abundant',regions), scarce=create('scarce',regions);
  for (const [sparse,dense] of [[scarce,game],[game,abundant]]) {
    assert.ok(sparse.nodes.size<dense.nodes.size);
    for (const node of sparse.visible()) assert.equal(dense.nodes.get(node.id).kind,node.kind);
  }
  let green=0,bare=0,trees=0,strays=0;
  for(let x=-64;x<96;x++) for(let z=-64;z<96;z++) {
    const f=habitat(seedKey(17),x,z,3,7200,5900);
    const tree=game.nodes.get(x+','+z)?.kind==='wood';
    if(f.woodland>.7){green++; if(tree) trees++;}
    if(f.woodland<.15){bare++; if(tree) strays++;}
  }
  assert.ok(trees/green>5*strays/bare);
  const berry=game.visible().find(n=>n.kind==='berries');
  const p=game.player;
  Object.assign(p.body,{x:berry.x,z:berry.z,y:game.surface.sample(berry.x,berry.z).height});
  let withdrawals=0;
  const gather=()=>game.act({id:p.id,seq:p.seq+1,steps:[],action:berry.id},async()=>{
    withdrawals++;
    return '{"taken":true}';
  });
  await gather();
  game.add({side,chunks:regions});
  game.advance(239);
  assert.equal(await gather(),'Already gathered');
  game.advance(240);
  assert.match(await gather(),/^\+1/);
  assert.equal(withdrawals,2);
});
