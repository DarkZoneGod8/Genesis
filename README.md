# Genesis

## G4 · Agriculture and experimentation

Run `launch_game.bat` and open [Genesis](http://127.0.0.1:18767/game). Try **seed 8 with normal geography**. Gather red berries with **E**, select the seed's numbered hotbar slot and aim at open soil. Press **R** to plant, leave a tile between bushes and watch for flowers and red fruit. **E** harvests a ripe bush and **F** eats a berry. Foragers can get there first.

See the [G4 garden walkthrough, balance measurements and validation](research/G4.md) for a tested starting plot, growth times and limitations. Earlier milestone notes describe their original settings.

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

## Interactive viewer (M1.3)

With Rust, Node.js, and a browser installed, run from the Cargo project directory:

```powershell
cargo build --release --bin viewer_bridge
node viewer/server.mjs
```

Open http://127.0.0.1:8765 in a browser on the same machine. Leave the terminal running and use Ctrl+C to stop the server. The server hosts one simulation shared by tabs. Use one viewer tab per run.

The map starts paused. Use Play, Pause, Single tick, and the speed selector. Drag to pan, scroll to zoom, and use Fit map to reset the camera. Enter an unsigned 64-bit seed and click Restart to return to tick zero. Click an agent to see its inventory, metabolism, position, vision, and latest movement intention and outcome. The highlighted diamond shows its current perception radius. The line shows the attempted move from the previous tick. The three charts retain the latest 240 snapshots, each with its own vertical scale.

The canvas reads snapshots from the Rust bridge. The Node server binds to loopback and relays viewer requests. Only tick and restart commands change simulation state. The speed selector changes the interval between requests. The original headless CLI remains the Cargo default. Bevy is a candidate for the 3D renderer. This milestone uses a browser canvas because the build environment could not fetch Bevy dependencies from crates.io.

### Viewer validation

Rust formatting and strict Clippy passed. All 14 Rust tests passed, including a 64-tick bridge replay that compares complete engine state and RNG with a headless simulation and checks repeated inspection responses. The 10,000-tick CLI CSV for seed 42 matched M1.2 byte for byte. The JavaScript syntax check passed. The project director launched the viewer locally and confirmed it rendered. The workspace browser could not reach loopback, so individual interactions were not independently verified there.

## G3.1 · World identity and gameplay balance

Run **launch_game.bat** with Cargo and Node installed. Open [Genesis](http://127.0.0.1:18767/game). Restart the local server after updating the source. The player client imports Three.js 0.180.0 and web fonts from public CDNs.

Start on seed 17 with **Standard** resources for exploration. Look for loose stone on rocky ground, branches around trees and red berries in patches. For a faster construction test, use seed 8 with default geography and **Abundant** resources. **Scarce** thins sites further. Abundance affects gatherable objects, while NPCs still draw food from the simulation grid.

Collect **two loose stones and a branch** with E. Press Tab, craft a stone axe, and move it into a numbered slot if needed. Select its number and approach a tree. Each tree gives six wood. Two trees supply a floor, three walls, a doorway and a roof. Look for level ground, place the floor, then snap the walls to its edges. Place the roof last. Red berries restore hunger.

| Input | Action |
| --- | --- |
| WASD, mouse | Walk, click the world to capture the pointer, look around |
| Shift or R, Space or J | Hold to sprint, press to jump |
| Tab | Open or close the pack, crafting and build plans |
| Drag, Shift-drag | Move or swap stacks, move half a stack |
| Number keys | Select a hotbar slot and equip its tool |
| E | Gather, use the equipped tool, recover a drop, inspect a forager or place the preview |
| F, X | Eat a berry, drop one item from the active slot |
| Q, G, up/down | Rotate and lock orientation, toggle snapping, adjust reach |
| V | Toggle a stacked wall, doorway or support on top of an existing upright |
| X in build mode, T | Dismantle the named component, cycle nearby targets |
| B | Leave build mode or toggle the pack |
| F1 / F2 / F3 | First person, third person, overhead |
| Esc | Release mouse |

Use the start screen to tune pack slots, stack cap, hotbar length, generation radius, render distance and world budget. The **Developer** panel contains tick controls, cameras, NPC routes, memory, diagnostics, map and the research viewer. The local server shares a single world between tabs. Restart clears the session. Set GENESIS_VIEWER_PORT to change the launcher port.

See [G3.1 resource measurements and building notes](research/G3.1.md), [G3 implementation and validation](research/G3.md), [G2 survival rules](research/G2.md) and [terrain measurements](research/G1.1.md).

## M1.4 research runs

The positional CLI and its CSV are still supported. Use `--research` for configurable runs and schema version 2:

```powershell
cargo run --release -- --research "seed=42 ticks=10000 landscape=clustered population=100 initial_food=10 vision=3 metabolism=1 harvest=3 regeneration=1" metrics-v2.csv
```

Settings are optional. Defaults are the original model: random landscape, 100 agents, 10 starting food, vision 3, metabolism 1, harvest 3 and regeneration 1. The headless default is seed 42 and one tick. Population is bounded by the 4,096 tiles, vision by the maximum Manhattan distance of 126, and regeneration by the maximum tile capacity of 20. Zero values are valid for controlled edge cases. Inventory, metabolism, and harvest amounts use unsigned 32-bit integers, as in the baseline engine. Duplicate and unknown keys are rejected.

Schema 2 adds survival fraction, occupied tile fraction, mean, median and maximum living-agent inventory, Gini, and successful moves per agent alive at the start of the tick. Empty cells denote undefined values. The original average food column still uses zero after extinction, while the new living-agent statistics are undefined. Gini is also undefined when all living inventories are zero. Survival is undefined with zero starting agents, and movement frequency is undefined when there were no agents eligible to move.

The viewer's configuration form takes effect on **Restart with settings**. Changing a form field does not alter the current run. Playback stops at the chosen duration. The form defaults to 10,000 ticks and the viewer's initial session retains its open-ended duration until restarted. If the previous viewer is still open on Windows, stop its server with Ctrl+C before rebuilding the bridge.

Run the matched-seed batch with `cargo run --release --bin experiment -- 1,2 "ticks=1000 landscape=dispersed" "ticks=1000 landscape=clustered"`. See the [M1.4 experiment report](research/M1.4.md) for the landscape algorithms, data, and reproduction commands.

M1.4 verification passed strict Clippy and all 20 tests. The seed 42 legacy 10,000-tick CSV matched M1.2 byte for byte. The viewer bridge accepted a complete configuration, stopped at the requested duration, and retained its previous state after a rejected configuration. The new form has not been verified interactively in the browser.

## M2.1 lifecycle runs

Demographics and reproduction are off by default. To run the approved single-parent model:

```powershell
cargo run --release -- --research "seed=201 ticks=500 landscape=clustered demographics=1 reproduction=1 mutation_per_mille=100" lifecycle.csv
```

Founders start at age 0, with lifespan 200 and maturity 20. The birth interval is 20 ticks from maturity. A successful birth requires 30 food: 20 is consumed and 10 is transferred to the newborn. These values can be set through `initial_age`, `lifespan`, `maturity`, `birth_interval`, `birth_cost`, and `offspring_food`. Reproduction requires `demographics=1`. Mutation defaults to zero. Configure its per-trait probability in thousandths with `mutation_per_mille`, the step sizes with `vision_mutation` and `metabolism_mutation`, and the bounds with `vision_min`, `vision_max`, `metabolism_min`, and `metabolism_max`.

In the viewer, expand **Lifecycle and inheritance**, set the options, and choose **Restart with settings**. The current run is unaffected by editing the form. The inspector shows age, lifespan, maturity, generation, parent ID, vision, metabolism, and the shared harvesting limit.

Demographic research runs produce CSV schema 3. The legacy and M1.4 schema 2 outputs remain unchanged with demographics disabled. The [M2.1 report](research/M2.1.md) documents the tick order, accounting, exploratory results, and reproduction commands.

## M2.2 expandable worlds

The default remains a fixed 64 × 64 world. To allow agents to discover new territory:

```powershell
cargo run --release -- --research "seed=301 ticks=300 expandable=1 chunk_budget=9 demographics=1 reproduction=1" expanding.csv
```

The budget includes the initial chunk. Its default is 16 and the accepted range is 1–256. Expandable worlds currently require `landscape=random`. The fixed landscape modes retain their original meanings and CSV formats. Expandable runs use schema 4 to record generated food, capacity, area, and boundary crossings separately from regrowth and other simulation flows.

In the browser viewer, choose **Expandable**, enter a chunk budget, select **Random**, and restart. **Fit map** frames the currently generated chunks. Pan and zoom can inspect the entire map, including negative coordinates. A hatched background marks ungenerated space. Chunk outlines can be toggled. Camera controls and inspection do not generate territory.

See the [M2.2 report](research/M2.2.md) for the exact generation trigger, resource accounting, exploratory dataset, and reproduction commands.

## M2.3 procedural geography

Terrain is optional and remains disabled by default. Existing fixed and expandable runs keep their established generators and legacy CSV schemas. To run with geography, use `terrain=1`; terrain generation currently requires `landscape=random`, because the older dispersed, clustered, and central modes rearrange food capacities rather than generating geographic layers.

```powershell
cargo run --release -- --research "seed=42 ticks=500 terrain=1 expandable=1 chunk_budget=9 population=100 sea_level=4500 continental_scale=512 terrain_roughness=700 moisture_scale=256 fertility_multiplier=1000" terrain.csv
```

The terrain generator uses deterministic, integer fixed-point, smooth value noise with independently seeded elevation and moisture layers and detail at one quarter of the continental scale. It samples global signed tile coordinates, not per-chunk random state, so boundaries, negative coordinates, and discovery order remain consistent. `sea_level` and all environmental values use a 0-10,000 scale. `continental_scale` and `moisture_scale` are spatial wavelengths in tiles (128-8,192); `terrain_roughness` is 0-2,000 and increases fine-scale elevation contribution; `fertility_multiplier` is 100-2,000 per thousand. Terrain is classified by documented fixed thresholds into deep water, shallow water, grassland, forest, desert, hills, or mountains. Water has zero food capacity and blocks movement and births. Food capacity on land is derived from deterministic local capacity noise, moisture, terrain type, and fertility. These are initial model assumptions, not calibrated ecological claims.

The initial 64 x 64 region is generated before founder placement. Founders are sampled without replacement from passable terrain. If there are too few passable tiles, configuration fails with the available land count; the engine does not reduce or relocate the requested population. In expandable mode, the existing pre-perception chunk preparation and budget policy are retained. Generated geography is immutable while food stocks change. The greedy forager has no memory or obstacle-aware pathfinder: water can block its preferred step, causing it to stay or try its existing secondary axis step, so it may fail to reach visible food beyond an obstacle.

Terrain research exports use CSV schema 5, adding generated food/capacity flows, area, passable-land density, aggregate land and water, and per-type area counts. Schemas 1-4 and their fixed-world output remain compatible. The viewer adds terrain, food, elevation, and moisture overlays, a terrain legend, tile inspection, geography settings, land/water summaries, and passable-land density. It renders only visible portions of generated chunks. Inspection and camera movement read existing snapshots and never generate world state.

See [M2.3 geography report](research/M2.3.md) and the reproducible [exploratory run script](research/m23-run.mjs). The CSV in that report's folder includes all nine planned cases, including a high-sea-level seed whose origin had no passable founder tile.

M2.3 validation passed formatting, strict Clippy, all 44 Rust tests, Node syntax/isolation checks, and a live HTTP viewer smoke test that exposed four generated chunks and advanced exactly one tick. The seed-42 10,000-tick legacy CSV SHA-256 still matches M1.2. Across three 100-run release initialization batches, terrain generation averaged 0.97 ms per 64 x 64 world (0.82-1.21 ms observed). The exploratory runs show strong seed/geography interactions and a case with no starting land; no matched-resource conclusion is claimed. High chunk-budget viewer payload and memory profiling remain open.

## M2.4 individual cognition

The default remains `policy=greedy` and preserves the original foraging rule. Compare it with `policy=navigate` (bounded route planning over current observations only) and `policy=memory` (bounded persistent spatial memory, route planning, and frontier seeking). No cognitive trait evolves in this milestone.

```powershell
cargo run --release -- --research "seed=17 ticks=500 policy=memory memory_capacity=512 planning_depth=32 planning_expansions=1024 terrain=1 terrain_version=2 expandable=1 chunk_budget=9" cognitive.csv
```

Each individual remembers at most `memory_capacity` locations (default 512, maximum 16,384). Entries contain observed passability/terrain, food, capacity, and observation tick. Food is dynamic and stale; terrain and capacity are static. A remembered food stock is discounted by `1000 / (1000 + 25 × age_in_ticks)`. When full, memory evicts the oldest observation, breaking ties by signed row then column; new observation ticks and all tie breaks are deterministic. Newborns start with empty acquired memory.

Planning uses cardinal BFS over known passable locations only. `planning_depth` defaults to 32 steps (maximum 256); `planning_expansions` defaults to 1,024 (maximum 65,536). The search stops at either bound. It is rebuilt once per individual per tick; a blocked first move clears the route, and normal synchronous conflict resolution remains authoritative. Current occupied tiles visible within the individual's vision are excluded from its search. Occupancy outside vision can still invalidate a later route step. Unknown terrain is never treated as passable or queried through the viewer.

The decision score for a known food tile is the discounted integer food estimate divided by shortest-path distance plus one, scaled by 1,000. Ties use signed row then column. The agent selects the best positive-scoring reachable food tile. Memory policy considers a known frontier only when inventory is at most metabolism plus one; it chooses a frontier over food only when the frontier score (`1000 / (distance + 1)`) exceeds the food score and the resource is beyond current vision. If no reachable known food exists, it explores a frontier only while hungry. Otherwise it stays. A frontier is a known passable tile adjacent to an unobserved coordinate. Exploration does not reward chunk generation and never bypasses the existing chunk budget.

`cognitive_metrics=1` enables research instrumentation for the greedy baseline without changing its decisions or random streams. It records observed/visited unique locations up to 100,000, memory entries and evictions, exploration actions, planning results and expansions, and blocked moves. Its observation scan adds instrumentation cost; use the same setting across policy controls. Cognitive runs emit schema 6; legacy greedy runs retain their prior CSV schema unless instrumentation is requested. The viewer offers absolute food abundance and relative stock overlays separately, optional remembered-location and route overlays, and a selected-agent inspector with memory, target, route, and rationale. Selection and overlays do not advance the simulation or generate chunks.

Reproduce the predeclared 36-run pilot and 50-tick memory/working-set benchmark on Windows:

```powershell
cargo build --release --offline
node research/m24-run.mjs target/release/genesis.exe research/m24-pilot-final.csv
powershell -ExecutionPolicy Bypass -File research/m24-memory-bench.ps1 -Executable target/release/genesis.exe -OutputCsv research/m24-memory.csv
node viewer/smoke.mjs target/release/viewer_bridge.exe
```

The pilot uses four matched seeds (17, 43, 71, 113), three fixed conditions, 40 founders, 250 ticks, and reproduction disabled. All final 36 runs completed; no run went extinct. The scarcity condition did cause starvation under greedy foraging. The navigation and memory policies had identical final populations in all 12 matched cells; the memory policy recorded no exploration actions in this pilot and added search cost. Under scarcity, the two cognitive policies retained 40 agents versus 3-9 for greedy. Treat this as exploratory evidence from four seeds, not an established advantage or evidence that persistent memory helps. Earlier setup/configuration failures are retained in separate CSVs; the final pilot excludes none of its planned valid cells. See [M2.4 research report](research/M2.4.md) for the failure log, terrain audit, measured working set, and limitations.

Terrain normalization is now versioned. `terrain_version=1` remains the default and reproduces M2.3's elevation behavior. `terrain_version=2` divides by the actual sum of the elevation noise weights; select it explicitly for new studies. Four 256 x 256 samples per version show materially different means and terrain mixes, so version 2 is not an in-place replacement for prior runs.

## G1.1 Three-dimensional exploration

Run `launch_game.bat`, open [the game](http://127.0.0.1:18767/game), and choose **Load mountain demo**. Hold W to walk up the mountain, Shift to run, and Space to jump. F1–F3 switch views. The **Geography and movement** settings include terrain version, geographical scale, vertical scale and climb limit. See the [G1.1 implementation and validation notes](research/G1.1.md) for the demo configuration, movement rules and measurements.
