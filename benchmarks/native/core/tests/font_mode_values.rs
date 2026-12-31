//! A font that only a mode value of a variable draws is in use, in both cores; see `fontModeValues.test.ts`.

use lh_core::{font_uses, from_json, validate};
use serde_json::Value;

const FILE: &str = include_str!("../../../../packages/core/src/__fixtures__/font-mode-values.json");

#[test]
fn a_font_in_the_mode_values_of_a_variable_is_in_use() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    for case in file["cases"].as_array().expect("cases") {
        let why = case["why"].as_str().expect("why");
        let mut raw = file["document"].clone();
        raw["tokens"] = case["tokens"].clone();
        let nodes = case["nodes"].clone();
        raw["manifest"]["pages"][0]["ordered_root_ids"] = nodes
            .as_array()
            .expect("nodes")
            .iter()
            .map(|node| node["id"].clone())
            .collect();
        raw["manifest"]["pages"][0]["nodes"] = nodes;
        let document = from_json(&raw.to_string()).expect(why);
        validate(&document).expect(why);
        let expected: Vec<&str> = case["uses"]
            .as_array()
            .expect("uses")
            .iter()
            .map(|name| name.as_str().expect("name"))
            .collect();
        let sha = case["sha"].as_str().expect("sha");
        assert_eq!(font_uses(&document, sha), expected, "{why}");
    }
}
