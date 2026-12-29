//! The page layers a component is made from, and what a change of its definition writes into them.
//! The link is not stored: it follows from the ids. Kept the same as `componentSource.ts`.

use std::collections::{HashMap, HashSet};

use serde_json::Value;

use crate::{Component, Document, Id, Node};

const MAX_ID: usize = crate::MAX_ID_LENGTH;
/// More than one, because a layer of an earlier copy can still be in use somewhere else.
const COPY_PREFIXES: [&str; 9] = [
    "src-", "src2-", "src3-", "src4-", "src5-", "src6-", "src7-", "src8-", "src9-",
];
/// What a new default can change on a layer.
const WRITTEN: [&str; 9] = [
    "text",
    "visible",
    "component_ref",
    "geometry",
    "token_bindings",
    "size_mode",
    "min",
    "max",
    "variant",
];
/// Where the source lies and what it is called on the page is not the component's matter.
const OF_THE_PAGE: [&str; 4] = ["name", "visible", "locked", "geometry"];

/// An id that is too long keeps its beginning and gets a mark of the whole.
fn fit(id: &str) -> String {
    let units: Vec<u16> = id.encode_utf16().collect();
    if units.len() <= MAX_ID {
        return id.to_string();
    }
    let step = |hash: u32, unit: u16| (hash ^ u32::from(unit)).wrapping_mul(0x0100_0193);
    let first = units.iter().copied().fold(0x811c_9dc5, step);
    let second = units.iter().rev().copied().fold(0x9dc5_811c, step);
    let mark = format!("-{first:08x}{second:08x}");
    format!("{}{mark}", crate::cut_id(id, MAX_ID - mark.len()))
}

/// Ids made elsewhere can begin alike, so only a UUID is shortened.
fn template_prefix(component_id: &str) -> String {
    let uuid = component_id.len() == 36
        && component_id.char_indices().all(|(at, c)| {
            if matches!(at, 8 | 13 | 18 | 23) {
                c == '-'
            } else {
                c.is_ascii_hexdigit()
            }
        });
    let start = if uuid {
        &component_id[..8]
    } else {
        component_id
    };
    format!("tpl-{start}-")
}

/// The id a page layer gets inside the component.
fn component_layer_id(component_id: &str, layer_id: &str) -> String {
    fit(&format!("{}{layer_id}", template_prefix(component_id)))
}

/// The component layer that `layer_id` is an editable copy of.
fn copied_from(component: &Component, layer_id: &str) -> Option<String> {
    let plain = COPY_PREFIXES
        .iter()
        .find_map(|prefix| layer_id.strip_prefix(prefix))
        .filter(|rest| !rest.is_empty())?;
    if component.nodes.iter().any(|node| node.id.as_str() == plain) {
        return Some(plain.to_string());
    }
    if crate::id_length(layer_id) != MAX_ID {
        return None;
    }
    component
        .nodes
        .iter()
        .map(|node| node.id.as_str())
        .find(|id| {
            COPY_PREFIXES
                .iter()
                .any(|prefix| fit(&format!("{prefix}{id}")) == layer_id)
        })
        .map(str::to_string)
}

/// The page and place of the layer that `component` is made from.
fn source_of(document: &Document, component: &Component) -> Option<(usize, usize)> {
    let mut order = Vec::new();
    let mut layers = HashMap::new();
    for (page, content) in document.manifest.pages.iter().enumerate() {
        for (at, node) in content.nodes.iter().enumerate() {
            order.push(node.id.as_str());
            layers.insert(node.id.as_str(), (page, at));
        }
    }
    let root = component.root_node_id.as_str();
    for prefix in COPY_PREFIXES {
        if let Some(found) = layers.get(fit(&format!("{prefix}{root}")).as_str()) {
            return Some(*found);
        }
    }
    let component_id = component.id.as_str();
    let rest = root.strip_prefix(template_prefix(component_id).as_str())?;
    if let Some(found) = layers.get(rest)
        && component_layer_id(component_id, rest) == root
    {
        return Some(*found);
    }
    if crate::id_length(root) != MAX_ID {
        return None;
    }
    order
        .iter()
        .find(|id| component_layer_id(component_id, id) == root)
        .and_then(|id| layers.get(id).copied())
}

/// The layer of the source that each layer of the component is made from: component id to place on
/// the page.
fn source_layers(component: &Component, nodes: &[Node], root: usize) -> HashMap<String, usize> {
    let at: HashMap<&str, usize> = nodes
        .iter()
        .enumerate()
        .map(|(place, node)| (node.id.as_str(), place))
        .collect();
    let mut layers = vec![root];
    let mut seen = HashSet::from([root]);
    let mut next = 0;
    while next < layers.len() {
        for child in &nodes[layers[next]].children {
            if let Some(&place) = at.get(child.as_str())
                && seen.insert(place)
            {
                layers.push(place);
            }
        }
        next += 1;
    }
    let mut ids: HashMap<usize, String> = HashMap::new();
    let mut taken = HashSet::new();
    let root_id = component.root_node_id.as_str().to_string();
    taken.insert(root_id.clone());
    ids.insert(root, root_id);
    for &place in &layers[1..] {
        if let Some(known) = copied_from(component, nodes[place].id.as_str())
            && taken.insert(known.clone())
        {
            ids.insert(place, known);
        }
    }
    let component_id = component.id.as_str();
    for &place in &layers {
        if ids.contains_key(&place) {
            continue;
        }
        let layer_id = nodes[place].id.as_str();
        let mut id = component_layer_id(component_id, layer_id);
        // A copy of the same component layer has the id already.
        if taken.contains(&id) {
            id = fit(&format!("{}{layer_id}-own", template_prefix(component_id)));
        }
        taken.insert(id.clone());
        ids.insert(place, id);
    }
    ids.into_iter().map(|(place, id)| (id, place)).collect()
}

/// The ids of the page layers that are the source of `component`: its root and all in it.
pub(crate) fn source_layer_ids<'a>(document: &'a Document, component: &Component) -> Vec<&'a str> {
    let Some((page, root)) = source_of(document, component) else {
        return Vec::new();
    };
    let nodes = &document.manifest.pages[page].nodes;
    let by_id: HashMap<&str, &Node> = nodes.iter().map(|node| (node.id.as_str(), node)).collect();
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut stack = vec![nodes[root].id.as_str()];
    while let Some(id) = stack.pop() {
        if !seen.insert(id) {
            continue;
        }
        if let Some(node) = by_id.get(id) {
            out.push(node.id.as_str());
            stack.extend(node.children.iter().map(Id::as_str));
        }
    }
    out
}

/// Whether two values of a layer mean the same: an absent value written as null does not count.
fn comparable(value: &Value) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(comparable).collect()),
        Value::Object(map) => Value::Object(
            map.iter()
                .filter(|(_, item)| !item.is_null())
                .map(|(key, item)| (key.clone(), comparable(item)))
                .collect(),
        ),
        other => other.clone(),
    }
}

fn locked(nodes: &[Node], mut place: usize) -> bool {
    let mut steps = 0;
    loop {
        if nodes[place].locked {
            return true;
        }
        let parent = nodes[place].parent_id.as_ref();
        let Some(up) = parent.and_then(|id| nodes.iter().position(|node| &node.id == id)) else {
            return false;
        };
        steps += 1;
        if steps > nodes.len() {
            return false;
        }
        place = up;
    }
}

/// The same change for the source as for the layers of component `index`, so that the next update
/// from it does not take the change back. A value that the source already has different is left:
/// that is work of the user which waits for an update. Returns the page layers that changed.
pub fn write_into_source(document: &mut Document, before: &Component, index: usize) -> Vec<Id> {
    write_into_source_fields(document, before, index, &WRITTEN)
}

/// Whether a layer the push changes stands on a locked source layer.
pub fn source_layer_locked(document: &Document, before: &Component, after: &Component) -> bool {
    let Some((page, root)) = source_of(document, before) else {
        return false;
    };
    let nodes = &document.manifest.pages[page].nodes;
    let layers = source_layers(before, nodes, root);
    after.nodes.iter().any(|node| {
        let Some(old) = before.nodes.iter().find(|item| item.id == node.id) else {
            return false;
        };
        old != node
            && layers
                .get(node.id.as_str())
                .is_some_and(|&place| locked(nodes, place))
    })
}

/// The fields in which the two states of a layer differ.
#[must_use]
pub fn changed_fields(before: &Node, after: &Node) -> Vec<String> {
    let (Ok(Value::Object(old)), Ok(Value::Object(new))) =
        (serde_json::to_value(before), serde_json::to_value(after))
    else {
        return Vec::new();
    };
    let same = |key: &String| {
        comparable(old.get(key).unwrap_or(&Value::Null))
            == comparable(new.get(key).unwrap_or(&Value::Null))
    };
    let mut keys: Vec<String> = old.keys().filter(|key| !same(key)).cloned().collect();
    keys.extend(
        new.keys()
            .filter(|key| !old.contains_key(*key) && !same(key))
            .cloned(),
    );
    keys
}

/// Whether the source layer of `after` says something else than the component in a field that
/// changed: writing there would take a waiting change away, so the component must be updated from
/// its source first.
#[must_use]
pub fn source_waits(document: &Document, component: &Component, after: &Node) -> bool {
    let Some(before) = component.nodes.iter().find(|node| node.id == after.id) else {
        return false;
    };
    let Some((page, root)) = source_of(document, component) else {
        return false;
    };
    let nodes = &document.manifest.pages[page].nodes;
    let Some(&place) = source_layers(component, nodes, root).get(after.id.as_str()) else {
        return false;
    };
    let (Ok(old), Ok(there)) = (
        serde_json::to_value(before),
        serde_json::to_value(&nodes[place]),
    ) else {
        return false;
    };
    changed_fields(before, after).iter().any(|key| {
        !(place == root && OF_THE_PAGE.contains(&key.as_str()))
            && comparable(there.get(key).unwrap_or(&Value::Null))
                != comparable(old.get(key).unwrap_or(&Value::Null))
    })
}

pub fn write_into_source_fields(
    document: &mut Document,
    before: &Component,
    index: usize,
    field_names: &[&str],
) -> Vec<Id> {
    let mut written = Vec::new();
    let after = document.components[index].clone();
    let Some((page, root)) = source_of(document, before) else {
        return written;
    };
    let layers = source_layers(before, &document.manifest.pages[page].nodes, root);
    for node in &after.nodes {
        let Some(template) = before.nodes.iter().find(|item| item.id == node.id) else {
            continue;
        };
        let Some(&place) = layers.get(node.id.as_str()) else {
            continue;
        };
        let nodes = &mut document.manifest.pages[page].nodes;
        if template == node || locked(nodes, place) {
            continue;
        }
        let (Ok(old), Ok(new), Ok(mut layer)) = (
            serde_json::to_value(template),
            serde_json::to_value(node),
            serde_json::to_value(&nodes[place]),
        ) else {
            continue;
        };
        let Some(fields) = layer.as_object_mut() else {
            continue;
        };
        let mut changed = false;
        for key in field_names {
            let was = old.get(*key).unwrap_or(&Value::Null);
            let now = new.get(*key).unwrap_or(&Value::Null);
            let there = fields.get(*key).unwrap_or(&Value::Null);
            if was == now
                || (place == root && OF_THE_PAGE.contains(key))
                || comparable(there) != comparable(was)
            {
                continue;
            }
            if now.is_null() {
                fields.remove(*key);
            } else {
                fields.insert(key.to_string(), now.clone());
            }
            changed = true;
        }
        if changed && let Ok(next) = serde_json::from_value::<Node>(layer) {
            written.push(next.id.clone());
            nodes[place] = next;
        }
    }
    written
}
