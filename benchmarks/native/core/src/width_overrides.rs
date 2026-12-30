//! Per-width overrides (`layout.width-overrides.1`).
//!
//! Document-level half-open width ranges plus, per node, layout values that replace the base
//! values while the ROOT frame's width is inside a range. Both are omitted when unused, so other
//! documents keep their bytes; `format_version` stays 1. Mirrors `widthOverrides.ts`.
//!
//! The active width is the root frame's width from its BASE values, so a root's own override can
//! change its box but never the range that selected it.

use serde::{Deserialize, Deserializer, Serialize};

use crate::grid_place::GridCell;
use crate::grid_span::GridSpan;
use crate::layout_item::{AlignSelf, Margin};
use crate::placement::Placement;
use crate::{Id, Layout, MAX_COORDINATE, Node, SizeMode, ValidationError};

pub const MAX_BREAKPOINTS: usize = 8;
pub const MAX_WIDTH_OVERRIDES: usize = 8;

/// A named, half-open width range `[min_width, max_width)` in px. `None` is unbounded.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BreakpointRange {
    pub id: Id,
    pub name: String,
    pub min_width: f32,
    pub max_width: Option<f32>,
}

impl BreakpointRange {
    #[must_use]
    pub fn contains(&self, width: f32) -> bool {
        self.min_width <= width && self.max_width.is_none_or(|max| width < max)
    }
}

/// The range that covers `width`; `None` in a gap (base values apply).
#[must_use]
pub fn active_range(ranges: &[BreakpointRange], width: f32) -> Option<&BreakpointRange> {
    ranges.iter().find(|range| range.contains(width))
}

/// Replaces `geometry.width` / `geometry.height`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SizeOverride {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<f32>,
}

/// Keeps `"placement": null` (back in flow) apart from an absent key (not overridden).
fn present<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

/// Closed list of layout properties a range may override.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WidthOverrideSet {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visible: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size_mode: Option<(SizeMode, SizeMode)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<SizeOverride>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<(f32, f32)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<(f32, f32)>,
    /// Replaces the whole layout object; wins over gap/padding token bindings.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<Layout>,
    /// `Some(None)` puts the node back in flow.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub placement: Option<Option<Placement>>,
    /// `Some(None)` is a span of one column.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub grid_span: Option<Option<GridSpan>>,
    /// `Some(None)` is a layer that flows, one row, aligned as the grid says.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub grid_cell: Option<Option<GridCell>>,
    /// `Some(None)` removes the stacking order (`layout.order.1`); `Some(Some(0))` normalises away.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub stack_order: Option<Option<i64>>,
    /// The item's own cross-axis alignment (`layout.item.1`); `Some(None)` clears it.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub align_self: Option<Option<AlignSelf>>,
    /// The item's room (`layout.item.1`); `Some(None)` clears it.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub margin: Option<Option<Margin>>,
    /// Whether a hidden layer stays in flow (`layout.item.1`); `Some(None)` clears it.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub keeps_space: Option<Option<bool>>,
    /// A size as a percent of the parent or of the main frame (`layout.item.1`); `Some(None)` clears it.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub size_rel: Option<Option<crate::layout_item::SizeRel>>,
}

/// Names accepted by `ClearWidthOverride.properties`.
pub const OVERRIDABLE_PROPERTIES: &[&str] = &[
    "visible",
    "size_mode",
    "size",
    "min",
    "max",
    "layout",
    "placement",
    "grid_span",
    "grid_cell",
    "stack_order",
    "align_self",
    "margin",
    "keeps_space",
    "size_rel",
];

impl WidthOverrideSet {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// Stored form: a span of 1 is written as `null`; a stacking order of 0 is written as `null`.
    #[must_use]
    pub fn normalized(mut self) -> Self {
        if let Some(span) = &mut self.grid_span
            && span.is_some_and(|s| s.columns == 1)
        {
            *span = None;
        }
        if let Some(cell) = &mut self.grid_cell {
            *cell = cell.and_then(GridCell::normalized);
        }
        if let Some(order) = &mut self.stack_order
            && *order == Some(0)
        {
            *order = None;
        }
        if let Some(margin) = &mut self.margin
            && margin.is_some_and(|value| Margin::normalized(Some(value)).is_none())
        {
            *margin = None;
        }
        if let Some(size_rel) = &mut self.size_rel
            && size_rel
                .is_some_and(|value| crate::layout_item::normalized_size_rel(Some(value)).is_none())
        {
            *size_rel = None;
        }
        self
    }

    /// Replace the values of `node` that this set overrides.
    pub fn apply(&self, node: &mut Node) {
        if let Some(visible) = self.visible {
            node.visible = visible;
        }
        if let Some(size_mode) = self.size_mode {
            node.size_mode = size_mode;
        }
        if let Some(size) = self.size {
            node.geometry.width = size.width.unwrap_or(node.geometry.width);
            node.geometry.height = size.height.unwrap_or(node.geometry.height);
        }
        if let Some(min) = self.min {
            node.min = min;
        }
        if let Some(max) = self.max {
            node.max = max;
        }
        if let Some(layout) = &self.layout {
            node.layout = layout.clone();
        }
        if let Some(placement) = self.placement {
            node.placement = placement;
        }
        if let Some(span) = self.grid_span {
            node.grid_span = span;
        }
        if let Some(cell) = self.grid_cell {
            node.grid_cell = cell;
        }
        if let Some(order) = self.stack_order {
            node.stack_order = order.filter(|v| *v != 0);
        }
        if let Some(align_self) = self.align_self {
            node.align_self = align_self;
        }
        if let Some(margin) = self.margin {
            node.margin = Margin::normalized(margin);
        }
        if let Some(keeps_space) = self.keeps_space {
            node.keeps_space = crate::layout_item::normalized_keeps_space(keeps_space);
        }
        if let Some(size_rel) = self.size_rel {
            node.size_rel = crate::layout_item::normalized_size_rel(size_rel);
        }
    }

    /// `patch` on top of `self`; `size` merges per axis.
    fn merged(&self, patch: &Self) -> Self {
        let size = match (self.size, patch.size) {
            (Some(old), Some(new)) => Some(SizeOverride {
                width: new.width.or(old.width),
                height: new.height.or(old.height),
            }),
            (old, new) => new.or(old),
        };
        Self {
            visible: patch.visible.or(self.visible),
            size_mode: patch.size_mode.or(self.size_mode),
            size,
            min: patch.min.or(self.min),
            max: patch.max.or(self.max),
            layout: patch.layout.clone().or_else(|| self.layout.clone()),
            placement: patch.placement.or(self.placement),
            grid_span: patch.grid_span.or(self.grid_span),
            grid_cell: patch.grid_cell.or(self.grid_cell),
            stack_order: patch.stack_order.or(self.stack_order),
            align_self: patch.align_self.or(self.align_self),
            margin: patch.margin.or(self.margin),
            keeps_space: patch.keeps_space.or(self.keeps_space),
            size_rel: patch.size_rel.or(self.size_rel),
        }
        .normalized()
    }

    fn without(&self, properties: &[String]) -> Self {
        let mut out = self.clone();
        for property in properties {
            match property.as_str() {
                "visible" => out.visible = None,
                "size_mode" => out.size_mode = None,
                "size" => out.size = None,
                "min" => out.min = None,
                "max" => out.max = None,
                "layout" => out.layout = None,
                "placement" => out.placement = None,
                "grid_span" => out.grid_span = None,
                "grid_cell" => out.grid_cell = None,
                "stack_order" => out.stack_order = None,
                "align_self" => out.align_self = None,
                "margin" => out.margin = None,
                "keeps_space" => out.keeps_space = None,
                "size_rel" => out.size_rel = None,
                _ => {}
            }
        }
        out
    }
}

/// One set of values shared by one or more ranges.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WidthOverride {
    pub range_ids: Vec<Id>,
    pub set: WidthOverrideSet,
}

/// The override of `range` on a node, if any.
#[must_use]
pub fn override_for<'a>(overrides: &'a [WidthOverride], range: &Id) -> Option<&'a WidthOverride> {
    overrides.iter().find(|o| o.range_ids.contains(range))
}

/// Ranges ending up with the same values share one entry; an emptied set removes the range.
fn edit_ranges(
    overrides: &mut Vec<WidthOverride>,
    range_ids: &[Id],
    change: impl Fn(&WidthOverrideSet) -> WidthOverrideSet,
) {
    for range in range_ids {
        let index = overrides.iter().position(|o| o.range_ids.contains(range));
        let current = index.map_or_else(WidthOverrideSet::default, |i| overrides[i].set.clone());
        let next = change(&current);
        if next == current {
            continue;
        }
        let twin = if next.is_empty() {
            None
        } else {
            overrides
                .iter()
                .enumerate()
                .position(|(i, o)| Some(i) != index && o.set == next)
        };
        if let Some(i) = index {
            if overrides[i].range_ids.len() == 1 && !next.is_empty() && twin.is_none() {
                overrides[i].set = next;
                continue;
            }
            overrides[i].range_ids.retain(|id| id != range);
        }
        if !next.is_empty() {
            match twin {
                Some(i) => overrides[i].range_ids.push(range.clone()),
                None => overrides.push(WidthOverride {
                    range_ids: vec![range.clone()],
                    set: next,
                }),
            }
        }
        overrides.retain(|o| !o.range_ids.is_empty());
    }
}

/// Merge `patch` into the override of every range in `range_ids`.
pub fn set_override_values(
    overrides: &mut Vec<WidthOverride>,
    range_ids: &[Id],
    patch: &WidthOverrideSet,
) {
    edit_ranges(overrides, range_ids, |set| set.merged(patch));
}

/// Remove `properties` (all when `None`) from the override of every range in `range_ids`.
pub fn clear_override_values(
    overrides: &mut Vec<WidthOverride>,
    range_ids: &[Id],
    properties: Option<&[String]>,
) {
    edit_ranges(overrides, range_ids, |set| {
        properties.map_or_else(WidthOverrideSet::default, |p| set.without(p))
    });
}

fn invalid(message: String) -> ValidationError {
    ValidationError::InvalidFormat(message)
}

/// Limits, unique ids and overlap of the document's ranges.
///
/// # Errors
/// [`ValidationError::InvalidFormat`]; an overlap is reported as `BREAKPOINT_RANGE_OVERLAP`
/// with both ids.
pub fn validate_breakpoints(ranges: &[BreakpointRange]) -> Result<(), ValidationError> {
    if ranges.len() > MAX_BREAKPOINTS {
        return Err(invalid(format!(
            "manifest.breakpoints holds at most {MAX_BREAKPOINTS} ranges"
        )));
    }
    for (index, range) in ranges.iter().enumerate() {
        Id::parse(range.id.as_str())?;
        if range.name.trim().is_empty() || range.name.chars().count() > 80 {
            return Err(invalid(format!(
                "breakpoint {}: name must be 1 to 80 characters",
                range.id
            )));
        }
        let min_ok = range.min_width >= 0.0 && range.min_width <= MAX_COORDINATE;
        let max_ok = range
            .max_width
            .is_none_or(|max| max > range.min_width && max <= MAX_COORDINATE);
        if !min_ok || !max_ok {
            return Err(invalid(format!(
                "breakpoint {}: needs 0 <= min_width < max_width",
                range.id
            )));
        }
        for other in &ranges[index + 1..] {
            if other.id == range.id {
                return Err(ValidationError::DuplicateId(range.id.clone()));
            }
            let end = |r: &BreakpointRange| r.max_width.unwrap_or(f32::INFINITY);
            if range.min_width < end(other) && other.min_width < end(range) {
                return Err(invalid(format!(
                    "BREAKPOINT_RANGE_OVERLAP: ranges {} and {} overlap",
                    range.id, other.id
                )));
            }
        }
    }
    Ok(())
}

/// Container rules of `node.width_overrides`; the values themselves are validated by applying
/// each set to the node.
///
/// # Errors
/// [`ValidationError::InvalidFormat`].
pub fn validate_width_override_shape(node: &Node) -> Result<(), ValidationError> {
    if node.width_overrides.len() > MAX_WIDTH_OVERRIDES {
        return Err(invalid(format!(
            "node {}: at most {MAX_WIDTH_OVERRIDES} width overrides",
            node.id
        )));
    }
    let mut seen: Vec<&Id> = Vec::new();
    for entry in &node.width_overrides {
        if entry.range_ids.is_empty() || entry.set.is_empty() {
            return Err(invalid(format!(
                "node {}: a width override needs range_ids and at least one value",
                node.id
            )));
        }
        for id in &entry.range_ids {
            if seen.contains(&id) {
                return Err(invalid(format!(
                    "node {}: WIDTH_OVERRIDE_DUPLICATE_RANGE {id}",
                    node.id
                )));
            }
            seen.push(id);
        }
        if let Some(size) = entry.set.size {
            let values = [size.width, size.height];
            if values.iter().all(Option::is_none)
                || values
                    .iter()
                    .flatten()
                    .any(|v| !(0.0..=MAX_COORDINATE).contains(v))
            {
                return Err(invalid(format!(
                    "node {}: width override size is out of range",
                    node.id
                )));
            }
        }
    }
    Ok(())
}

/// Every `range_id` of `node` names a range of the document.
///
/// # Errors
/// [`ValidationError::InvalidFormat`] (`WIDTH_OVERRIDE_UNKNOWN_RANGE`).
pub fn validate_range_refs(node: &Node, ranges: &[BreakpointRange]) -> Result<(), ValidationError> {
    for id in node.width_overrides.iter().flat_map(|o| o.range_ids.iter()) {
        if !ranges.iter().any(|r| &r.id == id) {
            return Err(invalid(format!(
                "node {}: WIDTH_OVERRIDE_UNKNOWN_RANGE {id}",
                node.id
            )));
        }
    }
    Ok(())
}
