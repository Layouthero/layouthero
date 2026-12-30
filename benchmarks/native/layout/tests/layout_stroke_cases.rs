//! Release 0.5.1 "Space", strokes that take space: every case of `layout-space-cases.json` that
//! carries a document, solved by the engine. The boxes are relative to the page.

use lh_layout::{LayoutEngine, run_layout};
use serde_json::Value;

#[test]
fn stroke_cases_place_every_box_as_the_shared_cases_say() {
    let raw =
        std::fs::read_to_string("../../../packages/core/src/__fixtures__/layout-space-cases.json")
            .expect("layout-space-cases.json");
    let cases: Vec<Value> = serde_json::from_str(&raw).unwrap();
    let mut wrong = Vec::new();
    let mut solved = 0;
    for case in &cases {
        let Some(document) = case.get("document") else {
            continue;
        };
        let name = case["name"].as_str().unwrap();
        let document = lh_core::from_json(&document.to_string())
            .unwrap_or_else(|error| panic!("{name}: {error}"));
        // An instance is expanded by the adapter; the browser cases solve those through the WASM.
        if !document.components.is_empty() {
            continue;
        }
        solved += 1;
        let document = lh_core::with_bound_values(&document);
        let (width, height) = case.get("viewport").map_or((1000.0, 1000.0), |viewport| {
            (
                viewport[0].as_f64().unwrap() as f32,
                viewport[1].as_f64().unwrap() as f32,
            )
        });
        let mut engine = LayoutEngine::new(width, height);
        engine.set_breakpoints(&document.manifest.breakpoints);
        let mut roots = Vec::new();
        for page in &document.manifest.pages {
            roots.extend(page.ordered_root_ids.iter().cloned());
            for node in &page.nodes {
                engine.add_node(node, node.parent_id.clone());
            }
        }
        let result = run_layout(&mut engine, &roots, None);
        for (id, expected) in case["boxes"].as_object().unwrap() {
            let got = result
                .nodes
                .iter()
                .find(|(key, _)| key.as_str() == id)
                .map(|(_, node)| node.box_)
                .unwrap_or_else(|| panic!("{name}: no box for {id}"));
            let got = [got.x, got.y, got.width, got.height];
            let want: Vec<f32> = expected
                .as_array()
                .unwrap()
                .iter()
                .map(|value| value.as_f64().unwrap() as f32)
                .collect();
            if got.iter().zip(&want).any(|(a, b)| (a - b).abs() > 0.01) {
                wrong.push(format!(
                    "{name}: {id} is {got:?}, shared case says {want:?}"
                ));
            }
        }
    }
    assert!(solved >= 16, "only {solved} cases were solved");
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}
