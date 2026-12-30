//! `strokes_take_space` under `SetLayout`, as `strokeRoom.test.ts` says for the TypeScript core.

use lh_commands::{Batch, DocumentStore, Operation};
use lh_core::from_json;
use serde_json::{Value, json};

fn flow(kind: &str, take: Option<bool>) -> Value {
    let mut body = json!({"gap": 0.0, "align": "start",
        "padding": {"top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0}});
    if let Some(take) = take {
        body["strokes_take_space"] = json!(take);
    }
    json!({ kind: body })
}

fn set(store: &mut DocumentStore, layout: Value) -> bool {
    let operation: Operation =
        serde_json::from_value(json!({"SetLayout": {"id": "frame", "layout": layout}})).unwrap();
    store
        .apply_batch(&Batch {
            expected_revision: store.revision,
            idempotency_key: None,
            operations: vec![operation],
        })
        .unwrap();
    store.current.manifest.pages[0].nodes[0]
        .layout
        .strokes_take_space()
}

#[test]
fn another_kind_of_layout_keeps_it_and_the_same_kind_without_it_switches_it_off() {
    let document = json!({
        "components": [], "tokens": [],
        "manifest": {
            "active_branch": null, "created_at": "2026-12-28T00:00:00.000Z",
            "document_id": "doc", "format_version": 1,
            "pages": [{"id": "page", "name": "Page", "ordered_root_ids": ["frame"], "nodes": [{
                "id": "frame", "kind": "frame", "name": "frame", "parent_id": null, "children": [],
                "visible": true, "locked": false,
                "geometry": {"x": 0, "y": 0, "width": 100, "height": 100, "rotation": 0},
                "layout": flow("row", Some(true)), "size_mode": ["fixed", "fixed"], "min": [0, 0],
                "max": [10000, 10000], "paint": "none", "asset_ref": null, "component_ref": null,
                "overrides": {}, "semantic_role": null
            }]}],
            "project_id": "proj", "required_features": ["layout.space.1"], "revision": 1,
            "title": "T", "updated_at": "2026-12-28T00:00:00.000Z"
        }
    });
    let mut store = DocumentStore::new(from_json(&document.to_string()).unwrap()).unwrap();
    assert!(set(&mut store, flow("column", None)));
    assert!(!set(&mut store, flow("column", None)));
    assert!(set(&mut store, flow("column", Some(true))));
    assert!(!set(&mut store, flow("column", Some(false))));
    assert!(
        !lh_core::to_json(&store.current)
            .unwrap()
            .contains("strokes_take_space")
    );
}
