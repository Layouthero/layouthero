//! Which letters take the Japanese or Korean font, and which of the two. Mirrors `cjkText.ts`; the
//! cases are in `packages/core/src/__fixtures__/v41-cjk-format/faces.json`.

use crate::TextLanguage;

/// Kana letters and the marks written with them only.
fn is_kana(ch: char) -> bool {
    matches!(u32::from(ch),
        0x3041..=0x3096 | 0x309D..=0x309F | 0x30A1..=0x30FA | 0x30FC..=0x30FF | 0x31F0..=0x31FF
        | 0xFF66..=0xFF9D | 0x1AFF0..=0x1B16F)
}

#[must_use]
pub fn is_hangul(ch: char) -> bool {
    matches!(u32::from(ch),
        0x1100..=0x11FF | 0x3130..=0x318F | 0xA960..=0xA97F | 0xAC00..=0xD7FF | 0xFFA0..=0xFFDC)
}

/// Han letters, radicals and the two marks that stand for one.
fn is_han(ch: char) -> bool {
    matches!(u32::from(ch),
        0x2E80..=0x2FDF | 0x3005 | 0x3007 | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF
        | 0x20000..=0x3FFFF)
}

/// Whether `text` has more Han letters than kana and Hangul.
fn mostly_han(text: &str) -> bool {
    let han = text.chars().filter(|&ch| is_han(ch)).count();
    han > text
        .chars()
        .filter(|&ch| is_kana(ch) || is_hangul(ch))
        .count()
}

/// Han, kana, Hangul, their punctuation, the full-width forms and the circled numbers.
#[must_use]
pub fn is_cjk(ch: char) -> bool {
    matches!(u32::from(ch),
        0x1100..=0x11FF | 0x2460..=0x24FF | 0x2E80..=0x2FDF | 0x3000..=0x4DBF | 0x4E00..=0x9FFF
        | 0xA960..=0xA97F | 0xAC00..=0xD7FF | 0xF900..=0xFAFF | 0xFE10..=0xFE1F | 0xFE30..=0xFE4F
        | 0xFF00..=0xFFEF | 0x1AFF0..=0x1B16F | 0x20000..=0x3FFFF)
}

/// Whether some letter of `text` takes a CJK font where the text's own face lacks it.
#[must_use]
pub fn needs_cjk_font(text: &str) -> bool {
    text.chars().any(is_cjk)
}

/// The language a layer's letters are drawn in: its own, else by its letters where they say one (kana
/// Japanese, Hangul Korean), else the document's. Letters that say both say nothing, as Han alone.
/// In a Chinese document a few kana or Hangul among more Han letters leave the text Chinese.
#[must_use]
pub fn cjk_language_of(
    text: &str,
    layer: Option<TextLanguage>,
    document: TextLanguage,
) -> TextLanguage {
    if let Some(language) = layer {
        return language;
    }
    if document.is_chinese() && mostly_han(text) {
        return document;
    }
    match (text.chars().any(is_kana), text.chars().any(is_hangul)) {
        (true, false) => TextLanguage::Ja,
        (false, true) => TextLanguage::Ko,
        _ => document,
    }
}

/// Weights above 500 take the Bold file.
#[must_use]
pub fn cjk_weight(weight: u16) -> u16 {
    if weight > 500 { 700 } else { 400 }
}
