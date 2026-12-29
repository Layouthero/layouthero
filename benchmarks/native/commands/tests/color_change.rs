//! V5-F11: one color changed everywhere (C100). The commands are planned by the TypeScript core; this core
//! applies the same ones to the same file and must write the same pages, components and variables.

use lh_commands::{Batch, DocumentStore};
use serde_json::{Map, Value, json};

const CASE: &str =
    include_str!("../../../../packages/core/src/__fixtures__/color-change-case.json");
/// Values a component holds for a component placed in it, an underline's color, a variable written as a string.
const NESTED: &str =
    include_str!("../../../../packages/core/src/__fixtures__/color-change-nested-case.json");

/// The operations of the TypeScript core, `{"kind": "X", …}`, as this core reads them: `{"X": {…}}`.
/// An id is `{"value": "…"}` there and plain text here, the paint of a patch `{"kind": "solid", "r"…}`
/// there and `{"solid": {"r"…}}` here.
fn native(operation: &Value) -> Value {
    let mut fields = plain_ids(operation).as_object().unwrap().clone();
    let kind = fields.remove("kind").unwrap();
    let mut wrapped = Map::new();
    wrapped.insert(kind.as_str().unwrap().to_string(), Value::Object(fields));
    Value::Object(wrapped)
}

fn plain_ids(value: &Value) -> Value {
    match value {
        Value::Object(fields) if fields.len() == 1 && fields.contains_key("value") => {
            match &fields["value"] {
                Value::String(text) => json!(text),
                _ => value.clone(),
            }
        }
        Value::Object(fields) => Value::Object(
            fields
                .iter()
                .map(|(key, item)| {
                    let mut item = plain_ids(item);
                    // The paint of a patch; values an instance or a variant holds keep the form of the file.
                    if key == "patch" && item["paint"]["kind"] == "solid" {
                        let mut color = item["paint"].as_object().unwrap().clone();
                        color.remove("kind");
                        item["paint"] = json!({ "solid": color });
                    }
                    (key.clone(), item)
                })
                .collect(),
        ),
        Value::Array(items) => Value::Array(items.iter().map(plain_ids).collect()),
        other => other.clone(),
    }
}

/// Numbers compare by value, and a field that says nothing is a field that is not there.
fn plain(value: &Value) -> Value {
    match value {
        Value::Number(number) => json!(number.as_f64()),
        Value::Array(items) => Value::Array(items.iter().map(plain).collect()),
        Value::Object(fields) => Value::Object(
            fields
                .iter()
                .filter(|(_, item)| !item.is_null())
                .map(|(key, item)| (key.clone(), plain(item)))
                .collect(),
        ),
        other => other.clone(),
    }
}

/// The places where two files differ, so that a failure says more than two whole files.
fn differ(path: &str, got: &Value, expected: &Value, out: &mut Vec<String>) {
    match (got, expected) {
        (Value::Object(a), Value::Object(b)) => {
            for key in a.keys().chain(b.keys().filter(|key| !a.contains_key(*key))) {
                let at = format!("{path}/{key}");
                differ(
                    &at,
                    a.get(key).unwrap_or(&Value::Null),
                    b.get(key).unwrap_or(&Value::Null),
                    out,
                );
            }
        }
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => {
            for (index, (x, y)) in a.iter().zip(b).enumerate() {
                differ(&format!("{path}/{index}"), x, y, out);
            }
        }
        _ if got != expected => out.push(format!("{path}: {got} instead of {expected}")),
        _ => {}
    }
}

#[test]
fn the_planned_commands_write_the_same_file() {
    writes_the_same(CASE);
}

#[test]
fn also_for_placed_components_underlines_and_written_variables() {
    writes_the_same(NESTED);
}

fn writes_the_same(case: &str) {
    let case: Value = serde_json::from_str(case).unwrap();
    let document = lh_core::from_json(&case["document"].to_string()).unwrap();
    let mut store = DocumentStore::new(document).unwrap();
    let operations: Vec<Value> = case["operations"]
        .as_array()
        .unwrap()
        .iter()
        .map(native)
        .collect();
    let batch: Batch = serde_json::from_value(json!({
        "expected_revision": store.revision,
        "idempotency_key": null,
        "operations": operations,
    }))
    .unwrap();
    store.apply_batch(&batch).unwrap();
    let written: Value = serde_json::from_str(&lh_core::to_json(&store.current).unwrap()).unwrap();
    let got = json!({
        "pages": written["manifest"]["pages"],
        "components": written["components"],
        "tokens": written["tokens"],
    });
    let mut differences = Vec::new();
    differ(
        "",
        &plain(&got),
        &plain(&case["expected"]),
        &mut differences,
    );
    assert!(differences.is_empty(), "{}", differences.join("\n"));

    store.undo().unwrap();
    let back: Value = serde_json::from_str(&lh_core::to_json(&store.current).unwrap()).unwrap();
    assert_eq!(
        plain(&back["manifest"]["pages"]),
        plain(&case["document"]["manifest"]["pages"])
    );
}
