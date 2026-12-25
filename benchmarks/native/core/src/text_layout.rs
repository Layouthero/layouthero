//! Paragraphs of a text layer: spacing, indent, justification, vertical alignment, vertical trim, a line
//! limit and the way lines wrap (`text.paragraph.2`), and the two settings of its lists (`text.lists.1`; the items are in `text_lists.rs`). Every key is optional and omitted when unused, so other documents keep their bytes. A value
//! nobody may write stays in [`TextBody::extra`] and has no effect.
//! Rules: `docs/production-plan/evidence/V5-F03/DESIGN.md`. Mirrors `textLayout.ts`.

use crate::{Component, Node, TextBody};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

pub const TEXT_LAYOUT_FEATURE: &str = "text.paragraph.2";
/// Largest paragraph spacing and indent in px.
pub const MAX_PARAGRAPH_PX: f64 = 1000.0;
/// Most lines a text may be limited to.
pub const MAX_LINE_LIMIT: u32 = 100;
/// A forced line break inside a paragraph, in a text whose paragraphs are blocks.
pub const LINE_BREAK: char = '\u{2028}';
/// [`TextWrap::Pretty`] keeps the last two words of a paragraph together when it has at least this many words
const PRETTY_WORDS: usize = 4;
/// and the two, with the space between them, are at most this many characters.
const PRETTY_PAIR: usize = 24;

/// Where the lines stand in a box higher than they are. Absent: at its top.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TextVerticalAlign {
    Middle,
    Bottom,
}

/// Which part of the line box above and below the letters is left out of the box. Absent: none.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TextTrim {
    /// From the cap height of the first line to the baseline of the last.
    Cap,
}

/// How the lines of a paragraph are broken. Absent: each takes the words that fit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TextWrap {
    /// Lines of much the same length, in a paragraph of at most six.
    Balance,
    /// No word alone on the last line: see [`pretty_joint`].
    Pretty,
}

/// The space `wrap: pretty` does not break a line at, as a byte of `paragraph`: the one between its last two
/// words. Words are what stands between spaces and forced breaks. Mirrors `prettyJoint`.
#[must_use]
pub fn pretty_joint(paragraph: &str) -> Option<usize> {
    let ends_word = |letter| letter == ' ' || letter == LINE_BREAK;
    let words = paragraph.split(ends_word).filter(|word| !word.is_empty());
    if words.count() < PRETTY_WORDS {
        return None;
    }
    let text = paragraph.trim_end_matches(' ');
    let (before, last) = text.rsplit_once(' ')?;
    let second = before.rsplit(ends_word).next()?;
    let pair = second.chars().count() + 1 + last.chars().count();
    let apart = second.is_empty() || last.contains(LINE_BREAK);
    (!apart && pair <= PRETTY_PAIR).then_some(before.len())
}

/// The paragraph keys of a text body.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct TextLayout {
    /// Px between two paragraphs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paragraph_spacing: Option<f32>,
    /// Px the first line of each paragraph starts further in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paragraph_indent: Option<f32>,
    /// The free width of a wrapped line goes to its spaces.
    #[serde(default, skip_serializing_if = "is_false")]
    pub justify: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vertical_align: Option<TextVerticalAlign>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trim: Option<TextTrim>,
    /// Px between two items of a list. Omitted: the space between paragraphs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list_spacing: Option<f32>,
    /// The bullets and numbers of the outermost list stand outside the box.
    #[serde(default, skip_serializing_if = "is_false")]
    pub hanging_bullets: bool,
    /// Lines the text shows; when more follow, the last one ends with an ellipsis.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_limit: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wrap: Option<TextWrap>,
}

#[allow(clippy::trivially_copy_pass_by_ref)] // serde passes the field by reference
fn is_false(value: &bool) -> bool {
    !*value
}

/// The keys of [`TextLayout`].
pub const LAYOUT_KEYS: [&str; 9] = [
    "paragraph_spacing",
    "paragraph_indent",
    "justify",
    "vertical_align",
    "trim",
    "list_spacing",
    "hanging_bullets",
    "line_limit",
    "wrap",
];

/// Why `value` cannot be the text value `key`, one of [`LAYOUT_KEYS`]. `null` is the absent value.
#[must_use]
pub fn layout_value_error(key: &str, value: &Value) -> Option<String> {
    if value.is_null() {
        return None;
    }
    let (ok, message) = match key {
        "paragraph_spacing" | "paragraph_indent" => (
            value
                .as_f64()
                .is_some_and(|px| px > 0.0 && px <= MAX_PARAGRAPH_PX),
            "a number of px over 0 and at most 1000",
        ),
        "justify" | "hanging_bullets" => (value == &Value::Bool(true), "true"),
        "vertical_align" => (
            matches!(value.as_str(), Some("middle" | "bottom")),
            "middle or bottom",
        ),
        "trim" => (value.as_str() == Some("cap"), "cap"),
        "list_spacing" => (
            value
                .as_f64()
                .is_some_and(|px| (0.0..=MAX_PARAGRAPH_PX).contains(&px)),
            "a number of px from 0 to 1000",
        ),
        "line_limit" => (
            value.as_f64().is_some_and(|lines| {
                lines.fract() == 0.0 && (1.0..=f64::from(MAX_LINE_LIMIT)).contains(&lines)
            }),
            "a whole number of lines from 1 to 100",
        ),
        "wrap" => (
            matches!(value.as_str(), Some("balance" | "pretty")),
            "balance or pretty",
        ),
        _ => return None,
    };
    (!ok).then(|| format!("text.{key} must be {message}"))
}

impl TextLayout {
    /// Set `key` to a usable value; `false`: not a paragraph key, or not usable.
    fn set(&mut self, key: &str, value: &Value) -> bool {
        if !LAYOUT_KEYS.contains(&key) || layout_value_error(key, value).is_some() {
            return false;
        }
        #[allow(clippy::cast_possible_truncation)]
        let px = value.as_f64().map(|px| px as f32);
        match key {
            "paragraph_spacing" => self.paragraph_spacing = px,
            "paragraph_indent" => self.paragraph_indent = px,
            "justify" => self.justify = value.as_bool() == Some(true),
            "vertical_align" => {
                self.vertical_align = match value.as_str() {
                    Some("middle") => Some(TextVerticalAlign::Middle),
                    Some("bottom") => Some(TextVerticalAlign::Bottom),
                    _ => None,
                };
            }
            "list_spacing" => self.list_spacing = px,
            "hanging_bullets" => self.hanging_bullets = value.as_bool() == Some(true),
            "line_limit" => {
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let lines = value.as_f64().map(|lines| lines as u32);
                self.line_limit = lines;
            }
            "wrap" => {
                self.wrap = match value.as_str() {
                    Some("balance") => Some(TextWrap::Balance),
                    Some("pretty") => Some(TextWrap::Pretty),
                    _ => None,
                };
            }
            _ => self.trim = (value.as_str() == Some("cap")).then_some(TextTrim::Cap),
        }
        true
    }

    /// Takes the usable paragraph keys out of the raw keys of a body.
    pub(crate) fn take(extra: &mut BTreeMap<String, Value>) -> Self {
        let mut layout = Self::default();
        extra.retain(|key, value| !layout.set(key, value));
        layout
    }

    /// The usable paragraph keys of a `text` value.
    pub(crate) fn read(value: &Map<String, Value>) -> Self {
        let mut layout = Self::default();
        for (key, value) in value {
            layout.set(key, value);
        }
        layout
    }

    /// What a `text` value of an override says nothing about stays as in the component; `null` clears it.
    pub(crate) fn inherit(&mut self, value: &Map<String, Value>, from: &Self) {
        let silent = |key: &str| {
            value
                .get(key)
                .is_none_or(|given| layout_value_error(key, given).is_some())
        };
        if silent("paragraph_spacing") {
            self.paragraph_spacing = from.paragraph_spacing;
        }
        if silent("paragraph_indent") {
            self.paragraph_indent = from.paragraph_indent;
        }
        if silent("justify") {
            self.justify = from.justify;
        }
        if silent("vertical_align") {
            self.vertical_align = from.vertical_align;
        }
        if silent("trim") {
            self.trim = from.trim;
        }
        if silent("list_spacing") {
            self.list_spacing = from.list_spacing;
        }
        if silent("hanging_bullets") {
            self.hanging_bullets = from.hanging_bullets;
        }
        if silent("line_limit") {
            self.line_limit = from.line_limit;
        }
        if silent("wrap") {
            self.wrap = from.wrap;
        }
    }

    /// Without the two settings of lists, which belong to another feature.
    fn of_paragraphs(mut self) -> Self {
        (self.list_spacing, self.hanging_bullets) = (None, false);
        self
    }
}

impl TextBody {
    /// Whether each paragraph is a block of its own.
    #[must_use]
    pub fn blocks(&self) -> bool {
        self.layout.paragraph_spacing.is_some()
            || self.layout.paragraph_indent.is_some()
            || self.layout.wrap.is_some()
            || !self.list_items.is_empty()
    }
}

/// A command that takes a text out of its blocks makes its forced breaks line feeds, so no lines join.
pub fn close_blocks(before: Option<&TextBody>, node: &mut Node) {
    if before.is_some_and(TextBody::blocks)
        && let Some(body) = node.text.as_mut()
        && !body.blocks()
        && body.characters.contains(LINE_BREAK)
    {
        body.characters = body.characters.replace(LINE_BREAK, "\n");
    }
}

/// Whether an override or variant key names the whole text body of a layer.
fn is_text_key(key: &str) -> bool {
    key.strip_suffix("text")
        .is_some_and(|rest| rest.is_empty() || rest.ends_with(['.', '/']))
}

fn used_in_properties(properties: &BTreeMap<String, Value>) -> bool {
    properties.iter().any(|(key, value)| {
        is_text_key(key)
            && value
                .as_object()
                .is_some_and(|body| TextLayout::read(body).of_paragraphs() != TextLayout::default())
    })
}

/// Whether a layer needs [`TEXT_LAYOUT_FEATURE`].
pub(crate) fn node_uses_text_layout(node: &Node) -> bool {
    node.text
        .as_ref()
        .is_some_and(|body| body.layout.clone().of_paragraphs() != TextLayout::default())
        || used_in_properties(&node.overrides)
}

/// Whether a component needs [`TEXT_LAYOUT_FEATURE`], apart from its layers.
pub(crate) fn component_uses_text_layout(component: &Component) -> bool {
    component
        .variants
        .iter()
        .flatten()
        .any(|variant| used_in_properties(&variant.properties))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{from_json, to_json, validate_strict};
    use serde_json::json;

    /// The minimal document with a text layer that has these keys next to the three old ones.
    fn document(extra: &Value) -> Value {
        let mut doc: Value =
            serde_json::from_str(include_str!("../fixtures/minimal.json")).unwrap();
        let node = &mut doc["manifest"]["pages"][0]["nodes"][0];
        node["kind"] = json!("text");
        node["text"] =
            json!({"characters": "a\nb", "font_size": 16.0, "font_id": "inter-regular-4.0"});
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

    fn text_of(doc: &Value) -> &Value {
        &doc["manifest"]["pages"][0]["nodes"][0]["text"]
    }

    /// A key that is drawn and missing from the list of a text body shows a warning on the canvas.
    #[test]
    fn every_key_is_known_to_the_text_body() {
        for key in LAYOUT_KEYS {
            assert!(crate::TEXT_BODY_KEYS.contains(&key), "{key}");
        }
        let text = json!({
            "characters": "ab", "font_size": 16.0, "font_id": "inter-regular-4.0",
            "line_limit": 2, "wrap": "balance"
        });
        assert!(crate::text_body_value_issues(&text).is_empty());
        let body = crate::text_body_from_value(&json!({"text": text}))
            .unwrap()
            .unwrap();
        assert_eq!(body.layout.line_limit, Some(2));
        assert_eq!(body.layout.wrap, Some(TextWrap::Balance));
    }

    #[test]
    fn a_usable_value_is_kept_and_declares_the_feature() {
        for extra in [
            json!({"paragraph_spacing": 12.0}),
            json!({"paragraph_indent": 24.5}),
            json!({"justify": true}),
            json!({"vertical_align": "middle"}),
            json!({"vertical_align": "bottom", "trim": "cap"}),
            json!({"line_limit": 1}),
            json!({"line_limit": 100}),
            json!({"wrap": "balance"}),
            json!({"wrap": "pretty", "line_limit": 2}),
        ] {
            let doc = document(&extra);
            let out = written(&doc);
            assert_eq!(text_of(&out), text_of(&doc));
            assert_eq!(
                out["manifest"]["required_features"],
                json!([TEXT_LAYOUT_FEATURE]),
                "{extra}"
            );
            assert_eq!(written(&out), out);
        }
    }

    #[test]
    fn a_value_nobody_may_write_stays_without_effect_and_without_the_feature() {
        for extra in [
            json!({"paragraph_spacing": 0}),
            json!({"paragraph_spacing": -4}),
            json!({"paragraph_indent": 1001}),
            json!({"paragraph_indent": "1em"}),
            json!({"justify": false}),
            json!({"justify": "all"}),
            json!({"vertical_align": "top"}),
            json!({"trim": true}),
            json!({"align": "justify"}),
            json!({"line_limit": 0}),
            json!({"line_limit": 101}),
            json!({"line_limit": 2.5}),
            json!({"line_limit": "3"}),
            json!({"wrap": true}),
            json!({"wrap": "stable"}),
        ] {
            let doc = document(&extra);
            let out = written(&doc);
            assert_eq!(text_of(&out), text_of(&doc), "{extra}");
            assert!(out["manifest"].get("required_features").is_none());
        }
        // `null` is the absent key.
        let null = written(&document(&json!({"justify": null, "trim": null})));
        assert_eq!(null, written(&document(&json!({}))));
    }

    #[test]
    fn the_last_two_words_of_a_paragraph_of_four_are_kept_together() {
        let joined = |text: &str| {
            pretty_joint(text).map(|at| {
                let mut out = text.to_string();
                out.replace_range(at..=at, "_");
                out
            })
        };
        for (text, expected) in [
            ("one two three four", "one two three_four"),
            ("one two three four  ", "one two three_four  "),
            ("a\u{2028}b c d", "a\u{2028}b c_d"),
            ("zażółć gęślą jaźń ładnie", "zażółć gęślą jaźń_ładnie"),
            // Twenty-four characters with the space.
            (
                "a b twelveletter elevenlette",
                "a b twelveletter_elevenlette",
            ),
        ] {
            assert_eq!(joined(text).as_deref(), Some(expected), "{text}");
        }
        for text in [
            "",
            "one two three",
            "one two three  four",
            "one two three\u{2028}four",
            "one two three four\u{2028}",
            "a b thirteenlette elevenlette",
            "onetwothreefour",
        ] {
            assert_eq!(joined(text), None, "{text:?}");
        }
    }

    #[test]
    fn a_command_out_of_blocks_turns_forced_breaks_into_line_feeds() {
        let body = |spacing: Option<f32>| TextBody {
            characters: "a\u{2028}b".to_string(),
            layout: TextLayout {
                paragraph_spacing: spacing,
                ..TextLayout::default()
            },
            ..TextBody::default()
        };
        let node = |spacing| {
            let mut node: Node = serde_json::from_value(
                document(&json!({}))["manifest"]["pages"][0]["nodes"][0].clone(),
            )
            .unwrap();
            node.text = Some(body(spacing));
            node
        };
        let mut left = node(None);
        close_blocks(Some(&body(Some(4.0))), &mut left);
        assert_eq!(left.text.unwrap().characters, "a\nb");
        let mut stays = node(Some(8.0));
        close_blocks(Some(&body(Some(4.0))), &mut stays);
        assert_eq!(stays.text.unwrap().characters, "a\u{2028}b");
        // A text that never was in blocks keeps the character as it is.
        let mut old = node(None);
        close_blocks(Some(&body(None)), &mut old);
        assert_eq!(old.text.unwrap().characters, "a\u{2028}b");
    }
}
