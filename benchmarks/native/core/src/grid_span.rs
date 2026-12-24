//! Grid column span (`layout.grid-span.1`).
//!
//! A child of a grid frame may occupy several columns. The field is optional and omitted when
//! unused (a span of 1 is the absent field), so other documents keep their bytes. A span larger
//! than the parent's column count is valid: the layout engine clamps it.

use serde::{Deserialize, Serialize};

use crate::{MAX_GRID_COLUMNS, Node, ValidationError};

/// Columns a child occupies in its parent grid, `1..=MAX_GRID_COLUMNS`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GridSpan {
    pub columns: u32,
}

/// `skip_serializing_if` of [`Node::grid_span`]: a span of 1 is never written.
#[must_use]
pub fn is_single_column(span: &Option<GridSpan>) -> bool {
    span.is_none_or(|span| span.columns == 1)
}

/// Validate `grid_span` of `node`.
///
/// # Errors
/// [`ValidationError::InvalidFormat`] when `columns` is outside `1..=MAX_GRID_COLUMNS`.
pub fn validate_grid_span(node: &Node) -> Result<(), ValidationError> {
    match node.grid_span {
        Some(span) if !(1..=MAX_GRID_COLUMNS).contains(&span.columns) => {
            Err(ValidationError::InvalidFormat(format!(
                "node {}: grid_span.columns must be between 1 and {MAX_GRID_COLUMNS}",
                node.id
            )))
        }
        _ => Ok(()),
    }
}
