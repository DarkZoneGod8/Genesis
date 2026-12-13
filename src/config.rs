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
                _ => return Err(format!("unknown option {key}")),
            }
        }
        self.validate()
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
