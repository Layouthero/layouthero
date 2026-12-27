//! V5-F05: a detached instance is as large as it was seen, in both cores. The document and the sizes are those of
//! `packages/core/src/detachParity.test.ts`.

use std::collections::HashSet;

use lh_core::{ArtworkTheme, ResolvedValues, bound_node, build_detached_subtree, from_json};
use serde_json::{Value, json};

const FILE: &str = include_str!("../../../../packages/core/src/__fixtures__/detach-parity.json");

#[test]
fn a_detached_instance_keeps_the_size_it_had() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    let document = from_json(&file["document"].to_string()).expect("document");
    for (id, expected) in file["expected"].as_object().expect("cases") {
        let instance = document.manifest.pages[0]
            .nodes
            .iter()
            .find(|node| node.id.as_str() == id)
            .expect("instance");
        let root = build_detached_subtree(&document, instance, &HashSet::new())
            .expect("detaches")
            .root;
        let seen = bound_node(
            &document,
            &root,
            ArtworkTheme::Light,
            &mut ResolvedValues::new(),
        );
        let written = serde_json::to_value(&root.token_bindings).expect("json");
        let bindings: serde_json::Map<String, Value> = written
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(_, value)| !value.is_null())
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect();
        let got = json!({
            "width": seen.geometry.width, "height": seen.geometry.height, "bindings": bindings,
        });
        assert_eq!(
            got.to_string().replace(".0", ""),
            expected.to_string(),
            "{id}"
        );
    }
}
