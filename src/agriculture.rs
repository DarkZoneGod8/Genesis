use crate::{
    World,
    agent::Position,
    chunks::{ChunkCoord, locate},
};

/// A site-specific perennial growth schedule. Zero yield means lethal stress.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Schedule {
    pub first: u32,
    pub repeat: u32,
    pub yield_count: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Plant {
    schedule: Schedule,
    elapsed: u32,
    mature: bool,
    pub(crate) fruit: u32,
}

impl Plant {
    pub fn fruit(&self) -> u32 {
        self.fruit
    }
    pub fn stage(&self) -> &'static str {
        let s = self.schedule;
        if self.fruit > 0 {
            "ripe"
        } else if self.mature {
            "mature"
        } else if self.elapsed < s.first / 8 {
            "seed"
        } else if s.yield_count == 0 {
            if self.elapsed >= s.first {
                "dead"
            } else {
                "wilting"
            }
        } else if self.elapsed < s.first / 3 {
            "sprout"
        } else if self.elapsed < s.first * 3 / 4 {
            "growing"
        } else {
            "flowering"
        }
    }
}

impl World {
    pub fn plants(&self) -> impl Iterator<Item = (&Position, &Plant)> {
        self.plants.iter()
    }

    pub(crate) fn sow(&mut self, at: Position, schedule: Schedule) -> bool {
        if !(8..=10000).contains(&schedule.first)
            || !(8..=10000).contains(&schedule.repeat)
            || schedule.yield_count > 12
            || !self.passable_at(at)
            || self.plants.get(&at).is_some_and(|p| p.stage() != "dead")
        {
            return false;
        }
        self.plants.insert(
            at,
            Plant {
                schedule,
                elapsed: 0,
                mature: false,
                fruit: 0,
            },
        );
        true
    }

    pub(crate) fn grow(&mut self) -> u64 {
        let mut produced = 0;
        for (&at, p) in &mut self.plants {
            if p.fruit > 0 || p.stage() == "dead" {
                continue;
            }
            p.elapsed += 1;
            let s = p.schedule;
            let due = if p.mature { s.repeat } else { s.first };
            if p.elapsed < due || s.yield_count == 0 {
                continue;
            }
            p.elapsed = 0;
            p.mature = true;
            p.fruit = s.yield_count;
            let (chunk, x, y) = locate(at);
            let rows = if chunk == ChunkCoord::ORIGIN {
                &mut self.rows
            } else {
                self.extra.get_mut(&chunk).expect("persistent plot")
            };
            let tile = &mut rows[y][x];
            // Temporary capacity belongs to standing fruit only. Harvest retires
            // it immediately, so ordinary regeneration fills only the wild deficit.
            tile.food += p.fruit;
            tile.capacity += p.fruit;
            produced += u64::from(p.fruit);
        }
        produced
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn schedule() -> Schedule {
        Schedule {
            first: 24,
            repeat: 12,
            yield_count: 3,
        }
    }
    #[test]
    fn mixed_harvest_and_replay() {
        let run = || {
            let mut w = World::seeded(17);
            let at = Position { x: 5, y: 4 };
            let base = *w.tile_at(at).unwrap();
            assert!(w.sow(at, schedule()));
            assert!(!w.sow(at, schedule()));
            for _ in 0..24 {
                w.regrow_food();
            }
            assert_eq!(w.tile_at(at).unwrap().food, base.food + 3);
            let agent = crate::agent::Agent::new(1, at, &w).unwrap();
            let mut agents = vec![agent];
            let report = crate::agent::food_phases(&mut w, &mut agents, 2);
            assert_eq!(report.harvested, 2);
            assert_eq!(agents[0].food, 11);
            w.regrow_food();
            assert_eq!(w.plants[&at].fruit(), 1);
            assert_eq!(w.tile_at(at).unwrap().food, base.food + 1);
            assert_eq!(w.harvest(at, 1), 1);
            assert_eq!(w.tile_at(at), Some(&base));
            for _ in 0..11 {
                w.regrow_food();
            }
            assert_eq!(w.plants[&at].stage(), "mature");
            w.regrow_food();
            assert_eq!(w.plants[&at].fruit(), 3);
            w
        };
        assert_eq!(run(), run());
    }

    #[test]
    fn stress_and_replant() {
        let mut w = World::seeded(9);
        let at = Position { x: 1, y: 1 };
        assert!(w.sow(
            at,
            Schedule {
                yield_count: 0,
                ..schedule()
            }
        ));
        for _ in 0..5 {
            w.regrow_food();
        }
        assert_eq!(w.plants[&at].stage(), "wilting");
        for _ in 0..30 {
            w.regrow_food();
        }
        assert_eq!(w.plants[&at].stage(), "dead");
        assert!(w.sow(at, schedule()));
    }

    #[test]
    #[ignore = "release measurement"]
    fn orchard() {
        let mut w = World::seeded(17);
        for x in (0..64).step_by(2) {
            for y in (0..64).step_by(2) {
                assert!(w.sow(Position { x, y }, schedule()));
            }
        }
        let start = std::time::Instant::now();
        for i in 0..2400 {
            w.regrow_food();
            if i % 24 == 23 {
                for x in (0..64).step_by(2) {
                    for y in (0..64).step_by(2) {
                        assert_eq!(w.harvest(Position { x, y }, 3), 3);
                    }
                }
            }
        }
        println!(
            "1024 plants, 2400 ticks and 102400 withdrawals {:?}",
            start.elapsed()
        );
    }
}
