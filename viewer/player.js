import {berry,plantingSite,conditions,crop} from './agriculture.mjs';
import {habitat,seedKey} from './ecology.mjs';
import { workshop } from './workshop.mjs';
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js';
import { keyboardMotion, PHYSICS_STEP, stepPlayer } from './player-controls.mjs';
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
const skyCanvas=document.createElement('canvas');
skyCanvas.width=2;
skyCanvas.height=256;
const skyContext=skyCanvas.getContext('2d');
const skyGradient=skyContext.createLinearGradient(0,0,0,256);
skyGradient.addColorStop(0,'#5688ad');
skyGradient.addColorStop(.48,'#d3e0d6');
skyGradient.addColorStop(1,'#bbcfc9');
skyContext.fillStyle=skyGradient;
skyContext.fillRect(0,0,2,256);
scene.background=new THREE.CanvasTexture(skyCanvas);
scene.background.colorSpace=THREE.SRGBColorSpace;
scene.fog = new THREE.FogExp2('#c6d8d1', 0.009);
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.08, 240);
const sun = new THREE.DirectionalLight(0xffdfad, 3.05);
sun.position.set(-35, 48, -26);
sun.castShadow = true;
sun.shadow.mapSize.set(1536, 1536);
sun.shadow.camera.left = -55; sun.shadow.camera.right = 55;
sun.shadow.camera.top = 55; sun.shadow.camera.bottom = -55;
sun.shadow.bias = -0.00015;
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight(0xcbe5ff, 0x62553b, 1.65));

const worldRoot = new THREE.Group(); scene.add(worldRoot);
const npcRoot = new THREE.Group(); scene.add(npcRoot);
const decoRoot = new THREE.Group(); scene.add(decoRoot);
const routeRoot = new THREE.Group(); scene.add(routeRoot);
const waterMaterial = new THREE.MeshStandardMaterial({ color: '#4c818b', roughness: 0.34, map: null });
const mapTiles = new Map();
let surface;
const actors = new Map();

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
let fps = 0, explorePending = false, noticeTimer;
let verticalScale, maxClimb;
let body, physicsTime = 0, jumpQueued = false, worldEpoch = 0, lastReadout = 0;
const TERRAIN = ['deep water', 'shore', 'grassland', 'forest', 'dryland', 'hills', 'mountains'];
const COLORS = ['#315a68', '#55919a', '#8c9e61', '#536f4c', '#c2a66e', '#858151', '#777871', '#665441', '#928d82', '#637644'];

function pixelTexture() {
  const c = document.createElement('canvas'); c.width = 8; c.height = 32;
  const ctx = c.getContext('2d');
  let n = 0x6d2b79f5;
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    n = Math.imul(n ^ (n >>> 15), 1 | n);
    const v = 0.81 + ((n >>> 24) / 255) * 0.19;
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
const grassBlade = new THREE.ConeGeometry(.055,.32,3);
const shrubGeometry = new THREE.DodecahedronGeometry(0.26, 0);
const humanBodyGeometry = new THREE.CylinderGeometry(0.14, 0.175, 0.68, 7);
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
  const key=seedKey(snapshot.seed);
  const buckets = Array.from({ length: COLORS.length }, () => ({ p: [], uv: [], idx: [] }));
  const shrubs = [], water = { p: [], uv: [], idx: [] };
  const side = snapshot.side, ox = chunk.x * side, oz = chunk.y * side;
  const width = side + 1, { heights } = surface.chunks.get(`${chunk.x},${chunk.y}`);
  for (let z = 0; z < side; z++) for (let x = 0; x < side; x++) {
    const i = z * side + x, type = chunk.terrain[i];
    const wx = ox + x, wz = oz + z;
    const v = z * width + x;
    const hs = [heights[v], heights[v + 1], heights[v + width + 1], heights[v + width]];
    const {woodland,stone,grove}=habitat(key,wx,wz,type,chunk.moisture[i],chunk.elevation[i]);
    const soil=type<2 ? type : stone>.62 ? 8 : woodland>.57 ? 7 : grove>.45 && type!==6 ? 9 : type;
    const bucket=buckets[soil];
    function addQuad(mesh, [a, b, c, d]) {
      const base = mesh.p.length / 3;
      mesh.p.push(wx, a, wz, wx + 1, b, wz, wx + 1, c, wz + 1, wx, d, wz + 1);
      const grain = soil===8 || type===6 ? .084 : soil===7 ? .14 : .1;
      const u = wx*grain, v = wz*grain;
      mesh.uv.push(u,v,u+grain,v,u+grain,v+grain,u,v+grain);
      for (const index of tileTriangles) mesh.idx.push(base + index);
    }
    addQuad(bucket, hs);
    if (type < 2) addQuad(water, [0.015, 0.015, 0.015, 0.015]);
    const center = (hs[0] + hs[2]) / 2;
    const cover=(type===3 ? .22 : type===2 ? .13 : .03)+woodland*.5+grove*.12-stone*.18;
    if (type>=2 && hash(wx+19,wz-31,snapshot.seed)<cover) {
      const scale=.24+.38*hash(wx,wz,snapshot.seed)+woodland*.52;
      shrubs.push({x:wx+.5,z:wz+.5,y:center,scale});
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
  addVegetation(shrubs);
}
function addVegetation(shrubs) {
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
  for (const direction of [-1,1]) {
    addInstances(grassBlade, foliage, shrubs, (d, tuft) => {
      d.position.set(tuft.x + direction*.18,tuft.y+.12,tuft.z);
      d.scale.set(.8,tuft.scale*1.7,.8);
      d.rotation.z = direction*.32;
    });
  }
  addInstances(shrubGeometry, foliageLight, shrubs, (d, s) => { d.position.set(s.x, s.y + 0.18 * s.scale, s.z); d.rotation.z = 0; d.scale.set(0.75 * s.scale, s.scale, 0.75 * s.scale); });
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

    bench.reset(surface);
    resetCrops();
    clearGroup(resourceRoot);
    resources.clear();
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
  if (next.resources) buildResources(next.resources);
  drawCrops(next.plots);
  for (const node of resources.values()) if (node.ready && node.ready<=next.tick) setReady(node,0);
  if (next.player && (initialize || next.player.seq >= inhabitant.seq)) status(next.player);
  if (selectedId !== null) {
    selectedDetails = next.agents.find(a=>a.id===selectedId);
    if (!selectedDetails) {
      $('close-inspector').click();
      showNotice('Forager no longer alive');
    }
  }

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
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.21, 0.76, 7), playerCloth); body.position.y = 0.83; body.castShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), skin); head.position.y = 1.38; head.castShadow = true;
  const left = new THREE.Mesh(humanLegGeometry, pants); left.position.set(-0.115, 0.2, 0); left.castShadow = true;
  const right = new THREE.Mesh(humanLegGeometry, pants); right.position.set(0.115, 0.2, 0); right.castShadow = true;
  player.add(body, head, left, right);
  for (const sign of [-1,1]) {
    const arm = new THREE.Mesh(humanLegGeometry,skin);
    arm.position.set(sign*.22,.86,0);
    arm.scale.set(.83,1.42,.83);
    arm.castShadow = true;
    player.add(arm);
  } playerBody = body; playerHead = head;
}
makePlayer();
const bench=workshop(THREE,scene,player,action=>{
  if (playerReady && !queuedAction) queuedAction=action;
},groundTexture);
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
  if (!playerReady || !inhabitant.alive) return;
  const {vx,vz,speed} = keyboardMotion(keys, playerYaw);
  const oldX = body.x, oldZ = body.z;
  physicsTime += dt;
  while (physicsTime >= PHYSICS_STEP) {
    const step = {vx, vz, jump:jumpQueued};
    if (pendingSteps.length < 60 && (step.vx || step.vz || step.jump || !body.grounded ||
        slopeDegrees(surface.sample(body.x,body.z)) > Math.atan(maxClimb)*180/Math.PI)) {
      pendingSteps.push(step);
      stepPlayer(body, step, surface, maxClimb);
    }
    jumpQueued = false;
    physicsTime -= PHYSICS_STEP;
  }
  player.position.set(body.x, body.y, body.z);
  player.rotation.y = playerYaw;
  const moved = Math.hypot(body.x - oldX, body.z - oldZ) > 0.001;
  const gait = moved && body.grounded ? Math.sin(performance.now() * speed * 0.004) * 0.20 : 0;
  player.children[2].rotation.x = gait;
  player.children[3].rotation.x = -gait;
  player.children[4].rotation.x = -gait;
  playerBody.position.y=.83+Math.abs(gait)*.12;
  playerHead.position.y=1.38+Math.abs(gait)*.12;
  player.children[5].rotation.x = gait + Math.max(0, (gatherUntil-performance.now())/240);
}
let lastLoad=0;
async function prefetch(now) {
  if (!playerReady || !inhabitant.alive || explorePending || now-lastLoad<240 ||
      surface.chunks.size>=snapshot.chunkBudget) return;
  const epoch=worldEpoch;
  explorePending=true;
  lastLoad=now;
  try {
    const result=await (await fetch('/prefetch',{method:'POST'})).json();
    if (epoch!==worldEpoch || !result.chunks?.length) return;
    for (const chunk of result.chunks) {
      if (surface.has(chunk.x,chunk.y)) continue;
      surface.add(chunk);
      makeChunkGeometry(chunk);
      buildResources(result.resources);
    }
    snapshot.chunkCount=surface.chunks.size;
    if (snapshot.chunkCount>=snapshot.chunkBudget) showNotice('World budget reached');
  } catch {
    lastLoad=performance.now()+1000;
  } finally { explorePending=false; }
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
let gatherUntil = 0;
let inhabitant, pendingSteps = [], syncing = false, queuedAction, lastSync = 0;
const resources = new Map();
const resourceRoot = new THREE.Group();
scene.add(resourceRoot);
const stone = new THREE.DodecahedronGeometry(.22,0);
const fruit = new THREE.IcosahedronGeometry(.102,0);
const granite = new THREE.MeshStandardMaterial({color:'#d6d1c2',map:groundTexture,flatShading:true});
const red = new THREE.MeshStandardMaterial({color:'#ff4834',emissive:'#861c11'});
const twig = new THREE.MeshStandardMaterial({color:'#e4b47b'});

let planting=null, cropMesh, lastPlots='';
const up=new THREE.Vector3(0,1,0);
const marker=new THREE.Mesh(new THREE.CylinderGeometry(.43,.43,.035,12),
  new THREE.MeshBasicMaterial({transparent:true,opacity:.63,depthWrite:false}));
marker.visible=false;
scene.add(marker);
const plantGeometry=new THREE.DodecahedronGeometry(1);
const plantPaint=new THREE.MeshStandardMaterial({flatShading:true});
function resetCrops() {
  if (cropMesh) {scene.remove(cropMesh);cropMesh.dispose();}
  lastPlots='';
  cropMesh=null;
  planting=null;
  marker.visible=false;
}

// One instanced batch for every bed, leaf and berry. Only rebuild on transitions.
function drawCrops(rows) {
  if (!rows) return;
  const key=JSON.stringify(rows);
  if (lastPlots===key) return;
  if (!rows.length) return resetCrops();
  if (!cropMesh || cropMesh.instanceMatrix.count<rows.length*16) {
    resetCrops();
    cropMesh=new THREE.InstancedMesh(plantGeometry,plantPaint,Math.max(64,rows.length*32));
    scene.add(cropMesh);
  }
  lastPlots=key;
  let count=0;
  const dummy=new THREE.Object3D();
  for (const row of rows) {
    const n=crop(row), {x,z,stage}=n;
    const g=surface.sample(x,z,true);
    if (!g) continue;
    n.y=g.height;
    resources.set(n.id,n);
    function part(color,dx,h,dz,w,v,d,tilt=0,bed=false) {
      dummy.position.set(x+dx,n.y+h,z+dz);
      dummy.rotation.set(0,0,tilt);
      if (bed) dummy.quaternion.setFromUnitVectors(up,new THREE.Vector3(-g.dx,1,-g.dz).normalize());
      dummy.scale.set(w,v,d);
      dummy.updateMatrix();
      cropMesh.setMatrixAt(count,dummy.matrix);
      cropMesh.setColorAt(count++,new THREE.Color(color));
    }
    part(stage==='wilting'||stage==='dead'?0xbd8754:0x653922,0,.035,0,.49,.12,.46,0,true);
    if (stage==='seed') {part(0xffdb82,0,.17,0,.09,.06,.055);continue;}
    const size=({sprout:.38,growing:.69,wilting:.57,dead:.46})[stage]??1;
    const sick=stage==='dead'||stage==='wilting';
    part(0x795126,0,.12+.22*size,0,.04,.26*size,.04);
    for (const sign of [-1,1]) {
      part(sick?0xc28a3a:sign>0?0x7db733:0x508530,sign*.16*size,.15+size*(sick?.08:.32),0,
        size*.29,size*(sick?.055:.21),size*.31,sign*(sick?-.95:.46));
    }
    const berries=stage==='flowering'?3:n.fruit;
    for(let i=0;i<berries;i++) {
      const a=i*2*Math.PI/berries;
      part(stage==='flowering'?0xffefaf:0xff3523,.21*Math.cos(a),.69,.19*Math.sin(a),.085,.095,.085);
    }
  }
  cropMesh.count=count;
  cropMesh.instanceMatrix.needsUpdate=true;
  if (cropMesh.instanceColor) cropMesh.instanceColor.needsUpdate=true;
  cropMesh.computeBoundingSphere();
}

function buildResources(nodes) {
  const batches = new Map();
  const dummy = new THREE.Object3D();
  for (const node of nodes) {
    const {x,z,kind,id} = node;
    resources.set(id,node);
    node.y = heightAt(x,z);
    node.parts = [];
    const variation = hash(x,z,snapshot.seed);
    function part(geometry,material,offset,sx,sy,sz,shift=0,tilt=0) {
      if (!batches.has(material)) batches.set(material,new Map());
      const byGeometry = batches.get(material);
      if (!byGeometry.has(geometry)) byGeometry.set(geometry,[]);
      const batch = byGeometry.get(geometry);
      dummy.position.set(x+shift,node.y+offset,z);
      dummy.rotation.set(0,variation*6,tilt);
      dummy.scale.set(sx,sy,sz);
      dummy.updateMatrix();
      node.parts.push({batch,index:batch.length});
      batch.push(dummy.matrix.clone());
    }
    if (kind==='rock') part(stone,granite,.27,2.5,2.4,2.8);
    else if (kind === 'wood') {
      const h = 1.26+variation*1.15;
      part(treeTrunkGeometry,bark,.47*h,1.2,1.45*h,1.2);
      if (variation<.32) {
        part(shrubGeometry,foliage,1.18*h,2.1*h,2.4*h,2*h);
        part(shrubGeometry,foliageLight,1.54*h,1.6*h,1.65*h,1.7*h,.14);
      } else {
        part(pineGeometry,variation>.5?foliage:foliageLight,1.28*h,h,1.22*h,h);
        part(pineTopGeometry,foliage,1.92*h,h,1.35*h,h);
      }
    } else if (kind === 'berries') {
      part(shrubGeometry,foliage,.21,1.35,1.1,1.25);
      for (const sign of [-1,0,1]) part(fruit,red,.47-Math.abs(sign)*.055,1,1,1,sign*.17);
    } else if (kind === 'stones') part(stone,granite,.14,1.48,1,1.18);
    else {
      part(treeTrunkGeometry,twig,.15,.87,1.34,.87,0,1.46);
      part(treeTrunkGeometry,twig,.23,.6,.64,.6,.08,.92);
    }
  }
  for (const [material,byGeometry] of batches) for (const [geometry,batch] of byGeometry) {
    batch.mesh = new THREE.InstancedMesh(geometry,material,batch.length);
    batch.forEach((matrix,i)=>batch.mesh.setMatrixAt(i,matrix));
    batch.mesh.castShadow = true;
    resourceRoot.add(batch.mesh);
  }
  for (const node of nodes) if (node.ready) setReady(node,node.ready);
}

function setReady(node,tick) {
  node.ready = tick;
  for (const {batch,index} of node.parts) {
    batch.mesh.setMatrixAt(index,tick ? new THREE.Matrix4().makeScale(0,0,0) : batch[index]);
    batch.mesh.instanceMatrix.needsUpdate = true;
  }
}

function status(p) {
  inhabitant = p;
  $('hunger').value = p.hunger;
  $('satiety').textContent = p.hunger + '%';
  bench.update(p);
  const used = p.slots.filter(Boolean).length;
  $('pack').textContent = 'Pack '+used+'/'+p.capacity+' · '+p.items.berries+' berries';
  $('death').classList.toggle('hidden',p.alive);
  if (!p.alive) {
    running = false;
    keys.clear();
    document.exitPointerLock?.();
  }
}

async function syncPlayer(now) {
  if (!playerReady || syncing || !inhabitant.alive || (!queuedAction && (now-lastSync<50 || !pendingSteps.length))) return;
  const epoch = worldEpoch;
  const action = queuedAction;
  queuedAction = null;
  syncing = true;
  lastSync = now;
  const steps = pendingSteps.splice(0,60);
  try {
    const response = await fetch('/play',{method:'POST',body:JSON.stringify({
      id:inhabitant.id,seq:inhabitant.seq+1,steps,action
    })});
    const result = await response.json();
    if (epoch !== worldEpoch) return;
    if (!response.ok) throw Error(result.error);
    if (result.tick >= snapshot.tick) status(result.player);
    else inhabitant.seq = result.player.seq;
    if (result.tick>=snapshot.tick) drawCrops(result.plots);
    if (result.pieces) bench.refreshWorld(result,surface);
    body = {...result.player.body};
    for (const step of pendingSteps) stepPlayer(body,step,surface,maxClimb);
    if (result.message) {
      showNotice(result.message,1600);
      const node = resources.get(action);
      if (node?.kind==='crop' && result.message.startsWith('+')) gatherUntil=performance.now()+240;
      if (node && node.kind!=='crop' && (result.message.startsWith('+') || result.message.startsWith('Foragers'))) {
        if (result.message.startsWith('+')) gatherUntil = performance.now()+240;
        setReady(node,node.kind==='berries'?result.tick+berry.wildRepeat:Infinity);
      }
    }
  } catch (error) {
    if (epoch === worldEpoch) {
      playerReady = false;
      running = false;
      document.exitPointerLock?.();
      showNotice(error.message+' · Open World settings to restart',30000);
    }
  } finally { syncing = false; }
}

function nearbyInteraction() {
  let target = null, aimedFruit=null;
  for (const [id,actor] of actors) {
    const distance = actor.position.distanceTo(player.position);
    if (distance <= 3.5 && (!target || distance<target.distance)) target = {kind:'npc',id,distance};
  }
  for (const drop of bench.drops) {
    const distance = Math.hypot(drop.x-body.x,drop.z-body.z,heightAt(drop.x,drop.z)-body.y);
    if (distance<=2.6 && (!target || distance<target.distance)) target={...drop,distance,drop:true};
  }
  for (let x=Math.floor(body.x)-3;x<=Math.floor(body.x)+3;x++) {
    for (let z=Math.floor(body.z)-3;z<=Math.floor(body.z)+3;z++) {
    const node = resources.get(x+','+z);
    if (!node || node.ready) continue;
    const distance = Math.hypot(node.x-body.x,node.z-body.z,node.y-body.y);
    if (distance<=2.6 && (node.kind==='berries' || node.fruit)) {
      const offAxis=Math.hypot(node.x-body.x-1.65*Math.sin(playerYaw),node.z-body.z-1.65*Math.cos(playerYaw));
      if (offAxis<.79 && (!aimedFruit || offAxis<aimedFruit.offAxis)) aimedFruit={...node,distance,offAxis};
    }
    const passive=n=>n.kind==='crop' && !n.fruit;
    if (distance<=2.6 && (!target || (passive(target) && !passive(node)) ||
        (passive(target)===passive(node) && distance<target.distance))) target={...node,distance};
    }
  }
  return aimedFruit??target;
}

function updateInteractionPrompt() {
  const prompt = $('interaction-prompt');
  const plan = playerReady && inhabitant.alive && bench.frame(surface,body,playerYaw,resources,snapshot.agents);
  marker.visible=false;
  planting=null;
  if (plan) {prompt.classList.remove('hidden');prompt.textContent=plan;return;}
  const target = playerReady && inhabitant.alive && nearbyInteraction();
  if (playerReady && inhabitant.alive && inhabitant.slots[inhabitant.selected]?.kind==='berrySeed') {
    const x=Math.floor(body.x+1.65*Math.sin(playerYaw)), z=Math.floor(body.z+1.65*Math.cos(playerYaw));
    const g=surface.sample(x+.5,z+.5,true);
    planting={type:'sow',x,z};
    const site=plantingSite(surface,resources,body,planting);
    if (g) {
      marker.visible=true;
      marker.position.set(x+.5,g.height+.075,z+.5);
      marker.quaternion.setFromUnitVectors(up,new THREE.Vector3(-g.dx,1,-g.dz).normalize());
      marker.material.color.set(site.error?'#ff6554':site.yield?'#b3ff86':'#ffc65c');
    }
    prompt.classList.remove('hidden');
    prompt.textContent=(site.error||'R · Plant · '+site.label)+((target?.fruit || target?.kind==='berries')?' · E harvest':'');
    return;
  }
  prompt.classList.toggle('hidden',!target);
  if (!target) return;
  if (target.kind==='crop') prompt.textContent=target.fruit?'E · Harvest '+target.fruit+' berries and seed':
    'Berry bush · '+({seed:'Seed sown',sprout:'Sprouting',growing:'Growing',flowering:'Flowering',mature:'Regrowing',wilting:'Wilting',dead:'Withered'}[target.stage]);
  else if (target.drop) prompt.textContent='E · Recover '+target.qty+' '+target.kind;
  else if (target.kind==='npc') prompt.textContent='E · Inspect forager';
  else if (target.kind==='wood') prompt.textContent='E · Chop tree · Axe';
  else if (target.kind==='rock') prompt.textContent='E · Mine rock · Pickaxe';
  else prompt.textContent='E · Gather '+target.kind;
}

function interactNearby() {
  const target = nearbyInteraction();
  if (!target) return showNotice('Move closer to gather or inspect');
  if (target.kind==='npc') inspectAgent(target.id);
  else queuedAction = target.drop ? {type:'pickup',id:target.id} : target.id;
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
  $('stats').textContent = `Tick ${snapshot.tick} · ${snapshot.population} foragers`;
}

function updateExplorationReadout(now) {
  if (!playerReady || now - lastReadout < 100) return;
  lastReadout = now;
  if ($('show-debug').checked) {
    const ground = surface.sample(body.x, body.z);
    const soil=conditions(surface,planting?.x??Math.floor(body.x),planting?.z??Math.floor(body.z));
    $('debug-info').textContent = `X ${body.x.toFixed(1)}  Z ${body.z.toFixed(1)}  Alt ${body.y.toFixed(1)}
${TERRAIN[ground.terrain]} · ${slopeDegrees(ground).toFixed(1)}°  |  Seed ${snapshot.seed}
${fps} FPS  |  ${snapshot.chunkCount} chunks` + (soil ? "\nMoisture "+soil.moisture+" · fertility "+soil.fertility+" · yield "+soil.yield : "");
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
  updatePlayer(dt); syncPlayer(now); prefetch(now); updateInterpolation(now); updateCamera(); updateInteractionPrompt(); updateExplorationReadout(now);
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

    if (epoch === worldEpoch && next.tick >= snapshot.tick) onSnapshot(next);
  }
  catch (error) { if (epoch === worldEpoch) { running = false; $('pause').textContent = 'Resume'; showNotice(`Simulation connection lost: ${error.message}`); } }
  finally { busy = false; }
}
async function inspectAgent(id) {
  selectedId = id;
  const epoch = worldEpoch;
  try {
    const response = await fetch('/select?id='+id,{method:'POST'});
    const result = await response.json();
    if (epoch !== worldEpoch || selectedId !== id) return;
    selectedDetails = result.agents?.find(agent=>agent.id===id);
    if (!selectedDetails || !actors.has(id)) throw Error('Forager unavailable');
    $('inspector').classList.remove('hidden');
    drawSelectedDetails();
  } catch {
    if (epoch !== worldEpoch || selectedId !== id) return;
    $('close-inspector').click();
    showNotice('This forager is no longer available');
    return;
  }
  for (const [agentId, root] of actors) root.traverse((obj) => { if (obj.isMesh && obj.material.emissive) obj.material.emissive.set(agentId === id ? '#4e4624' : '#000000'); });
}
async function beginWorld() {
  $('start-error').textContent = ''; $('loading').classList.remove('hidden');
  for (const id of ['budget','distance','radius','hotbar','stackLimit']) {
    if (!$(id).value || !$(id).checkValidity()) {
      $('loading').classList.add('hidden');
      $('geography').open=true;
      $(id).reportValidity();
      return;
    }
  }
  if (!$('capacity').value || !$('capacity').checkValidity()) { $('loading').classList.add('hidden'); $('capacity').reportValidity(); return; }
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
    landscape: 'random', expandable: '1', abundance:$('abundance').value, chunk_budget: $('budget').value, radius:$('radius').value, hotbar:$('hotbar').value, stackLimit:$('stackLimit').value, demographics: lifecycle ? '1' : '0', initial_age: '0', lifespan: '600', maturity: '30', reproduction: lifecycle ? '1' : '0', birth_interval: '30', birth_cost: '20', offspring_food: '10', mutation_per_mille: '0',
    ...geographyParams(settings), policy, capacity:$('capacity').value, verticalScale:settings.verticalScale, climbAngle:settings.climbAngle,
    memory_capacity: '512', planning_depth: '32', planning_expansions: '1024', cognitive_metrics: '0',
  });
  try {
    const response = await fetch(`/restart?${params}`, { method: 'POST' });
    const next = await response.json(); if (!response.ok) throw new Error(next.error || 'Could not create this world.');
    rate = Number($('start-rate').value); $('rate').value = String(rate);
    if (epoch !== worldEpoch) return;
    camera.far=Number($('distance').value);
    camera.updateProjectionMatrix();
    scene.fog.density=1.7/camera.far;
    verticalScale = settings.verticalScale;
    maxClimb = Math.tan(settings.climbAngle * Math.PI / 180);
    selectedDetails = null;
    selectedId = null;
    $('inspector').classList.add('hidden');
    onSnapshot(next, true);
    const start = demo ? MOUNTAIN_SPAWN : next.player.body;
    pendingSteps = [];
    queuedAction = null;
    body = {...next.player.body};
    status(next.player);
    player.position.set(body.x, body.y, body.z);
    playerYaw = start.yaw ?? 0;
    playerPitch = -0.08;
    physicsTime = 0;
    jumpQueued = false;
    keys.clear();
    playerReady = true; running = true; cameraType('third'); lastTickAt = performance.now();
    $('start-screen').classList.add('hidden'); $('loading').classList.add('hidden'); $('hud').classList.remove('hidden');
    $('pause').textContent = 'Pause';
    $('show-map').checked = demo; $('minimap').classList.toggle('hidden',!demo);
    showNotice(demo ? 'Head forward up the mountain. Bright areas on the map mark high ground.' : `Terrain v${next.terrainVersion} · ${next.population} foragers`, demo ? 7500 : 3200);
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
document.addEventListener('pointerlockchange', () => showNotice(document.pointerLockElement === canvas ? 'Mouse look enabled · Esc releases the pointer' : 'Click the world to look around'));
document.addEventListener('mousemove', (event) => {
  if (document.pointerLockElement !== canvas) return;
  playerYaw -= event.movementX * 0.0021; playerPitch = THREE.MathUtils.clamp(playerPitch - event.movementY * 0.0018, -1.1, 0.85);
});
document.addEventListener('keydown', (event) => {
  if (!playerReady || !inhabitant.alive) return;
  if (bench.key(event)) {if (event.code==='Tab'||event.code==='KeyB') keys.clear(); return;}
  keys.add(event.code);
  if (event.code==='KeyR' && !event.repeat && planting) queuedAction=planting;
  if (event.code === 'KeyX' && !event.repeat) queuedAction = {type:'drop',from:inhabitant.selected,qty:1};
  if (event.code === 'KeyF' && !event.repeat) queuedAction = 'eat';
  if (event.code === 'Space' || event.code === 'KeyJ') {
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
$('restart').onclick = () => {playerReady=false; beginWorld();};
$('developer').onclick = () => $('panel').classList.toggle('hidden');
resize(); render();
