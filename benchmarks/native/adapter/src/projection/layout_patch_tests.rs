//! A patch that changes what an item asks of its auto layout must move the layers, as a full
//! build does (`layout.item.1`, strokes that take space of `layout.space.1`).

use super::{NodeChange, ProjectionProfile, ProjectionSession};
use serde_json::{Value, json};

fn node(id: &str, parent: Option<&str>, children: &[&str], layout: Value) -> Value {
    json!({
        "id": id, "kind": if parent.is_none() { "frame" } else { "rect" }, "name": id,
        "parent_id": parent, "children": children, "visible": true, "locked": false,
        "geometry": {"x": 0, "y": 0, "width": if parent.is_none() { 200 } else { 40 },
                     "height": if parent.is_none() { 60 } else { 20 }, "rotation": 0},
        "layout": layout, "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [10000, 10000],
        "paint": {"solid": {"r": 10, "g": 20, "b": 30, "a": 255}}, "asset_ref": null,
        "component_ref": null, "overrides": {}, "semantic_role": null
    })
}

fn stroke(thickness: f32) -> Value {
    json!({"strokes": [{"id": "stroke-1", "visible": true, "thickness": thickness, "align": "outer",
        "cap": "butt", "join": "miter", "dash": [], "color": {"r": 0, "g": 0, "b": 0, "a": 255}}]})
}

fn session(take: bool) -> ProjectionSession {
    let mut row = json!({"gap": 0, "align": "start",
        "padding": {"top": 0, "right": 0, "bottom": 0, "left": 0}});
    if take {
        row["strokes_take_space"] = json!(true);
    }
    let document = json!({
        "components": [], "tokens": [],
        "manifest": {
            "active_branch": null, "created_at": "2026-12-28T00:00:00.000Z",
            "document_id": "doc-patch", "format_version": 1,
            "pages": [{"id": "page-1", "name": "Page 1", "ordered_root_ids": ["row"], "nodes": [
                node("row", None, &["a", "b"], json!({"row": row})),
                node("a", Some("row"), &[], json!("none")),
                node("b", Some("row"), &[], json!("none")),
            ]}],
            "project_id": "proj-patch",
            "required_features": if take { json!(["layout.space.1"]) } else { json!([]) },
            "revision": 1, "title": "Patch", "updated_at": "2026-12-28T00:00:00.000Z"
        }
    });
    ProjectionSession::open_profile(
        &document.to_string(),
        200.0,
        60.0,
        ProjectionProfile::Shapes,
    )
    .unwrap()
}

fn left_of(session: &ProjectionSession, id: &str) -> f32 {
    let scene = session.scene().unwrap();
    scene.nodes.iter().find(|node| node.id == id).unwrap().x
}

fn patch(session: &mut ProjectionSession, id: &str, field: &str, value: Value) {
    let change = NodeChange {
        id: id.to_string(),
        fields: [(field.to_string(), value)].into_iter().collect(),
    };
    session
        .patch_layout(1, 2, 200.0, 60.0, ProjectionProfile::Shapes, &[change])
        .unwrap();
}

#[test]
fn a_patched_margin_moves_the_item_after_it() {
    let mut session = session(false);
    assert_eq!(left_of(&session, "b"), 40.0);
    patch(&mut session, "a", "margin", json!({"right": 8}));
    assert_eq!(left_of(&session, "b"), 48.0);
}

#[test]
fn a_patched_stroke_takes_its_room() {
    let mut session = session(true);
    assert_eq!(left_of(&session, "b"), 40.0);
    patch(&mut session, "a", "surface", stroke(5.0));
    assert_eq!(
        (left_of(&session, "a"), left_of(&session, "b")),
        (5.0, 50.0)
    );
    let change = NodeChange {
        id: "a".to_string(),
        fields: [("surface".to_string(), Value::Null)].into_iter().collect(),
    };
    session
        .patch_layout(2, 3, 200.0, 60.0, ProjectionProfile::Shapes, &[change])
        .unwrap();
    assert_eq!(left_of(&session, "b"), 40.0);
}

/// A key the projection does not know makes it redraw everything and report it.
#[test]
fn the_keys_of_the_layout_are_known() {
    for key in ["strokes_take_space", "baseline"] {
        let mut session = session(false);
        let patch_value = json!({"row": {"gap": 0, "align": "start", key: true,
            "padding": {"top": 0, "right": 0, "bottom": 0, "left": 0}}});
        patch(&mut session, "row", "layout", patch_value);
        assert!(!session.unknown_effect, "{key} is reported as unknown");
    }
}
