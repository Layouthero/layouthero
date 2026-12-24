//! M2-01.03 — Forma header wrapping moves the description through vertical flow and undo.

use lh_adapter::{ProjectionProfile, ProjectionSession, Scene, SceneNode};
use lh_cli::{Batch, DocumentStore, NodePatch, Operation};
use lh_core::{Document, Id, PINNED_FONT_ID, TextBody, from_json, validate};
use serde_json::{Value, json};
use std::collections::BTreeMap;

const EVIDENCE_DIR: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../../docs/production-plan/evidence/M2-01.03"
);
const WIDTHS: [u32; 5] = [320, 390, 768, 1024, 1440];
const VIEWPORT_HEIGHT: u32 = 794;
const GAP: f32 = 12.0;
const TOLERANCE: f32 = 0.01;
const TITLE: &str = "Przedmioty, które zmieniają przestrzeń";
const UNBROKEN: &str = "Przedmioty,którezmieniająprzestrzeń";
const DESCRIPTION: &str =
    "Codzienne przedmioty zmieniają przestrzeń, gdy forma odpowiada na sposób ich użycia.";
const PINNED_FONT_SHA256: &str = "64f8be6e55c37e32ef03da99714bf3aa58b8f2099bfe4f759a7578e3b8291123";

fn fixture(name: &str) -> String {
    std::fs::read_to_string(format!("{EVIDENCE_DIR}/{name}")).unwrap_or_else(|err| {
        panic!("cannot read evidence file {name}: {err}");
    })
}

fn parse_doc(raw: &str) -> Document {
    let doc = from_json(raw).unwrap();
    validate(&doc).unwrap();
    doc
}

fn project_scene(doc: &Document, width: u32, height: u32) -> Scene {
    let json = lh_core::to_json(doc).unwrap();
    let session = ProjectionSession::open_profile(
        &json,
        width as f32,
        height as f32,
        ProjectionProfile::Shapes,
    )
    .unwrap();
    session.scene().unwrap().clone()
}

fn render_rgba(doc: &Document, width: u32, height: u32) -> (Vec<u8>, Vec<u8>, Scene) {
    let json = lh_core::to_json(doc).unwrap();
    let session = ProjectionSession::open_profile(
        &json,
        width as f32,
        height as f32,
        ProjectionProfile::Shapes,
    )
    .unwrap();
    (
        session.png().unwrap().to_vec(),
        session.rgba().unwrap().to_vec(),
        session.scene().unwrap().clone(),
    )
}

fn node_by_id<'a>(nodes: &'a [SceneNode], id: &str) -> &'a SceneNode {
    nodes
        .iter()
        .find(|node| node.id == id)
        .unwrap_or_else(|| panic!("missing scene node {id}"))
}

fn compare_nodes(
    actual: &[SceneNode],
    expected_nodes: &serde_json::Map<String, Value>,
    node_order: &[String],
    phase: &str,
    width: u32,
) -> Result<(), String> {
    if expected_nodes.len() != node_order.len() {
        return Err(format!(
            "{phase} width {width}: expected file has {} nodes, nodeOrder has {}",
            expected_nodes.len(),
            node_order.len()
        ));
    }
    if actual.len() != node_order.len() {
        return Err(format!(
            "{phase} width {width}: projection returned {} nodes, expected {}",
            actual.len(),
            node_order.len()
        ));
    }
    for node_id in node_order {
        let Some(got) = actual.iter().find(|node| node.id == *node_id) else {
            return Err(format!(
                "{phase} width {width}: first missing node {node_id}"
            ));
        };
        let Some(exp_box) = expected_nodes.get(node_id) else {
            return Err(format!(
                "{phase} width {width}: expected file lacks node {node_id}"
            ));
        };
        for (field, got_value, key) in [
            ("x", got.x, "x"),
            ("y", got.y, "y"),
            ("width", got.width, "width"),
            ("height", got.height, "height"),
        ] {
            let expected = exp_box[key].as_f64().unwrap() as f32;
            let diff = got_value - expected;
            if diff.abs() > TOLERANCE {
                return Err(format!(
                    "{phase} width {width}: first mismatch node {node_id} field {field}: got {got_value}, expected {expected}, diff {diff}"
                ));
            }
        }
    }
    for node in actual {
        if !node_order.iter().any(|id| id == &node.id) {
            return Err(format!(
                "{phase} width {width}: unexpected extra node {}",
                node.id
            ));
        }
    }
    Ok(())
}

fn compare_width_geometry(
    scene: &Scene,
    expected: &Value,
    node_order: &[String],
    phase: &str,
    width: u32,
) -> Result<(), String> {
    let expected_nodes = expected["widths"][width.to_string()]["nodes"]
        .as_object()
        .unwrap_or_else(|| panic!("expected file lacks widths[{width}].nodes"));
    compare_nodes(&scene.nodes, expected_nodes, node_order, phase, width)
}

fn first_flow_violation(scene: &Scene, width: u32) -> Result<(), String> {
    let header = node_by_id(&scene.nodes, "header");
    let description = node_by_id(&scene.nodes, "description");
    let required_top = header.y + header.height + GAP;
    if description.y + TOLERANCE < required_top {
        let deficit = required_top - description.y;
        let overlap_start = header.y.max(description.y);
        let overlap_end = (header.y + header.height).min(description.y + description.height);
        let overlap_height = (overlap_end - overlap_start).max(0.0);
        let overlap_width = ((header.x + header.width).min(description.x + description.width)
            - header.x.max(description.x))
        .max(0.0);
        return Err(format!(
            "width {width} revision {}: flow violation header=header description=description description top {} < header bottom {} + gap {GAP} (deficit {deficit}); box overlap width {overlap_width} height {overlap_height} y {overlap_start}..{overlap_end}",
            scene.revision,
            description.y,
            header.y + header.height
        ));
    }
    Ok(())
}

fn assert_text_painted(scene: &Scene, phase: &str, width: u32) {
    assert!(
        scene.diagnostics.is_empty(),
        "{phase} width {width}: diagnostics {:?}",
        scene.diagnostics
    );
    for id in ["header", "description"] {
        let node = node_by_id(&scene.nodes, id);
        assert!(node.painted, "{phase} width {width}: {id} was not painted");
    }
}

fn apply_text(store: &mut DocumentStore, node_id: &str, characters: &str, font_size: f32) {
    let id = Id::parse(node_id).unwrap();
    store
        .apply_batch(&Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: vec![Operation::UpdateNode {
                id,
                patch: NodePatch {
                    text: Some(Some(TextBody {
                        characters: characters.to_string(),
                        font_size,
                        font_id: PINNED_FONT_ID.to_string(),
                        ..lh_core::TextBody::default()
                    })),
                    ..Default::default()
                },
            }],
        })
        .unwrap();
}

fn document_text<'a>(doc: &'a Document, node_id: &str) -> &'a lh_core::TextBody {
    doc.manifest.pages[0]
        .nodes
        .iter()
        .find(|node| node.id.as_str() == node_id)
        .unwrap_or_else(|| panic!("missing node {node_id}"))
        .text
        .as_ref()
        .unwrap_or_else(|| panic!("node {node_id} has no text"))
}

#[test]
fn m2_01_03_first_test_reports_bad_fixed_collision_at_390() {
    let bad_doc = parse_doc(&fixture("forma-bad.json"));
    let bad_expected: Value = serde_json::from_str(&fixture("forma-bad.expected.json")).unwrap();
    let node_order: Vec<String> = bad_expected["nodeOrder"]
        .as_array()
        .unwrap()
        .iter()
        .map(|value| value.as_str().unwrap().to_owned())
        .collect();
    assert_eq!(node_order, ["forma", "header", "description"]);

    // Deliberately fixed description y=80 collides with the two-line header at 390 px.
    // This first test must fail before the flow fix and names both ids, the overlap range,
    // width and revision for M4-01.01.
    let bad_scene = project_scene(&bad_doc, 390, VIEWPORT_HEIGHT);
    let bad_nodes = bad_expected["nodes"].as_object().unwrap();
    compare_nodes(&bad_scene.nodes, bad_nodes, &node_order, "bad fixed", 390).unwrap();
    assert_text_painted(&bad_scene, "bad fixed", 390);
    assert_eq!(bad_scene.revision, 2);
    let violation = first_flow_violation(&bad_scene, 390).unwrap_err();
    for expected in [
        "width 390",
        "revision 2",
        "header=header",
        "description=description",
        "width 342 height 21.4375",
        "y 80..101.4375",
        "deficit 33.4375",
    ] {
        assert!(
            violation.contains(expected),
            "violation must contain {expected:?}: {violation}"
        );
    }
    let overlap = &bad_expected["intentionalOverlap"];
    assert_eq!(overlap["first"], "header");
    assert_eq!(overlap["second"], "description");
    assert_eq!(overlap["width"], 342.0);
    assert_eq!(overlap["yStart"], 80.0);
    assert_eq!(overlap["yEnd"], 101.4375);
    assert_eq!(overlap["height"], 21.4375);
    assert_eq!(overlap["descriptionGapDeficit"], 33.4375);
}

#[test]
fn m2_01_03_flows_forma_header_to_description_across_five_widths_and_undo() {
    let base_doc = parse_doc(&fixture("forma-base.json"));
    let typed_doc = parse_doc(&fixture("forma-typed.json"));
    let bad_doc = parse_doc(&fixture("forma-bad.json"));
    let base_expected: Value = serde_json::from_str(&fixture("forma-base.expected.json")).unwrap();
    let typed_expected: Value =
        serde_json::from_str(&fixture("forma-typed.expected.json")).unwrap();
    let font_metrics: Value = serde_json::from_str(&fixture("font-metrics.json")).unwrap();
    let node_order: Vec<String> = base_expected["nodeOrder"]
        .as_array()
        .unwrap()
        .iter()
        .map(|value| value.as_str().unwrap().to_owned())
        .collect();
    assert_eq!(node_order, ["forma", "header", "description"]);

    // The two documents compared in the common Forma example use the same title, font and description.
    assert_eq!(
        document_text(&base_doc, "description"),
        document_text(&typed_doc, "description")
    );
    assert_eq!(
        document_text(&bad_doc, "header"),
        document_text(&typed_doc, "header")
    );
    assert_eq!(
        document_text(&bad_doc, "description"),
        document_text(&typed_doc, "description")
    );
    assert_eq!(document_text(&typed_doc, "header").characters, TITLE);
    assert_eq!(
        document_text(&typed_doc, "description").characters,
        DESCRIPTION
    );
    assert_eq!(document_text(&typed_doc, "header").font_id, PINNED_FONT_ID);
    assert_eq!(document_text(&bad_doc, "header").font_id, PINNED_FONT_ID);

    // Pinned-font metrics in evidence match hhea 1984/-494/0 over 2048 units.
    assert_eq!(font_metrics["fontId"], PINNED_FONT_ID);
    assert_eq!(font_metrics["sha256"], PINNED_FONT_SHA256);
    assert_eq!(font_metrics["upem"], 2048);
    assert_eq!(font_metrics["hhea"]["ascent"], 1984);
    assert_eq!(font_metrics["hhea"]["descent"], -494);
    assert_eq!(font_metrics["hhea"]["lineGap"], 0);
    assert_eq!(font_metrics["texts"]["header"], TITLE);
    assert_eq!(font_metrics["texts"]["unbrokenHeader"], UNBROKEN);
    assert_eq!(font_metrics["texts"]["description"], DESCRIPTION);
    assert!((font_metrics["cssPx"]["32"]["lineHeight"].as_f64().unwrap() - 38.71875).abs() < 1e-9);
    assert!((font_metrics["cssPx"]["16"]["lineHeight"].as_f64().unwrap() - 19.359375).abs() < 1e-9);

    // Base geometry and render before typing.
    let mut store = DocumentStore::new(base_doc.clone()).unwrap();
    let mut base_hashes = BTreeMap::new();
    for width in WIDTHS {
        let scene = project_scene(&store.current, width, VIEWPORT_HEIGHT);
        compare_width_geometry(&scene, &base_expected, &node_order, "base", width).unwrap();
        first_flow_violation(&scene, width).unwrap();
        assert_text_painted(&scene, "base", width);
        base_hashes.insert(width, scene.layout_content_hash);
    }

    // Typing the long title wraps the header; the description moves after header + gap.
    apply_text(&mut store, "header", TITLE, 32.0);
    let mut typed_hashes = BTreeMap::new();
    for width in WIDTHS {
        let scene = project_scene(&store.current, width, VIEWPORT_HEIGHT);
        compare_width_geometry(&scene, &typed_expected, &node_order, "typed", width).unwrap();
        first_flow_violation(&scene, width).unwrap();
        assert_text_painted(&scene, "typed", width);
        typed_hashes.insert(width, scene.layout_content_hash);
    }
    for width in [320u32, 390] {
        assert_ne!(
            typed_hashes[&width], base_hashes[&width],
            "typing must change the layout hash at width {width}"
        );
        let scene = project_scene(&store.current, width, VIEWPORT_HEIGHT);
        let header = node_by_id(&scene.nodes, "header");
        let description = node_by_id(&scene.nodes, "description");
        assert!((description.y - (header.y + header.height + GAP)).abs() <= TOLERANCE);
    }
    assert_eq!(
        project_scene(&store.current, 390, VIEWPORT_HEIGHT).revision,
        2
    );

    // A title with no spaces wraps inside the same 32 px header box (same line counts at all widths).
    apply_text(&mut store, "header", UNBROKEN, 32.0);
    for width in WIDTHS {
        let scene = project_scene(&store.current, width, VIEWPORT_HEIGHT);
        compare_width_geometry(&scene, &typed_expected, &node_order, "unbroken", width).unwrap();
        first_flow_violation(&scene, width).unwrap();
        assert_text_painted(&scene, "unbroken", width);
    }
    let unbroken_320 = project_scene(&store.current, 320, VIEWPORT_HEIGHT);
    let unbroken_header = node_by_id(&unbroken_320.nodes, "header");
    assert!(
        unbroken_header.height > 38.71875 + 1.0,
        "no-space title must wrap to more than one line at 320"
    );

    // Undo restores typed, then the original base geometry and hashes.
    store.undo().unwrap();
    for width in WIDTHS {
        let scene = project_scene(&store.current, width, VIEWPORT_HEIGHT);
        assert_eq!(scene.layout_content_hash, typed_hashes[&width]);
        compare_width_geometry(&scene, &typed_expected, &node_order, "undo unbroken", width)
            .unwrap();
    }
    store.undo().unwrap();
    for width in WIDTHS {
        let scene = project_scene(&store.current, width, VIEWPORT_HEIGHT);
        assert_eq!(scene.layout_content_hash, base_hashes[&width]);
        compare_width_geometry(&scene, &base_expected, &node_order, "undo base", width).unwrap();
        first_flow_violation(&scene, width).unwrap();
    }
    assert_eq!(document_text(&store.current, "header").characters, "Forma");
    store.redo().unwrap();
    for width in WIDTHS {
        let scene = project_scene(&store.current, width, VIEWPORT_HEIGHT);
        assert_eq!(scene.layout_content_hash, typed_hashes[&width]);
        compare_width_geometry(&scene, &typed_expected, &node_order, "redo", width).unwrap();
    }
    assert_eq!(document_text(&store.current, "header").characters, TITLE);

    // Render evidence: live PNGs are valid and match the stored evidence at 390 px.
    let (base_png, base_rgba, _) = render_rgba(&base_doc, 390, VIEWPORT_HEIGHT);
    let (typed_png, typed_rgba, _) = render_rgba(&typed_doc, 390, VIEWPORT_HEIGHT);
    let (bad_png, bad_rgba, _) = render_rgba(&bad_doc, 390, VIEWPORT_HEIGHT);
    for (name, bytes, rgba) in [
        ("base", &base_png, &base_rgba),
        ("typed", &typed_png, &typed_rgba),
        ("bad", &bad_png, &bad_rgba),
    ] {
        assert_eq!(&bytes[..8], b"\x89PNG\r\n\x1a\n", "{name} PNG signature");
        assert_eq!(
            rgba.len(),
            390 * VIEWPORT_HEIGHT as usize * 4,
            "{name} RGBA length"
        );
        let non_background = rgba
            .chunks_exact(4)
            .filter(|pixel| pixel[..3] != [245, 243, 238])
            .count();
        assert!(non_background > 2_000, "{name} render did not paint text");
    }
    let stored_base =
        include_bytes!("../../../../docs/production-plan/evidence/M2-01.03/render-base-390.png");
    let stored_typed =
        include_bytes!("../../../../docs/production-plan/evidence/M2-01.03/render-typed-390.png");
    let stored_bad =
        include_bytes!("../../../../docs/production-plan/evidence/M2-01.03/render-bad-390.png");
    assert_eq!(
        &base_png,
        stored_base.as_slice(),
        "stored base render drifted"
    );
    assert_eq!(
        &typed_png,
        stored_typed.as_slice(),
        "stored typed render drifted"
    );
    assert_eq!(&bad_png, stored_bad.as_slice(), "stored bad render drifted");
    assert_ne!(typed_png, base_png, "typing must change the 390 px render");
    assert_ne!(typed_png, bad_png, "flow and bad fixed render must differ");

    // Negative proof: corrupting one expected value names the first mismatching node/field.
    let typed_scene = project_scene(&store.current, 390, VIEWPORT_HEIGHT);
    let mut corrupted = typed_expected.clone();
    corrupted["widths"]["390"]["nodes"]["header"]["y"] = json!(25.0);
    let diff =
        compare_width_geometry(&typed_scene, &corrupted, &node_order, "negative", 390).unwrap_err();
    assert!(
        diff.contains("negative width 390: first mismatch node header field y"),
        "unexpected diff: {diff}"
    );
    assert!(diff.contains("got 24"), "unexpected diff: {diff}");
    assert!(diff.contains("expected 25"), "unexpected diff: {diff}");
}
