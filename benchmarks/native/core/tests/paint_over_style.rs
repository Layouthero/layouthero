//! A copy's own color is seen although the layer of the component draws fills, its own or those of a saved style.
//! The document is the one of `packages/core/src/paintOverStyle.test.ts`.

use lh_core::{ArtworkTheme, Paint, from_json, resolve_instance};
use serde_json::Value;

const FILE: &str = include_str!("../../../../packages/core/src/__fixtures__/paint-over-style.json");

#[test]
fn a_color_of_a_copy_leaves_no_fill_in_front_of_it() {
    let file: Value = serde_json::from_str(FILE).expect("fixture");
    let document = from_json(&file["document"].to_string()).expect("document");
    let instance = &document.manifest.pages[0].nodes[0];
    let resolved = resolve_instance(&document, instance, ArtworkTheme::Light);
    for name in ["box", "flat"] {
        let layer = resolved
            .resolved_nodes
            .iter()
            .find(|item| item.template_node_id.as_str() == name)
            .expect("layer");
        assert_eq!(
            layer.effective_paint,
            Paint::Solid {
                r: 0,
                g: 0,
                b: 250,
                a: 255
            }
        );
        assert!(
            layer
                .node
                .surface
                .as_ref()
                .is_none_or(|surface| surface.fills.as_ref().is_none_or(Vec::is_empty))
        );
        assert!(layer.node.style.is_none());
    }
}
