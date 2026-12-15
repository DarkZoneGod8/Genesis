// Dimensions are local width, height and depth. Quarter turns keep boxes axis-aligned.
export const components = {
  foundation:{size:[2,.4,2],cost:{wood:2,stones:1}},
  floor:{size:[2,.14,2],cost:{wood:2}},
  wall:{size:[1.86,2.2,.14],cost:{wood:2}},
  doorway:{size:[1.86,2.2,.14],cost:{wood:2}},
  roof:{size:[2,.18,2],cost:{wood:2}},
  beam:{size:[1.86,.16,.14],cost:{wood:1}},
  support:{size:[.14,2.2,.14],cost:{wood:1}},
  campfire:{size:[.66,.42,.66],cost:{stones:2,branches:1}}
};
const deck = kind => kind==='foundation' || kind==='floor';
const raised = kind => kind==='roof' || kind==='beam';

export function boxes(piece) {
  const {kind,x,y,z,turn} = piece;
  const [w,h,d] = components[kind].size;
  const parts = kind==='doorway' ? [[-.77,0,.32,1.9],[.77,0,.32,1.9],[0,1.9,w,.3]] : [[0,0,w,h]];
  return parts.map(([offset,base,width,height])=>({
    x:x+(turn%2?0:offset),z:z+(turn%2?offset:0),y:y+base,
    w:turn%2?d:width,d:turn%2?width:d,h:height
  }));
}

export function inside(box,x,z,radius=0) {
  return Math.abs(box.x-x)<box.w/2+radius && Math.abs(box.z-z)<box.d/2+radius;
}
function intersects(a,b,gap) {
  return Math.abs(a.x-b.x)<(a.w+b.w)/2+gap && Math.abs(a.z-b.z)<(a.d+b.d)/2+gap &&
    a.y<b.y+b.h+gap && b.y<a.y+a.h+gap;
}

export function layout(surface,pieces,body,request) {
  const {kind,turn,snap} = request;
  let {x,z} = request;
  if (typeof kind!=='string' || !Object.hasOwn(components,kind) || !Number.isInteger(turn) || turn<0 || turn>3 ||
      !Number.isFinite(x) || !Number.isFinite(z)) return {error:'Invalid placement'};
  const spec = components[kind];
  const [w,h,d] = spec.size;
  if (snap) {
    const grid = (v,size)=>size===.14 ? Math.round(v) : Math.round(v-.5)+.5;
    x = grid(x,turn%2?d:w);
    z = grid(z,turn%2?w:d);
    const nearest = pieces.filter(p=>deck(p.kind)).sort((a,b)=>
      Math.hypot(a.x-x,a.z-z)-Math.hypot(b.x-x,b.z-z))[0];
    if (nearest && Math.hypot(nearest.x-x,nearest.z-z)<3.1) {
      const align = (v,center,size) => {
        const sign = v>=center?1:-1;
        if (size===.14) return center+sign;
        return center+(Math.abs(v-center)>1?sign*2:0);
      };
      if (kind!=='campfire') {
        x = align(request.x,nearest.x,turn%2?d:w);
        z = align(request.z,nearest.z,turn%2?w:d);
      }
    }
  }
  const heights = [];
  for (const i of [-.5,0,.5]) for (const j of [-.5,0,.5]) {
    const g = surface.sample(x+i*(turn%2?d:w),z+j*(turn%2?w:d),true);
    if (!g?.passable) return {error:'Requires dry ground'};
    heights.push(g.height);
  }
  const high = Math.max(...heights);
  const base = pieces.find(p=>deck(p.kind) && Math.abs(p.x-x)<=1.01 && Math.abs(p.z-z)<=1.01);
  let level = base && !deck(kind) ? base.y+base.size[1] : high;
  if (snap && deck(kind)) {
    const neighbor = pieces.find(p=>deck(p.kind) && Math.abs(p.x-x)+Math.abs(p.z-z)<2.01);
    if (neighbor) level=neighbor.y+neighbor.size[1]-.06;
  }
  if (raised(kind)) {
    const upright = pieces.find(p=>['wall','support','doorway'].includes(p.kind) &&
      Math.abs(p.x-x)<=1.05 && Math.abs(p.z-z)<=1.05);
    if (upright) level=upright.y;
  }
  const y = deck(kind)?level+.06-h:level+(raised(kind)?2.2:0);
  const piece = {kind,x,y,z,turn,size:spec.size,material:kind==='campfire'?'stone':'wood',connections:[]};
  piece.collision = boxes(piece);
  const fail = error=>({piece,error});
  if (Math.hypot(x-body.x,z-body.z,level-body.y)>4.8) return fail('Out of reach');
  if (!raised(kind) && (level<high-.05 || level-Math.min(...heights)>.65)) return fail('Find more level ground');
  if (!deck(kind) && piece.collision.some(b=>inside(b,body.x,body.z,.23) && b.y<body.y+1.6)) return fail('Step clear');
  for (const other of pieces) {
    const touches = gap => piece.collision.some(a=>other.collision.some(b=>intersects(a,b,gap)));
    if (touches(-.001)) return fail('Space occupied');
    if (touches(.025)) piece.connections.push(other.id);
  }
  if (raised(kind) && !pieces.some(p=>piece.connections.includes(p.id) &&
    ['wall','support','doorway','beam'].includes(p.kind))) return fail('Needs a supporting component');
  return {piece};
}

export function blockedTiles(pieces) {
  const cells = new Set();
  for (const piece of pieces) {
    if (deck(piece.kind) || raised(piece.kind)) continue;
    for (const b of piece.collision) {
      for (let x=Math.floor(b.x-b.w/2);x<=Math.floor(b.x+b.w/2);x++)
        for (let z=Math.floor(b.z-b.d/2);z<=Math.floor(b.z+b.d/2);z++)
          if (inside(b,x+.5,z+.5,.46)) cells.add(x+','+z);
    }
  }
  return [...cells];
}

export function walkSurface(surface,pieces) {
  surface.structures = pieces;
  surface.ceiling = (x,z,y)=>{
    let ceiling=Infinity;
    for (const p of pieces) for (const b of p.collision) {
      if (inside(b,x,z,.17) && b.y>=y+1.56-.0001) ceiling=Math.min(ceiling,b.y-1.56);
    }
    return ceiling;
  };
  surface.blocked = (x,z,y)=>pieces.some(p=>!deck(p.kind) && p.collision.some(b=>
    inside(b,x,z,.17) && y+1.56>b.y && y<b.y+b.h));
}
