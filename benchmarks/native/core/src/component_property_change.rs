//! V5-F10: what a change of the properties of a component does to its layers and to the values
//! instances have. Mirrors `componentPropertyChange.ts`.

use crate::component_properties::{
    MAX_CHOICE_LENGTH, MAX_CHOICES, PropertyField, find_property, parse_target, properties,
    property_key, property_targets, property_value_issue, token_value_id,
};
use crate::component_sets::{Library, siblings_of};
use crate::components::{
    ComponentProperty, ComponentPropertyType, apply_property_to_node, chosen_component_id,
    component_at_path, nested_values, resolve_instance, swap_cycle_issue, swap_layer,
    swap_property_of, validate_override_entry, validate_override_entry_with_components,
};
use crate::tokens::effective_artwork_theme;
use crate::{Component, Document, Id, Node, NodeKind};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet};
use std::ops::Bound;

/// A choice of a property gets a new word: instances that have the old one get the new one.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct RenamedChoice {
    pub property: String,
    pub from: String,
    pub to: String,
}

/// A rename takes the old word out of the list of choices and has the new one in it.
pub fn renamed_choices_issue(component: &Component, renames: &[RenamedChoice]) -> Option<String> {
    renames.iter().find_map(|item| {
        let options = find_property(component, &item.property)
            .filter(|property| property.prop_type == ComponentPropertyType::Select)
            .and_then(|property| property.options.as_ref());
        let fits =
            options.is_some_and(|list| list.contains(&item.to) && !list.contains(&item.from));
        (!fits).then(|| {
            format!(
                "renamed choice '{}' to '{}' does not fit the choices of '{}'",
                item.from, item.to, item.property
            )
        })
    })
}

/// What happens to the values of one instance; keys are as the instance writes them.
#[derive(Debug, Clone, PartialEq)]
pub struct PropertyValueChange {
    pub node_id: Id,
    pub set: BTreeMap<String, Value>,
    pub remove: Vec<String>,
}

/// A value of a property that loses a layer, with the instances that have one.
#[derive(Debug, Clone, PartialEq)]
pub struct PropertyLoss {
    /// The name of the property.
    pub name: String,
    /// The name of the layer it no longer reaches; empty when it had none.
    pub layer: String,
    /// The instances: the page or component they are in, and their name.
    pub instances: Vec<(String, String)>,
    /// The instances keep their look: the value stays as a value of the layer.
    pub kept: bool,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct PropertyChangePlan {
    pub instances: Vec<PropertyValueChange>,
    pub losses: Vec<PropertyLoss>,
}

/// The keys that set the same layer value as a target does, without a property.
#[derive(Debug, Default)]
struct DirectKeys {
    value: Vec<String>,
    bound: Vec<String>,
    body: Vec<String>,
}

impl DirectKeys {
    fn values_and_bound(&self) -> impl Iterator<Item = &String> {
        self.value.iter().chain(&self.bound)
    }
}

fn direct_keys(component: &Component, target: &str) -> DirectKeys {
    let Some((layer, field)) = parse_target(component, target) else {
        return DirectKeys::default();
    };
    let Some(slot) = field.binding_slot() else {
        return DirectKeys::default();
    };
    let written = |name: String| {
        let mut keys = vec![format!("{}.{name}", layer.id)];
        if layer.id == component.root_node_id {
            keys.push(name);
        }
        keys
    };
    DirectKeys {
        value: written(field.as_str().to_string()),
        bound: written(format!("token_bindings.{slot}")),
        body: if field == PropertyField::Characters {
            written("text".to_string())
        } else {
            Vec::new()
        },
    }
}

/// An older property is one value among the others: of it and a direct value of its layer, the later
/// key is drawn. With an id it is below every direct value, so those that lost until now go.
fn drop_lost_direct_values(
    component: &Component,
    before: &Component,
    values: &mut BTreeMap<String, Value>,
) {
    for property in properties(component) {
        let Some(id) = property.id.as_deref() else {
            continue;
        };
        let Some(given) = values.get(id).cloned() else {
            continue;
        };
        if find_property(before, id).is_none_or(|old| old.id.is_some()) {
            continue;
        }
        let mut earlier: BTreeMap<String, Value> = values
            .range::<str, _>((Bound::Unbounded, Bound::Excluded(id)))
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect();
        let keys: Vec<String> = earlier.keys().cloned().collect();
        drop_direct_values(component, property, &mut earlier, "", Some(&given));
        for key in keys {
            match earlier.remove(&key) {
                Some(value) => values.insert(key, value),
                None => values.remove(&key),
            };
        }
    }
}

/// Takes the direct values of the layers of `property` out of `values`, so that the property shows.
/// `given` is the value the property gets; `None` resets it.
pub fn drop_direct_values(
    component: &Component,
    property: &ComponentProperty,
    values: &mut BTreeMap<String, Value>,
    prefix: &str,
    given: Option<&Value>,
) {
    if property.id.is_none() {
        return;
    }
    for target in property_targets(property) {
        let keys = direct_keys(component, target);
        for key in keys.values_and_bound() {
            values.remove(&format!("{prefix}{key}"));
        }
        for key in &keys.body {
            let key = format!("{prefix}{key}");
            if !values.contains_key(&key) {
                continue;
            }
            // A whole text of the layer keeps its font and size; only its words are those of the
            // property.
            match given.and_then(Value::as_str) {
                Some(words) => {
                    if let Some(body) = values.get_mut(&key).and_then(Value::as_object_mut) {
                        body.insert("characters".to_string(), json!(words));
                    }
                }
                None => {
                    values.remove(&key);
                }
            }
        }
    }
}

fn layer_value(layer: &Node, field: PropertyField) -> Option<Value> {
    match field {
        PropertyField::Characters => layer.text.as_ref().map(|text| json!(text.characters)),
        PropertyField::Visible => Some(json!(layer.visible)),
        PropertyField::Component => layer.component_ref.as_ref().map(|id| json!(id.as_str())),
    }
}

fn names_component(components: &[Component], value: &Value) -> bool {
    components
        .iter()
        .any(|c| Some(c.id.as_str()) == value.as_str())
}

/// The default of a property is what its first layer draws; this follows a change of that layer.
pub fn follow_defaults(component: &mut Component, components: &[Component]) {
    let found: Vec<(usize, Value)> = properties(component)
        .iter()
        .enumerate()
        .filter(|(_, property)| property.id.is_some())
        .filter_map(|(index, property)| {
            let first = property_targets(property).first()?;
            let (layer, field) = parse_target(component, first)?;
            let value = layer_value(layer, field)?;
            (value != property.default
                && (property_value_issue(property, &value, None).is_none()
                    || new_choice(property, &value).is_some())
                && (property.prop_type != ComponentPropertyType::Instance
                    || names_component(components, &value)))
            .then_some((index, value))
        })
        .collect();
    let Some(list) = component.properties.as_mut() else {
        return;
    };
    for (index, value) in found {
        // A new word on the layer is a new choice: it is what the component draws.
        if let Some(word) = new_choice(&list[index], &value)
            && let Some(options) = list[index].options.as_mut()
        {
            options.push(word);
        }
        list[index].default = value;
    }
}

/// A word that a choice does not have yet and can take.
fn new_choice(property: &ComponentProperty, value: &Value) -> Option<String> {
    let word = value.as_str()?;
    let options = property.options.as_ref()?;
    (property.prop_type == ComponentPropertyType::Select
        && !word.trim().is_empty()
        && word.chars().count() <= MAX_CHOICE_LENGTH
        && options.len() < MAX_CHOICES
        && !options.iter().any(|option| option == word))
    .then(|| word.to_string())
}

/// Writes a new default, and the default of a newly attached layer, into the layers.
pub fn write_defaults(component: &mut Component, before: &Component, components: &[Component]) {
    let mut writes: Vec<(Id, PropertyField, Value)> = Vec::new();
    for property in properties(component) {
        if property.id.is_none() {
            continue;
        }
        let old = find_property(before, property_key(property));
        let changed = old.is_none_or(|old| old.default != property.default);
        let attached = old.map(property_targets).unwrap_or_default();
        for path in property_targets(property) {
            if !changed && attached.contains(path) {
                continue;
            }
            if let Some((layer, field)) = parse_target(component, path) {
                writes.push((layer.id.clone(), field, property.default.clone()));
            }
        }
    }
    for (layer_id, field, value) in writes {
        let Some(layer) = component.nodes.iter_mut().find(|node| node.id == layer_id) else {
            continue;
        };
        let Some(slot) = field.binding_slot() else {
            let next = components
                .iter()
                .find(|c| Some(c.id.as_str()) == value.as_str());
            if let Some(next) = next
                && layer.component_ref.as_ref() != Some(&next.id)
            {
                swap_layer(layer, next, components);
            }
            continue;
        };
        if layer_value(layer, field).as_ref() == Some(&value) {
            continue;
        }
        if apply_property_to_node(layer, field.as_str(), &value).is_err() {
            continue;
        }
        // A variable on the layer would hide the new default.
        let _ = apply_property_to_node(layer, &format!("token_bindings.{slot}"), &Value::Null);
    }
}

/// A component named by a swap property has to be there and may not contain the component of the
/// property.
#[must_use]
pub fn property_reference_issue(
    component: &Component,
    before: &Component,
    components: &[Component],
) -> Option<String> {
    for property in properties(component) {
        let Some(key) = &property.id else {
            continue;
        };
        if property.prop_type != ComponentPropertyType::Instance {
            continue;
        }
        let old = find_property(before, key);
        let known: HashSet<&str> = old
            .iter()
            .flat_map(|old| {
                old.default
                    .as_str()
                    .into_iter()
                    .chain(old.preferred.iter().flatten().map(String::as_str))
            })
            .collect();
        let named = property
            .default
            .as_str()
            .into_iter()
            .chain(property.preferred.iter().flatten().map(String::as_str));
        for id in named {
            if !components.iter().any(|c| c.id.as_str() == id) {
                if !known.contains(id) {
                    return Some(format!(
                        "property '{}' names component '{id}', which is not there",
                        property.name
                    ));
                }
                continue;
            }
            let values = BTreeMap::from([(key.clone(), json!(id))]);
            if let Some(cycle) = swap_cycle_issue(component.id.as_str(), &values, components) {
                return Some(format!("property '{}': {cycle}", property.name));
            }
        }
    }
    None
}

/// The values one instance has for one component: its own, or those it gives a nested one by path.
struct Scope<'a> {
    container: &'a str,
    node: &'a Node,
    prefix: String,
    values: BTreeMap<String, Value>,
}

/// Everything that can hold an instance: the pages and the components, by name.
fn holders_of(document: &Document) -> impl Iterator<Item = (&str, &Vec<Node>)> {
    document
        .manifest
        .pages
        .iter()
        .map(|page| (page.name.as_str(), &page.nodes))
        .chain(
            document
                .components
                .iter()
                .map(|item| (item.name.as_str(), &item.nodes)),
        )
}

/// Whether the last part on the way can be swapped and the value set on it is one of this component,
/// which is not shown there now: it waits for the person to choose the component again.
fn waits(
    document: &Document,
    own: &Component,
    way: &[&str],
    values: &BTreeMap<String, Value>,
    before: &Component,
    key: &str,
) -> bool {
    let Some((last, way)) = way.split_last() else {
        return false;
    };
    let Some(parent) = component_at_path(own, way, &document.components, values) else {
        return false;
    };
    let Some(layer) = parent.nodes.iter().find(|node| node.id.as_str() == *last) else {
        return false;
    };
    if swap_property_of(parent, layer.id.as_str()).is_none() {
        return false;
    }
    match find_property(before, key) {
        // A property without an id is known by its name, which another component can have too.
        Some(property) => property.id.is_some() || layer.component_ref.as_ref() == Some(&before.id),
        None => before
            .nodes
            .iter()
            .any(|node| key.starts_with(&format!("{}.", node.id))),
    }
}

fn scopes_of<'a>(
    document: &'a Document,
    component: &Component,
    before: &Component,
) -> Vec<Scope<'a>> {
    let mut out = Vec::new();
    for (container, nodes) in holders_of(document) {
        for node in nodes {
            let (NodeKind::Instance, Some(reference)) = (&node.kind, &node.component_ref) else {
                continue;
            };
            let Some(own) = document.components.iter().find(|c| &c.id == reference) else {
                continue;
            };
            let mut by_prefix: BTreeMap<String, BTreeMap<String, Value>> = BTreeMap::new();
            for (key, value) in &node.overrides {
                let cut = key.rfind('/').map_or(0, |at| at + 1);
                let (prefix, rest) = key.split_at(cut);
                let way: Vec<&str> = prefix.split('/').filter(|s| !s.is_empty()).collect();
                let at = component_at_path(own, &way, &document.components, &node.overrides);
                if at.is_some_and(|at| at.id == component.id)
                    || waits(document, own, &way, &node.overrides, before, rest)
                {
                    by_prefix
                        .entry(prefix.to_string())
                        .or_default()
                        .insert(rest.to_string(), value.clone());
                }
            }
            out.extend(by_prefix.into_iter().map(|(prefix, values)| Scope {
                container,
                node,
                prefix,
                values,
            }));
        }
    }
    out
}

/// What the layers of the component look like with these values.
fn drawing(
    document: &Document,
    component: &Component,
    scope: &Scope<'_>,
    values: BTreeMap<String, Value>,
) -> Value {
    let mut instance = scope.node.clone();
    instance.component_ref = Some(component.id.clone());
    if !scope.prefix.is_empty() {
        instance.variant = None;
    }
    instance.overrides = values;
    resolve_instance(document, &instance, effective_artwork_theme(document))
        .resolved_nodes
        .iter()
        .map(|item| {
            json!([
                item.node.id,
                item.node.visible,
                item.node.text,
                item.node.token_bindings,
                item.node.component_ref,
            ])
        })
        .collect()
}

/// What follows for the values of instances when `before` becomes the component `document` now has.
/// Nothing is changed here: the same plan is shown to a person and then done by `UpdateComponent`.
#[must_use]
pub fn plan_property_change(
    document: &Document,
    before: &Component,
    renames: &[RenamedChoice],
) -> PropertyChangePlan {
    let Some(component) = document.components.iter().find(|c| c.id == before.id) else {
        return PropertyChangePlan::default();
    };
    let layer_name = |target: &str| {
        parse_target(component, target).map_or_else(
            || {
                target
                    .rsplit_once('.')
                    .map_or(target, |(layer, _)| layer)
                    .to_string()
            },
            |(layer, _)| layer.name.clone(),
        )
    };
    let mut plan = PropertyChangePlan::default();
    let lose = |losses: &mut Vec<PropertyLoss>,
                property: &ComponentProperty,
                target: Option<&str>,
                place: (&str, &str),
                kept: bool| {
        let layer = target.map(layer_name).unwrap_or_default();
        let at = losses
            .iter()
            .position(|loss| loss.name == property.name && loss.layer == layer)
            .unwrap_or_else(|| {
                losses.push(PropertyLoss {
                    name: property.name.clone(),
                    layer,
                    instances: Vec::new(),
                    kept: true,
                });
                losses.len() - 1
            });
        losses[at]
            .instances
            .push((place.0.to_string(), place.1.to_string()));
        losses[at].kept &= kept;
    };
    for scope in scopes_of(document, component, before) {
        let place = (scope.container, scope.node.name.as_str());
        let mut next = scope.values.clone();
        for (key, value) in &mut next {
            let renamed = renames
                .iter()
                .find(|item| item.property == *key && value.as_str() == Some(&item.from));
            if let Some(renamed) = renamed {
                *value = Value::String(renamed.to.clone());
            }
        }
        drop_lost_direct_values(component, before, &mut next);
        for (key, value) in &next.clone() {
            let Some(old) = find_property(before, key) else {
                continue;
            };
            let now = find_property(component, key);
            let valid = now.is_some()
                && validate_override_entry_with_components(
                    &document.components,
                    component,
                    key,
                    value,
                    &document.tokens,
                    &BTreeMap::new(),
                    None,
                )
                .is_ok();
            let targets = property_targets(old);
            let gone: Vec<&String> = match now.filter(|_| valid) {
                Some(now) => targets
                    .iter()
                    .filter(|target| !property_targets(now).contains(target))
                    .collect(),
                None => targets.iter().collect(),
            };
            if !valid {
                next.remove(key);
            }
            // A value that has no layer left is lost even where the property stays.
            if valid && gone.is_empty() {
                continue;
            }
            for target in &gone {
                let parsed = parse_target(component, target);
                let keys = direct_keys(component, target);
                let candidates = if token_value_id(value).is_some() {
                    &keys.bound
                } else {
                    &keys.value
                };
                let written = candidates.iter().find(|key| {
                    component.overrides_whitelist.contains(key)
                        && validate_override_entry(component, key, value, &document.tokens, None)
                            .is_ok()
                });
                let taken = keys
                    .values_and_bound()
                    .chain(&keys.body)
                    .any(|key| scope.values.contains_key(key));
                if parsed.is_some()
                    && !taken
                    && let Some(written) = written
                {
                    next.insert(written.clone(), value.clone());
                }
                let kept = parsed.is_some() && (written.is_some() || taken);
                lose(&mut plan.losses, old, Some(target), place, kept);
            }
            if gone.is_empty() {
                lose(&mut plan.losses, old, None, place, false);
            }
        }
        // A layer that a property now drives: its direct value moves to the property where the
        // drawing stays the same.
        for property in properties(component) {
            let Some(id) = &property.id else {
                continue;
            };
            if next.contains_key(id) {
                continue;
            }
            let attached_before = find_property(before, id)
                .map(property_targets)
                .unwrap_or_default();
            let direct: Vec<String> = property_targets(property)
                .iter()
                .filter(|target| !attached_before.contains(target))
                .flat_map(|target| {
                    let keys = direct_keys(component, target);
                    keys.value.into_iter().chain(keys.bound)
                })
                .filter(|key| next.contains_key(key))
                .collect();
            let Some(value) = direct.first().map(|key| next[key].clone()) else {
                continue;
            };
            if property_value_issue(property, &value, Some(&document.tokens)).is_some() {
                continue;
            }
            let mut moved = next.clone();
            moved.insert(id.clone(), value.clone());
            for key in &direct {
                moved.remove(key);
            }
            if drawing(document, component, &scope, next.clone())
                != drawing(document, component, &scope, moved)
            {
                continue;
            }
            for key in &direct {
                next.remove(key);
            }
            next.insert(id.clone(), value);
        }
        let change = PropertyValueChange {
            node_id: scope.node.id.clone(),
            remove: scope
                .values
                .keys()
                .filter(|key| !next.contains_key(*key))
                .map(|key| format!("{}{key}", scope.prefix))
                .collect(),
            set: next
                .iter()
                .filter(|(key, value)| scope.values.get(*key) != Some(*value))
                .map(|(key, value)| (format!("{}{key}", scope.prefix), value.clone()))
                .collect(),
        };
        if !change.remove.is_empty() || !change.set.is_empty() {
            plan.instances.push(change);
        }
    }
    // Instances showing another variant of the set may keep values of these properties that wait
    // for this one.
    let library = Library {
        tokens: &document.tokens,
        components: &document.components,
    };
    let siblings = siblings_of(
        &document.component_sets,
        &component.id,
        &document.components,
    );
    for sibling in &siblings {
        let others: Vec<&Component> = std::iter::once(component)
            .chain(
                siblings
                    .iter()
                    .copied()
                    .filter(|item| item.id != sibling.id),
            )
            .collect();
        for scope in scopes_of(document, sibling, sibling) {
            let mut change = PropertyValueChange {
                node_id: scope.node.id.clone(),
                remove: Vec::new(),
                set: BTreeMap::new(),
            };
            for (key, value) in &scope.values {
                let Some(old) = find_property(before, key) else {
                    continue;
                };
                if library.rests_for(&[sibling], key, value, &scope.values)
                    || !library.rests_for(&[before], key, value, &scope.values)
                {
                    continue;
                }
                let renamed = renames
                    .iter()
                    .find(|item| item.property == *key && value.as_str() == Some(&item.from));
                let next =
                    renamed.map_or_else(|| value.clone(), |item| Value::String(item.to.clone()));
                if !library.rests_for(&others, key, &next, &scope.values) {
                    change.remove.push(format!("{}{key}", scope.prefix));
                    let place = (scope.container, scope.node.name.as_str());
                    lose(&mut plan.losses, old, None, place, false);
                } else if next != *value {
                    change.set.insert(format!("{}{key}", scope.prefix), next);
                }
            }
            if !change.remove.is_empty() || !change.set.is_empty() {
                plan.instances.push(change);
            }
        }
    }
    let taken = keep_taken_over(document, before, renames, &plan.instances);
    for (name, place) in taken.losses {
        match plan
            .losses
            .iter_mut()
            .find(|loss| loss.name == name && loss.layer.is_empty())
        {
            Some(entry) => {
                entry.instances.push(place);
                entry.kept = false;
            }
            None => plan.losses.push(PropertyLoss {
                name,
                layer: String::new(),
                instances: vec![place],
                kept: false,
            }),
        }
    }
    plan.instances.extend(taken.changes);
    plan
}

/// What keeps the values that a shown part takes over by the names of properties.
#[derive(Default)]
struct TakenOver {
    changes: Vec<PropertyValueChange>,
    /// The name of a property that cannot take its value any more, and where.
    losses: Vec<(String, (String, String))>,
}

struct Walk<'a> {
    document: &'a Document,
    renames: &'a [RenamedChoice],
    changed: &'a str,
    /// The components before the change, and as the plan leaves them.
    was: Vec<Component>,
    now: Vec<Component>,
}

/// What the walk through the parts of one instance finds.
struct Found<'a> {
    node: &'a Node,
    set: BTreeMap<String, Value>,
    lost: Vec<String>,
}

impl Walk<'_> {
    fn level(
        &self,
        owner: &str,
        values_was: &BTreeMap<String, Value>,
        values_now: &BTreeMap<String, Value>,
        prefix: &str,
        depth: usize,
        found: &mut Found<'_>,
    ) {
        let named = |list: &[Component]| list.iter().position(|item| item.id.as_str() == owner);
        let (Some(was), Some(now)) = (named(&self.was), named(&self.now)) else {
            return;
        };
        if depth > 8 {
            return;
        }
        let (was, now) = (&self.was[was], &self.now[now]);
        for layer in &was.nodes {
            let Some(first) = &layer.component_ref else {
                continue;
            };
            let Some(chosen) = chosen_component_id(was, layer, values_was, &self.was) else {
                continue;
            };
            let inner = |of: &Component, values: &BTreeMap<String, Value>, among: &[Component]| {
                let accepted: Vec<String> = values.keys().cloned().collect();
                nested_values(
                    of,
                    &layer.id,
                    Some(chosen),
                    values,
                    &accepted,
                    &self.document.tokens,
                    among,
                    None,
                )
            };
            let inner_was = inner(was, values_was, &self.was);
            let inner_now = inner(now, values_now, &self.now);
            let way = format!("{prefix}{}/", layer.id);
            if chosen != first.as_str()
                && swap_property_of(was, layer.id.as_str()).is_some()
                && (chosen == self.changed || first.as_str() == self.changed)
            {
                self.keep(layer, chosen, &way, &inner_was, &inner_now, found);
            }
            self.level(chosen, &inner_was, &inner_now, &way, depth + 1, found);
        }
    }

    /// The values the shown component of one part took over, against those it gets after the change.
    fn keep(
        &self,
        layer: &Node,
        chosen: &str,
        way: &str,
        inner_was: &BTreeMap<String, Value>,
        inner_now: &BTreeMap<String, Value>,
        found: &mut Found<'_>,
    ) {
        let by_id = |list: &[Component]| list.iter().position(|item| item.id.as_str() == chosen);
        let (Some(old), Some(shown)) = (by_id(&self.was), by_id(&self.now)) else {
            return;
        };
        let shown = &self.now[shown];
        for property in properties(&self.was[old]) {
            let key = property_key(property);
            let Some(value) = inner_was.get(key) else {
                continue;
            };
            let full = format!("{way}{key}");
            // A value stored under the shown component's own key is one the plan has read.
            if found.node.overrides.contains_key(&full) || layer.overrides.contains_key(key) {
                continue;
            }
            let wanted = self
                .renames
                .iter()
                .find(|item| {
                    chosen == self.changed
                        && item.property == key
                        && value.as_str() == Some(&item.from)
                })
                .map_or_else(|| value.clone(), |item| Value::String(item.to.clone()));
            if inner_now.get(key) == Some(&wanted) {
                continue;
            }
            let takes = find_property(shown, key).is_some()
                && validate_override_entry_with_components(
                    &self.now,
                    shown,
                    key,
                    &wanted,
                    &self.document.tokens,
                    &BTreeMap::new(),
                    None,
                )
                .is_ok();
            if takes {
                found.set.insert(full, wanted);
            } else {
                found.lost.push(property.name.clone());
            }
        }
    }
}

fn keep_taken_over(
    document: &Document,
    before: &Component,
    renames: &[RenamedChoice],
    planned: &[PropertyValueChange],
) -> TakenOver {
    let mut out = TakenOver::default();
    let swaps = |component: &Component| {
        properties(component)
            .iter()
            .any(|property| property.prop_type == ComponentPropertyType::Instance)
    };
    if !document.components.iter().any(swaps) {
        return out;
    }
    // The values as they will be, so that what the plan already moves is taken into account.
    let after = |node: &Node| {
        let mut values = node.overrides.clone();
        for change in planned.iter().filter(|change| change.node_id == node.id) {
            for key in &change.remove {
                values.remove(key);
            }
            values.extend(change.set.clone());
        }
        values
    };
    let was = document
        .components
        .iter()
        .map(|item| if item.id == before.id { before } else { item })
        .cloned()
        .collect();
    let mut now = document.components.clone();
    for node in now.iter_mut().flat_map(|item| &mut item.nodes) {
        if node.component_ref.is_some() {
            node.overrides = after(node);
        }
    }
    let walk = Walk {
        document,
        renames,
        changed: before.id.as_str(),
        was,
        now,
    };
    for (container, nodes) in holders_of(document) {
        for node in nodes {
            let (NodeKind::Instance, Some(reference)) = (&node.kind, &node.component_ref) else {
                continue;
            };
            let mut found = Found {
                node,
                set: BTreeMap::new(),
                lost: Vec::new(),
            };
            walk.level(
                reference.as_str(),
                &node.overrides,
                &after(node),
                "",
                0,
                &mut found,
            );
            out.losses.extend(
                found
                    .lost
                    .into_iter()
                    .map(|name| (name, (container.to_string(), node.name.clone()))),
            );
            if !found.set.is_empty() {
                out.changes.push(PropertyValueChange {
                    node_id: node.id.clone(),
                    set: found.set,
                    remove: Vec::new(),
                });
            }
        }
    }
    out
}
