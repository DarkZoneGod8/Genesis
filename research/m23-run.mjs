import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

const executable = resolve(process.argv[2] ?? 'target/m23/release/genesis.exe');
const settings = [
  { geography: 'low_sea', sea_level: 3500, continental_scale: 512, terrain_roughness: 700, moisture_scale: 256 },
  { geography: 'baseline', sea_level: 4500, continental_scale: 512, terrain_roughness: 700, moisture_scale: 256 },
  { geography: 'high_sea', sea_level: 5500, continental_scale: 512, terrain_roughness: 700, moisture_scale: 256 },
];
const seeds = [42, 43, 44];
const records = [];
let engineHeader;
for (const setting of settings) for (const seed of seeds) {
  const { geography, ...terrainSettings } = setting;
  const config = {
    seed, ticks: 500, population: 100, initial_food: 10, vision: 3, metabolism: 1,
    harvest: 3, regeneration: 1, landscape: 'random', terrain: 1, expandable: 1,
    chunk_budget: 9, demographics: 1, reproduction: 1, mutation_per_mille: 0,
    maturity: 20, lifespan: 500, ...terrainSettings,
  };
  const options = Object.entries(config).map(([k, v]) => `${k}=${v}`).join(' ');
  const start = performance.now();
  try {
    const output = execFileSync(executable, ['--research', options], { encoding: 'utf8' }).trim().split(/\r?\n/);
    const header = output[0].split(',');
    engineHeader ??= header;
    const rows = output.slice(1).map((line) => line.split(','));
    const row = rows.at(-1);
    const total = (key) => rows.reduce((sum, values) => sum + Number(values[header.indexOf(key)] || 0), 0);
    const cumulative = {
      new_food_total: total('new_generated_food'), new_capacity_total: total('new_generated_capacity'),
      regenerated_total: total('food_regenerated'), harvested_total: total('food_harvested'),
      consumed_total: total('food_consumed'), births_total: total('births'), deaths_total: total('deaths'),
      movements_total: total('successful_movements'), crossings_total: total('cross_boundary_movements'),
    };
    records.push({ seed, geography, ...setting, status: 'completed', elapsed_ms: (performance.now() - start).toFixed(3), row, cumulative });
  } catch (error) {
    records.push({ seed, geography, ...setting, status: 'failed', elapsed_ms: (performance.now() - start).toFixed(3), error: String(error.stderr ?? error) });
  }
}
const aggregateKeys = ['new_food_total', 'new_capacity_total', 'regenerated_total', 'harvested_total', 'consumed_total', 'births_total', 'deaths_total', 'movements_total', 'crossings_total'];
const prefix = ['seed', 'geography', 'sea_level', 'continental_scale', 'terrain_roughness', 'moisture_scale', 'execution_ms', 'status', ...aggregateKeys];
const lines = [prefix.concat(engineHeader ?? []).join(',')];
for (const run of records) {
  const extra = [run.seed, run.geography, run.sea_level, run.continental_scale, run.terrain_roughness, run.moisture_scale, run.elapsed_ms, run.status, ...aggregateKeys.map((key) => run.cumulative?.[key] ?? '')];
  lines.push(extra.concat(run.row ?? Array((engineHeader ?? []).length).fill('')).join(','));
}
writeFileSync(new URL('./m23-exploratory.csv', import.meta.url), lines.join('\n') + '\n');
for (const run of records) {
  const named = run.row && Object.fromEntries(engineHeader.map((key, i) => [key, run.row[i]]));
  console.log(JSON.stringify({ seed: run.seed, geography: run.geography, sea_level: run.sea_level, status: run.status,
    ms: run.elapsed_ms, tick: named?.tick, population: named?.living_population, food: named?.total_environmental_food,
    cumulative_births: named?.cumulative_births, cumulative_deaths: named?.cumulative_deaths,
    total_food_generated_after_start: run.cumulative?.new_food_total, total_regenerated: run.cumulative?.regenerated_total,
    total_consumed: run.cumulative?.consumed_total, total_movements: run.cumulative?.movements_total,
    boundary_crossings: run.cumulative?.crossings_total, chunks: named?.generated_chunks, passable_area: named?.passable_area,
    terrain_counts: named && named.passable_area ? Object.fromEntries(['deep_water','shallow_water','grassland','forest','desert','hills','mountains'].map(k=>[k,named[k]])) : undefined,
    error: run.error }));
}
