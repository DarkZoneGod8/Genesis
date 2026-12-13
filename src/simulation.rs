use std::io::{self, Write};

use crate::World;
use crate::agent::{
    Agent, Position, food_phases, movement_intentions, resolve_moves, spawn_population,
};

pub use crate::config::Config;

#[derive(Debug, PartialEq, Eq)]
pub struct Simulation {
    last_moves: Vec<Movement>,
    config: Config,
    world: World,
    agents: Vec<Agent>,
    completed_ticks: u64,
    movement_rng: u64,
    cumulative_deaths: usize,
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
    pub environmental_food: u32,
    pub agent_food: u64,
    pub food_regenerated: u32,
    pub food_harvested: u64,
    pub food_consumed: u64,
    pub deaths: usize,
    pub cumulative_deaths: usize,
    pub successful_movements: usize,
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
        let world = World::landscape(config.seed, config.landscape);
        let mut agents = spawn_population(&world, config.seed, config.population);
        for agent in &mut agents {
            agent.food = config.initial_food;
            agent.vision = config.vision;
            agent.metabolism = config.metabolism;
        }
        Ok(Self {
            config,
            last_moves: Vec::new(),
            world,
            agents,
            completed_ticks: 0,
            movement_rng: config.seed ^ 0x4d4f_5645_0000_0001,
            cumulative_deaths: 0,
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

    pub fn completed_ticks(&self) -> u64 {
        self.completed_ticks
    }

    pub fn last_moves(&self) -> &[Movement] {
        &self.last_moves
    }

    pub fn tick(&mut self) -> Option<Metrics> {
        if self.completed_ticks == self.config.ticks {
            return None;
        }
        let food_regenerated = self.world.regrow_at_rate(self.config.regeneration);
        let intentions = movement_intentions(&self.agents, &self.world);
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
        for (movement, agent) in self.last_moves.iter_mut().zip(&self.agents) {
            movement.resolved = agent.position();
        }
        let food = food_phases(&mut self.world, &mut self.agents, self.config.harvest);
        self.cumulative_deaths += food.deaths;

        let metrics = Metrics {
            tick: self.completed_ticks + 1,
            living_population: self.agents.len(),
            environmental_food: self.world.total_food(),
            agent_food: self.agents.iter().map(|agent| u64::from(agent.food)).sum(),
            food_regenerated,
            food_harvested: food.harvested,
            food_consumed: food.consumed,
            deaths: food.deaths,
            cumulative_deaths: self.cumulative_deaths,
            successful_movements,
        };
        self.completed_ticks = metrics.tick;
        Some(metrics)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
                assert!(first.world.tile(position.x, position.y).is_some());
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
        let mut environmental = u64::from(capacity);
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
                u64::from(metrics.environmental_food) + metrics.food_harvested,
                environmental + u64::from(metrics.food_regenerated)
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
            environmental = u64::from(metrics.environmental_food);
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
