//! Bulleted and numbered lists of a text layer (`text.lists.1`).
//!
//! `characters` stays the plain text; `list_items` says which of its paragraphs (what stands between line
//! feeds) are items. The list is sparse and in one normal form: a file in another form is refused, and every
//! command writes this one. Rules: `docs/production-plan/evidence/V5-F03/DESIGN.md`. Mirrors `textLists.ts`;
//! both are tested with `packages/core/src/__fixtures__/text-lists-cases.json`.

use crate::{Component, Node, TextBody};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

pub const TEXT_LISTS_FEATURE: &str = "text.lists.1";
pub const MAX_LIST_LEVEL: u8 = 4;
pub const MAX_LIST_ITEMS_PER_TEXT: usize = 1000;
pub const MAX_LIST_ITEMS_PER_DOCUMENT: usize = 20_000;
pub const MAX_LIST_START: u64 = 100_000;
pub const MAX_BULLET_CHARS: usize = 4;
pub const MAX_AFFIX_CHARS: usize = 8;
/// The bullet of each level when a list says none.
const BULLETS: [&str; 3] = ["•", "◦", "▪"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TextListKind {
    Bullet,
    Number,
}

/// One paragraph that is an item of a list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TextListItem {
    /// Number of the paragraph, from 0.
    pub paragraph: usize,
    pub kind: TextListKind,
    /// 0 to 4; omitted: 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub level: Option<u8>,
    /// Numbers only: the number of the first item; omitted: 1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<u64>,
    /// Bullets only: the sign; omitted: that of the level.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bullet: Option<String>,
    /// Numbers only: what stands before and after the number; omitted: nothing, and a full stop.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prefix: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suffix: Option<String>,
}

/// What `FormatList` says about its paragraphs: a key left out is left as it is, and `null` (the inner
/// `None`) puts the default back.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TextListFormat {
    pub kind: Option<TextListKind>,
    pub level: Option<u8>,
    pub start: Option<Option<u64>>,
    pub bullet: Option<Option<String>>,
    pub prefix: Option<Option<String>>,
    pub suffix: Option<Option<String>>,
}

/// A whole number, also when written as `1.0`.
fn integer(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| {
        value
            .as_f64()
            .filter(|n| n.fract() == 0.0 && *n >= 0.0 && *n <= 9e15)
            .map(|n| {
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let whole = n as u64;
                whole
            })
    })
}

/// Characters without controls and line breaks, `from` to `to` of them.
fn sign(value: &Value, from: usize, to: usize) -> Option<String> {
    let text = value.as_str()?;
    let count = text.chars().count();
    let broken = text
        .chars()
        .any(|letter| letter.is_control() || matches!(letter, '\u{2028}' | '\u{2029}'));
    (!broken && count >= from && count <= to).then(|| text.to_string())
}

fn kind_of(value: &Value) -> Option<TextListKind> {
    match value.as_str() {
        Some("bullet") => Some(TextListKind::Bullet),
        Some("number") => Some(TextListKind::Number),
        _ => None,
    }
}

fn level_of(value: &Value) -> Option<u8> {
    integer(value)
        .and_then(|level| u8::try_from(level).ok())
        .filter(|level| *level <= MAX_LIST_LEVEL)
}

fn start_of(value: &Value) -> Option<u64> {
    integer(value).filter(|start| *start <= MAX_LIST_START)
}

#[must_use]
pub fn paragraph_count(characters: &str) -> usize {
    characters.split('\n').count()
}

fn bullet_of_level(level: u8) -> &'static str {
    BULLETS[usize::from(level) % BULLETS.len()]
}

/// Whether a raw value has the form of list items, so that it must be in normal form or refused.
#[must_use]
pub fn list_items_shaped(value: &Value) -> bool {
    value.as_array().is_some_and(|items| {
        !items.is_empty()
            && items
                .iter()
                .all(|item| item.get("paragraph").and_then(integer).is_some())
    })
}

/// The items of a list of one level and kind, up to a shallower item or a plain paragraph, as indexes.
fn lists_of(items: &[TextListItem]) -> Vec<Vec<usize>> {
    let mut lists: Vec<Vec<usize>> = Vec::new();
    let mut open: Vec<Option<usize>> = Vec::new();
    let mut previous = None;
    for (index, item) in items.iter().enumerate() {
        let level = usize::from(item.level.unwrap_or(0));
        if previous.is_none_or(|above| above + 1 != item.paragraph) {
            open.clear();
        }
        previous = Some(item.paragraph);
        open.resize(level + 1, None);
        if let Some(list) = open[level].filter(|list| items[lists[*list][0]].kind == item.kind) {
            lists[list].push(index);
        } else {
            open[level] = Some(lists.len());
            lists.push(vec![index]);
        }
    }
    lists
}

/// Sorted items with levels no deeper than the rules allow; every level is stated.
fn clamped(items: &[TextListItem], paragraphs: usize) -> Vec<TextListItem> {
    let by_paragraph: BTreeMap<usize, &TextListItem> = items
        .iter()
        .filter(|item| item.paragraph < paragraphs)
        .map(|item| (item.paragraph, item))
        .collect();
    let mut out: Vec<TextListItem> = Vec::with_capacity(by_paragraph.len());
    for item in by_paragraph.into_values() {
        let deepest = out
            .last()
            .filter(|above| above.paragraph + 1 == item.paragraph)
            .map_or(0, |above| above.level.unwrap_or(0) + 1);
        let level = item.level.unwrap_or(0).min(deepest).min(MAX_LIST_LEVEL);
        out.push(TextListItem {
            level: Some(level),
            ..item.clone()
        });
    }
    out
}

/// The normal form of `items` over a text of `paragraphs` paragraphs.
#[must_use]
pub fn normalize_list_items(items: &[TextListItem], paragraphs: usize) -> Vec<TextListItem> {
    let mut out = clamped(items, paragraphs);
    for list in lists_of(&out) {
        let first = out[list[0]].clone();
        for index in list {
            let item = &mut out[index];
            let level = item.level.unwrap_or(0);
            let bullets = item.kind == TextListKind::Bullet;
            item.start = first.start.filter(|start| !bullets && *start != 1);
            item.bullet = first
                .bullet
                .clone()
                .filter(|sign| bullets && sign != bullet_of_level(level));
            item.prefix = first
                .prefix
                .clone()
                .filter(|sign| !bullets && !sign.is_empty());
            item.suffix = first.suffix.clone().filter(|sign| !bullets && sign != ".");
        }
    }
    for item in &mut out {
        item.level = item.level.filter(|level| *level > 0);
    }
    out
}

/// One raw item, checked value by value.
fn parse_item(value: &Value, at: &str, paragraphs: usize) -> Result<TextListItem, String> {
    let Some(object) = value.as_object() else {
        return Err(format!("{at} must be an object"));
    };
    let paragraph = object
        .get("paragraph")
        .and_then(integer)
        .and_then(|paragraph| usize::try_from(paragraph).ok())
        .filter(|paragraph| *paragraph < paragraphs)
        .ok_or_else(|| format!("{at}.paragraph must be a paragraph of the text"))?;
    let kind = object
        .get("kind")
        .and_then(kind_of)
        .ok_or_else(|| format!("{at}.kind must be bullet or number"))?;
    let mut item = TextListItem {
        paragraph,
        kind,
        level: None,
        start: None,
        bullet: None,
        prefix: None,
        suffix: None,
    };
    for (key, given) in object {
        let valid = match key.as_str() {
            "paragraph" | "kind" => true,
            "level" => {
                item.level = level_of(given);
                item.level.is_some()
            }
            "start" => {
                item.start = start_of(given);
                item.start.is_some()
            }
            "bullet" => {
                item.bullet = sign(given, 1, MAX_BULLET_CHARS);
                item.bullet.is_some()
            }
            "prefix" => {
                item.prefix = sign(given, 0, MAX_AFFIX_CHARS);
                item.prefix.is_some()
            }
            "suffix" => {
                item.suffix = sign(given, 0, MAX_AFFIX_CHARS);
                item.suffix.is_some()
            }
            _ => {
                return Err(format!(
                    "{at}.{key} is not a part of a list item this version knows"
                ));
            }
        };
        if !valid {
            return Err(format!("{at}.{key} is not valid"));
        }
    }
    Ok(item)
}

/// The items of a raw `list_items` value over `characters`.
///
/// # Errors
/// Why the value is not the normal form of list items.
pub fn parse_list_items(value: &Value, characters: &str) -> Result<Vec<TextListItem>, String> {
    let Some(raw) = value.as_array().filter(|items| !items.is_empty()) else {
        return Err("text.list_items must be a list of items".to_string());
    };
    if raw.len() > MAX_LIST_ITEMS_PER_TEXT {
        return Err(format!(
            "text.list_items has more than {MAX_LIST_ITEMS_PER_TEXT} items"
        ));
    }
    let paragraphs = paragraph_count(characters);
    let items = raw
        .iter()
        .enumerate()
        .map(|(index, item)| parse_item(item, &format!("text.list_items[{index}]"), paragraphs))
        .collect::<Result<Vec<_>, _>>()?;
    if normalize_list_items(&items, paragraphs) != items {
        return Err("text.list_items is not in its normal form (order, levels, one start and sign per list, no defaults)".to_string());
    }
    Ok(items)
}

/// Why a kept `text.list_items` must not be loaded or written: it is shaped like items and is not them.
#[must_use]
pub fn kept_lists_error(extra: &BTreeMap<String, Value>, characters: &str) -> Option<String> {
    let value = extra
        .get("list_items")
        .filter(|value| list_items_shaped(value))?;
    parse_list_items(value, characters).err()
}

/// [`kept_lists_error`] for the raw `text` value of an override, a variant or a property.
#[must_use]
pub fn text_value_lists_error(text: &Map<String, Value>) -> Option<String> {
    let value = text
        .get("list_items")
        .filter(|value| list_items_shaped(value))?;
    let characters = text.get("characters").and_then(Value::as_str)?;
    parse_list_items(value, characters).err()
}

/// Why `value` cannot be what `FormatList` says, or what it says; `None`: plain text.
///
/// # Errors
/// Returns why a key or a value is refused.
pub fn parse_list_format(value: &Value) -> Result<Option<TextListFormat>, String> {
    if value.is_null() {
        return Ok(None);
    }
    let Some(object) = value.as_object() else {
        return Err("list must be an object or null".to_string());
    };
    let mut format = TextListFormat::default();
    for (key, given) in object {
        let cleared = given.is_null();
        let valid = match key.as_str() {
            "kind" => {
                format.kind = kind_of(given);
                format.kind.is_some()
            }
            "level" => {
                format.level = level_of(given);
                format.level.is_some()
            }
            "start" => {
                format.start = Some(start_of(given));
                cleared || format.start != Some(None)
            }
            "bullet" => {
                format.bullet = Some(sign(given, 1, MAX_BULLET_CHARS));
                cleared || format.bullet != Some(None)
            }
            "prefix" => {
                format.prefix = Some(sign(given, 0, MAX_AFFIX_CHARS));
                cleared || format.prefix != Some(None)
            }
            "suffix" => {
                format.suffix = Some(sign(given, 0, MAX_AFFIX_CHARS));
                cleared || format.suffix != Some(None)
            }
            _ => {
                return Err(format!(
                    "list.{key} is not a part of a list this version knows"
                ));
            }
        };
        if !valid {
            return Err(format!("list.{key} is not valid"));
        }
    }
    Ok(Some(format))
}

/// The items after the paragraphs `from` to `to` (not included) were made what `list` says; `None`: plain
/// text. A start and the signs belong to a whole list, so they reach every item of the lists the named ones
/// are in.
#[must_use]
pub fn format_list(
    characters: &str,
    items: &[TextListItem],
    from: usize,
    to: usize,
    list: Option<&TextListFormat>,
) -> Vec<TextListItem> {
    let paragraphs = paragraph_count(characters);
    let mut by_paragraph: BTreeMap<usize, TextListItem> = items
        .iter()
        .map(|item| (item.paragraph, item.clone()))
        .collect();
    for paragraph in from..to.min(paragraphs) {
        let Some(list) = list else {
            by_paragraph.remove(&paragraph);
            continue;
        };
        // No deeper than one below the item above.
        let deepest = paragraph
            .checked_sub(1)
            .and_then(|above| by_paragraph.get(&above))
            .map_or(0, |above| above.level.unwrap_or(0) + 1);
        let item = by_paragraph
            .entry(paragraph)
            .or_insert_with(|| TextListItem {
                paragraph,
                kind: list.kind.unwrap_or(TextListKind::Bullet),
                level: None,
                start: None,
                bullet: None,
                prefix: None,
                suffix: None,
            });
        // An item of another kind or level leaves what its old list said.
        let level = list
            .level
            .map_or(item.level.unwrap_or(0), |level| level.min(deepest));
        if list.kind.is_some_and(|kind| kind != item.kind) || level != item.level.unwrap_or(0) {
            (item.start, item.bullet, item.prefix, item.suffix) = (None, None, None, None);
        }
        if let Some(kind) = list.kind {
            item.kind = kind;
        }
        item.level = Some(level);
    }
    let mut next = clamped(&by_paragraph.into_values().collect::<Vec<_>>(), paragraphs);
    if let Some(list) = list {
        for group in lists_of(&next) {
            if !group
                .iter()
                .any(|index| (from..to).contains(&next[*index].paragraph))
            {
                continue;
            }
            for index in group {
                let item = &mut next[index];
                if let Some(start) = list.start {
                    item.start = start;
                }
                if let Some(bullet) = &list.bullet {
                    item.bullet.clone_from(bullet);
                }
                if let Some(prefix) = &list.prefix {
                    item.prefix.clone_from(prefix);
                }
                if let Some(suffix) = &list.suffix {
                    item.suffix.clone_from(suffix);
                }
            }
        }
    }
    normalize_list_items(&next, paragraphs)
}

fn feeds(text: &[u8]) -> usize {
    text.split(|byte| *byte == b'\n').count() - 1
}

/// The one piece in which two texts differ: `removed` bytes at `at` became `inserted` ones. A piece that was
/// only removed or only added has several places when letters repeat; whole lines are preferred for a
/// removal, and the end of a line above for an addition. Only line feeds are counted around the place, so
/// bytes serve as well as letters.
fn change(before: &[u8], after: &[u8]) -> (usize, usize, usize) {
    let limit = before.len().min(after.len());
    let mut at = 0;
    while at < limit && before[at] == after[at] {
        at += 1;
    }
    let mut suffix = 0;
    while suffix < limit - at
        && before[before.len() - 1 - suffix] == after[after.len() - 1 - suffix]
    {
        suffix += 1;
    }
    let removed = before.len() - at - suffix;
    let inserted = after.len() - at - suffix;
    if inserted == 0 && removed > 0 {
        // From the last place to the first: the same letters are gone wherever the window stands.
        for start in (0..=at).rev() {
            if (start == 0 || before[start - 1] == b'\n') && before[start + removed - 1] == b'\n' {
                return (start, removed, inserted);
            }
            if start == 0 || before[start - 1] != before[start + removed - 1] {
                break;
            }
        }
    } else if removed == 0 && inserted > 0 {
        // As far to the left as the same text comes out: a new line then follows the one above it.
        let mut piece = after[at..at + inserted].to_vec();
        while at > 0 && piece.last() == Some(&before[at - 1]) {
            piece.rotate_right(1);
            at -= 1;
        }
    }
    (at, removed, inserted)
}

/// The items after the characters changed from `before` to `after`.
#[must_use]
pub fn carry_list_items(before: &str, after: &str, items: &[TextListItem]) -> Vec<TextListItem> {
    let (old, new) = (before.as_bytes(), after.as_bytes());
    if items.is_empty() || feeds(old) == feeds(new) {
        return normalize_list_items(items, paragraph_count(after));
    }
    let (at, removed, inserted) = change(old, new);
    let paragraph = feeds(&old[..at]);
    let gone = feeds(&old[at..at + removed]);
    // The inserted piece may have been rotated to the left; its line feeds are the same.
    let added = feeds(new) + gone - feeds(old);
    // A whole line removed with its feed takes its own item; the line that moves up keeps the one it had.
    let whole_lines = inserted == 0
        && (at == 0 || old[at - 1] == b'\n')
        && removed > 0
        && old[at + removed - 1] == b'\n';
    let kept = if whole_lines {
        paragraph
    } else {
        paragraph + 1
    };
    let own = items.iter().find(|item| item.paragraph == paragraph);
    let mut next: Vec<TextListItem> = Vec::with_capacity(items.len() + added);
    for item in items {
        if item.paragraph < kept {
            next.push(item.clone());
        } else if item.paragraph >= kept + gone {
            next.push(TextListItem {
                paragraph: item.paragraph - gone + added,
                ..item.clone()
            });
        }
    }
    // The new paragraphs are like the one the change began in.
    if let Some(own) = own.filter(|_| !whole_lines) {
        next.extend((1..=added).map(|offset| TextListItem {
            paragraph: paragraph + offset,
            ..own.clone()
        }));
    }
    normalize_list_items(&next, paragraph_count(after))
}

/// The number or bullet of an item, and how far its list indents, in em of the text.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TextListMarker {
    pub marker: String,
    pub level: u8,
    /// Indent of the item's own list; the lists around it add theirs.
    pub indent: f32,
    /// Which list of the text the item is in, counted from 0.
    pub list: usize,
    /// The number of the item; `None` for a bullet.
    pub number: Option<u64>,
}

/// For each paragraph of a text its marker, or `None` where the paragraph is no item. `items` must be in
/// normal form.
#[must_use]
pub fn list_markers(items: &[TextListItem], paragraphs: usize) -> Vec<Option<TextListMarker>> {
    let mut out: Vec<Option<TextListMarker>> = vec![None; paragraphs];
    for (list, group) in lists_of(items).into_iter().enumerate() {
        let markers: Vec<(&TextListItem, String, Option<u64>)> = group
            .iter()
            .enumerate()
            .map(|(position, index)| {
                let item = &items[*index];
                let level = item.level.unwrap_or(0);
                if item.kind == TextListKind::Bullet {
                    let bullet = item.bullet.as_deref().unwrap_or(bullet_of_level(level));
                    return (item, bullet.to_string(), None);
                }
                let number = item.start.unwrap_or(1) + position as u64;
                let prefix = item.prefix.as_deref().unwrap_or_default();
                let suffix = item.suffix.as_deref().unwrap_or(".");
                (item, format!("{prefix}{number}{suffix}"), Some(number))
            })
            .collect();
        let letters = markers
            .iter()
            .map(|(_, marker, _)| marker.chars().count())
            .max()
            .unwrap_or(0);
        #[allow(clippy::cast_precision_loss)]
        let tenths = (6 * letters + 4).max(15) as f32;
        for (item, marker, number) in markers {
            if item.paragraph < paragraphs {
                out[item.paragraph] = Some(TextListMarker {
                    marker,
                    level: item.level.unwrap_or(0),
                    indent: tenths / 10.0,
                    list,
                    number,
                });
            }
        }
    }
    out
}

/// Moves the items of `before` to the characters of `body` unless the write brings its own: leaving the key
/// out keeps them, an empty list or `null` takes them away. A list the write brought that is not in normal
/// form stays in `extra`, where validation refuses it.
pub fn keep_list_items(before: Option<&TextBody>, body: &mut TextBody) {
    let given = body.extra.get("list_items");
    if given.is_some_and(|value| value.is_null() || value.as_array().is_some_and(Vec::is_empty)) {
        body.extra.remove("list_items");
        return;
    }
    let Some(before) = before.filter(|body| !body.list_items.is_empty()) else {
        return;
    };
    match given {
        // The items of before, written again beside other characters that they no longer fit.
        Some(value) if serde_json::to_value(&before.list_items).is_ok_and(|old| old == *value) => {
            body.extra.remove("list_items");
        }
        Some(_) => return,
        None if !body.list_items.is_empty() && body.list_items != before.list_items => return,
        None => {}
    }
    body.list_items = carry_list_items(&before.characters, &body.characters, &before.list_items);
}

/// Whether an override or variant key names the whole text body of a layer.
fn is_text_key(key: &str) -> bool {
    key.strip_suffix("text")
        .is_some_and(|rest| rest.is_empty() || rest.ends_with(['.', '/']))
}

fn holds_lists(body: &TextBody) -> bool {
    !body.list_items.is_empty() || body.layout.list_spacing.is_some() || body.layout.hanging_bullets
}

fn used_in_properties(properties: &BTreeMap<String, Value>) -> bool {
    properties.iter().any(|(key, value)| {
        is_text_key(key)
            && value.as_object().is_some_and(|body| {
                let layout = crate::TextLayout::read(body);
                layout.list_spacing.is_some()
                    || layout.hanging_bullets
                    || body.get("list_items").is_some_and(|items| {
                        body.get("characters")
                            .and_then(Value::as_str)
                            .is_some_and(|text| parse_list_items(items, text).is_ok())
                    })
            })
    })
}

/// Whether a layer needs [`TEXT_LISTS_FEATURE`].
pub(crate) fn node_uses_text_lists(node: &Node) -> bool {
    node.text.as_ref().is_some_and(holds_lists) || used_in_properties(&node.overrides)
}

/// Whether a component needs [`TEXT_LISTS_FEATURE`], apart from its layers.
pub(crate) fn component_uses_text_lists(component: &Component) -> bool {
    component
        .variants
        .iter()
        .flatten()
        .any(|variant| used_in_properties(&variant.properties))
}

/// For each paragraph of `body` that is an item: its marker, and how many em its text starts further in.
/// The lists around an item add their indents; hanging bullets take the indent of the outermost one off.
#[must_use]
pub fn list_places(body: &TextBody) -> Vec<Option<(String, f32)>> {
    if body.list_items.is_empty() {
        return Vec::new();
    }
    let paragraphs = paragraph_count(&body.characters);
    // The indents of the lists around the item, the outermost first.
    let mut around: Vec<f32> = Vec::new();
    list_markers(&body.list_items, paragraphs)
        .into_iter()
        .map(|item| {
            let Some(item) = item else {
                around.clear();
                return None;
            };
            around.truncate(usize::from(item.level));
            let indent = around.last().copied().unwrap_or(0.0) + item.indent;
            around.push(indent);
            let outside = if body.layout.hanging_bullets {
                around[0]
            } else {
                0.0
            };
            Some((item.marker, indent - outside))
        })
        .collect()
}

/// List items in every text of the document, components included.
#[must_use]
pub fn count_list_items(document: &crate::Document) -> usize {
    let pages = document.manifest.pages.iter().flat_map(|page| &page.nodes);
    let parts = document.components.iter().flat_map(|part| &part.nodes);
    pages
        .chain(parts)
        .filter_map(|node| node.text.as_ref())
        .map(|text| text.list_items.len())
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cases(group: &str) -> Vec<Value> {
        let all: Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/text-lists-cases.json"
        ))
        .unwrap();
        all[group].as_array().unwrap().clone()
    }

    fn items(value: &Value) -> Vec<TextListItem> {
        serde_json::from_value(value.clone()).unwrap()
    }

    fn name(case: &Value) -> &str {
        case["name"].as_str().unwrap()
    }

    fn number(value: &Value) -> usize {
        usize::try_from(value.as_u64().unwrap()).unwrap()
    }

    #[test]
    fn the_normal_form_of_the_shared_cases() {
        for case in cases("normalize") {
            let got = normalize_list_items(&items(&case["items"]), number(&case["paragraphs"]));
            assert_eq!(got, items(&case["expected"]), "{}", name(&case));
        }
    }

    #[test]
    fn items_follow_the_characters_as_the_shared_cases_say() {
        for case in cases("carry") {
            let got = carry_list_items(
                case["before"].as_str().unwrap(),
                case["after"].as_str().unwrap(),
                &items(&case["items"]),
            );
            assert_eq!(got, items(&case["expected"]), "{}", name(&case));
        }
    }

    #[test]
    fn format_list_does_what_the_shared_cases_say() {
        for case in cases("format") {
            let format = parse_list_format(&case["list"]).unwrap();
            let got = format_list(
                case["characters"].as_str().unwrap(),
                &items(&case["items"]),
                number(&case["from"]),
                number(&case["to"]),
                format.as_ref(),
            );
            assert_eq!(got, items(&case["expected"]), "{}", name(&case));
        }
    }

    #[test]
    fn markers_are_those_of_the_shared_cases() {
        for case in cases("markers") {
            let got: Vec<Value> = list_markers(&items(&case["items"]), number(&case["paragraphs"]))
                .into_iter()
                .map(|marker| {
                    marker.map_or(Value::Null, |marker| {
                        // Indents are whole tenths.
                        #[allow(clippy::cast_possible_truncation)]
                        let indent = f64::from((marker.indent * 10.0).round() as i32) / 10.0;
                        json!([marker.marker, marker.level, indent])
                    })
                })
                .collect();
            assert_eq!(Value::Array(got), case["expected"], "{}", name(&case));
        }
    }

    #[test]
    fn what_the_shared_cases_refuse_is_refused() {
        for case in cases("refused") {
            let characters = case["characters"].as_str().unwrap();
            assert!(
                parse_list_items(&case["items"], characters).is_err(),
                "{}",
                name(&case)
            );
        }
    }

    #[test]
    fn a_text_holds_no_more_than_1000_items() {
        let many: Vec<Value> = (0..1001)
            .map(|paragraph| json!({"paragraph": paragraph, "kind": "bullet"}))
            .collect();
        let text = "\n".repeat(1000);
        assert!(
            parse_list_items(&Value::Array(many.clone()), &text)
                .unwrap_err()
                .contains("1000")
        );
        assert!(parse_list_items(&Value::Array(many[..1000].to_vec()), &"\n".repeat(999)).is_ok());
    }
}
