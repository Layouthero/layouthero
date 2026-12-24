//! Out-of-flow placement (`layout.out-of-flow.1`).
//!
//! A node with a [`Placement`] leaves its parent's auto-layout flow and is pinned to the
//! parent's border box on each axis. The field is optional and omitted when unused, so a
//! document that does not use it keeps its previous bytes. `format_version` stays 1.

use serde::{Deserialize, Serialize};

use crate::{MAX_COORDINATE, Node, SizeMode, ValidationError};

/// Position on one axis, relative to the parent's border box. Offsets are px and may be
/// negative (overhang).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AxisAnchor {
    /// Distance from the left / top edge.
    Start { offset: f32 },
    /// Distance from the right / bottom edge.
    End { offset: f32 },
    /// Offset from the centre line.
    Center { offset: f32 },
    /// Both edges pinned; the size on this axis is derived.
    Stretch { start: f32, end: f32 },
}

impl AxisAnchor {
    #[must_use]
    pub fn is_stretch(&self) -> bool {
        matches!(self, Self::Stretch { .. })
    }

    fn scalars(&self) -> [(&'static str, f32); 2] {
        match *self {
            Self::Start { offset } | Self::End { offset } | Self::Center { offset } => {
                [("offset", offset), ("offset", offset)]
            }
            Self::Stretch { start, end } => [("start", start), ("end", end)],
        }
    }

    /// Resolve the axis. `parent` is the parent's extent, `size` the child's own extent
    /// (ignored for `Stretch`), `min`/`max` the child's bounds on this axis. Returns the
    /// offset from the parent's edge and the resolved size.
    #[must_use]
    pub fn resolve(&self, parent: f32, size: f32, min: f32, max: f32) -> (f32, f32) {
        match *self {
            Self::Start { offset } => (offset, size),
            Self::End { offset } => (parent - offset - size, size),
            Self::Center { offset } => ((parent - size) / 2.0 + offset, size),
            Self::Stretch { start, end } => {
                let wanted = (parent - start - end).max(0.0);
                let clamped = wanted.clamp(min, max.max(min));
                // A clamped stretch stays start-anchored.
                (start, clamped)
            }
        }
    }
}

/// Present only on a node that is taken out of its parent's auto-layout flow.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Placement {
    pub x: AxisAnchor,
    pub y: AxisAnchor,
}

impl Node {
    /// Visible node with a placement: out of its parent's flow and pinned to the parent box.
    /// A hidden anchored node behaves like any hidden node (no space, authored offset).
    #[must_use]
    pub fn is_anchored(&self) -> bool {
        self.visible && self.placement.is_some()
    }
}

/// Validate `placement` of `node`.
///
/// # Errors
/// [`ValidationError::InvalidFormat`] without a parent or when `size_mode` disagrees with
/// the anchor (`stretch` needs `fill` on that axis, every other anchor forbids `fill`);
/// [`ValidationError::NonFiniteGeometry`] / [`ValidationError::InvalidDimension`] for offsets.
pub fn validate_placement(node: &Node) -> Result<(), ValidationError> {
    let Some(placement) = &node.placement else {
        return Ok(());
    };
    if node.parent_id.is_none() {
        return Err(ValidationError::InvalidFormat(format!(
            "node {}: placement requires a parent (PLACEMENT_WITHOUT_PARENT)",
            node.id
        )));
    }
    for (axis, anchor, mode) in [
        ("x", &placement.x, node.size_mode.0),
        ("y", &placement.y, node.size_mode.1),
    ] {
        for (name, value) in anchor.scalars() {
            if !value.is_finite() {
                return Err(ValidationError::NonFiniteGeometry(node.id.clone()));
            }
            if value.abs() > MAX_COORDINATE {
                return Err(ValidationError::InvalidDimension(
                    node.id.clone(),
                    format!("placement.{axis}.{name} exceeds bound"),
                ));
            }
        }
        let fill = mode == SizeMode::Fill;
        if anchor.is_stretch() && !fill {
            return Err(ValidationError::InvalidFormat(format!(
                "node {}: placement.{axis} is stretch, so size_mode.{axis} must be fill",
                node.id
            )));
        }
        if !anchor.is_stretch() && fill {
            return Err(ValidationError::InvalidFormat(format!(
                "node {}: size_mode.{axis} fill needs a stretch anchor on placement.{axis}",
                node.id
            )));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_each_anchor_kind() {
        assert_eq!(
            AxisAnchor::Start { offset: 12.0 }.resolve(100.0, 20.0, 0.0, f32::MAX),
            (12.0, 20.0)
        );
        assert_eq!(
            AxisAnchor::End { offset: 12.0 }.resolve(100.0, 20.0, 0.0, f32::MAX),
            (68.0, 20.0)
        );
        assert_eq!(
            AxisAnchor::Center { offset: 5.0 }.resolve(100.0, 20.0, 0.0, f32::MAX),
            (45.0, 20.0)
        );
        assert_eq!(
            AxisAnchor::Stretch {
                start: 10.0,
                end: 30.0
            }
            .resolve(100.0, 0.0, 0.0, f32::MAX),
            (10.0, 60.0)
        );
    }

    #[test]
    fn clamped_stretch_stays_start_anchored() {
        let anchor = AxisAnchor::Stretch {
            start: 10.0,
            end: 10.0,
        };
        assert_eq!(anchor.resolve(100.0, 0.0, 0.0, 50.0), (10.0, 50.0));
        assert_eq!(anchor.resolve(100.0, 0.0, 90.0, 200.0), (10.0, 90.0));
    }

    #[test]
    fn wire_shape_is_internally_tagged() {
        let placement = Placement {
            x: AxisAnchor::End { offset: 12.0 },
            y: AxisAnchor::Start { offset: 12.0 },
        };
        let json = serde_json::to_value(placement).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "x": {"kind": "end", "offset": 12.0},
                "y": {"kind": "start", "offset": 12.0}
            })
        );
        assert_eq!(
            serde_json::from_value::<Placement>(json).unwrap(),
            placement
        );
    }
}
