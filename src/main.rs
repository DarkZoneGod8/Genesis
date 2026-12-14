use std::fs::File;
use std::io::{self, BufWriter, Write};
use std::process::ExitCode;

use genesis::research::{LIFECYCLE_COLUMNS, PopulationTraits, ResearchMetrics};
use genesis::simulation::{Config, Metrics, Simulation};

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let first = args.next();
    let extended = first.as_deref() == Some(std::ffi::OsStr::new("--research"));
    let options = if extended {
        Some(
            args.next()
                .ok_or("expected a quoted key=value configuration")?,
        )
    } else {
        None
    };
    let seed_arg = if extended { None } else { first };
    if seed_arg.as_deref() == Some(std::ffi::OsStr::new("--help")) {
        println!(
            "Usage: genesis [seed] [ticks] [csv_path] or genesis --research \"key=value ...\" [csv_path]"
        );
        return Ok(());
    }

    fn number(arg: Option<std::ffi::OsString>, default: u64, name: &str) -> Result<u64, String> {
        match arg {
            None => Ok(default),
            Some(value) => value
                .to_str()
                .and_then(|text| text.parse().ok())
                .ok_or_else(|| format!("{name} must be an unsigned 64-bit integer")),
        }
    }

    let config = if let Some(options) = options {
        Config::default().with_options(options.to_str().ok_or("configuration must be UTF-8")?)?
    } else {
        Config {
            seed: number(seed_arg, 42, "Seed")?,
            ticks: number(args.next(), 1, "Tick count")?,
            ..Config::default()
        }
    };
    let path = args.next();
    if args.next().is_some() {
        return Err("Usage: genesis [seed] [ticks] [csv_path]".into());
    }

    let output: Box<dyn Write> = match path {
        Some(path) => Box::new(File::create(path)?),
        None => Box::new(io::stdout().lock()),
    };
    let mut output = BufWriter::new(output);
    let mut simulation = Simulation::try_new(config)?;
    const WORLD_COLUMNS: &str = "initial_generated_food,initial_generated_capacity,new_generated_food,new_generated_capacity,generated_chunks,new_chunks,generated_area,cross_boundary_movements";
    const TERRAIN_COLUMNS: &str = "generated_land_area,generated_water_area,passable_area,passable_land_density,deep_water,shallow_water,grassland,forest,desert,hills,mountains";
    let demographic_csv = config.demographics || config.expandable;
    let cognitive_csv =
        config.cognition != genesis::cognition::Policy::Greedy || config.cognitive_metrics;
    const COGNITIVE_COLUMNS: &str = "policy,memory_entries,memory_capacity,memory_evictions,exploration_actions,planning_attempts,planning_successes,planning_failures,search_expansions,blocked_movements,unique_observed_locations,unique_visited_locations,unique_tracking_capped,terrain_version";
    let extended_csv = demographic_csv || config.terrain || cognitive_csv;
    let world_header = format!(
        "{}{}{}",
        if config.expandable || config.terrain {
            format!(",{WORLD_COLUMNS}")
        } else {
            String::new()
        },
        if config.terrain {
            format!(",{TERRAIN_COLUMNS}")
        } else {
            String::new()
        },
        if cognitive_csv {
            format!(
                ",{COGNITIVE_COLUMNS}{}",
                if demographic_csv {
                    String::new()
                } else {
                    ",starvation_deaths".to_owned()
                }
            )
        } else {
            String::new()
        }
    );
    if demographic_csv {
        writeln!(
            output,
            "schema_version,{},{},{LIFECYCLE_COLUMNS}{world_header}",
            Metrics::CSV_HEADER,
            ResearchMetrics::CSV_COLUMNS
        )?;
    } else if extended_csv {
        writeln!(
            output,
            "schema_version,{},{}{}",
            Metrics::CSV_HEADER,
            ResearchMetrics::CSV_COLUMNS,
            world_header
        )?;
    } else {
        writeln!(output, "{}", Metrics::CSV_HEADER)?;
    }
    let mut starting_population = config.population;
    let mut row = Vec::new();
    while let Some(metrics) = simulation.tick() {
        if extended_csv {
            row.clear();
            metrics.write_csv(&mut row)?;
            row.pop(); // Remove the newline before appending research columns.
            write!(
                output,
                "{},",
                if cognitive_csv {
                    6
                } else if config.terrain {
                    5
                } else if config.expandable {
                    4
                } else if demographic_csv {
                    3
                } else {
                    2
                }
            )?;
            output.write_all(&row)?;
            let frequency = (starting_population > 0)
                .then(|| metrics.successful_movements as f64 / starting_population as f64);
            write!(
                output,
                ",{}",
                ResearchMetrics::collect(&simulation).csv(frequency)
            )?;
            if demographic_csv {
                write!(
                    output,
                    ",{},{},{},{},{},{},{},{},{}",
                    metrics.births,
                    metrics.cumulative_births,
                    metrics.starvation_deaths,
                    metrics.old_age_deaths,
                    metrics.reproduction_cost,
                    metrics.reproduction_transfer,
                    metrics.death_food_discarded,
                    metrics.max_generation,
                    PopulationTraits::collect(&simulation).csv()
                )?;
            }
            if config.expandable || config.terrain {
                write!(
                    output,
                    ",{},{},{},{},{},{},{},{}",
                    metrics.initial_generated_food,
                    metrics.initial_generated_capacity,
                    metrics.new_generated_food,
                    metrics.new_generated_capacity,
                    metrics.generated_chunks,
                    metrics.new_chunks,
                    metrics.generated_area,
                    metrics.cross_boundary_movements
                )?;
            }
            if config.terrain {
                let water_area = metrics.terrain_counts[0] + metrics.terrain_counts[1];
                let land_area = metrics.generated_area as u64 - water_area;
                write!(output, ",{land_area},{water_area}")?;
                write!(output, ",{}", metrics.passable_area)?;
                if metrics.passable_area > 0 {
                    write!(
                        output,
                        ",{:.9}",
                        metrics.living_population as f64 / metrics.passable_area as f64
                    )?;
                } else {
                    write!(output, ",")?;
                }
                for count in metrics.terrain_counts {
                    write!(output, ",{count}")?;
                }
            }
            if cognitive_csv {
                write!(
                    output,
                    ",{},{},{},{},{},{},{},{},{},{},{},{},{},{}",
                    config.cognition.name(),
                    metrics.memory_entries,
                    config.memory_capacity,
                    metrics.memory_evictions,
                    metrics.exploration_actions,
                    metrics.planning_attempts,
                    metrics.planning_successes,
                    metrics.planning_failures,
                    metrics.search_expansions,
                    metrics.blocked_movements,
                    metrics.unique_observed_locations,
                    metrics.unique_visited_locations,
                    metrics.unique_tracking_capped,
                    config.terrain_version
                )?;
                if !demographic_csv {
                    write!(output, ",{}", metrics.starvation_deaths)?;
                }
            }
            writeln!(output)?;
        } else {
            metrics.write_csv(&mut output)?;
        }
        starting_population = metrics.living_population;
    }
    output.flush()?;
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("Genesis: {error}");
            ExitCode::FAILURE
        }
    }
}
