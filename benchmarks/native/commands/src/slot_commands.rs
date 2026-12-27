//! V5-F10 (0.3.5): what commands do about slots. Mirrors `slotCommands.ts`.

use std::collections::{HashMap, HashSet};

use lh_core::component_sets::component_in_use;
use lh_core::components::resolve_instance;
use lh_core::slots::{
    SlotRekey, content_by_slot, follow_slots, frame_offset, has_slot_ids, layer_names,
    plan_slot_content, slot_add_issue, slot_component, slot_index_of, slot_key, slots_of,
};
use lh_core::{
    Component, Document, Id, Node, NodeKind, TokenBindingProperty, effective_artwork_theme,
};

/// A layer goes into an instance, or from one of its slots to another: it gets its `slot`, and new
/// content has to fit. `stays` is content that is not new: what comes with a copy of its instance,
/// or a change of order in its slot.
///
/// `added` is changed only when it can go. A slot without an id is checked with the document, after
/// the whole batch, as before.
///
/// # Errors
/// Why it cannot go there.
pub(crate) fn place_in_slot(
    doc: &Document,
    instance: &Node,
    existing: &[&Node],
    added: &mut Node,
    asked: Option<&str>,
    stays: bool,
) -> Result<(), String> {
    let Some(component) = instance
        .component_ref
        .as_ref()
        .and_then(|id| slot_component(doc, id))
    else {
        return Ok(());
    };
    let slots = slots_of(component);
    let unknown = |asked: &str| {
        let named: Vec<String> = slots
            .iter()
            .filter_map(|slot| slot.id.as_ref().map(|id| format!("'{}' ({id})", slot.name)))
            .collect();
        let has = if named.is_empty() {
            String::new()
        } else {
            format!("; it has {}", named.join(", "))
        };
        format!("component '{}' has no slot '{asked}'{has}", component.name)
    };
    if !has_slot_ids(component) {
        if let Some(asked) = asked
            && !stays
        {
            return Err(unknown(asked));
        }
        added.slot = None;
        return Ok(());
    }
    if stays {
        return Ok(());
    }
    if let Some(asked) = asked
        && !slots.iter().any(|slot| slot.id.as_deref() == Some(asked))
    {
        return Err(unknown(asked));
    }
    let index = slot_index_of(slots, asked);
    let in_slot = content_by_slot(slots, existing);
    if let Some(issue) = slot_add_issue(
        component,
        &slots[index],
        &in_slot[index],
        added,
        &doc.components,
    ) {
        return Err(issue);
    }
    added.slot = slot_key(slots, index);
    Ok(())
}

/// Whether moving `node` within its instance changes only its place among the content of its slot.
pub(crate) fn same_slot_of(doc: &Document, instance: &Node, node: &Node, asked: &str) -> bool {
    let slots = instance
        .component_ref
        .as_ref()
        .and_then(|id| slot_component(doc, id))
        .map_or(&[][..], slots_of);
    slots.iter().any(|slot| slot.id.as_deref() == Some(asked))
        && slot_index_of(slots, node.slot.as_deref()) == slot_index_of(slots, Some(asked))
}

/// Runs `change`, which changes which components are drawn, and takes the content of the instances
/// on the pages along: each layer goes to the slot that stands for its own. Returns the layers that
/// say another slot now.
pub(crate) fn following_slots(doc: &mut Document, change: impl FnOnce(&mut Document)) -> Vec<Id> {
    let mut drawn: HashMap<Id, Option<Component>> = HashMap::new();
    let mut filled: Vec<(usize, Id, Vec<Id>)> = Vec::new();
    for (page, nodes) in doc.manifest.pages.iter().map(|p| &p.nodes).enumerate() {
        for node in nodes {
            let Some(reference) = node.component_ref.as_ref() else {
                continue;
            };
            if node.kind != NodeKind::Instance || node.children.is_empty() {
                continue;
            }
            drawn
                .entry(reference.clone())
                .or_insert_with(|| slot_component(doc, reference).cloned());
            filled.push((page, reference.clone(), node.children.clone()));
        }
    }
    change(doc);
    let mut changed = Vec::new();
    for (page, reference, children) in filled {
        let Some(Some(from)) = drawn.get(&reference) else {
            continue;
        };
        let Some(to) = slot_component(doc, &reference) else {
            continue;
        };
        let nodes = &doc.manifest.pages[page].nodes;
        let content: Vec<&Node> = children
            .iter()
            .filter_map(|id| nodes.iter().find(|node| &node.id == id))
            .collect();
        let keys = follow_slots(from, to, &content);
        apply_slot_keys(&mut doc.manifest.pages[page].nodes, &keys);
        changed.extend(keys.into_iter().map(|(id, _)| id));
    }
    changed
}

/// Where the layers of one instance are.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Holder {
    Page(usize),
    Component(usize),
}

impl Holder {
    fn nodes(self, doc: &Document) -> &[Node] {
        match self {
            Self::Page(index) => &doc.manifest.pages[index].nodes,
            Self::Component(index) => &doc.components[index].nodes,
        }
    }

    fn nodes_mut(self, doc: &mut Document) -> &mut Vec<Node> {
        match self {
            Self::Page(index) => &mut doc.manifest.pages[index].nodes,
            Self::Component(index) => &mut doc.components[index].nodes,
        }
    }
}

/// The content of a slot that is gone.
#[derive(Debug)]
pub(crate) struct GoneSlot {
    /// Where the slot was drawn, from the corner of the instance.
    offset: (f32, f32),
    /// The layer of the component that the content was drawn in.
    frame: Id,
    pub(crate) layers: Vec<Id>,
}

#[derive(Debug)]
pub(crate) struct SettlePlace {
    pub(crate) holder: Holder,
    pub(crate) instance: Id,
    pub(crate) instance_name: String,
    pub(crate) gone: Vec<GoneSlot>,
    pub(crate) moved: Vec<Id>,
    pub(crate) keys: Vec<SlotRekey>,
}

/// What a change of a component from `before` to the component now in `doc` does to the content of
/// its instances. Under a pin that draws the release, the content belongs to the release and is
/// left alone.
///
/// # Errors
/// Something would go or move, and `confirmed` does not say that it may.
pub(crate) fn plan_slot_settle(
    doc: &Document,
    before: &Component,
    confirmed: bool,
    keep: bool,
) -> Result<Vec<SettlePlace>, String> {
    let mut places = Vec::new();
    let Some(after) = doc.components.iter().find(|item| item.id == before.id) else {
        return Ok(places);
    };
    if !component_in_use(doc, &before.id).is_some_and(|used| std::ptr::eq(used, after)) {
        return Ok(places);
    }
    let holders = (0..doc.manifest.pages.len())
        .map(Holder::Page)
        .chain((0..doc.components.len()).map(Holder::Component));
    let mut parts = Vec::new();
    for holder in holders {
        let nodes = holder.nodes(doc);
        let mut by_id: Option<HashMap<&Id, &Node>> = None;
        for instance in nodes {
            if instance.kind != NodeKind::Instance
                || instance.component_ref.as_ref() != Some(&before.id)
                || instance.children.is_empty()
            {
                continue;
            }
            let by_id =
                by_id.get_or_insert_with(|| nodes.iter().map(|node| (&node.id, node)).collect());
            let content: Vec<&Node> = instance
                .children
                .iter()
                .filter_map(|id| by_id.get(id).copied())
                .collect();
            let plan = plan_slot_content(before, after, &content);
            if plan.gone.is_empty() && plan.moved.is_empty() && plan.keys.is_empty() {
                continue;
            }
            if !keep {
                for (slot, layers) in &plan.gone {
                    parts.push(format!(
                        "'{}' loses {} in slot '{}'",
                        instance.name,
                        layer_names(layers),
                        slot.name
                    ));
                }
            }
            if !plan.moved.is_empty() {
                parts.push(format!(
                    "in '{}' {} move into the slot frame",
                    instance.name,
                    layer_names(&plan.moved)
                ));
            }
            places.push(SettlePlace {
                holder,
                instance: instance.id.clone(),
                instance_name: instance.name.clone(),
                gone: plan
                    .gone
                    .iter()
                    .map(|(slot, layers)| GoneSlot {
                        offset: if slot.id.is_none() {
                            (0.0, 0.0)
                        } else {
                            frame_offset(before, &slot.node_id)
                        },
                        frame: if slot.id.is_none() {
                            before.root_node_id.clone()
                        } else {
                            slot.node_id.clone()
                        },
                        layers: layers.iter().map(|layer| layer.id.clone()).collect(),
                    })
                    .collect(),
                moved: plan.moved.iter().map(|layer| layer.id.clone()).collect(),
                keys: plan.keys,
            });
        }
    }
    if confirmed || parts.is_empty() {
        return Ok(places);
    }
    Err(format!(
        "Changing the slots of '{}' changes what is in its instances: {}; confirm to go on",
        after.name,
        parts.join("; ")
    ))
}

/// Writes the changes of `slot` that a change of component or slots asks for.
pub(crate) fn apply_slot_keys(nodes: &mut [Node], keys: &[SlotRekey]) {
    for (id, slot) in keys {
        if let Some(layer) = nodes.iter_mut().find(|node| &node.id == id) {
            layer.slot.clone_from(slot);
        }
    }
}

/// Whether the instance drew the layer `id` of its component: neither it nor a layer around it was
/// hidden.
fn drawn_in(doc: &Document, before: &Component, instance: &Node) -> impl Fn(&Id) -> bool + use<> {
    let mut with_before = doc.clone();
    if let Some(item) = with_before
        .components
        .iter_mut()
        .find(|item| item.id == before.id)
    {
        item.clone_from(before);
    }
    let theme = effective_artwork_theme(&with_before);
    let drawn: HashMap<Id, (bool, Option<Id>)> = resolve_instance(&with_before, instance, theme)
        .resolved_nodes
        .into_iter()
        .map(|item| {
            (
                item.template_node_id,
                (item.node.visible, item.node.parent_id),
            )
        })
        .collect();
    move |id| {
        let mut seen = HashSet::new();
        let mut at = Some(id);
        while let Some(id) = at.filter(|id| seen.insert(*id)) {
            let Some((visible, parent)) = drawn.get(id) else {
                break;
            };
            if !visible {
                return false;
            }
            at = parent.as_ref();
        }
        true
    }
}

/// A layer that leaves an instance stays as hidden, and as private, as the instance had it.
fn keep_concealed(layer: &mut Node, instance: &Node, drawn: bool) {
    let visible = TokenBindingProperty::Visible;
    let variable = instance
        .token_bindings
        .as_ref()
        .and_then(|bindings| bindings.get(visible))
        .cloned();
    let own = layer
        .token_bindings
        .as_ref()
        .and_then(|bindings| bindings.get(visible));
    // Where the two say different variables, or nothing was drawn, hidden is the answer that shows
    // nothing new.
    let differ = matches!((&variable, own), (Some(a), Some(b)) if a != b);
    if !instance.visible || !drawn || differ {
        layer.visible = false;
        if let Some(bindings) = layer.token_bindings.as_mut() {
            bindings.set(visible, None);
        }
    } else if let Some(variable) = variable {
        layer
            .token_bindings
            .get_or_insert_default()
            .set(visible, Some(variable));
    }
    if instance.semantic_role.as_deref() == Some("private") {
        layer.semantic_role.clone_from(&instance.semantic_role);
    }
}

/// The content of slots that are gone, next to its instance and where it was drawn.
///
/// # Errors
/// The instance is the root of a component: nothing can stand next to it.
pub(crate) fn keep_beside(
    doc: &mut Document,
    before: &Component,
    place: &SettlePlace,
) -> Result<(), String> {
    let refused = || {
        format!(
            "'{}' is the root of a component, so its content cannot be kept beside it",
            place.instance_name
        )
    };
    let holder = place.holder;
    let Some(instance) = holder
        .nodes(doc)
        .iter()
        .find(|node| node.id == place.instance)
        .cloned()
    else {
        return Ok(());
    };
    let parent = instance
        .parent_id
        .as_ref()
        .filter(|id| holder.nodes(doc).iter().any(|node| &node.id == *id))
        .cloned();
    if parent.is_none() && matches!(holder, Holder::Component(_)) {
        return Err(refused());
    }
    let drawn = drawn_in(doc, before, &instance);
    let mut after = instance.id.clone();
    for slot in &place.gone {
        let shown = drawn(&slot.frame);
        for id in &slot.layers {
            let nodes = holder.nodes_mut(doc);
            if let Some(node) = nodes.iter_mut().find(|node| node.id == instance.id) {
                node.children.retain(|child| child != id);
            }
            if let Some(layer) = nodes.iter_mut().find(|node| &node.id == id) {
                layer.geometry.x += instance.geometry.x + slot.offset.0;
                layer.geometry.y += instance.geometry.y + slot.offset.1;
                layer.parent_id.clone_from(&parent);
                // Next to an instance that is content itself, the layer is content of the same slot.
                layer.slot.clone_from(&instance.slot);
                keep_concealed(layer, &instance, shown);
            }
            let list = match (&parent, holder) {
                (Some(parent), _) => holder
                    .nodes_mut(doc)
                    .iter_mut()
                    .find(|node| &node.id == parent)
                    .map(|node| &mut node.children),
                (None, Holder::Page(index)) => {
                    Some(&mut doc.manifest.pages[index].ordered_root_ids)
                }
                (None, Holder::Component(_)) => None,
            };
            if let Some(list) = list {
                let at = list
                    .iter()
                    .position(|item| item == &after)
                    .map_or(list.len(), |at| at + 1);
                list.insert(at, id.clone());
            }
            after = id.clone();
        }
    }
    Ok(())
}
