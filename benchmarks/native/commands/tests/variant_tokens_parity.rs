//! V5-F05 (0.3.2): both cores choose variants by variables the same way; see `variantTokens.test.ts`.

use lh_commands::{Batch, CommandError, DocumentStore, Operation};
use lh_core::{
    ArtworkTheme, Document, NodeKind, ValidationError, from_json, resolve_instance, to_json,
    validate,
};
use serde_json::{Value, json};

const FILE: &str =
    include_str!("../../../../packages/core/src/__fixtures__/variant-tokens-parity.json");

fn file() -> Value {
    serde_json::from_str(FILE).expect("fixture")
}

fn answers(document: &Document) -> Value {
    Value::Object(
        document.manifest.pages[0]
            .nodes
            .iter()
            .filter(|node| node.kind == NodeKind::Instance)
            .map(|node| {
                let result = resolve_instance(document, node, ArtworkTheme::Light);
                let problems: Vec<&str> = result
                    .diagnostics
                    .iter()
                    .map(|entry| entry.message.as_str())
                    .collect();
                let tokens = (!node.variant_tokens.is_empty()).then_some(&node.variant_tokens);
                let answer = json!({
                    "variant": result.variant,
                    "problems": problems,
                    "variant_tokens": tokens,
                    "stored": node.variant,
                });
                (node.id.as_str().to_string(), answer)
            })
            .collect(),
    )
}

#[test]
fn instances_show_what_the_fixture_says_and_are_written_back() {
    let file = file();
    for (document, expected) in file["documents"]
        .as_array()
        .expect("documents")
        .iter()
        .zip(file["shown"].as_array().expect("shown"))
    {
        let read = from_json(&document.to_string()).expect("reads");
        validate(&read).expect("holds");
        assert_eq!(&answers(&read), expected);
        let again = from_json(&to_json(&read).expect("writes")).expect("reads its own file");
        assert_eq!(again, read);
    }
}

#[test]
fn the_commands_of_the_fixture_answer_as_it_says() {
    let file = file();
    let document = from_json(&file["documents"][0].to_string()).expect("document");
    let mut store = DocumentStore::new(document).expect("store");
    for step in file["steps"].as_array().expect("steps") {
        let mut fields = step["operation"].as_object().expect("an operation").clone();
        let kind = fields.remove("kind").expect("kind");
        let operation: Operation =
            serde_json::from_value(json!({ kind.as_str().expect("kind"): fields }))
                .expect("an operation");
        let applied = store.apply_batch(&Batch {
            expected_revision: store.revision,
            idempotency_key: None,
            operations: vec![operation],
        });
        if let Some(refused) = step["refused"].as_str() {
            let answer = match applied {
                Err(CommandError::Validation(ValidationError::TokenInUse(..))) => "TOKEN_IN_USE",
                Err(_) => "OTHER",
                Ok(_) => "applied",
            };
            assert_eq!(answer, refused, "{}", step["operation"]);
            continue;
        }
        applied.unwrap_or_else(|error| panic!("{}: {error}", step["operation"]));
        assert_eq!(
            answers(&store.current),
            step["after"],
            "{}",
            step["operation"]
        );
    }
}
