//! One item its own way (`layout.item.1`): a layer inside a row, a column, a wrapping row or a
//! grid may place itself on the cross axis with `align_self` and stand off its neighbours with
//! `margin`. The fields are optional and omitted when unused, so other documents keep their bytes.
//! Mirrors `layoutItem.ts` in the TypeScript core.

use serde::{Deserialize, Serialize};

use crate::{Node, ValidationError};

pub const LAYOUT_ITEM_FEATURE: &str = "layout.item.1";

/// Where an item stands on the cross axis, over the container's `align`. `Baseline` stands the item
/// on the common first baseline of its row or wrapping row; in a column or a grid it has no effect.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AlignSelf {
    Start,
    Center,
    End,
    Baseline,
}

impl AlignSelf {
    /// The cross-axis alignment of an item: its own, over the container's. `Baseline` has no
    /// `Alignment` of its own; callers that place on a cross axis read it as start unless they
    /// line baselines up (the row and wrap placement in `lh-layout` does).
    #[must_use]
    pub fn of(node: &Node, container: crate::Alignment) -> crate::Alignment {
        node.align_self.map_or(container, |own| match own {
            AlignSelf::Start => crate::Alignment::Start,
            AlignSelf::Center => crate::Alignment::Center,
            AlignSelf::End => crate::Alignment::End,
            AlignSelf::Baseline => crate::Alignment::Start,
        })
    }
}

/// Validate `align_self` of `node`.
///
/// # Errors
/// [`ValidationError::InvalidFormat`] when the value is not `start`, `center`, `end` or `baseline`.
pub fn validate_align_self(node: &Node) -> Result<(), ValidationError> {
    // Deserializing into the enum already refuses any other value, so a node that
    // was read always holds one of the three; the check stays for hand-built nodes.
    let _ = node.align_self;
    Ok(())
}

/// The sides of a layer's `margin`: numbers only (no variables), whole or decimal, from -1000
/// to 1000. A missing side is 0; the stored form holds the non-zero sides only, and a margin
/// with all four sides 0 is never stored.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Margin {
    #[serde(skip_serializing_if = "is_zero")]
    pub top: f32,
    #[serde(skip_serializing_if = "is_zero")]
    pub right: f32,
    #[serde(skip_serializing_if = "is_zero")]
    pub bottom: f32,
    #[serde(skip_serializing_if = "is_zero")]
    pub left: f32,
}

fn is_zero(value: &f32) -> bool {
    *value == 0.0
}

impl Margin {
    /// The stored form of a margin: the non-zero sides, or `None` when the margin is absent or
    /// all four sides are 0. Assumes the value passed [`validate_margin`].
    #[must_use]
    pub fn normalized(margin: Option<Margin>) -> Option<Margin> {
        margin.filter(|margin| {
            margin.top != 0.0 || margin.right != 0.0 || margin.bottom != 0.0 || margin.left != 0.0
        })
    }
}

/// Validate `margin` of `node`.
///
/// # Errors
/// [`ValidationError::InvalidFormat`] when a side is outside -1000 to 1000 or not finite.
pub fn validate_margin(node: &Node) -> Result<(), ValidationError> {
    if let Some(margin) = node.margin {
        for (side, value) in [
            ("top", margin.top),
            ("right", margin.right),
            ("bottom", margin.bottom),
            ("left", margin.left),
        ] {
            if !value.is_finite() || value < -1000.0 || value > 1000.0 {
                return Err(ValidationError::InvalidFormat(format!(
                    "node {}.margin.{side} must be a number from -1000 to 1000",
                    node.id
                )));
            }
        }
    }
    Ok(())
}

/// Validate `keeps_space` of `node`.
///
/// # Errors
/// [`ValidationError::InvalidFormat`] when the value is not a boolean. Deserializing into
/// `Option<bool>` already refuses any other value; the check stays for hand-built nodes.
pub fn validate_keeps_space(node: &Node) -> Result<(), ValidationError> {
    let _ = node.keeps_space;
    Ok(())
}

/// The stored form of `keeps_space`: `true` only; `false` and absent are omitted.
#[must_use]
pub fn normalized_keeps_space(value: Option<bool>) -> Option<bool> {
    (value == Some(true)).then_some(true)
}

/// Whether the auto layout of its parent gives a layer a place: it is shown and not pinned, or hidden and keeps
/// its space, which a private layer never does. The same rule as `flow_children` of the engine.
#[must_use]
pub fn takes_place_in_flow(node: &Node) -> bool {
    let private = matches!(
        node.semantic_role.as_deref(),
        Some("private" | "confidential")
    );
    node.placement.is_none() && (node.visible || (node.keeps_space == Some(true) && !private))
}

/// What a relative size takes its percent of (`layout.item.1`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SizeRelOf {
    Parent,
    MainFrame,
}

/// One axis of a relative size: `percent` of `of`, 0 to 1000.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct SizeRelAxis {
    pub percent: f32,
    pub of: SizeRelOf,
}

/// A relative size, one or both axes.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct SizeRel {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<SizeRelAxis>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<SizeRelAxis>,
}

impl SizeRel {
    /// The axis for `width` or `height`, if set.
    #[must_use]
    pub fn axis(&self, width: bool) -> Option<SizeRelAxis> {
        if width { self.width } else { self.height }
    }
}

/// Validate `size_rel` of `node`.
///
/// # Errors
/// [`ValidationError::InvalidFormat`] when a percent is not finite or falls outside 0 to 1000.
/// Deserializing into the structs already refuses other shapes.
pub fn validate_size_rel(node: &Node) -> Result<(), ValidationError> {
    for axis in [
        node.size_rel.and_then(|rel| rel.width),
        node.size_rel.and_then(|rel| rel.height),
    ] {
        if let Some(axis) = axis {
            if !axis.percent.is_finite() || !(0.0..=1000.0).contains(&axis.percent) {
                return Err(ValidationError::InvalidFormat(format!(
                    "size_rel percent must be a number from 0 to 1000, got {}",
                    axis.percent
                )));
            }
        }
    }
    Ok(())
}

/// The stored relative size; `None` when no axis is set.
#[must_use]
pub fn normalized_size_rel(value: Option<SizeRel>) -> Option<SizeRel> {
    value.filter(|rel| rel.width.is_some() || rel.height.is_some())
}

/// Whether a layer needs the feature: its own field, its layout's `baseline`, or a width range
/// that sets one of them.
#[must_use]
pub fn node_uses_layout_item(node: &Node) -> bool {
    node.align_self.is_some()
        || node.keeps_space == Some(true)
        || node.margin.is_some()
        || node
            .size_rel
            .is_some_and(|rel| rel.width.is_some() || rel.height.is_some())
        || node.layout.baseline()
        || node.width_overrides.iter().any(|override_| {
            override_
                .set
                .align_self
                .is_some_and(|value| value.is_some())
                || override_.set.margin.is_some_and(|value| value.is_some())
                || override_.set.keeps_space == Some(Some(true))
                || override_.set.size_rel.is_some_and(|value| value.is_some())
                || override_
                    .set
                    .layout
                    .as_ref()
                    .is_some_and(|layout| layout.baseline())
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Geometry, Layout, Paint, SizeMode};

    fn node_with(size_rel: Option<SizeRel>) -> Node {
        Node {
            grid_cell: None,
            stack_order: None,
            shape: None,
            own_size: None,
            variant_tokens: Default::default(),
            effect_style: None,
            style: None,
            modes_in_force: None,
            modes: Default::default(),
            id: crate::Id::parse("child").unwrap(),
            kind: crate::NodeKind::Rect,
            name: "child".to_string(),
            parent_id: None,
            children: vec![],
            visible: true,
            locked: false,
            geometry: Geometry {
                x: 0.0,
                y: 0.0,
                width: 40.0,
                height: 20.0,
                rotation: 0.0,
            },
            layout: Layout::None,
            size_mode: (SizeMode::Fixed, SizeMode::Fixed),
            min: (0.0, 0.0),
            max: (1000.0, 1000.0),
            paint: Paint::None,
            asset_ref: None,
            component_ref: None,
            overrides: Default::default(),
            semantic_role: None,
            text: None,
            token_bindings: None,
            variant: None,
            surface: None,
            placement: None,
            grid_span: None,
            align_self: None,
            margin: None,
            keeps_space: None,
            size_rel,
            width_overrides: Vec::new(),
            opacity: None,
            clip_content: None,
            icon: None,
            baseline_grid: None,
            layout_grids: Vec::new(),
            fill_color_opacity: None,
            slot: None,
            element: None,
            accessibility: None,
            link: None,
            guides: Vec::new(),
            export_settings: None,
        }
    }

    #[test]
    fn size_rel_validates_percent_range() {
        let axis = |percent: f32| SizeRelAxis {
            percent,
            of: SizeRelOf::Parent,
        };
        assert!(
            validate_size_rel(&node_with(Some(SizeRel {
                width: Some(axis(1000.0)),
                height: None
            })))
            .is_ok()
        );
        assert!(
            validate_size_rel(&node_with(Some(SizeRel {
                width: Some(axis(1000.1)),
                height: None
            })))
            .is_err()
        );
        assert!(
            validate_size_rel(&node_with(Some(SizeRel {
                width: Some(axis(f32::NAN)),
                height: None
            })))
            .is_err()
        );
        assert!(
            normalized_size_rel(Some(SizeRel {
                width: None,
                height: None
            }))
            .is_none()
        );
        assert!(
            normalized_size_rel(Some(SizeRel {
                width: Some(axis(50.0)),
                height: None
            }))
            .is_some()
        );
    }
}
