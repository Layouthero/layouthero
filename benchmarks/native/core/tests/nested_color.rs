//! A color of a copy that stands inside a component is the color of its main layer. The table is the one of
//! `packages/core/src/nestedColor.test.ts`.

use lh_core::components::nested_values;
use lh_core::{Id, from_json};
use serde_json::Value;
use std::collections::BTreeMap;

const FILE: &str = include_str!("../../../../packages/core/src/__fixtures__/nested-color.json");

#[test]
fn a_nested_copy_takes_the_color_it_is_shown_with() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    for case in file["cases"].as_array().expect("cases") {
        let name = case["name"].as_str().expect("name");
        let document = from_json(&case["document"].to_string()).expect(name);
        let owner = document
            .components
            .iter()
            .find(|component| component.id.as_str() == "outer")
            .expect(name);
        let layer = owner
            .nodes
            .iter()
            .find(|node| node.id.as_str() == "in")
            .expect(name);
        let mut placed = layer.clone();
        placed.paint = serde_json::from_value(case["placed"].clone()).expect(name);
        let outer: BTreeMap<String, Value> =
            serde_json::from_value(case["outer"].clone()).expect(name);
        let accepted: Vec<String> = serde_json::from_value(case["accepted"].clone()).expect(name);
        let template: Id = layer.id.clone();
        let values = nested_values(
            owner,
            &template,
            Some("card"),
            &outer,
            &accepted,
            &document.tokens,
            &document.components,
            Some(&placed),
        );
        let expected: BTreeMap<String, Value> =
            serde_json::from_value(case["expected"].clone()).expect(name);
        assert_eq!(values, expected, "{name}");
    }
}
