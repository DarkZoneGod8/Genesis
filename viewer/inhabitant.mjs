import {sow,harvest,crop} from './agriculture.mjs';
import {abundance, seedKey, resourceAt} from './ecology.mjs';
import {items, recipes, counts, exchange, transfer, equipped} from './items.mjs';
import {placement, reconnect, components, blockedTiles, walkSurface} from './building.mjs';
import { randomUUID } from 'node:crypto';
import { TerrainSurface } from './terrain-surface.mjs';
import { stepPlayer, PHYSICS_STEP } from './player-controls.mjs';
import { MOUNTAIN_DEMO, MOUNTAIN_SPAWN } from './geography.mjs';

export class Game {
  constructor(world, settings) {
    const { verticalScale, climbAngle, capacity } = settings;
    for (const [value, min, max] of [[verticalScale,5,200],[climbAngle,15,65],[capacity,1,100]]) {
      if (!Number.isInteger(value) || value < min || value > max) throw Error('Invalid game settings');
    }
    this.surface = new TerrainSurface(world.side, world.seaLevel, verticalScale);
    this.limit = Math.tan(climbAngle * Math.PI / 180);
    this.heading={x:0,z:0};
    this.radius=settings.radius??1;
    this.budget=world.chunkBudget??64;
    this.pieces=[];
    this.drops=[];
    this.mode=settings.abundance??'standard';
    if (!Object.hasOwn(abundance,this.mode)) throw Error('Invalid abundance');
    this.seed=seedKey(world.seed);
    this.agents=world.agents;
    this.plots=new Map();
    this.nodes = new Map();
    this.tick = world.tick;
    this.add(world);
    const demo = Object.keys(MOUNTAIN_DEMO).every(k => settings[k] === MOUNTAIN_DEMO[k]);
    const first = world.agents[0];
    let start = demo ? MOUNTAIN_SPAWN : null;
    let best = Infinity;
    if (!demo) for (let x = .5; x < world.side; x++) for (let z = .5; z < world.side; z++) {
      const g = this.surface.sample(x,z);
      if (!g.passable) continue;
      const grade = Math.hypot(g.dx,g.dz);
      if (grade>this.limit) continue;
      const exits = [[1,0],[-1,0],[0,1],[0,-1]].filter(([dx,dz])=>
        [.25,.5,.75,1].every(t=>{
          const n=this.surface.sample(x+t*dx,z+t*dz);
          return n?.passable && Math.hypot(n.dx,n.dz)<=this.limit;
        })).length;
      if (!exits) continue;
      const score = Math.hypot(x-first.x-.5,z-first.y-.5) + (exits<2?100:0);
      if (score < best) { start = {x,z}; best = score; }
    }
    if (!start) throw Error('No safe route from spawn. Lower vertical scale or try another seed.');
    const {x,z} = start;
    this.player = { id: randomUUID(), capacity, hunger: 100, alive: true, seq: 0,
      slots:Array(capacity).fill(null), selected:0, hotbar:Math.min(capacity,settings.hotbar??6),
      stackLimit:settings.stackLimit??20, items:counts([]),
      body: {x,z,y:this.surface.sample(x,z).height,vy:0,grounded:true} };
    this.lastValid={...this.player.body};
    this.last = performance.now();
    this.credit = 24;
  }

  add(world) {
    if (world.agents) this.agents=world.agents;
    const added=[];
    const side = world.side;
    for (const chunk of world.chunks) {
      if (this.surface.has(chunk.x,chunk.y)) continue;
      this.surface.add(chunk);
      for (const [i,type] of chunk.terrain.entries()) {
        if (type < 2) continue;
        const x = chunk.x*side + i%side, z = chunk.y*side + Math.floor(i/side);
        const kind=resourceAt(this.seed,x,z,chunk,i,this.mode);
        if (kind) {
          const node={id:x+','+z,x:x+.5,z:z+.5,kind,ready:0};
          this.nodes.set(node.id,node);
          added.push(node);
        }
      }
    }
    return added;
  }

  syncPlots(rows) {
    for (const row of rows??[]) {
      const plant=crop(row);
      this.nodes.set(plant.id,plant);
      this.plots.set(plant.id,plant);
    }
  }

  plotRows() {
    return Array.from(this.plots.values(),n=>[n.x-.5,n.z-.5,n.stage,n.fruit]);
  }

  advance(tick) {
    const p = this.player;
    p.hunger = Math.max(0,p.hunger - (Math.floor(tick/4)-Math.floor(this.tick/4)));
    p.alive = p.hunger > 0;
    this.tick = tick;
  }

  visible() {
    return [...this.nodes.values()].filter(node => node.kind!=='crop' && node.ready !== Infinity);
  }

  async act(input, command) {
    const p = this.player;
    if (input.id !== p.id || input.seq !== p.seq+1) throw Error('Session changed. Restart the world.');
    const {steps,action} = input;
    if (!Array.isArray(steps) || steps.length > 60 || steps.some(s =>
      !s || !Number.isFinite(s.vx) || !Number.isFinite(s.vz) || Math.hypot(s.vx,s.vz)>6.200001 ||
      typeof s.jump !== 'boolean')) throw Error('Invalid movement');
    p.seq++;
    if (!p.alive) return 'You have starved';
    const now = performance.now();
    this.credit = Math.min(60,this.credit+(now-this.last)/1000/PHYSICS_STEP);
    this.last = now;
    for (const step of steps) {
      if (this.credit < 1) break;
      const speed=Math.hypot(step.vx,step.vz);
      if (speed) this.heading={x:step.vx/speed,z:step.vz/speed};
      stepPlayer(p.body,step,this.surface,this.limit);
      const {x,y,z}=p.body;
      const ground=this.surface.sample(x,z);
      if (!ground?.passable || !Number.isFinite(y) || y<ground.height-.001) {
        // Roll back only a broken integration step, never cross an obstacle.
        p.body={...this.lastValid};
        break;
      }
      this.lastValid={...p.body};
      this.credit--;
    }
    if (!action) return '';
    const message = await this.interact(action,command);
    Object.assign(p.items,counts(p.slots));
    return message;
  }

  nextChunk() {
    const {x,z} = this.player.body;
    const side = this.surface.side;
    const cx = Math.floor(x/side), cz = Math.floor(z/side);
    let best, score = Infinity;
    if (this.surface.chunks.size>=this.budget) return;
    for (let i=cx-this.radius;i<=cx+this.radius;i++) {
      for (let j=cz-this.radius;j<=cz+this.radius;j++) {
        if (this.surface.has(i,j)) continue;
        const dx = i+.5-x/side, dz = j+.5-z/side;
        const distance = Math.hypot(dx,dz);
        const priority = distance-.32*(dx*this.heading.x+dz*this.heading.z)/distance;
        if (priority<score) {score=priority; best={x:i,z:j};}
      }
    }
    return best;
  }

  async setObstacles(pieces,command) {
    const limit = Math.floor(this.limit*10000/this.surface.verticalScale);
    return JSON.parse(await command(['traversal',limit,...blockedTiles(pieces)].join(' ')));
  }

  async manage(action,command) {
    const p = this.player;
    const {type,from,qty,kind} = action;
    if (type==='sow') {
      const message=await sow(p,this.surface,this.nodes,action,command);
      const plant=this.nodes.get(action.x+','+action.z);
      if (plant?.kind==='crop') this.plots.set(plant.id,plant);
      return message;
    }
    if (type==='move') return transfer(p,action);
    if (type==='select') {
      if (!Number.isInteger(from) || from<0 || from>=p.hotbar) return 'Invalid slot';
      p.selected=from;
      return '';
    }
    if (type==='craft' && typeof kind==='string' && Object.hasOwn(recipes,kind)) {
      return exchange(p,recipes[kind],{[kind]:1}) || 'Crafted '+items[kind].name;
    }
    if (type==='drop') {
      const stack = Number.isInteger(from) && p.slots[from];
      if (!stack || !Number.isInteger(qty) || qty<1 || qty>stack.qty) return 'Invalid drop';
      const {x,z} = p.body;
      const id = randomUUID();
      this.drops.push({id,x,z,kind:stack.kind,qty});
      stack.qty-=qty;
      if (!stack.qty) p.slots[from]=null;
      return 'Dropped '+qty+' '+stack.kind;
    }
    if (type==='pickup') {
      const index=this.drops.findIndex(d=>d.id===action.id);
      const drop=this.drops[index];
      if (!drop || !this.near(drop,2.6)) return 'Drop unavailable';
      const error=exchange(p,{},{[drop.kind]:drop.qty});
      if (error) return error;
      this.drops.splice(index,1);
      return 'Recovered '+drop.qty+' '+drop.kind;
    }
    if (type==='build' || type==='remove') {
      const draft={...p};
      let next;
      if (type==='build') {
        const {piece,error}=placement(this.surface,this.pieces,{...p,items:counts(p.slots)},action,this.nodes,this.agents);
        if (error) return error;
        const missing=exchange(draft,components[piece.kind].cost,{});
        if (missing) return missing;
        piece.id=randomUUID();
        next=this.pieces.map(other=>piece.connections.includes(other.id)?
          {...other,connections:[...other.connections,piece.id]}:other).concat(piece);
      } else {
        const old=this.pieces.find(b=>b.id===action.id);
        if (!old || !this.near(old,6.2)) return 'Component unavailable';
        const error=exchange(draft,{},components[old.kind].cost);
        if (error) return error;
        next=reconnect(this.pieces.filter(b=>b!==old));
      }
      if (!await this.setObstacles(next,command)) return 'A forager is in the way';
      this.pieces=next;
      walkSurface(this.surface,next);
      if (p.body.grounded) p.body.y=this.surface.sample(p.body.x,p.body.z).height;
      this.lastValid={...p.body};
      p.slots=draft.slots;
      return type==='build'?'Placed '+kind:'Materials recovered';
    }
    return 'Unknown action';
  }

  near(target,range) {
    const {x,y,z}=this.player.body;
    return Math.hypot(x-target.x,z-target.z,y-(target.y??this.surface.sample(target.x,target.z).height))<=range;
  }

  async interact(action,command) {
    const p=this.player;
    if (typeof action==='object') return this.manage(action,command);
    if (action==='eat') {
      if (p.hunger===100) return 'Already full';
      const error=exchange(p,{berries:1},{});
      if (error) return error;
      p.hunger=Math.min(100,p.hunger+25);
      return 'Ate a berry';
    }
    const node=this.nodes.get(action);
    if (!node || node.ready>this.tick) return 'Already gathered';
    if (!this.near(node,2.6)) return 'Move closer';
    const {x,z,kind}=node;
    if (kind==='berries' || kind==='crop') return harvest(p,node,this.tick,command);
    const tool=equipped(p);
    if (kind==='wood' && tool!=='axe') return 'Equip a stone axe';
    if (kind==='rock' && tool!=='pick') return 'Equip a pickaxe';
    const item=kind==='rock'?'stones':kind;
    const qty=kind==='wood'?6:kind==='rock'?4:1;
    const draft={...p};
    const error=exchange(draft,{},{[item]:qty});
    if (error) return error;
    node.ready=Infinity;
    p.slots=draft.slots;
    return '+'+qty+' '+item;
  }
}
