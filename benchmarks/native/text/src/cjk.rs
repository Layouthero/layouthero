//! Chinese, Japanese and Korean fonts (`text.cjk.1`, `text.cjk.2`): the files the host hands over, which of them a text needs,
//! and the face of each.
//!
//! The engine names no file. The host checks a file against its pinned SHA-256 and hands it over under
//! a language and a weight; the first one stays for the life of the engine.

use crate::font_file::{FontFileError, inspect_font_of};
use crate::{FontFace, TextStyleOptions};
pub use lh_core::TextLanguage;
use lh_core::{Id, cjk_language_of, cjk_weight, needs_cjk_font};
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

/// The languages and weights there is room for, in the order of [`CjkStyle::loaded`].
const SLOTS: [(TextLanguage, u16); 8] = [
    (TextLanguage::Ja, 400),
    (TextLanguage::Ja, 700),
    (TextLanguage::Ko, 400),
    (TextLanguage::Ko, 700),
    (TextLanguage::ZhHans, 400),
    (TextLanguage::ZhHans, 700),
    (TextLanguage::ZhHant, 400),
    (TextLanguage::ZhHant, 700),
];

/// A cap on glyphs for the files the app brings itself, above the one for a person's fonts: the
/// Simplified Chinese file has 31 036.
const MAX_CJK_GLYPHS: usize = 32_000;

static FONTS: [OnceLock<&'static [u8]>; 8] = [const { OnceLock::new() }; 8];

/// What a text of a document with `script_fonts.cjk` is shaped with.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct CjkStyle {
    /// The language of the document.
    pub language: TextLanguage,
    /// Which files were there when the style was made, one bit each. A text shaped without one is
    /// not answered for a text shaped with it.
    pub loaded: u8,
}

impl CjkStyle {
    pub(crate) fn of(language: TextLanguage) -> Self {
        let loaded = FONTS.iter().enumerate().fold(0, |mask, (at, font)| {
            mask | (u8::from(font.get().is_some()) << at)
        });
        Self { language, loaded }
    }
}

/// The glyphs a shaped text took from one CJK file: what an export cuts that file to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CjkGlyphs {
    pub language: TextLanguage,
    pub weight: u16,
    pub glyphs: Vec<u16>,
}

fn slot(language: TextLanguage, weight: u16) -> Option<usize> {
    SLOTS.iter().position(|&known| known == (language, weight))
}

/// Check a CJK font and keep it. A second file for the same language and weight is not taken.
///
/// # Errors
/// [`FontFileError`] when the language or weight has no place, or the file is not a font this engine
/// takes.
pub fn register_cjk_font(
    language: TextLanguage,
    weight: u16,
    bytes: &[u8],
) -> Result<(), FontFileError> {
    let at = slot(language, weight).ok_or(FontFileError::Format(
        "a language or weight without a CJK font",
    ))?;
    if FONTS[at].get().is_some() {
        return Ok(());
    }
    inspect_font_of(bytes, MAX_CJK_GLYPHS)?;
    FONTS[at].get_or_init(|| Box::leak(bytes.to_vec().into_boxed_slice()));
    Ok(())
}

/// Whether the file of a language and weight was handed over.
#[must_use]
pub fn has_cjk_font(language: TextLanguage, weight: u16) -> bool {
    slot(language, weight).is_some_and(|at| FONTS[at].get().is_some())
}

/// The face of a language and weight and its file, once one was handed over.
pub(crate) fn cjk_face(language: TextLanguage, weight: u16) -> Option<(FontFace, &'static [u8])> {
    let bytes = *FONTS[slot(language, weight)?].get()?;
    let face = FontFace {
        id: Id::parse(&format!("cjk-{}-{weight}", language.tag())).ok()?,
        name: format!("Noto Sans CJK ({})", language.tag()),
        data_hash: String::new(),
        variation_axes: Vec::new(),
        license: "OFL-1.1".to_string(),
    };
    Some((face, bytes))
}

/// The weight a face id stands for.
fn face_weight(font_id: &str) -> u16 {
    match font_id {
        lh_core::INTER_MEDIUM_FONT_ID => 500,
        lh_core::INTER_SEMIBOLD_FONT_ID => 600,
        lh_core::INTER_BOLD_FONT_ID => 700,
        _ => lh_core::parse_project_face(font_id).map_or(400, |(_, weight)| weight),
    }
}

/// The weight of the CJK file that goes with the face `font_id`.
pub(crate) fn weight_beside(font_id: &str) -> u16 {
    cjk_weight(face_weight(font_id))
}

/// The language the letters of `text` are drawn in; `None`: the text takes no CJK font.
pub(crate) fn language_for(text: &str, style: &TextStyleOptions) -> Option<TextLanguage> {
    let document = style.cjk?.language;
    let layer = style.language.as_deref().and_then(TextLanguage::from_tag);
    needs_cjk_font(text).then(|| cjk_language_of(text, layer, document))
}

/// The file a letter of a text of `language` comes from. Hangul comes from the Korean one also in a
/// Japanese text: the Japanese file has none, and there are no Japanese shapes to lose.
fn file_of(ch: char, language: TextLanguage) -> TextLanguage {
    if lh_core::is_hangul(ch) {
        TextLanguage::Ko
    } else {
        language
    }
}

/// The files the text of a layer is drawn with: of the face of the text and of the faces of its parts.
/// Those not handed over yet are named too.
#[must_use]
pub fn cjk_fonts_for(
    font_id: &str,
    text: &str,
    style: &TextStyleOptions,
) -> Vec<(TextLanguage, u16)> {
    let text = style.shown.as_deref().unwrap_or(text);
    let Some(language) = language_for(text, style) else {
        return Vec::new();
    };
    // The face of each letter: that of the range it stands in, else the text's own.
    let mut files: Vec<(TextLanguage, u16)> = text
        .char_indices()
        .filter(|&(_, ch)| lh_core::is_cjk(ch))
        .map(|(at, ch)| {
            let span = style
                .spans
                .iter()
                .find(|span| span.start <= at && at < span.end);
            let weight = weight_beside(
                span.and_then(|span| span.font_id.as_deref())
                    .unwrap_or(font_id),
            );
            (file_of(ch, language), weight)
        })
        .collect();
    files.sort_unstable();
    files.dedup();
    files
}
