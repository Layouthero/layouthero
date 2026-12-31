//! A grid that is solved track by track: one with sizes of its own (`layout.grid-tracks.1`), or
//! with a layer that has a cell, a row span or an alignment of its own (`layout.grid-place.1`).
//! Every other grid keeps the equal tracks of [`super::flow`], with the boxes it always had.
//!
//! What a layer asks of a track is what its CSS in the export asks: a fixed or hug width is written
//! out, so it cannot shrink; a layer that fills its cell has no width of its own, so it can shrink to
//! its minimum and asks for the width of its content. Heights of hug layers are never written, so
//! an `auto` row can be lower than them.

use lh_core::grid_place::{CellAlignment, cell_alignment};
use lh_core::grid_tracks::{GridTrack, TrackKind};
use lh_core::{Alignment, Layout, NodeKind, SizeMode};

use super::flow::{FlowPlan, FlowSlot, GridCell as FlowCell, axis_bounds, cross_offset, flow_gaps};
use super::tracks::{Contribution, Space, Track, size_open_tracks, size_tracks};

/// The room for text in a cell of no width. A text given no room breaks between any two letters;
/// zero would mean "do not wrap".
pub(super) const NO_ROOM: f32 = 0.01;
use super::{GridLines, LayoutEngine, LayoutNode, clamp_f32, margin_of, padding_of};

/// Whether the grid says the size of a column or a row.
pub(super) fn is_tracked(layout: &Layout) -> bool {
    matches!(
        layout,
        Layout::Grid { column_tracks, row_tracks, .. }
            if column_tracks.is_some() || row_tracks.is_some()
    )
}

fn track(stored: GridTrack) -> Track {
    match stored.kind {
        TrackKind::Fr => Track::Fr(stored.share()),
        TrackKind::Px => Track::Px(stored.value.unwrap_or(0.0)),
        TrackKind::Auto => Track::Auto,
        TrackKind::Hug => Track::Hug,
    }
}

/// The sizes of the columns and the rows of one grid, and where its layers stand in them.
pub(super) struct TrackedSizes {
    pub columns: Vec<f32>,
    pub rows: Vec<f32>,
    /// The height of the content: of a grid without a height, what it takes, which its rows may
    /// not fill.
    pub height: f32,
    /// Every layer, in their order.
    items: Vec<Placed>,
}

struct Placed {
    width: f32,
    height: f32,
    cell: Cell,
    /// Where it stands across and down its cell. A layer that takes the whole cell starts there.
    stands: (Alignment, Alignment),
}

#[derive(Clone, Copy)]
struct Cell {
    column: usize,
    row: usize,
    columns: usize,
    rows: usize,
}

impl From<FlowCell> for Cell {
    fn from(cell: FlowCell) -> Self {
        Self {
            column: cell.col,
            row: cell.row,
            columns: cell.span,
            rows: cell.rows,
        }
    }
}

/// Where a track starts, and where an item across `span` tracks ends.
fn area(sizes: &[f32], gap: f32, start: usize, span: usize) -> (f32, f32) {
    let end = (start + span).min(sizes.len());
    let offset = sizes[..start].iter().sum::<f32>() + gap * start as f32;
    let size = sizes[start..end].iter().sum::<f32>()
        + gap * end.saturating_sub(start).saturating_sub(1) as f32;
    (offset, size)
}

fn total(sizes: &[f32], gap: f32) -> f32 {
    sizes.iter().sum::<f32>() + gap * sizes.len().saturating_sub(1) as f32
}

impl LayoutEngine {
    /// The tracks and the items of a grid with sizes. `width` and `height` are the room between the
    /// paddings; without it the grid is as large as its content along that axis, within its `min`
    /// and `max` for the height.
    pub(super) fn tracked_sizes(
        &mut self,
        node: &LayoutNode,
        width: Option<f32>,
        height: Option<f32>,
    ) -> TrackedSizes {
        let Layout::Grid {
            columns,
            column_tracks,
            row_tracks,
            align,
            ..
        } = &node.layout
        else {
            return TrackedSizes {
                columns: Vec::new(),
                rows: Vec::new(),
                height: 0.0,
                items: Vec::new(),
            };
        };
        let (gap, row_gap) = flow_gaps(&node.layout);
        let count = usize::try_from(*columns).unwrap_or(1).max(1);
        let column_kinds: Vec<Track> = (0..count)
            .map(|index| {
                column_tracks
                    .as_ref()
                    .and_then(|list| list.get(index))
                    .map_or(Track::Fr(1.0), |stored| track(*stored))
            })
            .collect();
        let cells: Vec<Cell> = self
            .grid_cells(node, count)
            .into_iter()
            .map(Cell::from)
            .collect();
        let children: Vec<LayoutNode> = node
            .children
            .iter()
            .filter_map(|id| self.nodes.get(id).cloned())
            .collect();
        // Whether each layer takes the whole width and height of its cell.
        // A percent is a size of its own: it leaves nothing to stretch.
        let whole: Vec<(bool, bool)> = children
            .iter()
            .map(|child| {
                let (across, down) = cell_alignment(child.grid_cell, *align);
                let relative_width = self.cell_percent(node, child, true).is_some()
                    || self.size_rel_pixels(&child.id, true).is_some();
                (
                    across == CellAlignment::Stretch && !relative_width,
                    down == CellAlignment::Stretch && !self.has_relative_height(node, child),
                )
            })
            .collect();
        let asked: Vec<Contribution> = children
            .iter()
            .zip(&cells)
            .zip(&whole)
            .map(|((child, cell), whole)| self.width_contribution(node, child, *cell, whole.0))
            .collect();
        let columns = size_tracks(
            &column_kinds,
            &asked,
            gap,
            width.map_or(Space::MaxContent, Space::Definite),
        );
        let widths: Vec<f32> = children
            .iter()
            .zip(&cells)
            .zip(&whole)
            .map(|((child, cell), whole)| {
                let room = area(&columns, gap, cell.column, cell.columns).1;
                if let Some(percent) = self.cell_percent(node, child, true) {
                    let (min, max, _, _) = axis_bounds(child);
                    let (_, right, _, left) = padding_of(&child);
                    return clamp_f32(room * percent / 100.0, min, max).max(left + right);
                }
                if let Some(width) = self.size_rel_pixels(&child.id, true) {
                    return width;
                }
                let (_, margin_right, _, margin_left) = margin_of(child);
                self.grid_item_width(child, whole.0, (room - margin_left - margin_right).max(0.0))
            })
            .collect();

        let rows = cells
            .iter()
            .map(|cell| cell.row + cell.rows)
            .max()
            .unwrap_or(0)
            .max(row_tracks.as_ref().map_or(0, Vec::len));
        let row_kinds: Vec<Track> = (0..rows)
            .map(|index| {
                row_tracks
                    .as_ref()
                    .and_then(|list| list.get(index))
                    .map_or(Track::Hug, |stored| track(*stored))
            })
            .collect();
        let mut natural = vec![0.0_f32; children.len()];
        let mut asked: Vec<Contribution> = children
            .iter()
            .zip(&cells)
            .enumerate()
            .map(|(index, (child, cell))| {
                let (_, _, min_height, max_height) = axis_bounds(child);
                let (top, _, bottom, _) = padding_of(&child);
                let of_cell = self.cell_percent(node, child, false).is_some();
                let of_frame = if of_cell {
                    None
                } else {
                    self.size_rel_pixels(&child.id, false)
                };
                let (minimum, content) = if let Some(height) = of_frame {
                    (height, height)
                } else if child.size_mode.1 == SizeMode::Fixed && !whole[index].1 && !of_cell {
                    let fixed =
                        clamp_f32(child.geometry.height, min_height, max_height).max(top + bottom);
                    (fixed, fixed)
                } else {
                    let content = self.content_height(child, widths[index]);
                    (min_height.max(top + bottom), content)
                };
                natural[index] = content;
                let (margin_top, _, margin_bottom, _) = margin_of(child);
                let margins = margin_top + margin_bottom;
                Contribution {
                    start: cell.row,
                    span: cell.rows,
                    minimum: minimum + margins,
                    min_content: content + margins,
                    max_content: content + margins,
                }
            })
            .collect();
        let size_rows = |asked: &[Contribution]| match height {
            Some(room) => {
                let rows = size_tracks(&row_kinds, asked, row_gap, Space::Definite(room));
                let content = total(&rows, row_gap);
                (rows, content)
            }
            None => {
                let (_, _, min, max) = axis_bounds(node);
                let (top, _, bottom, _) = padding_of(&node);
                let padding = top + bottom;
                let limits = ((min - padding).max(0.0), (max - padding).max(0.0));
                size_open_tracks(&row_kinds, asked, row_gap, limits)
            }
        };
        // A percent of rows that nothing gives a height is of a height nobody knows: it keeps its own.
        let areas: Vec<(usize, usize)> = cells.iter().map(|cell| (cell.row, cell.rows)).collect();
        let sized = |row: usize| {
            row_kinds
                .get(row)
                .is_some_and(|kind| !matches!(kind, Track::Hug))
        };
        let unknown = self.percents_of_nothing(node, &areas, &widths, sized);
        for (index, child) in children.iter().enumerate() {
            if unknown[index] {
                natural[index] = self.own_height(child, widths[index]);
                let (margin_top, _, margin_bottom, _) = margin_of(child);
                let asks = natural[index] + margin_top + margin_bottom;
                asked[index].minimum = asks;
                asked[index].min_content = asks;
                asked[index].max_content = asks;
            }
        }
        let (rows, content) = size_rows(&asked);
        let items = children
            .iter()
            .zip(&cells)
            .enumerate()
            .map(|(index, (child, cell))| {
                let relative = self.has_relative_height(node, child);
                let fills = child.size_mode.1 == SizeMode::Fill && !relative;
                let (_, _, min_height, max_height) = axis_bounds(child);
                let (top, _, bottom, _) = padding_of(&child);
                let room = area(&rows, row_gap, cell.row, cell.rows).1;
                let height = if unknown[index] {
                    natural[index]
                } else if let Some(percent) = self.cell_percent(node, child, false) {
                    clamp_f32(room * percent / 100.0, min_height, max_height).max(top + bottom)
                } else if fills || whole[index].1 {
                    let (margin_top, _, margin_bottom, _) = margin_of(child);
                    clamp_f32(
                        (room - margin_top - margin_bottom).max(0.0),
                        min_height,
                        max_height,
                    )
                    .max(top + bottom)
                } else {
                    natural[index]
                };
                let (across, down) = cell_alignment(child.grid_cell, *align);
                // A layer that fills its cell stands in it too: its maximum may keep it smaller than the cell.
                let stand = |own: CellAlignment| match own {
                    CellAlignment::Center => Alignment::Center,
                    CellAlignment::End => Alignment::End,
                    CellAlignment::Start | CellAlignment::Stretch => Alignment::Start,
                };
                Placed {
                    width: widths[index],
                    height,
                    cell: *cell,
                    stands: (stand(across), stand(down)),
                }
            })
            .collect();
        TrackedSizes {
            columns,
            rows,
            height: content,
            items,
        }
    }

    pub(super) fn tracked_flow(
        &mut self,
        node: &LayoutNode,
        width: f32,
        height: Option<f32>,
    ) -> FlowPlan {
        let sizes = self.tracked_sizes(node, Some(width), height);
        let (gap, row_gap) = flow_gaps(&node.layout);
        let slots = sizes
            .items
            .iter()
            .enumerate()
            .map(|(index, placed)| {
                let &Placed {
                    width,
                    height,
                    cell,
                    stands,
                } = placed;
                let (x, room) = area(&sizes.columns, gap, cell.column, cell.columns);
                let (y, tall) = area(&sizes.rows, row_gap, cell.row, cell.rows);
                // Margins inset the layer in its cell.
                let (mt, mr, mb, ml) = node
                    .children
                    .get(index)
                    .and_then(|id| self.nodes.get(id))
                    .map_or((0.0, 0.0, 0.0, 0.0), margin_of);
                let (dx, dy) = (
                    ml + cross_offset(stands.0, (room - ml - mr).max(0.0), width),
                    mt + cross_offset(stands.1, (tall - mt - mb).max(0.0), height),
                );
                // A text whose box is measured again at its width must still wrap in no room.
                let text = node
                    .children
                    .get(index)
                    .and_then(|id| self.nodes.get(id))
                    .is_some_and(|child| child.kind == NodeKind::Text);
                FlowSlot {
                    index,
                    x: x + dx,
                    y: y + dy,
                    width: if text { width.max(NO_ROOM) } else { width },
                    height,
                }
            })
            .collect();
        let placed = |sizes: &[f32], gap: f32| {
            (0..sizes.len())
                .map(|index| area(sizes, gap, index, 1))
                .collect()
        };
        FlowPlan {
            first_line: 0,
            slots,
            content_h: sizes.height,
            lines: GridLines {
                columns: placed(&sizes.columns, gap),
                rows: placed(&sizes.rows, row_gap),
            },
        }
    }

    /// The content size of a grid with sizes, for a grid that takes its size from it.
    pub(super) fn tracked_measure(
        &mut self,
        node: &LayoutNode,
        available_outer: Option<f32>,
    ) -> (f32, f32) {
        let (gap, _) = flow_gaps(&node.layout);
        let inner = self.definite_inner(node, available_outer);
        let sizes = self.tracked_sizes(node, inner, None);
        (total(&sizes.columns, gap), sizes.height)
    }

    fn grid_item_width(&mut self, child: &LayoutNode, stretched: bool, room: f32) -> f32 {
        let (min, max, _, _) = axis_bounds(child);
        let (_, right, _, left) = padding_of(&child);
        let width = match child.size_mode.0 {
            _ if stretched => room,
            SizeMode::Fill => room,
            SizeMode::Fixed => child.geometry.width,
            SizeMode::Hug => self.measure_node(&child.id).width,
        };
        // A box is never narrower than its padding.
        clamp_f32(width, min, max).max(left + right)
    }

    fn width_contribution(
        &mut self,
        grid: &LayoutNode,
        child: &LayoutNode,
        cell: Cell,
        stretched: bool,
    ) -> Contribution {
        let (min, max, _, _) = axis_bounds(child);
        let (_, right, _, left) = padding_of(&child);
        // A percent of the cell asks for its content only, as in the browsers.
        let of_cell = self.cell_percent(grid, child, true).is_some();
        let of_frame = if of_cell {
            None
        } else {
            self.size_rel_pixels(&child.id, true)
        };
        let (minimum, min_content, max_content) = if let Some(width) = of_frame {
            (width, width, width)
        } else if !stretched && !of_cell && child.size_mode.0 != SizeMode::Fill {
            let width = self.grid_item_width(child, false, 0.0);
            (width, width, width)
        } else {
            (
                min.max(left + right),
                clamp_f32(self.min_content_width(child), min, max),
                clamp_f32(self.max_content_width(child), min, max),
            )
        };
        let (_, margin_right, _, margin_left) = margin_of(child);
        let margins = margin_left + margin_right;
        Contribution {
            start: cell.column,
            span: cell.columns,
            minimum: minimum + margins,
            min_content: min_content + margins,
            max_content: max_content + margins,
        }
    }

    /// The width of the content of a layer and its padding, as if its width followed the content.
    fn max_content_width(&mut self, child: &LayoutNode) -> f32 {
        let mut hug = child.clone();
        hug.size_mode.0 = SizeMode::Hug;
        hug.children = self.flow_children(&hug);
        self.measure_value(&hug, None).width
    }

    /// The narrowest the content of a layer can be: text breaks between any two letters, a row
    /// cannot break, and equal columns shrink to nothing.
    fn min_content_width(&mut self, node: &LayoutNode) -> f32 {
        let (min, max, _, _) = axis_bounds(node);
        let (_, right, _, left) = padding_of(&node);
        let view = self.flow_view(node);
        let children: Vec<LayoutNode> = view
            .children
            .iter()
            .filter_map(|id| self.nodes.get(id).cloned())
            .collect();
        let content = match &view.layout {
            Layout::None => {
                let mut narrow = view.clone();
                narrow.size_mode.0 = SizeMode::Hug;
                self.measure_text_node_cached(&narrow, Some(NO_ROOM))
                    .map_or(0.0, |metrics| metrics.width)
            }
            Layout::Row { gap, .. } => {
                let sum: f32 = children
                    .iter()
                    .map(|child| {
                        let (_, mr, _, ml) = margin_of(child);
                        self.narrowest(child) + ml + mr
                    })
                    .sum();
                sum + gap * children.len().saturating_sub(1) as f32
            }
            Layout::Column { .. } | Layout::Wrap { .. } => children
                .iter()
                .map(|child| {
                    let (_, mr, _, ml) = margin_of(child);
                    self.narrowest(child) + ml + mr
                })
                .fold(0.0, f32::max),
            Layout::Grid { .. } if self.is_tracked_grid(&view) => {
                let (gap, _) = flow_gaps(&view.layout);
                let count = match &view.layout {
                    Layout::Grid { columns, .. } => *columns as usize,
                    _ => 0,
                };
                let cells = self.grid_cells(&view, count.max(1));
                let kinds: Vec<Track> = match &view.layout {
                    Layout::Grid {
                        column_tracks: Some(list),
                        ..
                    } => list.iter().map(|stored| track(*stored)).collect(),
                    _ => vec![Track::Fr(1.0); count.max(1)],
                };
                let align = match &view.layout {
                    Layout::Grid { align, .. } => *align,
                    _ => Alignment::Start,
                };
                let asked: Vec<Contribution> = children
                    .iter()
                    .zip(&cells)
                    .map(|(child, cell)| {
                        let stretched =
                            cell_alignment(child.grid_cell, align).0 == CellAlignment::Stretch;
                        self.width_contribution(&view, child, Cell::from(*cell), stretched)
                    })
                    .collect();
                total(&size_tracks(&kinds, &asked, gap, Space::MinContent), gap)
            }
            Layout::Grid { columns, gap, .. } => gap * columns.saturating_sub(1) as f32,
        };
        clamp_f32(content + left + right, min, max)
    }

    /// The narrowest a layer of a row or a column can be.
    fn narrowest(&mut self, child: &LayoutNode) -> f32 {
        let (min, max, _, _) = axis_bounds(child);
        match child.size_mode.0 {
            SizeMode::Fixed => clamp_f32(child.geometry.width, min, max),
            SizeMode::Hug => clamp_f32(self.measure_node(&child.id).width, min, max),
            SizeMode::Fill => self.min_content_width(child),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use lh_core::grid_tracks::{GridTrack, TrackKind};
    use lh_core::{Alignment, Id, Layout, Node, NodeKind, Padding, SizeMode};

    use crate::{LayoutEngine, run_layout};

    fn layer(id: &str, kind: &str, width: f32, height: f32) -> Node {
        serde_json::from_value(serde_json::json!({
            "id": id, "kind": kind, "name": id, "parent_id": null, "children": [],
            "visible": true, "locked": false,
            "geometry": {"x": 0.0, "y": 0.0, "width": width, "height": height, "rotation": 0.0},
            "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0.0, 0.0], "max": [10000.0, 10000.0],
            "paint": "none", "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
        }))
        .unwrap()
    }

    fn track(kind: TrackKind, value: Option<f32>) -> GridTrack {
        GridTrack { kind, value }
    }

    /// A cell that stretches its layer takes the size from the cell, as the export's CSS does,
    /// also where the layer has a fixed size of its own. A cell that says start keeps that size,
    /// also in a justified grid.
    #[test]
    fn a_cell_sizes_a_fixed_layer_only_where_it_stretches_it() {
        for (grid, own, size) in [
            (
                "start",
                serde_json::json!({"justify": "stretch", "align": "stretch"}),
                (95.0, 60.0),
            ),
            (
                "justify",
                serde_json::json!({"justify": "start"}),
                (30.0, 20.0),
            ),
        ] {
            let mut root = layer("root", "frame", 200.0, 100.0);
            root.layout = serde_json::from_value(serde_json::json!({ "grid": {
                "columns": 2, "gap": 10.0, "row_gap": 0.0, "align": grid,
                "padding": {"top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0},
                "row_tracks": [{"kind": "px", "value": 60.0}]
            }}))
            .unwrap();
            let mut node = layer("a", "rect", 30.0, 20.0);
            node.grid_cell = serde_json::from_value(own).unwrap();
            let mut engine = LayoutEngine::new(1440.0, 900.0);
            engine.add_node(&node, Some(root.id.clone()));
            root.children.push(node.id.clone());
            engine.add_node(&root, None);
            let result = run_layout(&mut engine, std::slice::from_ref(&root.id), None);
            let box_ = result.nodes[&node.id].box_;
            assert_eq!((box_.width, box_.height), size, "{grid}");
        }
    }

    /// The boxes of the shared cases; the web test holds the same ones against three browsers.
    #[test]
    fn lays_out_the_shared_cases() {
        let cases: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/grid-cases.json"
        ))
        .unwrap();
        for case in cases["cases"].as_array().unwrap() {
            let number = |value: &serde_json::Value| value.as_f64().unwrap() as f32;
            let name = case["name"].as_str().unwrap();
            let mut body = case["layout"].clone();
            body.as_object_mut().unwrap().remove("kind");
            let mut root = layer(
                "root",
                "frame",
                number(&case["width"]),
                number(&case["height"]),
            );
            root.layout = serde_json::from_value(serde_json::json!({ "grid": body })).unwrap();
            root.size_mode = serde_json::from_value(case["size_mode"].clone()).unwrap();
            let mut engine = LayoutEngine::new(1440.0, 900.0);
            for (index, item) in case["items"].as_array().unwrap().iter().enumerate() {
                let id = format!("n{index}");
                let mut node = layer(&id, "rect", number(&item["width"]), number(&item["height"]));
                node.size_mode = serde_json::from_value(item["size_mode"].clone()).unwrap();
                node.grid_span = item["span"].as_u64().filter(|span| *span > 1).map(|span| {
                    lh_core::grid_span::GridSpan {
                        columns: u32::try_from(span).unwrap(),
                    }
                });
                engine.add_node(&node, Some(root.id.clone()));
                root.children.push(node.id);
            }
            engine.add_node(&root, None);
            let result = run_layout(&mut engine, std::slice::from_ref(&root.id), None);
            let found = |id: &Id| {
                let box_ = result.nodes[id].box_;
                [box_.x, box_.y, box_.width, box_.height]
            };
            let [_, _, width, height] = found(&root.id);
            assert_eq!(
                serde_json::json!([width, height]),
                serde_json::json!(
                    case["size"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(number)
                        .collect::<Vec<_>>()
                ),
                "{name}: the size of the grid"
            );
            for (child, expected) in root.children.iter().zip(case["boxes"].as_array().unwrap()) {
                let expected: Vec<f32> = expected.as_array().unwrap().iter().map(number).collect();
                assert_eq!(found(child).to_vec(), expected, "{name}: {child:?}");
            }
        }
    }

    /// A maximum keeps a filled layer smaller than its cell. It stands there as in a grid without sizes of its own.
    #[test]
    fn a_filled_layer_with_a_maximum_keeps_its_alignment() {
        let stands = |align: Alignment, sized: bool, cell: serde_json::Value, min: f32| {
            let mut root = layer("root", "frame", 400.0, 300.0);
            root.layout = Layout::Grid {
                columns: 2,
                gap: 0.0,
                row_gap: 0.0,
                padding: Padding {
                    top: 0.0,
                    right: 0.0,
                    bottom: 0.0,
                    left: 0.0,
                },
                align,
                column_tracks: sized.then(|| vec![track(TrackKind::Fr, None); 2]),
                row_tracks: None,
                baseline: false,
                stacking: None,
                strokes_take_space: false,
            };
            let tall = layer("tall", "rect", 20.0, 60.0);
            let mut filled = layer("filled", "rect", 10.0, 10.0);
            filled.size_mode = (SizeMode::Fill, SizeMode::Fill);
            filled.min = (min, 0.0);
            filled.max = (min.max(50.0), 20.0);
            filled.grid_cell = serde_json::from_value(cell).unwrap();
            root.children = vec![tall.id.clone(), filled.id.clone()];
            let mut engine = LayoutEngine::new(1440.0, 900.0);
            engine.add_node(&root, None);
            engine.add_node(&tall, Some(root.id.clone()));
            engine.add_node(&filled, Some(root.id.clone()));
            let result = run_layout(&mut engine, std::slice::from_ref(&root.id), None);
            let box_ = result.nodes[&filled.id].box_;
            [box_.x, box_.y, box_.width, box_.height]
        };
        let none = serde_json::Value::Null;
        for (align, expected) in [
            (Alignment::Start, [200.0, 0.0, 50.0, 20.0]),
            (Alignment::Center, [275.0, 20.0, 50.0, 20.0]),
            (Alignment::End, [350.0, 40.0, 50.0, 20.0]),
        ] {
            assert_eq!(stands(align, false, none.clone(), 0.0), expected);
            assert_eq!(stands(align, true, none.clone(), 0.0), expected);
        }
        let own = serde_json::json!({"justify": "end", "align": "center"});
        assert_eq!(
            stands(Alignment::Start, false, own, 0.0),
            [350.0, 20.0, 50.0, 20.0]
        );
        // One that is wider than its cell begins where the cell begins.
        assert_eq!(stands(Alignment::End, true, none, 250.0)[0], 200.0);
    }

    /// The canvas draws its headers from where the engine put the tracks, counted from the box of the grid.
    #[test]
    fn keeps_where_the_tracks_of_each_grid_are() {
        let grid = |columns: u32, column_tracks: Option<Vec<GridTrack>>| {
            let mut root = layer("root", "frame", 400.0, 300.0);
            root.layout = Layout::Grid {
                baseline: false,
                strokes_take_space: false,
                columns,
                gap: 10.0,
                row_gap: 5.0,
                padding: Padding {
                    top: 20.0,
                    right: 0.0,
                    bottom: 0.0,
                    left: 30.0,
                },
                align: Alignment::Start,
                column_tracks,
                row_tracks: None,
                stacking: None,
            };
            let mut engine = LayoutEngine::new(1440.0, 900.0);
            for index in 0..columns + 1 {
                let node = layer(&format!("n{index}"), "rect", 20.0, 40.0);
                engine.add_node(&node, Some(root.id.clone()));
                root.children.push(node.id);
            }
            engine.add_node(&root, None);
            run_layout(&mut engine, std::slice::from_ref(&root.id), None);
            engine.grid_lines()
        };
        let sized = grid(
            2,
            Some(vec![
                track(TrackKind::Px, Some(100.0)),
                track(TrackKind::Fr, None),
            ]),
        );
        assert_eq!(sized.len(), 1);
        assert_eq!(sized[0].0.as_str(), "root");
        assert_eq!(sized[0].1.columns, [(30.0, 100.0), (140.0, 260.0)]);
        assert_eq!(sized[0].1.rows, [(20.0, 40.0), (65.0, 40.0)]);

        let equal = grid(2, None);
        assert_eq!(equal[0].1.columns, [(30.0, 180.0), (220.0, 180.0)]);
        assert_eq!(equal[0].1.rows, [(20.0, 40.0), (65.0, 40.0)]);
    }

    /// The measure of the design note: a line dragged in a grid of 12 columns and 100 rows with
    /// 1,000 layers. Run it alone, in a release build:
    /// `cargo test --release -p lh-layout twelve_by_a_hundred -- --ignored --nocapture`
    #[test]
    #[ignore = "a measure of time"]
    fn twelve_by_a_hundred() {
        let columns = |first: f32| {
            (0..12)
                .map(|index| match index % 4 {
                    0 => track(TrackKind::Px, Some(if index == 0 { first } else { 80.0 })),
                    1 => track(TrackKind::Fr, None),
                    2 => track(TrackKind::Auto, None),
                    _ => track(TrackKind::Hug, None),
                })
                .collect::<Vec<_>>()
        };
        let grid = |first: f32, children: Vec<Id>| {
            let mut root = layer("root", "frame", 1440.0, 900.0);
            root.layout = Layout::Grid {
                baseline: false,
                strokes_take_space: false,
                columns: 12,
                gap: 8.0,
                row_gap: 8.0,
                padding: Padding::default(),
                align: Alignment::Start,
                column_tracks: Some(columns(first)),
                row_tracks: Some(
                    (0..100)
                        .map(|index| match index % 3 {
                            0 => track(TrackKind::Px, Some(24.0)),
                            1 => track(TrackKind::Auto, None),
                            _ => track(TrackKind::Hug, None),
                        })
                        .collect(),
                ),
                stacking: None,
            };
            root.children = children;
            root
        };
        let mut engine = LayoutEngine::new(1440.0, 900.0);
        let mut ids = Vec::new();
        for index in 0..1000 {
            let id = format!("n{index}");
            let mut node = layer(
                &id,
                "rect",
                30.0 + (index % 40) as f32,
                16.0 + (index % 9) as f32,
            );
            match index % 10 {
                1 => node.size_mode = (SizeMode::Fill, SizeMode::Fixed),
                2 => node.size_mode = (SizeMode::Fill, SizeMode::Fill),
                3 => {
                    node.kind = NodeKind::Text;
                    node.size_mode = (SizeMode::Fill, SizeMode::Hug);
                    node.text = serde_json::from_value(serde_json::json!({
                        "characters": "a track of columns", "font_size": 14.0,
                        "font_id": lh_text::PINNED_FONT_ID}))
                    .unwrap();
                }
                _ => {}
            }
            engine.add_node(&node, Some(Id::parse("root").unwrap()));
            ids.push(node.id);
        }
        let root = Id::parse("root").unwrap();
        engine.add_node(&grid(80.0, ids.clone()), None);
        let started = std::time::Instant::now();
        run_layout(&mut engine, std::slice::from_ref(&root), None);
        println!(
            "first layout: {:.1} ms",
            started.elapsed().as_secs_f64() * 1000.0
        );
        let mut times: Vec<f64> = (0..60)
            .map(|step| {
                engine.add_node(&grid(80.0 + step as f32, ids.clone()), None);
                let dirty: HashSet<Id> = [root.clone()].into();
                let started = std::time::Instant::now();
                run_layout(&mut engine, std::slice::from_ref(&root), Some(&dirty));
                started.elapsed().as_secs_f64() * 1000.0
            })
            .collect();
        times.sort_by(f64::total_cmp);
        println!(
            "one step of a dragged line: median {:.2} ms, p95 {:.2} ms, worst {:.2} ms",
            times[30], times[57], times[59]
        );
    }
}
