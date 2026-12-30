//! Grid track sizes (`layout.grid-tracks.1`): every column and row of a grid has a size of its own.
//!
//! Storage is `column_tracks` and `row_tracks` of [`Layout::Grid`], both optional. A grid without
//! them is the equal grid of before. `columns` stays and is the number of column tracks; rows past
//! `row_tracks` are `hug`. Commands never store tracks that say what the old grid says. Mirrors
//! `gridTracks.ts`; both are tested with `packages/core/src/__fixtures__/grid-tracks-cases.json`.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::grid_place::{PlaceAsk, place_items};
use crate::layout_item::takes_place_in_flow;
use crate::{Component, Id, Layout, MAX_COORDINATE, MAX_GRID_COLUMNS, Node, ValidationError};

/// Rows a grid may store. Rows that the content adds past them are not limited.
pub const MAX_GRID_ROWS: usize = 100;
/// The largest share a flexible track may ask for.
pub const MAX_TRACK_FR: f32 = 1000.0;
/// The required feature of a document with track sizes.
pub const GRID_TRACKS_FEATURE: &str = "layout.grid-tracks.1";

/// How a track gets its size.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrackKind {
    /// A share of what is left.
    Fr,
    /// So many pixels.
    Px,
    /// By its content, narrower when space runs out.
    Auto,
    /// As large as its largest item.
    Hug,
}

/// One column or row.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GridTrack {
    pub kind: TrackKind,
    /// The share of an `fr` track (absent: 1) or the pixels of a `px` track.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<f32>,
}

impl GridTrack {
    /// The share of a flexible track; 0 for another kind.
    #[must_use]
    pub fn share(self) -> f32 {
        match self.kind {
            TrackKind::Fr => self.value.unwrap_or(1.0),
            _ => 0.0,
        }
    }

    /// The track as it is stored: a share of 1 is not written.
    #[must_use]
    pub fn stored(self) -> Self {
        let value = match self.kind {
            TrackKind::Px => Some(self.value.unwrap_or(0.0)),
            TrackKind::Fr => self
                .value
                .filter(|share| (share - 1.0).abs() > f32::EPSILON),
            TrackKind::Auto | TrackKind::Hug => None,
        };
        Self {
            kind: self.kind,
            value,
        }
    }
}

fn track_error(track: GridTrack, context: &str) -> Option<String> {
    match (track.kind, track.value) {
        (TrackKind::Auto | TrackKind::Hug, Some(_)) => Some(format!(
            "{context}.value is not used by a {} track.",
            if track.kind == TrackKind::Auto {
                "auto"
            } else {
                "hug"
            }
        )),
        (TrackKind::Px, value)
            if !value.is_some_and(|px| px.is_finite() && (0.0..=MAX_COORDINATE).contains(&px)) =>
        {
            Some(format!(
                "{context}.value must be between 0 and {MAX_COORDINATE} pixels."
            ))
        }
        (TrackKind::Fr, Some(share))
            if !(share.is_finite() && share > 0.0 && share <= MAX_TRACK_FR) =>
        {
            Some(format!(
                "{context}.value must be above 0 and at most {MAX_TRACK_FR}."
            ))
        }
        _ => None,
    }
}

/// What is wrong with the track lists of `layout`; `None` when they are valid or absent. The message
/// names the field, `context` being the path of the layout.
#[must_use]
pub fn grid_tracks_error(layout: &Layout, context: &str) -> Option<String> {
    let Layout::Grid {
        columns,
        column_tracks,
        row_tracks,
        ..
    } = layout
    else {
        return None;
    };
    for (name, list, limit) in [
        ("column_tracks", column_tracks, MAX_GRID_COLUMNS as usize),
        ("row_tracks", row_tracks, MAX_GRID_ROWS),
    ] {
        let Some(list) = list else { continue };
        if list.is_empty() {
            return Some(format!("{context}.{name} must be a list of tracks."));
        }
        if list.len() > limit {
            return Some(format!("{context}.{name} holds at most {limit} tracks."));
        }
        for (index, track) in list.iter().enumerate() {
            if let Some(error) = track_error(*track, &format!("{context}.{name}[{index}]")) {
                return Some(error);
            }
        }
    }
    match column_tracks {
        Some(list) if list.len() != *columns as usize => Some(format!(
            "{context}.column_tracks must have one track for each of the {columns} columns."
        )),
        _ => None,
    }
}

/// Validate the track lists of the layout of `node`.
///
/// # Errors
/// [`ValidationError::InvalidDimension`] with a message that names the field.
pub fn validate_grid_tracks(node_id: &Id, layout: &Layout) -> Result<(), ValidationError> {
    match grid_tracks_error(layout, "layout") {
        Some(message) => Err(ValidationError::InvalidDimension(node_id.clone(), message)),
        None => Ok(()),
    }
}

/// The rows the layers of a grid fill: those the grid gives a place, in their order.
#[must_use]
pub fn grid_rows_used<'a>(children: impl IntoIterator<Item = &'a Node>, columns: u32) -> usize {
    let asks: Vec<PlaceAsk> = children
        .into_iter()
        .filter(|child| takes_place_in_flow(child))
        .map(|child| PlaceAsk::new(child.grid_span.map(|span| span.columns), child.grid_cell))
        .collect();
    place_items(&asks, usize::try_from(columns).unwrap_or(1))
        .iter()
        .map(|area| area.row + area.rows)
        .max()
        .unwrap_or(0)
}

/// Whether two layouts name the same rows. Both lists must be valid.
#[must_use]
pub fn same_row_tracks(a: &Layout, b: &Layout) -> bool {
    let rows = |layout: &Layout| match layout {
        Layout::Grid {
            row_tracks: Some(list),
            ..
        } => Some(list.iter().map(|track| track.stored()).collect::<Vec<_>>()),
        _ => None,
    };
    rows(a).is_some_and(|said| rows(b) == Some(said))
}

/// `layout` as a command stores it: no list that says what the grid does without it. `rows_used` is
/// the number of rows the layers of the grid fill; a list of `hug` rows that is longer says
/// something, the empty rows. A list that is wrong stays as it is, so that the check of the document
/// refuses it by name.
#[must_use]
pub fn stored_grid_layout(mut layout: Layout, rows_used: usize) -> Layout {
    if grid_tracks_error(&layout, "layout").is_some() {
        return layout;
    }
    if let Layout::Grid {
        column_tracks,
        row_tracks,
        ..
    } = &mut layout
    {
        for list in [&mut *column_tracks, &mut *row_tracks]
            .into_iter()
            .flatten()
        {
            for track in list.iter_mut() {
                *track = track.stored();
            }
        }
        if column_tracks.as_ref().is_some_and(|list| {
            list.iter()
                .all(|track| track.kind == TrackKind::Fr && track.value.is_none())
        }) {
            *column_tracks = None;
        }
        if row_tracks.as_ref().is_some_and(|list| {
            list.len() <= rows_used && list.iter().all(|track| track.kind == TrackKind::Hug)
        }) {
            *row_tracks = None;
        }
    }
    layout
}

fn has_tracks(layout: &Layout) -> bool {
    matches!(
        layout,
        Layout::Grid { column_tracks, row_tracks, .. }
            if column_tracks.is_some() || row_tracks.is_some()
    )
}

fn is_layout_key(key: &str) -> bool {
    key.strip_suffix("layout")
        .is_some_and(|before| before.is_empty() || before.ends_with('.') || before.ends_with('/'))
}

/// A layout as `{ "kind": "grid", ... }` or, in an override of a file, as `{ "grid": { ... } }`.
fn used_in_value(value: &Value) -> bool {
    [Some(value), value.get("grid")]
        .into_iter()
        .flatten()
        .any(|body| {
            ["column_tracks", "row_tracks"]
                .iter()
                .any(|key| body.get(key).is_some_and(|list| !list.is_null()))
        })
}

fn used_in_properties<'a>(properties: impl IntoIterator<Item = (&'a String, &'a Value)>) -> bool {
    properties
        .into_iter()
        .any(|(key, value)| is_layout_key(key) && used_in_value(value))
}

/// Whether a layer needs the feature: its layout, a width range or an override has track sizes.
pub(crate) fn node_uses_grid_tracks(node: &Node) -> bool {
    has_tracks(&node.layout)
        || node
            .width_overrides
            .iter()
            .any(|range| range.set.layout.as_ref().is_some_and(has_tracks))
        || used_in_properties(&node.overrides)
}

/// Whether a component needs the feature, apart from its layers.
pub(crate) fn component_uses_grid_tracks(component: &Component) -> bool {
    component
        .variants
        .iter()
        .flatten()
        .any(|variant| used_in_properties(&variant.properties))
        || component.properties.iter().flatten().any(|property| {
            property.target.as_deref().is_some_and(is_layout_key)
                && used_in_value(&property.default)
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cases() -> Value {
        serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/grid-tracks-cases.json"
        ))
        .unwrap()
    }

    /// The cases write a layout as the editor holds it, `{ "kind": ... }`; the engine's form is tagged.
    fn layout(value: &Value) -> Result<Layout, serde_json::Error> {
        let mut body = value.as_object().unwrap().clone();
        let kind = body.remove("kind").unwrap();
        serde_json::from_value(json!({ kind.as_str().unwrap(): body }))
    }

    fn list<'a>(cases: &'a Value, name: &str) -> &'a [Value] {
        cases[name].as_array().unwrap()
    }

    #[test]
    fn the_shared_valid_cases_are_taken() {
        for case in list(&cases(), "valid") {
            let layout = layout(&case["layout"]).unwrap();
            assert_eq!(
                grid_tracks_error(&layout, "layout"),
                None,
                "{}",
                case["name"]
            );
        }
    }

    #[test]
    fn the_shared_invalid_cases_are_refused() {
        for case in list(&cases(), "invalid") {
            // A kind or a field the engine does not know is refused while the file is read.
            let Ok(layout) = layout(&case["layout"]) else {
                continue;
            };
            let error = grid_tracks_error(&layout, "layout").unwrap_or_default();
            let names = case["names"].as_str().unwrap();
            assert!(
                error.contains(&format!("layout.{names}")),
                "{}: {error}",
                case["name"]
            );
        }
    }

    #[test]
    fn the_shared_stored_forms_are_the_same() {
        let minimal: Value =
            serde_json::from_str(include_str!("../fixtures/minimal.json")).unwrap();
        for case in list(&cases(), "stored") {
            let children: Vec<Node> = list(case, "layers")
                .iter()
                .map(|layer| {
                    let mut node = minimal["manifest"]["pages"][0]["nodes"][0].clone();
                    node["visible"] = layer[0].clone();
                    if layer[1].as_bool().unwrap() {
                        node["placement"] = json!({"x": {"kind": "start", "offset": 0.0}, "y": {"kind": "start", "offset": 0.0}});
                    }
                    if layer[2].as_u64().unwrap() > 1 {
                        node["grid_span"] = json!({"columns": layer[2]});
                    }
                    if layer[3].as_bool() == Some(true) {
                        node["keeps_space"] = json!(true);
                    }
                    if let Some(role) = layer[4].as_str() {
                        node["semantic_role"] = json!(role);
                    }
                    serde_json::from_value(node).unwrap()
                })
                .collect();
            let columns = case["layout"]["columns"]
                .as_u64()
                .map_or(1, |columns| u32::try_from(columns).unwrap());
            let stored = stored_grid_layout(
                layout(&case["layout"]).unwrap(),
                grid_rows_used(&children, columns),
            );
            assert_eq!(stored, layout(&case["stored"]).unwrap(), "{}", case["name"]);
        }
    }

    #[test]
    fn a_layout_with_tracks_needs_the_feature_wherever_it_lies() {
        let minimal: Value =
            serde_json::from_str(include_str!("../fixtures/minimal.json")).unwrap();
        let node = |change: &dyn Fn(&mut Value)| -> Node {
            let mut node = minimal["manifest"]["pages"][0]["nodes"][0].clone();
            change(&mut node);
            serde_json::from_value(node).unwrap()
        };
        let body = json!({"columns": 1, "gap": 0.0, "row_gap": 0.0, "align": "start",
            "padding": {"top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0},
            "column_tracks": [{"kind": "px", "value": 10.0}]});
        let tagged = json!({"grid": body});
        let mut kinded = body.clone();
        kinded["kind"] = json!("grid");
        assert!(!node_uses_grid_tracks(&node(&|_| {})));
        assert!(node_uses_grid_tracks(&node(
            &|n| n["layout"] = tagged.clone()
        )));
        assert!(node_uses_grid_tracks(&node(
            &|n| n["overrides"] = json!({"layout": tagged})
        )));
        assert!(node_uses_grid_tracks(&node(
            &|n| n["overrides"] = json!({"root.layout": kinded})
        )));
        assert!(node_uses_grid_tracks(&node(
            &|n| n["width_overrides"] = json!([{"range_ids": ["r"], "set": {"layout": tagged}}])
        )));
    }
}
