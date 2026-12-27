//! 0.3.6: an instance's own size (C020) and deep detach (C029). The TypeScript harness
//! `ownSizeCases.test.ts` reads the same cases.

use lh_commands::{Batch, CommandError, DocumentStore, Operation};
use serde_json::{Value, json};

const FILE: &str = include_str!("../../../../packages/core/src/__fixtures__/own-size-cases.json");

/// 1 root, 99 instances of 101 layers each, and `extra` layers: an instance of it, expanded to the
/// last layer.
fn with_big(mut document: Value, extra: usize) -> Value {
    let pattern = document["components"][0]["nodes"][1].clone();
    let layer = |id: String, parent: Value, rest: Value| {
        let mut out = pattern.clone();
        out["id"] = json!(id);
        out["name"] = json!(id);
        out["parent_id"] = parent;
        for (key, value) in rest.as_object().unwrap() {
            out[key] = value.clone();
        }
        out
    };
    let ids = |nodes: &[Value]| nodes.iter().map(|n| n["id"].clone()).collect::<Vec<_>>();
    let mut hundred: Vec<Value> = (0..100)
        .map(|index| layer(format!("h-{index}"), json!("h-root"), json!({})))
        .collect();
    let mut in_big: Vec<Value> = (0..99)
        .map(|index| {
            layer(
                format!("b-{index}"),
                json!("b-root"),
                json!({"kind": "instance", "component_ref": "hundred"}),
            )
        })
        .collect();
    in_big.extend((0..extra).map(|index| layer(format!("e-{index}"), json!("b-root"), json!({}))));
    let root = layer(
        "h-root".into(),
        Value::Null,
        json!({"kind": "frame", "children": ids(&hundred)}),
    );
    hundred.insert(0, root);
    let root = layer(
        "b-root".into(),
        Value::Null,
        json!({"kind": "frame", "children": ids(&in_big)}),
    );
    in_big.insert(0, root);
    let components = document["components"].as_array_mut().unwrap();
    components.push(json!({"id": "hundred", "name": "hundred", "root_node_id": "h-root", "overrides_whitelist": [], "nodes": hundred}));
    components.push(json!({"id": "big", "name": "big", "root_node_id": "b-root", "overrides_whitelist": [], "nodes": in_big}));
    let page = &mut document["manifest"]["pages"][0];
    page["nodes"].as_array_mut().unwrap().push(layer(
        "big-use".into(),
        Value::Null,
        json!({"kind": "instance", "component_ref": "big"}),
    ));
    page["ordered_root_ids"]
        .as_array_mut()
        .unwrap()
        .push(json!("big-use"));
    document
}

/// The fixture writes `{"kind": …, fields}` as the web does; the native enum is keyed by the name.
fn operation(listed: &Value) -> Operation {
    let mut fields = listed.as_object().expect("an operation").clone();
    let kind = fields.remove("kind").expect("kind");
    let tagged = json!({ kind.as_str().expect("kind"): fields });
    serde_json::from_value(tagged).unwrap_or_else(|error| panic!("{listed}: {error}"))
}

fn written(store: &DocumentStore) -> Value {
    let mut out: Value =
        serde_json::from_str(&lh_core::to_json(&store.current).expect("writes")).expect("json");
    let manifest = out["manifest"].as_object_mut().unwrap();
    manifest.remove("revision");
    manifest.remove("updated_at");
    out
}

/// The page layers under `root`, itself included.
fn under<'a>(nodes: &'a [Value], root: &str) -> Vec<&'a Value> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_string()];
    while let Some(id) = stack.pop() {
        let node = nodes
            .iter()
            .find(|node| node["id"] == id.as_str())
            .unwrap_or_else(|| panic!("layer {id}"));
        out.push(node);
        stack.extend(
            node["children"]
                .as_array()
                .unwrap()
                .iter()
                .map(|child| child.as_str().unwrap().to_string()),
        );
    }
    out
}

#[test]
fn the_cases_of_own_size_and_deep_detach() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    let only = std::env::var("OWN_CASE").ok();
    let mut failed = Vec::new();
    for case in file["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        if case["only"] == "ts" || only.as_deref().is_some_and(|wanted| !name.contains(wanted)) {
            continue;
        }
        if let Err(panic) = std::panic::catch_unwind(|| run(&file, case)) {
            let message = panic
                .downcast_ref::<String>()
                .map_or("panic", String::as_str);
            failed.push(format!("{name}: {}", &message[..message.len().min(300)]));
        }
    }
    assert!(failed.is_empty(), "{}", failed.join("\n"));
}

fn run(file: &Value, case: &Value) {
    let mut source = file["document"].clone();
    if let Some(extra) = case["limit"].as_u64() {
        source = with_big(source, extra as usize);
    }
    let document = lh_core::from_json(&source.to_string()).expect("document");
    let mut store = DocumentStore::new(document).expect("store");
    let before = written(&store);
    let result = store.apply_batch(&Batch {
        expected_revision: store.revision,
        idempotency_key: None,
        operations: case["operations"]
            .as_array()
            .unwrap()
            .iter()
            .map(operation)
            .collect(),
    });
    if let Some(wanted) = case["error"].as_str() {
        let error = result.expect_err("refused");
        match (wanted, &error) {
            ("LOCKED", CommandError::Locked(_)) => {}
            ("VALIDATION", CommandError::Validation(_)) => {}
            ("TOO_LARGE", CommandError::Validation(inner)) => {
                assert!(inner.to_string().contains("10000"), "{inner}");
            }
            _ => panic!("expected {wanted}, got {error:?}"),
        }
        assert_eq!(written(&store), before, "nothing changes");
        return;
    }
    result.unwrap_or_else(|error| panic!("{error:?}"));
    let after = written(&store);
    let nodes = after["manifest"]["pages"][0]["nodes"].as_array().unwrap();
    for (id, fields) in case["expect"].as_object().into_iter().flatten() {
        let node = under(nodes, id)[0];
        for (field, value) in fields.as_object().unwrap() {
            let found = node.get(field).cloned().unwrap_or(Value::Null);
            // Numbers are written as floats here and as whole numbers in the fixture.
            assert!(same(&found, value), "{id}.{field}: {found} != {value}");
        }
    }
    for (id, count) in case["layers"].as_object().into_iter().flatten() {
        assert_eq!(
            under(nodes, id).len() as u64,
            count.as_u64().unwrap(),
            "layers of {id}"
        );
    }
    for (id, count) in case["instances"].as_object().into_iter().flatten() {
        let found = under(nodes, id)
            .iter()
            .filter(|node| node["kind"] == "instance")
            .count();
        assert_eq!(
            found as u64,
            count.as_u64().unwrap(),
            "instances under {id}"
        );
    }
    assert!(store.undo().is_ok());
    assert_eq!(written(&store), before, "one undo brings the links back");
}

fn same(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b))
        }
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(key, value)| b.get(key).is_some_and(|other| same(value, other)))
        }
        _ => left == right,
    }
}
