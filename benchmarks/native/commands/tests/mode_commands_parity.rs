//! V5-F05 (0.3.2): both cores answer the same mode commands the same way; see `modeCommandsParity.test.ts`.

use lh_commands::{Batch, CommandError, DocumentStore, Operation};
use lh_core::ValidationError;
use serde_json::{Value, json};

const FILE: &str =
    include_str!("../../../../packages/core/src/__fixtures__/mode-commands-parity.json");

fn code(error: &CommandError) -> &'static str {
    match error {
        CommandError::Validation(ValidationError::ModeInUse(..)) => "MODE_IN_USE",
        CommandError::Validation(_) => "VALIDATION",
        _ => "OTHER",
    }
}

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

/// What the commands for modes may change.
fn seen(store: &DocumentStore) -> Value {
    let written: Value =
        serde_json::from_str(&lh_core::to_json(&store.current).expect("writes")).expect("json");
    let page = &written["manifest"]["pages"][0];
    let layers: serde_json::Map<String, Value> = page["nodes"]
        .as_array()
        .expect("nodes")
        .iter()
        .map(|node| {
            let id = node["id"].as_str().expect("id").to_string();
            (id, node["modes"].clone())
        })
        .collect();
    json!({"tokens": written["tokens"], "collections": written["token_collections"], "page": page["modes"], "layers": layers})
}

#[test]
fn the_mode_commands_of_the_fixture_answer_as_it_says() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    let document = lh_core::from_json(&file["document"].to_string()).expect("document");
    let mut store = DocumentStore::new(document).expect("store");
    for (index, step) in file["steps"].as_array().expect("steps").iter().enumerate() {
        let at = format!("step {index}: {}", step["operations"]);
        let batch = Batch {
            expected_revision: store.revision,
            idempotency_key: None,
            operations: operations(&step["operations"]),
        };
        let applied = store.apply_batch(&batch);
        if let Some(refused) = step["refused"].as_str() {
            let answer = applied.map_or_else(|error| code(&error), |_| "applied");
            assert_eq!(answer, refused, "{at}");
            continue;
        }
        applied.unwrap_or_else(|error| panic!("{at}: {error}"));
        assert_eq!(seen(&store), step["after"], "{at}");
    }
}
