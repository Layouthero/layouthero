//! Custom files written beside exported pages (`site.files.1`): `manifest.site.files`.
//! One set of checks, run by `site-files-cases.json` in both cores. Mirrors `siteFiles.ts`.

use crate::site_search::RESERVED_WEB_PATHS;
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};

pub const SITE_FILES_FEATURE: &str = "site.files.1";
pub const MAX_SITE_FILES: usize = 20;
pub const MAX_SITE_FILE_PATH_CHARS: usize = 200;
pub const MAX_SITE_FILE_PARTS: usize = 4;
pub const MAX_SITE_FILE_BYTES: usize = 256 * 1024;
pub const MAX_SITE_FILES_TOTAL_BYTES: usize = 1024 * 1024;

/// Strips a leading UTF-8 byte order mark (`U+FEFF`) when present.
#[must_use]
pub fn without_leading_bom(text: &str) -> &str {
    text.strip_prefix('\u{FEFF}').unwrap_or(text)
}

fn reserved_extensions(stem: &str) -> &'static [&'static str] {
    match stem {
        "manifest" | "package" | "tsconfig" => &["json"],
        "styles" | "tailwind" => &["css"],
        "tokens" => &["css", "ts", "json"],
        "vite.config" => &["ts", "js", "mts", "mjs"],
        "readme" | "mapping" => &["md"],
        _ => &[],
    }
}

/// Whether `path` (case-insensitive) collides with a fixed file or folder written by the website exporters.
#[must_use]
pub fn reserved_site_file_path(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    let first = lower.split('/').next().unwrap_or("");
    if first == "icons"
        || RESERVED_WEB_PATHS
            .iter()
            .any(|stem| (*stem == "assets" || *stem == "fonts") && *stem == first)
    {
        return true;
    }
    if first == "icon.png" {
        return true;
    }
    // Your own robots.txt or sitemap.xml may stand there, but not as a folder.
    if first != lower && (first == "robots.txt" || first == "sitemap.xml") {
        return true;
    }
    RESERVED_WEB_PATHS.iter().any(|stem| {
        reserved_extensions(stem)
            .iter()
            .any(|ext| format!("{stem}.{ext}") == first)
    })
}

fn windows_device_name(base: &str) -> bool {
    let lower = base.to_ascii_lowercase();
    let device_number = |prefix: &str| -> bool {
        lower.strip_prefix(prefix).is_some_and(|rest| {
            rest.len() == 1
                && rest
                    .chars()
                    .next()
                    .is_some_and(|c| c.is_ascii_digit() && c != '0')
        })
    };
    matches!(lower.as_str(), "con" | "prn" | "aux" | "nul")
        || device_number("com")
        || device_number("lpt")
}

/// What is said about two paths that need one name as a file and as a folder (`a` and `a/b.txt`).
#[must_use]
pub fn site_file_folder_error(paths: &[&str], context: &str) -> Option<String> {
    let files: HashMap<String, &str> = paths
        .iter()
        .map(|path| (path.to_ascii_lowercase(), *path))
        .collect();
    for path in paths {
        let lower = path.to_ascii_lowercase();
        for (at, _) in lower.match_indices('/') {
            if let Some(file) = files.get(&lower[..at]) {
                return Some(format!(
                    "{context} paths '{file}' and '{path}' need one name as a file and as a folder"
                ));
            }
        }
    }
    None
}

/// Why `value` is not a valid custom site file path; `None` when it is.
#[must_use]
pub fn site_file_path_error(value: &Value, context: &str) -> Option<String> {
    let Some(path) = value.as_str() else {
        return Some(format!("{context} must be a non-empty string"));
    };
    if path.is_empty() {
        return Some(format!("{context} must be a non-empty string"));
    }
    if path.chars().count() > MAX_SITE_FILE_PATH_CHARS {
        return Some(format!(
            "{context} can have at most {MAX_SITE_FILE_PATH_CHARS} characters"
        ));
    }
    if path.starts_with('/') || path.ends_with('/') {
        return Some(format!("{context} cannot start or end with '/'"));
    }
    let parts: Vec<&str> = path.split('/').collect();
    if parts.iter().any(|part| part.is_empty()) {
        return Some(format!("{context} cannot have an empty part"));
    }
    if parts.len() > MAX_SITE_FILE_PARTS {
        return Some(format!(
            "{context} can have at most {MAX_SITE_FILE_PARTS} parts"
        ));
    }
    for part in parts {
        if !part
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        {
            return Some(format!(
                "{context} may hold only letters, digits, '.', '_' and '-'"
            ));
        }
        if part == "." || part == ".." {
            return Some(format!("{context} cannot have a '.' or '..' part"));
        }
        if part.ends_with('.') {
            return Some(format!("{context} cannot have a part ending in '.'"));
        }
        let base = match part.split_once('.') {
            Some((prefix, _)) => prefix,
            None => part,
        };
        if windows_device_name(base) {
            return Some(format!("{context} has a Windows device name"));
        }
    }
    if reserved_site_file_path(path) {
        return Some(format!(
            "{context} '{path}' is a name the export writes itself"
        ));
    }
    None
}

/// Why `value` is not valid custom site file text; `None` when it is.
#[must_use]
pub fn site_file_text_error(value: &Value, context: &str) -> Option<String> {
    let Some(text) = value.as_str() else {
        return Some(format!("{context} must be a string"));
    };
    if text
        .chars()
        .any(|c| c.is_control() && !matches!(c, '\t' | '\n' | '\r'))
    {
        return Some(format!("{context} cannot have NUL or control characters"));
    }
    let clean = without_leading_bom(text);
    if clean.len() > MAX_SITE_FILE_BYTES {
        return Some(format!(
            "{context} can have at most {MAX_SITE_FILE_BYTES} bytes"
        ));
    }
    None
}

/// Why `value` is not a valid `manifest.site.files` array; `None` when it can be one.
#[must_use]
pub fn site_files_error(value: &Value, context: &str) -> Option<String> {
    let Some(items) = value.as_array() else {
        return Some(format!("{context} must be an array"));
    };
    if items.len() > MAX_SITE_FILES {
        return Some(format!("{context} can have at most {MAX_SITE_FILES} files"));
    }
    let mut seen: HashSet<String> = HashSet::new();
    let mut total_bytes: usize = 0;
    for (index, item) in items.iter().enumerate() {
        let item_context = format!("{context}[{index}]");
        let Some(record) = item.as_object() else {
            return Some(format!("{item_context} must be an object"));
        };
        for key in record.keys() {
            if !matches!(key.as_str(), "path" | "text") {
                return Some(format!("{item_context}.{key} is not a key of a site file"));
            }
        }
        let path_val = record.get("path").unwrap_or(&Value::Null);
        if let Some(err) = site_file_path_error(path_val, &format!("{item_context}.path")) {
            return Some(err);
        }
        let path = path_val.as_str().unwrap();
        let lower = path.to_ascii_lowercase();
        if !seen.insert(lower) {
            return Some(format!("{context} has duplicate path '{path}'"));
        }
        let text_val = record.get("text").unwrap_or(&Value::Null);
        if let Some(err) = site_file_text_error(text_val, &format!("{item_context}.text")) {
            return Some(err);
        }
        let clean = without_leading_bom(text_val.as_str().unwrap());
        total_bytes = total_bytes.saturating_add(clean.len());
        if total_bytes > MAX_SITE_FILES_TOTAL_BYTES {
            return Some(format!(
                "{context} can have at most {MAX_SITE_FILES_TOTAL_BYTES} bytes in total"
            ));
        }
    }
    let paths: Vec<&str> = items
        .iter()
        .filter_map(|item| item.get("path").and_then(Value::as_str))
        .collect();
    site_file_folder_error(&paths, context)
}

/// Site files in canonical sorted path order (case-insensitive); BOM stripped; `None` when empty.
#[must_use]
pub fn normalized_site_files(value: &Value) -> Option<Vec<Value>> {
    let items = value.as_array()?;
    let mut entries: Vec<(String, String)> = items
        .iter()
        .filter_map(|item| {
            let record = item.as_object()?;
            let path = record.get("path")?.as_str()?.to_string();
            let text = without_leading_bom(record.get("text")?.as_str()?).to_string();
            Some((path, text))
        })
        .collect();
    if entries.is_empty() {
        return None;
    }
    entries.sort_by(|a, b| a.0.to_ascii_lowercase().cmp(&b.0.to_ascii_lowercase()));
    Some(
        entries
            .into_iter()
            .map(|(path, text)| {
                let mut map = Map::new();
                map.insert("path".to_string(), Value::String(path));
                map.insert("text".to_string(), Value::String(text));
                Value::Object(map)
            })
            .collect(),
    )
}

/// Whether a document stores any custom site files (`site.files.1`).
#[must_use]
pub fn document_uses_site_files(document: &crate::Document) -> bool {
    document
        .manifest
        .site
        .as_ref()
        .and_then(Value::as_object)
        .and_then(|site| site.get("files"))
        .and_then(Value::as_array)
        .is_some_and(|files| !files.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::site_search::site_shape_error;

    #[test]
    fn the_shared_site_files_validation_cases() {
        let cases: Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/site-files-cases.json"
        ))
        .unwrap();
        for case in cases["validation"].as_array().unwrap() {
            let kind = case["kind"].as_str().unwrap();
            let input = &case["input"];
            let context = case["context"].as_str().unwrap_or("site.files");
            let error = match kind {
                "path" => site_file_path_error(input, context),
                "text" => site_file_text_error(input, context),
                "files" => site_files_error(input, context),
                "site" => site_shape_error(input, context),
                _ => panic!("unknown validation case kind {kind}"),
            };
            match case["ok"].as_bool().unwrap() {
                true => assert!(error.is_none(), "{kind} {input}: {error:?}"),
                false => assert_eq!(error.as_deref(), case["error"].as_str(), "{kind} {input}"),
            }
        }
    }
}
