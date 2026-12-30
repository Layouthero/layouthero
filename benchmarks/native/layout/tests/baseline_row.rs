//! A row that lines baselines up (`layout.item.1`): an item with an alignment of its own stands by
//! that, and the room a stroke takes counts for where an item of the baseline group stands.

use lh_core::Id;
use lh_layout::{LayoutEngine, run_layout};
use serde_json::{Value, json};

fn node(id: &str, parent: Option<&str>, height: f64, extra: Value) -> Value {
    let mut node = json!({"id": id, "kind": if parent.is_some() { "rect" } else { "frame" }, "name": id,
        "parent_id": parent, "children": [], "visible": true, "locked": false,
        "geometry": {"x": 0, "y": 0, "width": 40, "height": height, "rotation": 0},
        "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [10000, 10000],
        "paint": "none", "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null});
    for (key, value) in extra.as_object().unwrap() {
        node[key] = value.clone();
    }
    node
}

/// An outer stroke: all of it lies outside the box.
fn outer(thickness: f64) -> Value {
    json!({"surface": {"strokes": [{"id": "s", "visible": true, "thickness": thickness,
        "align": "outer", "cap": "butt", "join": "miter", "dash": [],
        "color": {"r": 0, "g": 0, "b": 0, "a": 1}}]}})
}

/// The tops of the items and the size of the row, which is 300 px wide and as high as given.
fn solve(body: Value, height: Option<f64>, kids: Vec<Value>) -> (Vec<f32>, f32) {
    let ids: Vec<String> = kids
        .iter()
        .map(|kid| kid["id"].as_str().unwrap().to_string())
        .collect();
    let mut layout = json!({"gap": 8, "align": "start", "baseline": true,
        "padding": {"top": 0, "right": 0, "bottom": 0, "left": 0}});
    for (key, value) in body.as_object().unwrap() {
        layout[key] = value.clone();
    }
    let kind = layout.as_object_mut().unwrap().remove("kind").unwrap();
    if kind != "wrap" {
        layout.as_object_mut().unwrap().remove("row_gap");
    }
    let root = node(
        "root",
        None,
        height.unwrap_or(10.0),
        json!({"children": ids, "layout": {kind.as_str().unwrap(): layout},
            "geometry": {"x": 0, "y": 0, "width": 300, "height": height.unwrap_or(10.0), "rotation": 0},
            "size_mode": ["fixed", if height.is_some() { "fixed" } else { "hug" }]}),
    );
    let mut engine = LayoutEngine::new(300.0, 600.0);
    for value in std::iter::once(root).chain(kids) {
        let node: lh_core::Node = serde_json::from_value(value).expect("a node");
        let parent = node.parent_id.clone();
        engine.add_node(&node, parent);
    }
    let result = run_layout(&mut engine, &[Id::parse("root").unwrap()], None);
    let at = |id: &str| result.nodes[&Id::parse(id).unwrap()].box_;
    (ids.iter().map(|id| at(id).y).collect(), at("root").height)
}

#[test]
fn an_own_alignment_is_followed_instead_of_the_baseline() {
    for (own, top) in [("start", 0.0), ("center", 38.0), ("end", 76.0)] {
        let (tops, _) = solve(
            json!({"kind": "row"}),
            Some(90.0),
            vec![
                node("a", Some("root"), 30.0, json!({})),
                node("b", Some("root"), 14.0, json!({"align_self": own})),
                node("c", Some("root"), 20.0, json!({})),
            ],
        );
        assert_eq!(tops, [0.0, top, 10.0], "{own}");
    }
}

#[test]
fn an_item_of_its_own_alignment_does_not_move_the_baseline_but_counts_for_the_height() {
    let kids = || {
        vec![
            node("a", Some("root"), 30.0, json!({})),
            node("b", Some("root"), 60.0, json!({"align_self": "end"})),
            node("c", Some("root"), 12.0, json!({})),
        ]
    };
    let (tops, height) = solve(json!({"kind": "row"}), None, kids());
    assert_eq!((tops, height), (vec![0.0, 0.0, 18.0], 60.0));
}

#[test]
fn a_wrapped_line_follows_the_own_alignment_too() {
    let (tops, height) = solve(
        json!({"kind": "wrap", "row_gap": 6}),
        None,
        vec![
            node("a", Some("root"), 20.0, json!({})),
            node("b", Some("root"), 50.0, json!({"align_self": "end"})),
            node("c", Some("root"), 14.0, json!({"align_self": "center"})),
            node(
                "d",
                Some("root"),
                20.0,
                json!({"geometry": {"x": 0, "y": 0, "width": 300, "height": 20, "rotation": 0}}),
            ),
        ],
    );
    assert_eq!((tops, height), (vec![0.0, 0.0, 18.0, 56.0], 76.0));
}

#[test]
fn the_room_of_a_stroke_counts_in_a_baseline_row() {
    let (tops, height) = solve(
        json!({"kind": "row", "strokes_take_space": true}),
        None,
        vec![
            node("a", Some("root"), 30.0, json!({})),
            node("b", Some("root"), 20.0, outer(8.0)),
        ],
    );
    // b keeps 8 px around it: it stands on the baseline at 30, the line holds 8 px below it.
    assert_eq!((tops, height), (vec![0.0, 10.0], 38.0));
}

/// An engine of a fixed row of 500 x 220 that lines baselines up: a box of 90, and a fixed frame of
/// 120 x 100 with the given layout and layers.
fn nested(layout: Value, kids: Vec<Value>) -> LayoutEngine {
    let ids: Vec<String> = kids
        .iter()
        .map(|kid| kid["id"].as_str().unwrap().to_string())
        .collect();
    let root = node(
        "root",
        None,
        220.0,
        json!({"children": ["z", "f"],
            "layout": {"row": {"gap": 8, "align": "start", "baseline": true,
                "padding": {"top": 0, "right": 0, "bottom": 0, "left": 0}}},
            "geometry": {"x": 0, "y": 0, "width": 500, "height": 220, "rotation": 0}}),
    );
    let frame = node(
        "f",
        Some("root"),
        100.0,
        json!({"kind": "frame", "children": ids, "layout": layout,
            "geometry": {"x": 0, "y": 0, "width": 120, "height": 100, "rotation": 0}}),
    );
    let mut engine = LayoutEngine::new(500.0, 600.0);
    for value in [root, node("z", Some("root"), 90.0, json!({})), frame]
        .into_iter()
        .chain(kids)
    {
        let node: lh_core::Node = serde_json::from_value(value).expect("a node");
        let parent = node.parent_id.clone();
        engine.add_node(&node, parent);
    }
    engine
}

fn flex(kind: &str, extra: Value) -> Value {
    let mut layout = json!({"gap": 4, "align": "start",
        "padding": {"top": 0, "right": 0, "bottom": 0, "left": 0}});
    for (key, value) in extra.as_object().unwrap() {
        layout[key] = value.clone();
    }
    json!({ kind: layout })
}

fn tops(engine: &mut LayoutEngine, dirty: Option<&[&str]>) -> (f32, f32) {
    let dirty = dirty.map(|ids| ids.iter().map(|id| Id::parse(id).unwrap()).collect());
    let result = run_layout(engine, &[Id::parse("root").unwrap()], dirty.as_ref());
    let at = |id: &str| result.nodes[&Id::parse(id).unwrap()].box_.y;
    (at("z"), at("f"))
}

/// A frame has the baseline of the layer that stands first in it, at the place where that one stands.
#[test]
fn a_frame_takes_its_baseline_from_where_its_first_layer_stands() {
    let a = || node("a", Some("f"), 20.0, json!({}));
    let b = || node("b", Some("f"), 50.0, json!({}));
    // The frame stands with its baseline on that of the box of 90, or the box with its own on the frame's.
    for (name, layout, baseline) in [
        ("row", flex("row", json!({})), 20.0),
        (
            "row, at the end",
            flex("row", json!({"align": "end"})),
            100.0,
        ),
        (
            "row, in the middle",
            flex("row", json!({"align": "center"})),
            60.0,
        ),
        ("reversed row", flex("row", json!({"reverse": true})), 50.0),
        (
            "column, at the end",
            flex("column", json!({"distribute": "end"})),
            46.0,
        ),
        (
            "reversed column",
            flex("column", json!({"reverse": true})),
            76.0,
        ),
        (
            "row with a layer of its own baseline",
            flex("row", json!({"baseline": true})),
            50.0,
        ),
        ("no layout", json!("none"), 100.0),
    ] {
        let mut engine = nested(layout, vec![a(), b()]);
        let (z, f) = tops(&mut engine, None);
        let line = f32::max(90.0, baseline);
        assert_eq!((z, f), (line - 90.0, line - baseline), "{name}");
    }
}

/// What is inside a frame of a fixed size moves the frame in a row that lines baselines up.
#[test]
fn a_change_inside_a_fixed_frame_moves_it_in_the_row_as_a_full_pass_does() {
    let kids = |height: f64| vec![node("a", Some("f"), height, json!({}))];
    let mut engine = nested(flex("row", json!({})), kids(20.0));
    assert_eq!(tops(&mut engine, None), (0.0, 70.0));
    let edited: lh_core::Node =
        serde_json::from_value(node("a", Some("f"), 60.0, json!({}))).expect("a node");
    engine.nodes.get_mut(&edited.id).unwrap().geometry.height = 60.0;
    let full = tops(&mut nested(flex("row", json!({})), kids(60.0)), None);
    assert_eq!(full, (0.0, 30.0));
    assert_eq!(tops(&mut engine, Some(&["a"])), full);
}
