//! GPU path evaluation binary — N0-09 spike. EXPERIMENTAL, NOT FOR PRODUCTION.
//! Runs GPU vs CPU timing comparison on M1 Pro (Metal).

use lh_gpu::evaluate;

fn main() {
    let result = evaluate(390.0, 100.0, 5);
    println!("{:#?}", result);
    if result.gpu_available {
        match &result.gpu_ms {
            Some(ms) => {
                println!("GPU p95: {:.3} ms | CPU p95: {:.3} ms", ms, result.cpu_ms);
            }
            None => println!(
                "GPU available but render timed out; CPU p95: {:.3} ms",
                result.cpu_ms
            ),
        }
    } else {
        println!(
            "GPU unavailable: {:?}; CPU p95: {:.3} ms",
            result.status, result.cpu_ms
        );
    }
}
