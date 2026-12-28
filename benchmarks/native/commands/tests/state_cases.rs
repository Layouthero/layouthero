//! V5-F06: both cores answer these state cases the same way; see `stateCases.test.ts`.

use lh_commands::{Batch, DocumentStore, Operation};
use serde_json::{Value, json};

const FILE: &str = include_str!("../../../../packages/core/src/__fixtures__/state-cases.json");

/// The fixture writes `{"kind": …, fields}` as the web does; the native enum is keyed by the name.
fn operations(listed: &Value) -> Vec<Operation> {
    listed
        .as_array()
        .expect("operations")
        .iter()
        .map(|operation| {
            let mut fields = operation.as_object().expect("an operation").clone();
            let kind = fields.remove("kind").expect("kind");
            let tagged = json!({ kind.as_str().expect("kind"): fields });
            serde_json::from_value(tagged).unwrap_or_else(|error| panic!("{operation}: {error}"))
        })
        .collect()
}

#[test]
fn the_shared_state_cases_answer_as_the_fixture_says() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    for step in file["cases"].as_array().expect("cases") {
        let name = step["name"].as_str().expect("a name");
        let document = lh_core::from_json(&file["document"].to_string()).expect("document");
        let initial = document
            .component_sets
            .iter()
            .find(|set| set.id.as_str() == "buttons")
            .expect("the set")
            .axes
            .clone();
        let mut store = DocumentStore::new(document).expect("store");
        let apply = |store: &mut DocumentStore, listed: &Value| {
            let batch = Batch {
                expected_revision: store.revision,
                idempotency_key: None,
                operations: operations(listed),
            };
            store.apply_batch(&batch)
        };
        let first = apply(&mut store, &step["operations"]);
        if let Some(refusal) = step["refused"].as_str() {
            let error = first.expect_err(name);
            assert!(error.to_string().contains(refusal), "{name}: {error}");
            continue;
        }
        first.expect(name);
        if let Some(then) = step["then"].as_array() {
            let second = apply(&mut store, &Value::Array(then.clone()));
            if let Some(refusal) = step["refused"].as_str() {
                let error = second.expect_err(name);
                assert!(error.to_string().contains(refusal), "{name}: {error}");
            } else {
                second.expect(name);
            }
        }
        if let Some(expect_axes) = step.get("expect_axes") {
            let found = store
                .current
                .component_sets
                .iter()
                .find(|set| set.id.as_str() == expect_axes["set"].as_str().expect("a set id"))
                .expect("the set");
            assert_eq!(
                serde_json::to_value(&found.axes).expect("axes as JSON"),
                expect_axes["axes"],
                "{name}"
            );
        }
        if step["undo"] == json!(true) {
            store.undo().expect(name);
            let found = store
                .current
                .component_sets
                .iter()
                .find(|set| set.id.as_str() == "buttons")
                .expect("the set");
            assert_eq!(&found.axes, &initial, "{name}");
        }
    }
}
