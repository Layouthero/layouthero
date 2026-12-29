//! Help for the person who draws and names for parts of a page: guides, the grids of a frame, sections and export
//! areas. No picture and no export draws them. The fields and their rules are those of the TypeScript core.

use crate::surface::Rgba;
use crate::{Document, Id, MAX_COORDINATE, Node, NodeKind, Page, ValidationError, insert_id};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Number;
use std::collections::{HashMap, HashSet};

/// The most layout grids a frame can have.
pub const MAX_FRAME_LAYOUT_GRIDS: usize = 16;
/// The most columns a column grid can have.
pub const MAX_LAYOUT_GRID_COLUMNS: u32 = 64;
/// Guides of pages and frames, and row and square grids.
pub const GUIDES_FEATURE: &str = "guides.1";
/// The most guides of the page, and of each frame.
pub const MAX_GUIDES: usize = 200;
/// The side of a square of a square grid, in px.
pub const MIN_SQUARE_GRID_SIZE: u32 = 2;
pub const MAX_SQUARE_GRID_SIZE: u32 = 4096;
/// The most UTF-16 units of the name of an export area, as the TypeScript core counts them.
const MAX_AREA_NAME: usize = 80;

/// The numbers of columns across a frame, or of rows down it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Tracks {
    pub count: Number,
    pub margin: Number,
    pub gutter: Number,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum GridShape {
    Columns(Tracks),
    Rows(Tracks),
    /// Lines every `size` px from the top left corner.
    Square {
        size: Number,
    },
}

/// A layout grid of a frame. Its numbers are kept as they were written: 16 stays 16 and 12.5 stays 12.5.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FrameLayoutGrid {
    pub id: Id,
    pub visible: bool,
    #[serde(flatten)]
    pub shape: GridShape,
}

/// `x`: a vertical line at a distance from the left edge; `y`: a horizontal one at a distance from the top.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GuideAxis {
    X,
    Y,
}

/// A guide of a page stands in canvas coordinates, one of a frame in the coordinates of its frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Guide {
    /// Unique among the guides of its owner only.
    pub id: Id,
    pub axis: GuideAxis,
    pub position: Number,
    /// Written only when true: not dragged or removed on the canvas.
    #[serde(default, skip_serializing_if = "is_not_locked")]
    pub locked: Option<bool>,
    /// Opaque.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<Rgba>,
}

// serde hands a reference to the field.
#[allow(clippy::ref_option, clippy::trivially_copy_pass_by_ref)]
fn is_not_locked(locked: &Option<bool>) -> bool {
    *locked != Some(true)
}

/// The baseline grid of a frame; with a typography token its step follows that style.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BaselineGrid {
    pub offset: Number,
    pub step: Number,
    pub visible: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub typography_token_id: Option<Id>,
}

/// A named group of frames of a page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PageSection {
    pub id: Id,
    pub name: String,
    pub frame_ids: Vec<Id>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExportAreaRect {
    pub x: Number,
    pub y: Number,
    pub width: Number,
    pub height: Number,
}

/// A named rectangle of a page that can be exported, apart from its layers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExportArea {
    pub id: Id,
    pub name: String,
    pub rect: ExportAreaRect,
    /// What is exported of the area (`export.settings.1`). See `export_settings.rs`.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::surface::present"
    )]
    pub export_settings: Option<serde_json::Value>,
}

/// A list that the TypeScript core also accepts as `null`.
pub(crate) fn null_as_empty<'de, D, T>(deserializer: D) -> Result<Vec<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Ok(Option::<Vec<T>>::deserialize(deserializer)?.unwrap_or_default())
}

fn invalid(message: String) -> ValidationError {
    ValidationError::InvalidFormat(message)
}

/// The number, when it is one from `-MAX_COORDINATE` to `MAX_COORDINATE`.
fn bounded(number: &Number) -> Option<f64> {
    number
        .as_f64()
        .filter(|value| value.abs() <= f64::from(MAX_COORDINATE))
}

/// Why a list of guides cannot be kept: too many, an id twice, a position past the limit or a see-through color.
///
/// # Errors
/// Returns the first rule the list breaks.
pub fn validate_guides(guides: &[Guide]) -> crate::Result<()> {
    if guides.len() > MAX_GUIDES {
        return Err(invalid(format!(
            "a page or a frame has at most {MAX_GUIDES} guides"
        )));
    }
    let mut seen = HashSet::new();
    for guide in guides {
        if !seen.insert(guide.id.as_str()) {
            return Err(ValidationError::DuplicateId(guide.id.clone()));
        }
        if bounded(&guide.position).is_none() {
            return Err(invalid(format!(
                "guide {}: the position is past the coordinate limit",
                guide.id
            )));
        }
        if guide.color.is_some_and(|color| color.a != 255) {
            return Err(invalid(format!(
                "guide {}: a guide color is opaque",
                guide.id
            )));
        }
    }
    Ok(())
}

/// The rules of the guides and grids of one layer. That the style of a baseline grid exists is checked with the tokens.
pub(crate) fn validate_node_grids(node: &Node) -> crate::Result<()> {
    let id = &node.id;
    if (!node.layout_grids.is_empty() || node.baseline_grid.is_some() || !node.guides.is_empty())
        && node.kind != NodeKind::Frame
    {
        return Err(invalid(format!(
            "node {id}: only frames have grids and guides"
        )));
    }
    validate_guides(&node.guides)?;
    if node.layout_grids.len() > MAX_FRAME_LAYOUT_GRIDS {
        return Err(invalid(format!(
            "node {id}: a frame has at most {MAX_FRAME_LAYOUT_GRIDS} layout grids"
        )));
    }
    let mut seen = HashSet::new();
    for grid in &node.layout_grids {
        if !seen.insert(grid.id.as_str()) {
            return Err(ValidationError::DuplicateId(grid.id.clone()));
        }
        match &grid.shape {
            GridShape::Columns(tracks) | GridShape::Rows(tracks) => {
                let count = bounded(&tracks.count).is_some_and(|count| {
                    count.fract() == 0.0
                        && count >= 1.0
                        && count <= f64::from(MAX_LAYOUT_GRID_COLUMNS)
                });
                let spaces = [&tracks.margin, &tracks.gutter]
                    .iter()
                    .all(|space| bounded(space).is_some_and(|space| space >= 0.0));
                if !count || !spaces {
                    return Err(invalid(format!(
                        "node {id}: columns and rows are 1 to {MAX_LAYOUT_GRID_COLUMNS}, with a margin and gutter of 0 or more"
                    )));
                }
            }
            GridShape::Square { size } => {
                let range = f64::from(MIN_SQUARE_GRID_SIZE)..=f64::from(MAX_SQUARE_GRID_SIZE);
                if !bounded(size).is_some_and(|size| range.contains(&size)) {
                    return Err(invalid(format!(
                        "node {id}: the squares of a grid are {MIN_SQUARE_GRID_SIZE} to {MAX_SQUARE_GRID_SIZE} px"
                    )));
                }
            }
        }
    }
    if let Some(grid) = &node.baseline_grid {
        let offset = bounded(&grid.offset).is_some_and(|offset| offset >= 0.0);
        let step = bounded(&grid.step).is_some_and(|step| step > 0.0);
        if !offset || !step {
            return Err(invalid(format!(
                "node {id}: a baseline grid has an offset of 0 or more and a step above 0"
            )));
        }
    }
    Ok(())
}

/// A frame needs `guides.1` for its guides and for a row or square grid; columns and baselines are older.
pub(crate) fn node_uses_guides(node: &Node) -> bool {
    !node.guides.is_empty()
        || node
            .layout_grids
            .iter()
            .any(|grid| !matches!(grid.shape, GridShape::Columns(_)))
}

pub(crate) fn document_uses_page_guides(document: &Document) -> bool {
    document
        .manifest
        .pages
        .iter()
        .any(|page| !page.guides.is_empty())
}

/// The guides of a page, and its sections and export areas: ids of their own, names, and frames that are there.
pub(crate) fn validate_page_fields(
    page: &Page,
    seen_ids: &mut HashSet<String>,
) -> crate::Result<()> {
    validate_guides(&page.guides)?;
    let nodes: HashMap<&str, &Node> = page.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let mut assigned = HashSet::new();
    for section in &page.sections {
        insert_id(seen_ids, &section.id)?;
        if section.name.trim().is_empty() {
            return Err(invalid(format!("section {} has no name", section.id)));
        }
        for frame in &section.frame_ids {
            let node = nodes
                .get(frame.as_str())
                .ok_or_else(|| ValidationError::DanglingReference(frame.clone()))?;
            if node.kind != NodeKind::Frame {
                return Err(invalid(format!(
                    "section {} groups frames only",
                    section.id
                )));
            }
            if !assigned.insert(frame.as_str()) {
                return Err(ValidationError::AmbiguousParentChild(frame.clone()));
            }
        }
    }
    for area in &page.export_areas {
        insert_id(seen_ids, &area.id)?;
        let name = area.name.trim();
        if name.is_empty() || name.encode_utf16().count() > MAX_AREA_NAME {
            return Err(invalid(format!(
                "export area {} has a name of 1 to {MAX_AREA_NAME} characters",
                area.id
            )));
        }
        let rect = &area.rect;
        let place = bounded(&rect.x).is_some() && bounded(&rect.y).is_some();
        let size = [&rect.width, &rect.height]
            .iter()
            .all(|side| bounded(side).is_some_and(|side| side > 0.0));
        if !place || !size {
            return Err(invalid(format!(
                "export area {} has a rectangle of positive size within the coordinate limit",
                area.id
            )));
        }
        let rows = area.export_settings.as_ref();
        if let Some(why) =
            rows.and_then(|rows| crate::export_settings::export_rows_error(rows, "export_settings"))
        {
            return Err(invalid(format!("export area {}: {why}", area.id)));
        }
    }
    Ok(())
}
