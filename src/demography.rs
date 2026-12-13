use std::collections::BTreeMap;

use crate::{
    SIDE,
    agent::{Agent, Lifecycle, Position},
    config::Config,
    splitmix64,
};

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Reproduction {
    pub births: u64,
    pub max_generation: u64,
    next_id: u64,
    birth_rng: u64,
    mutation_rng: u64,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Births {
    pub count: usize,
    pub incurred_cost: u64,
    pub transferred_food: u64,
}

fn sample(rng: &mut u64, bound: u64) -> u64 {
    let threshold = bound.wrapping_neg() % bound;
    loop {
        let value = splitmix64(rng);
        if value >= threshold {
            return value % bound;
        }
    }
}

fn mutate(value: u64, magnitude: u64, min: u64, max: u64, rate: u32, rng: &mut u64) -> u64 {
    if rate == 0 || magnitude == 0 || sample(rng, 1000) >= u64::from(rate) {
        return value;
    }
    let next = if sample(rng, 2) == 0 {
        value.saturating_sub(magnitude)
    } else {
        value.saturating_add(magnitude)
    };
    next.clamp(min, max)
}

impl Reproduction {
    pub fn new(config: Config) -> Self {
        Self {
            births: 0,
            max_generation: 0,
            next_id: config.population as u64,
            birth_rng: config.seed ^ 0x4249_5254_4800_0001,
            mutation_rng: config.seed ^ 0x4d55_5441_5445_0001,
        }
    }

    pub fn apply(&mut self, agents: &mut Vec<Agent>, config: Config) -> Births {
        let mut births = Births::default();
        if !config.reproduction {
            return births;
        }
        let mut occupied = [false; SIDE * SIDE];
        for agent in agents.iter() {
            let pos = agent.position();
            occupied[pos.y * SIDE + pos.x] = true;
        }

        let required = config.birth_cost + config.offspring_food;
        let mut proposals = BTreeMap::<usize, Vec<usize>>::new();
        for (index, agent) in agents.iter().enumerate() {
            let life = agent.lifecycle.expect("reproducing agent has lifecycle");
            if agent.food < required
                || life.age < life.maturity
                || !(life.age - life.maturity).is_multiple_of(config.birth_interval)
            {
                continue;
            }
            let Position { x, y } = agent.position();
            let tile = y * SIDE + x;
            let mut neighbors = [
                x.checked_sub(1).map(|_| tile - 1),
                (x + 1 < SIDE).then_some(tile + 1),
                y.checked_sub(1).map(|_| tile - SIDE),
                (y + 1 < SIDE).then_some(tile + SIDE),
            ]
            .into_iter()
            .flatten()
            .filter(|&pos| !occupied[pos])
            .collect::<Vec<_>>();
            if !neighbors.is_empty() {
                let destination = neighbors
                    .swap_remove(sample(&mut self.birth_rng, neighbors.len() as u64) as usize);
                proposals.entry(destination).or_default().push(index);
            }
        }

        for (tile, parents) in proposals {
            let Some(next_id) = self.next_id.checked_add(1) else {
                break;
            };
            let winner = if parents.len() == 1 {
                0
            } else {
                sample(&mut self.birth_rng, parents.len() as u64) as usize
            };
            let parent = &mut agents[parents[winner]];
            parent.food -= required;
            let life = parent.lifecycle.expect("reproducing agent has lifecycle");
            let child = Agent {
                id: self.next_id,
                position: Position {
                    x: tile % SIDE,
                    y: tile / SIDE,
                },
                food: config.offspring_food,
                vision: mutate(
                    parent.vision as u64,
                    config.vision_mutation as u64,
                    config.vision_min as u64,
                    config.vision_max as u64,
                    config.mutation_per_mille,
                    &mut self.mutation_rng,
                ) as usize,
                metabolism: mutate(
                    parent.metabolism.into(),
                    config.metabolism_mutation.into(),
                    config.metabolism_min.into(),
                    config.metabolism_max.into(),
                    config.mutation_per_mille,
                    &mut self.mutation_rng,
                ) as u32,
                lifecycle: Some(Lifecycle {
                    age: 0,
                    generation: life.generation + 1,
                    parent: Some(parent.id),
                    ..life
                }),
            };
            self.max_generation = self.max_generation.max(life.generation + 1);
            self.next_id = next_id;
            agents.push(child);
            births.count += 1;
            births.incurred_cost += u64::from(config.birth_cost);
            births.transferred_food += u64::from(config.offspring_food);
        }
        self.births += births.count as u64;
        births
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::World;

    fn founder(world: &World, id: u64, x: usize, y: usize, age: u64, food: u32) -> Agent {
        let mut agent = Agent::new(id, Position { x, y }, world).unwrap();
        agent.food = food;
        agent.lifecycle = Some(Lifecycle {
            age,
            lifespan: 200,
            maturity: 20,
            generation: 0,
            parent: None,
        });
        agent
    }

    #[test]
    fn maturity_cadence_and_resources_gate_birth() {
        let config = Config::default()
            .with_options("demographics=1 reproduction=1 population=1")
            .unwrap();
        let world = World::seeded(42);
        for (age, food) in [(19, 30), (21, 30), (20, 29)] {
            let mut agents = vec![founder(&world, 0, 0, 0, age, food)];
            assert_eq!(
                Reproduction::new(config).apply(&mut agents, config),
                Births::default()
            );
            assert_eq!(agents[0].food, food);
        }
        let mut agents = vec![founder(&world, 0, 0, 0, 20, 30)];
        let births = Reproduction::new(config).apply(&mut agents, config);
        assert_eq!(
            births,
            Births {
                count: 1,
                incurred_cost: 20,
                transferred_food: 10
            }
        );
        assert_eq!(agents[0].food, 0);
        let child = &agents[1];
        assert_eq!(child.food, 10);
        assert_eq!(
            (child.vision, child.metabolism),
            (agents[0].vision, agents[0].metabolism)
        );
        assert_eq!(child.lifecycle.unwrap().parent, Some(0));
        assert_eq!(child.lifecycle.unwrap().generation, 1);
        assert_eq!(child.lifecycle.unwrap().age, 0);
        assert_eq!(child.position().x + child.position().y, 1);
    }

    #[test]
    fn two_parents_contest_one_vacancy_and_loser_pays_nothing() {
        let config = Config::default()
            .with_options("demographics=1 reproduction=1 population=6")
            .unwrap();
        let world = World::seeded(42);
        let initial = || {
            vec![
                founder(&world, 0, 1, 0, 20, 30),
                founder(&world, 1, 3, 0, 20, 30),
                founder(&world, 2, 0, 0, 0, 0),
                founder(&world, 3, 1, 1, 0, 0),
                founder(&world, 4, 4, 0, 0, 0),
                founder(&world, 5, 3, 1, 0, 0),
            ]
        };
        let (mut a, mut b) = (initial(), initial());
        let (mut ra, mut rb) = (Reproduction::new(config), Reproduction::new(config));
        assert_eq!(ra.apply(&mut a, config), rb.apply(&mut b, config));
        assert_eq!(a, b);
        assert_eq!(a.len(), 7);
        assert_eq!(a[6].position(), Position { x: 2, y: 0 });
        assert_eq!(a[0].food + a[1].food, 30);
        assert_eq!(a[6].id, 6);

        a.pop();
        a[0].food = 30;
        a[1].food = 30;
        ra.apply(&mut a, config);
        assert_eq!(a[6].id, 7);
    }

    #[test]
    fn mutation_is_seeded_and_bounded() {
        let mut a = 42;
        let mut b = 42;
        let results: Vec<_> = (0..64)
            .map(|_| {
                let value = mutate(2, 9, 1, 3, 1000, &mut a);
                assert_eq!(value, mutate(2, 9, 1, 3, 1000, &mut b));
                value
            })
            .collect();
        assert!(results.iter().all(|&value| value == 1 || value == 3));
        assert!(results.contains(&1) && results.contains(&3));
        let before = a;
        assert_eq!(mutate(2, 1, 1, 3, 0, &mut a), 2);
        assert_eq!(a, before);
    }
}
