//! V5-F05: a new instance takes the size and limits that the component's variables give, in both cores. The
//! document and the sizes are those of `packages/core/src/instanceSizeParity.test.ts`.

use lh_commands::{Batch, DocumentStore, Operation};
use lh_core::{Id, from_json};
use serde_json::{Value, json};

const FILE: &str =
    include_str!("../../../../packages/core/src/__fixtures__/instance-size-parity.json");

#[test]
fn a_new_instance_is_as_large_as_the_component_is_seen() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    let document = from_json(&file["document"].to_string()).expect("document");
    let mut store = DocumentStore::new(document).expect("store");
    let component_id = Id::parse(file["component_id"].as_str().expect("id")).expect("id");
    store
        .apply_batch(&Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: vec![Operation::CreateInstance {
                id: Id::parse("new").expect("id"),
                component_id,
                parent_id: None,
                page_id: None,
                name: None,
                geometry: None,
                variant: None,
                overrides: None,
            }],
        })
        .expect("created");
    let node = &store.current.manifest.pages[0].nodes[0];
    let made = json!({
        "width": node.geometry.width,
        "height": node.geometry.height,
        "min": node.min,
        "max": node.max,
    });
    let expected = &file["expected"];
    for key in ["width", "height"] {
        assert_eq!(made[key].as_f64(), expected[key].as_f64(), "{key}");
    }
    for key in ["min", "max"] {
        for side in 0..2 {
            assert_eq!(
                made[key][side].as_f64(),
                expected[key][side].as_f64(),
                "{key}"
            );
        }
    }
}
