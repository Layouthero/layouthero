//! V5-F01: the engine and the TypeScript core agree on the required features, on the project files of
//! the last build before V4.1 and on the refusal of the planned V4.1 names.

use lh_core::{SUPPORTED_FORMAT_FEATURES, from_json, migrate_json, to_json, validate_strict};
use serde_json::{Value, json};
use std::{fs, path::PathBuf};

const MIGRATIONS: &str = include_str!("../../../../packages/core/src/migrations.ts");
const PLANNED: &str = include_str!("../../../../packages/core/src/plannedFeatures.ts");

/// The set of the last build before V4.1, and one later set beside it for each feature added since.
const SETS: [&str; 36] = [
    "v4-baseline",
    "v41-layers",
    "v41-fonts",
    "v41-text-runs",
    "v41-paragraphs",
    "v41-lists",
    "v41-icons",
    "v41-variables",
    "v41-library",
    "v41-kinds",
    "v41-modes",
    "v41-components",
    "v41-component-sets",
    "v41-component-words",
    "v41-component-slots",
    "v41-emoji",
    "v41-cjk",
    "v41-chinese",
    "v41-export",
    "v43-gif",
    "v41-guides",
    "v41-styles-corners",
    "v41-grid-tracks",
    "v41-grid-place",
    "v5-layout-item",
    "v5-layout-space",
    "v5-layout-order",
    "v5-width-text",
    "v5-width-variant",
    "v41-structure",
    "v41-reading",
    "v41-shapes",
    "v41-path-box",
    "v54-links",
    "v54-search",
    "v54-files",
];

fn set_dir(set: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../packages/core/src/__fixtures__")
        .join(set)
}

/// The stored form (`toJson`) of every file of the set, by name.
fn stored_forms() -> Vec<(String, String)> {
    SETS.iter()
        .flat_map(|dir| {
            let set: Value =
                serde_json::from_str(&fs::read_to_string(set_dir(dir).join("set.json")).unwrap())
                    .unwrap();
            set["files"]
                .as_array()
                .unwrap()
                .iter()
                .map(|entry| {
                    let stored = entry["stored"].as_str().unwrap();
                    let text = fs::read_to_string(set_dir(dir).join(stored)).unwrap();
                    (entry["name"].as_str().unwrap().to_string(), text)
                })
                .collect::<Vec<_>>()
        })
        .collect()
}

/// Fields of the TypeScript format that the engine does not hold yet, so a file it writes loses them.
/// None today. A name listed here is taken off in the change that teaches the engine the field.
const NOT_HELD_BY_THE_ENGINE: [&str; 0] = [];

/// The same value read the same way from both writers: a `null` stands for an absent field, the
/// engine keeps colours and image adjustments as `f32` and writes `16.0` where TypeScript writes `16`.
fn comparable(value: &Value) -> Value {
    match value {
        Value::Number(number) => json!(number.as_f64().unwrap() as f32),
        Value::Array(items) => items.iter().map(comparable).collect(),
        Value::Object(map) => map
            .iter()
            .filter(|(key, item)| {
                !item.is_null() && !NOT_HELD_BY_THE_ENGINE.contains(&key.as_str())
            })
            .map(|(key, item)| (key.clone(), comparable(item)))
            .collect(),
        other => other.clone(),
    }
}

/// Every line of the TypeScript list has to be a name: a constant or a comment behind a name would
/// otherwise be skipped and the lists would pass as equal.
#[test]
fn the_supported_features_are_those_of_the_typescript_core() {
    let (_, rest) = MIGRATIONS
        .split_once("SUPPORTED_FORMAT_FEATURES = [")
        .unwrap();
    let (list, _) = rest.split_once("] as const").unwrap();
    let theirs: Vec<&str> = list
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with("//"))
        .map(|line| {
            line.strip_prefix('"')
                .and_then(|name| name.strip_suffix("\","))
                .unwrap_or_else(|| panic!("write the name as a string on its own line: {line}"))
        })
        .collect();
    assert_eq!(theirs, SUPPORTED_FORMAT_FEATURES);
}

#[test]
fn every_file_of_the_set_gets_the_same_required_features_and_keeps_its_content() {
    let files = stored_forms();
    assert!(files.len() >= 14);
    for (name, stored) in files {
        let document = from_json(&stored).unwrap_or_else(|error| panic!("{name}: {error}"));
        validate_strict(&document).unwrap_or_else(|error| panic!("{name}: {error}"));
        let written: Value = serde_json::from_str(&to_json(&document).unwrap()).unwrap();
        let theirs: Value = serde_json::from_str(&stored).unwrap();
        assert_eq!(
            written["manifest"].get("required_features"),
            theirs["manifest"].get("required_features"),
            "{name}: required_features"
        );
        for field in NOT_HELD_BY_THE_ENGINE {
            assert!(
                !written.to_string().contains(&format!("\"{field}\":")),
                "{name}: the engine writes {field} now"
            );
        }
        assert_eq!(comparable(&written), comparable(&theirs), "{name}: content");
    }
}

fn planned_names() -> Vec<&'static str> {
    PLANNED
        .lines()
        .filter_map(|line| line.trim().strip_prefix("{ name: \""))
        .map(|rest| rest.split_once('"').unwrap().0)
        .collect()
}

#[test]
fn a_planned_name_is_not_supported_and_a_document_that_needs_it_is_refused_by_name() {
    let names = planned_names();
    // The list gets shorter as cards add their fields; an empty one means that the parse above broke.
    assert!(!names.is_empty(), "no planned name was read");
    let (_, text) = stored_forms()
        .into_iter()
        .find(|(name, _)| name == "text")
        .unwrap();
    for name in names {
        assert!(!SUPPORTED_FORMAT_FEATURES.contains(&name), "{name}");
        let mut newer: Value = serde_json::from_str(&text).unwrap();
        newer["manifest"]["required_features"]
            .as_array_mut()
            .unwrap()
            .push(json!(name));
        for error in [
            from_json(&newer.to_string()).unwrap_err().to_string(),
            migrate_json(&newer.to_string()).unwrap_err().to_string(),
        ] {
            assert!(error.contains(name), "{error}");
        }
    }
}
