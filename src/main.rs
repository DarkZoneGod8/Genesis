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
    let demographic_csv = config.demographics || config.expandable;
    let world_header = if config.expandable {
        format!(",{WORLD_COLUMNS}")
    } else {
        String::new()
    };
    if demographic_csv {
        writeln!(
            output,
            "schema_version,{},{},{LIFECYCLE_COLUMNS}{world_header}",
            Metrics::CSV_HEADER,
            ResearchMetrics::CSV_COLUMNS
        )?;
    } else if extended {
        writeln!(
            output,
            "schema_version,{},{}",
            Metrics::CSV_HEADER,
            ResearchMetrics::CSV_COLUMNS
        )?;
    } else {
        writeln!(output, "{}", Metrics::CSV_HEADER)?;
    }
    let mut starting_population = config.population;
    let mut row = Vec::new();
    while let Some(metrics) = simulation.tick() {
        if extended {
            row.clear();
            metrics.write_csv(&mut row)?;
            row.pop(); // Remove the newline before appending research columns.
            write!(
                output,
                "{},",
                if config.expandable {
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
            if config.expandable {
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
