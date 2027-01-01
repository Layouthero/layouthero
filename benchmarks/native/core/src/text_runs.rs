//! Several styles in one text, and links (`text.runs.1`).
//!
//! `text.characters` stays the plain text; `text.runs` is an optional list of ranges over it. A position counts
//! Unicode scalar values. Normal form: sorted, no overlaps, no empty ranges, every range says something, equal
//! neighbours merged. `format_version` stays 1.
//! Design: `docs/production-plan/evidence/V5-F02/DESIGN.md`. Mirrors `textRuns.ts`; both run the cases of
//! `packages/core/src/__fixtures__/text-runs-cases.json`.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

use crate::{
    Component, Document, INTER_FACES, Node, ProjectFont, TextBody, inter_face, is_inter,
    parse_project_face, project_face,
};

pub const TEXT_RUNS_FEATURE: &str = "text.runs.1";
pub const MAX_RUNS_PER_TEXT: usize = 1000;
pub const MAX_RUNS_PER_DOCUMENT: usize = 20_000;
pub use crate::links::MAX_LINK_CHARS;
const MAX_RUN_FAMILY_CHARS: usize = 80;
const MAX_RUN_SIZE: f64 = 1_000_000_000.0;

const MAX_UNDERLINE: f64 = 1000.0;

const TEXT_STYLE_KEYS: [&str; 14] = [
    "font_family",
    "font_weight",
    "italic",
    "font_size",
    "color",
    "underline",
    "strikethrough",
    "case",
    "position",
    "underline_thickness",
    "underline_offset",
    "underline_color",
    "link",
    "link_new_tab",
];

/// Bundled faces with their family, beside those of Inter.
pub(crate) const OTHER_BUNDLED: [(&str, &str); 2] = [
    ("noto-sans-hebrew-3.001", "Noto Sans Hebrew"),
    ("amiri-regular-1.001", "Amiri"),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TextColor {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: u8,
}

#[allow(clippy::trivially_copy_pass_by_ref)] // serde passes the field by reference
fn is_false(value: &bool) -> bool {
    !value
}

/// Letter case as it is drawn; the characters stay as typed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TextCase {
    Upper,
    Lower,
    Title,
}

/// Smaller letters off the baseline.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TextPosition {
    Super,
    Sub,
}

/// What a range can say. A key that is not there leaves the text style or the layer to decide.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RunStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_family: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_weight: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub italic: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_size: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<TextColor>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub underline: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub strikethrough: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub case: Option<TextCase>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<TextPosition>,
    /// Of the underline, in px; without it, it follows from the size.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub underline_thickness: Option<f32>,
    /// From the baseline down to the top of the underline, in px.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub underline_offset: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub underline_color: Option<TextColor>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub link_new_tab: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StyledRange {
    pub start: usize,
    pub end: usize,
    #[serde(flatten)]
    pub style: RunStyle,
}

// ── Positions ──────────────────────────────────────────────────────────────

/// The same list as `EXTENSIONS` in `textRuns.ts`.
const EXTENSIONS: &[(u32, u32)] = &[
    (0x0300, 0x036f),
    (0x0483, 0x0489),
    (0x0591, 0x05bd),
    (0x05bf, 0x05bf),
    (0x05c1, 0x05c2),
    (0x05c4, 0x05c5),
    (0x05c7, 0x05c7),
    (0x0610, 0x061a),
    (0x064b, 0x065f),
    (0x0670, 0x0670),
    (0x06d6, 0x06dc),
    (0x06df, 0x06e4),
    (0x06e7, 0x06e8),
    (0x06ea, 0x06ed),
    (0x0711, 0x0711),
    (0x0730, 0x074a),
    (0x07a6, 0x07b0),
    (0x07eb, 0x07f3),
    (0x0900, 0x0903),
    (0x093a, 0x093c),
    (0x093e, 0x094f),
    (0x0951, 0x0957),
    (0x0962, 0x0963),
    (0x0981, 0x0983),
    (0x09bc, 0x09bc),
    (0x09be, 0x09cd),
    (0x0a01, 0x0a03),
    (0x0a3c, 0x0a51),
    (0x0a81, 0x0a83),
    (0x0abc, 0x0abc),
    (0x0abe, 0x0acd),
    (0x0b01, 0x0b03),
    (0x0b3c, 0x0b3c),
    (0x0b3e, 0x0b57),
    (0x0bbe, 0x0bcd),
    (0x0c00, 0x0c04),
    (0x0c3e, 0x0c56),
    (0x0c81, 0x0c83),
    (0x0cbc, 0x0cbc),
    (0x0cbe, 0x0cd6),
    (0x0d00, 0x0d03),
    (0x0d3b, 0x0d3c),
    (0x0d3e, 0x0d4d),
    (0x0d82, 0x0d83),
    (0x0dca, 0x0ddf),
    (0x0e31, 0x0e31),
    (0x0e34, 0x0e3a),
    (0x0e47, 0x0e4e),
    (0x0eb1, 0x0eb1),
    (0x0eb4, 0x0ebc),
    (0x0ec8, 0x0ecd),
    (0x1ab0, 0x1aff),
    (0x1dc0, 0x1dff),
    (0x200c, 0x200d),
    (0x2060, 0x2060),
    (0x20d0, 0x20ff),
    (0x3099, 0x309a),
    (0xfe00, 0xfe0f),
    (0xfe20, 0xfe2f),
    (0x1f3fb, 0x1f3ff),
    (0xe0020, 0xe007f),
    (0xe0100, 0xe01ef),
];

fn extends(letter: char) -> bool {
    let code = u32::from(letter);
    EXTENSIONS
        .iter()
        .any(|&(low, high)| (low..=high).contains(&code))
}

fn regional(letter: char) -> bool {
    ('\u{1f1e6}'..='\u{1f1ff}').contains(&letter)
}

/// Whether a range may start or end before the letter at `position`.
fn is_boundary(letters: &[char], position: usize) -> bool {
    if position == 0 || position >= letters.len() {
        return true;
    }
    let next = letters[position];
    let before = letters[position - 1];
    if extends(next) || before == '\u{200d}' || (before == '\r' && next == '\n') {
        return false;
    }
    if regional(next) && regional(before) {
        let count = letters[..position]
            .iter()
            .rev()
            .take_while(|letter| regional(**letter))
            .count();
        return count % 2 == 0;
    }
    true
}

fn floor_boundary(letters: &[char], mut position: usize) -> usize {
    while !is_boundary(letters, position) {
        position -= 1;
    }
    position
}

fn ceil_boundary(letters: &[char], mut position: usize) -> usize {
    while !is_boundary(letters, position) {
        position += 1;
    }
    position
}

/// A selection widened so that it cuts no letter from its marks and no emoji in two.
#[must_use]
pub fn whole_characters(text: &str, start: usize, end: usize) -> (usize, usize) {
    let letters: Vec<char> = text.chars().collect();
    (
        floor_boundary(&letters, start.min(letters.len())),
        ceil_boundary(&letters, end.min(letters.len())),
    )
}

/// The byte where the letter at `position` begins; the length of the text past its end.
#[must_use]
pub fn byte_of(text: &str, position: usize) -> usize {
    text.char_indices()
        .nth(position)
        .map_or(text.len(), |(byte, _)| byte)
}

// ── Values ─────────────────────────────────────────────────────────────────

/// Why `link` cannot be a link target: an address, `page:<id>` or `node:<id>`. Everything else is refused.
#[must_use]
pub fn link_error(link: &str) -> Option<String> {
    crate::links::parse_link_target(link).err()
}

fn whole(value: &Value) -> Option<u64> {
    let number = value.as_f64()?;
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    (number >= 0.0 && number.fract() == 0.0 && number <= 9_007_199_254_740_991.0)
        .then_some(number as u64)
}

fn colour(value: &Value) -> Option<TextColor> {
    let map = value.as_object().filter(|map| map.len() == 4)?;
    let channel = |key: &str| {
        map.get(key)
            .and_then(whole)
            .and_then(|n| u8::try_from(n).ok())
    };
    Some(TextColor {
        r: channel("r")?,
        g: channel("g")?,
        b: channel("b")?,
        a: channel("a")?,
    })
}

fn is_family(name: &str) -> bool {
    !name.is_empty()
        && name.chars().count() <= MAX_RUN_FAMILY_CHARS
        && name.trim() == name
        && !name
            .chars()
            .any(|c| c.is_control() || ['"', '\\', '<', '>', '{', '}', ';'].contains(&c))
}

/// Put `value` under `key` into `style`. `Err(true)`: the key is no text style.
fn set(style: &mut RunStyle, key: &str, value: &Value) -> Result<(), bool> {
    match key {
        "font_family" => {
            let name = value.as_str().filter(|name| is_family(name)).ok_or(false)?;
            style.font_family = Some(name.to_string());
        }
        "font_weight" => {
            let weight = whole(value)
                .filter(|weight| (1..=1000).contains(weight))
                .and_then(|weight| u16::try_from(weight).ok());
            style.font_weight = Some(weight.ok_or(false)?);
        }
        "italic" => style.italic = Some(value.as_bool().ok_or(false)?),
        "font_size" => {
            let size = value
                .as_f64()
                .filter(|size| *size > 0.0 && *size <= MAX_RUN_SIZE);
            #[allow(clippy::cast_possible_truncation)]
            let size = size.ok_or(false)? as f32;
            style.font_size = Some(size);
        }
        "color" => style.color = Some(colour(value).ok_or(false)?),
        "underline" => style.underline = value.as_bool().filter(|on| *on).ok_or(false)?,
        "strikethrough" => style.strikethrough = value.as_bool().filter(|on| *on).ok_or(false)?,
        "case" => {
            style.case = Some(match value.as_str() {
                Some("upper") => TextCase::Upper,
                Some("lower") => TextCase::Lower,
                Some("title") => TextCase::Title,
                _ => return Err(false),
            });
        }
        "position" => {
            style.position = Some(match value.as_str() {
                Some("super") => TextPosition::Super,
                Some("sub") => TextPosition::Sub,
                _ => return Err(false),
            });
        }
        "underline_thickness" | "underline_offset" => {
            let thickness = key == "underline_thickness";
            let px = value
                .as_f64()
                .filter(|px| px.abs() <= MAX_UNDERLINE && (!thickness || *px > 0.0));
            #[allow(clippy::cast_possible_truncation)]
            let px = px.ok_or(false)? as f32;
            if thickness {
                style.underline_thickness = Some(px);
            } else {
                style.underline_offset = Some(px);
            }
        }
        "underline_color" => style.underline_color = Some(colour(value).ok_or(false)?),
        "link" => {
            let link = value.as_str().ok_or(false)?;
            if link_error(link).is_some() {
                return Err(false);
            }
            style.link = Some(link.to_string());
        }
        "link_new_tab" => {
            if value != &Value::Bool(true) {
                return Err(false);
            }
            style.link_new_tab = true;
        }
        _ => return Err(true),
    }
    Ok(())
}

impl RunStyle {
    fn has_underline_look(&self) -> bool {
        self.underline_thickness.is_some()
            || self.underline_offset.is_some()
            || self.underline_color.is_some()
    }
}

/// What `FormatText` sets and removes.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TextFormat {
    set: RunStyle,
    removed: Vec<String>,
}

/// Read the `format` of a command.
///
/// # Errors
/// Returns why it must not be applied.
pub fn parse_text_format(format: &Value) -> Result<TextFormat, String> {
    let Some(map) = format.as_object() else {
        return Err("format must be an object".to_string());
    };
    if map.is_empty() {
        return Err("format says nothing".to_string());
    }
    if map.get("link_new_tab") == Some(&Value::Bool(true))
        && matches!(map.get("link"), Some(Value::String(link)) if !matches!(crate::links::parse_link_target(link), Ok(crate::links::ParsedLinkTarget { kind: crate::links::LinkTargetKind::Address, .. })))
    {
        return Err("format.link_new_tab is only beside an address link".to_string());
    }
    let mut out = TextFormat::default();
    for (key, value) in map {
        let line = key == "underline" || key == "strikethrough";
        let removes = value.is_null() || (line && value == &Value::Bool(false));
        if !TEXT_STYLE_KEYS.contains(&key.as_str()) {
            return Err(format!("format.{key} is not a text style"));
        }
        if removes {
            out.removed.push(key.clone());
        } else if set(&mut out.set, key, value).is_err() {
            return Err(if key == "link" {
                value
                    .as_str()
                    .and_then(link_error)
                    .unwrap_or_else(|| "a link needs an address".to_string())
            } else {
                format!("format.{key} is not valid")
            });
        }
    }
    Ok(out)
}

fn with_format(style: &RunStyle, format: &TextFormat) -> RunStyle {
    let mut next = style.clone();
    for key in &format.removed {
        match key.as_str() {
            "font_family" => next.font_family = None,
            "font_weight" => next.font_weight = None,
            "italic" => next.italic = None,
            "font_size" => next.font_size = None,
            "color" => next.color = None,
            "underline" => next.underline = false,
            "strikethrough" => next.strikethrough = false,
            "case" => next.case = None,
            "position" => next.position = None,
            "underline_thickness" => next.underline_thickness = None,
            "underline_offset" => next.underline_offset = None,
            "underline_color" => next.underline_color = None,
            "link" => {
                next.link = None;
                next.link_new_tab = false;
            }
            "link_new_tab" => next.link_new_tab = false,
            _ => next.link = None,
        }
    }
    let set = &format.set;
    next.font_family = set.font_family.clone().or(next.font_family);
    next.font_weight = set.font_weight.or(next.font_weight);
    next.italic = set.italic.or(next.italic);
    next.font_size = set.font_size.or(next.font_size);
    next.color = set.color.or(next.color);
    next.underline = set.underline || next.underline;
    next.strikethrough = set.strikethrough || next.strikethrough;
    next.case = set.case.or(next.case);
    next.position = set.position.or(next.position);
    next.underline_thickness = set.underline_thickness.or(next.underline_thickness);
    next.underline_offset = set.underline_offset.or(next.underline_offset);
    next.underline_color = set.underline_color.or(next.underline_color);
    // A look given to an underline draws one; an underline taken away takes its look along.
    let off = format.removed.iter().any(|key| key == "underline");
    if !off && set.has_underline_look() {
        next.underline = true;
    }
    if !next.underline {
        next.underline_thickness = None;
        next.underline_offset = None;
        next.underline_color = None;
    }
    next.link = set.link.clone().or(next.link);
    next.link_new_tab = set.link_new_tab || next.link_new_tab;
    if next.link_new_tab
        && !next.link.as_deref().is_some_and(|link| {
            matches!(
                crate::links::parse_link_target(link),
                Ok(crate::links::ParsedLinkTarget {
                    kind: crate::links::LinkTargetKind::Address,
                    ..
                })
            )
        })
    {
        next.link_new_tab = false;
    }
    next
}

// ── Reading a list ─────────────────────────────────────────────────────────

/// Whether `value` looks like the list of a build that knows ranges: it must then be fully valid.
#[must_use]
pub fn runs_shaped(value: &Value) -> bool {
    value.as_array().is_some_and(|runs| {
        runs.iter().all(|run| {
            run.get("start").is_some_and(Value::is_number)
                && run.get("end").is_some_and(Value::is_number)
        })
    })
}

/// Read the normal form of ranges over `characters`.
///
/// # Errors
/// Returns why `value` is not it.
pub fn parse_runs(value: &Value, characters: &str) -> Result<Vec<StyledRange>, String> {
    let Some(list) = value.as_array() else {
        return Err("text.runs must be an array".to_string());
    };
    if list.len() > MAX_RUNS_PER_TEXT {
        return Err(format!(
            "text.runs has more than {MAX_RUNS_PER_TEXT} ranges"
        ));
    }
    let length = characters.chars().count() as u64;
    let mut runs: Vec<StyledRange> = Vec::with_capacity(list.len());
    for (index, run) in list.iter().enumerate() {
        let at = format!("text.runs[{index}]");
        let Some(map) = run.as_object() else {
            return Err(format!("{at} must be an object"));
        };
        let bound = |key: &str| map.get(key).and_then(whole);
        let range = bound("start")
            .zip(bound("end"))
            .filter(|(start, end)| start < end && *end <= length);
        #[allow(clippy::cast_possible_truncation)]
        let Some((start, end)) = range.map(|(a, b)| (a as usize, b as usize)) else {
            return Err(format!("{at} must be a range inside the text"));
        };
        let mut style = RunStyle::default();
        for (key, value) in map {
            if key == "start" || key == "end" {
                continue;
            }
            match set(&mut style, key, value) {
                Ok(()) => {}
                Err(true) => {
                    return Err(format!("{at}.{key} is not a text style this version knows"));
                }
                Err(false) => return Err(format!("{at}.{key} is not valid")),
            }
        }
        if style.link_new_tab
            && !style.link.as_deref().is_some_and(|link| {
                matches!(
                    crate::links::parse_link_target(link),
                    Ok(crate::links::ParsedLinkTarget {
                        kind: crate::links::LinkTargetKind::Address,
                        ..
                    })
                )
            })
        {
            return Err(format!("{at}.link_new_tab is only beside an address link"));
        }
        if !style.underline && style.has_underline_look() {
            return Err(format!("{at} styles an underline it does not have"));
        }
        if style == RunStyle::default() {
            return Err(format!("{at} says nothing"));
        }
        if let Some(previous) = runs.last() {
            if start < previous.end {
                return Err(format!("{at} overlaps the range before it"));
            }
            if start == previous.end && style == previous.style {
                return Err(format!("{at} repeats the style of the range before it"));
            }
        }
        runs.push(StyledRange { start, end, style });
    }
    Ok(runs)
}

/// The whole list a command brings: every range must be one by itself and no two may overlap. It is
/// then widened to whole characters and put in normal form.
///
/// # Errors
/// Returns why it is refused.
pub fn replaced_runs(value: &Value, characters: &str) -> Result<Vec<StyledRange>, String> {
    let Some(list) = value
        .as_array()
        .filter(|list| list.iter().all(|run| run.is_object() || run.is_array()))
    else {
        return Err("runs must be a list of ranges".to_string());
    };
    let mut runs = Vec::with_capacity(list.len());
    for run in list {
        runs.extend(parse_runs(&Value::Array(vec![run.clone()]), characters)?);
    }
    runs.sort_by_key(|run| run.start);
    if runs.windows(2).any(|pair| pair[1].start < pair[0].end) {
        return Err("ranges must not overlap".to_string());
    }
    Ok(tidy_runs(characters, runs))
}

/// Why a kept `text.runs` must not be loaded or written: it is shaped like ranges and is not them.
#[must_use]
pub fn kept_runs_error(extra: &BTreeMap<String, Value>, characters: &str) -> Option<String> {
    let value = extra.get("runs").filter(|value| runs_shaped(value))?;
    parse_runs(value, characters).err()
}

/// [`kept_runs_error`] for the raw `text` value of an override, a variant or a property.
#[must_use]
pub fn text_value_runs_error(text: &Map<String, Value>) -> Option<String> {
    let value = text.get("runs").filter(|value| runs_shaped(value))?;
    let characters = text.get("characters").and_then(Value::as_str)?;
    parse_runs(value, characters).err()
}

// ── Normal form ────────────────────────────────────────────────────────────

/// Sorted, without empty ranges and ranges that say nothing, equal neighbours merged. Ranges must not overlap.
#[must_use]
pub fn normalize_runs(mut runs: Vec<StyledRange>) -> Vec<StyledRange> {
    runs.sort_by_key(|run| run.start);
    let mut out: Vec<StyledRange> = Vec::new();
    for run in runs {
        if run.end <= run.start || run.style == RunStyle::default() {
            continue;
        }
        match out.last_mut() {
            Some(last) if last.end == run.start && last.style == run.style => last.end = run.end,
            _ => out.push(run),
        }
    }
    out
}

/// Ranges as a command may bring them: whole characters only, then normal form.
#[must_use]
pub fn tidy_runs(characters: &str, mut runs: Vec<StyledRange>) -> Vec<StyledRange> {
    let letters: Vec<char> = characters.chars().collect();
    runs.sort_by_key(|run| run.start);
    let mut out = Vec::new();
    let mut taken = 0;
    for run in runs {
        let start = taken.max(floor_boundary(&letters, run.start.min(letters.len())));
        let end = ceil_boundary(&letters, run.end.min(letters.len()));
        if end <= start {
            continue;
        }
        taken = end;
        out.push(StyledRange {
            start,
            end,
            style: run.style,
        });
    }
    normalize_runs(out)
}

fn per_character(length: usize, runs: &[StyledRange]) -> Vec<RunStyle> {
    let mut styles = vec![RunStyle::default(); length];
    for run in runs {
        let end = run.end.min(length);
        for style in &mut styles[run.start.min(end)..end] {
            style.clone_from(&run.style);
        }
    }
    styles
}

fn from_characters(styles: Vec<RunStyle>) -> Vec<StyledRange> {
    normalize_runs(
        styles
            .into_iter()
            .enumerate()
            .map(|(at, style)| StyledRange {
                start: at,
                end: at + 1,
                style,
            })
            .collect(),
    )
}

/// `runs` with `format` applied to `[start, end)`, which is widened to whole characters.
#[must_use]
pub fn format_runs(
    characters: &str,
    runs: &[StyledRange],
    start: usize,
    end: usize,
    format: &TextFormat,
) -> Vec<StyledRange> {
    let (from, to) = whole_characters(characters, start, end);
    let mut styles = per_character(characters.chars().count(), runs);
    for style in styles.iter_mut().take(to).skip(from) {
        *style = with_format(style, format);
    }
    from_characters(styles)
}

/// `runs` after `removed` letters at `at` were replaced by `inserted` new ones. New text takes the style of the
/// letter before it (at the very start, of the one after it); a replacement that of the first letter it replaces.
/// A link reaches the new text only when the text stands inside it.
#[must_use]
pub fn splice_runs(
    runs: &[StyledRange],
    at: usize,
    removed: usize,
    inserted: usize,
) -> Vec<StyledRange> {
    let length = runs
        .iter()
        .map(|run| run.end)
        .fold(at + removed, usize::max);
    let mut styles = per_character(length, runs);
    let before = at.checked_sub(1).and_then(|i| styles.get(i)).cloned();
    let after = styles.get(at + removed).cloned();
    let source = if removed > 0 {
        styles.get(at).cloned()
    } else {
        before.clone().or_else(|| after.clone())
    };
    let mut added = source.unwrap_or_default();
    // Two letters of one address are still two links when one opens in a new tab: typed text
    // between them takes no mark of either.
    let same_mark = matches!(
        (&before, &after),
        (Some(before), Some(after))
            if before.link == after.link && before.link_new_tab == after.link_new_tab
    );
    added.link = if same_mark {
        before.as_ref().and_then(|b| b.link.clone())
    } else {
        None
    };
    added.link_new_tab = same_mark && before.as_ref().is_some_and(|b| b.link_new_tab);
    styles.splice(at..at + removed, std::iter::repeat_n(added, inserted));
    from_characters(styles)
}

/// How far back the start of a removal is looked for in a text that repeats itself.
const REMOVAL_WINDOW: usize = 4096;

/// Where a fragment was removed from: of the places that give the same text, the one that cuts no range, then
/// one at the start of a word, then the last one.
fn removal_start(old: &[char], next: &[char], runs: &[StyledRange], latest: usize) -> usize {
    let removed = old.len() - next.len();
    let shared = old
        .iter()
        .rev()
        .zip(next.iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let earliest = (next.len() - shared).max(latest.saturating_sub(REMOVAL_WINDOW));
    let edges: Vec<usize> = runs.iter().flat_map(|run| [run.start, run.end]).collect();
    let mut best = (usize::MAX, latest);
    for at in (earliest..=latest).rev() {
        let cut = edges
            .iter()
            .filter(|edge| **edge > at && **edge < at + removed)
            .count();
        let word = at == 0 || old[at - 1].is_whitespace();
        let score = cut * 2 + usize::from(!word);
        if score < best.0 {
            best = (score, at);
        }
    }
    best.1
}

/// The ranges of `before` moved to `after`, which differs from it in one piece.
#[must_use]
pub fn reconcile_runs(before: &str, after: &str, runs: &[StyledRange]) -> Vec<StyledRange> {
    if before == after || runs.is_empty() {
        return normalize_runs(runs.to_vec());
    }
    let old: Vec<char> = before.chars().collect();
    let next: Vec<char> = after.chars().collect();
    let limit = old.len().min(next.len());
    let prefix = old.iter().zip(&next).take_while(|(a, b)| a == b).count();
    let suffix = old
        .iter()
        .rev()
        .zip(next.iter().rev())
        .take(limit - prefix)
        .take_while(|(a, b)| a == b)
        .count();
    // Text that was only removed has several places it may have come from, when the letters repeat.
    let moved = if next.len() < old.len() && prefix + suffix == next.len() {
        let at = removal_start(&old, &next, runs, prefix);
        splice_runs(runs, at, old.len() - next.len(), 0)
    } else {
        splice_runs(
            runs,
            prefix,
            old.len() - prefix - suffix,
            next.len() - prefix - suffix,
        )
    };
    // Ranges past the new end cannot come from a valid text; a range list from elsewhere is cut.
    normalize_runs(
        moved
            .into_iter()
            .map(|mut run| {
                run.end = run.end.min(next.len());
                run
            })
            .collect(),
    )
}

// ── Faces ──────────────────────────────────────────────────────────────────

fn italic_name(family: &str) -> Option<&str> {
    let lower = family.to_ascii_lowercase();
    ["italic", "oblique"].iter().find_map(|word| {
        let head = family.get(..family.len().checked_sub(word.len())?)?;
        (lower.ends_with(word) && head.ends_with(char::is_whitespace))
            .then(|| head.trim_end_matches(char::is_whitespace))
    })
}

fn bundled_id(name: &str) -> Option<&'static str> {
    INTER_FACES
        .iter()
        .map(|(id, _)| *id)
        .chain(OTHER_BUNDLED.iter().map(|(id, _)| *id))
        .find(|id| *id == name)
}

/// The face a family and a weight are drawn with: a bundled one, or one of a project font.
#[must_use]
pub fn style_face(fonts: &[ProjectFont], family: &str, weight: u16) -> Option<String> {
    if is_inter(family) {
        return Some(inter_face(weight).to_string());
    }
    bundled_id(family.trim())
        .map(str::to_string)
        .or_else(|| project_face(fonts, family, weight))
}

/// The family that has the italic (or the upright) of `family`; `None`: there is no such face, and nothing may
/// be slanted in its place. The engine ships no italic.
#[must_use]
pub fn italic_family(fonts: &[ProjectFont], family: &str, italic: bool) -> Option<String> {
    if italic_name(family).is_some() == italic {
        return Some(family.to_string());
    }
    let plain = family
        .len()
        .checked_sub(" (project)".len())
        .and_then(|at| family.get(at..).map(|tail| (at, tail)))
        .filter(|(_, tail)| tail.eq_ignore_ascii_case(" (project)"))
        .map_or(family, |(at, _)| &family[..at]);
    let upright = italic_name(family).unwrap_or(family);
    let wanted = if italic {
        vec![
            format!("{family} Italic"),
            format!("{family} Oblique"),
            format!("{plain} Italic"),
            format!("{plain} Oblique"),
        ]
    } else {
        vec![upright.to_string(), format!("{upright} (project)")]
    };
    wanted.into_iter().find_map(|name| {
        let key = name.to_lowercase();
        if let Some(font) = fonts.iter().find(|font| font.family.to_lowercase() == key) {
            return Some(font.family.clone());
        }
        (!italic && style_face(&[], &name, 400).is_some()).then_some(name)
    })
}

/// The family and weight a text is set in before any range: its text style, else its own face.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BaseFace {
    pub family: String,
    pub weight: u16,
}

/// The base face of a layer. `typography` is the family and weight of its text style, when it has one.
#[must_use]
pub fn base_face(
    font_id: &str,
    typography: Option<(&str, u16)>,
    fonts: &[ProjectFont],
) -> BaseFace {
    let drawn = typography
        .and_then(|(family, weight)| style_face(fonts, family, weight))
        .unwrap_or_else(|| font_id.to_string());
    let family_and_weight = INTER_FACES
        .iter()
        .find(|(id, _)| *id == drawn)
        .map(|(_, weight)| ("Inter".to_string(), *weight))
        .or_else(|| {
            OTHER_BUNDLED
                .iter()
                .find(|(id, _)| *id == drawn)
                .map(|(_, family)| ((*family).to_string(), 400))
        })
        .or_else(|| {
            let (sha256, weight) = parse_project_face(&drawn)?;
            let font = fonts.iter().find(|font| font.sha256 == sha256)?;
            Some((font.family.clone(), weight))
        });
    let (family, weight) = match (family_and_weight, typography) {
        (Some((family, drawn)), typography) => (family, typography.map_or(drawn, |style| style.1)),
        (None, Some((family, weight))) => (family.to_string(), weight),
        (None, None) => ("Inter".to_string(), 400),
    };
    BaseFace { family, weight }
}

/// The face a range is drawn with.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RunFace {
    /// `None`: the face of the text, or one that is not there.
    pub face: Option<String>,
    /// The range asks for an italic (or upright) that the family does not have.
    pub italic_missing: bool,
    /// The range names a family that is neither bundled nor in the project.
    pub family_missing: bool,
}

/// Without a family, weight or italic of its own a range has the face of the text.
#[must_use]
pub fn run_face(style: &RunStyle, base: &BaseFace, fonts: &[ProjectFont]) -> RunFace {
    if style.font_family.is_none() && style.font_weight.is_none() && style.italic.is_none() {
        return RunFace::default();
    }
    let mut family = style
        .font_family
        .clone()
        .unwrap_or_else(|| base.family.clone());
    let mut italic_missing = false;
    if let Some(italic) = style.italic {
        match italic_family(fonts, &family, italic) {
            Some(found) => family = found,
            None => italic_missing = true,
        }
    }
    // A range names a bundled family by its name or by the id of a face; `style_face` knows Inter and the ids.
    let named = OTHER_BUNDLED
        .iter()
        .find(|(_, name)| name.eq_ignore_ascii_case(family.trim()));
    let face = match named {
        Some((id, _)) => Some((*id).to_string()),
        None => style_face(fonts, &family, style.font_weight.unwrap_or(base.weight)),
    };
    RunFace {
        family_missing: face.is_none(),
        face,
        italic_missing,
    }
}

/// Why a range of this text must not get `style`; `None`: its face is there.
#[must_use]
pub fn run_face_issue(style: &RunStyle, base: &BaseFace, fonts: &[ProjectFont]) -> Option<String> {
    let found = run_face(style, base, fonts);
    let family = style.font_family.as_deref().unwrap_or(&base.family);
    if found.family_missing && style.font_family.is_some() {
        return Some(format!(
            "there is no typeface named \"{family}\" in the project"
        ));
    }
    found.italic_missing.then(|| {
        let what = if style.italic == Some(true) {
            "italic"
        } else {
            "upright face"
        };
        format!("\"{family}\" has no {what}, and no slanted copy is made")
    })
}

// ── Where ranges are kept ──────────────────────────────────────────────────

fn holds_runs(text: &Value) -> bool {
    text.get("runs")
        .is_some_and(|runs| runs_shaped(runs) && runs.as_array().is_some_and(|r| !r.is_empty()))
}

fn in_properties(properties: &BTreeMap<String, Value>) -> bool {
    properties.values().any(holds_runs)
}

fn body_holds_runs(body: &TextBody) -> bool {
    !body.runs.is_empty()
}

/// The test of `text.runs.1` for a layer: its own text or an override on it has ranges.
#[must_use]
pub fn node_uses_text_runs(node: &Node) -> bool {
    node.text.as_ref().is_some_and(body_holds_runs) || in_properties(&node.overrides)
}

/// The same for what a component holds apart from its layers.
#[must_use]
pub fn component_uses_text_runs(component: &Component) -> bool {
    component
        .variants
        .iter()
        .flatten()
        .any(|variant| in_properties(&variant.properties))
        || component
            .properties
            .iter()
            .flatten()
            .any(|property| holds_runs(&property.default))
}

/// How many ranges the layers of the pages and components of `document` hold, overrides included.
#[must_use]
pub fn count_runs(document: &Document) -> usize {
    let held = |value: &Value| {
        value
            .get("runs")
            .filter(|runs| runs_shaped(runs))
            .and_then(Value::as_array)
            .map_or(0, Vec::len)
    };
    let in_node = |node: &Node| {
        node.text.as_ref().map_or(0, |body| body.runs.len())
            + node.overrides.values().map(held).sum::<usize>()
    };
    let pages = document
        .manifest
        .pages
        .iter()
        .flat_map(|page| page.nodes.iter());
    let components = document
        .components
        .iter()
        .flat_map(|component| component.nodes.iter());
    pages.chain(components).map(in_node).sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const CASES: &str =
        include_str!("../../../../packages/core/src/__fixtures__/text-runs-cases.json");

    #[test]
    fn typing_between_same_address_with_different_link_new_tab_takes_no_mark() {
        let runs = vec![
            StyledRange {
                start: 0,
                end: 2,
                style: RunStyle {
                    link: Some("https://example.com".to_string()),
                    link_new_tab: true,
                    ..Default::default()
                },
            },
            StyledRange {
                start: 2,
                end: 4,
                style: RunStyle {
                    link: Some("https://example.com".to_string()),
                    ..Default::default()
                },
            },
        ];
        let next = splice_runs(&runs, 2, 0, 1);
        // The typed letter is unstyled, so it appears as no run at all.
        assert_eq!(next.len(), 2);
        assert_eq!(next[0].end, 2);
        assert_eq!(next[0].style.link_new_tab, true);
        assert_eq!(next[1].start, 3);
        assert_eq!(next[1].style.link.as_deref(), Some("https://example.com"));
    }

    #[test]
    fn link_new_tab_only_beside_an_address() {
        let good =
            json!([{ "start": 0, "end": 3, "link": "https://example.com", "link_new_tab": true }]);
        assert!(parse_runs(&good, "abc").is_ok());
        let page = json!([{ "start": 0, "end": 3, "link": "page:page-1", "link_new_tab": true }]);
        assert!(
            parse_runs(&page, "abc")
                .unwrap_err()
                .contains("link_new_tab")
        );
        let format =
            parse_text_format(&json!({ "link": "https://example.com", "link_new_tab": true }))
                .unwrap();
        assert_eq!(
            format_runs("abc", &[], 0, 3, &format)[0].style.link_new_tab,
            true
        );
        let cleared = parse_text_format(&json!({ "link": null })).unwrap();
        let runs = parse_runs(&good, "abc").unwrap();
        assert!(format_runs("abc", &runs, 0, 3, &cleared).is_empty());
    }

    /// The same cases as `textRuns.test.ts`, with the answers of the TypeScript core.
    #[test]
    fn both_cores_give_the_same_answers() {
        let cases: Value = serde_json::from_str(CASES).expect("cases");
        let each = |name: &str| cases[name].as_array().expect("list").clone();
        let text = |value: &Value| value.as_str().expect("text").to_string();
        let number = |value: &Value| usize::try_from(value.as_u64().expect("number")).unwrap();
        let runs = |value: &Value| -> Vec<StyledRange> {
            serde_json::from_value(value.clone()).expect("runs")
        };
        let written = |runs: &[StyledRange]| serde_json::to_value(runs).expect("json");
        // The other side writes whole numbers without a point.
        let same = |ours: Value, theirs: &Value, case: &Value| {
            let normal = |value: &Value| runs(value);
            assert_eq!(normal(&ours), normal(theirs), "{case}");
        };

        for case in each("format") {
            let characters = text(&case["characters"]);
            let format = parse_text_format(&case["format"]).expect("format");
            let out = format_runs(
                &characters,
                &runs(&case["runs"]),
                number(&case["start"]),
                number(&case["end"]),
                &format,
            );
            same(written(&out), &case["expected"], &case);
        }
        for case in each("reconcile") {
            let out = reconcile_runs(
                &text(&case["before"]),
                &text(&case["after"]),
                &runs(&case["runs"]),
            );
            same(written(&out), &case["expected"], &case);
        }
        for case in each("tidy") {
            let out = tidy_runs(&text(&case["characters"]), runs(&case["runs"]));
            same(written(&out), &case["expected"], &case);
        }
        for case in each("links") {
            let ok = link_error(&text(&case["link"])).is_none();
            assert_eq!(ok, case["ok"].as_bool().expect("ok"), "{case}");
        }
        for case in each("invalid") {
            let error = parse_runs(&case["runs"], &text(&case["characters"]));
            assert_eq!(error.err().as_deref(), case["error"].as_str(), "{case}");
        }
    }

    /// The minimal document with a text layer of these characters and these other keys.
    fn document(extra: &Value) -> Value {
        let mut doc: Value =
            serde_json::from_str(include_str!("../fixtures/minimal.json")).unwrap();
        let node = &mut doc["manifest"]["pages"][0]["nodes"][0];
        node["kind"] = serde_json::json!("text");
        node["text"] = serde_json::json!({
            "characters": "Read the docs", "font_size": 16.0, "font_id": "inter-regular-4.0"
        });
        for (key, value) in extra.as_object().unwrap() {
            node["text"][key] = value.clone();
        }
        doc
    }

    fn written(doc: &Value) -> Value {
        let document = crate::from_json(&doc.to_string()).unwrap();
        crate::validate_strict(&document).unwrap();
        serde_json::from_str(&crate::to_json(&document).unwrap()).unwrap()
    }

    fn refused(doc: &Value) -> String {
        match crate::from_json(&doc.to_string()) {
            Ok(document) => crate::validate_strict(&document).unwrap_err().to_string(),
            Err(error) => error.to_string(),
        }
    }

    #[test]
    fn a_range_takes_a_bundled_family_by_its_name_or_by_the_id_of_a_face() {
        let base = BaseFace {
            family: "Inter".to_string(),
            weight: 400,
        };
        let face = |family: &str| {
            let style = RunStyle {
                font_family: Some(family.to_string()),
                font_weight: Some(700),
                ..RunStyle::default()
            };
            run_face(&style, &base, &[]).face
        };
        for name in ["Amiri", "amiri", "amiri-regular-1.001"] {
            assert_eq!(face(name).as_deref(), Some("amiri-regular-1.001"));
        }
        assert_eq!(
            face("Noto Sans Hebrew").as_deref(),
            Some("noto-sans-hebrew-3.001")
        );
        assert_eq!(face("Nowhere"), None);
    }

    #[test]
    fn ranges_are_kept_as_written_and_declare_the_feature() {
        let doc = document(&serde_json::json!({"runs": [
            {"start": 0, "end": 4, "font_weight": 700, "italic": false, "font_size": 20.5,
             "color": {"r": 1, "g": 2, "b": 3, "a": 4}},
            {"start": 9, "end": 13, "underline": true, "strikethrough": true,
             "link": "https://example.com/", "font_family": "Amiri"}
        ]}));
        let out = written(&doc);
        assert_eq!(
            out["manifest"]["pages"][0]["nodes"][0]["text"],
            doc["manifest"]["pages"][0]["nodes"][0]["text"]
        );
        assert_eq!(
            out["manifest"]["required_features"],
            serde_json::json!([TEXT_RUNS_FEATURE])
        );
        assert_eq!(written(&out), out);
    }

    #[test]
    fn a_text_without_ranges_keeps_its_keys() {
        for extra in [
            serde_json::json!({}),
            serde_json::json!({"runs": []}),
            serde_json::json!({"runs": 5}),
            serde_json::json!({"runs": ["a note"]}),
        ] {
            let doc = document(&extra);
            let out = written(&doc);
            assert_eq!(
                out["manifest"]["pages"][0]["nodes"][0]["text"],
                doc["manifest"]["pages"][0]["nodes"][0]["text"],
                "{extra}"
            );
            assert!(
                out["manifest"].get("required_features").is_none(),
                "{extra}"
            );
        }
    }

    #[test]
    fn a_list_that_looks_like_ranges_must_be_fully_valid() {
        let part_two = serde_json::json!({"runs": [{"start": 0, "end": 4, "shadow": true}]});
        assert!(refused(&document(&part_two)).contains("not a text style this version knows"));
        let outside = serde_json::json!({"runs": [{"start": 0, "end": 99, "underline": true}]});
        assert!(refused(&document(&outside)).contains("inside the text"));
        // In an override of the whole text too.
        let mut doc = document(&serde_json::json!({}));
        doc["manifest"]["pages"][0]["nodes"][0]["overrides"] = serde_json::json!({"text": {
            "characters": "ab", "font_size": 16.0, "font_id": "inter-regular-4.0",
            "runs": [{"start": 0, "end": 9, "underline": true}]
        }});
        let document = crate::from_json(&doc.to_string());
        let error = document.map_or_else(
            |error| Some(error.to_string()),
            |document| {
                crate::validate_strict(&document)
                    .err()
                    .map(|e| e.to_string())
            },
        );
        assert!(error.is_some_and(|error| error.contains("inside the text")));
    }
}
