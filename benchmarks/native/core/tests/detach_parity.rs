//! V5-F05: a detached instance is as large as it was seen, in both cores. The document and the sizes are those of
//! `packages/core/src/detachParity.test.ts`.

use std::collections::HashSet;

use lh_core::{
    ArtworkTheme, Document, Node, Paint, ResolvedValues, bound_node, build_detached_subtree,
    from_json, resolve_instance, resolve_node_corners, resolve_node_paint, resolve_node_typography,
    styles::styled_node,
};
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

#[test]
fn a_detached_instance_stays_where_it_stood() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    let document = from_json(&file["placed"]["document"].to_string()).expect("document");
    for (id, expected) in file["placed"]["expected"].as_object().expect("cases") {
        let instance = document.manifest.pages[0]
            .nodes
            .iter()
            .find(|node| node.id.as_str() == id)
            .expect("instance");
        let root = build_detached_subtree(&document, instance, &HashSet::new())
            .expect("detaches")
            .root;
        let written = serde_json::to_value(&root).expect("json");
        let got: serde_json::Map<String, Value> =
            ["placement", "grid_span", "grid_cell", "width_overrides"]
                .iter()
                .filter_map(|key| Some(((*key).to_string(), written.get(*key)?.clone())))
                .collect();
        assert_eq!(
            Value::from(got).to_string().replace(".0", ""),
            expected.to_string(),
            "{id}"
        );
    }
}

/// What a person sees of a layer: its color, its corners and the size of its text.
fn seen(document: &Document, node: &Node) -> Value {
    let theme = ArtworkTheme::Light;
    let paint = match resolve_node_paint(document, &styled_node(document, node), theme) {
        Paint::Solid { r, g, b, a } => json!({"kind": "solid", "r": r, "g": g, "b": b, "a": a}),
        Paint::None => json!({"kind": "none"}),
    };
    let drawn = styled_node(document, node);
    let corners = resolve_node_corners(document, &drawn, theme)
        .or_else(|| drawn.surface.as_ref().and_then(|s| s.corners.clone()));
    let font_size = node.text.as_ref().map(|text| {
        resolve_node_typography(document, node, theme).map_or(text.font_size, |typo| typo.font_size)
    });
    json!({"paint": paint, "corners": corners, "font_size": font_size})
}

#[test]
fn a_detached_instance_keeps_a_look_of_its_own() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    let document = from_json(&file["looks"]["document"].to_string()).expect("document");
    for (id, expected) in file["looks"]["expected"].as_object().expect("cases") {
        let instance = document.manifest.pages[0]
            .nodes
            .iter()
            .find(|node| node.id.as_str() == id)
            .expect("instance");
        let detached =
            build_detached_subtree(&document, instance, &HashSet::new()).expect("detaches");
        let before = resolve_instance(&document, instance, ArtworkTheme::Light).resolved_nodes;
        for (template, look) in expected.as_object().expect("layers") {
            let shown = before
                .iter()
                .find(|item| item.template_node_id.as_str() == template)
                .expect("layer");
            let after = if template.ends_with("-root") {
                &detached.root
            } else {
                let made = format!("{id}__detached__{template}");
                detached
                    .children
                    .iter()
                    .find(|node| node.id.as_str() == made)
                    .expect("detached layer")
            };
            for (which, got) in [
                ("instance", seen(&document, &shown.node)),
                ("detached", seen(&document, after)),
            ] {
                assert_eq!(
                    got.to_string().replace(".0", ""),
                    look.to_string(),
                    "{id} {template} {which}"
                );
            }
        }
    }
}
