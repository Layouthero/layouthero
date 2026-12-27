//! The sections and export areas of a page and the grids of a frame are held by the engine: written as they were
//! read, and accepted or refused as by the TypeScript core.

use lh_core::{from_json, to_json, validate_strict};
use serde_json::Value;

const STORED: &str = include_str!("../../../../packages/core/src/__fixtures__/editor-fields.json");
const TABLE: &str =
    include_str!("../../../../packages/core/src/__fixtures__/editor-field-cases.json");

/// Every `"key":value` of a canonical JSON text, byte for byte. No string of the fixture holds a bracket.
fn parts<'a>(text: &'a str, key: &str) -> Vec<&'a str> {
    let name = format!("\"{key}\":");
    text.match_indices(&name)
        .map(|(start, _)| {
            let mut depth = 0;
            let end = text[start + name.len()..]
                .find(|c| {
                    match c {
                        '[' | '{' => depth += 1,
                        ']' | '}' => depth -= 1,
                        _ => {}
                    }
                    depth == 0
                })
                .unwrap();
            &text[start..=start + name.len() + end]
        })
        .collect()
}

#[test]
fn a_stored_file_keeps_every_editor_field_as_it_was_written() {
    let document = from_json(STORED).unwrap();
    validate_strict(&document).unwrap();
    let written = to_json(&document).unwrap();
    for (key, count) in [
        ("sections", 1),
        ("export_areas", 1),
        ("layout_grids", 2),
        ("baseline_grid", 3),
    ] {
        let theirs = parts(STORED, key);
        assert_eq!(theirs.len(), count, "{key} in the fixture");
        assert_eq!(parts(&written, key), theirs, "{key}");
    }
}

#[test]
fn both_cores_accept_and_refuse_the_same_editor_fields() {
    let table: Value = serde_json::from_str(TABLE).unwrap();
    let wrong: Vec<&str> = table["cases"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|case| {
            let mut document = table["base"].clone();
            let page = &mut document["manifest"]["pages"][0];
            for (key, at) in [("frame", 0), ("rect", 2)] {
                for (name, value) in case[key].as_object().into_iter().flatten() {
                    page["nodes"][at][name] = value.clone();
                }
            }
            for (name, value) in case["page"].as_object().into_iter().flatten() {
                page[name] = value.clone();
            }
            let loads = from_json(&document.to_string())
                .and_then(|document| validate_strict(&document))
                .is_ok();
            loads != case["ok"].as_bool().unwrap()
        })
        .map(|case| case["name"].as_str().unwrap())
        .collect();
    assert_eq!(wrong, Vec::<&str>::new());
}
