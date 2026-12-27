//! V5-F05: both cores give the same layers for the same variables. The document and the recorded
//! layers are those of `packages/core/src/variablesParity.test.ts`.

use std::collections::BTreeSet;

use lh_core::{
    ArtworkTheme, Document, Node, NodeKind, Paint, ResolvedValues, TokenBindingProperty,
    bound_node, from_json, resolve_instance, resolve_node_paint, validate_strict,
};
use serde_json::{Map, Value, json};

const FILE: &str = include_str!("../../../../packages/core/src/__fixtures__/variables-parity.json");

const TEXT_KEYS: [&str; 9] = [
    "characters",
    "font_size",
    "font_id",
    "line_height",
    "letter_spacing",
    "paragraph_spacing",
    "paragraph_indent",
    "list_items",
    "runs",
];

/// What a variable can set on a layer, as it is seen.
fn seen(node: &Node) -> Value {
    let mut out = json!({
        "id": node.id.as_str(), "visible": node.visible,
        "width": node.geometry.width, "height": node.geometry.height,
        "min": node.min, "max": node.max,
    });
    if let Some(opacity) = &node.opacity {
        out["opacity"] = opacity.clone();
    }
    if node.geometry.rotation != 0.0 {
        out["rotation"] = json!(node.geometry.rotation);
    }
    if let Some(surface) = &node.surface {
        let surface = serde_json::to_value(surface).unwrap();
        for key in ["fills", "strokes", "shadows"] {
            if let Some(items) = surface.get(key).filter(|items| !items.is_null()) {
                out[key] = items.clone();
            }
        }
    }
    if let Some(body) = &node.text {
        let body = serde_json::to_value(body).unwrap();
        let text: Map<String, Value> = TEXT_KEYS
            .iter()
            .filter_map(|key| {
                let value = body.get(key).filter(|value| !value.is_null())?;
                Some(((*key).to_string(), value.clone()))
            })
            .collect();
        out["text"] = text.into();
    }
    out
}

fn view(document: &Document, theme: ArtworkTheme) -> Value {
    let mut cache = ResolvedValues::new();
    let layers = &document.manifest.pages[0].nodes;
    let instances: Map<String, Value> = layers
        .iter()
        .filter(|node| node.kind == NodeKind::Instance)
        .map(|node| {
            let parts = resolve_instance(document, node, theme).resolved_nodes;
            let parts: Vec<Value> = parts.iter().map(|part| seen(&part.node)).collect();
            (node.id.as_str().to_string(), parts.into())
        })
        .collect();
    let layers: Vec<Value> = layers
        .iter()
        .map(|node| seen(&bound_node(document, node, theme, &mut cache)))
        .collect();
    // The paint of a layer that takes its fill from a variable, factor and all.
    let paints: Map<String, Value> = document.manifest.pages[0]
        .nodes
        .iter()
        .filter(|node| {
            node.token_bindings
                .as_ref()
                .is_some_and(|bindings| bindings.get(TokenBindingProperty::Fill).is_some())
        })
        .map(|node| {
            // As the web core writes a solid paint.
            let paint = match resolve_node_paint(document, node, theme) {
                Paint::Solid { r, g, b, a } => {
                    json!({"kind": "solid", "r": r, "g": g, "b": b, "a": a})
                }
                other => serde_json::to_value(other).unwrap(),
            };
            (node.id.as_str().to_string(), paint)
        })
        .collect();
    json!({"paints": paints, "layers": layers, "instances": instances})
}

/// Numbers are compared as numbers: `100` and `100.0` are the same one.
#[track_caller]
fn same(got: &Value, want: &Value, path: &str) {
    match (got, want) {
        (Value::Number(a), Value::Number(b)) => {
            let (a, b) = (a.as_f64().unwrap(), b.as_f64().unwrap());
            assert!((a - b).abs() < 1e-4, "{path}: {a} is not {b}");
        }
        (Value::Array(a), Value::Array(b)) => {
            assert_eq!(a.len(), b.len(), "{path}");
            for (index, (a, b)) in a.iter().zip(b).enumerate() {
                same(a, b, &format!("{path}[{index}]"));
            }
        }
        (Value::Object(a), Value::Object(b)) => {
            let keys = |map: &Map<String, Value>| map.keys().cloned().collect::<BTreeSet<_>>();
            assert_eq!(keys(a), keys(b), "{path}");
            for (key, a) in a {
                same(a, &b[key], &format!("{path}.{key}"));
            }
        }
        _ => assert_eq!(got, want, "{path}"),
    }
}

#[test]
fn gives_the_layers_recorded_by_the_other_core() {
    let file: Value = serde_json::from_str(FILE).unwrap();
    let document = from_json(&file["document"].to_string()).unwrap();
    validate_strict(&document).unwrap();
    for (theme, name) in [(ArtworkTheme::Light, "light"), (ArtworkTheme::Dark, "dark")] {
        same(&view(&document, theme), &file["expected"][name], name);
    }
}
