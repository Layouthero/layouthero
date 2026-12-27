//! V5-F05 (0.3.2): a style or a mode that a published release uses is not deleted, in both cores; see
//! `releaseUsesParity.test.ts`.

use lh_commands::{Batch, CommandError, DocumentStore, Operation};
use lh_core::ValidationError;
use serde_json::{Value, json};

const FILE: &str =
    include_str!("../../../../packages/core/src/__fixtures__/release-uses-parity.json");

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

fn apply(listed: &Value) -> (Result<(), CommandError>, bool) {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    let document = lh_core::from_json(&file["document"].to_string()).expect("document");
    let mut store = DocumentStore::new(document).expect("store");
    let before = lh_core::to_json(&store.current).expect("writes");
    let batch = Batch {
        expected_revision: store.revision,
        idempotency_key: None,
        operations: operations(listed),
    };
    let applied = store.apply_batch(&batch).map(|_| ());
    let unchanged = before == lh_core::to_json(&store.current).expect("writes");
    (applied, unchanged)
}

#[test]
fn what_a_published_release_uses_is_not_deleted() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    let release = file["release"].as_str().expect("release");
    for case in file["refused"].as_array().expect("cases") {
        let listed = &case["operations"];
        let (applied, unchanged) = apply(listed);
        let error = applied.expect_err(&listed.to_string());
        let code = match &error {
            CommandError::Validation(ValidationError::StyleInUse(..)) => "STYLE_IN_USE",
            CommandError::Validation(ValidationError::ModeInUse(..)) => "MODE_IN_USE",
            _ => "OTHER",
        };
        assert_eq!(code, case["code"], "{listed}: {error}");
        assert!(error.to_string().contains(release), "{listed}: {error}");
        assert!(unchanged, "{listed}");
    }
    apply(&file["allowed"]).0.expect("allowed");
}
