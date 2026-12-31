//! 0.3.6: "own look on an instance" value keys, the same cases the TypeScript core reads.

use lh_commands::{Batch, CommandError, DocumentStore, Operation};
use lh_core::{ArtworkTheme, Document, Id, Node, nested_values, resolve_instance};
use serde_json::{Value, json};

const CASES: &str = include_str!("../../../../packages/core/src/__fixtures__/override-cases.json");

fn fill(id: &str, r: i64, g: i64, b: i64, a: i64) -> Value {
    json!({"id": id, "visible": true, "opacity": 1, "blend": "normal",
           "paint": {"kind": "solid", "color": {"r": r, "g": g, "b": b, "a": a}}})
}

fn node(id: &str, kind: &str, parent: Option<&str>, extra: Value) -> Value {
    let mut out = json!({
        "id": id, "kind": kind, "name": id,
        "parent_id": parent, "children": [], "visible": true, "locked": false,
        "geometry": {"x": 0, "y": 0, "width": 10, "height": 10, "rotation": 0},
        "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [1000, 1000],
        "paint": "none", "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null,
    });
    if kind == "text" {
        out["text"] = json!({"characters": "Hi", "font_size": 16, "font_id": "inter-regular-4.0"});
    }
    if let Value::Object(extra) = extra {
        if let Value::Object(map) = &mut out {
            for (key, value) in extra {
                map.insert(key, value);
            }
        }
    }
    out
}

fn inner_component(id: &str, prefix: &str, base: (i64, i64, i64)) -> Value {
    let mut root = node(&format!("{prefix}root"), "frame", None, json!({}));
    root["children"] = json!([
        format!("{prefix}box"),
        format!("{prefix}label"),
        format!("{prefix}pic"),
        format!("{prefix}styled")
    ]);
    json!({
        "id": id, "name": id, "root_node_id": format!("{prefix}root"),
        "nodes": [
            root,
            node(&format!("{prefix}box"), "rect", Some(&format!("{prefix}root")),
                 json!({"surface": {"fills": [fill("base", base.0, base.1, base.2, 255)], "blur": {"kind": "layer", "radius": 1}}})),
            node(&format!("{prefix}label"), "text", Some(&format!("{prefix}root")), json!({})),
            node(&format!("{prefix}pic"), "image", Some(&format!("{prefix}root")), json!({"asset_ref": "pic-0"})),
            node(&format!("{prefix}styled"), "rect", Some(&format!("{prefix}root")), json!({"style": "style-stroked"})),
        ],
        "overrides_whitelist": [format!("{prefix}box.paint"), format!("{prefix}label.paint"), format!("{prefix}label.text.characters"), format!("{prefix}pic.paint"), format!("{prefix}styled.paint")],
    })
}

fn card_component(id: &str, inner_id: &str, base: (i64, i64, i64)) -> Value {
    let prefix = if id == "card" { "" } else { "alt-" };
    let mut root = node(&format!("{prefix}root"), "frame", None, json!({}));
    root["children"] = json!([
        format!("{prefix}box"),
        format!("{prefix}label"),
        format!("{prefix}pic"),
        format!("{prefix}inner"),
        format!("{prefix}styled"),
        format!("{prefix}fxed")
    ]);
    json!({
        "id": id, "name": id, "root_node_id": format!("{prefix}root"),
        "nodes": [
            root,
            node(&format!("{prefix}box"), "rect", Some(&format!("{prefix}root")),
                 json!({"surface": {"fills": [fill("base", base.0, base.1, base.2, 255)], "blur": {"kind": "layer", "radius": 2}}})),
            node(&format!("{prefix}label"), "text", Some(&format!("{prefix}root")), json!({})),
            node(&format!("{prefix}pic"), "image", Some(&format!("{prefix}root")), json!({"asset_ref": "pic-0"})),
            node(&format!("{prefix}inner"), "instance", Some(&format!("{prefix}root")), json!({"component_ref": inner_id})),
            node(&format!("{prefix}styled"), "rect", Some(&format!("{prefix}root")), json!({"style": "style-stroked"})),
            node(&format!("{prefix}fxed"), "rect", Some(&format!("{prefix}root")), json!({"effect_style": "style-fx"})),
        ],
        "overrides_whitelist": ["paint", format!("{prefix}box.paint"), format!("{prefix}label.paint"),
            format!("{prefix}label.text.characters"), format!("{prefix}pic.paint"), format!("{prefix}inner.paint"),
            format!("{prefix}styled.paint"), format!("{prefix}fxed.paint")],
        "properties": [
            {"name": "show", "type": "boolean", "default": true, "target": format!("{prefix}box.visible")},
            {"name": "innerChoice", "type": "instance", "id": "innerChoice", "default": inner_id, "targets": [format!("{prefix}inner.component")]},
        ],
    })
}

fn make_document() -> Document {
    let doc = json!({
        "manifest": {
            "format_version": 1, "document_id": "doc", "project_id": "proj", "title": "T",
            "created_at": "0", "updated_at": "0", "active_branch": null, "revision": 1,
            "pages": [{
                "id": "page", "name": "Page", "ordered_root_ids": ["inst"],
                "nodes": [node("inst", "instance", None, json!({"component_ref": "card"}))],
            }],
        },
        "tokens": [{"id": "tok-fill", "name": "Fill", "kind": "color", "value": "#aa0000", "alias": null}],
        "components": [
            inner_component("comp-inner", "inner-", (10, 20, 30)),
            inner_component("comp-inner-alt", "inner-alt-", (200, 201, 202)),
            card_component("card", "comp-inner", (1, 2, 3)),
            card_component("card-alt", "comp-inner-alt", (200, 201, 202)),
        ],
        "styles": [
            {"id": "style-app", "name": "App", "kind": "appearance",
             "fills": [fill("sf", 9, 9, 9, 255)], "strokes": [],
             "shadows": [{"id": "sh", "visible": true, "kind": "outer", "blur": 4, "spread": 0, "offset_x": 0, "offset_y": 2, "color": {"r": 0, "g": 0, "b": 0, "a": 128}}],
             "blur": {"kind": "layer", "radius": 3}},
            {"id": "style-fx", "name": "Fx", "kind": "effects",
             "shadows": [{"id": "sh2", "visible": true, "kind": "outer", "blur": 2, "spread": 0, "offset_x": 0, "offset_y": 1, "color": {"r": 0, "g": 0, "b": 0, "a": 64}}],
             "blur": {"kind": "layer", "radius": 5}},
            {"id": "style-shadow-only", "name": "Shadow only", "kind": "appearance",
             "shadows": [{"id": "sh", "visible": true, "kind": "outer", "blur": 4, "spread": 0, "offset_x": 0, "offset_y": 2, "color": {"r": 0, "g": 0, "b": 0, "a": 128}}]},
            {"id": "style-stroked", "name": "Stroked", "kind": "appearance",
             "fills": [fill("sf", 9, 9, 9, 255)],
             "strokes": [{"id": "edge", "visible": true, "thickness": 2, "align": "inner", "cap": "butt", "join": "miter", "dash": [], "color": {"r": 24, "g": 27, "b": 42, "a": 255}}],
             "shadows": [{"id": "sh", "visible": true, "kind": "outer", "blur": 4, "spread": 0, "offset_x": 0, "offset_y": 2, "color": {"r": 0, "g": 0, "b": 0, "a": 128}}],
             "blur": {"kind": "layer", "radius": 3}},
        ],
    });
    lh_core::from_json(&doc.to_string()).expect("fixture document parses")
}

fn store() -> DocumentStore {
    DocumentStore::new(make_document()).expect("store accepts fixture")
}

fn apply(store: &mut DocumentStore, operations: Vec<Operation>) {
    store
        .apply_batch(&Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations,
        })
        .expect("batch applies");
}

fn set_override(store: &mut DocumentStore, key: &str, value: Value) -> Result<(), CommandError> {
    store.apply_batch(&Batch {
        expected_revision: store.revision(),
        idempotency_key: None,
        operations: vec![Operation::SetOverride {
            instance_id: Id::parse("inst").unwrap(),
            key: key.to_string(),
            value,
        }],
    })?;
    Ok(())
}

fn instance_node(store: &DocumentStore) -> &Node {
    store.current.manifest.pages[0]
        .nodes
        .iter()
        .find(|node| node.id.as_str() == "inst")
        .expect("instance")
}

fn resolved_node(store: &DocumentStore, layer: &str) -> Node {
    let resolved = resolve_instance(&store.current, instance_node(store), ArtworkTheme::Light);
    resolved
        .resolved_nodes
        .into_iter()
        .map(|entry| entry.node)
        .find(|node| node.id.as_str() == layer || node.id.as_str().ends_with(&format!("-{layer}")))
        .unwrap_or_else(|| panic!("resolved layer {layer}"))
}

/// JSON equality that treats `1` and `1.0` alike: the engine keeps opacities as `f32`.
fn same_value(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same_value(x, y))
        }
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(key, value)| b.get(key).is_some_and(|other| same_value(value, other)))
        }
        (a, b) => a == b,
    }
}

fn check_found(node: &Node, case: &Value, name: &str) {
    if case.get("surface") == Some(&Value::Null) {
        assert!(node.surface.is_none(), "{name}: expected no surface");
    } else if let Some(surface) = case.get("surface") {
        check_surface(node, surface);
    }
    if case.get("style").is_some() {
        assert_eq!(
            node.style.as_deref(),
            case["style"].as_str(),
            "{name}: style"
        );
    }
    if case.get("effect_style").is_some() {
        assert_eq!(
            node.effect_style.as_deref(),
            case["effect_style"].as_str(),
            "{name}: effect_style"
        );
    }
    if let Some(on_content) = case.get("on_content").and_then(Value::as_bool) {
        let marked = node.surface.as_ref().and_then(|surface| surface.on_content) == Some(true);
        assert_eq!(marked, on_content, "{name}: on_content");
    }
    if let Some(asset) = case.get("asset_ref") {
        assert_eq!(node.asset_ref.as_deref(), asset.as_str(), "{name}");
    }
}

fn check_surface(node: &Node, surface: &Value) {
    let Some(object) = surface.as_object() else {
        panic!("surface expectation is an object");
    };
    for (field, expected) in object {
        let actual = node.surface.as_ref().and_then(|surface| {
            serde_json::to_value(surface)
                .ok()
                .and_then(|value| value.get(field).cloned())
        });
        if expected.is_null() {
            assert!(
                actual.is_none() || actual == Some(Value::Null),
                "{field}: expected no {field}, got {actual:?}"
            );
        } else {
            assert!(
                actual
                    .as_ref()
                    .is_some_and(|value| same_value(value, expected)),
                "{field}: {actual:?} != {expected}"
            );
        }
    }
}

fn cases() -> Value {
    serde_json::from_str(CASES).expect("cases parse")
}

#[test]
fn value_cases() {
    for case in cases()["cases"].as_array().expect("cases") {
        let mut store = store();
        let name = case["name"].as_str().unwrap();
        if let Some(without) = case.get("withoutWhitelist").and_then(Value::as_str) {
            let mut doc = make_document();
            let card = doc
                .components
                .iter_mut()
                .find(|c| c.id.as_str() == "card")
                .unwrap();
            card.overrides_whitelist.retain(|key| key != without);
            let mut store = DocumentStore::new(doc).expect("store");
            let result = set_override(
                &mut store,
                case["key"].as_str().unwrap(),
                case["value"].clone(),
            );
            assert!(result.is_err(), "{name}: expected refusal");
            continue;
        }
        let steps: Vec<&Value> = case
            .get("steps")
            .and_then(Value::as_array)
            .map(|steps| steps.iter().collect())
            .unwrap_or_else(|| vec![case]);
        for step in &steps {
            let result = set_override(
                &mut store,
                step["key"].as_str().unwrap(),
                step["value"].clone(),
            );
            if case["ok"].as_bool().unwrap() {
                assert!(result.is_ok(), "{name}: {step:?} refused: {result:?}");
            } else {
                assert!(result.is_err(), "{name}: expected refusal");
            }
        }
        if !case["ok"].as_bool().unwrap() || case.get("layer").is_none() {
            continue;
        }
        let layer = case["layer"].as_str().unwrap();
        if let Some(expect) = case.get("expectOverrides").and_then(Value::as_object) {
            for (key, value) in expect {
                assert_eq!(
                    instance_node(&store).overrides.get(key),
                    Some(value),
                    "{name}: override {key}"
                );
            }
        }
        if case["nested"].as_bool().unwrap_or(false) {
            let doc = &store.current;
            let card = doc
                .components
                .iter()
                .find(|c| c.id.as_str() == "card")
                .unwrap();
            let inner_template = card
                .nodes
                .iter()
                .find(|n| n.kind == lh_core::NodeKind::Instance)
                .unwrap();
            let resolved = resolve_instance(doc, instance_node(&store), ArtworkTheme::Light);
            let values = nested_values(
                card,
                &inner_template.id,
                None,
                &instance_node(&store).overrides,
                &resolved.overridden_keys,
                &doc.tokens,
                &doc.components,
                None,
            );
            let mut synthetic = inner_template.clone();
            synthetic.id = Id::parse("synthetic-inner").unwrap();
            synthetic.overrides = values;
            let resolved = resolve_instance(doc, &synthetic, ArtworkTheme::Light);
            let found = resolved
                .resolved_nodes
                .into_iter()
                .map(|entry| entry.node)
                .find(|node| node.id.as_str() == layer)
                .unwrap_or_else(|| panic!("{name}: resolved layer {layer}"));
            check_found(&found, case, name);
            continue;
        }
        check_found(&resolved_node(&store, layer), case, name);
    }
}

#[test]
fn scenarios() {
    for scenario in cases()["scenarios"].as_array().expect("scenarios") {
        let name = scenario["name"].as_str().unwrap();
        let kind = scenario["kind"].as_str().unwrap();
        let key = scenario["key"].as_str().unwrap();
        let value = scenario["value"].clone();
        let mut store = store();
        match kind {
            "lock-new" => {
                apply(
                    &mut store,
                    vec![Operation::UpdateComponent {
                        id: Id::parse("card").unwrap(),
                        patch: lh_commands::ComponentPatch {
                            locked_overrides: Some(Some(
                                scenario["locked"]
                                    .as_array()
                                    .unwrap()
                                    .iter()
                                    .map(|item| item.as_str().unwrap().to_string())
                                    .collect(),
                            )),
                            ..Default::default()
                        },
                        confirm: false,
                        keep_content: false,
                    }],
                );
                let result = set_override(&mut store, key, value);
                assert!(
                    matches!(result, Err(CommandError::OverrideLocked(_))),
                    "{name}: {result:?}"
                );
                assert!(!instance_node(&store).overrides.contains_key(key), "{name}");
            }
            "lock-existing" => {
                assert!(
                    set_override(&mut store, key, value.clone()).is_ok(),
                    "{name}"
                );
                apply(
                    &mut store,
                    vec![Operation::UpdateComponent {
                        id: Id::parse("card").unwrap(),
                        patch: lh_commands::ComponentPatch {
                            locked_overrides: Some(Some(
                                scenario["locked"]
                                    .as_array()
                                    .unwrap()
                                    .iter()
                                    .map(|item| item.as_str().unwrap().to_string())
                                    .collect(),
                            )),
                            ..Default::default()
                        },
                        confirm: false,
                        keep_content: false,
                    }],
                );
                assert_eq!(
                    resolved_node(&store, "box")
                        .surface
                        .as_ref()
                        .unwrap()
                        .fills
                        .as_ref()
                        .unwrap()[0]
                        .id,
                    "kept",
                    "{name}: old value stays"
                );
                let refused = set_override(&mut store, key, json!([]));
                assert!(
                    matches!(refused, Err(CommandError::OverrideLocked(_))),
                    "{name}"
                );
                apply(
                    &mut store,
                    vec![Operation::ResetOverride {
                        instance_id: Id::parse("inst").unwrap(),
                        key: Some(key.to_string()),
                    }],
                );
                let fills = resolved_node(&store, "box")
                    .surface
                    .as_ref()
                    .unwrap()
                    .fills
                    .clone()
                    .unwrap();
                assert_eq!(
                    fills[0].id, "base",
                    "{name}: reset restores component fills"
                );
            }
            "lock-property" => {
                apply(
                    &mut store,
                    vec![Operation::UpdateComponent {
                        id: Id::parse("card").unwrap(),
                        patch: lh_commands::ComponentPatch {
                            locked_overrides: Some(Some(
                                scenario["locked"]
                                    .as_array()
                                    .unwrap()
                                    .iter()
                                    .map(|item| item.as_str().unwrap().to_string())
                                    .collect(),
                            )),
                            ..Default::default()
                        },
                        confirm: false,
                        keep_content: false,
                    }],
                );
                assert!(set_override(&mut store, key, value).is_ok(), "{name}");
                assert!(!resolved_node(&store, "box").visible, "{name}");
            }
            "reset" | "undo" => {
                assert!(set_override(&mut store, key, value).is_ok(), "{name}");
                if kind == "reset" {
                    apply(
                        &mut store,
                        vec![Operation::ResetOverride {
                            instance_id: Id::parse("inst").unwrap(),
                            key: Some(key.to_string()),
                        }],
                    );
                } else {
                    store.undo().expect("undo");
                }
                let fills = resolved_node(&store, "box")
                    .surface
                    .as_ref()
                    .unwrap()
                    .fills
                    .clone()
                    .unwrap();
                assert_eq!(fills[0].id, "base", "{name}");
            }
            "detach" => {
                assert!(
                    set_override(&mut store, key, value.clone()).is_ok(),
                    "{name}"
                );
                apply(
                    &mut store,
                    vec![Operation::DetachInstance {
                        instance_id: Id::parse("inst").unwrap(),
                        deep: false,
                    }],
                );
                let box_node = store.current.manifest.pages[0]
                    .nodes
                    .iter()
                    .find(|node| node.id.as_str().ends_with("__detached__box"))
                    .expect("{name}: detached box");
                let fills = box_node.surface.as_ref().unwrap().fills.clone().unwrap();
                assert!(
                    same_value(&serde_json::to_value(&fills).unwrap(), &value),
                    "{name}"
                );
            }
            "swap" => {
                // The native commands have no SwapInstance operation; a swap is judged by
                // validation against the target component, where the new keys behave as any key:
                // the old layer id does not fit, the target's layer id does.
                assert!(
                    set_override(&mut store, key, value.clone()).is_ok(),
                    "{name}"
                );
                let doc = &store.current;
                let card_alt = doc
                    .components
                    .iter()
                    .find(|c| c.id.as_str() == "card-alt")
                    .unwrap();
                assert!(
                    lh_core::validate_override_entry_with_components(
                        &doc.components,
                        card_alt,
                        "alt-box.surface.fills",
                        &value,
                        &doc.tokens,
                        &instance_node(&store).overrides,
                        None
                    )
                    .is_ok(),
                    "{name}: new key fits the target"
                );
                assert!(
                    lh_core::validate_override_entry_with_components(
                        &doc.components,
                        card_alt,
                        key,
                        &value,
                        &doc.tokens,
                        &instance_node(&store).overrides,
                        None
                    )
                    .is_err(),
                    "{name}: old key does not fit the target"
                );
            }
            "swap-nested" => {
                assert!(
                    set_override(&mut store, key, value.clone()).is_ok(),
                    "{name}"
                );
                assert!(
                    set_override(&mut store, "innerChoice", json!("comp-inner-alt")).is_ok(),
                    "{name}"
                );
                assert!(
                    set_override(
                        &mut store,
                        "inner/inner-alt-box.surface.fills",
                        value.clone()
                    )
                    .is_ok(),
                    "{name}"
                );
                let doc = &store.current;
                let card = doc
                    .components
                    .iter()
                    .find(|c| c.id.as_str() == "card")
                    .unwrap();
                let inner_template = card
                    .nodes
                    .iter()
                    .find(|n| n.kind == lh_core::NodeKind::Instance)
                    .unwrap();
                let resolved = resolve_instance(doc, instance_node(&store), ArtworkTheme::Light);
                let values = nested_values(
                    card,
                    &inner_template.id,
                    Some("comp-inner-alt"),
                    &instance_node(&store).overrides,
                    &resolved.overridden_keys,
                    &doc.tokens,
                    &doc.components,
                    None,
                );
                assert_eq!(
                    values.get("inner-alt-box.surface.fills"),
                    Some(&value),
                    "{name}"
                );
            }
            "lock-style" => {
                apply(
                    &mut store,
                    vec![Operation::UpdateComponent {
                        id: Id::parse("card").unwrap(),
                        patch: lh_commands::ComponentPatch {
                            locked_overrides: Some(Some(
                                scenario["locked"]
                                    .as_array()
                                    .unwrap()
                                    .iter()
                                    .map(|item| item.as_str().unwrap().to_string())
                                    .collect(),
                            )),
                            ..Default::default()
                        },
                        confirm: false,
                        keep_content: false,
                    }],
                );
                let result = set_override(&mut store, key, value);
                if scenario["expect"].as_str() == Some("refused") {
                    assert!(
                        matches!(result, Err(CommandError::OverrideLocked(_))),
                        "{name}: {result:?}"
                    );
                } else {
                    assert!(result.is_ok(), "{name}: {result:?}");
                }
            }
            "lock-nested" => {
                apply(
                    &mut store,
                    vec![Operation::UpdateComponent {
                        id: Id::parse("comp-inner").unwrap(),
                        patch: lh_commands::ComponentPatch {
                            locked_overrides: Some(Some(
                                scenario["locked"]
                                    .as_array()
                                    .unwrap()
                                    .iter()
                                    .map(|item| item.as_str().unwrap().to_string())
                                    .collect(),
                            )),
                            ..Default::default()
                        },
                        confirm: false,
                        keep_content: false,
                    }],
                );
                let result = set_override(&mut store, key, value);
                assert!(
                    matches!(result, Err(CommandError::OverrideLocked(_))),
                    "{name}: {result:?}"
                );
                assert!(!instance_node(&store).overrides.contains_key(key), "{name}");
            }
            "style-changed" => {
                assert!(
                    set_override(&mut store, key, value.clone()).is_ok(),
                    "{name}"
                );
                let mut patch = lh_commands::StylePatch::default();
                patch.strokes = Some(Some(vec![serde_json::from_value(json!({"id": "edge", "visible": true, "thickness": 2, "align": "inner", "cap": "butt", "join": "miter", "dash": [], "color": {"r": 1, "g": 2, "b": 3, "a": 255}})).unwrap()]));
                apply(
                    &mut store,
                    vec![Operation::UpdateStyle {
                        id: Id::parse("style-stroked").unwrap(),
                        patch,
                    }],
                );
                let styled = resolved_node(&store, "styled");
                assert!(
                    same_value(
                        &serde_json::to_value(
                            styled.surface.as_ref().unwrap().fills.as_ref().unwrap()
                        )
                        .unwrap(),
                        &value
                    ),
                    "{name}"
                );
                assert_eq!(
                    styled.surface.as_ref().unwrap().strokes.as_ref().unwrap()[0].color,
                    lh_core::surface::Rgba {
                        r: 1,
                        g: 2,
                        b: 3,
                        a: 255
                    },
                    "{name}"
                );
                assert_eq!(styled.style, None, "{name}");
            }
            "detach-styled" => {
                assert!(
                    set_override(&mut store, key, value.clone()).is_ok(),
                    "{name}"
                );
                apply(
                    &mut store,
                    vec![Operation::DetachInstance {
                        instance_id: Id::parse("inst").unwrap(),
                        deep: false,
                    }],
                );
                let styled = store.current.manifest.pages[0]
                    .nodes
                    .iter()
                    .find(|node| node.id.as_str().ends_with("__detached__styled"))
                    .expect("{name}: detached styled");
                assert_eq!(styled.style, None, "{name}");
                assert!(
                    same_value(
                        &serde_json::to_value(
                            styled.surface.as_ref().unwrap().fills.as_ref().unwrap()
                        )
                        .unwrap(),
                        &value
                    ),
                    "{name}"
                );
                assert_eq!(
                    styled.surface.as_ref().unwrap().strokes.as_ref().unwrap()[0].id,
                    "edge",
                    "{name}"
                );
            }
            other => panic!("unknown scenario kind {other}"),
        }
    }
}
