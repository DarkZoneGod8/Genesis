use crate::simulation::Simulation;

#[derive(Debug, PartialEq)]
pub struct ResearchMetrics {
    pub survival: Option<f64>,
    pub density: f64,
    pub mean: Option<f64>,
    pub median: Option<f64>,
    pub maximum: Option<u32>,
    pub gini: Option<f64>,
}

impl ResearchMetrics {
    pub fn collect(sim: &Simulation) -> Self {
        let mut stats = Self::from_food(
            sim.agents().iter().map(|agent| agent.food).collect(),
            sim.config().population,
            sim.world().generated_area(),
        );
        if sim.config().demographics && sim.config().population > 0 {
            let founders = sim
                .agents()
                .iter()
                .filter(|agent| agent.lifecycle.is_some_and(|life| life.parent.is_none()))
                .count();
            stats.survival = Some(founders as f64 / sim.config().population as f64);
        }
        stats
    }

    fn from_food(mut food: Vec<u32>, initial_population: usize, area: usize) -> Self {
        food.sort_unstable();
        let n = food.len();
        let total: u64 = food.iter().copied().map(u64::from).sum();
        let weighted: u64 = food
            .iter()
            .enumerate()
            .map(|(i, &amount)| (i as u64 + 1) * u64::from(amount))
            .sum();
        Self {
            survival: (initial_population > 0).then(|| n as f64 / initial_population as f64),
            density: n as f64 / area as f64,
            mean: (n > 0).then(|| total as f64 / n as f64),
            median: (n > 0).then(|| (f64::from(food[(n - 1) / 2]) + f64::from(food[n / 2])) / 2.0),
            maximum: food.last().copied(),
            gini: (total > 0)
                .then(|| (2.0 * weighted as f64 / total as f64 - (n as f64 + 1.0)) / n as f64),
        }
    }

    pub const CSV_COLUMNS: &str = "survival_fraction,population_density,mean_agent_food,median_agent_food,max_agent_food,gini,movement_frequency";

    pub fn csv(&self, movement: Option<f64>) -> String {
        let decimal = |value: Option<f64>| value.map(|n| format!("{n:.9}")).unwrap_or_default();
        format!(
            "{},{},{},{},{},{},{}",
            decimal(self.survival),
            decimal(Some(self.density)),
            decimal(self.mean),
            decimal(self.median),
            self.maximum.map(|n| n.to_string()).unwrap_or_default(),
            decimal(self.gini),
            decimal(movement)
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::simulation::Config;

    #[test]
    fn gini_and_inventory_statistics_handle_known_values_and_empty_cases() {
        let sim = Simulation::new(
            Config::default()
                .with_options("population=2 harvest=0 metabolism=0")
                .unwrap(),
        );
        assert_eq!(ResearchMetrics::collect(&sim).gini, Some(0.0));
        let empty = Simulation::new(Config::default().with_options("population=0").unwrap());
        assert_eq!(ResearchMetrics::collect(&empty).gini, None);
        assert_eq!(ResearchMetrics::collect(&empty).median, None);
        let zero = Simulation::new(Config::default().with_options("initial_food=0").unwrap());
        assert_eq!(ResearchMetrics::collect(&zero).gini, None);
        let metrics = ResearchMetrics::from_food(vec![3, 0], 2, 4096);
        assert_eq!(metrics.gini, Some(0.5));
        assert_eq!(metrics.median, Some(1.5));
        assert_eq!(metrics.maximum, Some(3));
    }
}

pub const LIFECYCLE_COLUMNS: &str = "births,cumulative_births,starvation_deaths,old_age_deaths,reproduction_cost,reproduction_transfer,discarded_death_food,max_generation,mean_age,median_age,mean_vision,mean_metabolism,vision_distribution,metabolism_distribution";

#[derive(Debug, PartialEq)]
pub struct PopulationTraits {
    pub mean_age: Option<f64>,
    pub median_age: Option<f64>,
    pub mean_vision: Option<f64>,
    pub mean_metabolism: Option<f64>,
    pub vision_distribution: std::collections::BTreeMap<usize, usize>,
    pub metabolism_distribution: std::collections::BTreeMap<u32, usize>,
}

impl PopulationTraits {
    pub fn collect(sim: &Simulation) -> Self {
        let agents = sim.agents();
        let mut ages: Vec<_> = agents
            .iter()
            .filter_map(|agent| agent.lifecycle.map(|life| life.age))
            .collect();
        ages.sort_unstable();
        let n = agents.len();
        let a = ages.len();
        let mut vision_distribution = std::collections::BTreeMap::new();
        let mut metabolism_distribution = std::collections::BTreeMap::new();
        for agent in agents {
            *vision_distribution.entry(agent.vision).or_insert(0) += 1;
            *metabolism_distribution.entry(agent.metabolism).or_insert(0) += 1;
        }
        Self {
            mean_age: (a > 0).then(|| ages.iter().map(|&age| age as f64).sum::<f64>() / a as f64),
            median_age: (a > 0).then(|| (ages[(a - 1) / 2] as f64 + ages[a / 2] as f64) / 2.0),
            mean_vision: (n > 0)
                .then(|| agents.iter().map(|agent| agent.vision as f64).sum::<f64>() / n as f64),
            mean_metabolism: (n > 0).then(|| {
                agents
                    .iter()
                    .map(|agent| f64::from(agent.metabolism))
                    .sum::<f64>()
                    / n as f64
            }),
            vision_distribution,
            metabolism_distribution,
        }
    }

    pub fn csv(&self) -> String {
        fn bins<T: std::fmt::Display>(map: &std::collections::BTreeMap<T, usize>) -> String {
            map.iter()
                .map(|(value, count)| format!("{value}:{count}"))
                .collect::<Vec<_>>()
                .join("|")
        }
        let decimal = |value: Option<f64>| value.map(|n| format!("{n:.9}")).unwrap_or_default();
        format!(
            "{},{},{},{},{},{}",
            decimal(self.mean_age),
            decimal(self.median_age),
            decimal(self.mean_vision),
            decimal(self.mean_metabolism),
            bins(&self.vision_distribution),
            bins(&self.metabolism_distribution)
        )
    }
}
