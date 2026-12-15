pub mod agent;
pub mod agriculture;
pub mod chunks;
pub mod cognition;
mod config;
mod demography;
pub mod landscape;
pub mod research;
pub mod simulation;
pub mod terrain;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Tile {
    pub food: u32,
    pub capacity: u32,
    /// Elevation and moisture are stable integer samples in 0..=10,000.
    pub elevation: u16,
    pub moisture: u16,
    pub terrain: Terrain,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u8)]
pub enum Terrain {
    DeepWater,
    ShallowWater,
    Grassland,
    Forest,
    Desert,
    Hills,
    Mountains,
}

impl Terrain {
    pub fn name(self) -> &'static str {
        match self {
            Self::DeepWater => "deep_water",
            Self::ShallowWater => "shallow_water",
            Self::Grassland => "grassland",
            Self::Forest => "forest",
            Self::Desert => "desert",
            Self::Hills => "hills",
            Self::Mountains => "mountains",
        }
    }
    pub fn passable(self) -> bool {
        !matches!(self, Self::DeepWater | Self::ShallowWater)
    }
}

pub const SIDE: usize = 64;
pub const MAX_CAPACITY: u32 = 20;

#[derive(Debug, PartialEq, Eq)]
pub struct World {
    plants: std::collections::BTreeMap<agent::Position, agriculture::Plant>,
    rows: Vec<Vec<Tile>>,
    pub(crate) climb: Option<u32>,
    pub(crate) obstacles: std::collections::BTreeSet<agent::Position>,
    extra: std::collections::BTreeMap<chunks::ChunkCoord, Vec<Vec<Tile>>>,
}

impl World {
    pub fn seeded(seed: u64) -> Self {
        let mut state = seed;
        let rows = (0..SIDE)
            .map(|_| {
                (0..SIDE)
                    .map(|_| {
                        let capacity =
                            (splitmix64(&mut state) % u64::from(MAX_CAPACITY + 1)) as u32;
                        Tile {
                            food: capacity,
                            capacity,
                            elevation: 0,
                            moisture: 0,
                            terrain: Terrain::Grassland,
                        }
                    })
                    .collect()
            })
            .collect();
        Self {
            rows,
            plants: Default::default(),
            climb: None,
            obstacles: Default::default(),
            extra: Default::default(),
        }
    }

    pub fn passable_at(&self, position: agent::Position) -> bool {
        !self.obstacles.contains(&position)
            && self
                .tile_at(position)
                .is_some_and(|tile| tile.terrain.passable())
    }

    pub fn can_step(&self, from: agent::Position, to: agent::Position) -> bool {
        if !self.passable_at(to) {
            return false;
        }
        let Some(limit) = self.climb else { return true };
        let Some(a) = self.tile_at(from) else {
            return false;
        };
        let Some(b) = self.tile_at(to) else {
            return false;
        };
        u32::from(b.elevation.saturating_sub(a.elevation)) <= limit
    }

    pub fn terrain_counts(&self) -> [u64; 7] {
        let mut counts = [0; 7];
        for tile in self.chunks().flat_map(|(_, rows)| rows.iter().flatten()) {
            counts[tile.terrain as usize] += 1;
        }
        counts
    }

    pub fn passable_area(&self) -> u64 {
        let counts = self.terrain_counts();
        counts[Terrain::Grassland as usize..].iter().sum()
    }

    pub fn tile(&self, x: usize, y: usize) -> Option<&Tile> {
        self.rows.get(y)?.get(x)
    }

    pub(crate) fn harvest(&mut self, position: agent::Position, limit: u32) -> u32 {
        let (chunk, x, y) = chunks::locate(position);
        let rows = if chunk == chunks::ChunkCoord::ORIGIN {
            &mut self.rows
        } else {
            self.extra
                .get_mut(&chunk)
                .expect("agent occupies generated land")
        };
        let tile = &mut rows[y][x];
        let amount = tile.food.min(limit);
        if let Some(p) = self.plants.get_mut(&position) {
            let picked = p.fruit.min(amount);
            p.fruit -= picked;
            tile.capacity -= picked;
        }
        tile.food -= amount;
        amount
    }

    /// Apply one tick of food regrowth across the world.
    pub fn regrow_food(&mut self) -> u64 {
        self.regrow_at_rate(1)
    }

    pub(crate) fn regrow_at_rate(&mut self, rate: u32) -> u64 {
        let mut regenerated = 0;
        for tile in self
            .rows
            .iter_mut()
            .chain(self.extra.values_mut().flatten())
            .flatten()
        {
            if tile.food < tile.capacity {
                let amount = rate.min(tile.capacity - tile.food);
                tile.food += amount;
                regenerated += u64::from(amount);
            }
        }
        regenerated + self.grow()
    }

    pub fn total_food(&self) -> u64 {
        self.chunks()
            .flat_map(|(_, rows)| rows.iter().flatten())
            .map(|tile| u64::from(tile.food))
            .sum()
    }
}

// SplitMix64 with explicit wrapping arithmetic for reproducible generation.
fn splitmix64(state: &mut u64) -> u64 {
    *state = state.wrapping_add(0x9e3779b97f4a7c15);
    let mut value = *state;
    value = (value ^ (value >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
    value = (value ^ (value >> 27)).wrapping_mul(0x94d049bb133111eb);
    value ^ (value >> 31)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seeds_reproduce_the_world() {
        assert_eq!(World::seeded(42), World::seeded(42));
        assert_ne!(World::seeded(42), World::seeded(43));
    }

    #[test]
    fn coordinates_are_checked() {
        let world = World::seeded(42);
        assert!(world.tile(0, 0).is_some());
        assert!(world.tile(63, 63).is_some());
        assert!(world.tile(64, 0).is_none());
        assert!(world.tile(0, 64).is_none());
        assert!(world.tile(usize::MAX, usize::MAX).is_none());
    }

    #[test]
    fn tiles_start_full_and_total_matches_stocks() {
        let world = World::seeded(42);
        let mut expected = 0;
        for y in 0..64 {
            for x in 0..64 {
                let tile = world.tile(x, y).unwrap();
                assert_eq!(tile.food, tile.capacity);
                assert!(tile.capacity <= 20);
                expected += u64::from(tile.food);
            }
        }
        assert_eq!(world.total_food(), expected);
    }
}
