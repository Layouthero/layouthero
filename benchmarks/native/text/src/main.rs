//! Thin CLI for the N0-06 text spike. EXPERIMENTAL, NOT FOR PRODUCTION.

use lh_core::Id;
use lh_text::{FontFace, measure_text};
use std::env;
use std::fs;
use std::process;

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 4 {
        eprintln!("usage: lh-text <font.ttf> <text> <max_width>");
        process::exit(2);
    }
    let font_path = &args[1];
    let text = &args[2];
    let max_width: f32 = args[3].parse().expect("max_width must be a number");

    let font_data = match fs::read(font_path) {
        Ok(d) => d,
        Err(e) => {
            eprintln!("read font failed: {e}");
            process::exit(1);
        }
    };

    let face = FontFace {
        id: Id::new(),
        name: font_path.clone(),
        data_hash: format!("sha256:{}", font_data.len()), // placeholder digest
        variation_axes: vec![("wght".to_string(), 400.0)],
        license: "OFL-1.1".to_string(),
    };

    match measure_text(&font_data, &face, text, 16.0, max_width) {
        Ok(m) => {
            println!(
                "text={:?} width={:.2} height={:.2} lines={} asc={:.2} desc={:.2}",
                text,
                m.width,
                m.height,
                m.lines.len(),
                m.ascender,
                m.descender
            );
            for (i, line) in m.lines.iter().enumerate() {
                println!(
                    "  line {}: w={:.2} h={:.2} baseline={:.2} runs={} break={:?}",
                    i,
                    line.width,
                    line.height,
                    line.baseline_y,
                    line.runs.len(),
                    line.break_after
                );
                for run in &line.runs {
                    println!(
                        "    run: dir={:?} advance={:.2} glyphs={}",
                        run.direction,
                        run.advance,
                        run.glyphs.len()
                    );
                }
            }
        }
        Err(e) => {
            eprintln!("measure failed: {e}");
            process::exit(1);
        }
    }
}
