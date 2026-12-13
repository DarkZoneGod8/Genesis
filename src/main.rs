use genesis::agent::{harvest_and_metabolize, move_agents, spawn_baseline};
use genesis::{SIDE, World};

fn main() -> std::process::ExitCode {
    let seed = match std::env::args().nth(1) {
        Some(value) => match value.parse::<u64>() {
            Ok(seed) => seed,
            Err(_) => {
                eprintln!("Seed must be an unsigned 64-bit integer.");
                return std::process::ExitCode::FAILURE;
            }
        },
        None => 42,
    };
    let mut world = World::seeded(seed);
    println!(
        "{SIDE}x{SIDE} world, seed {seed}, total food: {}",
        world.total_food()
    );
    let mut agents = spawn_baseline(&world, seed);
    println!("Placed {} agents on distinct tiles.", agents.len());
    let proposed_moves = agents
        .iter()
        .filter(|agent| agent.propose_move(&world) != agent.position())
        .count();
    println!("{proposed_moves} agents proposed moving.");
    let mut movement_rng = seed ^ 0x4d4f_5645_0000_0001;
    let moved = move_agents(&mut agents, &world, &mut movement_rng);
    println!("{moved} agents moved.");
    let food = harvest_and_metabolize(&mut world, &mut agents);
    println!(
        "Harvested {}, consumed {}, deaths {}, survivors {}.",
        food.harvested,
        food.consumed,
        food.deaths,
        agents.len()
    );
    std::process::ExitCode::SUCCESS
}
