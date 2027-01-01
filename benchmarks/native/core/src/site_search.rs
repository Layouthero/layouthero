//! Search and sharing fields (`site.search.1`): `manifest.site` and `page.web`.
//! One set of checks, run by `site-search-cases.json` in both cores. Mirrors `siteSearch.ts`.

use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::collections::HashSet;

pub const SITE_SEARCH_FEATURE: &str = "site.search.1";
pub const MAX_SITE_URL_CHARS: usize = 200;
pub const MAX_WEB_PATH_CHARS: usize = 60;
pub const MAX_WEB_TITLE_CHARS: usize = 120;
pub const MAX_WEB_DESCRIPTION_CHARS: usize = 320;

fn forbidden(c: char) -> bool {
    c.is_whitespace() || c.is_control() || c == '\\'
}

/// Why `url` is not a site address; `None` when it is. A trailing slash is stored away.
#[must_use]
pub fn site_url_error(url: &Value, context: &str) -> Option<String> {
    let Some(url) = url.as_str() else {
        return Some(format!("{context} must be a non-empty string"));
    };
    if url.is_empty() {
        return Some(format!("{context} must be a non-empty string"));
    }
    if url.chars().count() > MAX_SITE_URL_CHARS {
        return Some(format!(
            "{context} can have at most {MAX_SITE_URL_CHARS} characters"
        ));
    }
    if url.chars().any(forbidden) {
        return Some(format!(
            "{context} cannot have spaces, controls or a backslash"
        ));
    }
    if !url.starts_with("https://") {
        return Some(format!("{context} must start with https://"));
    }
    if url.contains('?') || url.contains('#') {
        return Some(format!("{context} cannot have a query or a hash"));
    }
    let rest = &url["https://".len()..];
    let (authority, folder) = match rest.split_once('/') {
        Some((authority, folder)) => (authority, Some(folder)),
        None => (rest, None),
    };
    if authority.is_empty() {
        return Some(format!("{context} needs a host"));
    }
    if authority.contains('@') {
        return Some(format!("{context} cannot have a user or password"));
    }
    let (host, port) = match authority.split_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (authority, None),
    };
    if let Some(port) = port {
        let ok = !port.contains(':')
            && !port.is_empty()
            && port.chars().all(|c| c.is_ascii_digit())
            && port
                .parse::<u32>()
                .is_ok_and(|number| (1..=65535).contains(&number));
        if !ok {
            return Some(format!("{context} has an invalid port"));
        }
    }
    if host.is_empty()
        || !host.chars().all(|c| {
            c.is_ascii_alphanumeric()
                || matches!(c, '-' | '.')
                || (!c.is_ascii() && !c.is_whitespace() && !c.is_control())
        })
    {
        return Some(format!("{context} has an invalid host"));
    }
    if host
        .split('.')
        .any(|part| part.is_empty() || part.starts_with('-') || part.ends_with('-'))
    {
        return Some(format!("{context} has an invalid host"));
    }
    if let Some(folder) = folder
        .map(|folder| folder.trim_end_matches('/'))
        .filter(|folder| !folder.is_empty())
    {
        for part in folder.split('/') {
            if part.is_empty() {
                return Some(format!("{context} has an empty part in the folder"));
            }
            if part == "." || part == ".." {
                return Some(format!("{context} has a dot part in the folder"));
            }
            if part
                .chars()
                .any(|c| matches!(c, '"' | '<' | '>' | '^' | '{' | '|' | '}' | '`'))
            {
                return Some(format!("{context} has an invalid character in the folder"));
            }
            let mut rest = part;
            while let Some(at) = rest.find('%') {
                let after = &rest[at + 1..];
                let ok =
                    after.len() >= 2 && after.as_bytes()[..2].iter().all(u8::is_ascii_hexdigit);
                if !ok {
                    return Some(format!("{context} has an invalid percent escape"));
                }
                rest = &after[2..];
            }
        }
    }
    None
}

/// The address as stored: without slashes at the end.
#[must_use]
pub fn normalized_site_url(url: &str) -> String {
    url.trim_end_matches('/').to_string()
}

/// Why `value` is not a site record; `None` when it can be one.
#[must_use]
pub fn site_shape_error(value: &Value, context: &str) -> Option<String> {
    let Some(record) = value.as_object() else {
        return Some(format!("{context} must be an object"));
    };
    for key in record.keys() {
        if !matches!(key.as_str(), "url" | "icon" | "hidden" | "files") {
            return Some(format!("{context}.{key} is not a key of a site record"));
        }
    }
    if let Some(err) = record
        .get("url")
        .and_then(|url| site_url_error(url, &format!("{context}.url")))
    {
        return Some(err);
    }
    if let Some(icon) = record.get("icon") {
        let Some(icon) = icon.as_object() else {
            return Some(format!("{context}.icon must be an object"));
        };
        for key in icon.keys() {
            if key != "asset_ref" {
                return Some(format!("{context}.icon.{key} is not a key of an icon"));
            }
        }
        let ok = icon
            .get("asset_ref")
            .is_some_and(|v| v.as_str().is_some_and(|s| !s.is_empty()));
        if !ok {
            return Some(format!(
                "{context}.icon.asset_ref must be a non-empty string"
            ));
        }
    }
    if record
        .get("hidden")
        .is_some_and(|hidden| hidden != &json!(true))
    {
        return Some(format!("{context}.hidden is only true"));
    }
    if let Some(files) = record.get("files") {
        if let Some(err) = crate::site_files::site_files_error(files, &format!("{context}.files")) {
            return Some(err);
        }
    }
    None
}

/// The record as stored: keys in one order, `hidden` only when true; `None` when empty.
#[must_use]
pub fn normalized_site(value: &Value) -> Option<Value> {
    let record = value.as_object()?;
    let mut out = Map::new();
    if let Some(Value::String(url)) = record.get("url") {
        out.insert("url".to_string(), Value::String(normalized_site_url(url)));
    }
    if let Some(Value::Object(icon)) = record.get("icon") {
        if let Some(Value::String(asset_ref)) = icon.get("asset_ref") {
            out.insert("icon".to_string(), json!({ "asset_ref": asset_ref }));
        }
    }
    if record.get("hidden") == Some(&json!(true)) {
        out.insert("hidden".to_string(), json!(true));
    }
    if let Some(files) = record
        .get("files")
        .and_then(crate::site_files::normalized_site_files)
    {
        out.insert("files".to_string(), Value::Array(files));
    }
    if out.is_empty() {
        None
    } else {
        Some(Value::Object(out))
    }
}

/// Why `value` is not a path shape; `None` when it is. Uniqueness and reserved names need the document.
#[must_use]
pub fn web_path_shape_error(value: &Value, context: &str) -> Option<String> {
    let Some(value) = value.as_str() else {
        return Some(format!("{context} must be a non-empty string"));
    };
    if value.is_empty() {
        return Some(format!("{context} must be a non-empty string"));
    }
    if value.chars().count() > MAX_WEB_PATH_CHARS {
        return Some(format!(
            "{context} can have at most {MAX_WEB_PATH_CHARS} characters"
        ));
    }
    if !value
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        return Some(format!(
            "{context} may hold only letters, digits, '.', '_' and '-'"
        ));
    }
    if value == ".." || value.starts_with('.') {
        return Some(format!("{context} cannot be '..' or start with '.'"));
    }
    let lower = value.to_ascii_lowercase();
    let device_number = |prefix: &str| -> bool {
        lower.strip_prefix(prefix).is_some_and(|rest| {
            rest.len() == 1
                && rest
                    .chars()
                    .next()
                    .is_some_and(|c| c.is_ascii_digit() && c != '0')
        })
    };
    if matches!(lower.as_str(), "con" | "prn" | "aux" | "nul")
        || device_number("com")
        || device_number("lpt")
    {
        return Some(format!("{context} is a Windows device name"));
    }
    if matches!(
        lower.rsplit_once('.').map(|(_, ext)| ext),
        Some("html" | "htm")
    ) {
        return Some(format!(
            "{context} cannot end in .html or .htm: write the name without .html"
        ));
    }
    if value.ends_with('.') {
        return Some(format!("{context} cannot end in '.'"));
    }
    None
}

/// Names the export writes itself, so a page path may not take them (case aside).
pub const RESERVED_WEB_PATHS: &[&str] = &[
    "assets",
    "fonts",
    "manifest",
    "styles",
    "tailwind",
    "tokens",
    "package",
    "vite.config",
    "tsconfig",
    "sitemap",
    "robots",
    "readme",
    "mapping",
];

/// Whether `path` is a name the export writes itself. `index` is decided by page order, not here.
#[must_use]
pub fn reserved_web_path(path: &str) -> bool {
    RESERVED_WEB_PATHS
        .iter()
        .any(|reserved| reserved.eq_ignore_ascii_case(path))
}

/// Why `value` is not a page web record; `None` when it can be one.
#[must_use]
pub fn page_web_shape_error(value: &Value, context: &str) -> Option<String> {
    let Some(record) = value.as_object() else {
        return Some(format!("{context} must be an object"));
    };
    for key in record.keys() {
        if !matches!(
            key.as_str(),
            "path" | "title" | "description" | "image" | "hidden"
        ) {
            return Some(format!("{context}.{key} is not a key of a page web record"));
        }
    }
    if let Some(err) = record
        .get("path")
        .and_then(|path| web_path_shape_error(path, &format!("{context}.path")))
    {
        return Some(err);
    }
    for (key, max) in [
        ("title", MAX_WEB_TITLE_CHARS),
        ("description", MAX_WEB_DESCRIPTION_CHARS),
    ] {
        if let Some(text) = record.get(key) {
            let Some(text) = text.as_str() else {
                return Some(format!(
                    "{context}.{key} must be a string of at most {max} characters"
                ));
            };
            if text.chars().any(char::is_control) {
                return Some(format!("{context}.{key} cannot have control characters"));
            }
            if text.trim().chars().count() > max {
                return Some(format!(
                    "{context}.{key} must be a string of at most {max} characters"
                ));
            }
        }
    }
    if let Some(image) = record.get("image") {
        let Some(image) = image.as_object() else {
            return Some(format!("{context}.image must be an object"));
        };
        let has_asset = image
            .get("asset_ref")
            .is_some_and(|v| v.as_str().is_some_and(|s| !s.is_empty()));
        let has_node = image
            .get("node_id")
            .is_some_and(|v| v.as_str().is_some_and(|s| !s.is_empty()));
        if image.len() != 1 || has_asset == has_node {
            return Some(format!(
                "{context}.image holds exactly one of asset_ref and node_id"
            ));
        }
        if image
            .keys()
            .any(|key| key != "asset_ref" && key != "node_id")
        {
            return Some(format!("{context}.image holds an unknown key"));
        }
    }
    if record
        .get("hidden")
        .is_some_and(|hidden| hidden != &json!(true))
    {
        return Some(format!("{context}.hidden is only true"));
    }
    None
}

/// The record as stored: keys in one order, `hidden` only when true; `None` when empty.
#[must_use]
pub fn normalized_page_web(value: &Value) -> Option<Value> {
    let record = value.as_object()?;
    let mut out = Map::new();
    if let Some(Value::String(path)) = record.get("path") {
        out.insert("path".to_string(), Value::String(path.clone()));
    }
    for key in ["title", "description"] {
        if let Some(Value::String(text)) = record.get(key) {
            let trimmed = text.trim();
            if !trimmed.is_empty() {
                out.insert(key.to_string(), Value::String(trimmed.to_string()));
            }
        }
    }
    if let Some(Value::Object(image)) = record.get("image") {
        if let Some(Value::String(asset_ref)) = image.get("asset_ref") {
            out.insert("image".to_string(), json!({ "asset_ref": asset_ref }));
        } else if let Some(Value::String(node_id)) = image.get("node_id") {
            out.insert("image".to_string(), json!({ "node_id": node_id }));
        }
    }
    if record.get("hidden") == Some(&json!(true)) {
        out.insert("hidden".to_string(), json!(true));
    }
    if out.is_empty() {
        None
    } else {
        Some(Value::Object(out))
    }
}

/// [`crate::Manifest::site`] as read from a file or a command.
///
/// # Errors
/// Returns a serde error when the record is not an object or fails the `site.search.1` shape checks.
pub fn deserialize_site<'de, D>(deserializer: D) -> Result<Option<Value>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    if value.is_null() {
        return Ok(None);
    }
    if let Some(err) = site_shape_error(&value, "manifest.site") {
        return Err(serde::de::Error::custom(err));
    }
    Ok(normalized_site(&value))
}

/// [`crate::Page::web`] as read from a file or a command.
///
/// # Errors
/// Returns a serde error when the record is not an object or fails the `site.search.1` shape checks.
pub fn deserialize_page_web<'de, D>(deserializer: D) -> Result<Option<Value>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    if value.is_null() {
        return Ok(None);
    }
    if let Some(err) = page_web_shape_error(&value, "web") {
        return Err(serde::de::Error::custom(err));
    }
    Ok(normalized_page_web(&value))
}

/// Whether a document needs the feature: a stored site record, or a stored page web record.
#[must_use]
pub fn document_uses_site_search(document: &crate::Document) -> bool {
    let site_used = document
        .manifest
        .site
        .as_ref()
        .and_then(Value::as_object)
        .is_some_and(|site| {
            site.contains_key("url")
                || site.contains_key("icon")
                || site.get("hidden") == Some(&json!(true))
        });
    site_used
        || document
            .manifest
            .pages
            .iter()
            .any(|page| page.web.is_some())
}

// The file names of a website, one per page: `index` for the first, the slug of the name for
// the others, `-2`, `-3` for repeats. Mirrors `defaultPagePaths` in `siteSearch.ts`.

fn fold_letter(c: char) -> Option<&'static str> {
    Some(match c {
        'ł' => "l",
        'đ' => "d",
        'ø' => "o",
        'ß' => "ss",
        'æ' => "ae",
        'œ' => "oe",
        'ı' => "i",
        'þ' => "th",
        'ð' => "d",
        _ => return None,
    })
}

/// Plain lower-case letters, digits and dashes; empty when the text has none of them.
#[must_use]
pub fn slug_of(text: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for c in text.chars().flat_map(|c| c.to_lowercase()) {
        if c.is_ascii_alphanumeric() {
            out.push(c);
            last_dash = false;
        } else if let Some(folded) = fold_letter(c) {
            out.push_str(folded);
            last_dash = false;
        } else if let Some(base) = strip_diacritic(c) {
            out.push(base);
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    let chars: Vec<char> = out.chars().take(60).collect();
    chars.into_iter().collect()
}

fn strip_diacritic(c: char) -> Option<char> {
    // Precomposed Latin-1 and Latin Extended-A letters: the base letter, by range.
    Some(match c {
        'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'ā' | 'ă' | 'ą' | 'ǎ' | 'ȁ' | 'ȃ' => 'a',
        'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ĕ' | 'ė' | 'ę' | 'ě' | 'ȅ' | 'ȇ' => 'e',
        'ì' | 'í' | 'î' | 'ï' | 'ĩ' | 'ī' | 'ĭ' | 'į' | 'ı' | 'ǐ' | 'ȉ' | 'ȋ' => 'i',
        'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' | 'ō' | 'ŏ' | 'ő' | 'ǒ' | 'ȍ' | 'ȏ' | 'ȑ' | 'ȓ' => {
            'o'
        }
        'ù' | 'ú' | 'û' | 'ü' | 'ũ' | 'ū' | 'ŭ' | 'ů' | 'ű' | 'ų' | 'ǔ' | 'ȕ' | 'ȗ' | 'ǖ' | 'ǘ'
        | 'ǚ' | 'ǜ' => 'u',
        'ý' | 'ÿ' | 'ŷ' | 'ỳ' | 'ỵ' | 'ỷ' | 'ỹ' => 'y',
        'ñ' | 'ń' | 'ņ' | 'ň' | 'ŉ' => 'n',
        'č' | 'ć' | 'ĉ' | 'ċ' => 'c',
        'š' | 'ś' | 'ŝ' | 'ş' | 'ș' => 's',
        'ž' | 'ź' | 'ż' => 'z',
        'ŕ' | 'ř' => 'r',
        'ď' | 'đ' => 'd',
        'ĝ' | 'ġ' | 'ģ' | 'ğ' | 'ǥ' => 'g',
        'ħ' | 'ȟ' => 'h',
        'ĵ' | 'ķ' | 'ĸ' => 'j',
        'ĺ' | 'ļ' | 'ľ' | 'ŀ' | 'ł' => 'l',
        'ţ' | 'ț' => 't',
        'ŵ' => 'w',
        _ => return None,
    })
}

/// The name of the n-th file: the slug of its title, or `kind-n` when the title has no letters for one.
#[must_use]
pub fn file_slug(text: &str, kind: &str, n: usize) -> String {
    let name = slug_of(text);
    if name.is_empty() {
        return format!("{kind}-{n}");
    }
    let lower = name.to_ascii_lowercase();
    let numeric_suffix = |prefix: &str| -> bool {
        lower.len() > prefix.len()
            && lower.starts_with(prefix)
            && lower[prefix.len()..].chars().all(|c| c.is_ascii_digit())
    };
    let reserved = matches!(lower.as_str(), "con" | "prn" | "aux" | "nul")
        || numeric_suffix("com")
        || numeric_suffix("lpt");
    if reserved {
        format!("{kind}-{name}")
    } else {
        name
    }
}

fn stored_path(page: &crate::Page) -> Option<&str> {
    page.web
        .as_ref()
        .and_then(Value::as_object)
        .and_then(|web| web.get("path"))
        .and_then(Value::as_str)
}

/// The path of every page, in page order. The paths that are set are taken first, without regard
/// to case; the others get the slug of their name, or `index` for the first page, made free with
/// `-2`, `-3` for repeats. A name that gives a reserved name, or `index` on a later page, gets a
/// `-page` suffix. Mirrors `assignPagePaths` in `siteSearch.ts`.
#[must_use]
pub fn assign_page_paths(pages: &[crate::Page]) -> Vec<String> {
    let mut taken: HashSet<String> = pages
        .iter()
        .filter_map(stored_path)
        .map(str::to_ascii_lowercase)
        .collect();
    pages
        .iter()
        .enumerate()
        .map(|(index, page)| {
            if let Some(path) = stored_path(page) {
                return path.to_string();
            }
            let mut base = if index == 0 {
                "index".to_string()
            } else {
                file_slug(&page.name, "page", index + 1)
            };
            if index != 0 && (reserved_web_path(&base) || base.eq_ignore_ascii_case("index")) {
                base = format!("{base}-page");
            }
            let mut slug = base.clone();
            let mut n = 2;
            while taken.contains(&slug.to_ascii_lowercase()) {
                slug = format!("{base}-{n}");
                n += 1;
            }
            taken.insert(slug.to_ascii_lowercase());
            slug
        })
        .collect()
}

/// Why a set of assigned paths cannot stand, in the same words `SetPageWeb` uses; `None` when they can.
#[must_use]
pub fn page_paths_error(paths: &[String], pages: &[crate::Page]) -> Option<String> {
    for (index, path) in paths.iter().enumerate() {
        if let Some(err) = web_path_shape_error(&json!(path), "web.path") {
            return Some(err);
        }
        if reserved_web_path(path) {
            return Some(format!(
                "web.path '{path}' is a name the export writes itself"
            ));
        }
        if path.eq_ignore_ascii_case("index") && index != 0 {
            return Some("web.path 'index' belongs to the first page".to_string());
        }
        if let Some(clash) = paths[..index]
            .iter()
            .position(|earlier| earlier.eq_ignore_ascii_case(path))
        {
            return Some(format!(
                "web.path '{path}' is already used by page {}",
                pages[clash].name
            ));
        }
    }
    if let Some(first) = paths
        .first()
        .filter(|first| !first.eq_ignore_ascii_case("index"))
    {
        return Some(format!(
            "web.path '{first}' is not 'index': the first page must use 'index'"
        ));
    }
    None
}

/// The path of every page as the export writes it, in page order, with no paths set yet.
#[must_use]
pub fn default_page_paths(pages: &[crate::Page]) -> Vec<String> {
    assign_page_paths(pages)
}

fn set_stored_path(page: &mut crate::Page, path: &str) {
    let mut web = page
        .web
        .as_ref()
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    web.insert("path".to_string(), Value::String(path.to_string()));
    page.web = normalized_page_web(&Value::Object(web));
}

/// When the first page changes and paths are stored, the new first page gets `index` and the page
/// that had it gets its default name, made free as in `assign_page_paths`. Without stored paths
/// nothing changes. Returns the ids of the pages whose path changed. Mirrors `fixHomePagePath`.
#[must_use]
pub fn fix_home_page_path(
    pages: &mut [crate::Page],
    previous_first: Option<&crate::Id>,
) -> Vec<crate::Id> {
    let Some(first) = pages.first() else {
        return Vec::new();
    };
    let Some(previous_first) = previous_first else {
        return Vec::new();
    };
    if first.id == *previous_first || pages.iter().all(|page| stored_path(page).is_none()) {
        return Vec::new();
    }
    let mut changed = Vec::new();
    if let Some(position) = pages.iter().position(|page| &page.id == previous_first) {
        let had_index = pages[position]
            .web
            .as_ref()
            .and_then(Value::as_object)
            .and_then(|web| web.get("path"))
            .and_then(Value::as_str)
            .is_some_and(|path| path.eq_ignore_ascii_case("index"));
        if had_index {
            let mut taken: HashSet<String> = pages
                .iter()
                .enumerate()
                .filter(|(index, _)| *index != position)
                .map(|(index, page)| {
                    if index == 0 {
                        "index".to_string()
                    } else {
                        stored_path(page).unwrap_or_default().to_ascii_lowercase()
                    }
                })
                .filter(|path| !path.is_empty())
                .collect();
            let mut base = file_slug(&pages[position].name, "page", position + 1);
            if reserved_web_path(&base) || base.eq_ignore_ascii_case("index") {
                base = format!("{base}-page");
            }
            let mut slug = base.clone();
            let mut n = 2;
            while taken.contains(&slug.to_ascii_lowercase()) {
                slug = format!("{base}-{n}");
                n += 1;
            }
            taken.insert(slug.to_ascii_lowercase());
            set_stored_path(&mut pages[position], &slug);
            changed.push(pages[position].id.clone());
        }
    }
    let first_has_index =
        stored_path(&pages[0]).is_some_and(|path| path.eq_ignore_ascii_case("index"));
    if !first_has_index {
        set_stored_path(&mut pages[0], "index");
        changed.push(pages[0].id.clone());
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn site_and_web_shapes_share_the_cases_file() {
        let cases: Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/site-search-cases.json"
        ))
        .unwrap();
        for case in cases["validation"].as_array().unwrap() {
            let kind = case["kind"].as_str().unwrap();
            let input = &case["input"];
            let context = case["context"].as_str().unwrap_or("web");
            let error = match kind {
                "site" => site_shape_error(input, context),
                "page" => page_web_shape_error(input, context),
                "url" => site_url_error(input, context),
                "path" => web_path_shape_error(input, context),
                _ => panic!("unknown validation case kind {kind}"),
            };
            match case["ok"].as_bool().unwrap() {
                true => assert!(error.is_none(), "{kind} {input}: {error:?}"),
                false => assert_eq!(error.as_deref(), case["error"].as_str(), "{kind} {input}"),
            }
        }
    }

    #[test]
    fn assign_page_paths_takes_set_paths_first() {
        let make = |id: &str, name: &str, path: Option<&str>| -> crate::Page {
            let mut page: crate::Page = serde_json::from_value(
                json!({ "id": id, "name": name, "nodes": [], "ordered_root_ids": [] }),
            )
            .unwrap();
            if let Some(path) = path {
                page.web = Some(json!({ "path": path }));
            }
            page
        };
        let pages = vec![
            make("page-1", "Home", None),
            make("page-2", "About", None),
            make("page-3", "About", Some("ABOUT")),
        ];
        assert_eq!(assign_page_paths(&pages), vec!["index", "about-2", "ABOUT"]);
        let pages = vec![
            make("page-1", "Home", None),
            make("page-2", "Assets", None),
            make("page-3", "Sitemap", None),
            make("page-4", "Assets", None),
            make("page-5", "Index", None),
        ];
        assert_eq!(
            assign_page_paths(&pages),
            vec![
                "index",
                "assets-page",
                "sitemap-page",
                "assets-page-2",
                "index-page"
            ]
        );
        assert_eq!(
            page_paths_error(&["index".to_string(), "assets".to_string()], &pages[..2]),
            Some("web.path 'assets' is a name the export writes itself".to_string())
        );
    }

    #[test]
    fn fix_home_page_path_moves_index_to_the_new_first_page() {
        let make = |id: &str, name: &str, path: Option<&str>| -> crate::Page {
            let mut page: crate::Page = serde_json::from_value(
                json!({ "id": id, "name": name, "nodes": [], "ordered_root_ids": [] }),
            )
            .unwrap();
            if let Some(path) = path {
                page.web = Some(json!({ "path": path }));
            }
            page
        };
        let previous = crate::Id::parse("page-1").unwrap();
        let mut pages = vec![
            make("page-1", "Home", Some("index")),
            make("page-2", "About", Some("about")),
            make("page-3", "Contact", Some("contact")),
        ];
        pages.swap(0, 1);
        assert_eq!(
            fix_home_page_path(&mut pages, Some(&previous)),
            vec![
                crate::Id::parse("page-1").unwrap(),
                crate::Id::parse("page-2").unwrap()
            ]
        );
        assert_eq!(
            pages
                .iter()
                .map(|page| stored_path(page))
                .collect::<Vec<_>>(),
            vec![Some("index"), Some("home"), Some("contact")]
        );
        let mut bare = vec![make("page-1", "Home", None), make("page-2", "About", None)];
        bare.swap(0, 1);
        assert_eq!(
            fix_home_page_path(&mut bare, Some(&previous)),
            Vec::<crate::Id>::new()
        );
    }

    #[test]
    fn reading_a_file_trims_words_and_refuses_control_characters() {
        let base = include_str!("../fixtures/minimal.json");
        let mut doc: Value = serde_json::from_str(base).unwrap();
        doc["manifest"]["pages"][0]["web"] = json!({ "title": "  Home  " });
        let parsed = crate::from_json(&doc.to_string()).unwrap();
        assert_eq!(
            parsed.manifest.pages[0].web,
            Some(json!({ "title": "Home" }))
        );
        doc["manifest"]["pages"][0]["web"] = json!({ "title": "A\nB" });
        assert!(crate::from_json(&doc.to_string()).is_err());
    }

    #[test]
    fn normalization_drops_empty_and_false() {
        assert!(normalized_site(&json!({"hidden": false})).is_none());
        assert!(normalized_page_web(&json!({})).is_none());
        assert_eq!(
            normalized_site(&json!({"url": "https://example.com/"})),
            Some(json!({"url": "https://example.com"}))
        );
    }
}
