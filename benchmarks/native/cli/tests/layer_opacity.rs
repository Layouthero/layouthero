//! `paint.opacity.1` through the real binary: `lh-cli apply` writes the opacity of a layer and
//! declares the feature, refuses values outside the format with the whole batch, and removes the
//! field when the layer is opaque again.

use std::fs;
use std::process::{Command, Output};

const BIN: &str = env!("CARGO_BIN_EXE_lh-cli");

#[test]
fn apply_writes_the_opacity_and_refuses_invalid_ones() {
    let root = std::env::temp_dir().join(format!("lh-layer-opacity-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    let batch = root.join("batch.json");
    let run = |args: &[&str]| -> Output {
        let mut all = vec!["--root", root.to_str().unwrap()];
        all.extend(args);
        Command::new(BIN).args(all).output().unwrap()
    };
    let doc_s = doc.to_str().unwrap();
    assert!(run(&["init", doc_s]).status.success());
    let read = || fs::read_to_string(&doc).unwrap();
    let value = || serde_json::from_str::<serde_json::Value>(&read()).unwrap();
    let id = value()["manifest"]["pages"][0]["ordered_root_ids"][0].clone();
    let apply = |revision: u64, opacity: serde_json::Value| {
        let body = serde_json::json!({
            "expected_revision": revision,
            "operations": [{"UpdateNode": {"id": id, "patch": {"opacity": opacity}}}],
        });
        fs::write(&batch, body.to_string()).unwrap();
        run(&["apply", doc_s, "--batch", batch.to_str().unwrap()])
    };

    let out = apply(1, serde_json::json!(0.3));
    assert!(out.status.success(), "{out:?}");
    assert_eq!(value()["manifest"]["pages"][0]["nodes"][0]["opacity"], 0.3);
    assert_eq!(
        value()["manifest"]["required_features"],
        serde_json::json!(["paint.opacity.1"])
    );

    let written = read();
    for bad in [
        serde_json::json!(1.5),
        serde_json::json!(-0.1),
        serde_json::json!("half"),
    ] {
        assert!(!apply(2, bad).status.success());
        assert_eq!(read(), written);
    }

    let out = apply(2, serde_json::json!(1));
    assert!(out.status.success(), "{out:?}");
    assert!(!read().contains("opacity"));
    assert!(value()["manifest"].get("required_features").is_none());
    fs::remove_dir_all(root).unwrap();
}
