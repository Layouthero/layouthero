//! `components.width-variant.1`: the shared cases, the same file the web core reads.
#![recursion_limit = "256"]

use lh_core::Document;
use lh_core::component_sets::{component_sets_issue, member_for_width, width_value};
use serde_json::{Value, json};

const CASES: &str =
    include_str!("../../../../packages/core/src/__fixtures__/width-variant-cases.json");
const SETS: &str =
    include_str!("../../../../packages/core/src/__fixtures__/v41-component-sets/states.json");

fn cases(name: &str) -> Vec<Value> {
    serde_json::from_str::<Value>(CASES).unwrap()[name]
        .as_array()
        .unwrap()
        .clone()
}

fn document() -> Document {
    serde_json::from_str(SETS).unwrap()
}

#[test]
fn a_value_is_matched_to_the_name_of_a_range() {
    for case in cases("match") {
        let values: Vec<String> = serde_json::from_value(case["values"].clone()).unwrap();
        let found = width_value(&values, case["range"].as_str().unwrap());
        assert_eq!(found, case["value"].as_str(), "{}", case["name"]);
    }
}

#[test]
fn only_an_axis_without_states_follows_the_width() {
    for case in cases("validation") {
        let document = document();
        let mut sets = document.component_sets.clone();
        sets[0].width_axis = Some(case["width_axis"].as_str().unwrap().to_string());
        let issue = component_sets_issue(&sets, &document.components);
        match case["error"].as_str() {
            None => assert_eq!(issue, None, "{}", case["name"]),
            Some(words) => assert!(
                issue.as_deref().is_some_and(|found| found.contains(words)),
                "{}: {issue:?}",
                case["name"]
            ),
        }
    }
}

#[test]
fn the_variant_for_a_range() {
    let mut set = document().component_sets[0].clone();
    assert!(member_for_width(&set, &lh_core::Id::parse("ps").unwrap(), "Large").is_none());
    set.width_axis = Some("Size".into());
    for case in cases("member") {
        let id = lh_core::Id::parse(case["component"].as_str().unwrap()).unwrap();
        let found = member_for_width(&set, &id, case["range"].as_str().unwrap());
        assert_eq!(
            found.map(|member| member.component_id.as_str()),
            case["expected"].as_str(),
            "{}",
            case["name"]
        );
    }
}

#[test]
fn the_axis_is_kept_in_the_file_and_names_the_feature() {
    let mut value: Value = serde_json::from_str(SETS).unwrap();
    value["component_sets"][0]["width_axis"] = json!("Size");
    let document: Document = serde_json::from_value(value).unwrap();
    let written: Value = serde_json::from_str(&lh_core::to_json(&document).unwrap()).unwrap();
    assert_eq!(written["component_sets"][0]["width_axis"], "Size");
    let features = written["manifest"]["required_features"].as_array().unwrap();
    assert!(
        features.contains(&json!("components.width-variant.1")),
        "{features:?}"
    );
    lh_core::from_json(&serde_json::to_string(&written).unwrap()).expect("reads its own file");
}
