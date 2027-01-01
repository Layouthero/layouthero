//! Real binary tests: `lh-cli apply` with a real command batch, dry-run without save,
//! JSON preview output, and legacy apply compatibility. M1-11.

use std::fs;
use std::process::Command;

const BIN: &str = env!("CARGO_BIN_EXE_lh-cli");

fn run(args: &[&str]) -> std::process::Output {
    Command::new(BIN).args(args).output().unwrap()
}

fn temp_dir() -> std::path::PathBuf {
    std::env::temp_dir().join(format!("lh-m11-apply-{}", uuid::Uuid::new_v4()))
}

fn document_revision(doc: &std::path::Path) -> u64 {
    let text = fs::read_to_string(doc).unwrap();
    let value: serde_json::Value = serde_json::from_str(&text).unwrap();
    value["manifest"]["revision"].as_u64().unwrap()
}

fn root_id(doc: &std::path::Path) -> String {
    let text = fs::read_to_string(doc).unwrap();
    let value: serde_json::Value = serde_json::from_str(&text).unwrap();
    value["manifest"]["pages"][0]["ordered_root_ids"][0]
        .as_str()
        .unwrap()
        .to_string()
}

fn write_text(path: &std::path::Path, text: &str) {
    fs::write(path, text).unwrap();
}

#[test]
fn legacy_apply_saves_and_rejects_stale_revision() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    run(&[
        "--root",
        root.to_str().unwrap(),
        "init",
        doc.to_str().unwrap(),
    ]);
    assert_eq!(document_revision(&doc), 1);

    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "apply",
        doc.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "apply failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(document_revision(&doc), 2);

    // stale explicit revision is rejected and the file is not rewritten
    let before = fs::read(&doc).unwrap();
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "apply",
        doc.to_str().unwrap(),
        "1",
    ]);
    assert!(!out.status.success());
    assert_eq!(fs::read(&doc).unwrap(), before);
}

#[test]
fn dry_run_previews_without_saving() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    run(&[
        "--root",
        root.to_str().unwrap(),
        "init",
        doc.to_str().unwrap(),
    ]);
    assert_eq!(document_revision(&doc), 1);

    let before = fs::read(&doc).unwrap();
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "apply",
        doc.to_str().unwrap(),
        "--dry-run",
    ]);
    assert!(
        out.status.success(),
        "dry-run failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let body: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(body["ok"], true);
    assert_eq!(body["apply"]["dry_run"], true);
    assert_eq!(body["apply"]["preview"]["base_revision"], 1);
    assert_eq!(body["apply"]["preview"]["revision"], 2);
    assert_eq!(body["apply"]["preview"]["valid"], true);
    // file must not have changed
    assert_eq!(fs::read(&doc).unwrap(), before);
    assert_eq!(document_revision(&doc), 1);

    // real apply now advances and saves
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "apply",
        doc.to_str().unwrap(),
    ]);
    assert!(out.status.success());
    assert_eq!(document_revision(&doc), 2);
}

#[test]
fn real_batch_via_dry_run_and_apply() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    run(&[
        "--root",
        root.to_str().unwrap(),
        "init",
        doc.to_str().unwrap(),
    ]);
    let id = root_id(&doc);

    let batch_path = root.join("batch.json");
    let batch = serde_json::json!({
        "expected_revision": 1,
        "idempotency_key": "batch-1",
        "operations": [{
            "SetStyle": {
                "id": id,
                "paint": { "solid": { "r": 1, "g": 2, "b": 3, "a": 255 } }
            }
        }]
    });
    write_text(&batch_path, &batch.to_string());

    let before = fs::read(&doc).unwrap();
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "apply",
        doc.to_str().unwrap(),
        "--batch",
        batch_path.to_str().unwrap(),
        "--dry-run",
    ]);
    assert!(
        out.status.success(),
        "batch dry-run failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let body: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(body["ok"], true);
    assert_eq!(body["apply"]["preview"]["valid"], true);
    assert_eq!(body["apply"]["preview"]["changed_ids"][0], id);
    assert_eq!(fs::read(&doc).unwrap(), before);

    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "apply",
        doc.to_str().unwrap(),
        "--batch",
        batch_path.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "batch apply failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(document_revision(&doc), 2);
}

#[test]
fn batch_creates_two_pages_and_targets_root_node_on_second_page() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    run(&[
        "--root",
        root.to_str().unwrap(),
        "init",
        doc.to_str().unwrap(),
    ]);

    let first = serde_json::from_slice::<serde_json::Value>(&fs::read(&doc).unwrap()).unwrap();
    let first_page = first["manifest"]["pages"][0]["id"].as_str().unwrap();
    let mut new_node = first["manifest"]["pages"][0]["nodes"][0].clone();
    new_node["id"] = serde_json::json!("root-page-2");
    new_node["name"] = serde_json::json!("On Landing");
    let batch_path = root.join("two-pages.json");
    let batch = serde_json::json!({
        "expected_revision": 1,
        "idempotency_key": "two-page-flow",
        "operations": [
            { "CreatePage": { "id": "page-2", "name": "  Landing  " } },
            { "RenamePage": { "id": first_page, "name": "  Home  " } },
            { "CreateNode": { "node": new_node, "page_id": "page-2" } }
        ]
    });
    write_text(&batch_path, &batch.to_string());

    let preview = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "apply",
        doc.to_str().unwrap(),
        "--batch",
        batch_path.to_str().unwrap(),
        "--dry-run",
    ]);
    assert!(
        preview.status.success(),
        "{}",
        String::from_utf8_lossy(&preview.stderr)
    );
    let preview_json: serde_json::Value = serde_json::from_slice(&preview.stdout).unwrap();
    assert_eq!(preview_json["apply"]["preview"]["revision"], 2);
    assert_eq!(document_revision(&doc), 1);

    let applied = run(&[
        "--root",
        root.to_str().unwrap(),
        "apply",
        doc.to_str().unwrap(),
        "--batch",
        batch_path.to_str().unwrap(),
    ]);
    assert!(
        applied.status.success(),
        "{}",
        String::from_utf8_lossy(&applied.stderr)
    );
    let saved: serde_json::Value = serde_json::from_slice(&fs::read(&doc).unwrap()).unwrap();
    assert_eq!(saved["manifest"]["revision"], 2);
    assert_eq!(saved["manifest"]["pages"][0]["name"], "Home");
    assert_eq!(saved["manifest"]["pages"][1]["name"], "Landing");
    assert_eq!(
        saved["manifest"]["pages"][1]["nodes"][0]["id"],
        "root-page-2"
    );
    assert_eq!(
        saved["manifest"]["pages"][1]["ordered_root_ids"][0],
        "root-page-2"
    );
    assert_eq!(
        saved["manifest"]["pages"][0]["nodes"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn invalid_batch_is_rejected_in_dry_run() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    run(&[
        "--root",
        root.to_str().unwrap(),
        "init",
        doc.to_str().unwrap(),
    ]);

    let batch_path = root.join("bad.json");
    let batch = serde_json::json!({
        "expected_revision": 1,
        "operations": [{
            "SetStyle": {
                "id": "nope",
                "paint": { "solid": { "r": 1, "g": 2, "b": 3, "a": 255 } }
            }
        }]
    });
    write_text(&batch_path, &batch.to_string());

    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "apply",
        doc.to_str().unwrap(),
        "--batch",
        batch_path.to_str().unwrap(),
        "--dry-run",
    ]);
    assert!(!out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(body["ok"], false);
    assert_eq!(body["error"]["code"], "NOT_FOUND");
    // nothing was saved
    assert_eq!(document_revision(&doc), 1);
}

#[test]
fn duplicate_expected_revision_in_apply_is_rejected() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    let init = run(&[
        "--root",
        root.to_str().unwrap(),
        "init",
        doc.to_str().unwrap(),
    ]);
    assert!(init.status.success());
    let before = fs::read(&doc).unwrap();

    for extra in [
        vec!["1", "--expected", "1"],
        vec!["--expected", "1", "--expected", "2"],
        vec!["1", "2"],
    ] {
        let mut args = vec![
            "--root",
            root.to_str().unwrap(),
            "--json",
            "apply",
            doc.to_str().unwrap(),
        ];
        args.extend(extra.iter().copied());
        let out = run(&args);
        assert!(!out.status.success(), "expected failure for {:?}", extra);
        let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
        assert_eq!(body["error"]["code"], "INVALID_INPUT", "for {:?}", extra);
        assert_eq!(fs::read(&doc).unwrap(), before);
    }

    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn limit_exceeded_is_uniform_across_inspect_apply_and_render() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();

    // 1. Byte size limit (MAX_DOCUMENT_BYTES + 1)
    let oversized = root.join("oversized.json");
    let file = fs::File::create(&oversized).unwrap();
    file.set_len((lh_core::MAX_DOCUMENT_BYTES + 1) as u64)
        .unwrap();
    drop(file);

    for args in [
        vec![
            "--root",
            root.to_str().unwrap(),
            "--json",
            "inspect",
            oversized.to_str().unwrap(),
        ],
        vec![
            "--root",
            root.to_str().unwrap(),
            "--json",
            "apply",
            oversized.to_str().unwrap(),
            "--dry-run",
        ],
        vec![
            "--root",
            root.to_str().unwrap(),
            "--json",
            "render",
            oversized.to_str().unwrap(),
            "--width",
            "10",
            "--height",
            "10",
        ],
    ] {
        let out = run(&args);
        assert!(!out.status.success(), "expected failure for {:?}", args);
        let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
        assert_eq!(body["error"]["code"], "LIMIT_EXCEEDED", "for {:?}", args);
    }

    // 2. Node nesting depth limit (MAX_NODE_DEPTH)
    let mut nodes = Vec::new();
    let mut prev_id: Option<lh_core::Id> = None;
    let mut root_id_opt: Option<lh_core::Id> = None;
    for i in 0..=(lh_core::MAX_NODE_DEPTH + 2) {
        let id = lh_core::Id::parse(&format!("n-{i}")).unwrap();
        if root_id_opt.is_none() {
            root_id_opt = Some(id.clone());
        }
        if let Some(last) = nodes.last_mut() {
            let last_node: &mut lh_core::Node = last;
            last_node.children.push(id.clone());
        }
        nodes.push(lh_core::Node {
            own_size: None,
            variant_tokens: std::collections::BTreeMap::new(),
            effect_style: None,
            style: None,
            modes_in_force: None,
            modes: Default::default(),
            link: None,
            id: id.clone(),
            kind: lh_core::NodeKind::Frame,
            name: format!("N{i}"),
            parent_id: prev_id.clone(),
            children: vec![],
            visible: true,
            locked: false,
            geometry: lh_core::Geometry {
                x: 0.0,
                y: 0.0,
                width: 100.0,
                height: 100.0,
                rotation: 0.0,
            },
            layout: lh_core::Layout::None,
            size_mode: (lh_core::SizeMode::Fixed, lh_core::SizeMode::Fixed),
            min: (0.0, 0.0),
            max: (1000.0, 1000.0),
            paint: lh_core::Paint::None,
            asset_ref: None,
            component_ref: None,
            overrides: Default::default(),
            semantic_role: None,
            text: None,
            token_bindings: None,
            variant: None,
            surface: None,
            placement: None,
            grid_span: None,
            grid_cell: None,
            stack_order: None,
            align_self: None,
            margin: None,
            keeps_space: None,
            size_rel: None,
            width_overrides: Vec::new(),
            opacity: None,
            clip_content: None,
            element: None,
            accessibility: None,
            icon: None,
            baseline_grid: None,
            layout_grids: Vec::new(),
            fill_color_opacity: None,
            slot: None,
            guides: Vec::new(),
            export_settings: None,
            shape: None,
        });
        prev_id = Some(id);
    }
    let deep_doc = lh_core::Document {
        styles: Default::default(),
        manifest: lh_core::Manifest {
            format_version: lh_core::FORMAT_VERSION,
            document_id: lh_core::Id::new(),
            project_id: lh_core::Id::new(),
            title: "Deep".to_string(),
            created_at: "0".to_string(),
            updated_at: "0".to_string(),
            pages: vec![lh_core::Page {
                modes: Default::default(),
                id: lh_core::Id::new(),
                name: "Page 1".to_string(),
                canvas_color: None,
                language: None,
                web: None,
                nodes,
                export_areas: Vec::new(),
                prototype: None,
                ordered_root_ids: vec![root_id_opt.unwrap()],
                sections: Vec::new(),
                guides: Vec::new(),
            }],
            active_branch: None,
            revision: 1,
            artwork_theme: None,
            breakpoints: Vec::new(),
            language: None,
            site: None,
        },
        tokens: vec![],
        components: vec![],
        library: None,
        quality_reviews: None,
        fonts: Vec::new(),
        token_collections: Vec::new(),
        component_sets: Vec::new(),
        script_fonts: None,
        animated_pictures: None,
        export_presets: None,
    };
    let deep_path = root.join("deep.json");
    write_text(&deep_path, &lh_core::to_json(&deep_doc).unwrap());

    for args in [
        vec![
            "--root",
            root.to_str().unwrap(),
            "--json",
            "inspect",
            deep_path.to_str().unwrap(),
        ],
        vec![
            "--root",
            root.to_str().unwrap(),
            "--json",
            "apply",
            deep_path.to_str().unwrap(),
            "--dry-run",
        ],
        vec![
            "--root",
            root.to_str().unwrap(),
            "--json",
            "render",
            deep_path.to_str().unwrap(),
            "--width",
            "10",
            "--height",
            "10",
        ],
    ] {
        let out = run(&args);
        assert!(!out.status.success(), "expected failure for {:?}", args);
        let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
        assert_eq!(body["error"]["code"], "LIMIT_EXCEEDED", "for {:?}", args);
    }

    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn concurrent_apply_with_same_expected_serializes_one_success_and_one_conflict() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    let init = run(&[
        "--root",
        root.to_str().unwrap(),
        "init",
        doc.to_str().unwrap(),
    ]);
    assert!(init.status.success());
    let id = root_id(&doc);

    let run_pair = |expected: u64, tag: &str| {
        let batch_a = root.join(format!("batch-a-{tag}.json"));
        let batch_b = root.join(format!("batch-b-{tag}.json"));
        write_text(
            &batch_a,
            &serde_json::json!({
                "expected_revision": expected,
                "idempotency_key": format!("key-a-{tag}"),
                "operations": [{
                    "SetStyle": {
                        "id": id,
                        "paint": { "solid": { "r": 11, "g": 22, "b": 33, "a": 255 } }
                    }
                }]
            })
            .to_string(),
        );
        write_text(
            &batch_b,
            &serde_json::json!({
                "expected_revision": expected,
                "idempotency_key": format!("key-b-{tag}"),
                "operations": [{
                    "SetStyle": {
                        "id": id,
                        "paint": { "solid": { "r": 44, "g": 55, "b": 66, "a": 255 } }
                    }
                }]
            })
            .to_string(),
        );

        let expected_str = expected.to_string();
        let child_a = Command::new(BIN)
            .args([
                "--root",
                root.to_str().unwrap(),
                "--json",
                "apply",
                doc.to_str().unwrap(),
                "--batch",
                batch_a.to_str().unwrap(),
                "--expected",
                &expected_str,
            ])
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        let child_b = Command::new(BIN)
            .args([
                "--root",
                root.to_str().unwrap(),
                "--json",
                "apply",
                doc.to_str().unwrap(),
                "--batch",
                batch_b.to_str().unwrap(),
                "--expected",
                &expected_str,
            ])
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap();

        let out_a = child_a.wait_with_output().unwrap();
        let out_b = child_b.wait_with_output().unwrap();
        let outputs = [out_a, out_b];
        let successes: Vec<_> = outputs.iter().filter(|o| o.status.success()).collect();
        let failures: Vec<_> = outputs.iter().filter(|o| !o.status.success()).collect();
        assert_eq!(successes.len(), 1, "expected 1 success: {:?}", outputs);
        assert_eq!(failures.len(), 1, "expected 1 failure: {:?}", outputs);

        let ok_body: serde_json::Value = serde_json::from_slice(&successes[0].stdout).unwrap();
        assert_eq!(ok_body["ok"], true);
        assert_eq!(ok_body["apply"]["revision"], expected + 1);

        let err_body: serde_json::Value = serde_json::from_slice(&failures[0].stderr).unwrap();
        assert_eq!(err_body["ok"], false);
        assert_eq!(err_body["error"]["code"], "REVISION_CONFLICT");

        let parsed = lh_core::parse_and_validate_json(&fs::read_to_string(&doc).unwrap()).unwrap();
        assert_eq!(parsed.manifest.revision, expected + 1);
        assert!(matches!(
            parsed.manifest.pages[0].nodes[0].paint,
            lh_core::Paint::Solid {
                r: 11,
                g: 22,
                b: 33,
                a: 255
            } | lh_core::Paint::Solid {
                r: 44,
                g: 55,
                b: 66,
                a: 255
            }
        ));
    };

    run_pair(1, "round1");
    // Second round reuses the stable lockfile (never unlinked while peers may wait).
    run_pair(2, "round2");

    assert!(root.join("document.json.lh.lock").exists());
    for entry in fs::read_dir(&root).unwrap() {
        let name = entry.unwrap().file_name().to_string_lossy().into_owned();
        assert!(
            !name.ends_with(".tmp"),
            "unexpected leftover temp file: {name}"
        );
    }

    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn cli_create_update_and_subsequent_apply_preserve_text_body_on_disk() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    let init = run(&[
        "--root",
        root.to_str().unwrap(),
        "init",
        doc.to_str().unwrap(),
    ]);
    assert!(init.status.success());
    let parent_id = root_id(&doc);

    let batch_create = root.join("create-text.json");
    write_text(
        &batch_create,
        &serde_json::json!({
            "expected_revision": 1,
            "idempotency_key": "cli-create-text",
            "operations": [{
                "CreateNode": {
                    "node": {
                        "id": "title-1",
                        "kind": "text",
                        "name": "Hero Label",
                        "parent_id": parent_id,
                        "children": [],
                        "visible": true,
                        "locked": false,
                        "geometry": { "x": 16.0, "y": 24.0, "width": 200.0, "height": 40.0, "rotation": 0.0 },
                        "layout": "none",
                        "size_mode": ["fixed", "fixed"],
                        "min": [0.0, 0.0],
                        "max": [10000.0, 10000.0],
                        "paint": { "solid": { "r": 0, "g": 0, "b": 0, "a": 255 } },
                        "asset_ref": null,
                        "component_ref": null,
                        "overrides": {},
                        "semantic_role": null,
                        "text": {
                            "characters": "Initial Copy",
                            "font_size": 24.0,
                            "font_id": "inter-regular-4.0"
                        }
                    }
                }
            }]
        })
        .to_string(),
    );
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "apply",
        doc.to_str().unwrap(),
        "--batch",
        batch_create.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "create-text failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );

    // Partial UpdateNode patch updates text while keeping name untouched.
    let batch_update = root.join("update-text.json");
    write_text(
        &batch_update,
        &serde_json::json!({
            "expected_revision": 2,
            "operations": [{
                "UpdateNode": {
                    "id": "title-1",
                    "patch": {
                        "text": {
                            "characters": "Updated Copy",
                            "font_size": 32.0,
                            "font_id": "inter-regular-4.0"
                        }
                    }
                }
            }]
        })
        .to_string(),
    );
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "apply",
        doc.to_str().unwrap(),
        "--batch",
        batch_update.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "update-text failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );

    // Unrelated CLI apply (legacy SetStyle on root) must NOT drop text from title-1.
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "apply",
        doc.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "legacy apply failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );

    let saved = lh_core::parse_and_validate_json(&fs::read_to_string(&doc).unwrap()).unwrap();
    assert_eq!(saved.manifest.revision, 4);
    let title = saved.manifest.pages[0]
        .nodes
        .iter()
        .find(|n| n.id.as_str() == "title-1")
        .unwrap();
    assert_eq!(title.name, "Hero Label");
    assert_eq!(
        title.text,
        Some(lh_core::TextBody {
            characters: "Updated Copy".to_string(),
            font_size: 32.0,
            font_id: "inter-regular-4.0".to_string(),
            ..lh_core::TextBody::default()
        })
    );

    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn apply_keeps_manual_review_marks_and_adds_no_key_without_them() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    let (root_arg, doc_arg) = (root.to_str().unwrap(), doc.to_str().unwrap());
    let read = || -> serde_json::Value {
        serde_json::from_str(&fs::read_to_string(&doc).unwrap()).unwrap()
    };
    run(&["--root", root_arg, "init", doc_arg]);
    assert!(
        run(&["--root", root_arg, "apply", doc_arg])
            .status
            .success()
    );
    assert!(read().get("quality_reviews").is_none());

    let marks = serde_json::json!([{
        "rule": "CONTRAST_MANUAL_REVIEW",
        "node_id": root_id(&doc),
        "fingerprint": "fp-1",
        "actor": "local-owner",
        "at": "2026-12-21T00:00:00.000Z",
    }]);
    let mut value = read();
    value["quality_reviews"] = marks.clone();
    write_text(&doc, &serde_json::to_string(&value).unwrap());

    let out = run(&["--root", root_arg, "apply", doc_arg]);
    assert!(
        out.status.success(),
        "apply failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(document_revision(&doc), 3);
    assert_eq!(read()["quality_reviews"], marks);
}
