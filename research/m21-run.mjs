import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const executable = process.argv[2] ?? (process.platform === 'win32'
  ? './target/release/genesis.exe' : './target/release/genesis');
const seeds = [201, 202, 203, 204];
const landscapes = ['dispersed', 'clustered'];
const treatments = [
  ['aging-only', 0, 0],
  ['inheritance', 1, 0],
  ['mutation', 1, 100],
];
const ticks = 500;
const setup = 'demographics=1 population=100 initial_food=10 initial_age=0 vision=3 metabolism=1 harvest=3 regeneration=1 lifespan=200 maturity=20 birth_interval=20 birth_cost=20 offspring_food=10 vision_min=1 vision_max=6 metabolism_min=1 metabolism_max=3 vision_mutation=1 metabolism_mutation=1';
const columns = ['engine_version', 'treatment', 'landscape', 'seed', 'configuration', 'status',
  'seconds', 'extinction_tick', 'peak_population', 'final_population', 'total_births',
  'starvation_deaths', 'old_age_deaths', 'max_generation', 'regenerated', 'harvested',
  'metabolism_consumed', 'birth_cost_consumed', 'birth_food_transferred', 'death_food_discarded',
  'final_carried_food', 'final_mean_vision', 'final_mean_metabolism',
  'vision_distribution', 'metabolism_distribution', 'error'];
console.log(columns.join(','));
const quote = (value) => '"' + String(value).replaceAll('"', '""').replaceAll(/\r?\n/g, ' ') + '"';
const start = performance.now();
let failures = 0;
for (const seed of seeds) {
  for (const landscape of landscapes) {
    for (const [treatment, reproduction, mutation] of treatments) {
      const config = `seed=${seed} ticks=${ticks} landscape=${landscape} reproduction=${reproduction} mutation_per_mille=${mutation} ${setup}`;
      const prefix = ['0.1.0-m2.1', treatment, landscape, seed, quote(config)];
      const before = performance.now();
      try {
        const run = spawnSync(executable, ['--research', config], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
        if (run.status !== 0) throw new Error(run.error?.message ?? run.stderr);
        const [header, ...body] = run.stdout.trimEnd().split(/\r?\n/);
        const names = header.split(',');
        if (body.length !== ticks) throw new Error('incomplete run');
        const rows = body.map((line) => {
          const cells = line.split(',');
          if (cells.length !== names.length) throw new Error('wrong column count');
          return Object.fromEntries(names.map((key, i) => [key, cells[i]]));
        });
        let population = 100, carried = 1000, environmental = null;
        let births = 0, deaths = 0;
        for (const [i, row] of rows.entries()) {
          const n = (key) => Number(row[key]);
          births += n('births');
          deaths += n('deaths');
          if (n('schema_version') !== 3 || n('tick') !== i + 1
            || population + n('births') - n('deaths') !== n('living_population')
            || n('deaths') !== n('starvation_deaths') + n('old_age_deaths')
            || births !== n('cumulative_births') || deaths !== n('cumulative_deaths')
            || carried + n('food_harvested') - n('food_consumed') - n('reproduction_cost') - n('discarded_death_food') !== n('total_agent_food')
            || (environmental !== null && environmental + n('food_regenerated') - n('food_harvested') !== n('total_environmental_food'))) {
            throw new Error('population or resource accounting mismatch at tick ' + (i + 1));
          }
          population = n('living_population');
          carried = n('total_agent_food');
          environmental = n('total_environmental_food');
        }
        const final = rows.at(-1);
        const sum = (key) => rows.reduce((total, row) => total + Number(row[key]), 0);
        const extinct = rows.find((row) => row.living_population === '0');
        console.log([...prefix, extinct ? 'extinct' : 'completed', ((performance.now() - before) / 1000).toFixed(4),
          extinct?.tick ?? '', Math.max(100, ...rows.map((row) => Number(row.living_population))), final.living_population,
          final.cumulative_births, sum('starvation_deaths'), sum('old_age_deaths'), final.max_generation,
          sum('food_regenerated'), sum('food_harvested'), sum('food_consumed'), sum('reproduction_cost'),
          sum('reproduction_transfer'), sum('discarded_death_food'), final.total_agent_food,
          final.mean_vision, final.mean_metabolism, final.vision_distribution, final.metabolism_distribution, ''].join(','));
      } catch (error) {
        failures++;
        console.log([...prefix, 'failed', ((performance.now() - before) / 1000).toFixed(4),
          ...Array(columns.length - prefix.length - 3).fill(''), quote(error.message)].join(','));
      }
    }
  }
}
console.error(`M2.1 exploratory batch took ${((performance.now() - start) / 1000).toFixed(3)} s; ${failures} failures.`);
if (failures) process.exitCode = 1;
