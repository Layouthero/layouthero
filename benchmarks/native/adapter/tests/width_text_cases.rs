//! `layout.width-text.1` through the engine: the boxes of the shared document at each width, with a
//! text style below the value of the range.
#![recursion_limit = "256"]

use lh_adapter::{ProjectionProfile, ProjectionSession};
use serde_json::Value;

#[test]
fn a_width_range_sizes_the_texts_the_engine_lays_out() {
    let cases: Value = serde_json::from_str(include_str!(
        "../../../../packages/core/src/__fixtures__/width-text-cases.json"
    ))
    .unwrap();
    let document = cases["layout"]["document"].to_string();
    let mut failed = Vec::new();
    for entry in cases["layout"]["widths"].as_array().unwrap() {
        let width = entry["width"].as_f64().unwrap() as f32;
        let session =
            ProjectionSession::open_profile(&document, width, 600.0, ProjectionProfile::Shapes)
                .unwrap();
        let scene = session.scene().unwrap();
        let root = scene.nodes.iter().find(|node| node.id == "root").unwrap();
        for (id, expected) in entry["boxes"].as_object().unwrap() {
            let node = scene.nodes.iter().find(|node| node.id == *id).unwrap();
            let found = [node.x - root.x, node.y - root.y, node.width, node.height];
            for (axis, (value, wanted)) in
                found.iter().zip(expected.as_array().unwrap()).enumerate()
            {
                if (f64::from(*value) - wanted.as_f64().unwrap()).abs() > 0.5 {
                    failed.push(format!("{width} px: {id}[{axis}] is {value}, not {wanted}"));
                }
            }
        }
    }
    assert!(failed.is_empty(), "{}", failed.join("\n"));
}

/// A run with a size of its own keeps it; the rest of the text, and a superscript without one,
/// take the size of the range.
#[test]
fn a_run_with_its_own_size_keeps_it_in_a_range() {
    let text = |runs: Value| {
        serde_json::json!({
            "components": [],
            "tokens": [],
            "manifest": {
                "active_branch": null,
                "breakpoints": [{"id": "narrow", "name": "Narrow", "min_width": 0, "max_width": 500}],
                "created_at": "2026-12-28T00:00:00.000Z",
                "updated_at": "2026-12-28T00:00:00.000Z",
                "document_id": "doc", "project_id": "prj", "title": "Runs", "format_version": 1, "revision": 1,
                "required_features": ["layout.width-overrides.1", "layout.width-text.1", "text.runs.1"],
                "pages": [{"id": "page-1", "name": "Page 1", "ordered_root_ids": ["root"], "nodes": [
                    {"asset_ref": null, "children": ["word"], "component_ref": null,
                     "geometry": {"x": 0, "y": 0, "width": 400, "height": 100, "rotation": 0},
                     "id": "root", "kind": "frame",
                     "layout": {"column": {"gap": 0, "padding": {"top": 0, "right": 0, "bottom": 0, "left": 0}, "align": "start"}},
                     "locked": false, "max": [10000, 10000], "min": [0, 0], "name": "root", "overrides": {},
                     "paint": "none", "parent_id": null, "semantic_role": null, "size_mode": ["fill", "hug"], "visible": true},
                    {"asset_ref": null, "children": [], "component_ref": null,
                     "geometry": {"x": 0, "y": 0, "width": 10, "height": 10, "rotation": 0},
                     "id": "word", "kind": "text", "layout": "none", "locked": false, "max": [10000, 10000], "min": [0, 0],
                     "name": "word", "overrides": {}, "paint": {"solid": {"r": 0, "g": 0, "b": 0, "a": 255}},
                     "parent_id": "root", "semantic_role": null, "size_mode": ["hug", "hug"], "visible": true,
                     "text": {"characters": "HHHH", "font_id": "inter-regular-4.0", "font_size": 40, "runs": runs},
                     "width_overrides": [{"range_ids": ["narrow"], "set": {"text": {"font_size": 10}}}]}
                ]}]
            }
        })
        .to_string()
    };
    let width = |document: &str, viewport: f32| {
        let session =
            ProjectionSession::open_profile(document, viewport, 600.0, ProjectionProfile::Shapes)
                .unwrap();
        let node = session
            .scene()
            .unwrap()
            .nodes
            .iter()
            .find(|n| n.id == "word")
            .unwrap();
        node.width
    };
    let own = text(serde_json::json!([{"start": 0, "end": 4, "font_size": 40}]));
    assert!((width(&own, 390.0) - width(&own, 900.0)).abs() < 0.01);
    let half = text(serde_json::json!([{"start": 0, "end": 2, "font_size": 40}]));
    let ratio = width(&half, 390.0) / width(&half, 900.0);
    assert!(
        (ratio - 0.625).abs() < 0.01,
        "half of the letters at a quarter: {ratio}"
    );
    let raised = text(serde_json::json!([{"start": 0, "end": 4, "position": "super"}]));
    let ratio = width(&raised, 390.0) / width(&raised, 900.0);
    assert!(
        (ratio - 0.25).abs() < 0.01,
        "a superscript follows the size of the range: {ratio}"
    );
}
