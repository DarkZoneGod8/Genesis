import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const host = '127.0.0.1';
const port = 8765;
const origin = `http://${host}:${port}`;
const executable = process.platform === 'win32' ? 'viewer_bridge.exe' : 'viewer_bridge';
const engine = spawn(fileURLToPath(new URL(`../target/release/${executable}`, import.meta.url)),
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

function command(value) {
  if (failed) return Promise.reject(new Error('Build the viewer bridge and restart the server'));
  return new Promise((resolve, reject) => {
    pending.push({ resolve, reject });
    engine.stdin.write(value + '\n');
  });
}

const assets = new Map([
  ['/', ['index.html', 'text/html']],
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
    if (req.method === 'POST' && req.headers.origin === origin) {
      if (url.pathname === '/tick') return send(200, await command('tick'), 'application/json');
      if (url.pathname === '/restart') {
        const seed = url.searchParams.get('seed') ?? '';
        if (!/^\d{1,20}$/.test(seed) || BigInt(seed) > 18446744073709551615n) {
          return send(400, 'Enter an unsigned 64-bit seed');
        }
        return send(200, await command('seed ' + seed), 'application/json');
      }
    }
    send(404, 'Not found');
  } catch (error) {
    send(503, error.message);
  }
});
server.on('error', (error) => { console.error(error.message); engine.kill(); process.exitCode = 1; });
server.listen(port, host, () => console.log(`Genesis viewer: ${origin}`));
