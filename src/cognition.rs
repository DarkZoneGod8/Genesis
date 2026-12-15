//! Bounded, observation-only spatial memory and route planning.
use std::collections::{BTreeMap, BTreeSet, VecDeque};

use crate::{
    Terrain, World,
    agent::{Agent, Observation, Position},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Policy {
    Greedy,
    Navigate,
    Memory,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PlanningLimits {
    pub memory_capacity: usize,
    pub depth: usize,
    pub expansions: usize,
}

impl Policy {
    pub fn name(self) -> &'static str {
        match self {
            Self::Greedy => "greedy",
            Self::Navigate => "navigate",
            Self::Memory => "memory",
        }
    }
}
impl std::str::FromStr for Policy {
    type Err = String;
    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "greedy" => Ok(Self::Greedy),
            "navigate" => Ok(Self::Navigate),
            "memory" => Ok(Self::Memory),
            _ => Err("policy must be greedy, navigate, or memory".into()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct RememberedLocation {
    pub terrain: Terrain,
    pub passable: bool,
    pub food: u32,
    pub capacity: u32,
    pub observed_tick: u64,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct CognitiveState {
    pub memory: BTreeMap<Position, RememberedLocation>,
    eviction_order: BTreeSet<(u64, i32, i32)>,
    pub target: Option<Position>,
    pub route: Vec<Position>,
    pub rationale: &'static str,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct DecisionStats {
    pub evictions: u64,
    pub observed: usize,
    pub planning_attempts: u64,
    pub planning_successes: u64,
    pub planning_failures: u64,
    pub expansions: u64,
    pub exploration_actions: u64,
}

impl CognitiveState {
    fn learn(
        &mut self,
        observations: &[Observation],
        tick: u64,
        capacity: usize,
        stats: &mut DecisionStats,
    ) {
        for observation in observations {
            stats.observed += 1;
            let tile = observation.tile;
            let value = RememberedLocation {
                terrain: tile.terrain,
                passable: tile.terrain.passable(),
                food: tile.food,
                capacity: tile.capacity,
                observed_tick: tick,
            };
            if let Some(previous) = self.memory.get(&observation.position) {
                self.eviction_order.remove(&(
                    previous.observed_tick,
                    observation.position.y,
                    observation.position.x,
                ));
                self.memory.insert(observation.position, value);
                self.eviction_order
                    .insert((tick, observation.position.y, observation.position.x));
                continue;
            }
            if capacity == 0 {
                continue;
            }
            if self.memory.len() == capacity
                && let Some((seen, y, x)) = self.eviction_order.pop_first()
            {
                let oldest = Position { x, y };
                debug_assert_eq!(
                    self.memory
                        .get(&oldest)
                        .map(|location| location.observed_tick),
                    Some(seen)
                );
                self.memory.remove(&oldest);
                stats.evictions += 1;
            }
            self.memory.insert(observation.position, value);
            self.eviction_order
                .insert((tick, observation.position.y, observation.position.x));
        }
    }
}

/// Observe only the agent's permitted vision, then plan over observed passable tiles.
pub fn decide(
    agent: &mut Agent,
    world: &World,
    policy: Policy,
    tick: u64,
    memory_capacity: usize,
    max_depth: usize,
    max_expansions: usize,
) -> DecisionStats {
    decide_with_occupancy(
        agent,
        world,
        policy,
        tick,
        PlanningLimits {
            memory_capacity,
            depth: max_depth,
            expansions: max_expansions,
        },
        &BTreeSet::new(),
    )
}

pub fn decide_with_occupancy(
    agent: &mut Agent,
    world: &World,
    policy: Policy,
    tick: u64,
    limits: PlanningLimits,
    occupied: &BTreeSet<Position>,
) -> DecisionStats {
    if policy == Policy::Greedy {
        agent.cognition.target = None;
        agent.cognition.route.clear();
        agent.cognition.rationale = "legacy greedy foraging";
        return DecisionStats::default();
    }
    let observations = agent.sense(world);
    let mut stats = DecisionStats::default();
    let mut known = BTreeMap::new();
    for item in &observations {
        known.insert(
            item.position,
            RememberedLocation {
                terrain: item.tile.terrain,
                passable: item.tile.terrain.passable(),
                food: item.tile.food,
                capacity: item.tile.capacity,
                observed_tick: tick,
            },
        );
    }
    if policy == Policy::Memory {
        agent
            .cognition
            .learn(&observations, tick, limits.memory_capacity, &mut stats);
        known.extend(agent.cognition.memory.iter().map(|(&p, &v)| (p, v)));
    }
    let start = agent.position();
    let mut queue = VecDeque::from([start]);
    let mut parent = BTreeMap::<Position, Option<Position>>::from([(start, None)]);
    let mut depth = BTreeMap::from([(start, 0usize)]);
    let mut best_food: Option<(u64, Position)> = None;
    let mut best_frontier: Option<(u64, Position)> = None;
    let mut expansions = 0usize;
    while let Some(position) = queue.pop_front() {
        if expansions >= limits.expansions {
            break;
        }
        expansions += 1;
        let distance = depth[&position];
        if let Some(info) = known.get(&position) {
            if info.passable && info.food > 0 {
                let age = tick.saturating_sub(info.observed_tick);
                // Dynamic stock loses confidence by 2.5% per tick; terrain remains known.
                let estimate = u64::from(info.food) * 1000 / (1000 + age.saturating_mul(25));
                let score = estimate * 1000 / (distance as u64 + 1);
                if best_food.is_none_or(|current| {
                    score > current.0
                        || (score == current.0
                            && (position.y, position.x) < (current.1.y, current.1.x))
                }) {
                    best_food = Some((score, position));
                }
            }
            if policy == Policy::Memory && info.passable && distance > 0 {
                let frontier = neighbors(position)
                    .into_iter()
                    .flatten()
                    .any(|p| !known.contains_key(&p));
                if frontier {
                    let score = 1000 / (distance as u64 + 1);
                    if best_frontier.is_none_or(|current| {
                        score > current.0
                            || (score == current.0
                                && (position.y, position.x) < (current.1.y, current.1.x))
                    }) {
                        best_frontier = Some((score, position));
                    }
                }
            }
        }
        if distance >= limits.depth {
            continue;
        }
        for next in neighbors(position).into_iter().flatten() {
            if parent.contains_key(&next) || !known.get(&next).is_some_and(|cell| cell.passable) {
                continue;
            }
            let within_vision =
                (start.x.abs_diff(next.x) + start.y.abs_diff(next.y)) as usize <= agent.vision;
            if within_vision && world.climb.is_some() && !world.can_step(position, next) {
                continue;
            }
            if next != start && within_vision && occupied.contains(&next) {
                continue;
            }
            parent.insert(next, Some(position));
            depth.insert(next, distance + 1);
            queue.push_back(next);
        }
    }
    stats.expansions = expansions as u64;
    stats.planning_attempts = 1;
    let hungry = agent.food <= agent.metabolism.saturating_add(1);
    let target = if let Some((score, tile)) = best_food.filter(|(score, _)| *score > 0) {
        let food_distance = depth.get(&tile).copied().unwrap_or(usize::MAX);
        let explore = policy == Policy::Memory
            && hungry
            && best_frontier.is_some_and(|(frontier_score, _)| {
                frontier_score > score && food_distance > agent.vision
            });
        if explore {
            best_frontier.map(|(_, p)| (p, "seeking observed frontier"))
        } else {
            Some((
                tile,
                if food_distance == 0 {
                    "harvesting remembered local food"
                } else {
                    "routing to remembered food"
                },
            ))
        }
    } else {
        (policy == Policy::Memory && hungry)
            .then(|| best_frontier.map(|(_, p)| (p, "seeking observed frontier")))
            .flatten()
    };
    let Some((goal, rationale)) = target else {
        agent.cognition.target = None;
        agent.cognition.route.clear();
        agent.cognition.rationale = "no reachable observed target";
        stats.planning_failures = 1;
        return stats;
    };
    let mut route = Vec::new();
    let mut cursor = goal;
    while cursor != start {
        route.push(cursor);
        let Some(Some(previous)) = parent.get(&cursor) else {
            break;
        };
        cursor = *previous;
    }
    route.reverse();
    if !route.is_empty() {
        stats.planning_successes = 1;
    }
    if rationale == "seeking observed frontier" {
        stats.exploration_actions = 1;
    }
    agent.cognition.target = Some(goal);
    agent.cognition.route = route;
    agent.cognition.rationale = rationale;
    stats
}

fn neighbors(p: Position) -> [Option<Position>; 4] {
    [
        p.y.checked_sub(1).map(|y| Position { x: p.x, y }),
        p.x.checked_sub(1).map(|x| Position { x, y: p.y }),
        p.x.checked_add(1).map(|x| Position { x, y: p.y }),
        p.y.checked_add(1).map(|y| Position { x: p.x, y }),
    ]
}

/// Return the first cardinal step on the current bounded route; unknown tiles are excluded.
pub fn next_step(agent: &Agent, world: &World) -> Position {
    agent
        .cognition
        .route
        .first()
        .copied()
        .filter(|p| world.can_step(agent.position(), *p))
        .unwrap_or(agent.position())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        Tile, World,
        agent::{Agent, Position},
    };
    fn p(x: i32, y: i32) -> Position {
        Position { x, y }
    }
    #[test]
    fn memory_learns_only_visible_tiles_and_evicts_oldest_deterministically() {
        let world = World::seeded(7);
        let mut agent = Agent::new(1, p(2, 2), &world).unwrap();
        agent.vision = 0;
        decide(&mut agent, &world, Policy::Memory, 1, 1, 10, 10);
        assert_eq!(agent.cognition.memory.len(), 1);
        assert!(agent.cognition.memory.contains_key(&p(2, 2)));
        assert!(!agent.cognition.memory.contains_key(&p(3, 2)));
        agent.position = p(3, 2);
        let result = decide(&mut agent, &world, Policy::Memory, 2, 1, 10, 10);
        assert_eq!(result.evictions, 1);
        assert!(agent.cognition.memory.contains_key(&p(3, 2)));
    }
    #[test]
    fn gameplay_planner_avoids_cliffs_and_structures() {
        let mut world = World::seeded(1);
        world.climb = Some(80);
        for tile in world.rows.iter_mut().flatten() {
            tile.food = 0;
            tile.elevation = 1000;
        }
        world.rows[2][4].food = 20;
        world.rows[2][2].elevation = 2000;
        world.obstacles.insert(p(2, 1));
        let mut agent = Agent::new(1, p(0, 2), &world).unwrap();
        agent.vision = 10;
        decide(&mut agent, &world, Policy::Navigate, 1, 0, 30, 200);
        assert_eq!(agent.cognition.target, Some(p(4, 2)));
        assert!(agent.cognition.route.contains(&p(2, 3)));
        assert!(!agent.cognition.route.contains(&p(2, 2)));
        assert!(!agent.cognition.route.contains(&p(2, 1)));
    }

    #[test]
    fn navigation_routes_around_an_observed_barrier() {
        let mut world = World::seeded(1);
        for tile in world.rows.iter_mut().flatten() {
            tile.food = 0;
            tile.capacity = 0;
        }
        for row in world.rows.iter_mut().take(5) {
            row[2] = Tile {
                food: 0,
                capacity: 0,
                elevation: 0,
                moisture: 0,
                terrain: Terrain::DeepWater,
            };
        }
        world.rows[2][4].food = 20;
        let mut agent = Agent::new(1, p(0, 2), &world).unwrap();
        agent.vision = 10;
        decide(&mut agent, &world, Policy::Navigate, 1, 0, 30, 200);
        assert_eq!(agent.cognition.target, Some(p(4, 2)));
        assert_eq!(next_step(&agent, &world), p(1, 2));
    }

    #[test]
    fn stale_dynamic_food_is_replaced_by_the_latest_permitted_observation() {
        let mut world = World::seeded(9);
        world.rows[2][2].food = 12;
        let mut agent = Agent::new(1, p(2, 2), &world).unwrap();
        agent.vision = 0;
        decide(&mut agent, &world, Policy::Memory, 1, 16, 8, 32);
        assert_eq!(agent.cognition.memory[&p(2, 2)].food, 12);
        world.rows[2][2].food = 0;
        decide(&mut agent, &world, Policy::Memory, 4, 16, 8, 32);
        assert_eq!(agent.cognition.memory[&p(2, 2)].food, 0);
        assert_eq!(agent.cognition.memory[&p(2, 2)].observed_tick, 4);
    }

    #[test]
    fn persistent_knowledge_can_target_a_resource_outside_current_vision() {
        let mut world = World::seeded(10);
        for tile in world.rows.iter_mut().flatten() {
            tile.food = 0;
        }
        world.rows[10][3].food = 20;
        let mut remembered = Agent::new(1, p(2, 10), &world).unwrap();
        remembered.vision = 1;
        decide(&mut remembered, &world, Policy::Memory, 1, 64, 16, 64);
        assert!(remembered.cognition.memory.contains_key(&p(3, 10)));
        remembered.position = p(0, 10);
        decide(&mut remembered, &world, Policy::Memory, 2, 64, 16, 64);
        assert_eq!(remembered.cognition.target, Some(p(3, 10)));
        assert_eq!(next_step(&remembered, &world), p(1, 10));
        let mut local = Agent::new(2, p(0, 10), &world).unwrap();
        local.vision = 1;
        decide(&mut local, &world, Policy::Navigate, 2, 0, 16, 64);
        assert_eq!(
            local.cognition.target, None,
            "navigation without persistent knowledge cannot use the unseen resource"
        );
    }

    #[test]
    fn navigation_does_not_cross_an_unreachable_observed_water_wall() {
        let mut world = World::seeded(1);
        for tile in world.rows.iter_mut().flatten() {
            tile.food = 0;
        }
        for row in world.rows.iter_mut().take(64) {
            row[2] = crate::Tile {
                food: 0,
                capacity: 0,
                elevation: 0,
                moisture: 0,
                terrain: Terrain::DeepWater,
            };
        }
        world.rows[10][4].food = 20;
        let mut agent = Agent::new(1, p(0, 10), &world).unwrap();
        agent.vision = 8;
        let stats = decide(&mut agent, &world, Policy::Navigate, 1, 0, 32, 512);
        assert_eq!(agent.position(), p(0, 10));
        assert_eq!(agent.cognition.rationale, "no reachable observed target");
        assert_eq!(stats.planning_failures, 1);
    }

    #[test]
    fn planner_does_not_plan_through_a_currently_occupied_visible_tile() {
        let mut world = World::seeded(11);
        for tile in world.rows.iter_mut().flatten() {
            tile.food = 0;
            tile.capacity = 0;
        }
        world.rows[1][2].food = 20;
        let mut agent = Agent::new(1, p(0, 1), &world).unwrap();
        agent.vision = 5;
        let occupied = BTreeSet::from([p(0, 1), p(1, 1)]);
        decide_with_occupancy(
            &mut agent,
            &world,
            Policy::Navigate,
            1,
            PlanningLimits {
                memory_capacity: 0,
                depth: 16,
                expansions: 128,
            },
            &occupied,
        );
        assert_eq!(agent.cognition.target, Some(p(2, 1)));
        assert!(!agent.cognition.route.contains(&p(1, 1)));
        assert_eq!(next_step(&agent, &world), p(0, 0));
    }

    #[test]
    fn route_can_cross_a_generated_chunk_seam_using_observations() {
        let config = crate::simulation::Config::default()
            .with_options("expandable=1 chunk_budget=3")
            .unwrap();
        let mut world = World::seeded(7);
        world.generate_configured(7, crate::chunks::ChunkCoord { x: 1, y: 0 }, config);
        for tile in world.rows.iter_mut().flatten() {
            tile.food = 0;
        }
        for rows in world.extra.values_mut() {
            for tile in rows.iter_mut().flatten() {
                tile.food = 0;
            }
        }
        world
            .extra
            .get_mut(&crate::chunks::ChunkCoord { x: 1, y: 0 })
            .unwrap()[10][2]
            .food = 20;
        let mut agent = Agent::new(1, p(61, 10), &world).unwrap();
        agent.vision = 8;
        decide(&mut agent, &world, Policy::Navigate, 1, 0, 32, 512);
        assert!(
            agent
                .cognition
                .route
                .iter()
                .all(|step| world.passable_at(*step))
        );
        assert!(agent.cognition.route.iter().any(|step| step.x >= 64));
    }

    #[test]
    fn memory_policy_selects_a_frontier_when_known_food_is_unattractive() {
        let mut world = World::seeded(3);
        for tile in world.rows.iter_mut().flatten() {
            tile.food = 0;
        }
        let mut agent = Agent::new(7, p(20, 20), &world).unwrap();
        agent.food = 0;
        agent.vision = 1;
        let stats = decide(&mut agent, &world, Policy::Memory, 1, 64, 16, 64);
        let target = agent.cognition.target.unwrap();
        assert_eq!(agent.cognition.rationale, "seeking observed frontier");
        assert_eq!(stats.exploration_actions, 1);
        assert!(
            agent.cognition.memory.contains_key(&target),
            "the planned frontier must itself have been observed"
        );
        assert!(
            agent.cognition.route.len() <= 1,
            "unknown terrain must not be entered by the route planner"
        );
        let mut fed = Agent::new(8, p(20, 20), &world).unwrap();
        fed.vision = 1;
        decide(&mut fed, &world, Policy::Memory, 1, 64, 16, 64);
        assert_eq!(
            fed.cognition.target, None,
            "exploration waits while survival inventory is adequate"
        );
    }
}
