import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { resolve } from 'node:path';

const bridge = resolve(process.argv[2] ?? 'target/g1/release/viewer_bridge.exe');
const port = Number(process.env.GENESIS_VIEWER_PORT ?? 18765);
const server = spawn(process.execPath, ['viewer/server.mjs'], {
  env: { ...process.env, GENESIS_VIEWER_BRIDGE: bridge, GENESIS_VIEWER_PORT: String(port) },
  stdio: 'ignore',
});
const origin = `http://127.0.0.1:${port}`;
try {
  let page;
  for (let attempt = 0; attempt < 30; attempt++) {
    try { page = await fetch(origin); break; } catch { await delay(100); }
  }
  assert.equal(page?.status, 200, 'viewer serves its page');
  const gamePage = await fetch(`${origin}/game`);
  assert.equal(gamePage.status, 200, 'game page is served');
  assert.match(await gamePage.text(), /Agriculture and experimentation/);
  const gameModule = await fetch(`${origin}/player.js`);
  assert.equal(gameModule.status, 200, '3D client module is served');
  const controlsModule = await fetch(`${origin}/player-controls.mjs`);
  assert.equal(controlsModule.status, 200, 'camera-relative controls module is served');
  const headers = { origin };
  const started = await fetch(`${origin}/restart?seed=88&ticks=2&population=5&vision=126&terrain=1&terrain_version=2&expandable=1&chunk_budget=4&policy=memory&memory_capacity=128&cognitive_metrics=1`, { method: 'POST', headers });
  assert.equal(started.status, 200);
  const snapshot = await started.json();
  assert.equal(snapshot.terrainEnabled, true);
  assert.equal(snapshot.expandable, true);
  assert.equal(snapshot.terrainVersion, 2);
  assert.equal(snapshot.chunks[0].elevation.length, 4096);
  assert.equal(snapshot.chunks[0].terrain.length, 4096);
  assert.equal(snapshot.terrainCounts.length, 7);
  const explored = await fetch(`${origin}/explore?x=-1&y=0`, { method: 'POST', headers });
  assert.equal(explored.status, 200, 'explicit exploration generates a signed neighbor chunk');
  const discovered = await explored.json();
  assert.equal(discovered.tick, 0, 'player exploration does not advance simulation time');
  assert.equal(discovered.chunkCount, 2);
  assert.equal((await (await fetch(`${origin}/explore?x=-1&y=0`, { method: 'POST', headers })).json()).chunkCount, 2,
    'revisiting a generated chunk is idempotent');
  const stepped = await (await fetch(`${origin}/tick`, { method: 'POST', headers })).json();
  const inspected = await (await fetch(`${origin}/snapshot`)).json();
  assert.equal(stepped.tick, 1);
  assert.ok(stepped.chunkCount > 1, 'viewer exposes multiple prepared chunks');
  assert.equal(inspected.tick, 1);
  const selected=await fetch(`${origin}/select?id=0`,{method:'POST',headers});
  const inspection=await selected.json();
  const agent=inspection.agents.find((item)=>item.id===0);
  assert.ok(Array.isArray(agent.memory));
  assert.ok(Array.isArray(agent.route));
  assert.equal(typeof agent.rationale,'string');
  const compact = await (await fetch(`${origin}/game-tick`, { method: 'POST', headers })).json();
  assert.equal(compact.tick, 2);
  assert.equal(compact.includesTerrain, false);
  assert.equal(compact.chunks.length, 0, 'normal game ticks omit unchanged terrain arrays');
  const terrainRefresh = await (await fetch(`${origin}/terrain`)).json();
  assert.equal(terrainRefresh.includesTerrain, true);
  assert.equal(terrainRefresh.chunks[0].terrain.length, 4096);
  const post = async (path, body) => {
    const response = await fetch(origin+path,{method:'POST',headers,body:JSON.stringify(body)});
    return response.json();
  };
  const world = await post('/restart?seed=8&terrain=1&terrain_version=3&continental_scale=192&moisture_scale=56&terrain_roughness=700&sea_level=4900&population=40&capacity=24&radius=2&chunk_budget=32&verticalScale=96&climbAngle=43&expandable=1&policy=navigate');
  assert.ok(world.player?.alive,world.error);
  const {x,z} = world.player.body;
  const id = world.player.id;
  const play = (seq,action,steps=[]) => post('/play',{id,seq,action,steps});
  const berry = world.resources.find(n=>n.kind==='berries' && n.x===x-2 && n.z===z+1);
  const picked = await play(1,berry.id);
  assert.equal(picked.player.items.berries,1,picked.message);
  const after = await (await fetch(origin+'/snapshot')).json();
  assert.equal(after.environmental,world.environmental-1);
  assert.equal(after.resources.some(n=>n.id===berry.id && !n.ready),false);
  assert.equal((await play(2,berry.id)).player.items.berries,1);
  assert.ok((await play(2,berry.id)).error);
  assert.ok((await play(3,null,[{vx:10,vz:0,jump:false}])).error);
  assert.equal((await play(3,world.resources[0].id)).message,'Move closer');
  assert.equal((await play(4,'57,35')).player.items.branches,1);
  assert.equal((await play(5,'57,36')).player.items.stones,1);
  const startedAt = performance.now();
  for (let i=0;i<4;i++) await post('/game-tick');
  const eaten = await play(6,'eat');
  assert.equal(eaten.player.hunger,100);
  assert.equal(eaten.player.items.berries,0);
  const jumped = await play(7,null,Array.from({length:8},(_,i)=>({vx:0,vz:6.2,jump:i===0})));
  assert.ok(jumped.player.body.z>z && jumped.player.body.vy>0);
  console.log('4 ticks, meal and sprint jump (ms)',performance.now()-startedAt);
  const timings=[];
  const loaded=new Set(['0,0']);
  for (let i=0;i<24;i++) {
    const start=performance.now();
    const delta=await post('/prefetch');
    timings.push(performance.now()-start);
    assert.equal(delta.chunks.length,1);
    const chunk=delta.chunks[0];
    loaded.add(chunk.x+','+chunk.y);
    assert.equal(delta.tick,4);
    assert.equal(delta.chunkCount,i+2);
  }
  assert.equal(loaded.size,25);
  assert.deepEqual(await post('/prefetch'),{});
  const ticksAt=performance.now();
  for(let i=0;i<40;i++) assert.equal((await post('/game-tick')).tick,5+i);
  timings.sort((a,b)=>a-b);
  console.log('25 chunks: mean tick ms',(performance.now()-ticksAt)/40,'stream median/p95 ms',timings[12],timings[22]);
  const npc = (await post('/select?id=0')).agents.find(a=>a.id===0);
  assert.ok(Number.isFinite(npc.food) && Number.isFinite(npc.vision));
  console.log(`viewer HTTP smoke passed: status=${page.status}, game=${gamePage.status}, explicit-discovery=${discovered.chunkCount}, memory=${agent.memory.length}, tick=${inspected.tick}`);
  const farm = await post('/restart?seed=8&terrain=1&terrain_version=3&continental_scale=192&moisture_scale=56&terrain_roughness=700&sea_level=4900&population=40&initial_food=20&vision=5&metabolism=1&harvest=3&regeneration=1&memory_capacity=512&planning_depth=32&planning_expansions=1024&capacity=24&radius=2&chunk_budget=32&verticalScale=96&climbAngle=43&expandable=1&policy=navigate');
  assert.equal(farm.player.body.x,58.5);
  const farmPlay=(seq,action)=>post('/play',{id:farm.player.id,seq,action,steps:[]});
  const starter=await farmPlay(1,berry.id);
  assert.equal(starter.player.items.berrySeed,1);
  assert.equal(farm.resources.filter(n=>n.kind==='berries').length,60);
  await farmPlay(2,{type:'select',from:1});
  const sow={type:'sow',x:60,z:35};
  const invalid=await farmPlay(3,{...sow,x:80});
  assert.equal(invalid.player.items.berrySeed,1);
  const planted=await farmPlay(4,sow);
  assert.equal(planted.player.items.berrySeed,0,planted.message);
  assert.deepEqual(planted.plots,[[60,35,'seed',0]]);
  let seq=5;
  const stages=[];
  const start=performance.now();
  for (let tick=1;tick<=540;tick++) {
    const next=await post('/game-tick');
    const stage=next.plots[0][2];
    if (stage!==stages.at(-1)?.[1]) stages.push([tick,stage]);
    if (tick===50) assert.equal((await post('/prefetch')).chunks.length,1);
    if (tick===100) await farmPlay(seq++,'eat');
    if ([220,380,540].includes(tick)) {
      const field=await (await fetch(origin+'/snapshot')).json();
      const harvest=await farmPlay(seq++,'60,35');
      assert.equal(harvest.player.items.berrySeed,(tick-220)/160+1);
      assert.equal(harvest.player.items.berries,2);
      assert.equal(harvest.plots[0][3],0);
      assert.equal((await (await fetch(origin+'/snapshot')).json()).environmental,field.environmental-2);
      const repeat=await farmPlay(seq++,'60,35');
      assert.deepEqual(harvest.player.items,repeat.player.items);
      await farmPlay(seq++,'eat');
      const meal=await farmPlay(seq++,'eat');
      assert.ok(meal.player.alive);
    }
  }
  assert.deepEqual(stages,[[1,'seed'],[27,'sprout'],[73,'growing'],[165,'flowering'],[220,'ripe'],[221,'mature'],[380,'ripe'],[381,'mature'],[540,'ripe']]);
  console.log(stages,'ms',performance.now()-start);
} finally {
  server.kill();
}
