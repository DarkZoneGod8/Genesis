import {inside} from './building.mjs';
import {exchange} from './items.mjs';

// Species data is shared by the preview and the authoritative session.
// All durations are simulation ticks, independent of the frame rate.
export const berry = {
  seed:'berrySeed', produce:'berries', seeds:1, wildRepeat:240, minWater:2000,
  terrain:[0,0,100,105,45,76,15], stress:80,
  bands:[
    {min:68,first:160,repeat:120,yield:3,label:'Rich loam'},
    {min:40,first:220,repeat:160,yield:2,label:'Healthy soil'},
    {min:0,first:300,repeat:220,yield:1,label:'Thin soil'}
  ]
};

export function conditions(surface,x,z,species=berry) {
  const side=surface.side, cx=Math.floor(x/side), cz=Math.floor(z/side);
  const chunk=surface.chunks.get(cx+','+cz);
  if (!chunk) return null;
  const i=(z-cz*side)*side+x-cx*side;
  const moisture=chunk.moisture?.[i]??0, fertility=chunk.capacity[i];
  const suitability=species.terrain[chunk.terrain[i]];
  const score=suitability*(.55*fertility/20+.45*Math.min(1,moisture/6500));
  const band=moisture<species.minWater || suitability<20 || !fertility
    ? {first:species.stress,repeat:species.stress,yield:0,label:'Hostile soil · likely to wilt'}
    : species.bands.find(b=>score>=b.min);
  return {moisture,fertility,...band};
}

export function plantingSite(surface,nodes,body,{x,z},species=berry) {
  if (![x,z].every(Number.isSafeInteger)) return {error:'Choose a tile'};
  const X=x+.5,Z=z+.5;
  const g=surface.sample(X,Z,true);
  if (!g?.passable) return {error:'Find dry land'};
  if (Math.hypot(body.x-X,body.z-Z,body.y-g.height)>2.6) return {error:'Move closer'};
  if (!body.grounded) return {error:'Stand on solid ground'};
  if (Math.hypot(g.dx,g.dz)>1) return {error:'Too steep'};
  for (const p of surface.structures??[]) {
    if (p.collision.some(b=>inside(b,X,Z,.46))) return {error:'Clear of buildings only'};
  }
  for (let i=x-1;i<=x+1;i++) for (let j=z-1;j<=z+1;j++) {
    const n=nodes.get(i+','+j);
    if (!n || n.ready===Infinity || n.stage==='dead') continue;
    if (i===x && j===z) return {error:'Site occupied'};
    if (['crop','wood','berries'].includes(n.kind)) return {error:'Leave growing space'};
  }
  return conditions(surface,x,z,species);
}

export function crop([x,z,stage,fruit]) {
  return {id:x+','+z,x:x+.5,z:z+.5,kind:'crop',stage,fruit,ready:0};
}

// Account and location are supplied by the acting entity. The bridge is private.
// Stage inventory first so failed world changes have no material cost.
export async function sow(actor, surface, nodes, action, command, species=berry) {
  const slot=actor.slots[actor.selected];
  if (slot?.kind!==species.seed || !slot.qty) return 'Equip seeds in the hotbar';
  const site=plantingSite(surface,nodes,actor.body,action,species);
  if (site.error) return site.error;
  const {x,z}=action;
  const ok=await command(['sow',x,z,site.first,site.repeat,site.yield].join(' '));
  if (ok!=='true') return 'Site unavailable';
  if (!--slot.qty) actor.slots[actor.selected]=null;
  const plant=crop([x,z,'seed',0]);
  nodes.set(plant.id,plant);
  return 'Seed planted · '+site.label;
}

export async function harvest(actor,node,tick,command,species=berry) {
  const wild=node.kind==='berries';
  const qty=wild?1:node.fruit;
  if (!qty) return node.stage==='dead'?'Withered · try richer soil':'No ripe fruit yet';
  const draft={...actor};
  // The legacy one-slot survival challenge can still gather a meal.
  const seeds=actor.slots.length===1?0:species.seeds;
  const error=exchange(draft,{},{[species.produce]:qty,...(seeds?{[species.seed]:seeds}:{})});
  if (error) return error;
  const location=Math.floor(node.x)+' '+Math.floor(node.z);
  if (wild) {
    const result=JSON.parse(await command('berry '+location));
    node.ready=tick+species.wildRepeat;
    if (!result.taken) return 'Foragers have picked these berries';
  } else {
    if (await command('pick '+location+' '+qty)!=='true') return 'Fruit unavailable';
    node.fruit=0;
    node.stage='mature';
  }
  actor.slots=draft.slots;
  return '+'+qty+' berries'+(seeds?' · +'+seeds+' seed · Select seeds and press R':'');
}
