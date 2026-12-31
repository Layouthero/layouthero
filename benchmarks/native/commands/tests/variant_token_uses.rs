//! A variable that only a variant of a component or an instance holds counts as used, also on an item of a fill, a
//! stroke or a shadow. The web core reads the same file: `variantTokenUses.test.ts`.

use lh_commands::{Batch, DocumentStore, Operation};
use lh_core::{Id, document_dependency_graph, from_json};
use serde_json::Value;

const FILE: &str =
    include_str!("../../../../packages/core/src/__fixtures__/variant-token-uses.json");

#[test]
fn a_variable_a_variant_or_an_instance_holds_cannot_be_deleted_under_it() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    for case in file["cases"].as_array().expect("cases") {
        let why = case["why"].as_str().expect("why");
        let token = case["token"].as_str().expect("token");
        let mut raw = file["document"].clone();
        let on_instance = case.get("instance");
        if let Some(values) = on_instance {
            let mut instance = file["instance"].clone();
            instance["overrides"] = values.clone();
            raw["manifest"]["pages"][0]["ordered_root_ids"] = serde_json::json!([instance["id"]]);
            raw["manifest"]["pages"][0]["nodes"] = serde_json::json!([instance]);
        } else {
            raw["components"][0]["variants"][1]["properties"] = case["properties"].clone();
        }
        let document = from_json(&raw.to_string()).expect("reads");
        let name = document
            .tokens
            .iter()
            .find(|item| item.id.as_str() == token)
            .expect("the token")
            .name
            .clone();
        let graph = document_dependency_graph(&document);
        let (named, holder, place) = if on_instance.is_some() {
            (&graph.tokens_to_instances, "one", "one")
        } else {
            (&graph.tokens_to_components, "card", "Card (variant)")
        };
        assert_eq!(named.get(token), Some(&vec![holder.to_string()]), "{why}");
        let mut store = DocumentStore::new(document).expect("store");
        let refused = store.apply_batch(&Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: vec![Operation::DeleteToken {
                id: Id::parse(token).expect("id"),
            }],
        });
        let message = refused.expect_err(why).to_string();
        assert!(
            message.contains(&format!("token '{name}' is still used by: {place}")),
            "{why}: {message}"
        );
    }
}
