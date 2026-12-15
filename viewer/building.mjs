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

const upright = kind => ['wall','doorway','support'].includes(kind);
const span = kind => ['wall','doorway','beam'].includes(kind);
const top = piece => piece.y+piece.size[1];
const close = (a,b) => Math.abs(a-b)<.0001;

function ends(p) {
  return [-1,1].map(sign=>({
    x:p.x+(p.turn%2?0:sign),z:p.z+(p.turn%2?sign:0)
  }));
}

// Two spans share one post. Reassign ownership if the first span is removed.
function joints(piece,others) {
  if (!span(piece.kind)) return [];
  const h=piece.size[1];
  return ends(piece).filter(({x,z})=>!others.some(other=>
    other.collision.some(b=>close(b.x,x) && close(b.z,z) && close(b.y,piece.y) &&
      close(b.h,h) && close(b.w,.14) && close(b.d,.14))))
    .map(({x,z})=>({x,z,y:piece.y,w:.14,h,d:.14,post:true}));
}

export function reconnect(pieces) {
  const rebuilt=[];
  for (const original of pieces) {
    const p={...original,connections:[],collision:boxes(original)};
    p.collision.push(...joints(p,rebuilt));
    for (const neighbor of rebuilt) {
      if (!p.collision.some(a=>neighbor.collision.some(b=>intersects(a,b,.001)))) continue;
      p.connections.push(neighbor.id);
      neighbor.connections.push(p.id);
    }
    rebuilt.push(p);
  }
  return rebuilt;
}

// Sockets are expressed in world coordinates, including the supporting surface.
function attachment(pieces,request) {
  const {kind,x,z,turn,upper}=request;
  let best, score=1.32;
  function offer(a,b,height,orientation,label) {
    const distance=Math.hypot(a-x,b-z);
    if (request.lockAxis && span(kind) && orientation%2!==turn%2) return;
    const rank=distance+(orientation%2===turn%2?0:.08);
    if (rank>score || (rank===score && (!best || best.height>=height))) return;
    score=rank;
    best={x:a,z:b,height,turn:orientation,label};
  }
  for (const p of pieces) {
    if (Math.abs(p.x-x)>3.5 || Math.abs(p.z-z)>3.5) continue;
    if (upper && upright(kind) && upright(p.kind)) {
      if ((kind==='support')===(p.kind==='support')) offer(p.x,p.z,top(p),p.turn,'upper course');
      continue;
    }
    if (deck(p.kind) && !upper) {
      if (deck(kind)) {
        for (const [dx,dz] of [[2,0],[-2,0],[0,2],[0,-2]]) offer(p.x+dx,p.z+dz,top(p),turn,'deck edge');
      } else if (kind==='support') {
        for (const dx of [-1,1]) for (const dz of [-1,1]) offer(p.x+dx,p.z+dz,top(p),turn,'corner');
      } else if (span(kind)) {
        for (const sign of [-1,1]) {
          offer(p.x,p.z+sign,top(p),turn-turn%2,'wall edge');
          offer(p.x+sign,p.z,top(p),turn-turn%2+1,'wall edge');
        }
      } else if (kind==='campfire') offer(p.x,p.z,top(p),turn,'deck surface');
    }
    if (upright(p.kind) && kind==='roof') {
      if (p.kind==='support') {
        for (const dx of [-1,1]) for (const dz of [-1,1]) offer(p.x+dx,p.z+dz,top(p),turn,'post top');
      } else for (const sign of [-1,1]) {
        offer(p.x+(p.turn%2?sign:0),p.z+(p.turn%2?0:sign),top(p),turn,'wall top');
      }
    }
    if (kind==='beam' && p.kind==='support') {
      for (const sign of [-1,1]) offer(p.x+(turn%2?0:sign),p.z+(turn%2?sign:0),p.y,turn,'support');
    }
    if (p.attachment!=='upper course' && !upper && (kind==='wall'||kind==='doorway') && (p.kind==='wall'||p.kind==='doorway')) {
      for (const end of ends(p)) for (const sign of [-1,1]) {
        const a=end.x+(turn%2?0:sign), b=end.z+(turn%2?sign:0);
        if (!close(a,p.x)||!close(b,p.z)) offer(a,b,p.y,turn,'wall end');
      }
    }
    if (kind==='roof' && p.kind==='roof') {
      for (const [dx,dz] of [[2,0],[-2,0],[0,2],[0,-2]]) offer(p.x+dx,p.z+dz,p.y,turn,'roof edge');
    }
  }
  return best;
}

export function layout(surface,pieces,body,request) {
  const {kind,snap,upper=false} = request;
  let {turn}=request;
  let {x,z} = request;
  if (typeof kind!=='string' || !Object.hasOwn(components,kind) || !Number.isInteger(turn) || turn<0 || turn>3 ||
      !Number.isFinite(x) || !Number.isFinite(z)) return {error:'Invalid placement'};
  const spec = components[kind];
  const [w,h,d] = spec.size;
  const socket=snap && attachment(pieces,request);
  if (upper && (!snap || !upright(kind) || !socket)) return {error:'Aim at an upright to stack'};
  if (socket) ({x,z,turn}=socket);
  else if (snap) {
    const grid=(v,size)=>size===.14?Math.round(v):Math.round(v-.5)+.5;
    x=grid(x,turn%2?d:w);
    z=grid(z,turn%2?w:d);
  }
  const heights = [];
  for (const i of [-.5,0,.5]) for (const j of [-.5,0,.5]) {
    const g = surface.sample(x+i*(turn%2?d:w),z+j*(turn%2?w:d),true);
    if (!g?.passable) return {error:'Requires dry ground'};
    heights.push(g.height);
  }
  const high = Math.max(...heights);
  const base=pieces.find(p=>deck(p.kind) && Math.abs(p.x-x)<=1.001 && Math.abs(p.z-z)<=1.001);
  let level=base && !deck(kind)?top(base):high;
  if (deck(kind)) level=high+.06;
  if (raised(kind)) {
    const supports=pieces.filter(p=>(upright(p.kind)||p.kind==='beam') &&
      Math.abs(p.x-x)<=1.08 && Math.abs(p.z-z)<=1.08);
    level=supports.length?Math.max(...supports.map(top)):high+2.2;
  }
  if (socket) level=socket.height+(kind==='beam'?2.2:0);
  const y=deck(kind)?level-h:level;
  const piece = {kind,x,y,z,turn,attachment:socket?.label??'ground',size:spec.size,material:kind==='campfire'||kind==='foundation'?'stone':'wood',connections:[]};
  piece.collision = boxes(piece);
  piece.collision.push(...joints(piece,pieces));
  const fail = error=>({piece,error});
  if (Math.hypot(x-body.x,z-body.z,level-body.y)>(raised(kind)||upper?6:4.8)) return fail('Out of reach');
  if (!raised(kind) && !upper && (level<high-.001 || level-Math.min(...heights)>.72)) return fail('Find more level ground');
  if (!deck(kind) && piece.collision.some(b=>inside(b,body.x,body.z,.23) && b.y<body.y+1.6)) return fail('Step clear');
  for (const other of pieces) {
    const touches = gap => piece.collision.some(a=>other.collision.some(b=>intersects(a,b,gap)));
    if (touches(-.001)) return fail('Space occupied');
    if (touches(.001)) piece.connections.push(other.id);
  }
  if (upper && !pieces.some(p=>piece.connections.includes(p.id) && close(top(p),y))) return fail('Needs a supporting component');
  if (raised(kind) && !pieces.some(p=>piece.connections.includes(p.id) &&
    ['wall','support','doorway','beam'].includes(p.kind))) return fail('Needs a supporting component');
  return {piece};
}

// Both sides resolve against the same resources and last authoritative agent centers.
export function placement(surface,pieces,player,request,nodes,agents) {
  const result=layout(surface,pieces,player.body,request);
  if (result.error) return result;
  const {piece}=result;
  const fail=error=>({piece,error});
  if (pieces.length>=512) return fail('Building limit reached');
  for (let x=Math.floor(piece.x)-2;x<=Math.floor(piece.x)+2;x++) {
    for (let z=Math.floor(piece.z)-2;z<=Math.floor(piece.z)+2;z++) {
      const node=nodes.get(x+','+z);
      if (!node || node.ready===Infinity || node.stage==='dead' || !['wood','rock','crop'].includes(node.kind)) continue;
      const ground=surface.sample(node.x,node.z,true).height;
      if (piece.collision.some(b=>inside(b,node.x,node.z,node.kind==='crop'?.46:.13) &&
          (node.kind==='crop' || b.y<ground+(node.kind==='rock'?1:4)))) return fail('Clear the site first');
    }
  }
  const occupied=new Set(blockedTiles([piece]));
  if (agents.some(a=>occupied.has(a.x+','+a.y))) return fail('A forager is in the way');
  for (const [material,n] of Object.entries(components[piece.kind].cost)) {
    if ((player.items[material]??0)<n) return fail('Need '+n+' '+material);
  }
  return result;
}

export function blockedTiles(pieces) {
  const cells = new Set();
  for (const piece of pieces) {
    if (deck(piece.kind) || raised(piece.kind) || piece.attachment==='upper course') continue;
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
