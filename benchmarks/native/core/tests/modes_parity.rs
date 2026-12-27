//! V5-F05 (0.3.2): both cores accept and refuse the same documents with modes; see `modesParity.test.ts`.

use lh_core::{
    ArtworkTheme, Paint, from_json, resolve_node_paint, to_json, validate,
    variables::with_bound_values,
};
use serde_json::Value;

const FIXTURE: &str = include_str!("../../../../packages/core/src/__fixtures__/modes-parity.json");

fn changed(document: &Value, set: &Value) -> String {
    let mut document = document.clone();
    for change in set.as_array().expect("changes") {
        let mut at = &mut document;
        for key in change[0].as_array().expect("a path") {
            at = match key.as_str() {
                Some(name) => {
                    let object = at.as_object_mut().expect("an object");
                    object.entry(name).or_insert(Value::Null)
                }
                None => &mut at[usize::try_from(key.as_u64().expect("an index")).expect("small")],
            };
        }
        *at = change[1].clone();
    }
    document.to_string()
}

#[test]
fn the_whole_document_reads_holds_and_is_written_back() {
    let file: Value = serde_json::from_str(FIXTURE).expect("fixture");
    let document = from_json(&file["document"].to_string()).expect("reads");
    validate(&document).expect("holds");
    let written = to_json(&document).expect("writes");
    assert_eq!(from_json(&written).expect("reads its own file"), document);
    assert!(written.contains("mode_values"));
}

#[test]
fn the_others_are_refused() {
    let file: Value = serde_json::from_str(FIXTURE).expect("fixture");
    for case in file["refused"].as_array().expect("cases") {
        let why = case["why"].as_str().expect("why");
        let said = case["said"].as_str().expect("said").to_lowercase();
        let refused = from_json(&changed(&file["document"], &case["set"]))
            .and_then(|document| validate(&document));
        let message = refused.expect_err(why).to_string().to_lowercase();
        assert!(message.contains(&said), "{why}: {message}");
    }
}

#[test]
fn layers_take_the_values_of_the_modes_in_force() {
    let file: Value = serde_json::from_str(FIXTURE).expect("fixture");
    let document = from_json(&file["seen"].to_string()).expect("reads");
    validate(&document).expect("holds");
    for case in file["resolved"].as_array().expect("cases") {
        let theme = match case["theme"].as_str().expect("theme") {
            "dark" => ArtworkTheme::Dark,
            _ => ArtworkTheme::Light,
        };
        let mut seen = document.clone();
        seen.manifest.artwork_theme = Some(theme);
        let bound = with_bound_values(&seen);
        for node in &bound.manifest.pages[0].nodes {
            let paint = match resolve_node_paint(&bound, node, theme) {
                Paint::Solid { r, g, b, .. } => vec![r, g, b],
                Paint::None => Vec::new(),
            };
            let got = serde_json::json!([paint, node.geometry.width, node.geometry.height]);
            let expected = &case["layers"][node.id.as_str()];
            assert_eq!(
                got.to_string().replace(".0", ""),
                expected.to_string(),
                "{} {theme:?}",
                node.id
            );
        }
    }
}
