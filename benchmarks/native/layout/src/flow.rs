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
    /// How many of the slots stand in the first line of a wrap.
    pub first_line: usize,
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
        let mut measured: Vec<(Id, f32, f32)> = Vec::new();
        for (i, child_id) in node.children.iter().enumerate() {
            if i > 0 {
                line_w += gap;
            }
            let child = self.nodes.get(child_id).cloned().unwrap();
            let (min_w, max_w, _, _) = axis_bounds(&child);
            let width = self
                .size_rel_pixels(child_id, true)
                .unwrap_or(match child.size_mode.0 {
                    SizeMode::Fixed => super::clamp_f32(child.geometry.width, min_w, max_w),
                    SizeMode::Hug => {
                        super::clamp_f32(self.measure_node(child_id).width, min_w, max_w)
                    }
                    SizeMode::Fill => min_w,
                });
            let height = self.child_block_height(&child, width);
            measured.push((child_id.clone(), width, height));
            let (mt, mr, mb, ml) = super::margin_of(&child);
            line_w += width + ml + mr;
            line_h = f32::max(line_h, height + mt + mb);
        }
        let inner = self.definite_inner(node, available_outer).or_else(|| {
            hug_inner_bounds(node)
                .map(|(_, largest)| largest)
                .filter(|largest| line_w > *largest)
        });
        let height = if let Some(inner) = inner {
            self.wrap_flow(node, inner, None).content_h
        } else {
            // One line at a hug width: grow it for the baseline group, as wrap_flow does.
            let (_common, _offsets, grown) =
                self.baseline_offsets(&measured, node.layout.baseline());
            f32::max(line_h, grown)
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
        let inner = self.definite_inner(node, available_outer);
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
            let width = self.grid_child_width(node, &child, cells[i].width(track, gap));
            let height = if self.cell_percent(node, &child, false).is_some() {
                self.content_height(&child, width)
            } else {
                self.child_block_height(&child, width)
            };
            let (mt, _mr, mb, _ml) = super::margin_of(&child);
            row_h[cells[i].row] = f32::max(row_h[cells[i].row], height + mt + mb);
        }
        let areas: Vec<(usize, usize)> = cells.iter().map(|cell| (cell.row, 1)).collect();
        let widths: Vec<f32> = (0..cells.len())
            .map(|i| {
                let child = self.nodes.get(&node.children[i]).cloned().unwrap();
                self.grid_child_width(node, &child, cells[i].width(track, gap))
            })
            .collect();
        for (i, unknown) in self
            .percents_of_nothing(node, &areas, &widths, |_| false)
            .into_iter()
            .enumerate()
        {
            if unknown {
                let child = self.nodes.get(&node.children[i]).cloned().unwrap();
                let (mt, _mr, mb, _ml) = super::margin_of(&child);
                let own = self.own_height(&child, widths[i]) + mt + mb;
                row_h[cells[i].row] = f32::max(row_h[cells[i].row], own);
            }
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

    /// `inner_h` is the height to distribute the lines in (`align_content`); `None` while the frame is
    /// measured, so the lines stand at the top and `content_h` is the natural height.
    pub(super) fn wrap_flow(
        &mut self,
        node: &LayoutNode,
        inner_w: f32,
        inner_h: Option<f32>,
    ) -> FlowPlan {
        let before = self.measure_begins(&node.id, Some(inner_w), inner_h, false);
        let plan = self.wrap_lines(node, inner_w, inner_h);
        self.measured(&node.id, before);
        plan
    }

    fn wrap_lines(&mut self, node: &LayoutNode, inner_w: f32, inner_h: Option<f32>) -> FlowPlan {
        let (gap, row_gap, align, align_content, reverse) = match &node.layout {
            Layout::Wrap {
                gap,
                row_gap,
                align,
                align_content,
                reverse,
                ..
            } => (*gap, *row_gap, *align, *align_content, *reverse),
            _ => (0.0, 0.0, Alignment::Start, None, None),
        };
        let main_align = node.layout.main_distribution();
        let mut lines: Vec<Vec<(usize, f32)>> = Vec::new();
        let mut current: Vec<(usize, f32)> = Vec::new();
        let mut used = 0.0_f32;
        for (index, child_id) in node.children.iter().enumerate() {
            let child = self.nodes.get(child_id).cloned().unwrap();
            let (min_w, max_w, _, _) = axis_bounds(&child);
            let basis = self
                .size_rel_pixels(child_id, true)
                .unwrap_or(match child.size_mode.0 {
                    SizeMode::Fixed => super::clamp_f32(child.geometry.width, min_w, max_w),
                    SizeMode::Hug => {
                        super::clamp_f32(self.measure_node(child_id).width, min_w, max_w)
                    }
                    SizeMode::Fill => min_w,
                });
            let (_mt, mr, _mb, ml) = super::margin_of(&child);
            let outer = basis + ml + mr;
            let gap_before = if current.is_empty() { 0.0 } else { gap };
            if !current.is_empty() && used + gap_before + outer > inner_w + 0.001 {
                lines.push(std::mem::take(&mut current));
                used = 0.0;
            }
            let gap_before = if current.is_empty() { 0.0 } else { gap };
            used += gap_before + outer;
            current.push((index, basis));
        }
        if !current.is_empty() {
            lines.push(current);
        }

        struct LinePlan {
            widths: Vec<f32>,
            heights: Vec<f32>,
            line_h: f32,
            x0: f32,
            extra: f32,
            baselines: Vec<Option<f32>>,
        }
        let mut plans: Vec<LinePlan> = Vec::new();
        for line in lines.iter() {
            let mut widths = vec![0.0_f32; line.len()];
            let mut is_fill = vec![false; line.len()];
            let mut bounds = vec![(0.0_f32, 0.0_f32); line.len()];
            let mut non_fill = 0.0_f32;
            for (slot, &(index, basis)) in line.iter().enumerate() {
                let child = self.nodes.get(&node.children[index]).cloned().unwrap();
                let (min_w, max_w, _, _) = axis_bounds(&child);
                let (_mt, mr, _mb, ml) = super::margin_of(&child);
                if child.size_mode.0 == SizeMode::Fill
                    && self.size_rel_pixels(&node.children[index], true).is_none()
                {
                    is_fill[slot] = true;
                    bounds[slot] = (min_w, max_w);
                    non_fill += ml + mr;
                } else {
                    widths[slot] = basis;
                    non_fill += basis + ml + mr;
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
                let (mt, _mr, mb, _ml) = super::margin_of(&child);
                if let Some(rel_h) = self.size_rel_pixels(&node.children[index], false) {
                    heights[slot] = rel_h;
                    line_h = f32::max(line_h, rel_h + mt + mb);
                } else if child.size_mode.1 == SizeMode::Fill {
                    line_h = f32::max(line_h, self.content_height(&child, widths[slot]) + mt + mb);
                } else {
                    heights[slot] = self.child_block_height(&child, widths[slot]);
                    line_h = f32::max(line_h, heights[slot] + mt + mb);
                }
            }
            for (slot, &(index, _)) in line.iter().enumerate() {
                let child = self.nodes.get(&node.children[index]).cloned().unwrap();
                if child.size_mode.1 != SizeMode::Fill
                    || self.size_rel_pixels(&node.children[index], false).is_some()
                {
                    continue;
                }
                let (_, _, min_h, max_h) = axis_bounds(&child);
                let (mt, _mr, mb, _ml) = super::margin_of(&child);
                heights[slot] = super::clamp_f32((line_h - mt - mb).max(0.0), min_h, max_h);
                line_h = f32::max(line_h, heights[slot] + mt + mb);
            }
            // Each line stands on its own common first baseline when the wrap says so or an
            // item asks for it; a hugging line grows to hold the group above and below it.
            let baseline_items: Vec<(Id, f32, f32)> = line
                .iter()
                .enumerate()
                .map(|(slot, &(index, _))| {
                    (node.children[index].clone(), widths[slot], heights[slot])
                })
                .collect();
            let (_common, baselines, grown) =
                self.baseline_offsets(&baseline_items, node.layout.baseline());
            line_h = f32::max(line_h, grown);
            // Margins are part of what a line takes; a line that overflows falls back to the
            // start in `main_offset`, as the browsers do.
            let used_w = widths.iter().sum::<f32>()
                + line
                    .iter()
                    .map(|&(index, _)| {
                        let (_mt, mr, _mb, ml) =
                            super::margin_of(&self.nodes[&node.children[index]]);
                        ml + mr
                    })
                    .sum::<f32>()
                + gap_total;
            let (x0, extra) = super::main_offset(
                main_align,
                line.len(),
                inner_w - used_w,
                reverse == Some(true),
            );
            plans.push(LinePlan {
                widths,
                heights,
                line_h,
                x0,
                extra,
                baselines,
            });
        }
        let content_h = plans.iter().map(|plan| plan.line_h).sum::<f32>()
            + row_gap * plans.len().saturating_sub(1) as f32;
        let (y0, row_extra) = match (inner_h, align_content) {
            (Some(inner_h), Some(content)) => {
                content_offset(content, plans.len(), inner_h - content_h)
            }
            _ => (0.0, 0.0),
        };
        let mut slots = Vec::new();
        let mut y = y0;
        for (line_index, (line, plan)) in lines.iter().zip(plans.iter()).enumerate() {
            if line_index > 0 {
                y += row_gap + row_extra;
            }
            let mut x = plan.x0;
            for (slot, &(index, _)) in line.iter().enumerate() {
                if slot > 0 {
                    x += gap + plan.extra;
                }
                let child = &self.nodes[&node.children[index]];
                let (mt, mr, mb, ml) = super::margin_of(child);
                let y_off = cross_offset(
                    super::cross_align(child, align),
                    (plan.line_h - mt - mb).max(0.0),
                    plan.heights[slot],
                );
                // A baseline item's offset is from the line top, not from its margin.
                let slot_y = match plan.baselines[slot] {
                    Some(offset) => y + offset,
                    None => y + mt + y_off,
                };
                // Reversed: each item is mirrored in the inner width, so a line fills from
                // the far end while the lines themselves still go downwards. Margins stay on
                // their sides, as in `row-reverse`.
                let slot_x = if reverse == Some(true) {
                    inner_w - x - plan.widths[slot] - mr
                } else {
                    x + ml
                };
                slots.push(FlowSlot {
                    index,
                    x: slot_x,
                    y: slot_y,
                    width: plan.widths[slot],
                    height: plan.heights[slot],
                });
                x += plan.widths[slot] + ml + mr;
            }
            y += plan.line_h;
        }
        FlowPlan {
            first_line: lines.first().map_or(0, Vec::len),
            slots,
            content_h,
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
            widths[index] = self.grid_child_width(node, &child, cells[index].width(track, gap));
            let (mt, _mr, mb, _ml) = super::margin_of(&child);
            if self.cell_percent(node, &child, false).is_some() {
                // A percent of the row asks for its content only, as in the browsers.
                base_h[index] = self.content_height(&child, widths[index]);
                row_h[row] = f32::max(row_h[row], base_h[index] + mt + mb);
            } else if let Some(rel_h) = self.size_rel_pixels(child_id, false) {
                base_h[index] = rel_h;
                row_h[row] = f32::max(row_h[row], rel_h + mt + mb);
            } else if child.size_mode.1 != SizeMode::Fill {
                base_h[index] = self.child_block_height(&child, widths[index]);
                row_h[row] = f32::max(row_h[row], base_h[index] + mt + mb);
            }
        }
        for index in 0..n {
            let child = self.nodes.get(&node.children[index]).cloned().unwrap();
            if child.size_mode.1 == SizeMode::Fill && !self.has_relative_height(node, &child) {
                let row = cells[index].row;
                let (mt, _mr, mb, _ml) = super::margin_of(&child);
                row_h[row] = f32::max(
                    row_h[row],
                    self.content_height(&child, widths[index]) + mt + mb,
                );
            }
        }
        // A row that nothing gives a height is of no known height: its percents keep their own.
        let areas: Vec<(usize, usize)> = cells.iter().map(|cell| (cell.row, 1)).collect();
        let unknown = self.percents_of_nothing(node, &areas, &widths, |_| false);
        for index in (0..n).filter(|&index| unknown[index]) {
            let child = self.nodes.get(&node.children[index]).cloned().unwrap();
            let row = cells[index].row;
            let (mt, _mr, mb, _ml) = super::margin_of(&child);
            base_h[index] = self.own_height(&child, widths[index]);
            row_h[row] = f32::max(row_h[row], base_h[index] + mt + mb);
        }
        for index in 0..n {
            let child = self.nodes.get(&node.children[index]).cloned().unwrap();
            if child.size_mode.1 == SizeMode::Fill && !self.has_relative_height(node, &child) {
                let (_, _, min_h, max_h) = axis_bounds(&child);
                let (mt, _mr, mb, _ml) = super::margin_of(&child);
                let row = cells[index].row;
                base_h[index] = super::clamp_f32((row_h[row] - mt - mb).max(0.0), min_h, max_h);
                row_h[row] = f32::max(row_h[row], base_h[index] + mt + mb);
            }
        }
        // The rows stand; a percent of one is taken of it now.
        for index in 0..n {
            let child = self.nodes.get(&node.children[index]).cloned().unwrap();
            if !unknown[index]
                && let Some(percent) = self.cell_percent(node, &child, false)
            {
                let (_, _, min_h, max_h) = axis_bounds(&child);
                base_h[index] =
                    super::clamp_f32(row_h[cells[index].row] * percent / 100.0, min_h, max_h);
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
            let (mt, mr, mb, ml) = super::margin_of(&self.nodes[&node.children[index]]);
            let x_in_cell = if matches!(align, Alignment::Justify) {
                0.0
            } else {
                cross_offset(
                    align,
                    (cell.width(track, gap) - ml - mr).max(0.0),
                    widths[index],
                )
            };
            let y_off = if matches!(align, Alignment::Justify) {
                0.0
            } else {
                cross_offset(align, (row_h[row] - mt - mb).max(0.0), base_h[index])
            };
            slots.push(FlowSlot {
                index,
                x: cell.col as f32 * (track + gap) + ml + x_in_cell,
                y: y + mt + y_off,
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
            first_line: 0,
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
            // Where the grid solver sized the layer from its cell, the slot holds that size: a
            // percent of the cell, or a cell that stretches the layer.
            let (cell_w, cell_h) = match &node.layout {
                Layout::Grid { align, .. } => {
                    let child = &self.nodes[&child_id];
                    let (across, down) = cell_alignment(child.grid_cell, *align);
                    (
                        self.cell_percent(node, child, true).is_some()
                            || across == CellAlignment::Stretch,
                        self.cell_percent(node, child, false).is_some()
                            || down == CellAlignment::Stretch,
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

    /// Which layers of a grid have a height in percent of rows that nothing gives a height: neither the
    /// row itself (`sized`), nor another layer in it, nor what the layer holds. A minimum or a margin of
    /// the layer is no answer: the percent would be of the layer's own number. `areas` is the first row and
    /// the number of rows of each layer. The TypeScript twin is `percentsOfNothing`.
    pub(super) fn percents_of_nothing(
        &mut self,
        grid: &LayoutNode,
        areas: &[(usize, usize)],
        widths: &[f32],
        sized: impl Fn(usize) -> bool,
    ) -> Vec<bool> {
        let mut unknown = vec![false; areas.len()];
        let children: Vec<LayoutNode> = grid
            .children
            .iter()
            .filter_map(|id| self.nodes.get(id).cloned())
            .collect();
        let percent: Vec<bool> = children
            .iter()
            .map(|child| self.cell_percent(grid, child, false).is_some())
            .collect();
        if !percent.contains(&true) {
            return unknown;
        }
        let gives: Vec<bool> = children
            .iter()
            .enumerate()
            .map(|(index, child)| {
                if percent[index] {
                    let mut bare = child.clone();
                    bare.min.1 = 0.0;
                    self.content_height(&bare, widths[index]) > 0.0
                } else {
                    self.child_block_height(child, widths[index]) > 0.0
                }
            })
            .collect();
        for (index, &(row, rows)) in areas.iter().enumerate() {
            let meets =
                |&(other, count): &(usize, usize)| other < row + rows && row < other + count;
            unknown[index] = percent[index]
                && !(row..row + rows).any(&sized)
                && !areas
                    .iter()
                    .zip(&gives)
                    .any(|(area, &gives)| gives && meets(area));
        }
        unknown
    }

    /// The height a layer has when its percent is of a height nobody knows.
    pub(super) fn own_height(&mut self, child: &LayoutNode, width: f32) -> f32 {
        if child.size_mode.1 != SizeMode::Fixed {
            return self.content_height(child, width);
        }
        let (_, _, min_h, max_h) = axis_bounds(child);
        let (top, _, bottom, _) = super::padding_of(child);
        super::clamp_f32(child.geometry.height, min_h, max_h).max(top + bottom)
    }

    /// The percent a layer takes of its cell in `grid` along one axis; `None` for anything else,
    /// and where the grid hugs that axis, which makes the percent a cycle.
    pub(super) fn cell_percent(
        &self,
        grid: &LayoutNode,
        child: &LayoutNode,
        width: bool,
    ) -> Option<f32> {
        let axis = child.size_rel?.axis(width)?;
        if axis.of != lh_core::layout_item::SizeRelOf::Parent {
            return None;
        }
        let modes = self
            .nodes
            .get(&grid.id)
            .map_or(grid.size_mode, |node| node.size_mode);
        let mode = if width { modes.0 } else { modes.1 };
        (mode != SizeMode::Hug).then_some(axis.percent)
    }

    /// Whether the height of a layer of `grid` comes from a percent, of its cell or the main frame.
    pub(super) fn has_relative_height(&mut self, grid: &LayoutNode, child: &LayoutNode) -> bool {
        self.cell_percent(grid, child, false).is_some()
            || self.size_rel_pixels(&child.id, false).is_some()
    }

    pub(super) fn child_block_height(&mut self, child: &LayoutNode, allocated_w: f32) -> f32 {
        if let Some(rel_h) = self.size_rel_pixels(&child.id, false) {
            return rel_h;
        }
        if self.is_percent_of_open(child) {
            return self.content_height(child, allocated_w);
        }
        let (_, _, min_h, max_h) = axis_bounds(child);
        match child.size_mode.1 {
            SizeMode::Fixed => super::clamp_f32(child.geometry.height, min_h, max_h),
            // A layer that fills a line or a cell makes it at least as high as its own content.
            SizeMode::Fill => self.content_height(child, allocated_w),
            SizeMode::Hug => match &child.layout {
                Layout::Wrap { .. } => {
                    let (pt, pr, pb, pl) = super::padding_of(&child);
                    let inner = (allocated_w - pl - pr).max(0.0);
                    let stack = self
                        .wrap_flow(&self.flow_view(child), inner, None)
                        .content_h;
                    super::clamp_f32(stack + pt + pb, min_h, max_h)
                }
                Layout::Grid { .. } => {
                    let (pt, pr, pb, pl) = super::padding_of(&child);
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
        let (top, right, bottom, left) = super::padding_of(&hug);
        let inner = (width - left - right).max(0.0);
        let view = self.flow_view(&hug);
        let before = self.measure_begins(&child.id, Some(inner), None, true);
        let height = match &view.layout {
            Layout::Wrap { .. } => self.wrap_flow(&view, inner, None).content_h + top + bottom,
            Layout::Grid { .. } => self.grid_flow(&view, inner, None).content_h + top + bottom,
            _ => {
                self.measure_value(&view, Some(width.max(super::tracked_grid::NO_ROOM)))
                    .height
            }
        };
        self.measured(&child.id, before);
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
            let own = match child.size_mode.0 {
                SizeMode::Fixed => super::clamp_f32(child.geometry.width, min_w, max_w),
                SizeMode::Hug => super::clamp_f32(self.measure_node(child_id).width, min_w, max_w),
                SizeMode::Fill => min_w,
            };
            let width = match child.size_rel.and_then(|rel| rel.width) {
                // A percent of the frame is known; a percent of the cell asks for nothing,
                // and in a grid that hugs it is a cycle which leaves the stored size.
                Some(axis) if axis.of == lh_core::layout_item::SizeRelOf::MainFrame => {
                    self.size_rel_pixels(child_id, true).unwrap_or(own)
                }
                Some(_) if self.cell_percent(node, &child, true).is_some() => min_w,
                _ => own,
            };
            // A spanning child also covers the gaps between its columns.
            let span = child_span(&child, cols);
            let (_mt, mr, _mb, ml) = super::margin_of(&child);
            let per_track = (width + ml + mr - gap * (span - 1) as f32) / span as f32;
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

    fn grid_child_width(&mut self, grid: &LayoutNode, child: &LayoutNode, cell_width: f32) -> f32 {
        let (min_w, max_w, _, _) = axis_bounds(child);
        let (_mt, mr, _mb, ml) = super::margin_of(child);
        let available = (cell_width - ml - mr).max(0.0);
        if let Some(percent) = self.cell_percent(grid, child, true) {
            return super::clamp_f32(cell_width * percent / 100.0, min_w, max_w);
        }
        if let Some(rel_w) = self.size_rel_pixels(&child.id, true) {
            return rel_w;
        }
        if matches!(
            grid.layout,
            Layout::Grid {
                align: Alignment::Justify,
                ..
            }
        ) {
            return super::clamp_f32(available, min_w, max_w);
        }
        match child.size_mode.0 {
            SizeMode::Fixed => super::clamp_f32(child.geometry.width, min_w, max_w),
            SizeMode::Hug => super::clamp_f32(self.measure_node(&child.id).width, min_w, max_w),
            SizeMode::Fill => super::clamp_f32(available, min_w, max_w),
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
    let (_pt, pr, _pb, pl) = super::padding_of(&node);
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
    let (_pt, pr, _pb, pl) = super::padding_of(node);
    let (min_w, max_w, _, _) = axis_bounds(node);
    (node.size_mode.0 == SizeMode::Hug)
        .then(|| ((min_w - pl - pr).max(0.0), (max_w - pl - pr).max(0.0)))
}

pub(super) fn grid_columns(layout: &Layout) -> usize {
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

/// `(first line offset, extra space added to each row gap)` for `align_content`.
/// `around`, `evenly` and `between` stay at the top on overflow, as the browsers do
/// for `space-around` and `space-evenly` (the older centring fallback is not what
/// Chromium, Firefox or WebKit draw any more). `leftover` is signed.
fn content_offset(content: lh_core::AlignContent, lines: usize, leftover: f32) -> (f32, f32) {
    if lines == 0 {
        return (0.0, 0.0);
    }
    match content {
        lh_core::AlignContent::Start => (0.0, 0.0),
        lh_core::AlignContent::Center => (leftover / 2.0, 0.0),
        lh_core::AlignContent::End => (leftover, 0.0),
        lh_core::AlignContent::Between if lines > 1 => {
            (0.0, leftover.max(0.0) / (lines - 1) as f32)
        }
        lh_core::AlignContent::Between => (0.0, 0.0),
        lh_core::AlignContent::Around | lh_core::AlignContent::Evenly if leftover < 0.0 => {
            (0.0, 0.0)
        }
        lh_core::AlignContent::Around => (leftover / (2.0 * lines as f32), leftover / lines as f32),
        lh_core::AlignContent::Evenly => {
            (leftover / (lines + 1) as f32, leftover / (lines + 1) as f32)
        }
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

    use lh_core::{AlignContent, Id, Node};

    use super::content_offset;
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

    /// A percent width inside a frame that wraps counts for its lines already while the frame is measured.
    #[test]
    fn a_percent_of_a_wrapping_frame_breaks_its_line_for_the_parent_too() {
        let nodes = tree(&[
            (
                "card",
                "",
                serde_json::json!({"layout": flow("column", serde_json::json!({})), "size_mode": ["fixed", "hug"], "geometry": sized(100.0, 5.0)}),
            ),
            (
                "tags",
                "card",
                serde_json::json!({"layout": flow("wrap", serde_json::json!({"row_gap": 0.0})), "size_mode": ["fill", "hug"]}),
            ),
            (
                "whole",
                "tags",
                serde_json::json!({"geometry": sized(12.0, 20.0), "size_rel": {"width": {"percent": 100.0, "of": "parent"}}}),
            ),
            (
                "next",
                "tags",
                serde_json::json!({"geometry": sized(12.0, 20.0)}),
            ),
        ]);
        assert_eq!(box_of(&nodes, "whole"), (0.0, 0.0, 100.0, 20.0));
        assert_eq!(box_of(&nodes, "next").1, 20.0);
        assert_eq!(box_of(&nodes, "tags").3, 40.0);
        assert_eq!(box_of(&nodes, "card").3, 40.0);
    }

    /// The margins of a filled layer leave it less width, and so more lines.
    #[test]
    fn a_column_is_as_high_as_the_lines_beside_the_margins_of_a_filled_layer() {
        let nodes = tree(&[
            (
                "card",
                "",
                serde_json::json!({"layout": flow("column", serde_json::json!({})), "size_mode": ["fixed", "hug"], "geometry": sized(100.0, 5.0)}),
            ),
            (
                "tags",
                "card",
                serde_json::json!({"layout": flow("wrap", serde_json::json!({"row_gap": 0.0})), "size_mode": ["fill", "hug"], "margin": {"left": 12.0}}),
            ),
            (
                "a",
                "tags",
                serde_json::json!({"geometry": sized(50.0, 20.0)}),
            ),
            (
                "b",
                "tags",
                serde_json::json!({"geometry": sized(50.0, 20.0)}),
            ),
        ]);
        assert_eq!(box_of(&nodes, "b"), (12.0, 20.0, 50.0, 20.0));
        assert_eq!(box_of(&nodes, "card").3, 40.0);
    }

    /// A percent height holds for a frame that follows its lines otherwise.
    #[test]
    fn a_percent_height_wins_over_the_lines_of_a_wrapping_frame_and_of_a_grid() {
        for (kind, extra) in [
            ("wrap", serde_json::json!({"row_gap": 0.0})),
            ("grid", serde_json::json!({"columns": 2, "row_gap": 0.0})),
        ] {
            let nodes = tree(&[
                (
                    "all",
                    "",
                    serde_json::json!({"layout": flow("row", serde_json::json!({})), "geometry": sized(300.0, 120.0)}),
                ),
                (
                    "half",
                    "all",
                    serde_json::json!({"layout": flow(kind, extra), "size_mode": ["fixed", "hug"], "geometry": sized(100.0, 10.0),
                        "size_rel": {"height": {"percent": 50.0, "of": "parent"}}}),
                ),
                (
                    "in",
                    "half",
                    serde_json::json!({"geometry": sized(20.0, 8.0)}),
                ),
            ]);
            assert_eq!(box_of(&nodes, "half").3, 60.0, "{kind}");
        }
    }

    /// What a layer takes of a frame that fills its row says nothing about how high the row has to be.
    #[test]
    fn a_percent_of_a_filled_frame_does_not_make_its_row_higher() {
        let nodes = tree(&[
            (
                "all",
                "",
                serde_json::json!({"layout": flow("grid", serde_json::json!({"columns": 2, "row_gap": 0.0})), "geometry": sized(200.0, 300.0)}),
            ),
            (
                "card",
                "all",
                serde_json::json!({"layout": flow("column", serde_json::json!({})), "size_mode": ["fixed", "fill"], "geometry": sized(90.0, 5.0)}),
            ),
            (
                "bar",
                "card",
                serde_json::json!({"geometry": sized(30.0, 80.0), "size_rel": {"height": {"percent": 50.0, "of": "parent"}}}),
            ),
            (
                "next",
                "all",
                serde_json::json!({"geometry": sized(90.0, 40.0)}),
            ),
        ]);
        assert_eq!(box_of(&nodes, "card").3, 40.0);
        assert_eq!(box_of(&nodes, "bar").3, 20.0);
    }

    /// A percent of a row that only this layer would make higher is of a height nobody knows: the
    /// layer keeps its own, and does not become nothing.
    #[test]
    fn a_percent_of_a_row_nothing_else_makes_keeps_its_own_height() {
        for tracks in [false, true] {
            let mut grid = serde_json::json!({"columns": 2, "row_gap": 4.0});
            if tracks {
                grid["column_tracks"] = serde_json::json!([{"kind": "px", "value": 50.0}, {"kind": "px", "value": 50.0}]);
            }
            let percent = serde_json::json!({"height": {"percent": 50.0, "of": "parent"}});
            let nodes = tree(&[
                (
                    "all",
                    "",
                    serde_json::json!({"layout": flow("grid", grid), "geometry": sized(100.0, 300.0)}),
                ),
                (
                    "alone",
                    "all",
                    serde_json::json!({"geometry": sized(30.0, 80.0), "size_rel": percent}),
                ),
                (
                    "also",
                    "all",
                    serde_json::json!({"geometry": sized(30.0, 60.0), "size_rel": percent}),
                ),
                (
                    "beside",
                    "all",
                    serde_json::json!({"geometry": sized(30.0, 80.0), "size_rel": percent}),
                ),
                (
                    "other",
                    "all",
                    serde_json::json!({"geometry": sized(30.0, 40.0)}),
                ),
            ]);
            assert_eq!(box_of(&nodes, "alone").3, 80.0, "tracks {tracks}");
            assert_eq!(box_of(&nodes, "also").3, 60.0, "tracks {tracks}");
            // Another layer gives the second row a height, so the percent is of that.
            assert_eq!(box_of(&nodes, "beside").3, 20.0, "tracks {tracks}");
            assert_eq!(box_of(&nodes, "other").1, 84.0, "tracks {tracks}");
        }
    }

    /// A minimum or a margin of the layer itself gives its row no height the percent could be of, and a layer
    /// that fills the row beside it is as high as the row.
    #[test]
    fn a_minimum_or_a_margin_of_its_own_is_not_the_height_of_a_row() {
        for tracks in [false, true] {
            let mut grid = serde_json::json!({"columns": 2, "row_gap": 0.0, "align": "justify"});
            if tracks {
                grid["column_tracks"] = serde_json::json!([{"kind": "px", "value": 50.0}, {"kind": "px", "value": 50.0}]);
            }
            let percent = serde_json::json!({"height": {"percent": 20.0, "of": "parent"}});
            let nodes = tree(&[
                (
                    "all",
                    "",
                    serde_json::json!({"layout": flow("grid", grid), "geometry": sized(100.0, 300.0)}),
                ),
                (
                    "least",
                    "all",
                    serde_json::json!({"geometry": sized(30.0, 50.0), "size_rel": percent, "min": [0.0, 12.0]}),
                ),
                (
                    "fills",
                    "all",
                    serde_json::json!({"geometry": sized(30.0, 5.0), "size_mode": ["fixed", "fill"]}),
                ),
                (
                    "apart",
                    "all",
                    serde_json::json!({"geometry": sized(30.0, 40.0), "size_rel": percent, "margin": {"top": 11.0}}),
                ),
            ]);
            assert_eq!(box_of(&nodes, "least").3, 50.0, "tracks {tracks}");
            assert_eq!(box_of(&nodes, "fills").3, 50.0, "tracks {tracks}");
            assert_eq!(box_of(&nodes, "apart").3, 40.0, "tracks {tracks}");
            assert_eq!(box_of(&nodes, "apart").1, 61.0, "tracks {tracks}");
        }
    }

    /// The lines are spread in the height that a minimum gives to a frame that follows them.
    #[test]
    fn the_lines_of_a_frame_with_a_minimum_height_are_spread_in_it() {
        for (content, y) in [("center", 40.0), ("end", 80.0), ("evenly", 40.0)] {
            let nodes = tree(&[
                (
                    "tags",
                    "",
                    serde_json::json!({"layout": flow("wrap", serde_json::json!({"row_gap": 0.0, "align_content": content})), "size_mode": ["fixed", "hug"],
                        "geometry": sized(100.0, 5.0), "min": [0.0, 100.0]}),
                ),
                (
                    "a",
                    "tags",
                    serde_json::json!({"geometry": sized(50.0, 20.0)}),
                ),
            ]);
            assert_eq!(box_of(&nodes, "a").1, y, "{content}");
        }
    }

    /// What does not fit starts at the left, as in the browsers, also in a frame whose order is reversed.
    #[test]
    fn what_overflows_a_reversed_row_starts_at_the_left() {
        for spread in ["center", "end", "around", "evenly"] {
            let nodes = tree(&[
                (
                    "row",
                    "",
                    serde_json::json!({"layout": flow("row", serde_json::json!({"distribute": spread, "reverse": true})), "geometry": sized(100.0, 20.0)}),
                ),
                (
                    "a",
                    "row",
                    serde_json::json!({"geometry": sized(80.0, 20.0)}),
                ),
                (
                    "b",
                    "row",
                    serde_json::json!({"geometry": sized(70.0, 20.0)}),
                ),
            ]);
            assert_eq!(box_of(&nodes, "b").0, 0.0, "{spread}");
            assert_eq!(box_of(&nodes, "a").0, 70.0, "{spread}");
        }
    }

    /// Many random frames: changing one layer and laying out only what depends on it gives what a fresh layout gives.
    #[test]
    fn a_change_of_one_layer_gives_what_a_fresh_layout_gives() {
        let mut state = 7_u32;
        let mut next = |count: u32| {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (state >> 12) % count
        };
        let ids = ["n0", "n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8"];
        for round in 0..1500 {
            let mut rows: Vec<(&str, &str, serde_json::Value)> = Vec::new();
            for (index, id) in ids.iter().enumerate() {
                // The first four can hold layers.
                let parent = if index == 0 {
                    ""
                } else {
                    ids[next(index.min(4) as u32) as usize]
                };
                let mode = |value: u32| ["fixed", "fill", "hug"][value as usize];
                let mut over = serde_json::json!({
                    "size_mode": [mode(next(3)), mode(next(3))],
                    "geometry": sized([20.0, 60.0, 150.0][next(3) as usize], [10.0, 30.0, 90.0][next(3) as usize]),
                });
                if index == 0 {
                    over["size_mode"] =
                        serde_json::json!(["fixed", mode([0, 2][next(2) as usize])]);
                    over["geometry"] = sized(300.0, 200.0);
                }
                if index < 4 {
                    let kind = ["row", "column", "wrap", "grid"][next(4) as usize];
                    let mut extra = serde_json::json!({"align": (["start", "center", "end"][next(3) as usize])});
                    if kind == "grid" {
                        extra["columns"] = serde_json::json!(1 + next(3));
                    }
                    if kind == "grid" || kind == "wrap" {
                        extra["row_gap"] = serde_json::json!(3.0);
                    }
                    over["layout"] = flow(kind, extra);
                }
                if index > 0 && next(3) == 0 {
                    let axis = ["width", "height"][next(2) as usize];
                    let of = ["parent", "parent", "main_frame"][next(3) as usize];
                    over["size_rel"] = serde_json::json!({ axis: {"percent": ([25.0, 60.0, 100.0][next(3) as usize]), "of": of} });
                }
                if index > 0 && next(4) == 0 {
                    over["margin"] = serde_json::json!({"left": 6.0, "top": 4.0});
                }
                rows.push((id, parent, over));
            }
            let nodes = tree(&rows);
            let mut engine = engine_of(&nodes);
            let root = [nodes[0].0.id.clone()];
            run_layout(&mut engine, &root, None);
            let mut changed = nodes.clone();
            for _ in 0..3 {
                let at = next(9) as usize;
                changed[at].0.geometry.width = 15.0 + next(200) as f32;
                changed[at].0.geometry.height = 9.0 + next(100) as f32;
                engine.update_node(&changed[at].0, changed[at].1.clone());
                let dirty = HashSet::from([changed[at].0.id.clone()]);
                let quick = run_layout(&mut engine, &root, Some(&dirty));
                let fresh = run_layout(&mut engine_of(&changed), &root, None);
                assert_eq!(
                    quick.nodes, fresh.nodes,
                    "round {round}, {}: {rows:?}",
                    ids[at]
                );
            }
        }
    }

    #[test]
    fn around_and_evenly_stay_at_the_top_on_overflow_like_the_browsers() {
        for content in [AlignContent::Around, AlignContent::Evenly] {
            assert_eq!(content_offset(content, 2, -20.0), (0.0, 0.0), "{content:?}");
            assert_eq!(
                content_offset(content, 1, -10.0),
                (0.0, 0.0),
                "{content:?} one line"
            );
        }
        // With room to spare they still spread the leftover over the lines.
        assert_eq!(content_offset(AlignContent::Around, 2, 40.0), (10.0, 20.0));
        assert_eq!(content_offset(AlignContent::Evenly, 2, 60.0), (20.0, 20.0));
    }
}
