//! `layout.grid-span.1` through the real binary: `lh-cli apply` keeps the field and declares the
//! feature, and removes both when the span goes back to one column.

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
fn apply_keeps_grid_span_and_declares_the_feature() {
    let root = std::env::temp_dir().join(format!("lh-grid-span-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    let batch = root.join("batch.json");
    let (root_s, doc_s, batch_s) = (
        root.to_str().unwrap(),
        doc.to_str().unwrap(),
        batch.to_str().unwrap(),
    );
    run(&["--root", root_s, "init", doc_s]);
    let original = fs::read_to_string(&doc).unwrap();
    assert!(!original.contains("required_features"));
    let value: serde_json::Value = serde_json::from_str(&original).unwrap();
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

    let spanned = apply(
        1,
        serde_json::json!({"SetGridSpan": {"id": id, "grid_span": {"columns": 3}}}),
    );
    assert_eq!(
        spanned["manifest"]["pages"][0]["nodes"][0]["grid_span"]["columns"],
        3
    );
    assert_eq!(
        spanned["manifest"]["required_features"],
        serde_json::json!(["layout.grid-span.1"])
    );
    // A later, unrelated write re-serializes the document and keeps the field.
    let painted = apply(
        2,
        serde_json::json!({"SetStyle": {"id": id, "paint": {"solid": {"r": 1, "g": 2, "b": 3, "a": 255}}}}),
    );
    assert_eq!(
        painted["manifest"]["pages"][0]["nodes"][0]["grid_span"]["columns"],
        3
    );
    let cleared = apply(
        3,
        serde_json::json!({"SetGridSpan": {"id": id, "grid_span": {"columns": 1}}}),
    );
    assert!(
        cleared["manifest"]["pages"][0]["nodes"][0]
            .get("grid_span")
            .is_none()
    );
    assert!(cleared["manifest"].get("required_features").is_none());
    fs::remove_dir_all(root).unwrap();
}
