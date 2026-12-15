// Fields use signed global tile coordinates. Nothing here consumes simulation RNG.
export const abundance = {
  abundant: {wood:2.6, branches:2.5, berries:2, stones:2.5, rock:2.8},
  standard: {wood:1, branches:1, berries:1, stones:1, rock:1},
  scarce: {wood:.48, branches:.55, berries:.63, stones:.5, rock:.4}
};

export function seedKey(seed) {
  const n = BigInt(seed);
  return Number((n ^ (n >> 32n)) & 0xffffffffn);
}

function hash(seed,x,z,channel) {
  let h = seed ^ Math.imul(x,0x9e3779b1) ^ Math.imul(z,0x85ebca77) ^ Math.imul(channel,0xc2b2ae35);
  h = Math.imul(h ^ h>>>16,0x7feb352d);
  h = Math.imul(h ^ h>>>15,0x846ca68b);
  return ((h ^ h>>>16)>>>0)/4294967296;
}
function field(seed,x,z,channel,scale) {
  const i=Math.floor(x/scale), j=Math.floor(z/scale);
  const smooth=t=>t*t*(3-2*t);
  const u=smooth(x/scale-i), v=smooth(z/scale-j);
  const row=k=>hash(seed,i,k,channel)*(1-u)+hash(seed,i+1,k,channel)*u;
  return row(j)*(1-v)+row(j+1)*v;
}
const clamp=t=>Math.max(0,Math.min(1,t));

export function habitat(seed,x,z,type,moisture,elevation) {
  const wet=moisture/10000;
  const canopy=field(seed,x,z,1,19)*.72+field(seed,x,z,2,7)*.28;
  const forest=clamp((canopy+.23*wet+(type===3 ? .19 : 0)-.61)*3.4);
  const woodland=forest*(type===6 ? 0 : type===4 ? .18 : type===5 ? .62 : 1);
  const ledge=field(seed,x,z,3,16)*.7+field(seed,x,z,4,6)*.3;
  const stone=clamp((ledge+.22*clamp((elevation-5800)/3000)-.64)*3.8);
  const grove=clamp((field(seed,x,z,5,10)+wet*.13-.66)*4);
  return {woodland,stone,grove};
}

export function resourceAt(seed,x,z,chunk,i,mode) {
  const type=chunk.terrain[i];
  if (type<2) return;
  const {woodland,stone,grove}=habitat(seed,x,z,type,chunk.moisture?.[i]??6000,chunk.elevation?.[i]??6000);
  const rates=abundance[mode];
  // One potential species per tile. Abundance only thins that fixed population.
  const roll=hash(seed,x,z,6);
  const chance=hash(seed,x,z,7);
  if (roll<.25) {
    if (type!==6 && chance<rates.wood*(.006+.45*woodland**2)) return 'wood';
  } else if (roll<.45) {
    if (chance<rates.branches*(.009+.19*woodland+.025*grove)) return 'branches';
  } else if (roll<.68) {
    if (chunk.capacity[i]>0 && chance<rates.berries*(.006+.36*grove**2)*(type===6 ? .34 : 1)) return 'berries';
  } else if (roll<.9) {
    if (chance<rates.stones*(.012+.18*stone)) return 'stones';
  } else if (stone>.35 && chance<rates.rock*.2*stone**2) return 'rock';
}
