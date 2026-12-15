use crate::{MAX_CAPACITY, SIDE, landscape::Landscape};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Config {
    pub seed: u64,
    pub ticks: u64,
    pub population: usize,
    pub initial_food: u32,
    pub vision: usize,
    pub metabolism: u32,
    pub harvest: u32,
    pub regeneration: u32,
    pub landscape: Landscape,
    pub expandable: bool,
    pub chunk_budget: usize,
    pub demographics: bool,
    pub initial_age: u64,
    pub lifespan: u64,
    pub maturity: u64,
    pub reproduction: bool,
    pub birth_interval: u64,
    pub birth_cost: u32,
    pub offspring_food: u32,
    pub mutation_per_mille: u32,
    pub vision_mutation: usize,
    pub metabolism_mutation: u32,
    pub vision_min: usize,
    pub vision_max: usize,
    pub metabolism_min: u32,
    pub metabolism_max: u32,
    pub terrain: bool,
    pub sea_level: u16,
    pub continental_scale: u32,
    pub terrain_roughness: u16,
    pub moisture_scale: u32,
    pub fertility_multiplier: u16,
    pub terrain_version: u8,
    pub cognition: crate::cognition::Policy,
    pub memory_capacity: usize,
    pub planning_depth: usize,
    pub planning_expansions: usize,
    pub cognitive_metrics: bool,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            seed: 42,
            ticks: 1,
            population: 100,
            initial_food: 10,
            vision: 3,
            metabolism: 1,
            harvest: 3,
            regeneration: 1,
            landscape: Landscape::Random,
            expandable: false,
            chunk_budget: 16,
            demographics: false,
            initial_age: 0,
            lifespan: 200,
            maturity: 20,
            reproduction: false,
            birth_interval: 20,
            birth_cost: 20,
            offspring_food: 10,
            mutation_per_mille: 0,
            vision_mutation: 1,
            metabolism_mutation: 1,
            vision_min: 1,
            vision_max: 6,
            metabolism_min: 1,
            metabolism_max: 3,
            terrain: false,
            sea_level: 4500,
            continental_scale: 512,
            terrain_roughness: 700,
            moisture_scale: 256,
            fertility_multiplier: 1000,
            terrain_version: 1,
            cognition: crate::cognition::Policy::Greedy,
            memory_capacity: 512,
            planning_depth: 32,
            planning_expansions: 1024,
            cognitive_metrics: false,
        }
    }
}

impl Config {
    pub fn validate(self) -> Result<Self, String> {
        if self.population > SIDE * SIDE {
            return Err(format!("population must be 0 through {}", SIDE * SIDE));
        }
        if self.vision > 2 * (SIDE - 1) {
            return Err(format!("vision must be 0 through {}", 2 * (SIDE - 1)));
        }
        if self.regeneration > MAX_CAPACITY {
            return Err(format!("regeneration must be 0 through {MAX_CAPACITY}"));
        }
        if self.demographics
            && (self.lifespan == 0
                || self.initial_age >= self.lifespan
                || self.maturity >= self.lifespan)
        {
            return Err("initial age and maturity must be below a positive lifespan".into());
        }
        if self.reproduction && !self.demographics {
            return Err("reproduction requires demographics=1".into());
        }
        if self.birth_interval == 0 || self.birth_cost.checked_add(self.offspring_food).is_none() {
            return Err(
                "birth interval must be positive and birth food must fit in inventory".into(),
            );
        }
        if self.mutation_per_mille > 1000 || (self.mutation_per_mille > 0 && !self.reproduction) {
            return Err("mutation requires reproduction and a probability from 0 to 1000".into());
        }
        if self.vision_min > self.vision_max
            || self.vision_max > 2 * (SIDE - 1)
            || self.metabolism_min > self.metabolism_max
            || (self.mutation_per_mille > 0
                && (!(self.vision_min..=self.vision_max).contains(&self.vision)
                    || !(self.metabolism_min..=self.metabolism_max).contains(&self.metabolism)))
        {
            return Err("invalid trait bounds or founder traits outside mutation bounds".into());
        }
        if !(1..=256).contains(&self.chunk_budget) {
            return Err("chunk_budget must be 1 through 256, including the initial chunk".into());
        }
        if self.expandable && self.landscape != Landscape::Random {
            return Err("expandable worlds currently require landscape=random".into());
        }
        if self.terrain && self.landscape != Landscape::Random {
            return Err("terrain=1 currently requires landscape=random; legacy landscapes rearrange resources rather than geography".into());
        }
        let (continental_min, moisture_min) = if self.terrain_version == 3 {
            (64, 32)
        } else {
            (128, 128)
        };
        if !(1000..=9000).contains(&self.sea_level)
            || !(continental_min..=8192).contains(&self.continental_scale)
            || self.terrain_roughness > 2000
            || !(moisture_min..=8192).contains(&self.moisture_scale)
            || !(100..=2000).contains(&self.fertility_multiplier)
        {
            return Err(format!(
                "terrain settings out of range: sea_level 1000..9000, continental_scale {continental_min}..8192, moisture_scale {moisture_min}..8192, roughness 0..2000, fertility_multiplier 100..2000"
            ));
        }
        if !(1..=3).contains(&self.terrain_version) {
            return Err("terrain_version must be 1, 2 or 3".into());
        }
        if self.memory_capacity > 16_384
            || self.planning_depth > 256
            || self.planning_expansions > 65_536
        {
            return Err(
                "memory_capacity, planning_depth, or planning_expansions exceeds its bound".into(),
            );
        }
        Ok(self)
    }

    pub fn with_options(mut self, options: &str) -> Result<Self, String> {
        fn number<T: std::str::FromStr>(key: &str, value: &str) -> Result<T, String> {
            value
                .parse()
                .map_err(|_| format!("{key} must be a supported unsigned integer"))
        }
        let mut keys = std::collections::BTreeSet::new();
        for option in options.split_whitespace() {
            let (key, value) = option.split_once('=').ok_or("expected key=value")?;
            if !keys.insert(key) {
                return Err(format!("duplicate option {key}"));
            }
            match key {
                "seed" => self.seed = number(key, value)?,
                "ticks" => self.ticks = number(key, value)?,
                "population" => self.population = number(key, value)?,
                "initial_food" => self.initial_food = number(key, value)?,
                "vision" => self.vision = number(key, value)?,
                "metabolism" => self.metabolism = number(key, value)?,
                "harvest" => self.harvest = number(key, value)?,
                "regeneration" => self.regeneration = number(key, value)?,
                "landscape" => self.landscape = value.parse()?,
                "expandable" => {
                    self.expandable = match value {
                        "0" => false,
                        "1" => true,
                        _ => return Err("expandable must be 0 or 1".into()),
                    }
                }
                "chunk_budget" => self.chunk_budget = number(key, value)?,
                "demographics" => {
                    self.demographics = match value {
                        "0" => false,
                        "1" => true,
                        _ => return Err("demographics must be 0 or 1".into()),
                    }
                }
                "initial_age" => self.initial_age = number(key, value)?,
                "lifespan" => self.lifespan = number(key, value)?,
                "maturity" => self.maturity = number(key, value)?,
                "reproduction" => {
                    self.reproduction = match value {
                        "0" => false,
                        "1" => true,
                        _ => return Err("reproduction must be 0 or 1".into()),
                    }
                }
                "birth_interval" => self.birth_interval = number(key, value)?,
                "birth_cost" => self.birth_cost = number(key, value)?,
                "offspring_food" => self.offspring_food = number(key, value)?,
                "mutation_per_mille" => self.mutation_per_mille = number(key, value)?,
                "vision_mutation" => self.vision_mutation = number(key, value)?,
                "metabolism_mutation" => self.metabolism_mutation = number(key, value)?,
                "vision_min" => self.vision_min = number(key, value)?,
                "vision_max" => self.vision_max = number(key, value)?,
                "metabolism_min" => self.metabolism_min = number(key, value)?,
                "metabolism_max" => self.metabolism_max = number(key, value)?,
                "terrain" => self.terrain = boolean(key, value)?,
                "sea_level" => self.sea_level = number(key, value)?,
                "continental_scale" => self.continental_scale = number(key, value)?,
                "terrain_roughness" => self.terrain_roughness = number(key, value)?,
                "moisture_scale" => self.moisture_scale = number(key, value)?,
                "fertility_multiplier" => self.fertility_multiplier = number(key, value)?,
                "terrain_version" => self.terrain_version = number(key, value)?,
                "policy" => self.cognition = value.parse()?,
                "memory_capacity" => self.memory_capacity = number(key, value)?,
                "planning_depth" => self.planning_depth = number(key, value)?,
                "planning_expansions" => self.planning_expansions = number(key, value)?,
                "cognitive_metrics" => self.cognitive_metrics = boolean(key, value)?,
                _ => return Err(format!("unknown option {key}")),
            }
        }
        self.validate()
    }
}

fn boolean(key: &str, value: &str) -> Result<bool, String> {
    match value {
        "0" => Ok(false),
        "1" => Ok(true),
        _ => Err(format!("{key} must be 0 or 1")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_bounds_and_rejects_malformed_options() {
        for options in [
            "population=4097",
            "vision=127",
            "regeneration=21",
            "seed=-1",
            "landscape=other",
            "ticks=0 ticks=1",
            "unknown=1",
            "expandable=1 landscape=clustered",
            "expandable=1 chunk_budget=0",
            "terrain=1 landscape=central",
            "terrain=1 sea_level=9999",
            "terrain=1 continental_scale=1",
            "terrain_version=4",
            "policy=omniscient",
            "memory_capacity=16385",
            "chunk_budget=257",
            "harvest",
        ] {
            assert!(
                Config::default().with_options(options).is_err(),
                "{options}"
            );
        }
        assert!(
            Config::default()
                .with_options("ticks=0 population=0 metabolism=0 harvest=0 regeneration=0 vision=0")
                .is_ok()
        );
    }
}
