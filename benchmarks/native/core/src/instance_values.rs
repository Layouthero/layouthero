//! The tokens, pictures and saved styles inside an instance's values (`overrides`).
//! A value is read by the property its key ends in, nested paths included: `box.surface.fills`,
//! `inner/box.surface.fills` and `pic.asset_ref` all end in their property. Mirrors `instanceValues.ts`.

use std::collections::BTreeSet;

use serde_json::Value;

/// The property a key ends in: after the last `/`, after the first `.` (the layer id). The main layer
/// may be named without its id: a look key such as `surface.fills` is its own property.
#[must_use]
pub fn override_property(key: &str) -> &str {
    let last = key.rsplit('/').next().unwrap_or(key);
    if LOOK_PROPERTIES.contains(&last) {
        return last;
    }
    match last.find('.') {
        Some(dot) => &last[dot + 1..],
        None => last,
    }
}

/// The look keys of 0.3.6: the properties an own look value is set under.
pub const LOOK_PROPERTIES: &[&str] = &[
    "surface.fills",
    "surface.strokes",
    "surface.shadows",
    "surface.blur",
    "surface.more_blur",
    "asset_ref",
    "style",
    "effect_style",
];

/// The tokens, pictures and saved styles an instance's values hold.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct InstanceValueUses {
    pub tokens: Vec<String>,
    pub assets: Vec<String>,
    pub styles: Vec<String>,
}

fn walk_value(value: &Value, tokens: &mut BTreeSet<String>, assets: &mut BTreeSet<String>) {
    match value {
        Value::Array(items) => {
            for item in items {
                walk_value(item, tokens, assets);
            }
        }
        Value::Object(entries) => {
            for (key, child) in entries {
                if let Value::String(text) = child {
                    match key.as_str() {
                        "token_id" | "color_token" | "width_token" => {
                            tokens.insert(text.clone());
                        }
                        "asset_ref" if !text.is_empty() => {
                            assets.insert(text.clone());
                        }
                        _ => {}
                    }
                }
                walk_value(child, tokens, assets);
            }
        }
        _ => {}
    }
}

/// The tokens and pictures one value holds, at any depth.
#[must_use]
pub fn value_uses(value: &Value) -> (Vec<String>, Vec<String>) {
    let mut tokens = BTreeSet::new();
    let mut assets = BTreeSet::new();
    walk_value(value, &mut tokens, &mut assets);
    (tokens.into_iter().collect(), assets.into_iter().collect())
}

/// The tokens, pictures and saved styles an instance's values hold, by the property each key ends in.
/// A `style` or `effect_style` value that is a string names a saved style; the other values are read
/// at any depth for token and picture references.
#[must_use]
pub fn instance_value_uses(
    overrides: &std::collections::BTreeMap<String, Value>,
) -> InstanceValueUses {
    let mut uses = InstanceValueUses::default();
    let mut tokens = BTreeSet::new();
    let mut assets = BTreeSet::new();
    let mut styles = BTreeSet::new();
    for (key, value) in overrides {
        let property = override_property(key);
        if (property == "style" || property == "effect_style")
            && let Value::String(id) = value
        {
            styles.insert(id.clone());
        }
        if property == "asset_ref"
            && let Value::String(id) = value
            && !id.is_empty()
        {
            assets.insert(id.clone());
        }
        let (found_tokens, found_assets) = value_uses(value);
        tokens.extend(found_tokens);
        assets.extend(found_assets);
    }
    uses.tokens = tokens.into_iter().collect();
    uses.assets = assets.into_iter().collect();
    uses.styles = styles.into_iter().collect();
    uses
}

/// Like `instance_value_uses`, but only for the look keys of 0.3.6. For places whose answer must not
/// change for a file that has no new keys (archive dependencies).
#[must_use]
pub fn look_value_uses(overrides: &std::collections::BTreeMap<String, Value>) -> InstanceValueUses {
    let scoped: std::collections::BTreeMap<String, Value> = overrides
        .iter()
        .filter(|(key, _)| LOOK_PROPERTIES.contains(&override_property(key)))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect();
    instance_value_uses(&scoped)
}
