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

    pub(crate) fn prepare(
        &mut self,
        seed: u64,
        budget: usize,
        agents: &[Agent],
        reproduction: bool,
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
            let new = self.generate(seed, coord);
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
}
