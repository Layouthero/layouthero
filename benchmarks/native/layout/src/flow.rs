//! C2-01 wrap and grid subset.
//!
//! Wrap is a horizontal line breaker. Grid is a uniform row-major column grid.
//! Both reuse fixed/fill/hug and min/max. A spacing token still replaces only
//! the main `gap`. `row_gap` stays authored. A child may span columns
//! (`layout.grid-span.1`); there is no row span, align-content, auto-fit, or column wrap.

use lh_core::{Alignment, Layout, MAX_GRID_COLUMNS, SizeMode};

use super::tracked_grid::is_tracked;
use super::{Constraint, GridLines, Id, LayoutEngine, LayoutNode};
use lh_core::grid_place::{CellAlignment, PlaceAsk, cell_alignment, place_items};

#[derive(Clone, Copy)]
pub(super) struct FlowSlot {
    pub index: usize,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

pub(super) struct FlowPlan {
    pub slots: Vec<FlowSlot>,
    pub content_h: f32,
    /// Where a grid put its tracks, between its paddings; empty for another layout.
    pub lines: GridLines,
}

impl LayoutEngine {
    pub(super) fn wrap_measure_content(
        &mut self,
        node: &LayoutNode,
        gap: f32,
        available_outer: Option<f32>,
    ) -> (f32, f32) {
        let mut line_w = 0.0;
        let mut line_h = 0.0;
        for (i, child_id) in node.children.iter().enumerate() {
            if i > 0 {
                line_w += gap;
            }
            let child = self.nodes.get(child_id).cloned().unwrap();
            let (min_w, max_w, _, _) = axis_bounds(&child);
            let width = match child.size_mode.0 {
                SizeMode::Fixed => super::clamp_f32(child.geometry.width, min_w, max_w),
                SizeMode::Hug => super::clamp_f32(self.measure_node(child_id).width, min_w, max_w),
                SizeMode::Fill => min_w,
            };
            let height = self.child_block_height(&child, width);
            line_w += width;
            line_h = f32::max(line_h, height);
        }
        let inner = definite_inner_width(node, available_outer).or_else(|| {
            hug_inner_bounds(node)
                .map(|(_, largest)| largest)
                .filter(|largest| line_w > *largest)
        });
        let height = if let Some(inner) = inner {
            self.wrap_flow(node, inner).content_h
        } else {
            line_h
        };
        (line_w, height)
    }

    pub(super) fn grid_measure_content(
        &mut self,
        node: &LayoutNode,
        available_outer: Option<f32>,
    ) -> (f32, f32) {
        if self.is_tracked_grid(node) {
            return self.tracked_measure(node, available_outer);
        }
        let cols = grid_columns(&node.layout);
        let (gap, row_gap) = flow_gaps(&node.layout);
        let inner = definite_inner_width(node, available_outer);
        let mut track = self.grid_track(node, cols, gap, inner);
        if let Some((least, largest)) = hug_inner_bounds(node).filter(|_| inner.is_none()) {
            // The minimum and the maximum of the grid change its columns, and so the lines of its texts.
            let content = track * cols as f32 + gap * cols.saturating_sub(1) as f32;
            if content < least || content > largest {
                let bounded = super::clamp_f32(content, least, largest);
                track = self.grid_track(node, cols, gap, Some(bounded));
            }
        }
        let cells = self.grid_cells(node, cols);
        let rows = cells.last().map_or(0, |cell| cell.row + 1);
        let mut row_h = vec![0.0_f32; rows];
        for (i, child_id) in node.children.iter().enumerate() {
            let child = self.nodes.get(child_id).cloned().unwrap();
            let width = self.grid_child_width(&child, &node.layout, cells[i].width(track, gap));
            let height = self.child_block_height(&child, width);
            row_h[cells[i].row] = f32::max(row_h[cells[i].row], height);
        }
        let cols_f = cols as f32;
        let content_w = if cols == 0 {
            0.0
        } else {
            track * cols_f + gap * (cols.saturating_sub(1) as f32)
        };
        let content_h = row_h.iter().sum::<f32>() + row_gap * rows.saturating_sub(1) as f32;
        (content_w, content_h)
    }

    pub(super) fn wrap_flow(&mut self, node: &LayoutNode, inner_w: f32) -> FlowPlan {
        let (gap, row_gap, align) = match &node.layout {
            Layout::Wrap {
                gap,
                row_gap,
                align,
                ..
            } => (*gap, *row_gap, *align),
            _ => (0.0, 0.0, Alignment::Start),
        };
        let main_align = node.layout.main_align();
        let mut lines: Vec<Vec<(usize, f32)>> = Vec::new();
        let mut current: Vec<(usize, f32)> = Vec::new();
        let mut used = 0.0_f32;
        for (index, child_id) in node.children.iter().enumerate() {
            let child = self.nodes.get(child_id).cloned().unwrap();
            let (min_w, max_w, _, _) = axis_bounds(&child);
            let basis = match child.size_mode.0 {
                SizeMode::Fixed => super::clamp_f32(child.geometry.width, min_w, max_w),
                SizeMode::Hug => super::clamp_f32(self.measure_node(child_id).width, min_w, max_w),
                SizeMode::Fill => min_w,
            };
            let gap_before = if current.is_empty() { 0.0 } else { gap };
            if !current.is_empty() && used + gap_before + basis > inner_w + 0.001 {
                lines.push(std::mem::take(&mut current));
                used = 0.0;
            }
            let gap_before = if current.is_empty() { 0.0 } else { gap };
            used += gap_before + basis;
            current.push((index, basis));
        }
        if !current.is_empty() {
            lines.push(current);
        }

        let mut slots = Vec::new();
        let mut y = 0.0_f32;
        for (line_index, line) in lines.iter().enumerate() {
            if line_index > 0 {
                y += row_gap;
            }
            let mut widths = vec![0.0_f32; line.len()];
            let mut is_fill = vec![false; line.len()];
            let mut bounds = vec![(0.0_f32, 0.0_f32); line.len()];
            let mut non_fill = 0.0_f32;
            for (slot, &(index, basis)) in line.iter().enumerate() {
                let child = self.nodes.get(&node.children[index]).cloned().unwrap();
                let (min_w, max_w, _, _) = axis_bounds(&child);
                if child.size_mode.0 == SizeMode::Fill {
                    is_fill[slot] = true;
                    bounds[slot] = (min_w, max_w);
                } else {
                    widths[slot] = basis;
                    non_fill += basis;
                }
            }
            let gap_total = gap * line.len().saturating_sub(1) as f32;
            super::distribute_fill(
                (inner_w - non_fill - gap_total).max(0.0),
                &is_fill,
                &bounds,
                &mut widths,
            );
            let mut heights = vec![0.0_f32; line.len()];
            let mut line_h = 0.0_f32;
            for (slot, &(index, _)) in line.iter().enumerate() {
                let child = self.nodes.get(&node.children[index]).cloned().unwrap();
                if child.size_mode.1 == SizeMode::Fill {
                    line_h = f32::max(line_h, self.content_height(&child, widths[slot]));
                } else {
                    heights[slot] = self.child_block_height(&child, widths[slot]);
                    line_h = f32::max(line_h, heights[slot]);
                }
            }
            for (slot, &(index, _)) in line.iter().enumerate() {
                let child = self.nodes.get(&node.children[index]).cloned().unwrap();
                if child.size_mode.1 != SizeMode::Fill {
                    continue;
                }
                let (_, _, min_h, max_h) = axis_bounds(&child);
                heights[slot] = super::clamp_f32(line_h, min_h, max_h);
                line_h = f32::max(line_h, heights[slot]);
            }
            let used_w = widths.iter().sum::<f32>() + gap_total;
            let leftover = (inner_w - used_w).max(0.0);
            let (x0, extra) = line_main_offset(main_align, leftover, line.len());
            let mut x = x0;
            for (slot, &(index, _)) in line.iter().enumerate() {
                if slot > 0 {
                    x += gap + extra;
                }
                let y_off = cross_offset(align, line_h, heights[slot]);
                slots.push(FlowSlot {
                    index,
                    x,
                    y: y + y_off,
                    width: widths[slot],
                    height: heights[slot],
                });
                x += widths[slot];
            }
            y += line_h;
        }
        FlowPlan {
            slots,
            content_h: y,
            lines: GridLines::default(),
        }
    }

    /// `height` is the room between the paddings of a grid whose height does not follow its rows;
    /// only a grid with sizes of its own reads it.
    pub(super) fn grid_flow(
        &mut self,
        node: &LayoutNode,
        inner_w: f32,
        height: Option<f32>,
    ) -> FlowPlan {
        if self.is_tracked_grid(node) {
            return self.tracked_flow(node, inner_w, height);
        }
        let cols = grid_columns(&node.layout);
        let (gap, row_gap) = flow_gaps(&node.layout);
        let track = self.grid_track(node, cols, gap, Some(inner_w));
        let n = node.children.len();
        let cells = self.grid_cells(node, cols);
        let rows = cells.last().map_or(0, |cell| cell.row + 1);
        let mut widths = vec![0.0_f32; n];
        let mut base_h = vec![0.0_f32; n];
        let mut row_h = vec![0.0_f32; rows];
        for (index, child_id) in node.children.iter().enumerate() {
            let child = self.nodes.get(child_id).cloned().unwrap();
            let row = cells[index].row;
            widths[index] =
                self.grid_child_width(&child, &node.layout, cells[index].width(track, gap));
            if child.size_mode.1 != SizeMode::Fill {
                base_h[index] = self.child_block_height(&child, widths[index]);
                row_h[row] = f32::max(row_h[row], base_h[index]);
            }
        }
        for index in 0..n {
            let child = self.nodes.get(&node.children[index]).cloned().unwrap();
            if child.size_mode.1 == SizeMode::Fill {
                let row = cells[index].row;
                row_h[row] = f32::max(row_h[row], self.content_height(&child, widths[index]));
            }
        }
        for index in 0..n {
            let child = self.nodes.get(&node.children[index]).cloned().unwrap();
            if child.size_mode.1 == SizeMode::Fill {
                let (_, _, min_h, max_h) = axis_bounds(&child);
                let row = cells[index].row;
                base_h[index] = super::clamp_f32(row_h[row], min_h, max_h);
                row_h[row] = f32::max(row_h[row], base_h[index]);
            }
        }
        let align = match &node.layout {
            Layout::Grid { align, .. } => *align,
            _ => Alignment::Start,
        };
        let mut slots = Vec::with_capacity(n);
        let mut y = 0.0_f32;
        let mut row = 0;
        for (index, cell) in cells.iter().enumerate() {
            while row < cell.row {
                y += row_h[row] + row_gap;
                row += 1;
            }
            let x_in_cell = if matches!(align, Alignment::Justify) {
                0.0
            } else {
                cross_offset(align, cell.width(track, gap), widths[index])
            };
            let y_off = if matches!(align, Alignment::Justify) {
                0.0
            } else {
                cross_offset(align, row_h[row], base_h[index])
            };
            slots.push(FlowSlot {
                index,
                x: cell.col as f32 * (track + gap) + x_in_cell,
                y: y + y_off,
                width: widths[index],
                height: base_h[index],
            });
        }
        if rows > 0 {
            y += row_h[rows - 1];
        }
        let mut top = 0.0;
        let lines = GridLines {
            columns: (0..cols)
                .map(|column| (column as f32 * (track + gap), track))
                .collect(),
            rows: row_h
                .iter()
                .map(|&height| {
                    let line = (top, height);
                    top += height + row_gap;
                    line
                })
                .collect(),
        };
        FlowPlan {
            slots,
            content_h: y,
            lines,
        }
    }

    pub(super) fn place_flow(
        &mut self,
        node: &LayoutNode,
        origin_x: f32,
        origin_y: f32,
        pt: f32,
        pl: f32,
        slots: &[FlowSlot],
        must_visit: Option<&std::collections::HashSet<Id>>,
        affected: &mut std::collections::HashSet<Id>,
    ) {
        for slot in slots {
            let child_id = node.children[slot.index].clone();
            let child_size_mode = self.nodes[&child_id].size_mode;
            // A cell that stretches its layer sizes it: the slot holds that size.
            let (cell_w, cell_h) = match &node.layout {
                Layout::Grid { align, .. } => {
                    let (across, down) = cell_alignment(self.nodes[&child_id].grid_cell, *align);
                    (
                        across == CellAlignment::Stretch,
                        down == CellAlignment::Stretch,
                    )
                }
                _ => (false, false),
            };
            self.resolve(
                &child_id,
                (origin_x + pl + slot.x, origin_y + pt + slot.y),
                Constraint {
                    width: super::child_axis_constraint(child_size_mode.0, slot.width, cell_w),
                    height: super::child_axis_constraint(child_size_mode.1, slot.height, cell_h),
                },
                must_visit,
                affected,
            );
        }
    }

    fn child_block_height(&mut self, child: &LayoutNode, allocated_w: f32) -> f32 {
        let (_, _, min_h, max_h) = axis_bounds(child);
        match child.size_mode.1 {
            SizeMode::Fixed => super::clamp_f32(child.geometry.height, min_h, max_h),
            // A layer that fills a line or a cell makes it at least as high as its own content.
            SizeMode::Fill => self.content_height(child, allocated_w),
            SizeMode::Hug => match &child.layout {
                Layout::Wrap { .. } => {
                    let (pt, pr, pb, pl) = super::padding_of(&child.layout);
                    let inner = (allocated_w - pl - pr).max(0.0);
                    let stack = self.wrap_flow(&self.flow_view(child), inner).content_h;
                    super::clamp_f32(stack + pt + pb, min_h, max_h)
                }
                Layout::Grid { .. } => {
                    let (pt, pr, pb, pl) = super::padding_of(&child.layout);
                    let inner = (allocated_w - pl - pr).max(0.0);
                    let stack = self
                        .grid_flow(&self.flow_view(child), inner, None)
                        .content_h;
                    super::clamp_f32(stack + pt + pb, min_h, max_h)
                }
                _ => super::clamp_f32(
                    self.measure_with(&child.id, Some(allocated_w)).height,
                    min_h,
                    max_h,
                ),
            },
        }
    }

    /// The height of the content of a layer and its padding at `width`, as if its height followed
    /// the content.
    pub(super) fn content_height(&mut self, child: &LayoutNode, width: f32) -> f32 {
        let mut hug = child.clone();
        hug.size_mode.1 = SizeMode::Hug;
        hug.size_mode.0 = SizeMode::Fill;
        let (_, _, min, max) = axis_bounds(child);
        let (top, right, bottom, left) = super::padding_of(&hug.layout);
        let inner = (width - left - right).max(0.0);
        let view = self.flow_view(&hug);
        let height = match &view.layout {
            Layout::Wrap { .. } => self.wrap_flow(&view, inner).content_h + top + bottom,
            Layout::Grid { .. } => self.grid_flow(&view, inner, None).content_h + top + bottom,
            _ => {
                self.measure_value(&view, Some(width.max(super::tracked_grid::NO_ROOM)))
                    .height
            }
        };
        super::clamp_f32(height, min, max)
    }

    fn grid_track(
        &mut self,
        node: &LayoutNode,
        cols: usize,
        gap: f32,
        inner_w: Option<f32>,
    ) -> f32 {
        if let Some(inner) = inner_w {
            if cols == 0 {
                return 0.0;
            }
            return ((inner - gap * cols.saturating_sub(1) as f32) / cols as f32).max(0.0);
        }
        let mut max_pref = 0.0_f32;
        for child_id in &node.children {
            let child = self.nodes.get(child_id).cloned().unwrap();
            let (min_w, max_w, _, _) = axis_bounds(&child);
            let width = match child.size_mode.0 {
                SizeMode::Fixed => super::clamp_f32(child.geometry.width, min_w, max_w),
                SizeMode::Hug => super::clamp_f32(self.measure_node(child_id).width, min_w, max_w),
                SizeMode::Fill => min_w,
            };
            // A spanning child also covers the gaps between its columns.
            let span = child_span(&child, cols);
            let per_track = (width - gap * (span - 1) as f32) / span as f32;
            max_pref = f32::max(max_pref, per_track);
        }
        max_pref
    }

    /// The cells of the layers of a grid, in their order: see `lh_core::grid_place`.
    pub(super) fn grid_cells(&self, node: &LayoutNode, cols: usize) -> Vec<GridCell> {
        let asks: Vec<PlaceAsk> = node
            .children
            .iter()
            .map(|child_id| {
                let child = self.nodes.get(child_id);
                PlaceAsk::new(
                    child.and_then(|child| child.grid_span),
                    child.and_then(|child| child.grid_cell),
                )
            })
            .collect();
        place_items(&asks, cols)
            .into_iter()
            .map(|area| GridCell {
                row: area.row,
                col: area.column,
                span: area.columns,
                rows: area.rows,
            })
            .collect()
    }

    /// Whether the grid is solved track by track: it says the size of a column or a row, or a layer
    /// of it has a cell, a row span or an alignment of its own.
    pub(super) fn is_tracked_grid(&self, node: &LayoutNode) -> bool {
        is_tracked(&node.layout)
            || (matches!(node.layout, Layout::Grid { .. })
                && node.children.iter().any(|id| {
                    self.nodes
                        .get(id)
                        .is_some_and(|child| child.grid_cell.is_some())
                }))
    }

    fn grid_child_width(&mut self, child: &LayoutNode, layout: &Layout, track: f32) -> f32 {
        let (min_w, max_w, _, _) = axis_bounds(child);
        if matches!(
            layout,
            Layout::Grid {
                align: Alignment::Justify,
                ..
            }
        ) {
            return super::clamp_f32(track, min_w, max_w);
        }
        match child.size_mode.0 {
            SizeMode::Fixed => super::clamp_f32(child.geometry.width, min_w, max_w),
            SizeMode::Hug => super::clamp_f32(self.measure_node(&child.id).width, min_w, max_w),
            SizeMode::Fill => super::clamp_f32(track, min_w, max_w),
        }
    }
}

#[derive(Clone, Copy)]
pub(super) struct GridCell {
    pub row: usize,
    pub col: usize,
    pub span: usize,
    pub rows: usize,
}

impl GridCell {
    /// Width of the cell: the spanned tracks and the gaps between them.
    fn width(self, track: f32, gap: f32) -> f32 {
        self.span as f32 * track + (self.span - 1) as f32 * gap
    }
}

/// Columns a child takes in a grid of `cols` columns (clamped).
fn child_span(child: &LayoutNode, cols: usize) -> usize {
    child
        .grid_span
        .and_then(|span| usize::try_from(span).ok())
        .unwrap_or(1)
        .clamp(1, cols.max(1))
}

pub(super) fn axis_bounds(child: &LayoutNode) -> (f32, f32, f32, f32) {
    let max_w = child.max.0.max(child.min.0);
    let max_h = child.max.1.max(child.min.1);
    (child.min.0, max_w, child.min.1, max_h)
}

pub(super) fn definite_inner_width(node: &LayoutNode, available_outer: Option<f32>) -> Option<f32> {
    let (_pt, pr, _pb, pl) = super::padding_of(&node.layout);
    let max_w = node.max.0.max(node.min.0);
    match node.size_mode.0 {
        SizeMode::Fixed => {
            Some((super::clamp_f32(node.geometry.width, node.min.0, max_w) - pl - pr).max(0.0))
        }
        SizeMode::Fill => available_outer
            .map(|outer| (super::clamp_f32(outer, node.min.0, max_w) - pl - pr).max(0.0)),
        SizeMode::Hug => None,
    }
}

/// The least and the largest room between the paddings of a node whose width follows its content.
fn hug_inner_bounds(node: &LayoutNode) -> Option<(f32, f32)> {
    let (_pt, pr, _pb, pl) = super::padding_of(&node.layout);
    let (min_w, max_w, _, _) = axis_bounds(node);
    (node.size_mode.0 == SizeMode::Hug)
        .then(|| ((min_w - pl - pr).max(0.0), (max_w - pl - pr).max(0.0)))
}

fn grid_columns(layout: &Layout) -> usize {
    match layout {
        Layout::Grid { columns, .. } => {
            usize::try_from((*columns).clamp(1, MAX_GRID_COLUMNS)).unwrap_or(1)
        }
        _ => 1,
    }
}

pub(super) fn flow_gaps(layout: &Layout) -> (f32, f32) {
    match layout {
        Layout::Wrap { gap, row_gap, .. } | Layout::Grid { gap, row_gap, .. } => (*gap, *row_gap),
        Layout::Row { gap, .. } | Layout::Column { gap, .. } => (*gap, 0.0),
        Layout::None => (0.0, 0.0),
    }
}

fn line_main_offset(align: Alignment, leftover: f32, count: usize) -> (f32, f32) {
    match align {
        Alignment::Center => (leftover / 2.0, 0.0),
        Alignment::End => (leftover, 0.0),
        Alignment::Justify if count > 1 => (0.0, leftover / (count - 1) as f32),
        _ => (0.0, 0.0),
    }
}

pub(super) fn cross_offset(align: Alignment, container: f32, child: f32) -> f32 {
    match align {
        Alignment::Center => (container - child).max(0.0) / 2.0,
        Alignment::End => (container - child).max(0.0),
        _ => 0.0,
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use lh_core::{Id, Node};

    use crate::{LayoutEngine, run_layout};

    /// A tree written as `[id, parent, kind, node fields]`, the first one being the root.
    fn tree(rows: &[(&str, &str, serde_json::Value)]) -> Vec<(Node, Option<Id>)> {
        rows.iter()
            .map(|(id, parent, over)| {
                let children: Vec<&str> = rows
                    .iter()
                    .filter(|(_, of, _)| of == id)
                    .map(|(child, _, _)| *child)
                    .collect();
                let mut node = serde_json::json!({
                    "id": id, "kind": if children.is_empty() { "rect" } else { "frame" }, "name": id, "parent_id": null, "children": children,
                    "visible": true, "locked": false,
                    "geometry": {"x": 0.0, "y": 0.0, "width": 10.0, "height": 10.0, "rotation": 0.0},
                    "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0.0, 0.0], "max": [4000.0, 4000.0],
                    "paint": "none", "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
                });
                for (key, value) in over.as_object().unwrap() {
                    node[key] = value.clone();
                }
                (
                    serde_json::from_value(node).unwrap(),
                    (!parent.is_empty()).then(|| Id::parse(parent).unwrap()),
                )
            })
            .collect()
    }

    fn engine_of(nodes: &[(Node, Option<Id>)]) -> LayoutEngine {
        let mut engine = LayoutEngine::new(1000.0, 1000.0);
        for (node, parent) in nodes {
            engine.add_node(node, parent.clone());
        }
        engine
    }

    /// `(x, y, width, height)` of a layer.
    fn box_of(nodes: &[(Node, Option<Id>)], id: &str) -> (f32, f32, f32, f32) {
        let result = run_layout(&mut engine_of(nodes), &[nodes[0].0.id.clone()], None);
        let found = result.nodes[&Id::parse(id).unwrap()].box_;
        (found.x, found.y, found.width, found.height)
    }

    fn sized(width: f32, height: f32) -> serde_json::Value {
        serde_json::json!({"x": 0.0, "y": 0.0, "width": width, "height": height, "rotation": 0.0})
    }

    fn flow(kind: &str, extra: serde_json::Value) -> serde_json::Value {
        let mut layout = serde_json::json!({"gap": 0.0, "padding": {"top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0}, "align": "start"});
        for (key, value) in extra.as_object().unwrap() {
            layout[key] = value.clone();
        }
        serde_json::json!({ kind: layout })
    }

    #[test]
    fn a_wrapping_frame_that_hugs_up_to_a_maximum_is_as_high_as_its_lines_for_its_parent() {
        let nodes = tree(&[
            (
                "card",
                "",
                serde_json::json!({"layout": flow("column", serde_json::json!({})), "size_mode": ["hug", "hug"]}),
            ),
            (
                "tags",
                "card",
                serde_json::json!({"layout": flow("wrap", serde_json::json!({"row_gap": 6.0})), "size_mode": ["hug", "hug"], "max": [100.0, 4000.0]}),
            ),
            (
                "a",
                "tags",
                serde_json::json!({"geometry": sized(60.0, 20.0)}),
            ),
            (
                "b",
                "tags",
                serde_json::json!({"geometry": sized(60.0, 20.0)}),
            ),
        ]);
        assert_eq!(box_of(&nodes, "b"), (0.0, 26.0, 60.0, 20.0));
        assert_eq!(box_of(&nodes, "tags"), (0.0, 0.0, 100.0, 46.0));
        assert_eq!(box_of(&nodes, "card"), (0.0, 0.0, 100.0, 46.0));
    }

    /// The same for a text, in a card, a row and a grid.
    #[test]
    fn a_text_that_hugs_up_to_a_maximum_is_as_high_as_its_lines_for_its_parent() {
        for (kind, extra) in [
            ("column", serde_json::json!({})),
            ("row", serde_json::json!({})),
            ("grid", serde_json::json!({"columns": 1, "row_gap": 0.0})),
        ] {
            let nodes = tree(&[
                (
                    "card",
                    "",
                    serde_json::json!({"layout": flow(kind, extra), "size_mode": ["hug", "hug"]}),
                ),
                (
                    "words",
                    "card",
                    serde_json::json!({"kind": "text", "size_mode": ["hug", "hug"], "max": [100.0, 4000.0],
                        "text": {"characters": "columns of a grid wrap here", "font_size": 14.0, "line_height": 18.0, "font_id": "inter-regular-4.0"}}),
                ),
            ]);
            let (_, _, width, height) = box_of(&nodes, "words");
            assert!(
                width <= 100.0 && height >= 36.0,
                "{kind}: {width} x {height}"
            );
            assert_eq!(box_of(&nodes, "card").3, height, "{kind}");
        }
    }

    /// The columns of a grid that hugs grow to its minimum, and a text in them has fewer lines.
    #[test]
    fn a_grid_that_hugs_is_measured_with_the_columns_of_its_minimum_and_maximum() {
        for (min, max) in [(0.0, 60.0), (300.0, 4000.0), (0.0, 4000.0)] {
            let nodes = tree(&[
                (
                    "card",
                    "",
                    serde_json::json!({"layout": flow("column", serde_json::json!({})), "size_mode": ["hug", "hug"]}),
                ),
                (
                    "grid",
                    "card",
                    serde_json::json!({"layout": flow("grid", serde_json::json!({"columns": 2, "row_gap": 0.0, "align": "justify"})),
                        "size_mode": ["hug", "hug"], "min": [min, 0.0], "max": [max, 4000.0]}),
                ),
                (
                    "words",
                    "grid",
                    serde_json::json!({"kind": "text", "size_mode": ["fixed", "hug"], "geometry": sized(50.0, 10.0),
                        "text": {"characters": "columns of a grid", "font_size": 14.0, "line_height": 18.0, "font_id": "inter-regular-4.0"}}),
                ),
            ]);
            let height = box_of(&nodes, "words").3;
            assert_eq!(box_of(&nodes, "grid").3, height, "{min} {max}");
            assert_eq!(box_of(&nodes, "card").3, height, "{min} {max}");
        }
    }

    /// A row of a grid and a line of a wrapping frame make room for a filled layer's own content.
    #[test]
    fn a_filled_layer_is_never_lower_than_its_content_in_a_grid_or_a_line() {
        for (kind, extra) in [
            ("grid", serde_json::json!({"columns": 2, "row_gap": 0.0})),
            ("wrap", serde_json::json!({"row_gap": 0.0})),
        ] {
            let nodes = tree(&[
                (
                    "all",
                    "",
                    serde_json::json!({"layout": flow(kind, extra), "geometry": sized(200.0, 300.0)}),
                ),
                (
                    "card",
                    "all",
                    serde_json::json!({"layout": flow("column", serde_json::json!({})), "size_mode": ["fixed", "fill"], "geometry": sized(100.0, 5.0)}),
                ),
                (
                    "in",
                    "card",
                    serde_json::json!({"geometry": sized(50.0, 40.0)}),
                ),
                (
                    "low",
                    "all",
                    serde_json::json!({"size_mode": ["fixed", "fill"], "geometry": sized(100.0, 7.0)}),
                ),
                (
                    "next",
                    "all",
                    serde_json::json!({"geometry": sized(100.0, 20.0)}),
                ),
            ]);
            assert_eq!(box_of(&nodes, "card").3, 40.0, "{kind}");
            assert_eq!(box_of(&nodes, "low").3, 40.0, "{kind}");
            assert_eq!(box_of(&nodes, "next").1, 40.0, "{kind}");

            // Changing the content alone gives what a fresh layout gives.
            let mut engine = engine_of(&nodes);
            let root = [nodes[0].0.id.clone()];
            run_layout(&mut engine, &root, None);
            let mut changed = nodes.clone();
            changed[2].0.geometry.height = 90.0;
            engine.update_node(&changed[2].0, changed[2].1.clone());
            let dirty = HashSet::from([changed[2].0.id.clone()]);
            let quick = run_layout(&mut engine, &root, Some(&dirty));
            let fresh = run_layout(&mut engine_of(&changed), &root, None);
            assert_eq!(quick.nodes, fresh.nodes, "{kind}");
            assert_eq!(
                quick.nodes[&Id::parse("next").unwrap()].box_.y,
                90.0,
                "{kind}"
            );
        }
    }
}
