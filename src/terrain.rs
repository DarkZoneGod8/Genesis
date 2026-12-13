use crate::{MAX_CAPACITY, SIDE, Terrain, Tile, chunks::ChunkCoord, simulation::Config};

const UNIT: i64 = 10_000;

/// Integer value-noise with smooth bilinear interpolation. Coordinates are global tile
/// coordinates; therefore samples are continuous across chunk boundaries and negatives.
fn noise(seed: u64, x: i64, y: i64, scale: i64, layer: u64) -> i64 {
    let gx = x.div_euclid(scale);
    let gy = y.div_euclid(scale);
    let fx = x.rem_euclid(scale) * UNIT / scale;
    let fy = y.rem_euclid(scale) * UNIT / scale;
    let smooth = |v: i64| v * v * (3 * UNIT - 2 * v) / (UNIT * UNIT);
    let (sx, sy) = (smooth(fx), smooth(fy));
    let value = |ix: i64, iy: i64| -> i64 {
        let mut state = seed ^ layer.wrapping_mul(0x9e37_79b9_7f4a_7c15);
        state ^= (ix as u64).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        state ^= (iy as u64).wrapping_mul(0x94d0_49bb_1331_11eb);
        (crate::splitmix64(&mut state) % (UNIT as u64 + 1)) as i64
    };
    let mix = |a: i64, b: i64, t: i64| a + (b - a) * t / UNIT;
    mix(
        mix(value(gx, gy), value(gx + 1, gy), sx),
        mix(value(gx, gy + 1), value(gx + 1, gy + 1), sx),
        sy,
    )
}

fn classify(elevation: u16, moisture: u16, sea_level: u16) -> Terrain {
    let sea = i32::from(sea_level);
    let height = i32::from(elevation);
    if height < sea - 1200 {
        Terrain::DeepWater
    } else if height < sea {
        Terrain::ShallowWater
    } else if height >= 8500 {
        Terrain::Mountains
    } else if height >= 7000 {
        Terrain::Hills
    } else if moisture >= 6500 {
        Terrain::Forest
    } else if moisture < 3000 {
        Terrain::Desert
    } else {
        Terrain::Grassland
    }
}

fn sample(seed: u64, x: i64, y: i64, config: Config) -> Tile {
    let continent = noise(seed, x, y, i64::from(config.continental_scale), 1);
    let detail_scale = (i64::from(config.continental_scale) / 4).max(32);
    let detail = noise(seed, x, y, detail_scale, 2);
    let elevation = ((continent * (2000 + i64::from(config.terrain_roughness) / 2)
        + detail * (800 + i64::from(config.terrain_roughness)))
        / (2800 + i64::from(config.terrain_roughness) / 2))
        .clamp(0, UNIT) as u16;
    let moisture = noise(
        seed ^ 0x4d4f_4953_5455_5245,
        x,
        y,
        i64::from(config.moisture_scale),
        3,
    )
    .clamp(0, UNIT) as u16;
    let terrain = classify(elevation, moisture, config.sea_level);
    let base_capacity = (noise(seed, x, y, 37, 4) * i64::from(MAX_CAPACITY) / UNIT) as u32;
    let moisture_factor = match terrain {
        Terrain::DeepWater | Terrain::ShallowWater => 0,
        Terrain::Desert => 250 + u32::from(moisture) / 25,
        Terrain::Mountains => 150,
        Terrain::Hills => 650 + u32::from(moisture) / 50,
        Terrain::Forest => 1200 + u32::from(moisture) / 20,
        _ => 850 + u32::from(moisture) / 25,
    };
    let capacity = (u64::from(base_capacity)
        * u64::from(moisture_factor)
        * u64::from(config.fertility_multiplier)
        / 1_000_000)
        .min(u64::from(MAX_CAPACITY)) as u32;
    Tile {
        food: capacity,
        capacity,
        elevation,
        moisture,
        terrain,
    }
}

pub(crate) fn chunk(seed: u64, coord: ChunkCoord, config: Config) -> Vec<Vec<Tile>> {
    (0..SIDE)
        .map(|y| {
            (0..SIDE)
                .map(|x| {
                    let gx = i64::from(coord.x) * SIDE as i64 + x as i64;
                    let gy = i64::from(coord.y) * SIDE as i64 + y as i64;
                    sample(seed, gx, gy, config)
                })
                .collect()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chunks::ChunkCoord;

    #[test]
    fn global_samples_are_reproducible_across_positive_and_negative_chunk_edges() {
        let config = Config::default();
        let a = chunk(82, ChunkCoord { x: 0, y: 0 }, config);
        let b = chunk(82, ChunkCoord { x: 1, y: 0 }, config);
        assert_eq!(a[17][63], sample(82, 63, 17, config));
        assert_eq!(b[17][0], sample(82, 64, 17, config));
        let negative = chunk(82, ChunkCoord { x: -1, y: 0 }, config);
        assert_eq!(negative[17][63], sample(82, -1, 17, config));
    }

    #[test]
    fn samples_have_valid_ranges_and_water_is_empty_and_impassable() {
        let rows = chunk(12, ChunkCoord { x: -1, y: 2 }, Config::default());
        assert!(
            rows.iter()
                .flatten()
                .all(|tile| tile.elevation <= 10_000 && tile.moisture <= 10_000)
        );
        assert!(
            rows.iter()
                .flatten()
                .all(|tile| tile.terrain.passable() || tile.food == 0)
        );
    }

    #[test]
    fn neighbor_samples_remain_smooth_across_positive_and_negative_x_and_y_seams() {
        let config = Config::default();
        for seam in [63_i64, -1_i64] {
            for y in [-65, -1, 0, 64] {
                let horizontal = (sample(5, seam, y, config).elevation as i32
                    - sample(5, seam + 1, y, config).elevation as i32)
                    .unsigned_abs();
                let vertical = (sample(5, y, seam, config).elevation as i32
                    - sample(5, y, seam + 1, config).elevation as i32)
                    .unsigned_abs();
                assert!(
                    horizontal < 1_500,
                    "horizontal elevation discontinuity {horizontal} at ({seam},{y})"
                );
                assert!(
                    vertical < 1_500,
                    "vertical elevation discontinuity {vertical} at ({y},{seam})"
                );
            }
        }
    }

    #[test]
    fn classification_thresholds_cover_all_documented_terrain_types() {
        assert_eq!(classify(1000, 5000, 5000), Terrain::DeepWater);
        assert_eq!(classify(4500, 5000, 5000), Terrain::ShallowWater);
        assert_eq!(classify(5000, 4000, 5000), Terrain::Grassland);
        assert_eq!(classify(5000, 7000, 5000), Terrain::Forest);
        assert_eq!(classify(5000, 2000, 5000), Terrain::Desert);
        assert_eq!(classify(7500, 5000, 5000), Terrain::Hills);
        assert_eq!(classify(9000, 5000, 5000), Terrain::Mountains);
    }
}
