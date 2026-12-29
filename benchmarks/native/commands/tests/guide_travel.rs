//! V5-F08: guides and grids travel with their frame. The same steps and the same answers as
//! `packages/core/src/guideTravel.test.ts`.

use lh_commands::{Batch, DocumentStore};
use serde_json::{Value, json};

const CASES: &str =
    include_str!("../../../../packages/core/src/__fixtures__/guide-travel-cases.json");

fn apply(store: &mut DocumentStore, operations: Value) -> Value {
    let batch: Batch = serde_json::from_value(json!({
        "expected_revision": store.revision,
        "idempotency_key": null,
        "operations": operations,
    }))
    .unwrap();
    store.apply_batch(&batch).unwrap();
    written(store)
}

fn written(store: &DocumentStore) -> Value {
    serde_json::from_str(&lh_core::to_json(&store.current).unwrap()).unwrap()
}

fn helps(node: &Value) -> Value {
    json!({"guides": node["guides"], "layout_grids": node["layout_grids"]})
}

fn layer<'a>(file: &'a Value, id: &str) -> &'a Value {
    file["manifest"]["pages"][0]["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|node| node["id"] == id)
        .unwrap()
}

#[test]
fn guides_and_grids_of_a_component_travel_with_its_main_layers() {
    let cases: Value = serde_json::from_str(CASES).unwrap();
    let document = lh_core::from_json(&cases["document"].to_string()).unwrap();
    let mut store = DocumentStore::new(document).unwrap();
    let expected = json!({"guides": cases["guides"], "layout_grids": cases["layout_grids"]});
    let none = json!({"guides": null, "layout_grids": null});

    let file = apply(
        &mut store,
        json!([{"CreateComponent": {"component": cases["component"]}}]),
    );
    assert_eq!(helps(&file["components"][0]["nodes"][0]), expected);
    let file = apply(
        &mut store,
        json!([{"PublishLibraryRelease": {"version": "1.0.0"}}]),
    );
    assert_eq!(
        helps(&file["library"]["releases"][0]["components"][0]["nodes"][0]),
        expected
    );
    let file = apply(
        &mut store,
        json!([{"CreateInstance": {"id": "copy", "component_id": "card", "page_id": "page-1"}}]),
    );
    assert_eq!(helps(layer(&file, "copy")), none);
    let file = apply(
        &mut store,
        json!([{"DetachInstance": {"instance_id": "copy"}}]),
    );
    assert_eq!(helps(layer(&file, "copy")), expected);

    // Only the release holds them now: an older version must still refuse the file.
    let file = apply(
        &mut store,
        json!([{"DeleteNode": {"id": "copy"}}, {"DeleteComponent": {"id": "card"}}]),
    );
    assert_eq!(file["components"], json!([]));
    assert!(
        file["manifest"]["required_features"]
            .as_array()
            .unwrap()
            .contains(&json!("guides.1"))
    );
}
