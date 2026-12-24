//! Opacity of a layer (`paint.opacity.1`): the layer and what is in it fade as one picture.
//!
//! The field is optional and omitted when unused, so other documents keep their bytes. Absent
//! means 1. Nested opacities multiply. Mirrors `opacity.ts`.

use serde_json::Value;
use std::collections::BTreeMap;

use crate::{Component, Node};

pub const PAINT_OPACITY_FEATURE: &str = "paint.opacity.1";

/// Whether `opacity` may be the opacity of a layer.
#[must_use]
pub fn is_opacity(opacity: f64) -> bool {
    (0.0..=1.0).contains(&opacity)
}

/// `opacity` as written in JSON; `null` is the absent value.
///
/// # Errors
/// Returns a message for anything but a number from 0 to 1 and `null`.
pub fn parse_opacity(value: &Value) -> Result<Option<f64>, String> {
    if value.is_null() {
        return Ok(None);
    }
    value
        .as_f64()
        .filter(|opacity| is_opacity(*opacity))
        .map(Some)
        .ok_or_else(|| "opacity must be a number from 0 to 1".to_string())
}

impl Node {
    /// How opaque the layer is drawn: 1 without a usable value.
    #[must_use]
    pub fn layer_opacity(&self) -> f64 {
        self.opacity
            .as_ref()
            .and_then(|value| parse_opacity(value).ok().flatten())
            .unwrap_or(1.0)
    }
}

/// The opacity of a layer that is inside another, as a layer holds it.
#[must_use]
pub fn combined_opacity(outer: &Node, inner: &Node) -> Option<Value> {
    if outer.opacity.is_none() {
        return inner.opacity.clone();
    }
    let both = outer.layer_opacity() * inner.layer_opacity();
    (both < 1.0).then(|| Value::from(both))
}

/// Whether `key` names the opacity of a layer, directly or behind a layer path.
fn is_opacity_key(key: &str) -> bool {
    key.strip_suffix("opacity")
        .is_some_and(|rest| rest.is_empty() || rest.ends_with(['.', '/']))
}

/// Whether a layer needs [`PAINT_OPACITY_FEATURE`].
pub(crate) fn node_uses_opacity(node: &Node) -> bool {
    node.opacity
        .as_ref()
        .is_some_and(|value| parse_opacity(value).is_ok())
        || node.overrides.keys().any(|key| is_opacity_key(key))
}

/// Whether a component needs [`PAINT_OPACITY_FEATURE`], apart from its layers.
pub(crate) fn component_uses_opacity(component: &Component) -> bool {
    component
        .variants
        .iter()
        .flatten()
        .any(|variant| variant.properties.keys().any(|key| is_opacity_key(key)))
        || component
            .overrides_whitelist
            .iter()
            .any(|key| is_opacity_key(key))
        || component
            .properties
            .iter()
            .flatten()
            .filter_map(|property| property.target.as_deref())
            .any(is_opacity_key)
}

/// Why a command must not write `next`: it brings in an opacity that is not valid. A value the
/// layer already had is left alone, so an old layer stays editable.
#[must_use]
pub fn unusable_opacity(next: Option<&Value>, before: Option<&Value>) -> Option<String> {
    next.filter(|value| before != Some(*value))
        .and_then(|value| parse_opacity(value).err())
}

/// [`unusable_opacity`] for the override and variant values of a map; entries that are already
/// there are left alone.
#[must_use]
pub fn unusable_opacity_in_properties(
    next: &BTreeMap<String, Value>,
    before: Option<&BTreeMap<String, Value>>,
) -> Option<String> {
    next.iter()
        .filter(|(key, _)| is_opacity_key(key))
        .find_map(|(key, value)| unusable_opacity(Some(value), before.and_then(|map| map.get(key))))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{from_json, to_json, validate_strict};
    use serde_json::json;

    /// The minimal document, its first layer with `opacity` as given.
    fn document(opacity: Option<Value>) -> Value {
        let mut doc: Value =
            serde_json::from_str(include_str!("../fixtures/minimal.json")).unwrap();
        if let Some(opacity) = opacity {
            doc["manifest"]["pages"][0]["nodes"][0]["opacity"] = opacity;
        }
        doc
    }

    fn written(doc: &Value) -> Value {
        let document = from_json(&doc.to_string()).unwrap();
        validate_strict(&document).unwrap();
        serde_json::from_str(&to_json(&document).unwrap()).unwrap()
    }

    #[test]
    fn only_a_usable_value_needs_the_feature_and_every_value_is_kept() {
        let without = written(&document(None));
        assert!(without["manifest"].get("required_features").is_none());
        assert_eq!(written(&document(Some(Value::Null))), without);
        for value in [json!(0), json!(0.3), json!(1)] {
            let out = written(&document(Some(value.clone())));
            assert_eq!(out["manifest"]["pages"][0]["nodes"][0]["opacity"], value);
            assert_eq!(
                out["manifest"]["required_features"],
                json!([PAINT_OPACITY_FEATURE])
            );
        }
        for value in [json!("half"), json!(1.5), json!(-1), json!({})] {
            let out = written(&document(Some(value.clone())));
            assert_eq!(out["manifest"]["pages"][0]["nodes"][0]["opacity"], value);
            assert!(out["manifest"].get("required_features").is_none());
            let read = from_json(&out.to_string()).unwrap();
            assert!((read.manifest.pages[0].nodes[0].layer_opacity() - 1.0).abs() < f64::EPSILON);
        }
    }
}
