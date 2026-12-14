import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { resolve } from 'node:path';

const bridge = resolve(process.argv[2] ?? 'target/m23/release/viewer_bridge.exe');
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
  const headers = { origin };
  const started = await fetch(`${origin}/restart?seed=88&ticks=2&population=5&vision=126&terrain=1&terrain_version=2&expandable=1&chunk_budget=4&policy=memory&memory_capacity=128&cognitive_metrics=1`, { method: 'POST', headers });
  assert.equal(started.status, 200);
  const snapshot = await started.json();
  assert.equal(snapshot.terrainEnabled, true);
  assert.equal(snapshot.chunks[0].elevation.length, 4096);
  assert.equal(snapshot.chunks[0].terrain.length, 4096);
  assert.equal(snapshot.terrainCounts.length, 7);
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
  console.log(`viewer HTTP smoke passed: status=${page.status}, chunks=${stepped.chunkCount}, memory=${agent.memory.length}, tick=${inspected.tick}`);
} finally {
  server.kill();
}
