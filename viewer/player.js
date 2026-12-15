import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js';
import { movementVector, PHYSICS_STEP, stepPlayer } from './player-controls.mjs';
import { cameraPose, slopeDegrees, TerrainSurface, tileTriangles } from './terrain-surface.mjs';

import { DEFAULT_GEOGRAPHY, MOUNTAIN_DEMO, MOUNTAIN_SPAWN, geographyParams } from './geography.mjs';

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
const waterMaterial = new THREE.MeshStandardMaterial({ color: '#4c818b', roughness: 0.34, map: null });
const mapTiles = new Map();
let surface;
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
let verticalScale, maxClimb;
let body, physicsTime = 0, jumpQueued = false, worldEpoch = 0, lastReadout = 0;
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
waterMaterial.map = groundTexture;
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

function heightAt(x, z) { return surface.sample(x, z)?.height ?? 0; }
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
  const trees = [], shrubs = [], water = { p: [], uv: [], idx: [] };
  const side = snapshot.side, ox = chunk.x * side, oz = chunk.y * side;
  const width = side + 1, { heights } = surface.chunks.get(`${chunk.x},${chunk.y}`);
  for (let z = 0; z < side; z++) for (let x = 0; x < side; x++) {
    const i = z * side + x, type = chunk.terrain[i], bucket = buckets[type];
    const wx = ox + x, wz = oz + z;
    const v = z * width + x;
    const hs = [heights[v], heights[v + 1], heights[v + width + 1], heights[v + width]];
    function addQuad(mesh, [a, b, c, d]) {
      const base = mesh.p.length / 3;
      mesh.p.push(wx, a, wz, wx + 1, b, wz, wx + 1, c, wz + 1, wx, d, wz + 1);
      mesh.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      for (const index of tileTriangles) mesh.idx.push(base + index);
    }
    addQuad(bucket, hs);
    if (type < 2) addQuad(water, [0.015, 0.015, 0.015, 0.015]);
    const center = (hs[0] + hs[2]) / 2;
    if (type >= 2 && type <= 5 && hash(wx, wz, snapshot.seed) < (type === 3 ? 0.22 : 0.018)) {
      trees.push({ x: wx + 0.5, z: wz + 0.5, y: center, scale: 0.72 + hash(wx + 7, wz - 5, snapshot.seed) * 0.55, shade: hash(wx + 2, wz + 9, snapshot.seed) > 0.5 });
    } else if (type === 2 && hash(wx + 19, wz - 31, snapshot.seed) < 0.035) {
      shrubs.push({ x: wx + 0.5, z: wz + 0.5, y: center, scale: 0.7 + hash(wx, wz, snapshot.seed) });
    }
  }
  for (const [t, b] of [...buckets, water].entries()) {
    if (!b.idx.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2)); g.setIndex(b.idx); g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, groundMaterials[t] ?? waterMaterial); mesh.receiveShadow = true; mesh.frustumCulled = true;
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
    if (group === worldRoot || group === routeRoot) object.geometry.dispose();
    if (group === routeRoot) object.material.dispose();
    if (object.isInstancedMesh) object.dispose();
  }
}
function onSnapshot(next, initialize = false) {
  if (initialize) {
    surface = new TerrainSurface(next.side, next.seaLevel, verticalScale);
    treeTargets.length = 0;
    mapTiles.clear();
    clearGroup(worldRoot);
    clearGroup(decoRoot);
    clearGroup(routeRoot);
    for (const root of actors.values()) { npcRoot.remove(root); root.children[0].material.dispose(); }
    actors.clear();
  }
  snapshot = next;
  for (const chunk of next.chunks) {
    if (surface.has(chunk.x, chunk.y)) continue;
    surface.add(chunk);
    makeChunkGeometry(chunk);
  }
  lastChunkCount = next.chunkCount;
  updateActors(next, initialize);
  updateStats();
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
  for (const [id, root] of actors) if (!live.has(id)) { npcRoot.remove(root); root.children[0].material.dispose(); actors.delete(id); }
  if (selectedDetails) drawSelectedDetails();
}
function updateInterpolation(now) {
  const duration = 210;
  for (const root of actors.values()) {
    const from = root.userData.from, to = root.userData.to;
    if (!from || !to) continue;
    const t = Math.min(1, (now - root.userData.movedAt) / duration);
    root.position.lerpVectors(from, to, t);
    root.position.y = heightAt(root.position.x, root.position.z);
  }
}
function updatePlayer(dt) {
  if (!playerReady) return;
  const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
  const sideways = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
  const length = Math.max(1, Math.hypot(forward, sideways));
  const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 6.2 : 3.7;
  const motion = movementVector(forward / length, sideways / length, playerYaw);
  const oldX = body.x, oldZ = body.z;
  physicsTime += dt;
  while (physicsTime >= PHYSICS_STEP) {
    stepPlayer(body, { vx: motion.x * speed, vz: motion.z * speed, jump: jumpQueued },
      surface, maxClimb, requestMissingChunk);
    jumpQueued = false;
    physicsTime -= PHYSICS_STEP;
  }
  player.position.set(body.x, body.y, body.z);
  player.rotation.y = playerYaw;
  const moved = Math.hypot(body.x - oldX, body.z - oldZ) > 0.001;
  const gait = moved && body.grounded ? Math.sin(performance.now() * speed * 0.004) * 0.20 : 0;
  player.children[2].rotation.x = gait;
  player.children[3].rotation.x = -gait;
}
async function requestMissingChunk(x, z) {
  if (explorePending || !snapshot?.expandable || snapshot.chunkCount >= snapshot.chunkBudget) return;
  const epoch = worldEpoch;
  const cx = Math.floor(Math.floor(x) / snapshot.side), cy = Math.floor(Math.floor(z) / snapshot.side);
  if (surface.has(cx, cy)) return;
  explorePending = true; showNotice(`Discovering region ${cx}, ${cy}.`, 8000);
  try {
    const response = await fetch(`/explore?x=${cx}&y=${cy}`, { method: 'POST' });
    const next = await response.json();
    if (!response.ok) throw new Error(next.error || await response.text());
    if (epoch !== worldEpoch) return;
    onSnapshot(next); showNotice(`New terrain discovered � ${next.chunkCount} regions generated`);
  } catch (error) { if (epoch === worldEpoch) showNotice(error.message || 'Unable to generate that region'); }
  finally { explorePending = false; }
}
function updateCamera() {
  if (!playerReady) return;
  const pose = cameraPose(cameraMode, body, playerYaw, playerPitch, surface);
  camera.position.set(pose.position.x, pose.position.y, pose.position.z);
  camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
  player.visible = pose.showPlayer;
  sun.position.set(body.x - 35, body.y + 48, body.z - 26);
  sun.target.position.set(body.x, body.y, body.z);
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
  node.textContent = target.kind === 'npc' ? 'E � Inspect forager' : 'E � Examine tree';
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
  const rows = [`ID ${a.id} � ${a.food} food � vision ${a.vision}`];
  if (a.age !== undefined) rows.push(`Age ${a.age} � generation ${a.generation}`);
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
  $('stats').textContent = `Tick ${snapshot.tick} � ${snapshot.population} foragers`;
}

function updateExplorationReadout(now) {
  if (!playerReady || now - lastReadout < 100) return;
  lastReadout = now;
  if ($('show-debug').checked) {
    const ground = surface.sample(body.x, body.z);
    $('debug-info').textContent = `X ${body.x.toFixed(1)}  Z ${body.z.toFixed(1)}  Alt ${body.y.toFixed(1)}
${TERRAIN[ground.terrain]} � ${slopeDegrees(ground).toFixed(1)}�  |  Seed ${snapshot.seed}
${fps} FPS  |  ${snapshot.chunkCount} chunks`;
  }
  if (!$('show-map').checked) return;
  const canvas = $('minimap'), ctx = canvas.getContext('2d');
  const center = canvas.width / 2, zoom = 1.25;
  ctx.fillStyle = '#191f20';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = false;
  for (const [key, chunk] of surface.chunks) {
    if (!mapTiles.has(key)) {
      const tile = document.createElement('canvas'); tile.width = tile.height = surface.side;
      const tileCtx = tile.getContext('2d');
      for (let i = 0; i < chunk.terrain.length; i++) {
        const h = chunk.elevation[i], type = chunk.terrain[i];
        const light = Math.round(30 + 56 * h / 10000);
        tileCtx.fillStyle = type < 2 ? COLORS[type] : `hsl(${type === 3 ? 110 : 57} 18% ${light}%)`;
        tileCtx.fillRect(i % surface.side, Math.floor(i / surface.side), 1, 1);
      }
      mapTiles.set(key, tile);
    }
    const size = surface.side * zoom;
    ctx.drawImage(mapTiles.get(key), center + (chunk.x * surface.side - body.x) * zoom,
      center + (chunk.y * surface.side - body.z) * zoom, size, size);
  }
  ctx.fillStyle = '#ffe199';
  ctx.beginPath();
  ctx.arc(center, center, 3, 0, Math.PI * 2);
  ctx.fill();
}
function render() {
  requestAnimationFrame(render);
  const now = performance.now(); const dt = Math.min(clock.getDelta(), 0.05);
  updatePlayer(dt); updateInterpolation(now); updateCamera(); updateInteractionPrompt(); updateExplorationReadout(now);
  renderer.render(scene, camera);
  frameCount++;
  if (now - lastFrameAt > 1000) { fps = Math.round(frameCount * 1000 / (now - lastFrameAt)); frameCount = 0; lastFrameAt = now; updateStats(); }
  if (playerReady && running && !busy && now - lastTickAt >= 1000 / rate) { lastTickAt = now; advance(); }
}
async function advance() {
  busy = true;
  const epoch = worldEpoch;
  try {
    const response = await fetch('/game-tick', { method: 'POST' });
    let next = await response.json();
    if (epoch !== worldEpoch) return;
    if (!response.ok || next.error) throw new Error(next.error || 'Tick failed');
    if (next.chunkCount !== lastChunkCount) next = await (await fetch('/terrain')).json();
    if (epoch === worldEpoch && next.tick >= snapshot.tick) onSnapshot(next);
  }
  catch (error) { if (epoch === worldEpoch) { running = false; $('pause').textContent = 'Resume'; showNotice(`Simulation connection lost: ${error.message}`); } }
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
  const settings = Object.fromEntries(Object.keys(DEFAULT_GEOGRAPHY).map((key) =>
    [key, key === 'seed' ? seed.toString() : Number($(key).value)]));
  const inputs = Object.keys(settings).filter((key) => key !== 'seed' && key !== 'terrainVersion');
  const invalid = inputs.find((key) => !Number.isInteger(settings[key]) || !$(key).value || !$(key).checkValidity());
  if (invalid) {
    $('loading').classList.add('hidden');
    $('geography').open = true;
    $(invalid).reportValidity();
    return;
  }
  const demo = Object.keys(MOUNTAIN_DEMO).every((key) => settings[key] === MOUNTAIN_DEMO[key]);
  const epoch = ++worldEpoch;
  const params = new URLSearchParams({
    seed: seed.toString(), ticks: '18446744073709551615', population: String(population), initial_food: '20', vision: '5', metabolism: '1', harvest: '3', regeneration: '1',
    landscape: 'random', expandable: '1', chunk_budget: '16', demographics: lifecycle ? '1' : '0', initial_age: '0', lifespan: '600', maturity: '30', reproduction: lifecycle ? '1' : '0', birth_interval: '30', birth_cost: '20', offspring_food: '10', mutation_per_mille: '0',
    ...geographyParams(settings), policy,
    memory_capacity: '512', planning_depth: '32', planning_expansions: '1024', cognitive_metrics: '0',
  });
  try {
    const response = await fetch(`/restart?${params}`, { method: 'POST' });
    const next = await response.json(); if (!response.ok) throw new Error(next.error || 'Could not create this world.');
    rate = Number($('start-rate').value); $('rate').value = String(rate);
    if (epoch !== worldEpoch) return;
    verticalScale = settings.verticalScale;
    maxClimb = Math.tan(settings.climbAngle * Math.PI / 180);
    selectedDetails = null;
    selectedId = null;
    $('inspector').classList.add('hidden');
    onSnapshot(next, true);
    const first = next.agents[0];
    const start = demo ? MOUNTAIN_SPAWN : chooseSpawn(first);
    if (!start) throw new Error('There is no land in the starting region. Try lowering sea level or changing the seed.');
    const y = heightAt(start.x, start.z);
    body = { x: start.x, y, z: start.z, vy: 0, grounded: true };
    player.position.set(body.x, body.y, body.z);
    playerYaw = start.yaw ?? 0;
    playerPitch = -0.08;
    physicsTime = 0;
    jumpQueued = false;
    keys.clear();
    playerReady = true; running = true; cameraType('third'); lastTickAt = performance.now();
    $('start-screen').classList.add('hidden'); $('loading').classList.add('hidden'); $('hud').classList.remove('hidden');
    $('pause').textContent = 'Pause';
    if (demo) { $('show-map').checked = true; $('minimap').classList.remove('hidden'); }
    showNotice(demo ? 'Head forward up the mountain. Bright areas on the map mark high ground.' : `Terrain v${next.terrainVersion} � ${next.population} foragers`, demo ? 7500 : 3200);
  } catch (error) {
    $('loading').classList.add('hidden'); $('start-error').textContent = error.message || 'Could not load world.';
  }
}
function chooseSpawn(first) {
  const origin = first ? { x: first.x + 0.5, z: first.y + 0.5 } : { x: 32.5, z: 32.5 };
  let best, bestScore = Infinity;
  for (let z = 0.5; z < surface.side; z++) {
    for (let x = 0.5; x < surface.side; x++) {
      const ground = surface.sample(x, z);
      if (!ground.passable) continue;
      const grade = Math.hypot(ground.dx, ground.dz);
      const score = Math.hypot(x - origin.x, z - origin.z) + (grade > maxClimb ? 1000 + grade : 0);
      if (score < bestScore) { best = { x, z }; bestScore = score; }
    }
  }
  return best;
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

function applyPreset(settings) {
  for (const [key, value] of Object.entries(settings)) $(key).value = value;
  $('terrainVersion').dispatchEvent(new Event('change'));
}
$('terrainVersion').addEventListener('change', () => {
  const legacy = $('terrainVersion').value !== '3';
  for (const [key, min] of [['continentalScale', 64], ['moistureScale', 32]]) {
    const field = $(key);
    field.min = legacy ? 128 : min;
    if (Number(field.value) < Number(field.min)) field.value = field.min;
  }
});
applyPreset(DEFAULT_GEOGRAPHY);
$('normal').addEventListener('click', () => applyPreset(DEFAULT_GEOGRAPHY));
$('mountain').addEventListener('click', () => applyPreset(MOUNTAIN_DEMO));
$('show-debug').addEventListener('change', () => $('debug-info').classList.toggle('hidden', !$('show-debug').checked));
$('show-map').addEventListener('change', () => $('minimap').classList.toggle('hidden', !$('show-map').checked));
$('start').addEventListener('click', beginWorld);
$('pause').addEventListener('click', () => { running = !running; $('pause').textContent = running ? 'Pause' : 'Resume'; });
$('step').addEventListener('click', () => { if (!busy) advance(); });
$('rate').addEventListener('change', (event) => { rate = Number(event.target.value); });
$('camera').addEventListener('change', (event) => cameraType(event.target.value));
$('menu').addEventListener('click', () => { running = false; playerReady = false; document.exitPointerLock?.(); $('hud').classList.add('hidden'); $('start-screen').classList.remove('hidden'); $('pause').textContent = 'Resume'; });
$('close-inspector').addEventListener('click', () => { selectedId = null; selectedDetails = null; $('inspector').classList.add('hidden'); clearGroup(routeRoot); fetch('/select?id=none', { method: 'POST' }); });
$('show-route').addEventListener('change', drawOverlays); $('show-memory').addEventListener('change', drawOverlays);
canvas.addEventListener('click', (event) => {
  if (!playerReady || document.pointerLockElement === canvas) return;
  if (!hitAgent(event)) { document.activeElement?.blur(); canvas.requestPointerLock?.(); }
});
document.addEventListener('pointerlockchange', () => showNotice(document.pointerLockElement === canvas ? 'Mouse look enabled � Esc releases the pointer' : 'Click the world to look around'));
document.addEventListener('mousemove', (event) => {
  if (document.pointerLockElement !== canvas) return;
  playerYaw -= event.movementX * 0.0021; playerPitch = THREE.MathUtils.clamp(playerPitch - event.movementY * 0.0018, -1.1, 0.85);
});
document.addEventListener('keydown', (event) => {
  if (!playerReady) return;
  keys.add(event.code);
  if (event.code === 'Space' && !event.target.closest('button, select, input, a')) {
    event.preventDefault();
    if (!event.repeat) jumpQueued = true;
  }
  if (event.code === 'KeyE' && !event.repeat && playerReady) { event.preventDefault(); interactNearby(); }
  if (event.code === 'F1') { event.preventDefault(); cameraType('first'); }
  if (event.code === 'F2') { event.preventDefault(); cameraType('third'); }
  if (event.code === 'F3') { event.preventDefault(); cameraType('overhead'); }
  if (event.code === 'KeyP' && playerReady) { running = !running; $('pause').textContent = running ? 'Pause' : 'Resume'; }
});
document.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => keys.clear()); window.addEventListener('resize', resize);
resize(); render();
