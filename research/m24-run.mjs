import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';

// Conditions, seeds, and outcome columns are fixed before inspecting policy results.
const seeds = [17, 43, 71, 113];
const policies = ['greedy', 'navigate', 'memory'];
const conditions = {
  flat: 'terrain=0 regeneration=1 harvest=3',
  barrier: 'terrain=1 terrain_version=2 sea_level=3500 continental_scale=256 terrain_roughness=700 moisture_scale=256 fertility_multiplier=1000 expandable=1 chunk_budget=9 regeneration=1 harvest=3',
  scarcity: 'terrain=0 regeneration=0 harvest=1',
};
const fixed = 'ticks=250 population=40 initial_food=10 vision=3 metabolism=1 demographics=0 reproduction=0 memory_capacity=512 planning_depth=32 planning_expansions=256 cognitive_metrics=1';
const executable = resolve(process.argv[2] ?? 'target/release/genesis.exe');
const outputPath = resolve(process.argv[3] ?? 'research/m24-pilot-final.csv');
const temp = mkdtempSync(join(tmpdir(), 'genesis-m24-'));
const columns = ['seed','environment','policy','status','elapsed_seconds','requested_ticks','completed_ticks','initial_population','final_population','final_survival_fraction','final_environmental_food','final_agent_food','food_regenerated','food_harvested','food_consumed','deaths','starvation_deaths','successful_movements','unique_observed','unique_visited','exploration_actions','planning_attempts','planning_successes','planning_failures','search_expansions','mean_expansions_per_agent_tick','memory_entries_final','memory_evictions','blocked_movements','generated_chunks','passable_area','terrain_version','error'];
const rows = [columns.join(',')];

function quote(value) { const s = String(value ?? ''); return /[",\n]/.test(s) ? `"${s.replaceAll('"','""')}"` : s; }
function row(values) { rows.push(columns.map((key) => quote(values[key] ?? '')).join(',')); }

try {
  for (const seed of seeds) for (const [environment, condition] of Object.entries(conditions)) for (const policy of policies) {
    const options = `${fixed} ${condition} policy=${policy} seed=${seed}`;
    const path = join(temp, `${seed}-${environment}-${policy}.csv`);
    const start = performance.now();
    const result = spawnSync(executable, ['--research', options, path], { encoding: 'utf8', windowsHide: true });
    const elapsed = (performance.now() - start) / 1000;
    if (result.error || result.status !== 0) {
      row({ seed, environment, policy, status: 'failed', elapsed_seconds: elapsed.toFixed(6), requested_ticks: 250, initial_population: 40, terrain_version: condition.includes('terrain=1') ? 2 : 1, error: result.error?.message ?? result.stderr.trim() });
      continue;
    }
    const lines = readFileSync(path, 'utf8').trim().split(/\r?\n/);
    const header = lines[0].split(',');
    const parsed = lines.slice(1).map((line) => Object.fromEntries(header.map((key, i) => [key, line.split(',')[i]])));
    const record = parsed.at(-1);
    assert.equal(Number(record.tick), 250);
    const population = Number(record.living_population);
    const sum = (key) => parsed.reduce((total, value) => total + Number(value[key] || 0), 0);
    const agentTicks = parsed.reduce((total, value) => total + Number(value.living_population || 0) + Number(value.deaths || 0), 0);
    const avgExpansions = sum('search_expansions') / Math.max(1, agentTicks);
    row({ seed, environment, policy, status: population === 0 ? 'extinct' : 'completed', elapsed_seconds: elapsed.toFixed(6), requested_ticks: 250, completed_ticks: record.tick, initial_population: 40, final_population: record.living_population, final_survival_fraction: (population/40).toFixed(6), final_environmental_food: record.total_environmental_food, final_agent_food: record.total_agent_food, food_regenerated: sum('food_regenerated'), food_harvested: sum('food_harvested'), food_consumed: sum('food_consumed'), deaths: record.cumulative_deaths, starvation_deaths: sum('starvation_deaths'), successful_movements: sum('successful_movements'), unique_observed: record.unique_observed_locations, unique_visited: record.unique_visited_locations, exploration_actions: sum('exploration_actions'), planning_attempts: sum('planning_attempts'), planning_successes: sum('planning_successes'), planning_failures: sum('planning_failures'), search_expansions: sum('search_expansions'), mean_expansions_per_agent_tick: avgExpansions.toFixed(6), memory_entries_final: record.memory_entries, memory_evictions: sum('memory_evictions'), blocked_movements: sum('blocked_movements'), generated_chunks: record.generated_chunks ?? 1, passable_area: record.passable_area ?? 4096, terrain_version: record.terrain_version, error: '' });
    console.log(`${seed} ${environment} ${policy}: ${population === 0 ? 'extinct' : 'completed'}, ${elapsed.toFixed(3)} s`);
  }
  writeFileSync(outputPath, rows.join('\n') + '\n');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
