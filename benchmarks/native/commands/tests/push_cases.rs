//! 0.3.6 "give back" (C027): PushOverrides. The TypeScript harness `pushCases.test.ts` reads the same cases.

use lh_commands::{Batch, CommandError, DocumentStore, Operation};
use lh_core::{Id, Paint};
use serde_json::{Value, json};

const FIXTURE: &str = include_str!("../../../../packages/core/src/__fixtures__/push-cases.json");

fn node(spec: &Value) -> Value {
    let mut out = json!({
        "id": spec["id"], "kind": spec["kind"], "name": spec["id"],
        "parent_id": spec.get("parent").and_then(Value::as_str),
        "children": spec["children"],
        "visible": true, "locked": false,
        "geometry": {"x": 0, "y": 0, "width": 40, "height": 40, "rotation": 0},
        "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [1000, 1000],
        "paint": "none",
        "asset_ref": spec.get("asset_ref").cloned().unwrap_or(Value::Null),
        "component_ref": spec.get("component_ref").and_then(Value::as_str),
        "overrides": spec.get("overrides").cloned().unwrap_or(json!({})),
        "semantic_role": null,
    });
    for key in ["text", "slot", "icon", "surface", "style", "token_bindings"] {
        if let Some(value) = spec.get(key) {
            out[key] = value.clone();
        }
    }
    out
}

/// The shared list `key` of the fixture, with what a case adds under `add`.
fn with_added(doc: &Value, key: &str, case: &Value, add: &str) -> Vec<Value> {
    let mut out = doc[key].as_array().unwrap().clone();
    out.extend(case[add].as_array().into_iter().flatten().cloned());
    out
}

fn document(case: &Value) -> lh_core::Document {
    let fixture: Value = serde_json::from_str(FIXTURE).expect("fixture parses");
    let doc = &fixture["document"];
    let pinned = case["pinned"].as_bool() == Some(true);
    let pinned_component = case["pinned_component"].as_str();
    let mut page_specs = with_added(doc, "page", case, "add_page");
    // A change that waits in a text of the source; a paint is changed on the parsed document.
    if let Some(change) = case
        .get("source_change")
        .filter(|item| item["field"] != "paint")
    {
        for spec in page_specs
            .iter_mut()
            .filter(|spec| spec["id"] == change["layer"])
        {
            spec["text"][change["field"].as_str().unwrap()] = change["value"].clone();
        }
    }
    let components: Vec<Value> = with_added(doc, "components", case, "add_components")
        .iter()
        .map(|spec| {
            let mut out = json!({
                "id": spec["id"], "name": spec["name"], "root_node_id": spec["root"],
                "nodes": spec["nodes"].as_array().unwrap().iter().map(node).collect::<Vec<_>>(),
                "overrides_whitelist": spec.get("whitelist").cloned().unwrap_or(json!([])),
            });
            if let Some(properties) = spec.get("properties") {
                out["properties"] = properties.clone();
            }
            if let Some(axes) = spec.get("variant_axes") {
                out["variant_axes"] = axes.clone();
            }
            for key in ["variants", "slots"] {
                if let Some(value) = spec.get(key) {
                    out[key] = value.clone();
                }
            }
            out
        })
        .collect();
    let mut doc_json = json!({
        "manifest": {
            "format_version": 1, "document_id": "doc", "project_id": "proj", "title": "Push",
            "created_at": "0", "updated_at": "0", "active_branch": null, "revision": 1,
            "pages": [{
                "id": "page", "name": "Page",
                "ordered_root_ids": page_specs.iter()
                    .filter(|node| node["parent"].is_null())
                    .map(|node| node["id"].clone())
                    .collect::<Vec<_>>(),
                "nodes": page_specs.iter().map(node).collect::<Vec<_>>(),
            }],
        },
        "tokens": doc["tokens"].as_array().unwrap().iter().map(|token| {
            let mut out = token.clone();
            out["kind"] = json!(token["kind"]["kind"]);
            out
        }).collect::<Vec<_>>(),
        "components": components,
        "component_sets": doc["sets"],
        "styles": doc["styles"],
    });
    let release_components: Vec<Value> = match pinned_component {
        Some(id) => components
            .iter()
            .filter(|item| item["id"] == id)
            .cloned()
            .collect(),
        None => components.clone(),
    };
    if pinned || pinned_component.is_some() {
        doc_json["library"] = json!({
            "pin": "1.0.0",
            "releases": [{
                "version": "1.0.0", "content_hash": "0",
                "manifest": {"version": "1.0.0", "content_hash": "0", "components": [], "contract_changes": []},
                "components": release_components,
            }],
        });
    }
    lh_core::from_json(&doc_json.to_string()).expect("fixture document parses")
}

fn field_of(node: &lh_core::Node, field: &str) -> Value {
    match field {
        "paint" => match &node.paint {
            Paint::Solid { r, g, b, a } => json!({ "r": r, "g": g, "b": b, "a": a }),
            Paint::None => json!("none"),
        },
        "paint_none" => json!(matches!(node.paint, Paint::None)),
        "surface_fills_count" => json!(
            node.surface
                .as_ref()
                .and_then(|surface| surface.fills.as_ref())
                .map_or(0, Vec::len)
        ),
        "surface_fills_first_color" => {
            let first = node
                .surface
                .as_ref()
                .and_then(|surface| surface.fills.as_ref())
                .and_then(|fills| fills.first());
            match first.map(|fill| &fill.paint) {
                Some(lh_core::surface::FillPaint::Solid { color, .. }) => {
                    json!({ "r": color.r, "g": color.g, "b": color.b, "a": color.a })
                }
                _ => json!(null),
            }
        }
        "surface_blur_radius" => json!(
            node.surface
                .as_ref()
                .and_then(|surface| surface.blur.as_ref())
                .map(|blur| blur.radius as u64)
        ),
        "text_font_size" => json!(node.text.as_ref().map(|text| text.font_size as u64)),
        "text_characters" => json!(node.text.as_ref().map(|text| text.characters.as_str())),
        "text_language" => serde_json::to_value(node.text.as_ref().and_then(|text| text.language))
            .expect("language"),
        "style" => json!(node.style),
        "opacity" => json!(node.opacity),
        "link" => json!(node.link),
        "icon" => serde_json::to_value(&node.icon).expect("icon")["name"].clone(),
        "bindings" => {
            let mut bindings = serde_json::to_value(&node.token_bindings).expect("bindings");
            if let Some(bindings) = bindings.as_object_mut() {
                bindings.retain(|_, value| !value.is_null());
            }
            bindings
        }
        "asset_ref" => json!(node.asset_ref),
        other => panic!("unknown field {other}"),
    }
}

fn apply_case(
    case: &Value,
) -> (
    DocumentStore,
    std::result::Result<lh_commands::ApplyResult, CommandError>,
) {
    let mut doc = document(case);
    let instance_id = case["instance"].as_str().unwrap();
    let page = &mut doc.manifest.pages[0];
    for (id, overrides) in case["set_overrides"].as_object().into_iter().flatten() {
        let node = page
            .nodes
            .iter_mut()
            .find(|node| node.id.as_str() == id)
            .unwrap();
        for (key, value) in overrides.as_object().unwrap() {
            node.overrides.insert(key.clone(), value.clone());
        }
    }
    let instance = page
        .nodes
        .iter_mut()
        .find(|node| node.id.as_str() == instance_id)
        .unwrap();
    instance.overrides = serde_json::from_value(case["overrides"].clone()).unwrap_or_default();
    if let Some(change) = case.get("source_change") {
        if change["field"] == "paint" {
            let value = &change["value"];
            if let Some(node) = page
                .nodes
                .iter_mut()
                .find(|node| node.id.as_str() == change["layer"].as_str().unwrap())
            {
                node.paint = Paint::Solid {
                    r: value["r"].as_u64().unwrap() as u8,
                    g: value["g"].as_u64().unwrap() as u8,
                    b: value["b"].as_u64().unwrap() as u8,
                    a: value["a"].as_u64().unwrap() as u8,
                };
            }
        }
    }
    let mut store = DocumentStore::new(doc).expect("store");
    let result = store.apply_batch(&Batch {
        expected_revision: 1,
        idempotency_key: None,
        operations: vec![Operation::PushOverrides {
            instance_id: Id::parse(instance_id).unwrap(),
            keys: case.get("keys").and_then(Value::as_array).map(|keys| {
                keys.iter()
                    .map(|key| key.as_str().unwrap().to_string())
                    .collect()
            }),
            confirm: case
                .get("confirm")
                .and_then(Value::as_bool)
                .unwrap_or(false),
        }],
    });
    (store, result)
}

#[test]
fn push_keeps_required_features_and_undoes() {
    let fixture: Value = serde_json::from_str(FIXTURE).expect("fixture parses");
    let case = fixture["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|case| case["name"] == "blur")
        .unwrap();
    let mut doc = document(&json!({}));
    let instance = doc
        .manifest
        .pages
        .iter_mut()
        .flat_map(|page| page.nodes.iter_mut())
        .find(|node| node.id.as_str() == "use")
        .unwrap();
    instance.overrides = serde_json::from_value(case["overrides"].clone()).unwrap();
    let before: Value = serde_json::from_str(&lh_core::to_json(&doc).unwrap()).unwrap();
    let mut store = DocumentStore::new(doc).expect("store");
    let result = store.apply_batch(&Batch {
        expected_revision: 1,
        idempotency_key: None,
        operations: vec![Operation::PushOverrides {
            instance_id: Id::parse("use").unwrap(),
            keys: None,
            confirm: true,
        }],
    });
    assert!(result.is_ok(), "{result:?}");
    let after: Value = serde_json::from_str(&lh_core::to_json(&store.current).unwrap()).unwrap();
    let before_features: Vec<&str> = before["manifest"]["required_features"]
        .as_array()
        .unwrap()
        .iter()
        .map(|feature| feature.as_str().unwrap())
        .collect();
    for feature in after["manifest"]["required_features"].as_array().unwrap() {
        assert!(
            before_features.contains(&feature.as_str().unwrap()),
            "pushing must not introduce a feature the document did not need: {feature}"
        );
    }
    assert!(store.undo().is_ok());
    let undone: Value = serde_json::from_str(&lh_core::to_json(&store.current).unwrap()).unwrap();
    assert_eq!(
        undone["manifest"]["required_features"], before["manifest"]["required_features"],
        "undo restores the feature list"
    );
}

#[test]
fn push_cases() {
    let fixture: Value = serde_json::from_str(FIXTURE).expect("fixture parses");
    let only = std::env::var("PUSH_CASE").ok();
    for case in fixture["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        if only.as_deref().is_some_and(|wanted| !name.contains(wanted)) {
            continue;
        }
        let (store, result) = apply_case(case);
        let doc = &store.current;
        if case["expect"] == "refused" {
            let err = result.expect_err(name);
            let code = match &err {
                CommandError::PushConfirm(_) => "PUSH_CONFIRM",
                CommandError::Validation(_) => "VALIDATION",
                other => panic!("{name}: unexpected error {other:?}"),
            };
            assert_eq!(
                code,
                case["error_code"].as_str().unwrap(),
                "{name}: error code"
            );
            if let Some(details) = case.get("details") {
                if let CommandError::PushConfirm(message) = &err {
                    assert!(
                        message.contains(&format!("changes: {}", details["changes"])),
                        "{name}: {message}"
                    );
                    assert!(
                        message.contains(&format!("keeps_own: {}", details["keeps_own"])),
                        "{name}: {message}"
                    );
                }
            }
        } else {
            assert!(result.is_ok(), "{name}: {result:?}");
        }
        for check in case["component_checks"].as_array().into_iter().flatten() {
            let component = doc
                .components
                .iter()
                .find(|item| item.id.as_str() == check["component"].as_str().unwrap())
                .unwrap();
            if check["field"] == "property_default" {
                let property = component
                    .properties
                    .as_ref()
                    .unwrap()
                    .iter()
                    .find(|item| item.name == check["property"].as_str().unwrap())
                    .unwrap();
                assert_eq!(
                    property.default,
                    check["expect"],
                    "{name}: property {}",
                    check["property"].as_str().unwrap()
                );
            } else {
                let layer = component
                    .nodes
                    .iter()
                    .find(|item| item.id.as_str() == check["layer"].as_str().unwrap())
                    .unwrap();
                assert_eq!(
                    field_of(layer, check["field"].as_str().unwrap()),
                    check["expect"],
                    "{name}: {}.{}.{}",
                    check["component"],
                    check["layer"],
                    check["field"]
                );
            }
        }
        for check in case["source_checks"].as_array().into_iter().flatten() {
            let layer = doc.manifest.pages[0]
                .nodes
                .iter()
                .find(|item| item.id.as_str() == check["layer"].as_str().unwrap())
                .unwrap();
            assert_eq!(
                field_of(layer, check["field"].as_str().unwrap()),
                check["expect"],
                "{name}: source {}.{}",
                check["layer"],
                check["field"]
            );
        }
        let after = doc.manifest.pages[0]
            .nodes
            .iter()
            .find(|item| item.id.as_str() == case["instance"].as_str().unwrap())
            .unwrap();
        assert_eq!(
            serde_json::to_value(&after.overrides).unwrap(),
            case["instance_overrides_after"],
            "{name}: instance overrides"
        );
        if let Some(others) = case.get("other_overrides_after") {
            for (id, expected) in others.as_object().unwrap() {
                let other = doc.manifest.pages[0]
                    .nodes
                    .iter()
                    .find(|item| item.id.as_str() == id)
                    .unwrap();
                assert_eq!(
                    serde_json::to_value(&other.overrides).unwrap(),
                    *expected,
                    "{name}: {id} overrides"
                );
            }
        }
    }
}
