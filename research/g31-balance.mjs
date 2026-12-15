import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {Game} from '../viewer/inhabitant.mjs';
import {DEFAULT_GEOGRAPHY,geographyParams} from '../viewer/geography.mjs';

const exe=resolve(process.env.GENESIS_VIEWER_BRIDGE??'target/release/viewer_bridge'+(process.platform==='win32'?'.exe':''));
const kinds=['wood','branches','berries','stones','rock'];
function run(commands) {
  return execFileSync(exe,[],{input:commands.join('\n')+'\n',encoding:'utf8',maxBuffer:64*1024*1024})
    .trim().split('\n').map(JSON.parse);
}

// Frozen G3 baseline from b5abd6b.
function legacy(world) {
  const nodes=[];
  for (const chunk of world.chunks) for (const [i,type] of chunk.terrain.entries()) {
    if (type<2) continue;
    const x=chunk.x*64+i%64,z=chunk.y*64+Math.floor(i/64);
    let n=Math.imul(x,73856093)^Math.imul(z,19349663)^Number(world.seed);
    n=Math.imul(n^(n>>>16),0x45d9f3b);
    const r=((n^(n>>>16))>>>0)/4294967296;
    let kind;
    if (r<.055 && chunk.capacity[i]) kind='berries';
    else if (r>=.055 && r<(type>=5?.11:.073)) kind='stones';
    else if (r>=.11 && r<.14) kind='branches';
    else if (r>=.14 && r<(type===3?.34:.17) && type!==6) kind='wood';
    else if (r>=.35 && r<(type>=5?.39:.36)) kind='rock';
    if (kind) nodes.push({kind,x:x+.5,z:z+.5});
  }
  return nodes;
}

// A patch is a connected component with same-kind links of at most four tiles.
function spacing(nodes) {
  const pending=new Map(nodes.map(n=>[n.x+','+n.z,n]));
  const centers=[];
  for (const node of pending.values()) {
    pending.delete(node.x+','+node.z);
    const queue=[node];
    let sx=0,sz=0;
    for (const {x,z} of queue) {
      sx+=x; sz+=z;
      for (let i=-4;i<=4;i++) for (let j=-4;j<=4;j++) {
        if (i*i+j*j>16) continue;
        const key=(x+i)+','+(z+j);
        if (pending.has(key)) {queue.push(pending.get(key));pending.delete(key);}
      }
    }
    centers.push([sx/queue.length,sz/queue.length]);
  }
  return centers.map(([x,z],i)=>Math.min(...centers.map(([a,b],j)=>i===j?Infinity:Math.hypot(x-a,z-b))));
}
const modes=['G3','abundant','standard','scarce'];
const stats=modes.map(()=>({counts:kinds.map(()=>0),spacing:kinds.map(()=>[]),alive:[],picked:[],local:[]}));
let land=0;
for (const seed of [17,8,13,71,88,2026]) {
  const settings={...DEFAULT_GEOGRAPHY,seed:String(seed),capacity:24};
  const options={...geographyParams(settings),seed,population:40,policy:'navigate',expandable:1,chunk_budget:9,
    initial_food:20,vision:5,metabolism:1,harvest:3,regeneration:1,ticks:400};
  const config='config '+Object.entries(options).map(([k,v])=>k+'='+v).join(' ');
  const setup=[config,'traversal '+Math.floor(Math.tan(43*Math.PI/180)*10000/96)];
  for (let x=-1;x<=1;x++) for (let z=-1;z<=1;z++) if (x||z) setup.push('stream '+x+' '+z);
  const rows=run([...setup,'snapshot']);
  if (rows[0].error) {console.log('skip',seed,rows[0].error);continue;}
  const world=rows.at(-1);
  if (world.error) {console.log('skip',seed,world.error);continue;}
  land+=world.chunks.reduce((sum,c)=>sum+c.terrain.filter(t=>t>=2).length,0);
  for (const [index,mode] of modes.entries()) {
    const data=stats[index];
    const game=new Game(world,{...settings,abundance:index?mode:'standard'});
    const nodes=index?game.visible():legacy(world);
    const {x,z}=game.player.body;
    data.local.push(nodes.filter(n=>Math.hypot(n.x-x,n.z-z)<=5).length);
    const nearest=[];
    for (const [i,kind] of kinds.entries()) {
      const group=nodes.filter(n=>n.kind===kind);
      data.counts[i]+=group.length;
      data.spacing[i].push(...spacing(group));
      nearest.push(Math.min(...group.map(n=>Math.hypot(n.x-x,n.z-z))).toFixed(1));
    }
    if (mode==='standard') console.log('seed',seed,'spawn',x,z,'nearest',nearest);
    const berries=nodes.filter(n=>n.kind==='berries').sort((a,b)=>Math.hypot(a.x-x,a.z-z)-Math.hypot(b.x-x,b.z-z));
    const script=[...setup];
    for (let i=0;i<400;i++) {
      if (i%100===0 && berries.length) {
        const site=berries[(i/100)%berries.length];
        script.push('berry '+Math.floor(site.x)+' '+Math.floor(site.z));
      }
      script.push('game-tick');
    }
    const rows=run(script);
    data.alive.push(rows.at(-1).population);
    data.picked.push(rows.filter(r=>r.taken).length);
  }
}
console.log('land',land,kinds);
for (const [i,d] of stats.entries()) console.log(modes[i],JSON.stringify({
  per1000:d.counts.map(n=>+(1000*n/land).toFixed(2)),
  spacing:d.spacing.map(list=>+list.sort((a,b)=>a-b)[Math.floor(list.length/2)].toFixed(1)),
  alive:d.alive,picked:d.picked,local:d.local
}));
