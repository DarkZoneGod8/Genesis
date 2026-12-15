import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { MOUNTAIN_DEMO, MOUNTAIN_SPAWN, geographyParams } from './geography.mjs';
import { stepPlayer } from './player-controls.mjs';
import { cameraPose, TerrainSurface } from './terrain-surface.mjs';

const limit = Math.tan(MOUNTAIN_DEMO.climbAngle * Math.PI / 180);
const executable = process.env.GENESIS_VIEWER_BRIDGE ?? fileURLToPath(new URL(
  '../target/release/viewer_bridge' + (process.platform === 'win32' ? '.exe' : ''), import.meta.url));

function demo(...discovery) {
  const options = { ...geographyParams(MOUNTAIN_DEMO), seed: MOUNTAIN_DEMO.seed,
    population: 40, expandable: 1, chunk_budget: 16, policy: 'navigate' };
  const config = Object.entries(options).map(([key, value]) => key + '=' + value).join(' ');
  const output = execFileSync(executable, [], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
    input: ['config ' + config, ...discovery.map(chunk => 'explore ' + chunk), ''].join('\n') });
  const snapshot = JSON.parse(output.trim().split('\n').at(-1));
  assert.equal(snapshot.error, undefined);
  const surface = new TerrainSurface(snapshot.side, snapshot.seaLevel, MOUNTAIN_DEMO.verticalScale);
  for (const chunk of snapshot.chunks) surface.add(chunk);
  return { snapshot, surface };
}

function spawn(surface, x, z) {
  const ground = surface.sample(x, z);
  assert.ok(ground.passable);
  return { x, z, y: ground.height, vy: 0, grounded: true };
}

function move(surface, body, vx, vz, steps) {
  let air = 0;
  for (let step = 0; step < steps; step++) {
    stepPlayer(body, { vx, vz }, surface, limit);
    air = Math.max(air, body.y - surface.sample(body.x, body.z).height);
  }
  return air;
}

test('seed 8 mountain ascent, descent, elevated cameras and uneven seam crossing', () => {
  const { snapshot, surface } = demo('0 1', '-1 0');
  const reversed = demo('-1 0', '0 1').snapshot;
  const ordered = ({ chunks }) => [...chunks].sort((a, b) => a.x - b.x || a.y - b.y);
  assert.deepEqual(ordered(snapshot), ordered(reversed));
  assert.equal(snapshot.tick, 0);
  const a = snapshot.chunks.find(c => c.x === 0 && c.y === 0);
  const b = snapshot.chunks.find(c => c.x === 0 && c.y === 1);
  assert.deepEqual(a.corners.slice(-65), b.corners.slice(0, 65));
  const body = spawn(surface, MOUNTAIN_SPAWN.x, MOUNTAIN_SPAWN.z);
  const start = body.y;
  move(surface, body, 0, -3.7, 1200);
  assert.ok(body.y - start > 23);
  assert.equal(surface.sample(body.x, body.z).terrain, 6);
  for (const mode of ['first', 'third', 'overhead']) {
    const pose = cameraPose(mode, body, Math.PI, -0.08, surface);
    assert.ok(pose.position.y > surface.sample(pose.position.x, pose.position.z).height);
    assert.equal(pose.showPlayer, mode !== 'first');
  }
  move(surface, body, 0, 3.7, 1200);
  assert.ok(Math.abs(body.y - start) < 1e-6);
  move(surface, body, 0, 3.7, 200);
  assert.ok(body.z > 64);
  assert.equal(body.y, surface.sample(body.x, body.z).height);
  assert.equal(surface.chunks.size, snapshot.chunkCount);
});

test('jump and landing, cliff rejection and falling down a steep face', () => {
  const surface = new TerrainSurface(8, 1000, 10);
  const profile = [0, 0, 0, 0, 0, 3, 3, 3, 3];
  surface.add({ x: 0, y: 0, terrain: Array(64).fill(2),
    corners: Array.from({ length: 81 }, (_, i) => 1000 + 1000 * profile[i % 9]) });
  const jumper = spawn(surface, 2, 2);
  stepPlayer(jumper, { vx: 0, vz: 0, jump: true }, surface, limit);
  assert.ok(jumper.y > 0 && !jumper.grounded);
  assert.ok(move(surface, jumper, 0, 0, 120) > 0.95);
  assert.equal(jumper.y, 0);
  assert.equal(jumper.grounded, true);
  const climber = spawn(surface, 3, 2);
  move(surface, climber, 6.2, 0, 120);
  assert.ok(climber.x <= 4 && climber.y === 0);
  const descending = spawn(surface, 5.2, 2);
  assert.ok(move(surface, descending, -3.7, 0, 120) > 1);
  assert.equal(descending.y, 0);
  assert.equal(descending.grounded, true);
});
