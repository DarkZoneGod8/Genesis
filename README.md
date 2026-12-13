# Genesis

Genesis is a headless Rust simulator for studying how local decisions and resource geography shape collective behavior. M1.2 runs a deterministic resource survival model on a seeded 64 × 64 grid.

## Run locally

Use Rust and Cargo with support for the 2024 edition.

```powershell
cargo run --release -- 42 10000 metrics.csv
cargo test --offline
```

The positional arguments are seed, tick count, and CSV path. The default seed is 42 and the default tick count is 1. Without a path, CSV goes to standard output. A tick count of 0 writes only the header. An existing output file at the supplied path is overwritten.

The CSV has one row per completed tick, starting at 1. Each row contains the living population, environmental food, total and average carried food, regenerated food, harvested food, consumed food, deaths during the tick, cumulative deaths, and successful movements. Average carried food is reported as zero for an extinct population. Output streams as the simulation runs.

## Model

- The world starts with full tiles and 100 agents on distinct tiles. Each tick begins with one unit of regrowth per tile below capacity.
- Agents observe the same state after regrowth. Each agent sees tiles within Manhattan distance 3 and proposes one cardinal step toward the richest visible tile. Ties favor shorter distance, then row order. For diagonal targets the x step comes first.
- Seeded draws resolve competing moves. Chains ending at a vacant tile move together. Blocked chains and closed cycles stay in place.
- Agents harvest up to 3 food at their final positions, spend 1 food on metabolism, and die if they cannot pay the full cost. Food transfers to inventory during harvesting. Only metabolism removes food from the combined stock during this phase.
- The controller records metrics after death processing, then advances the clock. It keeps the movement random state between ticks. The run continues through the requested tick count after extinction.

## Verification

On Windows with Rust 1.100.1, all 13 tests passed and Clippy produced no warnings. Two release runs with seed 42 and 10,000 ticks produced byte-identical CSV files. Wall times were 1.37 s and 1.17 s, including CSV output and excluding compilation.

At tick 10,000 all 100 agents were alive. There were 40,480 environmental food units and 1,592,545 carried food units. Across the run, 2,590,690 food regenerated, 2,591,545 was harvested, 1,000,000 was consumed, and 978,958 moves succeeded.

Survival in this run reflects the baseline resource and inventory rules. The next experiment is a matched-seed comparison of spatial food distributions at equal resource budgets.
