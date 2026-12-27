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
                slot: None,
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

const IN_MODES: &str =
    include_str!("../../../../packages/core/src/__fixtures__/instance-in-mode-parity.json");

#[test]
fn a_new_instance_is_as_large_as_it_is_seen_where_a_mode_is_in_force() {
    let file: Value = serde_json::from_str(IN_MODES).expect("fixture");
    let component_id = Id::parse(file["component_id"].as_str().expect("id")).expect("id");
    let id = |value: &Value| value.as_str().map(|text| Id::parse(text).expect("id"));
    for case in file["cases"].as_array().expect("cases") {
        let name = case["name"].as_str().expect("name");
        let document = from_json(&file["document"].to_string()).expect("document");
        let mut store = DocumentStore::new(document).expect("store");
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::CreateInstance {
                    id: Id::parse("new").expect("id"),
                    component_id: component_id.clone(),
                    parent_id: id(&case["parent_id"]),
                    page_id: id(&case["page_id"]),
                    name: None,
                    geometry: None,
                    variant: None,
                    overrides: None,
                    slot: None,
                }],
            })
            .expect(name);
        let node = store
            .current
            .manifest
            .pages
            .iter()
            .flat_map(|page| &page.nodes)
            .find(|node| node.id.as_str() == "new")
            .expect(name);
        let expected = &case["expected"];
        let size = [node.geometry.width, node.geometry.height].map(f64::from);
        assert_eq!(size[0], expected["width"].as_f64().expect(name), "{name}");
        assert_eq!(size[1], expected["height"].as_f64().expect(name), "{name}");
        assert_eq!(
            f64::from(node.min.0),
            expected["min"][0].as_f64().expect(name),
            "{name}"
        );
    }
}
