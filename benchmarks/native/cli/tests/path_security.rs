//! Real binary tests: path traversal and root isolation enforcement. M1-11.

use std::fs;
use std::process::Command;

const BIN: &str = env!("CARGO_BIN_EXE_lh-cli");

fn run_in(dir: &std::path::Path, args: &[&str]) -> std::process::Output {
    Command::new(BIN)
        .current_dir(dir)
        .args(args)
        .output()
        .unwrap()
}

fn temp_dir() -> std::path::PathBuf {
    std::env::temp_dir().join(format!("lh-m11-security-{}", uuid::Uuid::new_v4()))
}

#[test]
fn render_output_escaping_root_via_dotdot_is_rejected() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    run_in(
        &root,
        &[
            "--root",
            root.to_str().unwrap(),
            "init",
            doc.to_str().unwrap(),
        ],
    );

    let out = run_in(
        &root,
        &[
            "--root",
            root.to_str().unwrap(),
            "--json",
            "render",
            "document.json",
            "--width",
            "10",
            "--height",
            "10",
            "--png",
            "../escape.png",
        ],
    );
    assert!(!out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(body["ok"], false);
    assert_eq!(body["error"]["code"], "NOT_FOUND");
    let escape = root.join("..").join("escape.png");
    let _ = fs::remove_file(&escape);
}

#[test]
fn init_output_escaping_root_is_rejected() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let out = run_in(
        &root,
        &[
            "--root",
            root.to_str().unwrap(),
            "--json",
            "init",
            "../escape.json",
        ],
    );
    assert!(!out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(body["ok"], false);
    assert_eq!(body["error"]["code"], "NOT_FOUND");
}

#[test]
fn unknown_command_is_usage_error() {
    let out = run_in(std::env::temp_dir().as_path(), &["bogus"]);
    assert!(!out.status.success());
    assert_eq!(out.status.code().unwrap(), 2);
}

#[test]
fn batch_input_must_be_inside_the_requested_root() {
    let parent = temp_dir();
    let root = parent.join("workspace");
    fs::create_dir_all(&root).unwrap();
    let batch = parent.join("batch.json");
    fs::write(
        &batch,
        r#"{"expected_revision":1,"idempotency_key":null,"operations":[]}"#,
    )
    .unwrap();
    let root_name = root.to_str().unwrap();
    let init = run_in(&root, &["--root", root_name, "init", "document.json"]);
    assert!(init.status.success());
    let saved = fs::read(root.join("document.json")).unwrap();
    let rejected = run_in(
        &root,
        &[
            "--root",
            root_name,
            "--json",
            "apply",
            "document.json",
            "--batch",
            batch.to_str().unwrap(),
            "--dry-run",
        ],
    );
    let after = fs::read(root.join("document.json")).unwrap();
    fs::remove_dir_all(parent).unwrap();

    assert!(!rejected.status.success());
    let body: serde_json::Value = serde_json::from_slice(&rejected.stderr).unwrap();
    assert_eq!(body["error"]["code"], "NOT_FOUND");
    assert_eq!(after, saved);
}

#[test]
fn missing_json_command_returns_a_structured_error() {
    let out = run_in(&std::env::temp_dir(), &["--json"]);
    assert!(!out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(body["error"]["code"], "INVALID_INPUT");
}

#[test]
fn render_will_not_replace_its_input_or_write_partial_outputs_after_preflight() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let init = run_in(&root, &["init", "document.json"]);
    assert!(init.status.success());
    let saved = fs::read(root.join("document.json")).unwrap();
    let rejected = run_in(
        &root,
        &[
            "--json",
            "--overwrite",
            "render",
            "document.json",
            "--width",
            "20",
            "--height",
            "20",
            "--png",
            "new.png",
            "--scene",
            "./document.json",
        ],
    );
    let after = fs::read(root.join("document.json")).unwrap();
    let partial = root.join("new.png").exists();
    fs::remove_dir_all(root).unwrap();

    assert!(!rejected.status.success());
    let body: serde_json::Value = serde_json::from_slice(&rejected.stderr).unwrap();
    assert_eq!(body["error"]["code"], "INVALID_INPUT");
    assert_eq!(after, saved);
    assert!(!partial);
}

#[test]
fn render_page_selection_preserves_root_isolation() {
    let parent = temp_dir();
    let root = parent.join("workspace");
    fs::create_dir_all(&root).unwrap();
    let init = run_in(&root, &["init", "document.json"]);
    assert!(init.status.success());
    let doc: serde_json::Value =
        serde_json::from_slice(&fs::read(root.join("document.json")).unwrap()).unwrap();
    let page_id = doc["manifest"]["pages"][0]["id"].as_str().unwrap();
    let escape_name = format!("escape-page-{}.png", uuid::Uuid::new_v4());
    let out = run_in(
        &root,
        &[
            "--root",
            root.to_str().unwrap(),
            "--json",
            "render",
            "document.json",
            "--width",
            "10",
            "--height",
            "10",
            "--page",
            page_id,
            "--png",
            &format!("../{escape_name}"),
        ],
    );
    assert!(!out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(body["error"]["code"], "NOT_FOUND");
    let escape = parent.join(&escape_name);
    assert!(!escape.exists());
    let _ = fs::remove_file(&escape);
    fs::remove_dir_all(parent).unwrap();
}
