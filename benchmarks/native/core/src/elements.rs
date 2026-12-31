//! Tags and roles of a layer in exported code (`export.elements.1`).
//!
//! The field is optional and omitted when unused, so other documents keep their bytes. The record
//! is `{ tag?, role?, submit? }`; the engine draws nothing differently for it. Mirrors `elements.ts`.

use serde::{Deserialize, Deserializer};
use serde_json::Value;

use crate::{Component, Node, NodeKind};

pub const EXPORT_ELEMENTS_FEATURE: &str = "export.elements.1";

pub const TEXT_TAGS: &[&str] = &[
    "p",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "span",
    "blockquote",
    "li",
    "button",
    "a",
];
pub const CONTAINER_TAGS: &[&str] = &[
    "div", "section", "article", "nav", "main", "header", "footer", "aside", "figure", "ul", "ol",
    "li", "form", "button", "a",
];
/// Only what no tag says.
pub const ELEMENT_ROLES: &[&str] = &[
    "img", "group", "search", "dialog", "alert", "status", "tablist", "tab", "tabpanel",
];

/// Whether a layer of this kind takes `tag`. An instance is what its component is, so the record on
/// it may hold any tag; commands check it against the component ([`instance_element_error`]).
#[must_use]
pub fn takes_tag(kind: NodeKind, tag: &str) -> bool {
    match kind {
        NodeKind::Text => TEXT_TAGS.contains(&tag),
        NodeKind::Frame | NodeKind::Group => CONTAINER_TAGS.contains(&tag),
        NodeKind::Instance => TEXT_TAGS.contains(&tag) || CONTAINER_TAGS.contains(&tag),
        NodeKind::Rect | NodeKind::Ellipse | NodeKind::Image => false,
    }
}

/// Why a layer of this kind cannot hold this record; `None` when it can.
#[must_use]
pub fn element_error(kind: NodeKind, value: &Value) -> Option<String> {
    if value.is_null() {
        return None;
    }
    let Some(record) = value.as_object() else {
        return Some("element must be an object".to_string());
    };
    if let Some(extra) = record
        .keys()
        .find(|key| !matches!(key.as_str(), "tag" | "role" | "submit"))
    {
        return Some(format!("element.{extra} is not a key of an element"));
    }
    if let Some(tag) = record.get("tag")
        && !tag.as_str().is_some_and(|tag| takes_tag(kind, tag))
    {
        return Some(format!("element.tag {tag} is not a tag of this layer"));
    }
    if let Some(role) = record.get("role")
        && !role
            .as_str()
            .is_some_and(|role| ELEMENT_ROLES.contains(&role))
    {
        return Some(format!(
            "element.role {role} is not a role LayoutHero writes"
        ));
    }
    let tag = record.get("tag").and_then(Value::as_str);
    match record.get("submit") {
        None | Some(Value::Bool(false)) => None,
        // An instance may take the tag from its component.
        Some(Value::Bool(true))
            if tag == Some("button") || (kind == NodeKind::Instance && tag.is_none()) =>
        {
            None
        }
        Some(Value::Bool(true)) => Some("element.submit is only for a button".to_string()),
        Some(_) => Some("element.submit must be true or false".to_string()),
    }
}

/// The record as it is stored: without defaults; `None` when nothing is left. A value that is not a
/// record is kept, for [`element_error`] to refuse.
#[must_use]
pub fn normalized(value: Value) -> Option<Value> {
    match value {
        Value::Null => None,
        Value::Object(mut record) => {
            if record.get("submit") == Some(&Value::Bool(false)) {
                record.remove("submit");
            }
            (!record.is_empty()).then_some(Value::Object(record))
        }
        other => Some(other),
    }
}

/// [`Node::element`] as read from a file or a command.
///
/// # Errors
/// Fails only where the input is not JSON.
pub fn deserialize_element<'de, D>(deserializer: D) -> Result<Option<Value>, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(normalized(Value::deserialize(deserializer)?))
}

/// An instance's own values over those of its component, key by key. Sending goes with a tag that is
/// no button.
#[must_use]
pub fn merged(own: Option<&Value>, component: Option<&Value>) -> Option<Value> {
    let mut out = component
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    out.extend(own.and_then(Value::as_object).cloned().unwrap_or_default());
    if out.get("tag").is_some_and(|tag| tag != "button") {
        out.remove("submit");
    }
    normalized(Value::Object(out))
}

/// The record without what a layer of this kind cannot hold, which only an instance can bring to it.
#[must_use]
pub fn fitted(kind: NodeKind, element: Option<Value>) -> Option<Value> {
    let Some(Value::Object(mut out)) = element else {
        return None;
    };
    if out
        .get("tag")
        .is_some_and(|tag| !tag.as_str().is_some_and(|tag| takes_tag(kind, tag)))
    {
        out.remove("tag");
    }
    if out.get("tag").is_none_or(|tag| tag != "button") {
        out.remove("submit");
    }
    normalized(Value::Object(out))
}

/// The root layer an instance of this component is drawn as, through components whose root is an
/// instance, with the record of those roots merged.
fn component_root(
    components: &[Component],
    component_id: &str,
) -> Option<(NodeKind, Option<Value>)> {
    let mut id = component_id;
    let mut element = None;
    for _ in 0..16 {
        let component = components.iter().find(|item| item.id.as_str() == id)?;
        let root = component
            .nodes
            .iter()
            .find(|node| node.id == component.root_node_id)?;
        element = merged(element.as_ref(), root.element.as_ref());
        if root.kind != NodeKind::Instance {
            return Some((root.kind, element));
        }
        id = root.component_ref.as_ref()?.as_str();
    }
    None
}

/// Why a command must not give this instance its record: the tag does not fit what the component is.
#[must_use]
pub fn instance_element_error(components: &[Component], node: &Node) -> Option<String> {
    if node.kind != NodeKind::Instance {
        return None;
    }
    let record = node.element.as_ref()?.as_object()?;
    let (kind, inherited) = component_root(components, node.component_ref.as_ref()?.as_str())?;
    let mut own = record.clone();
    let submit = own.remove("submit") == Some(Value::Bool(true));
    let tag = own.get("tag").cloned().or_else(|| {
        inherited
            .as_ref()
            .and_then(|record| record.get("tag"))
            .cloned()
    });
    element_error(kind, &Value::Object(own)).or_else(|| {
        (submit && tag.as_ref().and_then(Value::as_str) != Some("button"))
            .then(|| "element.submit is only for a button".to_string())
    })
}

/// Whether a layer needs [`EXPORT_ELEMENTS_FEATURE`].
pub(crate) fn node_uses_element(node: &Node) -> bool {
    node.element.is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{from_json, to_json, validate_strict};
    use serde_json::json;

    fn cases() -> Value {
        serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/page-structure-cases.json"
        ))
        .unwrap()
    }

    #[test]
    fn the_shared_load_cases() {
        for case in cases()["load"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let mut doc = cases()["document"].clone();
            let kind = case["kind"].as_str().unwrap();
            let mut layer = doc["manifest"]["pages"][0]["nodes"][0].clone();
            layer["id"] = json!("probe");
            layer["kind"] = json!(kind);
            layer["element"] = case["element"].clone();
            if kind == "text" {
                layer["text"] =
                    json!({"characters": "a", "font_id": "inter-regular-4.0", "font_size": 16});
            }
            if kind == "instance" {
                layer["component_ref"] = json!("card-component");
            }
            doc["manifest"]["pages"][0]["nodes"] = json!([layer]);
            doc["manifest"]["pages"][0]["ordered_root_ids"] = json!(["probe"]);
            let loaded = from_json(&doc.to_string())
                .and_then(|document| validate_strict(&document).map(|()| document));
            assert_eq!(
                loaded.is_ok(),
                case["ok"].as_bool().unwrap(),
                "{name}: {:?}",
                loaded.as_ref().err()
            );
            if let Ok(document) = loaded {
                let stored: Value = serde_json::from_str(&to_json(&document).unwrap()).unwrap();
                let kept = stored["manifest"]["pages"][0]["nodes"][0]
                    .get("element")
                    .cloned()
                    .unwrap_or(Value::Null);
                assert_eq!(kept, case["kept"], "{name}");
            }
        }
    }

    #[test]
    fn a_record_names_the_feature_and_no_record_leaves_the_file_alone() {
        let with = from_json(&cases()["document"].to_string()).unwrap();
        assert!(
            to_json(&with)
                .unwrap()
                .contains(&format!("\"{EXPORT_ELEMENTS_FEATURE}\""))
        );
        let mut plain = cases()["document"].clone();
        plain["components"][0]["nodes"][0]
            .as_object_mut()
            .unwrap()
            .remove("element");
        let without = to_json(&from_json(&plain.to_string()).unwrap()).unwrap();
        assert!(!without.contains("element"));
        assert_eq!(to_json(&from_json(&without).unwrap()).unwrap(), without);
    }
}
