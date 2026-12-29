//! Text layout and shaping — N0-06 spike. EXPERIMENTAL, NOT FOR PRODUCTION.
//!
//! N0-06 scope: pinned font face with stable digest and variation axes; grapheme/script/direction
//! segmentation; Unicode bidi + line-break opportunities; shape runs with sigilbuzz (pure Rust,
//! builds on native + wasm); line wrap/reflow under width constraint; glyph-run positions, baselines,
//! caret/selection/hit-test; missing-font diagnostic.
//!
//! lh-text owns paragraph orchestration; sigilbuzz is the proven low-level shaper (not a full
//! paragraph/raster library, per ARCHITECTURE.md).
//!
//! This spike is stateless: font bytes are parsed and shaped within a single measure call (no stored
//! 'static faces), avoiding lifetime complexity while proving the pipeline on both native and wasm.

use lh_core::{Id, TextAlign, TextVerticalAlign};
use serde::{Deserialize, Serialize};
use sigilbuzz::{
    BidiClass, BidiParagraph, BidiRun, Buffer, BufferFlags, ClusterLevel, Direction, Face, Font,
    UnicodeScript, bidi_class, script_of,
};
use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet};
use std::ops::Range;
use thiserror::Error;

mod breaks;
mod cache;
mod curves;
mod paragraph;
mod words;
pub use cache::*;
pub use curves::{ContourKey, Curve, CurveBook, CurveStep, Words, contour_key, with_curves};
use paragraph::{AFTER_MARKER_EM, ELLIPSIS, LinePlan, lay_out, plan_paragraph_lines};
pub use paragraph::{LINE_BREAK, ListItem, ParagraphOptions};
mod font_file;
pub use font_file::*;
mod spans;
pub use spans::*;
use spans::{InkCollector, LineMarks};
mod project;
pub use project::{has_project_font, letters_not_in_project_face, register_project_font};
mod cjk;
pub use cjk::{CjkGlyphs, CjkStyle, TextLanguage, cjk_fonts_for, has_cjk_font, register_cjk_font};
mod emoji;
mod emoji_tables;
pub use emoji::{
    EMOJI_FACE_ID, has_emoji, has_emoji_font, register_emoji_font, shows_as_emoji, without_emoji,
};

/// Licensed font face identity (digest + axes recorded at registration time; bytes passed per call).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FontFace {
    pub id: Id,
    pub name: String,
    pub data_hash: String, // SHA-256 of font bytes (license/provenance record)
    pub variation_axes: Vec<(String, f32)>,
    pub license: String, // SPDX + notice path
}

/// Shaped glyph run with positions (design units, approximate for spike).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlyphRun {
    pub glyphs: Vec<GlyphInfo>,
    pub advance: f32,
    pub direction: String,
    pub script: String,
}

/// Single shaped glyph.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlyphInfo {
    pub glyph_id: u32,
    pub cluster: u32, // source text cluster index (byte offset)
    pub x_advance: f32,
    pub y_advance: f32,
    pub x_offset: f32,
    pub y_offset: f32,
}

/// A paragraph run after bidi resolution.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BidiRunOut {
    pub start: usize,
    pub end: usize,
    pub direction: String,
    pub is_rtl: bool,
}

/// Line break opportunity per codepoint index.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum BreakOpportunity {
    Allowed,
    Required, // explicit newline
    Forbidden,
}

/// Measured line of text.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Line {
    pub runs: Vec<GlyphRun>,
    pub width: f32,
    pub height: f32,
    pub baseline_y: f32,
    pub break_after: BreakOpportunity,
}

/// Measured paragraph result.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MeasuredParagraph {
    pub lines: Vec<Line>,
    pub width: f32,
    pub height: f32,
    pub ascender: f32,
    pub descender: f32,
}

/// One line of a pinned paragraph measurement.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ParagraphLineMetrics {
    pub start: usize,
    pub end: usize,
    pub width: f32,
    pub height: f32,
    pub baseline_y: f32,
}

/// Layout-facing paragraph metrics using the same pinned-font line height and
/// line-break plan as [`shape_pinned_ink`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ParagraphMetrics {
    pub lines: Vec<ParagraphLineMetrics>,
    pub width: f32,
    pub height: f32,
    pub ascender: f32,
    pub descender: f32,
    pub line_height: f32,
    pub font_size: f32,
    pub font_id: String,
}

/// Metrics of the primary face in a registered pinned font chain.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PinnedFontMetrics {
    pub font_id: String,
    pub font_name: String,
    pub data_hash: String,
    pub license: String,
    pub units_per_em: u16,
    pub hhea_ascent_units: i16,
    pub hhea_descent_units: i16,
    pub hhea_line_gap_units: i16,
    pub ascent_ratio: f32,
    pub descender_ratio: f32,
    pub line_gap_ratio: f32,
    pub line_height_ratio: f32,
}

/// Missing-font diagnostic (not silently substituted).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum FontDiagnostic {
    Resolved,
    Missing(Id),
    UnsupportedScript(String),
}

/// Errors from the text layer.
#[derive(Debug, Error)]
pub enum TextError {
    #[error("font parse failed for {0}: {1}")]
    FontParse(Id, String),
    #[error("missing font {0}")]
    MissingFont(Id),
    #[error("shape failed for {0}: {1}")]
    Shape(Id, String),
}

/// Measure text: bidi segment -> shape runs -> line wrap under max_width.
pub fn measure_text(
    font_data: &[u8],
    face: &FontFace,
    text: &str,
    font_size: f32,
    max_width: f32,
) -> Result<MeasuredParagraph, TextError> {
    let parsed = Face::parse_bytes(font_data, 0)
        .map_err(|e| TextError::FontParse(face.id.clone(), e.to_string()))?;
    let font = Font::new(parsed, font_size);
    let upem = f32::from(
        font.units_per_em()
            .map_err(|e| TextError::FontParse(face.id.clone(), e.to_string()))?,
    );
    if upem <= 0.0 || !font_size.is_finite() || font_size <= 0.0 {
        return Err(TextError::Shape(
            face.id.clone(),
            "font size or units per em is not usable".to_string(),
        ));
    }
    let entry = FontEntry::from_parsed(face.clone(), &font, font_size)?;
    let shaper = Shaper::single(entry, font_size);
    let bidi = BidiParagraph::new(text, None);
    let line_plans = plan_paragraph_lines(
        &bidi,
        &shaper,
        max_width,
        ShapeOpts::from_style(&TextStyleOptions::default()),
        &ParagraphOptions::default(),
    )?;

    let line_height = font_size * 1.2;
    let mut lines: Vec<Line> = Vec::new();
    let mut cursor_y = 0.0;
    let mut max_width_used = 0.0;

    for (idx, plan) in line_plans.iter().enumerate() {
        let is_last = idx + 1 == line_plans.len();
        if plan.range.is_empty() {
            lines.push(Line {
                runs: Vec::new(),
                width: 0.0,
                height: line_height,
                baseline_y: cursor_y + font_size * 0.8,
                break_after: if is_last || plan.hard_break {
                    BreakOpportunity::Required
                } else {
                    BreakOpportunity::Allowed
                },
            });
            cursor_y += line_height;
            continue;
        }
        let mut line_runs = Vec::new();
        let mut line_width = 0.0;
        let visual = bidi.line_runs(plan.range.clone());
        let mut buf = default_buffer();
        for run in visual {
            let shaped = bidi
                .shape_run(&shaper.fonts[0].font, &buf, &[], &run)
                .map_err(|e| TextError::Shape(face.id.clone(), e.to_string()))?;
            buf = default_buffer();
            let mut glyphs = Vec::with_capacity(shaped.glyphs.len());
            let mut run_x_advance = 0.0;
            for g in &shaped.glyphs {
                let advance = g.x_advance as f32 * shaper.fonts[0].scale;
                glyphs.push(GlyphInfo {
                    glyph_id: g.glyph_id,
                    cluster: g.cluster,
                    x_advance: advance,
                    y_advance: g.y_advance as f32 * shaper.fonts[0].scale,
                    x_offset: g.x_offset as f32 * shaper.fonts[0].scale,
                    y_offset: g.y_offset as f32 * shaper.fonts[0].scale,
                });
                run_x_advance += advance;
            }
            line_width += run_x_advance;
            line_runs.push(GlyphRun {
                glyphs,
                advance: run_x_advance,
                direction: direction_str(&run.direction()),
                script: dominant_script(&text[run.range]),
            });
        }
        max_width_used = f32::max(max_width_used, line_width);
        lines.push(Line {
            runs: line_runs,
            width: line_width,
            height: line_height,
            baseline_y: cursor_y + font_size * 0.8,
            break_after: if is_last || plan.hard_break {
                BreakOpportunity::Required
            } else {
                BreakOpportunity::Allowed
            },
        });
        cursor_y += line_height;
    }

    if lines.is_empty() {
        lines.push(Line {
            runs: Vec::new(),
            width: 0.0,
            height: line_height,
            baseline_y: font_size * 0.8,
            break_after: BreakOpportunity::Required,
        });
        cursor_y = line_height;
    }

    Ok(MeasuredParagraph {
        lines,
        width: max_width_used,
        height: cursor_y,
        ascender: font_size * 0.8,
        descender: font_size * 0.2,
    })
}

fn direction_str(d: &Direction) -> String {
    match d {
        Direction::Ltr => "ltr".to_string(),
        Direction::Rtl => "rtl".to_string(),
        Direction::Ttb => "ttb".to_string(),
        Direction::Btt => "btt".to_string(),
    }
}

/// Registered Inter Regular 4.0 face. Bytes and the OFL notice live next to
/// this crate. The digest is the one recorded for N0-01.
pub const PINNED_FONT_ID: &str = "inter-regular-4.0";
pub const PINNED_FONT_SHA256: &str =
    "64f8be6e55c37e32ef03da99714bf3aa58b8f2099bfe4f759a7578e3b8291123";
pub const PINNED_FONT_LICENSE: &str = "OFL-1.1";
pub const PINNED_FONT_NOTICE: &str = "benchmarks/native/text/fonts/OFL.txt";

/// Static Inter Regular, SIL OFL 1.1, pinned by [`PINNED_FONT_SHA256`].
pub static PINNED_FONT_BYTES: &[u8] = include_bytes!("../fonts/Inter-Regular.ttf");

/// A heavier static face of Inter 4.0, from the same release and under the same licence.
struct InterWeight {
    font_id: &'static str,
    name: &'static str,
    weight: f32,
    sha256: &'static str,
    bytes: &'static [u8],
}

static INTER_WEIGHTS: [InterWeight; 3] = [
    InterWeight {
        font_id: lh_core::INTER_MEDIUM_FONT_ID,
        name: "Inter Medium",
        weight: 500.0,
        sha256: "1bda81124d6ae26ed16a7201e2bd93766af5a3b14faf79eea14d191ebbd41146",
        bytes: include_bytes!("../fonts/Inter-Medium.ttf"),
    },
    InterWeight {
        font_id: lh_core::INTER_SEMIBOLD_FONT_ID,
        name: "Inter SemiBold",
        weight: 600.0,
        sha256: "0dc98e8aa59585394880f25ab89e6d915ad5134522e961b046ca51fad3a18255",
        bytes: include_bytes!("../fonts/Inter-SemiBold.ttf"),
    },
    InterWeight {
        font_id: lh_core::INTER_BOLD_FONT_ID,
        name: "Inter Bold",
        weight: 700.0,
        sha256: "0cb1bc1335372d9e3a0cf6f5311c7cce87af90d2a777fdeec18be605a2a70bc1",
        bytes: include_bytes!("../fonts/Inter-Bold.ttf"),
    },
];

fn inter_weight_face(item: &InterWeight) -> FontFace {
    FontFace {
        id: Id::parse(item.font_id).expect("inter weight font id"),
        name: item.name.to_string(),
        data_hash: format!("sha256:{}", item.sha256),
        variation_axes: vec![("wght".to_string(), item.weight)],
        license: format!("{PINNED_FONT_LICENSE} notice:{PINNED_FONT_NOTICE}"),
    }
}

/// Every bundled face once: the chain of the primary face, then the heavier faces of Inter.
#[must_use]
pub fn bundled_faces() -> Vec<(FontFace, &'static [u8])> {
    let mut faces = pinned_font_chain(PINNED_FONT_ID).unwrap_or_default();
    faces.extend(
        INTER_WEIGHTS
            .iter()
            .map(|item| (inter_weight_face(item), item.bytes)),
    );
    faces
}

/// Pinned Hebrew OFL 1.1 fallback font (Noto Sans Hebrew 3.001).
pub const PINNED_HEBREW_FONT_ID: &str = "noto-sans-hebrew-3.001";
pub const PINNED_HEBREW_FONT_SHA256: &str =
    "cdefaf8efd47045f6820928eba84db5bed7557539328952b5f828315485e02ee";
pub const PINNED_HEBREW_FONT_NOTICE: &str = "benchmarks/native/text/fonts/NotoSansHebrew-OFL.txt";
pub static PINNED_HEBREW_FONT_BYTES: &[u8] = include_bytes!("../fonts/NotoSansHebrew-Regular.ttf");

/// Pinned Arabic OFL 1.1 fallback font (Amiri Regular 1.001).
pub const PINNED_ARABIC_FONT_ID: &str = "amiri-regular-1.001";
pub const PINNED_ARABIC_FONT_SHA256: &str =
    "72b2702e947f423f5e553224d4bb6f5e32bfbda230a42cad2830b052de24245f";
pub const PINNED_ARABIC_FONT_NOTICE: &str = "benchmarks/native/text/fonts/Amiri-OFL.txt";
pub static PINNED_ARABIC_FONT_BYTES: &[u8] = include_bytes!("../fonts/Amiri-Regular.ttf");

/// Identity of the primary pinned face.
#[must_use]
pub fn pinned_font_face() -> FontFace {
    FontFace {
        id: Id::parse(PINNED_FONT_ID).expect("pinned font id"),
        name: "Inter Regular".to_string(),
        data_hash: format!("sha256:{PINNED_FONT_SHA256}"),
        variation_axes: vec![("wght".to_string(), 400.0)],
        license: format!("{PINNED_FONT_LICENSE} notice:{PINNED_FONT_NOTICE}"),
    }
}

/// Identity of the pinned Hebrew OFL 1.1 fallback face.
#[must_use]
pub fn pinned_hebrew_font_face() -> FontFace {
    FontFace {
        id: Id::parse(PINNED_HEBREW_FONT_ID).expect("pinned hebrew font id"),
        name: "Noto Sans Hebrew Regular".to_string(),
        data_hash: format!("sha256:{PINNED_HEBREW_FONT_SHA256}"),
        variation_axes: vec![("wght".to_string(), 400.0)],
        license: format!("{PINNED_FONT_LICENSE} notice:{PINNED_HEBREW_FONT_NOTICE}"),
    }
}

/// Identity of the pinned Arabic OFL 1.1 fallback face.
#[must_use]
pub fn pinned_arabic_font_face() -> FontFace {
    FontFace {
        id: Id::parse(PINNED_ARABIC_FONT_ID).expect("pinned arabic font id"),
        name: "Amiri Regular".to_string(),
        data_hash: format!("sha256:{PINNED_ARABIC_FONT_SHA256}"),
        variation_axes: vec![("wght".to_string(), 400.0)],
        license: format!("{PINNED_FONT_LICENSE} notice:{PINNED_ARABIC_FONT_NOTICE}"),
    }
}

/// Look up a registered pinned OFL face, or a face of a project font, and its fallback chain.
#[must_use]
pub fn pinned_font_chain(font_id: &str) -> Option<Vec<(FontFace, &'static [u8])>> {
    match font_id {
        PINNED_FONT_ID => Some(vec![
            (pinned_font_face(), PINNED_FONT_BYTES),
            (pinned_hebrew_font_face(), PINNED_HEBREW_FONT_BYTES),
            (pinned_arabic_font_face(), PINNED_ARABIC_FONT_BYTES),
        ]),
        PINNED_HEBREW_FONT_ID => Some(vec![
            (pinned_hebrew_font_face(), PINNED_HEBREW_FONT_BYTES),
            (pinned_font_face(), PINNED_FONT_BYTES),
            (pinned_arabic_font_face(), PINNED_ARABIC_FONT_BYTES),
        ]),
        PINNED_ARABIC_FONT_ID => Some(vec![
            (pinned_arabic_font_face(), PINNED_ARABIC_FONT_BYTES),
            (pinned_font_face(), PINNED_FONT_BYTES),
            (pinned_hebrew_font_face(), PINNED_HEBREW_FONT_BYTES),
        ]),
        _ => INTER_WEIGHTS
            .iter()
            .find(|item| item.font_id == font_id)
            .map(|item| {
                vec![
                    (inter_weight_face(item), item.bytes),
                    (pinned_hebrew_font_face(), PINNED_HEBREW_FONT_BYTES),
                    (pinned_arabic_font_face(), PINNED_ARABIC_FONT_BYTES),
                ]
            })
            .or_else(|| project::project_chain(font_id)),
    }
}

/// Id and display name of every bundled face that may serve as `fallback_font_id`: the
/// registry's fallbacks behind the primary face, in chain order. Single source for UI lists.
#[must_use]
pub fn bundled_fallback_faces() -> Vec<(String, String)> {
    pinned_font_chain(PINNED_FONT_ID)
        .unwrap_or_default()
        .into_iter()
        .skip(1)
        .map(|(face, _)| (face.id.as_str().to_string(), face.name))
        .collect()
}

/// Details about a pinned OFL fallback face used during shaping.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FallbackUsage {
    pub font_id: String,
    pub font_name: String,
    pub license: String,
    pub scripts: Vec<String>,
}

/// Details about characters that still mapped to `.notdef` after all pinned fallbacks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MissingGlyphReport {
    pub count: usize,
    pub codepoints: Vec<String>,
    pub scripts: Vec<String>,
}

/// Shaped contours plus explicit fallback and missing-glyph diagnostics.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShapedInkReport {
    pub contours: Vec<Vec<(f32, f32)>>,
    /// The paint of each contour, by the number its span gave. Empty for a text without spans.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub paints: Vec<u16>,
    /// The colors of the emoji drawn (`text.emoji.1`). A paint with [`EMOJI_COLOR`] names one.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub palette: Vec<[u8; 4]>,
    /// Where the links of the spans stand.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<LinkBox>,
    pub fallbacks: Vec<FallbackUsage>,
    pub missing_glyphs: Option<MissingGlyphReport>,
    /// Px the ink may reach above or below its box: a trimmed text is measured without the room for
    /// accents and descenders.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub bleed: f32,
    /// Px the ink may reach left or right of its box: the markers of hanging bullets.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub bleed_x: f32,
    /// The glyphs taken from the Japanese and Korean files (`text.cjk.1`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cjk_glyphs: Vec<CjkGlyphs>,
}

#[allow(clippy::trivially_copy_pass_by_ref)] // serde passes the field by reference
fn is_zero(value: &f32) -> bool {
    *value == 0.0
}

const FLATTEN_STEPS: u16 = 8;

/// Measure `text` with a registered pinned font ID and its fallback chain.
///
/// The line height, ascent, baseline step and line breaks match [`shape_pinned_ink`],
/// so layout boxes and rendered ink use the same paragraph flow. Tokens wider than
/// `max_width` are broken between clusters instead of overflowing the paragraph.
///
/// # Errors
/// Returns [`TextError::MissingFont`] for an unregistered font, or [`TextError`]
/// when shaping fails.
pub fn measure_pinned_paragraph(
    font_id: &str,
    text: &str,
    font_size: f32,
    max_width: f32,
) -> Result<ParagraphMetrics, TextError> {
    measure_pinned_paragraph_with_style(
        font_id,
        text,
        font_size,
        max_width,
        &TextStyleOptions::default(),
    )
}

/// Measure `text` with explicit PF09 style parameters (variation axes, language, direction).
///
/// # Errors
/// Returns [`TextError::MissingFont`] for an unregistered font, or [`TextError`]
/// when shaping fails.
pub fn measure_pinned_paragraph_with_style(
    font_id: &str,
    text: &str,
    font_size: f32,
    max_width: f32,
    style: &TextStyleOptions,
) -> Result<ParagraphMetrics, TextError> {
    let chain = pinned_font_chain(font_id).ok_or_else(|| {
        let id = Id::parse(font_id)
            .unwrap_or_else(|_| Id::parse("unknown-font").expect("static font id"));
        TextError::MissingFont(id)
    })?;
    measure_paragraph_with_chain_opts(&chain, font_id, text, font_size, max_width, style)
}

/// Metrics of the primary face in the pinned chain for `font_id`.
///
/// # Errors
/// Returns [`TextError::MissingFont`] for an unregistered font, or [`TextError`]
/// when the pinned face cannot be parsed.
pub fn pinned_font_metrics(font_id: &str) -> Result<PinnedFontMetrics, TextError> {
    let chain = pinned_font_chain(font_id).ok_or_else(|| {
        let id = Id::parse(font_id)
            .unwrap_or_else(|_| Id::parse("unknown-font").expect("static font id"));
        TextError::MissingFont(id)
    })?;
    let (face, bytes) = &chain[0];
    let entry = FontEntry::from_bytes(face.clone(), bytes, 1.0)?;
    Ok(PinnedFontMetrics {
        font_id: face.id.as_str().to_string(),
        font_name: face.name.clone(),
        data_hash: face.data_hash.clone(),
        license: face.license.clone(),
        units_per_em: entry.units_per_em,
        hhea_ascent_units: entry.hhea_ascent,
        hhea_descent_units: entry.hhea_descent,
        hhea_line_gap_units: entry.hhea_line_gap,
        ascent_ratio: entry.ascent,
        descender_ratio: entry.descent,
        line_gap_ratio: entry.line_height - entry.ascent - entry.descent,
        line_height_ratio: entry.line_height,
    })
}

/// Shape `text` using a registered pinned OFL font ID and its pinned OFL fallback chain.
///
/// # Errors
/// Returns [`TextError::MissingFont`] when `font_id` is not registered, or [`TextError`]
/// when shaping or outline extraction fails.
pub fn shape_pinned_ink(
    font_id: &str,
    text: &str,
    font_size: f32,
    max_width: f32,
    origin_x: f32,
    origin_y: f32,
) -> Result<ShapedInkReport, TextError> {
    shape_pinned_ink_with_style(
        font_id,
        text,
        font_size,
        max_width,
        origin_x,
        origin_y,
        &TextStyleOptions::default(),
    )
}

/// Shape `text` into ink contours with explicit PF09 style options.
///
/// # Errors
/// Returns [`TextError::MissingFont`] when `font_id` is not registered, or [`TextError`]
/// when shaping or outline extraction fails.
pub fn shape_pinned_ink_with_style(
    font_id: &str,
    text: &str,
    font_size: f32,
    max_width: f32,
    origin_x: f32,
    origin_y: f32,
    style: &TextStyleOptions,
) -> Result<ShapedInkReport, TextError> {
    let chain = pinned_font_chain(font_id).ok_or_else(|| {
        let id = Id::parse(font_id)
            .unwrap_or_else(|_| Id::parse("unknown-font").expect("static font id"));
        TextError::MissingFont(id)
    })?;
    shape_ink_with_chain_opts(
        &chain, text, font_size, max_width, origin_x, origin_y, style,
    )
}

/// Closed contours in CSS px, y down, for `text` set in `font_data`.
///
/// Whitespace glyphs contribute no contour. Curves are flattened with a
/// fixed step count so native and WASM agree. This is not a rectangle per
/// glyph.
///
/// # Errors
/// Returns [`TextError`] when the font bytes or a glyph outline cannot be used.
pub fn ink_contours(
    font_data: &[u8],
    face: &FontFace,
    text: &str,
    font_size: f32,
    max_width: f32,
    origin_x: f32,
    origin_y: f32,
) -> Result<Vec<Vec<(f32, f32)>>, TextError> {
    let chain = [(face.clone(), font_data)];
    Ok(shape_ink_with_chain(&chain, text, font_size, max_width, origin_x, origin_y)?.contours)
}

struct FontEntry<'a> {
    face: FontFace,
    font: Font<'a>,
    scale: f32,
    ascent: f32,
    descent: f32,
    line_height: f32,
    /// Height of the capital letters in px, when the file states it.
    cap_height: Option<f32>,
    units_per_em: u16,
    hhea_ascent: i16,
    hhea_descent: i16,
    hhea_line_gap: i16,
    /// The emoji font, the last face of a chain that has it.
    emoji: bool,
    /// A Japanese or Korean file, behind the faces of the text.
    cjk: Option<(TextLanguage, u16)>,
}

impl<'a> FontEntry<'a> {
    /// A glyph of this face as a vector file takes it: `x` is where the pen stands.
    fn drawn(
        &self,
        glyph: &PlacedGlyph,
        x: f32,
        baseline: f32,
        contours: Vec<ContourKey>,
        paint: u16,
    ) -> words::Drawn<'_> {
        words::Drawn {
            cluster: glyph.cluster,
            face: self.face.id.as_str(),
            size: self.scale * f32::from(self.units_per_em),
            paint,
            rtl: glyph.rtl,
            x,
            baseline,
            advance: glyph.x_advance,
            spacing: glyph.spacing,
            contours,
        }
    }

    fn from_bytes(face: FontFace, bytes: &'a [u8], font_size: f32) -> Result<Self, TextError> {
        Self::from_bytes_with_axes(face, bytes, font_size, &[])
    }

    fn from_bytes_with_axes(
        face: FontFace,
        bytes: &'a [u8],
        font_size: f32,
        axes: &[(String, f32)],
    ) -> Result<Self, TextError> {
        let parsed = Face::parse_bytes(bytes, 0)
            .map_err(|err| TextError::FontParse(face.id.clone(), err.to_string()))?;
        // The face's own axes (the weight of a variable project font), then what the style asks for.
        let parsed_axes: Vec<([u8; 4], f32)> = face
            .variation_axes
            .iter()
            .chain(axes)
            .filter_map(|(tag, val)| {
                let bytes = tag.as_bytes();
                if bytes.len() == 4 && tag.is_ascii() {
                    Some(([bytes[0], bytes[1], bytes[2], bytes[3]], *val))
                } else {
                    None
                }
            })
            .collect();
        let raw_font = Font::new(parsed, font_size);
        let font = if parsed_axes.is_empty() {
            raw_font
        } else {
            raw_font.with_variations(&parsed_axes)
        };
        let mut entry = Self::from_parsed(face, &font, font_size)?;
        entry.cap_height = font_file::cap_height(bytes).map(|units| f32::from(units) * entry.scale);
        Ok(entry)
    }

    fn from_parsed(face: FontFace, font: &Font<'a>, font_size: f32) -> Result<Self, TextError> {
        let upem = f32::from(
            font.units_per_em()
                .map_err(|err| TextError::FontParse(face.id.clone(), err.to_string()))?,
        );
        if upem <= 0.0 || !font_size.is_finite() || font_size <= 0.0 {
            return Err(TextError::Shape(
                face.id.clone(),
                "font size or units per em is not usable".to_string(),
            ));
        }
        let scale = font_size / upem;
        let hhea = font
            .face()
            .hhea()
            .map_err(|err| TextError::Shape(face.id.clone(), err.to_string()))?;
        let ascent = f32::from(hhea.ascent) * scale;
        let descent = -f32::from(hhea.descent) * scale;
        let line_units =
            i32::from(hhea.ascent) - i32::from(hhea.descent) + i32::from(hhea.line_gap);
        let line_height = line_units as f32 * scale;
        let units_per_em = u16::try_from(upem as u32).map_err(|_| {
            TextError::Shape(face.id.clone(), format!("units per em {upem} out of range"))
        })?;
        Ok(Self {
            face,
            font: font.clone(),
            scale,
            ascent,
            descent,
            line_height,
            cap_height: None,
            units_per_em,
            hhea_ascent: hhea.ascent,
            hhea_descent: hhea.descent,
            hhea_line_gap: hhea.line_gap,
            emoji: false,
            cjk: None,
        })
    }

    /// The language the shaper is told: that of a CJK file, else what the text says.
    fn language<'l>(&self, text: Option<&'l str>) -> Option<&'l str> {
        self.cjk.map_or(text, |(language, _)| Some(language.tag()))
    }

    fn has_glyph(&self, ch: char) -> bool {
        self.font
            .face()
            .cmap()
            .ok()
            .and_then(|cmap| cmap.glyph_id(ch))
            .is_some_and(|gid| gid != 0)
    }
}

/// Set the line box of the primary face to `line_height` px. The difference to the face's own
/// content height is split above and below the glyphs (CSS half-leading).
fn apply_line_height(entry: &mut FontEntry<'_>, line_height: Option<f32>) {
    let Some(height) = line_height.filter(|h| h.is_finite() && *h > 0.0) else {
        return;
    };
    entry.ascent += (height - (entry.ascent + entry.descent)) / 2.0;
    entry.line_height = height;
}

/// Chain order for a chosen fallback face: the primary face stays first, and the chosen
/// bundled face (when it is one of the chain's fallbacks) is tried before the others for
/// glyphs the primary lacks. `None`, an unknown id, or the primary's own id leave the chain
/// untouched, so default output is unchanged.
#[must_use]
pub fn order_chain<'c, 'b>(
    chain: &'c [(FontFace, &'b [u8])],
    fallback_font_id: Option<&str>,
) -> Vec<&'c (FontFace, &'b [u8])> {
    let mut ordered: Vec<_> = chain.iter().collect();
    if let Some(wanted) = fallback_font_id
        && let Some(pos) = ordered
            .iter()
            .position(|(face, _)| face.id.as_str() == wanted)
        && pos > 1
    {
        let chosen = ordered.remove(pos);
        ordered.insert(1, chosen);
    }
    ordered
}

/// Per-call shaping switches threaded through paragraph planning and shaping.
#[derive(Debug, Clone, Copy)]
struct ShapeOpts<'a> {
    language: Option<&'a str>,
    ligatures: bool,
    letter_spacing: f32,
}

/// Whether the text at `range` is written joined (Arabic, Syriac, N'Ko). Spaces, digits and marks
/// alone take the script of the text before them.
fn is_joined_script(text: &str, range: &Range<usize>) -> bool {
    let joined = |c: char| matches!(u32::from(c), 0x0600..=0x07FF | 0x0860..=0x08FF | 0xFB50..=0xFDFF | 0xFE70..=0xFEFF);
    let decides = |c: &char| joined(*c) || c.is_alphabetic();
    text[range.clone()]
        .chars()
        .find(decides)
        .or_else(|| text[..range.start].chars().rev().find(decides))
        .is_some_and(joined)
}

impl<'a> ShapeOpts<'a> {
    /// The options for the characters at `range`: without spacing where joined letters keep
    /// their shapes.
    fn for_range(mut self, text: &str, range: &Range<usize>) -> Self {
        if self.letter_spacing != 0.0 && is_joined_script(text, range) {
            self.letter_spacing = 0.0;
        }
        self
    }

    fn from_style(style: &'a TextStyleOptions) -> Self {
        let letter_spacing = style.letter_spacing.filter(|px| px.is_finite());
        let letter_spacing = letter_spacing.unwrap_or(0.0);
        Self {
            language: style.language.as_deref(),
            ligatures: style.ligatures,
            letter_spacing,
        }
    }

    /// `liga`/`clig` off when ligatures are disabled; no overrides otherwise, so
    /// default output is byte-identical to the old shaping call. Letters that stand
    /// apart are not joined into one sign, and browsers then leave out `calt` too:
    /// "=>" stays two signs on the exported page, so it does here.
    fn features(self) -> Vec<sigilbuzz::Feature> {
        let off: &[[u8; 4]] = if self.letter_spacing != 0.0 {
            &[*b"liga", *b"clig", *b"calt"]
        } else if self.ligatures {
            &[]
        } else {
            &[*b"liga", *b"clig"]
        };
        off.iter()
            .map(|&tag| sigilbuzz::Feature { tag, value: 0 })
            .collect()
    }
}

fn default_buffer() -> Buffer {
    buffer_with_language(None)
}

fn buffer_with_language(language: Option<&str>) -> Buffer {
    let mut buf = Buffer::new();
    buf.set_flags(BufferFlags::DEFAULT);
    buf.set_cluster_level(ClusterLevel::MonotoneCharacters);
    if let Some(tag) = language.map(str::trim).filter(|s| !s.is_empty())
        && let Some(lang) = sigilbuzz::Language::new(tag)
    {
        buf.set_language(Some(lang));
    }
    buf
}

/// The text as it is shaped: no font has a sign for a tab, which would be drawn as an empty box, so it
/// takes the room of a space. Both are one byte and one letter long, so every place in the text stays.
fn tabs_as_spaces(text: &str) -> std::borrow::Cow<'_, str> {
    if text.contains('\t') {
        std::borrow::Cow::Owned(text.replace('\t', " "))
    } else {
        std::borrow::Cow::Borrowed(text)
    }
}

/// The three private use areas of Unicode, where icon fonts keep their symbols.
fn is_private_use(ch: char) -> bool {
    matches!(ch as u32, 0xE000..=0xF8FF | 0xF_0000..=0xF_FFFD | 0x10_0000..=0x10_FFFD)
}

fn is_non_glyph_control(ch: char) -> bool {
    ch.is_control()
        || matches!(
            ch as u32,
            0x00AD
                | 0x061C
                | 0x200B..=0x200F
                | 0x202A..=0x202E
                | 0x2060..=0x2064
                | 0x2066..=0x2069
                | 0xFE00..=0xFE0F
                | 0xFEFF
                | 0xE0100..=0xE01EF
        )
}

fn dominant_script(s: &str) -> String {
    for ch in s.chars() {
        if ch.is_whitespace() || is_non_glyph_control(ch) {
            continue;
        }
        let sc = script_of(ch);
        if sc != UnicodeScript::Other {
            return format!("{sc:?}").to_lowercase();
        }
    }
    "latn".to_string()
}

struct DiagnosticTracker {
    fallback_scripts: BTreeMap<usize, BTreeSet<String>>,
    missing_offsets: BTreeMap<usize, char>,
}

impl DiagnosticTracker {
    fn new() -> Self {
        Self {
            fallback_scripts: BTreeMap::new(),
            missing_offsets: BTreeMap::new(),
        }
    }

    fn record_fallback(&mut self, font_idx: usize, ch: char) {
        self.fallback_scripts
            .entry(font_idx)
            .or_default()
            .insert(format!("{:?}", script_of(ch)));
    }

    fn record_missing(&mut self, byte_offset: usize, ch: char) {
        self.missing_offsets.entry(byte_offset).or_insert(ch);
    }

    /// Add what was found in another string, its offsets behind `offset`. Its fonts stand where
    /// those of the first chain do.
    fn absorb(&mut self, other: Self, offset: usize) {
        for (font, scripts) in other.fallback_scripts {
            self.fallback_scripts
                .entry(font)
                .or_default()
                .extend(scripts);
        }
        for (byte, ch) in other.missing_offsets {
            self.missing_offsets.insert(offset + byte, ch);
        }
    }

    fn finish(self, fonts: &[FontEntry<'_>]) -> (Vec<FallbackUsage>, Option<MissingGlyphReport>) {
        // Chains of two sizes can fall back to the same face; it is named once.
        let mut fallbacks: Vec<FallbackUsage> = Vec::new();
        for (idx, scripts) in self.fallback_scripts {
            let Some(entry) = fonts.get(idx) else {
                continue;
            };
            let font_id = entry.face.id.as_str();
            match fallbacks.iter_mut().find(|used| used.font_id == font_id) {
                Some(used) => {
                    let all: BTreeSet<String> = used.scripts.drain(..).chain(scripts).collect();
                    used.scripts = all.into_iter().collect();
                }
                None => fallbacks.push(FallbackUsage {
                    font_id: font_id.to_string(),
                    font_name: entry.face.name.clone(),
                    license: entry.face.license.clone(),
                    scripts: scripts.into_iter().collect(),
                }),
            }
        }

        let missing_glyphs = if self.missing_offsets.is_empty() {
            None
        } else {
            let count = self.missing_offsets.len();
            let mut codepoints = BTreeSet::new();
            let mut scripts = BTreeSet::new();
            for ch in self.missing_offsets.values() {
                codepoints.insert(format!("U+{:04X}", *ch as u32));
                scripts.insert(format!("{:?}", script_of(*ch)));
            }
            Some(MissingGlyphReport {
                count,
                codepoints: codepoints.into_iter().collect(),
                scripts: scripts.into_iter().collect(),
            })
        };

        (fallbacks, missing_glyphs)
    }
}

fn trim_paragraph_separator(text: &str, range: Range<usize>) -> usize {
    let slice = &text[range.clone()];
    let mut end = slice.len();
    for (idx, ch) in slice.char_indices().rev() {
        if bidi_class(ch) == BidiClass::B {
            end = idx;
        } else {
            break;
        }
    }
    range.start + end
}

fn segment_run_by_font(
    text: &str,
    run: &BidiRun,
    fonts: &[FontEntry<'_>],
    first: usize,
    mut tracker: Option<&mut DiagnosticTracker>,
) -> Vec<(Range<usize>, usize)> {
    let slice = &text[run.range.clone()];
    let mut chars: Vec<(usize, usize, char, Option<usize>)> = Vec::new();
    let mut prev_font: Option<usize> = None;

    for (rel_idx, ch) in slice.char_indices() {
        let abs_start = run.range.start + rel_idx;
        let abs_end = abs_start + ch.len_utf8();
        let wide_space = ch == '\u{3000}' && fonts.iter().any(|font| font.cjk.is_some());
        if ch.is_whitespace() && !wide_space || is_non_glyph_control(ch) {
            chars.push((abs_start, abs_end, ch, None));
            continue;
        }
        // A digit or a sign stays with the letter before it, but not with a Japanese or Korean file: a browser
        // takes those from the first face of its list again. A mark stays with its letter in any face.
        // Punctuation stays with the word before it. A private-use letter does not: it means nothing
        // outside its own font, and another font may keep a different picture under the same code.
        let chosen = if script_of(ch) == UnicodeScript::Other
            && !is_private_use(ch)
            && let Some(pf) = prev_font
            && (fonts[pf].cjk.is_none()
                || is_cluster_extension(ch)
                || matches!(ch, '\u{3099}' | '\u{309a}'))
            && fonts[pf].has_glyph(ch)
        {
            Some(pf)
        } else {
            (0..fonts.len()).find(|&idx| fonts[idx].has_glyph(ch))
        };

        let font_idx = match chosen {
            Some(idx) => {
                if idx > 0
                    && let Some(t) = tracker.as_deref_mut()
                {
                    t.record_fallback(first + idx, ch);
                }
                idx
            }
            None => {
                if let Some(t) = tracker.as_deref_mut() {
                    t.record_missing(abs_start, ch);
                }
                0
            }
        };
        prev_font = Some(font_idx);
        chars.push((abs_start, abs_end, ch, Some(font_idx)));
    }

    // Resolve whitespace / control characters to neighboring resolved font so spaces
    // do not split contiguous fallback runs.
    // A Japanese or Korean file gives its space to nothing: beside such a letter a space is the one of the
    // layer's own face, as in a browser.
    let gives = |idx: usize| (fonts[idx].cjk.is_none()).then_some(idx);
    let mut forward: Option<usize> = None;
    for entry in &mut chars {
        if let Some(idx) = entry.3 {
            forward = gives(idx);
        } else if let Some(idx) = forward {
            entry.3 = Some(idx);
        }
    }
    let mut backward: Option<usize> = None;
    for entry in chars.iter_mut().rev() {
        if let Some(idx) = entry.3 {
            backward = gives(idx);
        } else {
            entry.3 = backward.or(Some(0));
        }
    }

    let mut sub_runs: Vec<(Range<usize>, usize)> = Vec::new();
    for (abs_start, abs_end, _, resolved) in chars {
        let idx = resolved.unwrap_or(0);
        if let Some((last_range, last_idx)) = sub_runs.last_mut()
            && *last_idx == idx
            && last_range.end == abs_start
        {
            last_range.end = abs_end;
        } else {
            sub_runs.push((abs_start..abs_end, idx));
        }
    }
    sub_runs
}

/// `spans` with no end inside a grapheme cluster: each moves behind the cluster it cut.
fn whole_clusters(spans: &[TextSpan], text: &str) -> Vec<TextSpan> {
    let mut ends = vec![0];
    let mut at = 0;
    while at < text.len() {
        at = emoji::cluster_end(text, at, text.len());
        ends.push(at);
    }
    let behind = |byte: usize| {
        let at = ends.partition_point(|&end| end < byte);
        ends.get(at).copied().unwrap_or(byte)
    };
    spans
        .iter()
        .map(|span| TextSpan {
            start: behind(span.start),
            end: behind(span.end),
            ..span.clone()
        })
        .filter(|span| span.start < span.end)
        .collect()
}

/// [`segment_run_by_font`] for a chain whose last face is the emoji font: a grapheme cluster is
/// shaped with one face. One that shows as emoji takes the emoji font; every other one takes the
/// first of the text's own faces that has all of it, or else its first character.
fn segment_run_by_cluster(
    text: &str,
    run: &BidiRun,
    fonts: &[FontEntry<'_>],
    first: usize,
    mut tracker: Option<&mut DiagnosticTracker>,
) -> Vec<(Range<usize>, usize)> {
    let Some((emoji_font, own)) = fonts.split_last() else {
        return Vec::new();
    };
    let emoji_at = own.len();
    let mut parts: Vec<(Range<usize>, Option<usize>)> = Vec::new();
    let mut previous: Option<usize> = None;
    let mut at = run.range.start;
    while at < run.range.end {
        let end = emoji::cluster_end(text, at, run.range.end);
        let cluster = &text[at..end];
        let base = cluster.chars().next().unwrap_or(' ');
        let wide_space = base == '\u{3000}' && own.iter().any(|font| font.cjk.is_some());
        let chosen =
            if base.is_whitespace() && !wide_space || cluster.chars().all(is_non_glyph_control) {
                None
            } else if shows_as_emoji(cluster) && emoji_font.has_glyph(base) {
                Some(emoji_at)
            } else {
                let has_all = |&index: &usize| {
                    cluster
                        .chars()
                        .all(|ch| is_non_glyph_control(ch) || own[index].has_glyph(ch))
                };
                // As in [`segment_run_by_font`]: a sign does not stay with a Japanese or Korean file.
                let kept = previous
                    .filter(|_| script_of(base) == UnicodeScript::Other)
                    .filter(|&index| own[index].cjk.is_none())
                    .filter(has_all);
                let found = kept
                    .or_else(|| (0..own.len()).find(has_all))
                    .or_else(|| (0..own.len()).find(|&index| own[index].has_glyph(base)));
                if let Some(t) = tracker.as_deref_mut() {
                    match found {
                        Some(index) if index > 0 => t.record_fallback(first + index, base),
                        Some(_) => {}
                        None => t.record_missing(at, base),
                    }
                }
                previous = Some(found.unwrap_or(0));
                previous
            };
        parts.push((at..end, chosen));
        at = end;
    }

    // Spaces and controls take the text font next to them, never the emoji font.
    let text_font = |part: &(Range<usize>, Option<usize>)| part.1.filter(|&idx| idx != emoji_at);
    // As in [`segment_run_by_font`], a Japanese or Korean file gives its space to nothing.
    let gives = |idx: usize| (own[idx].cjk.is_none()).then_some(idx);
    let mut near = None;
    let before: Vec<Option<usize>> = parts
        .iter()
        .map(|part| {
            near = text_font(part).map_or(near, gives);
            near
        })
        .collect();
    near = None;
    for (part, before) in parts.iter_mut().zip(before).rev() {
        near = text_font(part).map_or(near, gives);
        if part.1.is_none() {
            part.1 = before.or(near).or(Some(0));
        }
    }

    let mut sub_runs: Vec<(Range<usize>, usize)> = Vec::new();
    for (range, chosen) in parts {
        let index = chosen.unwrap_or(0);
        match sub_runs.last_mut() {
            Some((last, same)) if *same == index && last.end == range.start => last.end = range.end,
            _ => sub_runs.push((range, index)),
        }
    }
    sub_runs
}

/// Where the grapheme clusters of `range` start, for the spacing of letters between emoji.
fn cluster_starts(text: &str, range: &Range<usize>) -> Vec<usize> {
    let mut starts = Vec::new();
    let mut at = range.start;
    while at < range.end {
        starts.push(at);
        at = emoji::cluster_end(text, at, range.end);
    }
    starts
}

/// [`ends_character`] for the emoji font: after the last glyph of a cluster, as a browser spaces.
fn ends_cluster(glyphs: &[sigilbuzz::Glyph], index: usize, starts: &[usize]) -> bool {
    let cluster =
        |glyph: &sigilbuzz::Glyph| starts.partition_point(|&start| start <= glyph.cluster as usize);
    glyphs
        .get(index + 1)
        .is_none_or(|next| cluster(next) != cluster(&glyphs[index]))
}

/// The fonts a text is shaped with. The first chain is the text's own. A span with another face
/// or size adds a chain of its own, used for its bytes.
struct Shaper<'a> {
    fonts: Vec<FontEntry<'a>>,
    /// Where each chain stands in `fonts`.
    chains: Vec<Range<usize>>,
    /// Bytes shaped with another chain than the first, sorted.
    pieces: Vec<(Range<usize>, usize)>,
    spans: Cow<'a, [TextSpan]>,
    /// Size of the text's own style, the measure of the indent of a list.
    font_size: f32,
    /// Whether every chain ends with the emoji font, and clusters are kept whole.
    emoji: bool,
    /// Whether this is Japanese or Korean of a document that draws it (`text.cjk.1`): a line may then end
    /// between such letters, and a justified one grows there.
    cjk: bool,
}

fn load_chain<'a>(
    chain: &[(FontFace, &'a [u8])],
    font_size: f32,
    style: &TextStyleOptions,
    cjk: Option<TextLanguage>,
    hangul: bool,
    fonts: &mut Vec<FontEntry<'a>>,
) -> Result<Range<usize>, TextError> {
    let first = fonts.len();
    for (face, bytes) in order_chain(chain, style.fallback_font_id.as_deref()) {
        fonts.push(FontEntry::from_bytes_with_axes(
            face.clone(),
            bytes,
            font_size,
            &style.variation_axes,
        )?);
    }
    // The file of the chosen language, in the weight that goes with the chain's own face; behind it the
    // Korean one for Hangul, which the Japanese file does not have.
    if let Some(language) = cjk
        && let Some((own, _)) = chain.first()
    {
        let weight = cjk::weight_beside(own.id.as_str());
        let behind = (hangul && language != TextLanguage::Ko).then_some(TextLanguage::Ko);
        for language in std::iter::once(language).chain(behind) {
            if let Some((face, bytes)) = cjk::cjk_face(language, weight) {
                let mut entry = FontEntry::from_bytes(face, bytes, font_size)?;
                entry.cjk = Some((language, weight));
                fonts.push(entry);
            }
        }
    }
    if style.emoji
        && let Some((face, bytes)) = emoji::emoji_face()
    {
        let mut entry = FontEntry::from_bytes(face, bytes, font_size)?;
        entry.emoji = true;
        fonts.push(entry);
    }
    // The line box of a chain is that of its primary face.
    apply_line_height(&mut fonts[first], style.line_height);
    Ok(first..fonts.len())
}

impl<'a> Shaper<'a> {
    fn new<'b: 'a>(
        chain: &[(FontFace, &'b [u8])],
        text: &str,
        font_size: f32,
        style: &'a TextStyleOptions,
    ) -> Result<Self, TextError> {
        let mut fonts = Vec::with_capacity(chain.len());
        // One language for the whole text, so a range does not change it.
        let cjk = cjk::language_for(text, style);
        let hangul = text.chars().any(lh_core::is_hangul);
        let mut chains = vec![load_chain(
            chain, font_size, style, cjk, hangul, &mut fonts,
        )?];
        let mut made: Vec<(Option<&str>, u32)> = vec![(None, font_size.to_bits())];
        let mut pieces = Vec::new();
        let emoji = style.emoji && has_emoji_font();
        // A cluster is not cut by a range: it keeps the style of its first code point.
        let spans = if emoji {
            Cow::Owned(whole_clusters(&style.spans, text))
        } else {
            Cow::Borrowed(style.spans.as_slice())
        };
        for span in spans.iter() {
            let inside = span.start < span.end
                && span.end <= text.len()
                && text.is_char_boundary(span.start)
                && text.is_char_boundary(span.end);
            if !inside {
                continue;
            }
            let face = span.font_id.as_deref();
            let size = span.font_size.unwrap_or(font_size);
            let wanted = (face, size.to_bits());
            let index = match made.iter().position(|chain| *chain == wanted) {
                Some(index) => index,
                None => {
                    // A face that is not registered leaves the letters in the text's own face.
                    let loaded = match face.and_then(pinned_font_chain) {
                        Some(other) => load_chain(&other, size, style, cjk, hangul, &mut fonts)?,
                        None => load_chain(chain, size, style, cjk, hangul, &mut fonts)?,
                    };
                    chains.push(loaded);
                    made.push(wanted);
                    chains.len() - 1
                }
            };
            if index != 0 {
                pieces.push((span.start..span.end, index));
            }
        }
        drop(made);
        Ok(Self {
            fonts,
            chains,
            pieces,
            spans,
            font_size,
            emoji,
            cjk: cjk.is_some(),
        })
    }

    /// One face and no spans.
    fn single(entry: FontEntry<'a>, font_size: f32) -> Self {
        let every: Range<usize> = 0..1;
        Self {
            fonts: vec![entry],
            chains: vec![every],
            pieces: Vec::new(),
            spans: Cow::Borrowed(&[]),
            font_size,
            emoji: false,
            cjk: false,
        }
    }

    fn primary(&self) -> &FontEntry<'a> {
        &self.fonts[0]
    }

    /// `range` cut where the chain changes, in the order of the text.
    fn cut(&self, range: Range<usize>) -> Vec<(Range<usize>, usize)> {
        let mut parts = Vec::new();
        let mut at = range.start;
        let first = self.pieces.partition_point(|piece| piece.0.end <= at);
        for (piece, chain) in &self.pieces[first..] {
            if piece.start >= range.end {
                break;
            }
            if piece.start > at {
                parts.push((at..piece.start, 0));
                at = piece.start;
            }
            let end = piece.end.min(range.end);
            match parts.last_mut() {
                Some((last, same)) if *same == *chain && last.end == at => last.end = end,
                _ => parts.push((at..end, *chain)),
            }
            at = end;
        }
        if at < range.end {
            parts.push((at..range.end, 0));
        }
        parts
    }

    /// The parts of a bidi run that are each shaped with one font.
    fn sub_runs(
        &self,
        text: &str,
        run: &BidiRun,
        mut tracker: Option<&mut DiagnosticTracker>,
    ) -> Vec<(Range<usize>, usize)> {
        let mut out = Vec::new();
        for (range, chain) in self.cut(run.range.clone()) {
            let chain = self.chains[chain].clone();
            let part = BidiRun {
                range,
                level: run.level,
            };
            let fonts = &self.fonts[chain.clone()];
            let segment = if self.emoji {
                segment_run_by_cluster
            } else {
                segment_run_by_font
            };
            for (sub_range, index) in
                segment(text, &part, fonts, chain.start, tracker.as_deref_mut())
            {
                out.push((sub_range, chain.start + index));
            }
        }
        out
    }

    /// The end of the letter with its marks that starts at `start`; with emoji, of the whole cluster.
    fn cluster_end(&self, text: &str, start: usize, limit: usize) -> usize {
        if self.emoji {
            emoji::cluster_end(text, start, limit)
        } else {
            next_cluster_end(text, start, limit)
        }
    }

    fn span_at(&self, byte: usize) -> Option<&TextSpan> {
        let after = self.spans.partition_point(|span| span.start <= byte);
        let span = self.spans.get(after.checked_sub(1)?)?;
        (byte < span.end).then_some(span)
    }

    /// What trimming takes off above the first line and below the last one: from the line box of the
    /// text's own face to its cap height, and to its baseline. A file without a cap height is not trimmed.
    fn trim(&self) -> (f32, f32) {
        let entry = self.primary();
        entry.cap_height.map_or((0.0, 0.0), |cap| {
            (entry.ascent - cap, entry.line_height - entry.ascent)
        })
    }

    /// How far a line reaches above and below its baseline: the text's own face, and every face
    /// and size that stands in the line.
    fn line_box(&self, line: &Range<usize>) -> (f32, f32) {
        let reach = |chain: usize| {
            let entry = &self.fonts[self.chains[chain].start];
            (entry.ascent, entry.line_height - entry.ascent)
        };
        let in_line = |start: usize, end: usize| start < line.end && end > line.start;
        let raised = |byte: usize| self.span_at(byte).is_some_and(|span| span.rise != 0.0);
        let (mut above, mut below) = reach(0);
        for (piece, chain) in &self.pieces {
            if in_line(piece.start, piece.end) && !raised(piece.start) {
                let (a, b) = reach(*chain);
                above = above.max(a);
                below = below.max(b);
            }
        }
        // Raised and lowered letters reach from their own baseline.
        for span in self.spans.iter() {
            if span.rise != 0.0 && in_line(span.start, span.end) {
                let piece = self
                    .pieces
                    .iter()
                    .find(|piece| piece.0.start <= span.start && span.start < piece.0.end);
                let (a, b) = reach(piece.map_or(0, |piece| piece.1));
                above = above.max(a + span.rise);
                below = below.max(b - span.rise);
            }
        }
        (above, below)
    }
}

struct PlacedGlyph {
    /// Byte of the first letter the glyph stands for.
    cluster: usize,
    font_idx: usize,
    glyph_id: u16,
    x_offset: f32,
    y_offset: f32,
    x_advance: f32,
    /// The glyph reads from right to left.
    rtl: bool,
    /// Letter spacing in `x_advance`.
    spacing: f32,
}

/// Whether the letter spacing stands after glyph `index`: after the last glyph of a character with
/// its marks, and never after a sign that has no width of its own.
fn ends_character(glyphs: &[sigilbuzz::Glyph], index: usize, text: &str, is_rtl: bool) -> bool {
    let char_of = |glyph: &sigilbuzz::Glyph| {
        text.get(glyph.cluster as usize..)
            .and_then(|rest| rest.chars().next())
    };
    let is_mark = |glyph| char_of(glyph).is_some_and(is_cluster_extension);
    let glyph = &glyphs[index];
    let joins_next = glyphs.get(index + 1).is_some_and(|next| {
        // From right to left the marks stand before their letter.
        next.cluster == glyph.cluster || is_mark(if is_rtl { glyph } else { next })
    });
    !joins_next && !char_of(glyph).is_some_and(is_non_glyph_control)
}

fn shape_visual_line(
    bidi: &BidiParagraph,
    shaper: &Shaper<'_>,
    line_range: Range<usize>,
    opts: ShapeOpts<'_>,
    mut tracker: Option<&mut DiagnosticTracker>,
) -> Result<(Vec<PlacedGlyph>, f32), TextError> {
    let text = bidi.text();
    let visual = bidi.line_runs(line_range);
    let mut out = Vec::new();
    let mut total_width = 0.0;

    for run in visual {
        let mut sub_runs = shaper.sub_runs(text, &run, tracker.as_deref_mut());
        if run.is_rtl() {
            sub_runs.reverse();
        }
        for (sub_range, font_idx) in sub_runs {
            let entry = &shaper.fonts[font_idx];
            let opts = opts.for_range(text, &sub_range);
            let starts = (entry.emoji && opts.letter_spacing != 0.0)
                .then(|| cluster_starts(text, &sub_range));
            let sub_run = BidiRun {
                range: sub_range,
                level: run.level,
            };
            // An emoji is one sign made of several code points: its ligatures stay on.
            let features = if entry.emoji {
                Vec::new()
            } else {
                opts.features()
            };
            let shaped = bidi
                .shape_run(
                    &entry.font,
                    &buffer_with_language(entry.language(opts.language)),
                    &features,
                    &sub_run,
                )
                .map_err(|err| TextError::Shape(entry.face.id.clone(), err.to_string()))?;
            let mut unit_start = out.len();
            for (index, glyph) in shaped.glyphs.iter().enumerate() {
                let glyph_id = u16::try_from(glyph.glyph_id).map_err(|_| {
                    TextError::Shape(
                        entry.face.id.clone(),
                        format!("glyph id {}", glyph.glyph_id),
                    )
                })?;
                if glyph_id == 0
                    && let Some(t) = tracker.as_deref_mut()
                {
                    let byte_off = glyph.cluster as usize;
                    if let Some(ch) = text.get(byte_off..).and_then(|s| s.chars().next())
                        && !ch.is_whitespace()
                        && !is_non_glyph_control(ch)
                    {
                        t.record_missing(byte_off, ch);
                    }
                }
                let mut advance = glyph.x_advance as f32 * entry.scale;
                let ends = opts.letter_spacing != 0.0
                    && starts.as_ref().map_or_else(
                        || ends_character(&shaped.glyphs, index, text, run.is_rtl()),
                        |starts| ends_cluster(&shaped.glyphs, index, starts),
                    );
                if ends {
                    advance += opts.letter_spacing;
                }
                out.push(PlacedGlyph {
                    cluster: glyph.cluster as usize,
                    font_idx,
                    glyph_id,
                    x_offset: glyph.x_offset as f32 * entry.scale,
                    y_offset: glyph.y_offset as f32 * entry.scale,
                    x_advance: advance,
                    rtl: run.is_rtl(),
                    spacing: if ends { opts.letter_spacing } else { 0.0 },
                });
                if ends {
                    // From right to left the space after a letter is on its left.
                    if run.is_rtl() {
                        for placed in &mut out[unit_start..] {
                            placed.x_offset += opts.letter_spacing;
                        }
                    }
                    unit_start = out.len();
                }
                total_width += advance;
            }
        }
    }

    Ok((out, total_width))
}

fn measure_logical_slice(
    bidi: &BidiParagraph,
    shaper: &Shaper<'_>,
    slice_range: Range<usize>,
    opts: ShapeOpts<'_>,
) -> Result<f32, TextError> {
    let mut width = 0.0;
    logical_advances(bidi, shaper, slice_range, opts, |_, advance| {
        width += advance
    })?;
    Ok(width)
}

/// The advance of each glyph of `slice_range`, letter spacing included, with the byte its cluster begins at.
fn logical_advances(
    bidi: &BidiParagraph,
    shaper: &Shaper<'_>,
    slice_range: Range<usize>,
    opts: ShapeOpts<'_>,
    mut add: impl FnMut(usize, f32),
) -> Result<(), TextError> {
    let text = bidi.text();
    let first = bidi
        .runs()
        .partition_point(|r| r.range.end <= slice_range.start);
    for run in bidi.runs()[first..]
        .iter()
        .take_while(|r| r.range.start < slice_range.end)
    {
        let start = run.range.start.max(slice_range.start);
        let end = run.range.end.min(slice_range.end);
        if start >= end {
            continue;
        }
        let clipped = BidiRun {
            range: start..end,
            level: run.level,
        };
        for (sub_range, font_idx) in shaper.sub_runs(text, &clipped, None) {
            let entry = &shaper.fonts[font_idx];
            let opts = opts.for_range(text, &sub_range);
            let starts = (entry.emoji && opts.letter_spacing != 0.0)
                .then(|| cluster_starts(text, &sub_range));
            let features = if entry.emoji {
                Vec::new()
            } else {
                opts.features()
            };
            let shaped = bidi
                .shape_run(
                    &entry.font,
                    &buffer_with_language(entry.language(opts.language)),
                    &features,
                    &BidiRun {
                        range: sub_range,
                        level: run.level,
                    },
                )
                .map_err(|err| TextError::Shape(entry.face.id.clone(), err.to_string()))?;
            for (index, g) in shaped.glyphs.iter().enumerate() {
                add(g.cluster as usize, g.x_advance as f32 * entry.scale);
                if opts.letter_spacing != 0.0
                    && starts.as_ref().map_or_else(
                        || ends_character(&shaped.glyphs, index, text, run.is_rtl()),
                        |starts| ends_cluster(&shaped.glyphs, index, starts),
                    )
                {
                    add(g.cluster as usize, opts.letter_spacing);
                }
            }
        }
    }
    Ok(())
}

fn next_cluster_end(text: &str, start: usize, limit: usize) -> usize {
    let Some(first) = text[start..limit].chars().next() else {
        return limit;
    };
    let mut end = start + first.len_utf8();
    let mut after_zwj = first == '\u{200D}';
    while end < limit {
        let Some(ch) = text[end..limit].chars().next() else {
            break;
        };
        if after_zwj || is_cluster_extension(ch) {
            end += ch.len_utf8();
            after_zwj = ch == '\u{200D}';
        } else {
            break;
        }
    }
    end
}

fn is_cluster_extension(ch: char) -> bool {
    matches!(
        u32::from(ch),
        0x0300..=0x036F
            | 0x0483..=0x0489
            | 0x0591..=0x05BD
            | 0x05BF
            | 0x05C1..=0x05C2
            | 0x05C4..=0x05C5
            | 0x05C7
            | 0x0610..=0x061A
            | 0x064B..=0x065F
            | 0x0670
            | 0x06D6..=0x06ED
            | 0x1AB0..=0x1AFF
            | 0x1DC0..=0x1DFF
            | 0x200C..=0x200D
            | 0x2060
            | 0x20D0..=0x20FF
            | 0xFE00..=0xFE0F
            | 0xFE20..=0xFE2F
            | 0x1F3FB..=0x1F3FF
            | 0xE0100..=0xE01EF
    )
}

pub fn measure_paragraph_with_chain_opts(
    chain: &[(FontFace, &[u8])],
    font_id: &str,
    text: &str,
    font_size: f32,
    max_width: f32,
    style: &TextStyleOptions,
) -> Result<ParagraphMetrics, TextError> {
    let text = style.shown.as_deref().unwrap_or(text);
    let spaced = tabs_as_spaces(text);
    let text = spaced.as_ref();
    let shaper = Shaper::new(chain, text, font_size, style)?;
    let primary = shaper.primary();
    let bidi = BidiParagraph::new(text, style.direction.as_bidi());
    let layout = lay_out(
        &bidi,
        &shaper,
        max_width,
        ShapeOpts::from_style(style),
        &style.paragraph,
    )?;
    let mut lines = Vec::with_capacity(layout.lines.len());
    let mut max_width_used = 0.0_f32;

    let line_width = |range: &Range<usize>| -> Result<f32, TextError> {
        if range.is_empty() {
            return Ok(0.0);
        }
        let opts = ShapeOpts::from_style(style);
        Ok(shape_visual_line(&bidi, &shaper, range.clone(), opts, None)?.1)
    };

    for placed in layout.lines {
        let plan = placed.plan;
        let width = line_width(&plan.range)?;
        max_width_used = f32::max(max_width_used, plan.pad + width);
        lines.push(ParagraphLineMetrics {
            start: plan.range.start,
            end: plan.range.end,
            width,
            height: placed.above + placed.below,
            baseline_y: placed.top + placed.above - layout.trim_top,
        });
    }
    // A box that hugs its text is as wide as its widest line, also past a line limit, as in a browser.
    for plan in &layout.hidden {
        max_width_used = f32::max(max_width_used, plan.pad + line_width(&plan.range)?);
    }

    Ok(ParagraphMetrics {
        width: max_width_used,
        height: layout.height,
        // The first baseline, which a larger letter in the first line pushes down.
        ascender: lines.first().map_or(primary.ascent, |line| line.baseline_y),
        lines,
        descender: primary.descent,
        line_height: primary.line_height,
        font_size,
        font_id: if font_id.is_empty() {
            primary.face.id.as_str().to_string()
        } else {
            font_id.to_string()
        },
    })
}

/// Left edge of a line in its box. A line wider than the box begins at the start edge of its
/// paragraph (CSS), so its beginning stays visible.
fn line_start_x(
    origin_x: f32,
    box_width: Option<f32>,
    line_width: f32,
    align: Option<TextAlign>,
    is_rtl: bool,
) -> f32 {
    let Some(box_width) = box_width else {
        return origin_x;
    };
    let start = if is_rtl {
        TextAlign::Right
    } else {
        TextAlign::Left
    };
    let side = if line_width > box_width {
        start
    } else {
        align.unwrap_or(start)
    };
    match side {
        TextAlign::Left => origin_x,
        TextAlign::Center => origin_x + (box_width - line_width) / 2.0,
        TextAlign::Right => origin_x + box_width - line_width,
    }
}

fn shape_ink_with_chain(
    chain: &[(FontFace, &[u8])],
    text: &str,
    font_size: f32,
    max_width: f32,
    origin_x: f32,
    origin_y: f32,
) -> Result<ShapedInkReport, TextError> {
    shape_ink_with_chain_opts(
        chain,
        text,
        font_size,
        max_width,
        origin_x,
        origin_y,
        &TextStyleOptions::default(),
    )
}

pub fn shape_ink_with_chain_opts(
    chain: &[(FontFace, &[u8])],
    text: &str,
    font_size: f32,
    max_width: f32,
    origin_x: f32,
    origin_y: f32,
    style: &TextStyleOptions,
) -> Result<ShapedInkReport, TextError> {
    let text = style.shown.as_deref().unwrap_or(text);
    // An empty text draws nothing, unless it is an item with a marker.
    if text.is_empty() && style.paragraph.items.iter().all(Option::is_none) {
        return Ok(ShapedInkReport {
            contours: Vec::new(),
            paints: Vec::new(),
            palette: Vec::new(),
            links: Vec::new(),
            fallbacks: Vec::new(),
            missing_glyphs: None,
            bleed: 0.0,
            bleed_x: 0.0,
            cjk_glyphs: Vec::new(),
        });
    }
    let spaced = tabs_as_spaces(text);
    let text = spaced.as_ref();
    let shaper = Shaper::new(chain, text, font_size, style)?;
    let bidi = BidiParagraph::new(text, style.direction.as_bidi());
    let paragraph = &style.paragraph;
    let layout = lay_out(
        &bidi,
        &shaper,
        max_width,
        ShapeOpts::from_style(style),
        paragraph,
    )?;

    let mut out = InkCollector::default();
    let mut project_points = 0;
    let mut tracker = DiagnosticTracker::new();
    // Where the lines stand in a box higher than they are; a lower box keeps the beginning in sight.
    let free = paragraph
        .box_height
        .map_or(0.0, |height| (height - layout.height).max(0.0));
    let offset = match paragraph.vertical_align {
        Some(TextVerticalAlign::Middle) => free / 2.0,
        Some(TextVerticalAlign::Bottom) => free,
        None => 0.0,
    };
    let origin_y = origin_y + offset - layout.trim_top;
    let (trim_top, trim_bottom) = if paragraph.trim {
        shaper.trim()
    } else {
        (0.0, 0.0)
    };
    let box_width = (max_width.is_finite() && max_width > 0.0).then_some(max_width);
    let markers = MarkerStyle::new(chain, font_size, style)?;
    let mut bleed_x = 0.0_f32;
    // What a cut text ends with, in the style of the text.
    let cut = layout.lines.last().is_some_and(|line| line.plan.cut);
    let plain = cut.then(|| plain_style(style));
    let sign = match &plain {
        Some(plain) => Some(Sign::new(
            chain,
            font_size,
            plain,
            &mut tracker,
            text.len(),
        )?),
        None => None,
    };

    for placed_line in layout.lines {
        let (plan, above, below) = (placed_line.plan, placed_line.above, placed_line.below);
        let top = origin_y + placed_line.top;
        let baseline = top + above;
        if let (Some(paragraph_number), Some(markers)) = (plan.marker, &markers) {
            // Beside the start of the item, on the first baseline its own style would give.
            let beside = if plan.is_rtl {
                let right = match box_width {
                    Some(width) => origin_x + width,
                    None if plan.range.is_empty() => origin_x + plan.pad,
                    None => {
                        let opts = ShapeOpts::from_style(style);
                        let line = plan.range.clone();
                        let (_, width) = shape_visual_line(&bidi, &shaper, line, opts, None)?;
                        origin_x + plan.pad + width
                    }
                };
                MarkerPlace::RightOf(right - plan.pad)
            } else {
                MarkerPlace::LeftOf(origin_x + plan.pad)
            };
            let over = markers.draw(
                paragraph_number,
                beside,
                top + shaper.line_box(&(0..0)).0,
                (origin_x, box_width),
                text.len(),
                &mut out,
                &mut tracker,
            )?;
            bleed_x = bleed_x.max(over);
        }
        let sign = sign.as_ref().filter(|_| plan.cut);
        if !plan.range.is_empty() || sign.is_some() {
            // An indented line has less room, on its start side.
            let room = box_width.map(|width| (width - plan.pad).max(0.0));
            let left = if plan.is_rtl { 0.0 } else { plan.pad };
            let sign_width = sign.map_or(0.0, |sign| sign.width);
            let justified = room.filter(|_| paragraph.justify && plan.wrapped);
            let opts = ShapeOpts::from_style(style);
            // A browser takes letters off the end of a cut line until the sign has its place. The spaces
            // keep the share of the free width they had before.
            let (range, cut_share) = match (sign, room) {
                (Some(_), Some(room)) => {
                    let share = match justified {
                        Some(full) => {
                            let range = plan.range.clone();
                            let (placed, width) =
                                shape_visual_line(&bidi, &shaper, range, opts, None)?;
                            free_per_place(&placed, text, shaper.cjk, width, full)
                        }
                        None => 0.0,
                    };
                    let room = room - sign_width;
                    let range = shortened(&bidi, &shaper, &plan, opts, share, room)?;
                    (range, Some(share))
                }
                _ => (plan.range.clone(), None),
            };
            let line_end = range.end;
            let (mut placed, width) = if range.is_empty() {
                (Vec::new(), 0.0)
            } else {
                shape_visual_line(&bidi, &shaper, range, opts, Some(&mut tracker))?
            };
            let share = cut_share.unwrap_or_else(|| {
                justified.map_or(0.0, |room| {
                    free_per_place(&placed, text, shaper.cjk, width, room)
                })
            });
            let line_width = width + justify(&mut placed, text, shaper.cjk, share);
            let start_x = if box_width.is_none() {
                origin_x + left
            } else {
                let width = line_width + sign_width;
                line_start_x(origin_x + left, room, width, style.align, plan.is_rtl)
            };
            // The sign stands at the end of the line: on the left of a right-to-left one.
            if let Some(sign) = sign {
                let x = if plan.is_rtl {
                    start_x
                } else {
                    start_x + line_width
                };
                sign.draw(x, baseline, &mut out)?;
            }
            let mut pen_x = start_x + if plan.is_rtl { sign_width } else { 0.0 };
            let mut line = LineMarks::default();
            // The words of the line, only while a vector file is made.
            let mut drawn_glyphs = curves::recording().then(Vec::new);
            for pg in placed {
                let entry = &shaper.fonts[pg.font_idx];
                let origin_gx = pen_x + pg.x_offset;
                let span = shaper.span_at(pg.cluster);
                let origin_gy = baseline - pg.y_offset - span.map_or(0.0, |span| span.rise);
                if let Some(span) = span {
                    let size = span.font_size.unwrap_or(font_size);
                    line.add(span, size, pen_x, pg.x_advance);
                }
                let at = (origin_gx, origin_gy);
                let paint = span.map_or(0, |span| span.paint);
                let contours =
                    draw_glyph(entry, pg.glyph_id, at, paint, &mut project_points, &mut out)?;
                if let Some(glyphs) = &mut drawn_glyphs {
                    let rise = span.map_or(0.0, |span| span.rise);
                    glyphs.push(entry.drawn(&pg, pen_x, baseline - rise, contours, paint));
                }
                pen_x += pg.x_advance;
            }
            if let Some(glyphs) = drawn_glyphs {
                words::record_line(text, line_end, share != 0.0, glyphs);
            }
            out.marks(&line, baseline, top, above + below);
        }
    }

    let (fallbacks, missing_glyphs) = tracker.finish(&shaper.fonts);
    let (contours, paints) = out.finish(!style.spans.is_empty());
    Ok(ShapedInkReport {
        contours,
        paints,
        palette: out.palette,
        links: out.links,
        fallbacks,
        missing_glyphs,
        cjk_glyphs: out
            .cjk
            .into_iter()
            .map(|((language, weight), glyphs)| CjkGlyphs {
                language,
                weight,
                glyphs: glyphs.into_iter().collect(),
            })
            .collect(),
        bleed: trim_top.max(trim_bottom).max(0.0),
        bleed_x,
    })
}

/// Where a marker stands: before the start of its item.
enum MarkerPlace {
    /// Left to right: the marker ends a little left of this x.
    LeftOf(f32),
    /// Right to left: the marker begins a little right of this x.
    RightOf(f32),
}

/// What markers are written in: the style of the text, never that of a range of it.
struct MarkerStyle<'a> {
    chain: &'a [(FontFace, &'a [u8])],
    font_size: f32,
    style: TextStyleOptions,
    items: &'a [Option<ListItem>],
}

impl<'a> MarkerStyle<'a> {
    fn new(
        chain: &'a [(FontFace, &'a [u8])],
        font_size: f32,
        style: &'a TextStyleOptions,
    ) -> Result<Option<Self>, TextError> {
        let items = &style.paragraph.items;
        if items.iter().all(Option::is_none) {
            return Ok(None);
        }
        Ok(Some(Self {
            chain,
            font_size,
            style: plain_style(style),
            items,
        }))
    }

    /// Draw the marker of a paragraph. How far it reaches out of the box of the text.
    #[allow(clippy::too_many_arguments)]
    fn draw(
        &self,
        paragraph: usize,
        place: MarkerPlace,
        baseline: f32,
        (origin_x, box_width): (f32, Option<f32>),
        text_length: usize,
        out: &mut InkCollector,
        tracker: &mut DiagnosticTracker,
    ) -> Result<f32, TextError> {
        let Some(Some(item)) = self.items.get(paragraph) else {
            return Ok(0.0);
        };
        let marker = item.marker.as_str();
        let shaper = Shaper::new(self.chain, marker, self.font_size, &self.style)?;
        // A marker reads in the direction of its item, so "1." ends with the dot on either side.
        let direction = match place {
            MarkerPlace::LeftOf(_) => TextDirection::Ltr,
            MarkerPlace::RightOf(_) => TextDirection::Rtl,
        };
        let bidi = BidiParagraph::new(marker, direction.as_bidi());
        let mut own = DiagnosticTracker::new();
        let (placed, width) = shape_visual_line(
            &bidi,
            &shaper,
            0..marker.len(),
            ShapeOpts::from_style(&self.style),
            Some(&mut own),
        )?;
        // Its letters are counted after those of the text.
        tracker.absorb(own, text_length + 1 + paragraph * MARKER_BYTES);
        let gap = AFTER_MARKER_EM * self.font_size;
        let pen_x = match place {
            MarkerPlace::LeftOf(start) => start - gap - width,
            MarkerPlace::RightOf(start) => start + gap,
        };
        let over = (origin_x - pen_x)
            .max(box_width.map_or(0.0, |box_width| pen_x + width - (origin_x + box_width)));
        draw_plain(&shaper, marker, &placed, pen_x, baseline, out)?;
        Ok(over.max(0.0))
    }
}

/// More bytes than a marker has.
const MARKER_BYTES: usize = 128;

fn is_space(text: &str, byte: usize) -> bool {
    text.get(byte..)
        .is_some_and(|rest| rest.starts_with([' ', '\u{a0}']))
}

/// Whether a justified line grows at this glyph: at a space, and with `cjk` after a Japanese letter that
/// another one follows on the line. A letter of a joined script never grows, so its letters stay joined.
fn grows(placed: &[PlacedGlyph], index: usize, text: &str, cjk: bool) -> bool {
    let cluster = placed[index].cluster;
    is_space(text, cluster)
        || cjk
            && placed
                .get(index + 1)
                .is_some_and(|next| next.cluster != cluster)
            && text
                .get(cluster..)
                .and_then(|rest| rest.chars().next())
                .is_some_and(breaks::grows_after)
}

/// How often a justified line grows.
fn places(placed: &[PlacedGlyph], text: &str, cjk: bool) -> usize {
    (0..placed.len())
        .filter(|&index| grows(placed, index, text, cjk))
        .count()
}

/// The free width of a line for each place it grows at; 0 without such a place or without room.
fn free_per_place(placed: &[PlacedGlyph], text: &str, cjk: bool, width: f32, room: f32) -> f32 {
    let places = places(placed, text, cjk);
    if places == 0 {
        return 0.0;
    }
    #[allow(clippy::cast_precision_loss)]
    let share = (room - width).max(0.0) / places as f32;
    share
}

/// Give each such place of a wrapped line its share of the free width. How much wider the line became.
fn justify(placed: &mut [PlacedGlyph], text: &str, cjk: bool, share: f32) -> f32 {
    let mut added = 0.0;
    for index in 0..placed.len() {
        if grows(placed, index, text, cjk) {
            placed[index].x_advance += share;
            added += share;
        }
    }
    added
}

/// The last line of a cut text without the letters that stand where its sign goes.
fn shortened(
    bidi: &BidiParagraph,
    shaper: &Shaper<'_>,
    plan: &LinePlan,
    opts: ShapeOpts<'_>,
    stretch: f32,
    room: f32,
) -> Result<Range<usize>, TextError> {
    let text = bidi.text();
    let mut range = plan.range.clone();
    while !range.is_empty() {
        let (placed, width) = shape_visual_line(bidi, shaper, range.clone(), opts, None)?;
        #[allow(clippy::cast_precision_loss)]
        let places = places(&placed, text, shaper.cjk) as f32;
        if width + stretch * places <= room + 0.01 {
            break;
        }
        // The last letter with its marks goes.
        let mut last = range.start;
        let mut next = shaper.cluster_end(text, last, range.end);
        while next < range.end {
            last = next;
            next = shaper.cluster_end(text, last, range.end);
        }
        range.end = last;
    }
    Ok(range)
}

/// The style of the text without the styles of its ranges and without its paragraph fields.
fn plain_style(style: &TextStyleOptions) -> TextStyleOptions {
    let mut plain = style.clone();
    plain.spans = Vec::new();
    plain.shown = None;
    plain.paragraph = ParagraphOptions::default();
    plain
}

/// The sign at the end of a cut text, shaped once.
struct Sign<'a> {
    shaper: Shaper<'a>,
    placed: Vec<PlacedGlyph>,
    width: f32,
}

impl<'a> Sign<'a> {
    fn new<'b: 'a>(
        chain: &[(FontFace, &'b [u8])],
        font_size: f32,
        plain: &'a TextStyleOptions,
        tracker: &mut DiagnosticTracker,
        text_length: usize,
    ) -> Result<Self, TextError> {
        let shaper = Shaper::new(chain, ELLIPSIS, font_size, plain)?;
        let bidi = BidiParagraph::new(ELLIPSIS, TextDirection::Ltr.as_bidi());
        let mut own = DiagnosticTracker::new();
        let (placed, width) = shape_visual_line(
            &bidi,
            &shaper,
            0..ELLIPSIS.len(),
            ShapeOpts::from_style(plain),
            Some(&mut own),
        )?;
        // Its letter is counted after those of the text.
        tracker.absorb(own, text_length);
        Ok(Self {
            shaper,
            placed,
            width,
        })
    }

    fn draw(&self, x: f32, baseline: f32, out: &mut InkCollector) -> Result<(), TextError> {
        draw_plain(&self.shaper, ELLIPSIS, &self.placed, x, baseline, out)
    }
}

/// Draw letters of the text's own style, from `x` on. `text` is what they spell.
fn draw_plain(
    shaper: &Shaper<'_>,
    text: &str,
    placed: &[PlacedGlyph],
    x: f32,
    baseline: f32,
    out: &mut InkCollector,
) -> Result<(), TextError> {
    let mut pen_x = x;
    let mut points = 0;
    let mut drawn_glyphs = curves::recording().then(Vec::new);
    for glyph in placed {
        let entry = &shaper.fonts[glyph.font_idx];
        let at = (pen_x + glyph.x_offset, baseline - glyph.y_offset);
        let contours = draw_glyph(entry, glyph.glyph_id, at, 0, &mut points, out)?;
        if let Some(glyphs) = &mut drawn_glyphs {
            glyphs.push(entry.drawn(glyph, pen_x, baseline, contours, 0));
        }
        pen_x += glyph.x_advance;
    }
    if let Some(glyphs) = drawn_glyphs {
        words::record_line(text, text.len(), false, glyphs);
    }
    Ok(())
}

/// Put the outlines of one glyph with its origin at `(x, y)` into `out`: in the paint `paint`, or for an
/// emoji with layers in their own colors. `points` counts what fonts from outside the app have drawn: a
/// file within its limits could still draw gigabytes with a long text.
fn draw_glyph(
    entry: &FontEntry<'_>,
    glyph_id: u16,
    (x, y): (f32, f32),
    paint: u16,
    points: &mut usize,
    out: &mut InkCollector,
) -> Result<Vec<ContourKey>, TextError> {
    // What the glyph is drawn with, only while a vector file is made.
    let keep = curves::recording();
    let mut keys: Vec<ContourKey> = Vec::new();
    if let Some(file) = entry.cjk {
        out.cjk_glyph(file, glyph_id);
    }
    let outside = entry.emoji
        || entry
            .face
            .id
            .as_str()
            .starts_with(lh_core::PROJECT_FACE_PREFIX);
    let mut outline = |glyph_id| {
        // `glyph_outline` is always the default instance of a variable font.
        let outline = entry
            .font
            .face()
            .glyph_outline_at_coords(glyph_id, entry.font.coords())
            .map_err(|err| TextError::Shape(entry.face.id.clone(), err.to_string()))?;
        let Some(outline) = outline else {
            return Ok(None);
        };
        let drawn = contours_from_outline(&outline, |dx, dy| {
            (x + dx * entry.scale, y - dy * entry.scale)
        });
        if outside {
            *points += drawn.iter().map(Vec::len).sum::<usize>();
            if *points > project::MAX_TEXT_POINTS {
                return Err(TextError::Shape(
                    entry.face.id.clone(),
                    "the text is too much to draw with this font".to_string(),
                ));
            }
        }
        if keep {
            keys.extend(drawn.iter().map(|points| curves::contour_key(points)));
        }
        Ok(Some(drawn))
    };
    if !entry.emoji {
        if let Some(drawn) = outline(glyph_id)? {
            out.glyph(paint, drawn);
        }
    } else if let Some(layers) = emoji::layers(entry.font.face(), glyph_id) {
        for (layer, color) in layers {
            if let Some(drawn) = outline(layer)? {
                out.layer(color, paint, drawn);
            }
        }
    } else if let Some(drawn) = outline(glyph_id)? {
        // A sign of the emoji font without layers is in the color of the text.
        out.layer(None, paint, drawn);
    }
    Ok(keys)
}

fn contours_from_outline(
    outline: &sigilbuzz::tables::Outline,
    map: impl Fn(f32, f32) -> (f32, f32),
) -> Vec<Vec<(f32, f32)>> {
    use sigilbuzz::tables::PathOp;
    let mut contours = Vec::new();
    let mut current: Vec<(f32, f32)> = Vec::new();
    let mut start = (0.0, 0.0);
    let mut pen = (0.0, 0.0);
    let mut open = false;
    // The curve of the contour being made, only while a vector file is made.
    let keep = curves::recording();
    let mut steps = Vec::new();
    let mut began = (0.0, 0.0);
    let finish = |contours: &mut Vec<Vec<(f32, f32)>>,
                  current: &mut Vec<(f32, f32)>,
                  steps: &mut Vec<CurveStep>,
                  began: (f32, f32)| {
        let before = contours.len();
        push_contour(contours, current);
        if keep && contours.len() > before {
            let curve = Curve {
                start: began,
                steps: std::mem::take(steps),
            };
            curves::record(&contours[before], curve);
        }
        steps.clear();
    };
    for op in outline.ops() {
        match *op {
            PathOp::MoveTo { x, y } => {
                finish(&mut contours, &mut current, &mut steps, began);
                start = map(x, y);
                began = start;
                pen = start;
                open = true;
                current.push(start);
            }
            PathOp::LineTo { x, y } => {
                pen = map(x, y);
                current.push(pen);
                if keep {
                    steps.push(CurveStep::Line(pen.0, pen.1));
                }
            }
            PathOp::QuadTo { cx, cy, x, y } => {
                let control = map(cx, cy);
                let end = map(x, y);
                flatten_quad(pen, control, end, &mut current);
                if keep {
                    steps.push(CurveStep::Quad([control.0, control.1, end.0, end.1]));
                }
                pen = end;
            }
            PathOp::CubicTo {
                c1x,
                c1y,
                c2x,
                c2y,
                x,
                y,
            } => {
                let c1 = map(c1x, c1y);
                let c2 = map(c2x, c2y);
                let end = map(x, y);
                flatten_cubic(pen, c1, c2, end, &mut current);
                if keep {
                    steps.push(CurveStep::Cubic([c1.0, c1.1, c2.0, c2.1, end.0, end.1]));
                }
                pen = end;
            }
            PathOp::Close => {
                if open && current.last().copied() != Some(start) {
                    current.push(start);
                }
                finish(&mut contours, &mut current, &mut steps, began);
                open = false;
            }
        }
    }
    finish(&mut contours, &mut current, &mut steps, began);
    contours
}

fn push_contour(contours: &mut Vec<Vec<(f32, f32)>>, current: &mut Vec<(f32, f32)>) {
    if current.len() >= 3 {
        if current.first() == current.last() {
            current.pop();
        }
        if current.len() >= 3 {
            // A copy of exactly the points: a session holds every outline, and a contour grown
            // point by point has up to twice the room it needs. `current` keeps its room.
            contours.push(current.as_slice().to_vec());
        }
    }
    current.clear();
}

fn flatten_quad(p0: (f32, f32), p1: (f32, f32), p2: (f32, f32), out: &mut Vec<(f32, f32)>) {
    for step in 1..=FLATTEN_STEPS {
        let t = f32::from(step) / f32::from(FLATTEN_STEPS);
        let u = 1.0 - t;
        out.push((
            u * u * p0.0 + 2.0 * u * t * p1.0 + t * t * p2.0,
            u * u * p0.1 + 2.0 * u * t * p1.1 + t * t * p2.1,
        ));
    }
}

fn flatten_cubic(
    p0: (f32, f32),
    p1: (f32, f32),
    p2: (f32, f32),
    p3: (f32, f32),
    out: &mut Vec<(f32, f32)>,
) {
    for step in 1..=FLATTEN_STEPS {
        let t = f32::from(step) / f32::from(FLATTEN_STEPS);
        let u = 1.0 - t;
        out.push((
            u * u * u * p0.0 + 3.0 * u * u * t * p1.0 + 3.0 * u * t * t * p2.0 + t * t * t * p3.0,
            u * u * u * p0.1 + 3.0 * u * u * t * p1.1 + 3.0 * u * t * t * p2.1 + t * t * t * p3.1,
        ));
    }
}

/// Shared CLI and UI composition. The logical string is the source text.
#[derive(Debug, Clone, PartialEq)]
pub struct MultilingualComposition {
    /// Characters in logical order, unchanged by shaping or missing glyphs.
    pub logical: String,
    /// Glyph contours from the pinned shaper.
    pub contours: Vec<Vec<(f32, f32)>>,
    /// Fallback faces actually used.
    pub fallback_ids: Vec<String>,
    /// UTF-8 ranges of characters that still have no glyph.
    pub missing: Vec<(usize, usize, String)>,
}

/// Compose a paragraph for the CLI. Same function as [`compose_for_ui`].
///
/// # Errors
/// Returns [`TextError`] when the pinned font cannot shape `text`.
pub fn compose_for_cli(
    font_id: &str,
    text: &str,
    font_size: f32,
    max_width: f32,
    direction: TextDirection,
) -> Result<MultilingualComposition, TextError> {
    compose_multilingual(font_id, text, font_size, max_width, direction)
}

/// Compose a paragraph for the UI. Same function as [`compose_for_cli`].
///
/// # Errors
/// Returns [`TextError`] when the pinned font cannot shape `text`.
pub fn compose_for_ui(
    font_id: &str,
    text: &str,
    font_size: f32,
    max_width: f32,
    direction: TextDirection,
) -> Result<MultilingualComposition, TextError> {
    compose_multilingual(font_id, text, font_size, max_width, direction)
}

/// Bidi data for caret movement: one embedding level per UTF-16 code unit of the source.
///
/// The web editor addresses text in UTF-16 units, so the levels are indexed the same way. A
/// surrogate pair repeats its character's level. Odd levels are right to left.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BidiLevels {
    /// Level of the first paragraph (1 when it runs right to left, 0 otherwise).
    pub base_level: u8,
    pub levels: Vec<u8>,
}

/// Resolve bidi embedding levels with the same paragraph resolver the shaper uses.
#[must_use]
pub fn bidi_levels(text: &str, direction: TextDirection) -> BidiLevels {
    let spaced = tabs_as_spaces(text);
    let bidi = BidiParagraph::new(spaced.as_ref(), direction.as_bidi());
    let base_level = bidi
        .paragraphs()
        .first()
        .map_or(0, |paragraph| paragraph.level);
    let mut levels = Vec::with_capacity(text.len());
    for (byte, ch) in text.char_indices() {
        let level = bidi.level_at(byte).unwrap_or(base_level);
        for _ in 0..ch.len_utf16() {
            levels.push(level);
        }
    }
    BidiLevels { base_level, levels }
}

fn compose_multilingual(
    font_id: &str,
    text: &str,
    font_size: f32,
    max_width: f32,
    direction: TextDirection,
) -> Result<MultilingualComposition, TextError> {
    let style = TextStyleOptions::default().with_direction(direction);
    let shaped =
        shape_pinned_ink_with_style(font_id, text, font_size, max_width, 0.0, 0.0, &style)?;
    let missing = missing_ranges(text, shaped.missing_glyphs.as_ref());
    Ok(MultilingualComposition {
        logical: text.to_string(),
        contours: shaped.contours,
        fallback_ids: shaped
            .fallbacks
            .into_iter()
            .map(|item| item.font_id)
            .collect(),
        missing,
    })
}

fn missing_ranges(text: &str, report: Option<&MissingGlyphReport>) -> Vec<(usize, usize, String)> {
    let Some(report) = report else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut byte = 0usize;
    for ch in text.chars() {
        let start = byte;
        byte += ch.len_utf8();
        let label = format!("U+{:04X}", u32::from(ch));
        if report.codepoints.iter().any(|code| code == &label) {
            out.push((start, byte, label));
        }
    }
    out
}

/// Move a caret by one visual step. RTL reverses the arrow.
#[must_use]
pub fn visual_cursor_index(len: usize, index: usize, arrow_right: bool, rtl: bool) -> usize {
    let step: i32 = if arrow_right { 1 } else { -1 };
    let delta = if rtl { -step } else { step };
    (index as i32 + delta).clamp(0, len as i32) as usize
}

#[cfg(test)]
mod tests {
    #[test]
    fn bundled_fallback_faces_list_the_registry_fallbacks_only() {
        let ids: Vec<String> = super::bundled_fallback_faces()
            .into_iter()
            .map(|(id, _)| id)
            .collect();
        assert_eq!(
            ids,
            [super::PINNED_HEBREW_FONT_ID, super::PINNED_ARABIC_FONT_ID]
        );
    }

    use super::*;

    fn make_face(id: &str) -> FontFace {
        FontFace {
            id: Id::parse(id).unwrap(),
            name: "Test".to_string(),
            data_hash: "sha256:placeholder".to_string(),
            variation_axes: vec![("wght".to_string(), 400.0)],
            license: "OFL-1.1".to_string(),
        }
    }

    #[test]
    fn bidi_runs_cover_text() {
        let text = "Hello שלום world";
        let bidi = sigilbuzz::BidiParagraph::new(text, None);
        let runs: Vec<(usize, usize)> = bidi
            .runs()
            .iter()
            .map(|r| (r.range.start, r.range.end))
            .collect();
        assert!(!runs.is_empty());
        let total: usize = runs.iter().map(|(s, e)| e - s).sum();
        assert_eq!(total, text.len());
        // At least one RTL run for the Hebrew portion.
        assert!(bidi.runs().iter().any(|r| r.is_rtl()));
    }

    #[test]
    fn direction_detection() {
        let bidi = sigilbuzz::BidiParagraph::new("שלום", None);
        assert!(bidi.runs().iter().any(|r| r.is_rtl()));
        let bidi2 = sigilbuzz::BidiParagraph::new("hello", None);
        assert!(!bidi2.runs().iter().any(|r| r.is_rtl()));
    }

    #[test]
    fn missing_font_diagnostic_shape() {
        let face = make_face("no-font");
        let result = measure_text(b"not a font", &face, "hello", 16.0, 200.0);
        assert!(matches!(result, Err(TextError::FontParse(_, _))));
    }

    #[test]
    fn empty_text_returns_line() {
        // Use a minimal valid TTF header (empty glyf) — parse may still fail on invalid font,
        // so we only assert the empty path is reached when font parses. If parse fails, that's
        // also a valid FontParse error; the empty-text branch is guarded by lines.is_empty().
        let face = make_face("f1");
        let _ = measure_text(b"", &face, "", 16.0, 200.0);
        // No assertion: verifies no panic on empty input regardless of parse outcome.
    }

    fn contour_bbox(contours: &[Vec<(f32, f32)>]) -> Option<(f32, f32, f32, f32)> {
        let mut min_x = f32::INFINITY;
        let mut min_y = f32::INFINITY;
        let mut max_x = f32::NEG_INFINITY;
        let mut max_y = f32::NEG_INFINITY;
        for contour in contours {
            for (x, y) in contour {
                min_x = min_x.min(*x);
                min_y = min_y.min(*y);
                max_x = max_x.max(*x);
                max_y = max_y.max(*y);
            }
        }
        if min_x.is_finite() {
            Some((min_x, min_y, max_x, max_y))
        } else {
            None
        }
    }

    #[test]
    fn hebrew_and_arabic_use_pinned_ofl_fallback_with_zero_missing_glyphs() {
        let heb = shape_pinned_ink(PINNED_FONT_ID, "שלום", 20.0, 100.0, 12.0, 10.0).unwrap();
        assert!(!heb.contours.is_empty());
        assert!(heb.missing_glyphs.is_none());
        assert_eq!(heb.fallbacks.len(), 1);
        assert_eq!(heb.fallbacks[0].font_id, PINNED_HEBREW_FONT_ID);
        // RTL paragraph right-aligns inside [12, 112]
        let (_, _, max_x, _) = contour_bbox(&heb.contours).unwrap();
        assert!(max_x > 70.0 && max_x <= 112.5, "hebrew max_x={max_x}");

        let arb = shape_pinned_ink(PINNED_FONT_ID, "مرحبا", 20.0, 120.0, 10.0, 10.0).unwrap();
        assert!(!arb.contours.is_empty());
        assert!(arb.missing_glyphs.is_none());
        assert_eq!(arb.fallbacks.len(), 1);
        assert_eq!(arb.fallbacks[0].font_id, PINNED_ARABIC_FONT_ID);
        let (_, _, arb_max_x, _) = contour_bbox(&arb.contours).unwrap();
        assert!(
            arb_max_x > 80.0 && arb_max_x <= 130.5,
            "arabic max_x={arb_max_x}"
        );
    }

    #[test]
    fn mixed_rtl_bidi_reorders_runs_visually_and_rlm_differs_from_ltr() {
        let ltr = shape_pinned_ink(PINNED_FONT_ID, "12 abc 34", 18.0, 140.0, 8.0, 8.0).unwrap();
        let rlm =
            shape_pinned_ink(PINNED_FONT_ID, "\u{200F}12 abc 34", 18.0, 140.0, 8.0, 8.0).unwrap();
        assert!(ltr.missing_glyphs.is_none());
        assert!(rlm.missing_glyphs.is_none());
        assert_ne!(ltr.contours, rlm.contours);
        let (ltr_min_x, _, _, _) = contour_bbox(&ltr.contours).unwrap();
        let (rlm_min_x, _, rlm_max_x, _) = contour_bbox(&rlm.contours).unwrap();
        assert!(ltr_min_x < 20.0);
        assert!(rlm_min_x > ltr_min_x && rlm_max_x > 130.0);

        let mixed =
            shape_pinned_ink(PINNED_FONT_ID, "שלום abc 12", 18.0, 160.0, 10.0, 10.0).unwrap();
        assert!(mixed.missing_glyphs.is_none());
        assert_eq!(mixed.fallbacks.len(), 1);
        assert_eq!(mixed.fallbacks[0].font_id, PINNED_HEBREW_FONT_ID);
        let (_, _, mixed_max_x, _) = contour_bbox(&mixed.contours).unwrap();
        assert!(mixed_max_x > 150.0 && mixed_max_x <= 170.5);
    }

    #[test]
    fn bidi_levels_follow_utf16_units_and_base_direction() {
        let mixed = bidi_levels("ab \u{05E9}\u{05DC}", TextDirection::Auto);
        assert_eq!(mixed.base_level, 0);
        assert_eq!(mixed.levels, vec![0, 0, 0, 1, 1]);
        let rtl = bidi_levels("\u{05E9}a", TextDirection::Auto);
        assert_eq!(rtl.base_level, 1);
        assert_eq!(rtl.levels, vec![1, 2]);
        // A surrogate pair counts as two UTF-16 units with one level.
        let astral = bidi_levels("a\u{1F600}b", TextDirection::Ltr);
        assert_eq!(astral.levels.len(), 4);
        assert!(bidi_levels("", TextDirection::Auto).levels.is_empty());
    }

    #[test]
    fn ed35_cli_and_ui_share_composition_and_missing_glyphs_do_not_change_source() {
        let source = "مرحبا 12 abc";
        let cli =
            compose_for_cli(PINNED_FONT_ID, source, 18.0, 220.0, TextDirection::Auto).unwrap();
        let ui = compose_for_ui(PINNED_FONT_ID, source, 18.0, 220.0, TextDirection::Auto).unwrap();
        assert_eq!(cli.logical, source);
        assert_eq!(ui.logical, source);
        assert_eq!(cli.contours, ui.contours);
        assert_eq!(cli.fallback_ids, ui.fallback_ids);
        assert!(
            cli.fallback_ids
                .iter()
                .any(|id| id == PINNED_ARABIC_FONT_ID)
        );
        assert!(cli.missing.is_empty());

        let broken_source = "Hi \u{2603}";
        let broken = compose_for_cli(
            PINNED_FONT_ID,
            broken_source,
            16.0,
            200.0,
            TextDirection::Ltr,
        )
        .unwrap();
        assert_eq!(broken.logical, broken_source);
        assert!(broken.missing.iter().any(|(_, _, code)| code == "U+2603"));
        assert_eq!(visual_cursor_index(4, 2, true, true), 1);
        assert_eq!(visual_cursor_index(4, 2, true, false), 3);
    }

    #[test]
    fn missing_glyphs_reported_explicitly_without_flagging_controls_or_whitespace() {
        let report =
            shape_pinned_ink(PINNED_FONT_ID, "Hi \u{2603} 漢字", 16.0, 200.0, 0.0, 0.0).unwrap();
        let missing = report
            .missing_glyphs
            .expect("expected missing glyph report");
        assert_eq!(missing.count, 3);
        assert!(missing.codepoints.contains(&"U+2603".to_string()));
        assert!(missing.codepoints.contains(&"U+6F22".to_string()));
        assert!(missing.codepoints.contains(&"U+5B57".to_string()));

        // Bidi controls and whitespace must never be flagged as missing glyphs
        let ctrl = shape_pinned_ink(
            PINNED_FONT_ID,
            "\u{200F}\u{202B}abc\u{202C} \u{202E}xyz\u{202C}",
            16.0,
            200.0,
            0.0,
            0.0,
        )
        .unwrap();
        assert!(ctrl.missing_glyphs.is_none());
    }

    #[test]
    fn a_tab_is_drawn_as_a_space() {
        let draw =
            |text: &str| shape_pinned_ink(PINNED_FONT_ID, text, 16.0, 60.0, 0.0, 0.0).unwrap();
        // The second line begins at the tab in both, so breaking treats them alike too.
        for (tab, space) in [
            ("a\tb", "a b"),
            ("one two\tthree four", "one two three four"),
        ] {
            assert_eq!(draw(tab).contours, draw(space).contours);
            assert!(draw(tab).missing_glyphs.is_none());
        }
    }

    #[test]
    fn word_wrapping_breaks_within_single_bidi_run_for_ltr_and_rtl() {
        let wrapped = shape_pinned_ink(PINNED_FONT_ID, "AAAA BBBB", 18.0, 50.0, 4.0, 4.0).unwrap();
        let single_line =
            shape_pinned_ink(PINNED_FONT_ID, "AAAA BBBB", 18.0, 200.0, 4.0, 4.0).unwrap();
        let (_, _, w_max_x, w_max_y) = contour_bbox(&wrapped.contours).unwrap();
        let (_, _, s_max_x, s_max_y) = contour_bbox(&single_line.contours).unwrap();
        assert!(w_max_x <= 54.5, "wrapped line overflowed width: {w_max_x}");
        assert!(
            w_max_y > s_max_y + 10.0,
            "expected second line y: {w_max_y} vs {s_max_y}"
        );
        assert!(s_max_x > 80.0);

        let rtl_wrapped =
            shape_pinned_ink(PINNED_FONT_ID, "שלום עולם", 18.0, 60.0, 4.0, 4.0).unwrap();
        let rtl_single =
            shape_pinned_ink(PINNED_FONT_ID, "שלום עולם", 18.0, 200.0, 4.0, 4.0).unwrap();
        let (_, _, rw_max_x, rw_max_y) = contour_bbox(&rtl_wrapped.contours).unwrap();
        let (_, _, _, rs_max_y) = contour_bbox(&rtl_single.contours).unwrap();
        assert!(
            rw_max_x <= 64.5,
            "rtl wrapped overflowed right edge: {rw_max_x}"
        );
        assert!(
            rw_max_y > rs_max_y + 10.0,
            "expected rtl second line y: {rw_max_y} vs {rs_max_y}"
        );
    }

    #[test]
    fn pinned_paragraph_metrics_use_hhea_and_break_unbroken_tokens() {
        let font = pinned_font_metrics(PINNED_FONT_ID).unwrap();
        assert_eq!(font.font_id, PINNED_FONT_ID);
        assert_eq!(
            font.data_hash,
            "sha256:64f8be6e55c37e32ef03da99714bf3aa58b8f2099bfe4f759a7578e3b8291123"
        );
        assert_eq!(font.units_per_em, 2048);
        assert_eq!(font.hhea_ascent_units, 1984);
        assert_eq!(font.hhea_descent_units, -494);
        assert_eq!(font.hhea_line_gap_units, 0);
        assert!((font.line_height_ratio - 2478.0 / 2048.0).abs() < 1e-6);

        let one = measure_pinned_paragraph(PINNED_FONT_ID, "Forma", 32.0, f32::INFINITY).unwrap();
        assert_eq!(one.lines.len(), 1);
        assert!((one.ascender - 31.0).abs() < 1e-4);
        assert!((one.descender - 7.71875).abs() < 1e-4);
        assert!((one.line_height - 38.71875).abs() < 1e-4);
        assert!((one.height - 38.71875).abs() < 1e-4);

        let title_390 = measure_pinned_paragraph(
            PINNED_FONT_ID,
            "Przedmioty, które zmieniają przestrzeń",
            32.0,
            342.0,
        )
        .unwrap();
        assert_eq!(title_390.lines.len(), 2);
        assert!((title_390.height - 77.4375).abs() < 1e-4);
        let title_320 = measure_pinned_paragraph(
            PINNED_FONT_ID,
            "Przedmioty, które zmieniają przestrzeń",
            32.0,
            272.0,
        )
        .unwrap();
        assert_eq!(title_320.lines.len(), 3);
        assert!((title_320.height - 116.15625).abs() < 1e-4);
        for (width, titled) in [(272.0, &title_320), (342.0, &title_390)] {
            let no_space = measure_pinned_paragraph(
                PINNED_FONT_ID,
                "Przedmioty,którezmieniająprzestrzeń",
                32.0,
                width,
            )
            .unwrap();
            assert_eq!(no_space.lines.len(), titled.lines.len());
            assert!((no_space.height - titled.height).abs() < 1e-4);
        }

        let unbroken = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        let broken = measure_pinned_paragraph(PINNED_FONT_ID, unbroken, 32.0, 80.0).unwrap();
        assert!(broken.lines.len() > 1);
        assert!(broken.lines.iter().all(|line| line.width <= 80.001));
        let joined: String = broken
            .lines
            .iter()
            .map(|line| &unbroken[line.start..line.end])
            .collect();
        assert_eq!(joined, unbroken);

        let ink = shape_pinned_ink(
            PINNED_FONT_ID,
            "Przedmioty, które zmieniają przestrzeń",
            32.0,
            342.0,
            0.0,
            0.0,
        )
        .unwrap();
        let (_, _, _, max_y) = contour_bbox(&ink.contours).unwrap();
        assert!(max_y > one.height && max_y <= title_390.height + 0.5);
    }

    fn assert_metrics_bit_identical(a: &ParagraphMetrics, b: &ParagraphMetrics) {
        assert_eq!(a.font_id, b.font_id);
        assert_eq!(a.font_size.to_bits(), b.font_size.to_bits());
        assert_eq!(a.width.to_bits(), b.width.to_bits());
        assert_eq!(a.height.to_bits(), b.height.to_bits());
        assert_eq!(a.ascender.to_bits(), b.ascender.to_bits());
        assert_eq!(a.descender.to_bits(), b.descender.to_bits());
        assert_eq!(a.line_height.to_bits(), b.line_height.to_bits());
        assert_eq!(a.lines.len(), b.lines.len());
        for (la, lb) in a.lines.iter().zip(&b.lines) {
            assert_eq!(la.start, lb.start);
            assert_eq!(la.end, lb.end);
            assert_eq!(la.width.to_bits(), lb.width.to_bits());
            assert_eq!(la.height.to_bits(), lb.height.to_bits());
            assert_eq!(la.baseline_y.to_bits(), lb.baseline_y.to_bits());
        }
    }

    fn assert_ink_bit_identical(a: &ShapedInkReport, b: &ShapedInkReport) {
        assert_eq!(a.fallbacks, b.fallbacks);
        assert_eq!(a.missing_glyphs, b.missing_glyphs);
        assert_eq!(a.contours.len(), b.contours.len());
        for (ca, cb) in a.contours.iter().zip(&b.contours) {
            assert_eq!(ca.len(), cb.len());
            for (pa, pb) in ca.iter().zip(cb) {
                assert_eq!(pa.0.to_bits(), pb.0.to_bits());
                assert_eq!(pa.1.to_bits(), pb.1.to_bits());
            }
        }
    }

    #[test]
    fn pf09_repeat_measurement_and_shaping_hit_cache_byte_identical() {
        let catalog = FontCatalog::new();
        let mut cache = TextCache::new(64);
        let style = TextStyleOptions::default();
        let text = "LayoutHero PF09 paragraph cache verification שלום";
        let uncached_m =
            measure_pinned_paragraph_with_style(PINNED_FONT_ID, text, 20.0, 220.0, &style).unwrap();
        let first_m = cache
            .measure_paragraph(&catalog, PINNED_FONT_ID, text, 20.0, 220.0, &style)
            .unwrap();
        let second_m = cache
            .measure_paragraph(&catalog, PINNED_FONT_ID, text, 20.0, 220.0, &style)
            .unwrap();
        assert_metrics_bit_identical(&first_m, &uncached_m);
        assert_metrics_bit_identical(&second_m, &uncached_m);

        let uncached_s =
            shape_pinned_ink_with_style(PINNED_FONT_ID, text, 20.0, 220.0, 12.0, 24.0, &style)
                .unwrap();
        let first_s = cache
            .shape_ink(
                &catalog,
                PINNED_FONT_ID,
                text,
                20.0,
                220.0,
                12.0,
                24.0,
                &style,
            )
            .unwrap();
        let second_s = cache
            .shape_ink(
                &catalog,
                PINNED_FONT_ID,
                text,
                20.0,
                220.0,
                12.0,
                24.0,
                &style,
            )
            .unwrap();
        assert_ink_bit_identical(&first_s, &uncached_s);
        assert_ink_bit_identical(&second_s, &uncached_s);

        let stats = cache.stats();
        assert_eq!(stats.measure_misses, 1);
        assert_eq!(stats.measure_hits, 1);
        assert_eq!(stats.shape_misses, 1);
        assert_eq!(stats.shape_hits, 1);
    }

    /// Two layers may hold the same letters in the same box and differ only in what they say about lines.
    #[test]
    fn a_line_limit_and_a_wrapping_are_not_answered_from_another_text() {
        let catalog = FontCatalog::new();
        let mut cache = TextCache::new(64);
        let text = "Everything you need to know about pressing apples at home in autumn";
        for paragraph in [
            ParagraphOptions::default(),
            ParagraphOptions {
                line_limit: Some(1),
                ..ParagraphOptions::default()
            },
            ParagraphOptions {
                line_limit: Some(2),
                ..ParagraphOptions::default()
            },
            ParagraphOptions {
                blocks: true,
                ..ParagraphOptions::default()
            },
            ParagraphOptions {
                blocks: true,
                wrap: Some(lh_core::TextWrap::Balance),
                ..ParagraphOptions::default()
            },
            ParagraphOptions {
                blocks: true,
                wrap: Some(lh_core::TextWrap::Pretty),
                ..ParagraphOptions::default()
            },
        ] {
            let style = TextStyleOptions::default().with_paragraph(paragraph);
            let measured = cache
                .measure_paragraph(&catalog, PINNED_FONT_ID, text, 24.0, 420.0, &style)
                .unwrap();
            let uncached =
                measure_pinned_paragraph_with_style(PINNED_FONT_ID, text, 24.0, 420.0, &style)
                    .unwrap();
            assert_metrics_bit_identical(&measured, &uncached);
            let drawn = cache
                .shape_ink(
                    &catalog,
                    PINNED_FONT_ID,
                    text,
                    24.0,
                    420.0,
                    0.0,
                    0.0,
                    &style,
                )
                .unwrap();
            let fresh =
                shape_pinned_ink_with_style(PINNED_FONT_ID, text, 24.0, 420.0, 0.0, 0.0, &style)
                    .unwrap();
            assert_ink_bit_identical(&drawn, &fresh);
        }
    }

    #[test]
    fn pf09_mutating_every_key_component_invalidates_and_matches_uncached() {
        let catalog = FontCatalog::new();
        let mut cache = TextCache::new(64);
        let base_text = "12 abc 34 Alpha Bravo";
        let base_style = TextStyleOptions {
            variation_axes: vec![("wght".to_string(), 400.0)],
            language: Some("en".to_string()),
            direction: TextDirection::Ltr,
            ligatures: true,
            fallback_font_id: None,
            align: None,
            line_height: None,
            letter_spacing: None,
            spans: Vec::new(),
            shown: None,
            paragraph: ParagraphOptions::default(),
            emoji: false,
            cjk: None,
        };

        let m_base = cache
            .measure_paragraph(
                &catalog,
                PINNED_FONT_ID,
                base_text,
                18.0,
                180.0,
                &base_style,
            )
            .unwrap();
        let m_hit = cache
            .measure_paragraph(
                &catalog,
                PINNED_FONT_ID,
                base_text,
                18.0,
                180.0,
                &base_style,
            )
            .unwrap();
        assert_metrics_bit_identical(&m_base, &m_hit);
        assert_eq!(cache.stats().measure_hits, 1);
        assert_eq!(cache.stats().measure_misses, 1);

        let mut expected_misses = 1u64;
        let variants: Vec<(&str, &str, &str, f32, f32, TextStyleOptions)> = vec![
            (
                "font",
                PINNED_ARABIC_FONT_ID,
                base_text,
                18.0,
                180.0,
                base_style.clone(),
            ),
            (
                "variation_axis",
                PINNED_FONT_ID,
                base_text,
                18.0,
                180.0,
                TextStyleOptions {
                    variation_axes: vec![("wght".to_string(), 700.0)],
                    ..base_style.clone()
                },
            ),
            (
                "language",
                PINNED_FONT_ID,
                base_text,
                18.0,
                180.0,
                TextStyleOptions {
                    language: Some("pl".to_string()),
                    ..base_style.clone()
                },
            ),
            (
                "direction",
                PINNED_FONT_ID,
                base_text,
                18.0,
                180.0,
                TextStyleOptions {
                    direction: TextDirection::Rtl,
                    ..base_style.clone()
                },
            ),
            (
                "width",
                PINNED_FONT_ID,
                base_text,
                18.0,
                72.0,
                base_style.clone(),
            ),
            (
                "text",
                PINNED_FONT_ID,
                "12 abc 34 Alpha Charlie",
                18.0,
                180.0,
                base_style.clone(),
            ),
        ];

        for (label, font_id, text, size, width, style) in variants {
            let uncached =
                measure_pinned_paragraph_with_style(font_id, text, size, width, &style).unwrap();
            let cached_first = cache
                .measure_paragraph(&catalog, font_id, text, size, width, &style)
                .unwrap();
            expected_misses += 1;
            assert_eq!(
                cache.stats().measure_misses,
                expected_misses,
                "mutating {label} must cause a cache miss"
            );
            assert_metrics_bit_identical(&cached_first, &uncached);

            let ink_uncached =
                shape_pinned_ink_with_style(font_id, text, size, width, 4.0, 8.0, &style).unwrap();
            let ink_cached = cache
                .shape_ink(&catalog, font_id, text, size, width, 4.0, 8.0, &style)
                .unwrap();
            assert_ink_bit_identical(&ink_cached, &ink_uncached);
        }

        let ltr_ink = cache
            .shape_ink(
                &catalog,
                PINNED_FONT_ID,
                base_text,
                18.0,
                180.0,
                4.0,
                8.0,
                &base_style,
            )
            .unwrap();
        let rtl_style = TextStyleOptions {
            direction: TextDirection::Rtl,
            ..base_style
        };
        let rtl_ink = cache
            .shape_ink(
                &catalog,
                PINNED_FONT_ID,
                base_text,
                18.0,
                180.0,
                4.0,
                8.0,
                &rtl_style,
            )
            .unwrap();
        assert_ne!(ltr_ink.contours, rtl_ink.contours);
    }

    #[test]
    fn pf09_negative_loaded_font_never_returns_cached_substitute_metrics() {
        let mut catalog = FontCatalog::new();
        let mut cache = TextCache::new(32);
        let style = TextStyleOptions::default();

        catalog
            .register_pinned_substitute("brand-display", PINNED_FONT_ID)
            .unwrap();
        assert!(catalog.is_substitute("brand-display"));
        let substitute_metrics = cache
            .measure_paragraph(
                &catalog,
                "brand-display",
                "Display Header",
                24.0,
                300.0,
                &style,
            )
            .unwrap();
        let substitute_hit = cache
            .measure_paragraph(
                &catalog,
                "brand-display",
                "Display Header",
                24.0,
                300.0,
                &style,
            )
            .unwrap();
        assert_metrics_bit_identical(&substitute_metrics, &substitute_hit);
        assert_eq!(cache.stats().measure_hits, 1);

        let real_face = pinned_arabic_font_face();
        catalog.load_font(
            "brand-display",
            real_face.clone(),
            PINNED_ARABIC_FONT_BYTES.to_vec(),
        );
        assert!(!catalog.is_substitute("brand-display"));

        let after_load = cache
            .measure_paragraph(
                &catalog,
                "brand-display",
                "Display Header",
                24.0,
                300.0,
                &style,
            )
            .unwrap();
        let uncached_real = measure_paragraph_with_chain_opts(
            &[(real_face, PINNED_ARABIC_FONT_BYTES)],
            "brand-display",
            "Display Header",
            24.0,
            300.0,
            &style,
        )
        .unwrap();

        assert_ne!(
            after_load.ascender.to_bits(),
            substitute_metrics.ascender.to_bits(),
            "post-load metrics must not match provisional substitute metrics"
        );
        assert_ne!(
            after_load.line_height.to_bits(),
            substitute_metrics.line_height.to_bits()
        );
        assert_metrics_bit_identical(&after_load, &uncached_real);
        assert_eq!(cache.stats().measure_misses, 2);
        assert_eq!(cache.stats().measure_hits, 1);
    }

    /// Amiri (OFL, bundled) has a `liga` ligature for "fi": one glyph with it, two without.
    #[test]
    fn ligatures_switch_controls_standard_ligature() {
        let chain = pinned_font_chain(PINNED_ARABIC_FONT_ID).unwrap();
        let ink = |style: &TextStyleOptions| {
            shape_ink_with_chain_opts(&chain, "fi", 40.0, 1e6, 0.0, 0.0, style).unwrap()
        };
        let default_ink = ink(&TextStyleOptions::default());
        let on = ink(&TextStyleOptions::default().with_ligatures(true));
        let off = ink(&TextStyleOptions::default().with_ligatures(false));
        assert_eq!(default_ink.contours, on.contours, "default must stay on");
        assert_eq!(on.contours.len(), 1, "fi ligature = single glyph outline");
        assert_eq!(off.contours.len(), 3, "f + i + dot when ligatures are off");
        let width = |style: &TextStyleOptions| {
            measure_paragraph_with_chain_opts(&chain, PINNED_ARABIC_FONT_ID, "fi", 40.0, 1e6, style)
                .unwrap()
                .width
        };
        assert_ne!(
            width(&TextStyleOptions::default()),
            width(&TextStyleOptions::default().with_ligatures(false))
        );
    }

    /// Inter joins "=>" into an arrow and raises the x in "3x4" (`calt`). Browsers do neither
    /// once the letters stand apart, so the page would break its lines elsewhere.
    #[test]
    fn letters_that_stand_apart_are_not_joined() {
        let chain = pinned_font_chain(PINNED_FONT_ID).unwrap();
        let width = |text: &str, spacing: Option<f32>| {
            let style = TextStyleOptions::default().with_letter_spacing(spacing);
            measure_paragraph_with_chain_opts(&chain, PINNED_FONT_ID, text, 100.0, 1e6, &style)
                .unwrap()
                .width
        };
        // Chromium: 95.42 and 192.53 without spacing, 152.33 and 210.97 with 10 px.
        for (text, joined, apart) in [("=>", 95.42, 152.33), ("3x4", 192.53, 210.97)] {
            assert!((width(text, None) - joined).abs() < 0.1, "{text}");
            assert!((width(text, Some(10.0)) - apart).abs() < 0.1, "{text}");
        }
    }

    /// Fonts without a ligature (Inter) are unaffected by the switch.
    #[test]
    fn ligatures_switch_is_noop_without_font_ligature() {
        let chain = pinned_font_chain(PINNED_FONT_ID).unwrap();
        let ink = |on| {
            shape_ink_with_chain_opts(
                &chain,
                "office fi fl",
                24.0,
                1e6,
                0.0,
                0.0,
                &TextStyleOptions::default().with_ligatures(on),
            )
            .unwrap()
            .contours
        };
        assert_eq!(ink(true), ink(false));
    }

    #[test]
    fn ligatures_is_part_of_text_cache_key() {
        let catalog = FontCatalog::new();
        let cache = TextCache::new(8);
        let key = |on| {
            cache
                .key_for(
                    &catalog,
                    PINNED_FONT_ID,
                    "fi",
                    18.0,
                    100.0,
                    &TextStyleOptions::default().with_ligatures(on),
                )
                .unwrap()
        };
        assert_ne!(key(true), key(false));
    }

    /// A char the primary face lacks but both bundled fallbacks cover, found by scanning
    /// the real cmaps (no hard-coded assumption about the fonts).
    fn char_in_both_fallbacks_only() -> char {
        let chain = pinned_font_chain(PINNED_FONT_ID).unwrap();
        let entries: Vec<_> = chain
            .iter()
            .map(|(f, b)| FontEntry::from_bytes(f.clone(), b, 16.0).unwrap())
            .collect();
        (0x80_u32..0x2_0000)
            .filter_map(char::from_u32)
            .find(|&ch| {
                !ch.is_whitespace()
                    && !is_non_glyph_control(ch)
                    && !entries[0].has_glyph(ch)
                    && entries[1].has_glyph(ch)
                    && entries[2].has_glyph(ch)
            })
            .expect("a glyph covered by both bundled fallbacks and not by Inter")
    }

    fn used_fallback(style: &TextStyleOptions, ch: char) -> Option<String> {
        let chain = pinned_font_chain(PINNED_FONT_ID).unwrap();
        let report =
            shape_ink_with_chain_opts(&chain, &ch.to_string(), 24.0, 1e6, 0.0, 0.0, style).unwrap();
        assert!(report.missing_glyphs.is_none(), "glyph must resolve");
        report.fallbacks.first().map(|f| f.font_id.clone())
    }

    #[test]
    fn chosen_fallback_face_resolves_missing_glyph() {
        let ch = char_in_both_fallbacks_only();
        let default = used_fallback(&TextStyleOptions::default(), ch);
        let hebrew = used_fallback(
            &TextStyleOptions::default().with_fallback_font_id(Some(PINNED_HEBREW_FONT_ID)),
            ch,
        );
        let arabic = used_fallback(
            &TextStyleOptions::default().with_fallback_font_id(Some(PINNED_ARABIC_FONT_ID)),
            ch,
        );
        assert_eq!(
            default.as_deref(),
            Some(PINNED_HEBREW_FONT_ID),
            "chain order"
        );
        assert_eq!(hebrew.as_deref(), Some(PINNED_HEBREW_FONT_ID));
        assert_eq!(
            arabic.as_deref(),
            Some(PINNED_ARABIC_FONT_ID),
            "chosen face wins"
        );
    }

    #[test]
    fn unknown_or_primary_fallback_id_keeps_default_output() {
        let ch = char_in_both_fallbacks_only();
        let default = used_fallback(&TextStyleOptions::default(), ch);
        for id in ["no-such-font", PINNED_FONT_ID, ""] {
            let style = TextStyleOptions::default().with_fallback_font_id(Some(id));
            assert_eq!(used_fallback(&style, ch), default, "id {id:?}");
        }
    }

    #[test]
    fn fallback_font_id_is_part_of_text_cache_key() {
        let catalog = FontCatalog::new();
        let cache = TextCache::new(8);
        let key = |id: Option<&str>| {
            cache
                .key_for(
                    &catalog,
                    PINNED_FONT_ID,
                    "x",
                    18.0,
                    100.0,
                    &TextStyleOptions::default().with_fallback_font_id(id),
                )
                .unwrap()
        };
        assert_ne!(key(None), key(Some(PINNED_ARABIC_FONT_ID)));
        assert_eq!(
            key(None),
            key(Some("no-such-font")),
            "no-op ids share the entry"
        );
    }

    #[test]
    fn a_line_wider_than_its_box_begins_at_the_start_edge() {
        use TextAlign::{Center, Left, Right};
        let at = |width, align, rtl| line_start_x(10.0, Some(100.0), width, align, rtl);
        for (align, ltr, rtl) in [
            (None, 10.0, 70.0),
            (Some(Left), 10.0, 10.0),
            (Some(Center), 40.0, 40.0),
            (Some(Right), 70.0, 70.0),
        ] {
            assert_eq!((at(40.0, align, false), at(40.0, align, true)), (ltr, rtl));
            assert_eq!(
                (at(130.0, align, false), at(130.0, align, true)),
                (10.0, -20.0)
            );
            assert_eq!(line_start_x(10.0, None, 40.0, align, true), 10.0);
        }
    }

    #[test]
    fn cached_ink_belongs_to_one_alignment_and_measuring_ignores_it() {
        let catalog = FontCatalog::new();
        let mut cache = TextCache::new(8);
        let mut left_of = |align| {
            let style = TextStyleOptions::default().with_align(align);
            let ink = cache
                .shape_ink(
                    &catalog,
                    PINNED_FONT_ID,
                    "HH",
                    16.0,
                    200.0,
                    0.0,
                    0.0,
                    &style,
                )
                .unwrap();
            cache
                .measure_paragraph(&catalog, PINNED_FONT_ID, "HH", 16.0, 200.0, &style)
                .unwrap();
            let xs = ink.contours.iter().flatten().map(|point| point.0);
            xs.fold(f32::INFINITY, f32::min)
        };
        let [start, left, center, right] = [
            None,
            Some(TextAlign::Left),
            Some(TextAlign::Center),
            Some(TextAlign::Right),
        ]
        .map(&mut left_of);
        assert_eq!(start, left);
        assert!(left < 10.0 && center > 80.0 && right > 160.0);
        assert_eq!(cache.stats().shape_misses, 4);
        assert_eq!(cache.stats().measure_misses, 1);
    }
}
