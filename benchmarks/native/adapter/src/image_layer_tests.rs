//! Image layers (`asset_ref`) drawn by the engine: place in the stack, clips, rotation, correction,
//! placeholders, and a partial redraw that equals a full one.

use crate::projection::NodeChange;
use crate::{ProjectionProfile, ProjectionSession, RenderRegion};
use lh_render::assets;
use serde_json::{Value, json};

const SIZE: usize = 100;

fn node(id: &str, kind: &str, parent: Option<&str>, children: &[&str], g: [f32; 5]) -> Value {
    json!({
        "id": id, "kind": kind, "name": id, "parent_id": parent, "children": children,
        "visible": true, "locked": false,
        "geometry": {"x": g[0], "y": g[1], "width": g[2], "height": g[3], "rotation": g[4]},
        "layout": "none", "size_mode": ["fixed", "fixed"],
        "min": [0.0, 0.0], "max": [10000.0, 10000.0], "paint": "none",
        "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
    })
}

fn image(id: &str, parent: &str, asset: &str, g: [f32; 5]) -> Value {
    let mut value = node(id, "image", Some(parent), &[], g);
    value["asset_ref"] = asset.into();
    value
}

fn painted(mut value: Value, rgb: [u8; 3]) -> Value {
    value["paint"] = json!({"solid": {"r": rgb[0], "g": rgb[1], "b": rgb[2], "a": 255}});
    value
}

/// A white page frame of 100 x 100 px with `nodes` in it, listed from the bottom to the top.
fn page(nodes: Vec<Value>, components: Vec<Value>) -> Value {
    let children: Vec<String> = nodes
        .iter()
        .filter(|n| n["parent_id"] == "root")
        .map(|n| n["id"].as_str().unwrap().to_string())
        .collect();
    let mut root = painted(
        node("root", "frame", None, &[], [0.0, 0.0, 100.0, 100.0, 0.0]),
        [255; 3],
    );
    root["children"] = json!(children);
    let mut all = vec![root];
    all.extend(nodes);
    json!({
        "manifest": {
            "format_version": 1, "document_id": "doc", "project_id": "proj", "title": "Images",
            "created_at": "0", "updated_at": "0", "artwork_theme": "light",
            "pages": [{"id": "p", "name": "Page", "nodes": all, "ordered_root_ids": ["root"]}],
            "active_branch": null, "revision": 1
        },
        "tokens": [], "components": components
    })
}

fn open(document: &Value) -> ProjectionSession {
    ProjectionSession::open_frame(
        &document.to_string(),
        SIZE as f32,
        SIZE as f32,
        ProjectionProfile::Shapes,
        true,
    )
    .unwrap()
}

fn at(session: &ProjectionSession, x: usize, y: usize) -> [u8; 4] {
    let i = (y * SIZE + x) * 4;
    session.rgba().unwrap()[i..i + 4].try_into().unwrap()
}

fn codes(session: &ProjectionSession) -> Vec<(String, Option<String>)> {
    let diagnostics = &session.scene().unwrap().diagnostics;
    diagnostics
        .iter()
        .map(|d| (d.code.clone(), d.node_id.clone()))
        .collect()
}

/// Left half red, right half blue.
fn register_halves(id: &str, width: u32, height: u32) {
    let rgba = (0..width * height)
        .flat_map(|i| {
            if i % width < width / 2 {
                RED
            } else {
                [0, 0, 255, 255]
            }
        })
        .collect();
    assets::register_rgba(id, width, height, rgba).unwrap();
}

fn register_flat(id: &str, rgba: [u8; 4]) {
    assets::register_rgba(id, 2, 2, rgba.repeat(4)).unwrap();
}

const RED: [u8; 4] = [255, 0, 0, 255];
const BLUE: [u8; 4] = [0, 0, 255, 255];
const WHITE: [u8; 4] = [255; 4];

/// Patch with `changes` (empty: only the assets changed) and compare with a fresh projection.
fn patched_equals_fresh(session: &mut ProjectionSession, document: &Value, changes: &[NodeChange]) {
    let revision = session.document().unwrap().manifest.revision;
    let size = SIZE as f32;
    session
        .patch(
            revision,
            revision,
            size,
            size,
            ProjectionProfile::Shapes,
            changes,
        )
        .unwrap();
    let fresh = open(document);
    assert!(session.rgba().unwrap() == fresh.rgba().unwrap());
    assert_eq!(codes(session), codes(&fresh));
}

#[test]
fn an_image_is_stretched_to_its_box() {
    register_halves("il-box", 8, 2);
    let document = page(
        vec![image(
            "pic",
            "root",
            "il-box",
            [10.0, 10.0, 40.0, 60.0, 0.0],
        )],
        vec![],
    );
    let session = open(&document);
    assert_eq!(at(&session, 10, 10), RED);
    assert_eq!(at(&session, 20, 69), RED);
    assert_eq!(at(&session, 49, 40), BLUE);
    assert_eq!(at(&session, 9, 40), WHITE);
    assert_eq!(at(&session, 50, 40), WHITE);
    assert_eq!(at(&session, 20, 70), WHITE);
    assert_eq!(codes(&session), []);
    let scene = session.scene().unwrap();
    let pic = scene.nodes.iter().find(|n| n.id == "pic").unwrap();
    assert!(pic.painted && pic.hit.is_none());
    assert_eq!(
        session.hit_test(20.0, 20.0).unwrap().unwrap().as_str(),
        "pic"
    );
}

#[test]
fn a_layer_above_covers_the_image_and_one_below_does_not() {
    register_flat("il-stack", RED);
    let document = page(
        vec![
            painted(
                node(
                    "below",
                    "rect",
                    Some("root"),
                    &[],
                    [0.0, 0.0, 60.0, 60.0, 0.0],
                ),
                [0, 255, 0],
            ),
            image("pic", "root", "il-stack", [10.0, 10.0, 60.0, 60.0, 0.0]),
            painted(
                node(
                    "above",
                    "rect",
                    Some("root"),
                    &[],
                    [30.0, 30.0, 60.0, 60.0, 0.0],
                ),
                [0, 0, 255],
            ),
        ],
        vec![],
    );
    let session = open(&document);
    assert_eq!(at(&session, 5, 5), [0, 255, 0, 255]);
    assert_eq!(at(&session, 20, 20), RED);
    assert_eq!(at(&session, 40, 40), BLUE);
    assert_eq!(
        session.hit_test(40.0, 40.0).unwrap().unwrap().as_str(),
        "above"
    );
}

#[test]
fn round_corners_of_the_frame_and_of_the_image_cut_it() {
    register_flat("il-clip", RED);
    let corners = json!({"corners": {"radii": [20.0, 20.0, 20.0, 20.0], "smooth": 0.0, "proportion_lock": false}});
    let mut frame = node(
        "frame",
        "frame",
        Some("root"),
        &["pic"],
        [10.0, 10.0, 40.0, 40.0, 0.0],
    );
    frame["surface"] = corners.clone();
    let mut round = image("round", "root", "il-clip", [55.0, 55.0, 40.0, 40.0, 0.0]);
    round["surface"] = corners;
    let document = page(
        vec![
            frame,
            image("pic", "frame", "il-clip", [0.0, 0.0, 80.0, 30.0, 0.0]),
            round,
        ],
        vec![],
    );
    let session = open(&document);
    assert_eq!(at(&session, 30, 20), RED);
    assert_eq!(
        at(&session, 11, 11),
        WHITE,
        "cut by the round corner of the frame"
    );
    assert_eq!(at(&session, 52, 20), WHITE, "cut by the edge of the frame");
    assert_eq!(at(&session, 75, 75), RED);
    assert_eq!(at(&session, 56, 56), WHITE, "cut by the image's own corner");
}

#[test]
fn rotation_turns_the_picture_with_its_box() {
    register_halves("il-turn", 40, 20);
    let document = page(
        vec![image(
            "pic",
            "root",
            "il-turn",
            [30.0, 40.0, 40.0, 20.0, 90.0],
        )],
        vec![],
    );
    let session = open(&document);
    // Turned a quarter clockwise the left half is on top.
    assert_eq!(at(&session, 50, 35), RED);
    assert_eq!(at(&session, 50, 65), BLUE);
    assert_eq!(at(&session, 35, 50), WHITE);
}

#[test]
fn see_through_pixels_show_what_is_below() {
    register_flat("il-alpha", [255, 0, 0, 128]);
    let document = page(
        vec![image(
            "pic",
            "root",
            "il-alpha",
            [10.0, 10.0, 20.0, 20.0, 0.0],
        )],
        vec![],
    );
    let pixel = at(&open(&document), 20, 20);
    assert!(pixel[0] == 255 && pixel[1].abs_diff(127) <= 1 && pixel[3] == 255);
}

#[test]
fn the_correction_changes_the_drawn_pixels() {
    register_flat("il-adjust", [100, 50, 25, 255]);
    let mut pic = image("pic", "root", "il-adjust", [10.0, 10.0, 20.0, 20.0, 0.0]);
    pic["surface"] = json!({"image_adjust": {"exposure": 1.0, "saturation": 0.0, "contrast": 0.0, "decode": "ok"}});
    assert_eq!(
        at(&open(&page(vec![pic], vec![])), 20, 20),
        [200, 100, 50, 255]
    );
}

#[test]
fn an_image_in_an_instance_is_drawn_and_a_missing_one_names_the_layer() {
    register_flat("il-inst", RED);
    let component = json!({
        "id": "card", "name": "card", "group": "g", "root_node_id": "card-root",
        "nodes": [
            node("card-root", "frame", None, &["photo", "gone"], [0.0, 0.0, 50.0, 50.0, 0.0]),
            image("photo", "card-root", "il-inst", [5.0, 5.0, 20.0, 20.0, 0.0]),
            image("gone", "card-root", "il-inst-never", [5.0, 30.0, 12.0, 12.0, 0.0]),
        ],
        "overrides_whitelist": [], "variant_axes": [], "variants": []
    });
    let mut instance = node(
        "inst",
        "instance",
        Some("root"),
        &[],
        [20.0, 20.0, 50.0, 50.0, 0.0],
    );
    instance["component_ref"] = "card".into();
    let session = open(&page(vec![instance], vec![component]));
    assert_eq!(at(&session, 30, 30), RED);
    assert_ne!(at(&session, 30, 55), WHITE, "a placeholder is drawn");
    let diagnostics = &session.scene().unwrap().diagnostics;
    let missing = diagnostics
        .iter()
        .find(|d| d.code == "ASSET_MISSING")
        .unwrap();
    assert_eq!(missing.node_id.as_deref(), Some("inst"));
    assert!(missing.message.contains("gone"), "{}", missing.message);
}

#[test]
fn a_missing_and_a_damaged_image_keep_a_placeholder_and_say_so() {
    assert!(assets::register_encoded("il-damaged", b"not a picture").is_err());
    let document = page(
        vec![
            image("lost", "root", "il-lost", [0.0, 0.0, 40.0, 40.0, 0.0]),
            image(
                "damaged",
                "root",
                "il-damaged",
                [50.0, 0.0, 40.0, 40.0, 0.0],
            ),
        ],
        vec![],
    );
    let session = open(&document);
    let some = |id: &str| Some(id.to_string());
    assert_eq!(
        codes(&session),
        [
            ("ASSET_MISSING".to_string(), some("lost")),
            ("ASSET_UNDECODABLE".to_string(), some("damaged")),
        ]
    );
    // Grey stripes for the one, red ones for the other.
    let (lost, damaged) = (at(&session, 1, 1), at(&session, 51, 1));
    assert!(lost[0] == lost[2] && lost != WHITE);
    assert!(damaged[0] > damaged[2]);
}

#[test]
fn only_the_layers_whose_asset_changed_are_drawn_again() {
    register_flat("il-patch-a", RED);
    register_flat("il-patch-b", RED);
    let mut cover = painted(
        node(
            "cover",
            "ellipse",
            Some("root"),
            &[],
            [5.0, 5.0, 30.0, 30.0, 0.0],
        ),
        [0, 200, 0],
    );
    cover["surface"] = json!({"shadows": [{"id": "s", "visible": true, "kind": "outer", "blur": 8.0,
        "spread": 0.0, "offset_x": 0.0, "offset_y": 4.0, "color": {"r": 0, "g": 0, "b": 0, "a": 90}}]});
    let document = page(
        vec![
            image("a", "root", "il-patch-a", [2.5, 2.25, 30.4, 30.6, 0.0]),
            image("b", "root", "il-patch-b", [60.0, 60.0, 30.0, 20.0, 30.0]),
            cover,
        ],
        vec![],
    );
    let mut session = open(&document);
    patched_equals_fresh(&mut session, &document, &[]);
    assert_eq!(session.stats().pixels_redrawn, 0, "nothing changed");

    register_halves("il-patch-a", 60, 60);
    patched_equals_fresh(&mut session, &document, &[]);
    assert!(!session.stats().full_redraw);
    assert!(session.stats().pixels_redrawn <= 32 * 32);
    assert_eq!(at(&session, 3, 3), RED);

    // A turned layer redraws the bounds of its turned box.
    register_flat("il-patch-b", BLUE);
    patched_equals_fresh(&mut session, &document, &[]);
    assert!(!session.stats().full_redraw && session.stats().pixels_redrawn > 0);

    assets::remove("il-patch-b");
    patched_equals_fresh(&mut session, &document, &[]);
    assert_eq!(codes(&session)[0].0, "ASSET_MISSING");
}

#[test]
fn moving_a_shape_over_an_image_equals_a_full_redraw() {
    register_halves("il-move", 33, 21);
    let g = |x: f32| json!({"x": x, "y": 20.0, "width": 30.0, "height": 30.0, "rotation": 0.0});
    let mut document = page(
        vec![
            image("pic", "root", "il-move", [10.3, 10.7, 70.2, 60.0, 0.0]),
            painted(
                node(
                    "shape",
                    "rect",
                    Some("root"),
                    &[],
                    [20.0, 20.0, 30.0, 30.0, 0.0],
                ),
                [9, 9, 9],
            ),
        ],
        vec![],
    );
    let mut session = open(&document);
    document["manifest"]["pages"][0]["nodes"][2]["geometry"] = g(45.0);
    let change = NodeChange {
        id: "shape".to_string(),
        fields: serde_json::from_value(json!({"geometry": g(45.0)})).unwrap(),
    };
    patched_equals_fresh(&mut session, &document, &[change]);
    assert!(!session.stats().full_redraw);
}

#[test]
fn a_view_copy_is_shown_by_layers_only() {
    register_flat("il-view", RED);
    let view = format!("il-view{}", assets::LAYER_VIEW_SUFFIX);
    let mut filled = node(
        "filled",
        "rect",
        Some("root"),
        &[],
        [50.0, 0.0, 20.0, 20.0, 0.0],
    );
    filled["surface"] = json!({"fills": [{"id": "f", "visible": true, "opacity": 1.0,
        "blend": "normal", "paint": {"kind": "image", "asset_ref": "il-view", "status": "ok"}}]});
    let document = page(
        vec![
            image("pic", "root", "il-view", [0.0, 0.0, 20.0, 20.0, 0.0]),
            filled,
        ],
        vec![],
    );
    let mut session = open(&document);
    assert_eq!(at(&session, 10, 10), RED);
    register_flat(&view, BLUE);
    patched_equals_fresh(&mut session, &document, &[]);
    assert_eq!(at(&session, 10, 10), BLUE);
    assert_eq!(at(&session, 60, 10), RED);
}

#[test]
fn a_window_of_the_page_shows_the_same_pixels() {
    register_halves("il-region", 64, 48);
    let document = page(
        vec![image(
            "pic",
            "root",
            "il-region",
            [10.5, 10.5, 60.0, 50.0, 0.0],
        )],
        vec![],
    );
    let whole = open(&document);
    let size = SIZE as f32;
    let mut window = ProjectionSession::open_frame_region(
        &document.to_string(),
        size,
        size,
        ProjectionProfile::Shapes,
        true,
        Some(RenderRegion::new(30.0, 20.0, 50.0, 50.0).unwrap()),
    )
    .unwrap();
    let compare = |window: &ProjectionSession, whole: &ProjectionSession| {
        for y in 0..50 {
            let from = (y * 50) * 4;
            let row = ((y + 20) * SIZE + 30) * 4;
            assert_eq!(
                window.rgba().unwrap()[from..from + 200],
                whole.rgba().unwrap()[row..row + 200]
            );
        }
    };
    compare(&window, &whole);
    register_flat("il-region", BLUE);
    window
        .patch(1, 1, size, size, ProjectionProfile::Shapes, &[])
        .unwrap();
    assert!(!window.stats().full_redraw);
    compare(&window, &open(&document));
}

#[test]
fn a_damaged_image_keeps_the_last_good_picture_corrected() {
    let last = format!("il-last{}", assets::LAYER_LAST_GOOD_SUFFIX);
    let mut pic = image("pic", "root", "il-last", [0.0, 0.0, 20.0, 20.0, 0.0]);
    pic["surface"] = json!({"image_adjust": {"exposure": 1.0, "saturation": 0.0, "contrast": 0.0,
        "decode": "interrupted", "last_good": {"r": 8, "g": 8, "b": 8, "a": 255}}});
    let document = page(vec![pic], vec![]);
    register_flat("il-last", [100, 50, 25, 255]);
    register_flat(&last, [40, 30, 20, 255]);
    let mut session = open(&document);
    assert_eq!(at(&session, 10, 10), [8, 8, 8, 255], "the stored state");
    assert!(assets::register_encoded("il-last", b"damaged").is_err());
    patched_equals_fresh(&mut session, &document, &[]);
    assert_eq!(at(&session, 10, 10), [80, 60, 40, 255]);
    assert_eq!(codes(&session)[0].0, "ASSET_UNDECODABLE");
}

#[test]
fn an_image_that_arrives_while_the_view_moves_is_drawn() {
    let transparent = [0; 4];
    register_flat("il-moved-in", transparent);
    register_flat("il-moved-far", transparent);
    let document = page(
        vec![
            image("pic", "root", "il-moved-in", [30.0, 30.0, 20.0, 20.0, 0.0]),
            image("low", "root", "il-moved-far", [30.0, 70.0, 20.0, 20.0, 0.0]),
        ],
        vec![],
    );
    let part = |y: f32| RenderRegion::new(0.0, y, 60.0, 60.0).unwrap();
    let mut session = ProjectionSession::open_frame_region(
        &document.to_string(),
        SIZE as f32,
        SIZE as f32,
        ProjectionProfile::Shapes,
        true,
        Some(part(0.0)),
    )
    .unwrap();
    let pixel = |session: &ProjectionSession, x: usize, y: usize| -> [u8; 4] {
        let i = (y * 60 + x) * 4;
        session.rgba().unwrap()[i..i + 4].try_into().unwrap()
    };
    assert_eq!(pixel(&session, 40, 40), WHITE);

    register_flat("il-moved-in", RED);
    session.set_region(part(5.0)).unwrap();
    session.rasterize_pending();
    assert_eq!(pixel(&session, 40, 35), RED);
    assert!(!session.stats().full_redraw, "the other pixels are kept");
    assert!(session.stats().pixels_redrawn < 60 * 60);

    // One that is not to be seen yet is there when the view comes to it.
    register_flat("il-moved-far", BLUE);
    session.set_region(part(6.0)).unwrap();
    session.rasterize_pending();
    session.set_region(part(30.0)).unwrap();
    session.rasterize_pending();
    assert_eq!(pixel(&session, 40, 45), BLUE);
    assert_eq!(pixel(&session, 40, 10), RED);
}
