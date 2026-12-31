//! What a screen reader hears, and the language of a page (`export.reading.1`).
//!
//! `Node::accessibility` is `{ label?, alt?, decorative?, selected? }`; the manifest and a page may
//! name a `language`. All of it is optional and omitted when unused, so other documents keep their
//! bytes. The language also goes to the shaper. Mirrors `reading.ts`.

use serde::{Deserialize, Deserializer};
use serde_json::Value;

use crate::{Component, Document, Node, NodeKind};

pub const EXPORT_READING_FEATURE: &str = "export.reading.1";
/// In code points.
pub const MAX_ALT_TEXT: usize = 2000;
pub const MAX_ACCESSIBLE_LABEL: usize = 200;
pub const MAX_LANGUAGE_TAG: usize = 35;

/// Why a layer of this kind cannot hold this record; `None` when it can.
#[must_use]
pub fn accessibility_error(kind: NodeKind, value: &Value) -> Option<String> {
    if value.is_null() {
        return None;
    }
    let Some(record) = value.as_object() else {
        return Some("accessibility must be an object".to_string());
    };
    if let Some(extra) = record
        .keys()
        .find(|key| !matches!(key.as_str(), "label" | "alt" | "decorative" | "selected"))
    {
        return Some(format!(
            "accessibility.{extra} is not a key of accessibility"
        ));
    }
    for (key, max) in [("label", MAX_ACCESSIBLE_LABEL), ("alt", MAX_ALT_TEXT)] {
        match record.get(key) {
            None => {}
            Some(Value::String(text)) if text.chars().count() <= max => {}
            Some(Value::String(_)) => {
                return Some(format!(
                    "accessibility.{key} is longer than {max} characters"
                ));
            }
            Some(_) => return Some(format!("accessibility.{key} must be a text")),
        }
    }
    for key in ["decorative", "selected"] {
        if record.get(key).is_some_and(|value| !value.is_boolean()) {
            return Some(format!("accessibility.{key} must be true or false"));
        }
    }
    if kind == NodeKind::Text {
        if record
            .get("alt")
            .and_then(Value::as_str)
            .is_some_and(|alt| !alt.is_empty())
        {
            return Some("accessibility.alt is for a picture, not for a text".to_string());
        }
        if record.get("decorative") == Some(&Value::Bool(true)) {
            return Some("accessibility.decorative is for a picture, not for a text".to_string());
        }
    }
    None
}

/// The record as it is stored: without empty texts and defaults; `None` when nothing is left. A value
/// that is not a record is kept, for [`accessibility_error`] to refuse.
#[must_use]
pub fn normalized(value: Value) -> Option<Value> {
    match value {
        Value::Null => None,
        Value::Object(mut record) => {
            record.retain(|key, value| match (key.as_str(), value) {
                ("label" | "alt", Value::String(text)) => !text.trim().is_empty(),
                ("decorative" | "selected", value) => *value != Value::Bool(false),
                _ => true,
            });
            (!record.is_empty()).then_some(Value::Object(record))
        }
        other => Some(other),
    }
}

/// [`Node::accessibility`] as read from a file or a command.
///
/// # Errors
/// Fails only where the input is not JSON.
pub fn deserialize_accessibility<'de, D>(deserializer: D) -> Result<Option<Value>, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(normalized(Value::deserialize(deserializer)?))
}

/// An instance's own values over those of its component, key by key. Words of its own also say that
/// its picture is not decorative: a record has no other way to say so.
#[must_use]
pub fn merged(own: Option<&Value>, component: Option<&Value>) -> Option<Value> {
    let mut out = component
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let own = own.and_then(Value::as_object).cloned().unwrap_or_default();
    let has_words = ["label", "alt"].iter().any(|key| {
        own.get(*key)
            .and_then(Value::as_str)
            .is_some_and(|text| !text.trim().is_empty())
    });
    if has_words && own.get("decorative") != Some(&Value::Bool(true)) {
        out.remove("decorative");
    }
    out.extend(own);
    normalized(Value::Object(out))
}

/// What a layer shows as a picture: its file, its icon drawing and the images it is filled with.
fn picture_of(node: &Node) -> (Option<&str>, Option<(&Value, &Value)>, Vec<&str>) {
    let icon = node
        .icon
        .as_ref()
        .and_then(|icon| Some((icon.get("set")?, icon.get("name")?)));
    let images = node
        .surface
        .iter()
        .flat_map(|surface| surface.fills.iter().flatten())
        .filter_map(|fill| match &fill.paint {
            crate::surface::FillPaint::Image { asset_ref, .. } => Some(asset_ref.as_str()),
            _ => None,
        })
        .collect();
    (node.asset_ref.as_deref(), icon, images)
}

/// The part of a component layer's record that holds for what an instance shows in its place. A layer
/// that shows another picture than the component's does not take its description: it needs its own.
#[must_use]
pub fn kept(shown: &Node, template: &Node) -> Option<Value> {
    let record = template.accessibility.clone()?;
    if picture_of(shown) == picture_of(template) {
        return normalized(record);
    }
    (record.get("selected") == Some(&Value::Bool(true)))
        .then(|| serde_json::json!({"selected": true}))
}

/// The kind an instance is drawn as, through components whose root is an instance.
fn drawn_kind(components: &[Component], node: &Node) -> NodeKind {
    let mut kind = node.kind;
    let mut reference = node.component_ref.as_ref();
    for _ in 0..16 {
        if kind != NodeKind::Instance {
            break;
        }
        let Some(root) = reference
            .and_then(|id| components.iter().find(|item| item.id == *id))
            .and_then(|component| {
                component
                    .nodes
                    .iter()
                    .find(|item| item.id == component.root_node_id)
            })
        else {
            break;
        };
        kind = root.kind;
        reference = root.component_ref.as_ref();
    }
    kind
}

/// Why a command must not give this instance its record: it does not fit what the component is.
#[must_use]
pub fn instance_accessibility_error(components: &[Component], node: &Node) -> Option<String> {
    if node.kind != NodeKind::Instance {
        return None;
    }
    accessibility_error(drawn_kind(components, node), node.accessibility.as_ref()?)
}

/// Why this cannot be the language of the project or of a page; `None` when it can.
#[must_use]
pub fn language_error(value: &str) -> Option<String> {
    let mut parts = value.split('-');
    let primary = parts.next().is_some_and(|part| {
        (2..=8).contains(&part.len()) && part.bytes().all(|byte| byte.is_ascii_alphabetic())
    });
    let subtags = parts.all(|part| {
        (1..=8).contains(&part.len()) && part.bytes().all(|byte| byte.is_ascii_alphanumeric())
    });
    (value.len() > MAX_LANGUAGE_TAG || !primary || !subtags)
        .then(|| "language must be a language tag such as \"pl\" or \"pt-BR\"".to_string())
}

pub(crate) fn node_uses_accessibility(node: &Node) -> bool {
    node.accessibility.is_some()
}

pub(crate) fn document_uses_language(document: &Document) -> bool {
    document.manifest.language.is_some()
        || document
            .manifest
            .pages
            .iter()
            .any(|page| page.language.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{from_json, to_json, validate_strict};
    use serde_json::json;

    fn cases() -> Value {
        serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/screen-reader-cases.json"
        ))
        .unwrap()
    }

    fn load(doc: &Value) -> Result<Document, String> {
        let document = from_json(&doc.to_string()).map_err(|error| error.to_string())?;
        validate_strict(&document).map_err(|error| error.to_string())?;
        Ok(document)
    }

    fn stored(document: &Document) -> Value {
        serde_json::from_str(&to_json(document).unwrap()).unwrap()
    }

    #[test]
    fn words_of_an_instance_say_that_its_picture_is_not_decorative() {
        for (own, component, wanted) in [
            (
                json!({"alt": "Our shop"}),
                json!({"decorative": true}),
                json!({"alt": "Our shop"}),
            ),
            (
                json!({"label": "Logo"}),
                json!({"decorative": true, "selected": true}),
                json!({"label": "Logo", "selected": true}),
            ),
            (
                json!({"selected": true}),
                json!({"decorative": true}),
                json!({"decorative": true, "selected": true}),
            ),
            (
                json!({"decorative": true}),
                json!({"alt": "A face"}),
                json!({"alt": "A face", "decorative": true}),
            ),
        ] {
            assert_eq!(merged(Some(&own), Some(&component)), Some(wanted), "{own}");
        }
    }

    #[test]
    fn the_shared_load_cases() {
        for case in cases()["load"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let mut doc = cases()["document"].clone();
            let kind = case["kind"].as_str().unwrap();
            let mut layer = doc["manifest"]["pages"][0]["nodes"]
                .as_array()
                .unwrap()
                .iter()
                .find(|node| node["id"] == "photo")
                .unwrap()
                .clone();
            layer["id"] = json!("probe");
            layer["kind"] = json!(kind);
            layer["accessibility"] = case["accessibility"].clone();
            if kind == "text" {
                layer["text"] =
                    json!({"characters": "a", "font_id": "inter-regular-4.0", "font_size": 16});
            }
            doc["manifest"]["pages"][0]["nodes"] = json!([layer]);
            doc["manifest"]["pages"][0]["ordered_root_ids"] = json!(["probe"]);
            let loaded = load(&doc);
            assert_eq!(
                loaded.is_ok(),
                case["ok"].as_bool().unwrap(),
                "{name}: {:?}",
                loaded.as_ref().err()
            );
            if let Ok(document) = loaded {
                let kept = stored(&document)["manifest"]["pages"][0]["nodes"][0]
                    .get("accessibility")
                    .cloned()
                    .unwrap_or(Value::Null);
                assert_eq!(kept, case["kept"], "{name}");
            }
        }
    }

    #[test]
    fn the_shared_languages_of_the_project_and_of_a_page() {
        for case in cases()["languages"].as_array().unwrap() {
            let value = &case["value"];
            for page in [false, true] {
                let mut doc = cases()["document"].clone();
                if page {
                    doc["manifest"]["pages"][1]["language"] = value.clone();
                } else {
                    doc["manifest"]["language"] = value.clone();
                }
                let loaded = load(&doc);
                assert_eq!(
                    loaded.is_ok(),
                    case["ok"].as_bool().unwrap(),
                    "{value} {page}: {:?}",
                    loaded.as_ref().err()
                );
                if let Ok(document) = loaded {
                    let back = stored(&document);
                    let kept = if page {
                        &back["manifest"]["pages"][1]["language"]
                    } else {
                        &back["manifest"]["language"]
                    };
                    assert_eq!(kept, value);
                }
            }
        }
    }

    #[test]
    fn each_field_names_the_feature_and_no_field_leaves_the_file_alone() {
        let named = |doc: &Value| {
            to_json(&from_json(&doc.to_string()).unwrap())
                .unwrap()
                .contains(&format!("\"{EXPORT_READING_FEATURE}\""))
        };
        assert!(named(&cases()["document"]));
        let mut plain = cases()["document"].clone();
        let strip = |nodes: &mut Value| {
            for node in nodes.as_array_mut().unwrap() {
                node.as_object_mut().unwrap().remove("accessibility");
            }
        };
        for page in plain["manifest"]["pages"].as_array_mut().unwrap() {
            strip(&mut page["nodes"]);
        }
        for component in plain["components"].as_array_mut().unwrap() {
            strip(&mut component["nodes"]);
        }
        let without = to_json(&from_json(&plain.to_string()).unwrap()).unwrap();
        assert!(!without.contains("accessibility") && !without.contains("language"));
        assert_eq!(to_json(&from_json(&without).unwrap()).unwrap(), without);
        assert!(!named(&plain));
        for page in [false, true] {
            let mut doc = plain.clone();
            if page {
                doc["manifest"]["pages"][1]["language"] = json!("pl");
            } else {
                doc["manifest"]["language"] = json!("pl");
            }
            assert!(named(&doc), "{page}");
        }
    }
}
