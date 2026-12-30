//! Distribution along the main axis (`layout.distribute.1`).
//!
//! `align` of a row, a column or a wrapping row places both axes. The optional `distribute` takes
//! the main axis over, so that `align` keeps only the cross axis. Without the field a document
//! keeps its bytes and its picture; `format_version` stays 1 and a document that uses the field
//! declares the feature, so an older build refuses it instead of drawing it wrong.

use crate::{Alignment, Document, Layout, Node};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

pub const LAYOUT_DISTRIBUTE_FEATURE: &str = "layout.distribute.1";

/// Where the children of a row, a column or a wrapping row stand along the main axis.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Distribution {
    Start,
    Center,
    End,
    /// Equal spaces between the children, on top of the gap.
    Between,
    /// Half the leftover on each side of every child (`layout.space.1`).
    Around,
    /// The leftover split into equal spaces, ends included (`layout.space.1`).
    Evenly,
}

impl Distribution {
    fn alignment(self) -> Alignment {
        match self {
            Self::Start => Alignment::Start,
            Self::Center => Alignment::Center,
            Self::End => Alignment::End,
            // `around` and `evenly` have no `Alignment` word: solvers ask for
            // [`Layout::main_distribution`] and place them directly.
            Self::Between | Self::Around | Self::Evenly => Alignment::Justify,
        }
    }
}

impl Layout {
    /// The `distribute` field of a row, a column or a wrapping row.
    #[must_use]
    pub fn distribution(&self) -> Option<Distribution> {
        match self {
            Layout::Row { distribute, .. }
            | Layout::Column { distribute, .. }
            | Layout::Wrap { distribute, .. } => *distribute,
            Layout::Grid { .. } | Layout::None => None,
        }
    }

    /// The rule of the main axis: `distribute`, or `align` when the layout has no such field,
    /// as a distribution. `Justify` means equal spaces between the children.
    #[must_use]
    pub fn main_distribution(&self) -> Distribution {
        self.distribution()
            .unwrap_or_else(|| match self.main_align() {
                Alignment::Start => Distribution::Start,
                Alignment::Center => Distribution::Center,
                Alignment::End => Distribution::End,
                Alignment::Justify => Distribution::Between,
            })
    }

    /// Whether items stand on a common first baseline (`layout.item.1`); only a row or a wrap
    /// puts it into effect.
    #[must_use]
    pub fn baseline(&self) -> bool {
        match self {
            Layout::Row { baseline, .. }
            | Layout::Column { baseline, .. }
            | Layout::Wrap { baseline, .. }
            | Layout::Grid { baseline, .. } => *baseline,
            Layout::None => false,
        }
    }

    /// Whether strokes take room here (`layout.space.1`): the inner part of the frame's own stroke
    /// adds to its padding, and the outer part of an item's stroke is kept free around the item.
    #[must_use]
    pub fn strokes_take_space(&self) -> bool {
        match self {
            Layout::Row {
                strokes_take_space, ..
            }
            | Layout::Column {
                strokes_take_space, ..
            }
            | Layout::Wrap {
                strokes_take_space, ..
            }
            | Layout::Grid {
                strokes_take_space, ..
            } => *strokes_take_space,
            Layout::None => false,
        }
    }

    /// The rule of the main axis: `distribute`, or `align` when the layout has no such field.
    /// `Justify` means equal spaces between the children.
    #[must_use]
    pub fn main_align(&self) -> Alignment {
        match self {
            Layout::Row { align, .. }
            | Layout::Column { align, .. }
            | Layout::Wrap { align, .. }
            | Layout::Grid { align, .. } => {
                self.distribution().map_or(*align, Distribution::alignment)
            }
            Layout::None => Alignment::Start,
        }
    }
}

/// `distribute` of a layout in an override; absent and `null` mean that `align` places both axes.
pub(crate) fn parse_distribution(
    body: &serde_json::Map<String, Value>,
) -> Result<Option<Distribution>, String> {
    match body.get("distribute") {
        None | Some(Value::Null) => Ok(None),
        Some(raw) => serde_json::from_value(raw.clone())
            .map(Some)
            .map_err(|_| format!("invalid layout distribution {raw}")),
    }
}

fn is_layout_key(key: &str) -> bool {
    key.strip_suffix("layout")
        .is_some_and(|rest| rest.is_empty() || rest.ends_with(['.', '/']))
}

/// An override keeps a layout either as `{"kind": "row", ...}` or as `{"row": {...}}`.
fn is_used_in_value(value: &Value) -> bool {
    let set = |body: &Value| body.get("distribute").is_some_and(|raw| !raw.is_null());
    set(value)
        || ["row", "column", "wrap"]
            .iter()
            .any(|kind| value.get(kind).is_some_and(set))
}

fn is_used_in_properties(properties: &BTreeMap<String, Value>) -> bool {
    properties
        .iter()
        .any(|(key, value)| is_layout_key(key) && is_used_in_value(value))
}

/// Whether `document` needs a build with [`LAYOUT_DISTRIBUTE_FEATURE`].
#[must_use]
pub fn uses_distribution(document: &Document) -> bool {
    let in_node = |node: &Node| {
        node.layout.distribution().is_some()
            || node.width_overrides.iter().any(|item| {
                item.set
                    .layout
                    .as_ref()
                    .is_some_and(|layout| layout.distribution().is_some())
            })
            || is_used_in_properties(&node.overrides)
    };
    let mut page_nodes = document
        .manifest
        .pages
        .iter()
        .flat_map(|page| page.nodes.iter());
    page_nodes.any(in_node)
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{SUPPORTED_FORMAT_FEATURES, from_json, to_json};
    use serde_json::json;

    fn document(layout: &Value) -> Value {
        let mut doc: Value =
            serde_json::from_str(include_str!("../fixtures/minimal.json")).unwrap();
        doc["manifest"]["pages"][0]["nodes"][0]["layout"] = layout.clone();
        doc
    }

    fn flow(kind: &str, distribute: Option<Value>) -> Value {
        let mut body = json!({
            "gap": 8.0, "align": "center",
            "padding": {"top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0}
        });
        if kind == "wrap" {
            body["row_gap"] = json!(4.0);
        }
        if let Some(value) = distribute {
            body["distribute"] = value;
        }
        json!({ kind: body })
    }

    #[test]
    fn the_field_survives_a_round_trip_and_declares_the_feature() {
        assert!(SUPPORTED_FORMAT_FEATURES.contains(&LAYOUT_DISTRIBUTE_FEATURE));
        for kind in ["row", "column", "wrap"] {
            for value in ["start", "center", "end", "between", "around", "evenly"] {
                let raw = document(&flow(kind, Some(json!(value)))).to_string();
                let out = to_json(&from_json(&raw).unwrap()).unwrap();
                let out: Value = serde_json::from_str(&out).unwrap();
                let node = &out["manifest"]["pages"][0]["nodes"][0];
                assert_eq!(node["layout"][kind]["distribute"], value);
                // `around` and `evenly` are the values of `layout.space.1` on top of the field.
                let mut features = vec![json!(LAYOUT_DISTRIBUTE_FEATURE)];
                if matches!(value, "around" | "evenly") {
                    features.push(json!("layout.space.1"));
                }
                assert_eq!(out["manifest"]["required_features"], json!(features));
            }
        }
    }

    #[test]
    fn a_layout_without_the_field_keeps_its_bytes() {
        for kind in ["row", "column", "wrap"] {
            for raw in [flow(kind, None), flow(kind, Some(Value::Null))] {
                let read = from_json(&document(&raw).to_string()).unwrap();
                let layout = &read.manifest.pages[0].nodes[0].layout;
                assert_eq!(layout.distribution(), None);
                assert_eq!(layout.main_align(), Alignment::Center);
                let out = to_json(&read).unwrap();
                assert!(!out.contains("distribute"));
                assert!(!out.contains("required_features"));
            }
        }
    }

    #[test]
    fn an_unknown_value_is_refused() {
        for value in [json!("justify"), json!("space-between"), json!(1)] {
            let layout = flow("row", Some(value));
            assert!(from_json(&document(&layout).to_string()).is_err());
            assert!(parse_distribution(layout["row"].as_object().unwrap()).is_err());
        }
    }

    #[test]
    fn overrides_declare_the_feature_only_with_a_layout_that_uses_it() {
        let used = |key: &str, value: Value| {
            is_used_in_properties(&BTreeMap::from([(key.to_string(), value)]))
        };
        let row = flow("row", Some(json!("between")));
        assert!(used("layout", row.clone()));
        assert!(used("card.layout", row["row"].clone()));
        assert!(!used("layout", flow("row", None)));
        assert!(!used("name", row));
    }
}
