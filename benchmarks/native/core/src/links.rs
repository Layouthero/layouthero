//! The grammar of a link target (`links.site.1`): today's addresses, and `page:<id>` / `node:<id>`.
//! One function, run by `links-site-cases.json` in both cores. Mirrors `links.ts`.

use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};

pub const LINKS_SITE_FEATURE: &str = "links.site.1";
pub const MAX_LINK_CHARS: usize = 2048;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LinkTargetKind {
    Address,
    Page,
    Node,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedLinkTarget {
    pub kind: LinkTargetKind,
    pub value: String,
    pub id: Option<String>,
}

/// The target `text` names, or why it names nothing.
#[must_use]
pub fn parse_link_target(text: &str) -> Result<ParsedLinkTarget, String> {
    if text.is_empty() {
        return Err("a link needs an address".to_string());
    }
    if text.chars().count() > MAX_LINK_CHARS {
        return Err(format!(
            "a link can have at most {MAX_LINK_CHARS} characters"
        ));
    }
    if text.chars().any(link_forbidden) {
        return Err(
            "a link cannot have spaces, controls, quotes, angle brackets or a backslash"
                .to_string(),
        );
    }
    for (prefix, kind) in [
        ("page:", LinkTargetKind::Page),
        ("node:", LinkTargetKind::Node),
    ] {
        if let Some(id) = text.strip_prefix(prefix) {
            return if id.is_empty() {
                Err("a link to a page or a layer needs an id".to_string())
            } else {
                Ok(ParsedLinkTarget {
                    kind,
                    value: text.to_string(),
                    id: Some(id.to_string()),
                })
            };
        }
    }
    if has_link_scheme(text) {
        Ok(ParsedLinkTarget {
            kind: LinkTargetKind::Address,
            value: text.to_string(),
            id: None,
        })
    } else {
        Err("a link starts with http://, https://, mailto: or tel:, page: or node:".to_string())
    }
}

fn link_forbidden(c: char) -> bool {
    c.is_whitespace()
        || c.is_control()
        || matches!(
            c,
            '"' | '<' | '>' | '\\' | '`' | '\u{061c}' | '\u{200b}'..='\u{200f}'
                | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}'
        )
}

fn has_link_scheme(link: &str) -> bool {
    let lower: String = link
        .chars()
        .take(9)
        .collect::<String>()
        .to_ascii_lowercase();
    let after = |scheme: &str| {
        lower
            .starts_with(scheme)
            .then(|| link[scheme.len()..].chars().next())
            .flatten()
    };
    after("http://")
        .or_else(|| after("https://"))
        .is_some_and(|host| !['/', '?', '#'].contains(&host))
        || after("mailto:").is_some()
        || after("tel:").is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_shared_grammar_cases() {
        let cases: Vec<serde_json::Value> = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/links-site-cases.json"
        ))
        .unwrap();
        for case in cases {
            let input = case["input"].as_str().unwrap();
            match parse_link_target(input) {
                Ok(parsed) => {
                    assert!(case["ok"].as_bool().unwrap(), "{input} should fail");
                    assert_eq!(parsed.value, input);
                    let expected = case["kind"].as_str().unwrap();
                    let kind = match parsed.kind {
                        LinkTargetKind::Address => "address",
                        LinkTargetKind::Page => "page",
                        LinkTargetKind::Node => "node",
                    };
                    assert_eq!(kind, expected, "{input}");
                    if let Some(id) = case.get("id") {
                        assert_eq!(parsed.id.as_deref(), id.as_str(), "{input}");
                    }
                }
                Err(error) => {
                    assert!(!case["ok"].as_bool().unwrap(), "{input} should pass");
                    assert_eq!(error, case["error"].as_str().unwrap(), "{input}");
                }
            }
        }
    }

    #[test]
    fn a_target_that_is_too_long() {
        let long = format!("https://example.com/{}", "a".repeat(2048));
        assert_eq!(
            parse_link_target(&long).unwrap_err(),
            "a link can have at most 2048 characters"
        );
    }
}

/// [`crate::Node::link`] as read from a file or a command.
///
/// # Errors
/// Fails only where the input is not JSON.
pub fn deserialize_layer_link<'de, D>(deserializer: D) -> Result<Option<Value>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(normalized_layer_link(Value::deserialize(deserializer)?))
}

/// Why `value` cannot be a layer link; `None` when it can. `null` and no value are fine.
#[must_use]
pub fn layer_link_error(value: &serde_json::Value) -> Option<String> {
    if value.is_null() {
        return None;
    }
    let Some(record) = value.as_object() else {
        return Some("link must be an object".to_string());
    };
    if let Some(extra) = record
        .keys()
        .find(|key| !matches!(key.as_str(), "to" | "new_tab"))
    {
        return Some(format!("link.{extra} is not a key of a link"));
    }
    if matches!(record.get("new_tab"), Some(v) if v != &serde_json::json!(true)) {
        return Some("link.new_tab is only true".to_string());
    }
    let to = record.get("to");
    let parsed = to.and_then(Value::as_str).and_then(parse_link_target_ok);
    if to.is_none() || parsed.is_none() {
        let error = parse_link_target(to.and_then(Value::as_str).unwrap_or("")).unwrap_err();
        if error == "a link needs an address" {
            return Some("link.to is not a link target".to_string());
        }
        if error == "a link to a page or a layer needs an id" {
            return Some("link.to needs an id for a page or a layer".to_string());
        }
        return Some(format!(
            "link.to {}",
            error.strip_prefix("a link ").unwrap_or(&error)
        ));
    }
    let parsed = parsed.unwrap();
    if record.get("new_tab") == Some(&serde_json::json!(true))
        && !matches!(parsed.kind, LinkTargetKind::Address)
    {
        return Some("link.new_tab is only for an address".to_string());
    }
    None
}

fn parse_link_target_ok(text: &str) -> Option<ParsedLinkTarget> {
    parse_link_target(text).ok()
}

/// The record as it is stored: `None` for `null`. Any other value is kept as it is, so that
/// [`layer_link_error`] refuses what the other core refuses: an empty record and a `new_tab` that is not `true`.
#[must_use]
pub fn normalized_layer_link(value: serde_json::Value) -> Option<serde_json::Value> {
    (!value.is_null()).then_some(value)
}

/// A `page:` or `node:` target, by its leading word only: an address may hold those words later on.
#[must_use]
pub fn is_site_target(target: &str) -> bool {
    target.starts_with("page:") || target.starts_with("node:")
}

fn run_holds_site_link(run: &serde_json::Value) -> bool {
    run.get("link_new_tab") == Some(&serde_json::json!(true))
        || run
            .get("link")
            .and_then(Value::as_str)
            .is_some_and(is_site_target)
}

fn text_holds_site_link(value: &serde_json::Value) -> bool {
    value
        .get("runs")
        .and_then(Value::as_array)
        .is_some_and(|runs| runs.iter().any(run_holds_site_link))
}

/// A value that can hold a link: a link record (`{to}`), a text body (`{runs}`), or either.
fn value_holds_site_link(value: &serde_json::Value) -> bool {
    value
        .get("to")
        .and_then(Value::as_str)
        .is_some_and(is_site_target)
        || text_holds_site_link(value)
}

fn is_link_key(key: &str) -> bool {
    key == "link" || key.ends_with(".link")
}

/// Whether a layer needs [`LINKS_SITE_FEATURE`] for its own link, an override link, or a site
/// link in its text or in an override.
pub(crate) fn node_uses_site_link(node: &crate::Node) -> bool {
    node.link.is_some()
        || node.overrides.iter().any(|(key, value)| {
            // Taking a link away (`<layer>.link: null`) still uses the key, so the gate is asked for it.
            (is_link_key(key) && value.is_null()) || value_holds_site_link(value)
        })
        || node.text.as_ref().is_some_and(|body| {
            body.runs.iter().any(|run| {
                run.style.link_new_tab || run.style.link.as_deref().is_some_and(is_site_target)
            })
        })
}

/// Whether a component needs [`LINKS_SITE_FEATURE`] apart from its layers.
pub(crate) fn component_uses_site_link(component: &crate::Component) -> bool {
    component
        .variants
        .iter()
        .flatten()
        .any(|variant| variant.properties.values().any(value_holds_site_link))
        || component
            .properties
            .iter()
            .flatten()
            .any(|property| value_holds_site_link(&property.default))
}

#[cfg(test)]
mod fix_gate_tests {
    use super::*;
    use serde_json::{Value, json};

    fn merged(base: &mut Value, fragment: &Value) {
        if let (Some(base_obj), Some(frag_obj)) = (base.as_object_mut(), fragment.as_object()) {
            for (key, value) in frag_obj {
                let mut value = value.clone();
                if key == "text" && value.is_object() {
                    let text = value.as_object_mut().unwrap();
                    text.entry("characters").or_insert(json!("abc"));
                    text.entry("font_id").or_insert(json!("inter-regular-4.0"));
                    text.entry("font_size").or_insert(json!(16));
                }
                if key == "variants" && value.is_array() {
                    for variant in value.as_array_mut().unwrap() {
                        if let Some(obj) = variant.as_object_mut() {
                            obj.entry("combination").or_insert(json!({}));
                        }
                    }
                }
                if key == "properties" && value.is_array() {
                    for property in value.as_array_mut().unwrap() {
                        if let Some(obj) = property.as_object_mut() {
                            obj.entry("name").or_insert(json!("label"));
                            obj.entry("type").or_insert(json!("text"));
                        }
                    }
                }
                base_obj.insert(key.clone(), value);
            }
        }
    }

    #[test]
    fn without_site_links_keeps_the_run_style() {
        let mut node: crate::Node = serde_json::from_value(
            serde_json::from_str::<Value>(include_str!(
                "../../../../packages/core/src/__fixtures__/page-structure-cases.json"
            ))
            .unwrap()["document"]["manifest"]["pages"][0]["nodes"][0]
                .clone(),
        )
        .unwrap();
        node.link = Some(json!({"to": "page:page-1"}));
        node.text = Some(crate::TextBody {
            characters: "Read the docs".to_string(),
            font_size: 16.0,
            font_id: "inter-regular-4.0".to_string(),
            align: None,
            line_height: None,
            letter_spacing: None,
            language: None,
            layout: Default::default(),
            list_items: Vec::new(),
            runs: vec![
                crate::text_runs::StyledRange {
                    start: 0,
                    end: 4,
                    style: crate::text_runs::RunStyle {
                        font_weight: Some(700),
                        link: Some("page:page-1".to_string()),
                        ..Default::default()
                    },
                },
                crate::text_runs::StyledRange {
                    start: 4,
                    end: 8,
                    style: crate::text_runs::RunStyle {
                        font_weight: Some(700),
                        link: Some("node:menu".to_string()),
                        ..Default::default()
                    },
                },
            ],
            extra: Default::default(),
        });
        let removed = without_site_links(&mut node, &|target| !is_site_target(target));
        assert_eq!(removed, 3);
        assert!(node.link.is_none());
        assert_eq!(node.text.as_ref().unwrap().runs.len(), 1);
        let run = &node.text.as_ref().unwrap().runs[0];
        assert_eq!((run.start, run.end), (0, 8));
        assert_eq!(run.style.font_weight, Some(700));
        assert!(run.style.link.is_none());
    }

    #[test]
    fn link_problems_report_broken_and_nested_with_fixes() {
        let mut raw: Value = serde_json::from_str::<Value>(include_str!(
            "../../../../packages/core/src/__fixtures__/page-structure-cases.json"
        ))
        .unwrap()["document"]
            .clone();
        let nodes = raw["manifest"]["pages"][0]["nodes"].as_array_mut().unwrap();
        for node in nodes.iter_mut() {
            if node["id"] == "card" {
                node["link"] = json!({"to": "https://example.com"});
                node["children"] = json!(["title"]);
            }
            if node["id"] == "title" {
                node["parent_id"] = json!("card");
                node["text"] = json!({
                    "characters": "Menu", "font_id": "inter-regular-4.0", "font_size": 16.0,
                    "runs": [{ "start": 0, "end": 2, "link": "page:gone" }]
                });
            }
            if node["id"] == "photo" {
                node["link"] = json!({"to": "node:gone"});
            }
        }
        let document = crate::from_json(&raw.to_string()).unwrap();
        let problems = link_problems(&document);
        assert!(problems.iter().any(|p| p["kind"] == "broken"
            && p["node_id"] == "photo"
            && p["fix"]["UpdateNode"]["patch"]["link"].is_null()));
        assert!(problems.iter().any(|p| p["kind"] == "broken"
            && p["node_id"] == "title"
            && p["fix"]["SetTextRuns"]["id"] == "title"));
        assert!(
            problems
                .iter()
                .any(|p| p["kind"] == "nested" && p["node_id"] == "title" && p["outer"] == "card")
        );
    }

    #[test]
    fn nested_links_lists_outer_inner_and_run_ranges() {
        let mut raw: Value = serde_json::from_str::<Value>(include_str!(
            "../../../../packages/core/src/__fixtures__/page-structure-cases.json"
        ))
        .unwrap()["document"]
            .clone();
        let nodes = raw["manifest"]["pages"][0]["nodes"].as_array_mut().unwrap();
        for node in nodes.iter_mut() {
            if node["id"] == "card" {
                node["link"] = json!({"to": "https://example.com"});
                node["children"] = json!(["title"]);
            }
            if node["id"] == "title" {
                node["parent_id"] = json!("card");
                node["text"] = json!({
                    "characters": "Menu", "font_id": "inter-regular-4.0", "font_size": 16.0,
                    "runs": [{ "start": 0, "end": 2, "link": "page:page-1" }]
                });
            }
        }
        let document = crate::from_json(&raw.to_string()).unwrap();
        assert!(
            nested_links(&document)
                .contains(&json!({"outer": "card", "inner": "title", "start": 0, "end": 2}))
        );
    }

    #[test]
    fn a_null_override_link_still_needs_the_gate_by_key() {
        let mut node: crate::Node = serde_json::from_value(
            serde_json::from_str::<Value>(include_str!(
                "../../../../packages/core/src/__fixtures__/page-structure-cases.json"
            ))
            .unwrap()["document"]["manifest"]["pages"][0]["nodes"][0]
                .clone(),
        )
        .unwrap();
        assert!(!node_uses_site_link(&node));
        node.overrides.insert("child.link".to_string(), Value::Null);
        assert!(node_uses_site_link(&node));
        node.overrides.remove("child.link");
        node.overrides.insert("paint".to_string(), Value::Null);
        assert!(!node_uses_site_link(&node));
    }

    #[test]
    fn the_shared_gate_cases() {
        let cases: Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/links-fix-cases.json"
        ))
        .unwrap();
        for entry in cases["is_site_target"].as_array().unwrap() {
            assert_eq!(
                is_site_target(entry["input"].as_str().unwrap()),
                entry["expected"].as_bool().unwrap(),
                "{}",
                entry["input"]
            );
        }
        let document: Value = serde_json::from_str::<Value>(include_str!(
            "../../../../packages/core/src/__fixtures__/page-structure-cases.json"
        ))
        .unwrap()["document"]
            .clone();
        for entry in cases["gate_nodes"].as_array().unwrap() {
            let mut base = document["manifest"]["pages"][0]["nodes"][0].clone();
            merged(&mut base, &entry["node"]);
            let node: crate::Node = serde_json::from_value(base).unwrap();
            assert_eq!(
                node_uses_site_link(&node),
                entry["expected"].as_bool().unwrap(),
                "{}",
                entry["name"]
            );
        }
        for entry in cases["gate_components"].as_array().unwrap() {
            let mut base = document["components"][0].clone();
            merged(&mut base, &entry["component"]);
            let component: crate::Component = serde_json::from_value(base).unwrap();
            assert_eq!(
                component_uses_site_link(&component),
                entry["expected"].as_bool().unwrap(),
                "{}",
                entry["name"]
            );
        }
        let _ = json!({});
    }
}

#[cfg(test)]
mod broken_tests {
    use super::*;

    #[test]
    fn broken_and_pointing_links() {
        let mut raw: Value = serde_json::from_str::<Value>(include_str!(
            "../../../../packages/core/src/__fixtures__/page-structure-cases.json"
        ))
        .unwrap()["document"]
            .clone();
        let nodes = raw["manifest"]["pages"][0]["nodes"].as_array_mut().unwrap();
        nodes.iter_mut().find(|node| node["id"] == "title").unwrap()["link"] =
            json!({"to": "page:gone"});
        nodes.iter_mut().find(|node| node["id"] == "photo").unwrap()["link"] =
            json!({"to": "node:title"});
        let document = crate::from_json(&raw.to_string()).unwrap();
        assert_eq!(
            broken_links(&document),
            vec![json!({"node_id": "title", "target": "page:gone", "missing": "page"})]
        );
        assert_eq!(
            links_to(&document, &["title"]),
            vec![json!({"node_id": "photo", "target": "node:title"})]
        );
    }
}

#[cfg(test)]
mod layer_link_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn layer_link_rules() {
        assert!(layer_link_error(&json!({"to": "https://example.com"})).is_none());
        assert!(layer_link_error(&json!({"to": "https://example.com", "new_tab": true})).is_none());
        assert!(layer_link_error(&json!({"to": "page:page-1"})).is_none());
        assert_eq!(
            layer_link_error(&json!({"to": "https://example.com", "new_tab": false})).as_deref(),
            Some("link.new_tab is only true")
        );
        assert_eq!(
            layer_link_error(&json!({"to": "page:page-1", "new_tab": true})).as_deref(),
            Some("link.new_tab is only for an address")
        );
        assert_eq!(
            layer_link_error(&json!({"to": "https://example.com", "extra": 1})).as_deref(),
            Some("link.extra is not a key of a link")
        );
        assert_eq!(
            layer_link_error(&json!({"to": "javascript:alert(1)"})).as_deref(),
            Some("link.to starts with http://, https://, mailto: or tel:, page: or node:")
        );
        assert_eq!(
            normalized_layer_link(json!({"to": "https://example.com"})),
            Some(json!({"to": "https://example.com"}))
        );
        assert_eq!(normalized_layer_link(json!(null)), None);
    }
}

/// Write the links of a layer anew: its own, its runs, and the link records and text bodies of its
/// overrides. `retarget` gives the new target, or nothing for a link that stays. Changes `node` in place.
pub fn retarget_links(node: &mut crate::Node, retarget: &dyn Fn(&str) -> Option<String>) {
    let anew = |value: &mut Value, key: &str| {
        if let Some(next) = value.get(key).and_then(Value::as_str).and_then(retarget) {
            value[key] = Value::String(next);
        }
    };
    if let Some(link) = &mut node.link {
        anew(link, "to");
    }
    for run in node.text.iter_mut().flat_map(|body| body.runs.iter_mut()) {
        if let Some(next) = run.style.link.as_deref().and_then(retarget) {
            run.style.link = Some(next);
        }
    }
    for value in node.overrides.values_mut() {
        anew(value, "to");
        if let Some(runs) = value.get_mut("runs").and_then(Value::as_array_mut) {
            runs.iter_mut().for_each(|run| anew(run, "link"));
        }
    }
}

// ── Taking site links away ───────────────────────────────────────────────────

/// Take the site links `keep` refuses out of a layer, keeping everything else: only `link` and
/// `link_new_tab` go. A run that says nothing afterwards goes, and equal neighbours are joined.
/// Returns how many links were taken. Changes `node` in place.
#[must_use]
pub fn without_site_links(node: &mut crate::Node, keep: &dyn Fn(&str) -> bool) -> usize {
    let mut removed = 0;
    if let Some(link) = &node.link {
        if let Some(to) = link.get("to").and_then(Value::as_str) {
            if is_site_target(to) && !keep(to) {
                removed += 1;
                node.link = None;
            }
        }
    }
    if let Some(body) = &mut node.text {
        let mut kept = Vec::new();
        for mut run in body.runs.drain(..) {
            if let Some(link) = run.style.link.clone() {
                if is_site_target(&link) && !keep(&link) {
                    removed += 1;
                    run.style.link = None;
                    run.style.link_new_tab = false;
                }
            }
            kept.push(run);
        }
        body.runs = crate::text_runs::normalize_runs(kept);
    }
    let mut dead: Vec<String> = Vec::new();
    for (key, value) in node.overrides.iter_mut() {
        if let Some(to) = value.get("to").and_then(Value::as_str) {
            if is_site_target(to) && !keep(to) {
                removed += 1;
                dead.push(key.clone());
                continue;
            }
        }
        if let Some(runs) = value.get_mut("runs").and_then(Value::as_array_mut) {
            let mut kept = Vec::new();
            for mut run in runs.drain(..) {
                if let Some(link) = run.get("link").and_then(Value::as_str).map(str::to_owned) {
                    if is_site_target(&link) && !keep(&link) {
                        removed += 1;
                        if let Some(obj) = run.as_object_mut() {
                            obj.remove("link");
                            obj.remove("link_new_tab");
                        }
                    }
                }
                kept.push(run);
            }
            *runs = kept;
        }
    }
    for key in dead {
        node.overrides.remove(&key);
    }
    removed
}

/// The internal (`page:` / `node:`) links of components, for the question before publishing and the message.
#[must_use]
pub fn site_links_of(components: &[crate::Component]) -> Vec<Value> {
    components
        .iter()
        .flat_map(links_of_component)
        .filter(|link| link["target"].as_str().is_some_and(is_site_target))
        .collect()
}

/// Every link of a layer, as JSON records: its own, its runs, and override values.
#[must_use]
pub fn links_of_node(node: &crate::Node) -> Vec<Value> {
    let mut out = Vec::new();
    if let Some(link) = &node.link {
        if let Some(to) = link.get("to").and_then(Value::as_str) {
            out.push(json!({"kind": "layer", "target": to}));
        }
    }
    if let Some(body) = &node.text {
        for run in &body.runs {
            if let Some(link) = &run.style.link {
                out.push(
                    json!({"kind": "run", "start": run.start, "end": run.end, "target": link}),
                );
            }
        }
    }
    for value in node.overrides.values() {
        out.extend(value_links(value));
    }
    out
}

fn value_links(value: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    if let Some(to) = value.get("to").and_then(Value::as_str) {
        out.push(json!({"kind": "override", "target": to}));
    }
    if let Some(runs) = value.get("runs").and_then(Value::as_array) {
        for run in runs {
            if let Some(link) = run.get("link").and_then(Value::as_str) {
                out.push(json!({
                    "kind": "override",
                    "start": run.get("start"),
                    "end": run.get("end"),
                    "target": link,
                }));
            }
        }
    }
    out
}

/// Every link of a component: its layers, property defaults and variant values.
#[must_use]
pub fn links_of_component(component: &crate::Component) -> Vec<Value> {
    let mut out = Vec::new();
    for node in &component.nodes {
        out.extend(links_of_node(node));
    }
    if let Some(properties) = &component.properties {
        for property in properties {
            out.extend(value_links(&property.default));
        }
    }
    if let Some(variants) = &component.variants {
        for variant in variants {
            for value in variant.properties.values() {
                out.extend(value_links(value));
            }
        }
    }
    out
}

/// Take refused site links out of a whole component: its layers, property defaults and variants.
#[must_use]
pub fn without_site_links_in_component(
    component: &mut crate::Component,
    keep: &dyn Fn(&str) -> bool,
) -> usize {
    let mut removed = 0;
    for node in &mut component.nodes {
        removed += without_site_links(node, keep);
    }
    let strip_value = |value: &mut Value, removed: &mut usize| {
        if let Some(to) = value.get("to").and_then(Value::as_str).map(str::to_owned) {
            if is_site_target(&to) && !keep(&to) {
                *removed += 1;
                if let Some(obj) = value.as_object_mut() {
                    obj.remove("to");
                }
            }
        }
        if let Some(runs) = value.get_mut("runs").and_then(Value::as_array_mut) {
            let mut kept = Vec::new();
            for mut run in runs.drain(..) {
                if let Some(link) = run.get("link").and_then(Value::as_str).map(str::to_owned) {
                    if is_site_target(&link) && !keep(&link) {
                        *removed += 1;
                        if let Some(obj) = run.as_object_mut() {
                            obj.remove("link");
                            obj.remove("link_new_tab");
                        }
                    }
                }
                kept.push(run);
            }
            *runs = kept;
        }
    };
    if let Some(properties) = &mut component.properties {
        for property in properties {
            strip_value(&mut property.default, &mut removed);
        }
    }
    if let Some(variants) = &mut component.variants {
        for variant in variants {
            for value in variant.properties.values_mut() {
                strip_value(value, &mut removed);
            }
        }
    }
    removed
}

fn is_link_or_button(node: &crate::Node) -> bool {
    matches!(
        node.element
            .as_ref()
            .and_then(|element| element.get("tag").and_then(Value::as_str)),
        Some("a" | "button")
    ) || matches!(node.semantic_role.as_deref(), Some("link" | "button"))
}

/// Pairs of a linked layer (or a layer written as a link or a button) around a layer inside it
/// that holds a link or is written as a link or a button. For a run link the inner range is given.
/// An instance counts as holding what its component holds; one that has a link around those inside
/// it is both of the pair. Mirrors `nestedLinks` in `links.ts`.
#[must_use]
pub fn nested_links(document: &crate::Document) -> Vec<Value> {
    let holds = |node: &crate::Node| node.link.is_some() || is_link_or_button(node);
    // What a component holds: a linked text counts too.
    let linked_text = |node: &crate::Node| {
        node.text
            .iter()
            .any(|body| body.runs.iter().any(|run| run.style.link.is_some()))
    };
    let holding: HashSet<&str> = document
        .components
        .iter()
        .filter(|component| {
            component
                .nodes
                .iter()
                .any(|node| holds(node) || linked_text(node))
        })
        .map(|component| component.id.as_str())
        .collect();
    let holding_inside: HashSet<&str> = document
        .components
        .iter()
        .filter(|component| {
            component
                .nodes
                .iter()
                .any(|node| linked_text(node) || (node.id != component.root_node_id && holds(node)))
        })
        .map(|component| component.id.as_str())
        .collect();
    let refers = |node: &crate::Node, set: &HashSet<&str>| {
        node.component_ref
            .as_ref()
            .is_some_and(|id| set.contains(id.as_str()))
    };
    let mut out = Vec::new();
    let pages = document.manifest.pages.iter().map(|page| &page.nodes);
    let components = document.components.iter().map(|component| &component.nodes);
    for nodes in pages.chain(components) {
        let by_id: HashMap<&str, &crate::Node> =
            nodes.iter().map(|node| (node.id.as_str(), node)).collect();
        for outer in nodes {
            if !holds(outer) {
                continue;
            }
            if outer.link.is_some() && refers(outer, &holding_inside) {
                out.push(json!({"outer": outer.id.as_str(), "inner": outer.id.as_str()}));
            }
            let mut seen: HashSet<&str> = HashSet::from([outer.id.as_str()]);
            let mut stack: Vec<&str> = outer.children.iter().rev().map(|id| id.as_str()).collect();
            while let Some(id) = stack.pop() {
                let Some(inner) = by_id.get(id) else { continue };
                if !seen.insert(id) {
                    continue;
                }
                if holds(inner) || refers(inner, &holding) {
                    out.push(json!({"outer": outer.id.as_str(), "inner": id}));
                }
                for run in inner.text.iter().flat_map(|body| &body.runs) {
                    if run.style.link.is_some() {
                        out.push(json!({
                            "outer": outer.id.as_str(), "inner": id,
                            "start": run.start, "end": run.end,
                        }));
                    }
                }
                stack.extend(inner.children.iter().rev().map(|id| id.as_str()));
            }
        }
    }
    out
}

// ── Every link, and where it is ──────────────────────────────────────────────

fn all_nodes(document: &crate::Document) -> Vec<&crate::Node> {
    document
        .manifest
        .pages
        .iter()
        .flat_map(|page| page.nodes.iter())
        .chain(
            document
                .components
                .iter()
                .flat_map(|component| component.nodes.iter()),
        )
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Slot {
    Layer,
    Run,
    Override,
    Default,
    Variant,
}

/// One link and where it is: a layer (with `key` in an override), or a property default or variant
/// value of a component.
#[derive(Debug, Clone)]
struct FoundLink {
    slot: Slot,
    node_id: Option<String>,
    component_id: Option<String>,
    property: Option<String>,
    variant: Option<BTreeMap<String, String>>,
    key: Option<String>,
    range: Option<(u64, u64)>,
    target: String,
}

type PlaceKey = (
    Slot,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<BTreeMap<String, String>>,
    Option<String>,
);

impl FoundLink {
    fn new(slot: Slot, target: &str) -> Self {
        Self {
            slot,
            node_id: None,
            component_id: None,
            property: None,
            variant: None,
            key: None,
            range: None,
            target: target.to_string(),
        }
    }

    /// The layer, override key or component value that holds the link.
    fn place(&self) -> PlaceKey {
        (
            self.slot,
            self.node_id.clone(),
            self.component_id.clone(),
            self.property.clone(),
            self.variant.clone(),
            self.key.clone(),
        )
    }

    /// The same record `links.ts` gives, without what does not apply.
    fn record(&self) -> Value {
        let mut out = json!({ "target": self.target });
        for (name, value) in [
            ("node_id", &self.node_id),
            ("component_id", &self.component_id),
            ("property", &self.property),
            ("key", &self.key),
        ] {
            if let Some(value) = value {
                out[name] = json!(value);
            }
        }
        if let Some(variant) = &self.variant {
            out["variant"] = json!(variant);
        }
        if let Some((start, end)) = self.range {
            out["start"] = json!(start);
            out["end"] = json!(end);
        }
        out
    }
}

/// The links of one override or component value, each made into a [`FoundLink`] by `place`.
fn found_in_value(value: &Value, place: impl Fn(&str) -> FoundLink, out: &mut Vec<FoundLink>) {
    for link in value_links(value) {
        let Some(target) = link["target"].as_str() else {
            continue;
        };
        let mut found = place(target);
        found.range = link["start"].as_u64().zip(link["end"].as_u64());
        out.push(found);
    }
}

/// Every link of the document: layers, their overrides, property defaults and variants.
fn all_links(document: &crate::Document) -> Vec<FoundLink> {
    let mut out = Vec::new();
    let of_node = |node: &crate::Node, out: &mut Vec<FoundLink>| {
        let id = node.id.as_str();
        let at = |slot: Slot, target: &str| FoundLink {
            node_id: Some(id.to_string()),
            ..FoundLink::new(slot, target)
        };
        if let Some(to) = node
            .link
            .as_ref()
            .and_then(|link| link.get("to"))
            .and_then(Value::as_str)
        {
            out.push(at(Slot::Layer, to));
        }
        for run in node.text.iter().flat_map(|body| body.runs.iter()) {
            if let Some(link) = &run.style.link {
                let mut found = at(Slot::Run, link);
                found.range = Some((run.start as u64, run.end as u64));
                out.push(found);
            }
        }
        for (key, value) in &node.overrides {
            found_in_value(
                value,
                |target| FoundLink {
                    key: Some(key.clone()),
                    ..at(Slot::Override, target)
                },
                out,
            );
        }
    };
    for node in document.manifest.pages.iter().flat_map(|page| &page.nodes) {
        of_node(node, &mut out);
    }
    for component in &document.components {
        for node in &component.nodes {
            of_node(node, &mut out);
        }
        let at = |slot: Slot, target: &str| FoundLink {
            component_id: Some(component.id.as_str().to_string()),
            ..FoundLink::new(slot, target)
        };
        for property in component.properties.iter().flatten() {
            found_in_value(
                &property.default,
                |target| FoundLink {
                    property: Some(property.name.clone()),
                    ..at(Slot::Default, target)
                },
                &mut out,
            );
        }
        for variant in component.variants.iter().flatten() {
            for (key, value) in &variant.properties {
                found_in_value(
                    value,
                    |target| FoundLink {
                        variant: Some(variant.combination.clone()),
                        key: Some(key.clone()),
                        ..at(Slot::Variant, target)
                    },
                    &mut out,
                );
            }
        }
    }
    out
}

// ── Targets, judged over a whole batch ───────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TargetState {
    NoPage,
    NoLayer,
    InComponent,
}

struct Targets<'a> {
    pages: HashSet<&'a str>,
    on_pages: HashSet<&'a str>,
    in_components: HashSet<&'a str>,
}

impl<'a> Targets<'a> {
    fn new(document: &'a crate::Document) -> Self {
        Self {
            pages: document
                .manifest
                .pages
                .iter()
                .map(|page| page.id.as_str())
                .collect(),
            on_pages: document
                .manifest
                .pages
                .iter()
                .flat_map(|page| page.nodes.iter().map(|node| node.id.as_str()))
                .collect(),
            in_components: document
                .components
                .iter()
                .flat_map(|component| component.nodes.iter().map(|node| node.id.as_str()))
                .collect(),
        }
    }

    /// Why the target of `link` does not work; `None` when it does.
    fn state(&self, link: &FoundLink) -> Option<TargetState> {
        if !is_site_target(&link.target) {
            return None;
        }
        let parsed = parse_link_target(&link.target).ok()?;
        let id = parsed.id.as_deref()?;
        match parsed.kind {
            LinkTargetKind::Address => None,
            LinkTargetKind::Page => (!self.pages.contains(id)).then_some(TargetState::NoPage),
            LinkTargetKind::Node => {
                if self.on_pages.contains(id) {
                    None
                } else if self.in_components.contains(id) {
                    Some(TargetState::InComponent)
                } else {
                    Some(TargetState::NoLayer)
                }
            }
        }
    }
}

/// Whether the layer, override key or component value that holds `link` was in `document`.
fn place_existed(document: &crate::Document, link: &FoundLink) -> bool {
    let node = |id: &Option<String>| {
        all_nodes(document)
            .into_iter()
            .find(|node| Some(node.id.as_str()) == id.as_deref())
    };
    let component = || {
        document
            .components
            .iter()
            .find(|component| Some(component.id.as_str()) == link.component_id.as_deref())
    };
    match link.slot {
        Slot::Layer | Slot::Run => node(&link.node_id).is_some(),
        Slot::Override => node(&link.node_id).is_some_and(|node| {
            link.key
                .as_ref()
                .is_some_and(|key| node.overrides.contains_key(key))
        }),
        Slot::Default => component().is_some_and(|component| {
            component
                .properties
                .iter()
                .flatten()
                .any(|property| Some(&property.name) == link.property.as_ref())
        }),
        Slot::Variant => component().is_some_and(|component| {
            component.variants.iter().flatten().any(|variant| {
                Some(&variant.combination) == link.variant.as_ref()
                    && link
                        .key
                        .as_ref()
                        .is_some_and(|key| variant.properties.contains_key(key))
            })
        }),
    }
}

fn target_message(link: &FoundLink, state: TargetState) -> String {
    let node = link.node_id.as_deref().unwrap_or_default();
    let component = link.component_id.as_deref().unwrap_or_default();
    let context = match link.slot {
        Slot::Layer => format!("link on node {node}"),
        Slot::Run => format!("run link on node {node}"),
        Slot::Override => format!("override {}", link.key.as_deref().unwrap_or_default()),
        Slot::Default => format!("property default of component {component}"),
        Slot::Variant => format!("variant property of component {component}"),
    };
    let id = link
        .target
        .split_once(':')
        .map_or(link.target.as_str(), |(_, id)| id);
    match state {
        TargetState::NoPage => format!("{context} points to page {id}, which is not there"),
        TargetState::NoLayer => format!("{context} points to layer {id}, which is not there"),
        TargetState::InComponent => {
            format!("{context} points to layer {id}, which lies in a component")
        }
    }
}

/// Why a batch must not leave the document as `after`; `None` when it may. A target that does not
/// work is refused only when the batch brought it: a place that had it keeps it, and a new place (a
/// pasted or copied layer, a new override) may take a target that `before` already held broken.
/// Mirrors `batchLinkIssue` in `links.ts`.
#[must_use]
pub fn batch_link_issue(before: &crate::Document, after: &crate::Document) -> Option<String> {
    let targets = Targets::new(after);
    let broken: Vec<(FoundLink, TargetState)> = all_links(after)
        .into_iter()
        .filter_map(|link| targets.state(&link).map(|state| (link, state)))
        .collect();
    if broken.is_empty() {
        return None;
    }
    let targets_before = Targets::new(before);
    let mut held: HashMap<PlaceKey, HashSet<String>> = HashMap::new();
    let mut held_broken: HashSet<String> = HashSet::new();
    for link in all_links(before) {
        if targets_before.state(&link).is_some() {
            held_broken.insert(link.target.clone());
        }
        held.entry(link.place()).or_default().insert(link.target);
    }
    broken
        .iter()
        .find(|(link, _)| {
            !held
                .get(&link.place())
                .is_some_and(|targets| targets.contains(&link.target))
                && !(held_broken.contains(&link.target) && !place_existed(before, link))
        })
        .map(|(link, state)| target_message(link, *state))
}

// ── Broken targets ───────────────────────────────────────────────────────────

/// What a link that points nowhere misses; `None` when its target is there or it is an address.
fn missing_of(pages: &HashSet<&str>, layers: &HashSet<&str>, target: &str) -> Option<&'static str> {
    let parsed = parse_link_target(target).ok()?;
    let id = parsed.id.as_deref()?;
    match parsed.kind {
        LinkTargetKind::Page => (!pages.contains(id)).then_some("page"),
        LinkTargetKind::Node => (!layers.contains(id)).then_some("layer"),
        LinkTargetKind::Address => None,
    }
}

fn broken_found(document: &crate::Document) -> Vec<(FoundLink, &'static str)> {
    let pages: HashSet<&str> = document
        .manifest
        .pages
        .iter()
        .map(|page| page.id.as_str())
        .collect();
    let layers: HashSet<&str> = all_nodes(document)
        .into_iter()
        .map(|node| node.id.as_str())
        .collect();
    all_links(document)
        .into_iter()
        .filter_map(|link| missing_of(&pages, &layers, &link.target).map(|missing| (link, missing)))
        .collect()
}

/// The links of `document` whose page or layer is not there. Deleting a target leaves them; undo heals.
#[must_use]
pub fn broken_links(document: &crate::Document) -> Vec<Value> {
    broken_found(document)
        .into_iter()
        .map(|(link, missing)| {
            let mut record = link.record();
            record["missing"] = json!(missing);
            record
        })
        .collect()
}

fn find_node<'a>(document: &'a crate::Document, id: &str) -> Option<&'a crate::Node> {
    all_nodes(document)
        .into_iter()
        .find(|node| node.id.as_str() == id)
}

/// `runs` without the link of the run at `start`..`end`; a run that says nothing afterwards goes.
fn without_run_link(runs: &[Value], start: u64, end: u64) -> Vec<Value> {
    runs.iter()
        .filter_map(|run| {
            let mut run = run.clone();
            if run["start"].as_u64() == Some(start) && run["end"].as_u64() == Some(end) {
                let map = run.as_object_mut()?;
                map.remove("link");
                map.remove("link_new_tab");
                if map.keys().all(|key| key == "start" || key == "end") {
                    return None;
                }
            }
            Some(run)
        })
        .collect()
}

fn clear_run_fix(node: &crate::Node, start: u64, end: u64) -> Value {
    let runs: Vec<Value> = node
        .text
        .iter()
        .flat_map(|body| body.runs.iter())
        .map(|run| serde_json::to_value(run).unwrap_or(Value::Null))
        .collect();
    json!({ "SetTextRuns": { "id": node.id.as_str(), "runs": without_run_link(&runs, start, end) } })
}

/// An override or variant value without the one link at `range`: null when the value was only the link.
fn without_value_link(value: &Value, range: Option<(u64, u64)>) -> Value {
    let (Some((start, end)), Some(map)) = (range, value.as_object()) else {
        return Value::Null;
    };
    let mut map = map.clone();
    let runs = map.remove("runs");
    let kept = without_run_link(
        runs.as_ref()
            .and_then(Value::as_array)
            .map_or(&[], Vec::as_slice),
        start,
        end,
    );
    if !kept.is_empty() {
        map.insert("runs".to_string(), Value::Array(kept));
    }
    Value::Object(map)
}

fn fix_of(document: &crate::Document, link: &FoundLink) -> Option<Value> {
    if link.slot == Slot::Default {
        return None;
    }
    if link.slot == Slot::Variant {
        let component = document
            .components
            .iter()
            .find(|component| Some(component.id.as_str()) == link.component_id.as_deref())?;
        let mut variants = component.variants.clone()?;
        for variant in &mut variants {
            if Some(&variant.combination) != link.variant.as_ref() {
                continue;
            }
            if let Some(value) = variant.properties.get_mut(link.key.as_deref()?) {
                *value = without_value_link(value, link.range);
            }
        }
        return Some(
            json!({ "UpdateComponent": { "id": component.id.as_str(), "patch": { "variants": variants } } }),
        );
    }
    let node = find_node(document, link.node_id.as_deref()?)?;
    match link.slot {
        Slot::Layer => Some(
            json!({ "UpdateNode": { "id": node.id.as_str(), "patch": { "link": Value::Null } } }),
        ),
        Slot::Run => link
            .range
            .map(|(start, end)| clear_run_fix(node, start, end)),
        _ => {
            let key = link.key.as_deref()?;
            let value = without_value_link(node.overrides.get(key)?, link.range);
            Some(
                json!({ "SetOverride": { "instance_id": node.id.as_str(), "key": key, "value": value } }),
            )
        }
    }
}

/// Broken and nested links, each with a fix that takes only that link away. A problem without a link
/// to take, or in a value that no command writes, has no fix.
#[must_use]
pub fn link_problems(document: &crate::Document) -> Vec<Value> {
    let mut out = Vec::new();
    for (link, missing) in broken_found(document) {
        let mut entry = link.record();
        entry["kind"] = json!("broken");
        entry["missing"] = json!(missing);
        if let Some(fix) = fix_of(document, &link) {
            entry["fix"] = fix;
        }
        out.push(entry);
    }
    for pair in nested_links(document) {
        let Some(inner_id) = pair["inner"].as_str() else {
            continue;
        };
        let Some(node) = find_node(document, inner_id) else {
            continue;
        };
        let mut entry = json!({
            "kind": "nested",
            "node_id": inner_id,
            "outer": pair["outer"].clone(),
        });
        if let (Some(start), Some(end)) = (pair["start"].as_u64(), pair["end"].as_u64()) {
            entry["start"] = json!(start);
            entry["end"] = json!(end);
            entry["fix"] = clear_run_fix(node, start, end);
        } else {
            let outer = pair["outer"]
                .as_str()
                .and_then(|id| find_node(document, id));
            if let Some(linked) = [Some(node), outer]
                .into_iter()
                .flatten()
                .find(|node| node.link.is_some())
            {
                entry["fix"] = json!({ "UpdateNode": { "id": linked.id.as_str(), "patch": { "link": Value::Null } } });
            }
        }
        out.push(entry);
    }
    out
}

/// The links that point at one of the pages or layers `ids` names.
#[must_use]
pub fn links_to(document: &crate::Document, ids: &[&str]) -> Vec<Value> {
    all_links(document)
        .into_iter()
        .filter(|link| {
            parse_link_target(&link.target)
                .ok()
                .and_then(|parsed| parsed.id)
                .is_some_and(|id| ids.contains(&id.as_str()))
        })
        .map(|link| link.record())
        .collect()
}

#[cfg(test)]
mod record_cases {
    #[test]
    fn a_file_is_taken_and_refused_as_the_other_core_does() {
        let shared: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/links-record-cases.json"
        ))
        .unwrap();
        let mut wrong = Vec::new();
        for case in shared["cases"].as_array().unwrap() {
            let mut document = shared["document"].clone();
            let node = &mut document["manifest"]["pages"][0]["nodes"][0];
            if case["field"] == "link" {
                node["link"] = case["value"].clone();
            } else {
                node["text"]["runs"] = case["value"].clone();
            }
            let taken = crate::from_json(&document.to_string())
                .and_then(|document| crate::validate(&document))
                .is_ok();
            if taken != case["ok"].as_bool().unwrap() {
                wrong.push(case["name"].as_str().unwrap().to_string());
            }
        }
        assert_eq!(wrong, Vec::<String>::new());
    }
}
