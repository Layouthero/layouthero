//! Fonts the app fetches for signs its bundled fonts do not have. A document says which it uses; it
//! names no font file. Mirrors `scriptFonts.ts`.

use crate::Document;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

/// A document that draws emoji in color.
pub const TEXT_EMOJI_FEATURE: &str = "text.emoji.1";
/// A document that draws Japanese or Korean letters, or a text that states its language.
pub const TEXT_CJK_FEATURE: &str = "text.cjk.1";

/// The languages a text may name. Only [`TextLanguage::available`] ones are drawn yet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum TextLanguage {
    #[serde(rename = "zh-Hans")]
    ZhHans,
    #[serde(rename = "zh-Hant")]
    ZhHant,
    #[serde(rename = "ja")]
    Ja,
    #[serde(rename = "ko")]
    Ko,
}

impl TextLanguage {
    pub const ALL: [Self; 4] = [Self::ZhHans, Self::ZhHant, Self::Ja, Self::Ko];

    /// The BCP 47 tag.
    #[must_use]
    pub const fn tag(self) -> &'static str {
        match self {
            Self::ZhHans => "zh-Hans",
            Self::ZhHant => "zh-Hant",
            Self::Ja => "ja",
            Self::Ko => "ko",
        }
    }

    #[must_use]
    pub fn from_tag(tag: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|language| language.tag() == tag)
    }

    /// Whether this version has the fonts of the language.
    #[must_use]
    pub const fn available(self) -> bool {
        matches!(self, Self::Ja | Self::Ko)
    }

    /// Why `field` cannot take this language.
    #[must_use]
    pub fn refusal(self, field: &str) -> Option<String> {
        (!self.available()).then(|| {
            format!(
                "{field} {} is not available yet: this version draws ja and ko",
                self.tag()
            )
        })
    }
}

/// `text.language` as written in JSON; `null` is the absent value.
///
/// # Errors
/// Returns a message for anything but `ja`, `ko` and `null`.
pub fn parse_text_language(value: &Value) -> Result<Option<TextLanguage>, String> {
    if value.is_null() {
        return Ok(None);
    }
    let language = value
        .as_str()
        .and_then(TextLanguage::from_tag)
        .ok_or("text.language must be zh-Hans, zh-Hant, ja or ko")?;
    language
        .refusal("text.language")
        .map_or(Ok(Some(language)), Err)
}

fn only_true<'de, D: Deserializer<'de>>(deserializer: D) -> Result<bool, D::Error> {
    if bool::deserialize(deserializer)? {
        Ok(true)
    } else {
        Err(serde::de::Error::custom(
            "script_fonts.emoji can only be true",
        ))
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScriptFonts {
    /// Emoji are drawn with the color emoji font (`text.emoji.1`).
    #[serde(
        default,
        deserialize_with = "only_true",
        skip_serializing_if = "std::ops::Not::not"
    )]
    pub emoji: bool,
    /// Han, kana and Hangul are drawn with the fonts of this language, where a layer says nothing
    /// else (`text.cjk.1`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cjk: Option<TextLanguage>,
}

/// Why `document.script_fonts` cannot be taken: it is written only to switch something on.
#[must_use]
pub fn script_fonts_error(fonts: Option<ScriptFonts>) -> Option<String> {
    let fonts = fonts?;
    match fonts.cjk {
        Some(language) => language.refusal("script_fonts.cjk"),
        None => (!fonts.emoji).then(|| "script_fonts must not be empty".to_string()),
    }
}

/// Whether the document draws emoji in color.
#[must_use]
pub fn document_uses_emoji_font(document: &Document) -> bool {
    document.script_fonts.is_some_and(|fonts| fonts.emoji)
}

/// The language the document draws Han, kana and Hangul with; `None`: it draws none.
#[must_use]
pub fn document_cjk_language(document: &Document) -> Option<TextLanguage> {
    document
        .script_fonts
        .and_then(|fonts| fonts.cjk)
        .filter(|language| language.available())
}

#[cfg(test)]
mod tests {
    use crate::{Document, TEXT_EMOJI_FEATURE, from_json, to_json, validate};

    fn json(script_fonts: &str) -> String {
        format!(
            r#"{{"manifest":{{"format_version":1,"document_id":"d","project_id":"p","title":"t","created_at":"2026-12-25T00:00:00Z","updated_at":"2026-12-25T00:00:00Z","pages":[],"active_branch":null,"revision":1}},"tokens":[],"components":[]{script_fonts}}}"#
        )
    }

    #[test]
    fn the_switch_reads_back_and_names_its_feature() {
        let plain: Document = from_json(&json("")).expect("plain");
        let written = to_json(&plain).expect("write");
        assert!(!written.contains("script_fonts") && !written.contains(TEXT_EMOJI_FEATURE));
        let document = from_json(&json(r#","script_fonts":{"emoji":true}"#)).expect("on");
        let written = to_json(&document).expect("write");
        assert!(
            written.contains(r#""script_fonts":{"emoji":true}"#),
            "{written}"
        );
        assert!(written.contains(TEXT_EMOJI_FEATURE), "{written}");
    }

    #[test]
    fn only_the_switch_that_is_on_is_taken() {
        for bad in [
            r"{}",
            r#"{"emoji":false}"#,
            r#"{"emoji":true,"cjk":"zh-Hans"}"#,
            r"[]",
        ] {
            let text = json(&format!(r#","script_fonts":{bad}"#));
            let checked = from_json(&text).and_then(|document| validate(&document));
            assert!(checked.is_err(), "{bad}");
        }
    }
}
