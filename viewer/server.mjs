import { Game } from './inhabitant.mjs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const host = '127.0.0.1';
const port = Number(process.env.GENESIS_VIEWER_PORT ?? 8765);
const origin = `http://${host}:${port}`;
const executable = process.platform === 'win32' ? 'viewer_bridge.exe' : 'viewer_bridge';
const engine = spawn(process.env.GENESIS_VIEWER_BRIDGE ?? fileURLToPath(new URL(`../target/release/${executable}`, import.meta.url)),
  { stdio: ['pipe', 'pipe', 'inherit'] });
const pending = [];
let failed = false;
const fail = (error) => {
  failed = true;
  for (const request of pending.splice(0)) request.reject(error);
};
engine.on('error', fail);
engine.stdin.on('error', fail);
engine.on('exit', () => fail(new Error('Simulation process stopped')));
createInterface({ input: engine.stdout }).on('line', (line) => pending.shift()?.resolve(line));

function bridge(value) {
  if (failed) return Promise.reject(new Error('Build the viewer bridge and restart the server'));
  return new Promise((resolve, reject) => {
    pending.push({ resolve, reject });
    engine.stdin.write(value + '\n');
  });
}

let game;
let pendingAction = Promise.resolve();
function command(value, settings) {
  const task = pendingAction.then(async () => {
    if (value==='prefetch') {
      const next=game?.nextChunk();
      if (!next) return '{}';
      const world=JSON.parse(await bridge('stream '+next.x+' '+next.z));
      if (world.error) return JSON.stringify(world);
      world.resources=game.add(world);
      return JSON.stringify(world);
    }
    if (typeof value === 'object') {
      if (!game) throw Error('Start a new world');
      const message = await game.act(value, bridge);
      return JSON.stringify({ player: game.player, message, tick: game.tick, ...(value.action ? {plots:game.plotRows(),drops:game.drops,pieces:game.pieces} : {}) });
    }
    if (settings && (![settings.verticalScale,settings.climbAngle,settings.capacity].every(Number.isInteger)
      || settings.verticalScale<5 || settings.verticalScale>200 || settings.climbAngle<15
      || settings.climbAngle>65 || settings.capacity<1 || settings.capacity>100)) {
      throw Error('Invalid game settings');
    }
    const raw = await bridge(value);
    if (!game && !settings) return raw;
    const world = JSON.parse(raw);
    if (world.error) return raw;
    if (value.startsWith('config ')) {
      game=null;
      if (settings) game=new Game(world,settings);
    }
    if (!game) return raw;
    if (settings) {
      await game.setObstacles([],bridge);
      world.agents=JSON.parse(await bridge('snapshot')).agents;
    }
    game.add(world);
    game.syncPlots(world.plots);
    game.advance(world.tick);
    world.player = game.player;
    if (world.chunks.length) world.resources = game.visible();
    return JSON.stringify(world);
  });
  pendingAction = task.catch(() => {});
  return task;
}

const assets = new Map([
  ['/ecology.mjs',['ecology.mjs','text/javascript']],
  ['/agriculture.mjs',['agriculture.mjs','text/javascript']],
  ['/items.mjs',['items.mjs','text/javascript']],
  ['/building.mjs',['building.mjs','text/javascript']],
  ['/workshop.mjs',['workshop.mjs','text/javascript']],
  ['/', ['index.html', 'text/html']],
  ['/game', ['player.html', 'text/html']],
  ['/player.html', ['player.html', 'text/html']],
  ['/player.js', ['player.js', 'text/javascript']],
  ['/player-controls.mjs', ['player-controls.mjs', 'text/javascript']],
  ['/terrain-surface.mjs', ['terrain-surface.mjs', 'text/javascript']],
  ['/geography.mjs', ['geography.mjs', 'text/javascript']],
  ['/player.css', ['player.css', 'text/css']],
  ['/viewer.js', ['viewer.js', 'text/javascript']],
  ['/viewer.css', ['viewer.css', 'text/css']],
]);
const server = createServer(async (req, res) => {
  const send = (status, body, type = 'text/plain') => {
    res.writeHead(status, { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store' });
    res.end(body);
  };
  try {
    if (req.headers.host !== `${host}:${port}`) return send(403, 'Open the loopback URL');
    const url = new URL(req.url, origin);
    const asset = assets.get(url.pathname);
    if (req.method === 'GET' && asset) {
      return send(200, await readFile(new URL(asset[0], import.meta.url)), asset[1]);
    }
    if (req.method === 'GET' && url.pathname === '/snapshot') {
      return send(200, await command('snapshot'), 'application/json');
    }
    if (req.method === 'GET' && url.pathname === '/terrain') {
      return send(200, await command('snapshot'), 'application/json');
    }
    if (req.method === 'POST' && req.headers.origin === origin) {
      if (url.pathname === '/prefetch') return send(200,await command('prefetch'),'application/json');
      if (url.pathname === '/play') {
        let data = '';
        for await (const chunk of req) {
          data += chunk;
          if (data.length > 12000) return send(413,'Input too large');
        }
        const input = JSON.parse(data);
        if (!input || typeof input !== 'object' || Array.isArray(input)) return send(400,'Invalid command');
        return send(200,await command(input), 'application/json');
      }
      if (url.pathname === '/tick') return send(200, await command('tick'), 'application/json');
      if (url.pathname === '/game-tick') return send(200, await command('game-tick'), 'application/json');
      if (url.pathname === '/explore') {
        const x = url.searchParams.get('x');
        const y = url.searchParams.get('y');
        if (!/^-?\d{1,8}$/.test(x ?? '') || !/^-?\d{1,8}$/.test(y ?? '')) return send(400, 'Invalid chunk coordinates');
        const row = await command(`explore ${x} ${y}`);
        return send(JSON.parse(row).error ? 409 : 200, row, 'application/json');
      }
      if (url.pathname === '/select') {
        const id = url.searchParams.get('id');
        if (id !== 'none' && !/^\d{1,20}$/.test(id ?? '')) return send(400, 'Invalid agent ID');
        return send(200, await command(id === 'none' ? 'inspect none' : 'inspect ' + id), 'application/json');
      }
      if (url.pathname === '/restart') {
        let gameSettings;
        if (url.searchParams.has('capacity')) {
          const number = key => Number(url.searchParams.get(key));
          const extra={abundance:url.searchParams.get('abundance')??'standard'};
          url.searchParams.delete('abundance');
          if (!['abundant','standard','scarce'].includes(extra.abundance)) return send(400,JSON.stringify({error:'Invalid abundance'}),'application/json');
          for (const [key,max] of [['radius',4],['hotbar',9],['stackLimit',100]]) {
            if (!url.searchParams.has(key)) continue;
            const n=number(key);
            if (!Number.isInteger(n)||n<1||n>max) return send(400,JSON.stringify({error:'Invalid '+key}),'application/json');
            extra[key]=n;
            url.searchParams.delete(key);
          }
          gameSettings = { ...extra, seed:url.searchParams.get('seed'), terrainVersion:number('terrain_version'),
            continentalScale:number('continental_scale'), seaLevel:number('sea_level'),
            moistureScale:number('moisture_scale'), roughness:number('terrain_roughness'),
            capacity:number('capacity'), climbAngle:number('climbAngle'), verticalScale:number('verticalScale') };
          for (const key of ['capacity','climbAngle','verticalScale']) url.searchParams.delete(key);
          if (url.searchParams.get('terrain') !== '1' || !number('population')) return send(400,'Invalid world');
        }
        const keys = ['seed', 'ticks', 'population', 'initial_food', 'vision', 'metabolism', 'harvest', 'regeneration', 'landscape', 'demographics', 'initial_age', 'lifespan', 'maturity', 'reproduction', 'birth_interval', 'birth_cost', 'offspring_food', 'mutation_per_mille', 'vision_mutation', 'metabolism_mutation', 'vision_min', 'vision_max', 'metabolism_min', 'metabolism_max', 'expandable', 'chunk_budget', 'terrain', 'sea_level', 'continental_scale', 'terrain_roughness', 'moisture_scale', 'fertility_multiplier', 'terrain_version', 'policy', 'memory_capacity', 'planning_depth', 'planning_expansions', 'cognitive_metrics'];
        const settings = [];
        for (const [key, value] of url.searchParams) {
          if (!keys.includes(key) || (key === 'landscape'
            ? !['random', 'dispersed', 'clustered', 'central'].includes(value)
            : key === 'policy' ? !['greedy', 'navigate', 'memory'].includes(value) : !/^\d{1,20}$/.test(value))) return send(400, 'Invalid configuration');
          settings.push(key + '=' + value);
        }
        if (!url.searchParams.has('ticks')) settings.push('ticks=18446744073709551615');
        const row = await command('config ' + settings.join(' '), gameSettings);
        return send(JSON.parse(row).error ? 400 : 200, row, 'application/json');
      }
    }
    send(404, 'Not found');
  } catch (error) {
    send(503, JSON.stringify({error:error.message}), 'application/json');
  }
});
server.on('error', (error) => { console.error(error.message); engine.kill(); process.exitCode = 1; });
server.listen(port, host, () => console.log(`Genesis viewer: ${origin}`));
