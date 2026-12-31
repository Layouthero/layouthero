//! 0.3.6: places that look inside an instance's values. The web core holds the same cases in
//! `instanceValues.test.ts`.

use lh_commands::{Batch, DocumentStore, Operation};
use lh_core::{Id, token_usage};
use serde_json::json;

fn document() -> lh_core::Document {
    let node = |id: &str, kind: &str, parent: Option<&str>, extra: serde_json::Value| {
        let mut out = json!({
            "id": id, "kind": kind, "name": id,
            "parent_id": parent, "children": [], "visible": true, "locked": false,
            "geometry": {"x": 0, "y": 0, "width": 10, "height": 10, "rotation": 0},
            "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [1000, 1000],
            "paint": "none", "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null,
        });
        if let serde_json::Value::Object(extra) = extra {
            if let serde_json::Value::Object(map) = &mut out {
                for (key, value) in extra {
                    map.insert(key, value);
                }
            }
        }
        out
    };
    let fill = json!({"id": "own", "visible": true, "opacity": 1, "blend": "normal",
        "paint": {"kind": "solid", "color": {"r": 1, "g": 2, "b": 3, "a": 255}, "color_token": "brand"}});
    let doc = json!({
        "manifest": {
            "format_version": 1, "document_id": "doc", "project_id": "proj", "title": "T",
            "created_at": "0", "updated_at": "0", "active_branch": null, "revision": 1,
            "pages": [{
                "id": "page", "name": "Page", "ordered_root_ids": ["inst"],
                "nodes": [node("inst", "instance", None, json!({"component_ref": "card", "overrides": {
                    "box.surface.fills": [fill],
                    "pic.asset_ref": "pic-1",
                    "box.style": "look",
                }}))],
            }],
        },
        "tokens": [{"id": "brand", "name": "Brand", "kind": "color", "value": "#aa0000", "alias": null}],
        "components": [{
            "id": "card", "name": "Card", "root_node_id": "card-root",
            "nodes": [
                node("card-root", "frame", None, json!({"children": ["box", "pic"]})),
                node("box", "rect", Some("card-root"), json!({})),
                node("pic", "image", Some("card-root"), json!({"asset_ref": "pic-0"})),
            ],
            "overrides_whitelist": ["box.paint", "pic.paint"],
        }],
        "styles": [{"id": "look", "name": "Look", "kind": "appearance",
            "fills": [{"id": "sf", "visible": true, "opacity": 1, "blend": "normal",
                "paint": {"kind": "solid", "color": {"r": 9, "g": 9, "b": 9, "a": 255}}}]}],
    });
    lh_core::from_json(&doc.to_string()).expect("fixture parses")
}

fn store() -> DocumentStore {
    DocumentStore::new(document()).expect("store")
}

#[test]
fn update_by_hand_sets_and_clears_and_is_left_out_when_off() {
    let mut store = store();
    let set = |store: &mut DocumentStore, value: Option<bool>| {
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::UpdateComponent {
                    id: Id::parse("card").unwrap(),
                    patch: lh_commands::ComponentPatch {
                        update_by_hand: Some(value),
                        ..Default::default()
                    },
                    confirm: false,
                    keep_content: false,
                }],
            })
            .expect("update_by_hand")
    };
    assert!(!store.current.components[0].update_by_hand);
    set(&mut store, Some(true));
    assert!(store.current.components[0].update_by_hand);
    assert!(
        lh_core::to_json(&store.current)
            .unwrap()
            .contains("\"update_by_hand\":true")
    );
    set(&mut store, None);
    assert!(!store.current.components[0].update_by_hand);
    assert!(
        !lh_core::to_json(&store.current)
            .unwrap()
            .contains("update_by_hand")
    );
}

#[test]
fn token_usage_names_the_instance_and_deleting_the_token_is_refused() {
    let usage = token_usage(&document(), &Id::parse("brand").unwrap());
    assert!(
        usage
            .node_bindings
            .iter()
            .any(|binding| binding.node_id.as_str() == "inst"
                && binding.override_key.as_deref() == Some("box.surface.fills")),
        "usage: {usage:?}"
    );
    let mut store = store();
    let result = store.apply_batch(&Batch {
        expected_revision: store.revision(),
        idempotency_key: None,
        operations: vec![Operation::DeleteToken {
            id: Id::parse("brand").unwrap(),
        }],
    });
    assert!(result.is_err(), "deleting a token a look value names");
}

#[test]
fn deleting_a_style_named_by_a_value_is_refused_and_detaching_takes_the_value() {
    let mut store = store();
    let refused = store.apply_batch(&Batch {
        expected_revision: store.revision(),
        idempotency_key: None,
        operations: vec![Operation::DeleteStyle {
            id: Id::parse("look").unwrap(),
            detach: false,
        }],
    });
    assert!(refused.is_err(), "deleting a style a look value names");
    store
        .apply_batch(&Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: vec![Operation::DeleteStyle {
                id: Id::parse("look").unwrap(),
                detach: true,
            }],
        })
        .expect("detach deletes the style");
    let instance = &store.current.manifest.pages[0].nodes[0];
    assert!(!instance.overrides.contains_key("box.style"));
}

#[test]
fn detaching_a_style_named_by_a_value_keeps_the_look_as_covered_values() {
    // The shared fixture already sets its own fills: take that away, so the style gives them.
    let mut doc = document();
    doc.manifest.pages[0].nodes[0]
        .overrides
        .remove("box.surface.fills");
    let mut store = DocumentStore::new(doc).expect("store");
    store
        .apply_batch(&Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: vec![Operation::DeleteStyle {
                id: Id::parse("look").unwrap(),
                detach: true,
            }],
        })
        .expect("detach deletes the style");
    let instance = &store.current.manifest.pages[0].nodes[0];
    assert!(
        !instance.overrides.contains_key("box.style"),
        "{:?}",
        instance.overrides
    );
    let fills = instance
        .overrides
        .get("box.surface.fills")
        .expect("covered fills");
    let serde_json::Value::Array(items) = fills else {
        panic!("fills: {fills:?}")
    };
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["id"], "sf");
}

/// A copy holds one `radius` for a layer. A `surface.corners` value of its own is read by nothing.
fn detached(doc: lh_core::Document) -> lh_core::Node {
    let mut store = DocumentStore::new(doc).expect("store");
    store
        .apply_batch(&Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: vec![Operation::DeleteStyle {
                id: Id::parse("look").unwrap(),
                detach: true,
            }],
        })
        .expect("detach deletes the style");
    store.current.manifest.pages[0].nodes[0].clone()
}

fn rounded(smooth: f32) -> Option<lh_core::surface::CornerRadii> {
    Some(lh_core::surface::CornerRadii {
        radii: [8.0, 8.0, 8.0, 8.0],
        smooth,
        proportion_lock: true,
    })
}

fn corner_keys(instance: &lh_core::Node) -> Vec<&String> {
    instance
        .overrides
        .keys()
        .filter(|key| key.ends_with("radius") || key.ends_with("corners"))
        .collect()
}

#[test]
fn detaching_writes_the_corners_of_a_style_as_the_one_radius_a_copy_holds() {
    let mut doc = document();
    doc.styles[0].corners = rounded(0.0);
    let instance = detached(doc);
    assert_eq!(instance.overrides.get("box.radius"), Some(&json!(8.0)));
    assert_eq!(corner_keys(&instance), vec!["box.radius"]);
}

#[test]
fn detaching_writes_no_corners_that_a_copy_cannot_hold() {
    let mut doc = document();
    doc.styles[0].corners = rounded(0.5);
    assert!(corner_keys(&detached(doc)).is_empty());
}

#[test]
fn detaching_keeps_the_layers_own_corners_under_a_style_that_has_none() {
    for smooth in [0.0, 0.5] {
        let mut doc = document();
        doc.components[0].nodes[1].surface = Some(lh_core::surface::NodeSurface {
            corners: rounded(smooth),
            ..Default::default()
        });
        assert!(corner_keys(&detached(doc)).is_empty(), "smoothing {smooth}");
    }
}
