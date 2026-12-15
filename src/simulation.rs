use std::io::{self, Write};

use crate::agent::{
    Agent, Lifecycle, Position, food_phases, resolve_moves, spawn_on_passable, spawn_population,
};
use crate::cognition::{DecisionStats, Policy};
use crate::{World, chunks::locate, demography::Reproduction};

pub use crate::config::Config;

#[derive(Debug, PartialEq, Eq)]
pub struct Simulation {
    last_moves: Vec<Movement>,
    config: Config,
    world: World,
    agents: Vec<Agent>,
    completed_ticks: u64,
    movement_rng: u64,
    cumulative_deaths: u64,
    reproduction: Reproduction,
    initial_food: u64,
    initial_capacity: u64,
    unique_observed: std::collections::BTreeSet<Position>,
    unique_visited: std::collections::BTreeSet<Position>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Movement {
    pub id: u64,
    pub from: Position,
    pub intended: Position,
    pub resolved: Position,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Metrics {
    pub tick: u64,
    pub living_population: usize,
    pub environmental_food: u64,
    pub agent_food: u64,
    pub food_regenerated: u64,
    pub food_harvested: u64,
    pub food_consumed: u64,
    pub deaths: usize,
    pub starvation_deaths: usize,
    pub old_age_deaths: usize,
    pub death_food_discarded: u64,
    pub cumulative_deaths: u64,
    pub births: usize,
    pub cumulative_births: u64,
    pub reproduction_cost: u64,
    pub reproduction_transfer: u64,
    pub max_generation: u64,
    pub successful_movements: usize,
    pub cross_boundary_movements: usize,
    pub initial_generated_food: u64,
    pub initial_generated_capacity: u64,
    pub new_generated_food: u64,
    pub new_generated_capacity: u64,
    pub generated_chunks: usize,
    pub new_chunks: usize,
    pub generated_area: usize,
    pub terrain_counts: [u64; 7],
    pub passable_area: u64,
    pub memory_entries: usize,
    pub memory_evictions: u64,
    pub exploration_actions: u64,
    pub planning_attempts: u64,
    pub planning_successes: u64,
    pub planning_failures: u64,
    pub search_expansions: u64,
    pub blocked_movements: u64,
    pub unique_observed_locations: usize,
    pub unique_visited_locations: usize,
    pub unique_tracking_capped: bool,
}

impl Metrics {
    pub const CSV_HEADER: &str = "tick,living_population,total_environmental_food,total_agent_food,average_agent_food,food_regenerated,food_harvested,food_consumed,deaths,cumulative_deaths,successful_movements";

    pub fn average_agent_food(&self) -> f64 {
        if self.living_population == 0 {
            return 0.0;
        }
        self.agent_food as f64 / self.living_population as f64
    }

    pub fn write_csv(&self, mut output: impl Write) -> io::Result<()> {
        writeln!(
            output,
            "{},{},{},{},{:.6},{},{},{},{},{},{}",
            self.tick,
            self.living_population,
            self.environmental_food,
            self.agent_food,
            self.average_agent_food(),
            self.food_regenerated,
            self.food_harvested,
            self.food_consumed,
            self.deaths,
            self.cumulative_deaths,
            self.successful_movements,
        )
    }
}

impl Simulation {
    pub fn new(config: Config) -> Self {
        Self::try_new(config).expect("valid simulation configuration")
    }

    pub fn try_new(config: Config) -> Result<Self, String> {
        let config = config.validate()?;
        let mut world = World::landscape(config.seed, config.landscape);
        if config.terrain {
            world.generate_terrain_origin(config.seed, config);
        }
        let mut agents = if config.terrain {
            spawn_on_passable(&world, config.seed, config.population)?
        } else {
            spawn_population(&world, config.seed, config.population)
        };
        for agent in &mut agents {
            agent.food = config.initial_food;
            agent.vision = config.vision;
            agent.metabolism = config.metabolism;
            agent.lifecycle = config.demographics.then_some(Lifecycle {
                age: config.initial_age,
                lifespan: config.lifespan,
                maturity: config.maturity,
                generation: 0,
                parent: None,
            });
        }
        let unique_visited = if config.cognition != Policy::Greedy || config.cognitive_metrics {
            agents.iter().map(Agent::position).collect()
        } else {
            std::collections::BTreeSet::new()
        };
        Ok(Self {
            config,
            last_moves: Vec::new(),
            initial_food: world.total_food(),
            initial_capacity: world.total_capacity(),
            unique_observed: std::collections::BTreeSet::new(),
            unique_visited,
            world,
            agents,
            completed_ticks: 0,
            movement_rng: config.seed ^ 0x4d4f_5645_0000_0001,
            cumulative_deaths: 0,
            reproduction: Reproduction::new(config),
        })
    }

    pub fn config(&self) -> Config {
        self.config
    }

    pub fn world(&self) -> &World {
        &self.world
    }

    pub fn agents(&self) -> &[Agent] {
        &self.agents
    }

    /// Called only after the game session validates reach and inventory space.
    pub fn take_berry(&mut self, position: Position) -> bool {
        self.world.passable_at(position)
            && !self.world.plants.contains_key(&position)
            && self.world.harvest(position, 1) == 1
    }

    pub fn sow(&mut self, at: Position, schedule: crate::agriculture::Schedule) -> bool {
        self.world.climb.is_some() && self.world.sow(at, schedule)
    }

    pub fn pick_fruit(&mut self, at: Position, expected: u32) -> bool {
        if expected == 0 || self.world.plants.get(&at).map(|p| p.fruit()) != Some(expected) {
            return false;
        }
        self.world.harvest(at, expected) == expected
    }

    pub fn set_traversal(
        &mut self,
        limit: u32,
        obstacles: std::collections::BTreeSet<Position>,
    ) -> bool {
        if self
            .agents
            .iter()
            .any(|a| obstacles.contains(&a.position()))
        {
            return false;
        }
        let initializing = self.world.climb.is_none() && self.completed_ticks == 0;
        self.world.climb = Some(limit);
        if initializing {
            // Only choose alternate founder sites before the first gameplay tick.
            let world = &self.world;
            let exits = |p: Position| {
                [(1, 0), (-1, 0), (0, 1), (0, -1)]
                    .into_iter()
                    .any(|(dx, dy)| {
                        let q = Position {
                            x: p.x + dx,
                            y: p.y + dy,
                        };
                        world.can_step(p, q) && world.can_step(q, p)
                    })
            };
            let mut used: std::collections::BTreeSet<_> =
                self.agents.iter().map(Agent::position).collect();
            for agent in &mut self.agents {
                let p = agent.position();
                if exits(p) {
                    continue;
                }
                let candidate = (-3_i32..=3)
                    .flat_map(|dx| (-3_i32..=3).map(move |dy| (dx, dy)))
                    .filter(|(dx, dy)| dx.abs() + dy.abs() <= 3)
                    .map(|(dx, dy)| Position {
                        x: p.x + dx,
                        y: p.y + dy,
                    })
                    .filter(|q| !used.contains(q) && world.passable_at(*q) && exits(*q))
                    .min_by_key(|q| q.x.abs_diff(p.x) + q.y.abs_diff(p.y));
                if let Some(q) = candidate {
                    used.remove(&p);
                    used.insert(q);
                    agent.position = q;
                }
            }
            if !self.unique_visited.is_empty() {
                self.unique_visited = used;
            }
        }
        self.world.obstacles = obstacles;
        true
    }

    pub fn completed_ticks(&self) -> u64 {
        self.completed_ticks
    }

    pub fn last_moves(&self) -> &[Movement] {
        &self.last_moves
    }

    /// Generate one explicitly discovered chunk for a player exploration request.
    /// This does not advance a tick or alter agents, their memories, or movement RNG.
    pub fn discover_chunk(&mut self, coord: crate::chunks::ChunkCoord) -> Result<bool, String> {
        if !self.config.expandable {
            return Err("player exploration requires expandable=1".into());
        }
        if self.world.contains_chunk(coord) {
            return Ok(false);
        }
        if self.world.chunk_count() >= self.config.chunk_budget {
            return Err("world chunk budget reached".into());
        }
        let generated = self
            .world
            .generate_configured(self.config.seed, coord, self.config);
        Ok(generated.chunks > 0)
    }

    pub fn tick(&mut self) -> Option<Metrics> {
        if self.completed_ticks == self.config.ticks {
            return None;
        }
        let generated = if self.config.expandable && self.world.climb.is_none() {
            self.world.prepare_configured(self.config, &self.agents)
        } else {
            Default::default()
        };
        let food_regenerated = self.world.regrow_at_rate(self.config.regeneration);
        let policy = self.config.cognition;
        let mut cognitive_tick = DecisionStats::default();
        let track_cognition = policy != Policy::Greedy || self.config.cognitive_metrics;
        if policy != Policy::Greedy {
            let occupied: std::collections::BTreeSet<_> =
                self.agents.iter().map(Agent::position).collect();
            for agent in &mut self.agents {
                let stats = crate::cognition::decide_with_occupancy(
                    agent,
                    &self.world,
                    policy,
                    self.completed_ticks + 1,
                    crate::cognition::PlanningLimits {
                        memory_capacity: self.config.memory_capacity,
                        depth: self.config.planning_depth,
                        expansions: self.config.planning_expansions,
                    },
                    &occupied,
                );
                cognitive_tick.evictions += stats.evictions;
                cognitive_tick.observed += stats.observed;
                cognitive_tick.planning_attempts += stats.planning_attempts;
                cognitive_tick.planning_successes += stats.planning_successes;
                cognitive_tick.planning_failures += stats.planning_failures;
                cognitive_tick.expansions += stats.expansions;
                cognitive_tick.exploration_actions += stats.exploration_actions;
            }
        }
        if track_cognition && self.unique_observed.len() < 100_000 {
            'agents: for agent in &self.agents {
                for observation in agent.sense(&self.world) {
                    if self.unique_observed.len() >= 100_000 {
                        break 'agents;
                    }
                    self.unique_observed.insert(observation.position);
                }
            }
        }
        let intentions: Vec<_> = self
            .agents
            .iter()
            .map(|agent| {
                if policy == Policy::Greedy {
                    agent.propose_move(&self.world)
                } else {
                    crate::cognition::next_step(agent, &self.world)
                }
            })
            .collect();
        self.last_moves.clear();
        self.last_moves.extend(
            self.agents
                .iter()
                .zip(&intentions)
                .map(|(agent, &intended)| Movement {
                    id: agent.id,
                    from: agent.position(),
                    intended,
                    resolved: agent.position(),
                }),
        );
        let successful_movements =
            resolve_moves(&mut self.agents, &intentions, &mut self.movement_rng);
        let mut blocked_this_tick = 0u64;
        for (agent, &intended) in self.agents.iter_mut().zip(&intentions) {
            if agent.position() != intended {
                blocked_this_tick += 1;
                if !agent.cognition.route.is_empty() {
                    agent.cognition.route.clear();
                    agent.cognition.rationale = "route invalidated by blocked movement";
                }
            } else if agent.cognition.route.first() == Some(&agent.position()) {
                agent.cognition.route.remove(0);
            }
            if track_cognition && self.unique_visited.len() < 100_000 {
                self.unique_visited.insert(agent.position());
            }
        }
        for (movement, agent) in self.last_moves.iter_mut().zip(&self.agents) {
            movement.resolved = agent.position();
        }
        let cross_boundary_movements = if self.config.expandable {
            self.last_moves
                .iter()
                .filter(|movement| locate(movement.from).0 != locate(movement.resolved).0)
                .count()
        } else {
            0
        };
        let food = food_phases(&mut self.world, &mut self.agents, self.config.harvest);
        let mut old_age_deaths = 0;
        let mut death_food_discarded = 0;
        if self.config.demographics {
            self.agents.retain_mut(|agent| {
                let life = agent.lifecycle.as_mut().expect("demographic agent");
                life.age += 1;
                if life.age == life.lifespan {
                    old_age_deaths += 1;
                    death_food_discarded += u64::from(agent.food);
                    false
                } else {
                    true
                }
            });
        }
        let deaths = food.deaths + old_age_deaths;
        self.cumulative_deaths += deaths as u64;
        let births = self
            .reproduction
            .apply(&mut self.agents, &self.world, self.config);

        let metrics = Metrics {
            tick: self.completed_ticks + 1,
            living_population: self.agents.len(),
            environmental_food: self.world.total_food(),
            agent_food: self.agents.iter().map(|agent| u64::from(agent.food)).sum(),
            food_regenerated,
            food_harvested: food.harvested,
            food_consumed: food.consumed,
            deaths,
            starvation_deaths: food.deaths,
            old_age_deaths,
            death_food_discarded,
            cumulative_deaths: self.cumulative_deaths,
            births: births.count,
            cumulative_births: self.reproduction.births,
            reproduction_cost: births.incurred_cost,
            reproduction_transfer: births.transferred_food,
            max_generation: self.reproduction.max_generation,
            successful_movements,
            cross_boundary_movements,
            initial_generated_food: self.initial_food,
            initial_generated_capacity: self.initial_capacity,
            new_generated_food: generated.food,
            new_generated_capacity: generated.capacity,
            generated_chunks: self.world.chunk_count(),
            new_chunks: generated.chunks,
            generated_area: self.world.generated_area(),
            terrain_counts: self.world.terrain_counts(),
            passable_area: self.world.passable_area(),
            memory_entries: self
                .agents
                .iter()
                .map(|agent| agent.cognition.memory.len())
                .sum(),
            memory_evictions: cognitive_tick.evictions,
            exploration_actions: cognitive_tick.exploration_actions,
            planning_attempts: cognitive_tick.planning_attempts,
            planning_successes: cognitive_tick.planning_successes,
            planning_failures: cognitive_tick.planning_failures,
            search_expansions: cognitive_tick.expansions,
            blocked_movements: blocked_this_tick,
            unique_observed_locations: self.unique_observed.len(),
            unique_visited_locations: self.unique_visited.len(),
            unique_tracking_capped: self.unique_observed.len() >= 100_000
                || self.unique_visited.len() >= 100_000,
        };
        self.completed_ticks = metrics.tick;
        Some(metrics)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_player_discovery_is_deterministic_and_tick_neutral() {
        let config = Config::default()
            .with_options("seed=17 ticks=20 terrain=1 terrain_version=2 expandable=1 chunk_budget=3 population=0")
            .unwrap();
        let mut first = Simulation::new(config);
        let mut replay = Simulation::new(config);
        let origin_agents: Vec<_> = first
            .agents
            .iter()
            .map(|agent| (agent.id, agent.position()))
            .collect();
        let chunk = crate::chunks::ChunkCoord { x: -1, y: 0 };

        assert!(first.discover_chunk(chunk).unwrap());
        assert!(replay.discover_chunk(chunk).unwrap());
        assert_eq!(first, replay);
        assert_eq!(first.completed_ticks(), 0);
        assert_eq!(
            first
                .agents
                .iter()
                .map(|agent| (agent.id, agent.position()))
                .collect::<Vec<_>>(),
            origin_agents
        );
        assert!(!first.discover_chunk(chunk).unwrap());
        assert_eq!(first.world.chunk_count(), 2);
        assert!(first.world.tile_at(Position { x: -1, y: 0 }).is_some());

        assert!(first.tick().is_some());
        assert!(replay.tick().is_some());
        assert_eq!(first.agents, replay.agents);
    }

    #[test]
    fn explicit_player_discovery_obeys_expandable_world_budget() {
        let fixed = Config::default().with_options("population=0").unwrap();
        let mut fixed = Simulation::new(fixed);
        assert!(
            fixed
                .discover_chunk(crate::chunks::ChunkCoord { x: 1, y: 0 })
                .is_err()
        );

        let limited = Config::default()
            .with_options("population=0 expandable=1 chunk_budget=1")
            .unwrap();
        let mut limited = Simulation::new(limited);
        assert!(
            limited
                .discover_chunk(crate::chunks::ChunkCoord { x: 1, y: 0 })
                .is_err()
        );
    }

    #[test]
    fn deterministic_multi_tick_replay_preserves_occupancy() {
        let config = Config {
            seed: 42,
            ticks: 128,
            ..Config::default()
        };
        let mut first = Simulation::new(config);
        let mut second = Simulation::new(config);
        for tick in 1..=config.ticks {
            let metrics = first.tick().unwrap();
            assert_eq!(metrics.tick, tick);
            assert_eq!(Some(metrics), second.tick());
            assert_eq!(first, second);
            let mut occupied = std::collections::BTreeSet::new();
            for agent in &first.agents {
                let position = agent.position();
                assert!(first.world.tile_at(position).is_some());
                assert!(first.world.passable_at(position));
                assert!(occupied.insert((position.x, position.y)));
            }
        }
        assert!(first.tick().is_none());
        assert_eq!(first, second);
    }

    #[test]
    fn consecutive_ticks_balance_food_and_regenerate_only_missing_stock() {
        let mut sim = Simulation::new(Config {
            seed: 42,
            ticks: 32,
            ..Config::default()
        });
        let capacity = sim.world.total_food();
        let mut environmental = capacity;
        let mut carried = 1_000;
        for _ in 0..32 {
            let eligible = sim
                .world
                .rows
                .iter()
                .flatten()
                .filter(|tile| tile.food < tile.capacity)
                .count();
            let metrics = sim.tick().unwrap();
            assert_eq!(metrics.food_regenerated as usize, eligible);
            assert_eq!(
                metrics.environmental_food + metrics.food_harvested,
                environmental + metrics.food_regenerated
            );
            assert_eq!(
                metrics.agent_food + metrics.food_consumed,
                carried + metrics.food_harvested
            );
            assert!(
                sim.world
                    .rows
                    .iter()
                    .flatten()
                    .all(|tile| tile.food <= tile.capacity)
            );
            environmental = metrics.environmental_food;
            carried = metrics.agent_food;
        }
    }

    #[test]
    fn death_is_counted_once_and_ticks_continue_after_extinction() {
        let mut sim = Simulation::new(Config {
            seed: 42,
            ticks: 2,
            ..Config::default()
        });
        sim.world.rows.iter_mut().flatten().for_each(|tile| {
            *tile = crate::Tile {
                food: 0,
                capacity: 0,
                elevation: 0,
                moisture: 0,
                terrain: crate::Terrain::Grassland,
            }
        });
        let mut agent = Agent::new(0, crate::agent::Position { x: 0, y: 0 }, &sim.world).unwrap();
        agent.food = 0;
        sim.agents = vec![agent];

        let first = sim.tick().unwrap();
        let second = sim.tick().unwrap();
        assert_eq!(
            (
                first.living_population,
                first.deaths,
                first.cumulative_deaths
            ),
            (0, 1, 1)
        );
        assert_eq!(
            (
                second.living_population,
                second.deaths,
                second.cumulative_deaths
            ),
            (0, 0, 1)
        );
        assert_eq!(second.average_agent_food(), 0.0);
        assert!(sim.tick().is_none());
    }

    #[test]
    fn zero_tick_run_has_no_metrics() {
        assert!(
            Simulation::new(Config {
                seed: 42,
                ticks: 0,
                ..Config::default()
            })
            .tick()
            .is_none()
        );
    }
}

#[cfg(test)]
mod configured_tests {
    use super::*;

    #[test]
    fn configured_runs_replay_and_landscapes_share_placement() {
        let config = Config::default().with_options(
            "seed=81 ticks=30 population=30 initial_food=2 vision=4 metabolism=2 harvest=2 regeneration=2 landscape=clustered"
        ).unwrap();
        let mut a = Simulation::try_new(config).unwrap();
        let mut b = Simulation::try_new(config).unwrap();
        let dispersed = Simulation::new(Config {
            landscape: crate::landscape::Landscape::Dispersed,
            ..config
        });
        assert_eq!(a.agents(), dispersed.agents());
        assert_eq!(a.agents()[0].food, 2);
        assert_eq!(a.agents()[0].vision, 4);
        assert_eq!(a.agents()[0].metabolism, 2);
        for _ in 0..30 {
            assert_eq!(a.tick(), b.tick());
            assert_eq!(a, b);
        }
        assert!(a.tick().is_none());
    }
}

#[cfg(test)]
mod lifecycle_tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn old_age_after_metabolism_discards_remaining_inventory() {
        let config = Config::default()
            .with_options("ticks=3 population=1 demographics=1 maturity=1 lifespan=2 harvest=0")
            .unwrap();
        let mut sim = Simulation::new(config);
        let one = sim.tick().unwrap();
        assert_eq!(one.old_age_deaths, 0);
        assert_eq!(sim.agents()[0].lifecycle.unwrap().age, 1);
        let two = sim.tick().unwrap();
        assert_eq!(
            (
                two.starvation_deaths,
                two.old_age_deaths,
                two.death_food_discarded
            ),
            (0, 1, 8)
        );
        assert_eq!(
            (
                two.food_consumed,
                two.living_population,
                two.cumulative_deaths
            ),
            (1, 0, 1)
        );
    }

    #[test]
    fn starvation_takes_precedence_when_both_death_causes_apply() {
        let mut sim = Simulation::new(
            Config::default()
                .with_options(
                    "population=1 demographics=1 lifespan=1 maturity=0 harvest=0 initial_food=0",
                )
                .unwrap(),
        );
        let m = sim.tick().unwrap();
        assert_eq!(
            (
                m.starvation_deaths,
                m.old_age_deaths,
                m.death_food_discarded
            ),
            (1, 0, 0)
        );
    }

    #[test]
    fn multi_generation_replay_balances_food_population_and_newborn_actions() {
        let config = Config::default().with_options(
            "ticks=24 population=2 demographics=1 reproduction=1 initial_food=10 lifespan=7 maturity=1 birth_interval=2 birth_cost=1 offspring_food=2 mutation_per_mille=1000"
        ).unwrap();
        let (mut a, mut b) = (Simulation::new(config), Simulation::new(config));
        let mut seen = BTreeSet::from([0, 1]);
        let mut last_id = 1;
        let mut generation = 0;
        for _ in 0..config.ticks {
            let before_population = a.agents().len();
            let before_food = a.world().total_food()
                + a.agents()
                    .iter()
                    .map(|agent| u64::from(agent.food))
                    .sum::<u64>();
            let tick = a.tick().unwrap();
            assert_eq!(Some(&tick), b.tick().as_ref());
            assert_eq!(a, b);
            assert_eq!(
                tick.living_population + tick.deaths,
                before_population + tick.births
            );
            assert_eq!(
                tick.environmental_food
                    + tick.agent_food
                    + tick.food_consumed
                    + tick.reproduction_cost
                    + tick.death_food_discarded,
                before_food + tick.food_regenerated
            );
            assert_eq!(tick.reproduction_transfer, 2 * tick.births as u64);
            let mut occupied = BTreeSet::new();
            for agent in a.agents() {
                let pos = agent.position();
                assert!(occupied.insert((pos.x, pos.y)));
                let life = agent.lifecycle.unwrap();
                if life.age == 0 {
                    assert!(agent.id > last_id);
                    last_id = agent.id;
                    assert!(seen.insert(agent.id));
                    assert!(seen.contains(&life.parent.unwrap()));
                    assert_eq!(agent.food, 2);
                    assert!(
                        !a.last_moves()
                            .iter()
                            .any(|movement| movement.id == agent.id)
                    );
                }
            }
            generation = tick.max_generation;
        }
        assert!(generation > 1);
    }
}

#[cfg(test)]
mod terrain_tests {
    use super::*;
    use crate::Terrain;

    #[test]
    fn terrain_founders_are_unique_and_population_shortage_is_explicit() {
        let config = Config::default()
            .with_options("terrain=1 population=100 ticks=4")
            .unwrap();
        let sim = Simulation::try_new(config).unwrap();
        let positions: std::collections::BTreeSet<_> = sim
            .agents()
            .iter()
            .map(|agent| {
                let p = agent.position();
                assert!(sim.world().passable_at(p));
                (p.x, p.y)
            })
            .collect();
        assert_eq!(positions.len(), 100);
        let error = Simulation::try_new(
            Config::default()
                .with_options("terrain=1 sea_level=9000 population=1 ticks=0")
                .unwrap(),
        )
        .unwrap_err();
        assert!(error.contains("passable tiles"));
    }

    #[test]
    fn terrain_runs_replay_and_keep_food_accounting_closed() {
        let config = Config::default()
            .with_options("terrain=1 expandable=1 chunk_budget=6 population=40 ticks=35")
            .unwrap();
        let (mut a, mut b) = (
            Simulation::try_new(config).unwrap(),
            Simulation::try_new(config).unwrap(),
        );
        for _ in 0..config.ticks {
            let before = a.world().total_food()
                + a.agents()
                    .iter()
                    .map(|agent| u64::from(agent.food))
                    .sum::<u64>();
            let m = a.tick().unwrap();
            assert_eq!(Some(&m), b.tick().as_ref());
            assert_eq!(a, b);
            assert_eq!(
                m.terrain_counts.iter().sum::<u64>(),
                m.generated_area as u64
            );
            assert_eq!(
                m.passable_area,
                m.terrain_counts[Terrain::Grassland as usize..].iter().sum()
            );
            assert_eq!(
                m.environmental_food
                    + m.agent_food
                    + m.food_consumed
                    + m.reproduction_cost
                    + m.death_food_discarded,
                before + m.food_regenerated + m.new_generated_food
            );
        }
    }
}

#[cfg(test)]
mod cognition_tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn memory_policy_replays_with_bounded_planning_and_preserves_tick_accounting() {
        let config = Config::default().with_options("ticks=40 population=12 policy=memory memory_capacity=32 planning_depth=12 planning_expansions=48 harvest=1 regeneration=1").unwrap();
        let (mut a, mut b) = (Simulation::new(config), Simulation::new(config));
        for _ in 0..config.ticks {
            let opening = a.world.total_food()
                + a.agents
                    .iter()
                    .map(|agent| u64::from(agent.food))
                    .sum::<u64>();
            let metrics = a.tick().unwrap();
            assert_eq!(Some(&metrics), b.tick().as_ref());
            assert_eq!(a, b);
            assert!(metrics.search_expansions <= (config.population * 48) as u64);
            assert!(metrics.memory_entries <= config.population * config.memory_capacity);
            assert!(
                metrics.unique_observed_locations <= 100_000
                    && metrics.unique_visited_locations <= 100_000
            );
            assert_eq!(
                metrics.environmental_food
                    + metrics.agent_food
                    + metrics.food_consumed
                    + metrics.reproduction_cost
                    + metrics.death_food_discarded,
                opening + metrics.food_regenerated
            );
            let mut occupied = BTreeSet::new();
            for agent in &a.agents {
                let position = agent.position();
                assert!(a.world.passable_at(position));
                assert!(occupied.insert((position.x, position.y)));
            }
        }
    }

    #[test]
    fn terrain_movement_and_reproduction_remain_passable_across_generated_chunks() {
        let config=Config::default().with_options("ticks=20 terrain=1 expandable=1 chunk_budget=5 population=30 demographics=1 reproduction=1 maturity=1 birth_interval=1 birth_cost=1 offspring_food=2 lifespan=200").unwrap();
        let mut sim = Simulation::new(config);
        for _ in 0..config.ticks {
            let report = sim.tick().unwrap();
            assert!(report.generated_chunks <= config.chunk_budget);
            let mut occupied = BTreeSet::new();
            for agent in sim.agents() {
                let p = agent.position();
                assert!(sim.world().passable_at(p));
                assert!(occupied.insert((p.x, p.y)));
            }
        }
    }

    #[test]
    fn contested_route_is_resolved_by_existing_rule_and_loser_replans_after_block() {
        let config=Config::default().with_options("ticks=1 population=2 policy=navigate vision=3 initial_food=10 metabolism=0 harvest=0").unwrap();
        let mut sim = Simulation::new(config);
        for tile in sim.world.rows.iter_mut().flatten() {
            tile.food = 0;
            tile.capacity = 0;
        }
        sim.world.rows[1][1].food = 20;
        sim.agents[0].position = Position { x: 0, y: 1 };
        sim.agents[1].position = Position { x: 2, y: 1 };
        let metrics = sim.tick().unwrap();
        assert_eq!(metrics.blocked_movements, 1);
        let loser = sim
            .agents
            .iter()
            .find(|agent| agent.position() != Position { x: 1, y: 1 })
            .unwrap();
        assert!(loser.cognition.route.is_empty());
        assert_eq!(
            loser.cognition.rationale,
            "route invalidated by blocked movement"
        );
    }
}

#[cfg(test)]
mod expandable_tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn expandable_replay_keeps_occupancy_and_accounts_for_generated_food() {
        let config = Config::default().with_options(
            "ticks=30 expandable=1 chunk_budget=6 demographics=1 reproduction=1 maturity=3 birth_interval=4 birth_cost=1 offspring_food=2"
        ).unwrap();
        let (mut a, mut b) = (Simulation::new(config), Simulation::new(config));
        assert_eq!(a.world().chunk_count(), 1);
        let mut capacity = a.world().total_capacity();
        let mut built = 0;
        let mut crossings = 0;
        for _ in 0..config.ticks {
            let opening = a.world().total_food()
                + a.agents()
                    .iter()
                    .map(|agent| u64::from(agent.food))
                    .sum::<u64>();
            let previous_count = a.world().chunk_count();
            let m = a.tick().unwrap();
            assert_eq!(Some(&m), b.tick().as_ref());
            assert_eq!(a, b);
            assert_eq!(
                m.environmental_food
                    + m.agent_food
                    + m.food_consumed
                    + m.reproduction_cost
                    + m.death_food_discarded,
                opening + m.food_regenerated + m.new_generated_food
            );
            capacity += m.new_generated_capacity;
            assert_eq!(a.world().total_capacity(), capacity);
            assert_eq!(m.generated_chunks, previous_count + m.new_chunks);
            assert!(m.generated_chunks <= config.chunk_budget);
            let mut occupied = BTreeSet::new();
            for agent in a.agents() {
                let p = agent.position();
                assert!(occupied.insert((p.x, p.y)));
                assert!(a.world().tile_at(p).is_some());
            }
            built += m.new_chunks;
            crossings += m.cross_boundary_movements;
        }
        assert_eq!(built, config.chunk_budget - 1);
        assert!(crossings > 0);
    }
}
