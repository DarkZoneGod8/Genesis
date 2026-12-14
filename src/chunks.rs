use std::collections::BTreeMap;

use crate::{
    SIDE, Tile, World,
    agent::{Agent, Position},
    splitmix64,
};

const WIDTH: i32 = SIDE as i32;

/// Ordering is by row then column for stable request, birth, and rendering order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct ChunkCoord {
    pub y: i32,
    pub x: i32,
}

impl ChunkCoord {
    pub const ORIGIN: Self = Self { x: 0, y: 0 };
}

pub fn locate(position: Position) -> (ChunkCoord, usize, usize) {
    (
        ChunkCoord {
            x: position.x.div_euclid(WIDTH),
            y: position.y.div_euclid(WIDTH),
        },
        position.x.rem_euclid(WIDTH) as usize,
        position.y.rem_euclid(WIDTH) as usize,
    )
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Generated {
    pub chunks: usize,
    pub food: u64,
    pub capacity: u64,
}

impl World {
    pub(crate) fn generate_terrain_origin(
        &mut self,
        seed: u64,
        config: crate::simulation::Config,
    ) -> Generated {
        let rows = crate::terrain::chunk(seed, ChunkCoord::ORIGIN, config);
        let generated = rows
            .iter()
            .flatten()
            .map(|tile| u64::from(tile.capacity))
            .sum();
        self.rows = rows;
        Generated {
            chunks: 0,
            food: generated,
            capacity: generated,
        }
    }
    pub fn tile_at(&self, position: Position) -> Option<&Tile> {
        let (chunk, x, y) = locate(position);
        if chunk == ChunkCoord::ORIGIN {
            self.tile(x, y)
        } else {
            self.extra.get(&chunk).map(|rows| &rows[y][x])
        }
    }

    pub fn chunks(&self) -> impl Iterator<Item = (ChunkCoord, &[Vec<Tile>])> {
        std::iter::once((ChunkCoord::ORIGIN, self.rows.as_slice())).chain(
            self.extra
                .iter()
                .map(|(&coord, rows)| (coord, rows.as_slice())),
        )
    }

    pub fn chunk_count(&self) -> usize {
        1 + self.extra.len()
    }

    pub fn contains_chunk(&self, coord: ChunkCoord) -> bool {
        coord == ChunkCoord::ORIGIN || self.extra.contains_key(&coord)
    }

    pub fn generated_area(&self) -> usize {
        self.chunk_count() * SIDE * SIDE
    }

    pub fn total_capacity(&self) -> u64 {
        self.chunks()
            .flat_map(|(_, rows)| rows.iter().flatten())
            .map(|tile| u64::from(tile.capacity))
            .sum()
    }

    fn generate(&mut self, seed: u64, coord: ChunkCoord) -> Generated {
        if coord == ChunkCoord::ORIGIN || self.extra.contains_key(&coord) {
            return Generated::default();
        }
        let mut key = seed ^ 0x4348_554e_4b00_0001;
        key ^= u64::from(coord.x as u32) << 32 | u64::from(coord.y as u32);
        let chunk = Self::seeded(splitmix64(&mut key));
        let capacity = chunk.total_capacity();
        self.extra.insert(coord, chunk.rows);
        Generated {
            chunks: 1,
            food: capacity,
            capacity,
        }
    }

    pub(crate) fn generate_configured(
        &mut self,
        seed: u64,
        coord: ChunkCoord,
        config: crate::simulation::Config,
    ) -> Generated {
        if !config.terrain {
            return self.generate(seed, coord);
        }
        if coord == ChunkCoord::ORIGIN || self.extra.contains_key(&coord) {
            return Generated::default();
        }
        let rows = crate::terrain::chunk(seed, coord, config);
        let food = rows.iter().flatten().map(|tile| u64::from(tile.food)).sum();
        let capacity = rows
            .iter()
            .flatten()
            .map(|tile| u64::from(tile.capacity))
            .sum();
        self.extra.insert(coord, rows);
        Generated {
            chunks: 1,
            food,
            capacity,
        }
    }

    #[cfg(test)]
    pub(crate) fn prepare(
        &mut self,
        seed: u64,
        budget: usize,
        agents: &[Agent],
        reproduction: bool,
    ) -> Generated {
        self.prepare_inner(seed, budget, agents, reproduction, None)
    }

    pub(crate) fn prepare_configured(
        &mut self,
        config: crate::simulation::Config,
        agents: &[Agent],
    ) -> Generated {
        self.prepare_inner(
            config.seed,
            config.chunk_budget,
            agents,
            config.reproduction,
            Some(config),
        )
    }

    fn prepare_inner(
        &mut self,
        seed: u64,
        budget: usize,
        agents: &[Agent],
        reproduction: bool,
        config: Option<crate::simulation::Config>,
    ) -> Generated {
        let remaining = budget.saturating_sub(self.chunk_count());
        if remaining == 0 {
            return Generated::default();
        }

        let mut requests = BTreeMap::<ChunkCoord, i32>::new();
        let axis_distance = |position: i32, chunk: i32| {
            let start = chunk * WIDTH;
            (start - position)
                .max(position - (start + WIDTH - 1))
                .max(0)
        };
        for agent in agents {
            let p = agent.position();
            let birth_halo = if reproduction {
                1 + i32::from(agent.vision > 0)
            } else {
                0
            };
            let radius = (agent.vision as i32).max(birth_halo);
            for y in (p.y - radius).div_euclid(WIDTH)..=(p.y + radius).div_euclid(WIDTH) {
                for x in (p.x - radius).div_euclid(WIDTH)..=(p.x + radius).div_euclid(WIDTH) {
                    let coord = ChunkCoord { x, y };
                    if coord == ChunkCoord::ORIGIN || self.extra.contains_key(&coord) {
                        continue;
                    }
                    let distance = axis_distance(p.x, x) + axis_distance(p.y, y);
                    if distance <= radius {
                        requests
                            .entry(coord)
                            .and_modify(|best| *best = (*best).min(distance))
                            .or_insert(distance);
                    }
                }
            }
        }
        let mut requests: Vec<_> = requests
            .into_iter()
            .map(|(coord, distance)| (distance, coord))
            .collect();
        requests.sort_unstable();
        let mut total = Generated::default();
        for (_, coord) in requests.into_iter().take(remaining) {
            let new = if let Some(config) = config {
                self.generate_configured(seed, coord, config)
            } else {
                self.generate(seed, coord)
            };
            total.chunks += new.chunks;
            total.food += new.food;
            total.capacity += new.capacity;
        }
        total
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::{Lifecycle, resolve_moves};
    use crate::{config::Config, demography::Reproduction};

    fn p(x: i32, y: i32) -> Position {
        Position { x, y }
    }

    #[test]
    fn euclidean_coordinates_and_boundary_access() {
        assert_eq!(locate(p(-1, 64)), (ChunkCoord { x: -1, y: 1 }, 63, 0));
        assert_eq!(locate(p(-64, -65)), (ChunkCoord { x: -1, y: -2 }, 0, 63));
        assert_eq!(locate(p(64, 63)), (ChunkCoord { x: 1, y: 0 }, 0, 63));
        let mut world = World::seeded(0);
        assert!(world.tile_at(p(-1, 0)).is_none());
        world.generate(0, ChunkCoord { x: -1, y: 0 });
        assert!(world.tile_at(p(-1, 0)).is_some());
        assert!(world.tile_at(p(-64, 0)).is_some());
        assert!(world.tile_at(p(-65, 0)).is_none());
    }

    #[test]
    fn discovery_order_and_inspection_do_not_change_chunks_or_stocks() {
        let mut a = World::seeded(73);
        let mut b = World::seeded(73);
        let left = ChunkCoord { x: -1, y: 0 };
        let up = ChunkCoord { x: 0, y: -1 };
        for coord in [left, up] {
            a.generate(73, coord);
        }
        for coord in [up, left] {
            b.generate(73, coord);
        }
        assert_eq!(a, b);
        a.extra.get_mut(&left).unwrap()[0][63].food = 0;
        assert_eq!(a.generate(73, left), Generated::default());
        assert_eq!(a.tile_at(p(-1, 0)).unwrap().food, 0);
        assert!(a.tile_at(p(-65, 0)).is_none());
        assert_eq!(a.chunks().count(), 3);
    }

    #[test]
    fn preparation_honors_budget_and_uses_a_stable_priority() {
        let mut a = World::seeded(19);
        let mut b = World::seeded(19);
        let left = Agent::new(0, p(0, 0), &a).unwrap();
        let right = Agent::new(1, p(63, 63), &a).unwrap();
        assert_eq!(a.prepare(19, 2, &[left, right], false).chunks, 1);
        let left = Agent::new(0, p(0, 0), &b).unwrap();
        let right = Agent::new(1, p(63, 63), &b).unwrap();
        assert_eq!(b.prepare(19, 2, &[right, left], false).chunks, 1);
        assert_eq!(a, b);
        assert_eq!(a.chunk_count(), 2);
        assert!(a.tile_at(p(0, -1)).is_some());
        let watcher = Agent::new(2, p(0, 0), &a).unwrap();
        assert_eq!(a.prepare(19, 2, &[watcher], false), Generated::default());
    }

    #[test]
    fn vision_and_food_preference_can_cross_without_a_new_policy() {
        let mut world = World::seeded(33);
        world.generate(33, ChunkCoord { x: -1, y: 0 });
        for tile in world
            .rows
            .iter_mut()
            .chain(world.extra.values_mut().flatten())
            .flatten()
        {
            tile.food = 0;
        }
        world.extra.get_mut(&ChunkCoord { x: -1, y: 0 }).unwrap()[1][63] = Tile {
            food: 20,
            capacity: 20,
            elevation: 0,
            moisture: 0,
            terrain: crate::Terrain::Grassland,
        };
        let mut agents = [Agent::new(0, p(0, 1), &world).unwrap()];
        assert!(
            agents[0]
                .sense(&world)
                .iter()
                .any(|o| o.position == p(-1, 1) && o.tile.food == 20)
        );
        let intentions = [agents[0].propose_move(&world)];
        assert_eq!(intentions, [p(-1, 1)]);
        assert_eq!(resolve_moves(&mut agents, &intentions, &mut 0), 1);
        assert_eq!(agents[0].position(), p(-1, 1));
        assert_eq!(world.harvest(p(-1, 1), 3), 3);
        assert_eq!(world.tile_at(p(-1, 1)).unwrap().food, 17);
    }

    #[test]
    fn conflicts_and_vacancy_chains_cross_chunk_edges() {
        let mut world = World::seeded(44);
        world.generate(44, ChunkCoord { x: 1, y: 0 });
        let mut agents = [
            Agent::new(0, p(63, 1), &world).unwrap(),
            Agent::new(1, p(65, 1), &world).unwrap(),
        ];
        assert_eq!(resolve_moves(&mut agents, &[p(64, 1), p(64, 1)], &mut 7), 1);
        assert_ne!(agents[0].position(), agents[1].position());

        let mut agents = [
            Agent::new(0, p(63, 1), &world).unwrap(),
            Agent::new(1, p(64, 1), &world).unwrap(),
        ];
        assert_eq!(resolve_moves(&mut agents, &[p(64, 1), p(65, 1)], &mut 7), 2);
        assert_eq!(agents.map(|agent| agent.position()), [p(64, 1), p(65, 1)]);
    }

    #[test]
    fn frontier_birth_uses_generated_vacancy_and_never_creates_terrain() {
        let config = Config::default()
            .with_options("demographics=1 reproduction=1 expandable=1 population=3")
            .unwrap();
        let mut world = World::seeded(42);
        let mut agents = vec![
            Agent::new(0, p(63, 0), &world).unwrap(),
            Agent::new(1, p(62, 0), &world).unwrap(),
            Agent::new(2, p(63, 1), &world).unwrap(),
        ];
        agents[0].food = 30;
        agents[0].lifecycle = Some(Lifecycle {
            age: 20,
            lifespan: 200,
            maturity: 20,
            generation: 0,
            parent: None,
        });
        for agent in &mut agents[1..] {
            agent.lifecycle = Some(Lifecycle {
                age: 0,
                lifespan: 200,
                maturity: 20,
                generation: 0,
                parent: None,
            });
        }
        let mut state = Reproduction::new(config);
        assert_eq!(state.apply(&mut agents, &world, config).count, 0);
        assert_eq!(world.chunk_count(), 1);
        assert_eq!(agents[0].food, 30);
        world.generate(config.seed, ChunkCoord { x: 1, y: 0 });
        assert_eq!(state.apply(&mut agents, &world, config).count, 1);
        assert_eq!(agents[3].position(), p(64, 0));
        assert_eq!(agents[3].lifecycle.unwrap().parent, Some(0));
    }

    #[test]
    fn configured_terrain_generation_is_discovery_order_independent() {
        let config = Config::default()
            .with_options("terrain=1 expandable=1 chunk_budget=5")
            .unwrap();
        let mut a = World::landscape(config.seed, config.landscape);
        let mut b = World::landscape(config.seed, config.landscape);
        a.generate_terrain_origin(config.seed, config);
        b.generate_terrain_origin(config.seed, config);
        let coords = [
            ChunkCoord { x: -1, y: 0 },
            ChunkCoord { x: 0, y: -1 },
            ChunkCoord { x: 1, y: 1 },
        ];
        for coord in coords {
            a.generate_configured(config.seed, coord, config);
        }
        for coord in coords.into_iter().rev() {
            b.generate_configured(config.seed, coord, config);
        }
        assert_eq!(a, b);
        let changed = ChunkCoord { x: -1, y: 0 };
        a.extra.get_mut(&changed).unwrap()[0][63].food = 0;
        a.generate_configured(config.seed, changed, config);
        assert_eq!(a.tile_at(p(-1, 0)).unwrap().food, 0);
    }

    #[test]
    fn movement_respects_water_on_both_sides_of_a_chunk_seam() {
        let config = Config::default()
            .with_options("terrain=1 expandable=1")
            .unwrap();
        let mut world = World::landscape(config.seed, config.landscape);
        world.generate_terrain_origin(config.seed, config);
        world.generate_configured(config.seed, ChunkCoord { x: 1, y: 0 }, config);
        let water_position = p(64, 1);
        let (coord, x, y) = locate(water_position);
        world.extra.get_mut(&coord).unwrap()[y][x] = Tile {
            food: 0,
            capacity: 0,
            elevation: 0,
            moisture: 0,
            terrain: crate::Terrain::DeepWater,
        };
        let mut agent = Agent::new(0, p(63, 1), &world).unwrap();
        // Make the tile beyond the water attractive; the immediate step remains blocked.
        let beyond = locate(p(65, 1));
        world.extra.get_mut(&beyond.0).unwrap()[beyond.2][beyond.1].food = 20;
        let intent = agent.propose_move(&world);
        assert_ne!(intent, water_position);
        agent.position = intent;
        assert!(world.passable_at(agent.position()));
    }

    #[test]
    fn reproduction_cannot_place_a_new_agent_in_water() {
        let config = Config::default()
            .with_options("demographics=1 reproduction=1 terrain=1")
            .unwrap();
        let mut world = World::landscape(config.seed, config.landscape);
        world.generate_terrain_origin(config.seed, config);
        for tile in world.rows.iter_mut().flatten() {
            tile.food = 0;
            tile.capacity = 0;
            tile.terrain = crate::Terrain::DeepWater;
        }
        world.rows[0][0].terrain = crate::Terrain::Grassland;
        let mut parent = Agent::new(0, p(0, 0), &world).unwrap();
        parent.food = 30;
        parent.lifecycle = Some(Lifecycle {
            age: 20,
            lifespan: 200,
            maturity: 20,
            generation: 0,
            parent: None,
        });
        let mut agents = vec![parent];
        assert_eq!(
            Reproduction::new(config)
                .apply(&mut agents, &world, config)
                .count,
            0
        );
        assert_eq!(agents.len(), 1);
    }

    #[test]
    fn passable_terrain_allows_a_single_cross_chunk_move() {
        let config = Config::default()
            .with_options("terrain=1 expandable=1 population=1")
            .unwrap();
        let mut world = World::landscape(config.seed, config.landscape);
        world.generate_terrain_origin(config.seed, config);
        world.generate_configured(config.seed, ChunkCoord { x: 1, y: 0 }, config);
        world.rows[1][63] = Tile {
            food: 0,
            capacity: 0,
            elevation: 5000,
            moisture: 5000,
            terrain: crate::Terrain::Grassland,
        };
        world.extra.get_mut(&ChunkCoord { x: 1, y: 0 }).unwrap()[1][0] = Tile {
            food: 20,
            capacity: 20,
            elevation: 5000,
            moisture: 5000,
            terrain: crate::Terrain::Grassland,
        };
        let mut agents = [Agent::new(0, p(63, 1), &world).unwrap()];
        let target = agents[0].propose_move(&world);
        assert_eq!(target, p(64, 1));
        assert_eq!(resolve_moves(&mut agents, &[target], &mut 42), 1);
        assert_eq!(agents[0].position(), p(64, 1));
        assert!(world.passable_at(agents[0].position()));
    }
}
