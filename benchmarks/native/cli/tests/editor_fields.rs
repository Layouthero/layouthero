//! Real binary: `lh-cli apply` keeps the sections, export areas and frame grids of a file byte for byte.

use std::fs;
use std::path::Path;
use std::process::{Command, Output};

const STORED: &str = include_str!("../../../../packages/core/src/__fixtures__/editor-fields.json");

/// Every `"key":value` of a canonical JSON text, byte for byte. No string of the fixture holds a bracket.
fn parts<'a>(text: &'a str, key: &str) -> Vec<&'a str> {
    let name = format!("\"{key}\":");
    text.match_indices(&name)
        .map(|(start, _)| {
            let mut depth = 0;
            let end = text[start + name.len()..]
                .find(|c| {
                    match c {
                        '[' | '{' => depth += 1,
                        ']' | '}' => depth -= 1,
                        _ => {}
                    }
                    depth == 0
                })
                .unwrap();
            &text[start..=start + name.len() + end]
        })
        .collect()
}

fn apply(root: &Path, revision: u64, operation: &str) -> Output {
    let batch = root.join("batch.json");
    fs::write(
        &batch,
        format!(r#"{{"expected_revision":{revision},"idempotency_key":"b{revision}","operations":[{operation}]}}"#),
    )
    .unwrap();
    Command::new(env!("CARGO_BIN_EXE_lh-cli"))
        .arg("--root")
        .arg(root)
        .arg("apply")
        .arg(root.join("document.json"))
        .arg("--batch")
        .arg(batch)
        .output()
        .unwrap()
}

#[test]
fn a_file_with_all_four_keeps_them_byte_for_byte() {
    let root = std::env::temp_dir().join(format!("lh-cli-fields-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&root).unwrap();
    let path = root.join("document.json");
    fs::write(&path, STORED).unwrap();

    let renamed = apply(
        &root,
        1,
        r#"{"UpdateNode":{"id":"box","patch":{"name":"Card"}}}"#,
    );
    let after = fs::read_to_string(&path).unwrap();
    let refused = apply(
        &root,
        2,
        r#"{"UpdateNode":{"id":"box","patch":{"layout_grids":[{"id":"g","kind":"columns","count":2,"margin":0,"gutter":0,"visible":true}]}}}"#,
    );
    let after_refusal = fs::read_to_string(&path).unwrap();
    fs::remove_dir_all(&root).unwrap();

    assert!(renamed.status.success(), "{renamed:?}");
    assert!(after.contains(r#""name":"Card""#));
    for (key, count) in [
        ("sections", 1),
        ("export_areas", 1),
        ("layout_grids", 2),
        ("baseline_grid", 3),
    ] {
        let theirs = parts(STORED, key);
        assert_eq!(theirs.len(), count, "{key} in the fixture");
        assert_eq!(parts(&after, key), theirs, "{key}");
    }
    assert!(!refused.status.success(), "{refused:?}");
    assert_eq!(after_refusal, after);
}
