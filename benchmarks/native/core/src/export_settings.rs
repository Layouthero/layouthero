//! What to export, said once and kept in the design (`export.settings.1`): rows on a layer and on an
//! export area, and presets of the document. Mirrors `exportSettings.ts`; both are tested with
//! `packages/core/src/__fixtures__/export-settings-cases.json`.
//!
//! The engine draws none of it. It keeps the rows as the JSON they are, so that a number is written
//! as it was read, and checks them here.

use serde_json::{Map, Value};

use crate::{Document, Id, Node, ValidationError};

pub const EXPORT_SETTINGS_FEATURE: &str = "export.settings.1";

/// The formats a row can name.
pub const EXPORT_ROW_FORMATS: [&str; 6] = ["png", "jpg", "webp", "avif", "svg", "pdf"];
pub const MAX_EXPORT_ROWS: usize = 10;
pub const MAX_EXPORT_PRESETS: usize = 50;
pub const MAX_EXPORT_PRESET_NAME_LENGTH: usize = 80;
/// A prefix or suffix, in characters.
pub const MAX_EXPORT_AFFIX_LENGTH: usize = 32;
const ROW_KEYS: [&str; 12] = [
    "format",
    "size",
    "quality",
    "lossless",
    "background",
    "resampling",
    "outside",
    "frame_fill",
    "svg",
    "pdf",
    "prefix",
    "suffix",
];
const SVG_KEYS: [&str; 4] = ["layer_ids", "pictures", "picture_scale", "text"];
const PDF_KEYS: [&str; 2] = ["pictures", "picture_scale"];

/// `skip_serializing_if` of [`Document::export_presets`]: an empty list is not written.
#[must_use]
pub fn no_presets(presets: &Option<Value>) -> bool {
    match presets {
        None => true,
        Some(value) => value.as_array().is_some_and(Vec::is_empty),
    }
}

#[allow(
    clippy::cast_possible_truncation,
    reason = "whole and inside the range an i64 holds"
)]
fn whole(value: &Value) -> Option<i64> {
    let number = value.as_f64()?;
    (number.fract() == 0.0 && number.abs() <= 9e15).then_some(number as i64)
}

fn only_keys<'a>(object: &'a Map<String, Value>, keys: &[&str]) -> Option<&'a String> {
    object.keys().find(|key| !keys.contains(&key.as_str()))
}

fn size_error(size: &Value) -> Option<&'static str> {
    let object = size.as_object();
    let Some(object) = object.filter(|object| only_keys(object, &["by", "value"]).is_none()) else {
        return Some("a size is { by, value }");
    };
    let value = object.get("value");
    match object.get("by").and_then(Value::as_str) {
        Some("scale") => {
            let fine = value
                .and_then(Value::as_f64)
                .is_some_and(|scale| (0.01..=64.0).contains(&scale));
            (!fine).then_some("a scale is a number from 0.01 to 64")
        }
        Some("width" | "height") => {
            let fine = value
                .and_then(whole)
                .is_some_and(|pixels| (1..=1_000_000).contains(&pixels));
            (!fine).then_some("a width or height is a whole number of pixels from 1")
        }
        _ => Some("a size is by scale, width or height"),
    }
}

fn channels(color: &Map<String, Value>) -> Option<[i64; 3]> {
    let channel = |name: &str| {
        color
            .get(name)
            .and_then(whole)
            .filter(|part| (0..=255).contains(part))
    };
    Some([channel("r")?, channel("g")?, channel("b")?])
}

fn background_error(background: &Value) -> Option<&'static str> {
    let fine = background.as_str() == Some("transparent")
        || background.as_object().is_some_and(|color| {
            only_keys(color, &["r", "g", "b"]).is_none() && channels(color).is_some()
        });
    (!fine).then_some("a background is transparent or a color with r, g and b from 0 to 255")
}

/// The SVG or PDF settings of a row: only its own format has them.
fn settings_error(settings: &Value, format: Option<&Value>, kind: &str) -> Option<String> {
    let (name, article, keys): (&str, &str, &[&str]) = if kind == "svg" {
        ("SVG", "an SVG", &SVG_KEYS)
    } else {
        ("PDF", "a PDF", &PDF_KEYS)
    };
    if format.and_then(Value::as_str) != Some(kind) {
        return Some(format!("only {article} row has {name} settings"));
    }
    let object = settings.as_object();
    let Some(object) = object.filter(|object| only_keys(object, keys).is_none()) else {
        return Some(format!("the {name} settings are {{ {} }}", keys.join(", ")));
    };
    for key in ["layer_ids", "pictures"] {
        if object.get(key).is_some_and(|value| !value.is_boolean()) {
            return Some(format!("{key} is true or false"));
        }
    }
    if object
        .get("picture_scale")
        .is_some_and(|scale| !scale.as_f64().is_some_and(|n| (1.0..=4.0).contains(&n)))
    {
        return Some("a picture scale is a number from 1 to 4".to_string());
    }
    object
        .get("text")
        .filter(|text| !matches!(text.as_str(), Some("outlines" | "text")))
        .map(|_| "the text of an SVG is outlines or text".to_string())
}

fn row_error(row: &Value) -> Option<String> {
    let Some(row) = row.as_object() else {
        return Some("a row is an object".to_string());
    };
    if let Some(unknown) = only_keys(row, &ROW_KEYS) {
        return Some(format!("a row has no field {unknown}"));
    }
    if let Some((key, _)) = row.iter().find(|(_, value)| value.is_null()) {
        return Some(format!("{key} must not be null"));
    }
    if let Some(format) = row.get("format")
        && !format
            .as_str()
            .is_some_and(|name| EXPORT_ROW_FORMATS.contains(&name))
    {
        return Some(format!(
            "this version cannot write the format {format}; it writes {}",
            EXPORT_ROW_FORMATS.join(", ")
        ));
    }
    if row.contains_key("size") && row.get("format").and_then(Value::as_str) == Some("svg") {
        return Some("an SVG row has no size".to_string());
    }
    if let Some(problem) = row.get("size").and_then(size_error) {
        return Some(problem.to_string());
    }
    if let Some(quality) = row.get("quality")
        && !whole(quality).is_some_and(|value| (1..=100).contains(&value))
    {
        return Some("a quality is a whole number from 1 to 100".to_string());
    }
    for key in ["lossless", "outside", "frame_fill"] {
        if row.get(key).is_some_and(|value| !value.is_boolean()) {
            return Some(format!("{key} is true or false"));
        }
    }
    for kind in ["svg", "pdf"] {
        let found = row.get(kind);
        if let Some(problem) = found.and_then(|it| settings_error(it, row.get("format"), kind)) {
            return Some(problem);
        }
    }
    if let Some(resampling) = row.get("resampling")
        && !matches!(resampling.as_str(), Some("smooth" | "sharp" | "pixels"))
    {
        return Some("a resampling is smooth, sharp or pixels".to_string());
    }
    if let Some(background) = row.get("background") {
        if let Some(problem) = background_error(background) {
            return Some(problem.to_string());
        }
        if background.as_str() == Some("transparent")
            && row.get("format").and_then(Value::as_str) == Some("jpg")
        {
            return Some("JPG cannot be transparent".to_string());
        }
    }
    for key in ["prefix", "suffix"] {
        if let Some(value) = row.get(key)
            && value
                .as_str()
                .is_none_or(|text| text.chars().count() > MAX_EXPORT_AFFIX_LENGTH)
        {
            return Some(format!(
                "a {key} is a text of at most {MAX_EXPORT_AFFIX_LENGTH} characters"
            ));
        }
    }
    None
}

/// Why `rows` is not a list a layer, an area or a preset can keep; `None` when it is.
#[must_use]
pub fn export_rows_error(rows: &Value, context: &str) -> Option<String> {
    let Some(list) = rows
        .as_array()
        .filter(|list| (1..=MAX_EXPORT_ROWS).contains(&list.len()))
    else {
        return Some(format!(
            "{context} is a list of 1 to {MAX_EXPORT_ROWS} rows"
        ));
    };
    list.iter()
        .enumerate()
        .find_map(|(at, row)| row_error(row).map(|why| format!("{context}[{at}]: {why}")))
}

#[must_use]
pub fn export_presets_error(presets: &Value) -> Option<String> {
    let context = "export_presets";
    let Some(list) = presets
        .as_array()
        .filter(|list| list.len() <= MAX_EXPORT_PRESETS)
    else {
        return Some(format!(
            "{context} is a list of at most {MAX_EXPORT_PRESETS} presets"
        ));
    };
    let mut seen = std::collections::HashSet::new();
    for (at, preset) in list.iter().enumerate() {
        let place = format!("{context}[{at}]");
        let Some(preset) = preset
            .as_object()
            .filter(|preset| only_keys(preset, &["id", "name", "rows"]).is_none())
        else {
            return Some(format!("{place} is {{ id, name, rows }}"));
        };
        let Some(id) = preset
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| Id::parse(id).is_ok())
        else {
            return Some(format!("{place}.id is not valid"));
        };
        if !seen.insert(id) {
            return Some(format!("{place}.id {id} is used twice"));
        }
        let named = preset
            .get("name")
            .and_then(Value::as_str)
            .is_some_and(|name| {
                !name.trim().is_empty() && name.chars().count() <= MAX_EXPORT_PRESET_NAME_LENGTH
            });
        if !named {
            return Some(format!(
                "{place}.name is a text of 1 to {MAX_EXPORT_PRESET_NAME_LENGTH} characters"
            ));
        }
        let rows = preset.get("rows").unwrap_or(&Value::Null);
        if let Some(why) = export_rows_error(rows, &format!("{place}.rows")) {
            return Some(why);
        }
    }
    None
}

/// Takes the usual values out of the SVG or PDF settings of a row; false when nothing is left.
fn changed_settings(settings: &mut Value) -> bool {
    let Some(object) = settings.as_object_mut() else {
        return true;
    };
    object.retain(|key, value| match key.as_str() {
        "layer_ids" => value.as_bool() == Some(true),
        "pictures" => value.as_bool() == Some(false),
        "picture_scale" => value.as_f64() != Some(2.0),
        "text" => value.as_str() != Some("outlines"),
        _ => true,
    });
    !object.is_empty()
}

/// The row as a file keeps it: only what differs from the default. The row is valid.
fn normalized_row(row: &Value) -> Value {
    let mut row = row.as_object().cloned().unwrap_or_default();
    let format = row
        .get("format")
        .and_then(Value::as_str)
        .unwrap_or("png")
        .to_string();
    row.retain(|key, value| match key.as_str() {
        "format" => format != "png",
        "size" => {
            value.get("by").and_then(Value::as_str) != Some("scale")
                || value.get("value").and_then(Value::as_f64) != Some(1.0)
        }
        "quality" => whole(value) != Some(90),
        "lossless" => value.as_bool() == Some(true),
        "outside" | "frame_fill" => value.as_bool() == Some(false),
        "resampling" => value.as_str() != Some("smooth"),
        "background" => {
            if format == "jpg" {
                value.as_object().and_then(channels) != Some([255, 255, 255])
            } else {
                value.as_str() != Some("transparent")
            }
        }
        "svg" | "pdf" => changed_settings(value),
        "prefix" | "suffix" => value.as_str() != Some(""),
        _ => true,
    });
    Value::Object(row)
}

/// Valid rows as a file keeps them.
#[must_use]
pub fn normalized_export_rows(rows: &Value) -> Value {
    Value::Array(
        rows.as_array()
            .map_or_else(Vec::new, |list| list.iter().map(normalized_row).collect()),
    )
}

/// Valid presets as a file keeps them.
#[must_use]
pub fn normalized_export_presets(presets: &Value) -> Value {
    let mut presets = presets.as_array().cloned().unwrap_or_default();
    for preset in &mut presets {
        let Some(preset) = preset.as_object_mut() else {
            continue;
        };
        if let Some(name) = preset.get("name").and_then(Value::as_str) {
            let name = name.trim().to_string();
            preset.insert("name".to_string(), Value::String(name));
        }
        if let Some(rows) = preset.get("rows") {
            let rows = normalized_export_rows(rows);
            preset.insert("rows".to_string(), rows);
        }
    }
    Value::Array(presets)
}

/// The rows of one layer.
///
/// # Errors
/// [`ValidationError::InvalidFormat`] naming the layer and what is wrong.
pub(crate) fn validate_node_rows(node: &Node) -> Result<(), ValidationError> {
    let Some(rows) = &node.export_settings else {
        return Ok(());
    };
    match export_rows_error(rows, "export_settings") {
        Some(why) => Err(ValidationError::InvalidFormat(format!(
            "node {}: {why}",
            node.id
        ))),
        None => Ok(()),
    }
}

/// Whether the document keeps presets, or rows on an export area.
#[must_use]
pub(crate) fn document_uses_export_settings(document: &Document) -> bool {
    !no_presets(&document.export_presets)
        || document
            .manifest
            .pages
            .iter()
            .flat_map(|page| page.export_areas.iter())
            .any(|area| area.export_settings.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cases(group: &str) -> Vec<Value> {
        let all: Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/export-settings-cases.json"
        ))
        .unwrap();
        all[group].as_array().unwrap().clone()
    }

    fn check(case: &Value, found: Option<String>, written: impl FnOnce() -> Value, input: &str) {
        let name = case["name"].as_str().unwrap();
        if let Some(error) = case.get("error").and_then(Value::as_str) {
            let found = found.unwrap_or_default();
            assert!(found.contains(error), "{name}: {found}");
        } else {
            assert_eq!(found, None, "{name}");
            let expected = case.get("written").unwrap_or(&case[input]);
            assert_eq!(&written(), expected, "{name}");
        }
    }

    #[test]
    fn rows_are_checked_and_written_as_the_shared_cases_say() {
        for case in cases("rows") {
            let rows = &case["rows"];
            let found = export_rows_error(rows, "export_settings");
            check(&case, found, || normalized_export_rows(rows), "rows");
        }
    }

    #[test]
    fn presets_are_checked_and_written_as_the_shared_cases_say() {
        for case in cases("presets") {
            let presets = &case["presets"];
            let found = export_presets_error(presets);
            check(
                &case,
                found,
                || normalized_export_presets(presets),
                "presets",
            );
        }
    }
}
