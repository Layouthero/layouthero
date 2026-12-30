//! The order of release 0.5.1 "Order and overlap" (`layout.order.1`): `reverse` on a row, a
//! column and a wrapping row, `stacking` on any auto layout, and `stack_order` on an item of one.
//! The feature is declared only when one of them is used; a document that uses none of them keeps
//! its bytes. `format_version` stays 1, and an older build refuses a document that declares the
//! feature instead of drawing it in layer order. Mirrors `layoutOrder.ts` in the TypeScript core.

use crate::{Document, Layout, Node};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

pub const LAYOUT_ORDER_FEATURE: &str = "layout.order.1";

/// Siblings draw first on top instead of last. The default is a missing key and never stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stacking {
    FirstOnTop,
}

/// Deserializer for `Layout::Row`/`Column`/`Wrap::reverse`: absent, `null` and `false` are all
/// `None`; only `true` is stored.
pub(crate) fn deserialize_reverse<'de, D>(deserializer: D) -> Result<Option<bool>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Option::<Value>::deserialize(deserializer)?;
    match value {
        None | Some(Value::Null) | Some(Value::Bool(false)) => Ok(None),
        Some(Value::Bool(true)) => Ok(Some(true)),
        Some(raw) => Err(serde::de::Error::custom(format!("invalid reverse {raw}"))),
    }
}

/// Deserializer for `Layout::stacking`: absent and `null` are `None`; only `"first_on_top"` is stored.
pub(crate) fn deserialize_stacking<'de, D>(deserializer: D) -> Result<Option<Stacking>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Option::<Value>::deserialize(deserializer)?;
    match value {
        None | Some(Value::Null) => Ok(None),
        Some(raw) => serde_json::from_value(raw)
            .map(Some)
            .map_err(serde::de::Error::custom),
    }
}

/// Parse `reverse` of a layout body from an override; absent, `null` and `false` mean not reversed.
pub(crate) fn parse_reverse(body: &serde_json::Map<String, Value>) -> Result<Option<bool>, String> {
    match body.get("reverse") {
        None | Some(Value::Null) | Some(Value::Bool(false)) => Ok(None),
        Some(Value::Bool(true)) => Ok(Some(true)),
        Some(raw) => Err(format!("invalid reverse {raw}")),
    }
}

/// Parse `stacking` of a layout body from an override; absent and `null` mean last on top.
pub(crate) fn parse_stacking(
    body: &serde_json::Map<String, Value>,
) -> Result<Option<Stacking>, String> {
    match body.get("stacking") {
        None | Some(Value::Null) => Ok(None),
        Some(raw) => {
            serde_json::from_value(raw.clone()).map_err(|_| format!("invalid stacking {raw}"))
        }
    }
}

/// The stored form of a `stack_order`: a whole number from -99 to 99. `0`, `null` and absent are
/// all a missing key.
#[must_use]
pub fn normalized_stack_order(value: Option<i64>) -> Option<i64> {
    match value {
        Some(v) if v != 0 && (-99..=99).contains(&v) => Some(v),
        _ => None,
    }
}

/// Validate a `stack_order` value read from a file or a command. Null when valid or absent.
#[must_use]
pub fn stack_order_error(value: Option<&Value>) -> Option<String> {
    match value {
        None | Some(Value::Null) => None,
        Some(Value::Number(n)) => {
            let v = n.as_i64();
            match v {
                Some(v) if (-99..=99).contains(&v) => None,
                Some(_) => Some("stack_order must be between -99 and 99".to_string()),
                None => Some("stack_order must be a whole number".to_string()),
            }
        }
        Some(_) => Some("stack_order must be a whole number".to_string()),
    }
}

#[must_use]
pub fn layout_is_reverse(layout: &Layout) -> bool {
    match layout {
        Layout::Row { reverse, .. }
        | Layout::Column { reverse, .. }
        | Layout::Wrap { reverse, .. } => *reverse == Some(true),
        Layout::Grid { .. } | Layout::None => false,
    }
}

#[must_use]
pub fn layout_stacking(layout: &Layout) -> Option<Stacking> {
    match layout {
        Layout::Row { stacking, .. }
        | Layout::Column { stacking, .. }
        | Layout::Wrap { stacking, .. }
        | Layout::Grid { stacking, .. } => *stacking,
        Layout::None => None,
    }
}

#[must_use]
pub fn layout_uses_order(layout: &Layout) -> bool {
    layout_is_reverse(layout) || layout_stacking(layout).is_some()
}

fn is_layout_key(key: &str) -> bool {
    key.strip_suffix("layout")
        .is_some_and(|rest| rest.is_empty() || rest.ends_with(['.', '/']))
}

/// An override keeps a layout either as `{"kind": "row", ...}` or as `{"row": {...}}`.
fn is_used_in_value(value: &Value) -> bool {
    let set = |body: &Value| {
        body.get("reverse")
            .is_some_and(|raw| *raw == Value::Bool(true))
            || body
                .get("stacking")
                .and_then(Value::as_str)
                .is_some_and(|raw| raw == "first_on_top")
    };
    set(value)
        || ["row", "column", "wrap", "grid"]
            .iter()
            .any(|kind| value.get(kind).is_some_and(set))
}

fn is_used_in_properties(properties: &BTreeMap<String, Value>) -> bool {
    properties
        .iter()
        .any(|(key, value)| is_layout_key(key) && is_used_in_value(value))
}

/// Whether `document` needs a build with [`LAYOUT_ORDER_FEATURE`].
#[must_use]
pub fn uses_order(document: &Document) -> bool {
    let in_node = |node: &Node| {
        normalized_stack_order(node.stack_order).is_some()
            || layout_uses_order(&node.layout)
            || node.width_overrides.iter().any(|item| {
                item.set.layout.as_ref().is_some_and(layout_uses_order)
                    || item
                        .set
                        .stack_order
                        .and_then(|order| order)
                        .is_some_and(|order| normalized_stack_order(Some(order)).is_some())
            })
            || is_used_in_properties(&node.overrides)
    };
    document
        .manifest
        .pages
        .iter()
        .flat_map(|page| page.nodes.iter())
        .any(in_node)
        || document.components.iter().any(|component| {
            component.nodes.iter().any(in_node)
                || component
                    .variants
                    .iter()
                    .flatten()
                    .any(|variant| is_used_in_properties(&variant.properties))
                || component.properties.iter().flatten().any(|property| {
                    property.target.as_deref().is_some_and(is_layout_key)
                        && is_used_in_value(&property.default)
                })
        })
}

/// The drawing order of the children of one auto layout: by `stack_order` (lower first), then by
/// layer order, which `first_on_top` turns round. The ONE ordering rule for drawing and hit
/// testing; reading and keyboard order stay in layer order. Returns child indices, first drawn
/// first. A parent without an auto layout keeps layer order: `stack_order` does nothing there.
#[must_use]
pub fn ordered_child_indices(children: &[Node], layout: &Layout) -> Vec<usize> {
    let mut indices: Vec<usize> = (0..children.len()).collect();
    if matches!(layout, Layout::None) {
        return indices;
    }
    let first_on_top = layout_stacking(layout) == Some(Stacking::FirstOnTop);
    indices.sort_by(|&a, &b| {
        let by_stack = normalized_stack_order(children[a].stack_order)
            .unwrap_or(0)
            .cmp(&normalized_stack_order(children[b].stack_order).unwrap_or(0));
        match by_stack {
            std::cmp::Ordering::Equal => {
                if first_on_top {
                    b.cmp(&a)
                } else {
                    a.cmp(&b)
                }
            }
            other => other,
        }
    });
    indices
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Alignment, Padding};

    fn padding() -> Padding {
        Padding {
            top: 0.0,
            right: 0.0,
            bottom: 0.0,
            left: 0.0,
        }
    }

    #[test]
    fn reverse_and_stacking_use_the_order_feature() {
        assert!(layout_uses_order(&Layout::Row {
            baseline: false,
            strokes_take_space: false,
            gap: 8.0,
            padding: padding(),
            align: Alignment::Start,
            distribute: None,
            reverse: Some(true),
            stacking: None,
        }));
        assert!(layout_uses_order(&Layout::Grid {
            baseline: false,
            strokes_take_space: false,
            columns: 2,
            gap: 8.0,
            row_gap: 4.0,
            padding: padding(),
            align: Alignment::Start,
            column_tracks: None,
            row_tracks: None,
            stacking: Some(Stacking::FirstOnTop),
        }));
        assert!(!layout_uses_order(&Layout::Column {
            baseline: false,
            strokes_take_space: false,
            gap: 8.0,
            padding: padding(),
            align: Alignment::Start,
            distribute: None,
            reverse: None,
            stacking: None,
        }));
    }

    #[test]
    fn children_draw_by_stack_order_then_layer_order() {
        let child = |order: Option<i64>| {
            let mut node: Node = serde_json::from_value(serde_json::json!({
                "id": "c", "kind": "rect", "name": "c", "parent_id": null, "children": [],
                "visible": true, "locked": false,
                "geometry": {"x": 0.0, "y": 0.0, "width": 10.0, "height": 10.0, "rotation": 0.0},
                "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0.0, 0.0],
                "max": [1000.0, 1000.0], "paint": "none", "asset_ref": null,
                "component_ref": null, "overrides": {}, "semantic_role": null
            }))
            .unwrap();
            node.stack_order = order;
            node
        };
        let row = Layout::Row {
            baseline: false,
            strokes_take_space: false,
            gap: 0.0,
            padding: padding(),
            align: Alignment::Start,
            distribute: None,
            reverse: None,
            stacking: None,
        };
        let children = vec![child(Some(2)), child(None), child(Some(-1))];
        assert_eq!(ordered_child_indices(&children, &row), vec![2, 1, 0]);
        let first_on_top = Layout::Row {
            baseline: false,
            strokes_take_space: false,
            gap: 0.0,
            padding: padding(),
            align: Alignment::Start,
            distribute: None,
            reverse: None,
            stacking: Some(Stacking::FirstOnTop),
        };
        let plain = vec![child(None), child(None), child(None)];
        assert_eq!(ordered_child_indices(&plain, &first_on_top), vec![2, 1, 0]);
        assert_eq!(ordered_child_indices(&plain, &row), vec![0, 1, 2]);
        assert_eq!(
            ordered_child_indices(&children, &Layout::None),
            vec![0, 1, 2],
            "stack_order does nothing outside an auto layout"
        );
    }

    #[test]
    fn reverse_false_and_stack_order_zero_are_not_stored() {
        assert_eq!(normalized_stack_order(Some(0)), None);
        assert_eq!(normalized_stack_order(Some(-99)), Some(-99));
        assert_eq!(normalized_stack_order(Some(100)), None);
        let layout = Layout::Row {
            baseline: false,
            strokes_take_space: false,
            gap: 8.0,
            padding: padding(),
            align: Alignment::Start,
            distribute: None,
            reverse: None,
            stacking: None,
        };
        let text = serde_json::to_string(&layout).unwrap();
        assert!(!text.contains("reverse"));
        assert!(!text.contains("stacking"));
    }
}
