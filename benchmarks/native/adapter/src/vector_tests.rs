//! What a vector file is written from: one small document per rule, read back as shapes.
use crate::{VectorOptions, vector_scene};
use serde_json::{Value, json};

fn paint([r, g, b, a]: [u8; 4]) -> Value {
    json!({"solid": {"r": r, "g": g, "b": b, "a": a}})
}

/// A layer at `x, y, width, height` in its parent.
fn node(id: &str, kind: &str, parent: &str, at: [f32; 4], fill: Value) -> Value {
    json!({
        "id": id, "kind": kind, "name": id,
        "parent_id": if parent.is_empty() { Value::Null } else { parent.into() },
        "children": [], "visible": true, "locked": false,
        "geometry": {"x": at[0], "y": at[1], "width": at[2], "height": at[3], "rotation": 0.0},
        "min": [0.0, 0.0], "max": [10000.0, 10000.0],
        "layout": "none", "size_mode": ["fixed", "fixed"], "paint": fill,
        "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
    })
}

fn with(mut node: Value, key: &str, value: Value) -> Value {
    node[key] = value;
    node
}

/// The layers on a white 100 x 100 page frame `root`.
fn page(layers: Vec<Value>) -> String {
    let mut nodes = vec![node(
        "root",
        "frame",
        "",
        [0.0, 0.0, 100.0, 100.0],
        paint([255, 255, 255, 255]),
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
    doc.to_string()
}

fn scene(document: &str) -> Value {
    written(document, &VectorOptions::default())
}

fn written(document: &str, options: &VectorOptions) -> Value {
    let scene = vector_scene(document, 100.0, 100.0, options).unwrap();
    serde_json::to_value(scene).unwrap()
}

/// Every shape of the scene, with the clips it lies in.
fn shapes(scene: &Value) -> Vec<(Vec<String>, Value)> {
    fn walk(nodes: &Value, clips: &mut Vec<String>, out: &mut Vec<(Vec<String>, Value)>) {
        for node in nodes.as_array().unwrap() {
            if node["t"] == "group" {
                let clip = node["clip"].as_str();
                if let Some(clip) = clip {
                    clips.push(clip.to_string());
                }
                walk(&node["c"], clips, out);
                if clip.is_some() {
                    clips.pop();
                }
            } else {
                out.push((clips.clone(), node.clone()));
            }
        }
    }
    let mut out = Vec::new();
    walk(&scene["nodes"], &mut Vec::new(), &mut out);
    out
}

#[track_caller]
fn of_layer(scene: &Value, id: &str) -> (Vec<String>, Value) {
    let found: Vec<_> = shapes(scene)
        .into_iter()
        .filter(|(_, shape)| shape["layer"] == id)
        .collect();
    assert_eq!(found.len(), 1, "{id}: {found:?}");
    found[0].clone()
}

#[test]
fn a_box_is_a_path_of_its_outline_inside_the_clip_of_its_frame() {
    let scene = scene(&page(vec![node(
        "red",
        "rect",
        "root",
        [10.0, 10.5, 50.0, 30.0],
        paint([200, 0, 0, 128]),
    )]));
    let (clips, red) = of_layer(&scene, "red");
    assert_eq!(red["t"], "path");
    assert_eq!(red["d"], "M10 10.5L60 10.5L60 40.5L10 40.5Z");
    assert_eq!(
        red["fill"],
        json!({"k": "solid", "rgb": [200, 0, 0], "a": 128})
    );
    assert_eq!(clips, ["M0 0L100 0L100 100L0 100Z"]);
    assert_eq!(scene["losses"], json!([]));
}

#[test]
fn an_ellipse_and_round_corners_are_curves() {
    let round = with(
        node(
            "round",
            "rect",
            "root",
            [0.0, 0.0, 40.0, 40.0],
            paint([0, 0, 200, 255]),
        ),
        "surface",
        json!({"corners": {"radii": [10.0, 0.0, 0.0, 0.0], "smooth": 0.0, "proportion_lock": false}}),
    );
    let oval = node(
        "oval",
        "ellipse",
        "root",
        [50.0, 0.0, 40.0, 20.0],
        paint([0, 0, 200, 255]),
    );
    let scene = scene(&page(vec![round, oval]));
    assert_eq!(
        of_layer(&scene, "round").1["d"],
        "M10 0L40 0L40 40L0 40L0 10C0 4.477 4.477 0 10 0Z"
    );
    let oval = of_layer(&scene, "oval").1["d"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(oval.matches('C').count(), 4, "{oval}");
}

#[test]
fn letters_are_the_curves_of_the_font_not_the_pieces_the_painter_fills() {
    let placed = json!({"align": "center", "vertical_align": "middle"});
    for extra in [json!({}), placed] {
        let mut body =
            json!({"characters": "og", "font_size": 32.0, "font_id": "inter-regular-4.0"});
        for (key, value) in extra.as_object().unwrap() {
            body[key] = value.clone();
        }
        let text = with(
            node(
                "word",
                "text",
                "root",
                [5.0, 5.0, 90.0, 60.0],
                paint([0, 0, 0, 255]),
            ),
            "text",
            body,
        );
        let scene = scene(&page(vec![text]));
        let d = of_layer(&scene, "word").1["d"]
            .as_str()
            .unwrap()
            .to_string();
        // TrueType curves are quadratic. An "o" and a "g" have no run of 8 straight pieces per curve.
        assert!(d.matches('Q').count() > 20, "{extra}: {d}");
        assert!(d.matches('L').count() < 12, "{extra}: {d}");
    }
}

#[test]
fn a_turned_box_has_its_corners_on_the_page() {
    let mut turned = node(
        "turned",
        "rect",
        "root",
        [20.0, 20.0, 20.0, 10.0],
        paint([1, 2, 3, 255]),
    );
    turned["geometry"]["rotation"] = 90.0.into();
    let scene = scene(&page(vec![turned]));
    assert_eq!(
        of_layer(&scene, "turned").1["d"],
        "M35 15L35 35L25 35L25 15Z"
    );
}

#[test]
fn a_gradient_lies_over_the_box() {
    let filled = with(
        node(
            "filled",
            "rect",
            "root",
            [10.0, 20.0, 80.0, 40.0],
            json!("none"),
        ),
        "surface",
        json!({"fills": [{"id": "f", "visible": true, "opacity": 0.5, "blend": "normal", "paint": {
            "kind": "gradient", "gradient": {"kind": "linear", "x0": 0.0, "y0": 0.0, "x1": 1.0, "y1": 0.0, "stops": [
                {"id": "a", "offset": 0.0, "color": {"r": 255, "g": 0, "b": 0, "a": 255}},
                {"id": "b", "offset": 1.0, "color": {"r": 0, "g": 0, "b": 255, "a": 255}}]}}}]}),
    );
    let scene = scene(&page(vec![filled]));
    let fill = of_layer(&scene, "filled").1["fill"].clone();
    assert_eq!(fill["k"], "linear");
    assert_eq!(fill["points"], json!([0.0, 0.0, 1.0, 0.0]));
    // From the unit square of the paint to the box on the page.
    assert_eq!(fill["matrix"], json!([80.0, 0.0, 0.0, 40.0, 10.0, 20.0]));
    assert_eq!(
        fill["stops"],
        json!([[0.0, 255, 0, 0, 128], [1.0, 0, 0, 255, 128]])
    );
}

#[test]
fn a_faded_layer_is_a_group_with_its_opacity_and_blend_mode() {
    let below = with(
        with(
            node(
                "below",
                "rect",
                "root",
                [0.0, 0.0, 50.0, 50.0],
                paint([9, 9, 9, 255]),
            ),
            "opacity",
            0.25.into(),
        ),
        "surface",
        json!({"blend": {"mode": "multiply", "isolated": false}}),
    );
    let scene = scene(&page(vec![below]));
    let text = scene.to_string();
    assert!(text.contains(r#""opacity":0.25"#), "{text}");
    assert!(text.contains(r#""blend":"multiply""#), "{text}");
}

/// A layer `soft` of 50 x 50 at 20,20 with this surface.
fn soft(surface: Value, pictures: bool) -> Value {
    let under = node(
        "under",
        "rect",
        "root",
        [0.0, 0.0, 40.0, 40.0],
        paint([200, 0, 0, 255]),
    );
    let layer = node(
        "soft",
        "rect",
        "root",
        [20.0, 20.0, 50.0, 50.0],
        paint([9, 9, 9, 100]),
    );
    let options = VectorOptions {
        pictures,
        ..VectorOptions::default()
    };
    written(
        &page(vec![under, with(layer, "surface", surface)]),
        &options,
    )
}

fn lost(what: &str, picture: bool) -> Value {
    json!([{"layer": "soft", "what": what, "picture": picture}])
}

#[test]
fn a_blurred_layer_is_a_picture_the_engine_draws_or_stays_sharp_without_it() {
    let blur = json!({"blur": {"kind": "layer", "radius": 8.0}});
    let inside = soft(blur.clone(), true);
    assert_eq!(inside["losses"], lost("blur", true));
    let found = of_layer(&inside, "soft").1;
    assert_eq!(found["t"], "image");
    assert_eq!(found["src"], json!({"picture": 0}));
    // The blur reaches beyond the box on every side.
    let rect = |i: usize| found["rect"][i].as_f64().unwrap();
    assert!(
        rect(0) < 20.0 && rect(1) < 20.0 && rect(2) > 50.0 && rect(3) > 50.0,
        "{found}"
    );
    let without = soft(blur, false);
    assert_eq!(without["losses"], lost("blur", false));
    assert_eq!(of_layer(&without, "soft").1["t"], "path");
    assert_eq!(without["pictures"], json!([]));
}

#[test]
fn a_background_blur_is_a_picture_of_what_lies_under_cut_to_the_layer() {
    let scene = soft(json!({"blur": {"kind": "background", "radius": 8.0}}), true);
    assert_eq!(scene["losses"], lost("background blur", true));
    let found: Vec<_> = shapes(&scene)
        .into_iter()
        .filter(|(_, shape)| shape["layer"] == "soft")
        .collect();
    assert_eq!(found.len(), 2, "{scene}");
    assert_eq!(found[0].1["t"], "image");
    assert_eq!(found[0].0.last().unwrap(), "M20 20L70 20L70 70L20 70Z");
    assert_eq!(found[1].1["t"], "path");
}

#[test]
fn an_angular_gradient_is_a_picture_of_that_fill() {
    let fill = json!({"id": "g", "visible": true, "opacity": 1.0, "blend": "normal", "paint": {
        "kind": "gradient", "gradient": {"kind": "angular", "cx": 0.5, "cy": 0.5, "rotation": 0.0,
            "stops": [{"id": "a", "offset": 0.0, "color": {"r": 255, "g": 0, "b": 0, "a": 255}},
                {"id": "b", "offset": 1.0, "color": {"r": 0, "g": 0, "b": 255, "a": 255}}]}}});
    let scene = soft(json!({"fills": [fill.clone()]}), true);
    assert_eq!(scene["losses"], lost("angular gradient", true));
    let (found, clip) = image(&scene);
    assert_eq!(clip, "M20 20L70 20L70 70L20 70Z");
    assert_eq!(found["rect"], json!([20.0, 20.0, 50.0, 50.0]));
    let without = soft(json!({"fills": [fill]}), false);
    assert_eq!(without["losses"], lost("angular gradient", false));
}

fn stroke(align: &str, thickness: f32, extra: Value) -> Value {
    let mut stroke = json!({"id": "s", "visible": true, "thickness": thickness, "align": align,
        "cap": "butt", "join": "miter", "dash": [], "color": {"r": 0, "g": 0, "b": 255, "a": 255}});
    for (key, value) in extra.as_object().unwrap() {
        stroke[key] = value.clone();
    }
    stroke
}

/// A layer `box` at 10,10, 50 x 30, with this surface and no colour of its own.
fn surfaced(surface: Value) -> Value {
    let layer = node(
        "box",
        "rect",
        "root",
        [10.0, 10.0, 50.0, 30.0],
        json!("none"),
    );
    scene(&page(vec![with(layer, "surface", surface)]))
}

/// The shapes of layer `box`, bottom first.
fn parts(scene: &Value) -> Vec<Value> {
    shapes(scene)
        .into_iter()
        .filter(|(_, shape)| shape["layer"] == "box")
        .map(|(_, shape)| shape)
        .collect()
}

/// Every group of the scene.
fn groups(scene: &Value) -> Vec<Value> {
    fn walk(nodes: &Value, out: &mut Vec<Value>) {
        for node in nodes.as_array().unwrap() {
            if node["t"] == "group" {
                out.push(node.clone());
                walk(&node["c"], out);
            }
        }
    }
    let mut out = Vec::new();
    walk(&scene["nodes"], &mut out);
    out
}

const BOX: &str = "M10 10L60 10L60 40L10 40Z";

#[test]
fn an_inner_stroke_is_the_ring_between_two_outlines() {
    let scene = surfaced(json!({"strokes": [stroke("inner", 4.0, json!({}))]}));
    let ring = &parts(&scene)[0];
    assert_eq!(ring["d"], format!("{BOX}M14 14L56 14L56 36L14 36Z"));
    assert_eq!(ring["evenodd"], true);
    assert_eq!(ring["fill"]["rgb"], json!([0, 0, 255]));
    assert_eq!(scene["losses"], json!([]));
}

#[test]
fn an_outer_stroke_has_round_or_cut_corners_as_its_join_says() {
    let round = surfaced(json!({"strokes": [stroke("outer", 4.0, json!({"join": "round"}))]}));
    let d = parts(&round)[0]["d"].as_str().unwrap().to_string();
    assert_eq!(d.matches('C').count(), 4, "{d}");
    let bevel = surfaced(json!({"strokes": [stroke("outer", 4.0, json!({"join": "bevel"}))]}));
    assert_eq!(
        parts(&bevel)[0]["d"],
        format!("M10 6L60 6L64 10L64 40L60 44L10 44L6 40L6 10Z{BOX}")
    );
    let miter = surfaced(json!({"strokes": [stroke("outer", 4.0, json!({}))]}));
    assert_eq!(parts(&miter)[0]["d"], format!("M6 6L64 6L64 44L6 44Z{BOX}"));
}

#[test]
fn an_outer_stroke_of_a_box_that_hides_it_lies_under_the_box_as_one_shape() {
    let scene = surfaced(json!({"fills": [white_fill(255)],
        "strokes": [stroke("outer", 4.0, json!({}))]}));
    let found = parts(&scene);
    assert_eq!(found[0]["d"], "M6 6L64 6L64 44L6 44Z");
    assert!(found[0].get("evenodd").is_none());
    assert_eq!(found[1]["d"], BOX);
    // A see-through fill, or a line in pieces, keeps the ring on top.
    for surface in [
        json!({"fills": [white_fill(100)], "strokes": [stroke("outer", 4.0, json!({}))]}),
        json!({"fills": [white_fill(255)],
            "strokes": [stroke("outer", 4.0, json!({"dash": [6.0, 4.0]}))]}),
    ] {
        let scene = surfaced(surface);
        assert_eq!(parts(&scene)[0]["d"], BOX, "{scene}");
    }
}

#[test]
fn dashes_are_the_pieces_of_the_painter() {
    let dashed =
        surfaced(json!({"strokes": [stroke("center", 2.0, json!({"dash": [10.0, 5.0]}))]}));
    let ring = &parts(&dashed)[0];
    let d = ring["d"].as_str().unwrap();
    assert!(d.matches('M').count() >= 10, "{d}");
    assert!(ring.get("evenodd").is_none());
    assert_eq!(dashed["losses"], json!([]));
}

#[test]
fn a_stroke_of_one_side_covers_that_side_only() {
    let top = surfaced(json!({"strokes": [stroke("inner", 4.0, json!({"sides": ["top"]}))]}));
    let d = parts(&top)[0]["d"].as_str().unwrap().to_string();
    // The box and, turning the other way, what of it lies 4 px below the top.
    assert_eq!(d, format!("{BOX}M10 40L60 40L60 14L10 14Z"));
}

#[test]
fn a_gradient_stroke_is_spread_over_the_box_and_what_lies_outside_it() {
    let paint = json!({"kind": "gradient", "gradient": {"kind": "linear", "x0": 0.0, "y0": 0.0,
        "x1": 1.0, "y1": 0.0, "stops": [
            {"id": "a", "offset": 0.0, "color": {"r": 255, "g": 0, "b": 0, "a": 255}},
            {"id": "b", "offset": 1.0, "color": {"r": 0, "g": 0, "b": 255, "a": 255}}]}});
    let scene = surfaced(json!({"strokes": [stroke("outer", 4.0, json!({"paint": paint}))]}));
    let fill = &parts(&scene)[0]["fill"];
    assert_eq!(fill["matrix"], json!([58.0, 0.0, 0.0, 38.0, 6.0, 6.0]));
}

fn shadow(kind: &str, blur: f32, extra: Value) -> Value {
    let mut shadow = json!({"id": "h", "visible": true, "kind": kind, "blur": blur, "spread": 0.0,
        "offset_x": 5.0, "offset_y": 5.0, "color": {"r": 0, "g": 0, "b": 0, "a": 128}});
    for (key, value) in extra.as_object().unwrap() {
        shadow[key] = value.clone();
    }
    shadow
}

fn white_fill(alpha: u8) -> Value {
    json!({"id": "f", "visible": true, "opacity": 1.0, "blend": "normal",
        "paint": {"kind": "solid", "color": {"r": 255, "g": 255, "b": 255, "a": alpha}}})
}

#[test]
fn a_hard_shadow_under_an_opaque_box_is_its_outline_moved() {
    let scene =
        surfaced(json!({"fills": [white_fill(255)], "shadows": [shadow("outer", 0.0, json!({}))]}));
    let found = parts(&scene);
    assert_eq!(found[0]["d"], "M15 15L65 15L65 45L15 45Z");
    assert_eq!(found[0]["fill"]["a"], 128);
    assert_eq!(found[1]["d"], BOX);
    assert!(
        groups(&scene)
            .iter()
            .all(|g| g.get("mask").is_none() && g.get("blur").is_none())
    );
    assert_eq!(scene["losses"], json!([]));
}

#[test]
fn a_soft_shadow_of_a_see_through_box_is_blurred_and_stays_outside_it() {
    let scene =
        surfaced(json!({"fills": [white_fill(100)], "shadows": [shadow("outer", 8.0, json!({}))]}));
    let all = groups(&scene);
    let outside = all.iter().find(|g| g.get("mask").is_some()).unwrap();
    assert_eq!(outside["mask"]["kind"], "outside");
    assert_eq!(outside["mask"]["c"][0]["d"], BOX);
    assert_eq!(outside["c"][0]["blur"], 4.0);
}

#[test]
fn a_shadow_behind_lies_under_the_whole_box() {
    let scene = surfaced(json!({"fills": [white_fill(100)],
        "shadows": [shadow("outer", 0.0, json!({"behind": true}))]}));
    assert_eq!(parts(&scene).len(), 2);
    assert!(groups(&scene).iter().all(|g| g.get("mask").is_none()));
}

#[test]
fn an_inner_shadow_is_what_lies_around_the_moved_outline_cut_to_the_box() {
    let scene =
        surfaced(json!({"fills": [white_fill(255)], "shadows": [shadow("inner", 8.0, json!({}))]}));
    let all = groups(&scene);
    let cut = all
        .iter()
        .find(|g| g["clip"] == BOX && g["c"][0]["blur"] == 4.0)
        .unwrap();
    let ink = &cut["c"][0]["c"][0];
    assert_eq!(ink["evenodd"], true);
    assert!(
        ink["d"]
            .as_str()
            .unwrap()
            .ends_with("M15 15L65 15L65 45L15 45Z"),
        "{ink}"
    );
    let found = parts(&scene);
    assert_eq!(found[0]["d"], BOX, "the fill lies under the inner shadow");
}

/// The options of a format that has no blur, such as PDF.
fn unblurred(pictures: bool) -> VectorOptions {
    VectorOptions {
        pictures,
        soft_pictures: true,
        ..VectorOptions::default()
    }
}

fn red_shadow(kind: &str) -> Value {
    shadow(
        kind,
        8.0,
        json!({"color": {"r": 255, "g": 0, "b": 0, "a": 128}}),
    )
}

fn without_blur(surface: Value, pictures: bool) -> Value {
    let layer = node(
        "box",
        "rect",
        "root",
        [10.0, 10.0, 50.0, 30.0],
        json!("none"),
    );
    written(
        &page(vec![with(layer, "surface", surface)]),
        &unblurred(pictures),
    )
}

/// How far the picture of an image shape covers the page point `x, y`. Every pixel of it that has
/// ink is red: the shadow is alone in it.
fn covered(scene: &Value, shape: &Value, x: f64, y: f64) -> u8 {
    let at = shape["src"]["picture"].as_u64().unwrap() as usize;
    let bitmap = pixels(scene, at);
    for pixel in bitmap.rgba.chunks(4) {
        assert!(
            pixel[3] == 0 || pixel[..3] == [255, 0, 0],
            "{pixel:?} is not the shadow"
        );
    }
    let rect = |i: usize| shape["rect"][i].as_f64().unwrap();
    let px = ((x - rect(0)) / rect(2) * f64::from(bitmap.width)).floor();
    let py = ((y - rect(1)) / rect(3) * f64::from(bitmap.height)).floor();
    if px < 0.0 || py < 0.0 || px >= f64::from(bitmap.width) || py >= f64::from(bitmap.height) {
        return 0;
    }
    bitmap.rgba[(py as usize * bitmap.width as usize + px as usize) * 4 + 3]
}

fn no_blur(scene: &Value) {
    assert!(
        groups(scene).iter().all(|g| g.get("blur").is_none()),
        "{scene}"
    );
}

#[test]
fn without_a_blur_a_soft_drop_shadow_is_a_picture_of_the_shadow_alone() {
    let scene = without_blur(
        json!({"fills": [white_fill(100)], "shadows": [red_shadow("outer")]}),
        true,
    );
    no_blur(&scene);
    assert_eq!(
        scene["losses"],
        json!([{"layer": "box", "what": "soft shadow", "picture": true}])
    );
    let found = parts(&scene);
    assert_eq!(found[0]["t"], "image", "{scene}");
    assert_eq!(found[1]["d"], BOX);
    // Nothing under a box that shows it, ink beside it.
    assert_eq!(covered(&scene, &found[0], 35.0, 25.0), 0);
    assert!(covered(&scene, &found[0], 61.0, 42.0) > 20, "{scene}");
    // Under a box that hides it the whole shadow is there, as the shapes have it.
    let scene = without_blur(
        json!({"fills": [white_fill(255)], "shadows": [red_shadow("outer")]}),
        true,
    );
    assert!(covered(&scene, &parts(&scene)[0], 35.0, 25.0) > 100);
}

#[test]
fn without_a_blur_a_soft_inner_shadow_is_a_picture_over_the_fill() {
    let scene = without_blur(
        json!({"fills": [white_fill(255)], "shadows": [red_shadow("inner")]}),
        true,
    );
    no_blur(&scene);
    let found = parts(&scene);
    assert_eq!(found[0]["d"], BOX);
    assert_eq!(found[1]["t"], "image", "{scene}");
    assert!(covered(&scene, &found[1], 11.0, 25.0) > 40, "{scene}");
    // Far from the moved outline the blur is all but gone.
    assert!(covered(&scene, &found[1], 35.0, 35.0) < 3, "{scene}");
    assert_eq!(covered(&scene, &found[1], 8.0, 25.0), 0);
}

#[test]
fn without_a_blur_and_without_pictures_a_soft_shadow_is_left_out_and_named() {
    let scene = without_blur(
        json!({"fills": [white_fill(255)],
            "shadows": [red_shadow("outer"), red_shadow("inner")]}),
        false,
    );
    no_blur(&scene);
    assert_eq!(
        scene["losses"],
        json!([{"layer": "box", "what": "soft shadow", "picture": false}])
    );
    assert_eq!(scene["pictures"], json!([]));
    assert_eq!(parts(&scene).len(), 1);
    // A hard shadow needs no blur.
    let scene = without_blur(json!({"shadows": [shadow("outer", 0.0, json!({}))]}), true);
    assert_eq!(scene["losses"], json!([]));
    assert_eq!(parts(&scene)[0]["t"], "path");
}

#[test]
fn without_a_blur_the_soft_shadows_of_letters_are_pictures_of_the_shadows_alone() {
    let mut layer = node(
        "word",
        "text",
        "root",
        [5.0, 5.0, 90.0, 60.0],
        paint([0, 0, 0, 255]),
    );
    layer["text"] = json!({"characters": "og", "font_size": 32.0, "font_id": "inter-regular-4.0"});
    for (kind, first) in [("outer", "image"), ("inner", "path")] {
        layer["surface"] = json!({"on_content": true, "shadows": [red_shadow(kind)]});
        let scene = written(&page(vec![layer.clone()]), &unblurred(true));
        no_blur(&scene);
        assert_eq!(
            scene["losses"],
            json!([{"layer": "word", "what": "soft shadow", "picture": true}])
        );
        let all: Vec<_> = shapes(&scene)
            .into_iter()
            .filter(|(_, shape)| shape["layer"] == "word")
            .collect();
        let found = &all
            .iter()
            .find(|(_, shape)| shape["t"] == "image")
            .unwrap()
            .1;
        assert_eq!(all[0].1["t"], first, "{scene}");
        let rect = |i: usize| found["rect"][i].as_f64().unwrap();
        let inked = (0..400_u32).any(|n| {
            let x = rect(0) + rect(2) * f64::from(n % 20) / 20.0;
            let y = rect(1) + rect(3) * f64::from(n / 20) / 20.0;
            covered(&scene, found, x, y) > 0
        });
        assert!(inked, "{scene}");
        // The inner shadow stays on the letters.
        let masked = alpha_mask_shapes(&scene);
        assert_eq!(!masked.is_empty(), kind == "inner", "{scene}");
    }
}

/// A browser blurs its own way and the painter blurs a path on a coarse grid from 8 px of standard
/// deviation on, so the soft shadows of a path are the engine's pictures of them.
#[test]
fn a_soft_shadow_of_a_path_is_a_picture_of_the_shadow_alone_where_a_browser_shows_the_file() {
    let mut layer = node(
        "box",
        "rect",
        "root",
        [10.0, 10.0, 30.0, 30.0],
        json!("none"),
    );
    let surface = |kind: &str| {
        json!({"curves": triangle(), "fills": [{"id": "f", "visible": true, "opacity": 1.0,
            "blend": "normal", "paint": {"kind": "solid", "color": {"r": 0, "g": 0, "b": 0, "a": 255}}}],
            "shadows": [red_shadow(kind)]})
    };
    for kind in ["outer", "inner"] {
        layer["surface"] = surface(kind);
        let scene = written(&page(vec![layer.clone()]), &shown_at(2.0, &[]));
        no_blur(&scene);
        assert_eq!(
            scene["losses"],
            json!([{"layer": "box", "what": "soft shadow", "picture": true}])
        );
        let all = shapes(&scene);
        let found = &all
            .iter()
            .find(|(_, shape)| shape["t"] == "image")
            .unwrap()
            .1;
        let rect = |i: usize| found["rect"][i].as_f64().unwrap();
        let alpha = |x: f64, y: f64| covered(&scene, found, x, y);
        // Inside the triangle, along its top side: nothing of a drop shadow, which lies beside it.
        let (inside_x, inside_y) = (32.0, 14.0);
        if kind == "outer" {
            assert_eq!(alpha(inside_x, inside_y), 0, "{scene}");
            assert!(alpha_mask_shapes(&scene).is_empty(), "{scene}");
        } else {
            assert!(!alpha_mask_shapes(&scene).is_empty(), "{scene}");
        }
        let inked = (0..400_u32).any(|n| {
            alpha(
                rect(0) + rect(2) * f64::from(n % 20) / 20.0,
                rect(1) + rect(3) * f64::from(n / 20) / 20.0,
            ) > 0
        });
        assert!(inked, "{scene}");
    }
    // Without pictures the blur of the file stands in for it, and nothing is lost.
    layer["surface"] = surface("outer");
    let without = VectorOptions {
        pictures: false,
        ..shown_at(2.0, &[])
    };
    let scene = written(&page(vec![layer]), &without);
    assert_eq!(scene["losses"], json!([]));
    assert_eq!(scene["pictures"], json!([]));
}

fn curve(id: &str, p: [f32; 8]) -> Value {
    let at = |i: usize| json!({"x": p[i], "y": p[i + 1]});
    json!({"id": id, "p0": at(0), "c1": at(2), "c2": at(4), "p1": at(6)})
}

/// A closed triangle of straight curves in the layer `box` (10,10).
fn triangle() -> Value {
    json!([
        curve("a", [0.0, 0.0, 10.0, 0.0, 20.0, 0.0, 30.0, 0.0]),
        curve("b", [30.0, 0.0, 30.0, 10.0, 30.0, 20.0, 30.0, 30.0]),
        curve("c", [30.0, 30.0, 20.0, 20.0, 10.0, 10.0, 0.0, 0.0]),
    ])
}

const TRIANGLE: &str = "M10 10C20 10 30 10 40 10C40 20 40 30 40 40C30 30 20 20 10 10Z";

#[test]
fn an_open_curve_is_one_stroked_curve_and_no_box() {
    let scene = surfaced(json!({
        "curves": [curve("a", [0.0, 20.0, 10.0, 0.0, 30.0, 40.0, 40.0, 20.0])],
        "strokes": [stroke("center", 2.0, json!({"cap": "round"}))]}));
    let found = parts(&scene);
    assert_eq!(found.len(), 1, "{found:?}");
    assert_eq!(found[0]["d"], "M10 30C20 10 40 50 50 30");
    assert_eq!(
        found[0]["stroke"],
        json!({"width": 2.0, "cap": "round", "join": "miter"})
    );
    assert_eq!(scene["losses"], json!([]));
}

#[test]
fn a_closed_path_is_filled_and_an_inner_stroke_is_cut_to_it() {
    let scene = surfaced(json!({"curves": triangle(), "fills": [white_fill(255)],
        "strokes": [stroke("inner", 3.0, json!({}))]}));
    let found = parts(&scene);
    assert_eq!(found[0]["d"], TRIANGLE);
    assert!(found[0].get("stroke").is_none());
    assert_eq!(found[1]["stroke"]["width"], 6.0);
    let cut = groups(&scene).into_iter().find(|g| g["clip"] == TRIANGLE);
    assert!(cut.is_some(), "{scene}");
}

#[test]
fn a_dashed_path_is_the_pieces_of_the_painter() {
    let scene = surfaced(json!({"curves": triangle(),
        "strokes": [stroke("center", 2.0, json!({"dash": [6.0, 4.0]}))]}));
    let found = parts(&scene);
    assert!(found[0].get("stroke").is_none());
    assert!(
        found[0]["d"].as_str().unwrap().matches('M').count() >= 10,
        "{found:?}"
    );
}

#[test]
fn a_region_of_a_network_is_filled_and_an_edge_outside_it_stroked() {
    let corner = |id: &str, x: f32, y: f32| json!({"id": id, "x": x, "y": y});
    let edge = |id: &str, a: &str, b: &str| json!({"id": id, "a": a, "b": b});
    let network = json!({
        "vertices": [corner("1", 0.0, 0.0), corner("2", 30.0, 0.0), corner("3", 30.0, 30.0),
            corner("4", 50.0, 30.0)],
        "edges": [edge("e", "1", "2"), edge("f", "2", "3"), edge("g", "3", "1"), edge("h", "3", "4")],
        "regions": [{"id": "r", "edge_ids": ["e", "f", "g"], "open": false}]});
    let scene = surfaced(json!({"network": network, "fills": [white_fill(255)],
        "strokes": [stroke("center", 2.0, json!({}))]}));
    let found = parts(&scene);
    assert_eq!(found[0]["d"], "M10 10L40 10L40 40Z");
    assert_eq!(found[1]["d"], "M40 40L60 40M10 10L40 10L40 40Z");
}

#[test]
fn the_shadow_of_a_path_is_its_shape_moved_at_one_strength_and_only_beside_it() {
    let scene = surfaced(json!({"curves": triangle(), "fills": [white_fill(100)],
        "strokes": [stroke("center", 2.0, json!({}))], "shadows": [shadow("outer", 8.0, json!({}))]}));
    let all = groups(&scene);
    let outside = all.iter().find(|g| g["mask"]["kind"] == "outside").unwrap();
    assert_eq!(outside["opacity"], 0.502);
    assert_eq!(outside["mask"]["c"][0]["d"], TRIANGLE);
    let moved = "M15 15C25 15 35 15 45 15C45 25 45 35 45 45C35 35 25 25 15 15Z";
    // The painter blurs the shadow of a path, so the shape is blurred as one.
    assert_eq!(outside["c"][0]["blur"], 4.0);
    let cast = &outside["c"][0]["c"][0];
    assert_eq!(cast["c"][0]["d"], moved);
    assert_eq!(
        cast["c"][0]["fill"],
        json!({"k": "solid", "rgb": [0, 0, 0], "a": 255})
    );
    assert_eq!(cast["c"][1]["stroke"]["width"], 2.0);
}

#[test]
fn the_shadow_of_a_path_without_blur_is_hard() {
    let scene = surfaced(json!({"curves": triangle(), "fills": [white_fill(255)],
        "shadows": [shadow("outer", 0.0, json!({}))]}));
    assert!(groups(&scene).iter().all(|g| g.get("blur").is_none()));
}

#[test]
fn a_gradient_of_a_turned_path_lies_over_the_box_from_before_the_turn_as_painted() {
    let mut layer = node(
        "box",
        "rect",
        "root",
        [20.0, 20.0, 40.0, 20.0],
        json!("none"),
    );
    layer["geometry"]["rotation"] = 90.0.into();
    layer["surface"] = json!({"curves": triangle(), "fills": [{"id": "g", "visible": true,
        "opacity": 1.0, "blend": "normal", "paint": {"kind": "gradient", "gradient": {
            "kind": "linear", "x0": 0.0, "y0": 0.0, "x1": 1.0, "y1": 0.0, "stops": [
                {"id": "a", "offset": 0.0, "color": {"r": 255, "g": 0, "b": 0, "a": 255}},
                {"id": "b", "offset": 1.0, "color": {"r": 0, "g": 0, "b": 255, "a": 255}}]}}}]});
    let scene = scene(&page(vec![layer]));
    let found = parts(&scene);
    assert_eq!(
        found[0]["fill"]["matrix"],
        json!([40.0, 0.0, 0.0, 20.0, 20.0, 20.0])
    );
    // Turned about the middle of the box, 40,30.
    assert!(
        found[0]["d"].as_str().unwrap().starts_with("M50 10C"),
        "{found:?}"
    );
}

/// `box` (10,10) with `surface`, over two see-through layers `a` and `b` that it can use.
fn using(surface: Value) -> Value {
    let a = node(
        "a",
        "rect",
        "root",
        [10.0, 10.0, 30.0, 30.0],
        paint([200, 0, 0, 128]),
    );
    let b = node(
        "b",
        "ellipse",
        "root",
        [30.0, 10.0, 30.0, 30.0],
        paint([0, 200, 0, 255]),
    );
    let layer = node(
        "box",
        "rect",
        "root",
        [10.0, 10.0, 50.0, 30.0],
        paint([1, 2, 3, 255]),
    );
    scene(&page(vec![a, b, with(layer, "surface", surface)]))
}

fn masks(scene: &Value) -> Vec<Value> {
    groups(scene)
        .into_iter()
        .filter(|g| g.get("mask").is_some())
        .collect()
}

#[test]
fn an_alpha_mask_keeps_how_see_through_its_layer_is_and_a_vector_mask_does_not() {
    for (kind, alpha) in [("alpha", 128), ("vector", 255)] {
        let scene = using(json!({"mask": {"kind": kind, "mask_id": "a"}}));
        let found = masks(&scene);
        assert_eq!(found.len(), 1, "{scene}");
        assert_eq!(found[0]["mask"]["kind"], "alpha");
        assert_eq!(found[0]["mask"]["c"][0]["layer"], "a");
        assert_eq!(found[0]["mask"]["c"][0]["fill"]["a"], alpha, "{kind}");
        assert_eq!(found[0]["c"][0]["layer"], "box");
        assert!(
            shapes(&scene).iter().all(|(_, s)| s["layer"] != "a"),
            "{scene}"
        );
        assert_eq!(scene["losses"], json!([]));
    }
}

/// A group `box` (10,10) that combines its see-through layer `a` and its layer `b`.
fn boolean(op: &str) -> Value {
    let group = node(
        "box",
        "group",
        "root",
        [10.0, 10.0, 50.0, 30.0],
        paint([1, 2, 3, 255]),
    );
    let group = with(
        group,
        "surface",
        json!({"boolean": {"op": op, "argument_ids": ["a", "b"]}}),
    );
    let a = node(
        "a",
        "rect",
        "box",
        [0.0, 0.0, 30.0, 30.0],
        paint([200, 0, 0, 128]),
    );
    let b = node(
        "b",
        "ellipse",
        "box",
        [20.0, 0.0, 30.0, 30.0],
        paint([0, 200, 0, 255]),
    );
    scene(&page(vec![group, a, b]))
}

/// The layers a mask is drawn with, all opaque.
fn drawn_with(group: &Value) -> Vec<String> {
    group["mask"]["c"]
        .as_array()
        .unwrap()
        .iter()
        .map(|shape| {
            assert_eq!(shape["fill"]["a"], 255, "{shape}");
            shape["layer"].as_str().unwrap().to_string()
        })
        .collect()
}

#[test]
fn a_boolean_shape_is_its_colours_seen_through_masks_of_its_arguments() {
    let union = boolean("union");
    let outer = &masks(&union)[0];
    assert_eq!(outer["mask"]["kind"], "alpha");
    assert_eq!(drawn_with(outer), ["a", "b"]);
    // The colour of the layer covers its box; the arguments show only outside it.
    let content = outer["c"].as_array().unwrap();
    assert_eq!(content.last().unwrap()["layer"], "box");
    assert_eq!(union["losses"], json!([]));

    let subtract = boolean("subtract");
    let found = masks(&subtract);
    assert_eq!(found[0]["mask"]["kind"], "alpha");
    assert_eq!(drawn_with(&found[0]), ["a"]);
    assert_eq!(found[1]["mask"]["kind"], "outside");
    assert_eq!(drawn_with(&found[1]), ["b"]);

    let intersect = boolean("intersect");
    let found = masks(&intersect);
    assert_eq!(drawn_with(&found[0]), ["a"]);
    assert_eq!(drawn_with(&found[1]), ["b"]);

    let xor = boolean("xor");
    // One of the two without the other, and the other without the one.
    let odd = masks(&xor)[0]["mask"]["c"].clone();
    let odd = odd.as_array().unwrap();
    assert_eq!(odd.len(), 2, "{xor}");
    assert_eq!(drawn_with(&odd[0]), ["b"]);
    assert_eq!(odd[0]["c"][0]["layer"], "a");
    assert_eq!(drawn_with(&odd[1]), ["a"]);
    assert_eq!(odd[1]["c"][0]["layer"], "b");
    assert_eq!(xor["losses"], json!([]));
}

fn fill(id: &str, blend: &str) -> Value {
    json!({"id": id, "visible": true, "opacity": 1.0, "blend": blend,
        "paint": {"kind": "solid", "color": {"r": 100, "g": 150, "b": 200, "a": 255}}})
}

#[test]
fn a_fill_that_blends_does_so_with_the_fills_below_only() {
    let scene = surfaced(json!({"fills": [fill("f", "normal"), fill("g", "multiply")]}));
    let own = groups(&scene)
        .into_iter()
        .find(|g| g["isolate"] == true)
        .unwrap();
    assert_eq!(own["c"][0]["layer"], "box");
    assert_eq!(own["c"][1]["blend"], "multiply");
    assert_eq!(scene["losses"], json!([]));
    // Without a fill below, multiply draws nothing, as the painter has it.
    let alone = surfaced(json!({"fills": [fill("g", "multiply")]}));
    assert!(parts(&alone).is_empty(), "{alone}");
}

#[test]
fn a_blend_inside_a_group_with_opacity_stays_inside_the_group() {
    let mut frame = node(
        "frame",
        "frame",
        "root",
        [0.0, 0.0, 100.0, 100.0],
        paint([9, 9, 9, 255]),
    );
    frame["opacity"] = 0.5.into();
    let child = with(
        node(
            "child",
            "rect",
            "frame",
            [10.0, 10.0, 20.0, 20.0],
            paint([200, 100, 0, 255]),
        ),
        "surface",
        json!({"blend": {"mode": "screen", "isolated": false}}),
    );
    let scene = scene(&page(vec![frame, child]));
    let faded = groups(&scene)
        .into_iter()
        .find(|g| g["opacity"] == 0.5)
        .unwrap();
    let inner = faded.to_string();
    assert!(inner.contains(r#""blend":"screen""#), "{inner}");
}

/// A layer `box` at 10,10, 50 x 30, filled with a 4 x 2 picture, written with `kept` as originals.
fn pictured(id: &str, extra: Value, adjust: Value, kept: bool) -> Value {
    lh_render::assets::register_rgba(id, 4, 2, vec![200; 32]).unwrap();
    let mut paint = json!({"kind": "image", "asset_ref": id, "status": "ok"});
    for (key, value) in extra.as_object().unwrap() {
        paint[key] = value.clone();
    }
    let mut surface = json!({"fills": [{"id": "f", "visible": true, "opacity": 0.5,
        "blend": "normal", "paint": paint}]});
    if !adjust.is_null() {
        surface["image_adjust"] = adjust;
    }
    let layer = node(
        "box",
        "rect",
        "root",
        [10.0, 10.0, 50.0, 30.0],
        json!("none"),
    );
    let options = VectorOptions {
        originals: kept.then(|| id.to_string()).into_iter().collect(),
        ..VectorOptions::default()
    };
    written(&page(vec![with(layer, "surface", surface)]), &options)
}

/// The picture inside layer `box` and the clip around it.
fn image(scene: &Value) -> (Value, String) {
    let cut = groups(scene)
        .into_iter()
        .find(|g| g["c"][0]["t"] == "image")
        .unwrap_or_else(|| panic!("{scene}"));
    (
        cut["c"][0].clone(),
        cut["clip"].as_str().unwrap().to_string(),
    )
}

#[test]
fn a_picture_fill_is_the_stored_picture_placed_as_its_mode_says() {
    let (found, clip) = image(&pictured("vec-cover", json!({}), Value::Null, true));
    assert_eq!(clip, BOX);
    assert_eq!(found["src"], json!({"asset": "vec-cover"}));
    let placed = |found: &Value| [0, 1, 2, 3].map(|i| found["rect"][i].as_f64().unwrap());
    assert_eq!(placed(&found), [5.0, 10.0, 60.0, 30.0]);
    assert_eq!(found["opacity"], 0.5);
    let fit = image(&pictured(
        "vec-fit",
        json!({"scale_mode": "fit"}),
        Value::Null,
        true,
    ))
    .0;
    assert_eq!(placed(&fit), [10.0, 12.5, 50.0, 25.0]);
    let tile = json!({"scale_mode": "tile", "tile_scale": 2.0});
    let tile = image(&pictured("vec-tile", tile, Value::Null, true)).0;
    assert_eq!(placed(&tile), [10.0, 10.0, 8.0, 4.0]);
    assert_eq!(tile["tile"], true);
}

#[test]
fn a_picture_the_stored_bytes_would_not_show_is_made_by_the_engine() {
    let adjust = json!({"exposure": 0.5, "saturation": 0.0, "contrast": 0.0, "decode": "ok"});
    for (id, adjust, kept) in [
        ("vec-made", Value::Null, false),
        ("vec-adjusted", adjust, true),
    ] {
        let scene = pictured(id, json!({}), adjust, kept);
        assert_eq!(image(&scene).0["src"], json!({"picture": 0}), "{id}");
        let png = scene["pictures"][0].as_str().unwrap();
        assert!(png.starts_with("iVBORw0KGgo"), "{png}");
    }
}

#[test]
fn the_picture_of_an_image_layer_lies_over_its_box() {
    lh_render::assets::register_rgba("vec-layer", 4, 2, vec![90; 32]).unwrap();
    let layer = with(
        node(
            "box",
            "image",
            "root",
            [10.0, 10.0, 50.0, 30.0],
            json!("none"),
        ),
        "asset_ref",
        "vec-layer".into(),
    );
    let (found, _) = image(&scene(&page(vec![layer])));
    assert_eq!(found["rect"], json!([10.0, 10.0, 50.0, 30.0]));
}

/// A text layer `word` whose fills and strokes are drawn on its letters.
fn lettered(surface: Value) -> Value {
    let mut layer = node(
        "word",
        "text",
        "root",
        [5.0, 5.0, 90.0, 60.0],
        paint([0, 0, 0, 255]),
    );
    layer["text"] = json!({"characters": "og", "font_size": 32.0, "font_id": "inter-regular-4.0"});
    let mut own = json!({"on_content": true});
    for (key, value) in surface.as_object().unwrap() {
        own[key] = value.clone();
    }
    layer["surface"] = own;
    scene(&page(vec![layer]))
}

fn words(scene: &Value) -> Vec<Value> {
    shapes(scene)
        .into_iter()
        .filter(|(_, shape)| shape["layer"] == "word")
        .map(|(_, shape)| shape)
        .collect()
}

#[test]
fn fills_and_strokes_on_letters_follow_the_curves_of_the_font() {
    let scene = lettered(json!({"fills": [fill("f", "normal")],
        "strokes": [stroke("center", 2.0, json!({}))]}));
    let found = words(&scene);
    // The fill hides the colour of the text, so only it is painted; then the line along the letters.
    assert_eq!(found.len(), 2, "{scene}");
    assert_eq!(found[0]["fill"]["rgb"], json!([100, 150, 200]));
    assert!(found[0]["d"].as_str().unwrap().matches('Q').count() > 20);
    assert_eq!(found[1]["stroke"]["width"], 2.0);
    assert_eq!(scene["losses"], json!([]));
}

fn see_through(id: &str) -> Value {
    let mut fill = fill(id, "normal");
    fill["opacity"] = 0.5.into();
    fill
}

#[test]
fn paints_on_letters_that_show_through_each_other_are_cut_to_the_letters_once() {
    let scene = lettered(json!({"fills": [see_through("f")]}));
    let found = words(&scene);
    assert_eq!(found.len(), 2, "{scene}");
    // Both paint all of the page; the group around them is cut to the letters.
    for shape in &found {
        assert_eq!(shape["d"], "M0 0L100 0L100 100L0 100Z");
    }
    let cut = groups(&scene)
        .into_iter()
        .find(|g| g["isolate"] == true)
        .unwrap();
    assert!(
        cut["clip"].as_str().unwrap().matches('Q').count() > 20,
        "{cut}"
    );
    assert_eq!(cut["c"].as_array().unwrap().len(), 2);
}

#[test]
fn an_outer_line_of_letters_that_hide_it_lies_under_them() {
    let scene = lettered(json!({"strokes": [stroke("outer", 2.0, json!({}))]}));
    let found = words(&scene);
    assert_eq!(found[0]["stroke"]["width"], 4.0);
    assert_eq!(found[1]["fill"]["rgb"], json!([0, 0, 0]));
    assert!(masks(&scene).is_empty(), "{scene}");
    // Letters that show what is under them keep the line outside.
    let scene = lettered(json!({"fills": [], "strokes": [stroke("outer", 2.0, json!({}))]}));
    assert!(masks(&scene).is_empty(), "{scene}");
}

#[test]
fn an_inner_line_of_letters_is_cut_with_their_paint() {
    let scene = lettered(json!({"strokes": [stroke("inner", 2.0, json!({}))]}));
    let cut = groups(&scene)
        .into_iter()
        .find(|g| g["isolate"] == true)
        .unwrap();
    assert_eq!(cut["c"].as_array().unwrap().len(), 2, "{scene}");
    assert_eq!(cut["c"][1]["stroke"]["width"], 4.0);
}

#[test]
fn a_shadow_of_letters_is_their_painted_shape_moved_and_blurred() {
    let scene = lettered(json!({"shadows": [shadow("outer", 6.0, json!({}))]}));
    let all = groups(&scene);
    let soft = all.iter().find(|g| g["blur"] == 3.0).unwrap();
    assert_eq!(soft["opacity"], 0.502);
    assert_eq!(
        soft["c"][0]["c"][0]["fill"],
        json!({"k": "solid", "rgb": [0, 0, 0], "a": 255})
    );
    let inner = lettered(json!({"shadows": [shadow("inner", 6.0, json!({}))]}));
    let all = groups(&inner);
    let on = all.iter().find(|g| g["mask"]["kind"] == "alpha").unwrap();
    assert_eq!(on["mask"]["c"][0]["c"][0]["layer"], "word");
    assert_eq!(inner["losses"], json!([]));
}

#[test]
fn a_blurred_layer_in_the_shown_part_is_kept_beyond_the_layout_viewport() {
    // Beside the page frame, which would cut it away.
    let blurred = with(
        node(
            "a",
            "rect",
            "",
            [130.0, 10.0, 20.0, 20.0],
            paint([255, 0, 0, 255]),
        ),
        "surface",
        json!({"blur": {"kind": "layer", "radius": 4.0}}),
    );
    let mut document: Value = serde_json::from_str(&page(vec![blurred])).unwrap();
    document["manifest"]["pages"][0]["ordered_root_ids"] = json!(["root", "a"]);
    let document = document.to_string();
    let count = |scene: &Value| scene["pictures"].as_array().unwrap().len();
    assert_eq!(count(&scene(&document)), 0);
    let shown = VectorOptions {
        shown: Some([0.0, 0.0, 200.0, 100.0]),
        ..VectorOptions::default()
    };
    assert_eq!(count(&written(&document, &shown)), 1);
}

#[test]
fn the_shapes_are_asked_for_and_given_as_json() {
    let document = page(vec![]);
    let request = format!(r#"{{"document":{document},"width":100,"height":100}}"#);
    let response: Value = serde_json::from_str(&crate::vector_json(&request).unwrap()).unwrap();
    assert_eq!(response["ok"], true);
    assert_eq!(response["nodes"], scene(&document)["nodes"]);
    assert_eq!(response["losses"], json!([]));

    let options = format!(
        r#"{{"document":{document},"width":100,"height":100,"options":{{"picture_scale":3}},"resampling":"pixels"}}"#
    );
    assert!(crate::vector_json(&options).is_ok());
    let unknown = format!(r#"{{"document":{document},"width":100,"height":100,"nothing":1}}"#);
    assert!(crate::vector_json(&unknown).is_err());
}

/// A text layer `word` of `body`, written with text as text.
fn typed(body: Value) -> Value {
    let layer = with(
        node(
            "word",
            "text",
            "root",
            [5.0, 5.0, 90.0, 60.0],
            paint([0, 0, 0, 255]),
        ),
        "text",
        body,
    );
    let options = VectorOptions {
        text: true,
        ..VectorOptions::default()
    };
    written(&page(vec![layer]), &options)
}

fn inter(characters: &str, size: f32) -> Value {
    json!({"characters": characters, "font_size": size, "font_id": "inter-regular-4.0"})
}

fn runs(scene: &Value) -> Vec<Value> {
    words(scene)
        .into_iter()
        .filter(|shape| shape["t"] == "text")
        .collect()
}

#[test]
fn text_as_text_is_one_run_to_a_line_at_the_place_the_engine_paints_it() {
    let scene = typed(inter("og go\nup", 20.0));
    let found = runs(&scene);
    assert_eq!(found.len(), 2, "{scene}");
    assert_eq!(words(&scene).len(), 2, "no outlines beside them: {scene}");
    assert_eq!(found[0]["text"], "og go");
    assert_eq!(found[1]["text"], "up");
    assert_eq!(found[0]["x"], 5.0);
    assert_eq!(found[0]["size"], 20.0);
    assert_eq!(found[0]["face"], "inter-regular-4.0");
    assert_eq!(found[0]["fill"]["rgb"], json!([0, 0, 0]));
    let (first, second) = (
        found[0]["y"].as_f64().unwrap(),
        found[1]["y"].as_f64().unwrap(),
    );
    assert!(first > 15.0 && first < 30.0, "a baseline: {scene}");
    assert!(second - first > 20.0, "{scene}");
    let width = found[0]["width"].as_f64().unwrap();
    assert!(width > 35.0 && width < 70.0, "{scene}");
    assert!(found[0].get("rtl").is_none() && found[0].get("turn").is_none());
}

#[test]
fn text_as_text_reads_from_the_right_where_the_script_does() {
    let scene = typed(inter("ab \u{5e9}\u{5dc}\u{5d5}\u{5dd}", 14.0));
    let found = runs(&scene);
    let texts: Vec<&str> = found.iter().map(|r| r["text"].as_str().unwrap()).collect();
    assert_eq!(texts, ["ab", "\u{5e9}\u{5dc}\u{5d5}\u{5dd}"], "{scene}");
    assert!(found[0].get("rtl").is_none());
    assert_eq!(found[1]["rtl"], true);
    assert_eq!(found[1]["face"], "noto-sans-hebrew-3.001");
}

#[test]
fn text_as_text_places_each_word_of_a_justified_line() {
    let mut body = inter("aa bb cc dd ee ff gg hh ii jj", 20.0);
    body["justify"] = true.into();
    let scene = typed(body);
    let found = runs(&scene);
    assert_eq!(found[0]["text"], "aa", "{scene}");
    assert_eq!(found[1]["text"], "bb");
    // The last line is not justified and stays whole.
    assert!(
        found.last().unwrap()["text"]
            .as_str()
            .unwrap()
            .contains(' ')
    );
}

#[test]
fn text_as_text_keeps_lines_under_the_text_as_shapes() {
    let mut body = inter("og", 20.0);
    body["runs"] = json!([{"start": 0, "end": 2, "underline": true}]);
    let scene = typed(body);
    let found = words(&scene);
    assert_eq!(runs(&scene).len(), 1, "{scene}");
    assert_eq!(found.len(), 2, "{scene}");
    assert_eq!(found[0]["t"], "path");
    assert_eq!(scene.get("outlined"), None);
}

#[test]
fn text_with_paint_on_its_letters_stays_shapes_and_is_named() {
    let mut layer = node(
        "word",
        "text",
        "root",
        [5.0, 5.0, 90.0, 60.0],
        paint([0, 0, 0, 255]),
    );
    layer["text"] = inter("og", 32.0);
    layer["surface"] = json!({"on_content": true, "fills": [fill("f", "normal")]});
    let options = VectorOptions {
        text: true,
        ..VectorOptions::default()
    };
    let scene = written(&page(vec![layer]), &options);
    assert!(runs(&scene).is_empty(), "{scene}");
    assert_eq!(scene["outlined"], json!(["word"]));
}

#[test]
fn letters_that_mask_a_layer_stay_shapes() {
    let mut word = node(
        "word",
        "text",
        "root",
        [5.0, 5.0, 90.0, 60.0],
        paint([0, 0, 0, 255]),
    );
    word["text"] = inter("og", 32.0);
    let layer = node(
        "box",
        "rect",
        "root",
        [10.0, 10.0, 50.0, 30.0],
        paint([1, 2, 3, 255]),
    );
    let surface = json!({"mask": {"kind": "vector", "mask_id": "word"}});
    let options = VectorOptions {
        text: true,
        ..VectorOptions::default()
    };
    let scene = written(&page(vec![word, with(layer, "surface", surface)]), &options);
    let found = masks(&scene);
    assert_eq!(found.len(), 1, "{scene}");
    let held = found[0]["mask"].to_string();
    assert!(held.contains("\"t\":\"path\""), "{held}");
    assert!(!held.contains("\"t\":\"text\""), "{held}");
    assert_eq!(scene["outlined"], json!(["word"]));
}

/// Every word and colour of the scene, wherever it stands.
fn said(scene: &Value) -> String {
    scene.to_string()
}

#[test]
fn a_layer_outside_the_shown_part_is_not_in_the_file_at_all() {
    let far = with(
        node(
            "far-card",
            "rect",
            "root",
            [60.0, 60.0, 30.0, 30.0],
            paint([1, 2, 3, 255]),
        ),
        "surface",
        json!({"blurs": [{"kind": "layer", "radius": 2.0}]}),
    );
    let mut note = node(
        "far-note",
        "text",
        "root",
        [50.0, 50.0, 50.0, 10.0],
        paint([4, 5, 6, 255]),
    );
    note["text"] = inter("secret", 8.0);
    let near = node(
        "near",
        "rect",
        "root",
        [5.0, 5.0, 10.0, 10.0],
        paint([7, 8, 9, 255]),
    );
    let document = page(vec![far, note, near]);
    for text in [false, true] {
        let options = VectorOptions {
            shown: Some([0.0, 0.0, 30.0, 30.0]),
            text,
            ..VectorOptions::default()
        };
        let scene = written(&document, &options);
        let all = said(&scene);
        for absent in ["far-card", "far-note", "[1,2,3]", "[4,5,6]", "secret"] {
            assert!(!all.contains(absent), "{absent} in {all}");
        }
        assert_eq!(of_layer(&scene, "near").1["fill"]["rgb"], json!([7, 8, 9]));
        assert_eq!(scene["pictures"], json!([]));
        assert_eq!(scene["losses"], json!([]));
    }
}

#[test]
fn a_layer_that_reaches_the_shown_part_by_its_shadow_only_stays() {
    let card = with(
        node(
            "card",
            "rect",
            "root",
            [40.0, 5.0, 20.0, 20.0],
            paint([1, 2, 3, 255]),
        ),
        "surface",
        json!({"shadows": [{"id": "s", "kind": "outer", "visible": true, "offset_x": -15.0, "offset_y": 0.0, "blur": 0.0, "spread": 0.0, "color": {"r": 9, "g": 9, "b": 9, "a": 255}}]}),
    );
    let options = VectorOptions {
        shown: Some([0.0, 0.0, 30.0, 30.0]),
        ..VectorOptions::default()
    };
    let scene = written(&page(vec![card]), &options);
    assert!(said(&scene).contains("[9,9,9]"), "{scene}");
    assert!(said(&scene).contains("card"));
}

#[test]
fn what_a_frame_cuts_away_entirely_is_not_in_the_file() {
    let frame = node(
        "frame",
        "frame",
        "root",
        [0.0, 0.0, 20.0, 20.0],
        paint([255, 255, 255, 255]),
    );
    let inside = node(
        "scrolled-out",
        "rect",
        "frame",
        [0.0, 40.0, 10.0, 10.0],
        paint([1, 2, 3, 255]),
    );
    let scene = scene(&page(vec![frame, inside]));
    assert!(!said(&scene).contains("scrolled-out"), "{scene}");
}

/// The pixels of a picture of the scene.
fn pixels(scene: &Value, at: usize) -> std::sync::Arc<lh_render::assets::Bitmap> {
    let mut bytes = Vec::new();
    let (mut bits, mut held) = (0_u32, 0_u32);
    for c in scene["pictures"][at].as_str().unwrap().bytes() {
        let value = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => continue,
        };
        bits = (bits << 6) | u32::from(value);
        held += 6;
        if held >= 8 {
            held -= 8;
            bytes.push((bits >> held) as u8);
        }
    }
    let id = format!("vec-read-{at}-{}", bytes.len());
    lh_render::assets::register_encoded(&id, &bytes).unwrap();
    match lh_render::assets::lookup(&id) {
        Some(lh_render::assets::AssetState::Ready(bitmap)) => bitmap,
        other => panic!("{other:?}"),
    }
}

/// Every shape a see-through mask of the scene is made of.
fn alpha_mask_shapes(scene: &Value) -> Vec<Value> {
    masks(scene)
        .iter()
        .filter(|group| group["mask"]["kind"] == "alpha")
        .flat_map(|group| shapes(&json!({"nodes": group["mask"]["c"]})))
        .map(|(_, shape)| shape)
        .collect()
}

#[track_caller]
fn all_white(scene: &Value) {
    let found = alpha_mask_shapes(scene);
    assert!(!found.is_empty(), "{scene}");
    for shape in found {
        if shape["t"] == "path" {
            assert_eq!(shape["fill"]["rgb"], json!([255, 255, 255]), "{shape}");
        } else {
            let at = shape["src"]["picture"]
                .as_u64()
                .unwrap_or_else(|| panic!("{shape}"));
            let shown = pixels(scene, usize::try_from(at).unwrap());
            assert!(
                shown.rgba.chunks(4).all(|p| p[..3] == [255, 255, 255]),
                "{shape}"
            );
        }
    }
}

#[test]
fn what_an_alpha_mask_is_made_of_is_white() {
    // Read by its alpha and read by its lightness, such a mask says the same.
    for op in ["union", "subtract", "intersect", "xor"] {
        all_white(&boolean(op));
    }
    for kind in ["alpha", "vector"] {
        all_white(&using(json!({"mask": {"kind": kind, "mask_id": "a"}})));
    }
}

#[test]
fn a_picture_in_a_mask_is_its_shape_in_one_colour() {
    let picture = |id: &str, alpha: u8| {
        let pixels: Vec<u8> = [10, 20, 30, alpha].repeat(8);
        lh_render::assets::register_rgba(id, 4, 2, pixels).unwrap();
        let mut layer = node(
            "pic",
            "image",
            "root",
            [10.0, 10.0, 40.0, 20.0],
            json!("none"),
        );
        layer["asset_ref"] = json!(id);
        layer
    };
    let masked = |layer: Value| {
        let red = node(
            "box",
            "rect",
            "root",
            [0.0, 0.0, 60.0, 40.0],
            paint([200, 0, 0, 255]),
        );
        let surface = json!({"mask": {"kind": "alpha", "mask_id": "pic"}});
        scene(&page(vec![layer, with(red, "surface", surface)]))
    };
    // A picture that covers its box is the box; no colour of it is read.
    let opaque = masked(picture("vec-mask-opaque", 255));
    all_white(&opaque);
    let found = alpha_mask_shapes(&opaque);
    assert_eq!(found[0]["d"], "M10 10L50 10L50 30L10 30Z", "{opaque}");
    // One that lets something through keeps how far it does.
    let soft = masked(picture("vec-mask-soft", 90));
    all_white(&soft);
    let at = alpha_mask_shapes(&soft)[0]["src"]["picture"]
        .as_u64()
        .unwrap();
    let shown = pixels(&soft, usize::try_from(at).unwrap());
    assert!(shown.rgba.chunks(4).all(|p| p[3] == 90));
}

#[test]
fn a_line_and_letters_painted_with_a_picture_are_cut_by_white_shapes() {
    lh_render::assets::register_rgba("vec-line", 4, 2, vec![90; 32]).unwrap();
    let image = json!({"kind": "image", "asset_ref": "vec-line", "status": "ok"});
    let lines = json!([stroke("center", 4.0, json!({"paint": image}))]);
    all_white(&surfaced(json!({"strokes": lines})));
    all_white(&lettered(json!({"strokes": lines})));
}

fn lost_of(layer: &str, what: &str, picture: bool) -> Value {
    json!([{"layer": layer, "what": what, "picture": picture}])
}

/// An image layer `pic`, `side` px wide and high, of a 64 x 64 picture that PNG hardly shortens.
fn noisy(id: &str, side: f32, mode: Option<&str>, largest: usize) -> Result<Value, String> {
    let mut seed = 7_u32;
    let pixels: Vec<u8> = (0..64 * 64 * 4)
        .map(|i| {
            seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            if i % 4 == 3 { 255 } else { (seed >> 16) as u8 }
        })
        .collect();
    lh_render::assets::register_rgba(id, 64, 64, pixels).unwrap();
    let mut layer = node(
        "pic",
        "image",
        "root",
        [10.0, 10.0, side, side],
        json!("none"),
    );
    layer["asset_ref"] = json!(id);
    if let Some(mode) = mode {
        layer["kind"] = json!("rect");
        layer["asset_ref"] = Value::Null;
        let paint = json!({"kind": "image", "asset_ref": id, "status": "ok", "scale_mode": mode});
        layer["surface"] = json!({"fills": [{"id": "f", "visible": true, "opacity": 1.0,
            "blend": "normal", "paint": paint}]});
    }
    let options = VectorOptions {
        largest_picture: largest,
        ..VectorOptions::default()
    };
    vector_scene(&page(vec![layer]), 100.0, 100.0, &options)
        .map(|scene| serde_json::to_value(scene).unwrap())
        .map_err(|error| error.to_string())
}

#[test]
fn a_picture_too_long_for_other_programs_is_a_smaller_copy_and_named() {
    // The whole picture is some 22,000 characters; the 40 x 40 of a 20 px box are some 9,000.
    for (id, mode) in [("vec-long", None), ("vec-long-fill", Some("fill"))] {
        let scene = noisy(id, 20.0, mode, 12_000).unwrap();
        let shown = pixels(&scene, 0);
        assert_eq!((shown.width, shown.height), (40, 40), "{id}");
        assert!(shown.rgba.chunks(4).all(|p| p[3] == 255), "{id}: drawn");
        assert_eq!(scene["pictures"].as_array().unwrap().len(), 1, "{id}");
        assert_eq!(
            scene["losses"],
            lost_of("pic", "picture made smaller", true)
        );
    }
    // Twice the size shown is still too long: once that size.
    let scene = noisy("vec-longer", 20.0, None, 4_000).unwrap();
    assert_eq!(pixels(&scene, 0).width, 20);
    // What fits as it is stays whole.
    let scene = noisy("vec-short", 20.0, None, 100_000).unwrap();
    assert_eq!(pixels(&scene, 0).width, 64);
    assert_eq!(scene["losses"], json!([]));
}

#[test]
fn a_picture_that_is_too_long_even_made_small_refuses_the_file_and_names_the_layer() {
    let error = noisy("vec-longest", 80.0, None, 1_000).unwrap_err();
    assert!(
        error.contains("too long for other programs: layer pic"),
        "{error}"
    );
}

#[test]
fn a_drawn_picture_too_long_at_the_scale_asked_for_is_drawn_with_fewer_pixels() {
    let layer = with(
        node(
            "a",
            "rect",
            "root",
            [20.0, 20.0, 40.0, 40.0],
            paint([255, 0, 0, 255]),
        ),
        "surface",
        json!({"blur": {"kind": "layer", "radius": 6.0}}),
    );
    let document = page(vec![layer]);
    let at = |largest: usize| {
        let options = VectorOptions {
            picture_scale: 4.0,
            largest_picture: largest,
            ..VectorOptions::default()
        };
        written(&document, &options)
    };
    let whole = at(usize::MAX);
    let length = whole["pictures"][0].as_str().unwrap().len();
    let fewer = at(length - 1);
    assert!(pixels(&fewer, 0).width < pixels(&whole, 0).width);
    assert!(fewer["losses"].to_string().contains("picture made smaller"));
}

/// The options of a file a browser shows at `scale` pixels to a px of the page.
fn shown_at(scale: f32, originals: &[&str]) -> VectorOptions {
    VectorOptions {
        display_scale: Some(scale),
        originals: originals.iter().map(|id| id.to_string()).collect(),
        ..VectorOptions::default()
    }
}

/// A 4 x 2 picture as the fill of a layer of 16 x 8, with these fields of the paint.
fn filled_box(id: &str, extra: Value, adjust: Value, options: &VectorOptions) -> Value {
    lh_render::assets::register_rgba(id, 4, 2, vec![200; 32]).unwrap();
    let mut paint = json!({"kind": "image", "asset_ref": id, "status": "ok"});
    for (key, value) in extra.as_object().unwrap() {
        paint[key] = value.clone();
    }
    let mut surface = json!({"fills": [{"id": "f", "visible": true, "opacity": 1.0,
        "blend": "normal", "paint": paint}]});
    if !adjust.is_null() {
        surface["image_adjust"] = adjust;
    }
    let layer = node(
        "box",
        "rect",
        "root",
        [10.0, 10.0, 16.0, 8.0],
        json!("none"),
    );
    written(&page(vec![with(layer, "surface", surface)]), options)
}

fn size_of(scene: &Value) -> (u32, u32) {
    let bitmap = pixels(scene, 0);
    (bitmap.width, bitmap.height)
}

#[test]
fn an_adjusted_picture_that_is_enlarged_is_drawn_at_the_size_it_shows() {
    let adjust = json!({"exposure": 0.5, "saturation": 0.0, "contrast": 0.0, "decode": "ok"});
    // The engine adjusts what it has enlarged; a browser enlarges what was adjusted.
    let scene = filled_box("vec-grown", json!({}), adjust.clone(), &shown_at(2.0, &[]));
    assert_eq!(size_of(&scene), (32, 16));
    assert_eq!(image(&scene).0["rect"], json!([10.0, 10.0, 16.0, 8.0]));
    // As large as it is stored, or smaller, it stays as it is stored.
    let scene = filled_box("vec-small", json!({}), adjust.clone(), &shown_at(0.25, &[]));
    assert_eq!(size_of(&scene), (4, 2));
    // A file nobody says the size of, and one without pictures, too.
    let scene = filled_box(
        "vec-nobody",
        json!({}),
        adjust.clone(),
        &VectorOptions::default(),
    );
    assert_eq!(size_of(&scene), (4, 2));
    let without = VectorOptions {
        pictures: false,
        ..shown_at(2.0, &[])
    };
    assert_eq!(
        size_of(&filled_box("vec-without", json!({}), adjust, &without)),
        (4, 2)
    );
}

#[test]
fn an_enlarged_tile_is_drawn_with_its_neighbours_around_it() {
    lh_render::assets::register_rgba("vec-seam", 2, 1, vec![0, 0, 0, 255, 200, 200, 200, 255])
        .unwrap();
    let paint = json!({"kind": "image", "asset_ref": "vec-seam", "status": "ok",
        "scale_mode": "tile", "tile_scale": 4.0});
    let layer = node(
        "box",
        "rect",
        "root",
        [10.0, 10.0, 16.0, 8.0],
        json!("none"),
    );
    let surface = json!({"fills": [{"id": "f", "visible": true, "opacity": 1.0,
        "blend": "normal", "paint": paint}]});
    let document = page(vec![with(layer, "surface", surface)]);
    let scene = written(&document, &shown_at(2.0, &["vec-seam"]));
    let tile = image(&scene).0;
    assert_eq!(tile["tile"], true);
    assert_eq!(tile["rect"], json!([10.0, 10.0, 8.0, 4.0]));
    let bitmap = pixels(&scene, 0);
    assert_eq!((bitmap.width, bitmap.height), (16, 8));
    // The first pixel takes of the last one of the tile before.
    assert!(bitmap.rgba[0] > 40, "{:?}", &bitmap.rgba[..4]);
    // At its own size the stored bytes stand.
    let scene = written(&document, &shown_at(0.25, &["vec-seam"]));
    assert_eq!(image(&scene).0["src"], json!({"asset": "vec-seam"}));
}

#[test]
fn a_soft_shadow_of_letters_is_a_picture_where_a_browser_shows_the_file() {
    let mut layer = node(
        "word",
        "text",
        "root",
        [5.0, 5.0, 90.0, 60.0],
        paint([0, 0, 0, 255]),
    );
    layer["text"] = json!({"characters": "og", "font_size": 32.0, "font_id": "inter-regular-4.0"});
    layer["surface"] = json!({"on_content": true, "shadows": [red_shadow("outer")]});
    let scene = written(&page(vec![layer.clone()]), &shown_at(2.0, &[]));
    no_blur(&scene);
    assert_eq!(
        scene["losses"],
        json!([{"layer": "word", "what": "soft shadow", "picture": true}])
    );
    // Without pictures the blur of the file stands in for it, and nothing is lost.
    let without = VectorOptions {
        pictures: false,
        ..shown_at(2.0, &[])
    };
    let scene = written(&page(vec![layer]), &without);
    assert_eq!(scene["losses"], json!([]));
    assert!(groups(&scene).iter().any(|group| group["blur"] == 4.0));
    // A box has no thin parts: its blur is the file's.
    let scene = written(
        &page(vec![with(
            node(
                "box",
                "rect",
                "root",
                [10.0, 10.0, 50.0, 30.0],
                json!("none"),
            ),
            "surface",
            json!({"shadows": [red_shadow("outer")]}),
        )]),
        &shown_at(2.0, &[]),
    );
    assert!(groups(&scene).iter().any(|group| group["blur"] == 4.0));
}

#[test]
fn bytes_are_deflated_as_a_zlib_stream_that_gives_them_back() {
    use std::io::Read;
    let bytes: Vec<u8> = (0..4096_u32).map(|n| (n / 64) as u8).collect();
    let packed = crate::deflate(&bytes);
    assert!(packed.len() < bytes.len() / 4, "{}", packed.len());
    assert_eq!(packed[0], 0x78, "the zlib header");
    let mut back = Vec::new();
    flate2::read::ZlibDecoder::new(packed.as_slice())
        .read_to_end(&mut back)
        .unwrap();
    assert_eq!(back, bytes);
}
