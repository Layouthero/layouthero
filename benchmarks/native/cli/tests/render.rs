//! Real binary tests: `lh-cli render` through the native `lh_adapter` headless
//! adapter, producing valid PNG/RGBA/scene output. M1-11.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

const BIN: &str = env!("CARGO_BIN_EXE_lh-cli");
const TWO_PAGE_FIXTURE: &str = include_str!("../fixtures/two-pages-overlap.json");

fn run(args: &[&str]) -> std::process::Output {
    Command::new(BIN).args(args).output().unwrap()
}

fn temp_dir() -> std::path::PathBuf {
    std::env::temp_dir().join(format!("lh-m11-render-{}", uuid::Uuid::new_v4()))
}

fn write_two_page_doc(root: &Path) -> PathBuf {
    let doc = lh_core::parse_and_validate_json(TWO_PAGE_FIXTURE).expect("two-page fixture valid");
    let path = root.join("two-pages.json");
    fs::write(
        &path,
        lh_core::to_json(&doc).expect("canonical fixture json"),
    )
    .unwrap();
    path
}

#[test]
fn render_produces_valid_png() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    run(&[
        "--root",
        root.to_str().unwrap(),
        "init",
        doc.to_str().unwrap(),
    ]);

    let png = root.join("out.png");
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "render",
        doc.to_str().unwrap(),
        "--width",
        "160",
        "--height",
        "120",
        "--png",
        png.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "render failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let body: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(body["ok"], true);
    assert_eq!(body["render"]["width"], 160);
    assert_eq!(body["render"]["height"], 120);
    assert!(body["render"]["revision"].as_u64().unwrap() >= 1);
    assert_eq!(body["render"]["png"], png.to_str().unwrap());

    let bytes = fs::read(&png).unwrap();
    assert!(bytes.len() > 8);
    assert_eq!(&bytes[0..8], &[137, 80, 78, 71, 13, 10, 26, 10]); // PNG signature
}

#[test]
fn render_writes_rgba_and_scene() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    run(&[
        "--root",
        root.to_str().unwrap(),
        "init",
        doc.to_str().unwrap(),
    ]);

    let rgba = root.join("out.rgba");
    let scene = root.join("out.scene.json");
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "render",
        doc.to_str().unwrap(),
        "--width",
        "80",
        "--height",
        "60",
        "--rgba",
        rgba.to_str().unwrap(),
        "--scene",
        scene.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "render failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let rgba_bytes = fs::read(&rgba).unwrap();
    assert_eq!(rgba_bytes.len(), 80 * 60 * 4);
    let scene_text = fs::read_to_string(&scene).unwrap();
    let scene_value: serde_json::Value = serde_json::from_str(&scene_text).unwrap();
    assert_eq!(scene_value["ok"], true);
    assert_eq!(scene_value["width"], 80);
    assert_eq!(scene_value["height"], 60);
    assert!(!scene_value["nodes"].as_array().unwrap().is_empty());
}

#[test]
fn render_refuses_fractional_and_oversized_viewport() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    run(&[
        "--root",
        root.to_str().unwrap(),
        "init",
        doc.to_str().unwrap(),
    ]);

    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "render",
        doc.to_str().unwrap(),
        "--width",
        "160.5",
        "--height",
        "120",
    ]);
    assert!(!out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(body["ok"], false);
    assert_eq!(body["error"]["code"], "INVALID_INPUT");

    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "render",
        doc.to_str().unwrap(),
        "--width",
        "5000",
        "--height",
        "120",
    ]);
    assert!(!out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(body["ok"], false);
    assert_eq!(body["error"]["code"], "INVALID_INPUT");
}

#[test]
fn render_refuses_to_overwrite_without_force() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = root.join("document.json");
    let png = root.join("out.png");
    run(&[
        "--root",
        root.to_str().unwrap(),
        "init",
        doc.to_str().unwrap(),
    ]);
    run(&[
        "--root",
        root.to_str().unwrap(),
        "render",
        doc.to_str().unwrap(),
        "--width",
        "10",
        "--height",
        "10",
        "--png",
        png.to_str().unwrap(),
    ]);
    assert!(png.exists());

    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "render",
        doc.to_str().unwrap(),
        "--width",
        "10",
        "--height",
        "10",
        "--png",
        png.to_str().unwrap(),
    ]);
    assert!(!out.status.success());

    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--overwrite",
        "render",
        doc.to_str().unwrap(),
        "--width",
        "10",
        "--height",
        "10",
        "--png",
        png.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "overwrite render failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
fn render_preflight_and_staging_leave_no_partial_outputs() {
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

    // 1. Preflight failure on a later output (existing scene without --overwrite)
    let first_png = root.join("first.png");
    let existing_scene = root.join("existing.scene.json");
    fs::write(&existing_scene, b"keep-me").unwrap();
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "render",
        doc.to_str().unwrap(),
        "--width",
        "20",
        "--height",
        "20",
        "--png",
        first_png.to_str().unwrap(),
        "--scene",
        existing_scene.to_str().unwrap(),
    ]);
    assert!(!out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(body["error"]["code"], "IO_FAILURE");
    assert!(
        !first_png.exists(),
        "first output must not be published on preflight failure"
    );
    assert_eq!(fs::read(&existing_scene).unwrap(), b"keep-me");

    // 2. Staging failure on a later output (parent is a regular file, not a directory)
    let bad_scene = doc.join("scene.json");
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "render",
        doc.to_str().unwrap(),
        "--width",
        "20",
        "--height",
        "20",
        "--png",
        first_png.to_str().unwrap(),
        "--scene",
        bad_scene.to_str().unwrap(),
    ]);
    assert!(!out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(body["error"]["code"], "IO_FAILURE");
    assert!(
        !first_png.exists(),
        "first output must not be published on staging failure"
    );

    for entry in fs::read_dir(&root).unwrap() {
        let name = entry.unwrap().file_name().to_string_lossy().into_owned();
        assert!(
            !name.starts_with(".lh-output-"),
            "unexpected leftover staging file: {name}"
        );
    }

    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn render_page_selection_distinguishes_overlapping_pages_by_scene_and_pixels() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = write_two_page_doc(&root);
    let original_doc = fs::read(&doc).unwrap();

    for (page_id, root_id, asset_id, forbidden_root, forbidden_asset, expected_pixel) in [
        (
            "page-1",
            "root-1",
            "asset-1",
            "root-2",
            "asset-2",
            [220_u8, 30, 30, 255],
        ),
        (
            "page-2",
            "root-2",
            "asset-2",
            "root-1",
            "asset-1",
            [30_u8, 60, 220, 255],
        ),
    ] {
        let rgba = root.join(format!("{page_id}.rgba"));
        let scene = root.join(format!("{page_id}.scene.json"));
        let out = run(&[
            "--root",
            root.to_str().unwrap(),
            "--json",
            "render",
            doc.to_str().unwrap(),
            "--width",
            "64",
            "--height",
            "48",
            "--page",
            page_id,
            "--rgba",
            rgba.to_str().unwrap(),
            "--scene",
            scene.to_str().unwrap(),
        ]);
        assert!(
            out.status.success(),
            "page {page_id} render failed: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        let body: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
        assert_eq!(body["render"]["page"], page_id);

        let scene_value: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&scene).unwrap()).unwrap();
        let ids: Vec<&str> = scene_value["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|node| node["id"].as_str().unwrap())
            .collect();
        assert!(ids.contains(&root_id), "missing selected root in {ids:?}");
        assert!(ids.contains(&asset_id), "missing selected asset in {ids:?}");
        assert!(
            !ids.contains(&forbidden_root),
            "unselected root leaked: {ids:?}"
        );
        assert!(
            !ids.contains(&forbidden_asset),
            "unselected asset leaked: {ids:?}"
        );

        let diagnostics = scene_value["diagnostics"].as_array().unwrap();
        assert!(
            diagnostics
                .iter()
                .any(|diag| diag["code"] == "UNSUPPORTED_TOKENS")
        );
        assert!(
            diagnostics
                .iter()
                .any(|diag| diag["code"] == "UNSUPPORTED_COMPONENTS")
        );
        assert!(
            diagnostics
                .iter()
                .any(|diag| diag["code"] == "UNSUPPORTED_ASSET" && diag["nodeId"] == asset_id)
        );
        assert!(
            !diagnostics.iter().any(
                |diag| diag["code"] == "UNSUPPORTED_ASSET" && diag["nodeId"] == forbidden_asset
            )
        );

        let rgba_bytes = fs::read(&rgba).unwrap();
        assert_eq!(rgba_bytes.len(), 64 * 48 * 4);
        let center = ((24 * 64) + 32) * 4;
        assert_eq!(&rgba_bytes[center..center + 4], &expected_pixel);
    }

    assert_eq!(fs::read(&doc).unwrap(), original_doc);
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn render_without_page_keeps_all_pages_and_legacy_json_shape() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = write_two_page_doc(&root);
    let scene = root.join("all.scene.json");
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "render",
        doc.to_str().unwrap(),
        "--width",
        "64",
        "--height",
        "48",
        "--scene",
        scene.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "default render failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let body: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert!(body["render"].get("page").is_none());

    let scene_value: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&scene).unwrap()).unwrap();
    let ids: Vec<&str> = scene_value["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|node| node["id"].as_str().unwrap())
        .collect();
    for id in ["root-1", "asset-1", "root-2", "asset-2"] {
        assert!(ids.contains(&id), "default render missed {id}: {ids:?}");
    }

    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn render_rejects_missing_and_invalid_page_without_touching_outputs() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let doc = write_two_page_doc(&root);
    let png = root.join("existing.png");
    let scene = root.join("existing.scene.json");
    fs::write(&png, b"keep-png").unwrap();
    fs::write(&scene, b"keep-scene").unwrap();
    let sentinel_png = b"keep-png";
    let sentinel_scene = b"keep-scene";
    let long_id = "x".repeat(129);

    for (page_id, expected_code) in [
        ("missing-page", "NOT_FOUND"),
        ("", "INVALID_INPUT"),
        (long_id.as_str(), "INVALID_INPUT"),
    ] {
        let out = run(&[
            "--root",
            root.to_str().unwrap(),
            "--json",
            "--overwrite",
            "render",
            doc.to_str().unwrap(),
            "--width",
            "64",
            "--height",
            "48",
            "--page",
            page_id,
            "--png",
            png.to_str().unwrap(),
            "--scene",
            scene.to_str().unwrap(),
        ]);
        assert!(!out.status.success());
        let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
        assert_eq!(body["ok"], false);
        assert_eq!(body["error"]["code"], expected_code);
        assert_eq!(fs::read(&png).unwrap(), sentinel_png);
        assert_eq!(fs::read(&scene).unwrap(), sentinel_scene);
    }

    let new_png = root.join("new.png");
    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "render",
        doc.to_str().unwrap(),
        "--width",
        "64",
        "--height",
        "48",
        "--page",
        "missing-page",
        "--png",
        new_png.to_str().unwrap(),
    ]);
    assert!(!out.status.success());
    assert!(!new_png.exists());

    let missing_value = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "render",
        doc.to_str().unwrap(),
        "--width",
        "64",
        "--height",
        "48",
        "--page",
    ]);
    assert!(!missing_value.status.success());
    let body: serde_json::Value = serde_json::from_slice(&missing_value.stderr).unwrap();
    assert_eq!(body["error"]["code"], "INVALID_INPUT");

    let duplicate = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "render",
        doc.to_str().unwrap(),
        "--width",
        "64",
        "--height",
        "48",
        "--page",
        "page-1",
        "--page-id",
        "page-2",
    ]);
    assert!(!duplicate.status.success());
    let body: serde_json::Value = serde_json::from_slice(&duplicate.stderr).unwrap();
    assert_eq!(body["error"]["code"], "INVALID_INPUT");

    for entry in fs::read_dir(&root).unwrap() {
        let name = entry.unwrap().file_name().to_string_lossy().into_owned();
        assert!(!name.starts_with(".lh-output-"));
    }

    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn render_page_selection_validates_whole_canonical_document() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let mut doc = lh_core::parse_and_validate_json(TWO_PAGE_FIXTURE).unwrap();
    doc.manifest.pages[1].nodes[0]
        .children
        .push(lh_core::Id::parse("dangling-node").unwrap());
    let doc_path = root.join("invalid-other-page.json");
    fs::write(&doc_path, lh_core::to_json(&doc).unwrap()).unwrap();
    let png = root.join("should-not-exist.png");

    let out = run(&[
        "--root",
        root.to_str().unwrap(),
        "--json",
        "render",
        doc_path.to_str().unwrap(),
        "--width",
        "64",
        "--height",
        "48",
        "--page",
        "page-1",
        "--png",
        png.to_str().unwrap(),
    ]);
    assert!(!out.status.success());
    let body: serde_json::Value = serde_json::from_slice(&out.stderr).unwrap();
    assert_eq!(body["error"]["code"], "INVALID_INPUT");
    assert!(!png.exists());

    fs::remove_dir_all(&root).unwrap();
}

/// A document JSON has no image files, so the picture shows a placeholder: the command names the layer.
#[test]
fn render_names_the_image_layers_the_picture_lacks() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let mut doc: serde_json::Value = serde_json::from_str(TWO_PAGE_FIXTURE).unwrap();
    let page = &mut doc["manifest"]["pages"][0];
    let page_id = page["id"].as_str().unwrap().to_string();
    let first = page["ordered_root_ids"][0].as_str().unwrap().to_string();
    let node = page["nodes"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|node| node["id"] == first.as_str())
        .unwrap();
    node["kind"] = "image".into();
    node["name"] = "Team photo".into();
    node["asset_ref"] = "a".repeat(64).into();
    let path = root.join("photo.json");
    fs::write(&path, doc.to_string()).unwrap();

    let render = |json: bool, profile: &str| {
        let png = root.join(format!("{json}-{profile}.png"));
        let mut args = vec!["--root", root.to_str().unwrap()];
        if json {
            args.push("--json");
        }
        args.extend(["render", path.to_str().unwrap(), "--page", &page_id]);
        args.extend(["--width", "160", "--height", "120", "--profile", profile]);
        args.extend(["--png", png.to_str().unwrap()]);
        let out = run(&args);
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        out
    };
    let report: serde_json::Value = serde_json::from_slice(&render(true, "shapes").stdout).unwrap();
    let missing = &report["render"]["images_not_drawn"];
    assert_eq!(missing[0]["node_id"], first.as_str());
    assert!(
        missing[0]["message"]
            .as_str()
            .unwrap()
            .contains("Team photo")
    );
    let said = String::from_utf8_lossy(&render(false, "shapes").stderr).into_owned();
    assert!(
        said.contains("image not in the picture") && said.contains("Team photo"),
        "{said}"
    );
    let plain: serde_json::Value =
        serde_json::from_slice(&render(true, "rectangles").stdout).unwrap();
    assert_eq!(
        plain["render"]["images_not_drawn"][0]["node_id"],
        first.as_str()
    );
    fs::remove_dir_all(&root).unwrap();
}

/// A document JSON carries no font file either: the text is left out and the command says so (V5-E02).
#[test]
fn render_names_the_texts_whose_project_font_it_does_not_have() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let sha = "ab".repeat(32);
    let mut doc: serde_json::Value = serde_json::from_str(TWO_PAGE_FIXTURE).unwrap();
    doc["fonts"] = serde_json::json!([{
        "sha256": sha, "family": "Box Sans", "name": "box.ttf", "weight": 400,
        "license": "not stated", "source": { "kind": "file" }
    }]);
    let page = &mut doc["manifest"]["pages"][0];
    let page_id = page["id"].as_str().unwrap().to_string();
    let first = page["ordered_root_ids"][0].as_str().unwrap().to_string();
    let node = page["nodes"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|node| node["id"] == first.as_str())
        .unwrap();
    node["kind"] = "text".into();
    node["text"] = serde_json::json!({
        "characters": "Title", "font_size": 16, "font_id": format!("font:{sha}@400")
    });
    let path = root.join("fonts.json");
    fs::write(&path, doc.to_string()).unwrap();

    let render = |json: bool| {
        let png = root.join(format!("{json}.png"));
        let mut args = vec!["--root", root.to_str().unwrap()];
        if json {
            args.push("--json");
        }
        args.extend(["render", path.to_str().unwrap(), "--page", &page_id]);
        args.extend(["--width", "160", "--height", "120", "--profile", "shapes"]);
        args.extend(["--png", png.to_str().unwrap()]);
        let out = run(&args);
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        out
    };
    let report: serde_json::Value = serde_json::from_slice(&render(true).stdout).unwrap();
    assert_eq!(
        report["render"]["texts_not_drawn"][0]["node_id"],
        first.as_str()
    );
    let said = String::from_utf8_lossy(&render(false).stderr).into_owned();
    assert!(said.contains("text not in the picture"), "{said}");
    fs::remove_dir_all(&root).unwrap();
}

/// A layer the engine does not draw at all is named too, not only one that lacks a file.
#[test]
fn render_names_the_layers_it_leaves_out() {
    let root = temp_dir();
    fs::create_dir(&root).unwrap();
    let mut doc: serde_json::Value = serde_json::from_str(TWO_PAGE_FIXTURE).unwrap();
    doc["manifest"]["pages"].as_array_mut().unwrap().truncate(1);
    let page = &mut doc["manifest"]["pages"][0];
    let first = page["ordered_root_ids"][0].as_str().unwrap().to_string();
    let node = page["nodes"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|node| node["id"] == first.as_str())
        .unwrap();
    node["name"] = "Badge".into();
    node["made_up_field"] = 1.into();
    let path = root.join("unknown.json");
    fs::write(&path, doc.to_string()).unwrap();

    let render = |json: bool| {
        let png = root.join(format!("{json}.png"));
        let mut args = vec!["--root", root.to_str().unwrap()];
        if json {
            args.push("--json");
        }
        args.extend(["render", path.to_str().unwrap(), "--profile", "shapes"]);
        args.extend(["--width", "160", "--height", "120"]);
        args.extend(["--png", png.to_str().unwrap()]);
        let out = run(&args);
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        out
    };
    let report: serde_json::Value = serde_json::from_slice(&render(true).stdout).unwrap();
    let missing = &report["render"]["layers_not_drawn"];
    assert_eq!(missing.as_array().map(Vec::len), Some(1), "{report}");
    assert_eq!(missing[0]["node_id"], first.as_str());
    assert_eq!(missing[0]["name"], "Badge");
    let said = String::from_utf8_lossy(&render(false).stderr).into_owned();
    assert!(said.contains("layer not in the picture: Badge"), "{said}");
    fs::remove_dir_all(&root).unwrap();
}
