//! Help for the person who draws and names for parts of a page: the grids of a frame, sections and export areas. No
//! picture and no export draws them. The fields and their rules are those of the TypeScript core.

use crate::{Id, MAX_COORDINATE, Node, NodeKind, Page, ValidationError, insert_id};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Number;
use std::collections::{HashMap, HashSet};

/// The most layout grids a frame can have.
pub const MAX_FRAME_LAYOUT_GRIDS: usize = 16;
/// The most columns a column grid can have.
pub const MAX_LAYOUT_GRID_COLUMNS: u32 = 64;
/// The most UTF-16 units of the name of an export area, as the TypeScript core counts them.
const MAX_AREA_NAME: usize = 80;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LayoutGridKind {
    Columns,
}

/// A layout grid of a frame. Its numbers are kept as they were written: 16 stays 16 and 12.5 stays 12.5.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FrameLayoutGrid {
    pub id: Id,
    pub kind: LayoutGridKind,
    pub count: Number,
    pub margin: Number,
    pub gutter: Number,
    pub visible: bool,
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

/// The rules of the grids of one layer. That the style of a baseline grid exists is checked with the tokens.
pub(crate) fn validate_node_grids(node: &Node) -> crate::Result<()> {
    let id = &node.id;
    if (!node.layout_grids.is_empty() || node.baseline_grid.is_some())
        && node.kind != NodeKind::Frame
    {
        return Err(invalid(format!("node {id}: only frames have grids")));
    }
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
        let columns = bounded(&grid.count).is_some_and(|count| {
            count.fract() == 0.0 && count >= 1.0 && count <= f64::from(MAX_LAYOUT_GRID_COLUMNS)
        });
        let spaces = [&grid.margin, &grid.gutter]
            .iter()
            .all(|space| bounded(space).is_some_and(|space| space >= 0.0));
        if !columns || !spaces {
            return Err(invalid(format!(
                "node {id}: a column grid has 1 to {MAX_LAYOUT_GRID_COLUMNS} columns, and a margin and gutter of 0 or more"
            )));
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

/// The sections and export areas of a page: ids of their own, names, and frames that are there.
pub(crate) fn validate_page_fields(
    page: &Page,
    seen_ids: &mut HashSet<String>,
) -> crate::Result<()> {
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
