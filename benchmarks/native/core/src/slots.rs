//! V5-F10 (0.3.5): slots that have an id. Mirrors `slots.ts`.
//!
//! A slot without an id behaves as it did before: its content is drawn after the layers of the
//! component, and its limits refuse a document. A slot with an id draws its content inside its
//! frame, and its limits are rules for new content: what is already there stays and is marked.

use std::collections::{BTreeMap, BTreeSet, HashSet};

use serde::{Deserialize, Serialize};

use crate::{Component, ComponentSlot, Document, Id, Node, NodeKind};

pub const COMPONENT_SLOTS_2_FEATURE: &str = "components.slots.2";
pub const MAX_SLOTS: usize = 8;
pub const MAX_SLOT_LIMIT: u32 = 200;
pub const MAX_SLOT_NAME: usize = 64;
pub const MAX_SLOT_DESCRIPTION: usize = 1000;
pub const MAX_SLOT_PREFERRED: usize = 50;
pub const MAX_SLOT_ALLOWED: usize = 100;

/// The form of the id of a slot, and of the `slot` of a layer.
#[must_use]
pub fn is_slot_id(value: &str) -> bool {
    (1..=64).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

#[must_use]
pub fn slots_of(component: &Component) -> &[ComponentSlot] {
    component.slots.as_deref().unwrap_or(&[])
}

#[must_use]
pub fn has_slot_ids(component: &Component) -> bool {
    slots_of(component).iter().any(|slot| slot.id.is_some())
}

pub(crate) fn component_uses_slot_ids(component: &Component) -> bool {
    slots_of(component)
        .iter()
        .any(|slot| slot.id.is_some() || slot.description.is_some() || slot.preferred.is_some())
}

pub(crate) const fn node_has_slot(node: &Node) -> bool {
    node.slot.is_some()
}

/// What is wrong with the slots of a component by the rules of this release.
#[must_use]
pub fn slot_definition_issue(component: &Component) -> Option<String> {
    let slots = slots_of(component);
    let at = format!("component {}", component.id);
    if slots.len() > 1 && slots.iter().any(|slot| slot.id.is_none()) {
        return Some(format!(
            "{at} declares {} slots; at most one content slot per component is supported, unless every one of them has an id",
            slots.len()
        ));
    }
    if slots.len() > MAX_SLOTS {
        return Some(format!(
            "{at} declares {} slots; at most {MAX_SLOTS}",
            slots.len()
        ));
    }
    let mut ids = HashSet::new();
    let hosts: HashSet<&Id> = slots.iter().map(|slot| &slot.node_id).collect();
    let by_id: BTreeMap<&Id, &Node> = component
        .nodes
        .iter()
        .map(|node| (&node.id, node))
        .collect();
    for (index, slot) in slots.iter().enumerate() {
        let at_slot = format!("{at} slot '{}'", slot.name);
        let Some(id) = &slot.id else {
            if slot.description.is_some() || slot.preferred.is_some() {
                return Some(format!(
                    "{at_slot} needs an id for a description or preferred components"
                ));
            }
            continue;
        };
        if !is_slot_id(id) {
            return Some(format!(
                "{at_slot} has an id that is not 1 to 64 letters, digits, '_' or '-'"
            ));
        }
        if !ids.insert(id.as_str()) {
            return Some(format!("{at} has the slot id '{id}' twice"));
        }
        if slot.name.chars().count() > MAX_SLOT_NAME {
            return Some(format!(
                "{at_slot} has a name of more than {MAX_SLOT_NAME} characters"
            ));
        }
        if slot
            .description
            .as_ref()
            .is_some_and(|text| text.chars().count() > MAX_SLOT_DESCRIPTION)
        {
            return Some(format!(
                "{at_slot} needs a description of up to {MAX_SLOT_DESCRIPTION} characters"
            ));
        }
        if slot.preferred.as_ref().map_or(0, Vec::len) > MAX_SLOT_PREFERRED {
            return Some(format!(
                "{at_slot} has more than {MAX_SLOT_PREFERRED} preferred components"
            ));
        }
        if slot.allowed_components.as_ref().map_or(0, Vec::len) > MAX_SLOT_ALLOWED {
            return Some(format!(
                "{at_slot} allows more than {MAX_SLOT_ALLOWED} components"
            ));
        }
        if slot.min.unwrap_or(0) > MAX_SLOT_LIMIT || slot.max.unwrap_or(0) > MAX_SLOT_LIMIT {
            return Some(format!("{at_slot}: a limit is at most {MAX_SLOT_LIMIT}"));
        }
        let Some(host) = by_id.get(&slot.node_id) else {
            continue;
        };
        if !matches!(host.kind, NodeKind::Frame | NodeKind::Group) {
            return Some(format!(
                "{at_slot} needs a frame or a group, not a {} layer",
                kind_name(host.kind)
            ));
        }
        let mut seen = HashSet::new();
        let mut parent = host.parent_id.as_ref();
        while let Some(id) = parent
            && seen.insert(id)
        {
            if hosts.contains(id) {
                return Some(format!("{at_slot} is inside another slot frame"));
            }
            parent = by_id.get(id).and_then(|node| node.parent_id.as_ref());
        }
        if slots
            .iter()
            .enumerate()
            .any(|(other, item)| other != index && item.node_id == slot.node_id)
        {
            return Some(format!("{at_slot} is on the same frame as another slot"));
        }
    }
    None
}

/// The name of a kind, as it is written in a file.
#[must_use]
pub const fn kind_name(kind: NodeKind) -> &'static str {
    match kind {
        NodeKind::Frame => "frame",
        NodeKind::Group => "group",
        NodeKind::Rect => "rect",
        NodeKind::Ellipse => "ellipse",
        NodeKind::Text => "text",
        NodeKind::Image => "image",
        NodeKind::Instance => "instance",
    }
}

/// Which slot a layer of content is in: the one it names, else the first.
#[must_use]
pub fn slot_index_of(slots: &[ComponentSlot], key: Option<&str>) -> usize {
    key.and_then(|key| {
        slots
            .iter()
            .position(|slot| slot.id.as_deref() == Some(key))
    })
    .unwrap_or(0)
}

/// What `slot` of a layer says when it is in the slot at `index`: nothing in the first.
#[must_use]
pub fn slot_key(slots: &[ComponentSlot], index: usize) -> Option<String> {
    if index == 0 {
        return None;
    }
    slots.get(index).and_then(|slot| slot.id.clone())
}

/// The content of each slot, in the order of the slots; the layers keep their order.
#[must_use]
pub fn content_by_slot<'a>(slots: &[ComponentSlot], content: &[&'a Node]) -> Vec<Vec<&'a Node>> {
    let mut out: Vec<Vec<&Node>> = slots.iter().map(|_| Vec::new()).collect();
    for &layer in content {
        if let Some(list) = out.get_mut(slot_index_of(slots, layer.slot.as_deref())) {
            list.push(layer);
        }
    }
    out
}

/// Where an instance draws its content, and which example layers it leaves out for it.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct SlotPlacement {
    /// The example layers of the slots that have content, by their id inside the component.
    pub hidden: BTreeSet<String>,
    /// The content that is drawn inside a slot frame, by the id of the frame inside the component.
    /// The rest stays at the root.
    pub into: BTreeMap<String, Vec<Id>>,
}

/// Where `content`, the layers an instance holds, is drawn in `component`.
#[must_use]
pub fn slot_placement(component: &Component, content: &[&Node]) -> SlotPlacement {
    let mut out = SlotPlacement::default();
    let slots = slots_of(component);
    if content.is_empty() || slots.is_empty() {
        return out;
    }
    let by_id: BTreeMap<&Id, &Node> = component
        .nodes
        .iter()
        .map(|node| (&node.id, node))
        .collect();
    for (slot, layers) in slots.iter().zip(content_by_slot(slots, content)) {
        if layers.is_empty() {
            continue;
        }
        let Some(host) = by_id.get(&slot.node_id) else {
            continue;
        };
        let mut stack: Vec<&Id> = host.children.iter().collect();
        while let Some(id) = stack.pop() {
            if out.hidden.insert(id.as_str().to_string())
                && let Some(node) = by_id.get(id)
            {
                stack.extend(node.children.iter());
            }
        }
        if slot.id.is_some() && slot.node_id != component.root_node_id {
            out.into.insert(
                slot.node_id.as_str().to_string(),
                layers.iter().map(|layer| layer.id.clone()).collect(),
            );
        }
    }
    out
}

/// 'Buy', 'Save' and 1 hidden layer: what is hidden is counted, not named.
#[must_use]
pub fn layer_names(layers: &[&Node]) -> String {
    let mut shown: Vec<String> = layers
        .iter()
        .filter(|layer| layer.visible)
        .map(|layer| format!("'{}'", layer.name))
        .collect();
    let hidden = layers.len() - shown.len();
    if hidden > 0 {
        shown.push(format!(
            "{hidden} hidden {}",
            if hidden == 1 { "layer" } else { "layers" }
        ));
    }
    match shown.split_last() {
        None => "nothing".to_string(),
        Some((last, [])) => last.clone(),
        Some((last, rest)) => format!("{} and {last}", rest.join(", ")),
    }
}

/// Whether a slot takes a layer of this kind, and an instance of its component.
#[must_use]
pub fn slot_takes(slot: &ComponentSlot, layer: &Node) -> bool {
    if !slot.allowed_kinds.contains(&layer.kind) {
        return false;
    }
    if layer.kind != NodeKind::Instance {
        return true;
    }
    slot.allowed_components.as_ref().is_none_or(|allowed| {
        layer
            .component_ref
            .as_ref()
            .is_some_and(|id| allowed.contains(id))
    })
}

/// Why new content cannot go into a slot that has `existing`. The text names the slot, the limit
/// and what is in it, so that whoever reads it knows what to do.
#[must_use]
pub fn slot_add_issue(
    component: &Component,
    slot: &ComponentSlot,
    existing: &[&Node],
    added: &Node,
    components: &[Component],
) -> Option<String> {
    let at = format!("slot '{}' of '{}'", slot.name, component.name);
    let name_of = |id: Option<&Id>| {
        id.map_or_else(
            || "none".to_string(),
            |id| {
                components
                    .iter()
                    .find(|item| &item.id == id)
                    .map_or_else(|| id.as_str().to_string(), |item| item.name.clone())
            },
        )
    };
    if !slot.allowed_kinds.contains(&added.kind) {
        let taken: Vec<&str> = slot
            .allowed_kinds
            .iter()
            .map(|kind| kind_name(*kind))
            .collect();
        return Some(format!(
            "{at} does not take a {} layer; it takes {}",
            kind_name(added.kind),
            taken.join(", ")
        ));
    }
    if !slot_takes(slot, added) {
        let taken: Vec<String> = slot
            .allowed_components
            .iter()
            .flatten()
            .map(|id| format!("'{}'", name_of(Some(id))))
            .collect();
        let taken = if taken.is_empty() {
            "no component".to_string()
        } else {
            taken.join(", ")
        };
        return Some(format!(
            "{at} does not take the component '{}'; it takes {taken}",
            name_of(added.component_ref.as_ref())
        ));
    }
    if let Some(max) = slot.max
        && existing.len() >= max as usize
    {
        return Some(format!(
            "{at} holds at most {max}; it has {}",
            layer_names(existing)
        ));
    }
    None
}

/// What is not as the slot asks. Nothing is refused for it: the slot is marked.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SlotMarks {
    /// How many layers there are over the maximum.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub over: Option<usize>,
    /// The layers of a kind or component that the slot does not take.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub not_allowed: Vec<Id>,
    /// How many layers the minimum still asks for.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub needs: Option<usize>,
}

/// The component whose slots apply to an instance: the one it is drawn with. Under a pin a slot
/// without an id is still checked against the component as it is, as before.
#[must_use]
pub fn slot_component<'a>(document: &'a Document, id: &Id) -> Option<&'a Component> {
    let current = document.components.iter().find(|item| &item.id == id);
    match crate::component_sets::component_in_use(document, id) {
        Some(used) if has_slot_ids(used) || current.is_none() => Some(used),
        _ => current,
    }
}

/// The marks of every slot of an instance that has an id, by the name of the slot.
#[must_use]
pub fn slot_marks(document: &Document, instance: &Node) -> Vec<(String, SlotMarks)> {
    let Some(component) = instance
        .component_ref
        .as_ref()
        .and_then(|id| slot_component(document, id))
    else {
        return Vec::new();
    };
    let slots = slots_of(component);
    let all: BTreeMap<&Id, &Node> = document
        .manifest
        .pages
        .iter()
        .flat_map(|page| &page.nodes)
        .chain(document.components.iter().flat_map(|item| &item.nodes))
        .map(|node| (&node.id, node))
        .collect();
    let content: Vec<&Node> = instance
        .children
        .iter()
        .filter_map(|id| all.get(id).copied())
        .collect();
    slots
        .iter()
        .zip(content_by_slot(slots, &content))
        .map(|(slot, layers)| {
            let mut marks = SlotMarks::default();
            if slot.id.is_none() {
                return (slot.name.clone(), marks);
            }
            let example = component
                .nodes
                .iter()
                .find(|node| node.id == slot.node_id)
                .map_or(0, |host| host.children.len());
            let shown = if layers.is_empty() {
                example
            } else {
                layers.len()
            };
            marks.over = slot
                .max
                .and_then(|max| layers.len().checked_sub(max as usize))
                .filter(|over| *over > 0);
            marks.not_allowed = layers
                .iter()
                .filter(|layer| !slot_takes(slot, layer))
                .map(|layer| layer.id.clone())
                .collect();
            marks.needs = slot
                .min
                .and_then(|min| (min as usize).checked_sub(shown))
                .filter(|needs| *needs > 0);
            (slot.name.clone(), marks)
        })
        .collect()
}

/// A change of the `slot` of a layer of content; `None` takes the field away.
pub type SlotRekey = (Id, Option<String>);

/// Where content goes when the component it is drawn with changes under it: another pin. Unlike
/// `carry_slot_content` it never refuses. A layer goes to the slot with the same id, else the same
/// name; with no such slot it names the one it was in, so that it is there again when that
/// component is back.
#[must_use]
pub fn follow_slots(from: &Component, to: &Component, content: &[&Node]) -> Vec<SlotRekey> {
    let source = slots_of(from);
    let target = slots_of(to);
    // The same slots in the same order: every layer already says where it is.
    if source.is_empty()
        || target.is_empty()
        || source
            .iter()
            .map(|slot| &slot.id)
            .eq(target.iter().map(|slot| &slot.id))
    {
        return Vec::new();
    }
    content
        .iter()
        .filter_map(|layer| {
            let key = layer.slot.as_ref();
            // A key that `from` does not know is one that was remembered before.
            let slot = match key {
                None => source.first(),
                Some(key) => source.iter().find(|item| item.id.as_ref() == Some(key)),
            };
            let id = slot.map_or(key, |slot| slot.id.as_ref());
            let at = id
                .and_then(|id| target.iter().position(|item| item.id.as_ref() == Some(id)))
                .or_else(|| {
                    slot.and_then(|slot| target.iter().position(|item| item.name == slot.name))
                });
            let next = at.map_or_else(|| id.cloned(), |at| slot_key(target, at));
            (next.as_ref() != key).then(|| (layer.id.clone(), next))
        })
        .collect()
}

fn rekeyed(slots: &[ComponentSlot], layers: &[&Node], index: usize) -> Vec<SlotRekey> {
    let next = slot_key(slots, index);
    layers
        .iter()
        .filter(|layer| layer.slot != next)
        .map(|layer| (layer.id.clone(), next.clone()))
        .collect()
}

/// Where the content of an instance goes when it changes from `from` to `to`: each slot's content
/// to the slot with the same id, else the same name.
///
/// # Errors
/// There is no such slot: the change is refused, so that nothing is lost.
pub fn carry_slot_content(
    from: &Component,
    to: &Component,
    content: &[&Node],
) -> Result<Vec<SlotRekey>, String> {
    let mut keys = Vec::new();
    if content.is_empty() {
        return Ok(keys);
    }
    let source = slots_of(from);
    let target = slots_of(to);
    if target.is_empty() {
        return Err(format!(
            "it has no slot, and {} are in one",
            layer_names(content)
        ));
    }
    // Two components from before this release have one slot each, whatever it is called.
    if !has_slot_ids(from) && !has_slot_ids(to) {
        return Ok(keys);
    }
    let groups = content_by_slot(if source.is_empty() { target } else { source }, content);
    for (index, layers) in groups.iter().enumerate() {
        if layers.is_empty() {
            continue;
        }
        let slot = source.get(index).unwrap_or(&target[0]);
        let at = slot
            .id
            .as_ref()
            .and_then(|id| {
                target
                    .iter()
                    .position(|other| other.id.as_ref() == Some(id))
            })
            .or_else(|| target.iter().position(|other| other.name == slot.name));
        let Some(at) = at else {
            return Err(format!(
                "it has no slot '{}', which holds {}; move or remove them first",
                slot.name,
                layer_names(layers)
            ));
        };
        keys.extend(rekeyed(target, layers, at));
    }
    Ok(keys)
}

/// What a change of the slots does to the content of one instance.
#[derive(Debug, Default)]
pub struct SlotChange<'a> {
    /// The content of slots that are gone, with the slot it was in.
    pub gone: Vec<(&'a ComponentSlot, Vec<&'a Node>)>,
    /// Content that changes from the end of the component to a frame of it, or back.
    pub moved: Vec<&'a Node>,
    pub keys: Vec<SlotRekey>,
}

/// The slot of `after` that stands for `slot` of `before`.
fn same_slot(slot: &ComponentSlot, before: &Component, after: &Component) -> Option<usize> {
    let slots = slots_of(after);
    if let Some(id) = &slot.id {
        return slots.iter().position(|other| other.id.as_ref() == Some(id));
    }
    // A slot from before this release is the only one, so a rename of it, or a new frame, keeps
    // its content.
    if slots_of(before).len() == 1 && slots.len() == 1 {
        return Some(0);
    }
    slots
        .iter()
        .position(|other| other.node_id == slot.node_id)
        .or_else(|| slots.iter().position(|other| other.name == slot.name))
}

/// Where the content of a slot is drawn: in its frame when it has an id, else at the root.
fn drawn_in<'a>(component: &'a Component, slot: &'a ComponentSlot) -> &'a Id {
    if slot.id.is_some() {
        &slot.node_id
    } else {
        &component.root_node_id
    }
}

/// What a change of the slots, or of the layers under them, does to the content of one instance.
#[must_use]
pub fn plan_slot_content<'a>(
    before: &'a Component,
    after: &Component,
    content: &[&'a Node],
) -> SlotChange<'a> {
    let mut out = SlotChange::default();
    let slots = slots_of(before);
    if content.is_empty() || slots.is_empty() {
        return out;
    }
    for (slot, layers) in slots.iter().zip(content_by_slot(slots, content)) {
        if layers.is_empty() {
            continue;
        }
        let next = same_slot(slot, before, after)
            .map(|at| (at, &slots_of(after)[at]))
            .filter(|(_, next)| after.nodes.iter().any(|node| node.id == next.node_id));
        let Some((at, next)) = next else {
            out.gone.push((slot, layers));
            continue;
        };
        // Between the end of the component and a frame of it, the content changes its place.
        if slot.id.is_some() != next.id.is_some() && drawn_in(before, slot) != drawn_in(after, next)
        {
            out.moved.extend(layers.iter().copied());
        }
        out.keys.extend(rekeyed(slots_of(after), &layers, at));
    }
    out
}

/// The sum of the positions from the root of the component down to `id`: where a slot frame is
/// drawn.
#[must_use]
pub fn frame_offset(component: &Component, id: &Id) -> (f32, f32) {
    let node_of = |id: &Id| component.nodes.iter().find(|node| &node.id == id);
    let (mut x, mut y) = (0.0, 0.0);
    let mut seen = HashSet::new();
    let mut next = node_of(id);
    while let Some(node) = next
        && node.id != component.root_node_id
        && seen.insert(&node.id)
    {
        x += node.geometry.x;
        y += node.geometry.y;
        next = node.parent_id.as_ref().and_then(node_of);
    }
    (x, y)
}
