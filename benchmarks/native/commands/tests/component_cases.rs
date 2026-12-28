//! V5-F10: both cores answer these component cases the same way; see `componentCases.test.ts`.

use lh_commands::{Batch, DocumentStore, Operation};
use serde_json::{Value, json};

const FILES: [&str; 3] = [
    include_str!("../../../../packages/core/src/__fixtures__/component-cases.json"),
    include_str!("../../../../packages/core/src/__fixtures__/component-set-cases.json"),
    include_str!("../../../../packages/core/src/__fixtures__/slot-cases.json"),
];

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

/// The web writes whole numbers without a fraction.
fn as_web(value: &Value) -> Value {
    match value {
        Value::Number(number) => number
            .as_f64()
            .and_then(|float| serde_json::from_str(&float.to_string()).ok())
            .unwrap_or_else(|| value.clone()),
        Value::Array(list) => list.iter().map(as_web).collect(),
        Value::Object(map) => map
            .iter()
            .map(|(key, value)| (key.clone(), as_web(value)))
            .collect(),
        other => other.clone(),
    }
}

fn drawn_layer(
    document: &lh_core::Document,
    instance_id: &str,
    template_id: &str,
    field: &str,
) -> Value {
    let instance = document.manifest.pages[0]
        .nodes
        .iter()
        .find(|node| node.id.as_str() == instance_id)
        .expect("an instance");
    let resolved = lh_core::resolve_instance(
        document,
        instance,
        lh_core::effective_artwork_theme(document),
    );
    let Some(item) = resolved
        .resolved_nodes
        .iter()
        .find(|item| item.template_node_id.as_str() == template_id)
    else {
        return Value::Null;
    };
    match field {
        "characters" => json!(item.node.text.as_ref().map(|text| &text.characters)),
        "language" => serde_json::to_value(item.node.text.as_ref().and_then(|text| text.language))
            .expect("language"),
        "visible" => json!(item.node.visible),
        "component" => json!(item.node.component_ref),
        // The web writes whole numbers without a fraction.
        "width" => serde_json::from_str(&item.node.geometry.width.to_string()).expect("a number"),
        other => panic!("no field {other}"),
    }
}

#[test]
fn the_shared_component_cases_answer_as_the_fixture_says() {
    for file in FILES {
        check(&serde_json::from_str(file).expect("fixture"));
    }
}

fn check(file: &Value) {
    // `web_only`: the case needs a command or a field of one that only the web core has.
    let cases = file["cases"].as_array().expect("cases").iter();
    for step in cases.filter(|step| step["web_only"] != json!(true)) {
        let name = step["name"].as_str().expect("a name");
        let document = lh_core::from_json(&file["document"].to_string()).expect("document");
        let mut store = DocumentStore::new(document).expect("store");
        let apply = |store: &mut DocumentStore, listed: &Value| -> String {
            if listed.is_null() || listed.as_array().is_some_and(Vec::is_empty) {
                return String::new();
            }
            let batch = Batch {
                expected_revision: store.revision,
                idempotency_key: None,
                operations: operations(listed),
            };
            store
                .apply_batch(&batch)
                .err()
                .map_or_else(String::new, |error| error.to_string())
        };
        assert_eq!(apply(&mut store, &step["operations"]), "", "{name}");
        let refusal = apply(&mut store, &step["then"]);
        match step["refused"].as_str() {
            Some(text) => assert!(refusal.contains(text), "{name}: {refusal}"),
            None => assert_eq!(refusal, "", "{name}"),
        }
        let layers = &store.current.manifest.pages[0].nodes;
        for (id, expected) in step["layers"].as_object().into_iter().flatten() {
            let layer = layers
                .iter()
                .find(|node| node.id.as_str() == id)
                .map_or(Value::Null, |node| {
                    serde_json::to_value(node).expect("layer")
                });
            for (key, value) in expected.as_object().expect("fields") {
                let found = &layer[key.as_str()];
                // A map without entries may be left out of the form of a layer.
                let found = if key == "overrides" && found.is_null() {
                    &json!({})
                } else {
                    found
                };
                assert_eq!(&as_web(found), value, "{name}: {id}.{key}");
            }
        }
        // The same for layers that may stand inside a component.
        for (id, expected) in step["nodes"].as_object().into_iter().flatten() {
            let layer = layers
                .iter()
                .chain(store.current.components.iter().flat_map(|item| &item.nodes))
                .find(|node| node.id.as_str() == id)
                .map_or(Value::Null, |node| {
                    serde_json::to_value(node).expect("layer")
                });
            for (key, value) in expected.as_object().expect("fields") {
                assert_eq!(&as_web(&layer[key.as_str()]), value, "{name}: {id}.{key}");
            }
        }
        check_slots(&store.current, step, name);
        for (instance, expected) in step["diagnostics"].as_object().into_iter().flatten() {
            let layer = layers
                .iter()
                .find(|node| node.id.as_str() == instance)
                .expect("an instance");
            let resolved = lh_core::resolve_instance(
                &store.current,
                layer,
                lh_core::effective_artwork_theme(&store.current),
            );
            let codes: Vec<&str> = resolved
                .diagnostics
                .iter()
                .map(|item| item.code.as_str())
                .collect();
            assert_eq!(&json!(codes), expected, "{name}: {instance}");
        }
        for (id, expected) in step["properties"].as_object().into_iter().flatten() {
            let found = store
                .current
                .components
                .iter()
                .find(|item| item.id.as_str() == id)
                .map_or(Value::Null, |item| {
                    serde_json::to_value(&item.properties).expect("properties")
                });
            assert_eq!(&found, expected, "{name}: {id}.properties");
        }
        for (instance, layers) in step["drawn"].as_object().into_iter().flatten() {
            for (layer, fields) in layers.as_object().expect("layers") {
                for (field, value) in fields.as_object().expect("fields") {
                    let found = drawn_layer(&store.current, instance, layer, field);
                    assert_eq!(&found, value, "{name}: {instance} {layer} {field}");
                }
            }
        }
    }
}

/// What a case of `slot-cases.json` says about slots: marks, placement, root order, preferred.
fn check_slots(document: &lh_core::Document, step: &Value, name: &str) {
    let page = &document.manifest.pages[0];
    let layer = |id: &str| {
        page.nodes
            .iter()
            .find(|node| node.id.as_str() == id)
            .unwrap_or_else(|| panic!("{name}: no layer {id}"))
    };
    let component = |id: &str| {
        document
            .components
            .iter()
            .find(|item| item.id.as_str() == id)
            .unwrap_or_else(|| panic!("{name}: no component {id}"))
    };
    for (instance, expected) in step["marks"].as_object().into_iter().flatten() {
        let found: serde_json::Map<String, Value> =
            lh_core::slots::slot_marks(document, layer(instance))
                .into_iter()
                .map(|(slot, marks)| (slot, serde_json::to_value(marks).expect("marks")))
                .collect();
        assert_eq!(&Value::Object(found), expected, "{name}: {instance}");
    }
    for (instance, expected) in step["placed"].as_object().into_iter().flatten() {
        let instance_layer = layer(instance);
        let content: Vec<&lh_core::Node> = instance_layer
            .children
            .iter()
            .map(|id| layer(id.as_str()))
            .collect();
        let used = instance_layer.component_ref.as_ref().expect("a component");
        let placement = lh_core::slots::slot_placement(component(used.as_str()), &content);
        let found = json!({"hidden": placement.hidden, "into": placement.into});
        assert_eq!(&found, expected, "{name}: {instance}");
    }
    if let Some(expected) = step.get("roots") {
        assert_eq!(&json!(page.ordered_root_ids), expected, "{name}: roots");
    }
    if let Some(expected) = step.get("components") {
        let found: Vec<Value> = document
            .components
            .iter()
            .map(|item| Value::String(item.id.as_str().to_string()))
            .collect();
        assert_eq!(&json!(found), expected, "{name}: components");
    }
    for (id, expected) in step["slots"].as_object().into_iter().flatten() {
        let found: Vec<_> = component(id)
            .slots
            .iter()
            .flatten()
            .map(|slot| slot.preferred.clone())
            .collect();
        assert_eq!(&json!(found), expected, "{name}: {id}");
    }
}

/// The same definitions that the TypeScript core has to refuse by hand: here none of them is read at
/// all, so no command ever sees them.
#[test]
fn a_definition_that_is_not_one_is_not_read() {
    let good = json!({"id": "more", "name": "More", "type": "boolean", "default": true});
    let with = |key: &str, value: Value| {
        let mut property = good.clone();
        property[key] = value;
        json!({"properties": [property]})
    };
    let patches = [
        json!({"properties": "x"}),
        json!({"properties": 5}),
        json!({"properties": {}}),
        json!({"properties": [null]}),
        json!({"properties": ["x"]}),
        json!({"properties": [[]]}),
        with("type", json!("constructor")),
        with("type", json!("__proto__")),
        with("type", json!(["boolean"])),
        with("name", json!({"toString": 1})),
        with("id", json!({"toString": 1})),
        with("target", json!(5)),
        with("targets", json!([5])),
        with("targets", json!("cta-badge.visible")),
        with("options", json!("a")),
        with("preferred", json!("star")),
        json!({"properties": [good], "renamed_choices": "x"}),
        json!({"properties": [good], "renamed_choices": [null]}),
        json!({"properties": [good], "renamed_choices": [{"property": 5, "from": "a", "to": "b"}]}),
        json!({"properties": [good], "renamed_choices": [{"property": "more", "from": "a"}]}),
        json!({"nested_properties": "cta-mark"}),
        json!({"nested_properties": [null]}),
        json!({"variant_axes": [null]}),
        json!({"variant_axes": 5}),
        json!({"overrides_whitelist": 5}),
    ];
    let read = |patch: &Value| {
        serde_json::from_value::<Operation>(
            json!({"UpdateComponent": {"id": "cta", "patch": patch}}),
        )
    };
    // The same operation with a good definition is read, so a refusal is about the definition.
    read(&json!({"properties": [good]})).expect("a good definition");
    for patch in patches {
        assert!(read(&patch).is_err(), "{patch}");
    }
}

/// The web refuses a command it does not know; here the command cannot even be read.
#[test]
fn an_unknown_command_is_refused() {
    let read = serde_json::from_value::<Operation>(json!({"PublishLibrary": {"version": "v1"}}));
    assert!(read.is_err());
}
