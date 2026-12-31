//! Removing a layer removes the prototype links that start or end there, by the cases the TypeScript
//! core reads.

use lh_commands::{Batch, DocumentStore};
use serde_json::{Map, Value, json};

const CASES: &str =
    include_str!("../../../../packages/core/src/__fixtures__/link-removal-cases.json");

/// The operations of the TypeScript core, `{"kind": "X", …}`, as this core reads them: `{"X": {…}}`.
fn native(operation: &Value) -> Value {
    let mut fields = operation.as_object().unwrap().clone();
    let kind = fields.remove("kind").unwrap();
    let mut wrapped = Map::new();
    wrapped.insert(kind.as_str().unwrap().to_string(), Value::Object(fields));
    Value::Object(wrapped)
}

fn apply(store: &mut DocumentStore, operations: &Value) -> Result<(), String> {
    let operations: Vec<Value> = operations.as_array().unwrap().iter().map(native).collect();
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

/// Ids in the fixtures are `{"value": …}`, as the TypeScript core holds them; a file writes them as strings.
fn bare(value: &Value) -> Value {
    match value {
        Value::Object(fields) if fields.len() == 1 && fields.contains_key("value") => {
            fields["value"].clone()
        }
        Value::Array(items) => Value::Array(items.iter().map(bare).collect()),
        Value::Object(fields) => Value::Object(
            fields
                .iter()
                .map(|(key, item)| (key.clone(), bare(item)))
                .collect(),
        ),
        other => other.clone(),
    }
}

fn store_from_fixture() -> (DocumentStore, Value) {
    let fixture: Value = serde_json::from_str(CASES).unwrap();
    let document = bare(&fixture["document"]);
    let store =
        DocumentStore::new(lh_core::from_json(&serde_json::to_string(&document).unwrap()).unwrap())
            .unwrap();
    (store, document)
}

#[test]
fn a_layer_may_take_the_name_of_a_removed_link_marker() {
    let (mut store, document) = store_from_fixture();
    let mut node = document["manifest"]["pages"][0]["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|node| node["id"] == "end")
        .unwrap()
        .clone();
    node["id"] = json!("unlinked:l-go");
    node["name"] = json!("unlinked:l-go");
    let result = apply(
        &mut store,
        &json!([
            { "kind": "DeleteNode", "id": "detail" },
            { "kind": "CreateNode", "page_id": "p", "node": node },
        ]),
    );
    result.expect("a layer named unlinked:l-go is an unused id");
}

#[test]
fn a_removed_layer_takes_its_links() {
    let fixture: Value = serde_json::from_str(CASES).unwrap();
    let document = serde_json::to_string(&bare(&fixture["document"])).unwrap();
    // This core has no command that makes or removes a link by name yet: the cases that send one run in
    // the TypeScript core only.
    let cases = fixture["cases"].as_array().unwrap();
    let run = cases.iter().filter(|case| {
        !case["operations"]
            .as_array()
            .unwrap()
            .iter()
            .any(|operation| {
                operation["kind"]
                    .as_str()
                    .is_some_and(|kind| kind.ends_with("PrototypeLink"))
            })
    });
    assert_eq!(run.clone().count(), cases.len() - 3, "cases left out");
    for case in run {
        let name = case["name"].as_str().unwrap();
        let mut store = DocumentStore::new(lh_core::from_json(&document).unwrap()).unwrap();
        let before = written(&store)["manifest"]["pages"].clone();
        let result = apply(&mut store, &bare(&case["operations"]));
        if let Some(error) = case["error"].as_str() {
            let said = result.expect_err(name);
            assert!(said.contains(error), "{name}: {said}");
            assert_eq!(written(&store)["manifest"]["pages"], before, "{name}");
            continue;
        }
        result.expect(name);
        let prototype = written(&store)["manifest"]["pages"][0]["prototype"].clone();
        assert_eq!(prototype["start_frame_id"], case["start"], "{name}");
        let links: Vec<Value> = prototype["links"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|link| link["id"].clone())
            .collect();
        assert_eq!(json!(links), case["links"], "{name}");
        store.undo().expect(name);
        assert_eq!(written(&store)["manifest"]["pages"], before, "{name}: undo");
    }
}
