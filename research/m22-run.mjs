import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const executable = process.argv[2] ?? (process.platform === 'win32'
  ? './target/release/genesis.exe' : './target/release/genesis');
const seeds = [301, 302, 303];
const ticks = 300;
const setup = 'landscape=random demographics=1 reproduction=1 mutation_per_mille=0 population=100 initial_food=10 initial_age=0 lifespan=200 maturity=20 birth_interval=20 birth_cost=20 offspring_food=10 vision=3 metabolism=1 harvest=3 regeneration=1 chunk_budget=9';
const columns = ['engine_version', 'seed', 'mode', 'configuration', 'status', 'seconds',
  'peak_population', 'final_population', 'births', 'starvation_deaths', 'old_age_deaths',
  'max_generation', 'initial_food', 'initial_capacity', 'generated_food', 'generated_capacity',
  'final_environmental_food', 'final_carried_food', 'regenerated', 'harvested', 'metabolism_consumed',
  'birth_cost', 'death_food_discarded', 'chunks', 'generated_area', 'tile_payload_bytes',
  'crossings', 'first_new_chunk_tick', 'first_crossing_tick', 'error'];

const quote = (value) => '"' + String(value).replaceAll('"', '""').replaceAll(/\r?\n/g, ' ') + '"';
console.log(columns.join(','));
let failures = 0;
const batchStart = performance.now();
for (const seed of seeds) {
  let matchedInitial;
  for (const expandable of [0, 1]) {
    const config = `seed=${seed} ticks=${ticks} expandable=${expandable} ${setup}`;
    const prefix = ['0.1.0-m2.2', seed, expandable ? 'expandable' : 'fixed', quote(config)];
    const start = performance.now();
    try {
      const run = spawnSync(executable, ['--research', config], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
      if (run.status !== 0) throw new Error(run.error?.message ?? run.stderr);
      const [header, ...body] = run.stdout.trimEnd().split(/\r?\n/);
      const names = header.split(',');
      if (body.length !== ticks) throw new Error('incomplete run');
      const rows = body.map((line) => {
        const cells = line.split(',');
        if (cells.length !== names.length) throw new Error('wrong column count');
        return Object.fromEntries(names.map((name, index) => [name, cells[index]]));
      });
      const first = rows[0];
      const initial = expandable ? Number(first.initial_generated_food) :
        Number(first.total_environmental_food) + Number(first.food_harvested) - Number(first.food_regenerated);
      const initialCapacity = expandable ? Number(first.initial_generated_capacity) : initial;
      if (expandable && (initial !== matchedInitial || initialCapacity !== matchedInitial)) {
        throw new Error('origin resources differ across compared modes');
      }
      matchedInitial = initial;
      let population = 100, carried = 1000, environmental = initial, chunks = 1;
      for (const [i, row] of rows.entries()) {
        const n = (key) => Number(row[key] ?? 0);
        chunks += n('new_chunks');
        if (n('tick') !== i + 1 || n('schema_version') !== (expandable ? 4 : 3)
          || n('new_generated_capacity') !== n('new_generated_food')
          || (expandable && (chunks !== n('generated_chunks') || chunks > 9 ||
                             chunks * 4096 !== n('generated_area')))
          || population + n('births') - n('deaths') !== n('living_population')
          || n('deaths') !== n('starvation_deaths') + n('old_age_deaths')
          || carried + n('food_harvested') - n('food_consumed') - n('reproduction_cost')
              - n('discarded_death_food') !== n('total_agent_food')
          || environmental + n('new_generated_food') + n('food_regenerated')
              - n('food_harvested') !== n('total_environmental_food')) {
          throw new Error('population, chunk or resource accounting mismatch at tick ' + (i + 1));
        }
        population = n('living_population');
        carried = n('total_agent_food');
        environmental = n('total_environmental_food');
      }
      const final = rows.at(-1);
      const sum = (key) => rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
      const area = chunks * 4096;
      console.log([...prefix, population === 0 ? 'extinct' : 'completed',
        ((performance.now() - start) / 1000).toFixed(4),
        Math.max(100, ...rows.map((row) => Number(row.living_population))), population,
        final.cumulative_births, sum('starvation_deaths'), sum('old_age_deaths'), final.max_generation,
        initial, initialCapacity, sum('new_generated_food'), sum('new_generated_capacity'),
        environmental, carried, sum('food_regenerated'), sum('food_harvested'), sum('food_consumed'),
        sum('reproduction_cost'), sum('discarded_death_food'), chunks, area, area * 8,
        sum('cross_boundary_movements'), rows.find((row) => Number(row.new_chunks) > 0)?.tick ?? '',
        rows.find((row) => Number(row.cross_boundary_movements) > 0)?.tick ?? '', ''].join(','));
    } catch (error) {
      failures++;
      console.log([...prefix, 'failed', ((performance.now() - start) / 1000).toFixed(4),
        ...Array(columns.length - prefix.length - 3).fill(''), quote(error.message)].join(','));
    }
  }
}
console.error(`M2.2 exploratory batch took ${((performance.now() - batchStart) / 1000).toFixed(3)} s; ${failures} failures.`);
if (failures) process.exitCode = 1;
