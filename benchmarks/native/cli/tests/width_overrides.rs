//! `layout.width-overrides.1` through the real binary: `lh-cli apply` keeps ranges and overrides
//! across unrelated writes, declares the feature, and removes everything with the last range.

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
fn apply_keeps_width_overrides_and_declares_the_feature() {
    let root = std::env::temp_dir().join(format!("lh-width-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    let batch = root.join("batch.json");
    let (root_s, doc_s, batch_s) = (
        root.to_str().unwrap(),
        doc.to_str().unwrap(),
        batch.to_str().unwrap(),
    );
    run(&["--root", root_s, "init", doc_s]);
    let value: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&doc).unwrap()).unwrap();
    let id = value["manifest"]["pages"][0]["ordered_root_ids"][0].clone();

    let apply = |revision: u64, operation: serde_json::Value| -> serde_json::Value {
        let body = serde_json::json!({
            "expected_revision": revision,
            "operations": [operation],
        });
        fs::write(&batch, body.to_string()).unwrap();
        run(&["--root", root_s, "apply", doc_s, "--batch", batch_s]);
        serde_json::from_str(&fs::read_to_string(&doc).unwrap()).unwrap()
    };

    let ranged = apply(
        1,
        serde_json::json!({"DefineBreakpoint": {"breakpoint":
            {"id": "phone", "name": "Phone", "min_width": 0.0, "max_width": 768.0}}}),
    );
    assert_eq!(
        ranged["manifest"]["required_features"],
        serde_json::json!(["layout.width-overrides.1"])
    );
    let set = serde_json::json!({"visible": false, "placement": null});
    apply(
        2,
        serde_json::json!({"SetWidthOverride": {"id": id, "range_ids": ["phone"], "set": set}}),
    );
    // A later, unrelated write re-serializes the document and keeps both, including the
    // explicit `null`.
    let painted = apply(
        3,
        serde_json::json!({"SetStyle": {"id": id, "paint": {"solid": {"r": 1, "g": 2, "b": 3, "a": 255}}}}),
    );
    assert_eq!(
        painted["manifest"]["pages"][0]["nodes"][0]["width_overrides"],
        serde_json::json!([{"range_ids": ["phone"], "set": set}])
    );
    assert_eq!(painted["manifest"]["breakpoints"][0]["max_width"], 768.0);
    let cleared = apply(4, serde_json::json!({"DeleteBreakpoint": {"id": "phone"}}));
    assert!(
        cleared["manifest"]["pages"][0]["nodes"][0]
            .get("width_overrides")
            .is_none()
    );
    assert!(cleared["manifest"].get("breakpoints").is_none());
    assert!(cleared["manifest"].get("required_features").is_none());
    fs::remove_dir_all(root).unwrap();
}
