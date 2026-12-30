//! Real binary tests: `lh-cli init` and `inspect`, JSON output, root isolation,
//! overwrite protection. M1-11.

use std::fs;
use std::process::Command;

const BIN: &str = env!("CARGO_BIN_EXE_lh-cli");

fn run(args: &[&str]) -> std::process::Output {
    Command::new(BIN).args(args).output().unwrap()
}

fn temp_dir() -> std::path::PathBuf {
    std::env::temp_dir().join(format!("lh-m11-init-{}", uuid::Uuid::new_v4()))
}

#[test]
fn init_and_inspect_emit_machine_readable_json() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");

    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "init",
        doc.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "init failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let body: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(body["ok"], true);
    assert_eq!(body["init"]["revision"], 1);
    assert!(
        body["init"]["path"]
            .as_str()
            .unwrap()
            .contains("document.json")
    );

    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "inspect",
        doc.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "inspect failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let body: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(body["ok"], true);
    assert_eq!(body["inspect"]["revision"], 1);
    assert_eq!(body["inspect"]["pages"][0]["nodes"], 1);
    assert_eq!(body["inspect"]["pages"][0]["roots"], 1);
}

#[test]
fn inspect_shows_the_states_of_a_set() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("states.json");
    // A document with one set whose State axis names a hover look.
    let init = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "init",
        doc.to_str().unwrap(),
    ]);
    assert!(
        init.status.success(),
        "init failed: {}",
        String::from_utf8_lossy(&init.stderr)
    );
    let text = fs::read_to_string(&doc).unwrap();
    let mut value: serde_json::Value = serde_json::from_str(&text).unwrap();
    value["components"] = serde_json::json!([{
        "id": "v0", "name": "Button/Default", "root_node_id": "v0-root", "overrides_whitelist": [],
        "nodes": [{ "id": "v0-root", "kind": "frame", "name": "Root", "parent_id": null, "children": [],
            "visible": true, "locked": false, "geometry": { "x": 0, "y": 0, "width": 1, "height": 1, "rotation": 0 },
            "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [10, 10], "paint": "none",
            "asset_ref": null, "component_ref": null, "overrides": {} }]
    }]);
    value["component_sets"] = serde_json::json!([{
        "id": "buttons", "name": "Button",
        "axes": [{ "name": "State", "values": ["Default", "Hover"], "states": { "hover": "Hover" } }],
        "members": [{ "component_id": "v0", "values": ["Default"] }]
    }]);
    fs::write(&doc, serde_json::to_string(&value).unwrap()).unwrap();
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "inspect",
        doc.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "inspect failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let body: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(
        body["inspect"]["states"],
        serde_json::json!([
            { "set": "Button", "axis": "State", "states": { "hover": "Hover" } }
        ])
    );
}

#[test]
fn apply_keeps_the_width_axis_and_inspect_says_it() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("width.json");
    let call = |args: &[&str]| {
        let mut all = vec!["--root", root.to_str().unwrap(), "--json"];
        all.extend_from_slice(args);
        let out = run(&all);
        assert!(
            out.status.success(),
            "{args:?} failed: {}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        serde_json::from_slice::<serde_json::Value>(&out.stdout).unwrap()
    };
    call(&["init", doc.to_str().unwrap()]);
    let mut value: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&doc).unwrap()).unwrap();
    value["components"] = serde_json::json!([{
        "id": "v0", "name": "Button/Phone", "root_node_id": "v0-root", "overrides_whitelist": [],
        "nodes": [{ "id": "v0-root", "kind": "frame", "name": "Root", "parent_id": null, "children": [],
            "visible": true, "locked": false, "geometry": { "x": 0, "y": 0, "width": 1, "height": 1, "rotation": 0 },
            "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [10, 10], "paint": "none",
            "asset_ref": null, "component_ref": null, "overrides": {} }]
    }]);
    value["component_sets"] = serde_json::json!([{
        "id": "buttons", "name": "Button",
        "axes": [{ "name": "Size", "values": ["Phone"] }],
        "members": [{ "component_id": "v0", "values": ["Phone"] }]
    }]);
    fs::write(&doc, serde_json::to_string(&value).unwrap()).unwrap();
    let apply = |name: &str, operation: serde_json::Value| {
        let revision = call(&["inspect", doc.to_str().unwrap()])["inspect"]["revision"].clone();
        let batch = root.join(name);
        fs::write(
            &batch,
            serde_json::json!({ "expected_revision": revision, "operations": [operation] })
                .to_string(),
        )
        .unwrap();
        call(&[
            "apply",
            doc.to_str().unwrap(),
            "--batch",
            batch.to_str().unwrap(),
        ]);
    };
    apply(
        "set.json",
        serde_json::json!({ "UpdateComponentSet": { "id": "buttons", "patch": { "width_axis": "Size" } } }),
    );
    apply(
        "rename.json",
        serde_json::json!({ "UpdateComponentSet": { "id": "buttons", "patch": { "name": "Action" } } }),
    );
    assert_eq!(
        call(&["inspect", doc.to_str().unwrap()])["inspect"]["width_axes"],
        serde_json::json!([{ "set": "Action", "axis": "Size" }])
    );
}

#[test]
fn init_refuses_to_overwrite_without_force() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "init",
        doc.to_str().unwrap(),
    ]);

    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "init",
        doc.to_str().unwrap(),
    ]);
    assert!(!out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(body["ok"], false);
    assert_eq!(body["error"]["code"], "IO_FAILURE");

    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "--overwrite",
        "init",
        doc.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "overwrite init failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
fn path_escaping_root_is_rejected() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "init",
        doc.to_str().unwrap(),
    ]);

    let outside = std::env::temp_dir().join(format!("lh-m11-escape-{}.json", uuid::Uuid::new_v4()));
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "inspect",
        outside.to_str().unwrap(),
    ]);
    assert!(!out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(body["ok"], false);
    let _ = fs::remove_file(&outside);
}

#[test]
fn inspect_missing_file_is_not_found() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let missing = root.join("nope.json");
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "inspect",
        missing.to_str().unwrap(),
    ]);
    assert!(!out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(body["ok"], false);
    assert_eq!(body["error"]["code"], "NOT_FOUND");
}

#[test]
fn missing_document_and_batch_are_not_found_across_commands() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    let missing = root.join("missing.json");
    let missing_batch = root.join("missing-batch.json");

    let init = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "init",
        doc.to_str().unwrap(),
    ]);
    assert!(init.status.success());

    for args in [
        vec![
            "--root",
            root.to_str().unwrap(),
            "--json",
            "apply",
            missing.to_str().unwrap(),
        ],
        vec![
            "--root",
            root.to_str().unwrap(),
            "--json",
            "apply",
            doc.to_str().unwrap(),
            "--batch",
            missing_batch.to_str().unwrap(),
        ],
        vec![
            "--root",
            root.to_str().unwrap(),
            "--json",
            "render",
            missing.to_str().unwrap(),
            "--width",
            "10",
            "--height",
            "10",
        ],
        vec![
            "--root",
            root.to_str().unwrap(),
            "--json",
            "undo",
            missing.to_str().unwrap(),
        ],
        vec![
            "--root",
            root.to_str().unwrap(),
            "--json",
            "redo",
            missing.to_str().unwrap(),
        ],
    ] {
        let out = run(&args);
        assert!(!out.status.success(), "expected failure for {:?}", args);
        let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
        assert_eq!(body["ok"], false);
        assert_eq!(body["error"]["code"], "NOT_FOUND", "for {:?}", args);
    }

    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn extra_arguments_are_rejected_for_single_path_commands() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let uncreated = root.join("uncreated.json");
    let doc = root.join("document.json");

    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "init",
        uncreated.to_str().unwrap(),
        "extra",
    ]);
    assert!(!out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(body["error"]["code"], "INVALID_INPUT");
    assert!(!uncreated.exists());

    let init = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "init",
        doc.to_str().unwrap(),
    ]);
    assert!(init.status.success());

    for cmd in ["inspect", "undo", "redo"] {
        let out = run(&[
            "--root",
            root.to_str().unwrap(),
            "--json",
            cmd,
            doc.to_str().unwrap(),
            "extra",
        ]);
        assert!(!out.status.success(), "expected failure for {cmd}");
        let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
        assert_eq!(body["error"]["code"], "INVALID_INPUT", "for {cmd}");
    }

    fs::remove_dir_all(&root).unwrap();
}
