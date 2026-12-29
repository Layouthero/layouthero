//! `layout.grid-place.1` through the real binary: `lh-cli apply` puts a layer in a cell, declares the
//! feature, refuses half a cell by name, and removes the field and the feature again. The TypeScript
//! core runs the same steps in packages/core/src/gridPlaceCommands.test.ts.

use std::fs;
use std::process::{Command, Output};

const BIN: &str = env!("CARGO_BIN_EXE_lh-cli");

fn run(args: &[&str]) -> Output {
    Command::new(BIN).args(args).output().unwrap()
}

#[test]
fn apply_puts_a_layer_in_a_cell_and_declares_the_feature() {
    let root = std::env::temp_dir().join(format!("lh-grid-place-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    let batch = root.join("batch.json");
    let (root_s, doc_s, batch_s) = (
        root.to_str().unwrap(),
        doc.to_str().unwrap(),
        batch.to_str().unwrap(),
    );
    assert!(run(&["--root", root_s, "init", doc_s]).status.success());
    let value: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&doc).unwrap()).unwrap();
    let id = value["manifest"]["pages"][0]["ordered_root_ids"][0].clone();

    let apply = |revision: u64, cell: serde_json::Value| -> Output {
        let body = serde_json::json!({
            "expected_revision": revision,
            "operations": [{"SetGridCell": {"id": id, "grid_cell": cell}}],
        });
        fs::write(&batch, body.to_string()).unwrap();
        run(&["--root", root_s, "apply", doc_s, "--batch", batch_s])
    };
    let stored = || -> serde_json::Value {
        serde_json::from_str(&fs::read_to_string(&doc).unwrap()).unwrap()
    };

    let done = apply(
        1,
        serde_json::json!({"column": 2, "row": 3, "rows": 1, "align": "stretch"}),
    );
    assert!(done.status.success(), "{done:?}");
    assert_eq!(
        stored()["manifest"]["pages"][0]["nodes"][0]["grid_cell"],
        serde_json::json!({"column": 2, "row": 3, "align": "stretch"})
    );
    assert_eq!(
        stored()["manifest"]["required_features"],
        serde_json::json!(["layout.grid-place.1"])
    );

    let before = fs::read_to_string(&doc).unwrap();
    let refused = apply(2, serde_json::json!({"column": 1}));
    assert!(!refused.status.success());
    let said = String::from_utf8_lossy(&refused.stderr).into_owned()
        + &String::from_utf8_lossy(&refused.stdout);
    assert!(said.contains("both column and row"), "{said}");
    assert_eq!(fs::read_to_string(&doc).unwrap(), before);

    assert!(apply(2, serde_json::json!({"rows": 1})).status.success());
    assert!(
        stored()["manifest"]["pages"][0]["nodes"][0]
            .get("grid_cell")
            .is_none()
    );
    assert!(stored()["manifest"].get("required_features").is_none());
    fs::remove_dir_all(root).unwrap();
}
