//! M2-01 PF01 nested Fill padding, axis change, and undo/redo integration test.

use lh_adapter::ProjectionSession;
use lh_commands::{Batch, DocumentStore, Operation};
use lh_core::{Alignment, Id, Layout, Padding, from_json, validate};

fn layout_variant(kind: &str, padding: f32) -> Layout {
    let pad = Padding {
        top: padding,
        right: padding,
        bottom: padding,
        left: padding,
    };
    match kind {
        "row" => Layout::Row {
            reverse: None,
            stacking: None,
            gap: 0.0,
            padding: pad,
            align: Alignment::Start,
            distribute: None,
            baseline: false,
            strokes_take_space: false,
        },
        "column" => Layout::Column {
            reverse: None,
            stacking: None,
            gap: 0.0,
            padding: pad,
            align: Alignment::Start,
            distribute: None,
            baseline: false,
            strokes_take_space: false,
        },
        "wrap" => Layout::Wrap {
            reverse: None,
            stacking: None,
            align_content: None,
            gap: 0.0,
            row_gap: 0.0,
            padding: pad,
            align: Alignment::Start,
            distribute: None,
            baseline: false,
            strokes_take_space: false,
        },
        "grid" => Layout::Grid {
            stacking: None,
            columns: 1,
            gap: 0.0,
            row_gap: 0.0,
            padding: pad,
            align: Alignment::Start,
            column_tracks: None,
            row_tracks: None,
            baseline: false,
            strokes_take_space: false,
        },
        other => panic!("unknown layout variant {other}"),
    }
}

fn assert_pf01_geometry_and_hash(store: &DocumentStore, expected: &serde_json::Value) {
    let tol = expected["toleranceCssPx"].as_f64().unwrap() as f32;
    for width in [320u32, 390] {
        let width_key = width.to_string();
        let exp_width = &expected["widths"][&width_key];
        let session = ProjectionSession::open(&store.current, width as f32, 400.0).unwrap();
        let scene = session.scene().unwrap();
        assert_eq!(
            scene.layout_content_hash,
            exp_width["layoutContentHash"].as_str().unwrap(),
            "hash mismatch at width {width}"
        );
        for (nid, exp_box) in exp_width["nodes"].as_object().unwrap() {
            let got = scene
                .nodes
                .iter()
                .find(|node| node.id == *nid)
                .unwrap_or_else(|| panic!("missing node {nid} at width {width}"));
            for (field, actual, key) in [
                ("x", got.x, "x"),
                ("y", got.y, "y"),
                ("width", got.width, "width"),
                ("height", got.height, "height"),
            ] {
                let expected_value = exp_box[key].as_f64().unwrap() as f32;
                assert!(
                    (actual - expected_value).abs() <= tol,
                    "width {width} node {nid} {field}: got {actual}, expected {expected_value}"
                );
            }
        }
    }
}

#[test]
fn m2_01_pf01_axis_changes_undo_redo_keep_single_padding_subtraction() {
    let fixture_raw = include_str!(
        "../../../../docs/production-plan/evidence/M2-01-PF01/nested-fill-fixture.json"
    );
    let expected_raw = include_str!(
        "../../../../docs/production-plan/evidence/M2-01-PF01/nested-fill.expected.json"
    );
    let doc = from_json(fixture_raw).unwrap();
    validate(&doc).unwrap();
    let expected: serde_json::Value = serde_json::from_str(expected_raw).unwrap();
    let mut store = DocumentStore::new(doc).unwrap();
    let root_id = Id::parse("root").unwrap();
    let child_id = Id::parse("fill-child").unwrap();

    assert_pf01_geometry_and_hash(&store, &expected);

    let changes = [
        (&root_id, "row", 16.0),
        (&root_id, "wrap", 16.0),
        (&root_id, "grid", 16.0),
        (&child_id, "column", 12.0),
        (&child_id, "wrap", 12.0),
        (&child_id, "grid", 12.0),
    ];
    for (id, kind, padding) in changes {
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::SetLayout {
                    id: id.clone(),
                    layout: layout_variant(kind, padding),
                }],
            })
            .unwrap();
        assert_pf01_geometry_and_hash(&store, &expected);
    }

    for _ in 0..changes.len() {
        store.undo().unwrap();
        assert_pf01_geometry_and_hash(&store, &expected);
    }
    let restored_root = store.current.manifest.pages[0]
        .nodes
        .iter()
        .find(|node| node.id == root_id)
        .unwrap();
    let restored_child = store.current.manifest.pages[0]
        .nodes
        .iter()
        .find(|node| node.id == child_id)
        .unwrap();
    assert!(matches!(restored_root.layout, Layout::Column { .. }));
    assert!(matches!(restored_child.layout, Layout::Row { .. }));

    store.redo().unwrap();
    assert_pf01_geometry_and_hash(&store, &expected);
    let redone_root = store.current.manifest.pages[0]
        .nodes
        .iter()
        .find(|node| node.id == root_id)
        .unwrap();
    assert!(matches!(redone_root.layout, Layout::Row { .. }));
}
