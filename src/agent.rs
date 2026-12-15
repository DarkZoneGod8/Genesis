use crate::{SIDE, Tile, World};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Position {
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Agent {
    pub id: u64,
    pub(crate) position: Position,
    pub food: u32,
    pub metabolism: u32,
    pub vision: usize,
    pub lifecycle: Option<Lifecycle>,
    pub cognition: crate::cognition::CognitiveState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Lifecycle {
    pub age: u64,
    pub lifespan: u64,
    pub maturity: u64,
    pub generation: u64,
    pub parent: Option<u64>,
}

impl Agent {
    /// Create an agent at a valid position in the baseline world.
    pub fn new(id: u64, position: Position, world: &World) -> Option<Self> {
        world.tile_at(position)?;
        Some(Self {
            id,
            position,
            food: 10,
            metabolism: 1,
            vision: 3,
            lifecycle: None,
            cognition: crate::cognition::CognitiveState::default(),
        })
    }

    pub fn position(&self) -> Position {
        self.position
    }

    /// Prefer more food, then shorter distance, then row-major order.
    /// Take one step toward the target, stepping along x first on diagonals.
    pub fn propose_move(&self, world: &World) -> Position {
        let Position { x, y } = self.position;
        let observations = self.sense(world);
        let target = observations.iter().min_by_key(|observation| {
            let Position { x: tx, y: ty } = observation.position;
            (
                std::cmp::Reverse(observation.tile.food),
                x.abs_diff(tx) + y.abs_diff(ty),
                ty,
                tx,
            )
        });
        let Some(target) = target else {
            return self.position;
        };
        let Position { x: tx, y: ty } = target.position;
        if x != tx {
            let step = Position {
                x: x + if tx > x { 1 } else { -1 },
                y,
            };
            if world.can_step(self.position, step) {
                return step;
            }
        }
        if y != ty {
            let step = Position {
                x,
                y: y + if ty > y { 1 } else { -1 },
            };
            if world.can_step(self.position, step) {
                return step;
            }
        }
        // If a preferred step is blocked, try one visible alternative in gameplay.
        if world.climb.is_some() && target.position != self.position {
            if let Some(alternate) = observations
                .iter()
                .filter(|o| x.abs_diff(o.position.x) + y.abs_diff(o.position.y) == 1)
                .filter(|o| world.can_step(self.position, o.position))
                .max_by_key(|o| o.tile.food)
            {
                return alternate.position;
            }
        }
        self.position
    }

    /// Copy visible tiles in row-major order, including the current tile.
    pub fn sense(&self, world: &World) -> Vec<Observation> {
        let Position { x, y } = self.position;
        let mut observations = Vec::new();
        let vision = self.vision as i32;
        for row in y - vision..=y + vision {
            let reach = vision - (y - row).abs();
            for column in x - reach..=x + reach {
                let position = Position { x: column, y: row };
                if let Some(tile) = world.tile_at(position) {
                    observations.push(Observation {
                        position,
                        tile: *tile,
                    });
                }
            }
        }
        observations
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Observation {
    pub position: Position,
    pub tile: Tile,
}

pub const INITIAL_POPULATION: usize = 100;

/// Place the baseline population on distinct tiles using a partial shuffle.
pub fn spawn_baseline(world: &World, seed: u64) -> Vec<Agent> {
    spawn_population(world, seed, INITIAL_POPULATION)
}

pub(crate) fn spawn_population(world: &World, seed: u64, population: usize) -> Vec<Agent> {
    // Keep placement draws separate from terrain generation.
    let mut state = seed ^ 0x4147_454e_5453_0001;
    let mut tiles: Vec<_> = (0..SIDE * SIDE).collect();
    (0..population)
        .map(|index| {
            let remaining = tiles.len() - index;
            let offset = (crate::splitmix64(&mut state) % remaining as u64) as usize;
            tiles.swap(index, index + offset);
            let tile = tiles[index];
            let position = Position {
                x: (tile % SIDE) as i32,
                y: (tile / SIDE) as i32,
            };
            Agent::new(index as u64, position, world).expect("placement index is inside the world")
        })
        .collect()
}

pub(crate) fn spawn_on_passable(
    world: &World,
    seed: u64,
    population: usize,
) -> Result<Vec<Agent>, String> {
    let mut tiles: Vec<_> = (0..SIDE * SIDE)
        .filter(|&index| {
            world.passable_at(Position {
                x: (index % SIDE) as i32,
                y: (index / SIDE) as i32,
            })
        })
        .collect();
    if population > tiles.len() {
        return Err(format!(
            "terrain origin has {} passable tiles, insufficient for requested founder population {population}",
            tiles.len()
        ));
    }
    let mut state = seed ^ 0x4147_454e_5453_0001;
    let mut agents = Vec::with_capacity(population);
    for index in 0..population {
        let remaining = tiles.len() - index;
        let offset = (crate::splitmix64(&mut state) % remaining as u64) as usize;
        tiles.swap(index, index + offset);
        let tile = tiles[index];
        agents.push(
            Agent::new(
                index as u64,
                Position {
                    x: (tile % SIDE) as i32,
                    y: (tile / SIDE) as i32,
                },
                world,
            )
            .expect("selected passable tile exists"),
        );
    }
    Ok(agents)
}

/// Resolve one synchronous movement phase and return the number of agents moved.
/// The caller supplies a persistent RNG state dedicated to movement.
pub fn move_agents(agents: &mut [Agent], world: &World, rng: &mut u64) -> usize {
    let intentions = movement_intentions(agents, world);
    resolve_moves(agents, &intentions, rng)
}

pub(crate) fn movement_intentions(agents: &[Agent], world: &World) -> Vec<Position> {
    agents
        .iter()
        .map(|agent| agent.propose_move(world))
        .collect()
}

pub(crate) fn resolve_moves(agents: &mut [Agent], intentions: &[Position], rng: &mut u64) -> usize {
    use std::collections::BTreeMap;

    let mut occupants = BTreeMap::new();
    let mut contenders = BTreeMap::<_, Vec<usize>>::new();
    for (index, agent) in agents.iter().enumerate() {
        let origin = (agent.position.y, agent.position.x);
        assert!(
            occupants.insert(origin, index).is_none(),
            "duplicate occupancy"
        );
        let destination = intentions[index];
        if destination != agent.position {
            contenders
                .entry((destination.y, destination.x))
                .or_default()
                .push(index);
        }
    }

    let mut winners = vec![None; agents.len()];
    for (destination, mut candidates) in contenders {
        candidates.sort_unstable_by_key(|&index| agents[index].id);
        let winner = if candidates.len() == 1 {
            candidates[0]
        } else {
            let bound = candidates.len() as u64;
            let threshold = bound.wrapping_neg() % bound;
            let draw = loop {
                let draw = crate::splitmix64(rng);
                if draw >= threshold {
                    break draw;
                }
            };
            candidates[(draw % bound) as usize]
        };
        winners[winner] = Some(destination);
    }

    // Work backward from empty destinations through the chains of winners.
    // Each destination has at most one winner, so a chain cannot branch.
    let incoming: BTreeMap<_, _> = winners
        .iter()
        .enumerate()
        .filter_map(|(index, destination)| destination.map(|tile| (tile, index)))
        .collect();
    let mut accepted = Vec::new();
    for &destination in incoming.keys() {
        if occupants.contains_key(&destination) {
            continue;
        }
        let mut vacancy = destination;
        while let Some(&index) = incoming.get(&vacancy) {
            accepted.push((index, vacancy));
            let origin = agents[index].position;
            vacancy = (origin.y, origin.x);
        }
    }

    for &(index, (y, x)) in &accepted {
        agents[index].position = Position { x, y };
    }
    accepted.len()
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct FoodAccounting {
    pub harvested: u64,
    pub consumed: u64,
    pub deaths: usize,
}

/// Harvest at each agent's final position, then consume food and remove deaths.
pub fn harvest_and_metabolize(world: &mut World, agents: &mut Vec<Agent>) -> FoodAccounting {
    food_phases(world, agents, 3)
}

pub(crate) fn food_phases(
    world: &mut World,
    agents: &mut Vec<Agent>,
    harvest: u32,
) -> FoodAccounting {
    let mut accounting = FoodAccounting::default();
    for agent in agents.iter_mut() {
        let limit = harvest.min(u32::MAX - agent.food);
        let harvested = world.harvest(agent.position, limit);
        agent.food += harvested;
        accounting.harvested += u64::from(harvested);
    }

    agents.retain_mut(|agent| {
        let consumed = agent.food.min(agent.metabolism);
        agent.food -= consumed;
        accounting.consumed += u64::from(consumed);
        let survives = consumed == agent.metabolism;
        accounting.deaths += usize::from(!survives);
        survives
    });
    accounting
}

#[cfg(test)]
mod food_tests {
    use super::*;

    fn agent_on(tile_food: u32, inventory: u32) -> (World, Agent) {
        let mut world = World::seeded(42);
        world.rows[0][0] = Tile {
            food: tile_food,
            capacity: 20,
            elevation: 0,
            moisture: 0,
            terrain: crate::Terrain::Grassland,
        };
        let mut agent = Agent::new(0, Position { x: 0, y: 0 }, &world).unwrap();
        agent.food = inventory;
        (world, agent)
    }

    #[test]
    fn harvest_is_limited_by_the_rate_and_available_food() {
        for (stock, expected) in [(5, 3), (2, 2), (0, 0)] {
            let (mut world, agent) = agent_on(stock, 2);
            let mut agents = vec![agent];
            let report = harvest_and_metabolize(&mut world, &mut agents);
            assert_eq!(report.harvested, u64::from(expected));
            assert_eq!(world.tile(0, 0).unwrap().food, stock - expected);
            assert_eq!(agents[0].food, 2 + expected - 1);
        }
    }

    #[test]
    fn paying_exact_metabolism_survives_but_shortfall_dies() {
        let (mut world, mut starving) = agent_on(0, 1);
        starving.metabolism = 2;
        world.rows[0][1].food = 0;
        let mut survivor = Agent::new(1, Position { x: 1, y: 0 }, &world).unwrap();
        survivor.food = 1;
        let mut agents = vec![starving, survivor];

        let report = harvest_and_metabolize(&mut world, &mut agents);
        assert_eq!(
            report,
            FoodAccounting {
                harvested: 0,
                consumed: 2,
                deaths: 1
            }
        );
        assert_eq!(agents.len(), 1);
        assert_eq!(agents[0].id, 1);
        assert_eq!(agents[0].food, 0);
    }

    #[test]
    fn tick_accounting_balances_world_and_agent_food() {
        let (mut world, fed) = agent_on(5, 2);
        world.rows[0][1].food = 0;
        let mut hungry = Agent::new(1, Position { x: 1, y: 0 }, &world).unwrap();
        hungry.food = 0;
        let mut agents = vec![fed, hungry];
        let world_before = world.total_food();
        let combined_before = world_before + 2;

        let report = harvest_and_metabolize(&mut world, &mut agents);
        let world_after = world.total_food();
        let carried_after: u64 = agents.iter().map(|agent| u64::from(agent.food)).sum();

        assert_eq!(
            report,
            FoodAccounting {
                harvested: 3,
                consumed: 1,
                deaths: 1
            }
        );
        assert_eq!(world_before - world_after, report.harvested);
        assert_eq!(
            world_after + carried_after + report.consumed,
            combined_before
        );
    }
}

#[cfg(test)]
mod movement_tests {
    use super::*;

    fn positions(xs: &[i32]) -> Vec<Position> {
        xs.iter().map(|&x| Position { x, y: 0 }).collect()
    }

    fn agents_at(xs: &[i32]) -> Vec<Agent> {
        let world = World::seeded(42);
        positions(xs)
            .into_iter()
            .enumerate()
            .map(|(id, position)| Agent::new(id as u64, position, &world).unwrap())
            .collect()
    }

    #[test]
    fn seeded_conflict_has_one_winner_independent_of_agent_order() {
        let mut agents = agents_at(&[0, 2]);
        let mut reversed = agents_at(&[0, 2]);
        reversed.reverse();
        let target = positions(&[1, 1]);
        let mut rng = 42;
        let mut reversed_rng = rng;
        assert_eq!(resolve_moves(&mut agents, &target, &mut rng), 1);
        assert_eq!(resolve_moves(&mut reversed, &target, &mut reversed_rng), 1);
        reversed.reverse();
        assert_eq!(agents, reversed);
        assert_eq!(rng, reversed_rng);
        assert_eq!(
            agents.iter().filter(|agent| agent.position.x == 1).count(),
            1
        );
    }

    #[test]
    fn chain_into_empty_tile_moves_together() {
        let mut agents = agents_at(&[0, 1, 2]);
        let targets = positions(&[1, 2, 3]);
        assert_eq!(resolve_moves(&mut agents, &targets, &mut 42), 3);
        assert!(agents.iter().map(Agent::position).eq(targets));
    }

    #[test]
    fn blocked_chain_and_closed_cycles_stay_in_place() {
        let mut agents = agents_at(&[0, 1, 2]);
        assert_eq!(
            resolve_moves(&mut agents, &positions(&[1, 2, 2]), &mut 42),
            0
        );
        assert!(agents.iter().map(Agent::position).eq(positions(&[0, 1, 2])));
        let mut agents = agents_at(&[0, 1]);
        assert_eq!(resolve_moves(&mut agents, &positions(&[1, 0]), &mut 42), 0);
        assert!(agents.iter().map(Agent::position).eq(positions(&[0, 1])));
    }
}
