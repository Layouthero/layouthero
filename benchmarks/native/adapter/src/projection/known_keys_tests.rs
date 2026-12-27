//! The adapter has its own lists of the keys of a file, and a layer with a key it does not know is
//! not drawn; one of a component gives a warning. Every key a core writes for a layer, a component, a
//! token, a page, the manifest and the root has to stand in them, so a new field fails here by its name.

use super::*;
use serde_json::{Value, json};

const TYPESCRIPT: &str = include_str!("../../../../../packages/core/src/index.ts");
const RUST: &str = include_str!("../../../core/src/lib.rs");

/// Keys of a layer that the rectangle subset does not take: it draws what is stored.
const NOT_IN_RECTANGLES: &[&str] = &[
    "effect_style",
    "modes",
    "style",
    "text",
    "token_bindings",
    "variant",
    "variant_tokens",
];

fn block<'a>(source: &'a str, head: &str) -> &'a str {
    let (_, rest) = source
        .split_once(head)
        .unwrap_or_else(|| panic!("no `{head}` in the core"));
    rest.split_once("\n}").unwrap().0
}

/// The fields of `export interface <name>`: the lines at the first level.
fn typescript_fields(name: &str) -> Vec<&'static str> {
    block(TYPESCRIPT, &format!("export interface {name} {{\n"))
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

/// The fields of `pub struct <name>` that are written to a file.
fn rust_fields(name: &str) -> Vec<&'static str> {
    let mut skipped = false;
    let mut fields = Vec::new();
    for line in block(RUST, &format!("pub struct {name} {{\n")).lines() {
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
fn every_key_a_core_writes_is_one_the_adapter_knows() {
    let lists = [
        ("Document", "DOCUMENT_KEYS", DOCUMENT_KEYS),
        ("Manifest", "MANIFEST_KEYS", MANIFEST_KEYS),
        ("Page", "PAGE_KEYS", PAGE_KEYS),
        ("Token", "TOKEN_KEYS", TOKEN_KEYS),
        ("Node", "NODE_KEYS_SHAPES", NODE_KEYS_SHAPES),
        ("Component", "COMPONENT_KEYS_SHAPES", COMPONENT_KEYS_SHAPES),
    ];
    let mut missing = BTreeSet::new();
    for (name, list_name, list) in lists {
        for fields in [typescript_fields(name), rust_fields(name)] {
            assert!(fields.len() > 3, "{name}: the fields were not read");
            for field in fields {
                if !list.contains(&field) {
                    missing.insert(format!("{name}.{field} is not in {list_name}"));
                }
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

const RED: [u8; 4] = [200, 0, 0, 255];
const GREEN: [u8; 4] = [0, 200, 0, 255];
const GREY: [u8; 4] = [90, 90, 90, 255];
const BLUE: [u8; 4] = [0, 0, 200, 255];
const TEAL: [u8; 4] = [0, 200, 200, 255];

fn color([r, g, b, a]: [u8; 4]) -> Value {
    json!({"r": r, "g": g, "b": b, "a": a})
}

/// A grey frame of 100 x 80 px at the top left corner.
fn frame() -> Value {
    json!({
        "id": "box", "kind": "frame", "name": "box", "parent_id": null, "children": [],
        "visible": true, "locked": false,
        "geometry": {"x": 0, "y": 0, "width": 100, "height": 80, "rotation": 0},
        "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [10000, 10000],
        "paint": {"solid": color(GREY)},
        "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
    })
}

fn file(node: Value) -> Value {
    json!({
        "manifest": {
            "format_version": 1, "document_id": "doc", "project_id": "proj", "title": "t",
            "created_at": "0", "updated_at": "0", "artwork_theme": "light",
            "pages": [{"id": "page", "name": "Page 1", "nodes": [node], "ordered_root_ids": ["box"]}],
            "active_branch": null, "revision": 1
        },
        "tokens": [], "components": []
    })
}

/// A color that is blue, and teal in the second mode of its collection.
fn with_modes(mut document: Value) -> Value {
    document["token_collections"] = json!([{"id": "brand", "name": "Brand",
        "modes": [{"id": "wide", "name": "Wide"}, {"id": "compact", "name": "Compact"}]}]);
    document["tokens"] = json!([{"id": "ink", "name": "ink", "kind": "color", "collection": "brand",
        "value": color(BLUE), "alias": null, "mode_values": {"compact": {"value": color(TEAL)}}}]);
    document
}

fn open(document: &Value) -> ProjectionSession {
    ProjectionSession::open_profile(
        &document.to_string(),
        200.0,
        100.0,
        ProjectionProfile::Shapes,
    )
    .unwrap()
}

#[track_caller]
fn drawn(session: &ProjectionSession, at: (usize, usize), expected: [u8; 4]) {
    assert_eq!(session.scene().unwrap().diagnostics, vec![]);
    let rgba = session.rgba().unwrap();
    let start = (at.1 * 200 + at.0) * 4;
    assert_eq!(rgba[start..start + 4], expected);
}

#[test]
fn a_layer_with_a_saved_appearance_is_drawn_with_it() {
    let mut node = frame();
    node["style"] = json!("card");
    let mut document = file(node);
    document["styles"] = json!([{"id": "card", "name": "Card", "kind": "appearance",
        "fills": [{"id": "fill", "visible": true, "opacity": 1, "blend": "normal",
            "paint": {"kind": "solid", "color": color(RED)}}]}]);
    let mut session = open(&document);
    drawn(&session, (50, 40), RED);

    // Still so after an edit that the session takes as a patch.
    let moved: NodeChange = serde_json::from_value(json!({"id": "box",
        "fields": {"geometry": {"x": 10, "y": 0, "width": 100, "height": 80, "rotation": 0}}}))
    .unwrap();
    session
        .patch(1, 2, 200.0, 100.0, ProjectionProfile::Shapes, &[moved])
        .unwrap();
    drawn(&session, (105, 40), RED);
}

#[test]
fn a_layer_with_a_saved_effect_is_drawn_with_it() {
    let mut node = frame();
    node["effect_style"] = json!("raised");
    let mut document = file(node);
    document["styles"] = json!([{"id": "raised", "name": "Raised", "kind": "effects",
        "shadows": [{"id": "shadow", "visible": true, "kind": "outer", "blur": 0, "spread": 0,
            "offset_x": 20, "offset_y": 0, "color": color(GREEN)}]}]);
    let session = open(&document);
    drawn(&session, (50, 40), GREY);
    drawn(&session, (110, 40), GREEN);
}

#[test]
fn a_layer_and_a_page_with_a_mode_are_drawn_in_it() {
    let mut node = frame();
    node["token_bindings"] = json!({"fill": "ink"});
    drawn(&open(&with_modes(file(node.clone()))), (50, 40), BLUE);

    let mut own = node.clone();
    own["modes"] = json!({"brand": "compact"});
    drawn(&open(&with_modes(file(own))), (50, 40), TEAL);

    let mut document = with_modes(file(node));
    document["manifest"]["pages"][0]["modes"] = json!({"brand": "compact"});
    drawn(&open(&document), (50, 40), TEAL);
}

#[test]
fn an_instance_with_a_variable_on_its_variant_is_drawn_as_that_variant() {
    let table: Value = serde_json::from_str(include_str!(
        "../../../../../packages/core/src/__fixtures__/variant-tokens-parity.json"
    ))
    .unwrap();
    // The frame "framed" is in the second mode; the variables there choose red 13 for "inside".
    let mut document = table["documents"][0].clone();
    let page = &mut document["manifest"]["pages"][0];
    page["nodes"]
        .as_array_mut()
        .unwrap()
        .retain(|node| node["id"] != "outside");
    page["ordered_root_ids"] = json!(["framed"]);
    drawn(&open(&document), (50, 40), [13, 0, 0, 255]);
}

#[test]
fn what_the_editor_keeps_beside_the_picture_does_not_stop_it() {
    let mut node = frame();
    node["layout_grids"] = json!([{"id": "columns", "kind": "columns", "count": 4, "margin": 8,
        "gutter": 8, "visible": true}]);
    node["baseline_grid"] = json!({"offset": 4, "step": 8, "visible": true});
    let mut document = file(node);
    let page = &mut document["manifest"]["pages"][0];
    page["sections"] = json!([{"id": "section", "name": "Part", "frame_ids": ["box"]}]);
    page["export_areas"] = json!([{"id": "area", "name": "Head", "rect": {"x": 0, "y": 0, "width": 50, "height": 20}}]);
    drawn(&open(&document), (50, 40), GREY);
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
