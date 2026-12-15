import assert from 'node:assert/strict';
import {test} from 'node:test';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {conditions,plantingSite,sow,harvest,crop} from './agriculture.mjs';
import {TerrainSurface} from './terrain-surface.mjs';
import {DEFAULT_GEOGRAPHY,geographyParams} from './geography.mjs';
import {Game} from './inhabitant.mjs';

const executable=process.env.GENESIS_VIEWER_BRIDGE??fileURLToPath(new URL(
  '../target/release/viewer_bridge'+(process.platform==='win32'?'.exe':''),import.meta.url));
const config='config '+Object.entries({...geographyParams(DEFAULT_GEOGRAPHY),seed:8,
  expandable:1,population:1,ticks:1000}).map(([k,v])=>k+'='+v).join(' ');
function bridge(commands) {
  return execFileSync(executable,[],{encoding:'utf8',maxBuffer:8*1024*1024,
    input:[config,...commands,''].join('\n')}).trim().split('\n').map(s=>JSON.parse(s));
}

test('seed, space, reach, building and pack failures conserve inventory',async()=>{
  const surface=new TerrainSurface(8,0,96);
  surface.add({x:0,y:0,corners:Array(81).fill(0),terrain:Array(64).fill(2),
    moisture:Array(64).fill(5200),capacity:Array(64).fill(10)});
  const actor={body:{x:3.5,z:3.5,y:0,grounded:true},selected:0,
    slots:[{kind:'berrySeed',qty:2},null],stackLimit:12};
  const nodes=new Map(),site={x:3,z:5};
  const plant=(a,command=()=>assert.fail('invalid action reached engine'))=>sow(actor,surface,nodes,a,command);
  assert.match(await plant({x:7,z:7}),/closer/);
  assert.match(await plant({x:3.1,z:5}),/tile/);
  actor.selected=1;
  assert.match(await plant(site),/Equip/);
  actor.selected=0;
  surface.chunks.get('0,0').terrain[43]=0;
  assert.match(await plant(site),/land/);
  surface.chunks.get('0,0').terrain[43]=2;
  surface.structures=[{collision:[{x:3.5,z:5.5,w:1,d:1}]}];
  assert.match(await plant(site),/buildings/);
  surface.structures=[];
  await plant(site,async()=>'false');
  assert.equal(actor.slots[0].qty,2);
  await plant(site,async()=>'true');
  assert.match(await plant(site),/occupied/);
  assert.match(await plant({x:4,z:5}),/space/);
  assert.equal(actor.slots[0].qty,1);
  const ripe=crop([3,5,'ripe',2]);
  actor.slots[1]={kind:'wood',qty:1};
  assert.equal(await harvest(actor,ripe,0,()=>assert.fail()),'Pack full');
  actor.slots[1]=null;
  await harvest(actor,ripe,0,async()=>'false');
  assert.equal(ripe.fruit,2);
  assert.equal(actor.slots[1],null);
  await harvest(actor,ripe,0,async()=>'true');
  assert.equal(ripe.fruit,0);
  assert.equal(actor.slots[1].qty,2);
  assert.equal(actor.slots[0].qty,2);
});

test('compare real soils and replay through a chunk revisit',()=>{
  const [world]=bridge([]);
  const game=new Game(world,{...DEFAULT_GEOGRAPHY,capacity:20});
  const sites=new Map();
  for(let x=2;x<62;x++) for(let z=2;z<62;z++) {
    const g=game.surface.sample(x+.5,z+.5);
    const body={x:x+.5,z:z+.5,y:g.height,grounded:true};
    const site=plantingSite(game.surface,game.nodes,body,{x,z});
    if (site.error || sites.has(site.yield)) continue;
    if ([...sites.values()].some(p=>Math.hypot(p.x-x,p.z-z)<3)) continue;
    sites.set(site.yield,{x,z,...conditions(game.surface,x,z)});
  }
  console.log('seed 8 soil samples',Array.from(sites.values()));
  assert.equal(sites.size,4);
  const commands=['traversal 95',...[...sites.values()].map(p=>
    ['sow',p.x,p.z,p.first,p.repeat,p.yield].join(' ')),
    'stream 1 0','stream 0 0',...Array(300).fill('game-tick')];
  const run=()=>bridge(commands).slice(-300).map(w=>w.plots);
  const plots=run();
  assert.deepEqual(plots,run());
  for(const p of sites.values()) {
    const row=t=>plots[t-1].find(([x,z])=>p.x===x && p.z===z);
    assert.equal(row(p.first-1)[3],0);
    assert.equal(row(p.first)[2],p.yield?'ripe':'dead');
    assert.equal(row(p.first)[3],p.yield);
  }
});
