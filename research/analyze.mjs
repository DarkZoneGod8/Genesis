import { readFileSync } from 'node:fs';

const path = process.argv[2];
if (!path) throw new Error('Usage: node research/analyze.mjs <matched CSV>');

function fields(line) {
  return line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((value) => value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value);
}
const [header, ...lines] = readFileSync(path, 'utf8').trimEnd().split(/\r?\n/);
const keys = fields(header);
const rows = lines.map((line) => {
  const columns = fields(line);
  if (columns.length !== keys.length) throw new Error('Invalid CSV column count');
  return Object.fromEntries(keys.map((key, index) => [key, columns[index]]));
});
const pairs = new Map();
for (const row of rows) {
  const pair = pairs.get(row.seed) ?? [];
  pair.push(row);
  pairs.set(row.seed, pair);
}
const complete = [];
const failed = [];
for (const [seed, pair] of pairs) {
  const dispersed = pair.find((r) => r.landscape === 'dispersed');
  const clustered = pair.find((r) => r.landscape === 'clustered');
  if (pair.length !== 2 || !dispersed || !clustered ||
      pair.some((r) => !['completed', 'extinct'].includes(r.status))) {
    failed.push(seed);
    continue;
  }
  const matched = ['engine_version', 'requested_ticks', 'population', 'initial_food', 'vision',
    'metabolism', 'harvest', 'regeneration', 'initial_environmental_food', 'initial_capacity',
    'producing_tiles', 'nominal_regeneration'];
  if (matched.some((key) => dispersed[key] !== clustered[key]) ||
      Number(dispersed.neighbor_capacity_gap) <= Number(clustered.neighbor_capacity_gap)) {
    throw new Error('Landscape or budget verification failed for seed ' + seed);
  }
  for (const r of pair) {
    const n = (key) => BigInt(r[key]);
    if (r.completed_ticks !== r.requested_ticks ||
      n('initial_environmental_food') + n('regenerated') - n('harvested') !== n('environmental_food') ||
      n('population') * n('initial_food') + n('harvested') - n('consumed') !== n('carried_food') ||
      n('population') - n('deaths') !== n('living_population')) {
      throw new Error('Accounting failed for seed ' + seed);
    }
  }
  complete.push([dispersed, clustered]);
}
const mean = (xs) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
const describe = (xs) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return { mean: mean(xs), min: sorted[0],
    median: (sorted[Math.floor((xs.length - 1) / 2)] + sorted[Math.floor(xs.length / 2)]) / 2,
    max: sorted.at(-1) };
};
function interval(xs) {
  let state = 0x4d140001;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 2 ** 32;
  };
  const boot = Array.from({ length: 10000 }, () => {
    let sum = 0;
    for (let i = 0; i < xs.length; i++) sum += xs[Math.floor(random() * xs.length)];
    return sum / xs.length;
  }).sort((a, b) => a - b);
  return [boot[249], boot[9749]];
}
const metrics = {};
for (const key of ['neighbor_capacity_gap', 'survival_fraction', 'gini', 'carried_food',
  'mean_agent_food', 'movement_frequency']) {
  const eligible = complete.filter((pair) => pair.every((row) => row[key] !== ''));
  if (!eligible.length) { metrics[key] = { n: 0 }; continue; }
  const [a, b] = [0, 1].map((i) => eligible.map((pair) => Number(pair[i][key])));
  const deltas = a.map((value, i) => b[i] - value);
  metrics[key] = {
    n: eligible.length, dispersed: describe(a), clustered: describe(b),
    difference: describe(deltas), interval95: interval(deltas),
  };
}
console.log(JSON.stringify({
  rows: rows.length, pairs: complete.length, failed, extinct: rows.filter((r) => r.status === 'extinct').length,
  sumRunSeconds: rows.reduce((sum, r) => sum + Number(r.elapsed_seconds), 0), metrics,
}, null, 2));
