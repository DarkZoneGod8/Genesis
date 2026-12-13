# Genesis

Genesis is a headless Rust simulator for studying how local decisions and resource geography shape collective behavior. The current prototype models food and survival on a seeded 64 × 64 grid.

## Run locally

Requires Rust and Cargo with support for the 2024 edition.

```powershell
cargo run -- 42
cargo test
```

The optional argument is an unsigned integer seed. The default seed is 42. The CLI initializes the grid, places 100 agents on distinct tiles, and runs one movement, harvest, and metabolism cycle. It prints the food stock at initialization and the results of that cycle.

## Model

- Each agent sees tiles within Manhattan distance 3 and proposes one step toward the richest visible tile. Ties favor shorter distance, then row order.
- A seeded draw resolves competing proposals. Movement chains can end in an empty tile, and closed cycles stay in place.
- Agents harvest up to 3 food from their final tile and spend 1 food on metabolism. An agent that cannot pay is removed.
- The world supports food regrowth of one unit per tile up to capacity. The next milestone is a runner that applies regrowth and records metrics over multiple ticks.
