//! Native command engine and disk storage CLI wrapper. EXPERIMENTAL, NOT FOR PRODUCTION.
//!
//! Delegates to the canonical [`lh_commands`] service so CLI and library callers share the
//! exact same strict graph validation, atomic transactions, idempotency, preview, permission
//! hooks, undo/redo as monotonic revisions, and atomic disk persistence.

pub use lh_commands::{
    Actor, ActorKind, ApplyResult, Approval, Batch, CommandAction, CommandError, CommandResult,
    DefaultPermissionPolicy, DocumentStore, IdempotencyKey, NodePatch, Operation, PermissionHook,
    PermissionRequest, PermissionScope, PreviewDiff, PreviewResult, Revision, UndoRef,
    operations_digest, read_document, write_document_atomic,
};

/// Alias to the canonical command error for existing CLI callers.
pub type CliError = CommandError;

/// Alias to the canonical command result for existing CLI callers.
pub type CliResult<T> = CommandResult<T>;

#[cfg(test)]
mod tests {
    use super::*;
    use lh_core::{
        Geometry, Id, Layout, Node, NodeKind, Paint, SizeMode, TokenKind, validate_strict,
    };
    use std::fs;

    fn make_store() -> DocumentStore {
        let root = Id::new();
        let doc = lh_core::Document {
            styles: Default::default(),
            manifest: lh_core::Manifest {
                format_version: lh_core::FORMAT_VERSION,
                document_id: Id::new(),
                project_id: Id::new(),
                title: "Test".to_string(),
                created_at: "0".to_string(),
                updated_at: "0".to_string(),
                pages: vec![lh_core::Page {
                    modes: Default::default(),
                    id: Id::new(),
                    name: "Page 1".to_string(),
                    nodes: vec![Node {
                        own_size: None,
                        variant_tokens: std::collections::BTreeMap::new(),
                        effect_style: None,
                        style: None,
                        modes_in_force: None,
                        modes: Default::default(),
                        id: root.clone(),
                        kind: NodeKind::Rect,
                        name: "r".to_string(),
                        parent_id: None,
                        children: vec![],
                        visible: true,
                        locked: false,
                        geometry: Geometry {
                            x: 0.0,
                            y: 0.0,
                            width: 10.0,
                            height: 10.0,
                            rotation: 0.0,
                        },
                        layout: Layout::None,
                        size_mode: (SizeMode::Fixed, SizeMode::Fixed),
                        min: (0.0, 0.0),
                        max: (100.0, 100.0),
                        paint: Paint::None,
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
                    }],
                    export_areas: Vec::new(),
                    prototype: None,
                    canvas_color: None,
                    language: None,
                    ordered_root_ids: vec![root],
                    sections: Vec::new(),
                    guides: Vec::new(),
                }],
                active_branch: None,
                revision: 1,
                artwork_theme: None,
                breakpoints: Vec::new(),
                language: None,
            },
            tokens: vec![lh_core::Token {
                mode_values: Default::default(),
                id: Id::new(),
                name: "t".to_string(),
                kind: TokenKind::Color,
                value: serde_json::json!({"r":0,"g":0,"b":0,"a":255}),
                alias: None,
                modes: None,
                tier: None,
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            }],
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
        DocumentStore::new(doc).unwrap()
    }

    #[test]
    fn apply_batch_increments_revision() {
        let mut store = make_store();
        let rev = store.revision();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let result = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::SetStyle {
                    id: root_id,
                    paint: Paint::Solid {
                        r: 1,
                        g: 2,
                        b: 3,
                        a: 4,
                    },
                }],
            })
            .unwrap();
        assert_eq!(result.revision, rev + 1);
        assert_eq!(store.revision(), rev + 1);
    }

    #[test]
    fn stale_expected_revision_conflicts() {
        let mut store = make_store();
        let rev = store.revision();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::SetStyle {
                    id: root_id.clone(),
                    paint: Paint::Solid {
                        r: 1,
                        g: 2,
                        b: 3,
                        a: 4,
                    },
                }],
            })
            .unwrap();
        let err = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::SetStyle {
                    id: root_id,
                    paint: Paint::Solid {
                        r: 9,
                        g: 9,
                        b: 9,
                        a: 9,
                    },
                }],
            })
            .unwrap_err();
        assert!(matches!(err, CliError::RevisionConflict { .. }));
    }

    #[test]
    fn idempotent_replay_returns_cached() {
        let mut store = make_store();
        let rev = store.revision();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let key = "key-1".to_string();
        let first = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: Some(key.clone()),
                operations: vec![Operation::SetStyle {
                    id: root_id.clone(),
                    paint: Paint::Solid {
                        r: 1,
                        g: 2,
                        b: 3,
                        a: 4,
                    },
                }],
            })
            .unwrap();
        let replayed = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: Some(key.clone()),
                operations: vec![Operation::SetStyle {
                    id: root_id.clone(),
                    paint: Paint::Solid {
                        r: 1,
                        g: 2,
                        b: 3,
                        a: 4,
                    },
                }],
            })
            .unwrap();
        assert_eq!(replayed.revision, first.revision);
        assert_eq!(store.revision(), first.revision);

        let err = store
            .apply_batch(&Batch {
                expected_revision: rev + 2,
                idempotency_key: Some(key),
                operations: vec![Operation::SetStyle {
                    id: root_id,
                    paint: Paint::Solid {
                        r: 9,
                        g: 9,
                        b: 9,
                        a: 9,
                    },
                }],
            })
            .unwrap_err();
        assert!(matches!(err, CliError::RevisionConflict { .. }));
    }

    #[test]
    fn undo_redo_restores_as_new_revisions() {
        let mut store = make_store();
        let rev = store.revision();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::SetStyle {
                    id: root_id,
                    paint: Paint::Solid {
                        r: 1,
                        g: 2,
                        b: 3,
                        a: 4,
                    },
                }],
            })
            .unwrap();
        assert_eq!(store.revision(), rev + 1);

        let undone = store.undo().unwrap();
        assert_eq!(undone.revision, rev + 2);
        assert_eq!(store.revision(), rev + 2);
        assert_eq!(store.current.manifest.pages[0].nodes[0].paint, Paint::None);

        let redone = store.redo().unwrap();
        assert_eq!(redone.revision, rev + 3);
        assert_eq!(store.revision(), rev + 3);
        assert_eq!(
            store.current.manifest.pages[0].nodes[0].paint,
            Paint::Solid {
                r: 1,
                g: 2,
                b: 3,
                a: 4,
            }
        );
    }

    #[test]
    fn disk_roundtrip_enforces_strict_validation() {
        let mut store = make_store();
        let rev = store.revision();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::SetStyle {
                    id: root_id,
                    paint: Paint::Solid {
                        r: 1,
                        g: 2,
                        b: 3,
                        a: 4,
                    },
                }],
            })
            .unwrap();

        let path = std::env::temp_dir().join(format!("lh-test-{}.json", store.revision()));
        write_document_atomic(&path, &store.current).unwrap();
        let back = read_document(&path).unwrap();
        assert_eq!(back.manifest.revision, store.revision());
        assert!(validate_strict(&back).is_ok());
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn write_failure_reported_on_unwritable_path() {
        let store = make_store();
        let path = std::env::temp_dir().join("unwritable-dir").join("doc.json");
        let err = write_document_atomic(&path, &store.current).unwrap_err();
        assert!(matches!(err, CliError::Io(_)));
    }
}
