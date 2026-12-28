//! The shared GIF cases, the same file `packages/core/src/gif.test.ts` reads.
//! `gif_info` walks blocks and never decodes pixels.

use lh_core::gif::{GifInfo, gif_info};
use serde_json::Value;
use std::path::PathBuf;

fn cases() -> Vec<Value> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../..")
        .join("packages/core/src/__fixtures__/gif-cases.json");
    serde_json::from_str(&std::fs::read_to_string(path).expect("gif-cases.json")).expect("cases")
}

fn value(c: u8) -> u32 {
    match c {
        b'A'..=b'Z' => u32::from(c - b'A'),
        b'a'..=b'z' => u32::from(c - b'a') + 26,
        b'0'..=b'9' => u32::from(c - b'0') + 52,
        b'+' => 62,
        b'/' => 63,
        _ => 0,
    }
}

fn decode(encoded: &str) -> Vec<u8> {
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

#[test]
fn the_shared_gif_cases() {
    for case in cases() {
        let name = case["name"].as_str().unwrap();
        let bytes = decode(case["bytes"].as_str().unwrap());
        let wanted = &case["expect"];
        if wanted["ok"].as_bool().unwrap_or(false) {
            let info: GifInfo = gif_info(&bytes).unwrap_or_else(|error| panic!("{name}: {error}"));
            assert_eq!(
                info.width,
                wanted["width"].as_u64().unwrap() as u16,
                "{name}"
            );
            assert_eq!(
                info.height,
                wanted["height"].as_u64().unwrap() as u16,
                "{name}"
            );
            assert_eq!(
                info.frames,
                wanted["frames"].as_u64().unwrap() as usize,
                "{name}"
            );
            assert_eq!(
                info.loop_count,
                wanted["loop_count"].as_u64().map(|n| n as u16),
                "{name}"
            );
            assert_eq!(
                info.duration_ms,
                wanted["duration_ms"].as_u64().unwrap(),
                "{name}"
            );
        } else {
            assert!(gif_info(&bytes).is_err(), "{name}");
        }
    }
}

#[test]
fn a_clean_end_after_the_last_whole_frame_needs_no_trailer() {
    let case = cases().into_iter().find(|c| c["name"] == "still").unwrap();
    let bytes = decode(case["bytes"].as_str().unwrap());
    assert_eq!(*bytes.last().unwrap(), 0x3b);
    assert!(gif_info(&bytes[..bytes.len() - 1]).is_ok());
}
