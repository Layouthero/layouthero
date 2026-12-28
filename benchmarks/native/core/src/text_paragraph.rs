//! Alignment, own line height (`text.paragraph.1`) and letter spacing (`text.spacing.1`) of a text
//! layer.
//!
//! The keys of the text body are optional and omitted when unused, so other documents keep their
//! bytes. Older files may carry a value nobody checked: it is kept in [`TextBody::extra`], has no
//! effect and is reported by the engine; commands refuse to write one.
//! Rules: `docs/production-plan/proposals/TEXT-ALIGN-AND-LINE-HEIGHT.md`.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

use crate::{Component, Document, MAX_COORDINATE, Node, TextBody};

pub const TEXT_PARAGRAPH_FEATURE: &str = "text.paragraph.1";
pub const TEXT_SPACING_FEATURE: &str = "text.spacing.1";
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

/// Whether `spacing` may be a text layer's own letter spacing: the limits of a text style.
#[must_use]
pub fn is_letter_spacing(spacing: f32) -> bool {
    spacing.is_finite() && spacing.abs() <= MAX_COORDINATE
}

/// `text.letter_spacing` as written in JSON; `null` is the absent value.
///
/// # Errors
/// Returns a message for anything but a number in range and `null`.
pub fn parse_text_letter_spacing(value: &Value) -> Result<Option<f32>, String> {
    if value.is_null() {
        return Ok(None);
    }
    #[allow(clippy::cast_possible_truncation)]
    let spacing = value.as_f64().map(|spacing| spacing as f32);
    spacing
        .filter(|spacing| is_letter_spacing(*spacing))
        .map(Some)
        .ok_or_else(|| {
            format!(
                "text.letter_spacing must be a number of px from -{MAX_COORDINATE} to {MAX_COORDINATE}"
            )
        })
}

/// Why `value` cannot be the text value `key`, when `key` is one of the optional ones.
fn value_error(key: &str, value: &Value) -> Option<String> {
    match key {
        "align" => parse_text_align(value).err(),
        "line_height" => parse_text_line_height(value).err(),
        "letter_spacing" => parse_text_letter_spacing(value).err(),
        "language" => crate::parse_text_language(value).err(),
        _ => crate::layout_value_error(key, value),
    }
}

/// The keys a layer may carry with a value nobody can use.
fn optional_keys() -> impl Iterator<Item = &'static str> {
    ["align", "line_height", "letter_spacing", "language"]
        .into_iter()
        .chain(crate::LAYOUT_KEYS)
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
        if let Some(Ok(spacing)) = body
            .extra
            .get("letter_spacing")
            .map(parse_text_letter_spacing)
        {
            body.letter_spacing = spacing;
            body.extra.remove("letter_spacing");
        }
        if let Some(Ok(language)) = body.extra.get("language").map(crate::parse_text_language) {
            body.language = language;
            body.extra.remove("language");
        }
        body.layout = crate::TextLayout::take(&mut body.extra);
        // List items in another form stay in `extra` in the same way.
        if let Some(Ok(items)) = body
            .extra
            .get("list_items")
            .map(|items| crate::parse_list_items(items, &body.characters))
        {
            body.list_items = items;
            body.extra.remove("list_items");
        }
        // A list of ranges that cannot be used stays in `extra`; validation refuses one that looks
        // like ranges, anything else is without effect.
        if let Some(Ok(runs)) = body
            .extra
            .get("runs")
            .map(|runs| crate::parse_runs(runs, &body.characters))
            && !runs.is_empty()
        {
            body.runs = runs;
            body.extra.remove("runs");
        }
        body
    }
}

/// Why a command must not write `next`: it brings in an alignment, line height or letter spacing
/// that is not valid. A value the layer already had is left alone, so an old layer stays editable.
#[must_use]
pub fn unusable_text_value(next: Option<&TextBody>, before: Option<&TextBody>) -> Option<String> {
    let next = next?;
    optional_keys().find_map(|key| {
        next.extra
            .get(key)
            .filter(|value| before.and_then(|body| body.extra.get(key)) != Some(*value))
            .and_then(|value| value_error(key, value))
    })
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
    optional_keys().find_map(|key| body.get(key).and_then(|value| value_error(key, value)))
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

/// Whether `key` names `name` of a layer's text, directly or behind a layer path.
fn names(key: &str, name: &str) -> bool {
    key.strip_suffix(name)
        .is_some_and(|rest| rest.is_empty() || rest.ends_with(['.', '/']))
}

fn is_paragraph_key(key: &str) -> bool {
    names(key, "text.align") || names(key, "text.line_height")
}

fn is_spacing_key(key: &str) -> bool {
    names(key, "text.letter_spacing")
}

fn is_language_key(key: &str) -> bool {
    names(key, "text.language")
}

/// What one of these features looks for.
#[derive(Clone, Copy)]
struct Looked {
    key: fn(&str) -> bool,
    body: fn(&TextBody) -> bool,
    /// The same on the `text` value of an override or a variant.
    value: fn(&serde_json::Map<String, Value>) -> bool,
}

const PARAGRAPH: Looked = Looked {
    key: is_paragraph_key,
    body: |body| body.align.is_some() || body.line_height.is_some(),
    value: |body| {
        body.get("align")
            .is_some_and(|align| parse_text_align(align).is_ok())
            || body
                .get("line_height")
                .is_some_and(|height| parse_text_line_height(height).is_ok())
    },
};

const SPACING: Looked = Looked {
    key: is_spacing_key,
    body: |body| body.letter_spacing.is_some(),
    value: |body| {
        body.get("letter_spacing").is_some_and(|spacing| {
            parse_text_letter_spacing(spacing).is_ok_and(|spacing| spacing.is_some())
        })
    },
};

const LANGUAGE: Looked = Looked {
    key: is_language_key,
    body: |body| body.language.is_some(),
    value: |body| {
        body.get("language").is_some_and(|language| {
            crate::parse_text_language(language).is_ok_and(|language| language.is_some())
        })
    },
};

fn used_in_properties(properties: &BTreeMap<String, Value>, looked: Looked) -> bool {
    properties.iter().any(|(key, value)| {
        (looked.key)(key) || is_text_key(key) && value.as_object().is_some_and(looked.value)
    })
}

fn used_in_node(node: &Node, looked: Looked) -> bool {
    node.text.as_ref().is_some_and(looked.body) || used_in_properties(&node.overrides, looked)
}

/// The component apart from its layers: variants, allowed keys and property targets.
fn used_in_component(component: &Component, looked: Looked) -> bool {
    component
        .variants
        .iter()
        .flatten()
        .any(|variant| used_in_properties(&variant.properties, looked))
        || component
            .overrides_whitelist
            .iter()
            .any(|key| (looked.key)(key))
        || component
            .properties
            .iter()
            .flatten()
            .filter_map(|property| property.target.as_deref())
            .any(looked.key)
}

/// Whether `document` needs a build with [`TEXT_PARAGRAPH_FEATURE`].
#[must_use]
pub fn uses_text_paragraph(document: &Document) -> bool {
    let mut page_nodes = document
        .manifest
        .pages
        .iter()
        .flat_map(|page| page.nodes.iter());
    page_nodes.any(|node| used_in_node(node, PARAGRAPH))
        || document.components.iter().any(|component| {
            component
                .nodes
                .iter()
                .any(|node| used_in_node(node, PARAGRAPH))
                || used_in_component(component, PARAGRAPH)
        })
}

/// Whether a layer needs [`TEXT_SPACING_FEATURE`].
pub(crate) fn node_uses_text_spacing(node: &Node) -> bool {
    used_in_node(node, SPACING)
}

/// Whether a component needs [`TEXT_SPACING_FEATURE`], apart from its layers.
pub(crate) fn component_uses_text_spacing(component: &Component) -> bool {
    used_in_component(component, SPACING)
}

pub(crate) fn node_uses_text_language(node: &Node) -> bool {
    used_in_node(node, LANGUAGE)
}

/// Whether a component needs [`crate::TEXT_CJK_FEATURE`], apart from its layers.
pub(crate) fn component_uses_text_language(component: &Component) -> bool {
    used_in_component(component, LANGUAGE)
}

/// Whether an override or variant value is a Chinese tag.
fn is_chinese_value(value: &Value) -> bool {
    value
        .as_str()
        .and_then(crate::TextLanguage::from_tag)
        .is_some_and(crate::TextLanguage::is_chinese)
}

/// Whether a map of overrides or variant values holds a Chinese language, by its key or in a
/// whole text.
fn chinese_in(properties: &BTreeMap<String, Value>) -> bool {
    properties.iter().any(|(key, value)| {
        is_language_key(key) && is_chinese_value(value)
            || is_text_key(key) && value.get("language").is_some_and(is_chinese_value)
    })
}

/// Whether a layer needs [`crate::TEXT_CHINESE_FEATURE`].
pub(crate) fn node_uses_chinese(node: &Node) -> bool {
    node.text
        .as_ref()
        .and_then(|body| body.language)
        .is_some_and(crate::TextLanguage::is_chinese)
        || chinese_in(&node.overrides)
}

/// The same for a component apart from its layers: variants and the default of a property that
/// sets a language.
pub(crate) fn component_uses_chinese(component: &Component) -> bool {
    component
        .variants
        .iter()
        .flatten()
        .any(|variant| chinese_in(&variant.properties))
        || component.properties.iter().flatten().any(|property| {
            property.target.as_deref().is_some_and(is_language_key)
                && is_chinese_value(&property.default)
        })
}

/// A property of an older kind keeps its values on an instance under its own name, not under the
/// language's key.
pub(crate) fn values_of_language_properties_use_chinese<'a>(
    components: impl Iterator<Item = &'a Component>,
    mut nodes: impl Iterator<Item = &'a Node>,
) -> bool {
    let names: Vec<&str> = components
        .flat_map(|component| component.properties.iter().flatten())
        .filter(|property| property.target.as_deref().is_some_and(is_language_key))
        .map(|property| property.name.as_str())
        .collect();
    !names.is_empty()
        && nodes.any(|node| {
            names
                .iter()
                .any(|name| node.overrides.get(*name).is_some_and(is_chinese_value))
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{ValidationError, from_json, to_json, validate_strict};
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
    fn a_letter_spacing_is_kept_with_its_own_feature() {
        for spacing in [-1.5, 0.0, 4.0] {
            let doc = document(&json!({"letter_spacing": spacing}));
            let out = written(&doc);
            assert_eq!(
                out["manifest"]["pages"][0]["nodes"][0]["text"],
                doc["manifest"]["pages"][0]["nodes"][0]["text"]
            );
            assert_eq!(
                out["manifest"]["required_features"],
                json!([TEXT_SPACING_FEATURE])
            );
            assert_eq!(written(&out), out);
        }
    }

    #[test]
    fn a_letter_spacing_that_is_not_valid_stays_without_the_feature_and_is_not_written_anew() {
        for spacing in [json!("1px"), json!(1e300), json!(true)] {
            let doc = document(&json!({"letter_spacing": spacing}));
            let out = written(&doc);
            assert_eq!(
                out["manifest"]["pages"][0]["nodes"][0]["text"],
                doc["manifest"]["pages"][0]["nodes"][0]["text"]
            );
            assert!(out["manifest"].get("required_features").is_none());
            let body: TextBody =
                serde_json::from_value(doc["manifest"]["pages"][0]["nodes"][0]["text"].clone())
                    .unwrap();
            assert!(unusable_text_value(Some(&body), None).is_some());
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
    fn overrides_and_variants_declare_the_feature() {
        let used = |key: &str, value: Value| {
            used_in_properties(&BTreeMap::from([(key.to_string(), value)]), PARAGRAPH)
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
