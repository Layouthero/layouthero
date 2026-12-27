//! V5-F10: component properties. A property is a named way to values an instance can set already;
//! this module has what a definition may be and what a value may be. Mirrors
//! `componentProperties.ts`.

use crate::components::{ComponentProperty, ComponentPropertyType};
use crate::{Component, Id, Node, NodeKind, Token, TokenKind};
use serde_json::Value;
use std::collections::HashSet;

/// The required feature of the fields below.
pub const COMPONENT_PROPERTIES_2_FEATURE: &str = "components.properties.2";

pub const MAX_PROPERTIES: usize = 100;
pub const MAX_PROPERTY_NAME: usize = 64;
pub const MAX_CHOICES: usize = 100;
pub const MAX_CHOICE_LENGTH: usize = 200;
pub const MAX_PROPERTY_LAYERS: usize = 20;
pub const MAX_PREFERRED: usize = 50;
pub const MAX_NESTED_PROPERTIES: usize = 20;
pub const MAX_PROPERTY_TEXT: usize = 10_000;

/// What a property sets on a layer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PropertyField {
    Characters,
    Visible,
    Component,
}

impl PropertyField {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Characters => "text.characters",
            Self::Visible => "visible",
            Self::Component => "component",
        }
    }

    /// The variable slot of a layer that sets the same value; a swap has none.
    #[must_use]
    pub const fn binding_slot(self) -> Option<&'static str> {
        match self {
            Self::Characters => Some("characters"),
            Self::Visible => Some("visible"),
            Self::Component => None,
        }
    }

    fn parse(field: &str) -> Option<Self> {
        [Self::Characters, Self::Visible, Self::Component]
            .into_iter()
            .find(|item| item.as_str() == field)
    }
}

/// The field a property of each kind drives. A later kind of value is one more line here.
#[must_use]
pub const fn property_field(kind: ComponentPropertyType) -> PropertyField {
    match kind {
        ComponentPropertyType::Boolean => PropertyField::Visible,
        ComponentPropertyType::Text | ComponentPropertyType::Select => PropertyField::Characters,
        ComponentPropertyType::Instance => PropertyField::Component,
    }
}

#[must_use]
pub const fn property_type_name(kind: ComponentPropertyType) -> &'static str {
    match kind {
        ComponentPropertyType::Boolean => "boolean",
        ComponentPropertyType::Text => "text",
        ComponentPropertyType::Select => "select",
        ComponentPropertyType::Instance => "instance",
    }
}

/// The key under which instances keep the value: the name, where the property has no id of its own.
#[must_use]
pub fn property_key(property: &ComponentProperty) -> &str {
    property.id.as_deref().unwrap_or(&property.name)
}

#[must_use]
pub fn property_targets(property: &ComponentProperty) -> &[String] {
    match (&property.targets, &property.target) {
        (Some(targets), _) => targets,
        (None, Some(target)) => std::slice::from_ref(target),
        (None, None) => &[],
    }
}

#[must_use]
pub fn properties(component: &Component) -> &[ComponentProperty] {
    component.properties.as_deref().unwrap_or_default()
}

#[must_use]
pub fn find_property<'a>(component: &'a Component, key: &str) -> Option<&'a ComponentProperty> {
    properties(component)
        .iter()
        .find(|property| property_key(property) == key)
}

/// The layer and field a target names; a target without a layer is the root. None when it names
/// none.
#[must_use]
pub fn parse_target<'a>(
    component: &'a Component,
    target: &str,
) -> Option<(&'a Node, PropertyField)> {
    let (layer_id, field) = if let Some(field) = PropertyField::parse(target) {
        (component.root_node_id.as_str(), field)
    } else {
        let (layer, field) = target.split_once('.')?;
        (layer, PropertyField::parse(field)?)
    };
    let layer = component
        .nodes
        .iter()
        .find(|node| node.id.as_str() == layer_id)?;
    Some((layer, field))
}

/// Why `target` cannot be driven by a property of `kind`; `None` when it can.
#[must_use]
pub fn target_issue(
    component: &Component,
    kind: ComponentPropertyType,
    target: &str,
) -> Option<String> {
    let Some((layer, field)) = parse_target(component, target) else {
        return Some(format!("'{target}' names no layer value of the component"));
    };
    if property_field(kind) != field {
        return Some(format!(
            "'{target}' is not what a {} property sets",
            property_type_name(kind)
        ));
    }
    match field {
        PropertyField::Visible if layer.id == component.root_node_id => {
            Some("the root is shown by each instance itself".to_string())
        }
        PropertyField::Characters if layer.kind != NodeKind::Text => {
            Some(format!("layer '{}' is not a text", layer.name))
        }
        PropertyField::Component
            if layer.kind != NodeKind::Instance || layer.component_ref.is_none() =>
        {
            Some(format!(
                "layer '{}' is not a component inside this one",
                layer.name
            ))
        }
        PropertyField::Component if !layer.children.is_empty() => Some(format!(
            "layer '{}' has content in its slot, so it cannot be swapped",
            layer.name
        )),
        _ => None,
    }
}

/// `{token_id}` as a value of a property, or `None`.
#[must_use]
pub fn token_value_id(value: &Value) -> Option<&str> {
    let map = value.as_object()?;
    if map.len() != 1 {
        return None;
    }
    map.get("token_id")?.as_str()
}

const fn json_type_name(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) | Value::Object(_) => "object",
    }
}

/// Why `value` is not a value of `property`; `None` when it is. `tokens` lets a variable give a text
/// or a yes/no.
#[must_use]
pub fn property_value_issue(
    property: &ComponentProperty,
    value: &Value,
    tokens: Option<&[Token]>,
) -> Option<String> {
    use ComponentPropertyType as Kind;
    let name = &property.name;
    let kind = property.prop_type;
    let keyed = property.id.is_some();
    if keyed
        && matches!(kind, Kind::Text | Kind::Boolean)
        && let Some(token_id) = token_value_id(value)
        && let Some(tokens) = tokens
    {
        let Some(token) = tokens.iter().find(|token| token.id.as_str() == token_id) else {
            return Some(format!(
                "property '{name}' references unknown token '{token_id}'"
            ));
        };
        let wanted = if kind == Kind::Text {
            TokenKind::Text
        } else {
            TokenKind::Boolean
        };
        return (token.kind != wanted).then(|| {
            format!(
                "property '{name}' requires a {} token",
                property_type_name(kind)
            )
        });
    }
    let got = json_type_name(value);
    match kind {
        Kind::Boolean => {
            (!value.is_boolean()).then(|| format!("property '{name}' expects boolean, got {got}"))
        }
        Kind::Text => match value.as_str() {
            None => Some(format!("property '{name}' expects text, got {got}")),
            Some(text) => (keyed && text.chars().count() > MAX_PROPERTY_TEXT)
                .then(|| format!("property '{name}' holds at most {MAX_PROPERTY_TEXT} characters")),
        },
        Kind::Select => match value.as_str() {
            None => Some(format!(
                "property '{name}' expects select string, got {got}"
            )),
            Some(choice) => {
                let options = property.options.as_deref().unwrap_or_default();
                (!options.iter().any(|option| option == choice)).then(|| {
                    format!(
                        "property '{name}' value '{choice}' is not one of [{}]",
                        options.join(", ")
                    )
                })
            }
        },
        Kind::Instance => value
            .as_str()
            .is_none_or(|id| Id::parse(id).is_err())
            .then(|| format!("property '{name}' expects the id of a component")),
    }
}

fn choices_issue(property: &ComponentProperty) -> Option<String> {
    let name = &property.name;
    if property.prop_type != ComponentPropertyType::Select {
        return property.options.as_ref().map(|_| {
            format!(
                "property '{name}' of type '{}' cannot declare options",
                property_type_name(property.prop_type)
            )
        });
    }
    let options = property.options.as_deref().unwrap_or_default();
    if options.is_empty() {
        return Some(format!(
            "select property '{name}' must declare non-empty options"
        ));
    }
    let keyed = property.id.is_some();
    if keyed && options.len() > MAX_CHOICES {
        return Some(format!(
            "select property '{name}' has more than {MAX_CHOICES} options"
        ));
    }
    let mut seen = HashSet::new();
    for option in options {
        if option.trim().is_empty() {
            return Some(format!("select property '{name}' has blank option"));
        }
        if keyed && option.chars().count() > MAX_CHOICE_LENGTH {
            return Some(format!(
                "select property '{name}' has an option over {MAX_CHOICE_LENGTH} characters"
            ));
        }
        if !seen.insert(option) {
            return Some(format!(
                "select property '{name}' has duplicate option '{option}'"
            ));
        }
    }
    None
}

fn preferred_issue(property: &ComponentProperty) -> Option<String> {
    let name = &property.name;
    let preferred = property.preferred.as_ref()?;
    if property.prop_type != ComponentPropertyType::Instance || property.id.is_none() {
        return Some(format!("property '{name}' cannot prefer components"));
    }
    if preferred.len() > MAX_PREFERRED {
        return Some(format!(
            "property '{name}' prefers at most {MAX_PREFERRED} components"
        ));
    }
    if !preferred.iter().all(|id| Id::parse(id).is_ok()) {
        return Some(format!(
            "property '{name}' prefers what is not a component id"
        ));
    }
    (preferred.iter().collect::<HashSet<_>>().len() != preferred.len())
        .then(|| format!("property '{name}' prefers a component twice"))
}

/// Targets of a property with an id. The one `target` of an older property is checked as it always
/// was.
fn targets_issue(
    component: &Component,
    property: &ComponentProperty,
    driven: &mut HashSet<String>,
) -> Option<String> {
    let name = &property.name;
    if property.id.is_none() {
        if property.targets.is_some() {
            return Some(format!(
                "property '{name}' needs an id to drive a list of layers"
            ));
        }
        return (property.prop_type == ComponentPropertyType::Instance)
            .then(|| format!("property '{name}' needs an id to swap a component"));
    }
    if property.target.is_some() {
        return Some(format!(
            "property '{name}' has an id, so its layers stand in 'targets'"
        ));
    }
    let targets = property.targets.as_ref()?;
    if targets.len() > MAX_PROPERTY_LAYERS {
        return Some(format!(
            "property '{name}' drives at most {MAX_PROPERTY_LAYERS} layers"
        ));
    }
    for target in targets {
        if let Some(issue) = target_issue(component, property.prop_type, target) {
            return Some(format!("property '{name}' target: {issue}"));
        }
        let (layer, field) = parse_target(component, target)?;
        if !driven.insert(format!("{}.{}", layer.id, field.as_str())) {
            return Some(format!(
                "property '{name}' target: '{target}' is driven already"
            ));
        }
    }
    None
}

fn is_property_id(id: &str) -> bool {
    id.len() <= 64
        && id.starts_with(|c: char| c.is_ascii_alphabetic())
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// What is wrong with the properties, the shown nested layers and the switches of a component;
/// `None` when nothing.
#[must_use]
pub fn property_definitions_issue(component: &Component) -> Option<String> {
    let mut names = HashSet::new();
    let mut keys = HashSet::new();
    let mut driven = HashSet::new();
    let list = properties(component);
    if list.iter().filter(|property| property.id.is_some()).count() > MAX_PROPERTIES {
        return Some(format!("more than {MAX_PROPERTIES} properties"));
    }
    for (index, property) in list.iter().enumerate() {
        let name = property.name.as_str();
        let named = match &property.id {
            // The rule of the names an older property was made with.
            None => {
                name.starts_with(|c: char| c.is_ascii_alphabetic())
                    && name
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
            }
            Some(_) => {
                !name.trim().is_empty()
                    && name.chars().count() <= MAX_PROPERTY_NAME
                    && !name.chars().any(char::is_control)
            }
        };
        if !named {
            return Some(format!("properties[{index}] has invalid name '{name}'"));
        }
        if let Some(id) = &property.id
            && !is_property_id(id)
        {
            return Some(format!("property '{name}' has invalid id '{id}'"));
        }
        let key = property_key(property);
        if names.contains(name) || keys.contains(key) {
            return Some(format!("has duplicate property '{name}'"));
        }
        names.insert(name);
        keys.insert(key);
        if component.overrides_whitelist.iter().any(|item| item == key) {
            return Some(format!(
                "property '{name}' collides with overrides_whitelist key"
            ));
        }
        if let Some(issue) = choices_issue(property)
            .or_else(|| targets_issue(component, property, &mut driven))
            .or_else(|| preferred_issue(property))
        {
            return Some(issue);
        }
        if let Some(wrong) = property_value_issue(property, &property.default, None) {
            return Some(format!("property '{name}' default: {wrong}"));
        }
    }
    if let Some(nested) = &component.nested_properties {
        if nested.len() > MAX_NESTED_PROPERTIES {
            return Some(format!(
                "shows the properties of at most {MAX_NESTED_PROPERTIES} layers"
            ));
        }
        if nested.iter().collect::<HashSet<_>>().len() != nested.len() {
            return Some("shows the properties of a layer twice".to_string());
        }
        for path in nested {
            let first = path.split('/').next().unwrap_or_default();
            let layer = component
                .nodes
                .iter()
                .find(|node| node.id.as_str() == first);
            if path.split('/').any(str::is_empty)
                || layer.is_none_or(|layer| layer.kind != NodeKind::Instance)
            {
                return Some(format!(
                    "shows the properties of '{path}', which is not a component inside this one"
                ));
            }
        }
    }
    for axis in component.variant_axes.iter().flatten() {
        if let Some(on) = &axis.switch_on
            && (axis.values.len() != 2 || !axis.values.contains(on))
        {
            return Some(format!(
                "axis '{}' can be a switch only with two values, one of them on",
                axis.name
            ));
        }
    }
    None
}

/// Whether a component holds a field of `components.properties.2`.
#[must_use]
pub fn component_uses_properties_2(component: &Component) -> bool {
    component.nested_properties.is_some()
        || component
            .variant_axes
            .iter()
            .flatten()
            .any(|axis| axis.switch_on.is_some())
        || component.properties.iter().flatten().any(|property| {
            property.id.is_some()
                || property.targets.is_some()
                || property.preferred.is_some()
                || property.prop_type == ComponentPropertyType::Instance
        })
}
