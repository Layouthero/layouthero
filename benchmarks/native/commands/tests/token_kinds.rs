//! V5-F05 (0.3.1): binding the new keys, as `tokenKinds031.test.ts` says for the web core.

use lh_commands::{Batch, DocumentStore, Operation};
use serde_json::{Value, json};

fn layer(id: &str, kind: &str) -> Value {
    json!({"id": id, "kind": kind, "name": id, "parent_id": null, "children": [], "visible": true,
        "locked": false, "geometry": {"x": 0, "y": 0, "width": 100, "height": 80, "rotation": 0},
        "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [10000, 10000],
        "paint": {"solid": {"r": 1, "g": 2, "b": 3, "a": 255}}, "asset_ref": null,
        "component_ref": null, "overrides": {}, "semantic_role": null})
}

fn store() -> DocumentStore {
    let token = |id: &str, kind: &str, value: Value| json!({"id": id, "name": id, "kind": kind, "value": value, "alias": null});
    let mut label = layer("label", "text");
    label["text"] =
        json!({"characters": "hello World", "font_size": 16, "font_id": "inter-regular-4.0"});
    let file = json!({
        "manifest": {"format_version": 1, "document_id": "doc", "project_id": "proj", "title": "t",
            "created_at": "0", "updated_at": "0",
            "pages": [{"id": "page-1", "name": "Page 1", "nodes": [layer("box", "rect"), label],
                "ordered_root_ids": ["box", "label"]}],
            "active_branch": null, "revision": 1},
        "tokens": [
            token("lift", "shadow", json!([{"kind": "outer", "offset_x": 0, "offset_y": 4,
                "blur": 12, "spread": 0, "color": {"r": 0, "g": 0, "b": 0, "a": 64}}])),
            token("strong", "font_weight", json!(700)),
            token("caps", "text_case", json!("upper")),
            token("faded", "number", json!(40)),
        ],
        "components": [],
    });
    let document = lh_core::from_json(&file.to_string()).expect("reads");
    DocumentStore::new(document).expect("store")
}

fn apply(store: &mut DocumentStore, operation: Value) -> Result<(), String> {
    let operation: Operation = serde_json::from_value(operation).expect("operation");
    let batch = Batch {
        expected_revision: store.revision,
        idempotency_key: None,
        operations: vec![operation],
    };
    store
        .apply_batch(&batch)
        .map(|_| ())
        .map_err(|error| error.to_string())
}

fn bind(node: &str, property: &str, token: &str) -> Value {
    json!({"BindToken": {"node_id": node, "property": property, "token_id": token}})
}

#[test]
fn binds_the_new_keys_and_refuses_another_kind() {
    let mut store = store();
    for (node, property, token) in [
        ("box", "shadow", "lift"),
        ("box", "opacity", "faded"),
        ("box", "rotation", "faded"),
        ("label", "font_weight", "strong"),
        ("label", "text_case", "caps"),
    ] {
        apply(&mut store, bind(node, property, token)).expect(property);
    }
    let written = lh_core::to_json(&store.current).expect("writes");
    assert!(written.contains("tokens.bindings.3"), "{written}");

    for (operation, says) in [
        (bind("box", "shadow", "faded"), "shadow"),
        (bind("box", "opacity", "lift"), "number"),
        (bind("label", "font_size", "strong"), "font_weight"),
        (bind("box", "text_case", "caps"), "text layers"),
    ] {
        let refused = apply(&mut store, operation).expect_err("refused");
        assert!(refused.contains(says), "{refused}");
    }
    let refused = apply(&mut store, json!({"DeleteToken": {"id": "lift"}})).expect_err("in use");
    assert!(refused.contains("box"), "{refused}");
}

#[test]
fn an_instance_faded_by_a_token_looks_the_same_after_detach() {
    for (own, opacity, bound) in [(None, 0.4, Some("faded")), (Some(0.5), 0.2, None)] {
        let mut store = store();
        let mut root = layer("root", "frame");
        if let Some(own) = own {
            root["opacity"] = json!(own);
        }
        apply(
            &mut store,
            json!({"CreateComponent": {"component": {"id": "card", "name": "Card", "root_node_id": "root",
                "overrides_whitelist": [], "nodes": [root]}}}),
        )
        .expect("component");
        apply(
            &mut store,
            json!({"CreateInstance": {"id": "use", "component_id": "card", "page_id": "page-1"}}),
        )
        .expect("instance");
        apply(&mut store, bind("use", "opacity", "faded")).expect("bind");
        apply(
            &mut store,
            json!({"DetachInstance": {"instance_id": "use"}}),
        )
        .expect("detach");

        let written: Value =
            serde_json::from_str(&lh_core::to_json(&store.current).expect("writes")).expect("json");
        let stored = written["manifest"]["pages"][0]["nodes"]
            .as_array()
            .expect("nodes")
            .iter()
            .find(|node| node["id"] == "use")
            .expect("detached");
        assert_eq!(
            stored["token_bindings"]["opacity"].as_str(),
            bound,
            "{stored}"
        );
        // A bound token gives the opacity; else the stored number is what is seen.
        match bound {
            Some(_) => assert!(stored["opacity"].is_null(), "{stored}"),
            None => assert!(
                (stored["opacity"].as_f64().expect("opacity") - opacity).abs() < 1e-6,
                "{stored}"
            ),
        }
    }
}
