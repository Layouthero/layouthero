//! V5-F07 `shapes.1`: what a shape and a stroke head paint and catch, read from the real frame.
use crate::projection::{NodeChange, RenderRegion};
use crate::{ProjectionProfile, ProjectionSession};
use serde_json::{Value, json};

const WHITE: [u8; 4] = [255, 255, 255, 255];
const RED: [u8; 4] = [200, 0, 0, 255];

/// A page of 100 x 100 with one layer `s` of `kind` at (10,10), 80 x 80.
fn page(kind: &str, extra: &[(&str, Value)]) -> Value {
    let layer = |id: &str, kind: &str, parent: Value, side: f32, at: f32| {
        json!({
            "id": id, "kind": kind, "name": id, "parent_id": parent, "children": [],
            "visible": true, "locked": false,
            "geometry": {"x": at, "y": at, "width": side, "height": side, "rotation": 0.0},
            "min": [0.0, 0.0], "max": [10000.0, 10000.0], "layout": "none",
            "size_mode": ["fixed", "fixed"], "paint": "none", "asset_ref": null,
            "component_ref": null, "overrides": {}, "semantic_role": null
        })
    };
    let mut root = layer("root", "frame", Value::Null, 100.0, 0.0);
    root["paint"] = json!({"solid": {"r": 255, "g": 255, "b": 255, "a": 255}});
    root["children"] = json!(["s"]);
    let mut shape = layer("s", kind, json!("root"), 80.0, 10.0);
    for (key, value) in extra {
        shape[*key] = value.clone();
    }
    let mut doc: Value =
        serde_json::from_str(include_str!("../fixtures/m1-04-rects.json")).unwrap();
    doc["tokens"] = json!([]);
    doc["components"] = json!([]);
    doc["manifest"]["pages"][0]["nodes"] = json!([root, shape]);
    doc["manifest"]["pages"][0]["ordered_root_ids"] = json!(["root"]);
    doc
}

fn red() -> Value {
    json!({"solid": {"r": 200, "g": 0, "b": 0, "a": 255}})
}

/// A level line through the middle of the box with these heads, `thickness` wide.
fn line(thickness: f32, heads: &[(&str, &str)]) -> Value {
    let mut stroke = json!({
        "id": "k", "visible": true, "thickness": thickness, "align": "center", "cap": "butt",
        "join": "miter", "dash": [], "color": {"r": 200, "g": 0, "b": 0, "a": 255}
    });
    for (end, head) in heads {
        stroke[*end] = json!(head);
    }
    let point = |x: f32| json!({"x": x, "y": 40.0});
    json!({
        "curves": [{"id": "c", "p0": point(0.0), "c1": point(27.0), "c2": point(53.0), "p1": point(80.0)}],
        "path_open": true,
        "strokes": [stroke]
    })
}

fn open(doc: &Value) -> ProjectionSession {
    ProjectionSession::open_profile(&doc.to_string(), 100.0, 100.0, ProjectionProfile::Shapes)
        .unwrap()
}

#[track_caller]
fn expect(session: &ProjectionSession, pixels: &[((usize, usize), [u8; 4])]) {
    let rgba = session.rgba().unwrap();
    for &((x, y), want) in pixels {
        let at = (y * 100 + x) * 4;
        let got = &rgba[at..at + 4];
        assert!(
            got.iter().zip(want).all(|(a, b)| a.abs_diff(b) <= 2),
            "pixel ({x}, {y}) is {got:?}, not {want:?}"
        );
    }
}

/// Whether a click at the point catches the layer.
fn caught(session: &ProjectionSession, x: f32, y: f32) -> bool {
    let scene = session.scene().unwrap();
    let hit = scene.nodes.iter().find(|n| n.id == "s").unwrap();
    let hit = hit.hit.clone().unwrap();
    lh_render::surface_path::HitShape {
        regions: hit.regions,
        polys: hit.polys,
        discs: hit.discs,
    }
    .contains(x, y)
}

#[test]
fn a_polygon_paints_and_catches_its_outline_not_its_box() {
    let triangle = json!({"kind": "polygon", "sides": 3});
    let session = open(&page("rect", &[("paint", red()), ("shape", triangle)]));
    expect(
        &session,
        &[((50, 40), RED), ((15, 15), WHITE), ((85, 15), WHITE)],
    );
    assert!(caught(&session, 50.0, 40.0));
    assert!(!caught(&session, 15.0, 15.0));
}

#[test]
fn a_ring_has_a_hole() {
    let ring = json!({"kind": "arc", "start": 0, "sweep": 360, "inner": 0.5});
    let session = open(&page("ellipse", &[("paint", red()), ("shape", ring)]));
    expect(
        &session,
        &[((50, 50), WHITE), ((50, 18), RED), ((12, 12), WHITE)],
    );
    assert!(!caught(&session, 50.0, 50.0));
    assert!(caught(&session, 50.0, 18.0));
}

#[test]
fn a_shape_follows_its_values_through_a_patch() {
    let square = json!({"kind": "polygon", "sides": 4});
    let mut doc = page("rect", &[("paint", red()), ("shape", square)]);
    doc["manifest"]["revision"] = json!(1);
    let mut session = open(&doc);
    // A square on its point leaves the corners of the box empty.
    expect(&session, &[((50, 50), RED), ((20, 20), WHITE)]);
    let change = NodeChange {
        id: "s".to_string(),
        fields: json!({"shape": {"kind": "polygon", "sides": 60}})
            .as_object()
            .unwrap()
            .clone(),
    };
    let shapes = ProjectionProfile::Shapes;
    session
        .patch(1, 2, 100.0, 100.0, shapes, &[change])
        .unwrap();
    expect(&session, &[((24, 24), RED), ((13, 13), WHITE)]);
}

#[test]
fn a_head_is_drawn_and_caught_beyond_the_line() {
    let plain = open(&page("rect", &[("surface", line(4.0, &[]))]));
    expect(&plain, &[((77, 45), WHITE), ((89, 50), RED)]);
    let arrow = open(&page(
        "rect",
        &[("surface", line(4.0, &[("end_head", "arrow")]))],
    ));
    // The tip stays at the end of the path; the barbs stand 8 px beside it, 16 px back.
    expect(
        &arrow,
        &[
            ((77, 45), RED),
            ((77, 54), RED),
            ((89, 46), WHITE),
            ((30, 45), WHITE),
        ],
    );
    assert!(caught(&arrow, 77.0, 45.0));
    assert!(!caught(&plain, 77.0, 45.0));
}

#[test]
fn a_transparent_line_and_its_head_are_one_coat() {
    let mut surface = line(8.0, &[("end_head", "triangle")]);
    surface["strokes"][0]["color"] = json!({"r": 0, "g": 0, "b": 0, "a": 128});
    let session = open(&page("rect", &[("surface", surface)]));
    let rgba = session.rgba().unwrap();
    let grey = |x: usize, y: usize| rgba[(y * 100 + x) * 4];
    // The line ends 24 px before the tip, where the base of the head is.
    assert_eq!(grey(40, 50), grey(66, 50));
    assert_eq!(grey(40, 50), grey(80, 50));
}

#[test]
fn a_shadow_is_cast_by_the_heads_too() {
    let mut surface = line(4.0, &[("start_head", "circle")]);
    surface["shadows"] = json!([{"id": "d", "visible": true, "kind": "outer", "blur": 0.0,
        "spread": 0.0, "offset_x": 0.0, "offset_y": 20.0,
        "color": {"r": 0, "g": 0, "b": 200, "a": 255}}]);
    let session = open(&page("rect", &[("surface", surface)]));
    // The disc of 7 px radius sits with its far edge on the start of the path.
    expect(&session, &[((17, 45), RED), ((17, 65), [0, 0, 200, 255])]);
}

/// V5-F07 "Edit any path": the editor's operations leave curves that the engine reads as the same runs, open or
/// closed. The cases are shared with `packages/core/src/pathRuns.ts`.
#[test]
fn edited_paths_are_read_as_the_runs_the_editor_made() {
    let cases: Value = serde_json::from_str(include_str!(
        "../../../../packages/core/src/__fixtures__/path-runs-cases.json"
    ))
    .unwrap();
    let check = |row: &Value, curves: &str| {
        let surface: lh_core::surface::NodeSurface =
            serde_json::from_value(json!({ "curves": row[curves] })).unwrap();
        let closed: Vec<bool> = lh_render::surface_path::path_geometry(&surface)
            .subpaths
            .iter()
            .map(|run| run.closed)
            .collect();
        let expected: Vec<bool> = row["expect"]
            .as_array()
            .unwrap()
            .iter()
            .map(|run| run["closed"].as_bool().unwrap())
            .collect();
        assert_eq!(closed, expected, "{}", row["name"]);
    };
    for row in cases["runs"].as_array().unwrap() {
        check(row, "curves");
    }
    for row in cases["operations"].as_array().unwrap() {
        check(row, "result");
    }
}

/// A filled square written for a box of 40 x 40, on a layer of 80 x 80 (`paint.path-box.1`).
fn small_square(path_box: bool) -> Value {
    let at = |x: f32, y: f32| json!({"x": x, "y": y});
    let side = |id: &str, a: (f32, f32), b: (f32, f32)| json!({"id": id, "p0": at(a.0, a.1), "c1": at(a.0, a.1), "c2": at(b.0, b.1), "p1": at(b.0, b.1)});
    let mut surface = json!({"curves": [
        side("a", (0.0, 0.0), (40.0, 0.0)), side("b", (40.0, 0.0), (40.0, 40.0)),
        side("c", (40.0, 40.0), (0.0, 40.0)), side("d", (0.0, 40.0), (0.0, 0.0)),
    ]});
    if path_box {
        surface["path_box"] = json!({"width": 40, "height": 40});
    }
    surface
}

#[test]
fn a_path_is_drawn_and_caught_times_its_box() {
    let drawn = |path_box| {
        open(&page(
            "rect",
            &[("paint", red()), ("surface", small_square(path_box))],
        ))
    };
    // Without the box the points are px of the layer: a quarter of it.
    let plain = drawn(false);
    expect(&plain, &[((30, 30), RED), ((70, 70), WHITE)]);
    assert!(!caught(&plain, 70.0, 70.0));

    let stretched = drawn(true);
    expect(
        &stretched,
        &[((30, 30), RED), ((70, 70), RED), ((95, 95), WHITE)],
    );
    assert!(caught(&stretched, 70.0, 70.0));
    let scene = stretched.scene().unwrap();
    assert!(
        scene
            .diagnostics
            .iter()
            .all(|d| d.code != "UNSUPPORTED_FIELD"),
        "{:?}",
        scene.diagnostics
    );
}

#[test]
fn a_stretched_path_keeps_its_shape_in_a_picture_at_twice_the_size() {
    let doc = page("rect", &[("paint", red()), ("surface", small_square(true))]);
    let region = RenderRegion::scaled(0.0, 0.0, 200.0, 200.0, 2.0).unwrap();
    let session = ProjectionSession::open_region(
        &doc.to_string(),
        100.0,
        100.0,
        ProjectionProfile::Shapes,
        Some(region),
    )
    .unwrap();
    let rgba = session.rgba().unwrap();
    let pixel = |x: usize, y: usize| rgba[(y * 200 + x) * 4..][..4].to_vec();
    assert_eq!(pixel(170, 170), RED);
    assert_eq!(pixel(190, 190), WHITE);
}

#[test]
fn a_stretched_path_follows_a_resize_through_a_patch() {
    let mut doc = page("rect", &[("paint", red()), ("surface", small_square(true))]);
    doc["manifest"]["revision"] = json!(1);
    let mut session = open(&doc);
    let change = NodeChange {
        id: "s".to_string(),
        fields: json!({"geometry": {"x": 10, "y": 10, "width": 60, "height": 20, "rotation": 0}})
            .as_object()
            .unwrap()
            .clone(),
    };
    session
        .patch(1, 2, 100.0, 100.0, ProjectionProfile::Shapes, &[change])
        .unwrap();
    expect(
        &session,
        &[((65, 25), RED), ((75, 25), WHITE), ((30, 35), WHITE)],
    );
    assert!(caught(&session, 65.0, 25.0));
    assert!(!caught(&session, 30.0, 45.0));
}
