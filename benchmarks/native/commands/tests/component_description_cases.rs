//! V5-F10: both cores answer the description cases the same way; see `componentDescription.test.ts`.

use lh_commands::{Batch, DocumentStore, Operation};
use serde_json::{Value, json};

const FILE: &str =
    include_str!("../../../../packages/core/src/__fixtures__/component-description-cases.json");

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

fn words(component: &lh_core::Component) -> Value {
    json!({ "description": component.description, "keywords": component.keywords })
}

#[test]
fn the_shared_description_cases_answer_as_the_fixture_says() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    for step in file["cases"].as_array().expect("cases") {
        let name = step["name"].as_str().expect("a name");
        let document = lh_core::from_json(&file["document"].to_string()).expect("document");
        let mut store = DocumentStore::new(document).expect("store");
        let apply = |store: &mut DocumentStore, listed: &Value| -> String {
            if listed.is_null() || listed.as_array().is_some_and(Vec::is_empty) {
                return String::new();
            }
            let batch = Batch {
                expected_revision: store.revision,
                idempotency_key: None,
                operations: operations(listed),
            };
            store
                .apply_batch(&batch)
                .err()
                .map_or_else(String::new, |error| error.to_string())
        };
        assert_eq!(apply(&mut store, &step["operations"]), "", "{name}");
        let refusal = apply(&mut store, &step["then"]);
        match step["refused"].as_str() {
            Some(text) => assert!(refusal.contains(text), "{name}: {refusal}"),
            None => assert_eq!(refusal, "", "{name}"),
        }
        for (id, expected) in step["expected"].as_object().expect("expected") {
            let component = store
                .current
                .components
                .iter()
                .find(|c| c.id.as_str() == id);
            assert_eq!(
                &words(component.expect("a component")),
                expected,
                "{name}: {id}"
            );
        }
        for (id, expected) in step["released"].as_object().into_iter().flatten() {
            let library = store.current.library.as_ref().expect("a library");
            let component = library.releases[0]
                .components
                .iter()
                .find(|c| c.id.as_str() == id);
            assert_eq!(
                &words(component.expect("a component")),
                expected,
                "{name}: {id}"
            );
        }
        let written = lh_core::to_json(&store.current).expect("json");
        assert_eq!(
            written.contains("\"components.description.1\""),
            step["required"] == json!(true),
            "{name}"
        );
        let again = lh_core::from_json(&written).expect("read back");
        assert_eq!(
            again.components.iter().map(words).collect::<Vec<_>>(),
            store
                .current
                .components
                .iter()
                .map(words)
                .collect::<Vec<_>>(),
            "{name}"
        );
    }
}

/// A file may hold the keys in a form no command writes: what cannot be a word is left out.
#[test]
fn a_file_made_elsewhere_is_read_as_the_fixture_says() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    for step in file["files"].as_array().expect("files") {
        let name = step["name"].as_str().expect("a name");
        let mut document = file["document"].clone();
        let component = document["components"][0]
            .as_object_mut()
            .expect("component");
        component.extend(step["held"].as_object().expect("fields").clone());
        let read = lh_core::from_json(&document.to_string()).expect("document");
        assert_eq!(words(&read.components[0]), step["expected"], "{name}");
    }
}
