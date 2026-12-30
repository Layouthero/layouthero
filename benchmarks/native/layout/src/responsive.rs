//! Per-width overrides (`layout.width-overrides.1`): a pre-pass that gives every node of a root's
//! tree its values for the range that holds the root's BASE width. The document is never changed.

use lh_core::grid_place::GridCell;
use lh_core::placement::Placement;
use lh_core::width_overrides::{self, BreakpointRange, WidthOverride};
use lh_core::{Id, Layout, Node, SizeMode};

use crate::{LayoutEngine, LayoutNode, clamp_f32};

/// The values an override may replace, as authored.
#[derive(Debug, Clone)]
struct Base {
    visible: bool,
    size_mode: (SizeMode, SizeMode),
    size: (f32, f32),
    min: (f32, f32),
    max: (f32, f32),
    layout: Layout,
    placement: Option<Placement>,
    grid_span: Option<u32>,
    grid_cell: Option<GridCell>,
    size_rel: Option<lh_core::layout_item::SizeRel>,
    align_self: Option<lh_core::layout_item::AlignSelf>,
    margin: lh_core::layout_item::Margin,
    keeps_space: bool,
}

#[derive(Debug, Clone)]
pub(crate) struct Responsive {
    overrides: Vec<WidthOverride>,
    base: Base,
    applied: Option<Id>,
}

pub(crate) fn responsive_of(node: &Node) -> Option<Box<Responsive>> {
    (!node.width_overrides.is_empty()).then(|| {
        Box::new(Responsive {
            overrides: node.width_overrides.clone(),
            base: Base {
                visible: node.visible,
                size_mode: node.size_mode,
                size: (node.geometry.width, node.geometry.height),
                min: node.min,
                max: node.max,
                layout: node.layout.clone(),
                placement: node.placement,
                grid_span: node.grid_span.map(|span| span.columns),
                grid_cell: node.grid_cell.and_then(GridCell::normalized),
                size_rel: node.size_rel,
                align_self: node.align_self,
                margin: node.margin.unwrap_or_default(),
                keeps_space: node.keeps_space == Some(true),
            },
            applied: None,
        })
    })
}

/// Give `node` its values for `range`. Returns whether the applied range changed.
fn apply(node: &mut LayoutNode, range: Option<&Id>) -> bool {
    let Some(mut responsive) = node.responsive.take() else {
        return false;
    };
    let entry = range.and_then(|range| width_overrides::override_for(&responsive.overrides, range));
    let next = entry.and(range).cloned();
    let changed = next != responsive.applied;
    if changed {
        let base = &responsive.base;
        node.visible = base.visible;
        node.size_mode = base.size_mode;
        node.geometry.width = base.size.0;
        node.geometry.height = base.size.1;
        node.min = base.min;
        node.max = base.max;
        node.layout = base.layout.clone();
        node.placement = base.placement;
        node.grid_span = base.grid_span;
        node.grid_cell = base.grid_cell;
        node.size_rel = base.size_rel;
        node.align_self = base.align_self;
        node.margin = base.margin;
        node.keeps_space = base.keeps_space;
        if let Some(set) = entry.map(|e| &e.set) {
            node.visible = set.visible.unwrap_or(node.visible);
            node.size_mode = set.size_mode.unwrap_or(node.size_mode);
            if let Some(size) = set.size {
                node.geometry.width = size.width.unwrap_or(node.geometry.width);
                node.geometry.height = size.height.unwrap_or(node.geometry.height);
            }
            node.min = set.min.unwrap_or(node.min);
            node.max = set.max.unwrap_or(node.max);
            if let Some(layout) = &set.layout {
                node.layout = layout.clone();
            }
            node.placement = set.placement.unwrap_or(node.placement);
            if let Some(span) = set.grid_span {
                node.grid_span = span.map(|s| s.columns);
            }
            if let Some(cell) = set.grid_cell {
                node.grid_cell = cell.and_then(GridCell::normalized);
            }
            if let Some(size_rel) = set.size_rel {
                node.size_rel = size_rel;
            }
            node.align_self = set.align_self.unwrap_or(node.align_self);
            if let Some(margin) = set.margin {
                node.margin = margin.unwrap_or_default();
            }
            if let Some(keeps_space) = set.keeps_space {
                node.keeps_space = keeps_space == Some(true);
            }
        }
        responsive.applied = next;
    }
    node.responsive = Some(responsive);
    changed
}

impl LayoutEngine {
    /// Document-level ranges. Without them every node keeps its base values.
    pub fn set_breakpoints(&mut self, breakpoints: &[BreakpointRange]) {
        self.breakpoints = breakpoints.to_vec();
    }

    /// Width of the root frame from its base values: what selects the active range.
    fn base_root_width(&mut self, root: &Id, tree: &[Id]) -> Option<f32> {
        let node = self.nodes.get(root)?;
        let (size_mode, width, min, max) = node.responsive.as_ref().map_or(
            (node.size_mode, node.geometry.width, node.min, node.max),
            |r| (r.base.size_mode, r.base.size.0, r.base.min, r.base.max),
        );
        let max_w = max.0.max(min.0);
        Some(match size_mode.0 {
            SizeMode::Fixed => clamp_f32(width, min.0, max_w),
            SizeMode::Fill => clamp_f32(self.width, min.0, max_w),
            SizeMode::Hug => {
                // Measured with the base values of the whole tree.
                for id in tree {
                    if let Some(node) = self.nodes.get_mut(id) {
                        apply(node, None);
                    }
                }
                self.apply_stroke_room();
                self.clear_measures();
                let measured = self.measure_node(root).width;
                self.clear_measures();
                clamp_f32(measured, min.0, max_w)
            }
        })
    }

    fn clear_measures(&mut self) {
        for node in self.nodes.values_mut() {
            node.measure = None;
        }
    }

    /// Run before measuring. A change of any node's range forces a full walk, so a dirty run
    /// and a full run give the same boxes.
    pub(crate) fn apply_width_overrides(&mut self, roots: &[Id]) {
        if !self.nodes.values().any(|node| node.responsive.is_some()) {
            return;
        }
        let mut changed = false;
        for root in roots {
            let mut tree = std::collections::HashSet::from([root.clone()]);
            self.collect_descendants(root, &mut tree);
            let tree: Vec<Id> = tree.into_iter().collect();
            let before: Vec<Option<Id>> = tree.iter().map(|id| self.applied_range(id)).collect();
            let Some(width) = self.base_root_width(root, &tree) else {
                continue;
            };
            let range =
                width_overrides::active_range(&self.breakpoints, width).map(|r| r.id.clone());
            for id in &tree {
                if let Some(node) = self.nodes.get_mut(id) {
                    apply(node, range.as_ref());
                }
            }
            changed |= tree
                .iter()
                .zip(before)
                .any(|(id, before)| self.applied_range(id) != before);
        }
        if changed {
            self.uncertain_pending = true;
            self.clear_measures();
        }
    }

    fn applied_range(&self, id: &Id) -> Option<Id> {
        self.nodes
            .get(id)
            .and_then(|node| node.responsive.as_ref())
            .and_then(|r| r.applied.clone())
    }
}

impl LayoutEngine {
    /// Visibility of every node that has width overrides, as applied by the last layout.
    #[must_use]
    pub fn overridden_visibility(&self) -> std::collections::HashMap<Id, bool> {
        self.nodes
            .values()
            .filter(|node| node.responsive.is_some())
            .map(|node| (node.id.clone(), node.visible))
            .collect()
    }
}
