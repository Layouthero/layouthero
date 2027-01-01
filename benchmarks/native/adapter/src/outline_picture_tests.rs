//! The picture before and after an outline or a flatten, at 1x and 2x.
//! A stroke drawn in one colour and the filled outline in the same colour
//! must cover the same pixels, edge antialiasing aside. The numbers are
//! printed so the limits sit just above what is really measured.

use crate::outline_commands::{flatten_plan, outline_stroke_plan};
use crate::projection::RenderRegion;
use crate::{ProjectionProfile, ProjectionSession};
use serde_json::{Map, Value, json};

fn red() -> Value {
    json!({"solid": {"r": 200, "g": 0, "b": 0, "a": 255}})
}

fn node(id: &str, parent: &str, at: [f32; 4], paint: Value) -> Value {
    json!({
        "id": id, "kind": "rect", "name": id,
        "parent_id": if parent.is_empty() { Value::Null } else { Value::String(parent.to_string()) },
        "children": [], "visible": true, "locked": false,
        "geometry": {"x": at[0], "y": at[1], "width": at[2], "height": at[3], "rotation": 0.0},
        "min": [0.0, 0.0], "max": [10000.0, 10000.0],
        "layout": "none", "size_mode": ["fixed", "fixed"], "paint": paint,
        "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
    })
}

fn page(layers: Vec<Value>) -> Value {
    let mut nodes = vec![node(
        "root",
        "",
        [0.0, 0.0, 100.0, 100.0],
        json!({"solid": {"r": 255, "g": 255, "b": 255, "a": 255}}),
    )];
    nodes.extend(layers);
    for i in 0..nodes.len() {
        let children: Vec<Value> = nodes
            .iter()
            .filter(|n| n["parent_id"] == nodes[i]["id"])
            .map(|n| n["id"].clone())
            .collect();
        nodes[i]["children"] = children.into();
    }
    let mut doc: Value =
        serde_json::from_str(include_str!("../fixtures/m1-04-rects.json")).unwrap();
    doc["tokens"] = json!([]);
    doc["components"] = json!([]);
    doc["manifest"]["pages"][0]["nodes"] = nodes.into();
    doc["manifest"]["pages"][0]["ordered_root_ids"] = json!(["root"]);
    doc
}

fn render(doc: &Value, scale: f32) -> Vec<u8> {
    // The region counts pixels of the picture, so the whole page needs more at 2x.
    let side = 100.0 * scale;
    let region = RenderRegion::scaled(0.0, 0.0, side, side, scale).unwrap();
    let session = ProjectionSession::open_frame_region(
        &doc.to_string(),
        100.0,
        100.0,
        ProjectionProfile::Shapes,
        true,
        Some(region),
    )
    .unwrap();
    session.rgba().unwrap().to_vec()
}

fn metrics(a: &[u8], b: &[u8]) -> (usize, u8, f64) {
    assert_eq!(a.len(), b.len());
    let mut differing = 0;
    let mut worst = 0u8;
    for chunk in a.chunks_exact(4).zip(b.chunks_exact(4)) {
        let diff = chunk
            .0
            .iter()
            .zip(chunk.1)
            .map(|(x, y)| x.abs_diff(*y))
            .max()
            .unwrap();
        if diff > 1 {
            differing += 1;
            worst = worst.max(diff);
        }
    }
    (differing, worst, differing as f64 / (a.len() / 4) as f64)
}

/// Apply a plan's operations to the raw document JSON, the way the store
/// does: patches merge, a null patch value deletes, creation appends and
/// a move reorders the parent's children.
fn page_nodes(doc: &mut Value) -> &mut Vec<Value> {
    doc["manifest"]["pages"][0]["nodes"].as_array_mut().unwrap()
}

fn id_text(value: &Value) -> Option<&str> {
    value
        .as_str()
        .or_else(|| value.get("value").and_then(Value::as_str))
}

fn apply(doc: &mut Value, operations: &[Value]) {
    fn find<'a>(nodes: &'a mut [Value], id: &str) -> Option<&'a mut Value> {
        nodes.iter_mut().find(|n| id_text(&n["id"]) == Some(id))
    }
    // The store replaces each top-level patch field wholesale.
    fn merge(target: &mut Value, patch: &Value) {
        if let (Value::Object(map), Value::Object(patch)) = (target, patch) {
            for (key, value) in patch {
                if value.is_null() {
                    map.remove(key);
                } else {
                    map.insert(key.clone(), value.clone());
                }
            }
        }
    }
    for operation in operations {
        match operation["kind"].as_str() {
            Some("UpdateNode") => {
                let id = operation["id"]["value"].as_str().unwrap();
                let target = find(page_nodes(doc), id).unwrap();
                merge(target, &operation["patch"]);
            }
            Some("CreateNode") => {
                let mut node = operation["node"].clone();
                if let Some(id) = id_text(&node["id"]).map(str::to_string) {
                    node["id"] = json!(id);
                }
                if node["parent_id"].is_object()
                    && let Some(id) = id_text(&node["parent_id"]).map(str::to_string)
                {
                    node["parent_id"] = json!(id);
                }
                if node["layout"]["kind"] == json!("none") {
                    node["layout"] = json!("none");
                }
                if node["paint"]["kind"] == json!("none") {
                    node["paint"] = json!("none");
                }
                page_nodes(doc).push(node);
            }
            Some("MoveNode") => {
                let id = operation["id"]["value"].as_str().unwrap();
                let index = operation["index"].as_u64().unwrap() as usize;
                let parent_id = id_text(&operation["parent_id"]);
                let siblings = match parent_id {
                    Some(parent) => &mut find(page_nodes(doc), parent).unwrap()["children"]
                        .as_array_mut()
                        .unwrap(),
                    None => &mut doc["manifest"]["pages"][0]["ordered_root_ids"]
                        .as_array_mut()
                        .unwrap(),
                };
                siblings.retain(|child| child.as_str() != Some(id));
                siblings.insert(index.min(siblings.len()), Value::String(id.to_string()));
            }
            Some("DeleteNode") => {
                let id = operation["id"]["value"].as_str().unwrap();
                page_nodes(doc).retain(|n| id_text(&n["id"]) != Some(id));
                for other in page_nodes(doc).iter_mut() {
                    if let Some(children) = other["children"].as_array_mut() {
                        children.retain(|child| child.as_str() != Some(id));
                    }
                }
                if let Some(roots) = doc["manifest"]["pages"][0]["ordered_root_ids"].as_array_mut()
                {
                    roots.retain(|child| child.as_str() != Some(id));
                }
            }
            other => panic!("unknown operation {other:?}"),
        }
    }
}

fn outlined_line() -> Value {
    let mut line = node("line", "root", [10.0, 45.0, 80.0, 10.0], json!("none"));
    line["surface"] = json!({
        "curves": [{ "id": "c1", "p0": { "x": 0.0, "y": 5.0 }, "c1": { "x": 0.0, "y": 5.0 }, "c2": { "x": 80.0, "y": 5.0 }, "p1": { "x": 80.0, "y": 5.0 } }],
        "strokes": [{ "id": "s1", "visible": true, "thickness": 10.0, "align": "center", "cap": "butt", "join": "miter", "dash": [], "color": { "r": 200, "g": 0, "b": 0, "a": 255 } }],
        "path_open": true,
    });
    page(vec![line])
}

use lh_core::surface::{CubicCurve, Vec2};
use lh_render::surface_outline::{box_curves, ellipse_curves};

fn curves_json(curves: &[CubicCurve]) -> Value {
    serde_json::to_value(curves).unwrap()
}

fn offset(curves: Vec<CubicCurve>, dx: f32, dy: f32) -> Vec<CubicCurve> {
    curves
        .into_iter()
        .map(|mut curve| {
            for point in [&mut curve.p0, &mut curve.c1, &mut curve.c2, &mut curve.p1] {
                point.x += dx;
                point.y += dy;
            }
            curve
        })
        .collect()
}

fn reversed(curves: Vec<CubicCurve>) -> Vec<CubicCurve> {
    curves
        .into_iter()
        .rev()
        .map(|mut curve| {
            std::mem::swap(&mut curve.p0, &mut curve.p1);
            std::mem::swap(&mut curve.c1, &mut curve.c2);
            curve
        })
        .collect()
}

fn stroke_json(thickness: f32, over: Value) -> Value {
    let mut stroke = json!({
        "id": "s1", "visible": true, "thickness": thickness, "align": "center",
        "cap": "butt", "join": "miter", "dash": [], "color": { "r": 200, "g": 0, "b": 0, "a": 255 },
    });
    if let Value::Object(extra) = over {
        for (key, value) in extra {
            stroke[key] = value;
        }
    }
    stroke
}

fn stroked(at: [f32; 4], surface: Value) -> Value {
    let mut layer = node("layer", "root", at, json!("none"));
    layer["surface"] = surface;
    layer
}

fn check_outline(doc: Value, name: &str) {
    for scale in [1.0, 2.0] {
        let plan = outline_stroke_plan(&doc, "layer").unwrap_or_else(|err| panic!("{name}: {err}"));
        let mut after = doc.clone();
        apply(&mut after, &plan.operations);
        let (before_px, after_px) = (render(&doc, scale), render(&after, scale));
        let ink = |px: &[u8]| {
            px.chunks_exact(4)
                .filter(|c| c[0] > 128 && c[1] < 128)
                .count()
        };
        eprintln!(
            "outline {name} at {scale}x: ink before {}, after {}",
            ink(&before_px),
            ink(&after_px)
        );
        let (differing, worst, share) = metrics(&before_px, &after_px);
        eprintln!(
            "outline {name} at {scale}x: {differing} pixels differ, worst channel {worst}, share {share:.4}"
        );
        // Measured on this machine: at most 97 pixels (0.24% at 2x) differ, by up
        // to 27 of 255. Two pixels of the star at 2x differ by 81: there the two
        // edges of an inner corner meet inside one pixel, and the rasteriser adds
        // up their cover in another order. The shape itself is the same, which
        // `the_inner_corner_of_a_star_is_the_same_shape` looks at from close up.
        let far = before_px
            .chunks_exact(4)
            .zip(after_px.chunks_exact(4))
            .filter(|(x, y)| x.iter().zip(*y).any(|(x, y)| x.abs_diff(*y) > 32))
            .count();
        assert!(
            far <= 2 && share <= 0.01,
            "{name} at {scale}x changes the picture: {differing} pixels, {far} of them by more than 32, worst {worst}"
        );
    }
}

fn check_flatten(doc: Value, ids: &[&str], name: &str) {
    for scale in [1.0, 2.0] {
        let plan = flatten_plan(&doc, ids).unwrap_or_else(|err| panic!("{name}: {err}"));
        let mut after = doc.clone();
        apply(&mut after, &plan.operations);
        let (before_px, after_px) = (render(&doc, scale), render(&after, scale));
        let ink = |px: &[u8]| {
            px.chunks_exact(4)
                .filter(|c| c[0] > 128 && c[1] < 128)
                .count()
        };
        eprintln!(
            "flatten {name} at {scale}x: ink before {}, after {}",
            ink(&before_px),
            ink(&after_px)
        );
        let (differing, worst, share) = metrics(&before_px, &after_px);
        eprintln!(
            "flatten {name} at {scale}x: {differing} pixels differ, worst channel {worst}, share {share:.4}"
        );
        // Measured on this machine: at most 215 pixels (2.15%) and channel 9,
        // on the rotated edges of the first part. The limits sit just above.
        assert!(
            worst <= 16 && share <= 0.025,
            "{name} at {scale}x changes the picture: {differing} pixels, worst {worst}"
        );
    }
}

#[test]
fn a_hand_built_ring_renders_like_the_stroke() {
    use lh_core::surface::{NodeSurface, StrokeAlign, StrokeLayer};
    let corners = lh_core::surface::CornerRadii {
        radii: [10.0, 10.0, 10.0, 10.0],
        smooth: 0.0,
        proportion_lock: false,
    };
    let mut surface = NodeSurface::default();
    surface.corners = Some(corners.clone());
    surface.curves = Some(box_curves(Some(&corners), 80.0, 80.0));
    surface.strokes = Some(vec![StrokeLayer {
        id: "s1".into(),
        visible: true,
        thickness: 6.0,
        align: StrokeAlign::Center,
        cap: "butt".into(),
        join: "miter".into(),
        dash: vec![],
        color: lh_core::surface::Rgba {
            r: 200,
            g: 0,
            b: 0,
            a: 255,
        },
        sides: None,
        dash_fit: None,
        paint: None,
        start_head: None,
        end_head: None,
        color_token: None,
        color_opacity: None,
        width_token: None,
    }]);
    let result = lh_render::surface_outline::outline_stroke(&surface, 80.0, 80.0).unwrap();
    let layer = stroked(
        [10.0, 10.0, 80.0, 80.0],
        json!({
            "curves": serde_json::to_value(&result.curves).unwrap(),
            "fill_rule": "nonzero",
            "fills": [{ "id": "fill-outline", "visible": true, "opacity": 1.0, "blend": "normal",
                "paint": { "kind": "solid", "color": { "r": 200, "g": 0, "b": 0, "a": 255 } } }],
        }),
    );
    let px = render(&page(vec![layer]), 1.0);
    let ink = px
        .chunks_exact(4)
        .filter(|c| c[0] > 128 && c[1] < 128)
        .count();
    eprintln!("hand-built ring ink: {ink}");
    assert!((1700..=1950).contains(&ink), "ring ink {ink}");
}

#[test]
fn outlining_the_middle_of_a_row_keeps_the_picture() {
    let mut frame = node("frame", "root", [0.0, 0.0, 100.0, 100.0], json!("none"));
    frame["kind"] = json!("frame");
    frame["layout"] = json!({ "row": { "gap": 5.0, "padding": { "top": 5.0, "right": 5.0, "bottom": 5.0, "left": 5.0 }, "align": "start" } });
    let a = node("a", "frame", [0.0, 0.0, 20.0, 20.0], json!("none"));
    let mut middle = node("middle", "frame", [0.0, 0.0, 20.0, 20.0], json!("none"));
    middle["surface"] = json!({ "strokes": [stroke_json(6.0, json!({}))] });
    let b = node("b", "frame", [0.0, 0.0, 20.0, 20.0], json!("none"));
    let doc = page(vec![frame, a, middle, b]);
    let plan = outline_stroke_plan(&doc, "middle").unwrap();
    let mut after = doc.clone();
    apply(&mut after, &plan.operations);
    for scale in [1.0, 2.0] {
        let (before_px, after_px) = (render(&doc, scale), render(&after, scale));
        let ink = |px: &[u8]| {
            px.chunks_exact(4)
                .filter(|c| c[0] > 128 && c[1] < 128)
                .count()
        };
        eprintln!(
            "outline row middle at {scale}x: ink before {}, after {}",
            ink(&before_px),
            ink(&after_px)
        );
        let (differing, worst, share) = metrics(&before_px, &after_px);
        eprintln!(
            "outline row middle at {scale}x: {differing} pixels differ, worst channel {worst}, share {share:.4}"
        );
        assert!(
            worst <= 32 && share <= 0.01,
            "row middle at {scale}x changes the picture: {differing} pixels, worst {worst}"
        );
    }
}

/// Six before/after pairs at 2x, written as PNG for a human to look at.
/// The picture tests assert the numbers; this one leaves the evidence in the
/// folder named by LH_SHOTS, and nothing without it.
#[test]
fn write_picture_pairs() {
    let Some(dir) = std::env::var_os("LH_SHOTS") else {
        return;
    };
    let dir = std::path::Path::new(&dir);
    std::fs::create_dir_all(dir).unwrap();
    let write = |name: &str, before: &Value, after: &Value| {
        for (side, doc) in [("before", before), ("after", after)] {
            let px = render(doc, 2.0);
            let dim = (px.len() / 4).isqrt() as u32;
            let image = image::RgbaImage::from_raw(dim, dim, px).unwrap();
            image
                .save(dir.join(format!("{name}-{side}@2x.png")))
                .unwrap();
        }
    };
    let outline_pair = |doc: Value, name: &str| {
        let plan = outline_stroke_plan(&doc, "layer").unwrap();
        let mut after = doc.clone();
        apply(&mut after, &plan.operations);
        write(name, &doc, &after);
    };
    let at = [10.0, 10.0, 80.0, 80.0];
    let mut two = offset(box_curves(None, 50.0, 50.0), 10.0, 10.0);
    two.extend(offset(box_curves(None, 18.0, 18.0), 50.0, 50.0));
    outline_pair(
        page(vec![stroked(
            at,
            json!({ "curves": curves_json(&two), "strokes": [stroke_json(6.0, json!({}))] }),
        )]),
        "outline-two-rings",
    );
    let mut star = stroked(at, json!({ "strokes": [stroke_json(6.0, json!({}))] }));
    star["shape"] = json!({ "kind": "star", "points": 5, "ratio": 0.5, "radius": 0.9 });
    outline_pair(page(vec![star]), "outline-star");
    outline_pair(
        page(vec![stroked(
            at,
            json!({ "corners": { "radii": [10.0, 10.0, 10.0, 10.0], "smooth": 0.0, "proportion_lock": false }, "strokes": [stroke_json(6.0, json!({}))] }),
        )]),
        "outline-rounded-rectangle",
    );
    let flatten_pair = |doc: Value, ids: &[&str], name: &str| {
        let plan = flatten_plan(&doc, ids).unwrap();
        let mut after = doc.clone();
        apply(&mut after, &plan.operations);
        write(name, &doc, &after);
    };
    flatten_pair(
        page(vec![
            node("a", "root", [15.0, 15.0, 40.0, 30.0], red()),
            node("b", "root", [45.0, 25.0, 40.0, 30.0], red()),
        ]),
        &["a", "b"],
        "flatten-two-boxes",
    );
    let mut second = node("b", "root", [35.0, 15.0, 50.0, 50.0], red());
    second["surface"] = json!({ "curves": curves_json(&reversed(ellipse_curves(50.0, 50.0))) });
    let first = node("a", "root", [15.0, 15.0, 50.0, 50.0], red());
    flatten_pair(
        page(vec![first, second]),
        &["a", "b"],
        "flatten-opposite-circles",
    );
    let mut turned = node("b", "root", [55.0, 20.0, 40.0, 30.0], red());
    turned["geometry"]["rotation"] = json!(30.0);
    flatten_pair(
        page(vec![
            node("a", "root", [15.0, 15.0, 40.0, 30.0], red()),
            turned,
        ]),
        &["a", "b"],
        "flatten-rotated-part",
    );
}

#[test]
fn outlining_keeps_the_picture_for_the_briefs_cases() {
    let at = [10.0, 10.0, 80.0, 80.0];
    // Two rings in one path.
    let mut two = offset(box_curves(None, 50.0, 50.0), 10.0, 10.0);
    two.extend(offset(box_curves(None, 18.0, 18.0), 50.0, 50.0));
    check_outline(
        page(vec![stroked(
            at,
            json!({ "curves": curves_json(&two), "strokes": [stroke_json(6.0, json!({}))] }),
        )]),
        "two rings",
    );
    // A ring with a hole.
    let mut ring = offset(box_curves(None, 60.0, 60.0), 10.0, 10.0);
    ring.extend(offset(box_curves(None, 30.0, 30.0), 25.0, 25.0));
    check_outline(
        page(vec![stroked(
            at,
            json!({ "curves": curves_json(&ring), "strokes": [stroke_json(6.0, json!({}))] }),
        )]),
        "ring with hole",
    );
    // A figure of eight: two ellipses touching at a point.
    let mut eight = offset(ellipse_curves(40.0, 40.0), 0.0, 20.0);
    eight.extend(offset(ellipse_curves(40.0, 40.0), 40.0, 20.0));
    check_outline(
        page(vec![stroked(
            at,
            json!({ "curves": curves_json(&eight), "strokes": [stroke_json(6.0, json!({}))] }),
        )]),
        "figure of eight",
    );
    // A dot: a zero-length run with a round cap.
    let dot = vec![CubicCurve {
        id: "c1".into(),
        p0: Vec2 { x: 40.0, y: 40.0 },
        c1: Vec2 { x: 40.0, y: 40.0 },
        c2: Vec2 { x: 40.0, y: 40.0 },
        p1: Vec2 { x: 40.0, y: 40.0 },
    }];
    check_outline(
        page(vec![stroked(
            at,
            json!({ "curves": curves_json(&dot), "strokes": [stroke_json(12.0, json!({ "cap": "round" }))], "path_open": true }),
        )]),
        "dot with round cap",
    );
    // Dashes on a closed path.
    check_outline(
        page(vec![stroked(
            at,
            json!({ "curves": curves_json(&offset(box_curves(None, 60.0, 60.0), 10.0, 10.0)), "strokes": [stroke_json(6.0, json!({ "dash": [6.0, 4.0] }))] }),
        )]),
        "dashes on a closed path",
    );
    // A gradient stroke paint moves to the fill as it is.
    let gradient_paint = json!({ "kind": "gradient", "gradient": { "kind": "linear", "x0": 0.0, "y0": 0.0, "x1": 1.0, "y1": 0.0, "stops": [
        { "id": "a", "offset": 0.0, "color": { "r": 200, "g": 0, "b": 0, "a": 255 } },
        { "id": "b", "offset": 1.0, "color": { "r": 0, "g": 0, "b": 200, "a": 255 } },
    ] } });
    check_outline(
        page(vec![stroked(
            at,
            json!({ "curves": curves_json(&offset(box_curves(None, 60.0, 60.0), 10.0, 10.0)), "strokes": [stroke_json(6.0, json!({ "paint": gradient_paint })) ] }),
        )]),
        "gradient stroke paint",
    );
    // Heads with a round cap at half transparency.
    let line = vec![CubicCurve {
        id: "c1".into(),
        p0: Vec2 { x: 10.0, y: 40.0 },
        c1: Vec2 { x: 10.0, y: 40.0 },
        c2: Vec2 { x: 70.0, y: 40.0 },
        p1: Vec2 { x: 70.0, y: 40.0 },
    }];
    check_outline(
        page(vec![stroked(
            at,
            json!({
                "curves": curves_json(&line),
                "strokes": [stroke_json(6.0, json!({ "cap": "round", "color": { "r": 200, "g": 0, "b": 0, "a": 128 }, "start_head": "circle", "end_head": "arrow" }))],
                "path_open": true,
            }),
        )]),
        "heads at half transparency",
    );
    // A star and an arc, from their shapes.
    let mut star = stroked(at, json!({ "strokes": [stroke_json(6.0, json!({}))] }));
    star["shape"] = json!({ "kind": "star", "points": 5, "ratio": 0.5, "radius": 0.9 });
    check_outline(page(vec![star]), "star");
    let mut arc = stroked(at, json!({ "strokes": [stroke_json(6.0, json!({}))] }));
    arc["kind"] = json!("ellipse");
    arc["shape"] = json!({ "kind": "arc", "start": 0.0, "sweep": 270.0, "inner": 0.5 });
    check_outline(page(vec![arc]), "arc");
    // A rounded rectangle.
    check_outline(
        page(vec![stroked(
            at,
            json!({ "corners": { "radii": [10.0, 10.0, 10.0, 10.0], "smooth": 0.0, "proportion_lock": false }, "strokes": [stroke_json(6.0, json!({}))] }),
        )]),
        "rounded rectangle",
    );
    // A network region.
    let corner = |x: f32, y: f32| json!({"x": x, "y": y});
    let square = [[10.0, 10.0], [70.0, 10.0], [70.0, 70.0], [10.0, 70.0]];
    let network = json!({
        "vertices": (0..4).map(|i| json!({"id": format!("v{i}"), "x": square[i][0], "y": square[i][1]})).collect::<Vec<_>>(),
        "edges": (0..4).map(|i| json!({"id": format!("e{i}"), "a": format!("v{i}"), "b": format!("v{}", (i + 1) % 4)})).collect::<Vec<_>>(),
        "regions": [{"id": "r", "edge_ids": ["e0", "e1", "e2", "e3"], "open": false}],
    });
    check_outline(
        page(vec![stroked(
            at,
            json!({ "network": network, "strokes": [stroke_json(6.0, json!({}))] }),
        )]),
        "network region",
    );
}

#[test]
fn flattening_keeps_the_picture_for_the_briefs_cases() {
    // Two overlapping circles drawn in opposite directions.
    let mut second = node("b", "root", [35.0, 15.0, 50.0, 50.0], red());
    second["surface"] = json!({ "curves": curves_json(&reversed(ellipse_curves(50.0, 50.0))) });
    let first = node("a", "root", [15.0, 15.0, 50.0, 50.0], red());
    check_flatten(
        page(vec![first, second]),
        &["a", "b"],
        "overlapping circles, opposite ways",
    );
    // A ring with a hole, and a box.
    let mut ring = node("a", "root", [10.0, 10.0, 60.0, 60.0], red());
    let mut rings = box_curves(None, 60.0, 60.0);
    rings.extend(offset(box_curves(None, 30.0, 30.0), 15.0, 15.0));
    ring["surface"] = json!({ "curves": curves_json(&rings) });
    check_flatten(
        page(vec![
            ring,
            node("b", "root", [40.0, 40.0, 30.0, 30.0], red()),
        ]),
        &["a", "b"],
        "ring and box",
    );
    // A rotated part, and a rotated first part.
    let mut turned = node("b", "root", [55.0, 20.0, 40.0, 30.0], red());
    turned["geometry"]["rotation"] = json!(30.0);
    check_flatten(
        page(vec![
            node("a", "root", [15.0, 15.0, 40.0, 30.0], red()),
            turned,
        ]),
        &["a", "b"],
        "rotated part",
    );
    let mut turned_first = node("a", "root", [15.0, 15.0, 40.0, 30.0], red());
    turned_first["geometry"]["rotation"] = json!(30.0);
    check_flatten(
        page(vec![
            turned_first,
            node("b", "root", [55.0, 20.0, 40.0, 30.0], red()),
        ]),
        &["a", "b"],
        "rotated first part",
    );
    // A union of three.
    let mut union = node("u", "root", [10.0, 10.0, 90.0, 60.0], json!("none"));
    union["children"] = json!(["a", "b", "c"]);
    union["surface"] = json!({ "boolean": { "op": "union", "argument_ids": ["a", "b", "c"] } });
    let mut parts = Vec::new();
    for (id, x) in [("a", 10.0), ("b", 40.0), ("c", 70.0)] {
        let mut part = node(id, "u", [x, 20.0, 30.0, 30.0], red());
        parts.push(part);
    }
    check_flatten(
        page(vec![
            union,
            parts.remove(0),
            parts.remove(0),
            parts.remove(0),
        ]),
        &["u"],
        "union of three",
    );
}

#[test]
fn outlining_a_line_keeps_the_picture() {
    for scale in [1.0, 2.0] {
        let before_doc = outlined_line();
        let plan = outline_stroke_plan(&before_doc, "line").unwrap();
        let mut after_doc = before_doc.clone();
        apply(&mut after_doc, &plan.operations);
        let (before_px, after_px) = (render(&before_doc, scale), render(&after_doc, scale));
        let ink = |px: &[u8]| {
            px.chunks_exact(4)
                .filter(|c| c[0] > 128 && c[1] < 128)
                .count()
        };
        eprintln!(
            "outline line at {scale}x: ink before {}, after {}",
            ink(&before_px),
            ink(&after_px)
        );
        let (differing, worst, share) = metrics(&before_px, &after_px);
        eprintln!(
            "outline line at {scale}x: {differing} pixels differ, worst channel {worst}, share {share:.4}"
        );
        assert!(
            share < 0.03,
            "outline at {scale}x changes too much of the picture"
        );
    }
}

/// One inner corner of the star at 16x: the outline has the shape of the stroke.
#[test]
fn the_inner_corner_of_a_star_is_the_same_shape() {
    let mut star = stroked(
        [10.0, 10.0, 80.0, 80.0],
        json!({ "strokes": [stroke_json(6.0, json!({}))] }),
    );
    star["shape"] = json!({ "kind": "star", "points": 5, "ratio": 0.5, "radius": 0.9 });
    let doc = page(vec![star]);
    let plan = outline_stroke_plan(&doc, "layer").unwrap();
    let mut after = doc.clone();
    apply(&mut after, &plan.operations);
    let draw = |doc: &Value| {
        let region = RenderRegion::scaled(66.0, 50.0, 192.0, 192.0, 16.0).unwrap();
        let session = ProjectionSession::open_frame_region(
            &doc.to_string(),
            100.0,
            100.0,
            ProjectionProfile::Shapes,
            true,
            Some(region),
        )
        .unwrap();
        session.rgba().unwrap().to_vec()
    };
    let (differing, worst, share) = metrics(&draw(&doc), &draw(&after));
    eprintln!("star corner at 16x: {differing} pixels differ, worst {worst}, share {share:.4}");
    assert!(
        worst <= 64 && share <= 0.01,
        "{differing} pixels, worst {worst}"
    );
}

#[test]
fn outlining_a_token_stroke_keeps_the_picture_in_every_mode() {
    let layer = stroked(
        [10.0, 40.0, 80.0, 20.0],
        json!({
            "curves": [{ "id": "c1", "p0": { "x": 0.0, "y": 10.0 }, "c1": { "x": 0.0, "y": 10.0 }, "c2": { "x": 80.0, "y": 10.0 }, "p1": { "x": 80.0, "y": 10.0 } }],
            "strokes": [stroke_json(8.0, json!({
                "color": { "r": 200, "g": 0, "b": 0, "a": 255 },
                "color_token": "ink",
                "color_opacity": 0.8
            }))],
            "path_open": true,
        }),
    );
    let mut doc = page(vec![layer]);
    doc["tokens"] = json!([{
        "id": "ink", "name": "ink", "kind": "color", "alias": null,
        "value": { "r": 200, "g": 0, "b": 0, "a": 255 },
        "modes": {
            "light": { "r": 200, "g": 0, "b": 0, "a": 255 },
            "dark": { "r": 0, "g": 80, "b": 200, "a": 255 }
        }
    }]);
    for theme in ["light", "dark"] {
        doc["manifest"]["artwork_theme"] = json!(theme);
        let before = render(&doc, 1.0);
        let plan = outline_stroke_plan(&doc, "layer").unwrap();
        let paint = &plan.operations[0]["patch"]["surface"]["fills"][0]["paint"];
        assert_eq!(paint["color_token"], json!("ink"), "{theme}: {paint}");
        assert_eq!(paint["color_opacity"], json!(0.8), "{theme}: {paint}");
        let mut after = doc.clone();
        apply(&mut after, &plan.operations);
        let after_px = render(&after, 1.0);
        let (differing, worst, share) = metrics(&before, &after_px);
        eprintln!(
            "token stroke {theme}: {differing} pixels differ, worst {worst}, share {share:.4}"
        );
        assert!(
            share <= 0.01,
            "{theme}: outlining a token stroke changes the picture: {differing} pixels, worst {worst}"
        );
        // The token colour is actually used: dark is not the stored red.
        if theme == "dark" {
            let blueish = after_px
                .chunks_exact(4)
                .filter(|c| c[2] > 80 && c[0] < 80)
                .count();
            assert!(
                blueish > 20,
                "dark theme did not paint the token colour: {blueish}"
            );
        }
    }
}

fn filled_stroked(id: &str, parent: &str, at: [f32; 4]) -> Value {
    let mut layer = node(
        id,
        parent,
        at,
        json!({"solid": {"r": 200, "g": 0, "b": 0, "a": 255}}),
    );
    layer["surface"] = json!({ "strokes": [stroke_json(6.0, json!({}))] });
    layer
}

fn check_filled_outline_in(layout: Value, name: &str) {
    let mut frame = node("frame", "root", [0.0, 0.0, 100.0, 100.0], json!("none"));
    frame["kind"] = json!("frame");
    frame["layout"] = layout;
    let a = filled_stroked("a", "frame", [0.0, 0.0, 20.0, 20.0]);
    let middle = filled_stroked("middle", "frame", [0.0, 0.0, 20.0, 20.0]);
    let b = filled_stroked("b", "frame", [0.0, 0.0, 20.0, 20.0]);
    let doc = page(vec![frame, a, middle, b]);
    let plan = outline_stroke_plan(&doc, "middle").unwrap();
    let mut after = doc.clone();
    apply(&mut after, &plan.operations);
    for scale in [1.0, 2.0] {
        let (before_px, after_px) = (render(&doc, scale), render(&after, scale));
        let (differing, worst, share) = metrics(&before_px, &after_px);
        eprintln!(
            "filled {name} at {scale}x: {differing} pixels differ, worst {worst}, share {share:.4}"
        );
        assert!(
            worst <= 32 && share <= 0.01,
            "filled {name} at {scale}x changes the picture: {differing} pixels, worst {worst}"
        );
    }
}

#[test]
fn outlining_a_filled_layer_in_a_row_keeps_the_picture() {
    check_filled_outline_in(
        json!({ "row": { "gap": 5.0, "padding": { "top": 5.0, "right": 5.0, "bottom": 5.0, "left": 5.0 }, "align": "start" } }),
        "row",
    );
}

#[test]
fn outlining_a_filled_layer_in_a_column_keeps_the_picture() {
    check_filled_outline_in(
        json!({ "column": { "gap": 5.0, "padding": { "top": 5.0, "right": 5.0, "bottom": 5.0, "left": 5.0 }, "align": "start" } }),
        "column",
    );
}

#[test]
fn outlining_a_filled_layer_in_a_grid_keeps_the_picture() {
    check_filled_outline_in(
        json!({ "grid": { "columns": 3, "gap": 5.0, "row_gap": 5.0, "padding": { "top": 5.0, "right": 5.0, "bottom": 5.0, "left": 5.0 }, "align": "start" } }),
        "grid",
    );
}

#[test]
fn an_old_path_resized_by_a_width_token_is_not_stretched() {
    let mut layer = stroked(
        [10.0, 40.0, 40.0, 20.0],
        json!({
            "curves": [{ "id": "c1", "p0": { "x": 0.0, "y": 10.0 }, "c1": { "x": 0.0, "y": 10.0 }, "c2": { "x": 40.0, "y": 10.0 }, "p1": { "x": 40.0, "y": 10.0 } }],
            "strokes": [stroke_json(4.0, json!({}))],
            "path_open": true,
        }),
    );
    layer["token_bindings"] = json!({ "width": "wide" });
    let mut doc = page(vec![layer]);
    doc["tokens"] =
        json!([{ "id": "wide", "name": "wide", "kind": "spacing", "alias": null, "value": 40 }]);
    let before = render(&doc, 1.0);
    doc["tokens"][0]["value"] = json!(80);
    let after = render(&doc, 1.0);
    // The path was written for 40 px. A wider box must not stretch those points.
    let ink_at = |px: &[u8], x: usize, y: usize| {
        let i = (y * 100 + x) * 4;
        px[i] > 128 && px[i + 1] < 128
    };
    assert!(ink_at(&before, 30, 50), "the old path is drawn");
    assert!(
        !ink_at(&after, 70, 50),
        "an old path without path_box was stretched when its width token grew"
    );
    assert!(
        ink_at(&after, 30, 50),
        "the old path still stands where it was written"
    );
}

// The drawn box of a layer comes from the engine's own layout, not from a
// second, smaller computation: every case stores a wrong place or size for
// the stroked layer, so only the laid-out box keeps the picture.
fn pad(v: f32) -> Value {
    json!({ "top": v, "right": v, "bottom": v, "left": v })
}

fn frame(id: &str, parent: &str, at: [f32; 4], layout: Value) -> Value {
    let mut n = node(id, parent, at, json!("none"));
    n["kind"] = json!("frame");
    n["layout"] = layout;
    n
}

fn plain(id: &str, parent: &str, at: [f32; 4], size_mode: Value) -> Value {
    let mut n = node(id, parent, at, json!("none"));
    n["size_mode"] = json!(size_mode);
    n
}

fn stroked_layer(id: &str, parent: &str, at: [f32; 4], size_mode: Value) -> Value {
    let mut n = plain(id, parent, at, size_mode);
    n["surface"] = json!({ "strokes": [stroke_json(6.0, json!({}))] });
    n
}

fn row_layout(gap: f32, padding: f32, align: &str, distribute: Option<&str>) -> Value {
    let mut body = json!({ "gap": gap, "padding": pad(padding), "align": align });
    if let Some(d) = distribute {
        body["distribute"] = json!(d);
    }
    json!({ "row": body })
}

#[test]
fn drawn_boxes_from_the_engine_keep_the_picture() {
    // Fill width in a row: the layer takes what is left of the row.
    check_outline(
        page(vec![
            frame(
                "frame",
                "root",
                [0.0, 0.0, 100.0, 100.0],
                row_layout(5.0, 5.0, "start", None),
            ),
            plain(
                "a",
                "frame",
                [0.0, 0.0, 20.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
            stroked_layer(
                "layer",
                "frame",
                [0.0, 0.0, 10.0, 20.0],
                json!(["fill", "fixed"]),
            ),
            plain(
                "b",
                "frame",
                [0.0, 0.0, 20.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
        ]),
        "fill-in-row",
    );
    // Hug: a row of two children makes the layer 55 x 10, not the stored 5 x 5.
    let mut hug = stroked_layer(
        "layer",
        "frame",
        [0.0, 0.0, 5.0, 5.0],
        json!(["hug", "hug"]),
    );
    hug["layout"] = row_layout(5.0, 0.0, "start", None);
    check_outline(
        page(vec![
            frame(
                "frame",
                "root",
                [0.0, 0.0, 100.0, 100.0],
                row_layout(0.0, 0.0, "start", None),
            ),
            hug,
            plain(
                "c1",
                "layer",
                [0.0, 0.0, 30.0, 10.0],
                json!(["fixed", "fixed"]),
            ),
            plain(
                "c2",
                "layer",
                [0.0, 0.0, 20.0, 10.0],
                json!(["fixed", "fixed"]),
            ),
            plain(
                "s",
                "frame",
                [0.0, 0.0, 10.0, 10.0],
                json!(["fixed", "fixed"]),
            ),
        ]),
        "hug-row",
    );
    // Wrap: the layer does not fit on the first line and goes under it.
    check_outline(
        page(vec![
            frame(
                "frame",
                "root",
                [0.0, 0.0, 100.0, 100.0],
                json!({ "wrap": { "gap": 5.0, "row_gap": 5.0, "padding": pad(5.0), "align": "start" } }),
            ),
            plain(
                "a",
                "frame",
                [0.0, 0.0, 50.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
            stroked_layer(
                "layer",
                "frame",
                [0.0, 0.0, 50.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
        ]),
        "wrap",
    );
    // Grid span: two of three columns are wide, not the stored 10 px.
    let mut spanned = stroked_layer(
        "layer",
        "frame",
        [0.0, 0.0, 10.0, 20.0],
        json!(["fixed", "fixed"]),
    );
    spanned["grid_span"] = json!({ "columns": 2 });
    check_outline(
        page(vec![
            frame(
                "frame",
                "root",
                [0.0, 0.0, 90.0, 100.0],
                json!({ "grid": { "columns": 3, "gap": 0.0, "row_gap": 0.0, "padding": pad(0.0), "align": "start" } }),
            ),
            plain(
                "a",
                "frame",
                [0.0, 0.0, 30.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
            spanned,
        ]),
        "grid-span",
    );
    // A grid cell of its own: column 2, not the stored place at the start.
    let mut celled = stroked_layer(
        "layer",
        "frame",
        [0.0, 0.0, 30.0, 20.0],
        json!(["fixed", "fixed"]),
    );
    celled["grid_cell"] = json!({ "column": 2, "row": 1 });
    check_outline(
        page(vec![
            frame(
                "frame",
                "root",
                [0.0, 0.0, 90.0, 100.0],
                json!({ "grid": { "columns": 3, "gap": 0.0, "row_gap": 0.0, "padding": pad(0.0), "align": "start" } }),
            ),
            plain(
                "a",
                "frame",
                [0.0, 0.0, 30.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
            celled,
        ]),
        "grid-cell",
    );
    // Nested: the parent frame fills the outer row, so its drawn place differs
    // from the stored one; the layer stands after a sibling inside it.
    check_outline(
        page(vec![
            frame(
                "outer",
                "root",
                [0.0, 0.0, 100.0, 100.0],
                row_layout(0.0, 0.0, "start", None),
            ),
            {
                let mut inner = plain(
                    "inner",
                    "outer",
                    [50.0, 0.0, 10.0, 40.0],
                    json!(["fill", "fixed"]),
                );
                inner["kind"] = json!("frame");
                inner["layout"] = row_layout(0.0, 0.0, "start", None);
                inner
            },
            plain(
                "a",
                "inner",
                [0.0, 0.0, 20.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
            stroked_layer(
                "layer",
                "inner",
                [0.0, 0.0, 20.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
        ]),
        "nested-fill-parent",
    );
    // Stretch placement inside a drawn parent: the layer fills what is left.
    let mut stretched = stroked_layer(
        "layer",
        "inner",
        [0.0, 0.0, 5.0, 5.0],
        json!(["fill", "fixed"]),
    );
    stretched["placement"] = json!({
        "x": { "kind": "stretch", "start": 10.0, "end": 10.0 },
        "y": { "kind": "start", "offset": 5.0 },
    });
    check_outline(
        page(vec![
            frame(
                "outer",
                "root",
                [0.0, 0.0, 100.0, 100.0],
                row_layout(0.0, 0.0, "start", None),
            ),
            {
                let mut inner = plain(
                    "inner",
                    "outer",
                    [50.0, 0.0, 10.0, 40.0],
                    json!(["fill", "fixed"]),
                );
                inner["kind"] = json!("frame");
                inner["layout"] = row_layout(0.0, 0.0, "start", None);
                inner
            },
            stretched,
        ]),
        "stretch-placement",
    );
    // Center and end: the layer stands in the middle and at the end of the row.
    check_outline(
        page(vec![
            frame(
                "frame",
                "root",
                [0.0, 0.0, 100.0, 100.0],
                row_layout(0.0, 0.0, "center", None),
            ),
            plain(
                "a",
                "frame",
                [0.0, 0.0, 20.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
            stroked_layer(
                "layer",
                "frame",
                [0.0, 0.0, 20.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
        ]),
        "center",
    );
    check_outline(
        page(vec![
            frame(
                "frame",
                "root",
                [0.0, 0.0, 100.0, 100.0],
                row_layout(0.0, 0.0, "end", None),
            ),
            plain(
                "a",
                "frame",
                [0.0, 0.0, 20.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
            stroked_layer(
                "layer",
                "frame",
                [0.0, 0.0, 20.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
        ]),
        "end",
    );
    // Space between: equal spaces stand between the children of the row.
    check_outline(
        page(vec![
            frame(
                "frame",
                "root",
                [0.0, 0.0, 100.0, 100.0],
                row_layout(0.0, 0.0, "start", Some("between")),
            ),
            plain(
                "a",
                "frame",
                [0.0, 0.0, 20.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
            stroked_layer(
                "layer",
                "frame",
                [0.0, 0.0, 20.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
            plain(
                "b",
                "frame",
                [0.0, 0.0, 20.0, 20.0],
                json!(["fixed", "fixed"]),
            ),
        ]),
        "space-between",
    );
    // A width override in force: the root is 100 wide, so the layer's fill
    // size mode from the wide range applies, not its stored 10 px.
    let mut override_layer = stroked_layer(
        "layer",
        "frame",
        [0.0, 0.0, 10.0, 20.0],
        json!(["fixed", "fixed"]),
    );
    override_layer["width_overrides"] = json!([
        { "range_ids": ["wide"], "set": { "size_mode": ["fill", "fixed"] } }
    ]);
    let mut doc = page(vec![
        frame(
            "frame",
            "root",
            [0.0, 0.0, 100.0, 100.0],
            row_layout(0.0, 0.0, "start", None),
        ),
        plain(
            "a",
            "frame",
            [0.0, 0.0, 20.0, 20.0],
            json!(["fixed", "fixed"]),
        ),
        override_layer,
    ]);
    doc["manifest"]["breakpoints"] = json!([
        { "id": "wide", "name": "Wide", "min_width": 90.0, "max_width": null }
    ]);
    check_outline(doc, "width-override");
}
