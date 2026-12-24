//! Prototype interactions stored on a page: an optional start frame and hotspot links from a
//! layer (any node of the page) to a target frame.
//!
//! Format version stays 1. The field is optional on [`crate::Page`] and omitted when absent, so
//! documents without prototype data keep their exact bytes. Documents that carry it declare the
//! `prototype.1` required feature in the TypeScript package archive manifest.
//!
//! Policy: a link whose target or source node no longer exists is *dangling*. That is a reported
//! diagnostic ([`prototype_diagnostics`]), not a load error, because deleting a frame must never
//! corrupt or silently rewrite the document. Structural violations are errors: unknown trigger
//! (serde), `delay_ms` out of range or on a trigger that has no delay, duplicate ids, a target or
//! start frame that exists but is not a frame.

use crate::{Id, NodeKind, Page, Result, ValidationError};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

/// Smallest accepted `after_delay` delay.
pub const PROTOTYPE_MIN_DELAY_MS: u32 = 100;
/// Largest accepted `after_delay` delay.
pub const PROTOTYPE_MAX_DELAY_MS: u32 = 60_000;
/// Most links one page may carry.
pub const PROTOTYPE_MAX_LINKS: usize = 1000;
/// Shortest transition.
pub const PROTOTYPE_MIN_TRANSITION_MS: u32 = 100;
/// Longest transition.
pub const PROTOTYPE_MAX_TRANSITION_MS: u32 = 1000;

/// What fires a link.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PrototypeTrigger {
    /// Pointer press or keyboard activation.
    Click,
    /// Pointer enters the hotspot.
    Hover,
    /// Fires once after `delay_ms` on the frame that holds the source.
    AfterDelay,
}

/// What a link does when it is not plain navigation (`prototype.2`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PrototypeAction {
    /// Show the target frame above the current one.
    OpenOverlay,
    /// Close the top overlay. The target is the frame that owns the source layer.
    CloseOverlay,
    /// Switch variant values of an instance. The target is the frame that owns the source layer.
    SetVariant,
}

/// Variant values a `set_variant` link switches one instance to (`prototype.3`). The instance, axes
/// and values are not checked on load: a stale one is a preview diagnostic.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PrototypeVariantChange {
    /// An instance inside the frame that owns the source layer.
    pub instance_node_id: Id,
    /// Axis name to value; never empty.
    pub values: BTreeMap<String, String>,
}

/// Transition animation kind.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PrototypeTransitionKind {
    /// Cross-fade.
    Dissolve,
}

/// Timing curve of a transition.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PrototypeEasing {
    /// Constant speed.
    Linear,
    /// Slow start and end.
    EaseInOut,
}

/// Animation of one link (`prototype.3`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PrototypeTransition {
    /// Animation kind.
    pub kind: PrototypeTransitionKind,
    /// Length, 100..=1000 ms.
    pub duration_ms: u32,
    /// Timing curve.
    pub easing: PrototypeEasing,
}

/// Where an overlay sits on the screen behind it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PrototypeOverlayPosition {
    /// Centred.
    Center,
    /// Top edge.
    Top,
    /// Bottom edge.
    Bottom,
    /// Left edge.
    Left,
    /// Right edge.
    Right,
}

/// Presentation of an `open_overlay` link.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PrototypeOverlay {
    /// Focus is trapped and the screen behind is inert.
    pub modal: bool,
    /// Placement preset.
    pub position: PrototypeOverlayPosition,
    /// Absent means `false`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub close_on_outside_click: Option<bool>,
}

/// One hotspot: source layer, trigger, target frame.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PrototypeLink {
    /// Stable link id, unique across the document.
    pub id: Id,
    /// Layer that owns the hotspot.
    pub source_node_id: Id,
    /// What fires the link.
    pub trigger: PrototypeTrigger,
    /// Frame to navigate to.
    pub target_frame_id: Id,
    /// Delay for `after_delay` only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delay_ms: Option<u32>,
    /// Absent means navigate.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<PrototypeAction>,
    /// Required with `open_overlay`, forbidden otherwise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overlay: Option<PrototypeOverlay>,
    /// Required with `set_variant`, forbidden otherwise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant_change: Option<PrototypeVariantChange>,
    /// Absent means instant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transition: Option<PrototypeTransition>,
}

/// Actions whose target is the frame that owns the source layer.
fn targets_own_frame(action: Option<PrototypeAction>) -> bool {
    matches!(
        action,
        Some(PrototypeAction::CloseOverlay | PrototypeAction::SetVariant)
    )
}

/// Page-level prototype data.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PagePrototype {
    /// Frame where play mode starts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_frame_id: Option<Id>,
    /// Hotspot links, in creation order.
    #[serde(default)]
    pub links: Vec<PrototypeLink>,
}

/// Kind of a reported prototype problem.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PrototypeDiagnosticCode {
    /// The page has frames but no start frame.
    NoStartFrame,
    /// The start frame no longer exists.
    DanglingStartFrame,
    /// The link target no longer exists.
    DanglingTarget,
    /// The link source layer no longer exists.
    DanglingSource,
}

/// One reported prototype problem.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PrototypeDiagnostic {
    /// Problem kind.
    pub code: PrototypeDiagnosticCode,
    /// Affected link, when the problem belongs to one.
    pub link_id: Option<Id>,
    /// Human-readable English reason (the UI localizes by code).
    pub message: String,
}

/// The nearest frame at or above `node_id` on the page; `None` outside every frame.
#[must_use]
pub fn owning_frame(page: &Page, node_id: &Id) -> Option<Id> {
    let mut current = page.nodes.iter().find(|n| &n.id == node_id);
    // Bounded by the node count so a malformed parent cycle cannot loop.
    for _ in 0..=page.nodes.len() {
        let node = current?;
        if node.kind == NodeKind::Frame {
            return Some(node.id.clone());
        }
        current = node
            .parent_id
            .as_ref()
            .and_then(|parent| page.nodes.iter().find(|n| &n.id == parent));
    }
    None
}

/// Point every `close_overlay` and `set_variant` link at the frame that now owns its source layer.
/// A source that is gone or sits outside every frame keeps its last target. Mirrors
/// `syncOwnFrameTargets`.
pub fn sync_own_frame_targets(page: &mut Page) {
    let Some(prototype) = &page.prototype else {
        return;
    };
    let targets: Vec<Option<Id>> = prototype
        .links
        .iter()
        .map(|link| {
            targets_own_frame(link.action)
                .then(|| owning_frame(page, &link.source_node_id))
                .flatten()
        })
        .collect();
    if let Some(prototype) = &mut page.prototype {
        for (link, target) in prototype.links.iter_mut().zip(targets) {
            if let Some(target) = target {
                link.target_frame_id = target;
            }
        }
    }
}

/// Validate the prototype block of one page. `seen_ids` receives the link ids so they stay
/// unique across the document.
///
/// # Errors
/// [`ValidationError`] for duplicate ids, a non-frame target/start, a bad delay or too many links.
pub fn validate_page_prototype(page: &Page, seen_ids: &mut HashSet<String>) -> Result<()> {
    let Some(prototype) = &page.prototype else {
        return Ok(());
    };
    if prototype.links.len() > PROTOTYPE_MAX_LINKS {
        return Err(ValidationError::InvalidFormat(format!(
            "page {} has more than {PROTOTYPE_MAX_LINKS} prototype links",
            page.id
        )));
    }
    let kind_of = |id: &Id| page.nodes.iter().find(|n| &n.id == id).map(|n| n.kind);
    if let Some(start) = &prototype.start_frame_id {
        if let Some(kind) = kind_of(start) {
            if kind != NodeKind::Frame {
                return Err(ValidationError::InvalidFormat(format!(
                    "prototype start {start} is not a frame"
                )));
            }
        }
    }
    for link in &prototype.links {
        if !seen_ids.insert(link.id.as_str().to_string()) {
            return Err(ValidationError::DuplicateId(link.id.clone()));
        }
        match (link.trigger, link.delay_ms) {
            (PrototypeTrigger::AfterDelay, Some(ms))
                if (PROTOTYPE_MIN_DELAY_MS..=PROTOTYPE_MAX_DELAY_MS).contains(&ms) => {}
            (PrototypeTrigger::AfterDelay, other) => {
                return Err(ValidationError::InvalidFormat(format!(
                    "prototype link {} after_delay needs delay_ms in \
                     {PROTOTYPE_MIN_DELAY_MS}..={PROTOTYPE_MAX_DELAY_MS}, got {other:?}",
                    link.id
                )));
            }
            (_, None) => {}
            (_, Some(_)) => {
                return Err(ValidationError::InvalidFormat(format!(
                    "prototype link {} must not carry delay_ms for this trigger",
                    link.id
                )));
            }
        }
        if (link.action == Some(PrototypeAction::OpenOverlay)) != link.overlay.is_some() {
            return Err(ValidationError::InvalidFormat(format!(
                "prototype link {} needs overlay exactly when action is open_overlay",
                link.id
            )));
        }
        if (link.action == Some(PrototypeAction::SetVariant)) != link.variant_change.is_some() {
            return Err(ValidationError::InvalidFormat(format!(
                "prototype link {} needs variant_change exactly when action is set_variant",
                link.id
            )));
        }
        if link
            .variant_change
            .as_ref()
            .is_some_and(|change| change.values.is_empty())
        {
            return Err(ValidationError::InvalidFormat(format!(
                "prototype link {} variant_change.values is empty",
                link.id
            )));
        }
        if let Some(transition) = link.transition
            && !(PROTOTYPE_MIN_TRANSITION_MS..=PROTOTYPE_MAX_TRANSITION_MS)
                .contains(&transition.duration_ms)
        {
            return Err(ValidationError::InvalidFormat(format!(
                "prototype link {} transition duration_ms must be in {PROTOTYPE_MIN_TRANSITION_MS}..={PROTOTYPE_MAX_TRANSITION_MS}",
                link.id
            )));
        }
        if targets_own_frame(link.action)
            && let Some(frame) = owning_frame(page, &link.source_node_id)
            && frame != link.target_frame_id
        {
            return Err(ValidationError::InvalidFormat(format!(
                "prototype link {} closes an overlay or changes a variant, so its target must be the frame of its source ({frame})",
                link.id
            )));
        }
        if let Some(kind) = kind_of(&link.target_frame_id) {
            if kind != NodeKind::Frame {
                return Err(ValidationError::InvalidFormat(format!(
                    "prototype link {} target {} is not a frame",
                    link.id, link.target_frame_id
                )));
            }
        }
    }
    Ok(())
}

/// Report prototype problems of one page. Pure; never fails.
#[must_use]
pub fn prototype_diagnostics(page: &Page) -> Vec<PrototypeDiagnostic> {
    let exists = |id: &Id| page.nodes.iter().any(|n| &n.id == id);
    let has_frame = page.nodes.iter().any(|n| n.kind == NodeKind::Frame);
    let mut out = Vec::new();
    let prototype = page.prototype.as_ref();
    match prototype.and_then(|p| p.start_frame_id.as_ref()) {
        None if has_frame => out.push(PrototypeDiagnostic {
            code: PrototypeDiagnosticCode::NoStartFrame,
            link_id: None,
            message: "no start frame".to_string(),
        }),
        Some(start) if !exists(start) => out.push(PrototypeDiagnostic {
            code: PrototypeDiagnosticCode::DanglingStartFrame,
            link_id: None,
            message: format!("start frame {start} no longer exists"),
        }),
        _ => {}
    }
    for link in prototype.map_or(&[][..], |p| &p.links[..]) {
        if !exists(&link.source_node_id) {
            out.push(PrototypeDiagnostic {
                code: PrototypeDiagnosticCode::DanglingSource,
                link_id: Some(link.id.clone()),
                message: format!("source {} no longer exists", link.source_node_id),
            });
        }
        if !exists(&link.target_frame_id) {
            out.push(PrototypeDiagnostic {
                code: PrototypeDiagnosticCode::DanglingTarget,
                link_id: Some(link.id.clone()),
                message: format!("target {} no longer exists", link.target_frame_id),
            });
        }
    }
    out
}
