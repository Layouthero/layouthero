//! `components.width-variant.1`: which variant each instance is drawn with at the width of its frame.
//! The range of a frame comes from its base width, so it is known before the page is laid out: from
//! the frame itself, or, for a frame that hugs its content, from a measure of that frame alone with
//! the usual variants. The page is then laid out once, with the chosen variants and the same ranges.

use std::collections::{HashMap, HashSet};

use lh_core::width_overrides::active_range;
use lh_core::{Document, Id, Node, NodeKind};

/// What the width changes about the layers of the page. Empty for a document without a set that
/// follows the width.
#[derive(Default)]
pub(super) struct WidthVariants {
    /// The name of the range of every layer under a frame that is in one.
    pub(super) range_names: HashMap<Id, String>,
    /// Page instances that are drawn with another variant, as they are drawn.
    pub(super) switched: HashMap<Id, Node>,
    /// Layers of the page that stand in another slot of that variant.
    pub(super) slots: HashMap<Id, Option<String>>,
    /// The range of each frame with an instance in it; the layout keeps to it.
    pub(super) ranges: HashMap<Id, Option<Id>>,
}

/// Every layer of the page with the frame it stands under.
fn frames_of(document: &Document) -> HashMap<&Id, &Id> {
    let nodes = || document.manifest.pages.iter().flat_map(|page| &page.nodes);
    let parents: HashMap<&Id, &Id> = nodes()
        .filter_map(|node| Some((&node.id, node.parent_id.as_ref()?)))
        .collect();
    nodes()
        .map(|node| {
            let mut root = &node.id;
            // Bounded: a stored cycle of parents must not hang the projection.
            for _ in 0..=lh_core::MAX_NODE_DEPTH {
                let Some(parent) = parents.get(root) else {
                    break;
                };
                root = parent;
            }
            (&node.id, root)
        })
        .collect()
}

/// `measure` answers the ranges of frames that hug or are instances themselves, given their ids.
pub(super) fn width_variants(
    document: &Document,
    viewport: f32,
    measure: impl FnOnce(&HashSet<Id>) -> HashMap<Id, Option<Id>>,
) -> WidthVariants {
    let breakpoints = &document.manifest.breakpoints;
    let sets = lh_core::component_sets::sets_for_values(document);
    if breakpoints.is_empty() || sets.iter().all(|set| set.width_axis.is_none()) {
        return WidthVariants::default();
    }
    let frames = frames_of(document);
    let nodes: HashMap<&Id, &Node> = document
        .manifest
        .pages
        .iter()
        .flat_map(|page| &page.nodes)
        .map(|node| (&node.id, node))
        .collect();
    let with_instances: HashSet<&Id> = nodes
        .values()
        .filter(|node| node.kind == NodeKind::Instance)
        .filter_map(|node| frames.get(&node.id).copied())
        .collect();
    let mut found = WidthVariants::default();
    let mut unmeasured = HashSet::new();
    for id in with_instances {
        let Some(frame) = nodes.get(id) else {
            continue;
        };
        let width = if frame.kind == NodeKind::Instance {
            None
        } else {
            lh_layout::base_frame_width(frame, viewport)
        };
        match width {
            Some(width) => {
                let range = active_range(breakpoints, width).map(|range| range.id.clone());
                found.ranges.insert(id.clone(), range);
            }
            None => {
                unmeasured.insert(id.clone());
            }
        }
    }
    if !unmeasured.is_empty() {
        found.ranges.extend(measure(&unmeasured));
    }
    for page in &document.manifest.pages {
        for node in &page.nodes {
            let Some(range) = frames
                .get(&node.id)
                .and_then(|frame| found.ranges.get(*frame))
                .and_then(Option::as_ref)
                .and_then(|id| breakpoints.iter().find(|range| &range.id == id))
            else {
                continue;
            };
            found
                .range_names
                .insert(node.id.clone(), range.name.clone());
            if node.kind != NodeKind::Instance {
                continue;
            }
            let content: Vec<&Node> = node
                .children
                .iter()
                .filter_map(|id| nodes.get(id).copied())
                .collect();
            if let Some(switch) =
                lh_core::component_sets::width_switch(document, &sets, node, &range.name, &content)
            {
                found.switched.insert(node.id.clone(), switch.node);
                found.slots.extend(switch.slots);
            }
        }
    }
    found
}
