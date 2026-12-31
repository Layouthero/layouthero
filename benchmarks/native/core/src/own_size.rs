//! An instance's own size (`components.sizing.1`): for each side, whether the instance says how
//! large it is, fixed or by content, whatever its component says. Without the field a side follows
//! the component, as before. The TypeScript twin is `packages/core/src/ownSize.ts`.

use crate::layout_item::SizeRel;
use crate::width_overrides::{
    WidthOverride, WidthOverrideSet, clear_override_values, set_override_values,
};
use crate::{Id, Node, NodeKind, SizeMode, ValidationError};

pub const OWN_SIZE_FEATURE: &str = "components.sizing.1";

/// Whether the instance says the size of this side itself (0: width, 1: height).
#[must_use]
pub fn owns_side(node: &Node, axis: usize) -> bool {
    node.own_size.is_some_and(|sides| sides[axis])
}

/// `skip_serializing_if` of [`Node::own_size`]: two sides that follow are never written.
#[must_use]
#[allow(clippy::trivially_copy_pass_by_ref)] // serde passes a reference
pub fn follows_both(value: &Option<[bool; 2]>) -> bool {
    value.is_none_or(|sides| !sides[0] && !sides[1])
}

pub fn validate_own_size(node: &Node) -> Result<(), ValidationError> {
    if follows_both(&node.own_size) || node.kind == NodeKind::Instance {
        return Ok(());
    }
    Err(ValidationError::InvalidFormat(format!(
        "node {}: own_size is for instances",
        node.id
    )))
}

/// The size modes of an instance as it is seen. Whether a side takes the free room of the frame
/// around it belongs to the place, so the instance decides it, as it does for a side of its own.
/// Another side is as large as the component says: fixed, or its content.
#[must_use]
pub fn instance_size_mode(template: (SizeMode, SizeMode), instance: &Node) -> (SizeMode, SizeMode) {
    let side = |axis: usize, template: SizeMode, own: SizeMode| {
        if owns_side(instance, axis) || template == SizeMode::Fill || own == SizeMode::Fill {
            own
        } else {
            template
        }
    };
    (
        side(0, template.0, instance.size_mode.0),
        side(1, template.1, instance.size_mode.1),
    )
}

/// The percent sizes of an instance as it is seen: what it says itself, side by side. A side it
/// says nothing about takes the component's percent, unless the instance has a size of its own
/// there or takes the free room of its frame.
#[must_use]
pub fn instance_size_rel(template: Option<SizeRel>, instance: &Node) -> Option<SizeRel> {
    let follows =
        |axis: usize, mode: SizeMode| !owns_side(instance, axis) && mode != SizeMode::Fill;
    let own = instance.size_rel;
    let width = own.and_then(|rel| rel.width).or_else(|| {
        template
            .filter(|_| follows(0, instance.size_mode.0))
            .and_then(|rel| rel.width)
    });
    let height = own.and_then(|rel| rel.height).or_else(|| {
        template
            .filter(|_| follows(1, instance.size_mode.1))
            .and_then(|rel| rel.height)
    });
    (width.is_some() || height.is_some()).then_some(SizeRel { width, height })
}

/// The per-width values a component's root gives to an instance of it: a range does not change the
/// size or the mode of a side that is the instance's own. Its limits and the other side stay the
/// component's.
pub fn keep_own_sides(overrides: &mut Vec<WidthOverride>, instance: &Node) {
    let (width, height) = (owns_side(instance, 0), owns_side(instance, 1));
    if !width && !height {
        return;
    }
    for entry in overrides.iter_mut() {
        if let Some(modes) = entry.set.size_mode.as_mut() {
            if width {
                modes.0 = instance.size_mode.0;
            }
            if height {
                modes.1 = instance.size_mode.1;
            }
        }
        if let Some(size) = entry.set.size.as_mut() {
            if width {
                size.width = None;
            }
            if height {
                size.height = None;
            }
        }
        if entry
            .set
            .size
            .as_ref()
            .is_some_and(|size| size.width.is_none() && size.height.is_none())
        {
            entry.set.size = None;
        }
    }
    overrides.retain(|entry| entry.set != WidthOverrideSet::default());
}

/// Per-width values that belong to the place of an instance: its component's own say nothing about
/// them.
const OF_THE_PLACE: [&str; 6] = [
    "visible",
    "size",
    "placement",
    "grid_span",
    "grid_cell",
    "size_rel",
];

/// The per-width values of an instance as it is seen, for the picture and for the layer that takes
/// its place when it is detached: those of the component's root, without what the place decides,
/// and the instance's own on top.
#[must_use]
pub fn instance_root_overrides(template: &Node, instance: &Node) -> Vec<WidthOverride> {
    let mut merged = template.width_overrides.clone();
    let ranges: Vec<Id> = merged.iter().flat_map(|o| o.range_ids.clone()).collect();
    clear_override_values(&mut merged, &ranges, Some(&OF_THE_PLACE.map(String::from)));
    keep_own_sides(&mut merged, instance);
    for entry in &instance.width_overrides {
        set_override_values(&mut merged, &entry.range_ids, &entry.set);
    }
    shown_where_both_are(&mut merged, template, instance);
    merged
}

/// At a width the copy is shown when its own layer and the main layer of the component both are.
fn shown_where_both_are(merged: &mut Vec<WidthOverride>, template: &Node, instance: &Node) {
    let said = |node: &Node, range: &Id| {
        node.width_overrides
            .iter()
            .filter(|entry| entry.range_ids.contains(range))
            .find_map(|entry| entry.set.visible)
            .unwrap_or(node.visible)
    };
    let ranges: Vec<Id> = template
        .width_overrides
        .iter()
        .chain(&instance.width_overrides)
        .filter(|entry| entry.set.visible.is_some())
        .flat_map(|entry| entry.range_ids.clone())
        .collect();
    for range in ranges {
        let shown = said(template, &range) && said(instance, &range);
        let one = std::slice::from_ref(&range);
        if shown == (template.visible && instance.visible) {
            clear_override_values(merged, one, Some(&["visible".to_string()]));
        } else {
            let set = WidthOverrideSet {
                visible: Some(shown),
                ..WidthOverrideSet::default()
            };
            set_override_values(merged, one, &set);
        }
    }
}
