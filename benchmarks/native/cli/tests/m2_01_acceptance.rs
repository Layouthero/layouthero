//! M2-01.01 / M2-01.02 — the literal acceptance numbers through the `lh-cli` binary.
//! `apps/web/src/canvas/layoutAcceptance.wasm.test.ts` asserts the same boxes and the same
//! layout hash for the WASM build, so the two runtimes are compared through one fixture.

use std::fs;
use std::process::{Command, Output};

const BIN: &str = env!("CARGO_BIN_EXE_lh-cli");
const FIXTURE: &str = include_str!("../../adapter/fixtures/m2-01-acceptance.json");
/// Layout hash of the fixture at 320x400; the web test expects the same value from WASM.
const EXPECTED: &str = include_str!("../../adapter/fixtures/m2-01-acceptance.expected.json");

fn run(args: &[&str]) -> Output {
    Command::new(BIN).args(args).output().unwrap()
}

#[test]
fn hug_row_and_column_are_100_and_fill_is_200_and_a_cycle_writes_nothing() {
    let root = std::env::temp_dir().join(format!("lh-m201-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&root).unwrap();
    let document = lh_core::parse_and_validate_json(FIXTURE).expect("fixture is valid");
    let doc_path = root.join("document.json");
    fs::write(&doc_path, lh_core::to_json(&document).unwrap()).unwrap();
    let scene_path = root.join("scene.json");
    let root_arg = root.to_str().unwrap();
    let doc_arg = doc_path.to_str().unwrap();

    let out = run(&[
        "--root",
        root_arg,
        "render",
        doc_arg,
        "--width",
        "320",
        "--height",
        "400",
        "--scene",
        scene_path.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let scene: serde_json::Value = serde_json::from_slice(&fs::read(&scene_path).unwrap()).unwrap();
    let expected: serde_json::Value = serde_json::from_str(EXPECTED).unwrap();
    let nodes = scene["nodes"].as_array().unwrap();
    let field = |id: &str, key: &str| -> f64 {
        nodes
            .iter()
            .find(|node| node["id"] == id)
            .unwrap_or_else(|| panic!("missing {id}"))[key]
            .as_f64()
            .unwrap()
    };
    // Three 20 px children, gap 8, padding 12: 3*20 + 2*8 + 2*12 = 100 on the main axis.
    assert_eq!(field("row3", "width"), 100.0);
    assert_eq!(field("col3", "height"), 100.0);
    // 320 frame, padding 16, gap 8, fixed child 80: the Fill child gets 320 - 32 - 8 - 80 = 200.
    assert_eq!(field("filler", "width"), 200.0);
    assert_eq!(scene["layoutContentHash"], expected["layoutContentHash"]);

    // Moving a frame into its own child is a cycle: an error, and the file is not touched.
    let before = fs::read(&doc_path).unwrap();
    let batch_path = root.join("cycle.json");
    let batch = serde_json::json!({
        "expected_revision": document.manifest.revision,
        "operations": [{ "MoveNode": { "id": "stack", "parent_id": "row3", "index": 0 } }]
    });
    fs::write(&batch_path, batch.to_string()).unwrap();
    let out = run(&[
        "--root",
        root_arg,
        "--json",
        "apply",
        doc_arg,
        "--expected",
        &document.manifest.revision.to_string(),
        "--batch",
        batch_path.to_str().unwrap(),
    ]);
    assert!(!out.status.success());
    let message = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(message.to_lowercase().contains("cycle"), "{message}");
    assert_eq!(fs::read(&doc_path).unwrap(), before);
    fs::remove_dir_all(&root).ok();
}
