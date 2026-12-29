//! `layout.grid-tracks.1` through the real binary: `lh-cli apply` keeps the sizes of the tracks and
//! declares the feature, refuses a list that does not fit by its name, and removes both when every
//! column is one share again.

use std::fs;
use std::process::{Command, Output};

const BIN: &str = env!("CARGO_BIN_EXE_lh-cli");

fn run(args: &[&str]) -> Output {
    Command::new(BIN).args(args).output().unwrap()
}

#[test]
fn apply_keeps_grid_tracks_and_declares_the_feature() {
    let root = std::env::temp_dir().join(format!("lh-grid-tracks-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    let batch = root.join("batch.json");
    let (root_s, doc_s, batch_s) = (
        root.to_str().unwrap(),
        doc.to_str().unwrap(),
        batch.to_str().unwrap(),
    );
    assert!(run(&["--root", root_s, "init", doc_s]).status.success());
    let original = fs::read_to_string(&doc).unwrap();
    let value: serde_json::Value = serde_json::from_str(&original).unwrap();
    let id = value["manifest"]["pages"][0]["ordered_root_ids"][0].clone();

    let apply = |revision: u64, tracks: serde_json::Value| -> Output {
        let mut grid = serde_json::json!({
            "columns": 2, "gap": 0.0, "row_gap": 0.0,
            "padding": {"top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0}, "align": "start",
        });
        grid["column_tracks"] = tracks;
        let body = serde_json::json!({
            "expected_revision": revision,
            "operations": [{"SetLayout": {"id": id, "layout": {"grid": grid}}}],
        });
        fs::write(&batch, body.to_string()).unwrap();
        run(&["--root", root_s, "apply", doc_s, "--batch", batch_s])
    };
    let stored = || -> serde_json::Value {
        serde_json::from_str(&fs::read_to_string(&doc).unwrap()).unwrap()
    };

    let sized = serde_json::json!([{"kind": "px", "value": 90.0}, {"kind": "hug"}]);
    assert!(apply(1, sized.clone()).status.success());
    assert_eq!(
        stored()["manifest"]["pages"][0]["nodes"][0]["layout"]["grid"]["column_tracks"],
        sized
    );
    assert_eq!(
        stored()["manifest"]["required_features"],
        serde_json::json!(["layout.grid-tracks.1"])
    );

    let before = fs::read_to_string(&doc).unwrap();
    let refused = apply(2, serde_json::json!([{"kind": "px"}, {"kind": "hug"}]));
    assert!(!refused.status.success());
    let said = String::from_utf8_lossy(&refused.stderr).into_owned()
        + &String::from_utf8_lossy(&refused.stdout);
    assert!(said.contains("column_tracks"), "{said}");
    assert_eq!(fs::read_to_string(&doc).unwrap(), before);

    assert!(
        apply(2, serde_json::json!([{"kind": "fr"}, {"kind": "fr"}]))
            .status
            .success()
    );
    assert!(
        stored()["manifest"]["pages"][0]["nodes"][0]["layout"]["grid"]
            .get("column_tracks")
            .is_none()
    );
    assert!(stored()["manifest"].get("required_features").is_none());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn apply_keeps_added_rows_after_the_layers_fill_them() {
    let root = std::env::temp_dir().join(format!("lh-grid-rows-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    let batch = root.join("batch.json");
    let (root_s, doc_s, batch_s) = (
        root.to_str().unwrap(),
        doc.to_str().unwrap(),
        batch.to_str().unwrap(),
    );
    assert!(run(&["--root", root_s, "init", doc_s]).status.success());
    let stored = || -> serde_json::Value {
        serde_json::from_str(&fs::read_to_string(&doc).unwrap()).unwrap()
    };
    let frame = stored()["manifest"]["pages"][0]["nodes"][0].clone();
    let id = frame["id"].clone();
    let apply = |operations: Vec<serde_json::Value>| {
        let revision = stored()["manifest"]["revision"].clone();
        let body = serde_json::json!({"expected_revision": revision, "operations": operations});
        fs::write(&batch, body.to_string()).unwrap();
        let out = run(&["--root", root_s, "apply", doc_s, "--batch", batch_s]);
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
    };
    let rows = serde_json::json!([{"kind": "hug"}, {"kind": "hug"}]);
    let layout = |gap: f32| {
        serde_json::json!({"grid": {
            "columns": 1, "gap": gap, "row_gap": 0.0,
            "padding": {"top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0}, "align": "start",
            "row_tracks": rows,
        }})
    };
    let layer = |name: &str| {
        let mut node = frame.clone();
        node["id"] = name.into();
        node["kind"] = "rect".into();
        node["parent_id"] = id.clone();
        node["children"] = serde_json::json!([]);
        node["layout"] = "none".into();
        serde_json::json!({"CreateNode": {"node": node, "page_id": stored()["manifest"]["pages"][0]["id"]}})
    };
    apply(vec![
        serde_json::json!({"SetLayout": {"id": id, "layout": layout(0.0)}}),
    ]);
    apply(vec![layer("first"), layer("second")]);
    apply(vec![
        serde_json::json!({"SetLayout": {"id": id, "layout": layout(8.0)}}),
    ]);
    assert_eq!(
        stored()["manifest"]["pages"][0]["nodes"][0]["layout"]["grid"]["row_tracks"],
        rows
    );
    fs::remove_dir_all(root).unwrap();
}
