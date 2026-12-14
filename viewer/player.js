import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js';
import { movementVector } from './player-controls.mjs';

const $ = (id) => document.getElementById(id);
const canvas = $('world');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#b8d1cc');
scene.fog = new THREE.FogExp2('#b8d1cc', 0.0034);
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.08, 240);
const sun = new THREE.DirectionalLight(0xffe7bc, 3.1);
sun.position.set(-35, 48, -26);
sun.castShadow = true;
sun.shadow.mapSize.set(1536, 1536);
sun.shadow.camera.left = -55; sun.shadow.camera.right = 55;
sun.shadow.camera.top = 55; sun.shadow.camera.bottom = -55;
sun.shadow.bias = -0.00015;
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight(0xe4f2e8, 0x4c5141, 1.55));

const worldRoot = new THREE.Group(); scene.add(worldRoot);
const npcRoot = new THREE.Group(); scene.add(npcRoot);
const decoRoot = new THREE.Group(); scene.add(decoRoot);
const routeRoot = new THREE.Group(); scene.add(routeRoot);
const worldChunks = new Map();
const tiles = new Map();
const actors = new Map();
const treeTargets = [];
const keys = new Set();
const clock = new THREE.Clock();
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const player = new THREE.Group();
scene.add(player);
let playerBody, playerHead;
let snapshot = null, playerReady = false, running = true, busy = false;
let selectedId = null, selectedDetails = null, playerYaw = 0, playerPitch = -0.08;
let cameraMode = 'third', rate = 4, lastTickAt = 0, lastFrameAt = performance.now(), frameCount = 0;
let fps = 0, explorePending = false, noticeTimer, lastChunkCount = 0;
const TILE_HEIGHT = 5.2;
const TERRAIN = ['deep water', 'shore', 'grassland', 'forest', 'dryland', 'hills', 'mountains'];
const COLORS = ['#315a68', '#55919a', '#8c9e61', '#536f4c', '#c2a66e', '#77795b', '#77766f'];

function pixelTexture() {
  const c = document.createElement('canvas'); c.width = 8; c.height = 8;
  const ctx = c.getContext('2d');
  let n = 0x6d2b79f5;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    n = Math.imul(n ^ (n >>> 15), 1 | n);
    const v = 0.79 + ((n >>> 24) / 255) * 0.34;
    const shade = Math.round(v * 255);
    ctx.fillStyle = `rgb(${shade},${shade},${shade})`; ctx.fillRect(x, y, 1, 1);
  }
  const texture = new THREE.CanvasTexture(c);
  texture.magFilter = THREE.NearestFilter; texture.minFilter = THREE.NearestMipmapNearestFilter;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true; return texture;
}
const groundTexture = pixelTexture();
const groundMaterials = COLORS.map((color, index) => new THREE.MeshStandardMaterial({
  color, map: groundTexture, roughness: index < 2 ? 0.39 : 1, flatShading: true,
  metalness: 0, side: THREE.DoubleSide,
}));
const bark = new THREE.MeshStandardMaterial({ color: '#544431', roughness: 1, flatShading: true });
const foliage = new THREE.MeshStandardMaterial({ color: '#38543b', roughness: 1, flatShading: true });
const foliageLight = new THREE.MeshStandardMaterial({ color: '#62764a', roughness: 1, flatShading: true });
const skin = new THREE.MeshStandardMaterial({ color: '#c69b70', roughness: 1, flatShading: true });
const linen = new THREE.MeshStandardMaterial({ color: '#a88154', roughness: 1, flatShading: true });
const playerCloth = new THREE.MeshStandardMaterial({ color: '#d1b573', roughness: 1, flatShading: true });
const pants = new THREE.MeshStandardMaterial({ color: '#454c3c', roughness: 1, flatShading: true });
const treeTrunkGeometry = new THREE.CylinderGeometry(0.06, 0.1, 0.72, 5);
const pineGeometry = new THREE.ConeGeometry(0.48, 1.5, 6);
const pineTopGeometry = new THREE.ConeGeometry(0.34, 1.08, 6);
const shrubGeometry = new THREE.DodecahedronGeometry(0.26, 0);
const humanBodyGeometry = new THREE.CylinderGeometry(0.17, 0.23, 0.7, 7);
const humanHeadGeometry = new THREE.SphereGeometry(0.16, 7, 5);
const humanLegGeometry = new THREE.CylinderGeometry(0.07, 0.08, 0.37, 5);
const actorPickGeometry = new THREE.SphereGeometry(0.42, 8, 6);
const actorPickMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, colorWrite: false, depthWrite: false });

function key(x, z) { return `${x},${z}`; }
function tileAt(x, z) { return tiles.get(key(Math.floor(x), Math.floor(z))); }
function elevation(value) { return value * TILE_HEIGHT / 10000; }
function cornerHeight(x, z) {
  let total = 0, count = 0;
  for (const [dx, dz] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) {
    const tile = tiles.get(key(x + dx, z + dz)); if (!tile) continue;
    total += tile.terrain < 2 ? elevation(snapshot?.seaLevel ?? 5000) : elevation(tile.elevation); count++;
  }
  return count ? total / count : 0;
}
function heightAt(x, z) {
  const tx = Math.floor(x), tz = Math.floor(z), fx = x - tx, fz = z - tz;
  const north = THREE.MathUtils.lerp(cornerHeight(tx, tz), cornerHeight(tx + 1, tz), fx);
  const south = THREE.MathUtils.lerp(cornerHeight(tx, tz + 1), cornerHeight(tx + 1, tz + 1), fx);
  return THREE.MathUtils.lerp(north, south, fz);
}
function showNotice(text, duration = 3200) {
  const node = $('notice'); node.textContent = text; node.classList.add('on');
  clearTimeout(noticeTimer); noticeTimer = setTimeout(() => node.classList.remove('on'), duration);
}
function hash(x, z, seed) {
  let v = (Math.imul(x | 0, 0x45d9f3b) ^ Math.imul(z | 0, 0x119de1f3) ^ (Number(BigInt(seed) & 0xffffffffn) >>> 0)) >>> 0;
  v = Math.imul(v ^ (v >>> 16), 0x45d9f3b); v = Math.imul(v ^ (v >>> 16), 0x45d9f3b);
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
}
function makeChunkGeometry(chunk) {
  const buckets = Array.from({ length: 7 }, () => ({ p: [], uv: [], idx: [] }));
  const trees = [], shrubs = [];
  const side = snapshot.side, ox = chunk.x * side, oz = chunk.y * side;
  for (let z = 0; z < side; z++) for (let x = 0; x < side; x++) {
    const i = z * side + x, type = chunk.terrain[i], bucket = buckets[type];
    const wx = ox + x, wz = oz + z;
    const hs = [cornerHeight(wx, wz), cornerHeight(wx + 1, wz), cornerHeight(wx + 1, wz + 1), cornerHeight(wx, wz + 1)];
    const base = bucket.p.length / 3;
    const y = type < 2 ? elevation(snapshot.seaLevel) + (type === 0 ? -0.045 : 0.0) : 0;
    bucket.p.push(wx, y || hs[0], wz, wx + 1, y || hs[1], wz,
      wx + 1, y || hs[2], wz + 1, wx, y || hs[3], wz + 1);
    bucket.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    bucket.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    if (type >= 2 && type <= 5 && hash(wx, wz, snapshot.seed) < (type === 3 ? 0.09 : 0.03)) {
      trees.push({ x: wx + 0.5, z: wz + 0.5, y: hs.reduce((a, b) => a + b, 0) / 4, scale: 0.72 + hash(wx + 7, wz - 5, snapshot.seed) * 0.55, shade: hash(wx + 2, wz + 9, snapshot.seed) > 0.5 });
    } else if (type === 2 && hash(wx + 19, wz - 31, snapshot.seed) < 0.035) {
      shrubs.push({ x: wx + 0.5, z: wz + 0.5, y: hs.reduce((a, b) => a + b, 0) / 4, scale: 0.7 + hash(wx, wz, snapshot.seed) });
    }
  }
  for (let t = 0; t < buckets.length; t++) {
    const b = buckets[t]; if (!b.idx.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2)); g.setIndex(b.idx); g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, groundMaterials[t]); mesh.receiveShadow = true; mesh.frustumCulled = true;
    worldRoot.add(mesh);
  }
  addVegetation(trees, shrubs);
}
function addVegetation(trees, shrubs) {
  for (const tree of trees) treeTargets.push({ x: tree.x, z: tree.z });
  const dummy = new THREE.Object3D();
  const addInstances = (geometry, material, entries, placement) => {
    if (!entries.length) return;
    const mesh = new THREE.InstancedMesh(geometry, material, entries.length);
    entries.forEach((entry, index) => {
      placement(dummy, entry);
      dummy.rotation.y = hash(entry.x, entry.z, snapshot.seed) * Math.PI * 2;
      dummy.updateMatrix(); mesh.setMatrixAt(index, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true; mesh.castShadow = true; mesh.receiveShadow = true; decoRoot.add(mesh);
  };
  const lightTrees = trees.filter((tree) => tree.shade), darkTrees = trees.filter((tree) => !tree.shade);
  const trunk = (d, t) => { d.position.set(t.x, t.y + 0.36 * t.scale, t.z); d.scale.setScalar(t.scale); };
  const crown = (offset) => (d, t) => { d.position.set(t.x, t.y + offset * t.scale, t.z); d.scale.setScalar(t.scale); };
  addInstances(treeTrunkGeometry, bark, trees, trunk);
  addInstances(pineGeometry, foliage, darkTrees, crown(1.02));
  addInstances(pineGeometry, foliageLight, lightTrees, crown(1.02));
  addInstances(pineTopGeometry, foliage, trees, crown(1.39));
  addInstances(shrubGeometry, foliageLight, shrubs, (d, s) => { d.position.set(s.x, s.y + 0.18 * s.scale, s.z); d.scale.set(0.75 * s.scale, s.scale, 0.75 * s.scale); });
}
function clearGroup(group) {
  for (const object of [...group.children]) {
    group.remove(object);
    if ((group === worldRoot || group === routeRoot) && object.geometry) object.geometry.dispose();
  }
}
function rebuildWorld(next) {
  snapshot = next; tiles.clear(); treeTargets.length = 0; clearGroup(worldRoot); clearGroup(decoRoot); worldChunks.clear();
  for (const chunk of snapshot.chunks) {
    const side = snapshot.side;
    for (let i = 0; i < chunk.terrain.length; i++) {
      const x = chunk.x * side + i % side, z = chunk.y * side + Math.floor(i / side);
      tiles.set(key(x, z), { terrain: chunk.terrain[i], elevation: chunk.elevation[i], moisture: chunk.moisture[i], food: chunk.food[i], capacity: chunk.capacity[i] });
    }
  }
  for (const chunk of snapshot.chunks) { makeChunkGeometry(chunk); worldChunks.set(`${chunk.x},${chunk.y}`, true); }
  lastChunkCount = snapshot.chunkCount;
  updateActors(snapshot, true); updateStats();
}
function onSnapshot(next, initialize = false) {
  if (!snapshot || initialize || (next.includesTerrain && next.chunkCount !== lastChunkCount)) rebuildWorld(next);
  else {
    if (!next.includesTerrain) next.chunks = snapshot.chunks;
    snapshot = next; updateActors(next, false); updateStats();
  }
}

function createActor(id) {
  const root = new THREE.Group(); root.userData.agentId = id;
  const color = new THREE.Color().setHSL((id * 0.61803398875) % 1, 0.3, 0.55);
  const cloth = new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true });
  const body = new THREE.Mesh(humanBodyGeometry, cloth); body.position.y = 0.67; body.castShadow = true;
  const head = new THREE.Mesh(humanHeadGeometry, skin); head.position.y = 1.13; head.castShadow = true;
  const legs = new THREE.Group();
  for (const x of [-0.105, 0.105]) { const leg = new THREE.Mesh(humanLegGeometry, pants); leg.position.set(x, 0.17, 0); leg.castShadow = true; legs.add(leg); }
  const pickVolume = new THREE.Mesh(actorPickGeometry, actorPickMaterial); pickVolume.position.y = 0.82; pickVolume.userData.pickOnly = true;
  root.add(body, head, legs, pickVolume); root.userData.legs = legs; npcRoot.add(root); actors.set(id, root); return root;
}
function makePlayer() {
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.28, 0.8, 7), playerCloth); body.position.y = 0.83; body.castShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 8, 6), skin); head.position.y = 1.38; head.castShadow = true;
  const left = new THREE.Mesh(humanLegGeometry, pants); left.position.set(-0.115, 0.2, 0); left.castShadow = true;
  const right = new THREE.Mesh(humanLegGeometry, pants); right.position.set(0.115, 0.2, 0); right.castShadow = true;
  player.add(body, head, left, right); playerBody = body; playerHead = head;
}
makePlayer();
function updateActors(next, teleport) {
  const live = new Set();
  for (const agent of next.agents) {
    live.add(agent.id);
    let root = actors.get(agent.id); if (!root) root = createActor(agent.id);
    const x = agent.x + 0.5, z = agent.y + 0.5;
    const goal = new THREE.Vector3(x, heightAt(x, z), z);
    const previous = root.position.clone();
    root.userData.from = teleport || !root.userData.initialized ? goal.clone() : previous;
    root.userData.to = goal; root.userData.movedAt = performance.now(); root.userData.initialized = true;
    if (root.userData.from.distanceTo(goal) > 0.01) root.rotation.y = Math.atan2(goal.x - root.userData.from.x, goal.z - root.userData.from.z);
    if (teleport || !root.visible) root.position.copy(goal);
    root.visible = true;
    if (agent.id === selectedId) root.traverse((obj) => { if (obj.isMesh) obj.material.emissive?.set('#4e4624'); });
    else root.traverse((obj) => { if (obj.isMesh && obj.material.emissive) obj.material.emissive.set('#000000'); });
    root.userData.agent = agent;
    root.userData.legs.rotation.x = Math.min(0.5, root.userData.from.distanceTo(goal) * 0.4);
  }
  for (const [id, root] of actors) if (!live.has(id)) { npcRoot.remove(root); actors.delete(id); }
  if (selectedDetails) drawSelectedDetails();
}
function updateInterpolation(now) {
  const duration = 210;
  for (const root of actors.values()) {
    const from = root.userData.from, to = root.userData.to;
    if (!from || !to) continue;
    const t = Math.min(1, (now - root.userData.movedAt) / duration);
    root.position.lerpVectors(from, to, t);
  }
}
function updatePlayer(dt) {
  if (!playerReady) return;
  let forward = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  let sideways = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  const length = Math.hypot(forward, sideways); if (!length) return;
  forward /= length; sideways /= length;
  const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 5.8 : 3.2;
  const movement = movementVector(forward, sideways, playerYaw);
  const dx = movement.x * speed * dt;
  const dz = movement.z * speed * dt;
  const oldX = player.position.x, oldZ = player.position.z;
  const nx = oldX + dx, nz = oldZ + dz;
  if (canWalk(nx, oldZ)) player.position.x = nx; else requestMissingChunk(nx, oldZ);
  if (canWalk(player.position.x, nz)) player.position.z = nz; else requestMissingChunk(player.position.x, nz);
  const current = tileAt(player.position.x, player.position.z);
  if (current) player.position.y = THREE.MathUtils.damp(player.position.y, heightAt(player.position.x, player.position.z), 14, dt);
  const moved = Math.hypot(player.position.x - oldX, player.position.z - oldZ) > 0.001;
  player.rotation.y = playerYaw;
  const gait = moved ? Math.sin(performance.now() * 0.016) * 0.11 : 0;
  player.children[2].rotation.x = gait; player.children[3].rotation.x = -gait;
}
function canWalk(x, z) {
  const tile = tileAt(x, z); if (!tile || tile.terrain < 2) return false;
  const current = tileAt(player.position.x, player.position.z);
  return !current || Math.abs(heightAt(x, z) - heightAt(player.position.x, player.position.z)) < 1.25;
}
async function requestMissingChunk(x, z) {
  if (explorePending || !snapshot?.expandable) return;
  const cx = Math.floor(Math.floor(x) / snapshot.side), cy = Math.floor(Math.floor(z) / snapshot.side);
  if (snapshot.chunks.some((chunk) => chunk.x === cx && chunk.y === cy)) return;
  explorePending = true; showNotice(`Discovering region ${cx}, ${cy}…`, 8000);
  try {
    const response = await fetch(`/explore?x=${cx}&y=${cy}`, { method: 'POST' });
    const next = await response.json();
    if (!response.ok) throw new Error(next.error || await response.text());
    onSnapshot(next); showNotice(`New terrain discovered · ${next.chunkCount} regions generated`);
  } catch (error) { showNotice(error.message || 'Unable to generate that region'); }
  finally { explorePending = false; }
}
function updateCamera() {
  if (!playerReady) return;
  const eye = new THREE.Vector3(player.position.x, player.position.y + 1.5, player.position.z);
  let target;
  if (cameraMode === 'first') {
    camera.position.copy(eye); target = eye.clone().add(new THREE.Vector3(Math.sin(playerYaw) * Math.cos(playerPitch), Math.sin(playerPitch), Math.cos(playerYaw) * Math.cos(playerPitch)));
    player.visible = false;
  } else if (cameraMode === 'overhead') {
    const targetPos = new THREE.Vector3(player.position.x, player.position.y, player.position.z);
    const desired = targetPos.clone().add(new THREE.Vector3(Math.sin(playerYaw) * 0.45, 31, Math.cos(playerYaw) * 0.45));
    camera.position.lerp(desired, 0.13); target = targetPos; player.visible = true;
  } else {
    const direction = new THREE.Vector3(Math.sin(playerYaw) * Math.cos(playerPitch), Math.sin(playerPitch), Math.cos(playerYaw) * Math.cos(playerPitch));
    const desired = eye.clone().addScaledVector(direction, -5.2).add(new THREE.Vector3(0, 1.45, 0));
    camera.position.lerp(desired, 0.19); target = eye; player.visible = true;
  }
  camera.lookAt(target); sun.position.set(player.position.x - 35, 48, player.position.z - 26); sun.target.position.set(player.position.x, 0, player.position.z);
}
function cameraType(value) { cameraMode = value; $('camera').value = value; showNotice(`${value === 'first' ? 'First' : value === 'third' ? 'Third' : 'Overhead'}-person camera`); }
function nearbyInteraction() {
  let target = null;
  for (const [id, actor] of actors) {
    if (!actor.visible) continue;
    const distance = Math.hypot(actor.position.x - player.position.x, actor.position.z - player.position.z);
    if (distance <= 3.5 && (!target || distance < target.distance || (target.kind === 'tree' && distance < target.distance + 0.5))) {
      target = { kind: 'npc', id, distance };
    }
  }
  for (const tree of treeTargets) {
    const distance = Math.hypot(tree.x - player.position.x, tree.z - player.position.z);
    if (distance <= 2.4 && (!target || distance < target.distance)) target = { kind: 'tree', distance };
  }
  return target;
}
function updateInteractionPrompt() {
  const node = $('interaction-prompt');
  if (!playerReady) { node.classList.add('hidden'); return; }
  const target = nearbyInteraction();
  if (!target) { node.classList.add('hidden'); return; }
  node.textContent = target.kind === 'npc' ? 'E · Inspect forager' : 'E · Examine tree';
  node.classList.remove('hidden');
}
function interactNearby() {
  const target = nearbyInteraction();
  if (!target) { showNotice('No one or anything nearby to interact with.'); return; }
  if (target.kind === 'npc') { inspectAgent(target.id); return; }
  showNotice('A wild tree. Trees are visual scenery for now; gathering is not implemented.');
}
function drawSelectedDetails() {
  const node = $('npc-info');
  if (!selectedDetails) { node.textContent = 'Select an inhabitant to inspect.'; return; }
  const a = selectedDetails;
  const rows = [`ID ${a.id} · ${a.food} food · vision ${a.vision}`];
  if (a.age !== undefined) rows.push(`Age ${a.age} · generation ${a.generation}`);
  if (a.target) rows.push(`Current target: (${a.target.x}, ${a.target.y})`);
  if (a.rationale) rows.push(a.rationale);
  node.replaceChildren(...rows.map((line) => { const p = document.createElement('p'); p.textContent = line; return p; }));
  drawOverlays();
}
function drawOverlays() {
  clearGroup(routeRoot); if (!selectedDetails) return;
  const d = selectedDetails;
  if ($('show-route').checked && d.route?.length) {
    const points = d.route.map((p) => new THREE.Vector3(p.x + 0.5, heightAt(p.x + 0.5, p.y + 0.5) + 0.18, p.y + 0.5));
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineDashedMaterial({ color: '#f4d47d', dashSize: 0.4, gapSize: 0.2 }));
    line.computeLineDistances(); routeRoot.add(line);
  }
  if ($('show-memory').checked && d.memory?.length) {
    const p = [];
    for (const cell of d.memory) if (cell.passable) p.push(cell.x + 0.5, heightAt(cell.x + 0.5, cell.y + 0.5) + 0.13, cell.y + 0.5);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    const points = new THREE.Points(g, new THREE.PointsMaterial({ color: '#f2d47f', size: 0.2, sizeAttenuation: true, transparent: true, opacity: 0.6 })); routeRoot.add(points);
  }
}
function updateStats() {
  if (!snapshot) return;
  const land = snapshot.landArea ?? 0, water = snapshot.waterArea ?? 0;
  $('stats').innerHTML = `<span>SEED <b>${snapshot.seed}</b></span><span>TICK <b>${snapshot.tick}</b></span><span>FORAGERS <b>${snapshot.population}</b></span><span>LAND <b>${land.toLocaleString()}</b></span><span>FPS <b>${fps}</b></span>`;
}
function render() {
  requestAnimationFrame(render);
  const now = performance.now(); const dt = Math.min(clock.getDelta(), 0.05);
  updatePlayer(dt); updateInterpolation(now); updateCamera(); updateInteractionPrompt();
  renderer.render(scene, camera);
  frameCount++;
  if (now - lastFrameAt > 1000) { fps = Math.round(frameCount * 1000 / (now - lastFrameAt)); frameCount = 0; lastFrameAt = now; updateStats(); }
  if (playerReady && running && !busy && now - lastTickAt >= 1000 / rate) { lastTickAt = now; advance(); }
}
async function advance() {
  busy = true;
  try {
    const response = await fetch('/game-tick', { method: 'POST' });
    let next = await response.json();
    if (next.chunkCount !== lastChunkCount) next = await (await fetch('/terrain')).json();
    onSnapshot(next);
  }
  catch (error) { running = false; $('pause').textContent = 'Resume'; showNotice(`Simulation connection lost: ${error.message}`); }
  finally { busy = false; }
}
async function inspectAgent(id) {
  selectedId = id; const response = await fetch(`/select?id=${id}`, { method: 'POST' });
  selectedDetails = await response.json(); $('inspector').classList.remove('hidden'); drawSelectedDetails();
  for (const [agentId, root] of actors) root.traverse((obj) => { if (obj.isMesh && obj.material.emissive) obj.material.emissive.set(agentId === id ? '#4e4624' : '#000000'); });
}
async function beginWorld() {
  $('start-error').textContent = ''; $('loading').classList.remove('hidden');
  const seedText = $('seed').value.trim();
  let seed; try { seed = BigInt(seedText); if (seed < 0n || seed > 18446744073709551615n) throw new Error(); } catch { $('loading').classList.add('hidden'); $('start-error').textContent = 'Enter a valid unsigned 64-bit seed.'; return; }
  const population = Number($('population').value), policy = $('policy').value;
  const lifecycle = $('lifecycle').value === '1';
  if (!Number.isInteger(population) || population < 1 || population > 4096) { $('loading').classList.add('hidden'); $('start-error').textContent = 'Population must be between 1 and 4096.'; return; }
  const params = new URLSearchParams({
    seed: seed.toString(), ticks: '18446744073709551615', population: String(population), initial_food: '20', vision: '5', metabolism: '1', harvest: '3', regeneration: '1',
    landscape: 'random', expandable: '1', chunk_budget: '16', demographics: lifecycle ? '1' : '0', initial_age: '0', lifespan: '600', maturity: '30', reproduction: lifecycle ? '1' : '0', birth_interval: '30', birth_cost: '20', offspring_food: '10', mutation_per_mille: '0',
    terrain: '1', terrain_version: '2', sea_level: '5500', continental_scale: '512', terrain_roughness: '700', moisture_scale: '256', fertility_multiplier: '1000', policy,
    memory_capacity: '512', planning_depth: '32', planning_expansions: '1024', cognitive_metrics: '0',
  });
  try {
    const response = await fetch(`/restart?${params}`, { method: 'POST' });
    const next = await response.json(); if (!response.ok) throw new Error(next.error || 'Could not create this world.');
    rate = Number($('start-rate').value); $('rate').value = String(rate);
    rebuildWorld(next);
    const start = next.agents[0];
    if (!start) throw new Error('No foragers were created. Choose another seed or lower the population.');
    player.position.set(start.x + 0.5, heightAt(start.x + 0.5, start.y + 0.5), start.y + 0.5);
    playerReady = true; running = true; cameraType('third'); lastTickAt = performance.now();
    $('start-screen').classList.add('hidden'); $('loading').classList.add('hidden'); $('hud').classList.remove('hidden');
    showNotice(`Welcome · ${next.population} autonomous foragers · Terrain v2`);
  } catch (error) {
    $('loading').classList.add('hidden'); $('start-error').textContent = error.message || 'Could not load world.';
  }
}
function hitAgent(event) {
  const bounds = canvas.getBoundingClientRect(); pointer.x = (event.clientX - bounds.left) / bounds.width * 2 - 1; pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObjects(npcRoot.children, true)[0];
  if (!hit) return false;
  let root = hit.object; while (root.parent && root.userData.agentId === undefined) root = root.parent;
  if (root.userData.agentId !== undefined) { inspectAgent(root.userData.agentId); return true; }
  return false;
}
function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }

$('start').addEventListener('click', beginWorld);
$('pause').addEventListener('click', () => { running = !running; $('pause').textContent = running ? 'Pause' : 'Resume'; });
$('step').addEventListener('click', () => { if (!busy) advance(); });
$('rate').addEventListener('change', (event) => { rate = Number(event.target.value); });
$('camera').addEventListener('change', (event) => cameraType(event.target.value));
$('menu').addEventListener('click', () => { running = false; $('hud').classList.add('hidden'); $('start-screen').classList.remove('hidden'); $('pause').textContent = 'Resume'; });
$('close-inspector').addEventListener('click', () => { selectedId = null; selectedDetails = null; $('inspector').classList.add('hidden'); clearGroup(routeRoot); fetch('/select?id=none', { method: 'POST' }); });
$('show-route').addEventListener('change', drawOverlays); $('show-memory').addEventListener('change', drawOverlays);
canvas.addEventListener('click', (event) => {
  if (!playerReady || document.pointerLockElement === canvas) return;
  if (!hitAgent(event)) canvas.requestPointerLock?.();
});
document.addEventListener('pointerlockchange', () => showNotice(document.pointerLockElement === canvas ? 'Mouse look enabled · Esc releases the pointer' : 'Click the world to look around'));
document.addEventListener('mousemove', (event) => {
  if (document.pointerLockElement !== canvas) return;
  playerYaw -= event.movementX * 0.0021; playerPitch = THREE.MathUtils.clamp(playerPitch - event.movementY * 0.0018, -1.1, 0.85);
});
document.addEventListener('keydown', (event) => {
  keys.add(event.code);
  if (event.code === 'KeyE' && !event.repeat && playerReady) { event.preventDefault(); interactNearby(); }
  if (event.code === 'F1') { event.preventDefault(); cameraType('first'); }
  if (event.code === 'F2') { event.preventDefault(); cameraType('third'); }
  if (event.code === 'F3') { event.preventDefault(); cameraType('overhead'); }
  if (event.code === 'KeyP' && playerReady) { running = !running; $('pause').textContent = running ? 'Pause' : 'Resume'; }
});
document.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => keys.clear()); window.addEventListener('resize', resize);
resize(); render();
