//! An instance under a pinned library shows the components of that version: detached, it keeps that look.

use lh_commands::{Batch, DocumentStore, Operation};
use lh_core::{Id, Paint, from_json, resolve_node_paint};
use serde_json::{Value, json};

const FILE: &str = include_str!("../../../../packages/core/src/__fixtures__/detach-parity.json");

fn colour_after(instance: &str, deep: bool, layer: &str) -> Paint {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    let mut raw = file["looks"]["document"].clone();
    // The pinned version is as the fixture has it; the component has gone on since.
    let released = raw["components"].clone();
    raw["library"] = json!({
        "pin": "1.0.0",
        "releases": [{
            "version": "1.0.0", "content_hash": "0",
            "manifest": {"version": "1.0.0", "content_hash": "0", "components": [], "contract_changes": []},
            "components": released,
        }],
    });
    for component in raw["components"].as_array_mut().expect("components") {
        for node in component["nodes"].as_array_mut().expect("layers") {
            node["paint"] = json!({"solid": {"r": 1, "g": 2, "b": 3, "a": 255}});
        }
    }
    let document = from_json(&raw.to_string()).expect("document");
    let mut store = DocumentStore::new(document).expect("store");
    let revision = store.current.manifest.revision;
    store
        .apply_batch(&Batch {
            expected_revision: revision,
            idempotency_key: None,
            operations: vec![Operation::DetachInstance {
                instance_id: Id::parse(instance).expect("id"),
                deep,
            }],
        })
        .expect("detaches");
    let node = store.current.manifest.pages[0]
        .nodes
        .iter()
        .find(|node| node.id.as_str() == layer)
        .expect("layer");
    resolve_node_paint(&store.current, node, lh_core::ArtworkTheme::Light)
}

#[test]
fn a_detached_instance_keeps_the_look_of_the_pinned_version() {
    let released = Paint::Solid {
        r: 9,
        g: 9,
        b: 9,
        a: 255,
    };
    assert_eq!(
        colour_after("values", false, "values__detached__plain"),
        released
    );
    assert_eq!(
        colour_after("nested", true, "nested__detached__inner__detached__plain"),
        released
    );
}
