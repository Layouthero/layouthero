//! Fonts the app fetches for signs its bundled fonts do not have. A document says which it uses; it
//! names no font file. Mirrors `scriptFonts.ts`.

use crate::Document;
use serde::{Deserialize, Serialize};

/// A document that draws emoji in color.
pub const TEXT_EMOJI_FEATURE: &str = "text.emoji.1";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScriptFonts {
    /// Emoji are drawn with the color emoji font (`text.emoji.1`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub emoji: bool,
}

/// Why `document.script_fonts` cannot be taken: it is written only to switch something on.
#[must_use]
pub fn script_fonts_error(fonts: Option<ScriptFonts>) -> Option<&'static str> {
    fonts
        .is_some_and(|fonts| !fonts.emoji)
        .then_some("script_fonts.emoji can only be true")
}

/// Whether the document draws emoji in color.
#[must_use]
pub fn document_uses_emoji_font(document: &Document) -> bool {
    document.script_fonts.is_some_and(|fonts| fonts.emoji)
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
            r#"{"emoji":true,"cjk":"ja"}"#,
            r"[]",
        ] {
            let text = json(&format!(r#","script_fonts":{bad}"#));
            let checked = from_json(&text).and_then(|document| validate(&document));
            assert!(checked.is_err(), "{bad}");
        }
    }
}
