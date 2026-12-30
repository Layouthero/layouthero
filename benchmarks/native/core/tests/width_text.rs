//! `layout.width-text.1`: the shared `width-text-cases.json`, also read by `widthText.test.ts`
//! (packages/core) and by the engine (`lh-adapter`).

use lh_core::width_overrides::{WidthOverride, WidthOverrideSet, set_override_values};
use lh_core::{Id, from_json, validate};
use serde_json::{Value, json};

fn cases() -> Value {
    serde_json::from_str(include_str!(
        "../../../../packages/core/src/__fixtures__/width-text-cases.json"
    ))
    .unwrap()
}

/// The shared document with `set` as the narrow override of the layer `id`.
fn document_with(id: &str, set: &Value) -> String {
    let mut document = cases()["layout"]["document"].clone();
    for node in document["manifest"]["pages"][0]["nodes"]
        .as_array_mut()
        .unwrap()
    {
        if node["id"] == id {
            node["width_overrides"] = json!([{ "range_ids": ["narrow"], "set": set }]);
        }
    }
    document.to_string()
}

fn refusal(json: &str) -> Option<String> {
    from_json(json)
        .and_then(|document| validate(&document).map(|()| document))
        .err()
        .map(|error| error.to_string())
}

#[test]
fn validation_cases_say_the_same_as_the_typescript_core() {
    for case in cases()["validation"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let found = refusal(&document_with("title", &case["set"]));
        match case["error"].as_str() {
            None => assert_eq!(found, None, "{name}"),
            Some(part) => assert!(
                found.as_deref().is_some_and(|text| text.contains(part)),
                "{name}: {found:?}"
            ),
        }
    }
}

#[test]
fn text_values_of_a_range_are_only_for_text_layers() {
    let found = refusal(&document_with("root", &json!({"text": {"font_size": 12}})));
    assert!(
        found
            .as_deref()
            .is_some_and(|text| text.contains("set.text is only for text layers")),
        "{found:?}"
    );
}

#[test]
fn merge_cases_keep_the_fields_the_patch_does_not_name() {
    let narrow = Id::parse("narrow").unwrap();
    let set = |value: &Value| serde_json::from_value::<WidthOverrideSet>(value.clone()).unwrap();
    for case in cases()["merge"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let mut overrides: Vec<WidthOverride> = Vec::new();
        set_override_values(
            &mut overrides,
            std::slice::from_ref(&narrow),
            &set(&case["start"]),
        );
        set_override_values(
            &mut overrides,
            std::slice::from_ref(&narrow),
            &set(&case["patch"]),
        );
        let stored = overrides.first().map(|entry| entry.set.clone());
        let wanted = (!case["result"].is_null()).then(|| set(&case["result"]));
        assert_eq!(stored, wanted, "{name}");
    }
}
