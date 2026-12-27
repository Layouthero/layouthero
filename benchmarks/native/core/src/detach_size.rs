//! How many layers "Detach with everything inside" would make of an instance, before anything is
//! changed (C029). The TypeScript twin is `packages/core/src/detachSize.ts`.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde_json::Value;

use crate::components::{chosen_component_id, level_values};
use crate::slots::slot_placement;
use crate::{Component, Node, NodeKind};

/// The engine's limit of layers one instance expands to.
pub const MAX_DETACHED_LAYERS: usize = 10_000;

struct Walk<'a> {
    components: &'a [Component],
    by_id: HashMap<&'a str, &'a Component>,
    plain: HashMap<&'a str, usize>,
    open: HashSet<&'a str>,
}

impl<'a> Walk<'a> {
    /// The layers a component brings, without content from a page.
    fn of_component(
        &mut self,
        component: &'a Component,
        values: &BTreeMap<String, Value>,
        content: &[&Node],
    ) -> usize {
        let id = component.id.as_str();
        let reusable = content.is_empty() && values.is_empty();
        if reusable && let Some(known) = self.plain.get(id) {
            return *known;
        }
        self.open.insert(id);
        let hidden = slot_placement(component, content).hidden;
        let inside: HashMap<&str, &Node> = component
            .nodes
            .iter()
            .map(|node| (node.id.as_str(), node))
            .collect();
        let mut count = 0;
        for layer in &component.nodes {
            if hidden.contains(layer.id.as_str()) {
                continue;
            }
            let next = (layer.kind == NodeKind::Instance && layer.id != component.root_node_id)
                .then(|| chosen_component_id(component, layer, values, self.components))
                .flatten()
                .and_then(|next| self.by_id.get(next).copied())
                .filter(|next| !self.open.contains(next.id.as_str()));
            count += match next {
                Some(next) => {
                    let layers: Vec<&Node> = layer
                        .children
                        .iter()
                        .filter_map(|child| inside.get(child.as_str()).copied())
                        .collect();
                    self.of_component(next, &level_values(layer, values), &layers)
                }
                None => 1,
            };
            if count > MAX_DETACHED_LAYERS {
                break;
            }
        }
        self.open.remove(id);
        if reusable {
            self.plain.insert(id, count);
        }
        count
    }
}

/// The layers under `root` of a page, itself included, once it and every instance inside is
/// detached. `layers` are the layers of its page by id. The count stops growing past the limit.
#[must_use]
pub fn detached_layer_count(
    components: &[Component],
    layers: &HashMap<&str, &Node>,
    root: &Node,
) -> usize {
    let mut walk = Walk {
        components,
        by_id: components
            .iter()
            .map(|component| (component.id.as_str(), component))
            .collect(),
        plain: HashMap::new(),
        open: HashSet::new(),
    };
    let mut total = 0;
    let mut stack = vec![root];
    while let Some(node) = stack.pop() {
        if total > MAX_DETACHED_LAYERS {
            break;
        }
        let content: Vec<&Node> = node
            .children
            .iter()
            .filter_map(|child| layers.get(child.as_str()).copied())
            .collect();
        let component = node
            .component_ref
            .as_ref()
            .filter(|_| node.kind == NodeKind::Instance)
            .and_then(|id| walk.by_id.get(id.as_str()).copied());
        total += match component {
            Some(component) => walk.of_component(component, &node.overrides, &content),
            None => 1,
        };
        stack.extend(content);
    }
    total
}
