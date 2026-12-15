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
    let elevation = elevation_raw(seed, x, y, config).clamp(0, UNIT) as u16;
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

fn elevation_raw(seed: u64, x: i64, y: i64, config: Config) -> i64 {
    if config.terrain_version == 3 {
        let scale = i64::from(config.continental_scale);
        let warp =
            |layer| (noise(seed, x, y, (scale / 3).max(24), layer) - UNIT / 2) * scale / (5 * UNIT);
        let (u, v) = (x + warp(11), y + warp(12));
        let continent = noise(seed, u, v, scale, 1);
        let hills = noise(seed, u, v, (scale / 4).max(16), 13);
        let province = noise(seed, x, y, (scale / 2).max(32), 14);
        let fold = noise(seed, u, v, (scale / 4).max(18), 15);
        let ridge = UNIT - (2 * fold - UNIT).abs();
        let crest = ridge * ridge / UNIT;
        let highlands = ((province - 3_400) * UNIT / 5_600).clamp(0, UNIT);
        let relief = 2_700 + i64::from(config.terrain_roughness);
        let rock = noise(seed, x, y, (scale / 14).max(7), 16) - UNIT / 2;
        // Regional ridges rise above rolling foothills; small-scale relief is
        // stronger on the ridges and fades into the lowlands.
        return 900
            + (continent * 5_700 + hills * 2_700) / UNIT
            + highlands * crest / UNIT * relief / UNIT
            + rock * (250 + highlands / 9) / UNIT;
    }
    let continent = noise(seed, x, y, i64::from(config.continental_scale), 1);
    let detail = noise(
        seed,
        x,
        y,
        (i64::from(config.continental_scale) / 4).max(32),
        2,
    );
    let roughness = i64::from(config.terrain_roughness);
    let denominator = if config.terrain_version == 1 {
        2800 + roughness / 2
    } else {
        2800 + roughness / 2 + roughness
    };
    (continent * (2000 + roughness / 2) + detail * (800 + roughness)) / denominator
}

/// Vertex elevations for a procedural chunk's shared triangular surface.
pub fn mesh_elevations(coord: ChunkCoord, rows: &[Vec<Tile>], config: Config) -> Vec<u16> {
    let side = SIDE as i64;
    let sea = config.sea_level;
    let ox = i64::from(coord.x) * side;
    let oy = i64::from(coord.y) * side;
    let halo: Vec<_> = (-1..=side)
        .flat_map(|y| {
            (-1..=side).map(move |x| {
                if (0..side).contains(&x) && (0..side).contains(&y) {
                    rows[y as usize][x as usize].elevation
                } else {
                    elevation_raw(config.seed, ox + x, oy + y, config).clamp(0, UNIT) as u16
                }
            })
        })
        .collect();
    let width = SIDE + 2;
    (0..=SIDE)
        .flat_map(|y| (0..=SIDE).map(move |x| y * width + x))
        .map(|i| {
            let adjacent = [halo[i], halo[i + 1], halo[i + width], halo[i + width + 1]];
            // Put the shared shoreline at sea level so water stays within its
            // authoritative tiles while the terrain mesh remains continuous.
            if adjacent.iter().any(|&h| h < sea) && adjacent.iter().any(|&h| h >= sea) {
                sea
            } else {
                (adjacent.iter().map(|&h| u32::from(h)).sum::<u32>() / 4) as u16
            }
        })
        .collect()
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

    #[test]
    fn version_two_normalizes_by_the_actual_noise_weight_sum() {
        let config = Config {
            terrain_version: 2,
            terrain_roughness: 700,
            ..Config::default()
        };
        let old = Config {
            terrain_version: 1,
            ..config
        };
        let values = (0..500)
            .flat_map(|y| (0..500).map(move |x| (x, y)))
            .map(|(x, y)| {
                (
                    sample(88, x, y, old).elevation,
                    sample(88, x, y, config).elevation,
                )
            });
        assert!(
            values.into_iter().any(|(a, b)| b < a),
            "the corrected weighted average should reduce amplification for nonzero roughness"
        );
    }

    #[test]
    fn broad_geography_diagnostics_cover_multiple_seeds_and_signed_coordinates() {
        for version in [1, 2] {
            for seed in [13_u64, 42, 2026, 99173] {
                let config = Config {
                    terrain_version: version,
                    ..Config::default()
                };
                let (mut elevation_sum, mut moisture_sum) = (0u128, 0u128);
                let (mut emin, mut emax, mut mmin, mut mmax) =
                    (i64::MAX, i64::MIN, 10_001_u16, 0_u16);
                let (mut clipped, mut count) = (0_u64, 0_u64);
                let mut terrain_counts = [0_u64; 7];
                for y in -128..128 {
                    for x in -128..128 {
                        let raw = elevation_raw(seed, x, y, config);
                        let tile = sample(seed, x, y, config);
                        emin = emin.min(raw);
                        emax = emax.max(raw);
                        clipped += u64::from(!(0..=UNIT).contains(&raw));
                        elevation_sum += u128::from(tile.elevation);
                        moisture_sum += u128::from(tile.moisture);
                        mmin = mmin.min(tile.moisture);
                        mmax = mmax.max(tile.moisture);
                        terrain_counts[tile.terrain as usize] += 1;
                        count += 1;
                    }
                }
                eprintln!(
                    "terrain_audit version={version} seed={seed} n={count} elevation_mean={} raw_min={emin} raw_max={emax} clipped={} moisture_mean={} moisture_min={mmin} moisture_max={mmax} terrain={terrain_counts:?}",
                    elevation_sum / count as u128,
                    clipped,
                    moisture_sum / count as u128
                );
                assert_eq!(count, 65_536);
                assert!(emin <= emax);
                assert!(mmin <= mmax);
            }
        }
    }
}
