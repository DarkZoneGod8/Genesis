use std::io::{self, BufRead, Write};

use genesis::SIDE;
use genesis::chunks::ChunkCoord;
use genesis::research::{PopulationTraits, ResearchMetrics};
use genesis::simulation::{Config, Metrics, Simulation};

fn snapshot(
    mut out: impl Write,
    sim: &Simulation,
    metrics: Option<&Metrics>,
    selected: Option<u64>,
    include_terrain: bool,
    only: Option<ChunkCoord>,
) -> io::Result<()> {
    let world = sim.world();
    let terrain_counts = world.terrain_counts();
    let agents = sim.agents();
    let carried: u64 = agents.iter().map(|agent| u64::from(agent.food)).sum();
    let (deaths, cumulative, moved) = metrics.map_or((0, 0, 0), |m| {
        (m.deaths, m.cumulative_deaths, m.successful_movements)
    });
    write!(
        out,
        "{{\"side\":{SIDE},\"tick\":{},\"population\":{},\"environmental\":{},\"carried\":{carried},\"deaths\":{deaths},\"cumulative\":{cumulative},\"moved\":{moved},\"chunks\":[",
        sim.completed_ticks(),
        agents.len(),
        world.total_food()
    )?;
    if include_terrain {
        for (index, (coord, rows)) in world
            .chunks()
            .filter(|(coord, _)| only.is_none_or(|c| c == *coord))
            .enumerate()
        {
            if index != 0 {
                write!(out, ",")?;
            }
            write!(out, "{{\"x\":{},\"y\":{},", coord.x, coord.y)?;
            for (index, (name, values)) in [
                (
                    "food",
                    rows.iter()
                        .flatten()
                        .map(|t| t.food.to_string())
                        .collect::<Vec<_>>(),
                ),
                (
                    "capacity",
                    rows.iter()
                        .flatten()
                        .map(|t| t.capacity.to_string())
                        .collect(),
                ),
                (
                    "elevation",
                    rows.iter()
                        .flatten()
                        .map(|t| t.elevation.to_string())
                        .collect(),
                ),
                (
                    "moisture",
                    rows.iter()
                        .flatten()
                        .map(|t| t.moisture.to_string())
                        .collect(),
                ),
                (
                    "terrain",
                    rows.iter()
                        .flatten()
                        .map(|t| (t.terrain as u8).to_string())
                        .collect(),
                ),
            ]
            .into_iter()
            .enumerate()
            {
                if index > 0 {
                    write!(out, ",")?;
                }
                write!(out, "\"{name}\":[{}]", values.join(","))?;
            }
            if sim.config().terrain {
                let corners = genesis::terrain::mesh_elevations(coord, rows, sim.config());
                write!(out, ",\"corners\":[")?;
                for (i, height) in corners.iter().enumerate() {
                    if i > 0 {
                        write!(out, ",")?;
                    }
                    write!(out, "{height}")?;
                }
                write!(out, "]")?;
            }
            write!(out, "}}")?;
        }
    }
    let (new_chunks, generated_food, generated_capacity, crossings) =
        metrics.map_or((0, 0, 0, 0), |m| {
            (
                m.new_chunks,
                m.new_generated_food,
                m.new_generated_capacity,
                m.cross_boundary_movements,
            )
        });
    write!(
        out,
        "],\"includesTerrain\":{include_terrain},\"chunkCount\":{},\"area\":{},\"newChunks\":{new_chunks},\"generatedFood\":{generated_food},\"generatedCapacity\":{generated_capacity},\"crossings\":{crossings}",
        world.chunk_count(),
        world.generated_area()
    )?;
    let settings = sim.config();
    let research = ResearchMetrics::collect(sim);
    let decimal = |value: Option<f64>| {
        value
            .map(|n| n.to_string())
            .unwrap_or_else(|| "null".into())
    };
    let frequency = metrics.and_then(|m| {
        let initial = m.living_population + m.deaths - m.births;
        (initial > 0).then(|| m.successful_movements as f64 / initial as f64)
    });
    let traits = PopulationTraits::collect(sim);
    let passable_density = (world.passable_area() > 0)
        .then(|| agents.len() as f64 / world.passable_area() as f64)
        .map_or_else(|| "null".into(), |value| value.to_string());
    let water_area = terrain_counts[0] + terrain_counts[1];
    let land_area = world.generated_area() as u64 - water_area;
    let (births, total_births, starvation, old_age, generation) =
        metrics.map_or((0, 0, 0, 0, 0), |m| {
            (
                m.births,
                m.cumulative_births,
                m.starvation_deaths,
                m.old_age_deaths,
                m.max_generation,
            )
        });
    write!(
        out,
        ",\"births\":{births},\"totalBirths\":{total_births},\"starvation\":{starvation},\"oldAge\":{old_age},\"generation\":{generation},\"meanAge\":{},\"meanVision\":{},\"meanMetabolism\":{},\"harvest\":{}",
        decimal(traits.mean_age),
        decimal(traits.mean_vision),
        decimal(traits.mean_metabolism),
        settings.harvest
    )?;
    write!(
        out,
        ",\"seed\":\"{}\",\"duration\":\"{}\",\"finished\":{},\"landscape\":\"{}\",\"terrainEnabled\":{},\"expandable\":{},\"chunkBudget\":{},\"seaLevel\":{},\"continentalScale\":{},\"terrainRoughness\":{},\"moistureScale\":{},\"fertilityMultiplier\":{},\"terrainVersion\":{},\"policy\":\"{}\",\"memoryCapacity\":{},\"planningDepth\":{},\"planningExpansions\":{},\"gini\":{},\"survival\":{},\"density\":{},\"median\":{},\"frequency\":{},\"passableDensity\":{},\"landArea\":{land_area},\"waterArea\":{water_area},\"passableArea\":{},\"terrainCounts\":[{},{},{},{},{},{},{}],\"memoryEntries\":{},\"memoryEvictions\":{},\"explorationActions\":{},\"planningAttempts\":{},\"planningSuccesses\":{},\"planningFailures\":{},\"searchExpansions\":{},\"blockedMovements\":{},\"uniqueObserved\":{},\"uniqueVisited\":{},\"uniqueTrackingCapped\":{},\"agents\":[",
        settings.seed,
        settings.ticks,
        sim.completed_ticks() == settings.ticks,
        settings.landscape.name(),
        settings.terrain,
        settings.expandable,
        settings.chunk_budget,
        settings.sea_level,
        settings.continental_scale,
        settings.terrain_roughness,
        settings.moisture_scale,
        settings.fertility_multiplier,
        settings.terrain_version,
        settings.cognition.name(),
        settings.memory_capacity,
        settings.planning_depth,
        settings.planning_expansions,
        decimal(research.gini),
        decimal(research.survival),
        research.density,
        decimal(research.median),
        decimal(frequency),
        passable_density,
        world.passable_area(),
        terrain_counts[0],
        terrain_counts[1],
        terrain_counts[2],
        terrain_counts[3],
        terrain_counts[4],
        terrain_counts[5],
        terrain_counts[6],
        metrics.map_or(0, |m| m.memory_entries),
        metrics.map_or(0, |m| m.memory_evictions),
        metrics.map_or(0, |m| m.exploration_actions),
        metrics.map_or(0, |m| m.planning_attempts),
        metrics.map_or(0, |m| m.planning_successes),
        metrics.map_or(0, |m| m.planning_failures),
        metrics.map_or(0, |m| m.search_expansions),
        metrics.map_or(0, |m| m.blocked_movements),
        metrics.map_or(0, |m| m.unique_observed_locations),
        metrics.map_or(0, |m| m.unique_visited_locations),
        metrics.is_some_and(|m| m.unique_tracking_capped)
    )?;
    let mut movements = sim.last_moves().iter().peekable();
    for (index, agent) in agents.iter().enumerate() {
        if index != 0 {
            write!(out, ",")?;
        }
        let pos = agent.position();
        write!(
            out,
            "{{\"id\":{},\"x\":{},\"y\":{},\"food\":{},\"metabolism\":{},\"vision\":{}",
            agent.id, pos.x, pos.y, agent.food, agent.metabolism, agent.vision
        )?;
        if let Some(life) = agent.lifecycle {
            let parent = life
                .parent
                .map_or_else(|| "null".into(), |id| id.to_string());
            write!(
                out,
                ",\"age\":{},\"lifespan\":{},\"maturity\":{},\"generation\":{},\"parent\":{parent}",
                life.age, life.lifespan, life.maturity, life.generation
            )?;
        }
        if selected == Some(agent.id) {
            write!(out, ",\"memory\":[")?;
            for (memory_index, (position, cell)) in agent.cognition.memory.iter().enumerate() {
                if memory_index > 0 {
                    write!(out, ",")?;
                }
                write!(
                    out,
                    "{{\"x\":{},\"y\":{},\"terrain\":{},\"passable\":{},\"food\":{},\"capacity\":{},\"tick\":{}}}",
                    position.x,
                    position.y,
                    cell.terrain as u8,
                    cell.passable,
                    cell.food,
                    cell.capacity,
                    cell.observed_tick
                )?;
            }
            let target = agent.cognition.target.map_or_else(
                || "null".into(),
                |p| format!("{{\"x\":{},\"y\":{}}}", p.x, p.y),
            );
            write!(out, "],\"target\":{target},\"route\":[")?;
            for (route_index, position) in agent.cognition.route.iter().enumerate() {
                if route_index > 0 {
                    write!(out, ",")?;
                }
                write!(out, "{{\"x\":{},\"y\":{}}}", position.x, position.y)?;
            }
            write!(out, "],\"rationale\":{:?}", agent.cognition.rationale)?;
        }
        while movements.peek().is_some_and(|m| m.id < agent.id) {
            movements.next();
        }
        if let Some(movement) = movements.next_if(|m| m.id == agent.id) {
            let outcome = if movement.from == movement.intended {
                "Stayed"
            } else if movement.from == movement.resolved {
                "Blocked"
            } else {
                "Moved"
            };
            write!(
                out,
                ",\"fromX\":{},\"fromY\":{},\"intentX\":{},\"intentY\":{},\"outcome\":\"{outcome}\"",
                movement.from.x, movement.from.y, movement.intended.x, movement.intended.y
            )?;
        }
        write!(out, "}}")?;
    }
    write!(out, "],\"plots\":[")?;
    for (i, (at, p)) in world.plants().enumerate() {
        if i > 0 {
            write!(out, ",")?;
        }
        write!(out, "[{},{},\"{}\",{}]", at.x, at.y, p.stage(), p.fruit())?;
    }
    writeln!(out, "]}}")
}

fn serve(input: impl BufRead, mut output: impl Write) -> io::Result<Simulation> {
    let mut sim = Simulation::new(Config {
        seed: 42,
        ticks: u64::MAX,
        ..Config::default()
    });
    let mut metrics = None;
    let mut selected = None;
    for line in input.lines() {
        let line = line?;
        let mut only = None;
        match line.as_str() {
            rule if rule.starts_with("traversal ") => {
                let mut fields = rule.split_whitespace().skip(1);
                let limit = fields.next().and_then(|v| v.parse::<u32>().ok());
                let cells: Option<std::collections::BTreeSet<_>> = fields
                    .map(|pair| {
                        let (x, y) = pair.split_once(',')?;
                        Some(genesis::agent::Position {
                            x: x.parse().ok()?,
                            y: y.parse().ok()?,
                        })
                    })
                    .collect();
                let ok = limit
                    .zip(cells)
                    .is_some_and(|(l, c)| sim.set_traversal(l, c));
                writeln!(output, "{}", ok)?;
                output.flush()?;
                continue;
            }
            "snapshot" => {}
            action if action.starts_with("sow ") || action.starts_with("pick ") => {
                let fields: Vec<_> = action.split_whitespace().collect();
                let ok = (|| {
                    let at = genesis::agent::Position {
                        x: fields.get(1)?.parse().ok()?,
                        y: fields.get(2)?.parse().ok()?,
                    };
                    Some(match fields.as_slice() {
                        ["sow", _, _, first, repeat, count] => sim.sow(
                            at,
                            genesis::agriculture::Schedule {
                                first: first.parse().ok()?,
                                repeat: repeat.parse().ok()?,
                                yield_count: count.parse().ok()?,
                            },
                        ),
                        ["pick", _, _, n] => sim.pick_fruit(at, n.parse().ok()?),
                        _ => false,
                    })
                })()
                .unwrap_or(false);
                writeln!(output, "{}", ok)?;
                output.flush()?;
                continue;
            }
            pick if pick.starts_with("berry ") => {
                let mut values = pick[6..].split_whitespace();
                let taken = match (values.next(), values.next(), values.next()) {
                    (Some(x), Some(y), None) => match (x.parse(), y.parse()) {
                        (Ok(x), Ok(y)) => sim.take_berry(genesis::agent::Position { x, y }),
                        _ => false,
                    },
                    _ => false,
                };
                writeln!(output, "{{\"taken\":{taken}}}")?;
                output.flush()?;
                continue;
            }
            "tick" | "game-tick" => {
                if let Some(tick) = sim.tick() {
                    metrics = Some(tick);
                }
            }
            explore if explore.starts_with("explore ") || explore.starts_with("stream ") => {
                let coordinates: Vec<_> = explore.split_whitespace().skip(1).collect();
                let parsed =
                    coordinates
                        .as_slice()
                        .try_into()
                        .ok()
                        .and_then(|[x, y]: [&str; 2]| {
                            Some((x.parse::<i32>().ok()?, y.parse::<i32>().ok()?))
                        });
                let Some((x, y)) = parsed else {
                    writeln!(output, "{{\"error\":\"Invalid chunk coordinates\"}}")?;
                    output.flush()?;
                    continue;
                };
                if explore.starts_with("stream") {
                    only = Some(ChunkCoord { x, y });
                }
                if let Err(error) = sim.discover_chunk(ChunkCoord { x, y }) {
                    writeln!(output, "{{\"error\":{error:?}}}")?;
                    output.flush()?;
                    continue;
                }
            }
            "inspect none" => {
                selected = None;
            }
            inspect if inspect.starts_with("inspect ") => {
                selected = inspect[8..]
                    .parse::<u64>()
                    .ok()
                    .filter(|id| sim.agents().iter().any(|agent| agent.id == *id));
            }
            reset if reset.starts_with("config ") => {
                match Config::default()
                    .with_options(&reset[7..])
                    .and_then(Simulation::try_new)
                {
                    Ok(next) => {
                        sim = next;
                        metrics = None;
                    }
                    Err(error) => {
                        // Debug formatting quotes and escapes these configuration messages.
                        writeln!(output, "{{\"error\":{error:?}}}")?;
                        output.flush()?;
                        continue;
                    }
                }
            }
            reset if reset.starts_with("seed ") => match reset[5..].parse::<u64>() {
                Ok(seed) => {
                    sim = Simulation::new(Config {
                        seed,
                        ticks: u64::MAX,
                        ..Config::default()
                    });
                    metrics = None;
                }
                Err(_) => {
                    writeln!(output, "{{\"error\":\"Invalid seed\"}}")?;
                    output.flush()?;
                    continue;
                }
            },
            _ => {
                writeln!(output, "{{\"error\":\"Unknown command\"}}")?;
                output.flush()?;
                continue;
            }
        }
        snapshot(
            &mut output,
            &sim,
            metrics.as_ref(),
            selected,
            line != "game-tick",
            only,
        )?;
        output.flush()?;
    }
    Ok(sim)
}

fn main() -> io::Result<()> {
    serve(io::stdin().lock(), io::BufWriter::new(io::stdout().lock()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn viewer_commands_match_headless_state_and_inspection_is_read_only() {
        verify_replay("seed=71 ticks=64", 1);
    }

    #[test]
    fn expandable_viewer_inspection_cannot_generate_chunks() {
        verify_replay("seed=71 ticks=64 expandable=1 chunk_budget=5", 5);
    }

    #[test]
    fn selected_agent_snapshot_exposes_only_its_observed_memory_and_route() {
        let input =
            b"config seed=71 ticks=3 population=1 policy=memory\ninspect 0\nsnapshot\ntick\n";
        let mut output = Vec::new();
        let sim = serve(input.as_slice(), &mut output).unwrap();
        let lines: Vec<_> = String::from_utf8(output)
            .unwrap()
            .lines()
            .map(str::to_owned)
            .collect();
        assert!(lines[1].contains("\"memory\":["));
        assert!(lines[1].contains("\"rationale\":"));
        assert!(lines[2].contains("\"route\":["));
        assert_eq!(sim.completed_ticks(), 1);
    }

    fn verify_replay(config_text: &str, expected_chunks: usize) {
        let mut script = format!("config {config_text}\nsnapshot\n");
        let mut plain = format!("config {config_text}\n");
        let mut headless = Simulation::new(Config::default().with_options(config_text).unwrap());
        for _ in 0..64 {
            script.push_str("tick\nsnapshot\nsnapshot\n");
            plain.push_str("tick\n");
            headless.tick().unwrap();
        }
        let mut inspected = Vec::new();
        let viewer = serve(script.as_bytes(), &mut inspected).unwrap();
        assert_eq!(viewer, headless);
        assert_eq!(viewer.world().chunk_count(), expected_chunks);
        assert_eq!(viewer, serve(plain.as_bytes(), io::sink()).unwrap());
        let inspected = String::from_utf8(inspected).unwrap();
        let snapshots: Vec<_> = inspected.lines().collect();
        assert_eq!(snapshots[0], snapshots[1]);
        for chunk in snapshots[2..].as_chunks::<3>().0 {
            assert_eq!(chunk[0], chunk[1]);
            assert_eq!(chunk[1], chunk[2]);
        }
    }
}
