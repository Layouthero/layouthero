//! Print the semantic snapshot JSON for a document file.
//!
//! Usage: `lh-snapshot <document.json>`
//! The bytes are the canonical semantic snapshot from `lh_core::semantic_snapshot_json`.
//! SHA-256 of that UTF-8 text is the C1-03 content hash.

use std::env;
use std::fs;
use std::process::ExitCode;

fn main() -> ExitCode {
    let mut args = env::args().skip(1);
    let Some(path) = args.next() else {
        eprintln!("usage: lh-snapshot <document.json>");
        return ExitCode::from(2);
    };
    if args.next().is_some() {
        eprintln!("usage: lh-snapshot <document.json>");
        return ExitCode::from(2);
    }
    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(error) => {
            eprintln!("read {path}: {error}");
            return ExitCode::from(1);
        }
    };
    let document = match lh_core::parse_and_validate_json(&text) {
        Ok(document) => document,
        Err(error) => {
            eprintln!("invalid document {path}: {error}");
            return ExitCode::from(1);
        }
    };
    match lh_core::semantic_snapshot_json(&document) {
        Ok(json) => {
            println!("{json}");
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("snapshot {path}: {error}");
            ExitCode::from(1)
        }
    }
}
