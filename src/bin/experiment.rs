use std::io::{self, Write};
use std::time::Instant;

use genesis::SIDE;
use genesis::research::ResearchMetrics;
use genesis::simulation::{Config, Simulation};

const CONFIG_COLUMNS: &str = "engine_version,configuration,seed,requested_ticks,population,initial_food,vision,metabolism,harvest,regeneration,landscape";
const RESULT_COLUMNS: &str = "status,elapsed_seconds,completed_ticks,initial_environmental_food,initial_capacity,producing_tiles,nominal_regeneration,neighbor_capacity_gap,living_population,environmental_food,carried_food,regenerated,harvested,consumed,deaths,movements,agent_ticks";

fn run(output: &mut impl Write, prefix: &str, mut sim: Simulation) -> io::Result<()> {
    let start = Instant::now();
    let config = sim.config();
    let initial = sim.world().total_food();
    let producing: usize = (0..SIDE * SIDE)
        .filter(|index| {
            sim.world()
                .tile(index % SIDE, index / SIDE)
                .unwrap()
                .capacity
                > 0
        })
        .count();
    let nominal: u64 = (0..SIDE * SIDE)
        .map(|index| {
            let capacity = sim
                .world()
                .tile(index % SIDE, index / SIDE)
                .unwrap()
                .capacity;
            u64::from(capacity.min(config.regeneration))
        })
        .sum();
    let spatial = sim.world().neighbor_capacity_gap();
    let (mut regenerated, mut harvested, mut consumed, mut movements, mut agent_ticks) =
        (0u128, 0u128, 0u128, 0u128, 0u128);
    let mut population = config.population;
    while let Some(m) = sim.tick() {
        agent_ticks += population as u128;
        population = m.living_population;
        regenerated += u128::from(m.food_regenerated);
        harvested += u128::from(m.food_harvested);
        consumed += u128::from(m.food_consumed);
        movements += m.successful_movements as u128;
    }
    let carried: u64 = sim.agents().iter().map(|agent| u64::from(agent.food)).sum();
    let research = ResearchMetrics::collect(&sim);
    let movement = (agent_ticks > 0).then(|| movements as f64 / agent_ticks as f64);
    let deaths = config.population - population;
    let status = if population == 0 {
        "extinct"
    } else {
        "completed"
    };
    writeln!(
        output,
        "{prefix},{status},{:.6},{},{initial},{initial},{producing},{nominal},{spatial:.9},{population},{},{carried},{regenerated},{harvested},{consumed},{deaths},{movements},{agent_ticks},{}",
        start.elapsed().as_secs_f64(),
        sim.completed_ticks(),
        sim.world().total_food(),
        research.csv(movement)
    )
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let seeds: Vec<u64> = args
        .next()
        .ok_or("usage: experiment <comma-separated seeds> <quoted configuration>...")?
        .split(',')
        .map(str::parse)
        .collect::<Result<_, _>>()?;
    if seeds
        .iter()
        .collect::<std::collections::BTreeSet<_>>()
        .len()
        != seeds.len()
    {
        return Err("seeds must be unique".into());
    }
    let conditions: Vec<_> = args.collect();
    if conditions.is_empty() {
        return Err("at least one configuration is required".into());
    }
    let version = concat!(env!("CARGO_PKG_VERSION"), "-m1.4");
    let mut output = io::BufWriter::new(io::stdout().lock());
    writeln!(
        output,
        "{CONFIG_COLUMNS},{RESULT_COLUMNS},{},error",
        ResearchMetrics::CSV_COLUMNS
    )?;
    let mut unsuccessful = false;
    for seed in seeds {
        for (index, options) in conditions.iter().enumerate() {
            let config = Config::default().with_options(options).map(|mut config| {
                config.seed = seed;
                config
            });
            let result = config.and_then(|config| {
                if config.demographics || config.expandable {
                    return Err(
                        "M1 batch schema requires fixed worlds and demographics=0; use the corresponding M2 runner".into(),
                    );
                }
                Simulation::try_new(config).map(|sim| (config, sim))
            });
            match result {
                Ok((c, sim)) => {
                    let prefix = format!(
                        "{version},{},{seed},{},{},{},{},{},{},{},{}",
                        index + 1,
                        c.ticks,
                        c.population,
                        c.initial_food,
                        c.vision,
                        c.metabolism,
                        c.harvest,
                        c.regeneration,
                        c.landscape.name()
                    );
                    let mut row = Vec::new();
                    run(&mut row, &prefix, sim)?;
                    row.pop();
                    output.write_all(&row)?;
                    writeln!(output, ",")?;
                }
                Err(error) => {
                    unsuccessful = true;
                    let canonical = options.replace('"', "\"\"");
                    let error = error.replace('"', "\"\"");
                    let mut fields = vec![
                        String::new();
                        CONFIG_COLUMNS.split(',').count()
                            + RESULT_COLUMNS.split(',').count()
                            + ResearchMetrics::CSV_COLUMNS.split(',').count()
                            + 1
                    ];
                    fields[0] = version.into();
                    fields[1] = (index + 1).to_string();
                    fields[2] = seed.to_string();
                    fields[3] = options
                        .split_whitespace()
                        .find_map(|p| p.strip_prefix("ticks="))
                        .filter(|value| value.parse::<u64>().is_ok())
                        .unwrap_or("")
                        .into();
                    fields[11] = "invalid_configuration".into();
                    *fields.last_mut().unwrap() = format!("\"{error}; supplied: {canonical}\"");
                    writeln!(output, "{}", fields.join(","))?;
                }
            }
            output.flush()?;
        }
    }
    if unsuccessful {
        return Err("one or more configurations failed; see CSV".into());
    }
    Ok(())
}
