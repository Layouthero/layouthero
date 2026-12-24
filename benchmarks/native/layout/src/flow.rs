//! C2-01 wrap and grid subset.
//!
//! Wrap is a horizontal line breaker. Grid is a uniform row-major column grid.
//! Both reuse fixed/fill/hug and min/max. A spacing token still replaces only
//! the main `gap`. `row_gap` stays authored. A child may span columns
//! (`layout.grid-span.1`); there is no row span, align-content, auto-fit, or column wrap.

use lh_core::{Alignment, Layout, MAX_GRID_COLUMNS, SizeMode};

use super::{Constraint, Id, LayoutEngine, LayoutNode};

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
        let height = if let Some(inner) = definite_inner_width(node, available_outer) {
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
        let cols = grid_columns(&node.layout);
        let (gap, row_gap) = flow_gaps(&node.layout);
        let inner = definite_inner_width(node, available_outer);
        let track = self.grid_track(node, cols, gap, inner);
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
                    line_h = f32::max(line_h, child.min.1);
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
        }
    }

    pub(super) fn grid_flow(&mut self, node: &LayoutNode, inner_w: f32) -> FlowPlan {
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
                row_h[row] = f32::max(row_h[row], child.min.1);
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
        FlowPlan {
            slots,
            content_h: y,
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
        let stretch_w = matches!(
            node.layout,
            Layout::Grid {
                align: Alignment::Justify,
                ..
            }
        );
        for slot in slots {
            let child_id = node.children[slot.index].clone();
            let child_size_mode = self.nodes[&child_id].size_mode;
            self.resolve(
                &child_id,
                (origin_x + pl + slot.x, origin_y + pt + slot.y),
                Constraint {
                    width: super::child_axis_constraint(child_size_mode.0, slot.width, stretch_w),
                    height: super::child_axis_constraint(child_size_mode.1, slot.height, false),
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
            SizeMode::Fill => min_h,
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
                    let stack = self.grid_flow(&self.flow_view(child), inner).content_h;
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

    /// Row-major auto placement in tree order (no dense packing): a child that does not fit in
    /// the rest of the row starts the next one.
    fn grid_cells(&self, node: &LayoutNode, cols: usize) -> Vec<GridCell> {
        let (mut row, mut col) = (0, 0);
        node.children
            .iter()
            .map(|child_id| {
                let span = self
                    .nodes
                    .get(child_id)
                    .map_or(1, |child| child_span(child, cols));
                if col + span > cols {
                    row += 1;
                    col = 0;
                }
                let cell = GridCell { row, col, span };
                col += span;
                cell
            })
            .collect()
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
struct GridCell {
    row: usize,
    col: usize,
    span: usize,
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

fn axis_bounds(child: &LayoutNode) -> (f32, f32, f32, f32) {
    let max_w = child.max.0.max(child.min.0);
    let max_h = child.max.1.max(child.min.1);
    (child.min.0, max_w, child.min.1, max_h)
}

fn definite_inner_width(node: &LayoutNode, available_outer: Option<f32>) -> Option<f32> {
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

fn grid_columns(layout: &Layout) -> usize {
    match layout {
        Layout::Grid { columns, .. } => {
            usize::try_from((*columns).clamp(1, MAX_GRID_COLUMNS)).unwrap_or(1)
        }
        _ => 1,
    }
}

fn flow_gaps(layout: &Layout) -> (f32, f32) {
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

fn cross_offset(align: Alignment, container: f32, child: f32) -> f32 {
    match align {
        Alignment::Center => (container - child).max(0.0) / 2.0,
        Alignment::End => (container - child).max(0.0),
        _ => 0.0,
    }
}
