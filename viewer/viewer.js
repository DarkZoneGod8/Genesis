const byId = (id) => document.getElementById(id);
const map = byId('world');
const ctx = map.getContext('2d');
const camera = { x: 0, y: 0, zoom: 1, cx: 32, cy: 32, span: 64 };
let state, selected, drag;
let history = [], playing = false, pending = false, timer;
const series = [
  ['population', 'Population', '#ffda81'],
  ['environmental', 'Environmental food', '#95d653'],
  ['carried', 'Carried food', '#71d7d2'],
].map(([key, label, color]) => {
  const node = document.createElement('div');
  node.className = 'graph';
  const title = document.createElement('div');
  title.textContent = label;
  const scale = document.createElement('span');
  title.append(scale);
  const canvas = document.createElement('canvas');
  canvas.width = 280;
  canvas.height = 42;
  canvas.setAttribute('aria-label', label + ' history');
  node.append(title, canvas);
  byId('graphs').append(node);
  return { key, color, scale, canvas, ctx: canvas.getContext('2d') };
});

function layout() {
  const width = map.clientWidth, height = map.clientHeight;
  const tile = Math.min(width, height) / camera.span * camera.zoom;
  return { width, height, tile, x: width / 2 - camera.cx * tile + camera.x,
    y: height / 2 - camera.cy * tile + camera.y };
}

function fitMap() {
  if (!state) return;
  const side = state.side;
  const xs = state.chunks.map((chunk) => chunk.x);
  const ys = state.chunks.map((chunk) => chunk.y);
  const left = Math.min(...xs) * side, right = (Math.max(...xs) + 1) * side;
  const top = Math.min(...ys) * side, bottom = (Math.max(...ys) + 1) * side;
  Object.assign(camera, { x: 0, y: 0, zoom: 1, cx: (left + right) / 2,
    cy: (top + bottom) / 2, span: Math.max(right - left, bottom - top) });
  drawMap();
}

function drawMap() {
  if (!state) return;
  const { width, height, tile, x, y } = layout();
  const ratio = window.devicePixelRatio || 1;
  map.width = Math.round(width * ratio);
  map.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = '#101819';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#273335';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let offset = -height; offset < width; offset += 14) {
    ctx.moveTo(offset, 0);
    ctx.lineTo(offset + height, height);
  }
  ctx.stroke();
  const side = state.side;
  const generated = new Set(state.chunks.map((chunk) => chunk.x + ':' + chunk.y));
  for (const chunk of state.chunks) {
    const left = x + chunk.x * side * tile, top = y + chunk.y * side * tile;
    if (left >= width || top >= height || left + side * tile <= 0 || top + side * tile <= 0) continue;
    ctx.fillStyle = '#182324';
    ctx.fillRect(left, top, side * tile, side * tile);
    const startX = Math.max(0, Math.floor(-left / tile));
    const endX = Math.min(side, Math.ceil((width - left) / tile));
    const startY = Math.max(0, Math.floor(-top / tile));
    const endY = Math.min(side, Math.ceil((height - top) / tile));
    for (let row = startY; row < endY; row++) {
      for (let col = startX; col < endX; col++) {
        const food = chunk.tiles[row * side + col] / 20;
        ctx.fillStyle = `rgb(${24 + 127 * food},${35 + 180 * food},${36 + 46 * food})`;
        const size = tile > 3 ? tile - 0.45 : tile;
        ctx.fillRect(left + col * tile, top + row * tile, size, size);
      }
    }
    if (byId('chunk-lines').checked) {
      ctx.strokeStyle = '#9cc8ba';
      ctx.strokeRect(left, top, side * tile, side * tile);
    }
  }
  const agent = state.agents.find((item) => item.id === selected);
  if (agent) {
    ctx.fillStyle = '#86eafa55';
    ctx.strokeStyle = '#87ecff';
    for (let dy = -agent.vision; dy <= agent.vision; dy++) {
      for (let dx = -agent.vision + Math.abs(dy); dx <= agent.vision - Math.abs(dy); dx++) {
        const tx = agent.x + dx, ty = agent.y + dy;
        if (!generated.has(Math.floor(tx / side) + ':' + Math.floor(ty / side))) continue;
        ctx.fillRect(x + tx * tile, y + ty * tile, tile, tile);
        ctx.strokeRect(x + tx * tile, y + ty * tile, tile, tile);
      }
    }
    if (agent.outcome && agent.outcome !== 'Stayed') {
      ctx.strokeStyle = agent.outcome === 'Moved' ? '#ffffff' : '#ff8b79';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + (agent.fromX + 0.5) * tile, y + (agent.fromY + 0.5) * tile);
      ctx.lineTo(x + (agent.intentX + 0.5) * tile, y + (agent.intentY + 0.5) * tile);
      ctx.stroke();
    }
  }
  for (const item of state.agents) {
    ctx.beginPath();
    ctx.arc(x + (item.x + 0.5) * tile, y + (item.y + 0.5) * tile, Math.max(1.5, tile * 0.33), 0, Math.PI * 2);
    ctx.fillStyle = item.id === selected ? '#d3faff' : '#ffda81';
    ctx.fill();
    ctx.strokeStyle = '#101819';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function fields(node, pairs) {
  const rows = pairs.flatMap(([label, value]) => {
    const term = document.createElement('dt'), data = document.createElement('dd');
    term.textContent = label;
    data.textContent = value;
    return [term, data];
  });
  node.replaceChildren(...rows);
}

function inspect() {
  const item = state.agents.find((agent) => agent.id === selected);
  const panel = byId('agent');
  if (!item) {
    panel.textContent = selected === undefined ? 'Click an agent on the map.' : 'The selected agent is no longer alive.';
  } else {
    const list = document.createElement('dl');
    fields(list, [['ID', item.id], ['Position', `(${item.x}, ${item.y})`], ['Inventory', item.food],
      ['Metabolism', item.metabolism], ['Vision radius', item.vision],
      ['Latest intention', item.outcome ? `(${item.intentX}, ${item.intentY})` : 'No tick yet'],
      ['Outcome', item.outcome ?? '—'], ['Harvest limit', state.harvest], ...(item.age == null ? [] : [['Age', item.age], ['Lifespan', item.lifespan], ['Maturity', item.maturity], ['Generation', item.generation], ['Parent ID', item.parent ?? 'Founder']])]);
    panel.replaceChildren(list);
  }
  drawMap();
}

const percent = (value) => value == null ? "—" : (100 * value).toFixed(2) + "%";
function render() {
  fields(byId('metrics'), [['Tick', state.tick], ['Run', state.finished ? 'Finished' : 'Active'], ['Seed', state.seed], ['Landscape', state.landscape], ['Population', state.population], ['Survival', percent(state.survival)], ['Density', percent(state.density)], ['Gini', state.gini?.toFixed(4) ?? '—'], ['Median inventory', state.median ?? '—'], ['Movement frequency', percent(state.frequency)],
    ['Births / total', state.births + ' / ' + state.totalBirths], ['Starvation / old age', state.starvation + ' / ' + state.oldAge], ['Max generation', state.generation], ['Mean age', state.meanAge?.toFixed(1) ?? '-'], ['Mean vision', state.meanVision?.toFixed(2) ?? '-'], ['Mean metabolism', state.meanMetabolism?.toFixed(2) ?? '-'], ['Chunks / tiles', state.chunkCount + ' / ' + state.area], ['New chunks', state.newChunks], ['New food / capacity', state.generatedFood + ' / ' + state.generatedCapacity], ['Boundary crossings', state.crossings], ['Environmental food', state.environmental], ['Carried food', state.carried],
    ['Deaths this tick', state.deaths], ['Total deaths', state.cumulative], ['Successful moves', state.moved]]);
  inspect();
  for (const { key, color, scale, canvas, ctx: chart } of series) {
    const values = history.map((item) => item[key]);
    const max = Math.max(1, ...values);
    scale.textContent = '0–' + max.toLocaleString();
    chart.clearRect(0, 0, canvas.width, canvas.height);
    chart.beginPath();
    values.forEach((value, i) => {
      const x = 2 + i * (canvas.width - 4) / Math.max(1, values.length - 1);
      const y = canvas.height - 2 - value * (canvas.height - 4) / max;
      if (i) chart.lineTo(x, y);
      else { chart.moveTo(x, y); chart.lineTo(x + 1, y); }
    });
    chart.strokeStyle = color;
    chart.lineWidth = 2;
    chart.stroke();
  }
}

function schedule() {
  clearTimeout(timer);
  if (playing && !pending) timer = setTimeout(() => request('/tick'), 1000 / Number(byId('speed').value));
}

function controls() {
  byId('play').textContent = playing ? 'Pause' : 'Play';
  byId('play').disabled = !state || state.finished;
  byId('step').disabled = !state || state.finished || playing || pending;
  byId('reset').disabled = pending;
}

async function request(path, method = 'POST') {
  if (pending) return;
  pending = true;
  controls();
  try {
    const response = await fetch(path, { method });
    if (!response.ok) {
      const message = response.headers.get("content-type")?.includes("application/json") ? (await response.json()).error : await response.text();
      throw new Error(message);
    }
    const next = await response.json();
    if (next.error) throw new Error(next.error);
    if (path.startsWith('/restart')) {
      history = [];
      selected = undefined;
    }
    const refit = !state || path.startsWith('/restart');
    state = next;
    if (refit) fitMap();
    if (state.finished) playing = false;
    history.push({ population: state.population, environmental: state.environmental, carried: state.carried });
    if (history.length > 240) history.shift();
    byId('error').textContent = '';
    render();
  } catch (error) {
    playing = false;
    byId('error').textContent = error.message;
  } finally {
    pending = false;
    controls();
    schedule();
  }
}
byId('play').onclick = () => { playing = !playing; controls(); schedule(); };
byId('step').onclick = () => request('/tick');
byId('speed').onchange = schedule;
byId('restart').onsubmit = (event) => {
  event.preventDefault();
  if (pending) return;
  playing = false;
  schedule();
  request('/restart?' + new URLSearchParams(new FormData(event.currentTarget)).toString());
};
byId('fit').onclick = fitMap;
byId('chunk-lines').onchange = drawMap;
new ResizeObserver(drawMap).observe(map);
map.addEventListener('wheel', (event) => {
  event.preventDefault();
  const before = layout();
  camera.zoom = Math.min(12, Math.max(0.5, camera.zoom * Math.exp(-event.deltaY * 0.001)));
  const after = layout(), ratio = after.tile / before.tile;
  camera.x += event.offsetX - (after.x + (event.offsetX - before.x) * ratio);
  camera.y += event.offsetY - (after.y + (event.offsetY - before.y) * ratio);
  drawMap();
}, { passive: false });
map.onpointerdown = (event) => {
  if (event.button !== 0) return;
  drag = { x: event.offsetX, y: event.offsetY, cameraX: camera.x, cameraY: camera.y };
  map.setPointerCapture(event.pointerId);
};
map.onpointermove = (event) => {
  if (!drag) return;
  camera.x = drag.cameraX + event.offsetX - drag.x;
  camera.y = drag.cameraY + event.offsetY - drag.y;
  drawMap();
};
map.onpointercancel = () => { drag = undefined; };
map.onpointerup = (event) => {
  if (!drag || !state) { drag = undefined; return; }
  const click = Math.hypot(event.offsetX - drag.x, event.offsetY - drag.y) < 4;
  drag = undefined;
  if (!click) return;
  const { x, y, tile } = layout();
  const tx = Math.floor((event.offsetX - x) / tile), ty = Math.floor((event.offsetY - y) / tile);
  selected = state.agents.find((agent) => agent.x === tx && agent.y === ty)?.id;
  inspect();
};
request('/snapshot', 'GET');
