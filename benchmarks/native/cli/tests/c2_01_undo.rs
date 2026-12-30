//! C2-01 / M2-01 end-to-end command + responsive oracle + overflow + undo/redo integration test.

use lh_adapter::run_responsive_oracle;
use lh_commands::{Batch, DocumentStore, NodePatch, Operation};
use lh_core::{Alignment, Geometry, Id, Layout, Padding, SizeMode, from_json};

#[test]
fn c2_01_wrap_grid_mutations_overflow_and_undo_restore_exact_oracle() {
    let fixture_raw =
        include_str!("../../../../docs/acceptance/evidence/C2-01/layout-oracle-fixture.json");
    let base_doc = from_json(fixture_raw).unwrap();
    let baseline_oracle = run_responsive_oracle(&base_doc).unwrap();
    let mut store = DocumentStore::new(base_doc).unwrap();

    // 1. Update `tag-a` width 70 -> 100 inside nested Wrap-in-Column-in-Grid.
    let tag_a_id = Id::parse("tag-a").unwrap();
    store
        .apply_batch(&Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: vec![Operation::UpdateNode {
                id: tag_a_id.clone(),
                patch: NodePatch {
                    geometry: Some(Geometry {
                        x: 0.0,
                        y: 0.0,
                        width: 100.0,
                        height: 20.0,
                        rotation: 0.0,
                    }),
                    ..Default::default()
                },
            }],
        })
        .unwrap();

    let after_tag_oracle = run_responsive_oracle(&store.current).unwrap();
    for &w in &[320u32, 390, 768, 1440] {
        assert_ne!(
            after_tag_oracle.content_hashes[&w], baseline_oracle.content_hashes[&w],
            "tag-a edit must change layout hash at width {w}"
        );
    }
    // At 390px, tag-a (100) + gap (8) + tag-b (70) = 178 > 155 -> wraps to 2 lines (height 54 with 4px vertical padding).
    let tags_id = Id::parse("grid-card-1-tags").unwrap();
    assert!((after_tag_oracle.widths[&390].nodes[&tags_id].box_.height - 54.0).abs() < 0.01);

    // 2. SetLayout on `wrap-section` (Center align, gap=20, row_gap=14).
    let wrap_id = Id::parse("wrap-section").unwrap();
    store
        .apply_batch(&Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: vec![Operation::SetLayout {
                id: wrap_id.clone(),
                layout: Layout::Wrap {
                    reverse: None,
                    stacking: None,
                    baseline: false,
                    strokes_take_space: false,
                    gap: 20.0,
                    row_gap: 14.0,
                    padding: Padding::default(),
                    align: Alignment::Center,
                    distribute: None,
                    align_content: None,
                },
            }],
        })
        .unwrap();

    let after_wrap_oracle = run_responsive_oracle(&store.current).unwrap();
    for &w in &[320u32, 390, 768, 1440] {
        assert_ne!(
            after_wrap_oracle.content_hashes[&w], after_tag_oracle.content_hashes[&w],
            "wrap SetLayout must change layout hash at width {w}"
        );
    }

    // 3. Switch `grid-section` to 3 cols (Start) + Fixed height 60 -> triggers Both at 320, Vertical at 390, None at 768/1440.
    let grid_id = Id::parse("grid-section").unwrap();
    store
        .apply_batch(&Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: vec![
                Operation::SetLayout {
                    id: grid_id.clone(),
                    layout: Layout::Grid {
                        stacking: None,
                        baseline: false,
                        strokes_take_space: false,
                        columns: 3,
                        gap: 12.0,
                        row_gap: 10.0,
                        padding: Padding::default(),
                        align: Alignment::Start,
                        column_tracks: None,
                        row_tracks: None,
                    },
                },
                Operation::UpdateNode {
                    id: grid_id.clone(),
                    patch: NodePatch {
                        size_mode: Some((SizeMode::Fill, SizeMode::Fixed)),
                        geometry: Some(Geometry {
                            x: 0.0,
                            y: 0.0,
                            width: 320.0,
                            height: 60.0,
                            rotation: 0.0,
                        }),
                        ..Default::default()
                    },
                },
            ],
        })
        .unwrap();

    let after_grid_oracle = run_responsive_oracle(&store.current).unwrap();
    assert!(
        after_grid_oracle.overflow_summaries[&320]
            .both
            .contains(&grid_id)
    );
    assert!(
        after_grid_oracle.overflow_summaries[&390]
            .vertical
            .contains(&grid_id)
    );
    assert!(
        !after_grid_oracle.overflow_summaries[&768]
            .vertical
            .contains(&grid_id)
    );
    assert!(
        !after_grid_oracle.overflow_summaries[&1440]
            .vertical
            .contains(&grid_id)
    );

    // 4. Reject invalid Grid columns = 0 without changing revision.
    let rev_before_invalid = store.revision();
    let invalid = store.apply_batch(&Batch {
        expected_revision: rev_before_invalid,
        idempotency_key: None,
        operations: vec![Operation::SetLayout {
            id: grid_id.clone(),
            layout: Layout::Grid {
                stacking: None,
                baseline: false,
                strokes_take_space: false,
                columns: 0,
                gap: 8.0,
                row_gap: 8.0,
                padding: Padding::default(),
                align: Alignment::Start,
                column_tracks: None,
                row_tracks: None,
            },
        }],
    });
    assert!(invalid.is_err());
    assert_eq!(store.revision(), rev_before_invalid);

    // 5. Undo all 3 batches step-by-step and verify exact oracle parity at all 4 widths.
    store.undo().unwrap();
    assert_eq!(
        run_responsive_oracle(&store.current)
            .unwrap()
            .content_hashes,
        after_wrap_oracle.content_hashes
    );
    store.undo().unwrap();
    assert_eq!(
        run_responsive_oracle(&store.current)
            .unwrap()
            .content_hashes,
        after_tag_oracle.content_hashes
    );
    store.undo().unwrap();
    let undone_oracle = run_responsive_oracle(&store.current).unwrap();
    assert_eq!(undone_oracle.content_hashes, baseline_oracle.content_hashes);
    assert_eq!(
        undone_oracle.overflow_summaries,
        baseline_oracle.overflow_summaries
    );

    // 6. Redo restores first edit cleanly.
    store.redo().unwrap();
    assert_eq!(
        run_responsive_oracle(&store.current)
            .unwrap()
            .content_hashes,
        after_tag_oracle.content_hashes
    );
}
