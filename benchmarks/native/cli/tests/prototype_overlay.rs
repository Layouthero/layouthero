//! Prototype overlay links (`prototype.2`) through the real binary: `lh-cli apply` keeps `action`
//! and `overlay`, declares the feature, and moves a `close_overlay` target with its source layer.

use std::fs;
use std::process::Command;

const BIN: &str = env!("CARGO_BIN_EXE_lh-cli");

fn run(args: &[&str]) {
    let out = Command::new(BIN).args(args).output().unwrap();
    assert!(
        out.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
fn apply_keeps_overlay_links_and_declares_the_feature() {
    let root = std::env::temp_dir().join(format!("lh-overlay-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    let batch = root.join("batch.json");
    let (root_s, doc_s, batch_s) = (
        root.to_str().unwrap(),
        doc.to_str().unwrap(),
        batch.to_str().unwrap(),
    );
    run(&["--root", root_s, "init", doc_s]);
    let mut value: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&doc).unwrap()).unwrap();

    let node = |id: &str, kind: &str, parent: Option<&str>, children: &[&str]| {
        serde_json::json!({
            "id": id, "kind": kind, "name": id, "parent_id": parent, "children": children,
            "visible": true, "locked": false,
            "geometry": {"x": 0.0, "y": 0.0, "width": 80.0, "height": 60.0, "rotation": 0.0},
            "min": [0.0, 0.0], "max": [100000.0, 100000.0], "layout": "none",
            "size_mode": ["fixed", "fixed"],
            "paint": {"solid": {"r": 1, "g": 2, "b": 3, "a": 255}},
            "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
        })
    };
    let page = &mut value["manifest"]["pages"][0];
    page["nodes"] = serde_json::json!([
        node("fa", "frame", None, &["btn"]),
        node("btn", "rect", Some("fa"), &[]),
        node("modal", "frame", None, &["x"]),
        node("x", "rect", Some("modal"), &[]),
    ]);
    page["ordered_root_ids"] = serde_json::json!(["fa", "modal"]);
    let links = serde_json::json!([
        {"id": "open", "source_node_id": "btn", "trigger": "click", "target_frame_id": "modal",
         "action": "open_overlay",
         "overlay": {"modal": true, "position": "bottom", "close_on_outside_click": true}},
        {"id": "close", "source_node_id": "x", "trigger": "click", "target_frame_id": "modal",
         "action": "close_overlay"},
    ]);
    page["prototype"] = serde_json::json!({"links": links});
    value["manifest"]["required_features"] = serde_json::json!(["prototype.2"]);
    fs::write(&doc, value.to_string()).unwrap();

    let apply = |revision: u64, operation: serde_json::Value| -> serde_json::Value {
        let body = serde_json::json!({"expected_revision": revision, "operations": [operation]});
        fs::write(&batch, body.to_string()).unwrap();
        run(&["--root", root_s, "apply", doc_s, "--batch", batch_s]);
        serde_json::from_str(&fs::read_to_string(&doc).unwrap()).unwrap()
    };

    let revision = value["manifest"]["revision"].as_u64().unwrap();
    let renamed = apply(
        revision,
        serde_json::json!({"SetStyle": {"id": "btn", "paint": {"solid": {"r": 9, "g": 9, "b": 9, "a": 255}}}}),
    );
    assert_eq!(renamed["manifest"]["pages"][0]["prototype"]["links"], links);
    assert_eq!(
        renamed["manifest"]["required_features"],
        serde_json::json!(["prototype.2"])
    );

    let moved = apply(
        revision + 1,
        serde_json::json!({"MoveNode": {"id": "x", "parent_id": "fa", "index": null}}),
    );
    assert_eq!(
        moved["manifest"]["pages"][0]["prototype"]["links"][1]["target_frame_id"],
        "fa"
    );
    fs::remove_dir_all(root).unwrap();
}
