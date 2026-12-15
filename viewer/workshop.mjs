import {items, recipes, equipped} from './items.mjs';
import {components, placement as resolvePlacement, walkSurface} from './building.mjs';

const $ = id => document.getElementById(id);
const cost = ingredients => Object.entries(ingredients).map(([k,n])=>n+' '+k).join(' · ');
const button = (text,click) => {
  const b = document.createElement('button');
  b.textContent = text;
  b.onclick = click;
  return b;
};

export function workshop(THREE,scene,avatar,send,texture) {
  let pack, selected=0, dragging, signature='', building=null, turn=0, snap=true, reach=2.5;
  let resolvedTurn=0;
  let focus=0, upper=false, lockAxis=false;
  let pieces=[], drops=[], placement, nearest, previous='';
  const cube = new THREE.BoxGeometry();
  const materials = {};
  for (const [name,color] of Object.entries({wood:0x99663e,light:0xc09864,stone:0x87908c,coal:0x553624,shingle:0x704133})) {
    materials[name]=new THREE.MeshStandardMaterial({color,map:texture,flatShading:true});
  }
  materials.fire = new THREE.MeshBasicMaterial({color:0xff9539});
  const preview = [0xcf6750,0xb2e3b2].map(color=>new THREE.MeshBasicMaterial({color,transparent:true,opacity:.55,depthWrite:false}));
  const outline = new THREE.EdgesGeometry(cube);
  const edgePaint = new THREE.LineBasicMaterial({color:0xfff2bf,transparent:true,opacity:.92});
  const built = new THREE.Group(), ghost = new THREE.Group(), tool = new THREE.Group();
  scene.add(built,ghost);
  avatar.children[5].add(tool);
  tool.position.set(.04,-.15,.12);
  tool.rotation.x=.88;
  function box(root,material,x,y,z,w,h,d) {
    const mesh = new THREE.Mesh(cube,material);
    mesh.scale.set(w,h,d);
    mesh.position.set(x,y,z);
    mesh.castShadow = !material.transparent;
    root.add(mesh);
    return mesh;
  }
  function model(root,p,paint) {
    for (const b of p.collision) {
      if (paint) {
        const edges=new THREE.LineSegments(outline,edgePaint);
        edges.position.set(b.x,b.y+b.h/2,b.z);
        edges.scale.set(b.w,b.h,b.d);
        root.add(edges);
      }
      const boards = !paint && !b.post && ['wall','roof','floor','foundation'].includes(p.kind)?6:1;
      const vertical = p.kind==='wall';
      const across = p.turn%2===0;
      for (let i=0;i<boards;i++) {
        const offset = (i+.5)/boards-.5;
        const panel = vertical || (!vertical && across);
        const timber=i%3?materials.wood:materials.light;
        const material=p.kind==='roof'?materials.shingle:b.post || p.kind==='support' ? materials.coal :
          p.material==='stone' ? materials.stone : timber;
        box(root,paint??material,b.x+(!vertical && !across?offset*b.w:0),
          b.y+b.h/2+(vertical?offset*b.h:0),b.z+(!vertical && across?offset*b.d:0),
          panel?b.w:b.w/boards,vertical?b.h/boards:b.h,!vertical&&across?b.d/boards:b.d);
      }
    }
    if (p.kind==='campfire') box(root,paint??materials.fire,p.x,p.y+.55,p.z,.24,.42,.24).rotation.z=.25;
  }
  function refreshWorld(result,surface) {
    if (!result.pieces) return;
    pieces=result.pieces;
    drops=result.drops;
    walkSurface(surface,pieces);
    built.clear();
    for (const p of pieces) model(built,p);
    for (const d of drops) {
      const y=surface.sample(d.x,d.z).height;
      box(built,materials.light,d.x,y+.14,d.z,.34,.28,.34);
      box(built,materials.coal,d.x,y+.15,d.z,.08,.31,.36);
    }
  }
  function inventory(open) {
    $('inventory').classList.toggle('hidden',!open);
    if (open) {
      document.exitPointerLock?.();
      building=null;
      ghost.clear();
      draw();
    }
  }
  function draw() {
    $('slots').replaceChildren();
    $('belt').replaceChildren();
    pack.slots.forEach((stack,i)=>{
      const name=stack ? items[stack.kind].name+' ×'+stack.qty : '—';
      const cell=button((i<pack.hotbar?(i+1)+'  ':'')+name,()=>{
        selected=i;
        if (i<pack.hotbar) send({type:'select',from:i});
        draw();
      });
      cell.className='slot'+(selected===i?' chosen':'');
      if (stack) cell.style.borderBottomColor=items[stack.kind].color;
      cell.draggable=!!stack;
      cell.ondragstart=e=>{
        dragging={from:i,qty:stack.qty};
        e.dataTransfer.setData('text/plain',String(i));
      };
      cell.ondragover=e=>e.preventDefault();
      cell.ondrop=e=>{
        e.preventDefault();
        if (!dragging) return;
        send({type:'move',...dragging,to:i,qty:e.shiftKey?Math.ceil(dragging.qty/2):dragging.qty});
        dragging=null;
      };
      cell.ondragend=()=>dragging=null;
      $('slots').append(cell);
      if (i<pack.hotbar) {
        const key=cell.cloneNode(true);
        key.draggable=false;
        key.className='slot'+(pack.selected===i?' chosen':'');
        key.onclick=()=>send({type:'select',from:i});
        $('belt').append(key);
      }
    });
    $('selection').textContent=pack.slots[selected]?items[pack.slots[selected].kind].name:'Empty slot';
    $('split').disabled=!(pack.slots[selected]?.qty>1 && pack.slots.includes(null));
    $('dropOne').disabled=$('dropStack').disabled=!pack.slots[selected];
  }
  $('split').onclick=()=>send({type:'move',from:selected,to:pack.slots.indexOf(null),qty:Math.floor(pack.slots[selected].qty/2)});
  $('dropOne').onclick=()=>send({type:'drop',from:selected,qty:1});
  $('dropStack').onclick=()=>send({type:'drop',from:selected,qty:pack.slots[selected].qty});
  $('closePack').onclick=()=>inventory(false);
  for (const [kind,ingredients] of Object.entries(recipes)) {
    $('recipes').append(button(items[kind].name+' · '+cost(ingredients),()=>send({type:'craft',kind})));
  }
  for (const [kind,spec] of Object.entries(components)) {
    $('plans').append(button(kind+' · '+cost(spec.cost),()=>{
      inventory(false);
      building=kind;
      upper=false;
      lockAxis=false;
      placement=null;
      previous='';
    }));
  }
  function update(p) {
    pack=p;
    const key=JSON.stringify([p.id,p.slots,p.selected]);
    if (key===signature) return;
    signature=key;
    draw();
    tool.clear();
    const active=equipped(p);
    if (active) {
      box(tool,materials.wood,0,0,0,.06,.68,.06);
      const pick=active==='pick';
      box(tool,materials.stone,0,.29,0,.12,pick?.1:.24,pick?.55:.31);
    }
  }
  function frame(surface,body,yaw,nodes,agents) {
    if (!building) return '';
    const x=body.x+Math.sin(yaw)*reach,z=body.z+Math.cos(yaw)*reach;
    const action={type:'build',kind:building,x,z,turn,snap,upper,lockAxis};
    const {piece,error}=resolvePlacement(surface,pieces,{...pack,body},action,nodes,agents);
    resolvedTurn=piece?.turn??turn;
    placement=error?null:action;
    const targets=pieces.filter(p=>Math.hypot(p.x-x,p.z-z)<1.25)
      .sort((a,b)=>Math.hypot(a.x-x,a.z-z)-Math.hypot(b.x-x,b.z-z));
    nearest=targets.length ? targets[focus%targets.length] : null;
    const key=JSON.stringify([piece,error]);
    if (key!==previous) {
      ghost.clear();
      if (piece) model(ghost,piece,preview[Number(!error)]);
      previous=key;
    }
    const heightHint=['wall','doorway','support'].includes(building) && snap ? (upper?' · V lower':' · V stack'):'';
    const socket=piece?.attachment?' · '+piece.attachment:'';
    return building+socket+heightHint+' · '+(error||'E place')+' · Q rotate · G '+(snap?'unsnap':'snap')+' · ↑↓ reach · X remove '+(nearest?.kind??'')+(targets.length>1?' · T cycle':'')+' · B exit';
  }
  function key(e) {
    const open=!$('inventory').classList.contains('hidden');
    if (e.code==='Tab' || e.code==='KeyB' || (e.code==='Escape' && (open||building))) {
      e.preventDefault();
      if (!e.repeat) {
        if (building && e.code!=='Tab') {building=null;ghost.clear();}
        else inventory(!open);
      }
      return true;
    }
    if (/^Digit[1-9]$/.test(e.code)) {
      const index=Number(e.code.at(-1))-1;
      if (index<pack.hotbar && !e.repeat) send({type:'select',from:index});
      return true;
    }
    if (open) return true;
    if (!building) return false;
    const actions={
      KeyT:()=>focus++,
      KeyQ:()=>{turn=(resolvedTurn+1)%4;lockAxis=true;},
      KeyV:()=>{if(snap && ['wall','support','doorway'].includes(building)) upper=!upper;},
      KeyG:()=>{snap=!snap;upper=false;lockAxis=false;},
      ArrowUp:()=>reach=Math.min(4.5,reach+.25), ArrowDown:()=>reach=Math.max(.5,reach-.25),
      KeyE:()=>placement && send(placement), KeyX:()=>nearest && send({type:'remove',id:nearest.id})
    };
    if (!actions[e.code]) return false;
    if (!e.repeat || e.code.startsWith('Arrow')) actions[e.code]();
    return true;
  }
  return {update,key,frame,refreshWorld,get drops(){return drops;},reset(surface){
    inventory(false);
    selected=0;
    turn=0;
    snap=true;
    focus=0;
    reach=2.5;
    building=null;
    ghost.clear();
    refreshWorld({pieces:[],drops:[]},surface);
  }};
}
