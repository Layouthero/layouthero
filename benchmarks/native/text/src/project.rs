//! The font files of projects (`fonts.project.1`), by the SHA-256 of their bytes.
//!
//! The host hands a file over before it opens or projects a document that names it, as it does with
//! images. A face is `font:<sha256>@<weight>`; [`crate::pinned_font_chain`] builds its chain, so every
//! measure and every shape finds it the same way as a bundled face.

use crate::font_file::{FontFileError, FontFileInfo, inspect_font};
use crate::{
    FontFace, PINNED_ARABIC_FONT_BYTES, PINNED_HEBREW_FONT_BYTES, bundled_faces,
    pinned_arabic_font_face, pinned_hebrew_font_face,
};
use lh_core::{Id, inter_face, parse_project_face};
use sigilbuzz::Face;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Mutex, PoisonError};

/// Points of all the outlines of one text in a project face. A font whose glyphs are within the
/// limits could still draw gigabytes with a long text.
pub(crate) const MAX_TEXT_POINTS: usize = 4_000_000;

#[derive(Clone, Copy)]
struct Stored {
    bytes: &'static [u8],
    info: FontFileInfo,
}

/// A file is kept once for the life of the engine: the memory of a WASM instance never shrinks, so
/// freeing it would give nothing back, and every font chain can borrow it.
static FONTS: Mutex<BTreeMap<String, Stored>> = Mutex::new(BTreeMap::new());

fn fonts() -> std::sync::MutexGuard<'static, BTreeMap<String, Stored>> {
    FONTS.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Check a font file and keep it under `sha256`. A second file under the same hash is not taken.
///
/// # Errors
/// [`FontFileError`] when the file is not a font this engine takes.
pub fn register_project_font(sha256: &str, bytes: &[u8]) -> Result<(), FontFileError> {
    if fonts().contains_key(sha256) {
        return Ok(());
    }
    let info = inspect_font(bytes)?;
    fonts().entry(sha256.to_string()).or_insert_with(|| Stored {
        bytes: Box::leak(bytes.to_vec().into_boxed_slice()),
        info,
    });
    Ok(())
}

/// Whether the file of `sha256` was handed over.
#[must_use]
pub fn has_project_font(sha256: &str) -> bool {
    fonts().contains_key(sha256)
}

/// The chain of a project face: the file, then bundled Inter at the nearest weight, Hebrew, Arabic.
pub(crate) fn project_chain(font_id: &str) -> Option<Vec<(FontFace, &'static [u8])>> {
    let (sha256, weight) = parse_project_face(font_id)?;
    let stored = *fonts().get(sha256)?;
    let axes = stored
        .info
        .weight_range
        .map_or_else(Vec::new, |(low, high)| {
            vec![("wght".to_string(), f32::from(weight.clamp(low, high)))]
        });
    let face = FontFace {
        id: Id::parse(font_id).ok()?,
        name: "project font".to_string(),
        data_hash: format!("sha256:{sha256}"),
        variation_axes: axes,
        license: "stated in the project".to_string(),
    };
    let inter = inter_face(weight);
    let mut chain = vec![(face, stored.bytes)];
    chain.extend(
        bundled_faces()
            .into_iter()
            .filter(|(face, _)| face.id.as_str() == inter),
    );
    chain.push((pinned_hebrew_font_face(), PINNED_HEBREW_FONT_BYTES));
    chain.push((pinned_arabic_font_face(), PINNED_ARABIC_FONT_BYTES));
    Some(chain)
}

/// The letters of `text` a project face does not have, each once, in the order they come. Empty for
/// a face that is not a project face. Spaces, controls and format characters need no glyph.
#[must_use]
pub fn letters_not_in_project_face(font_id: &str, text: &str) -> Vec<char> {
    let Some((sha256, _)) = parse_project_face(font_id) else {
        return Vec::new();
    };
    let Some(stored) = fonts().get(sha256).copied() else {
        return Vec::new();
    };
    let Ok(face) = Face::parse_bytes(stored.bytes, 0) else {
        return Vec::new();
    };
    let Ok(cmap) = face.cmap() else {
        return Vec::new();
    };
    let mut seen = BTreeSet::new();
    text.chars()
        .filter(|&letter| !letter.is_whitespace() && !crate::is_non_glyph_control(letter))
        .filter(|&letter| seen.insert(letter))
        .filter(|&letter| cmap.glyph_id(letter).is_none_or(|glyph| glyph == 0))
        .collect()
}
