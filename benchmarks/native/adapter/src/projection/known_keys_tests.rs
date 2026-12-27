//! The adapter has its own lists of the keys a layer may hold, and a layer with a key it does not know is
//! not drawn. Every key a core writes for a layer has to stand in them, so a new field fails here by its
//! name.

use std::collections::BTreeSet;

use super::*;
use serde_json::json;

const TYPESCRIPT: &str = include_str!("../../../../../packages/core/src/index.ts");
const RUST: &str = include_str!("../../../core/src/lib.rs");

/// Keys of a layer that the rectangle subset does not take: it draws what is stored.
const NOT_IN_RECTANGLES: &[&str] = &["text", "token_bindings", "variant"];

fn block<'a>(source: &'a str, head: &str) -> &'a str {
    let (_, rest) = source
        .split_once(head)
        .unwrap_or_else(|| panic!("no `{head}` in the core"));
    rest.split_once("\n}").unwrap().0
}

/// The fields of `export interface Node`: the lines at the first level.
fn typescript_fields() -> Vec<&'static str> {
    block(TYPESCRIPT, "export interface Node {\n")
        .lines()
        .filter_map(|line| {
            let line = line.strip_prefix("  ")?;
            let (field, _) = line.split_once(':')?;
            let field = field.trim_end_matches('?');
            field
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c == b'_')
                .then_some(field)
        })
        .filter(|field| !field.is_empty())
        .collect()
}

/// The fields of `pub struct Node` that are written to a file.
fn rust_fields() -> Vec<&'static str> {
    let mut skipped = false;
    let mut fields = Vec::new();
    for line in block(RUST, "pub struct Node {\n").lines() {
        skipped |= line.trim() == "#[serde(skip)]";
        if let Some(field) = line.strip_prefix("    pub ") {
            if !skipped {
                fields.push(field.split_once(':').unwrap().0);
            }
            skipped = false;
        }
    }
    fields
}

#[test]
fn every_key_a_core_writes_for_a_layer_is_one_the_adapter_knows() {
    let mut missing = BTreeSet::new();
    for fields in [typescript_fields(), rust_fields()] {
        assert!(fields.len() > 3, "the fields were not read");
        for field in fields {
            if !NODE_KEYS_SHAPES.contains(&field) {
                missing.insert(format!("Node.{field} is not in NODE_KEYS_SHAPES"));
            }
        }
    }
    assert!(missing.is_empty(), "{missing:#?}");
}

#[test]
fn the_rectangle_subset_leaves_out_only_the_named_keys() {
    let left_out: BTreeSet<&str> = NODE_KEYS_SHAPES
        .iter()
        .copied()
        .filter(|key| !NODE_KEYS.contains(key))
        .collect();
    assert_eq!(left_out, NOT_IN_RECTANGLES.iter().copied().collect());
}

#[test]
fn a_frame_with_grids_is_drawn_without_them() {
    let mut frame = json!({
        "id": "box", "kind": "frame", "name": "box", "parent_id": null, "children": [],
        "visible": true, "locked": false,
        "geometry": {"x": 0, "y": 0, "width": 100, "height": 80, "rotation": 0},
        "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [10000, 10000],
        "paint": {"solid": {"r": 90, "g": 90, "b": 90, "a": 255}},
        "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
    });
    frame["layout_grids"] = json!([{"id": "columns", "kind": "columns", "count": 4, "margin": 8,
        "gutter": 8, "visible": true}]);
    frame["baseline_grid"] = json!({"offset": 4, "step": 8, "visible": true});
    let mut document = json!({
        "manifest": {
            "format_version": 1, "document_id": "doc", "project_id": "proj", "title": "t",
            "created_at": "0", "updated_at": "0", "active_branch": null, "revision": 1,
            "pages": [{"id": "page", "name": "Page 1", "ordered_root_ids": ["box"], "nodes": []}]
        },
        "tokens": [], "components": []
    });
    document["manifest"]["pages"][0]["nodes"] = json!([frame]);
    for profile in [ProjectionProfile::Rectangles, ProjectionProfile::Shapes] {
        let session =
            ProjectionSession::open_profile(&document.to_string(), 200.0, 100.0, profile).unwrap();
        assert_eq!(session.scene().unwrap().diagnostics, vec![]);
        let rgba = session.rgba().unwrap();
        let at = (40 * 200 + 50) * 4;
        assert_eq!(rgba[at..at + 4], [90, 90, 90, 255], "{profile:?}");
    }
}
