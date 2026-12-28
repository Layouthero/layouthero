//! Color emoji (`text.emoji.1`): where a grapheme cluster ends, which clusters show as emoji, and the
//! font they are drawn with.
//!
//! The engine names no font. The host hands a file over, as it does with project fonts, and the first
//! one stays for the life of the engine. The file is checked like a font of a project; only the cap
//! on glyphs is higher, because a color font keeps a glyph for every layer.

use crate::emoji_tables::{EMOJI_PRESENTATION, EXTENDED_PICTOGRAPHIC};
use crate::font_file::{FontFileError, inspect_font_of};
use crate::{FontFace, is_cluster_extension};
use lh_core::Id;
use sigilbuzz::Face;
use std::sync::OnceLock;

/// The face of the emoji font, the last of a chain that has it.
pub const EMOJI_FACE_ID: &str = "emoji-color";

/// The most glyphs a font file can number.
const MAX_EMOJI_GLYPHS: usize = u16::MAX as usize;

const ZWJ: char = '\u{200D}';

static FONT: OnceLock<&'static [u8]> = OnceLock::new();

/// Check an emoji font and keep it. A second file is not taken.
///
/// # Errors
/// [`FontFileError`] when the file is not a font this engine takes, or has no color layers.
pub fn register_emoji_font(bytes: &[u8]) -> Result<(), FontFileError> {
    if FONT.get().is_some() {
        return Ok(());
    }
    inspect_font_of(bytes, MAX_EMOJI_GLYPHS)?;
    let face = Face::parse_bytes(bytes, 0)
        .map_err(|_| FontFileError::Damaged("the file cannot be read"))?;
    let layers = face
        .colr()
        .map_err(|_| FontFileError::Damaged("the color layers cannot be read"))?;
    if layers.is_none_or(|layers| layers.num_base_glyph_records() == 0) {
        return Err(FontFileError::Format("a font without color layers"));
    }
    if !matches!(face.cpal(), Ok(Some(_))) {
        return Err(FontFileError::Damaged("the colors cannot be read"));
    }
    FONT.get_or_init(|| Box::leak(bytes.to_vec().into_boxed_slice()));
    Ok(())
}

/// Whether an emoji font was handed over.
#[must_use]
pub fn has_emoji_font() -> bool {
    FONT.get().is_some()
}

/// The emoji face and its file, once one was handed over.
pub(crate) fn emoji_face() -> Option<(FontFace, &'static [u8])> {
    let bytes = *FONT.get()?;
    let face = FontFace {
        id: Id::parse(EMOJI_FACE_ID).ok()?,
        name: "color emoji".to_string(),
        data_hash: String::new(),
        variation_axes: Vec::new(),
        license: "stated with the file".to_string(),
    };
    Some((face, bytes))
}

/// A glyph of a layer and its color, red, green, blue, alpha; `None`: the color of the text.
pub(crate) type Layer = (u16, Option<[u8; 4]>);

/// The layers of a glyph of the emoji font, bottom first. `None` for a glyph without layers.
pub(crate) fn layers(face: &Face<'_>, glyph: u16) -> Option<Vec<Layer>> {
    let colr = face.colr().ok()??;
    let cpal = face.cpal().ok()??;
    let layers = colr.v0_layers(glyph)?;
    Some(
        layers
            .iter()
            .map(|layer| {
                // 0xFFFF is the color of the text, and so is a color the file does not have.
                let color = cpal.color(0, layer.palette_index);
                (layer.glyph_id, color.map(|c| [c.r, c.g, c.b, c.a]))
            })
            .collect(),
    )
}

fn within(table: &[(u32, u32)], ch: char) -> bool {
    let code = u32::from(ch);
    let after = table.partition_point(|&(low, _)| low <= code);
    after.checked_sub(1).is_some_and(|at| code <= table[at].1)
}

fn is_regional(ch: char) -> bool {
    matches!(u32::from(ch), 0x1F1E6..=0x1F1FF)
}

fn is_tag(ch: char) -> bool {
    matches!(u32::from(ch), 0xE0020..=0xE007F)
}

fn is_skin_tone(ch: char) -> bool {
    matches!(u32::from(ch), 0x1F3FB..=0x1F3FF)
}

/// Where the grapheme cluster that starts at `start` ends, not past `limit`: a character with its
/// marks, the two letters of a flag, the tags of one, and the pictograph a joiner holds to a
/// pictograph. A joiner between other characters, as Arabic and Persian use it, holds nothing back.
#[must_use]
pub fn cluster_end(text: &str, start: usize, limit: usize) -> usize {
    let mut chars = text[start..limit].chars();
    let Some(first) = chars.next() else {
        return limit;
    };
    let mut end = start + first.len_utf8();
    let pictograph = within(EXTENDED_PICTOGRAPHIC, first);
    let mut joined = false;
    let mut half_flag = is_regional(first);
    for ch in chars {
        let held = is_cluster_extension(ch)
            || is_tag(ch)
            || half_flag && is_regional(ch)
            || joined && pictograph && within(EXTENDED_PICTOGRAPHIC, ch);
        if !held {
            break;
        }
        end += ch.len_utf8();
        joined = ch == ZWJ;
        half_flag = false;
    }
    end
}

/// Whether a cluster shows as an emoji. A sign that is text unless asked otherwise, like "©", stays
/// with the text's own fonts.
#[must_use]
pub fn shows_as_emoji(cluster: &str) -> bool {
    let mut rest = cluster.chars();
    let Some(first) = rest.next() else {
        return false;
    };
    // The text form was asked for.
    if cluster.contains('\u{FE0E}') {
        return false;
    }
    if matches!(first, '#' | '*' | '0'..='9') {
        return cluster.contains('\u{20E3}');
    }
    within(EMOJI_PRESENTATION, first)
        || within(EXTENDED_PICTOGRAPHIC, first)
            && rest.any(|ch| ch == '\u{FE0F}' || ch == ZWJ || is_skin_tone(ch))
}

/// The grapheme clusters of `text`, in order.
fn clusters(text: &str) -> impl Iterator<Item = &str> {
    let mut at = 0;
    std::iter::from_fn(move || {
        let start = at;
        (start < text.len()).then(|| {
            at = cluster_end(text, start, text.len());
            &text[start..at]
        })
    })
}

/// Whether any cluster of `text` shows as an emoji.
#[must_use]
pub fn has_emoji(text: &str) -> bool {
    clusters(text).any(shows_as_emoji)
}

/// `text` without the clusters that show as emoji.
#[must_use]
pub fn without_emoji(text: &str) -> String {
    clusters(text)
        .filter(|cluster| !shows_as_emoji(cluster))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clusters(text: &str) -> Vec<&str> {
        super::clusters(text).collect()
    }

    #[test]
    fn every_kind_of_emoji_is_one_cluster() {
        let whole = [
            "😀",
            "❤\u{FE0F}",
            "👍🏽",
            "👩\u{200D}👩\u{200D}👧\u{200D}👦",
            "🏳\u{FE0F}\u{200D}🌈",
            "🧑🏻\u{200D}🤝\u{200D}🧑🏿",
            "1\u{FE0F}\u{20E3}",
            "🇵🇱",
            "🏴\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}",
        ];
        for emoji in whole {
            assert_eq!(clusters(emoji), vec![emoji], "{emoji:?}");
            assert!(shows_as_emoji(emoji), "{emoji:?}");
        }
    }

    #[test]
    fn flags_pair_from_the_start_and_letters_stay_apart() {
        assert_eq!(clusters("🇵🇱🇩🇪🇫"), vec!["🇵🇱", "🇩🇪", "🇫"]);
        assert_eq!(clusters("a😀b"), vec!["a", "😀", "b"]);
        assert_eq!(clusters("e\u{301}x"), vec!["e\u{301}", "x"]);
        // A cluster never passes the limit, even in its middle.
        assert_eq!(cluster_end("👍🏽", 0, 4), 4);
    }

    #[test]
    fn a_joiner_holds_the_next_sign_only_between_two_pictographs() {
        for (text, parts) in [
            // Arabic and Persian use a joiner to ask for the joined form of a letter.
            ("ه\u{200D} ب", vec!["ه\u{200D}", " ", "ب"]),
            ("ه\u{200D}ب", vec!["ه\u{200D}", "ب"]),
            ("a\u{200D}😀", vec!["a\u{200D}", "😀"]),
            ("😀\u{200D}a", vec!["😀\u{200D}", "a"]),
            ("😀\u{200D} a", vec!["😀\u{200D}", " ", "a"]),
            // The marks between the pictograph and the joiner do not count against it.
            (
                "👁\u{FE0F}\u{200D}🗨\u{FE0F}",
                vec!["👁\u{FE0F}\u{200D}🗨\u{FE0F}"],
            ),
        ] {
            assert_eq!(clusters(text), parts, "{text:?}");
        }
    }

    #[test]
    fn signs_that_are_text_by_default_stay_text() {
        for text in [
            "a",
            "1",
            "#",
            "©",
            "®",
            "™",
            "☺",
            "❤",
            "✓",
            "☺\u{FE0E}",
            "⌚\u{FE0E}",
            "a\u{FE0F}",
            "1\u{FE0F}",
            "a\u{20E3}",
        ] {
            assert!(!shows_as_emoji(text), "{text:?}");
        }
        for emoji in [
            "⌚",
            "©\u{FE0F}",
            "☺\u{FE0F}",
            "✅",
            "🏽",
            "#\u{20E3}",
            "⛹\u{1F3FD}",
        ] {
            assert!(shows_as_emoji(emoji), "{emoji:?}");
        }
    }
}
