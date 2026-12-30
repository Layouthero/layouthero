//! V5-F10 (0.3.4): sets of variants. A set groups components and each variant is one of them, so an
//! instance points at its variant through `component_ref`. Mirrors `componentSets.ts`.

use crate::component_properties::{
    PropertyField, parse_target, properties, property_key, property_targets,
};
use crate::components::{
    ComponentProperty, VariantAxis, component_at_path, follow_size, slot_fill_issue,
    swap_cycle_issue, validate_override_entry_with_components,
};
use crate::slots::{SlotRekey, carry_slot_content, has_slot_ids};
use crate::{Component, Document, Id, Node, NodeKind, Token};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

pub const COMPONENT_SETS_FEATURE: &str = "components.sets.1";
pub const COMPONENT_STATES_FEATURE: &str = "components.states.1";
pub const WIDTH_VARIANT_FEATURE: &str = "components.width-variant.1";
pub const MAX_SET_MEMBERS: usize = 500;
pub const MAX_SET_LAYERS: usize = 4_000;
pub const MAX_SET_AXES: usize = 6;
pub const MAX_SET_NAME: usize = 64;

/// The looks of a control, each the value of the state axis that draws it. Rest is the value of
/// the default member.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
pub struct AxisStates {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hover: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pressed: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disabled: Option<String>,
}

impl AxisStates {
    /// The looks that are named, in the order the file keeps them.
    #[must_use]
    pub fn named(&self) -> Vec<(&'static str, &str)> {
        [
            ("hover", self.hover.as_deref()),
            ("focus", self.focus.as_deref()),
            ("pressed", self.pressed.as_deref()),
            ("disabled", self.disabled.as_deref()),
        ]
        .into_iter()
        .filter_map(|(name, value)| value.map(|value| (name, value)))
        .collect()
    }

    /// Whether any look is named.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.named().is_empty()
    }
}

/// One way the variants of a set differ. The order of axes and values is the author's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentSetAxis {
    pub name: String,
    pub values: Vec<String>,
    /// On an axis of two values: the one that means yes. The instance then shows a switch.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub switch_on: Option<String>,
    /// The value of this axis that draws each look of a control. Only one axis of a set may have them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub states: Option<AxisStates>,
}

/// One variant: a component with one value for every axis.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentSetMember {
    pub component_id: Id,
    pub values: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentSet {
    pub id: Id,
    pub name: String,
    pub axes: Vec<ComponentSetAxis>,
    /// In the order of the author; the first is the default.
    pub members: Vec<ComponentSetMember>,
    /// The axis whose values are named as width ranges: in a range an instance takes that variant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width_axis: Option<String>,
}

pub type Values = BTreeMap<String, Value>;

/// White space as the web core trims it.
fn space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

fn is_word(value: &str) -> bool {
    !value.is_empty()
        && !value.starts_with(space)
        && !value.ends_with(space)
        && value.chars().count() <= MAX_SET_NAME
}

fn component<'a>(components: &'a [Component], id: &Id) -> Option<&'a Component> {
    components.iter().find(|component| &component.id == id)
}

/// What is wrong with the sets of a document, or `None`.
#[must_use]
#[allow(clippy::too_many_lines)]
pub fn component_sets_issue(sets: &[ComponentSet], components: &[Component]) -> Option<String> {
    let mut ids = HashSet::new();
    let mut taken = HashSet::new();
    for set in sets {
        let at = format!("set '{}'", set.id);
        if !ids.insert(&set.id) {
            return Some(format!("{at} is there twice"));
        }
        if !is_word(&set.name) {
            return Some(format!(
                "{at} needs a name of up to {MAX_SET_NAME} characters, without spaces around it"
            ));
        }
        if set.axes.is_empty() || set.axes.len() > MAX_SET_AXES {
            return Some(format!("{at} needs 1 to {MAX_SET_AXES} axes"));
        }
        let mut names = HashSet::new();
        let mut state_axes: Vec<(usize, &str, &AxisStates)> = Vec::new();
        for (axis_index, axis) in set.axes.iter().enumerate() {
            let name = &axis.name;
            if !is_word(name) {
                return Some(format!("{at} has an axis without a name"));
            }
            if !names.insert(name.as_str()) {
                return Some(format!("{at} has the axis '{name}' twice"));
            }
            if axis.values.is_empty()
                || axis.values.len() > MAX_SET_MEMBERS
                || !axis.values.iter().all(|value| is_word(value))
            {
                return Some(format!(
                    "{at}: axis '{name}' needs values of up to {MAX_SET_NAME} characters, without spaces around them"
                ));
            }
            if axis.values.iter().collect::<HashSet<_>>().len() != axis.values.len() {
                return Some(format!("{at}: axis '{name}' has a value twice"));
            }
            if let Some(on) = &axis.switch_on
                && (axis.values.len() != 2 || !axis.values.contains(on))
            {
                return Some(format!(
                    "{at}: axis '{name}' is a switch only with exactly two values, one of them on"
                ));
            }
            if let Some(states) = &axis.states {
                // Named by the set and the axis, never by an id: a person reads this.
                let issue_at = format!("set '{}': axis '{name}'", set.name);
                if let Some((_, first, _)) = state_axes.first() {
                    return Some(format!(
                        "set '{}': only one axis may have states, but '{first}' and '{name}' both do",
                        set.name
                    ));
                }
                if states.is_empty() {
                    return Some(format!(
                        "{issue_at} has states with no look; leave states out instead"
                    ));
                }
                let mut taken: HashSet<&str> = HashSet::new();
                for (look, value) in states.named() {
                    if !axis.values.iter().any(|item| item == value) {
                        return Some(format!(
                            "{issue_at} has the state '{look}' with the value '{value}', which the axis does not have"
                        ));
                    }
                    if !taken.insert(value) {
                        return Some(format!(
                            "{issue_at} uses the value '{value}' for two states"
                        ));
                    }
                }
                state_axes.push((axis_index, name.as_str(), states));
            }
        }
        if let Some(width) = set.width_axis.as_deref() {
            // Named by the set and the axis, never by an id: a person reads this.
            if !names.contains(width) {
                return Some(format!(
                    "set '{}': the width axis '{width}' is not an axis of the set",
                    set.name
                ));
            }
            if state_axes.iter().any(|(_, name, _)| *name == width) {
                return Some(format!(
                    "set '{}': the axis '{width}' has states and cannot follow the width",
                    set.name
                ));
            }
        }
        if set.members.is_empty() {
            return Some(format!("{at} needs a variant"));
        }
        if set.members.len() > MAX_SET_MEMBERS {
            return Some(format!("{at} has more than {MAX_SET_MEMBERS} variants"));
        }
        let mut combinations = HashSet::new();
        let mut layers = 0;
        for member in &set.members {
            let Some(found) = component(components, &member.component_id) else {
                return Some(format!(
                    "{at} names the component '{}', which is not there",
                    member.component_id
                ));
            };
            if !taken.insert(&member.component_id) {
                return Some(format!("component '{}' is in a set twice", found.name));
            }
            if member.values.len() != set.axes.len() {
                return Some(format!(
                    "{at}: '{}' needs one value for every axis",
                    found.name
                ));
            }
            for (value, axis) in member.values.iter().zip(&set.axes) {
                if !axis.values.contains(value) {
                    return Some(format!(
                        "{at}: '{}' has a value that axis '{}' does not have",
                        found.name, axis.name
                    ));
                }
            }
            if !combinations.insert(&member.values) {
                return Some(format!(
                    "{at} has two variants with the same values: {}",
                    member.values.join(", ")
                ));
            }
            if let Some(clash) = found
                .variant_axes
                .iter()
                .flatten()
                .find(|axis| names.contains(axis.name.as_str()))
            {
                return Some(format!(
                    "{at}: '{}' has a variant rule axis '{}', which is also an axis of the set",
                    found.name, clash.name
                ));
            }
            layers += found.nodes.len();
        }
        // The rest look is the value of the default member, so no state may use it.
        if let Some(first) = set.members.first() {
            for (axis_index, name, states) in &state_axes {
                let Some(rest) = first.values.get(*axis_index) else {
                    continue;
                };
                if states.named().iter().any(|(_, value)| value == rest) {
                    return Some(format!(
                        "set '{}': axis '{name}' uses the rest value '{rest}' as a state; the default variant stands on the rest value, so a state may not use it",
                        set.name
                    ));
                }
            }
        }
        if layers > MAX_SET_LAYERS {
            return Some(format!("{at} has more than {MAX_SET_LAYERS} layers"));
        }
    }
    None
}

/// Whether a document holds a set, live or recorded in a release of its library.
pub(crate) fn document_uses_component_sets(document: &Document) -> bool {
    !document.component_sets.is_empty()
        || document.library.as_ref().is_some_and(|library| {
            library
                .releases
                .iter()
                .any(|release| !release.component_sets.is_empty())
        })
}

/// Whether any set, live or recorded in a release, follows the width.
#[must_use]
pub fn document_uses_width_variant(document: &Document) -> bool {
    let has = |sets: &[ComponentSet]| sets.iter().any(|set| set.width_axis.is_some());
    has(&document.component_sets)
        || document.library.as_ref().is_some_and(|library| {
            library
                .releases
                .iter()
                .any(|release| has(&release.component_sets))
        })
}

/// The value of an axis that is named as a width range: spaces around the name and the case of the
/// letters do not count.
#[must_use]
pub fn width_value<'a>(values: &'a [String], range_name: &str) -> Option<&'a str> {
    let wanted = range_name.trim_matches(space).to_lowercase();
    values
        .iter()
        .find(|value| value.to_lowercase() == wanted)
        .map(String::as_str)
}

/// The variant an instance of `component_id` is drawn with in a width range of this name, or `None`
/// when it stays as it is. An instance whose value on the width axis is not the one of the default
/// variant was put there by hand and stays: nothing else in the file says who chose it. Else it takes
/// the variant with the value named as the range and its own values on the other axes, when the set
/// has one.
#[must_use]
pub fn member_for_width<'a>(
    set: &'a ComponentSet,
    component_id: &Id,
    range_name: &str,
) -> Option<&'a ComponentSetMember> {
    let name = set.width_axis.as_deref()?;
    let at = set.axes.iter().position(|axis| axis.name == name)?;
    let current = set
        .members
        .iter()
        .find(|member| &member.component_id == component_id)?;
    let usual = set.members.first()?.values.get(at)?;
    if current.values.get(at)? != usual {
        return None;
    }
    let value = width_value(&set.axes[at].values, range_name)?;
    if value == usual {
        return None;
    }
    let mut values = current.values.clone();
    values[at] = value.to_string();
    member_with(set, &values)
}

/// The width axis after the axes of a set changed: the axis of the same name, else the one that
/// stands in its place when the variants have the same values there (it was renamed). Else none.
#[must_use]
pub fn carry_width_axis(
    set: &ComponentSet,
    axes: &[ComponentSetAxis],
    members: Option<&[ComponentSetMember]>,
) -> Option<String> {
    let name = set.width_axis.as_ref()?;
    if axes.iter().any(|axis| &axis.name == name) {
        return Some(name.clone());
    }
    let at = set.axes.iter().position(|axis| &axis.name == name)?;
    let renamed = axes.get(at)?;
    if set.axes.iter().any(|axis| axis.name == renamed.name) {
        return None;
    }
    let members = members?;
    let same = set.members.iter().all(|member| {
        members
            .iter()
            .find(|item| item.component_id == member.component_id)
            .is_some_and(|next| next.values.get(at) == member.values.get(at))
    });
    same.then(|| renamed.name.clone())
}

/// Whether any axis, live or recorded in a release, has states.
#[must_use]
pub fn document_uses_component_states(document: &Document) -> bool {
    let has = |sets: &[ComponentSet]| {
        sets.iter().any(|set| {
            set.axes.iter().any(|axis| {
                axis.states
                    .as_ref()
                    .is_some_and(|states| !states.is_empty())
            })
        })
    };
    has(&document.component_sets)
        || document.library.as_ref().is_some_and(|library| {
            library
                .releases
                .iter()
                .any(|release| has(&release.component_sets))
        })
}

/// The axes of an `UpdateComponentSet` patch, with the states of the axes they replace carried
/// over. An axis that carries its own `states` keeps them; an empty `states` takes them away. An
/// axis without one takes the states of the old axis of the same name, or of the old axis in its
/// place when the name changed and the members' values there are the same: a value that is still
/// there keeps its look; a value that is gone is renamed only when the patch carries members and
/// every member that had the old value has the new one now, the same component, and the look goes
/// otherwise. A patch without members can only add values, so no rename is guessed there.
/// An axis that is gone takes its states with it.
#[must_use]
pub fn carry_axis_states(
    old_axes: &[ComponentSetAxis],
    new_axes: &[ComponentSetAxis],
    old_members: Option<&[ComponentSetMember]>,
    new_members: Option<&[ComponentSetMember]>,
) -> Vec<ComponentSetAxis> {
    let members_same_at = |at: usize| -> bool {
        let (Some(old_members), Some(new_members)) = (old_members, new_members) else {
            return new_members.is_none();
        };
        old_members.iter().all(|member| {
            new_members
                .iter()
                .find(|item| item.component_id == member.component_id)
                .is_some_and(|next| next.values.get(at) == member.values.get(at))
        })
    };
    new_axes
        .iter()
        .enumerate()
        .map(|(new_at, axis)| {
            let Some(states) = &axis.states else {
                let mut old_at = old_axes.iter().position(|item| item.name == axis.name);
                if old_at.is_none()
                    && new_at < old_axes.len()
                    && old_members.is_some()
                    && members_same_at(new_at)
                {
                    old_at = Some(new_at);
                }
                let Some(old_at) = old_at else {
                    return axis.clone();
                };
                let Some(old_states) = &old_axes[old_at].states else {
                    return axis.clone();
                };
                let mut carried = AxisStates::default();
                let mut kept = false;
                let mut set_look = |look: &str, value: String, carried: &mut AxisStates| match look
                {
                    "hover" => carried.hover = Some(value),
                    "focus" => carried.focus = Some(value),
                    "pressed" => carried.pressed = Some(value),
                    _ => carried.disabled = Some(value),
                };
                for (look, value) in old_states.named() {
                    if axis.values.iter().any(|item| item == value) {
                        kept = true;
                        set_look(look, value.to_string(), &mut carried);
                        continue;
                    }
                    let (Some(old_members), Some(new_members)) = (old_members, new_members) else {
                        continue;
                    };
                    let had: Vec<&ComponentSetMember> = old_members
                        .iter()
                        .filter(|member| {
                            member.values.get(old_at).is_some_and(|item| item == value)
                        })
                        .collect();
                    if had.is_empty() {
                        continue;
                    }
                    if let Some(renamed) = axis.values.iter().find(|candidate| {
                        had.iter().all(|member| {
                            new_members
                                .iter()
                                .find(|item| item.component_id == member.component_id)
                                .is_some_and(|next| next.values.get(new_at) == Some(*candidate))
                        })
                    }) {
                        kept = true;
                        set_look(look, renamed.to_string(), &mut carried);
                    }
                }
                if !kept {
                    return axis.clone();
                }
                let mut next = axis.clone();
                next.states = Some(carried);
                return next;
            };
            if states.is_empty() {
                let mut next = axis.clone();
                next.states = None;
                return next;
            }
            axis.clone()
        })
        .collect()
}

fn pinned_release(document: &Document) -> Option<&crate::library::LibraryRelease> {
    let library = document.library.as_ref()?;
    let pin = library.pin.as_ref()?;
    library
        .releases
        .iter()
        .find(|release| &release.version == pin)
}

/// The sets a person can choose variants from. Under a pin those are the ones the release recorded,
/// and those made only of components the release does not have.
#[must_use]
pub fn sets_in_use(document: &Document) -> Vec<ComponentSet> {
    let Some(release) = pinned_release(document) else {
        return document.component_sets.clone();
    };
    let published: HashSet<&Id> = release.components.iter().map(|item| &item.id).collect();
    release
        .component_sets
        .iter()
        .chain(document.component_sets.iter().filter(|set| {
            !set.members
                .iter()
                .any(|member| published.contains(&member.component_id))
        }))
        .cloned()
        .collect()
}

/// The sets that say which values of an instance wait for another variant. Under a pin those also
/// hold the sets as they are now: an instance may keep a value of a variant that is newer than the
/// release.
#[must_use]
pub fn sets_for_values(document: &Document) -> Vec<ComponentSet> {
    let mut sets = sets_in_use(document);
    if pinned_release(document).is_some() {
        let more: Vec<ComponentSet> = document
            .component_sets
            .iter()
            .filter(|set| !sets.contains(set))
            .cloned()
            .collect();
        sets.extend(more);
    }
    sets
}

/// The sets in which an instance of this component changes variant: those in use. A variant that no
/// set in use names, but that the release or its set does not know yet, or that the set got after
/// the release, belongs to its set as it is now, so the instance can go back. A set made after the
/// release, of components it has, is still not offered.
#[must_use]
pub fn sets_for_instance(document: &Document, component_id: &Id) -> Vec<ComponentSet> {
    let mut used = sets_in_use(document);
    let Some(release) = pinned_release(document) else {
        return used;
    };
    if set_of_component(&used, component_id).is_some() {
        return used;
    }
    let Some((live, _)) = set_of_component(&document.component_sets, component_id) else {
        return used;
    };
    let grown = release.component_sets.iter().any(|set| set.id == live.id);
    if grown || component(&release.components, component_id).is_none() {
        used.insert(0, live.clone());
    }
    used
}

/// The components that instances show: those of the pinned release, then those it does not have.
#[must_use]
pub fn components_in_use(document: &Document) -> Vec<Component> {
    let Some(release) = pinned_release(document) else {
        return document.components.clone();
    };
    document
        .components
        .iter()
        .map(|current| component(&release.components, &current.id).unwrap_or(current))
        .chain(
            release
                .components
                .iter()
                .filter(|item| component(&document.components, &item.id).is_none()),
        )
        .cloned()
        .collect()
}

#[must_use]
pub fn set_of_component<'a>(
    sets: &'a [ComponentSet],
    component_id: &Id,
) -> Option<(&'a ComponentSet, &'a ComponentSetMember)> {
    sets.iter().find_map(|set| {
        set.members
            .iter()
            .find(|member| &member.component_id == component_id)
            .map(|member| (set, member))
    })
}

/// The components of a set, in its order.
fn set_components<'a>(set: &ComponentSet, components: &'a [Component]) -> Vec<&'a Component> {
    set.members
        .iter()
        .filter_map(|member| component(components, &member.component_id))
        .collect()
}

/// The other variants of the set of `component_id`; empty when it is in none. Under a pin a
/// component can be in the set of the release and in the one as it is now: see [`sets_for_values`].
#[must_use]
pub fn siblings_of<'a>(
    sets: &[ComponentSet],
    component_id: &Id,
    components: &'a [Component],
) -> Vec<&'a Component> {
    let mut seen: HashSet<&Id> = HashSet::from([component_id]);
    let mut found = Vec::new();
    for set in sets.iter().filter(|set| {
        set.members
            .iter()
            .any(|item| &item.component_id == component_id)
    }) {
        found.extend(
            set_components(set, components)
                .into_iter()
                .filter(|item| seen.insert(&item.id)),
        );
    }
    found
}

/// Whether a key of an instance speaks of this component.
fn owns_key(component: &Component, key: &str) -> bool {
    component.overrides_whitelist.iter().any(|item| item == key)
        || properties(component)
            .iter()
            .any(|property| property_key(property) == key)
        || component.nodes.iter().any(|node| {
            key.strip_prefix(node.id.as_str())
                .is_some_and(|rest| rest.starts_with('.') || rest.starts_with('/'))
        })
}

/// What a value of an instance is checked against.
#[derive(Clone, Copy)]
pub struct Library<'a> {
    pub tokens: &'a [Token],
    pub components: &'a [Component],
}

impl Library<'_> {
    fn valid(self, component: &Component, key: &str, value: &Value, values: &Values) -> bool {
        validate_override_entry_with_components(
            self.components,
            component,
            key,
            value,
            self.tokens,
            values,
            None,
        )
        .is_ok()
    }

    /// Whether the component takes this value of an instance.
    fn accepts(self, component: &Component, key: &str, value: &Value, values: &Values) -> bool {
        self.valid(component, key, value, values)
            && swap_cycle_issue(
                component.id.as_str(),
                &Values::from([(key.to_string(), value.clone())]),
                self.components,
            )
            .is_none()
    }

    /// Whether a value the instance's own component does not take is one it keeps for another
    /// variant.
    #[must_use]
    pub fn rests_for(
        self,
        siblings: &[&Component],
        key: &str,
        value: &Value,
        values: &Values,
    ) -> bool {
        siblings
            .iter()
            .any(|item| owns_key(item, key) && self.valid(item, key, value, values))
    }

    /// `rests_for` for a key of an instance of `component`, also one that reaches into an instance
    /// inside it.
    #[must_use]
    pub fn is_resting_value(
        self,
        sets: &[ComponentSet],
        component: &Component,
        key: &str,
        value: &Value,
        values: &Values,
    ) -> bool {
        if sets.is_empty() {
            return false;
        }
        let parts: Vec<&str> = key.split('/').collect();
        (0..parts.len()).any(|depth| {
            let owner = if depth == 0 {
                Some(component)
            } else {
                component_at_path(component, &parts[..depth], self.components, values)
            };
            owner.is_some_and(|owner| {
                self.rests_for(
                    &siblings_of(sets, &owner.id, self.components),
                    &parts[depth..].join("/"),
                    value,
                    values,
                )
            })
        })
    }
}

fn axis_of<'a>(component: &'a Component, name: &str) -> Option<&'a VariantAxis> {
    component
        .variant_axes
        .iter()
        .flatten()
        .find(|axis| axis.name == name)
}

fn has_choice(component: &Component, name: &str, value: &str) -> bool {
    axis_of(component, name).is_some_and(|axis| axis.values.iter().any(|item| item == value))
}

/// The choices of rule variants an instance has for its own component; those of other variants rest.
#[must_use]
pub fn own_rule_choices(
    component: &Component,
    siblings: &[&Component],
    choices: &BTreeMap<String, String>,
) -> BTreeMap<String, String> {
    let mut own = choices.clone();
    if !siblings.is_empty() {
        own.retain(|name, value| {
            axis_of(component, name).is_some()
                && (has_choice(component, name, value)
                    || !siblings.iter().any(|item| has_choice(item, name, value)))
        });
    }
    own
}

/// The rule choices an instance keeps on another variant: a default of the old one that the new one
/// lacks goes.
pub fn carry_choices(from: &Component, to: &Component, choices: &mut BTreeMap<String, String>) {
    choices.retain(|name, value| {
        axis_of(to, name).is_some()
            || axis_of(from, name).and_then(|axis| axis.default_value.as_ref()) != Some(value)
    });
}

fn children_alike<'a>(component: &'a Component, parent: &Node, like: &Node) -> Vec<&'a Node> {
    parent
        .children
        .iter()
        .filter_map(|id| component.nodes.iter().find(|node| &node.id == id))
        .filter(|node| node.name == like.name && node.kind == like.kind)
        .collect()
}

/// The layer of `to` that stands where `layer_id` stands in `from`: the same names and kinds from
/// below the root.
fn match_layer(from: &Component, layer_id: &str, to: &Component) -> Option<String> {
    if layer_id == from.root_node_id.as_str() {
        return Some(to.root_node_id.as_str().to_string());
    }
    let find = |id: &str| from.nodes.iter().find(|node| node.id.as_str() == id);
    let mut steps: Vec<(&Node, usize)> = Vec::new();
    let mut node = find(layer_id);
    while let Some(at) = node.filter(|at| at.id != from.root_node_id) {
        let parent = find(at.parent_id.as_ref()?.as_str())?;
        if steps.len() > from.nodes.len() {
            return None;
        }
        let nth = children_alike(from, parent, at)
            .iter()
            .position(|item| item.id == at.id)?;
        steps.insert(0, (at, nth));
        node = Some(parent);
    }
    if steps.is_empty() {
        return None;
    }
    let mut at = to.nodes.iter().find(|node| node.id == to.root_node_id)?;
    for (like, nth) in steps {
        at = children_alike(to, at, like).get(nth)?;
    }
    Some(at.id.as_str().to_string())
}

/// The property of `to` that stands for `property`: with its key, else the first with its name and
/// kind.
fn same_property<'a>(
    to: &'a Component,
    property: &ComponentProperty,
) -> Option<&'a ComponentProperty> {
    let list = properties(to);
    list.iter()
        .find(|item| {
            property_key(item) == property_key(property) && item.prop_type == property.prop_type
        })
        .or_else(|| {
            list.iter()
                .find(|item| item.name == property.name && item.prop_type == property.prop_type)
        })
}

/// The key under which `to` takes the value that `from` has under `key`.
fn map_key(
    library: Library<'_>,
    from: &Component,
    to: &Component,
    key: &str,
    value: &Value,
    values: &Values,
) -> Option<String> {
    let taken = |candidate: &str| library.accepts(to, candidate, value, values);
    if let Some((head, rest)) = key.split_once('/') {
        let there = match_layer(from, head, to)?;
        let direct = format!("{there}/{rest}");
        if taken(&direct) {
            return Some(direct);
        }
        if rest.contains('/') {
            return None;
        }
        // A property of the component inside may have another key there.
        let inner = component_at_path(from, &[head], library.components, values)?;
        let next = component_at_path(to, &[there.as_str()], library.components, values)?;
        let property = properties(inner)
            .iter()
            .find(|item| property_key(item) == rest)?;
        let twin = format!("{there}/{}", property_key(same_property(next, property)?));
        return taken(&twin).then_some(twin);
    }
    if let Some(property) = properties(from)
        .iter()
        .find(|item| property_key(item) == key)
    {
        let twin = property_key(same_property(to, property)?).to_string();
        return taken(&twin).then_some(twin);
    }
    let layer = from.nodes.iter().find_map(|node| {
        key.strip_prefix(node.id.as_str())
            .and_then(|rest| rest.strip_prefix('.'))
            .map(|field| (node.id.as_str(), field))
    });
    let (layer, field) = layer.unwrap_or((from.root_node_id.as_str(), key));
    let there = match_layer(from, layer, to)?;
    let mut candidates = vec![format!("{there}.{field}")];
    if there == to.root_node_id.as_str() {
        candidates.push(field.to_string());
    }
    if let Some(direct) = candidates.into_iter().find(|candidate| taken(candidate)) {
        return Some(direct);
    }
    let driving = properties(to).iter().find(|item| {
        property_targets(item).iter().any(|target| {
            parse_target(to, target).is_some_and(|(node, parsed)| {
                node.id.as_str() == there && field_name(parsed) == field
            })
        })
    })?;
    let driving = property_key(driving).to_string();
    taken(&driving).then_some(driving)
}

fn field_name(field: PropertyField) -> &'static str {
    match field {
        PropertyField::Characters => "text.characters",
        PropertyField::Visible => "visible",
        PropertyField::Component => "component",
    }
}

/// The values of an instance when it changes from `from` to `to`, and the keys of those that wait
/// for another variant. A value that has a place moves to it; one that has none stays under its key.
/// A value in use wins over a resting one.
#[must_use]
pub fn carry_values(
    library: Library<'_>,
    values: &Values,
    set: &ComponentSet,
    from: &Component,
    to: &Component,
) -> (Values, Vec<String>) {
    let members = set_components(set, library.components);
    let owner = |key: &str| {
        if owns_key(from, key) {
            Some(from)
        } else {
            members
                .iter()
                .copied()
                .find(|member| member.id != from.id && owns_key(member, key))
        }
    };
    let rank = |key: &str| match owner(key) {
        Some(found) if found.id == from.id => 0,
        Some(found) => {
            1 + members
                .iter()
                .position(|member| member.id == found.id)
                .unwrap_or(members.len())
        }
        None => 1 + members.len(),
    };
    let mut keys: Vec<&String> = values.keys().collect();
    keys.sort_by_key(|key| rank(key));
    let mut out = Values::new();
    let mut claimed = HashSet::new();
    let mut resting = Vec::new();
    for key in keys {
        let value = &values[key];
        if owns_key(to, key) && library.accepts(to, key, value, values) {
            if claimed.insert(key.clone()) {
                out.insert(key.clone(), value.clone());
            }
            continue;
        }
        let next = owner(key).and_then(|source| map_key(library, source, to, key, value, values));
        if let Some(next) = next.filter(|next| !claimed.contains(next)) {
            claimed.insert(next.clone());
            out.insert(next, value.clone());
            continue;
        }
        if !claimed.contains(key) {
            out.insert(key.clone(), value.clone());
        }
        resting.push(key.clone());
    }
    (out, resting)
}

/// The variant that has the wanted values: it must have one of them, keeps as many of the other
/// values as it can, an earlier axis counting before a later one, and among equals is the first of
/// `among`.
#[must_use]
pub fn nearest_member<'a>(
    set: &ComponentSet,
    current: &[String],
    wanted: &BTreeMap<String, String>,
    among: impl Iterator<Item = &'a ComponentSetMember>,
) -> Option<&'a ComponentSetMember> {
    let score = |member: &ComponentSetMember| {
        let asked: Vec<usize> = set
            .axes
            .iter()
            .zip(&member.values)
            .map(|(axis, value)| usize::from(wanted.get(&axis.name) == Some(value)))
            .collect();
        let kept: Vec<usize> = set
            .axes
            .iter()
            .zip(&member.values)
            .enumerate()
            .map(|(at, (axis, value))| {
                usize::from(!wanted.contains_key(&axis.name) && current.get(at) == Some(value))
            })
            .collect();
        let mut out = vec![asked.iter().sum()];
        out.extend(&asked);
        out.push(kept.iter().sum());
        out.extend(&kept);
        out
    };
    let mut best: Option<(&ComponentSetMember, Vec<usize>)> = None;
    for member in among {
        let found = score(member);
        if best.as_ref().is_none_or(|(_, score)| found > *score) {
            best = Some((member, found));
        }
    }
    best.filter(|(_, score)| wanted.is_empty() || score[0] > 0)
        .map(|(member, _)| member)
}

/// The flags of a control at one moment.
#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ControlStateFlags {
    pub disabled: bool,
    pub pressed: bool,
    pub focused: bool,
    pub hovered: bool,
}

fn member_with<'a>(set: &'a ComponentSet, values: &[String]) -> Option<&'a ComponentSetMember> {
    set.members.iter().find(|member| {
        member.values.len() == values.len()
            && member
                .values
                .iter()
                .zip(values)
                .all(|(found, wanted)| found == wanted)
    })
}

/// The member of `set` to draw for an instance that stands on `current`, under `flags`.
/// Disabled, then pressed, then focus, then hover, then rest; the other axes stay as the
/// instance has them. A state a person chose on the screen keeps: an instance standing on a
/// state value stays there whatever the pointer does, except that a disabled control draws its
/// disabled look. A combination that does not exist keeps the rest member. Values travel by the
/// carry rule, so a caller changes the instance with [`variant_switch`], not by hand.
#[must_use]
pub fn state_member<'a>(
    set: &'a ComponentSet,
    current: &[String],
    flags: ControlStateFlags,
) -> Option<&'a ComponentSetMember> {
    let at = set.axes.iter().position(|axis| axis.states.is_some())?;
    let states = set.axes[at].states.as_ref()?;
    let look = |value: Option<&String>| -> Option<&'a ComponentSetMember> {
        let value = value?;
        let mut values = current.to_vec();
        values.get_mut(at)?.clone_from(value);
        member_with(set, &values)
    };
    // Disabled stands apart: its look when there is one, else the standing member,
    // never pressed, focus or hover.
    if flags.disabled {
        return look(states.disabled.as_ref()).or_else(|| member_with(set, current));
    }
    if flags.pressed {
        if let Some(found) = look(states.pressed.as_ref()) {
            return Some(found);
        }
    }
    if flags.focused {
        if let Some(found) = look(states.focus.as_ref()) {
            return Some(found);
        }
    }
    if flags.hovered {
        if let Some(found) = look(states.hover.as_ref()) {
            return Some(found);
        }
    }
    member_with(set, current)
}

/// The variant of an instance that a change of some values of its set asks for.
///
/// # Errors
/// A value the axis does not have, or one that no variant has.
pub fn member_for<'a>(
    set: &'a ComponentSet,
    component_id: &Id,
    selection: &BTreeMap<String, String>,
) -> Result<&'a ComponentSetMember, String> {
    let member = set
        .members
        .iter()
        .find(|item| &item.component_id == component_id)
        .ok_or_else(|| format!("the set '{}' has no such variant", set.name))?;
    let mut wanted = BTreeMap::new();
    for (name, value) in selection {
        let Some(at) = set.axes.iter().position(|axis| &axis.name == name) else {
            continue;
        };
        if !set.axes[at].values.contains(value) {
            return Err(format!(
                "'{value}' is not a value of '{name}' in the set '{}'",
                set.name
            ));
        }
        if member.values.get(at) != Some(value) {
            wanted.insert(name.clone(), value.clone());
        }
    }
    if wanted.is_empty() {
        return Ok(member);
    }
    nearest_member(set, &member.values, &wanted, set.members.iter()).ok_or_else(|| {
        let asked: Vec<String> = wanted
            .iter()
            .map(|(name, value)| format!("{name}={value}"))
            .collect();
        format!(
            "the set '{}' has no variant with {}",
            set.name,
            asked.join(", ")
        )
    })
}

fn root_of(component: &Component) -> Option<&Node> {
    component
        .nodes
        .iter()
        .find(|node| node.id == component.root_node_id)
}

/// What an instance becomes on another variant of its set.
pub struct VariantSwitch {
    pub node: Node,
    /// Which layers of the content are in another slot of the other variant.
    pub slots: Vec<SlotRekey>,
}

/// The component an instance is drawn with: the one of the pinned release, else the live one.
#[must_use]
pub fn component_in_use<'a>(document: &'a Document, id: &Id) -> Option<&'a Component> {
    pinned_release(document)
        .and_then(|release| component(&release.components, id))
        .or_else(|| component(&document.components, id))
}

/// What an instance becomes on another variant of its set.
///
/// # Errors
/// Content in a slot that the other variant cannot take.
pub fn variant_switch(
    document: &Document,
    components: &[Component],
    node: &Node,
    set: &ComponentSet,
    to: &Component,
) -> Result<VariantSwitch, String> {
    let from = node
        .component_ref
        .as_ref()
        .and_then(|id| component(components, id))
        .ok_or_else(|| format!("instance {} has no component", node.id))?;
    let fills: Vec<&Node> = node
        .children
        .iter()
        .filter_map(|id| {
            document
                .manifest
                .pages
                .iter()
                .flat_map(|page| &page.nodes)
                .chain(document.components.iter().flat_map(|item| &item.nodes))
                .find(|child| &child.id == id)
        })
        .collect();
    switch_with(document, components, node, set, from, to, &fills)
}

/// The variant an instance is drawn with in a width range of this name, or `None` when it stays as it
/// is. `content` is what stands in its slots. It carries values, size and content as a switch by hand
/// does; content the other variant cannot take keeps the instance as it is.
#[must_use]
pub fn width_switch(
    document: &Document,
    sets: &[ComponentSet],
    node: &Node,
    range_name: &str,
    content: &[&Node],
) -> Option<VariantSwitch> {
    let id = node.component_ref.as_ref()?;
    let (set, _) = set_of_component(sets, id)?;
    let member = member_for_width(set, id, range_name)?;
    let from = component(&document.components, id)?;
    let to = component(&document.components, &member.component_id)?;
    switch_with(document, &document.components, node, set, from, to, content).ok()
}

fn switch_with(
    document: &Document,
    components: &[Component],
    node: &Node,
    set: &ComponentSet,
    from: &Component,
    to: &Component,
    fills: &[&Node],
) -> Result<VariantSwitch, String> {
    let library = Library {
        tokens: &document.tokens,
        components,
    };
    let mut moved = node.clone();
    moved.overrides = carry_values(library, &node.overrides, set, from, to).0;
    if let (Some(before), Some(after)) = (root_of(from), root_of(to)) {
        follow_size(&mut moved, before, after);
    }
    if let Some(choices) = &mut moved.variant {
        carry_choices(from, to, choices);
    }
    moved.variant = moved.variant.filter(|choices| !choices.is_empty());
    moved.component_ref = Some(to.id.clone());
    let mut slots = Vec::new();
    if !node.children.is_empty() {
        let refused = |issue: String| {
            format!(
                "variant '{}' cannot take the content of the slot: {issue}",
                to.name
            )
        };
        slots = carry_slot_content(from, to, fills).map_err(refused)?;
        // A slot with an id keeps what it has and marks what does not fit.
        if !has_slot_ids(to)
            && let Some(issue) = slot_fill_issue(to, &moved, fills)
        {
            return Err(refused(issue));
        }
    }
    Ok(VariantSwitch { node: moved, slots })
}

/// What a change leaves no variant for, on one instance.
pub struct RestingDrop {
    pub node_id: Id,
    pub keys: Vec<String>,
    /// Names of rule choices that no variant has any more.
    pub choices: Vec<String>,
}

/// Sets with the components they group, before or after a change.
#[derive(Clone, Copy)]
pub struct SetsAndComponents<'a> {
    pub sets: &'a [ComponentSet],
    pub components: &'a [Component],
}

/// What no variant takes any more once `after` stands where `before` stood.
#[must_use]
pub fn orphaned_resting(
    document: &Document,
    before: SetsAndComponents<'_>,
    after: SetsAndComponents<'_>,
) -> Vec<RestingDrop> {
    let was = Library {
        tokens: &document.tokens,
        components: before.components,
    };
    let now = Library {
        tokens: &document.tokens,
        components: after.components,
    };
    let nodes = document
        .manifest
        .pages
        .iter()
        .flat_map(|page| &page.nodes)
        .chain(after.components.iter().flat_map(|item| &item.nodes));
    let mut drops = Vec::new();
    for node in nodes {
        let Some(own) = node
            .component_ref
            .as_ref()
            .filter(|_| node.kind == NodeKind::Instance)
            .and_then(|id| component(after.components, id))
        else {
            continue;
        };
        let held = siblings_of(before.sets, &own.id, before.components);
        if held.is_empty() {
            continue;
        }
        let left = siblings_of(after.sets, &own.id, after.components);
        let keys: Vec<String> = node
            .overrides
            .iter()
            .filter(|(key, value)| {
                was.rests_for(&held, key, value, &node.overrides)
                    && !now.rests_for(&left, key, value, &node.overrides)
                    && !now.accepts(own, key, value, &node.overrides)
            })
            .map(|(key, _)| key.clone())
            .collect();
        // A choice of the default says nothing, so it is never counted.
        let said = |name: &str, value: &str| {
            !held.iter().any(|item| {
                axis_of(item, name).and_then(|axis| axis.default_value.as_deref()) == Some(value)
            })
        };
        let choices: Vec<String> = node
            .variant
            .iter()
            .flatten()
            .filter(|(name, value)| {
                said(name, value)
                    && held.iter().any(|item| has_choice(item, name, value))
                    && !has_choice(own, name, value)
                    && !left.iter().any(|item| has_choice(item, name, value))
            })
            .map(|(name, _)| name.clone())
            .chain(
                // The variable on a choice nobody has any more goes with it.
                node.variant_tokens
                    .keys()
                    .filter(|name| {
                        !node.variant.iter().flatten().any(|(held, _)| held == *name)
                            && held.iter().any(|item| axis_of(item, name).is_some())
                            && axis_of(own, name).is_none()
                            && !left.iter().any(|item| axis_of(item, name).is_some())
                    })
                    .cloned(),
            )
            .collect();
        if !keys.is_empty() || !choices.is_empty() {
            drops.push(RestingDrop {
                node_id: node.id.clone(),
                keys,
                choices,
            });
        }
    }
    drops
}

pub fn drop_resting(document: &mut Document, drops: &[RestingDrop]) {
    let nodes = document
        .manifest
        .pages
        .iter_mut()
        .flat_map(|page| page.nodes.iter_mut())
        .chain(
            document
                .components
                .iter_mut()
                .flat_map(|item| item.nodes.iter_mut()),
        );
    for node in nodes {
        let Some(found) = drops.iter().find(|item| item.node_id == node.id) else {
            continue;
        };
        for key in &found.keys {
            node.overrides.remove(key);
        }
        if let Some(choices) = &mut node.variant {
            for name in &found.choices {
                choices.remove(name);
            }
        }
        node.variant = node.variant.take().filter(|choices| !choices.is_empty());
        node.variant_tokens
            .retain(|name, _| !found.choices.contains(name));
    }
}

/// "3 values kept for other variants, in 2 instances"
#[must_use]
pub fn resting_text(drops: &[RestingDrop]) -> String {
    let values: usize = drops
        .iter()
        .map(|item| item.keys.len() + item.choices.len())
        .sum();
    format!(
        "{values} {} kept for other variants, in {} {}",
        if values == 1 { "value" } else { "values" },
        drops.len(),
        if drops.len() == 1 {
            "instance"
        } else {
            "instances"
        }
    )
}

/// Which variant an instance has at a place inside it that it has a value for.
pub struct InnerChoice {
    node_id: Id,
    path: Vec<String>,
    component: Id,
}

fn chosen_at<'a>(
    node: &Node,
    path: &[String],
    components: &'a [Component],
) -> Option<&'a Component> {
    let own = component(components, node.component_ref.as_ref()?)?;
    let way: Vec<&str> = path.iter().map(String::as_str).collect();
    component_at_path(own, &way, components, &node.overrides)
}

#[must_use]
pub fn inner_choices(
    document: &Document,
    sets: &[ComponentSet],
    components: &[Component],
) -> Vec<InnerChoice> {
    let nodes = document
        .manifest
        .pages
        .iter()
        .flat_map(|page| &page.nodes)
        .chain(components.iter().flat_map(|item| &item.nodes));
    let mut found = Vec::new();
    for node in nodes.filter(|node| node.kind == NodeKind::Instance) {
        let mut seen = HashSet::new();
        for key in node.overrides.keys() {
            let parts: Vec<String> = key.split('/').map(str::to_string).collect();
            for depth in 1..parts.len() {
                let path = parts[..depth].to_vec();
                if !seen.insert(path.clone()) {
                    continue;
                }
                if let Some(chosen) = chosen_at(node, &path, components)
                    && set_of_component(sets, &chosen.id).is_some()
                {
                    found.push(InnerChoice {
                        node_id: node.id.clone(),
                        path,
                        component: chosen.id.clone(),
                    });
                }
            }
        }
    }
    found.sort_by_key(|item| item.path.len());
    found
}

/// The values of outer instances follow a layer inside them that went to another variant: by a
/// change of the component around it, or by a swap property. Returns the instances changed.
pub fn carry_inner_values(
    document: &mut Document,
    sets: &[ComponentSet],
    components: &[Component],
    before: &[InnerChoice],
) -> Vec<Id> {
    let mut changed = Vec::new();
    for choice in before {
        let Some(node) = document
            .manifest
            .pages
            .iter()
            .flat_map(|page| &page.nodes)
            .chain(document.components.iter().flat_map(|item| &item.nodes))
            .find(|node| node.id == choice.node_id)
        else {
            continue;
        };
        let Some(now) = chosen_at(node, &choice.path, components) else {
            continue;
        };
        let set = sets.iter().find(|set| {
            [&choice.component, &now.id]
                .iter()
                .all(|id| set.members.iter().any(|item| &item.component_id == *id))
        });
        let (Some(set), Some(from)) = (set, component(components, &choice.component)) else {
            continue;
        };
        if now.id == from.id {
            continue;
        }
        let prefix = format!("{}/", choice.path.join("/"));
        let inner: Values = node
            .overrides
            .iter()
            .filter_map(|(key, value)| {
                key.strip_prefix(&prefix)
                    .map(|rest| (rest.to_string(), value.clone()))
            })
            .collect();
        if inner.is_empty() {
            continue;
        }
        let library = Library {
            tokens: &document.tokens,
            components,
        };
        let (carried, _) = carry_values(library, &inner, set, from, now);
        let Some(node) = document
            .manifest
            .pages
            .iter_mut()
            .flat_map(|page| page.nodes.iter_mut())
            .chain(
                document
                    .components
                    .iter_mut()
                    .flat_map(|item| item.nodes.iter_mut()),
            )
            .find(|node| node.id == choice.node_id)
        else {
            continue;
        };
        node.overrides.retain(|key, _| !key.starts_with(&prefix));
        node.overrides.extend(
            carried
                .into_iter()
                .map(|(key, value)| (format!("{prefix}{key}"), value)),
        );
        changed.push(choice.node_id.clone());
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// `count` variants of `layers` layers each, on one axis.
    fn case(count: usize, layers: usize) -> (Vec<ComponentSet>, Vec<Component>) {
        let components = (0..count)
            .map(|at| {
                let nodes: Vec<Value> = (0..layers)
                    .map(|layer| {
                        json!({
                            "id": format!("v{at}-{layer}"), "kind": "frame", "name": "Layer", "parent_id": null, "children": [],
                            "visible": true, "locked": false, "geometry": { "x": 0, "y": 0, "width": 1, "height": 1, "rotation": 0 },
                            "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [10, 10], "paint": "none",
                            "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
                        })
                    })
                    .collect();
                serde_json::from_value(json!({
                    "id": format!("v{at}"), "name": "Variant", "root_node_id": format!("v{at}-0"), "nodes": nodes, "overrides_whitelist": []
                }))
                .expect("a component")
            })
            .collect();
        let values: Vec<String> = (0..count).map(|at| format!("Value {at}")).collect();
        let set = serde_json::from_value(json!({
            "id": "set", "name": "Set", "axes": [{ "name": "Kind", "values": values }],
            "members": (0..count).map(|at| json!({ "component_id": format!("v{at}"), "values": [format!("Value {at}")] })).collect::<Vec<_>>()
        }))
        .expect("a set");
        (vec![set], components)
    }

    /// A set of `count` one-layer variants on the axes given, each member taking the value at its
    /// position of every axis.
    fn states_case(
        axes: &Value,
        member_values: &[Vec<&str>],
    ) -> (Vec<ComponentSet>, Vec<Component>) {
        let (_, components) = case(member_values.len(), 1);
        let set: ComponentSet = serde_json::from_value(json!({
            "id": "set", "name": "Button", "axes": axes,
            "members": member_values.iter().enumerate().map(|(at, values)| json!({
                "component_id": format!("v{at}"), "values": values
            })).collect::<Vec<_>>()
        }))
        .expect("a set");
        (vec![set], components)
    }

    #[test]
    fn states_are_written_only_when_there_are_some() {
        let (sets, components) = states_case(
            &json!([{ "name": "State", "values": ["Default", "Hover", "Focus", "Down", "Off"],
                    "states": { "hover": "Hover", "focus": "Focus", "pressed": "Down", "disabled": "Off" } }]),
            &[vec!["Default"], vec!["Hover"], vec!["Focus"], vec!["Down"]],
        );
        assert_eq!(component_sets_issue(&sets, &components), None);
        let written = serde_json::to_value(&sets[0]).expect("a set as JSON");
        assert_eq!(
            written["axes"][0]["states"],
            json!({ "hover": "Hover", "focus": "Focus", "pressed": "Down", "disabled": "Off" })
        );
        let back: ComponentSet = serde_json::from_value(written).expect("the set back");
        assert_eq!(back, sets[0]);

        let (plain, components) = states_case(
            &json!([{ "name": "State", "values": ["Default", "Hover"] }]),
            &[vec!["Default"], vec!["Hover"]],
        );
        assert_eq!(component_sets_issue(&plain, &components), None);
        assert!(
            !serde_json::to_value(&plain[0]).expect("a set as JSON")["axes"][0]
                .as_object()
                .expect("an axis")
                .contains_key("states")
        );
    }

    #[test]
    fn states_are_refused_with_the_set_and_axis_by_name() {
        let members = vec![vec!["Default"], vec!["Hover"]];
        for (axes, refusal) in [
            (
                json!([
                    { "name": "State", "values": ["Default", "Hover"], "states": { "hover": "Hover" } },
                    { "name": "Size", "values": ["Small", "Large"], "states": { "hover": "Large" } }
                ]),
                "only one axis may have states",
            ),
            (
                json!([{ "name": "State", "values": ["Default", "Hover"], "states": { "hover": "Shiny" } }]),
                "which the axis does not have",
            ),
            (
                json!([{ "name": "State", "values": ["Default", "Hover", "Focus"], "states": { "hover": "Hover", "focus": "Hover" } }]),
                "uses the value 'Hover' for two states",
            ),
            (
                json!([{ "name": "State", "values": ["Default", "Hover"], "states": {} }]),
                "states with no look",
            ),
            (
                json!([{ "name": "State", "values": ["Default", "Hover"], "states": { "hover": "Default" } }]),
                "rest value",
            ),
        ] {
            let (sets, components) = states_case(&axes, &members);
            let issue = component_sets_issue(&sets, &components).expect("a refusal");
            assert!(
                issue.contains("Button") && issue.contains("'State'") && issue.contains(refusal),
                "{issue}"
            );
            assert!(!issue.contains("'set'"), "{issue}");
        }
        // An unknown key is not read at all.
        assert!(serde_json::from_value::<ComponentSet>(json!({
            "id": "set", "name": "Button",
            "axes": [{ "name": "State", "values": ["Default", "Hover"], "states": { "active": "Hover" } }],
            "members": [{ "component_id": "v0", "values": ["Default"] }]
        })).is_err());
    }

    #[test]
    fn a_document_with_states_uses_the_feature() {
        let document = |sets: Value| -> Document {
            serde_json::from_value(json!({
                "manifest": { "format_version": 1, "document_id": "doc", "project_id": "proj", "title": "T",
                    "created_at": "2026-12-25T00:00:00Z", "updated_at": "2026-12-25T00:00:00Z", "pages": [], "active_branch": null, "revision": 1 },
                "tokens": [], "components": [], "component_sets": sets
            })).expect("a document")
        };
        let with = document(json!([{ "id": "set", "name": "Button",
            "axes": [{ "name": "State", "values": ["Default", "Hover"], "states": { "hover": "Hover" } }],
            "members": [{ "component_id": "v0", "values": ["Default"] }] }]));
        assert!(document_uses_component_states(&with));
        let without = document(json!([{ "id": "set", "name": "Button",
            "axes": [{ "name": "State", "values": ["Default", "Hover"] }],
            "members": [{ "component_id": "v0", "values": ["Default"] }] }]));
        assert!(!document_uses_component_states(&without));
    }

    fn control_set(members: &[(&str, [&str; 2])]) -> ComponentSet {
        serde_json::from_value(json!({
            "id": "buttons", "name": "Button",
            "axes": [
                { "name": "State", "values": ["Default", "Hover", "Focus", "Down", "Off"],
                  "states": { "hover": "Hover", "focus": "Focus", "pressed": "Down", "disabled": "Off" } },
                { "name": "Size", "values": ["Small", "Large"] }
            ],
            "members": members.iter().map(|(value, sizes)| json!({ "component_id": format!("{}-{}", value, sizes[1]), "values": [value, sizes[1]] })).collect::<Vec<_>>(),
        })).expect("a control set")
    }

    fn control_set_states(
        members: &[(&str, [&str; 2])],
        states: serde_json::Value,
    ) -> ComponentSet {
        serde_json::from_value(json!({
            "id": "buttons", "name": "Button",
            "axes": [
                { "name": "State", "values": ["Default", "Hover", "Focus", "Down", "Off"], "states": states },
                { "name": "Size", "values": ["Small", "Large"] }
            ],
            "members": members.iter().map(|(value, sizes)| json!({ "component_id": format!("{}-{}", value, sizes[1]), "values": [value, sizes[1]] })).collect::<Vec<_>>(),
        })).expect("a control set")
    }

    fn control_set_without_pressed(members: &[(&str, [&str; 2])]) -> ComponentSet {
        control_set_states(
            members,
            json!({ "hover": "Hover", "focus": "Focus", "disabled": "Off" }),
        )
    }

    fn control_set_without_disabled(members: &[(&str, [&str; 2])]) -> ComponentSet {
        control_set_states(
            members,
            json!({ "hover": "Hover", "focus": "Focus", "pressed": "Down" }),
        )
    }

    fn all_members() -> Vec<(&'static str, [&'static str; 2])> {
        ["Default", "Hover", "Focus", "Down", "Off"]
            .into_iter()
            .flat_map(|value| {
                ["Small", "Large"]
                    .into_iter()
                    .map(move |size| (value, [value, size]))
            })
            .collect()
    }

    #[test]
    fn state_member_orders_all_16_combinations() {
        let set = control_set(&all_members());
        let current = vec!["Default".to_string(), "Small".to_string()];
        let mut expected = Vec::new();
        for disabled in [false, true] {
            for pressed in [false, true] {
                for focused in [false, true] {
                    for hovered in [false, true] {
                        let want = if disabled {
                            "Off-Small"
                        } else if pressed {
                            "Down-Small"
                        } else if focused {
                            "Focus-Small"
                        } else if hovered {
                            "Hover-Small"
                        } else {
                            "Default-Small"
                        };
                        expected.push((
                            ControlStateFlags {
                                disabled,
                                pressed,
                                focused,
                                hovered,
                            },
                            want,
                        ));
                    }
                }
            }
        }
        assert_eq!(expected.len(), 16);
        for (flags, want) in expected {
            let found =
                state_member(&set, &current, flags).map(|member| member.component_id.as_str());
            assert_eq!(found, Some(want), "{flags:?}");
        }
        // The other axes stay as the instance has them.
        let large = vec!["Default".to_string(), "Large".to_string()];
        assert_eq!(
            state_member(
                &set,
                &large,
                ControlStateFlags {
                    hovered: true,
                    ..Default::default()
                }
            )
            .map(|member| member.component_id.as_str()),
            Some("Hover-Large")
        );
    }

    #[test]
    fn state_member_keeps_the_standing_member_without_a_look_and_disabled_wins() {
        let mut members = all_members();
        members.retain(|(value, sizes)| !(*value == "Hover" && sizes[1] == "Large"));
        let set = control_set(&members);
        let large = vec!["Default".to_string(), "Large".to_string()];
        assert_eq!(
            state_member(
                &set,
                &large,
                ControlStateFlags {
                    hovered: true,
                    ..Default::default()
                }
            )
            .map(|member| member.component_id.as_str()),
            Some("Default-Large")
        );
        let off = vec!["Off".to_string(), "Small".to_string()];
        assert_eq!(
            state_member(
                &set,
                &off,
                ControlStateFlags {
                    hovered: true,
                    ..Default::default()
                }
            )
            .map(|member| member.component_id.as_str()),
            Some("Hover-Small")
        );
        let hover = vec!["Hover".to_string(), "Small".to_string()];
        assert_eq!(
            state_member(
                &set,
                &hover,
                ControlStateFlags {
                    pressed: true,
                    ..Default::default()
                }
            )
            .map(|member| member.component_id.as_str()),
            Some("Down-Small")
        );
        assert_eq!(
            state_member(
                &set,
                &hover,
                ControlStateFlags {
                    disabled: true,
                    ..Default::default()
                }
            )
            .map(|member| member.component_id.as_str()),
            Some("Off-Small")
        );
    }

    #[test]
    fn state_member_falls_through_a_flag_without_a_look() {
        // No pressed look: hover and focus are not hidden under the finger.
        let set = control_set_without_pressed(&all_members());
        let small = vec!["Default".to_string(), "Small".to_string()];
        assert_eq!(
            state_member(
                &set,
                &small,
                ControlStateFlags {
                    pressed: true,
                    hovered: true,
                    ..Default::default()
                }
            )
            .map(|member| member.component_id.as_str()),
            Some("Hover-Small")
        );
        assert_eq!(
            state_member(
                &set,
                &small,
                ControlStateFlags {
                    pressed: true,
                    focused: true,
                    ..Default::default()
                }
            )
            .map(|member| member.component_id.as_str()),
            Some("Focus-Small")
        );
        assert_eq!(
            state_member(
                &set,
                &small,
                ControlStateFlags {
                    pressed: true,
                    ..Default::default()
                }
            )
            .map(|member| member.component_id.as_str()),
            Some("Default-Small")
        );
        // Disabled without a look draws the standing member, never pressed, focus or hover.
        let no_disabled = control_set_without_disabled(&all_members());
        assert_eq!(
            state_member(
                &no_disabled,
                &small,
                ControlStateFlags {
                    disabled: true,
                    pressed: true,
                    focused: true,
                    hovered: true
                }
            )
            .map(|member| member.component_id.as_str()),
            Some("Default-Small")
        );
        let hover = vec!["Hover".to_string(), "Small".to_string()];
        assert_eq!(
            state_member(
                &no_disabled,
                &hover,
                ControlStateFlags {
                    disabled: true,
                    hovered: true,
                    ..Default::default()
                }
            )
            .map(|member| member.component_id.as_str()),
            Some("Hover-Small")
        );
    }

    #[test]
    fn state_member_falls_through_a_look_this_size_does_not_have() {
        let mut members = all_members();
        members.retain(|(value, sizes)| !(*value == "Focus" && sizes[1] == "Large"));
        let set = control_set(&members);
        let large = vec!["Default".to_string(), "Large".to_string()];
        assert_eq!(
            state_member(
                &set,
                &large,
                ControlStateFlags {
                    focused: true,
                    hovered: true,
                    ..Default::default()
                }
            )
            .map(|member| member.component_id.as_str()),
            Some("Hover-Large")
        );
        let mut members = all_members();
        members.retain(|(value, sizes)| !(*value == "Down" && sizes[1] == "Large"));
        let set = control_set(&members);
        assert_eq!(
            state_member(
                &set,
                &large,
                ControlStateFlags {
                    pressed: true,
                    hovered: true,
                    ..Default::default()
                }
            )
            .map(|member| member.component_id.as_str()),
            Some("Hover-Large")
        );
    }

    #[test]
    fn a_set_has_at_most_500_variants_and_4000_layers() {
        for (count, layers, refusal) in [
            (500, 8, None),
            (501, 1, Some("set 'set': axis 'Kind' needs values")),
            (400, 11, Some("set 'set' has more than 4000 layers")),
        ] {
            let (sets, components) = case(count, layers);
            let issue = component_sets_issue(&sets, &components);
            match refusal {
                None => assert_eq!(issue, None),
                Some(words) => assert!(
                    issue.as_deref().is_some_and(|text| text.starts_with(words)),
                    "{issue:?}"
                ),
            }
        }
    }
}
