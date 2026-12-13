use std::fs::File;
use std::io::{self, BufWriter, Write};
use std::process::ExitCode;

use genesis::simulation::{Config, Metrics, Simulation};

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let seed_arg = args.next();
    if seed_arg.as_deref() == Some(std::ffi::OsStr::new("--help")) {
        println!("Usage: genesis [seed] [ticks] [csv_path]");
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

    let seed = number(seed_arg, 42, "Seed")?;
    let ticks = number(args.next(), 1, "Tick count")?;
    let path = args.next();
    if args.next().is_some() {
        return Err("Usage: genesis [seed] [ticks] [csv_path]".into());
    }

    let output: Box<dyn Write> = match path {
        Some(path) => Box::new(File::create(path)?),
        None => Box::new(io::stdout().lock()),
    };
    let mut output = BufWriter::new(output);
    let mut simulation = Simulation::new(Config { seed, ticks });
    writeln!(output, "{}", Metrics::CSV_HEADER)?;
    while let Some(metrics) = simulation.tick() {
        metrics.write_csv(&mut output)?;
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
