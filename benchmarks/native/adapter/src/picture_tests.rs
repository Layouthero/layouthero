//! What the picture must show: one small document per rule, read back from the real frame.
use crate::projection::{NodeChange, RenderRegion};
use crate::{ProjectionProfile, ProjectionSession, SceneNode};
use serde_json::{Value, json};

const WHITE: [u8; 4] = [255, 255, 255, 255];
const GREY: [u8; 4] = [230, 230, 230, 255];
const RED: [u8; 4] = [200, 0, 0, 255];
const BLUE: [u8; 4] = [0, 0, 200, 255];

fn paint([r, g, b, a]: [u8; 4]) -> Value {
    json!({"solid": {"r": r, "g": g, "b": b, "a": a}})
}

fn colour([r, g, b, a]: [u8; 4]) -> Value {
    json!({"r": r, "g": g, "b": b, "a": a})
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

fn turned(mut node: Value, degrees: f32) -> Value {
    node["geometry"]["rotation"] = degrees.into();
    node
}

/// Fill in `children` from the parents.
fn linked(mut nodes: Vec<Value>) -> Vec<Value> {
    for i in 0..nodes.len() {
        let children: Vec<Value> = nodes
            .iter()
            .filter(|n| n["parent_id"] == nodes[i]["id"])
            .map(|n| n["id"].clone())
            .collect();
        nodes[i]["children"] = children.into();
    }
    nodes
}

/// The layers on a white 100 x 100 page frame `root`.
fn page(layers: Vec<Value>) -> Value {
    let mut nodes = vec![node(
        "root",
        "frame",
        "",
        [0.0, 0.0, 100.0, 100.0],
        paint(WHITE),
    )];
    nodes.extend(layers);
    let mut doc: Value =
        serde_json::from_str(include_str!("../fixtures/m1-04-rects.json")).unwrap();
    doc["tokens"] = json!([]);
    doc["components"] = json!([]);
    doc["manifest"]["pages"][0]["nodes"] = linked(nodes).into();
    doc["manifest"]["pages"][0]["ordered_root_ids"] = json!(["root"]);
    doc
}

/// One instance `i` at (20,20) of a component made of `layers`; the first is its root.
fn instance(layers: Vec<Value>) -> Value {
    let mut doc = page(vec![with(
        node(
            "i",
            "instance",
            "root",
            [20.0, 20.0, 60.0, 60.0],
            json!("none"),
        ),
        "component_ref",
        json!("k"),
    )]);
    doc["components"] = json!([{
        "id": "k", "name": "k", "root_node_id": layers[0]["id"],
        "nodes": linked(layers), "overrides_whitelist": []
    }]);
    doc
}

fn open(doc: &Value) -> ProjectionSession {
    ProjectionSession::open_profile(&doc.to_string(), 100.0, 100.0, ProjectionProfile::Shapes)
        .unwrap()
}

fn open_part(doc: &Value, region: Option<RenderRegion>) -> ProjectionSession {
    let json = doc.to_string();
    let profile = ProjectionProfile::Shapes;
    ProjectionSession::open_frame_region(&json, 100.0, 100.0, profile, true, region).unwrap()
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

fn codes(session: &ProjectionSession) -> Vec<String> {
    let scene = session.scene().unwrap();
    scene.diagnostics.iter().map(|d| d.code.clone()).collect()
}

fn scene_node(session: &ProjectionSession, id: &str) -> SceneNode {
    let scene = session.scene().unwrap();
    scene.nodes.iter().find(|n| n.id == id).unwrap().clone()
}

#[track_caller]
fn expect_hits(session: &ProjectionSession, hits: &[((f32, f32), &str)]) {
    for &((x, y), want) in hits {
        let got = session.hit_test(x, y).unwrap();
        assert_eq!(got.as_ref().map(|id| id.as_str()), Some(want), "({x}, {y})");
    }
}

fn stroke(thickness: f32, align: &str, join: &str, dash: &[f32], rgba: [u8; 4]) -> Value {
    json!({"strokes": [{
        "id": "s", "visible": true, "thickness": thickness, "align": align, "cap": "butt",
        "join": join, "dash": dash, "color": colour(rgba)
    }]})
}

fn shadow(kind: &str, blur: f32, offset: [f32; 2], rgba: [u8; 4]) -> Value {
    json!({"shadows": [{
        "id": "h", "visible": true, "kind": kind, "blur": blur, "spread": 0.0,
        "offset_x": offset[0], "offset_y": offset[1], "color": colour(rgba)
    }]})
}

fn corners(radius: f32) -> Value {
    json!({"radii": [radius, radius, radius, radius], "smooth": 0.0, "proportion_lock": false})
}

// 1. Never a blank page.

#[test]
fn a_component_with_slots_or_properties_is_painted() {
    let plain = instance(vec![node(
        "k0",
        "frame",
        "",
        [0.0, 0.0, 60.0, 60.0],
        paint(BLUE),
    )]);
    let want = open(&plain).rgba().unwrap().to_vec();
    for (key, value) in [
        (
            "slots",
            json!([{"name": "body", "node_id": "k0", "allowed_kinds": ["rect"]}]),
        ),
        (
            "properties",
            json!([{"name": "label", "type": "text", "default": "x"}]),
        ),
    ] {
        let mut doc = plain.clone();
        doc["components"][0][key] = value;
        let session = open(&doc);
        expect(&session, &[((50, 50), BLUE), ((10, 10), WHITE)]);
        assert_eq!(session.rgba().unwrap(), want, "{key}");
        assert!(codes(&session).is_empty(), "{key}: {:?}", codes(&session));
    }
}

#[test]
fn a_document_with_a_library_or_a_prototype_is_painted() {
    let mut doc = page(vec![node(
        "a",
        "rect",
        "root",
        [20.0, 20.0, 60.0, 60.0],
        paint(RED),
    )]);
    doc["library"] = json!({"releases": []});
    doc["manifest"]["pages"][0]["prototype"] = json!({"start_frame_id": "root", "links": []});
    // The editor paints this behind the frames; a picture of a frame has no use for it and says nothing.
    doc["manifest"]["pages"][0]["canvas_color"] = json!({"r": 32, "g": 48, "b": 64, "a": 255});
    let session = open(&doc);
    expect(&session, &[((50, 50), RED)]);
    assert!(codes(&session).is_empty(), "{:?}", codes(&session));
}

#[test]
fn a_token_with_a_tier_or_extensions_is_resolved() {
    let mut doc = page(vec![with(
        node("a", "rect", "root", [20.0, 20.0, 60.0, 60.0], paint(RED)),
        "token_bindings",
        json!({"fill": "t"}),
    )]);
    doc["tokens"] = json!([{
        "id": "t", "name": "t", "kind": "color", "value": colour(BLUE), "alias": null,
        "tier": "semantic", "extensions": {"com.example": 1}
    }]);
    let session = open(&doc);
    expect(&session, &[((50, 50), BLUE)]);
    assert!(codes(&session).is_empty(), "{:?}", codes(&session));
}

#[test]
fn a_token_library_changes_no_pixel_and_is_not_unknown() {
    let mut doc = page(vec![with(
        node("a", "rect", "root", [20.0, 20.0, 60.0, 60.0], paint(RED)),
        "token_bindings",
        json!({"fill": "t"}),
    )]);
    doc["token_collections"] = json!([{"id": "c", "name": "Brand", "description": "Marks"}]);
    doc["tokens"] = json!([{
        "id": "t", "name": "t", "kind": "color", "value": colour(BLUE), "alias": null,
        "collection": "c", "description": "Ink", "scopes": ["fill"]
    }]);
    let session = open(&doc);
    expect(&session, &[((50, 50), BLUE)]);
    assert!(codes(&session).is_empty(), "{:?}", codes(&session));
}

#[test]
fn an_unknown_field_outside_the_layers_is_reported_and_the_page_painted() {
    let layer = || node("k0", "frame", "", [0.0, 0.0, 60.0, 60.0], paint(BLUE));
    let mut on_component = instance(vec![layer()]);
    on_component["components"][0]["from_the_future"] = json!(1);
    let mut on_document = instance(vec![layer()]);
    on_document["from_the_future"] = json!(1);
    let mut on_page = instance(vec![layer()]);
    on_page["manifest"]["pages"][0]["from_the_future"] = json!(1);
    for doc in [on_component, on_document, on_page] {
        let session = open(&doc);
        expect(&session, &[((50, 50), BLUE), ((10, 10), WHITE)]);
        assert_eq!(codes(&session), ["UNSUPPORTED_FIELD"]);
        let scene = session.scene().unwrap();
        assert!(scene.diagnostics[0].message.contains("from_the_future"));
    }
}

#[test]
fn an_unknown_field_of_a_component_part_is_reported_and_the_part_painted() {
    let layer = node("k0", "frame", "", [0.0, 0.0, 60.0, 60.0], paint(BLUE));
    let doc = instance(vec![with(layer, "from_the_future", json!(1))]);
    let session = open(&doc);
    expect(&session, &[((50, 50), BLUE), ((10, 10), WHITE)]);
    assert_eq!(codes(&session), ["UNSUPPORTED_FIELD"]);
    let report = &session.scene().unwrap().diagnostics[0];
    assert_eq!(report.node_id, None);
    assert!(
        report
            .message
            .contains("components[0].nodes.k0.from_the_future"),
        "{}",
        report.message
    );
}

/// A red text layer `t` in the box x 10..90, y 10..90.
fn text(characters: &str, extra: &Value) -> Value {
    let mut layer = node("t", "text", "root", [10.0, 10.0, 80.0, 80.0], paint(RED));
    layer["text"] =
        json!({"characters": characters, "font_size": 16.0, "font_id": "inter-regular-4.0"});
    for (key, value) in extra.as_object().unwrap() {
        layer["text"][key] = value.clone();
    }
    layer
}

/// First and last column and row with ink that is not white, within `rows`.
#[track_caller]
fn ink(session: &ProjectionSession, rows: std::ops::Range<usize>) -> (usize, usize, usize, usize) {
    let rgba = session.rgba().unwrap();
    let dark = |x: usize, y: usize| rgba[(y * 100 + x) * 4 + 1] < 128;
    let columns: Vec<usize> = (0..100)
        .filter(|x| rows.clone().any(|y| dark(*x, y)))
        .collect();
    let lines: Vec<usize> = rows.filter(|y| (0..100).any(|x| dark(x, *y))).collect();
    (
        columns[0],
        columns[columns.len() - 1],
        lines[0],
        lines[lines.len() - 1],
    )
}

fn typography(font_size: f32, line_height: f32) -> Value {
    json!([{
        "id": "ty", "name": "ty", "kind": "typography", "alias": null,
        "value": {"font_family": "Inter", "font_size": font_size, "line_height": line_height, "font_weight": 400}
    }])
}

#[test]
fn text_is_placed_left_in_the_middle_or_right() {
    let draw = |characters: &str, extra: Value| open(&page(vec![text(characters, &extra)]));
    for (characters, start) in [("HH", "left"), ("\u{5d0}\u{5d1}", "right")] {
        let plain = draw(characters, json!({}));
        let sides = ["left", "center", "right"]
            .map(|side| (side, draw(characters, json!({ "align": side }))));
        for (side, session) in &sides {
            assert!(!codes(session).contains(&"UNSUPPORTED_FIELD".to_string()));
            // The box of the layer catches the click, wherever its text is.
            expect_hits(session, &[((12.0, 20.0), "t"), ((88.0, 20.0), "t")]);
            // The start side draws what a layer without the key draws.
            let same = session.rgba().unwrap() == plain.rgba().unwrap();
            assert_eq!(same, *side == start, "{characters} {side}");
        }
        let [left, center, right] = sides.map(|(_, session)| ink(&session, 0..100));
        assert!((10..=13).contains(&left.0), "{left:?}");
        assert!((86..=89).contains(&right.1), "{right:?}");
        assert!((center.0 + center.1).abs_diff(99) <= 2, "{center:?}");
        assert_eq!((left.2, left.3), (center.2, center.3));
        assert_eq!((left.2, left.3), (right.2, right.3));
    }
    // Every line is placed on its own, a wrapped one too; the space at its end does not count.
    let session = draw(
        "HHHHH HH\nH",
        json!({"align": "right", "line_height": 20.0}),
    );
    let rights = [10..30, 30..50, 50..70].map(|rows| ink(&session, rows).1);
    assert!(rights.iter().all(|x| (86..=89).contains(x)), "{rights:?}");
}

#[test]
fn a_line_height_spaces_the_lines_and_the_box_that_hugs_them() {
    let draw = |height: Value| {
        let mut layer = text("H\nH", &json!({ "line_height": height }));
        layer["size_mode"] = json!(["fixed", "hug"]);
        open(&page(vec![layer]))
    };
    let plain = open(&page(vec![with(
        text("H\nH", &json!({})),
        "size_mode",
        json!(["fixed", "hug"]),
    )]));
    assert_eq!(
        draw(Value::Null).rgba().unwrap(),
        plain.rgba().unwrap(),
        "null is the font's own"
    );
    for height in [16_usize, 36] {
        let session = draw(json!(height));
        assert!(codes(&session).is_empty(), "{:?}", codes(&session));
        #[allow(clippy::cast_precision_loss)]
        let want = 2.0 * height as f32;
        assert!((scene_node(&session, "t").height - want).abs() < 0.01);
        let first = ink(&session, 10..10 + height);
        let second = ink(&session, 10 + height..10 + 2 * height);
        assert_eq!(second.2 - first.2, height);
        // Half of the added height is above the glyphs: the capitals are in the middle of the line.
        assert!(
            (first.2 + first.3).abs_diff(2 * 10 + height) <= 3,
            "{first:?}"
        );
    }
}

#[test]
fn text_that_hugs_its_width_looks_the_same_with_every_alignment() {
    let draw = |extra: Value| {
        let mut layer = text("HHH", &extra);
        layer["size_mode"] = json!(["hug", "hug"]);
        open(&page(vec![layer]))
    };
    let plain = draw(json!({}));
    for side in ["left", "center", "right"] {
        let session = draw(json!({ "align": side }));
        assert_eq!(session.rgba().unwrap(), plain.rgba().unwrap(), "{side}");
    }
}

#[test]
fn a_text_style_decides_the_line_height_and_the_layer_the_alignment() {
    let draw = |extra: Value| {
        let mut layer = text("H\nH", &extra);
        layer["token_bindings"] = json!({"typography": "ty"});
        let mut doc = page(vec![layer]);
        doc["tokens"] = typography(16.0, 30.0);
        open(&doc)
    };
    let own = draw(json!({"line_height": 60, "align": "right"}));
    assert_eq!(ink(&own, 40..70).2 - ink(&own, 10..40).2, 30);
    assert!(ink(&own, 0..100).0 > 60);
    assert_eq!(
        own.rgba().unwrap(),
        draw(json!({"align": "right"})).rgba().unwrap()
    );
}

#[test]
fn the_letter_spacing_of_a_text_style_is_drawn_and_measured() {
    let draw = |spacing: Option<f32>, characters: &str, extra: Value| {
        let mut layer = text(characters, &extra);
        layer["token_bindings"] = json!({"typography": "ty"});
        let mut doc = page(vec![layer]);
        doc["tokens"] = typography(16.0, 20.0);
        if let Some(px) = spacing {
            doc["tokens"][0]["value"]["letter_spacing"] = json!(px);
        }
        open(&doc)
    };
    let width = |session: &ProjectionSession| {
        let (left, right, ..) = ink(session, 0..100);
        right - left
    };
    let plain = draw(None, "HHH", json!({}));
    // Two gaps between three letters; the space after the last one is there but shows nothing.
    assert_eq!(width(&draw(Some(4.0), "HHH", json!({}))), width(&plain) + 8);
    assert_eq!(
        width(&draw(Some(-2.0), "HHH", json!({}))),
        width(&plain) - 4
    );
    assert_eq!(
        draw(Some(0.0), "HHH", json!({})).rgba().unwrap(),
        plain.rgba().unwrap()
    );
    // It counts when lines are broken: these words no longer fit side by side.
    let (.., bottom) = ink(&draw(None, "HHH HH", json!({})), 0..100);
    let (.., lower) = ink(&draw(Some(5.0), "HHH HH", json!({})), 0..100);
    assert_eq!(lower, bottom + 20);
    // A letter and its mark stay together, also from right to left.
    for characters in ["e\u{301}HH", "\u{5d1}\u{5bc}\u{5d0}\u{5d0}"] {
        let shift = width(&draw(Some(6.0), characters, json!({})))
            - width(&draw(None, characters, json!({})));
        assert_eq!(shift, 12, "{characters}");
    }
}

#[test]
fn a_layers_own_letter_spacing_is_drawn_and_a_text_style_that_states_one_wins() {
    let width = |doc: &Value| {
        let session = open(doc);
        assert!(codes(&session).is_empty(), "{:?}", codes(&session));
        let (left, right, ..) = ink(&session, 0..100);
        right - left
    };
    let own = |spacing: Value| page(vec![text("HHH", &spacing)]);
    let plain = width(&own(json!({})));
    assert_eq!(width(&own(json!({"letter_spacing": 4}))), plain + 8);
    assert_eq!(width(&own(json!({"letter_spacing": -2}))), plain - 4);
    assert_eq!(width(&own(json!({"letter_spacing": 0}))), plain);
    let styled = |of_style: Option<f32>| {
        let mut layer = text("HHH", &json!({"letter_spacing": 4}));
        layer["token_bindings"] = json!({"typography": "ty"});
        let mut doc = page(vec![layer]);
        doc["tokens"] = typography(16.0, 20.0);
        if let Some(px) = of_style {
            doc["tokens"][0]["value"]["letter_spacing"] = json!(px);
        }
        doc
    };
    assert_eq!(width(&styled(Some(-2.0))), plain - 4);
    assert_eq!(width(&styled(Some(0.0))), plain);
    // A style that states no letter spacing leaves the layer's own in force.
    assert_eq!(width(&styled(None)), plain + 8);
}

#[test]
fn letter_spacing_leaves_arabic_joined() {
    const ARABIC: &str = "\u{645}\u{631}\u{62d}\u{628}\u{627} \u{628}\u{643}";
    // As wide as without any, at both signs; the letters of the other scripts move.
    let own = |spacing: i32| {
        open(&page(vec![text(
            ARABIC,
            &json!({"letter_spacing": spacing}),
        )]))
    };
    let of_style = |spacing: i32| {
        let mut layer = text(ARABIC, &json!({}));
        layer["token_bindings"] = json!({"typography": "ty"});
        let mut doc = page(vec![layer]);
        doc["tokens"] = typography(16.0, 20.0);
        doc["tokens"][0]["value"]["letter_spacing"] = json!(spacing);
        open(&doc)
    };
    for spacing in [-1, 4] {
        let drawn = own(spacing);
        assert_eq!(drawn.rgba().unwrap(), own(0).rgba().unwrap(), "{spacing}");
        let drawn = of_style(spacing);
        assert_eq!(
            drawn.rgba().unwrap(),
            of_style(0).rgba().unwrap(),
            "style {spacing}"
        );
    }
}

#[test]
fn an_alignment_or_line_height_that_is_not_valid_is_reported_and_the_text_drawn() {
    let draw = |extra: Value| open(&page(vec![text("HHH", &extra)]));
    let plain = draw(json!({}));
    for extra in [
        json!({"align": "justify"}),
        json!({"align": 1}),
        json!({"line_height": 1.4}),
        json!({"line_height": "24px"}),
        json!({"line_height": 1e30}),
        json!({"line_height": -20}),
        json!({"letter_spacing": "2px"}),
        json!({"language": "xx"}),
        json!({"language": 1}),
    ] {
        let session = draw(extra.clone());
        assert_eq!(codes(&session), ["UNSUPPORTED_FIELD"], "{extra}");
        assert!(scene_node(&session, "t").painted);
        assert_eq!(session.rgba().unwrap(), plain.rgba().unwrap(), "{extra}");
    }
    // Any other unknown field still leaves the text out.
    let other = draw(json!({"align": "left", "word_spacing": 2}));
    assert_eq!(codes(&other), ["UNSUPPORTED_FIELD"]);
    assert!(!scene_node(&other, "t").painted);
}

#[test]
fn an_instance_draws_its_own_alignment_and_line_height() {
    let label = |extra: &Value| {
        let mut layer = text("H\nH", extra);
        layer["parent_id"] = json!("k0");
        layer["geometry"] =
            json!({"x": 0.0, "y": 0.0, "width": 60.0, "height": 60.0, "rotation": 0.0});
        layer
    };
    let frame = || node("k0", "frame", "", [0.0, 0.0, 60.0, 60.0], json!("none"));
    let draw = |of_component: Value, overrides: Value| {
        let mut doc = instance(vec![frame(), label(&of_component)]);
        doc["components"][0]["overrides_whitelist"] =
            json!(["t.text", "t.text.align", "t.text.line_height"]);
        doc["manifest"]["pages"][0]["nodes"][1]["overrides"] = overrides;
        let session = open(&doc);
        assert!(codes(&session).is_empty(), "{:?}", codes(&session));
        session.rgba().unwrap().to_vec()
    };
    let right = || json!({"align": "right", "line_height": 28});
    let want = draw(right(), json!({}));
    let plain = draw(json!({}), json!({}));
    assert_ne!(want, plain);
    let own = json!({"t.text.align": "right", "t.text.line_height": 28});
    assert_eq!(draw(json!({}), own), want);
    let cleared = json!({"t.text.align": null, "t.text.line_height": null});
    assert_eq!(draw(right(), cleared), plain);
    // A replaced text keeps the alignment and line height of the component unless it names them.
    let body = |extra: Value| {
        let mut body = text("H\nH", &extra)["text"].take();
        body["characters"] = json!("H\nH");
        json!({ "t.text": body })
    };
    assert_eq!(draw(right(), body(json!({}))), want);
    assert_eq!(
        draw(right(), body(json!({"align": null, "line_height": null}))),
        plain
    );
    assert_eq!(draw(json!({}), body(right())), want);
}

#[test]
fn a_changed_alignment_or_line_height_is_redrawn() {
    let doc = page(vec![with(
        text("H H H H H H", &json!({})),
        "size_mode",
        json!(["fixed", "hug"]),
    )]);
    for extra in [
        json!({"align": "center"}),
        json!({"line_height": 30}),
        json!({"align": "right", "line_height": 12}),
        json!({"align": "justify"}),
    ] {
        let next = text("H H H H H H", &extra)["text"].clone();
        patched_like_fresh(&doc, "t", "text", &next);
    }
}

#[test]
fn text_in_an_instance_is_measured_at_the_size_it_is_drawn() {
    let text = |id: &str, parent: &str| {
        let mut layer = node(id, "text", parent, [0.0, 0.0, 50.0, 10.0], paint(RED));
        layer["text"] =
            json!({"characters": "HH HH", "font_size": 8.0, "font_id": "inter-regular-4.0"});
        layer["token_bindings"] = json!({"typography": "ty"});
        layer["size_mode"] = json!(["fixed", "hug"]);
        layer
    };
    let column = |id: &str, parent: &str| {
        let mut layer = node(id, "frame", parent, [0.0, 0.0, 60.0, 90.0], json!("none"));
        layer["layout"] = json!({"column": {"gap": 0.0, "align": "start",
            "padding": {"top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0}}});
        layer
    };
    let below = |id: &str, parent: &str| {
        let at = [0.0, 0.0, 50.0, 5.0];
        node(id, "rect", parent, at, paint(BLUE))
    };
    let styled = |mut doc: Value| {
        doc["tokens"] = json!([{
            "id": "ty", "name": "ty", "kind": "typography", "alias": null,
            "value": {"font_family": "Inter", "font_size": 20.0, "line_height": 30.0, "font_weight": 400}
        }]);
        open(&doc)
    };
    // The same layers on the page and in a component: two lines of 30 px, then the blue bar.
    let direct = styled(page(vec![
        column("c", "root"),
        text("t", "c"),
        below("b", "c"),
    ]));
    let mut in_component = instance(vec![column("c", ""), text("t", "c"), below("b", "c")]);
    in_component["manifest"]["pages"][0]["nodes"][1]["geometry"] =
        json!({"x": 0.0, "y": 0.0, "width": 60.0, "height": 90.0, "rotation": 0.0});
    let in_instance = styled(in_component);
    for session in [&direct, &in_instance] {
        expect(
            session,
            &[((25, 62), BLUE), ((25, 57), WHITE), ((25, 67), WHITE)],
        );
    }
    assert_eq!(in_instance.rgba().unwrap(), direct.rgba().unwrap());

    // The same with the line height of the layer itself: two lines of 14 px, then the bar.
    let own = |id: &str, parent: &str| {
        let mut layer = text(id, parent);
        layer.as_object_mut().unwrap().remove("token_bindings");
        layer["text"]["font_size"] = json!(20.0);
        layer["text"]["line_height"] = json!(14.0);
        layer
    };
    let direct = open(&page(vec![
        column("c", "root"),
        own("t", "c"),
        below("b", "c"),
    ]));
    let mut in_component = instance(vec![column("c", ""), own("t", "c"), below("b", "c")]);
    in_component["manifest"]["pages"][0]["nodes"][1]["geometry"] =
        json!({"x": 0.0, "y": 0.0, "width": 60.0, "height": 90.0, "rotation": 0.0});
    let in_instance = open(&in_component);
    expect(&direct, &[((25, 30), BLUE), ((25, 35), WHITE)]);
    assert_eq!(in_instance.rgba().unwrap(), direct.rgba().unwrap());
}

// 2. Rotation.

#[test]
fn a_rotated_layer_turns_its_children_and_its_clip() {
    // 60 x 20 about (50,50), turned a quarter: x 40..60, y 20..80. The child starts at the left end,
    // so it is at the top now, and it is wider than the frame lets show.
    let session = open(&page(vec![
        turned(
            node("a", "frame", "root", [20.0, 40.0, 60.0, 20.0], paint(GREY)),
            90.0,
        ),
        node("b", "rect", "a", [0.0, -10.0, 20.0, 20.0], paint(RED)),
    ]));
    expect(
        &session,
        &[
            ((50, 70), GREY),
            ((25, 50), WHITE),
            ((55, 25), RED),
            ((45, 25), GREY),
            ((65, 25), WHITE),
        ],
    );
    let child = scene_node(&session, "b");
    assert_eq!(
        (child.x.round(), child.y.round(), child.rotation),
        (50.0, 20.0, 90.0)
    );
    expect_hits(
        &session,
        &[
            ((50.0, 70.0), "a"),
            ((25.0, 50.0), "root"),
            ((55.0, 25.0), "b"),
            ((65.0, 25.0), "root"),
        ],
    );
    assert!(codes(&session).is_empty());
}

#[test]
fn rotations_add_up_and_full_turns_are_upright() {
    let two = open(&page(vec![
        turned(
            node(
                "a",
                "group",
                "root",
                [20.0, 40.0, 60.0, 20.0],
                json!("none"),
            ),
            60.0,
        ),
        turned(
            node("b", "rect", "a", [0.0, 0.0, 60.0, 20.0], paint(RED)),
            30.0,
        ),
    ]));
    expect(&two, &[((50, 75), RED), ((25, 50), WHITE)]);
    assert!((scene_node(&two, "b").rotation - 90.0).abs() < 0.001);
    let full = open(&page(vec![turned(
        node("a", "rect", "root", [20.0, 40.0, 60.0, 20.0], paint(RED)),
        360.0,
    )]));
    expect(&full, &[((21, 41), RED), ((50, 70), WHITE)]);
    assert_eq!(scene_node(&full, "a").rotation, 0.0);
}

#[test]
fn a_rotated_component_layer_is_drawn_turned_and_hits_its_instance() {
    let session = open(&instance(vec![
        node("k0", "frame", "", [0.0, 0.0, 60.0, 60.0], paint(GREY)),
        turned(
            node("k1", "rect", "k0", [10.0, 25.0, 40.0, 10.0], paint(RED)),
            90.0,
        ),
    ]));
    expect(&session, &[((50, 35), RED), ((35, 50), GREY)]);
    expect_hits(&session, &[((50.0, 35.0), "i"), ((10.0, 10.0), "root")]);
    let mut doc = instance(vec![node(
        "k0",
        "frame",
        "",
        [0.0, 20.0, 60.0, 20.0],
        paint(GREY),
    )]);
    doc["manifest"]["pages"][0]["nodes"][1]["geometry"] =
        json!({"x": 20.0, "y": 40.0, "width": 60.0, "height": 20.0, "rotation": 90.0});
    let whole = open(&doc);
    expect(&whole, &[((50, 25), GREY), ((25, 50), WHITE)]);
    assert_eq!(scene_node(&whole, "i").rotation, 90.0);
}

// 3. Transparency.

#[test]
fn see_through_colours_mix_with_what_is_below() {
    let on_blue = |over: Value| {
        open(&page(vec![
            node("a", "frame", "root", [10.0, 10.0, 80.0, 80.0], paint(BLUE)),
            over,
        ]))
    };
    let half = [255, 0, 0, 128];
    let mixed = [128, 0, 100, 255];
    let at = [20.0, 20.0, 40.0, 40.0];
    expect(
        &on_blue(node("b", "rect", "a", at, paint(half))),
        &[((50, 50), mixed)],
    );
    expect(
        &on_blue(node("b", "ellipse", "a", at, paint(half))),
        &[((50, 50), mixed)],
    );
    let fill = json!({"fills": [{"id": "f", "visible": true, "opacity": 0.5, "blend": "normal",
        "paint": {"kind": "solid", "color": colour([255, 0, 0, 255])}}]});
    let styled = |surface: Value| {
        with(
            node("b", "rect", "a", at, json!("none")),
            "surface",
            surface,
        )
    };
    expect(&on_blue(styled(fill)), &[((50, 50), mixed)]);
    let edge = on_blue(styled(stroke(6.0, "inner", "miter", &[], half)));
    expect(&edge, &[((33, 50), mixed), ((50, 50), BLUE)]);
    let dark = on_blue(with(
        node("b", "rect", "a", at, paint(RED)),
        "surface",
        shadow("outer", 0.0, [10.0, 10.0], half),
    ));
    expect(&dark, &[((75, 60), mixed), ((50, 50), RED)]);
}

// 4. Hidden layers and round clips.

#[test]
fn a_hidden_layer_hides_everything_in_it() {
    let doc = page(vec![
        with(
            node("a", "frame", "root", [10.0, 10.0, 80.0, 80.0], paint(BLUE)),
            "visible",
            json!(false),
        ),
        node("g", "group", "a", [0.0, 0.0, 80.0, 80.0], json!("none")),
        node("b", "rect", "g", [20.0, 20.0, 40.0, 40.0], paint(RED)),
    ]);
    let session = open(&doc);
    expect(&session, &[((50, 50), WHITE)]);
    assert!(!scene_node(&session, "b").painted);
    assert!(
        codes(&session)
            .iter()
            .all(|code| code == "NOT_PAINTED_HIDDEN")
    );
    expect_hits(&session, &[((50.0, 50.0), "root")]);
    let component = open(&instance(vec![
        node("k0", "frame", "", [0.0, 0.0, 60.0, 60.0], paint(GREY)),
        with(
            node("k1", "group", "k0", [0.0, 0.0, 60.0, 60.0], json!("none")),
            "visible",
            json!(false),
        ),
        node("k2", "rect", "k1", [10.0, 10.0, 40.0, 40.0], paint(RED)),
    ]));
    expect(&component, &[((50, 50), GREY)]);
}

#[test]
fn a_round_frame_cuts_its_layers_along_the_corner() {
    let doc = |round: f32| {
        page(vec![
            with(
                node("a", "frame", "root", [10.0, 10.0, 80.0, 80.0], paint(GREY)),
                "surface",
                json!({"corners": corners(round)}),
            ),
            node("b", "rect", "a", [0.0, 0.0, 80.0, 40.0], paint(RED)),
        ])
    };
    let session = open(&doc(30.0));
    expect(
        &session,
        &[
            ((13, 13), WHITE),
            ((86, 13), WHITE),
            ((50, 13), RED),
            ((50, 70), GREY),
        ],
    );
    expect_hits(&session, &[((13.0, 13.0), "root"), ((50.0, 13.0), "b")]);
    expect(&open(&doc(0.0)), &[((13, 13), RED)]);
}

// 5. Strokes and shadows.

#[test]
fn strokes_follow_the_shape_and_keep_their_dashes_and_corners() {
    let styled = |kind: &str, surface: Value| {
        open(&page(vec![with(
            node("a", kind, "root", [20.0, 20.0, 60.0, 60.0], paint(GREY)),
            "surface",
            surface,
        )]))
    };
    let ring = styled("ellipse", stroke(6.0, "inner", "miter", &[], RED));
    expect(
        &ring,
        &[
            ((50, 22), RED),
            ((22, 50), RED),
            ((22, 22), WHITE),
            ((50, 50), GREY),
        ],
    );
    let mut round = stroke(6.0, "inner", "miter", &[], RED);
    round["corners"] = corners(25.0);
    // On the diagonal the ring lies 25 - (25 - 3) / sqrt 2 px from the corner of the box.
    expect(
        &styled("rect", round),
        &[
            ((22, 22), WHITE),
            ((29, 29), RED),
            ((50, 22), RED),
            ((50, 50), GREY),
        ],
    );
    let mut centred = stroke(8.0, "center", "miter", &[], RED);
    centred["corners"] = corners(25.0);
    expect(
        &styled("rect", centred),
        &[
            ((50, 17), RED),
            ((50, 22), RED),
            ((50, 14), WHITE),
            ((50, 26), GREY),
            ((27, 27), RED),
            ((21, 21), WHITE),
        ],
    );
    let dashed = styled("rect", stroke(6.0, "inner", "miter", &[15.0, 15.0], RED));
    let red = |x: usize| {
        let at = (22 * 100 + x) * 4;
        dashed.rgba().unwrap()[at..at + 4] == RED
    };
    let along: Vec<bool> = (28..72).map(red).collect();
    assert!(
        along.contains(&true) && along.contains(&false),
        "dashes and gaps: {along:?}"
    );
    let mitred = styled("rect", stroke(10.0, "outer", "miter", &[], RED));
    expect(&mitred, &[((11, 11), RED), ((8, 50), WHITE)]);
    let rounded = styled("rect", stroke(10.0, "outer", "round", &[], RED));
    expect(&rounded, &[((11, 11), WHITE), ((11, 50), RED)]);
}

#[test]
fn shadows_are_soft_offset_and_follow_the_shape() {
    let black = [0, 0, 0, 255];
    let styled = |kind: &str, surface: Value| {
        open(&page(vec![with(
            node("a", kind, "root", [20.0, 20.0, 40.0, 40.0], paint(GREY)),
            "surface",
            surface,
        )]))
    };
    let disc = styled("ellipse", shadow("outer", 0.0, [20.0, 20.0], black));
    expect(&disc, &[((78, 78), WHITE), ((70, 70), black)]);
    // Half the ink is gone at the edge of a soft shadow, and nothing is left far away.
    let soft = styled("rect", shadow("outer", 12.0, [20.0, 0.0], black));
    let level = |x: usize| soft.rgba().unwrap()[(40 * 100 + x) * 4];
    assert!(
        level(62) < 10 && level(98) > 245,
        "{} {}",
        level(62),
        level(98)
    );
    assert!((100..=155).contains(&level(80)), "{}", level(80));
    assert!((62..98).all(|x| level(x) <= level(x + 1)));
    let inner = styled("rect", shadow("inner", 0.0, [8.0, 0.0], black));
    expect(
        &inner,
        &[
            ((23, 40), black),
            ((40, 40), GREY),
            ((57, 40), GREY),
            ((40, 22), GREY),
        ],
    );
}

// 6. Effects on groups, and styles inside instances.

#[test]
fn a_layer_blur_blurs_the_layers_inside() {
    let doc = |radius: f32| {
        page(vec![
            with(
                node(
                    "a",
                    "group",
                    "root",
                    [10.0, 10.0, 80.0, 80.0],
                    json!("none"),
                ),
                "surface",
                json!({"blur": {"kind": "layer", "radius": radius}}),
            ),
            node("b", "rect", "a", [20.0, 20.0, 40.0, 40.0], paint(RED)),
        ])
    };
    let sharp = open(&doc(0.0));
    expect(&sharp, &[((31, 50), RED), ((28, 50), WHITE)]);
    let soft = open(&doc(8.0));
    expect(&soft, &[((50, 50), RED), ((12, 50), WHITE)]);
    let green = |x: usize| soft.rgba().unwrap()[(50 * 100 + x) * 4 + 1];
    assert!(
        (60..=195).contains(&green(30)),
        "the edge is soft: {}",
        green(30)
    );
}

#[test]
fn component_layers_keep_their_surface_styles_in_an_instance() {
    let mut ring = stroke(5.0, "inner", "miter", &[], RED);
    ring["corners"] = corners(20.0);
    ring["shadows"] = shadow("outer", 0.0, [10.0, 10.0], [0, 0, 0, 255])["shadows"].clone();
    let layers = |parent: &str| {
        vec![
            with(
                node("k0", "frame", parent, [0.0, 0.0, 60.0, 60.0], paint(GREY)),
                "surface",
                ring.clone(),
            ),
            node("k1", "rect", "k0", [0.0, 0.0, 20.0, 60.0], paint(BLUE)),
        ]
    };
    let session = open(&instance(layers("")));
    expect(
        &session,
        &[
            ((22, 22), WHITE),
            ((50, 22), RED),
            ((50, 85), [0, 0, 0, 255]),
            ((30, 50), BLUE),
        ],
    );
    // The same layers straight on the page give the same picture.
    let mut placed = layers("root");
    placed[0]["geometry"]["x"] = 20.0.into();
    placed[0]["geometry"]["y"] = 20.0.into();
    assert_eq!(session.rgba().unwrap(), open(&page(placed)).rgba().unwrap());
}

// Partial redraws and culling show the same picture as a full one.

/// Edit one field and compare the patched frame with a fresh one. True when only a part was redrawn.
#[track_caller]
///
/// Checked in the plain page and in an enlarged and a reduced part of it.
fn patched_like_fresh(doc: &Value, id: &str, field: &str, value: &Value) -> bool {
    let part = |x, y, scale| RenderRegion::scaled(x, y, 100.0, 100.0, scale).unwrap();
    patched_like_fresh_in(doc, id, field, value, Some(part(7.25, 3.5, 2.0)));
    patched_like_fresh_in(doc, id, field, value, Some(part(-10.0, -5.5, 0.6)));
    patched_like_fresh_in(doc, id, field, value, None)
}

fn patched_like_fresh_in(
    doc: &Value,
    id: &str,
    field: &str,
    value: &Value,
    region: Option<RenderRegion>,
) -> bool {
    let mut session = open_part(doc, region);
    let revision = doc["manifest"]["revision"].as_u64().unwrap();
    let change = NodeChange {
        id: id.to_string(),
        fields: [(field.to_string(), value.clone())].into_iter().collect(),
    };
    session
        .patch(
            revision,
            revision + 1,
            100.0,
            100.0,
            ProjectionProfile::Shapes,
            &[change],
        )
        .unwrap();
    let mut fresh = doc.clone();
    fresh["manifest"]["revision"] = (revision + 1).into();
    let nodes = fresh["manifest"]["pages"][0]["nodes"]
        .as_array_mut()
        .unwrap();
    nodes.iter_mut().find(|n| n["id"] == id).unwrap()[field] = value.clone();
    let fresh = open_part(&fresh, region);
    let wrong = session
        .rgba()
        .unwrap()
        .chunks(4)
        .zip(fresh.rgba().unwrap().chunks(4))
        .position(|(a, b)| a != b);
    assert_eq!(
        wrong.map(|i| (i % 100, i / 100)),
        None,
        "{id}.{field} = {value} in {region:?}"
    );
    !session.stats().full_redraw
}

fn at(x: f32, y: f32, width: f32, height: f32, rotation: f32) -> Value {
    json!({"x": x, "y": y, "width": width, "height": height, "rotation": rotation})
}

#[test]
fn a_partial_redraw_shows_what_a_full_one_does() {
    let mut style = stroke(3.0, "outer", "miter", &[5.0, 3.0], RED);
    style["corners"] = corners(12.0);
    style["shadows"] = shadow("outer", 9.0, [6.0, 4.0], [0, 0, 0, 160])["shadows"].clone();
    let doc = page(vec![
        with(
            node(
                "card",
                "frame",
                "root",
                [15.0, 15.0, 50.0, 50.0],
                paint(GREY),
            ),
            "surface",
            style,
        ),
        node(
            "in",
            "rect",
            "card",
            [0.0, 0.0, 30.0, 30.0],
            paint([255, 0, 0, 128]),
        ),
        node(
            "g",
            "group",
            "root",
            [60.0, 60.0, 10.0, 10.0],
            json!("none"),
        ),
        node(
            "out",
            "ellipse",
            "g",
            [10.0, 5.0, 25.0, 25.0],
            paint([0, 0, 200, 90]),
        ),
    ]);
    let mut partial = 0;
    for (id, field, value) in [
        ("in", "geometry", at(20.0, 24.0, 30.0, 30.0, 0.0)),
        ("in", "paint", paint(BLUE)),
        ("card", "geometry", at(20.0, 12.0, 44.0, 50.0, 0.0)),
        ("card", "visible", json!(false)),
        ("g", "visible", json!(false)),
        ("g", "geometry", at(50.0, 62.0, 10.0, 10.0, 0.0)),
        ("out", "paint", paint([0, 0, 200, 200])),
        ("in", "geometry", at(0.0, 0.0, 30.0, 30.0, 40.0)),
        ("card", "geometry", at(15.0, 15.0, 50.0, 50.0, 25.0)),
    ] {
        partial += usize::from(patched_like_fresh(&doc, id, field, &value));
    }
    assert!(
        partial >= 7,
        "only turned layers need the whole frame: {partial}"
    );
    let mut turned_card = doc.clone();
    turned_card["manifest"]["pages"][0]["nodes"][1]["geometry"]["rotation"] = 25.0.into();
    for (id, field, value) in [
        ("in", "geometry", at(20.0, 24.0, 30.0, 30.0, 0.0)),
        ("out", "geometry", at(0.0, -10.0, 25.0, 25.0, 0.0)),
        ("card", "geometry", at(15.0, 15.0, 50.0, 50.0, 0.0)),
    ] {
        patched_like_fresh(&turned_card, id, field, &value);
    }
}

#[test]
fn a_redraw_next_to_an_instance_keeps_the_effects_in_it() {
    for effect in [
        json!({"blur": {"kind": "layer", "radius": 20.0}}),
        json!({"blur": {"kind": "background", "radius": 12.0}}),
        json!({"blend": {"mode": "multiply", "isolated": true}}),
    ] {
        let mut doc = instance(vec![
            node("k0", "frame", "", [0.0, 0.0, 60.0, 60.0], json!("none")),
            with(
                node(
                    "k1",
                    "rect",
                    "k0",
                    [10.0, 10.0, 40.0, 40.0],
                    paint([200, 0, 0, 120]),
                ),
                "surface",
                effect,
            ),
        ]);
        let nodes = doc["manifest"]["pages"][0]["nodes"].as_array_mut().unwrap();
        nodes.insert(
            1,
            node(
                "under",
                "rect",
                "root",
                [0.0, 0.0, 100.0, 24.0],
                paint(BLUE),
            ),
        );
        nodes[0]["children"] = json!(["under", "i"]);
        patched_like_fresh(&doc, "under", "geometry", &at(0.0, 0.0, 100.0, 18.0, 0.0));
        patched_like_fresh(&doc, "under", "paint", &paint(GREY));
    }
}

#[test]
fn a_turned_layer_outside_the_view_still_casts_its_shadow_into_it() {
    // The box ends 23 px left of the view. Its shadow lies 20 px along both sides of the turned box,
    // 28 px to the right on the page.
    let doc = page(vec![with(
        turned(
            node("a", "rect", "root", [-56.0, 40.0, 30.0, 20.0], paint(RED)),
            45.0,
        ),
        "surface",
        shadow("outer", 0.0, [20.0, -20.0], [0, 0, 0, 255]),
    )]);
    let mut open_page = doc;
    open_page["manifest"]["pages"][0]["nodes"][0]["kind"] = "group".into();
    let session = open(&open_page);
    let dark = session
        .rgba()
        .unwrap()
        .chunks(4)
        .filter(|p| *p == [0, 0, 0, 255])
        .count();
    assert!(dark > 10, "{dark} px of shadow");
    // A patched frame leaves out what it takes to be outside the view.
    patched_like_fresh(&open_page, "a", "paint", &paint(BLUE));
}

/// Layers with everything that has a length: corners, strokes, dashes, shadows, blurs, text.
fn rich_page() -> Value {
    let mut card = stroke(3.0, "outer", "miter", &[5.0, 3.0], RED);
    card["corners"] = corners(12.0);
    card["shadows"] = shadow("outer", 9.0, [6.0, 4.0], [0, 0, 0, 160])["shadows"].clone();
    let mut round = corners(8.0);
    round = json!({ "corners": round });
    let words = with(
        node(
            "words",
            "text",
            "card",
            [4.0, 26.0, 44.0, 20.0],
            paint(BLUE),
        ),
        "text",
        text("Zażółć", &json!({}))["text"].clone(),
    );
    page(vec![
        with(
            node(
                "card",
                "frame",
                "root",
                [15.0, 15.0, 50.0, 50.0],
                paint(GREY),
            ),
            "surface",
            card,
        ),
        with(
            node(
                "in",
                "rect",
                "card",
                [3.0, 4.0, 25.0, 18.0],
                paint([255, 0, 0, 128]),
            ),
            "surface",
            round,
        ),
        words,
        turned(
            node(
                "tilted",
                "rect",
                "root",
                [66.0, 20.0, 24.0, 16.0],
                paint(BLUE),
            ),
            30.0,
        ),
        node(
            "disk",
            "ellipse",
            "root",
            [60.0, 62.0, 31.0, 25.0],
            paint([0, 120, 0, 200]),
        ),
        with(
            node("soft", "rect", "root", [12.0, 76.0, 22.0, 12.0], paint(RED)),
            "surface",
            shadow("inner", 6.0, [2.0, 2.0], [0, 0, 0, 200]),
        ),
    ])
}

#[test]
fn an_enlarged_raster_shows_the_same_picture_with_more_pixels() {
    let doc = rich_page();
    let plain = open(&doc);
    let small = plain.rgba().unwrap();
    for scale in [2_usize, 4] {
        let side = 100 * scale;
        let region =
            RenderRegion::scaled(0.0, 0.0, side as f32, side as f32, scale as f32).unwrap();
        let large = open_part(&doc, Some(region));
        assert_eq!(large.scene().unwrap().nodes, plain.scene().unwrap().nodes);
        let large = large.rgba().unwrap();
        let (mut total, mut far) = (0.0, Vec::new());
        for (i, pixel) in small.chunks(4).enumerate() {
            let (x, y) = (i % 100, i / 100);
            for channel in 0..3 {
                let sum: usize = (0..scale * scale)
                    .map(|at| {
                        let (cx, cy) = (x * scale + at % scale, y * scale + at / scale);
                        usize::from(large[(cy * side + cx) * 4 + channel])
                    })
                    .sum();
                let off = (sum as f32 / (scale * scale) as f32 - f32::from(pixel[channel])).abs();
                total += off;
                if off > 26.0 {
                    far.push((x, y, channel, off));
                }
            }
        }
        // Averaged back, the larger picture is the plain one: every length grew with the page.
        assert!(total / 30_000.0 < 0.35, "{scale}: {}", total / 30_000.0);
        assert!(far.len() <= 12, "{scale}: {} {far:?}", far.len());
        // And it is drawn at its own size, not blown up from the plain one: in a blown up picture
        // both columns of a pair are always equal.
        let new = (0..side * side / 2)
            .filter(|pair| {
                let i = pair * 8;
                large[i..i + 4] != large[i + 4..i + 8]
            })
            .count();
        assert!(new > 400 * scale, "{scale}: {new} pairs differ");
    }
}

/// The same pixels. Two windows count from different places, so a colour may be rounded otherwise.
#[track_caller]
fn assert_same(a: &ProjectionSession, b: &ProjectionSession, context: &str) {
    let (a, b) = (a.rgba().unwrap(), b.rgba().unwrap());
    assert_eq!(a.len(), b.len(), "{context}");
    let far = a.iter().zip(b).filter(|(a, b)| a.abs_diff(**b) > 1).count();
    assert_eq!(far, 0, "{context}");
}

#[test]
fn moving_the_view_shows_what_opening_there_does() {
    let doc = rich_page();
    let part = |x, y, scale| RenderRegion::scaled(x, y, 120.0, 90.0, scale).unwrap();
    let mut session = open_part(&doc, Some(part(0.0, 0.0, 1.0)));
    let scene = session.scene().unwrap().nodes.clone();
    for region in [
        part(0.0, 0.0, 2.0),
        part(13.375, 9.25, 2.0),
        part(-40.0, -30.0, 0.5),
        part(-300.0, -200.0, 0.125),
        part(50.0, 40.0, 8.0),
        part(0.0, 0.0, 1.0),
    ] {
        session.set_region(region).unwrap();
        session.rasterize_pending();
        let fresh = open_part(&doc, Some(region));
        assert_same(&session, &fresh, &format!("{region:?}"));
        assert_eq!(
            session.scene().unwrap().nodes,
            scene,
            "boxes stay in page px"
        );
        assert_eq!(session.scene().unwrap().width, 120);
        expect_hits(&session, &[((20.0, 45.0), "words"), ((75.0, 75.0), "disk")]);
    }
    // A move by less than the window keeps the pixels that stay and draws the strips beside them.
    session.set_region(part(5.0, 5.0, 2.0)).unwrap();
    session.rasterize_pending();
    for (x, y) in [
        (15.0, 5.0),
        (15.0, 12.5),
        (2.5, 1.0),
        (20.0, -8.0),
        (30.0, 5.5),
    ] {
        let region = part(x, y, 2.0);
        session.set_region(region).unwrap();
        session.rasterize_pending();
        assert!(!session.stats().full_redraw, "{region:?}");
        assert!(session.stats().pixels_redrawn < 120 * 90, "{region:?}");
        assert_same(
            &session,
            &open_part(&doc, Some(region)),
            &format!("{region:?}"),
        );
    }
    // Far away the page is laid out around the new place.
    let far = part(900_000.0, 0.0, 1.0);
    session.set_region(far).unwrap();
    session.rasterize_pending();
    assert!(session.rgba().unwrap().iter().all(|byte| *byte == 0));
    session.set_region(part(0.0, 0.0, 2.0)).unwrap();
    session.rasterize_pending();
    let fresh = open_part(&doc, Some(part(0.0, 0.0, 2.0)));
    assert_same(&session, &fresh, "back");
    assert_eq!(session.scene().unwrap().nodes, scene);
}

#[test]
fn a_region_has_a_usable_scale_and_size() {
    let scaled = |scale, side| RenderRegion::scaled(0.5, 0.5, side, side, scale);
    assert!(scaled(0.1, 4096.0).is_ok());
    for scale in [0.0, -1.0, f32::NAN, f32::INFINITY, 1000.0] {
        assert!(scaled(scale, 10.0).is_err(), "{scale}");
    }
    assert!(scaled(1.0, 4097.0).is_err());
    assert!(scaled(1.0, 10.5).is_err());
}

const BOX_SANS: &[u8] =
    include_bytes!("../../../../packages/core/src/__fixtures__/fonts/box-regular.ttf");

/// A page with a project font and one text layer drawn with `font_id`.
fn project_font_page(sha256: &str, characters: &str, font_id: &str) -> Value {
    let mut doc = page(vec![text(characters, &json!({ "font_id": font_id }))]);
    doc["fonts"] = json!([{
        "sha256": sha256, "family": "Box Sans", "name": "box-regular.ttf", "weight": 400,
        "license": "not stated", "source": {"kind": "file"}
    }]);
    doc
}

#[test]
fn a_layer_and_a_text_style_draw_the_font_of_the_project() {
    let sha = "11".repeat(32);
    let face = format!("font:{sha}@400");
    lh_text::register_project_font(&sha, BOX_SANS).unwrap();
    let layer = open(&project_font_page(&sha, "AA", &face));
    assert!(codes(&layer).is_empty(), "{:?}", codes(&layer));
    let inter = open(&page(vec![text("AA", &json!({}))]));
    assert_ne!(layer.rgba().unwrap(), inter.rgba().unwrap());

    // A text style names the family and the weight; the nearest file of that family is drawn.
    let mut styled = project_font_page(&sha, "AA", "inter-regular-4.0");
    styled["manifest"]["pages"][0]["nodes"][1]["token_bindings"] = json!({"typography": "ty"});
    styled["tokens"] = typography(16.0, 20.0);
    styled["tokens"][0]["value"]["font_family"] = json!("Box Sans");
    styled["tokens"][0]["value"]["font_weight"] = json!(700);
    let mut same = project_font_page(&sha, "AA", &face);
    same["manifest"]["pages"][0]["nodes"][1]["text"]["line_height"] = json!(20.0);
    assert_eq!(open(&styled).rgba().unwrap(), open(&same).rgba().unwrap());
}

#[test]
fn letters_the_font_of_the_project_lacks_are_named() {
    let sha = "12".repeat(32);
    lh_text::register_project_font(&sha, BOX_SANS).unwrap();
    let session = open(&project_font_page(&sha, "Aż ł", &format!("font:{sha}@400")));
    let scene = session.scene().unwrap();
    let missing: Vec<_> = scene
        .diagnostics
        .iter()
        .filter(|d| d.code == "FONT_LETTERS_MISSING")
        .collect();
    assert_eq!(missing.len(), 1, "{:?}", scene.diagnostics);
    assert!(missing[0].message.contains("ż ł"), "{}", missing[0].message);
    assert!(!codes(&session).contains(&"MISSING_GLYPH".to_string()));
}

#[test]
fn a_project_face_whose_file_is_not_here_is_not_drawn_with_another_typeface() {
    let sha = "13".repeat(32);
    let session = open(&project_font_page(&sha, "AA", &format!("font:{sha}@400")));
    println!("{:?}", session.scene().unwrap().diagnostics);
    let empty = open(&page(vec![]));
    assert_eq!(session.rgba().unwrap(), empty.rgba().unwrap());
    assert_eq!(codes(&session), ["FONT_FILE_MISSING"]);
}

// Opacity of a layer (`paint.opacity.1`): the layer and what is in it fade as one picture.

fn faded(layer: Value, opacity: f64) -> Value {
    with(layer, "opacity", json!(opacity))
}

/// Red and blue overlapping in the group `g` over the white page.
fn pair(opacity: f64) -> Vec<Value> {
    vec![
        faded(
            node(
                "g",
                "group",
                "root",
                [10.0, 10.0, 80.0, 80.0],
                json!("none"),
            ),
            opacity,
        ),
        node("a", "rect", "g", [0.0, 0.0, 50.0, 50.0], paint(RED)),
        node("b", "rect", "g", [30.0, 30.0, 50.0, 50.0], paint(BLUE)),
    ]
}

const HALF_RED: [u8; 4] = [227, 127, 127, 255];
const HALF_BLUE: [u8; 4] = [127, 127, 227, 255];

#[test]
fn a_faded_group_is_one_picture() {
    let session = open(&page(pair(0.5)));
    assert!(codes(&session).is_empty(), "{:?}", codes(&session));
    // Where the two overlap, only the upper one shows: at half over the white page.
    expect(
        &session,
        &[
            ((20, 20), HALF_RED),
            ((80, 80), HALF_BLUE),
            ((50, 50), HALF_BLUE),
            ((80, 20), WHITE),
        ],
    );
}

#[test]
fn nested_opacities_multiply() {
    let mut layers = pair(0.5);
    layers[0]["parent_id"] = json!("outer");
    layers.push(faded(
        node(
            "outer",
            "frame",
            "root",
            [0.0, 0.0, 100.0, 100.0],
            json!("none"),
        ),
        0.5,
    ));
    let quarter = [241, 191, 191, 255];
    expect(&open(&page(layers)), &[((20, 20), quarter)]);
}

#[test]
fn a_faded_layer_of_one_shape_or_one_text_shows_what_is_below() {
    for kind in ["rect", "ellipse", "frame"] {
        let layer = node("s", kind, "root", [10.0, 10.0, 80.0, 80.0], paint(RED));
        expect(
            &open(&page(vec![faded(layer, 0.5)])),
            &[((50, 50), HALF_RED)],
        );
    }
    let words = faded(text("HHHH", &json!({})), 0.5);
    let session = open(&page(vec![words]));
    let darkest = session
        .rgba()
        .unwrap()
        .as_chunks::<4>()
        .0
        .iter()
        .map(|pixel| pixel[1])
        .min()
        .unwrap();
    assert!((125..=130).contains(&darkest), "{darkest}");
}

#[test]
fn a_layer_at_zero_is_not_drawn_and_keeps_its_place_and_its_clicks() {
    let session = open(&page(pair(0.0)));
    expect(&session, &[((20, 20), WHITE), ((50, 50), WHITE)]);
    assert_eq!(scene_node(&session, "a").width, 50.0);
    expect_hits(&session, &[((20.0, 20.0), "a"), ((50.0, 50.0), "b")]);
    expect_hits(&open(&page(pair(0.5))), &[((50.0, 50.0), "b")]);
}

#[test]
fn an_opacity_of_one_changes_no_pixel() {
    let without = {
        let mut layers = pair(1.0);
        layers[0].as_object_mut().unwrap().remove("opacity");
        open(&page(layers))
    };
    assert_same(&open(&page(pair(1.0))), &without, "opacity 1");
}

#[test]
fn a_faded_layer_keeps_stroke_shadow_blend_corners_and_mask_together() {
    let at = [20.0, 20.0, 40.0, 40.0];
    let styled = |surface: Value| {
        faded(
            with(
                node("s", "rect", "root", at, paint(RED)),
                "surface",
                surface,
            ),
            0.5,
        )
    };
    // The stroke covers the fill; neither shows through the other.
    let edged = open(&page(vec![styled(stroke(
        6.0,
        "inner",
        "miter",
        &[],
        BLUE,
    ))]));
    expect(&edged, &[((23, 40), HALF_BLUE), ((40, 40), HALF_RED)]);
    let shaded = open(&page(vec![styled(shadow(
        "outer",
        0.0,
        [10.0, 10.0],
        BLUE,
    ))]));
    expect(&shaded, &[((65, 50), HALF_BLUE), ((40, 40), HALF_RED)]);
    let multiplied = open(&page(vec![
        node(
            "under",
            "rect",
            "root",
            [0.0, 0.0, 100.0, 100.0],
            paint(BLUE),
        ),
        styled(json!({"blend": {"mode": "multiply", "isolated": false}})),
    ]));
    expect(
        &multiplied,
        &[((40, 40), [0, 0, 100, 255]), ((90, 90), BLUE)],
    );
    let round = open(&page(vec![
        faded(
            with(
                node("f", "frame", "root", [10.0, 10.0, 80.0, 80.0], paint(GREY)),
                "surface",
                json!({"corners": corners(40.0)}),
            ),
            0.5,
        ),
        node("s", "rect", "f", [0.0, 0.0, 80.0, 80.0], paint(RED)),
    ]));
    expect(&round, &[((13, 13), WHITE), ((50, 50), HALF_RED)]);
    let masked = open(&page(vec![
        styled(json!({"mask": {"mask_id": "m", "kind": "alpha"}})),
        node("m", "ellipse", "root", at, paint(WHITE)),
    ]));
    expect(&masked, &[((22, 22), WHITE), ((40, 40), HALF_RED)]);
}

#[test]
fn a_faded_frame_blurs_what_is_behind_it_half_as_much() {
    let doc = |opacity: f64| {
        page(vec![
            node(
                "under",
                "rect",
                "root",
                [0.0, 0.0, 50.0, 100.0],
                paint(BLUE),
            ),
            faded(
                with(
                    node(
                        "glass",
                        "frame",
                        "root",
                        [20.0, 20.0, 60.0, 60.0],
                        json!("none"),
                    ),
                    "surface",
                    json!({"blur": {"kind": "background", "radius": 8.0}}),
                ),
                opacity,
            ),
        ])
    };
    let pixel = |session: &ProjectionSession| session.rgba().unwrap()[(50 * 100 + 52) * 4];
    let (sharp, full, half) = (
        pixel(&open(&doc(0.0))),
        pixel(&open(&doc(1.0))),
        pixel(&open(&doc(0.5))),
    );
    assert!(full.abs_diff(sharp) > 20, "{sharp} {full}");
    let mean = (u16::from(sharp) + u16::from(full)) / 2;
    assert!(u16::from(half).abs_diff(mean) <= 2, "{sharp} {half} {full}");
}

#[test]
fn a_changed_opacity_is_redrawn() {
    let doc = page(pair(0.5));
    for opacity in [0.0, 0.25, 0.8] {
        patched_like_fresh(&doc, "g", "opacity", &json!(opacity));
        patched_like_fresh(&doc, "a", "opacity", &json!(opacity));
    }
    // And a change below a faded layer.
    patched_like_fresh(&doc, "a", "paint", &paint(GREY));
}

#[test]
fn an_instance_fades_its_component_and_its_own_opacity_multiplies() {
    let layers = vec![
        faded(
            node("k0", "frame", "", [0.0, 0.0, 60.0, 60.0], json!("none")),
            0.5,
        ),
        node("k1", "rect", "k0", [0.0, 0.0, 40.0, 40.0], paint(RED)),
        node("k2", "rect", "k0", [20.0, 20.0, 40.0, 40.0], paint(BLUE)),
    ];
    let mut doc = instance(layers);
    let session = open(&doc);
    assert!(codes(&session).is_empty(), "{:?}", codes(&session));
    expect(&session, &[((30, 30), HALF_RED), ((50, 50), HALF_BLUE)]);
    let layer = &mut doc["manifest"]["pages"][0]["nodes"][1];
    assert_eq!(layer["id"], "i");
    layer["opacity"] = json!(0.5);
    expect(&open(&doc), &[((30, 30), [241, 191, 191, 255])]);
}

/// Whether some pixel within `rows` is (nearly) of this colour.
fn has_colour(session: &ProjectionSession, rows: std::ops::Range<usize>, want: [u8; 4]) -> bool {
    let rgba = session.rgba().unwrap();
    rows.flat_map(|y| (0..100).map(move |x| (y * 100 + x) * 4))
        .any(|at| {
            rgba[at..at + 4]
                .iter()
                .zip(want)
                .all(|(a, b)| a.abs_diff(b) <= 8)
        })
}

#[test]
fn the_colour_of_a_range_is_on_its_letters_only() {
    let runs = json!({"runs": [{"start": 2, "end": 4, "color": colour(BLUE)}]});
    let session = open(&page(vec![text("HH\u{a0}H", &runs)]));
    assert!(codes(&session).is_empty(), "{:?}", codes(&session));
    assert!(has_colour(&session, 0..100, RED) && has_colour(&session, 0..100, BLUE));
    // The outlines are those of the plain text.
    let plain = open(&page(vec![text("HH\u{a0}H", &json!({}))]));
    assert_eq!(ink_box(&session), ink_box(&plain));
    // A range paints even where the layer has no fill.
    let mut layer = text("HH\u{a0}H", &runs);
    layer["paint"] = json!("none");
    let session = open(&page(vec![layer]));
    assert!(has_colour(&session, 0..100, BLUE) && !has_colour(&session, 0..100, RED));
}

fn ink_box(session: &ProjectionSession) -> (usize, usize, usize, usize) {
    let rgba = session.rgba().unwrap();
    let inked = |x: usize, y: usize| rgba[(y * 100 + x) * 4..][..3] != WHITE[..3];
    let columns: Vec<usize> = (0..100)
        .filter(|x| (0..100).any(|y| inked(*x, y)))
        .collect();
    let rows: Vec<usize> = (0..100)
        .filter(|y| (0..100).any(|x| inked(x, *y)))
        .collect();
    (
        columns[0],
        columns[columns.len() - 1],
        rows[0],
        rows[rows.len() - 1],
    )
}

#[test]
fn a_bold_or_larger_range_is_measured_as_it_is_drawn() {
    let hugging = |extra: Value| {
        let layer = with(text("iiii", &extra), "size_mode", json!(["hug", "hug"]));
        let session = open(&page(vec![layer]));
        let hit = session
            .scene()
            .unwrap()
            .nodes
            .iter()
            .find(|n| n.id == "t")
            .cloned();
        (ink_box(&session), format!("{:?}", hit.unwrap()))
    };
    let plain = hugging(json!({}));
    let bold = hugging(json!({"runs": [{"start": 0, "end": 4, "font_weight": 700}]}));
    let large = hugging(json!({"runs": [{"start": 0, "end": 1, "font_size": 32.0}]}));
    assert!(bold.0.1 > plain.0.1, "{bold:?} {plain:?}");
    assert_ne!(bold.1, plain.1);
    assert!(large.0.3 > plain.0.3, "{large:?} {plain:?}");
    assert_ne!(large.1, plain.1);
}

#[test]
fn a_case_is_measured_and_drawn_as_if_the_letters_were_typed_so() {
    let hugging = |characters: &str, extra: Value| {
        let layer = with(text(characters, &extra), "size_mode", json!(["hug", "hug"]));
        let session = open(&page(vec![layer]));
        let box_ = format!("{:?}", scene_node(&session, "t"));
        let pixels = session.rgba().unwrap().to_vec();
        (pixels, box_)
    };
    let capitals = hugging(
        "ab ab",
        json!({"runs": [{"start": 0, "end": 5, "case": "upper"}]}),
    );
    assert_eq!(capitals, hugging("AB AB", json!({})));
    let words = hugging(
        "ab ab",
        json!({"runs": [{"start": 0, "end": 5, "case": "title"}]}),
    );
    assert_eq!(words, hugging("Ab Ab", json!({})));
}

#[test]
fn superscript_and_the_look_of_an_underline_are_redrawn() {
    let doc = page(vec![with(
        text("H H H H H H", &json!({})),
        "size_mode",
        json!(["fixed", "hug"]),
    )]);
    for extra in [
        json!({"runs": [{"start": 2, "end": 5, "position": "super"}]}),
        json!({"runs": [{"start": 2, "end": 5, "position": "sub"}]}),
        json!({"runs": [{"start": 0, "end": 5, "underline": true, "underline_thickness": 4,
            "underline_offset": -6, "underline_color": colour(BLUE)}]}),
    ] {
        let next = text("H H H H H H", &extra)["text"].clone();
        patched_like_fresh(&doc, "t", "text", &next);
    }
}

#[test]
fn an_italic_the_typeface_does_not_have_is_named_and_not_slanted() {
    let italic = json!({"runs": [{"start": 0, "end": 2, "italic": true}]});
    let session = open(&page(vec![text("HH", &italic)]));
    assert_eq!(codes(&session), ["FONT_ITALIC_MISSING"]);
    let plain = open(&page(vec![text("HH", &json!({}))]));
    assert_eq!(session.rgba().unwrap(), plain.rgba().unwrap());
}

#[test]
fn a_changed_range_is_redrawn() {
    let doc = page(vec![with(
        text("H H H H H H", &json!({})),
        "size_mode",
        json!(["fixed", "hug"]),
    )]);
    for extra in [
        json!({"runs": [{"start": 0, "end": 3, "color": colour(BLUE)}]}),
        json!({"runs": [{"start": 0, "end": 3, "font_size": 24.0, "underline": true}]}),
        json!({"runs": [{"start": 2, "end": 5, "strikethrough": true}]}),
    ] {
        let next = text("H H H H H H", &extra)["text"].clone();
        patched_like_fresh(&doc, "t", "text", &next);
    }
}

#[test]
fn a_link_reports_where_it_stands_and_moves_with_its_layer() {
    let runs = json!({"runs": [{"start": 3, "end": 5, "link": "https://example.com/"}]});
    let links = |layer: Value| scene_node(&open(&page(vec![layer])), "t").links;
    let one = links(text("go to it", &runs));
    assert_eq!(one.len(), 1);
    assert_eq!(one[0].url, "https://example.com/");
    assert!(
        one[0].x > 20.0 && one[0].width > 5.0 && one[0].height > 15.0,
        "{one:?}"
    );
    assert!(links(text("go to it", &json!({}))).is_empty());
    // A turned layer turns its links about its own centre.
    let turned_one = links(turned(text("go to it", &runs), 90.0));
    assert!((turned_one[0].rotation - 90.0).abs() < f32::EPSILON);
    assert!((turned_one[0].y - one[0].y).abs() > 5.0, "{turned_one:?}");
    // A link below the box of the layer is cut off with its letters.
    let mut low = text(
        "\n\n\n\n\n\n\ngo",
        &json!({"runs": [
            {"start": 7, "end": 9, "link": "https://example.com/"}
        ]}),
    );
    low["geometry"]["height"] = json!(40.0);
    assert!(links(low).is_empty());
}

/// A frame 20 x 20 at (10,10) holding a red box that reaches beyond its right edge.
fn small_frame(clip: Option<bool>) -> Vec<Value> {
    let mut frame = node(
        "f",
        "frame",
        "root",
        [10.0, 10.0, 20.0, 20.0],
        json!("none"),
    );
    if let Some(clip) = clip {
        frame["clip_content"] = clip.into();
    }
    vec![
        frame,
        node("r", "rect", "f", [10.0, 5.0, 40.0, 10.0], paint(RED)),
    ]
}

#[test]
fn a_frame_that_does_not_clip_shows_what_is_outside_it() {
    let clipped = open(&page(small_frame(None)));
    expect(&clipped, &[((25, 20), RED), ((45, 20), WHITE)]);
    assert!(codes(&clipped).is_empty());
    let open_frame = open(&page(small_frame(Some(false))));
    expect(&open_frame, &[((25, 20), RED), ((45, 20), RED)]);
    assert!(codes(&open_frame).is_empty());
}

#[test]
fn an_outer_frame_still_clips_and_an_instance_takes_the_choice_of_its_component() {
    let mut layers = small_frame(Some(false));
    let mut outer = node("o", "frame", "root", [0.0, 0.0, 40.0, 100.0], json!("none"));
    outer["clip_content"] = Value::Null;
    layers[0]["parent_id"] = "o".into();
    layers.insert(0, outer);
    expect(&open(&page(layers)), &[((35, 20), RED), ((45, 20), WHITE)]);
    let mut frame = small_frame(Some(false));
    frame[0]["parent_id"] = Value::Null;
    // The instance is at (20,20), its box starts at (10,5) in it.
    expect(&open(&instance(frame)), &[((55, 30), RED)]);
}

fn across(from: [u8; 4], to: [u8; 4]) -> Value {
    json!([{"id": "g", "visible": true, "opacity": 1.0, "blend": "normal", "paint": {"kind": "gradient",
        "gradient": {"kind": "linear", "x0": 0.0, "y0": 0.0, "x1": 1.0, "y1": 0.0, "stops": [
            {"id": "a", "offset": 0.0, "color": colour(from)},
            {"id": "b", "offset": 1.0, "color": colour(to)}]}}}])
}

/// The colours of the pixels of `session` that are far from white.
fn inked(session: &ProjectionSession) -> Vec<(usize, [u8; 4])> {
    let rgba = session.rgba().unwrap();
    (0..100 * 100)
        .filter(|at| rgba[at * 4 + 1] < 128)
        .map(|at| (at % 100, rgba[at * 4..at * 4 + 4].try_into().unwrap()))
        .collect()
}

#[test]
fn a_surface_on_a_text_is_drawn_only_when_it_is_meant_for_its_letters() {
    let words = |surface: Value| {
        let layer = text("HHHHHHH", &json!({"font_size": 16.0}));
        open(&page(vec![with(layer, "surface", surface)]))
    };
    let plain = open(&page(vec![text("HHHHHHH", &json!({"font_size": 16.0}))]));
    // A surface an old file holds on a text stays unseen.
    let dormant = words(json!({"fills": across(BLUE, BLUE)}));
    assert_eq!(dormant.rgba().unwrap(), plain.rgba().unwrap());

    let painted = words(json!({"on_content": true, "fills": across([0, 0, 0, 255], BLUE)}));
    assert!(codes(&painted).is_empty());
    let pixels = inked(&painted);
    // Red ink would be redder than it is green; a smoothed edge over white is not.
    assert!(pixels.iter().all(|(_, p)| p[0] <= p[1]), "no red is left");
    let shade = |column: fn(usize) -> bool| {
        let blues: Vec<u32> = pixels
            .iter()
            .filter(|(x, _)| column(*x))
            .map(|(_, p)| u32::from(p[2]))
            .collect();
        // The darkest pixel is one inside a letter, not on its smoothed edge.
        blues.iter().min().copied().unwrap()
    };
    // The box runs from 10 to 90, and the gradient with it.
    assert!(shade(|x| x < 20) < 40);
    assert!(shade(|x| x > 60) > 110);

    let outlined = words(
        json!({"on_content": true, "strokes": [{"id": "s", "visible": true,
        "thickness": 2.0, "align": "outer", "cap": "butt", "join": "round", "dash": [],
        "color": colour(BLUE)}]}),
    );
    let (left, right, top, bottom) = ink(&plain, 0..100);
    let (wider_left, wider_right, higher, lower) = ink(&outlined, 0..100);
    assert!(
        wider_left < left && wider_right > right,
        "{wider_left} {wider_right}"
    );
    assert!(higher < top && lower > bottom, "{higher} {lower}");
}

#[test]
fn a_text_casts_shadows_blurs_and_mixes_once_its_letters_are_painted() {
    let words = |surface: Value, opacity: f64| {
        let layer = text("HHHHHHH", &json!({"font_size": 16.0}));
        let layer = with(layer, "surface", surface);
        open(&page(vec![with(layer, "opacity", json!(opacity))]))
    };
    let plain = open(&page(vec![text("HHHHHHH", &json!({"font_size": 16.0}))]));
    let (_, _, top, bottom) = ink(&plain, 0..100);
    let blue = |session: &ProjectionSession| -> Vec<usize> {
        let rgba = session.rgba().unwrap();
        (0..100 * 100)
            .filter(|at| rgba[at * 4 + 2] > 190 && rgba[at * 4] < 60)
            .map(|at| at / 100)
            .collect()
    };
    let drop = json!({"id": "s", "visible": true, "kind": "outer", "blur": 0.0, "spread": 0.0,
        "offset_x": 0.0, "offset_y": 40.0, "color": colour(BLUE)});
    for opacity in [1.0, 0.9] {
        let shadowed = words(
            json!({"on_content": true, "shadows": [drop.clone()]}),
            opacity,
        );
        assert!(codes(&shadowed).is_empty());
        // The shadow lies 40 px below the letters, beyond the box of the layer.
        let rows = blue(&shadowed);
        if opacity == 1.0 {
            assert!(!rows.is_empty());
            assert!(
                rows.iter().all(|y| *y >= top + 40 && *y <= bottom + 40),
                "{rows:?}"
            );
        } else {
            let rgba = shadowed.rgba().unwrap();
            assert!((top + 40..=bottom + 40).any(|y| (0..100).any(|x| {
                let at = (y * 100 + x) * 4;
                rgba[at + 2] > 190 && rgba[at] < 80
            })));
        }
    }
    // Without the opt-in an old shadow on a text stays unseen.
    let dormant = words(json!({"shadows": [drop]}), 1.0);
    assert_eq!(dormant.rgba().unwrap(), plain.rgba().unwrap());

    let soft = words(
        json!({"on_content": true, "blur": {"kind": "layer", "radius": 2.0}}),
        1.0,
    );
    // The blur spreads ink past the letters.
    let touched = |session: &ProjectionSession| {
        let rgba = session.rgba().unwrap();
        (0..100 * 100).filter(|at| rgba[at * 4 + 1] < 250).count()
    };
    assert!(touched(&soft) > touched(&plain));

    // Difference with the white page turns red letters cyan.
    for opacity in [1.0, 0.9] {
        let mixed = words(
            json!({"on_content": true, "blend": {"mode": "difference", "isolated": false}}),
            opacity,
        );
        assert!(inked(&mixed).is_empty(), "opacity {opacity}");
    }
}

// Paragraphs of a text (`text.paragraph.2`).

#[test]
fn lines_stand_at_the_top_in_the_middle_or_at_the_bottom_of_the_box() {
    let draw = |characters: &str, extra: Value| open(&page(vec![text(characters, &extra)]));
    let top = draw("H", json!({"line_height": 20}));
    let middle = draw("H", json!({"line_height": 20, "vertical_align": "middle"}));
    let bottom = draw("H", json!({"line_height": 20, "vertical_align": "bottom"}));
    for session in [&top, &middle, &bottom] {
        assert!(codes(session).is_empty(), "{:?}", codes(session));
    }
    // The box is 80 px high and the line 20: 60 px are free.
    let rows = |session: &ProjectionSession| ink(session, 0..100).2;
    assert_eq!(rows(&middle) - rows(&top), 30);
    assert_eq!(rows(&bottom) - rows(&top), 60);
    // Lines higher than the box start at its top whatever the alignment says.
    let many = "H\nH\nH\nH\nH";
    assert_eq!(
        draw(many, json!({"line_height": 20, "vertical_align": "bottom"}))
            .rgba()
            .unwrap(),
        draw(many, json!({"line_height": 20})).rgba().unwrap()
    );
    // An empty text draws nothing and has no fault.
    let empty = draw("", json!({"vertical_align": "bottom", "trim": "cap"}));
    assert!(codes(&empty).is_empty(), "{:?}", codes(&empty));
}

#[test]
fn a_trimmed_text_runs_from_the_cap_height_to_the_baseline_and_keeps_its_tails() {
    let draw = |characters: &str, extra: Value| {
        let mut layer = text(characters, &extra);
        layer["size_mode"] = json!(["fixed", "hug"]);
        open(&page(vec![layer]))
    };
    let trimmed = draw("H", json!({"line_height": 40, "trim": "cap"}));
    assert!(codes(&trimmed).is_empty(), "{:?}", codes(&trimmed));
    // The cap height of Inter at 16 px.
    let height = scene_node(&trimmed, "t").height;
    assert!((height - 11.64).abs() < 0.05, "{height}");
    let (_, _, first, last) = ink(&trimmed, 0..100);
    assert!(
        (10..=11).contains(&first) && (20..=22).contains(&last),
        "{first} {last}"
    );
    // The tail of a "p" hangs below the box and is not cut.
    let tail = draw("p", json!({"line_height": 16, "trim": "cap"}));
    assert!(ink(&tail, 0..100).3 >= 23, "{:?}", ink(&tail, 0..100));
}

#[test]
fn a_changed_paragraph_field_is_redrawn_like_a_fresh_picture() {
    const TWO: &str = "Hp H H H H H\nHp";
    let doc = page(vec![text(TWO, &json!({"trim": "cap", "line_height": 14}))]);
    for extra in [
        json!({"paragraph_spacing": 12}),
        json!({"paragraph_indent": 20}),
        json!({"justify": true}),
        json!({"vertical_align": "bottom"}),
        json!({"trim": "cap", "paragraph_spacing": 4}),
        json!({"trim": null}),
    ] {
        let next = text(TWO, &extra)["text"].clone();
        patched_like_fresh(&doc, "t", "text", &next);
    }
}

#[test]
fn an_instance_draws_the_paragraph_fields_of_its_component() {
    let draw = |extra: Value| {
        let mut frame = node("c", "frame", "", [0.0, 0.0, 60.0, 60.0], paint(WHITE));
        frame["id"] = json!("c");
        let mut layer = text("H\nH", &extra);
        layer["parent_id"] = json!("c");
        layer["geometry"] = at(0.0, 0.0, 60.0, 60.0, 0.0);
        let session = open(&instance(vec![frame, layer]));
        assert!(codes(&session).is_empty(), "{:?}", codes(&session));
        ink(&session, 0..100)
    };
    let plain = draw(json!({"line_height": 16}));
    let spaced = draw(json!({"line_height": 16, "paragraph_spacing": 20}));
    let bottom =
        draw(json!({"line_height": 16, "paragraph_spacing": 20, "vertical_align": "bottom"}));
    // Two lines of 16 px with 20 px between them end 8 px higher than the box of 60 px.
    assert_eq!(spaced.3 - plain.3, 20);
    assert_eq!((bottom.2 - spaced.2, bottom.3 - spaced.3), (8, 8));
}

// Lists of a text (`text.lists.1`).

#[test]
fn list_items_are_drawn_with_their_markers_and_hanging_ones_are_not_cut_off() {
    let draw = |extra: Value| {
        let mut layer = text("H\nH", &extra);
        layer["geometry"] = at(30.0, 0.0, 60.0, 60.0, 0.0);
        let session = open(&page(vec![layer]));
        assert!(codes(&session).is_empty(), "{:?}", codes(&session));
        session
    };
    let items = json!([{"paragraph": 0, "kind": "bullet"}, {"paragraph": 1, "kind": "number"}]);
    let plain = draw(json!({"line_height": 20}));
    let listed = draw(json!({"line_height": 20, "list_items": items}));
    let hanging = draw(json!({"line_height": 20, "list_items": items, "hanging_bullets": true}));
    // Inside the box the words move 1.5 em further in, the markers stand where the words were.
    let left = |session: &ProjectionSession| ink(session, 0..100).0;
    assert!(left(&listed) >= left(&plain), "{}", left(&listed));
    assert!(ink(&listed, 0..100).1 - ink(&plain, 0..100).1 >= 23);
    // Hanging markers leave the words in place and are drawn left of the box.
    assert!(left(&hanging) < 30, "{}", left(&hanging));
    assert_eq!(ink(&hanging, 0..100).1, ink(&plain, 0..100).1);
    // A patch draws what a fresh picture draws.
    let doc = page(vec![text("H\nH", &json!({"line_height": 20}))]);
    for extra in [
        json!({"list_items": items}),
        json!({"list_items": items, "list_spacing": 12}),
        json!({"list_items": items, "hanging_bullets": true}),
    ] {
        let next = text("H\nH", &extra)["text"].clone();
        patched_like_fresh(&doc, "t", "text", &next);
    }
}

/// Letters that stand outside their box take the paint of the letters like the others.
#[test]
fn painted_letters_outside_the_box_of_a_text_are_drawn() {
    let draw = |characters: &str, extra: &Value, surface: Option<Value>| {
        let mut layer = text(characters, extra);
        layer["size_mode"] = json!(["fixed", "hug"]);
        if let Some(surface) = surface {
            layer = with(layer, "surface", surface);
        }
        open(&page(vec![layer]))
    };
    let painted = json!({"on_content": true, "fills": across(BLUE, BLUE)});
    let outlined = json!({"on_content": true, "strokes": [{"id": "s", "visible": true,
        "thickness": 2.0, "align": "outer", "cap": "butt", "join": "round", "dash": [],
        "color": colour(BLUE)}]});
    let items = json!([{"kind": "bullet", "level": 0}, {"kind": "bullet", "level": 0}]);
    let listed = json!({"line_height": 20, "list_items": items, "hanging_bullets": true});
    let trimmed = json!({"line_height": 16, "trim": "cap"});
    // A range with a colour of its own keeps it, outside the box as well.
    let ranged = json!({"line_height": 16, "trim": "cap", "runs": [
        {"start": 0, "end": 1, "color": colour(BLUE)}]});
    for (characters, extra) in [("p", &trimmed), ("H\nH", &listed), ("pp", &ranged)] {
        let plain = ink(&draw(characters, extra, None), 0..100);
        assert_eq!(
            ink(&draw(characters, extra, Some(painted.clone())), 0..100),
            plain,
            "{characters:?} filled"
        );
        let around = ink(&draw(characters, extra, Some(outlined.clone())), 0..100);
        assert!(
            around.0 < plain.0 && around.3 > plain.3,
            "{characters:?} outlined {around:?} {plain:?}"
        );
    }
}

/// The keys of `packages/core` against what this engine knows, by one sample that holds them all. A key
/// that is missing here is dropped by the engine, or warned about as a setting that changes no drawing.
#[test]
fn every_key_of_the_core_types_is_known_to_the_engine() {
    let sample: Value = serde_json::from_str(include_str!(
        "../../../../packages/core/src/__fixtures__/known-keys.json"
    ))
    .unwrap();
    let keys = |value: &Value| {
        let mut keys: Vec<String> = value.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        keys
    };
    let mut body: Vec<String> = lh_core::TEXT_BODY_KEYS
        .iter()
        .map(|key| (*key).to_string())
        .collect();
    body.sort();
    assert_eq!(body, keys(&sample["text"]), "text");
    // What the engine reads and writes again holds every key it was given.
    fn kept<T: serde::de::DeserializeOwned + serde::Serialize>(value: &Value) -> Value {
        serde_json::to_value(serde_json::from_value::<T>(value.clone()).unwrap()).unwrap()
    }
    use lh_core::surface::{BlurEffect, FillLayer, NodeSurface, ShadowEffect, StrokeLayer};
    for (name, read) in [
        ("surface", kept::<NodeSurface>(&sample["surface"])),
        ("stroke", kept::<StrokeLayer>(&sample["stroke"])),
        ("fill", kept::<FillLayer>(&sample["fill"])),
        ("shadow", kept::<ShadowEffect>(&sample["shadow"])),
        ("blur", kept::<BlurEffect>(&sample["blur"])),
    ] {
        assert_eq!(keys(&read), keys(&sample[name]), "{name}");
    }
}

#[test]
fn every_kind_of_layer_mixes_with_what_is_below_it() {
    let difference = json!({"blend": {"mode": "difference", "isolated": true}});
    // Difference with the white page: red turns cyan.
    let cyan = [55, 255, 255, 255];
    let at = [20.0, 20.0, 40.0, 40.0];
    let below = |layer: Value| open(&page(vec![with(layer, "surface", difference.clone())]));
    expect(
        &below(node("a", "ellipse", "root", at, paint(RED))),
        &[((40, 40), cyan)],
    );
    for kind in ["frame", "group"] {
        let outer = with(
            node("o", kind, "root", at, json!("none")),
            "surface",
            difference.clone(),
        );
        let inner = node("a", "rect", "o", [0.0, 0.0, 40.0, 40.0], paint(RED));
        expect(&open(&page(vec![outer, inner])), &[((40, 40), cyan)]);
    }
    // A vector path and a network, each a closed square of its own shape.
    let corner = |x: f32, y: f32| json!({"x": x, "y": y});
    let side = |id: &str, from: [f32; 2], to: [f32; 2]| {
        let (a, b) = (corner(from[0], from[1]), corner(to[0], to[1]));
        json!({"id": id, "p0": a, "c1": a, "c2": b, "p1": b})
    };
    let square = [[0.0, 0.0], [40.0, 0.0], [40.0, 40.0], [0.0, 40.0]];
    let curves: Vec<Value> = (0..4)
        .map(|i| side(&format!("c{i}"), square[i], square[(i + 1) % 4]))
        .collect();
    let network = json!({
        "vertices": (0..4).map(|i| json!({"id": format!("v{i}"), "x": square[i][0], "y": square[i][1]})).collect::<Vec<_>>(),
        "edges": (0..4).map(|i| json!({"id": format!("e{i}"), "a": format!("v{i}"), "b": format!("v{}", (i + 1) % 4)})).collect::<Vec<_>>(),
        "regions": [{"id": "r", "edge_ids": ["e0", "e1", "e2", "e3"], "open": false}],
    });
    for (key, shape) in [("curves", json!(curves)), ("network", network)] {
        let mut surface = difference.clone();
        surface[key] = shape;
        let drawn = with(
            node("a", "rect", "root", at, paint(RED)),
            "surface",
            surface,
        );
        expect(&open(&page(vec![drawn])), &[((40, 40), cyan)]);
    }
    let layers = vec![
        node("box", "frame", "", [0.0, 0.0, 60.0, 60.0], json!("none")),
        node("dot", "rect", "box", [0.0, 0.0, 40.0, 40.0], paint(RED)),
    ];
    let mut doc = instance(layers);
    // An instance says that its setting is meant, as a text does: an older file may hold one that nothing drew.
    let mut meant = difference.clone();
    meant["on_content"] = json!(true);
    doc["manifest"]["pages"][0]["nodes"][1]["surface"] = difference.clone();
    expect(&open(&doc), &[((30, 30), RED)]);
    doc["manifest"]["pages"][0]["nodes"][1]["surface"] = meant;
    expect(&open(&doc), &[((30, 30), cyan)]);
}

// V5-F05: a layer is drawn with what its variables hold, and keeps what it stores.

fn variable(id: &str, kind: &str, value: Value) -> Value {
    json!({"id": id, "name": id, "kind": kind, "value": value, "alias": null})
}

fn label(characters: &str) -> Value {
    let mut text = node("t", "text", "root", [0.0, 70.0, 100.0, 24.0], paint(BLUE));
    text["text"] =
        json!({"characters": characters, "font_size": 16.0, "font_id": "inter-regular-4.0"});
    text
}

/// A red box, a box that a variable hides, and a text; all stored without what the variables hold.
fn bound_page() -> Value {
    let red = node("a", "rect", "root", [0.0, 0.0, 10.0, 30.0], paint(RED));
    let gone = node("b", "rect", "root", [50.0, 40.0, 30.0, 20.0], paint(RED));
    let mut doc = page(vec![
        with(red, "token_bindings", json!({"width": "wide"})),
        with(gone, "token_bindings", json!({"visible": "shown"})),
        with(
            label("old"),
            "token_bindings",
            json!({"characters": "word", "font_size": "size"}),
        ),
    ]);
    doc["tokens"] = json!([
        variable("wide", "number", json!(40)),
        variable("shown", "boolean", json!(false)),
        variable("word", "text", json!("Hello")),
        variable("size", "number", json!(20)),
    ]);
    doc
}

/// The same page with the values written into the layers by hand.
fn hand_page() -> Value {
    let mut text = label("Hello");
    text["text"]["font_size"] = json!(20.0);
    page(vec![
        node("a", "rect", "root", [0.0, 0.0, 40.0, 30.0], paint(RED)),
        with(
            node("b", "rect", "root", [50.0, 40.0, 30.0, 20.0], paint(RED)),
            "visible",
            false.into(),
        ),
        text,
    ])
}

#[test]
fn a_layer_is_drawn_with_the_values_of_its_variables() {
    let bound = open(&bound_page());
    let hand = open(&hand_page());
    expect(&bound, &[((35, 15), RED), ((65, 50), WHITE)]);
    assert_eq!(bound.rgba().unwrap(), hand.rgba().unwrap());
    assert_eq!(bound.scene().unwrap().nodes, hand.scene().unwrap().nodes);
    assert_eq!(codes(&bound), codes(&hand));
    // The session keeps what the file stores.
    let stored = bound.document().unwrap();
    let layers = &stored.manifest.pages[0].nodes;
    assert!((layers[1].geometry.width - 10.0).abs() < f32::EPSILON);
    assert!(layers[2].visible);
    assert_eq!(layers[3].text.as_ref().unwrap().characters, "old");
}

#[test]
fn a_patched_layer_keeps_the_values_of_its_variables() {
    let doc = bound_page();
    let mut session = open_part(&doc, None);
    let revision = session.document().unwrap().manifest.revision;
    let fields =
        json!({"geometry": {"x": 0.0, "y": 0.0, "width": 12.0, "height": 34.0, "rotation": 0.0}});
    let change = NodeChange {
        id: "a".to_string(),
        fields: fields.as_object().unwrap().clone(),
    };
    session
        .patch(
            revision,
            revision + 1,
            100.0,
            100.0,
            ProjectionProfile::Shapes,
            &[change],
        )
        .unwrap();
    session.rasterize_pending();
    // The height changed; the width is still the one of the variable.
    expect(&session, &[((35, 32), RED), ((45, 32), WHITE)]);
    let kept = &session.document().unwrap().manifest.pages[0].nodes[1];
    assert!((kept.geometry.width - 12.0).abs() < f32::EPSILON);
}

#[test]
fn an_instance_is_drawn_with_the_values_of_its_variables() {
    let root = node("k0", "frame", "", [0.0, 0.0, 60.0, 60.0], paint(BLUE));
    let dot = node("k1", "rect", "k0", [0.0, 0.0, 20.0, 20.0], paint(RED));
    let mut doc = instance(vec![
        root,
        with(dot, "token_bindings", json!({"visible": "shown"})),
    ]);
    doc["tokens"] = json!([
        variable("shown", "boolean", json!(false)),
        variable("other", "boolean", json!(true)),
    ]);
    expect(&open(&doc), &[((25, 25), BLUE)]);
    // The instance binds the layer to another variable.
    doc["components"][0]["overrides_whitelist"] = json!(["k1.token_bindings.visible"]);
    doc["manifest"]["pages"][0]["nodes"][1]["overrides"] =
        json!({"k1.token_bindings.visible": {"token_id": "other"}});
    expect(&open(&doc), &[((25, 25), RED)]);
}

#[test]
fn a_width_of_a_dark_page_is_the_one_of_the_dark_mode() {
    let mut doc = bound_page();
    doc["tokens"][0]["modes"] = json!({"light": 40, "dark": 70});
    doc["manifest"]["artwork_theme"] = json!("dark");
    expect(&open(&doc), &[((65, 15), RED), ((75, 15), WHITE)]);
}

/// `components.properties.2`: component `c` holds `n`, a nested `b` that a property may swap for
/// `d`. Both have a yes/no named "Dot" for their own red dot.
#[test]
fn a_swapped_nested_component_is_drawn_at_its_size_with_its_moved_values() {
    let part = |id: &str, parent: &str, at: [f32; 4], fill: [u8; 4]| {
        node(id, "frame", parent, at, paint(fill))
    };
    let shown = |key: &str, layer: &str| {
        json!([{"id": key, "name": "Dot", "type": "boolean", "default": true,
            "targets": [format!("{layer}.visible")]}])
    };
    let mut nested = node("n", "instance", "a", [0.0, 0.0, 20.0, 20.0], json!("none"));
    nested["component_ref"] = json!("b");
    let mut doc = instance(vec![
        node("a", "frame", "", [0.0, 0.0, 60.0, 60.0], json!("none")),
        nested,
    ]);
    doc["components"][0]["properties"] = json!([{"id": "mark", "name": "Mark", "type": "instance",
        "default": "b", "targets": ["n.component"]}]);
    for (id, side, fill) in [("b", 20.0, GREY), ("d", 30.0, BLUE)] {
        let root = format!("{id}-root");
        let dot = format!("{id}-dot");
        doc["components"].as_array_mut().unwrap().push(json!({
            "id": id, "name": id, "root_node_id": root, "overrides_whitelist": [],
            "nodes": linked(vec![
                part(&root, "", [0.0, 0.0, side, side], fill),
                part(&dot, &root, [0.0, 0.0, 10.0, 10.0], RED),
            ]),
            "properties": shown(&format!("{id}-shown"), &dot),
        }));
    }
    let drawn = |overrides: Value| {
        let mut doc = doc.clone();
        doc["manifest"]["pages"][0]["nodes"][1]["overrides"] = overrides;
        open(&doc)
    };
    // The instance is at (20,20): the first component is 20 wide and has its dot.
    let first = drawn(json!({}));
    expect(
        &first,
        &[((22, 22), RED), ((35, 35), GREY), ((45, 45), WHITE)],
    );
    let swapped = drawn(json!({"mark": "d", "n/b-shown": false}));
    expect(
        &swapped,
        &[((22, 22), BLUE), ((35, 35), BLUE), ((45, 45), BLUE)],
    );
}

/// The words a component is found by change no pixel, and the engine knows the fields.
#[test]
fn a_component_with_a_description_has_no_unknown_field() {
    let mut doc = instance(vec![node(
        "a",
        "frame",
        "",
        [0.0, 0.0, 60.0, 60.0],
        paint(RED),
    )]);
    doc["components"][0]["description"] = json!("What it is for");
    doc["components"][0]["keywords"] = json!(["find me"]);
    let drawn = open(&doc);
    assert!(
        !codes(&drawn).contains(&"UNSUPPORTED_FIELD".to_string()),
        "{:?}",
        codes(&drawn)
    );
}

/// The shown properties of nested instances change no pixel, and the engine knows the field.
#[test]
fn a_component_that_shows_nested_properties_has_no_unknown_field() {
    let mut nested = node("n", "instance", "a", [0.0, 0.0, 20.0, 20.0], json!("none"));
    nested["component_ref"] = json!("b");
    let mut doc = instance(vec![
        node("a", "frame", "", [0.0, 0.0, 60.0, 60.0], json!("none")),
        nested,
    ]);
    doc["components"][0]["nested_properties"] = json!(["n"]);
    doc["components"].as_array_mut().unwrap().push(json!({
        "id": "b", "name": "b", "root_node_id": "b-root", "overrides_whitelist": [],
        "nodes": [node("b-root", "frame", "", [0.0, 0.0, 20.0, 20.0], paint(RED))],
    }));
    let drawn = open(&doc);
    assert!(
        !codes(&drawn).contains(&"UNSUPPORTED_FIELD".to_string()),
        "{:?}",
        codes(&drawn)
    );
}
// Color emoji (`text.emoji.1`), with the color test font of squares.

const BOX_COLOR: &[u8] =
    include_bytes!("../../../../packages/core/src/__fixtures__/fonts/box-color.ttf");
const YELLOW: [u8; 4] = [255, 204, 0, 255];

/// `doc` with the emoji font handed over as the app does it, and, when `on`, the switch of the document.
fn emoji_page(mut doc: Value, on: bool) -> Value {
    lh_text::register_emoji_font(BOX_COLOR).unwrap();
    if on {
        doc["script_fonts"] = json!({"emoji": true});
    }
    doc
}

/// How many pixels of the picture have exactly `rgba`.
fn count(session: &ProjectionSession, rgba: [u8; 4]) -> usize {
    let pixels = session.rgba().unwrap().chunks(4);
    pixels.filter(|pixel| **pixel == rgba).count()
}

#[test]
fn an_emoji_in_a_sentence_is_drawn_in_color() {
    let doc = emoji_page(page(vec![text("a \u{1F600} b", &json!({}))]), true);
    let session = open(&doc);
    assert!(codes(&session).is_empty(), "{:?}", codes(&session));
    assert!(count(&session, YELLOW) > 50);
    assert!(
        count(&session, RED) > 0,
        "the letters keep the paint of the layer"
    );
}

/// An emoji is dozens of colored outlines. A copy of them for every color run doubled the memory of a
/// page with emoji on it, and the time of its first drawing went into that memory.
#[test]
fn the_outlines_of_an_emoji_are_held_once() {
    let doc = emoji_page(page(vec![text("a \u{1F600} b", &json!({}))]), true);
    let (held, painted) = open(&doc).outline_addresses();
    assert!(painted.len() > 3, "the letters and the colors of the emoji");
    assert!(
        painted.is_subset(&held),
        "painted outlines are copies of the shaped ones"
    );
}

#[test]
fn a_document_without_the_switch_draws_as_before_the_font_was_there() {
    let doc = emoji_page(page(vec![text("a \u{1F600} \u{A9} b", &json!({}))]), false);
    let session = open(&doc);
    assert_eq!(count(&session, YELLOW), 0);
    assert!(codes(&session).contains(&"MISSING_GLYPH".to_string()));
}

#[test]
fn emoji_keep_their_colors_under_fills_on_letters_and_without_a_fill() {
    let words = |surface: Value| {
        let layer = with(text("H\u{1F600}H", &json!({})), "surface", surface);
        emoji_page(page(vec![layer]), true)
    };
    let painted = open(&words(
        json!({"on_content": true, "fills": across(BLUE, BLUE)}),
    ));
    assert!(count(&painted, YELLOW) > 50);
    assert!(count(&painted, BLUE) > 0, "the fill is on the letters");
    let mut bare = emoji_page(page(vec![text("\u{1F600}", &json!({}))]), true);
    bare["manifest"]["pages"][0]["nodes"][1]["paint"] = paint([0, 0, 0, 0]);
    assert!(count(&open(&bare), YELLOW) > 50);
}

#[test]
fn opacity_of_the_layer_fades_an_emoji_as_one_picture() {
    let doc = emoji_page(
        page(vec![with(
            text("\u{1F600}", &json!({})),
            "opacity",
            json!(0.5),
        )]),
        true,
    );
    let session = open(&doc);
    assert_eq!(count(&session, YELLOW), 0);
    // Half way from white to the yellow, and no darker where its eyes lie over the face.
    let faded = session
        .rgba()
        .unwrap()
        .chunks(4)
        .filter(|p| p[0] == 255 && p[1].abs_diff(230) <= 1 && p[2].abs_diff(128) <= 1);
    assert!(faded.count() > 50);
}

#[test]
fn an_emoji_in_an_instance_and_in_a_box_that_hugs_it() {
    let inner = with(text("\u{1F600}", &json!({})), "parent_id", Value::Null);
    let session = open(&emoji_page(instance(vec![inner]), true));
    assert!(count(&session, YELLOW) > 50, "{:?}", codes(&session));
    let mut hug = emoji_page(
        page(vec![text("\u{1F469}\u{200D}\u{1F467}", &json!({}))]),
        true,
    );
    hug["manifest"]["pages"][0]["nodes"][1]["size_mode"] = json!(["hug", "hug"]);
    let session = open(&hug);
    assert!((scene_node(&session, "t").width - 16.0).abs() < 0.01);
}

#[test]
fn a_project_font_is_not_said_to_lack_the_emoji_another_font_draws() {
    let sha = "14".repeat(32);
    lh_text::register_project_font(&sha, BOX_SANS).unwrap();
    let doc = project_font_page(&sha, "A\u{1F600}", &format!("font:{sha}@400"));
    let session = open(&emoji_page(doc, true));
    assert!(codes(&session).is_empty(), "{:?}", codes(&session));
}

#[test]
fn the_scene_says_how_far_a_layer_of_an_instance_sticks_out() {
    let root = with(
        node("c", "frame", "", [0.0, 0.0, 60.0, 60.0], paint(GREY)),
        "clip_content",
        json!(false),
    );
    let at = |x, y| node("b", "rect", "c", [x, y, 20.0, 20.0], paint(RED));
    let out = open(&instance(vec![root.clone(), at(50.0, -10.0)]));
    let spill = scene_node(&out, "i").spill.unwrap();
    // The instance stands at (20, 20), so the badge covers x 70..90 and y 10..30.
    assert_eq!(
        (spill.x, spill.y, spill.width, spill.height),
        (20.0, 10.0, 70.0, 70.0)
    );
    let inside = open(&instance(vec![root, at(10.0, 10.0)]));
    assert_eq!(scene_node(&inside, "i").spill, None);
}

/// V5-F08 and the fields beside it: help for the person who draws. The engine knows them and draws none.
#[test]
fn guides_grids_sections_and_export_areas_are_known_and_not_drawn() {
    let plain = page(vec![node(
        "a",
        "rect",
        "root",
        [10.0, 10.0, 30.0, 30.0],
        paint(RED),
    )]);
    let mut helped = plain.clone();
    helped["manifest"]["pages"][0]["guides"] = json!([{"id": "g", "axis": "x", "position": 20, "color": {"r": 0, "g": 0, "b": 255, "a": 255}}]);
    helped["manifest"]["pages"][0]["sections"] =
        json!([{"id": "s", "name": "S", "frame_ids": ["root"]}]);
    helped["manifest"]["pages"][0]["export_areas"] =
        json!([{"id": "e", "name": "E", "rect": {"x": 0, "y": 0, "width": 10, "height": 10}}]);
    let frame = &mut helped["manifest"]["pages"][0]["nodes"][0];
    frame["guides"] = json!([{"id": "g", "axis": "y", "position": 25}]);
    frame["layout_grids"] = json!([
        {"id": "r", "kind": "rows", "count": 2, "margin": 4, "gutter": 4, "visible": true},
        {"id": "q", "kind": "square", "size": 8, "visible": true},
    ]);
    frame["baseline_grid"] = json!({"offset": 4, "step": 8, "visible": true});
    let (session, want) = (open(&helped), open(&plain));
    assert_eq!(codes(&session), codes(&want));
    assert_eq!(session.rgba().unwrap(), want.rgba().unwrap());
}
