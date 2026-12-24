//! `text.paragraph.1` and `text.spacing.1` through the real binary: `lh-cli apply` writes alignment,
//! line height and letter spacing and declares the features, refuses values outside the format, and refuses a file of a newer build.

use std::fs;
use std::process::{Command, Output};

const BIN: &str = env!("CARGO_BIN_EXE_lh-cli");

#[test]
fn apply_writes_the_fields_and_refuses_invalid_ones() {
    let root = std::env::temp_dir().join(format!("lh-text-paragraph-{}", uuid::Uuid::new_v4()));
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
    let start: serde_json::Value = serde_json::from_str(&read()).unwrap();
    let id = start["manifest"]["pages"][0]["ordered_root_ids"][0].clone();
    let apply = |revision: u64, extra: serde_json::Value| {
        let mut text = serde_json::json!({"characters": "A", "font_size": 16.0, "font_id": "inter-regular-4.0"});
        for (key, value) in extra.as_object().unwrap() {
            text[key] = value.clone();
        }
        let body = serde_json::json!({
            "expected_revision": revision,
            "operations": [{"UpdateNode": {"id": id, "patch": {"text": text}}}],
        });
        fs::write(&batch, body.to_string()).unwrap();
        run(&["apply", doc_s, "--batch", batch.to_str().unwrap()])
    };

    let out = apply(1, serde_json::json!({"align": "center", "line_height": 24}));
    assert!(out.status.success(), "{out:?}");
    let written = read();
    let value: serde_json::Value = serde_json::from_str(&written).unwrap();
    let text = &value["manifest"]["pages"][0]["nodes"][0]["text"];
    assert_eq!(text["align"], "center");
    assert_eq!(text["line_height"], 24.0);
    assert_eq!(
        value["manifest"]["required_features"],
        serde_json::json!(["text.paragraph.1"])
    );

    for extra in [
        serde_json::json!({"align": "justify"}),
        serde_json::json!({"line_height": 1.4}),
    ] {
        assert!(!apply(2, extra).status.success());
        assert_eq!(read(), written);
    }

    let out = apply(2, serde_json::json!({"letter_spacing": -1.5}));
    assert!(out.status.success(), "{out:?}");
    let spaced: serde_json::Value = serde_json::from_str(&read()).unwrap();
    assert_eq!(
        spaced["manifest"]["pages"][0]["nodes"][0]["text"]["letter_spacing"],
        -1.5
    );
    assert_eq!(
        spaced["manifest"]["required_features"],
        serde_json::json!(["text.spacing.1"])
    );
    let before = read();
    assert!(
        !apply(3, serde_json::json!({"letter_spacing": "1px"}))
            .status
            .success()
    );
    assert_eq!(read(), before);
    fs::write(&doc, &written).unwrap();

    // What a build without the feature does with this file: this one, with a feature it lacks.
    let newer = written.replace("text.paragraph.1", "text.paragraph.9");
    fs::write(&doc, &newer).unwrap();
    let out = apply(2, serde_json::json!({}));
    assert!(!out.status.success());
    let message = String::from_utf8_lossy(&out.stderr).to_string();
    assert!(message.contains("text.paragraph.9"), "{message}");
    assert_eq!(read(), newer);

    assert!(apply_cleared(&doc, &written, || apply(
        2,
        serde_json::json!({})
    )));
    fs::remove_dir_all(root).unwrap();
}

/// Without the keys the feature is gone too.
fn apply_cleared(doc: &std::path::Path, written: &str, apply: impl Fn() -> Output) -> bool {
    fs::write(doc, written).unwrap();
    let out = apply();
    assert!(out.status.success(), "{out:?}");
    let value: serde_json::Value = serde_json::from_str(&fs::read_to_string(doc).unwrap()).unwrap();
    value["manifest"].get("required_features").is_none()
}
