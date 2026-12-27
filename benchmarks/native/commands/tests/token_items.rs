//! V5-F05 (0.3.1): tokens on the items of a surface, as `tokenItems031.test.ts` says for the web
//! core.

use lh_commands::{Batch, DocumentStore, Operation};
use lh_core::{ArtworkTheme, Paint};
use serde_json::{Value, json};

fn black() -> Value {
    json!({"r": 0, "g": 0, "b": 0, "a": 255})
}

fn surface() -> Value {
    json!({
        "fills": [
            {"id": "fill-1", "visible": true, "opacity": 1, "blend": "normal",
                "paint": {"kind": "solid", "color": black()}},
            {"id": "fill-2", "visible": true, "opacity": 1, "blend": "normal",
                "paint": {"kind": "gradient", "gradient": {"kind": "linear", "x0": 0, "y0": 0,
                    "x1": 1, "y1": 0, "stops": [{"id": "stop-1", "offset": 0, "color": black()},
                        {"id": "stop-2", "offset": 1, "color": black()}]}}},
        ],
        "strokes": [{"id": "stroke-1", "visible": true, "thickness": 1, "align": "center",
            "cap": "butt", "join": "miter", "dash": [], "color": black()}],
        "shadows": [{"id": "shadow-1", "visible": true, "kind": "outer", "offset_x": 0,
            "offset_y": 2, "blur": 4, "spread": 0, "color": black()}],
    })
}

fn store() -> DocumentStore {
    let file = json!({
        "manifest": {"format_version": 1, "document_id": "doc", "project_id": "proj", "title": "t",
            "created_at": "0", "updated_at": "0",
            "pages": [{"id": "page-1", "name": "Page 1", "ordered_root_ids": ["box"], "nodes": [
                {"id": "box", "kind": "rect", "name": "box", "parent_id": null, "children": [],
                    "visible": true, "locked": false,
                    "geometry": {"x": 0, "y": 0, "width": 100, "height": 80, "rotation": 0},
                    "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0],
                    "max": [10000, 10000],
                    "paint": {"solid": {"r": 1, "g": 2, "b": 3, "a": 255}}, "asset_ref": null,
                    "component_ref": null, "overrides": {}, "semantic_role": null}]}],
            "active_branch": null, "revision": 1},
        "tokens": [],
        "components": [],
    });
    let document = lh_core::from_json(&file.to_string()).expect("reads");
    let mut store = DocumentStore::new(document).expect("store");
    let token = |id: &str, kind: &str, value: Value| {
        json!({"CreateToken": {"token":
            {"id": id, "name": id, "kind": kind, "value": value, "alias": null}}})
    };
    let mut line = token("line", "color", json!({"r": 9, "g": 9, "b": 9, "a": 255}));
    line["CreateToken"]["token"]["scopes"] = json!(["stroke"]);
    for operation in [
        token(
            "brand",
            "color",
            json!({"r": 200, "g": 100, "b": 50, "a": 128}),
        ),
        line,
        token("thick", "number", json!(6)),
        json!({"UpdateNode": {"id": "box", "patch": {"surface": surface()}}}),
    ] {
        apply(&mut store, operation).expect("setup");
    }
    store
}

fn apply(store: &mut DocumentStore, operation: Value) -> Result<(), String> {
    let operation: Operation = serde_json::from_value(operation).expect("operation");
    let batch = Batch {
        expected_revision: store.revision,
        idempotency_key: None,
        operations: vec![operation],
    };
    store
        .apply_batch(&batch)
        .map(|_| ())
        .map_err(|error| error.to_string())
}

fn item(list: &str, id: &str, stop: Option<&str>, property: &str, token: Option<&str>) -> Value {
    let mut operation = json!({"BindItemToken": {"node_id": "box", "list": list, "item": id,
        "property": property, "token_id": token}});
    if let Some(stop) = stop {
        operation["BindItemToken"]["stop"] = json!(stop);
    }
    operation
}

fn stored(store: &DocumentStore) -> &lh_core::Node {
    &store.current.manifest.pages[0].nodes[0]
}

fn stored_surface(store: &DocumentStore) -> Value {
    serde_json::to_value(stored(store).surface.as_ref().expect("surface")).expect("value")
}

fn seen_surface(store: &DocumentStore) -> Value {
    let mut cache = lh_core::variables::ResolvedValues::new();
    let node = lh_core::variables::bound_node(
        &store.current,
        stored(store),
        ArtworkTheme::Light,
        &mut cache,
    );
    serde_json::to_value(node.surface.as_ref().expect("surface")).expect("value")
}

fn patch(surface: Value) -> Value {
    json!({"UpdateNode": {"id": "box", "patch": {"surface": surface}}})
}

#[test]
fn gives_an_item_its_color_or_width_and_takes_it_away() {
    let mut store = store();
    let plain = stored_surface(&store);
    for operation in [
        item("fills", "fill-1", None, "color", Some("brand")),
        item("fills", "fill-2", Some("stop-2"), "color", Some("brand")),
        item("strokes", "stroke-1", None, "color", Some("line")),
        item("strokes", "stroke-1", None, "width", Some("thick")),
        item("shadows", "shadow-1", None, "color", Some("brand")),
    ] {
        apply(&mut store, operation).expect("bound");
    }
    let seen = seen_surface(&store);
    let brand = json!({"r": 200, "g": 100, "b": 50, "a": 128});
    assert_eq!(seen["fills"][0]["paint"]["color"], brand);
    assert_eq!(
        seen["fills"][1]["paint"]["gradient"]["stops"][0]["color"],
        black()
    );
    assert_eq!(
        seen["fills"][1]["paint"]["gradient"]["stops"][1]["color"],
        brand
    );
    assert_eq!(seen["strokes"][0]["thickness"], json!(6.0));
    assert_eq!(seen["shadows"][0]["color"], brand);
    let kept = stored_surface(&store);
    assert_eq!(kept["strokes"][0]["color"], black());
    assert_eq!(kept["strokes"][0]["thickness"], json!(1.0));

    let mut surface = stored_surface(&store);
    surface["fills"][0]["paint"]["color_opacity"] = json!(0.5);
    apply(&mut store, patch(surface)).expect("factor");
    assert_eq!(
        seen_surface(&store)["fills"][0]["paint"]["color"]["a"],
        json!(64)
    );

    for operation in [
        item("fills", "fill-1", None, "color", None),
        item("fills", "fill-2", Some("stop-2"), "color", None),
        item("strokes", "stroke-1", None, "color", None),
        item("strokes", "stroke-1", None, "width", None),
        item("shadows", "shadow-1", None, "color", None),
    ] {
        apply(&mut store, operation).expect("released");
    }
    assert_eq!(stored_surface(&store), plain);
}

#[test]
fn refuses_a_wrong_place_a_wrong_kind_and_a_scope() {
    let mut store = store();
    for (operation, says) in [
        (
            item("fills", "gone", None, "color", Some("brand")),
            "fill 'gone'",
        ),
        (
            item("fills", "fill-1", None, "color", Some("thick")),
            "requires a color",
        ),
        (
            item("strokes", "stroke-1", None, "width", Some("brand")),
            "requires a number",
        ),
        (
            item("fills", "fill-1", None, "width", Some("thick")),
            "has no width",
        ),
        (
            item("fills", "fill-1", None, "color", Some("line")),
            "out of scope",
        ),
        (
            item("fills", "fill-1", None, "color", Some("missing")),
            "token not found",
        ),
    ] {
        let refused = apply(&mut store, operation).expect_err("refused");
        assert!(refused.contains(says), "{says}: {refused}");
    }

    let mut with_line = surface();
    with_line["fills"][0]["paint"]["color_token"] = json!("line");
    let refused = apply(&mut store, patch(with_line)).expect_err("out of scope");
    assert!(refused.contains("out of scope"), "{refused}");

    // A use that is there before the scope is set stays, and the layer can still be edited.
    apply(
        &mut store,
        item("fills", "fill-1", None, "color", Some("brand")),
    )
    .expect("bound");
    apply(
        &mut store,
        json!({"UpdateToken": {"id": "brand", "patch": {"scopes": ["stroke"]}}}),
    )
    .expect("scoped");
    let mut kept = stored_surface(&store);
    kept["shadows"] = json!([]);
    let mut copy = kept["fills"][0].clone();
    copy["id"] = json!("fill-3");
    kept["fills"].as_array_mut().expect("fills").push(copy);
    apply(&mut store, patch(kept)).expect("kept");
}

#[test]
fn counts_as_a_use_and_is_declared() {
    let mut store = store();
    apply(
        &mut store,
        item("fills", "fill-2", Some("stop-2"), "color", Some("brand")),
    )
    .expect("bound");
    let refused = apply(&mut store, json!({"DeleteToken": {"id": "brand"}})).expect_err("in use");
    assert!(refused.contains("box"), "{refused}");

    let written = lh_core::to_json(&store.current).expect("writes");
    assert!(written.contains("tokens.bindings.3"), "{written}");
    assert!(!written.contains("tokens.types.2"), "{written}");
    let read = lh_core::from_json(&written).expect("reads");
    assert_eq!(lh_core::to_json(&read).expect("writes"), written);

    let mut surface_with_factor = stored_surface(&store);
    surface_with_factor["fills"][1]["paint"]["gradient"]["stops"][1]["color_opacity"] = json!(0.25);
    apply(&mut store, patch(surface_with_factor)).expect("factor");
    assert!(
        lh_core::to_json(&store.current)
            .expect("writes")
            .contains("tokens.types.2")
    );

    let mut loose = surface();
    loose["strokes"][0]["color_opacity"] = json!(0.25);
    let refused = apply(&mut store, patch(loose)).expect_err("alone");
    assert!(refused.contains("color_opacity"), "{refused}");
}

#[test]
fn a_factor_beside_the_fill_token_of_a_layer() {
    let mut store = store();
    let factor =
        |value: Value| json!({"UpdateNode": {"id": "box", "patch": {"fill_color_opacity": value}}});
    let refused = apply(&mut store, factor(json!(2))).expect_err("too much");
    assert!(refused.contains("fill_color_opacity"), "{refused}");

    apply(
        &mut store,
        json!({"BindToken": {"node_id": "box", "property": "fill", "token_id": "brand"}}),
    )
    .expect("bound");
    apply(&mut store, factor(json!(0.5))).expect("factor");
    let paint = lh_core::resolve_node_paint(&store.current, stored(&store), ArtworkTheme::Light);
    assert_eq!(
        paint,
        Paint::Solid {
            r: 200,
            g: 100,
            b: 50,
            a: 64
        }
    );
    let written = lh_core::to_json(&store.current).expect("writes");
    assert!(written.contains("tokens.types.2"), "{written}");

    apply(&mut store, factor(json!(1))).expect("one");
    assert_eq!(stored(&store).fill_color_opacity, None);
    apply(&mut store, factor(json!(0.5))).expect("factor");
    apply(&mut store, factor(Value::Null)).expect("null");
    assert_eq!(stored(&store).fill_color_opacity, None);
    apply(&mut store, factor(json!(0.5))).expect("factor");
    apply(
        &mut store,
        json!({"BindToken": {"node_id": "box", "property": "fill", "token_id": null}}),
    )
    .expect("unbound");
    assert_eq!(stored(&store).fill_color_opacity, None);
}
