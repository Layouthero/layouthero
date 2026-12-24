// Canonical test fixtures for the document v1 schema.
//
// Fixture JSON files are embedded at compile time via `include_str!`,
// making them available on both native and WASM targets without
// filesystem access.

use crate::{Document, SchemaVersion};

/// Load and parse the minimal fixture document.
#[allow(missing_docs)]
pub fn minimal() -> Document {
    let json = include_str!("../fixtures/minimal.json");
    serde_json::from_str(json).expect("minimal fixture must parse")
}

/// Load and parse the standard fixture document.
#[allow(missing_docs)]
pub fn standard() -> Document {
    let json = include_str!("../fixtures/standard.json");
    serde_json::from_str(json).expect("standard fixture must parse")
}

/// Load and parse the complex fixture document.
#[allow(missing_docs)]
pub fn complex() -> Document {
    let json = include_str!("../fixtures/complex.json");
    serde_json::from_str(json).expect("complex fixture must parse")
}

/// Raw JSON of the synthetic legacy v0 migration fixture.
#[must_use]
#[allow(missing_docs)]
pub fn legacy_v0_json() -> &'static str {
    include_str!("../fixtures/legacy_v0.json")
}

/// Old `CreateNode` left an already-linked node unchanged.
#[must_use]
#[allow(missing_docs)]
pub fn legacy_create_noop_json() -> &'static str {
    include_str!("../fixtures/legacy_create_noop.json")
}

/// Old `MoveNode` set `parent_id` and left the previous `children` entry.
#[must_use]
#[allow(missing_docs)]
pub fn legacy_move_between_parents_json() -> &'static str {
    include_str!("../fixtures/legacy_move_between_parents.json")
}

/// Old `MoveNode` to the root cleared `parent_id` and left the children entry.
#[must_use]
#[allow(missing_docs)]
pub fn legacy_move_to_root_json() -> &'static str {
    include_str!("../fixtures/legacy_move_to_root.json")
}

/// Old page `DeleteNode` removed links and left the node in `page.nodes`.
#[must_use]
#[allow(missing_docs)]
pub fn legacy_delete_child_json() -> &'static str {
    include_str!("../fixtures/legacy_delete_child.json")
}

/// All available fixtures keyed by name.
#[allow(missing_docs)]
pub fn all() -> Vec<(&'static str, Document)> {
    vec![
        ("minimal", minimal()),
        ("standard", standard()),
        ("complex", complex()),
    ]
}

/// Assert that a fixture parses and validates correctly.
#[allow(missing_docs)]
pub fn assert_valid(name: &'static str, doc: &Document) {
    assert_eq!(
        doc.manifest.format_version,
        SchemaVersion::V1.0,
        "fixture '{name}' must use schema version 1"
    );
    assert!(
        crate::validate(doc).is_ok(),
        "fixture '{name}' must pass validation"
    );
    assert!(
        doc.manifest.pages.len() >= 1,
        "fixture '{name}' must have at least one page"
    );
    assert!(
        doc.manifest.document_id.as_str().len() > 0,
        "fixture '{name}' must have a document id"
    );
}
