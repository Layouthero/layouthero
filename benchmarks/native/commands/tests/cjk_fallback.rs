//! `SetFallbackFonts` with a language. The cases are shared with `packages/core/src/cjkFormat.test.ts`.

use lh_core::{from_json, validate};
use serde_json::{Value, json};

const CASES: &str =
    include_str!("../../../../packages/core/src/__fixtures__/v41-cjk-format/cases.json");

fn open(document: &Value) -> lh_core::Document {
    let document = from_json(&document.to_string()).expect("document");
    validate(&document).expect("valid");
    document
}

#[test]
fn the_shared_operations() {
    let cases: Value = serde_json::from_str(CASES).expect("cases");
    let base = cases["document"].clone();
    let list = cases["operations"].as_array().expect("list").clone();
    for case in list {
        let name = case["name"].as_str().unwrap();
        let mut document = base.clone();
        if !case["start"].is_null() {
            document["script_fonts"] = case["start"].clone();
        }
        let mut store = lh_commands::DocumentStore::new(open(&document)).expect(name);
        let before = serde_json::to_value(store.current.script_fonts).unwrap();
        let operation = serde_json::from_value::<lh_commands::Operation>(
            json!({"SetFallbackFonts": case["operation"]}),
        );
        let applied = operation
            .map_err(|err| err.to_string())
            .and_then(|operation| {
                let revision = store.revision();
                store
                    .apply_batch(&lh_commands::Batch {
                        expected_revision: revision,
                        idempotency_key: None,
                        operations: vec![operation],
                    })
                    .map(|_| ())
                    .map_err(|err| err.to_string())
            });
        let now = serde_json::to_value(store.current.script_fonts).unwrap();
        if case["refused"].as_bool() == Some(true) || case["error"].is_string() {
            let said = applied.expect_err(name);
            if let Some(error) = case["error"].as_str() {
                assert!(said.contains(error), "{name}: {said}");
            }
            assert_eq!(now, before, "{name}");
            continue;
        }
        applied.expect(name);
        assert_eq!(now, case["result"], "{name}");
    }
}
