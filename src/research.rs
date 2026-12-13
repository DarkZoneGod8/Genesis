use crate::{SIDE, simulation::Simulation};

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
        Self::from_food(
            sim.agents().iter().map(|agent| agent.food).collect(),
            sim.config().population,
        )
    }

    fn from_food(mut food: Vec<u32>, initial_population: usize) -> Self {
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
            density: n as f64 / (SIDE * SIDE) as f64,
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
        let metrics = ResearchMetrics::from_food(vec![3, 0], 2);
        assert_eq!(metrics.gini, Some(0.5));
        assert_eq!(metrics.median, Some(1.5));
        assert_eq!(metrics.maximum, Some(3));
    }
}
