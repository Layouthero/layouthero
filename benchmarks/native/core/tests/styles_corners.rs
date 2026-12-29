//! 0.4.10: corners in an appearance style (`styles.corners.1`), the native mirror of `styles.test.ts`.
//! The document is the shared `styles-parity.json` with corners put on the `card` style.

use lh_core::styles::{StyleField, detach_styles, styled_node};
use lh_core::{TokenBindingProperty, from_json, to_json, validate};
use serde_json::{Value, json};

const FILE: &str = include_str!("../../../../packages/core/src/__fixtures__/styles-parity.json");
fn corners() -> Value {
    json!({"radii": [8.0, 8.0, 8.0, 8.0], "smooth": 0.5, "proportion_lock": true})
}
fn own() -> Value {
    json!({"radii": [3.0, 3.0, 3.0, 3.0], "smooth": 0.0, "proportion_lock": false})
}

fn base() -> Value {
    serde_json::from_str::<Value>(FILE).expect("fixture")["document"].clone()
}

fn with_corners(corners: Value) -> Value {
    let mut raw = base();
    raw["styles"][0]["corners"] = corners;
    raw
}

fn document(raw: &Value) -> lh_core::Document {
    from_json(&raw.to_string()).expect("reads")
}

fn corners_of(node: &lh_core::Node) -> Value {
    serde_json::to_value(
        node.surface
            .as_ref()
            .expect("surface")
            .corners
            .as_ref()
            .expect("corners"),
    )
    .expect("json")
}

#[test]
fn gives_the_corners_and_drops_the_radius_variable() {
    let document = document(&with_corners(corners()));
    let node = document.manifest.pages[0]
        .nodes
        .iter()
        .find(|node| node.id.as_str() == "box")
        .expect("box");
    let shown = styled_node(&document, node);
    assert_eq!(corners_of(&shown), corners());
    assert!(
        shown
            .token_bindings
            .as_ref()
            .is_some_and(|bindings| bindings.get(TokenBindingProperty::Radius).is_none())
    );
}

#[test]
fn detaches_with_the_corners_and_drops_the_radius_variable() {
    let document = document(&with_corners(corners()));
    let mut node = document.manifest.pages[0]
        .nodes
        .iter()
        .find(|node| node.id.as_str() == "box")
        .cloned()
        .expect("box");
    detach_styles(&document, &mut node, &[StyleField::Style]);
    assert_eq!(corners_of(&node), corners());
    assert!(
        node.token_bindings
            .as_ref()
            .is_some_and(|bindings| bindings.get(TokenBindingProperty::Radius).is_none())
    );
}

#[test]
fn a_text_and_an_ellipse_ignore_them() {
    for kind in ["text", "ellipse"] {
        let mut raw = with_corners(corners());
        let nodes = raw["manifest"]["pages"][0]["nodes"]
            .as_array_mut()
            .expect("nodes");
        let box_node = nodes
            .iter_mut()
            .find(|node| node["id"] == "box")
            .expect("box");
        box_node["kind"] = kind.into();
        box_node["surface"] = json!({"corners": own()});
        if kind == "text" {
            box_node["text"] = json!({"characters": "Hi", "font_size": 16.0, "font_id": "f"});
        }
        let document = document(&raw);
        let node = document.manifest.pages[0]
            .nodes
            .iter()
            .find(|node| node.id.as_str() == "box")
            .expect("box");
        let shown = styled_node(&document, node);
        assert_eq!(corners_of(&shown), own(), "{kind}");
    }
}

#[test]
fn refuses_corners_in_an_effect_style_and_bad_numbers() {
    let mut effect = base();
    effect["styles"][1]["corners"] = corners();
    let parsed = from_json(&effect.to_string()).and_then(|document| validate(&document));
    assert!(
        parsed
            .expect_err("refused")
            .to_string()
            .to_lowercase()
            .contains("corners"),
        "an effect style with corners"
    );
    let bad = with_corners(
        json!({"radii": [1.0, 2.0, 3.0, 4.0], "smooth": 2.0, "proportion_lock": false}),
    );
    assert!(
        validate(&document(&bad))
            .expect_err("refused")
            .to_string()
            .to_lowercase()
            .contains("corners"),
        "bad numbers"
    );
}

#[test]
fn a_document_with_corners_on_a_style_needs_the_feature() {
    let document = document(&with_corners(corners()));
    let written: Value = serde_json::from_str(&to_json(&document).expect("writes")).expect("json");
    let needs = written["manifest"]["required_features"]
        .as_array()
        .expect("required_features");
    assert!(
        needs.iter().any(|name| name == "styles.corners.1"),
        "{needs:?}"
    );
}
