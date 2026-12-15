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
      const score = Math.hypot(x-first.x-.5,z-first.y-.5) + (grade > this.limit ? 1000 + grade : 0);
      if (score < best) { start = {x,z}; best = score; }
    }
    if (!start) throw Error('No land available');
    const {x,z} = start;
    this.player = { id: randomUUID(), capacity, hunger: 100, alive: true, seq: 0,
      items: {berries:0, wood:0, branches:0, stones:0},
      body: {x,z,y:this.surface.sample(x,z).height,vy:0,grounded:true} };
    this.last = performance.now();
    this.credit = 24;
  }

  add(world) {
    const side = world.side;
    for (const chunk of world.chunks) {
      if (this.surface.has(chunk.x,chunk.y)) continue;
      this.surface.add(chunk);
      for (const [i,type] of chunk.terrain.entries()) {
        if (type < 2) continue;
        const x = chunk.x*side + i%side, z = chunk.y*side + Math.floor(i/side);
        let n = Math.imul(x,73856093) ^ Math.imul(z,19349663) ^ Number(BigInt(world.seed) & 0xffffffffn);
        n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
        const roll = ((n ^ (n >>> 16)) >>> 0) / 4294967296;
        let kind;
        if (roll < .055 && chunk.capacity[i]) kind = 'berries';
        else if (roll >= .055 && roll < (type >= 5 ? .11 : .073)) kind = 'stones';
        else if (roll >= .11 && roll < .14 && type !== 6) kind = 'branches';
        else if (roll >= .14 && roll < (type === 3 ? .34 : .17) && type !== 6) kind = 'wood';
        if (kind) this.nodes.set(x+','+z,{id:x+','+z,x:x+.5,z:z+.5,kind,ready:0});
      }
    }
  }

  advance(tick) {
    const p = this.player;
    p.hunger = Math.max(0,p.hunger - (Math.floor(tick/4)-Math.floor(this.tick/4)));
    p.alive = p.hunger > 0;
    this.tick = tick;
  }

  visible() {
    return [...this.nodes.values()].filter(node => node.ready !== Infinity);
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
      stepPlayer(p.body,step,this.surface,this.limit);
      this.credit--;
    }
    if (!action) return '';
    if (action === 'discard') {
      const material = ['stones','branches','wood'].find(key => p.items[key]);
      if (!material) return 'No materials to discard';
      p.items[material]--;
      return 'Discarded 1 '+material;
    }
    if (action === 'eat') {
      if (!p.items.berries) return 'Gather berries first';
      if (p.hunger === 100) return 'Already full';
      p.items.berries--;
      p.hunger = Math.min(100,p.hunger+25);
      return 'Ate a berry';
    }
    const node = this.nodes.get(action);
    if (!node || node.ready > this.tick) return 'Already gathered';
    const {x,z,kind} = node;
    const y = this.surface.sample(x,z).height;
    if (Math.hypot(p.body.x-x,p.body.z-z,p.body.y-y)>2.6) return 'Move closer';
    if (Object.values(p.items).reduce((a,b)=>a+b,0)>=p.capacity) return 'Pack full';
    if (kind === 'berries') {
      const result = JSON.parse(await command('berry '+Math.floor(x)+' '+Math.floor(z)));
      node.ready = this.tick+60;
      if (!result.taken) return 'Foragers have picked these berries';
    } else node.ready = Infinity;
    p.items[kind]++;
    return '+1 '+kind;
  }
}
