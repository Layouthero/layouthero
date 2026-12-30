//! `components.width-variant.1`: `UpdateComponentSet` sets, keeps and drops the width axis as the
//! web core does; see `widthVariant.test.ts`.

use lh_commands::{Batch, DocumentStore, Operation};
use serde_json::{Value, json};

const SETS: &str =
    include_str!("../../../../packages/core/src/__fixtures__/v41-component-sets/states.json");

fn update(store: &mut DocumentStore, patch: &Value, confirm: bool) -> Result<(), String> {
    let operation: Operation = serde_json::from_value(json!({
        "UpdateComponentSet": { "id": "buttons", "patch": patch, "confirm": confirm }
    }))
    .expect("an operation");
    let batch = Batch {
        expected_revision: store.revision,
        idempotency_key: None,
        operations: vec![operation],
    };
    store
        .apply_batch(&batch)
        .map(|_| ())
        .map_err(|error| error.to_string())
}

fn store() -> DocumentStore {
    DocumentStore::new(lh_core::from_json(SETS).expect("document")).expect("store")
}

fn axis(store: &DocumentStore) -> Option<&str> {
    store.current.component_sets[0].width_axis.as_deref()
}

#[test]
fn the_axis_is_set_by_one_command_and_taken_away_by_null() {
    let mut store = store();
    assert_eq!(
        update(&mut store, &json!({ "width_axis": "Size" }), false),
        Ok(())
    );
    assert_eq!(axis(&store), Some("Size"));
    assert_eq!(
        update(&mut store, &json!({ "width_axis": null }), false),
        Ok(())
    );
    assert_eq!(axis(&store), None);
    store.undo().expect("undo");
    assert_eq!(axis(&store), Some("Size"));
}

#[test]
fn the_axis_follows_a_new_name_and_goes_with_the_axis() {
    let mut store = store();
    assert_eq!(
        update(&mut store, &json!({ "width_axis": "Size" }), false),
        Ok(())
    );
    let set = serde_json::to_value(&store.current.component_sets[0]).expect("set");
    let mut axes = set["axes"].clone();
    axes[1]["name"] = json!("Room");
    assert_eq!(
        update(
            &mut store,
            &json!({ "axes": axes, "members": set["members"] }),
            false
        ),
        Ok(())
    );
    assert_eq!(axis(&store), Some("Room"));
    let members: Vec<Value> = set["members"]
        .as_array()
        .expect("members")
        .iter()
        .filter(|member| member["values"][1] == "Small")
        .map(|member| json!({ "component_id": member["component_id"], "values": [member["values"][0]] }))
        .collect();
    assert_eq!(
        update(
            &mut store,
            &json!({ "axes": [axes[0]], "members": members }),
            true
        ),
        Ok(())
    );
    assert_eq!(axis(&store), None);
}
