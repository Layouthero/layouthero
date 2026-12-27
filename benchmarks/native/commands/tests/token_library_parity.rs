//! V5-F05 (0.3.1): both cores answer the same batches the same way; see `tokenLibraryParity.test.ts`.

use lh_commands::{Batch, CommandError, DocumentStore, Operation};
use lh_core::ValidationError;
use serde_json::{Value, json};

const FILE: &str =
    include_str!("../../../../packages/core/src/__fixtures__/token-library-parity.json");

fn code(error: &CommandError) -> &'static str {
    match error {
        CommandError::TokenNotFound(_) | CommandError::NodeNotFound(_) => "NOT_FOUND",
        CommandError::TokenOutOfScope(_) => "TOKEN_OUT_OF_SCOPE",
        CommandError::Validation(
            ValidationError::DuplicateId(_)
            | ValidationError::InvalidFormat(_)
            | ValidationError::DanglingReference(_),
        ) => "VALIDATION",
        _ => "OTHER",
    }
}

fn names(ids: &[lh_core::Id]) -> Value {
    let mut names: Vec<&str> = ids.iter().map(lh_core::Id::as_str).collect();
    names.sort_unstable();
    json!(names)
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

#[test]
fn the_command_cases_of_the_token_library_answer_as_the_fixture_says() {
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
        let preview = store.preview_batch(&batch);
        let applied = store.apply_batch(&batch);
        if let Some(refused) = step["refused"].as_str() {
            let answer = applied.map_or_else(|error| code(&error), |_| "applied");
            assert_eq!(answer, refused, "{at}");
            continue;
        }
        applied.unwrap_or_else(|error| panic!("{at}: {error}"));
        let diff = preview.unwrap_or_else(|error| panic!("{at}: {error}")).diff;
        assert_eq!(names(&diff.added_ids), step["added"], "{at}");
        assert_eq!(names(&diff.modified_ids), step["modified"], "{at}");
        assert_eq!(names(&diff.removed_ids), step["removed"], "{at}");
        let tokens: Vec<&str> = store.current.tokens.iter().map(|t| t.id.as_str()).collect();
        if !step["tokens"].is_null() {
            assert_eq!(json!(tokens), step["tokens"], "{at}");
        }
        if !step["collections"].is_null() {
            let sets: Vec<&str> = store
                .current
                .token_collections
                .iter()
                .map(|c| c.id.as_str())
                .collect();
            assert_eq!(json!(sets), step["collections"], "{at}");
        }
    }
}

#[test]
fn a_file_in_which_a_collection_has_an_id_that_is_taken_is_refused() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    for refused in file["refused_documents"].as_array().expect("cases") {
        let mut document = file["document"].clone();
        document["token_collections"] = refused["token_collections"].clone();
        let read = lh_core::from_json(&document.to_string()).expect("the file is read");
        let answer = lh_core::validate(&read);
        assert!(
            matches!(answer, Err(ValidationError::DuplicateId(_))),
            "{}: {answer:?}",
            refused["why"]
        );
    }
}
