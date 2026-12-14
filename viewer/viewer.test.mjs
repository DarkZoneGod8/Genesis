import assert from 'node:assert/strict';
import { test } from 'node:test';

test('camera, chunk borders and signed agent inspection never request a tick', async () => {
  const nodes = new Map();
  const context = new Proxy({}, { get: (target, key) => target[key] ?? (() => {}) });
  const makeNode = () => ({
    listeners: {}, children: [], textContent: '', clientWidth: 640, clientHeight: 640,
    width: 0, height: 0, checked: true, value: '5',
    getContext: () => context,
    setAttribute() {},
    setPointerCapture() {},
    addEventListener(name, callback) { this.listeners[name] = callback; },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
  });
  globalThis.document = {
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, makeNode());
      return nodes.get(id);
    },
    createElement: makeNode,
  };
  globalThis.window = { devicePixelRatio: 1 };
  nodes.set('overlay', makeNode());
  nodes.get('overlay').value = 'terrain';
  globalThis.ResizeObserver = class { observe() {} };
  const requests = [];
  globalThis.fetch = async (path, options) => {
    requests.push([path, options.method]);
    return { ok: true, json: async () => ({
      side: 64, tick: 8, chunkCount: 2, area: 8192, population: 1,
      chunks: [
        { x: 0, y: 0, food: Array(4096).fill(0), capacity: Array(4096).fill(10), elevation: Array(4096).fill(5000), moisture: Array(4096).fill(4000), terrain: Array(4096).fill(2) },
        { x: -1, y: 0, food: Array(4096).fill(3), capacity: Array(4096).fill(10), elevation: Array(4096).fill(3000), moisture: Array(4096).fill(7000), terrain: Array(4096).fill(3) },
      ],
      agents: [{ id: 19, x: -1, y: 0, food: 3, vision: 2, metabolism: 1 }],
      environmental: 12288, carried: 3, terrainCounts: [0, 0, 4096, 4096, 0, 0, 0], passableArea: 8192,
    }) };
  };
  await import('./viewer.js');
  await new Promise(setImmediate);
  const map = nodes.get('world');
  // Fit spans x=-64..63. An agent at x=-1,y=0 is near the seam.
  const atAgent = { offsetX: 317.5, offsetY: 162.5, button: 0, pointerId: 1 };
  map.onpointerdown(atAgent);
  map.onpointerup(atAgent);
  await new Promise(setImmediate);
  const inspector = nodes.get('agent').children[0];
  assert.equal(inspector.children[1].textContent, 19);
  assert.equal(inspector.children[3].textContent, '(-1, 0)');

  const atTile = { ...atAgent, offsetX: 312.5 };
  map.onpointerdown(atTile);
  map.onpointerup(atTile);
  await new Promise(setImmediate);
  const tileInspector = nodes.get('agent').children[0];
  assert.equal(tileInspector.children[1].textContent, '(-2, 0)');
  assert.equal(tileInspector.children[3].textContent, 'Forest');

  map.onpointerdown(atAgent);
  map.onpointermove({ ...atAgent, offsetX: 100 });
  map.onpointerup({ ...atAgent, offsetX: 100 });
  map.listeners.wheel({ ...atAgent, deltaY: -100, preventDefault() {} });
  nodes.get('chunk-lines').onchange();
  nodes.get('fit').onclick();
  assert.deepEqual(requests, [['/snapshot', 'GET'], ['/select?id=19', 'POST'], ['/select?id=none', 'POST']]);
});
