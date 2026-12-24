//! Alignment and own line height of a text layer (`text.paragraph.1`).
//!
//! Both keys of the text body are optional and omitted when unused, so other documents keep their
//! bytes. Older files may carry a value nobody checked: it is kept in [`TextBody::extra`], has no
//! effect and is reported by the engine; commands refuse to write one.
//! Rules: `docs/production-plan/proposals/TEXT-ALIGN-AND-LINE-HEIGHT.md`.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

use crate::{Document, MAX_COORDINATE, Node, TextBody};

pub const TEXT_PARAGRAPH_FEATURE: &str = "text.paragraph.1";
/// Smallest own line height in CSS px. Keeps out CSS multiples such as `1.4`.
pub const MIN_LINE_HEIGHT: f32 = 4.0;

/// Side the lines of a text layer are placed at. Absent: where the text starts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TextAlign {
    Left,
    Center,
    Right,
}

/// `text.align` as written in JSON; `null` is the absent value.
///
/// # Errors
/// Returns a message for anything but `left`, `center`, `right` and `null`.
pub fn parse_text_align(value: &Value) -> Result<Option<TextAlign>, String> {
    match value {
        Value::Null => Ok(None),
        Value::String(side) if side == "left" => Ok(Some(TextAlign::Left)),
        Value::String(side) if side == "center" => Ok(Some(TextAlign::Center)),
        Value::String(side) if side == "right" => Ok(Some(TextAlign::Right)),
        _ => Err("text.align must be left, center or right".to_string()),
    }
}

/// Whether `height` may be a text layer's own line height.
#[must_use]
pub fn is_line_height(height: f32) -> bool {
    height.is_finite() && (MIN_LINE_HEIGHT..=MAX_COORDINATE).contains(&height)
}

/// `text.line_height` as written in JSON; `null` is the absent value.
///
/// # Errors
/// Returns a message for anything but a number in range and `null`.
pub fn parse_text_line_height(value: &Value) -> Result<Option<f32>, String> {
    if value.is_null() {
        return Ok(None);
    }
    #[allow(clippy::cast_possible_truncation)]
    let height = value.as_f64().map(|height| height as f32);
    height
        .filter(|height| is_line_height(*height))
        .map(Some)
        .ok_or_else(|| {
            format!(
                "text.line_height must be a number of px from {MIN_LINE_HEIGHT} to {MAX_COORDINATE}"
            )
        })
}

/// The wire form of [`TextBody`]: a value that cannot be used stays in `rest`.
#[derive(Deserialize)]
pub(crate) struct RawTextBody {
    characters: String,
    font_size: f32,
    font_id: String,
    #[serde(flatten)]
    rest: BTreeMap<String, Value>,
}

impl From<RawTextBody> for TextBody {
    fn from(raw: RawTextBody) -> Self {
        let mut body = Self {
            characters: raw.characters,
            font_size: raw.font_size,
            font_id: raw.font_id,
            extra: raw.rest,
            ..Self::default()
        };
        if let Some(Ok(align)) = body.extra.get("align").map(parse_text_align) {
            body.align = align;
            body.extra.remove("align");
        }
        if let Some(Ok(height)) = body.extra.get("line_height").map(parse_text_line_height) {
            body.line_height = height;
            body.extra.remove("line_height");
        }
        body
    }
}

/// Why a command must not write `next`: it brings in an alignment or line height that is not
/// valid. A value the layer already had is left alone, so an old layer stays editable.
#[must_use]
pub fn unusable_text_value(next: Option<&TextBody>, before: Option<&TextBody>) -> Option<String> {
    let next = next?;
    for key in ["align", "line_height"] {
        let Some(value) = next.extra.get(key) else {
            continue;
        };
        if before.and_then(|body| body.extra.get(key)) == Some(value) {
            continue;
        }
        let parsed = if key == "align" {
            parse_text_align(value).map(|_| ())
        } else {
            parse_text_line_height(value).map(|_| ())
        };
        if let Err(message) = parsed {
            return Some(message);
        }
    }
    None
}

/// Whether an override or variant key names the whole text body of a layer.
fn is_text_key(key: &str) -> bool {
    key.strip_suffix("text")
        .is_some_and(|rest| rest.is_empty() || rest.ends_with(['.', '/']))
}

/// [`unusable_text_value`] for the `text` value of an instance override or a variant.
#[must_use]
pub fn unusable_text_override(key: &str, value: &Value) -> Option<String> {
    if !is_text_key(key) {
        return None;
    }
    let body = value.as_object()?;
    body.get("align")
        .and_then(|align| parse_text_align(align).err())
        .or_else(|| {
            body.get("line_height")
                .and_then(|height| parse_text_line_height(height).err())
        })
}

/// [`unusable_text_override`] for a whole map; entries that are already there are left alone.
#[must_use]
pub fn unusable_text_in_properties(
    next: &BTreeMap<String, Value>,
    before: Option<&BTreeMap<String, Value>>,
) -> Option<String> {
    next.iter()
        .filter(|(key, value)| before.and_then(|map| map.get(*key)) != Some(*value))
        .find_map(|(key, value)| unusable_text_override(key, value))
}

fn is_paragraph_key(key: &str) -> bool {
    ["text.align", "text.line_height"].iter().any(|name| {
        key.strip_suffix(name)
            .is_some_and(|rest| rest.is_empty() || rest.ends_with(['.', '/']))
    })
}

fn is_used_in_properties(properties: &BTreeMap<String, Value>) -> bool {
    properties.iter().any(|(key, value)| {
        is_paragraph_key(key)
            || is_text_key(key)
                && value.as_object().is_some_and(|body| {
                    body.get("align")
                        .is_some_and(|align| parse_text_align(align).is_ok())
                        || body
                            .get("line_height")
                            .is_some_and(|height| parse_text_line_height(height).is_ok())
                })
    })
}

/// Whether `document` needs a build with [`TEXT_PARAGRAPH_FEATURE`].
#[must_use]
pub fn uses_text_paragraph(document: &Document) -> bool {
    let in_node = |node: &Node| {
        node.text
            .as_ref()
            .is_some_and(|body| body.align.is_some() || body.line_height.is_some())
            || is_used_in_properties(&node.overrides)
    };
    let mut page_nodes = document
        .manifest
        .pages
        .iter()
        .flat_map(|page| page.nodes.iter());
    page_nodes.any(in_node)
        || document.components.iter().any(|component| {
            component.nodes.iter().any(in_node)
                || component
                    .variants
                    .iter()
                    .flatten()
                    .any(|variant| is_used_in_properties(&variant.properties))
                || component
                    .overrides_whitelist
                    .iter()
                    .any(|key| is_paragraph_key(key))
                || component
                    .properties
                    .iter()
                    .flatten()
                    .filter_map(|property| property.target.as_deref())
                    .any(is_paragraph_key)
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{SUPPORTED_FORMAT_FEATURES, ValidationError, from_json, to_json, validate_strict};
    use serde_json::json;

    /// The minimal document with a text layer that has these keys next to the three old ones.
    fn document(extra: &Value) -> Value {
        let mut doc: Value =
            serde_json::from_str(include_str!("../fixtures/minimal.json")).unwrap();
        let node = &mut doc["manifest"]["pages"][0]["nodes"][0];
        node["kind"] = json!("text");
        node["text"] =
            json!({"characters": "O", "font_size": 16.0, "font_id": "inter-regular-4.0"});
        for (key, value) in extra.as_object().unwrap() {
            node["text"][key] = value.clone();
        }
        doc
    }

    fn written(doc: &Value) -> Value {
        let document = from_json(&doc.to_string()).unwrap();
        validate_strict(&document).unwrap();
        serde_json::from_str(&to_json(&document).unwrap()).unwrap()
    }

    #[test]
    fn a_document_without_the_keys_gets_neither_the_keys_nor_the_feature() {
        let out = written(&document(&json!({})));
        let text = &out["manifest"]["pages"][0]["nodes"][0]["text"];
        assert_eq!(
            text,
            &document(&json!({}))["manifest"]["pages"][0]["nodes"][0]["text"]
        );
        assert!(out["manifest"].get("required_features").is_none());
        // `null` is the absent key.
        let null = written(&document(&json!({"align": null, "line_height": null})));
        assert_eq!(null, out);
    }

    #[test]
    fn a_valid_value_is_kept_and_declares_the_feature() {
        for extra in [
            json!({"align": "left"}),
            json!({"line_height": 4.0}),
            json!({"align": "right", "line_height": 24.0}),
        ] {
            let doc = document(&extra);
            let out = written(&doc);
            assert_eq!(
                out["manifest"]["pages"][0]["nodes"][0]["text"],
                doc["manifest"]["pages"][0]["nodes"][0]["text"]
            );
            assert_eq!(
                out["manifest"]["required_features"],
                json!([TEXT_PARAGRAPH_FEATURE])
            );
            assert_eq!(written(&out), out);
        }
    }

    #[test]
    fn a_value_that_is_not_valid_stays_in_the_file_without_the_feature() {
        for extra in [
            json!({"align": "justify"}),
            json!({"align": 3}),
            json!({"line_height": 1.4}),
            json!({"line_height": "24px"}),
            json!({"line_height": 1e300}),
            json!({"line_height": -8}),
        ] {
            let doc = document(&extra);
            let out = written(&doc);
            assert_eq!(
                out["manifest"]["pages"][0]["nodes"][0]["text"],
                doc["manifest"]["pages"][0]["nodes"][0]["text"]
            );
            assert!(out["manifest"].get("required_features").is_none());
            let body: TextBody =
                serde_json::from_value(doc["manifest"]["pages"][0]["nodes"][0]["text"].clone())
                    .unwrap();
            assert!(unusable_text_value(Some(&body), None).is_some(), "{extra}");
            assert!(unusable_text_value(Some(&body), Some(&body)).is_none());
        }
    }

    #[test]
    fn a_document_of_a_newer_build_is_refused_and_not_stripped() {
        let mut doc = document(&json!({}));
        doc["manifest"]["required_features"] = json!([TEXT_PARAGRAPH_FEATURE]);
        assert!(from_json(&doc.to_string()).is_ok());
        doc["manifest"]["required_features"] = json!([TEXT_PARAGRAPH_FEATURE, "text.paragraph.9"]);
        let Err(ValidationError::InvalidFormat(message)) = from_json(&doc.to_string()) else {
            panic!("must be refused");
        };
        assert!(message.contains("text.paragraph.9"), "{message}");
        assert!(!message.contains(TEXT_PARAGRAPH_FEATURE), "{message}");
        assert!(crate::migrate_json(&doc.to_string()).is_err());
    }

    #[test]
    fn the_feature_list_is_the_one_of_the_typescript_core() {
        let source = include_str!("../../../../packages/core/src/migrations.ts");
        let (_, rest) = source.split_once("SUPPORTED_FORMAT_FEATURES = [").unwrap();
        let (list, _) = rest.split_once("] as const").unwrap();
        let theirs: Vec<&str> = list
            .lines()
            .filter_map(|line| line.trim().strip_prefix('"')?.strip_suffix("\","))
            .collect();
        assert_eq!(theirs, SUPPORTED_FORMAT_FEATURES);
    }

    #[test]
    fn overrides_and_variants_declare_the_feature() {
        let used = |key: &str, value: Value| {
            is_used_in_properties(&BTreeMap::from([(key.to_string(), value)]))
        };
        assert!(used("text.align", Value::Null));
        assert!(used("label.text.line_height", json!(20)));
        assert!(used("card/btn/label.text.align", json!("left")));
        assert!(used("label.text", json!({"align": "left"})));
        assert!(!used("label.text", json!({"align": "justify"})));
        assert!(!used("context.align", json!("left")));
        assert!(!used("text.characters", json!("text.align")));
    }
}
