use std::str::FromStr;

use crate::{SIDE, World};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Landscape {
    #[default]
    Random,
    Dispersed,
    Clustered,
    Central,
}

impl Landscape {
    pub fn name(self) -> &'static str {
        match self {
            Self::Random => "random",
            Self::Dispersed => "dispersed",
            Self::Clustered => "clustered",
            Self::Central => "central",
        }
    }
}

impl FromStr for Landscape {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "random" => Ok(Self::Random),
            "dispersed" => Ok(Self::Dispersed),
            "clustered" => Ok(Self::Clustered),
            "central" => Ok(Self::Central),
            _ => Err("landscape must be random, dispersed, clustered, or central".into()),
        }
    }
}

impl World {
    pub fn landscape(seed: u64, mode: Landscape) -> Self {
        let mut world = Self::seeded(seed);
        if mode == Landscape::Random {
            return world;
        }
        let mut tiles: Vec<_> = world.rows.iter().flatten().copied().collect();
        tiles.sort_unstable_by_key(|tile| tile.capacity);
        let mut state = seed ^ 0x4c41_4e44_0000_0001;
        let ox = (crate::splitmix64(&mut state) % 16) as usize;
        let oy = (crate::splitmix64(&mut state) % 16) as usize;
        let mut positions: Vec<_> = (0..SIDE * SIDE)
            .map(|index| (crate::splitmix64(&mut state), index))
            .collect();
        let wrapped_distance = |value: usize, offset: usize| {
            let remainder = (value + 16 - offset) % 16;
            remainder.min(16 - remainder)
        };
        positions.sort_unstable_by_key(|&(tie, index)| {
            let (x, y) = (index % SIDE, index / SIDE);
            let score = match mode {
                Landscape::Dispersed => (x + y + ox + oy) % 2,
                Landscape::Clustered => {
                    128 - wrapped_distance(x, ox).pow(2) - wrapped_distance(y, oy).pow(2)
                }
                Landscape::Central => {
                    2 * SIDE * SIDE
                        - (2 * x).abs_diff(SIDE - 1).pow(2)
                        - (2 * y).abs_diff(SIDE - 1).pow(2)
                }
                Landscape::Random => unreachable!(),
            };
            (score, tie, index)
        });
        for ((_, index), tile) in positions.into_iter().zip(tiles) {
            world.rows[index / SIDE][index % SIDE] = tile;
        }
        world
    }

    /// Mean absolute capacity difference across horizontal and vertical neighbors.
    pub fn neighbor_capacity_gap(&self) -> f64 {
        let mut sum = 0;
        for (y, row) in self.rows.iter().enumerate() {
            for (x, tile) in row.iter().enumerate() {
                if x > 0 {
                    sum += tile.capacity.abs_diff(row[x - 1].capacity);
                }
                if y > 0 {
                    sum += tile.capacity.abs_diff(self.rows[y - 1][x].capacity);
                }
            }
        }
        f64::from(sum) / (2 * SIDE * (SIDE - 1)) as f64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modes_preserve_exact_budgets_and_change_spatial_structure() {
        for seed in [0, 42, u64::MAX] {
            let histogram = |world: &World| {
                let mut bins = [0; 21];
                for tile in world.rows.iter().flatten() {
                    assert_eq!(tile.food, tile.capacity);
                    bins[tile.capacity as usize] += 1;
                }
                bins
            };
            let random = World::seeded(seed);
            for mode in [
                Landscape::Dispersed,
                Landscape::Clustered,
                Landscape::Central,
            ] {
                let world = World::landscape(seed, mode);
                assert_eq!(world, World::landscape(seed, mode));
                assert_eq!(histogram(&random), histogram(&world));
                assert_eq!(random.total_food(), world.total_food());
            }
            assert!(
                World::landscape(seed, Landscape::Dispersed).neighbor_capacity_gap()
                    > World::landscape(seed, Landscape::Clustered).neighbor_capacity_gap()
            );
        }
    }
}
