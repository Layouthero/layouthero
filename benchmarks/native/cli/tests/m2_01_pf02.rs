//! M2-01 / PF02 — independent 24-node wrap/grid geometry after a gap edit and undo.

use lh_adapter::{ResponsiveOracleResult, run_responsive_oracle};
use lh_commands::{Batch, DocumentStore, Operation};
use lh_core::{Alignment, Id, Layout, Padding, from_json, validate};
use serde_json::Value;

fn compare_geometry(
    oracle: &ResponsiveOracleResult,
    expected: &Value,
    node_order: &[String],
    phase: &str,
) -> Result<(), String> {
    let tolerance = expected["toleranceCssPx"].as_f64().unwrap_or(0.01) as f32;
    for &width in &[320u32, 390, 768, 1440] {
        let width_key = width.to_string();
        let exp_width = &expected["widths"][&width_key];
        let exp_nodes = exp_width["nodes"].as_object().unwrap();
        let actual_nodes = &oracle.widths[&width].nodes;

        if exp_nodes.len() != node_order.len() {
            return Err(format!(
                "{phase} width {width}: expected file has {} nodes, nodeOrder has {}",
                exp_nodes.len(),
                node_order.len()
            ));
        }
        if actual_nodes.len() != node_order.len() {
            return Err(format!(
                "{phase} width {width}: layout returned {} nodes, expected {}",
                actual_nodes.len(),
                node_order.len()
            ));
        }

        for nid in node_order {
            let id = Id::parse(nid).unwrap();
            let Some(got) = actual_nodes.get(&id) else {
                return Err(format!("{phase} width {width}: first missing node {nid}"));
            };
            let exp_box = exp_nodes
                .get(nid)
                .unwrap_or_else(|| panic!("{phase} width {width}: expected file lacks node {nid}"));
            for (field, actual, expected_key) in [
                ("x", got.box_.x, "x"),
                ("y", got.box_.y, "y"),
                ("width", got.box_.width, "width"),
                ("height", got.box_.height, "height"),
            ] {
                let expected_value = exp_box[expected_key].as_f64().unwrap() as f32;
                let diff = actual - expected_value;
                if diff.abs() > tolerance {
                    return Err(format!(
                        "{phase} width {width}: first mismatch node {nid} field {field}: got {actual}, expected {expected_value}, diff {diff}"
                    ));
                }
            }
        }

        for id in actual_nodes.keys() {
            if !node_order.iter().any(|nid| id.as_str() == nid.as_str()) {
                return Err(format!(
                    "{phase} width {width}: unexpected extra node {}",
                    id.as_str()
                ));
            }
        }
    }
    Ok(())
}

fn find_node<'a>(doc: &'a lh_core::Document, id: &str) -> &'a lh_core::Node {
    doc.manifest.pages[0]
        .nodes
        .iter()
        .find(|node| node.id.as_str() == id)
        .unwrap_or_else(|| panic!("missing node {id}"))
}

#[test]
fn m2_01_pf02_compares_every_rectangle_after_gap_change_and_undo() {
    let fixture_raw =
        include_str!("../../../../docs/acceptance/evidence/C2-01/layout-oracle-fixture.json");
    let baseline_raw =
        include_str!("../../../../docs/acceptance/evidence/C2-01/layout-oracle.expected.json");
    let changed_raw = include_str!(
        "../../../../docs/production-plan/evidence/M2-01-PF02/gap-change.expected.json"
    );

    let doc = from_json(fixture_raw).unwrap();
    validate(&doc).unwrap();
    let baseline: Value = serde_json::from_str(baseline_raw).unwrap();
    let changed: Value = serde_json::from_str(changed_raw).unwrap();
    let node_order: Vec<String> = changed["nodeOrder"]
        .as_array()
        .unwrap()
        .iter()
        .map(|value| value.as_str().unwrap().to_owned())
        .collect();
    assert_eq!(node_order.len(), 24);

    let mut store = DocumentStore::new(doc).unwrap();
    let baseline_oracle = run_responsive_oracle(&store.current).unwrap();
    compare_geometry(&baseline_oracle, &baseline, &node_order, "baseline").unwrap();

    let wrap_id = Id::parse("wrap-section").unwrap();
    let grid_id = Id::parse("grid-section").unwrap();
    store
        .apply_batch(&Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: vec![
                Operation::SetLayout {
                    id: wrap_id.clone(),
                    layout: Layout::Wrap {
                        reverse: None,
                        stacking: None,
                        baseline: false,
                        strokes_take_space: false,
                        gap: 40.0,
                        row_gap: 10.0,
                        padding: Padding {
                            top: 8.0,
                            right: 12.0,
                            bottom: 8.0,
                            left: 12.0,
                        },
                        align: Alignment::Start,
                        distribute: None,
                        align_content: None,
                    },
                },
                Operation::SetLayout {
                    id: grid_id.clone(),
                    layout: Layout::Grid {
                        stacking: None,
                        baseline: false,
                        strokes_take_space: false,
                        columns: 2,
                        gap: 20.0,
                        row_gap: 12.0,
                        padding: Padding {
                            top: 10.0,
                            right: 8.0,
                            bottom: 10.0,
                            left: 8.0,
                        },
                        align: Alignment::Justify,
                        column_tracks: None,
                        row_tracks: None,
                    },
                },
            ],
        })
        .unwrap();

    let changed_oracle = run_responsive_oracle(&store.current).unwrap();
    compare_geometry(&changed_oracle, &changed, &node_order, "gap edit").unwrap();

    for &width in &[320u32, 390, 768, 1440] {
        assert_ne!(
            changed_oracle.content_hashes[&width], baseline_oracle.content_hashes[&width],
            "gap edit must change layout hash at width {width}"
        );
    }

    // Wrap boundary at 768: 160 + 40 + 160 + 40 + 160 + 40 + 160 = 760 > 744.
    let chip4_id = Id::parse("wrap-chip-4").unwrap();
    let chip4_768 = &changed_oracle.widths[&768].nodes[&chip4_id];
    assert!((chip4_768.box_.x - 12.0).abs() <= 0.01);
    assert!((chip4_768.box_.y - 250.0).abs() <= 0.01);
    assert!((chip4_768.box_.width - 300.0).abs() <= 0.01);
    let wrap_768 = &changed_oracle.widths[&768].nodes[&wrap_id];
    assert!((wrap_768.box_.height - 86.0).abs() <= 0.01);
    let grid_768 = &changed_oracle.widths[&768].nodes[&grid_id];
    assert!((grid_768.box_.y - 302.0).abs() <= 0.01);

    store.undo().unwrap();
    let undone_oracle = run_responsive_oracle(&store.current).unwrap();
    compare_geometry(&undone_oracle, &baseline, &node_order, "after undo").unwrap();
    assert_eq!(undone_oracle.content_hashes, baseline_oracle.content_hashes);
    let restored_wrap = find_node(&store.current, "wrap-section");
    assert!(matches!(
        restored_wrap.layout,
        Layout::Wrap {
            gap,
            row_gap: 10.0,
            ..
        } if (gap - 12.0).abs() <= 0.01
    ));
    let restored_grid = find_node(&store.current, "grid-section");
    assert!(matches!(
        restored_grid.layout,
        Layout::Grid {
            gap,
            row_gap: 12.0,
            ..
        } if (gap - 16.0).abs() <= 0.01
    ));

    store.redo().unwrap();
    let redone_oracle = run_responsive_oracle(&store.current).unwrap();
    compare_geometry(&redone_oracle, &changed, &node_order, "after redo").unwrap();

    // Negative proof: corrupt one expected value and assert the diff names the first wrong node.
    let mut corrupted = changed.clone();
    corrupted["widths"]["768"]["nodes"]["wrap-chip-4"]["y"] = serde_json::json!(251.0);
    let diff = compare_geometry(&changed_oracle, &corrupted, &node_order, "negative").unwrap_err();
    assert!(
        diff.contains("negative width 768: first mismatch node wrap-chip-4 field y"),
        "unexpected diff: {diff}"
    );
    assert!(diff.contains("got 250"), "unexpected diff: {diff}");
    assert!(diff.contains("expected 251"), "unexpected diff: {diff}");
}
