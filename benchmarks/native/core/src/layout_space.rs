//! The spacing of release 0.5.1 "Space" (`layout.space.1`): `distribute` values `around` and
//! `evenly`, `align_content` of a wrapping row, gaps below zero and strokes that take space. The feature is declared only
//! when one of those is used; a document that uses none of them keeps its bytes. `format_version`
//! stays 1, and an older build refuses a document that declares the feature instead of drawing
//! it wrong. Mirrors `layoutSpace.ts` in the TypeScript core.

use crate::surface::{StrokeAlign, StrokeSide};
use crate::{Distribution, Document, Layout, Node, NodeKind};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

pub const LAYOUT_SPACE_FEATURE: &str = "layout.space.1";

/// Where the lines of a wrapping row stand along its height (`layout.space.1`).
/// `start` is the meaning of a missing key: it is never stored, so a deserialized
/// `"start"` becomes absent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AlignContent {
    Start,
    Center,
    End,
    Between,
    Around,
    Evenly,
}

impl AlignContent {
    /// The stored form: `start` is a missing key.
    #[must_use]
    pub fn stored(self) -> Option<Self> {
        match self {
            Self::Start => None,
            other => Some(other),
        }
    }
}

/// Deserializer for `Layout::Wrap::align_content`: absent, `null` and `"start"` are all `None`.
pub(crate) fn deserialize_align_content<'de, D>(
    deserializer: D,
) -> Result<Option<AlignContent>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Option::<Value>::deserialize(deserializer)?;
    match value {
        None | Some(Value::Null) => Ok(None),
        Some(raw) => serde_json::from_value(raw)
            .map(|content: AlignContent| content.stored())
            .map_err(serde::de::Error::custom),
    }
}

/// Parse `align_content` of a wrap body from an override; absent and `null` mean `align` places
/// both axes, and `"start"` is a missing key.
pub(crate) fn parse_align_content(
    body: &serde_json::Map<String, Value>,
) -> Result<Option<AlignContent>, String> {
    match body.get("align_content") {
        None | Some(Value::Null) => Ok(None),
        Some(raw) => serde_json::from_value(raw.clone())
            .map(|content: AlignContent| content.stored())
            .map_err(|_| format!("invalid align_content {raw}")),
    }
}

/// Parse `strokes_take_space` of a layout body from an override: only `true` turns it on.
pub(crate) fn parse_strokes_take_space(body: &serde_json::Map<String, Value>) -> bool {
    body.get("strokes_take_space")
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

/// A length on each side of a box.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Sides {
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
    pub left: f32,
}

/// The room the strokes of one layer ask for: `inner` lies inside its box, `outer` around it.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct StrokeRoom {
    pub inner: Sides,
    pub outer: Sides,
}

/// The widest visible stroke of `node` on each side, apart for the part inside the box and the part
/// outside it (`strokeRoom` in the TypeScript core). A see-through stroke counts and a hidden one
/// does not. A text draws its strokes around its letters, so they ask for no room.
#[must_use]
pub fn stroke_room(node: &Node) -> StrokeRoom {
    let mut room = StrokeRoom::default();
    if node.kind == NodeKind::Text {
        return room;
    }
    let strokes = node
        .surface
        .as_ref()
        .and_then(|surface| surface.strokes.as_deref())
        .unwrap_or_default();
    for stroke in strokes {
        if !stroke.visible || stroke.thickness <= 0.0 || !stroke.thickness.is_finite() {
            continue;
        }
        let inner = match stroke.align {
            StrokeAlign::Inner => stroke.thickness,
            StrokeAlign::Center => stroke.thickness / 2.0,
            StrokeAlign::Outer => 0.0,
        };
        let outer = stroke.thickness - inner;
        let has = |side| {
            stroke
                .sides
                .as_ref()
                .is_none_or(|sides| sides.contains(&side))
        };
        let widen = |sides: &mut Sides, width: f32| {
            for (side, slot) in [
                (StrokeSide::Top, &mut sides.top),
                (StrokeSide::Right, &mut sides.right),
                (StrokeSide::Bottom, &mut sides.bottom),
                (StrokeSide::Left, &mut sides.left),
            ] {
                if has(side) {
                    *slot = slot.max(width);
                }
            }
        };
        widen(&mut room.inner, inner);
        widen(&mut room.outer, outer);
    }
    room
}

fn is_space_distribution(value: Option<Distribution>) -> bool {
    matches!(value, Some(Distribution::Around | Distribution::Evenly))
}

fn layout_uses_space(layout: &Layout) -> bool {
    let (gap, row_gap) = match layout {
        Layout::Row { gap, .. } | Layout::Column { gap, .. } => (*gap, 0.0),
        Layout::Wrap { gap, row_gap, .. } => (*gap, *row_gap),
        Layout::None | Layout::Grid { .. } => (0.0, 0.0),
    };
    is_space_distribution(layout.distribution())
        || matches!(
            layout,
            Layout::Wrap {
                align_content: Some(_),
                ..
            }
        )
        || gap < 0.0
        || row_gap < 0.0
        || layout.strokes_take_space()
}

fn is_layout_key(key: &str) -> bool {
    key.strip_suffix("layout")
        .is_some_and(|rest| rest.is_empty() || rest.ends_with(['.', '/']))
}

fn parse_flag(body: &Value, key: &str) -> bool {
    body.get(key).and_then(Value::as_bool) == Some(true)
}

/// An override keeps a layout either as `{"kind": "row", ...}` or as `{"row": {...}}`.
fn is_used_in_value(value: &Value) -> bool {
    let set = |body: &Value| {
        parse_flag(body, "strokes_take_space")
            || body
                .get("distribute")
                .and_then(Value::as_str)
                .is_some_and(|raw| matches!(raw, "around" | "evenly"))
            || body.get("align_content").is_some_and(|raw| !raw.is_null())
            || body
                .get("gap")
                .and_then(Value::as_f64)
                .is_some_and(|v| v < 0.0)
            || body
                .get("row_gap")
                .and_then(Value::as_f64)
                .is_some_and(|v| v < 0.0)
    };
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

/// Whether `document` needs a build with [`LAYOUT_SPACE_FEATURE`].
#[must_use]
pub fn uses_space(document: &Document) -> bool {
    let in_node = |node: &Node| {
        layout_uses_space(&node.layout)
            || node
                .width_overrides
                .iter()
                .any(|item| item.set.layout.as_ref().is_some_and(layout_uses_space))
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
    use crate::{Layout, Padding};

    fn padding() -> Padding {
        Padding {
            top: 0.0,
            right: 0.0,
            bottom: 0.0,
            left: 0.0,
        }
    }

    #[test]
    fn negative_gaps_use_the_space_feature() {
        assert!(layout_uses_space(&Layout::Row {
            baseline: false,
            strokes_take_space: false,
            reverse: None,
            stacking: None,
            gap: -8.0,
            padding: padding(),
            align: crate::Alignment::Start,
            distribute: None,
        }));
        assert!(layout_uses_space(&Layout::Wrap {
            baseline: false,
            strokes_take_space: false,
            reverse: None,
            stacking: None,
            gap: 8.0,
            row_gap: -1.0,
            padding: padding(),
            align: crate::Alignment::Start,
            distribute: None,
            align_content: None,
        }));
        assert!(!layout_uses_space(&Layout::Row {
            baseline: false,
            strokes_take_space: false,
            reverse: None,
            stacking: None,
            gap: 8.0,
            padding: padding(),
            align: crate::Alignment::Start,
            distribute: None,
        }));
    }
}
