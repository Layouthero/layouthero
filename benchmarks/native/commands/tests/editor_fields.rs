//! Commands on a file that has sections, export areas and frame grids: what points at a layer stays right, and a
//! patch of the grids is applied or refused, never ignored.

use lh_commands::{Batch, DocumentStore};
use serde_json::{Value, json};

const STORED: &str = include_str!("../../../../packages/core/src/__fixtures__/editor-fields.json");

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

fn layer(store: &DocumentStore, id: &str) -> Value {
    written(store)["manifest"]["pages"][0]["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|node| node["id"] == id)
        .unwrap()
        .clone()
}

fn frames_of_sections(store: &DocumentStore) -> Vec<Value> {
    written(store)["manifest"]["pages"][0]["sections"]
        .as_array()
        .unwrap()
        .iter()
        .map(|section| section["frame_ids"].clone())
        .collect()
}

fn patch(id: &str, patch: Value) -> Value {
    json!([{"UpdateNode": {"id": id, "patch": patch}}])
}

fn columns(count: u32) -> Value {
    json!({"id": "new", "kind": "columns", "count": count, "margin": 8, "gutter": 8, "visible": true})
}

#[test]
fn a_deleted_frame_leaves_its_section_as_in_the_typescript_core() {
    let mut store = store();
    apply(&mut store, json!([{"DeleteNode": {"id": "second"}}])).unwrap();
    assert_eq!(
        frames_of_sections(&store),
        [json!(["screen"]), json!(["inner"])]
    );
    // A frame inside a deleted one goes too.
    apply(&mut store, json!([{"DeleteNode": {"id": "screen"}}])).unwrap();
    assert_eq!(frames_of_sections(&store), [json!([]), json!([])]);
}

#[test]
fn a_frame_moved_to_another_page_leaves_its_section_and_one_moved_on_its_page_stays() {
    let mut store = store();
    apply(
        &mut store,
        json!([{"MoveNode": {"id": "inner", "parent_id": "second", "index": null}}]),
    )
    .unwrap();
    assert_eq!(
        frames_of_sections(&store),
        [json!(["screen", "second"]), json!(["inner"])]
    );
    apply(
        &mut store,
        json!([{"MoveNode": {"id": "second", "parent_id": "other", "index": null}}]),
    )
    .unwrap();
    assert_eq!(frames_of_sections(&store), [json!(["screen"]), json!([])]);
}

#[test]
fn a_patch_of_the_grids_is_applied_and_null_or_an_empty_list_removes_them() {
    let mut store = store();
    apply(
        &mut store,
        patch("screen", json!({"layout_grids": [columns(6)]})),
    )
    .unwrap();
    assert_eq!(layer(&store, "screen")["layout_grids"], json!([columns(6)]));
    let baseline = json!({"offset": 4, "step": 12, "visible": false});
    apply(
        &mut store,
        patch("screen", json!({"baseline_grid": baseline})),
    )
    .unwrap();
    assert_eq!(layer(&store, "screen")["baseline_grid"], baseline);
    apply(
        &mut store,
        patch("screen", json!({"layout_grids": [], "baseline_grid": null})),
    )
    .unwrap();
    let screen = layer(&store, "screen");
    assert_eq!(screen.get("layout_grids"), None);
    assert_eq!(screen.get("baseline_grid"), None);
    apply(
        &mut store,
        patch("screen", json!({"layout_grids": [columns(3)]})),
    )
    .unwrap();
    apply(&mut store, patch("screen", json!({"layout_grids": null}))).unwrap();
    assert_eq!(layer(&store, "screen").get("layout_grids"), None);
}

#[test]
fn a_patch_of_the_grids_that_cannot_be_kept_is_refused_and_changes_nothing() {
    let mut store = store();
    let before = written(&store);
    for (id, change) in [
        ("screen", json!({"layout_grids": [columns(0)]})),
        (
            "screen",
            json!({"layout_grids": [{"id": "r", "kind": "hexagons", "count": 2, "margin": 0, "gutter": 0, "visible": true}]}),
        ),
        (
            "screen",
            json!({"baseline_grid": {"offset": 0, "step": 0, "visible": true}}),
        ),
        (
            "screen",
            json!({"baseline_grid": {"offset": 0, "step": 8, "visible": true, "typography_token_id": "gone"}}),
        ),
        ("box", json!({"layout_grids": [columns(2)]})),
        (
            "box",
            json!({"name": "Renamed", "baseline_grid": {"offset": 0, "step": 8, "visible": true}}),
        ),
    ] {
        assert!(
            apply(&mut store, patch(id, change.clone())).is_err(),
            "{id} {change}"
        );
        assert_eq!(written(&store), before, "{id} {change}");
    }
}

#[test]
fn a_locked_frame_keeps_its_grids_also_from_a_patch_that_unlocks_it() {
    let mut store = store();
    apply(&mut store, patch("screen", json!({"locked": true}))).unwrap();
    for change in [
        json!({"layout_grids": []}),
        json!({"locked": false, "layout_grids": []}),
        json!({"locked": false, "baseline_grid": null}),
    ] {
        let refused = apply(&mut store, patch("screen", change.clone())).unwrap_err();
        assert!(refused.contains("locked"), "{change}: {refused}");
    }
}

#[test]
fn a_text_style_that_a_baseline_grid_uses_cannot_be_deleted() {
    let mut store = store();
    assert!(apply(&mut store, json!([{"DeleteToken": {"id": "body"}}])).is_err());
}

#[test]
fn an_instance_takes_no_grid_and_the_frame_detached_from_it_has_those_of_the_component() {
    let mut store = store();
    apply(
        &mut store,
        json!([{"CreateInstance": {"id": "i", "component_id": "comp", "page_id": "page-1"}}]),
    )
    .unwrap();
    assert_eq!(layer(&store, "i").get("layout_grids"), None);
    apply(
        &mut store,
        json!([{"DetachInstance": {"instance_id": "i"}}]),
    )
    .unwrap();
    let component = written(&store)["components"][0]["nodes"][0].clone();
    let detached = layer(&store, "i");
    assert_eq!(detached["kind"], "frame");
    assert_eq!(detached["layout_grids"], component["layout_grids"]);
    assert_eq!(detached["baseline_grid"], component["baseline_grid"]);
}

#[test]
fn a_variable_that_a_release_uses_cannot_be_deleted() {
    let mut store = store();
    apply(
        &mut store,
        json!([{"CreateToken": {"token": {"id": "wide", "name": "Wide", "kind": "number", "value": 200, "alias": null}}}]),
    )
    .unwrap();
    let root = written(&store)["components"][0]["root_node_id"].clone();
    for operation in [
        json!({"BindToken": {"node_id": root, "property": "width", "token_id": "wide"}}),
        json!({"PublishLibraryRelease": {"version": "1.0.0"}}),
        json!({"BindToken": {"node_id": root, "property": "width", "token_id": null}}),
    ] {
        apply(&mut store, json!([operation])).unwrap();
    }
    let refused = apply(&mut store, json!([{"DeleteToken": {"id": "wide"}}])).unwrap_err();
    assert!(refused.contains("release 1.0.0: "), "{refused}");
}
