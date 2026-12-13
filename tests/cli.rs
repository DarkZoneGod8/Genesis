use std::process::Command;

#[test]
fn legacy_cli_keeps_its_m12_header_and_first_tick() {
    let out = Command::new(env!("CARGO_BIN_EXE_genesis"))
        .args(["42", "1"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let csv = String::from_utf8(out.stdout).unwrap();
    assert_eq!(
        csv,
        "tick,living_population,total_environmental_food,total_agent_food,average_agent_food,food_regenerated,food_harvested,food_consumed,deaths,cumulative_deaths,successful_movements\n1,100,41063,1172,11.720000,0,272,100,0,0,87\n"
    );
}

#[test]
fn batch_retains_extinct_and_invalid_runs() {
    let out = Command::new(env!("CARGO_BIN_EXE_experiment"))
        .args([
            "42",
            "ticks=2 initial_food=0 harvest=0",
            "ticks=2 population=4097",
        ])
        .output()
        .unwrap();
    assert!(!out.status.success());
    let csv = String::from_utf8(out.stdout).unwrap();
    let rows: Vec<_> = csv.lines().collect();
    assert_eq!(rows.len(), 3);
    assert!(rows[1].contains(",extinct,"));
    assert!(rows[2].contains(",invalid_configuration,"));
}
