//! Variant changes and transitions (`prototype.3`) through the real binary: `lh-cli apply` keeps
//! the keys, declares the feature, and moves a `set_variant` target with its source layer.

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
fn apply_keeps_variant_changes_and_transitions() {
    let root = std::env::temp_dir().join(format!("lh-state-{}", uuid::Uuid::new_v4()));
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
        node("fb", "frame", None, &[]),
    ]);
    page["ordered_root_ids"] = serde_json::json!(["fa", "fb"]);
    // The instance is gone: a stale variant_change is not a load error.
    let dissolve = serde_json::json!({"kind": "dissolve", "duration_ms": 300, "easing": "linear"});
    let links = serde_json::json!([
        {"id": "nav", "source_node_id": "btn", "trigger": "click", "target_frame_id": "fb",
         "transition": dissolve},
        {"id": "flip", "source_node_id": "btn", "trigger": "hover", "target_frame_id": "fa",
         "action": "set_variant",
         "variant_change": {"instance_node_id": "gone", "values": {"state": "on", "size": "l"}},
         "transition": {"kind": "dissolve", "duration_ms": 100, "easing": "ease_in_out"}},
    ]);
    page["prototype"] = serde_json::json!({"links": links});
    value["manifest"]["required_features"] = serde_json::json!(["prototype.3"]);
    fs::write(&doc, value.to_string()).unwrap();

    let apply = |revision: u64, operation: serde_json::Value| -> serde_json::Value {
        let body = serde_json::json!({"expected_revision": revision, "operations": [operation]});
        fs::write(&batch, body.to_string()).unwrap();
        run(&["--root", root_s, "apply", doc_s, "--batch", batch_s]);
        serde_json::from_str(&fs::read_to_string(&doc).unwrap()).unwrap()
    };

    let revision = value["manifest"]["revision"].as_u64().unwrap();
    let styled = apply(
        revision,
        serde_json::json!({"SetStyle": {"id": "btn", "paint": {"solid": {"r": 9, "g": 9, "b": 9, "a": 255}}}}),
    );
    assert_eq!(styled["manifest"]["pages"][0]["prototype"]["links"], links);
    assert_eq!(
        styled["manifest"]["required_features"],
        serde_json::json!(["prototype.3"])
    );

    let moved = apply(
        revision + 1,
        serde_json::json!({"MoveNode": {"id": "btn", "parent_id": "fb", "index": null}}),
    );
    let moved_links = &moved["manifest"]["pages"][0]["prototype"]["links"];
    assert_eq!(moved_links[0]["target_frame_id"], "fb");
    assert_eq!(moved_links[1]["target_frame_id"], "fb");
    fs::remove_dir_all(root).unwrap();
}
