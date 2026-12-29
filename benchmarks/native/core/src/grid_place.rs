//! Items in grid cells (`layout.grid-place.1`): a row span, a cell of its own and an alignment in
//! it. Mirrors `gridPlace.ts`.
//!
//! Every key of [`GridCell`] is optional and a default is never written: no `column` and `row` (both
//! or neither) means the layer flows, no `rows` means one row, no `justify` or `align` means as the
//! grid says. Column span stays in `grid_span`. The layers stand where CSS sparse placement puts
//! them.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::{Alignment, MAX_GRID_COLUMNS, Node, ValidationError};

pub const GRID_PLACE_FEATURE: &str = "layout.grid-place.1";
/// The last row a layer may be put in and the longest row span.
pub const MAX_GRID_ROWS: u32 = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CellAlignment {
    Start,
    Center,
    End,
    Stretch,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GridCell {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub column: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub row: Option<u32>,
    #[serde(default, skip_serializing_if = "is_one_row")]
    pub rows: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub justify: Option<CellAlignment>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub align: Option<CellAlignment>,
}

#[allow(
    clippy::trivially_copy_pass_by_ref,
    reason = "the shape serde asks for"
)]
fn is_one_row(rows: &Option<u32>) -> bool {
    rows.is_none_or(|rows| rows == 1)
}

impl GridCell {
    /// The stored form: `None` when the cell says nothing.
    #[must_use]
    pub fn normalized(mut self) -> Option<Self> {
        if self.rows == Some(1) {
            self.rows = None;
        }
        (self != Self::default()).then_some(self)
    }
}

/// `skip_serializing_if` of [`Node::grid_cell`]: a cell that says nothing is never written.
#[must_use]
#[allow(
    clippy::trivially_copy_pass_by_ref,
    reason = "the shape serde asks for"
)]
pub fn is_unused(cell: &Option<GridCell>) -> bool {
    cell.and_then(GridCell::normalized).is_none()
}

/// What is wrong with a cell; the message names the field.
#[must_use]
pub fn grid_cell_error(cell: &GridCell, context: &str) -> Option<String> {
    let limits = [
        ("column", cell.column, MAX_GRID_COLUMNS),
        ("row", cell.row, MAX_GRID_ROWS),
        ("rows", cell.rows, MAX_GRID_ROWS),
    ];
    for (key, value, limit) in limits {
        if value.is_some_and(|value| !(1..=limit).contains(&value)) {
            return Some(format!(
                "{context}.grid_cell.{key} must be an integer between 1 and {limit}."
            ));
        }
    }
    (cell.column.is_some() != cell.row.is_some())
        .then(|| format!("{context}.grid_cell needs both column and row, or neither."))
}

/// Validate `grid_cell` of `node`.
///
/// # Errors
/// [`ValidationError::InvalidFormat`] with a message that names the field.
pub fn validate_grid_cell(node: &Node) -> Result<(), ValidationError> {
    match node
        .grid_cell
        .as_ref()
        .and_then(|cell| grid_cell_error(cell, &format!("node {}", node.id)))
    {
        Some(message) => Err(ValidationError::InvalidFormat(message)),
        None => Ok(()),
    }
}

/// What a layer asks of its grid. `at` is `(column, row)` counted from 1, as stored.
#[derive(Debug, Clone, Copy)]
pub struct PlaceAsk {
    pub columns: usize,
    pub rows: usize,
    pub at: Option<(usize, usize)>,
}

impl PlaceAsk {
    /// The ask of a layer with this column span and this cell.
    #[must_use]
    pub fn new(span: Option<u32>, cell: Option<GridCell>) -> Self {
        let number = |value: u32| usize::try_from(value).unwrap_or(1);
        Self {
            columns: span.map_or(1, number),
            rows: cell.and_then(|cell| cell.rows).map_or(1, number),
            at: cell.and_then(|cell| Some((number(cell.column?), number(cell.row?)))),
        }
    }
}

/// The cells a layer takes, counted from 0.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PlacedArea {
    pub column: usize,
    pub row: usize,
    pub columns: usize,
    pub rows: usize,
    /// Whether it stands in the cell it was put in; false for a layer that flows.
    pub placed: bool,
}

/// Where each item stands in a grid of `columns` columns, as CSS sparse placement does it: items with
/// a cell first, overlaps allowed; then the others, in their order and never backwards, over free
/// cells. A cell past the last column is not used, so that the layer does not land on another one.
#[must_use]
pub fn place_items(asks: &[PlaceAsk], columns: usize) -> Vec<PlacedArea> {
    let count = columns.max(1);
    let mut taken: HashSet<(usize, usize)> = HashSet::new();
    let take = |taken: &mut HashSet<(usize, usize)>, area: PlacedArea| {
        for row in area.row..area.row + area.rows {
            taken.extend((area.column..area.column + area.columns).map(|column| (column, row)));
        }
    };
    let out: Vec<Option<PlacedArea>> = asks
        .iter()
        .map(|ask| {
            let (column, row) = ask.at?;
            if column == 0 || column > count {
                return None;
            }
            let column = column - 1;
            let area = PlacedArea {
                column,
                row: row.saturating_sub(1),
                columns: ask.columns.min(count - column).max(1),
                rows: ask.rows.max(1),
                placed: true,
            };
            take(&mut taken, area);
            Some(area)
        })
        .collect();
    let (mut row, mut column) = (0, 0);
    out.into_iter()
        .zip(asks)
        .map(|(placed, ask)| {
            if let Some(area) = placed {
                return area;
            }
            let wide = ask.columns.clamp(1, count);
            let rows = ask.rows.max(1);
            loop {
                if column + wide > count {
                    row += 1;
                    column = 0;
                } else if (row..row + rows)
                    .all(|r| (column..column + wide).all(|c| !taken.contains(&(c, r))))
                {
                    break;
                } else {
                    column += 1;
                }
            }
            let area = PlacedArea {
                column,
                row,
                columns: wide,
                rows,
                placed: false,
            };
            take(&mut taken, area);
            area
        })
        .collect()
}

/// How a layer stands in its cell across and down: its own choice, or what the grid says.
#[must_use]
pub fn cell_alignment(cell: Option<GridCell>, grid: Alignment) -> (CellAlignment, CellAlignment) {
    let (across, down) = match grid {
        Alignment::Start => (CellAlignment::Start, CellAlignment::Start),
        Alignment::Center => (CellAlignment::Center, CellAlignment::Center),
        Alignment::End => (CellAlignment::End, CellAlignment::End),
        Alignment::Justify => (CellAlignment::Stretch, CellAlignment::Start),
    };
    (
        cell.and_then(|cell| cell.justify).unwrap_or(across),
        cell.and_then(|cell| cell.align).unwrap_or(down),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn places_the_shared_cases() {
        let cases: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/grid-place-cases.json"
        ))
        .unwrap();
        for case in cases["cases"].as_array().unwrap() {
            let number = |value: &serde_json::Value| usize::try_from(value.as_u64().unwrap());
            let asks: Vec<PlaceAsk> = case["items"]
                .as_array()
                .unwrap()
                .iter()
                .map(|item| PlaceAsk {
                    columns: item.get("span").map_or(Ok(1), number).unwrap(),
                    rows: item.get("rows").map_or(Ok(1), number).unwrap(),
                    at: item
                        .get("at")
                        .map(|at| (number(&at[0]).unwrap(), number(&at[1]).unwrap())),
                })
                .collect();
            let found: Vec<[usize; 4]> = place_items(&asks, number(&case["columns"]).unwrap())
                .iter()
                .map(|area| [area.column, area.row, area.columns, area.rows])
                .collect();
            assert_eq!(serde_json::json!(found), case["areas"], "{}", case["name"]);
        }
    }

    #[test]
    fn names_what_is_wrong_and_writes_no_default() {
        let of = |json: serde_json::Value| {
            grid_cell_error(&serde_json::from_value(json).unwrap(), "node a")
        };
        assert_eq!(
            of(serde_json::json!({"column": 2, "row": 3, "rows": 2, "justify": "stretch"})),
            None
        );
        assert_eq!(
            of(serde_json::json!({"column": 1})).unwrap(),
            "node a.grid_cell needs both column and row, or neither."
        );
        assert_eq!(
            of(serde_json::json!({"rows": 0})).unwrap(),
            "node a.grid_cell.rows must be an integer between 1 and 100."
        );
        assert!(serde_json::from_value::<GridCell>(serde_json::json!({"area": "main"})).is_err());
        let one_row = GridCell {
            rows: Some(1),
            ..GridCell::default()
        };
        assert!(is_unused(&Some(one_row)));
        assert_eq!(serde_json::to_string(&one_row).unwrap(), "{}");
    }
}
