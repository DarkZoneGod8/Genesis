use genesis::simulation::{Config, Simulation};
use std::hint::black_box;
use std::time::Instant;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let repetitions = std::env::args()
        .nth(1)
        .map(|value| value.parse::<usize>())
        .transpose()?
        .unwrap_or(100);
    for enabled in [false, true] {
        let config = Config::default().with_options(&format!(
            "population=0 ticks=0 terrain={} seed=20261213",
            u8::from(enabled)
        ))?;
        let started = Instant::now();
        let mut checksum = 0_u64;
        for _ in 0..repetitions {
            let sim = Simulation::try_new(config)?;
            checksum = checksum.wrapping_add(black_box(sim.world().total_capacity()));
        }
        let elapsed = started.elapsed();
        println!(
            "terrain={} repetitions={} total_ms={:.3} mean_ms={:.4} checksum={checksum}",
            u8::from(enabled),
            repetitions,
            elapsed.as_secs_f64() * 1000.0,
            elapsed.as_secs_f64() * 1000.0 / repetitions as f64
        );
    }
    Ok(())
}
