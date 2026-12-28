//! The random proof for `gif_info`: the same 2,000 damaged copies `packages/core/src/gif.fuzz.test.ts`
//! applies. No crash, under 50 ms each, and the same count of answers as the TypeScript core.

use lh_core::gif::gif_info;
use serde_json::Value;
use std::path::PathBuf;
use std::time::{Duration, Instant};

fn mulberry32(seed: u32) -> impl FnMut() -> f64 {
    let mut state = seed;
    move || {
        state = state.wrapping_add(0x6d2b79f5);
        let mut t = state;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4_294_967_296.0
    }
}

fn decode(encoded: &str) -> Vec<u8> {
    let value = |c: u8| -> u32 {
        match c {
            b'A'..=b'Z' => u32::from(c - b'A'),
            b'a'..=b'z' => u32::from(c - b'a') + 26,
            b'0'..=b'9' => u32::from(c - b'0') + 52,
            b'+' => 62,
            b'/' => 63,
            _ => 0,
        }
    };
    let mut out = Vec::new();
    let mut rest: u32 = 0;
    let mut bits = 0u32;
    for c in encoded.bytes() {
        if c == b'=' {
            break;
        }
        rest = (rest << 6) | value(c);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((rest >> bits) as u8);
        }
    }
    out
}

fn sources() -> Vec<Vec<u8>> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../..")
        .join("packages/core/src/__fixtures__/gif-cases.json");
    let cases: Value =
        serde_json::from_str(&std::fs::read_to_string(path).expect("gif-cases.json"))
            .expect("cases");
    ["still", "two-frames", "loop-three"]
        .iter()
        .map(|name| {
            decode(
                cases
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|case| case["name"] == *name)
                    .unwrap()["bytes"]
                    .as_str()
                    .unwrap(),
            )
        })
        .collect()
}

fn damaged(i: usize, sources: &[Vec<u8>]) -> Vec<u8> {
    let source = &sources[i % sources.len()];
    let mut rng = mulberry32(0xc0ffee + i as u32);
    let mut copy = source.clone();
    match i % 3 {
        0 => copy.truncate((rng() * (copy.len() + 1) as f64) as usize),
        1 => {
            let at = (rng() * copy.len() as f64) as usize;
            copy[at] ^= 1 + (rng() * 255.0) as u8;
        }
        _ => {
            let at = 13 + (rng() * (copy.len().saturating_sub(13).max(1)) as f64) as usize;
            copy[at] = (rng() * 256.0) as u8;
        }
    }
    copy
}

#[test]
fn two_thousand_damaged_gifs_never_crash_and_stay_fast() {
    let sources = sources();
    let mut ok = 0usize;
    for i in 0..2000 {
        let started = Instant::now();
        if gif_info(&damaged(i, &sources)).is_ok() {
            ok += 1;
        }
        assert!(started.elapsed() < Duration::from_millis(50), "case {i}");
    }
    // Pinned by the TypeScript twin (packages/core/src/gif.fuzz.test.ts).
    assert_eq!(ok, 1054);
}
