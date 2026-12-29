//! V5-F08: the guide commands, as in the TypeScript core.

use lh_commands::{Batch, DocumentStore};
use serde_json::{Value, json};

const STORED: &str = include_str!("../../../../packages/core/src/__fixtures__/editor-fields.json");
const PAGE: &str = "page-1";

fn store() -> DocumentStore {
    DocumentStore::new(lh_core::from_json(STORED).unwrap()).unwrap()
}

/// Applies the operations as `lh-cli apply --batch` reads them; a refused batch gives the reason.
fn apply(store: &mut DocumentStore, operations: Value) -> Result<(), String> {
    let batch: Batch = serde_json::from_value(json!({
        "expected_revision": store.revision,
        "idempotency_key": null,
        "operations": operations,
    }))
    .map_err(|e| e.to_string())?;
    store
        .apply_batch(&batch)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn written(store: &DocumentStore) -> Value {
    serde_json::from_str(&lh_core::to_json(&store.current).unwrap()).unwrap()
}

/// The `guides` of the page, or of a layer of it; `Null` when the owner has no such key.
fn guides(store: &DocumentStore, frame: Option<&str>) -> Value {
    let page = written(store)["manifest"]["pages"][0].clone();
    match frame {
        None => page["guides"].clone(),
        Some(id) => page["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|node| node["id"] == id)
            .unwrap()["guides"]
            .clone(),
    }
}

fn guide(id: &str, position: f64) -> Value {
    json!({"id": id, "axis": "x", "position": position})
}

fn add(guide: Value, frame: Option<&str>) -> Value {
    json!({"AddGuide": {"page_id": PAGE, "node_id": frame, "guide": guide}})
}

fn update(id: &str, frame: Option<&str>, change: Value) -> Value {
    let mut operation = json!({"page_id": PAGE, "node_id": frame, "id": id});
    for (key, value) in change.as_object().unwrap() {
        operation[key] = value.clone();
    }
    json!({"UpdateGuide": operation})
}

fn remove(id: &str, frame: Option<&str>) -> Value {
    json!({"RemoveGuide": {"page_id": PAGE, "node_id": frame, "id": id}})
}

#[test]
fn guides_are_added_changed_and_removed_on_a_page_and_on_a_frame() {
    let mut store = store();
    let locked = json!({"id": "g", "axis": "y", "position": 12, "locked": true, "color": {"r": 255, "g": 0, "b": 0, "a": 255}, "note": "not a key"});
    apply(
        &mut store,
        json!([add(locked, None), add(guide("g", 8.5), Some("screen"))]),
    )
    .unwrap();
    let kept = json!([{"id": "g", "axis": "y", "position": 12, "locked": true, "color": {"r": 255, "g": 0, "b": 0, "a": 255}}]);
    assert_eq!(guides(&store, None), kept);
    assert_eq!(guides(&store, Some("screen")), json!([guide("g", 8.5)]));
    // A lock protects the canvas; a command changes a locked guide.
    apply(
        &mut store,
        json!([update(
            "g",
            None,
            json!({"position": 100, "axis": "x", "locked": false, "color": null})
        )]),
    )
    .unwrap();
    assert_eq!(
        guides(&store, None),
        json!([{"id": "g", "axis": "x", "position": 100}])
    );
    apply(
        &mut store,
        json!([remove("g", None), remove("g", Some("screen"))]),
    )
    .unwrap();
    assert_eq!(guides(&store, None), Value::Null);
    assert_eq!(guides(&store, Some("screen")), Value::Null);
}

#[test]
fn a_guide_is_given_to_a_frame_and_back_to_the_page() {
    let mut store = store();
    apply(&mut store, json!([add(guide("g", 40.0), None)])).unwrap();
    apply(
        &mut store,
        json!([update("g", None, json!({"to": "screen", "position": 8}))]),
    )
    .unwrap();
    assert_eq!(guides(&store, None), Value::Null);
    assert_eq!(
        guides(&store, Some("screen")),
        json!([{"id": "g", "axis": "x", "position": 8}])
    );
    apply(
        &mut store,
        json!([update(
            "g",
            Some("screen"),
            json!({"to": null, "position": 48})
        )]),
    )
    .unwrap();
    assert_eq!(guides(&store, Some("screen")), Value::Null);
    assert_eq!(
        guides(&store, None),
        json!([{"id": "g", "axis": "x", "position": 48}])
    );
}

#[test]
fn a_guide_command_that_is_wrong_is_refused_and_changes_nothing() {
    let mut store = store();
    apply(
        &mut store,
        json!([
            add(guide("g", 1.0), None),
            add(guide("g", 1.0), Some("screen"))
        ]),
    )
    .unwrap();
    let before = written(&store);
    let see_through =
        json!({"id": "h", "axis": "x", "position": 1, "color": {"r": 0, "g": 0, "b": 0, "a": 10}});
    for operation in [
        add(guide("g", 2.0), None),
        add(guide("h", 2e9), None),
        add(see_through, None),
        add(guide("h", 1.0), Some("box")),
        add(guide("h", 1.0), Some("gone")),
        json!({"AddGuide": {"page_id": "gone", "guide": guide("h", 1.0)}}),
        update("gone", None, json!({"position": 1})),
        remove("gone", None),
        update("g", None, json!({"to": "screen"})),
        update("g", None, json!({"to": "box"})),
    ] {
        assert!(
            apply(&mut store, json!([operation.clone()])).is_err(),
            "{operation}"
        );
        assert_eq!(written(&store), before, "{operation}");
    }
    let many: Vec<Value> = (1..200)
        .map(|i| add(guide(&format!("g{i}"), 1.0), None))
        .collect();
    apply(&mut store, Value::Array(many)).unwrap();
    assert!(
        apply(&mut store, json!([add(guide("more", 1.0), None)]))
            .unwrap_err()
            .contains("200")
    );
}

#[test]
fn a_locked_frame_keeps_its_guides() {
    let mut store = store();
    apply(
        &mut store,
        json!([
            add(guide("g", 1.0), Some("screen")),
            add(guide("p", 1.0), None)
        ]),
    )
    .unwrap();
    apply(
        &mut store,
        json!([{"UpdateNode": {"id": "screen", "patch": {"locked": true}}}]),
    )
    .unwrap();
    for operation in [
        add(guide("h", 1.0), Some("screen")),
        update("g", Some("screen"), json!({"position": 2})),
        remove("g", Some("screen")),
        update("p", None, json!({"to": "screen"})),
    ] {
        let refused = apply(&mut store, json!([operation.clone()])).unwrap_err();
        assert!(refused.contains("locked"), "{operation}: {refused}");
    }
}

#[test]
fn row_and_square_grids_are_patched_like_column_grids() {
    let mut store = store();
    let grids = json!([
        {"id": "r", "kind": "rows", "count": 6, "margin": 16, "gutter": 8, "visible": true},
        {"id": "s", "kind": "square", "size": 8, "visible": false},
    ]);
    apply(
        &mut store,
        json!([{"UpdateNode": {"id": "screen", "patch": {"layout_grids": grids}}}]),
    )
    .unwrap();
    let text = lh_core::to_json(&store.current).unwrap();
    assert!(text.contains(r#""layout_grids":[{"count":6,"gutter":8,"id":"r","kind":"rows","margin":16,"visible":true},{"id":"s","kind":"square","size":8,"visible":false}]"#));
}
