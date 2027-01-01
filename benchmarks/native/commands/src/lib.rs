//! Atomic document commands and revision history — M1-03.
//!
//! Provides a validated command/transaction API for document mutations:
//! create, update, move, delete, set layout, set style. All mutations go
//! through `Batch { expected_revision, operations }` → `ApplyResult` (or
//! `preview_batch` → `PreviewResult`), with strict graph validation,
//! stale-revision conflict detection, idempotency replay and payload-mismatch
//! checks, actor/permission hooks, locked-node protection, undo/redo as new
//! monotonic revisions, and atomic disk persistence. EXPERIMENTAL, NOT FOR PRODUCTION.

mod page_edits;
mod slot_commands;
mod text_lists;
mod text_runs;

pub use page_edits::DrawnBox;

use lh_core::component_description::tidy_words;
use lh_core::component_properties::{find_property, property_definitions_issue, token_value_id};
use lh_core::component_property_change::{
    RenamedChoice, drop_direct_values, follow_defaults, plan_property_change,
    property_reference_issue, renamed_choices_issue, write_defaults,
};
use lh_core::component_sets::{
    ComponentSet, ComponentSetAxis, ComponentSetMember, Library, SetsAndComponents,
    carry_axis_states, carry_inner_values, carry_width_axis, component_sets_issue,
    components_in_use, drop_resting, inner_choices, member_for, nearest_member, orphaned_resting,
    own_rule_choices, resting_text, set_of_component, sets_for_instance, sets_for_values,
    siblings_of, variant_switch,
};
use lh_core::components::{ComponentProperty, component_at_path, parse_property_path, swap_values};
use lh_core::editor_fields::{Guide, GuideAxis, validate_guides};
use lh_core::grid_tracks::{grid_rows_used, same_row_tracks, stored_grid_layout};
use lh_core::modes::{
    ModeMap, ModeValue, ModesInUse, TokenMode, change_modes, mode_values_in, release_modes,
    release_using,
};
use lh_core::path_box::hold_path_box;
use lh_core::placement::{AxisAnchor, Placement};
use lh_core::slots::{carry_slot_content, slot_component, slots_of};
use lh_core::styles::{SavedStyle, StyleField, detach_styles};
use lh_core::surface::NodeSurface;
use lh_core::surface_tokens::{
    ItemList, ItemTokenProperty, SurfaceItemRef, item_token_uses, with_item_token,
};
use lh_core::token_library::{scope_allows, scope_of_binding};
use lh_core::width_overrides::{
    BreakpointRange, WidthOverrideSet, clear_override_values, set_override_values,
};
use lh_core::{
    ArtworkTheme, Component, ComponentSlot, ComponentVariant, Geometry, Id, Layout,
    MAX_DOCUMENT_BYTES, Node, NodeKind, Paint, SizeMode, TextBody, Token, TokenBindingProperty,
    TokenBindings, TokenCollection, TokenKind, TokenModes, ValidationError, VariantAxis,
    affected_instance_ids, bound_token_id, build_detached_subtree, component_usage, from_json,
    validate_override_entry_with_components, validate_strict, validate_variant_selection,
};
use serde::{Deserialize, Serialize};
use slot_commands::{
    Holder, apply_slot_keys, following_slots, keep_beside, place_in_slot, plan_slot_settle,
    same_slot_of,
};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::Path;
use thiserror::Error;

/// Document revision.
pub type Revision = u64;

/// Stable reference to an undoable revision.
pub type UndoRef = u64;

/// Idempotency key bound to `(document, actor)`.
pub type IdempotencyKey = String;

/// Actor role for command authorization.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActorKind {
    Owner,
    Editor,
    Viewer,
    AiAgent,
    McpTool,
    Plugin,
}

/// Permission scope granted to an actor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PermissionScope {
    Preview,
    Write,
    UndoRedo,
}

/// Authenticated actor invoking a command operation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Actor {
    pub id: String,
    pub kind: ActorKind,
    pub scopes: Vec<PermissionScope>,
}

impl Actor {
    #[must_use]
    pub fn owner(id: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            kind: ActorKind::Owner,
            scopes: vec![
                PermissionScope::Preview,
                PermissionScope::Write,
                PermissionScope::UndoRedo,
            ],
        }
    }

    #[must_use]
    pub fn editor(id: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            kind: ActorKind::Editor,
            scopes: vec![
                PermissionScope::Preview,
                PermissionScope::Write,
                PermissionScope::UndoRedo,
            ],
        }
    }

    #[must_use]
    pub fn viewer(id: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            kind: ActorKind::Viewer,
            scopes: vec![PermissionScope::Preview],
        }
    }

    #[must_use]
    pub fn ai_agent(id: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            kind: ActorKind::AiAgent,
            scopes: vec![PermissionScope::Preview, PermissionScope::Write],
        }
    }

    #[must_use]
    pub fn mcp_tool(id: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            kind: ActorKind::McpTool,
            scopes: vec![PermissionScope::Preview, PermissionScope::Write],
        }
    }

    #[must_use]
    pub fn has_scope(&self, scope: PermissionScope) -> bool {
        self.scopes.contains(&scope)
    }
}

/// Explicit approval bound to `(actor_id, expected_revision, operations_digest)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Approval {
    pub id: String,
    pub actor_id: String,
    pub expected_revision: Revision,
    pub operations_digest: String,
    pub single_use: bool,
}

/// Command action passed to [`PermissionHook`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CommandAction {
    Apply,
    Preview,
    Undo,
    Redo,
}

/// Context passed to [`PermissionHook::authorize`].
#[derive(Debug)]
pub struct PermissionRequest<'a> {
    pub actor: &'a Actor,
    pub action: CommandAction,
    pub document_id: &'a Id,
    pub revision: Revision,
    pub operations: &'a [Operation],
    pub target_ids: &'a [Id],
    pub approval: Option<&'a Approval>,
    pub operations_digest: &'a str,
}

/// Hook authorizing actor/scope/approval before command execution.
pub trait PermissionHook: std::fmt::Debug {
    fn authorize(&self, request: &PermissionRequest<'_>) -> std::result::Result<(), String>;
}

/// Default authorization policy:
/// - `Owner` and `Editor` require the matching [`PermissionScope`].
/// - `Viewer` may only `Preview` (with `Preview` scope) and cannot mutate or undo/redo.
/// - `AiAgent`, `McpTool`, and `Plugin` may `Preview`, and for `Apply` require both `Write`
///   scope and a matching [`Approval`] bound to `(actor.id, expected_revision, operations_digest)`.
#[derive(Debug, Default)]
pub struct DefaultPermissionPolicy;

impl PermissionHook for DefaultPermissionPolicy {
    fn authorize(&self, request: &PermissionRequest<'_>) -> std::result::Result<(), String> {
        let actor = request.actor;
        match request.action {
            CommandAction::Preview => {
                if !actor.has_scope(PermissionScope::Preview) {
                    return Err(format!("actor '{}' lacks preview scope", actor.id));
                }
                Ok(())
            }
            CommandAction::Apply => {
                if !actor.has_scope(PermissionScope::Write) {
                    return Err(format!("actor '{}' lacks write scope", actor.id));
                }
                match actor.kind {
                    ActorKind::Owner | ActorKind::Editor => Ok(()),
                    ActorKind::Viewer => Err(format!(
                        "viewer actor '{}' cannot apply mutations",
                        actor.id
                    )),
                    ActorKind::AiAgent | ActorKind::McpTool | ActorKind::Plugin => {
                        let approval = request.approval.ok_or_else(|| {
                            format!(
                                "actor '{}' ({:?}) requires explicit approval for apply",
                                actor.id, actor.kind
                            )
                        })?;
                        if approval.actor_id != actor.id {
                            return Err("approval actor_id mismatch".to_string());
                        }
                        if approval.expected_revision != request.revision {
                            return Err("approval expected_revision mismatch".to_string());
                        }
                        if approval.operations_digest != request.operations_digest {
                            return Err("approval operations_digest mismatch".to_string());
                        }
                        Ok(())
                    }
                }
            }
            CommandAction::Undo | CommandAction::Redo => {
                if !actor.has_scope(PermissionScope::UndoRedo) {
                    return Err(format!("actor '{}' lacks undo_redo scope", actor.id));
                }
                match actor.kind {
                    ActorKind::Owner | ActorKind::Editor => Ok(()),
                    other => Err(format!(
                        "actor '{}' ({other:?}) is not permitted to perform history operations",
                        actor.id
                    )),
                }
            }
        }
    }
}

/// Parent-relative authored offset of a node.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Position {
    pub x: f32,
    pub y: f32,
}

/// Partial fields of an export area.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ExportAreaPatch {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rect: Option<lh_core::editor_fields::ExportAreaRect>,
    /// All rows of the area; `null` or an empty list removes them.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub export_settings: Option<Option<serde_json::Value>>,
}

/// The rows a layer or an area keeps after a patch. Rows that are not valid stay as given, so that
/// the checks of the batch refuse them.
fn patched_export_rows(rows: Option<&serde_json::Value>) -> Option<serde_json::Value> {
    let rows = rows?;
    if rows.is_null() || rows.as_array().is_some_and(Vec::is_empty) {
        return None;
    }
    Some(
        if lh_core::export_settings::export_rows_error(rows, "export_settings").is_some() {
            rows.clone()
        } else {
            lh_core::export_settings::normalized_export_rows(rows)
        },
    )
}

/// The `set` of a `SetLayoutItem` command: each key sets or clears one field, a key left out
/// leaves the field as it is. `None` (present as JSON `null`) clears.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LayoutItemSet {
    #[serde(
        default,
        deserialize_with = "deserialize_double_option",
        skip_serializing_if = "Option::is_none"
    )]
    pub align_self: Option<Option<lh_core::layout_item::AlignSelf>>,
    #[serde(
        default,
        deserialize_with = "deserialize_double_option",
        skip_serializing_if = "Option::is_none"
    )]
    pub margin: Option<Option<lh_core::layout_item::Margin>>,
    #[serde(
        default,
        deserialize_with = "deserialize_double_option",
        skip_serializing_if = "Option::is_none"
    )]
    pub keeps_space: Option<Option<bool>>,
    #[serde(
        default,
        deserialize_with = "deserialize_double_option",
        skip_serializing_if = "Option::is_none"
    )]
    pub size_rel: Option<Option<lh_core::layout_item::SizeRel>>,
}

impl LayoutItemSet {
    fn is_empty(&self) -> bool {
        self.align_self.is_none()
            && self.margin.is_none()
            && self.keeps_space.is_none()
            && self.size_rel.is_none()
    }

    fn size_rel_only(&self) -> bool {
        self.size_rel.is_some()
            && self.align_self.is_none()
            && self.margin.is_none()
            && self.keeps_space.is_none()
    }
}

/// A discriminated union of document mutations.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum Operation {
    CreatePage {
        id: Id,
        name: String,
    },
    RenamePage {
        id: Id,
        name: String,
    },
    /// The color behind the frames of a page in the editor (`page.canvas.1`); `null` takes it away.
    SetPageCanvas {
        id: Id,
        /// Written always: a command without it says nothing.
        #[serde(deserialize_with = "Deserialize::deserialize")]
        color: Option<lh_core::surface::Rgba>,
    },
    CreateStyle {
        style: SavedStyle,
    },
    /// `null` removes the description, a list or the blur. The kind of a style stays.
    UpdateStyle {
        id: Id,
        patch: StylePatch,
    },
    /// A style that layers have is deleted only with `detach`; they keep the look it gave them.
    DeleteStyle {
        id: Id,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        detach: bool,
    },
    /// Put a style at `index` in the whole list of styles; the index counts the list after the move.
    MoveStyle {
        id: Id,
        index: usize,
    },
    /// The modes a page is seen in (`tokens.modes.2`); `null` and `{}` remove them.
    SetPageModes {
        id: Id,
        /// Written always: a command without it says nothing.
        #[serde(deserialize_with = "Deserialize::deserialize")]
        modes: Option<ModeMap>,
    },
    /// Change the name, the rectangle or the export rows of an export area.
    UpdateExportArea {
        page_id: Id,
        id: Id,
        patch: ExportAreaPatch,
    },
    /// The export presets of the document (`export.settings.1`): the list takes the place of the
    /// one before.
    SetExportPresets {
        presets: serde_json::Value,
    },
    /// A copy of the page stands after it; the ids inside are `new_id` followed by `-1`, `-2`, and so on.
    DuplicatePage {
        id: Id,
        new_id: Id,
        name: String,
    },
    /// Layers leave their page for another one and keep their ids.
    MoveNodeToPage {
        id: Id,
        page_id: Id,
        /// More layers of the same page that move along.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        with: Vec<Id>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        drawn: Vec<DrawnBox>,
        /// Remove the links that have one end on each page; without it the move is refused.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        remove_links: bool,
    },
    CreateNode {
        node: Node,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page_id: Option<Id>,
    },
    /// Which fonts the app fetches the document uses: color emoji (`text.emoji.1`), Japanese or
    /// Korean (`text.cjk.1`).
    SetFallbackFonts(FallbackFontsChange),
    /// Name pictures that move, by their SHA-256 (`images.animated.1`). Each list that is given is
    /// applied; adding one that is there changes nothing.
    SetAnimatedPictures {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        add: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        remove: Option<Vec<String>>,
    },
    UpdateNode {
        id: Id,
        patch: NodePatch,
    },
    /// Set or remove styles on the letters `start..end` of a text layer (`text.runs.1`).
    FormatText {
        id: Id,
        start: usize,
        end: usize,
        format: serde_json::Value,
    },
    /// Give a text layer this whole list of ranges; an empty list removes them.
    SetTextRuns {
        id: Id,
        runs: serde_json::Value,
    },
    /// Make the paragraphs `from..to` of a text layer items of a list, or plain (`text.lists.1`).
    FormatList {
        id: Id,
        from: usize,
        to: usize,
        list: serde_json::Value,
    },
    /// Give an icon layer another drawing and keep its place, size, color and name (`icons.1`).
    SwapIcon {
        id: Id,
        drawing: serde_json::Value,
    },
    /// Color, line width and label of an icon layer.
    SetIconStyle {
        id: Id,
        style: serde_json::Value,
    },
    MoveNode {
        id: Id,
        parent_id: Option<Id>,
        index: Option<usize>,
        /// Which slot of an instance the layer goes into (`components.slots.2`).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        slot: Option<String>,
    },
    /// A guide of the page, or with `node_id` of one of its frames.
    AddGuide {
        page_id: Id,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        node_id: Option<Id>,
        guide: Guide,
    },
    UpdateGuide {
        page_id: Id,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        node_id: Option<Id>,
        id: Id,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        axis: Option<GuideAxis>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        position: Option<serde_json::Number>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        locked: Option<bool>,
        /// `null` removes the color.
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "deserialize_double_option"
        )]
        color: Option<Option<lh_core::surface::Rgba>>,
        /// The frame that gets the guide, `null` for the page.
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "deserialize_double_option"
        )]
        to: Option<Option<Id>>,
    },
    RemoveGuide {
        page_id: Id,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        node_id: Option<Id>,
        id: Id,
    },
    DeleteNode {
        id: Id,
    },
    SetLayout {
        id: Id,
        layout: Layout,
    },
    /// Columns a grid child occupies (`layout.grid-span.1`); `None` or 1 removes the field.
    SetGridSpan {
        id: Id,
        #[serde(default)]
        grid_span: Option<lh_core::grid_span::GridSpan>,
    },
    /// The cell, row span and alignment of a grid child (`layout.grid-place.1`); `None` removes them.
    SetGridCell {
        id: Id,
        grid_cell: Option<lh_core::grid_place::GridCell>,
    },
    /// The layout item settings of a layer inside a row, a column or a wrapping row
    /// (`layout.item.1`). Each key of `set` sets or clears one field; `null` clears.
    SetLayoutItem {
        id: Id,
        set: LayoutItemSet,
    },
    /// Pin a node to its parent box (`layout.out-of-flow.1`), or back in flow with `None`.
    /// `size_mode` follows the anchors; `position` is kept as the authored offset.
    SetPlacement {
        id: Id,
        #[serde(default)]
        placement: Option<Placement>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        position: Option<Position>,
    },
    /// Add a width range (`layout.width-overrides.1`). Ranges must not overlap.
    DefineBreakpoint {
        breakpoint: BreakpointRange,
    },
    /// Replace the range with the same id.
    UpdateBreakpoint {
        breakpoint: BreakpointRange,
    },
    /// Delete a range and, in the same revision, every override reference to it.
    DeleteBreakpoint {
        id: Id,
    },
    /// Merge `set` into the node's override of every listed range.
    SetWidthOverride {
        id: Id,
        range_ids: Vec<Id>,
        set: WidthOverrideSet,
    },
    /// Back to inherited: remove `properties` (all when `None`) from the listed ranges.
    ClearWidthOverride {
        id: Id,
        range_ids: Vec<Id>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        properties: Option<Vec<String>>,
    },
    SetStyle {
        id: Id,
        paint: Paint,
    },
    CreateToken {
        token: Token,
    },
    UpdateToken {
        id: Id,
        patch: TokenPatch,
    },
    DeleteToken {
        id: Id,
    },
    CreateTokenCollection {
        collection: TokenCollection,
    },
    UpdateTokenCollection {
        id: Id,
        patch: CollectionPatch,
        /// Removes modes that pages and layers name; they follow the default afterwards.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        detach: bool,
    },
    /// Its tokens stay, in no collection.
    DeleteTokenCollection {
        id: Id,
        /// Deletes a collection whose modes pages and layers name.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        detach: bool,
    },
    /// Put a collection before another one; `None` puts it last.
    MoveTokenCollection {
        id: Id,
        before: Option<Id>,
    },
    /// Put tokens, in the given order, before another one; `None` puts them last.
    MoveTokens {
        ids: Vec<Id>,
        before: Option<Id>,
    },
    /// A patch of `manifest.site` (`site.search.1`): a key that is absent stays, `null` (and
    /// `false` for `hidden`) clears. Setting an address for the first time writes every page's
    /// file name into its `web.path`.
    SetSite {
        patch: serde_json::Value,
    },
    /// A patch of a page's `web` (`site.search.1`): a key that is absent stays, `null` (and
    /// `false` for `hidden`) clears.
    SetPageWeb {
        id: Id,
        patch: serde_json::Value,
    },
    /// Add or replace a custom text file on the exported website (`site.files.1`).
    PutSiteFile {
        path: String,
        text: String,
    },
    /// Delete a custom text file from the exported website (`site.files.1`).
    DeleteSiteFile {
        path: String,
    },
    /// The language of the project, or of one page when it differs; `null` leaves it to be guessed
    /// (`export.reading.1`).
    SetLanguage {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page_id: Option<Id>,
        // `null` is a choice, a command without the field says nothing and is refused.
        #[serde(deserialize_with = "Option::deserialize")]
        language: Option<String>,
    },
    SetArtworkTheme {
        theme: ArtworkTheme,
    },
    BindToken {
        node_id: Id,
        property: TokenBindingProperty,
        token_id: Option<Id>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        override_key: Option<String>,
    },
    /// V5-F05: the color of an item of a surface, or the width of a stroke, from a token; `None`
    /// takes it away.
    BindItemToken {
        node_id: Id,
        list: ItemList,
        item: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stop: Option<String>,
        property: ItemTokenProperty,
        token_id: Option<Id>,
    },
    CreateComponent {
        component: Component,
    },
    UpdateComponent {
        id: Id,
        patch: ComponentPatch,
        /// Agrees that instances lose what the change takes away.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        confirm: bool,
        /// The content of a slot that goes stays beside its instance instead.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        keep_content: bool,
    },
    DeleteComponent {
        id: Id,
        #[serde(default)]
        detach_instances: bool,
        /// For a variant of a set: agrees that its instances move to the nearest variant and that
        /// values no variant takes are lost.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        confirm: bool,
    },
    CreateComponentSet {
        set: ComponentSet,
    },
    UpdateComponentSet {
        id: Id,
        patch: ComponentSetPatch,
        /// Agrees that values kept for another variant are lost where no variant takes them.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        confirm: bool,
    },
    DeleteComponentSet {
        id: Id,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        confirm: bool,
    },
    CreateInstance {
        id: Id,
        component_id: Id,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        parent_id: Option<Id>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page_id: Option<Id>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        geometry: Option<Geometry>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        variant: Option<BTreeMap<String, String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        overrides: Option<BTreeMap<String, serde_json::Value>>,
        /// Which slot of the parent instance it goes into.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        slot: Option<String>,
    },
    SetOverride {
        instance_id: Id,
        key: String,
        value: serde_json::Value,
    },
    ResetOverride {
        instance_id: Id,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        key: Option<String>,
    },
    /// Give back an instance's own values: write them into the component, and the source, and take them off the instance.
    PushOverrides {
        instance_id: Id,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        keys: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        confirm: bool,
    },
    SetInstanceVariant {
        instance_id: Id,
        variant: BTreeMap<String, String>,
    },
    DetachInstance {
        instance_id: Id,
        /// Also every instance inside, the content of slots included. Refused over 10 000
        /// resulting layers.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        deep: bool,
    },
    PublishLibraryRelease {
        version: String,
    },
    PinLibraryRelease {
        version: Option<String>,
    },
    MigrateInstances {
        instance_ids: Vec<Id>,
        target_component_id: Id,
        field_map: Vec<lh_core::library::FieldMapEntry>,
        #[serde(default)]
        confirm: bool,
    },
    RecordCodeConsistency {
        code_contracts: Option<serde_json::Value>,
    },
    /// Keep a font file in the project. The host stores its bytes as the asset of the same SHA-256.
    AddProjectFont {
        font: lh_core::ProjectFont,
    },
    /// Refused while a layer or a text style is drawn with the file.
    RemoveProjectFont {
        sha256: String,
    },
    /// What the user states; empty is stored as "not stated".
    SetProjectFontLicense {
        sha256: String,
        license: String,
    },
}

/// Target node patch inside [`ComponentPatch::node_patches`].
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ComponentNodePatch {
    pub id: Id,
    pub patch: NodePatch,
}

/// Fields of a set updatable via `UpdateComponentSet`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ComponentSetPatch {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub axes: Option<Vec<ComponentSetAxis>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub members: Option<Vec<ComponentSetMember>>,
    /// Null stops the set following the width.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub width_axis: Option<Option<String>>,
}

/// Partial component definition fields updatable via `UpdateComponent`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ComponentPatch {
    pub name: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub group: Option<Option<String>>,
    /// Null or an empty text removes the description.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub description: Option<Option<String>>,
    /// All words to find the component by; null or an empty list removes them.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub keywords: Option<Option<Vec<String>>>,
    pub overrides_whitelist: Option<Vec<String>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub variant_axes: Option<Option<Vec<VariantAxis>>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub variants: Option<Option<Vec<ComponentVariant>>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub slots: Option<Option<Vec<ComponentSlot>>>,
    pub node_patches: Option<Vec<ComponentNodePatch>>,
    /// All properties of the component, in their order; null removes them. What instances lose by
    /// it is listed and refused without `confirm` on the operation. A new default is written into
    /// the layers.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub properties: Option<Option<Vec<ComponentProperty>>>,
    /// Choices that `properties` has under a new word: every instance that has the old word gets
    /// the new one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub renamed_choices: Option<Vec<RenamedChoice>>,
    /// Nested instances whose properties an instance of this component shows; null removes the list.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub nested_properties: Option<Option<Vec<String>>>,
    /// Keys an instance may not newly set (`components.overrides.2`); null or [] removes them.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub locked_overrides: Option<Option<Vec<String>>>,
    /// Turn on or off updating the component by hand (`components.follow.1`); null or false removes it.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub update_by_hand: Option<Option<bool>>,
}

/// Partial token fields updatable via `UpdateToken`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct TokenPatch {
    pub name: Option<String>,
    pub value: Option<serde_json::Value>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub alias: Option<Option<Id>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub modes: Option<Option<TokenModes>>,
    /// `null` takes the token out of its collection, or removes the description or the scopes.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub collection: Option<Option<Id>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub description: Option<Option<String>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub scopes: Option<Option<Vec<String>>>,
    /// The values of the modes other than the default (`tokens.modes.2`); `null` and `{}` remove them.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub mode_values: Option<Option<BTreeMap<String, ModeValue>>>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct StylePatch {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub description: Option<Option<String>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub fills: Option<Option<Vec<lh_core::surface::FillLayer>>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub strokes: Option<Option<Vec<lh_core::surface::StrokeLayer>>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub shadows: Option<Option<Vec<lh_core::surface::ShadowEffect>>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub blur: Option<Option<lh_core::surface::BlurEffect>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub more_blur: Option<Option<Vec<lh_core::surface::BlurEffect>>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub corners: Option<Option<lh_core::surface::CornerRadii>>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CollectionPatch {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub description: Option<Option<String>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub modes: Option<Option<Vec<TokenMode>>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub default_mode: Option<Option<String>>,
}

fn deserialize_double_option<'de, D, T>(
    deserializer: D,
) -> std::result::Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

/// Partial node fields updatable via `UpdateNode`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct NodePatch {
    pub name: Option<String>,
    pub visible: Option<bool>,
    pub locked: Option<bool>,
    pub geometry: Option<Geometry>,
    pub layout: Option<Layout>,
    pub size_mode: Option<(SizeMode, SizeMode)>,
    pub min: Option<(f32, f32)>,
    pub max: Option<(f32, f32)>,
    pub paint: Option<Paint>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub asset_ref: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub component_ref: Option<Option<Id>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub semantic_role: Option<Option<String>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub text: Option<Option<TextBody>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overrides: Option<BTreeMap<String, serde_json::Value>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub token_bindings: Option<Option<TokenBindings>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub variant: Option<Option<BTreeMap<String, String>>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub surface: Option<Option<lh_core::surface::NodeSurface>>,
    /// Opacity of the layer (`paint.opacity.1`); `null` or 1 removes the field.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub opacity: Option<Option<serde_json::Value>>,
    /// The factor of the fill token (`tokens.types.2`); `null` and 1 remove the field.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub fill_color_opacity: Option<Option<f64>>,
    /// `false`: the frame does not clip (`paint.clip.1`); `null` or `true` removes the field.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub clip_content: Option<Option<bool>>,
    /// The record of an icon layer (`icons.1`); `null` removes it.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub icon: Option<Option<serde_json::Value>>,
    /// The sides whose size an instance says itself (`components.sizing.1`); `null` or two times
    /// false gives both back to the component.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub own_size: Option<Option<[bool; 2]>>,
    /// Layout grids of a frame; `null` or an empty list removes them.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub layout_grids: Option<Option<Vec<lh_core::editor_fields::FrameLayoutGrid>>>,
    /// Baseline grid of a frame; `null` removes it.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub baseline_grid: Option<Option<lh_core::editor_fields::BaselineGrid>>,
    /// The modes the layer is seen in, by collection (`tokens.modes.2`); `null` and `{}` remove the field.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub modes: Option<Option<ModeMap>>,
    /// A saved appearance and a saved effect style (`styles.saved.1`); `null` takes it off.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub style: Option<Option<String>>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub effect_style: Option<Option<String>>,
    /// The variables that choose the variant of an instance (`tokens.bindings.4`); `null` and `{}` remove them.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub variant_tokens: Option<Option<BTreeMap<String, String>>>,
    /// All rows of the layer (`export.settings.1`); `null` or an empty list removes them.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub export_settings: Option<Option<serde_json::Value>>,
    /// Tag and role in exported code (`export.elements.1`); replaces the record, `null` removes it.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub element: Option<Option<serde_json::Value>>,
    /// Where the layer goes on the site (`links.site.1`); replaces the record, `null` removes it.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub link: Option<Option<serde_json::Value>>,
    /// What a screen reader hears of the layer (`export.reading.1`); replaces the record, `null`
    /// removes it.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub accessibility: Option<Option<serde_json::Value>>,
    /// A polygon, star or arc (`shapes.1`); `null` removes it.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub shape: Option<Option<serde_json::Value>>,
    /// Drawing order among the siblings of an auto layout (`layout.order.1`); `null` and `0`
    /// remove it. A `SetLayoutItem` command takes it over when that part lands.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_double_option"
    )]
    pub stack_order: Option<Option<i64>>,
}

impl NodePatch {
    fn is_unlock_only(&self) -> bool {
        self.locked == Some(false)
            && self.name.is_none()
            && self.visible.is_none()
            && self.geometry.is_none()
            && self.layout.is_none()
            && self.size_mode.is_none()
            && self.min.is_none()
            && self.max.is_none()
            && self.paint.is_none()
            && self.asset_ref.is_none()
            && self.component_ref.is_none()
            && self.semantic_role.is_none()
            && self.text.is_none()
            && self.overrides.is_none()
            && self.token_bindings.is_none()
            && self.variant.is_none()
            && self.surface.is_none()
            && self.opacity.is_none()
            && self.fill_color_opacity.is_none()
            && self.clip_content.is_none()
            && self.icon.is_none()
            && self.layout_grids.is_none()
            && self.baseline_grid.is_none()
            && self.modes.is_none()
            && self.style.is_none()
            && self.effect_style.is_none()
            && self.variant_tokens.is_none()
            && self.own_size.is_none()
            && self.export_settings.is_none()
            && self.element.is_none()
            && self.accessibility.is_none()
            && self.shape.is_none()
            && self.stack_order.is_none()
    }
}

/// The switches `SetFallbackFonts` sets: each one that is given; one that is left out stays.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(try_from = "RawFallbackFontsChange")]
pub struct FallbackFontsChange {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub emoji: Option<bool>,
    /// The language Han, kana and Hangul are drawn with; `null` takes the switch away.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cjk: Option<Option<lh_core::TextLanguage>>,
}

#[derive(Deserialize)]
struct RawFallbackFontsChange {
    #[serde(default)]
    emoji: Option<bool>,
    /// Present with `null` is not the same as absent.
    #[serde(default, deserialize_with = "given")]
    cjk: Option<Option<lh_core::TextLanguage>>,
}

fn given<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(
    deserializer: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(deserializer).map(Some)
}

impl TryFrom<RawFallbackFontsChange> for FallbackFontsChange {
    type Error = &'static str;

    fn try_from(raw: RawFallbackFontsChange) -> Result<Self, Self::Error> {
        if raw.emoji.is_none() && raw.cjk.is_none() {
            return Err("SetFallbackFonts needs emoji or cjk");
        }
        Ok(Self {
            emoji: raw.emoji,
            cjk: raw.cjk,
        })
    }
}

/// A validated batch of operations.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Batch {
    pub expected_revision: Revision,
    pub idempotency_key: Option<IdempotencyKey>,
    pub operations: Vec<Operation>,
}

/// Result of applying a batch, undo, or redo.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ApplyResult {
    pub revision: Revision,
    pub changed_ids: Vec<Id>,
    pub undo_ref: Option<UndoRef>,
}

/// Structural summary of changes produced by [`DocumentStore::preview_batch`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PreviewDiff {
    pub added_ids: Vec<Id>,
    pub removed_ids: Vec<Id>,
    pub modified_ids: Vec<Id>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub affected_instance_ids: Vec<Id>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub dependency_counts: BTreeMap<String, usize>,
}

/// Non-mutating dry-run result from [`DocumentStore::preview_batch`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PreviewResult {
    pub base_revision: Revision,
    pub revision: Revision,
    pub changed_ids: Vec<Id>,
    pub valid: bool,
    pub diff: PreviewDiff,
}

/// Errors from the command/storage layer.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum CommandError {
    #[error("revision conflict: expected {expected}, current {current}")]
    RevisionConflict {
        expected: Revision,
        current: Revision,
    },
    #[error("validation: {0}")]
    Validation(#[from] ValidationError),
    #[error("io: {0}")]
    Io(String),
    #[error("nothing to undo")]
    NothingToUndo,
    #[error("nothing to redo")]
    NothingToRedo,
    #[error("node not found: {0}")]
    NodeNotFound(Id),
    #[error("token not found: {0}")]
    TokenNotFound(Id),
    #[error("component not found: {0}")]
    ComponentNotFound(Id),
    #[error("missing component source for instance: {0}")]
    MissingSource(Id),
    #[error("invalid variant: {0}")]
    InvalidVariant(String),
    #[error("invalid override: {0}")]
    InvalidOverride(String),
    #[error("override locked (OVERRIDE_LOCKED): {0}")]
    OverrideLocked(String),
    #[error("push needs confirmation (PUSH_CONFIRM): {0}")]
    PushConfirm(String),
    #[error("token out of scope: {0}")]
    TokenOutOfScope(String),
    #[error("idempotency key mismatch: batch operations differ from cached apply")]
    IdempotencyMismatch,
    #[error("forbidden: {0}")]
    Forbidden(String),
    #[error("the font is used by: {0}")]
    FontInUse(String),
    #[error("node is locked or under a locked ancestor: {0}")]
    Locked(Id),
}

pub type CommandResult<T> = std::result::Result<T, CommandError>;

#[derive(Debug, Clone)]
struct HistoryEntry {
    document: lh_core::Document,
    target_revision: Revision,
    changed_ids: Vec<Id>,
    idempotency_key: Option<(String, IdempotencyKey)>,
}

#[derive(Debug, Clone)]
struct IdempotencyEntry {
    expected_revision: Revision,
    operations_digest: String,
    result: ApplyResult,
    undone_revision: Option<Revision>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Container {
    Page(usize),
    Component(usize),
}

/// Where published releases use a token. A release never changes, so nothing there can be
/// detached.
fn released_token_places(document: &lh_core::Document, token_id: &Id) -> Vec<String> {
    let releases = document
        .library
        .iter()
        .flat_map(|library| &library.releases);
    let mut places = Vec::new();
    for release in releases {
        let view = lh_core::Document {
            components: release.components.clone(),
            tokens: Vec::new(),
            ..document.clone()
        };
        let mut layers = Vec::new();
        for reference in lh_core::token_usage(&view, token_id).node_bindings {
            let Some(component) = reference.component_id.as_ref().and_then(|id| {
                release
                    .components
                    .iter()
                    .find(|component| &component.id == id)
            }) else {
                continue;
            };
            if let Some(node) = component.nodes.iter().find(|n| n.id == reference.node_id) {
                layers.push(format!("{} › {}", component.name, node.name));
            }
        }
        for component in &release.components {
            if lh_core::variant_uses_token(component, token_id) {
                layers.push(format!("{} (variant)", component.name));
            }
        }
        places.extend(
            layers
                .into_iter()
                .map(|layer| format!("release {}: {layer}", release.version)),
        );
    }
    places
}

/// Where a token is used, by name: layers, layers of components, variants of components, published
/// releases and other tokens.
fn token_places(document: &lh_core::Document, token_id: &Id) -> Vec<String> {
    let usage = lh_core::token_usage(document, token_id);
    let mut places: Vec<String> = Vec::new();
    let mut add = |place: String| {
        if !places.contains(&place) {
            places.push(place);
        }
    };
    for reference in &usage.node_bindings {
        let component = reference
            .component_id
            .as_ref()
            .and_then(|id| document.components.iter().find(|c| &c.id == id));
        let nodes = component.map_or_else(
            || {
                document
                    .manifest
                    .pages
                    .iter()
                    .find(|page| Some(&page.id) == reference.page_id.as_ref())
                    .map_or(&[][..], |page| &page.nodes[..])
            },
            |component| &component.nodes[..],
        );
        let name = nodes
            .iter()
            .find(|n| n.id == reference.node_id)
            .map_or_else(|| reference.node_id.as_str(), |n| n.name.as_str());
        add(component.map_or_else(
            || name.to_string(),
            |component| format!("{} › {name}", component.name),
        ));
    }
    for component in &document.components {
        if lh_core::variant_uses_token(component, token_id) {
            add(format!("{} (variant)", component.name));
        }
    }
    for place in released_token_places(document, token_id) {
        add(place);
    }
    // The variables on the variants of instances.
    let named = |node: &&Node| {
        node.variant_tokens
            .values()
            .any(|id| id == token_id.as_str())
    };
    let pages = document.manifest.pages.iter().flat_map(|page| &page.nodes);
    for node in pages.filter(named) {
        add(node.name.clone());
    }
    for component in &document.components {
        for node in component.nodes.iter().filter(named) {
            add(format!("{} › {}", component.name, node.name));
        }
    }
    for style in &document.styles {
        let used = lh_core::surface_tokens::item_token_uses(&style.items())
            .iter()
            .any(|used| used.token_id == token_id.as_str());
        if used {
            add(format!("style {}", style.name));
        }
    }
    for id in &usage.aliased_by {
        let name = document.tokens.iter().find(|t| &t.id == id);
        add(format!(
            "token {}",
            name.map_or_else(|| id.as_str(), |t| t.name.as_str())
        ));
    }
    places
}

/// A token that a batch deletes and something still uses: the refusal names where.
fn refuse_token_in_use(
    before: &lh_core::Document,
    after: &lh_core::Document,
    operations: &[Operation],
) -> CommandResult<()> {
    for operation in operations {
        let Operation::DeleteToken { id } = operation else {
            continue;
        };
        if after.tokens.iter().any(|t| &t.id == id) {
            continue;
        }
        let places = token_places(after, id);
        if places.is_empty() {
            continue;
        }
        let name = before
            .tokens
            .iter()
            .find(|t| &t.id == id)
            .map_or_else(|| id.as_str().to_string(), |t| t.name.clone());
        let mut shown = places[..places.len().min(5)].join(", ");
        if places.len() > 5 {
            shown = format!("{shown} and {} more", places.len() - 5);
        }
        return Err(CommandError::Validation(ValidationError::TokenInUse(
            name, shown,
        )));
    }
    Ok(())
}

/// A change of a layer of a component is a change of the default of a property that drives it.
fn follow_property_defaults(before: &lh_core::Document, after: &mut lh_core::Document) {
    let changed: Vec<usize> = after
        .components
        .iter()
        .enumerate()
        .filter(|(_, component)| {
            component
                .properties
                .iter()
                .flatten()
                .any(|property| property.id.is_some())
                && before
                    .components
                    .iter()
                    .any(|c| c.id == component.id && c.nodes != component.nodes)
        })
        .map(|(index, _)| index)
        .collect();
    if changed.is_empty() {
        return;
    }
    let components = after.components.clone();
    for index in changed {
        follow_defaults(&mut after.components[index], &components);
    }
}

/// A value given to a property, or reset, takes with it the direct values of the layers that
/// property drives.
fn drop_property_direct_values(
    component: &Component,
    components: &[Component],
    values: &mut BTreeMap<String, serde_json::Value>,
    key: &str,
    given: Option<&serde_json::Value>,
) {
    let cut = key.rfind('/').map_or(0, |at| at + 1);
    let (prefix, last) = key.split_at(cut);
    let way: Vec<&str> = prefix.split('/').filter(|s| !s.is_empty()).collect();
    if let Some(owner) = component_at_path(component, &way, components, values)
        && let Some(property) = find_property(owner, last)
    {
        drop_direct_values(owner, property, values, prefix, given);
    }
}

/// Whether the source of the layer holds a change the component does not show yet, in a field this
/// push writes.
fn push_waits(doc: &lh_core::Document, target: &PushTarget) -> bool {
    let (Some(layer_id), Some(suffix)) = (&target.layer_id, &target.suffix) else {
        return false;
    };
    let component = &doc.components[target.component];
    let Some(layer) = component
        .nodes
        .iter()
        .find(|node| node.id.as_str() == layer_id)
    else {
        return false;
    };
    let mut after = layer.clone();
    lh_core::write_own_values(doc, &mut after, &[(suffix.clone(), target.value.clone())])[0]
        && lh_core::component_source::source_waits(doc, component, &after)
}

struct PushTarget {
    key: String,
    final_key: String,
    component: usize,
    property: Option<usize>,
    layer_id: Option<String>,
    suffix: Option<String>,
    value: serde_json::Value,
}

/// Every key under which an instance or a variant can hold this value: the main layer has two.
fn push_target_keys(component: &lh_core::Component, target: &PushTarget) -> Vec<String> {
    let mut keys = vec![target.final_key.clone()];
    let (None, Some(layer_id), Some(suffix)) = (target.property, &target.layer_id, &target.suffix)
    else {
        return keys;
    };
    let long = format!("{layer_id}.{suffix}");
    if layer_id.as_str() == component.root_node_id.as_str() && !keys.contains(suffix) {
        keys.push(suffix.clone());
    }
    if !keys.contains(&long) {
        keys.push(long);
    }
    keys
}

/// Classifies one pushed key: a property default, a layer field, or kept on the instance.
fn classify_push_key(
    doc: &lh_core::Document,
    component: &lh_core::Component,
    key: &str,
    value: &serde_json::Value,
    instance_overrides: &BTreeMap<String, serde_json::Value>,
) -> Option<PushTarget> {
    let (target, final_key) = if key.contains('/') {
        let (target, final_key) =
            lh_core::nested_override_target(&doc.components, component, key, instance_overrides)?;
        (target, final_key)
    } else {
        (component, key.to_string())
    };
    let component_index = doc
        .components
        .iter()
        .position(|item| item.id == target.id)?;
    if let Some(properties) = &target.properties {
        if let Some(index) = properties.iter().position(|property| {
            // The property is named by its own key, or by a layer value it sets.
            (lh_core::component_properties::property_key(property) == final_key
                || lh_core::component_properties::property_targets(property).contains(&final_key))
                && (value.is_boolean() || value.is_string())
        }) {
            return Some(PushTarget {
                key: key.to_string(),
                final_key,
                component: component_index,
                property: Some(index),
                layer_id: None,
                suffix: None,
                value: value.clone(),
            });
        }
    }
    let first = final_key.split('.').next().unwrap_or(final_key.as_str());
    let (layer_id, suffix) = if target.nodes.iter().any(|node| node.id.as_str() == first) {
        (
            first.to_string(),
            final_key
                .strip_prefix(first)
                .and_then(|rest| rest.strip_prefix('.'))
                .unwrap_or_default()
                .to_string(),
        )
    } else {
        (target.root_node_id.as_str().to_string(), final_key.clone())
    };
    if !target.nodes.iter().any(|node| node.id.as_str() == layer_id) {
        return None;
    }
    Some(PushTarget {
        key: key.to_string(),
        final_key,
        component: component_index,
        property: None,
        layer_id: Some(layer_id),
        suffix: Some(suffix),
        value: value.clone(),
    })
}

/// Give back an instance's own values: writes them into the component, and the source, and takes them off the instance.
fn push_overrides(
    doc: &mut lh_core::Document,
    instance_id: &Id,
    keys: Option<&[String]>,
    confirm: bool,
) -> std::result::Result<Vec<Id>, CommandError> {
    let (instance, component_index) = {
        let node = doc
            .manifest
            .pages
            .iter()
            .flat_map(|page| page.nodes.iter())
            .find(|node| &node.id == instance_id)
            .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
        if node.kind != NodeKind::Instance {
            return Err(CommandError::InvalidOverride(format!(
                "node {instance_id} is not a component instance"
            )));
        }
        let component_ref = node
            .component_ref
            .clone()
            .ok_or_else(|| CommandError::MissingSource(instance_id.clone()))?;
        let component_index = doc
            .components
            .iter()
            .position(|component| component.id == component_ref)
            .ok_or_else(|| CommandError::ComponentNotFound(component_ref))?;
        (node.clone(), component_index)
    };
    let wanted: Vec<String> = match keys {
        Some(keys) => keys.to_vec(),
        None => instance.overrides.keys().cloned().collect(),
    };
    // In the order the values are drawn in: where two set one thing, the later key is the one seen.
    let present: std::collections::BTreeSet<String> = wanted
        .into_iter()
        .filter(|key| instance.overrides.contains_key(key))
        .collect();
    if present.is_empty() {
        return Err(CommandError::Validation(
            lh_core::ValidationError::InvalidFormat(format!(
                "Instance {instance_id} has no values to push"
            )),
        ));
    }
    let mut targets = Vec::new();
    let mut kept_keys = Vec::new();
    for key in &present {
        match classify_push_key(
            doc,
            &doc.components[component_index],
            key,
            &instance.overrides[key],
            &instance.overrides,
        ) {
            Some(target) => targets.push(target),
            None => kept_keys.push(key.clone()),
        }
    }
    // A pinned component refuses, inner ones included: every component a value would write into.
    let (pinned, pinned_components) = lh_core::library::resolve_pinned_library(doc);
    if pinned {
        let pinned_ids: std::collections::HashSet<&str> = pinned_components
            .iter()
            .map(|item| item.id.as_str())
            .collect();
        if let Some(written) = targets
            .iter()
            .find(|target| pinned_ids.contains(doc.components[target.component].id.as_str()))
        {
            return Err(CommandError::Validation(
                lh_core::ValidationError::InvalidFormat(format!(
                    "The project shows the published library version, so the component \u{201c}{}\u{201d} would not change. Unpin that version in the library and try again.",
                    doc.components[written.component].name
                )),
            ));
        }
    }
    // A source that waits with a change in the same field must be updated first.
    if let Some(target) = targets.iter().find(|target| push_waits(doc, target)) {
        return Err(CommandError::Validation(
            lh_core::ValidationError::InvalidFormat(format!(
                "The source of the component waits with a change in \u{201c}{}\u{201d}. Update the component first, then push.",
                target.final_key
            )),
        ));
    }
    // A variant rule that covers the key stays the word on it.
    for target in &targets {
        let component = &doc.components[target.component];
        if component
            .variants
            .as_deref()
            .unwrap_or_default()
            .iter()
            .any(|variant| {
                push_target_keys(component, target)
                    .iter()
                    .any(|key| variant.properties.contains_key(key))
            })
        {
            return Err(CommandError::Validation(
                lh_core::ValidationError::InvalidFormat(format!(
                    "A variant rule of the component covers \u{201c}{}\u{201d}, so it cannot be pushed.",
                    target.final_key
                )),
            ));
        }
    }
    // Write into clones first, so a locked source refuses before anything changes.
    let mut written: Vec<(usize, lh_core::Component, lh_core::Component)> = Vec::new();
    let mut pushed_keys: Vec<String> = Vec::new();
    let mut by_layer = BTreeMap::new();
    for target in &targets {
        let entry_at = match written
            .iter()
            .position(|(index, _, _)| *index == target.component)
        {
            Some(at) => at,
            None => {
                let before = doc.components[target.component].clone();
                written.push((target.component, before.clone(), before));
                written.len() - 1
            }
        };
        let after = &mut written[entry_at].2;
        if let Some(property_index) = target.property {
            if let Some(properties) = &mut after.properties {
                properties[property_index].default = target.value.clone();
            } else {
                kept_keys.push(target.key.clone());
                continue;
            }
            pushed_keys.push(target.key.clone());
            continue;
        }
        let (Some(layer_id), Some(suffix)) = (&target.layer_id, &target.suffix) else {
            continue;
        };
        let value = (suffix.clone(), target.value.clone());
        let taken = after
            .nodes
            .iter()
            .position(|node| node.id.as_str() == layer_id.as_str())
            .filter(|&at| {
                lh_core::write_own_values(
                    doc,
                    &mut after.nodes[at].clone(),
                    std::slice::from_ref(&value),
                )[0]
            });
        let Some(at) = taken else {
            kept_keys.push(target.key.clone());
            continue;
        };
        by_layer
            .entry((entry_at, at))
            .or_insert_with(Vec::new)
            .push(value);
        pushed_keys.push(target.key.clone());
    }
    // All values of a layer go in together, so that their order does not matter.
    for ((entry_at, at), values) in by_layer {
        lh_core::write_own_values(doc, &mut written[entry_at].2.nodes[at], &values);
    }
    if pushed_keys.is_empty() {
        return Err(CommandError::Validation(
            lh_core::ValidationError::InvalidFormat(format!(
                "Nothing can be pushed from instance {instance_id}: every value stayed on the instance."
            )),
        ));
    }
    for (_, before, after) in &written {
        if lh_core::component_source::source_layer_locked(doc, before, after) {
            return Err(CommandError::Validation(
                lh_core::ValidationError::InvalidFormat(format!(
                    "The source of \u{201c}{}\u{201d} is locked, so its values cannot be pushed into it.",
                    before.name
                )),
            ));
        }
    }
    let mut impact_targets = Vec::new();
    for target in targets
        .iter()
        .filter(|target| pushed_keys.contains(&target.key))
    {
        let component = &doc.components[target.component];
        let mut own_keys = push_target_keys(component, target);
        let differs = if let Some(index) = target.property {
            let property = &lh_core::component_properties::properties(component)[index];
            own_keys.push(lh_core::component_properties::property_key(property).to_string());
            own_keys.extend_from_slice(lh_core::component_properties::property_targets(property));
            property.default != target.value
        } else {
            component
                .nodes
                .iter()
                .find(|node| target.layer_id.as_deref() == Some(node.id.as_str()))
                .zip(target.suffix.as_deref())
                .is_some_and(|(layer, suffix)| {
                    let mut after = layer.clone();
                    let value = (suffix.to_string(), target.value.clone());
                    lh_core::write_own_values(doc, &mut after, &[value])[0] && after != *layer
                })
        };
        impact_targets.push(lh_core::push_impact::ImpactTarget {
            component_id: component.id.as_str().to_string(),
            own_keys,
            differs,
        });
    }
    let mut of_sources = vec![&doc.components[component_index]];
    of_sources.extend(written.iter().map(|(_, before, _)| before));
    let (impact_changes, impact_keeps) =
        lh_core::push_impact::push_impact(doc, &impact_targets, instance_id.as_str(), &of_sources);
    if impact_changes > 0 && !confirm {
        return Err(CommandError::PushConfirm(format!(
            "changes: {impact_changes}; keeps_own: {impact_keeps}; kept_keys: {}",
            kept_keys.join(", ")
        )));
    }
    let mut changed = vec![instance_id.clone()];
    for (index, before, after) in written {
        // Every field the values wrote goes into the source as well, whatever it is called.
        let mut field_names: Vec<String> = Vec::new();
        for target in &targets {
            let Some(layer_id) = target
                .layer_id
                .as_ref()
                .filter(|_| target.component == index && pushed_keys.contains(&target.key))
            else {
                continue;
            };
            let layer_of = |component: &lh_core::Component| {
                component
                    .nodes
                    .iter()
                    .position(|node| node.id.as_str() == layer_id)
            };
            if let (Some(old), Some(new)) = (layer_of(&before), layer_of(&after)) {
                for field in
                    lh_core::component_source::changed_fields(&before.nodes[old], &after.nodes[new])
                {
                    if !field_names.contains(&field) {
                        field_names.push(field);
                    }
                }
            }
        }
        let field_names: Vec<&str> = field_names.iter().map(String::as_str).collect();
        doc.components[index] = after;
        changed.extend(
            lh_core::component_source::write_into_source_fields(doc, &before, index, &field_names)
                .into_iter()
                .chain(std::iter::once(doc.components[index].id.clone())),
        );
    }
    if let Some(node) = doc
        .manifest
        .pages
        .iter_mut()
        .flat_map(|page| page.nodes.iter_mut())
        .find(|node| &node.id == instance_id)
    {
        for key in &pushed_keys {
            node.overrides.remove(key);
        }
    }
    Ok(changed)
}

/// A lock refuses a new value of its key; a value already there, and a property, still work.
/// A nested key is judged by the lock of the component the path ends at, on its final key.
/// `prior` is the values the instance already holds; `None` when the instance is new.
fn override_locked_error(
    doc: &lh_core::Document,
    component: &Component,
    prior: Option<&BTreeMap<String, serde_json::Value>>,
    key: &str,
    value: &serde_json::Value,
) -> Option<CommandError> {
    let (owner, final_key) = if key.contains('/') {
        let (target, final_key) = lh_core::nested_override_target(
            &doc.components,
            component,
            key,
            prior.unwrap_or(&BTreeMap::new()),
        )?;
        (target, final_key)
    } else {
        (component, key.to_string())
    };
    // A style writes the keys it covers, so a lock on one of those keys refuses the style too.
    if let Ok((layer_id, prop_name)) = lh_core::parse_property_path(owner, &final_key)
        && (prop_name == "style" || prop_name == "effect_style")
        && let Some(style_id) = value.as_str()
        && let Some(style) = doc.styles.iter().find(|item| {
            item.id.to_string() == style_id
                && item.kind
                    == if prop_name == "style" {
                        "appearance"
                    } else {
                        "effects"
                    }
        })
    {
        let covered: &[(&str, &str)] = if prop_name == "style" {
            &[
                ("fills", "surface.fills"),
                ("strokes", "surface.strokes"),
                ("shadows", "surface.shadows"),
                ("blur", "surface.blur"),
                ("more_blur", "surface.more_blur"),
                ("corners", "surface.corners"),
            ]
        } else {
            &[
                ("shadows", "surface.shadows"),
                ("blur", "surface.blur"),
                ("more_blur", "surface.more_blur"),
            ]
        };
        for (field, suffix) in covered {
            let present = match *field {
                "fills" => style.fills.is_some(),
                "strokes" => style.strokes.is_some(),
                "shadows" => style.shadows.is_some(),
                "blur" => style.blur.is_some(),
                "more_blur" => style.more_blur.is_some(),
                "corners" => style.corners.is_some(),
                _ => false,
            };
            if !present {
                continue;
            }
            let covered_key = format!("{}.{suffix}", layer_id.to_string());
            if key_is_locked(owner, &covered_key) && find_property(owner, &covered_key).is_none() {
                return Some(CommandError::OverrideLocked(format!(
                    "style '{key}' on layer '{}' of component '{}' writes the locked '{covered_key}'",
                    layer_id.to_string(),
                    owner.name
                )));
            }
        }
    }
    if !key_is_locked(owner, &final_key) {
        return None;
    }
    if find_property(owner, &final_key).is_some() {
        return None;
    }
    if let Some(prior) = prior
        && let Some(current) = prior.get(key)
    {
        let mut current = current.clone();
        let mut value = value.clone();
        canonicalize_value(&mut current);
        canonicalize_value(&mut value);
        if current == value {
            return None;
        }
    }
    let layer_id = lh_core::parse_property_path(owner, &final_key)
        .map(|(target, _)| target.to_string())
        .unwrap_or_else(|_| {
            final_key
                .split('.')
                .next()
                .unwrap_or(&final_key)
                .to_string()
        });
    Some(CommandError::OverrideLocked(format!(
        "override '{key}' on layer '{layer_id}' of component '{}' is locked",
        owner.name
    )))
}

/// Whether a key is locked. `paint` and `<main layer>.paint` are one key, so a lock on one holds for both.
fn key_is_locked(owner: &lh_core::Component, key: &str) -> bool {
    if owner.locked_overrides.is_empty() {
        return false;
    }
    let held = |wanted: &str| owner.locked_overrides.iter().any(|locked| locked == wanted);
    if held(key) {
        return true;
    }
    lh_core::parse_property_path(owner, key).is_ok_and(|(target, name)| {
        target == owner.root_node_id
            && (held(&name) || held(&format!("{}.{name}", target.to_string())))
    })
}

/// Makes a change that may put a layer inside an instance on another variant, and lets the values
/// follow.
fn following_inner(
    doc: &mut lh_core::Document,
    changed_ids: &mut Vec<Id>,
    change: impl FnOnce(&mut lh_core::Document, &mut Vec<Id>) -> CommandResult<()>,
) -> CommandResult<()> {
    let sets = sets_for_values(doc);
    if sets.is_empty() {
        return change(doc, changed_ids);
    }
    let before = inner_choices(doc, &sets, &components_in_use(doc));
    change(doc, changed_ids)?;
    let components = components_in_use(doc);
    changed_ids.extend(carry_inner_values(doc, &sets, &components, &before));
    Ok(())
}

/// Puts an instance on another variant of its set, keeping its values.
fn move_to_variant(
    doc: &mut lh_core::Document,
    instance_id: &Id,
    set: &ComponentSet,
    to: &Id,
) -> CommandResult<()> {
    let components = components_in_use(doc);
    let missing = || CommandError::MissingSource(to.clone());
    let target = components
        .iter()
        .find(|c| &c.id == to)
        .ok_or_else(missing)?;
    let container = find_node_container(doc, instance_id)
        .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
    let node = find_node_in_container(doc, container, instance_id)
        .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
    if node.component_ref.as_ref() == Some(to) {
        return Ok(());
    }
    let switched = variant_switch(doc, &components, node, set, target).map_err(invalid_command)?;
    let node_mut = find_node_in_container_mut(doc, container, instance_id)
        .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
    *node_mut = switched.node;
    for (layer, slot) in switched.slots {
        if let Some(node) = find_node_in_container_mut(doc, container, &layer) {
            node.slot = slot;
        }
    }
    Ok(())
}

/// `SetInstanceVariant` on a variant of a set: the axes of the set choose the component, the rest
/// are rules of it.
fn set_variant_of_set(
    doc: &mut lh_core::Document,
    instance_id: &Id,
    set: &ComponentSet,
    from: &Component,
    variant: &BTreeMap<String, String>,
) -> CommandResult<()> {
    let found = member_for(set, &from.id, variant).map_err(CommandError::InvalidVariant)?;
    let to = found.component_id.clone();
    let mut rules = variant.clone();
    rules.retain(|name, _| !set.axes.iter().any(|axis| &axis.name == name));
    let components = components_in_use(doc);
    let target = components
        .iter()
        .find(|c| c.id == to)
        .ok_or_else(|| CommandError::MissingSource(to.clone()))?;
    validate_variant_selection(target, &rules).map_err(CommandError::InvalidVariant)?;
    move_to_variant(doc, instance_id, set, &to)?;
    let container = find_node_container(doc, instance_id)
        .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
    let node = find_node_in_container_mut(doc, container, instance_id)
        .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
    let mut choices = node.variant.clone().unwrap_or_default();
    choices.extend(rules);
    node.variant = Some(choices).filter(|choices| !choices.is_empty());
    Ok(())
}

/// `UpdateComponentSet` (with a patch) and `DeleteComponentSet` (without one).
fn replace_component_set(
    doc: &mut lh_core::Document,
    id: &Id,
    patch: Option<&ComponentSetPatch>,
    confirmed: bool,
    changed_ids: &mut Vec<Id>,
) -> CommandResult<()> {
    let at = doc
        .component_sets
        .iter()
        .position(|set| &set.id == id)
        .ok_or_else(|| CommandError::ComponentNotFound(id.clone()))?;
    let mut sets = doc.component_sets.clone();
    if let Some(patch) = patch {
        let set = &mut sets[at];
        if let Some(name) = &patch.name {
            set.name.clone_from(name);
        }
        if let Some(width_axis) = &patch.width_axis {
            set.width_axis.clone_from(width_axis);
        } else if let Some(axes) = &patch.axes {
            set.width_axis = carry_width_axis(set, axes, patch.members.as_deref());
        }
        if let Some(axes) = &patch.axes {
            let carried = carry_axis_states(
                &set.axes,
                axes,
                Some(&set.members),
                patch.members.as_deref(),
            );
            set.axes = carried;
        }
        if let Some(members) = &patch.members {
            set.members.clone_from(members);
        }
    } else {
        sets.remove(at);
    }
    if let Some(issue) = component_sets_issue(&sets, &doc.components) {
        return Err(invalid_command(issue));
    }
    let drops = orphaned_resting(
        doc,
        SetsAndComponents {
            sets: &doc.component_sets,
            components: &doc.components,
        },
        SetsAndComponents {
            sets: &sets,
            components: &doc.components,
        },
    );
    if !drops.is_empty() && !confirmed {
        return Err(invalid_command(format!(
            "This loses {}; confirm to go on",
            resting_text(&drops)
        )));
    }
    drop_resting(doc, &drops);
    changed_ids.extend(drops.into_iter().map(|item| item.node_id));
    doc.component_sets = sets;
    changed_ids.push(id.clone());
    Ok(())
}

/// The part of `DeleteComponent` for a variant of a set: its instances move to the nearest variant,
/// values that no variant takes any more are dropped, and the set goes with its last variant.
fn remove_from_set(
    doc: &mut lh_core::Document,
    id: &Id,
    confirmed: bool,
    changed_ids: &mut Vec<Id>,
) -> CommandResult<()> {
    let before = doc.component_sets.clone();
    let Some((set, member)) = set_of_component(&before, id) else {
        return Ok(());
    };
    let members: Vec<&ComponentSetMember> = set
        .members
        .iter()
        .filter(|item| item.component_id != *id)
        .collect();
    let mut sets = before.clone();
    for item in &mut sets {
        if item.id == set.id {
            item.members.retain(|item| item.component_id != *id);
        }
    }
    sets.retain(|item| !item.members.is_empty());
    let components: Vec<Component> = doc
        .components
        .iter()
        .filter(|item| &item.id != id)
        .cloned()
        .collect();
    // The next default member may stand on a state value; the set must stay valid.
    if let Some(issue) = component_sets_issue(&sets, &components) {
        return Err(invalid_command(issue));
    }
    // A pinned release that has the component goes on drawing it.
    let mut without = doc.clone();
    without.components.clone_from(&components);
    let published = components_in_use(&without)
        .iter()
        .any(|item| &item.id == id);
    let users: Vec<(Id, String)> = if published {
        Vec::new()
    } else {
        doc.manifest
            .pages
            .iter()
            .flat_map(|page| &page.nodes)
            .chain(components.iter().flat_map(|item| &item.nodes))
            .filter(|node| {
                node.kind == NodeKind::Instance && node.component_ref.as_ref() == Some(id)
            })
            .map(|node| (node.id.clone(), format!("'{}'", node.name)))
            .collect()
    };
    let named = users
        .iter()
        .map(|(_, name)| name.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    if !users.is_empty() && members.is_empty() {
        return Err(invalid_command(format!(
            "This is the last variant of the set and {named} use it; detach them first"
        )));
    }
    if !users.is_empty() {
        following_inner(doc, changed_ids, |doc, changed_ids| {
            for (node_id, _) in &users {
                let nearest = nearest_member(
                    set,
                    &member.values,
                    &BTreeMap::new(),
                    members.iter().copied(),
                )
                .ok_or_else(|| CommandError::ComponentNotFound(id.clone()))?;
                move_to_variant(doc, node_id, set, &nearest.component_id)?;
                changed_ids.push(node_id.clone());
            }
            Ok(())
        })?;
    }
    let drops = orphaned_resting(
        doc,
        SetsAndComponents {
            sets: &before,
            components: &doc.components,
        },
        SetsAndComponents {
            sets: &sets,
            components: &components,
        },
    );
    if (!users.is_empty() || !drops.is_empty()) && !confirmed {
        let mut parts = Vec::new();
        if !users.is_empty() {
            parts.push(format!(
                "{named} use this variant and would move to the nearest one"
            ));
        }
        if !drops.is_empty() {
            parts.push(format!("{} would be lost", resting_text(&drops)));
        }
        return Err(invalid_command(format!(
            "{}; confirm to go on",
            parts.join("; ")
        )));
    }
    drop_resting(doc, &drops);
    changed_ids.extend(drops.into_iter().map(|item| item.node_id));
    changed_ids.push(set.id.clone());
    doc.component_sets = sets;
    Ok(())
}

/// `UpdateComponent` with properties: the new list, its defaults in the layers and the values of instances.
fn replace_component_properties(
    doc: &mut lh_core::Document,
    comp_idx: usize,
    patch: &ComponentPatch,
    confirmed: bool,
    changed_ids: &mut Vec<Id>,
) -> CommandResult<()> {
    let refuse =
        |message: String| CommandError::Validation(ValidationError::InvalidFormat(message));
    let before = doc.components[comp_idx].clone();
    // Instances show the pinned definition, so a change here would only move their values under
    // keys it does not have.
    let (pinned, published) = lh_core::library::resolve_pinned_library(doc);
    if pinned && published.iter().any(|item| item.id == before.id) {
        let version = doc
            .library
            .as_ref()
            .and_then(|library| library.pin.as_deref());
        return Err(refuse(format!(
            "The project shows the published library version {}, so the component “{}” would not change. Unpin that version in the library and try again.",
            version.unwrap_or_default(),
            before.name
        )));
    }
    let component = &mut doc.components[comp_idx];
    if let Some(list) = &patch.properties {
        component.properties = list.clone().filter(|list| !list.is_empty());
    }
    if let Some(list) = &patch.nested_properties {
        component.nested_properties = list.clone().filter(|list| !list.is_empty());
    }
    // The definitions are read by what follows, so they are checked first.
    if let Some(issue) = property_definitions_issue(component) {
        return Err(refuse(format!("component {} {issue}", before.id)));
    }
    if let Some(issue) =
        property_reference_issue(&doc.components[comp_idx], &before, &doc.components)
    {
        return Err(refuse(issue));
    }
    let renames = patch.renamed_choices.as_deref().unwrap_or_default();
    if let Some(issue) = renamed_choices_issue(&doc.components[comp_idx], renames) {
        return Err(refuse(format!("component {}: {issue}", before.id)));
    }
    let components = doc.components.clone();
    write_defaults(&mut doc.components[comp_idx], &before, &components);
    let plan = plan_property_change(doc, &before, renames);
    if !plan.losses.is_empty() && !confirmed {
        let listed: Vec<String> = plan
            .losses
            .iter()
            .map(|loss| {
                let places: Vec<String> = loss
                    .instances
                    .iter()
                    .map(|(container, name)| format!("{container} › {name}"))
                    .collect();
                format!(
                    "property {} (layer {}, {} instances: {})",
                    loss.name,
                    loss.layer,
                    loss.instances.len(),
                    places.join(", ")
                )
            })
            .collect();
        return Err(refuse(format!(
            "Updating component {} takes away what is still in use, without confirmation: {}",
            before.id,
            listed.join("; ")
        )));
    }
    for change in plan.instances {
        let Some(node) = doc
            .manifest
            .pages
            .iter_mut()
            .flat_map(|page| page.nodes.iter_mut())
            .chain(
                doc.components
                    .iter_mut()
                    .flat_map(|item| item.nodes.iter_mut()),
            )
            .find(|node| node.id == change.node_id)
        else {
            continue;
        };
        for key in &change.remove {
            node.overrides.remove(key);
        }
        node.overrides.extend(change.set);
        changed_ids.push(change.node_id);
    }
    changed_ids.extend(lh_core::component_source::write_into_source(
        doc, &before, comp_idx,
    ));
    Ok(())
}

/// Compute a deterministic canonical digest string for a slice of operations.
///
/// # Errors
/// Returns [`CommandError::Validation`] if serialization fails.
pub fn operations_digest(operations: &[Operation]) -> CommandResult<String> {
    let mut val = serde_json::to_value(operations)
        .map_err(|e| CommandError::Validation(ValidationError::InvalidFormat(e.to_string())))?;
    canonicalize_value(&mut val);
    serde_json::to_string(&val)
        .map_err(|e| CommandError::Validation(ValidationError::InvalidFormat(e.to_string())))
}

fn canonicalize_value(val: &mut serde_json::Value) {
    match val {
        serde_json::Value::Array(items) => {
            for item in items {
                canonicalize_value(item);
            }
        }
        serde_json::Value::Object(map) => {
            let mut entries: Vec<(String, serde_json::Value)> =
                std::mem::take(map).into_iter().collect();
            entries.sort_by(|a, b| a.0.cmp(&b.0));
            for (k, mut v) in entries {
                canonicalize_value(&mut v);
                map.insert(k, v);
            }
        }
        _ => {}
    }
}

/// In-memory document store with strict graph validation, revision history,
/// idempotency, preview diffing, undo/redo as new revisions, and permission hooks.
#[derive(Debug)]
pub struct DocumentStore {
    pub current: lh_core::Document,
    pub revision: Revision,
    past: Vec<HistoryEntry>,
    future: Vec<HistoryEntry>,
    idempotent: HashMap<(String, IdempotencyKey), IdempotencyEntry>,
    deleted_ids: HashSet<String>,
    consumed_approvals: HashSet<String>,
    default_actor: Actor,
    permission_hook: Box<dyn PermissionHook>,
}

impl DocumentStore {
    pub fn new(document: lh_core::Document) -> CommandResult<Self> {
        Self::with_permission_hook(
            document,
            Actor::owner("local-owner"),
            Box::new(DefaultPermissionPolicy),
        )
    }

    pub fn with_permission_hook(
        document: lh_core::Document,
        default_actor: Actor,
        permission_hook: Box<dyn PermissionHook>,
    ) -> CommandResult<Self> {
        validate_strict(&document).map_err(CommandError::Validation)?;
        Ok(Self {
            revision: document.manifest.revision,
            past: Vec::new(),
            future: Vec::new(),
            idempotent: HashMap::new(),
            deleted_ids: HashSet::new(),
            consumed_approvals: HashSet::new(),
            default_actor,
            permission_hook,
            current: document,
        })
    }

    pub fn set_permission_hook(&mut self, hook: Box<dyn PermissionHook>) {
        self.permission_hook = hook;
    }

    pub fn set_default_actor(&mut self, actor: Actor) {
        self.default_actor = actor;
    }

    #[must_use]
    pub fn revision(&self) -> Revision {
        self.revision
    }

    /// Apply a validated batch atomically as the store's default actor.
    pub fn apply_batch(&mut self, batch: &Batch) -> CommandResult<ApplyResult> {
        let actor = self.default_actor.clone();
        self.apply_batch_with_actor(batch, &actor, None)
    }

    /// Apply a validated batch atomically with explicit actor authorization and optional approval.
    pub fn apply_batch_with_actor(
        &mut self,
        batch: &Batch,
        actor: &Actor,
        approval: Option<&Approval>,
    ) -> CommandResult<ApplyResult> {
        let digest = operations_digest(&batch.operations)?;

        let cache_key = batch
            .idempotency_key
            .as_ref()
            .map(|k| (actor.id.clone(), k.clone()));

        if let Some(key) = &batch.idempotency_key {
            if key.is_empty() {
                return Err(CommandError::Validation(ValidationError::InvalidId));
            }
            if let Some(cached) = cache_key.as_ref().and_then(|ck| self.idempotent.get(ck)) {
                if cached.expected_revision == batch.expected_revision {
                    if cached.operations_digest != digest {
                        return Err(CommandError::IdempotencyMismatch);
                    }
                    if cached.undone_revision.is_some() {
                        return Err(CommandError::RevisionConflict {
                            expected: batch.expected_revision,
                            current: self.revision,
                        });
                    }
                    return Ok(cached.result.clone());
                }
                if batch.expected_revision != self.revision {
                    return Err(CommandError::RevisionConflict {
                        expected: batch.expected_revision,
                        current: self.revision,
                    });
                }
                return Err(CommandError::IdempotencyMismatch);
            }
        }

        if batch.expected_revision != self.revision {
            return Err(CommandError::RevisionConflict {
                expected: batch.expected_revision,
                current: self.revision,
            });
        }

        if let Some(app) = approval
            && app.single_use
            && self.consumed_approvals.contains(&app.id)
        {
            return Err(CommandError::Forbidden(format!(
                "approval '{}' has already been consumed",
                app.id
            )));
        }

        let target_ids = collect_target_ids(&batch.operations);
        self.authorize(
            actor,
            CommandAction::Apply,
            &batch.operations,
            &target_ids,
            approval,
            &digest,
        )?;

        let (next, changed_ids) = self.stage_batch(&batch.operations)?;

        let new_revision = self.revision.checked_add(1).ok_or_else(|| {
            CommandError::Validation(ValidationError::InvalidFormat("revision overflow".into()))
        })?;
        let mut next = next;
        next.manifest.revision = new_revision;

        let prior_revision = self.revision;
        self.update_deleted_ids(&self.current.clone(), &next);

        if let Some(app) = approval
            && app.single_use
        {
            self.consumed_approvals.insert(app.id.clone());
        }

        self.past.push(HistoryEntry {
            document: self.current.clone(),
            target_revision: prior_revision,
            changed_ids: changed_ids.clone(),
            idempotency_key: cache_key.clone(),
        });
        self.future.clear();
        self.current = next;
        self.revision = new_revision;

        let result = ApplyResult {
            revision: new_revision,
            changed_ids,
            undo_ref: Some(prior_revision),
        };
        if let Some(ck) = cache_key {
            self.idempotent.insert(
                ck,
                IdempotencyEntry {
                    expected_revision: batch.expected_revision,
                    operations_digest: digest,
                    result: result.clone(),
                    undone_revision: None,
                },
            );
        }
        Ok(result)
    }

    /// Preview a batch without mutating the store, returning structural diff and proposed revision.
    pub fn preview_batch(&self, batch: &Batch) -> CommandResult<PreviewResult> {
        self.preview_batch_with_actor(batch, &self.default_actor)
    }

    /// Preview a batch as a specific actor without mutating the store.
    pub fn preview_batch_with_actor(
        &self,
        batch: &Batch,
        actor: &Actor,
    ) -> CommandResult<PreviewResult> {
        let digest = operations_digest(&batch.operations)?;
        let target_ids = collect_target_ids(&batch.operations);
        self.authorize(
            actor,
            CommandAction::Preview,
            &batch.operations,
            &target_ids,
            None,
            &digest,
        )?;

        if batch.expected_revision != self.revision {
            return Err(CommandError::RevisionConflict {
                expected: batch.expected_revision,
                current: self.revision,
            });
        }

        let (next, changed_ids) = self.stage_batch(&batch.operations)?;
        let diff = compute_preview_diff(&self.current, &next);
        let new_revision = self.revision.checked_add(1).ok_or_else(|| {
            CommandError::Validation(ValidationError::InvalidFormat("revision overflow".into()))
        })?;

        Ok(PreviewResult {
            base_revision: self.revision,
            revision: new_revision,
            changed_ids,
            valid: true,
            diff,
        })
    }

    /// Undo the last applied batch, publishing a new monotonic revision.
    pub fn undo(&mut self) -> CommandResult<ApplyResult> {
        let actor = self.default_actor.clone();
        self.undo_with_actor(&actor)
    }

    /// Undo the last applied batch as a specific actor, publishing a new monotonic revision.
    pub fn undo_with_actor(&mut self, actor: &Actor) -> CommandResult<ApplyResult> {
        self.undo_checked(self.revision, None, actor)
    }

    /// Undo with explicit `expected_revision` and optional `undo_ref` conflict check.
    pub fn undo_checked(
        &mut self,
        expected_revision: Revision,
        undo_ref: Option<UndoRef>,
        actor: &Actor,
    ) -> CommandResult<ApplyResult> {
        self.authorize(actor, CommandAction::Undo, &[], &[], None, "")?;

        if expected_revision != self.revision {
            return Err(CommandError::RevisionConflict {
                expected: expected_revision,
                current: self.revision,
            });
        }

        let Some(top) = self.past.last() else {
            return Err(CommandError::NothingToUndo);
        };
        if let Some(target_ref) = undo_ref
            && top.target_revision != target_ref
        {
            return Err(CommandError::RevisionConflict {
                expected: target_ref,
                current: self.revision,
            });
        }

        let new_revision = self.revision.checked_add(1).ok_or_else(|| {
            CommandError::Validation(ValidationError::InvalidFormat("revision overflow".into()))
        })?;
        let entry = self.past.pop().ok_or(CommandError::NothingToUndo)?;

        let mut next = entry.document;
        next.manifest.revision = new_revision;
        if let Err(err) = validate_strict(&next) {
            next.manifest.revision = entry.target_revision;
            self.past.push(HistoryEntry {
                document: next,
                target_revision: entry.target_revision,
                changed_ids: entry.changed_ids,
                idempotency_key: entry.idempotency_key,
            });
            return Err(CommandError::Validation(err));
        }

        let prior_revision = self.revision;
        self.update_deleted_ids(&self.current.clone(), &next);
        if let Some(ck) = &entry.idempotency_key
            && let Some(cached) = self.idempotent.get_mut(ck)
        {
            cached.undone_revision = Some(new_revision);
        }

        self.future.push(HistoryEntry {
            document: self.current.clone(),
            target_revision: prior_revision,
            changed_ids: entry.changed_ids.clone(),
            idempotency_key: entry.idempotency_key,
        });
        self.current = next;
        self.revision = new_revision;

        Ok(ApplyResult {
            revision: new_revision,
            changed_ids: entry.changed_ids,
            undo_ref: Some(entry.target_revision),
        })
    }

    /// Redo the last undone batch, publishing a new monotonic revision.
    pub fn redo(&mut self) -> CommandResult<ApplyResult> {
        let actor = self.default_actor.clone();
        self.redo_with_actor(&actor)
    }

    /// Redo the last undone batch as a specific actor, publishing a new monotonic revision.
    pub fn redo_with_actor(&mut self, actor: &Actor) -> CommandResult<ApplyResult> {
        self.redo_checked(self.revision, actor)
    }

    /// Redo with explicit `expected_revision` check, publishing a new monotonic revision.
    pub fn redo_checked(
        &mut self,
        expected_revision: Revision,
        actor: &Actor,
    ) -> CommandResult<ApplyResult> {
        self.authorize(actor, CommandAction::Redo, &[], &[], None, "")?;

        if expected_revision != self.revision {
            return Err(CommandError::RevisionConflict {
                expected: expected_revision,
                current: self.revision,
            });
        }

        let new_revision = self.revision.checked_add(1).ok_or_else(|| {
            CommandError::Validation(ValidationError::InvalidFormat("revision overflow".into()))
        })?;
        let entry = self.future.pop().ok_or(CommandError::NothingToRedo)?;

        let mut next = entry.document;
        next.manifest.revision = new_revision;
        if let Err(err) = validate_strict(&next) {
            next.manifest.revision = entry.target_revision;
            self.future.push(HistoryEntry {
                document: next,
                target_revision: entry.target_revision,
                changed_ids: entry.changed_ids,
                idempotency_key: entry.idempotency_key,
            });
            return Err(CommandError::Validation(err));
        }

        let prior_revision = self.revision;
        self.update_deleted_ids(&self.current.clone(), &next);
        if let Some(ck) = &entry.idempotency_key
            && let Some(cached) = self.idempotent.get_mut(ck)
        {
            cached.undone_revision = None;
        }

        self.past.push(HistoryEntry {
            document: self.current.clone(),
            target_revision: prior_revision,
            changed_ids: entry.changed_ids.clone(),
            idempotency_key: entry.idempotency_key,
        });
        self.current = next;
        self.revision = new_revision;

        Ok(ApplyResult {
            revision: new_revision,
            changed_ids: entry.changed_ids,
            undo_ref: Some(entry.target_revision),
        })
    }

    fn authorize(
        &self,
        actor: &Actor,
        action: CommandAction,
        operations: &[Operation],
        target_ids: &[Id],
        approval: Option<&Approval>,
        operations_digest: &str,
    ) -> CommandResult<()> {
        let req = PermissionRequest {
            actor,
            action,
            document_id: &self.current.manifest.document_id,
            revision: self.revision,
            operations,
            target_ids,
            approval,
            operations_digest,
        };
        self.permission_hook
            .authorize(&req)
            .map_err(CommandError::Forbidden)
    }

    fn stage_batch(&self, operations: &[Operation]) -> CommandResult<(lh_core::Document, Vec<Id>)> {
        let mut next = self.current.clone();
        let mut changed_ids: Vec<Id> = Vec::new();
        let mut batch_deleted: HashSet<String> = self.deleted_ids.clone();
        let mut batch_unlinked: BatchUnlinked = HashMap::new();

        for op in operations {
            self.apply_operation(
                &mut next,
                op,
                &mut changed_ids,
                &mut batch_deleted,
                &mut batch_unlinked,
            )?;
        }

        for page in &mut next.manifest.pages {
            lh_core::prototype::sync_own_frame_targets(page);
        }
        follow_property_defaults(&self.current, &mut next);

        // Before the check of the whole document, which would only say that a reference dangles.
        refuse_token_in_use(&self.current, &next, operations)?;
        if let Some(message) = lh_core::links::batch_link_issue(&self.current, &next) {
            return Err(invalid_command(message));
        }
        validate_strict(&next).map_err(CommandError::Validation)?;
        Ok((next, changed_ids))
    }

    fn update_deleted_ids(&mut self, prev: &lh_core::Document, next: &lh_core::Document) {
        let prev_ids = collect_all_node_ids(prev);
        let next_ids = collect_all_node_ids(next);
        for id in &prev_ids {
            if !next_ids.contains(id) {
                self.deleted_ids.insert(id.clone());
            }
        }
        for id in &next_ids {
            self.deleted_ids.remove(id);
        }
    }

    fn apply_operation(
        &self,
        doc: &mut lh_core::Document,
        op: &Operation,
        changed_ids: &mut Vec<Id>,
        batch_deleted: &mut HashSet<String>,
        batch_unlinked: &mut BatchUnlinked,
    ) -> CommandResult<()> {
        refuse_unusable_text(doc, op)?;
        match op {
            Operation::CreatePage { id, name } => {
                let trimmed = validate_page_name(name)?;
                if id_exists_in_document(doc, id) || batch_deleted.contains(id.as_str()) {
                    return Err(CommandError::Validation(ValidationError::DuplicateId(
                        id.clone(),
                    )));
                }
                let previous_first = doc.manifest.pages.first().map(|page| page.id.clone());
                doc.manifest.pages.push(lh_core::Page {
                    modes: Default::default(),
                    id: id.clone(),
                    name: trimmed,
                    nodes: Vec::new(),
                    export_areas: Vec::new(),
                    prototype: None,
                    canvas_color: None,
                    language: None,
                    web: None,
                    ordered_root_ids: Vec::new(),
                    sections: Vec::new(),
                    guides: Vec::new(),
                });
                changed_ids.push(id.clone());
                for changed in lh_core::site_search::fix_home_page_path(
                    &mut doc.manifest.pages,
                    previous_first.as_ref(),
                ) {
                    changed_ids.push(changed);
                }
                Ok(())
            }
            Operation::DuplicatePage { id, new_id, name } => {
                let trimmed = validate_page_name(name)?;
                let previous_first = doc.manifest.pages.first().map(|page| page.id.clone());
                let result = page_edits::duplicate_page(
                    doc,
                    id,
                    new_id,
                    trimmed,
                    batch_deleted,
                    changed_ids,
                );
                if result.is_ok() {
                    for changed in lh_core::site_search::fix_home_page_path(
                        &mut doc.manifest.pages,
                        previous_first.as_ref(),
                    ) {
                        changed_ids.push(changed);
                    }
                }
                result
            }
            Operation::MoveNodeToPage {
                id,
                page_id,
                with,
                drawn,
                remove_links,
            } => {
                let ids: Vec<&Id> = std::iter::once(id).chain(with).collect();
                page_edits::move_to_page(doc, &ids, page_id, drawn, *remove_links, changed_ids)
            }
            Operation::RenamePage { id, name } => {
                let trimmed = validate_page_name(name)?;
                let page = doc
                    .manifest
                    .pages
                    .iter_mut()
                    .find(|page| &page.id == id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                page.name = trimmed;
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::SetPageCanvas { id, color } => {
                lh_core::paint_fields::validate_canvas_color(*color)
                    .map_err(CommandError::Validation)?;
                let page = doc
                    .manifest
                    .pages
                    .iter_mut()
                    .find(|page| &page.id == id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                page.canvas_color = *color;
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::CreateStyle { style } => {
                if id_exists_in_document(doc, &style.id) {
                    return Err(CommandError::Validation(ValidationError::DuplicateId(
                        style.id.clone(),
                    )));
                }
                doc.styles.push(style.clone());
                changed_ids.push(style.id.clone());
                Ok(())
            }
            Operation::UpdateStyle { id, patch } => {
                update_style(doc, id, patch)?;
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::DeleteStyle { id, detach } => {
                changed_ids.extend(delete_style(doc, id, *detach)?);
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::MoveStyle { id, index } => {
                let from = doc
                    .styles
                    .iter()
                    .position(|style| &style.id == id)
                    .ok_or_else(|| {
                        CommandError::Validation(ValidationError::InvalidFormat(format!(
                            "style {id} not found"
                        )))
                    })?;
                if *index >= doc.styles.len() {
                    return Err(CommandError::Validation(ValidationError::InvalidFormat(
                        format!("invalid style index {index}"),
                    )));
                }
                if from != *index {
                    let moved = doc.styles.remove(from);
                    doc.styles.insert(*index, moved);
                }
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::SetPageModes { id, modes } => {
                let page = doc
                    .manifest
                    .pages
                    .iter_mut()
                    .find(|page| &page.id == id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                page.modes = modes.clone().unwrap_or_default();
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::SetAnimatedPictures { add, remove } => {
                if [add.as_deref(), remove.as_deref()]
                    .into_iter()
                    .flatten()
                    .flatten()
                    .any(|entry| !lh_core::animated_pictures::is_sha256_hex(entry))
                {
                    return Err(CommandError::Validation(
                        lh_core::ValidationError::InvalidFormat(
                            "SetAnimatedPictures holds a value that is no SHA-256".to_string(),
                        ),
                    ));
                }
                let mut next: std::collections::BTreeSet<String> = doc
                    .animated_pictures
                    .clone()
                    .unwrap_or_default()
                    .into_iter()
                    .collect();
                if let Some(remove) = remove {
                    for entry in remove {
                        next.remove(entry.as_str());
                    }
                }
                if let Some(add) = add {
                    for entry in add {
                        next.insert(entry.clone());
                    }
                }
                if next.len() > lh_core::animated_pictures::MAX_ANIMATED_PICTURES {
                    return Err(CommandError::Validation(
                        lh_core::ValidationError::InvalidFormat(format!(
                            "animated_pictures has more than {} pictures",
                            lh_core::animated_pictures::MAX_ANIMATED_PICTURES
                        )),
                    ));
                }
                doc.animated_pictures = (!next.is_empty()).then(|| next.into_iter().collect());
                changed_ids.extend(Id::parse("animated-pictures").ok());
                Ok(())
            }
            Operation::SetFallbackFonts(change) => {
                let mut fonts = doc.script_fonts.unwrap_or_default();
                if let Some(emoji) = change.emoji {
                    fonts.emoji = emoji;
                }
                if let Some(cjk) = change.cjk {
                    fonts.cjk = cjk;
                }
                // Without a switch the key goes, so the file is as it was.
                doc.script_fonts = (fonts.emoji || fonts.cjk.is_some()).then_some(fonts);
                changed_ids.extend(Id::parse("fallback-fonts").ok());
                Ok(())
            }
            Operation::UpdateExportArea { page_id, id, patch } => {
                let page = doc
                    .manifest
                    .pages
                    .iter_mut()
                    .find(|page| &page.id == page_id)
                    .ok_or_else(|| CommandError::NodeNotFound(page_id.clone()))?;
                let area = page
                    .export_areas
                    .iter_mut()
                    .find(|area| &area.id == id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                if let Some(name) = &patch.name {
                    area.name = name.trim().to_string();
                }
                if let Some(rect) = &patch.rect {
                    area.rect = rect.clone();
                }
                if let Some(rows) = &patch.export_settings {
                    area.export_settings = patched_export_rows(rows.as_ref());
                }
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::SetExportPresets { presets } => {
                if let Some(message) = lh_core::export_settings::export_presets_error(presets) {
                    return Err(invalid_command(message));
                }
                let kept = lh_core::export_settings::normalized_export_presets(presets);
                doc.export_presets =
                    Some(kept).filter(|list| list.as_array().is_some_and(|list| !list.is_empty()));
                changed_ids.push(doc.manifest.document_id.clone());
                Ok(())
            }
            Operation::CreateNode { node, page_id } => {
                if id_exists_in_document(doc, &node.id) || batch_deleted.contains(node.id.as_str())
                {
                    return Err(CommandError::Validation(ValidationError::DuplicateId(
                        node.id.clone(),
                    )));
                }
                if let Some(pid) = &node.parent_id {
                    let container = find_node_container(doc, pid)
                        .ok_or_else(|| CommandError::NodeNotFound(pid.clone()))?;
                    ensure_unlocked(doc, container, pid)?;
                    let mut node = new_layer(node);
                    let parent = find_node_in_container(doc, container, pid);
                    if let Some(parent) = parent.filter(|p| p.kind == NodeKind::Instance) {
                        // A copy of an instance already names its content.
                        let stays = parent.children.contains(&node.id);
                        let asked = node.slot.clone();
                        put_in_slot(doc, container, parent, &mut node, asked.as_deref(), stays)?;
                    } else {
                        node.slot = None;
                    }
                    push_node_to_container(doc, container, node.clone());
                    if let Some(parent) = find_node_in_container_mut(doc, container, pid)
                        && !parent.children.contains(&node.id)
                    {
                        parent.children.push(node.id.clone());
                    }
                } else {
                    if doc.manifest.pages.is_empty() {
                        return Err(CommandError::Validation(ValidationError::InvalidFormat(
                            "document has no pages".to_string(),
                        )));
                    }
                    let page_idx = if let Some(pg_id) = page_id {
                        doc.manifest
                            .pages
                            .iter()
                            .position(|page| &page.id == pg_id)
                            .ok_or_else(|| CommandError::NodeNotFound(pg_id.clone()))?
                    } else {
                        0
                    };
                    let page = &mut doc.manifest.pages[page_idx];
                    let mut created = new_layer(node);
                    created.slot = None;
                    page.nodes.push(created);
                    if !page.ordered_root_ids.contains(&node.id) {
                        page.ordered_root_ids.push(node.id.clone());
                    }
                }
                changed_ids.push(node.id.clone());
                Ok(())
            }
            Operation::UpdateNode { id, patch } => {
                let container = find_node_container(doc, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                if patch.is_unlock_only() {
                    ensure_ancestors_unlocked(doc, container, id)?;
                } else {
                    ensure_unlocked(doc, container, id)?;
                }
                let node = find_node_in_container_mut(doc, container, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                let before = node.clone();
                let surface_before = patch.surface.is_some().then(|| node.surface.clone());
                if patch
                    .own_size
                    .flatten()
                    .is_some_and(|sides| sides[0] || sides[1])
                    && node.kind != NodeKind::Instance
                {
                    return Err(CommandError::Validation(ValidationError::InvalidFormat(
                        format!("node {id}: own_size is for instances"),
                    )));
                }
                let owned = node.own_size;
                apply_node_patch_fields(node, patch);
                if let Some(owned) = owned {
                    follow_size_again(doc, container, id, owned, patch)?;
                }
                if let Some(before) = surface_before {
                    check_item_scopes(&doc.tokens, doc_node(doc, container, id)?, before.as_ref())?;
                }
                let node = find_node_in_container_mut(doc, container, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                text_runs::carry(before.text.as_ref(), node);
                if let Some(body) = node.text.as_mut() {
                    lh_core::keep_list_items(before.text.as_ref(), body);
                }
                lh_core::close_blocks(before.text.as_ref(), node);
                hold_path_box(&before, node, false);
                if patch.layout.is_some()
                    && let Some(node) = find_node_in_container(doc, container, id)
                {
                    let layout = node.layout.clone();
                    let layout = stored_layout_of(doc, container, id, layout, &[&before.layout]);
                    if let Some(node) = find_node_in_container_mut(doc, container, id) {
                        node.layout = layout;
                    }
                }
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::FormatText { id, .. } | Operation::SetTextRuns { id, .. } => {
                let container = find_node_container(doc, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                ensure_unlocked(doc, container, id)?;
                let node = find_node_in_container(doc, container, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                let runs = text_runs::next(doc, node, op).map_err(invalid_command)?;
                let body = find_node_in_container_mut(doc, container, id)
                    .and_then(|node| node.text.as_mut())
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                body.runs = runs;
                body.extra.remove("runs");
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::FormatList { id, from, to, list } => {
                let container = find_node_container(doc, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                ensure_unlocked(doc, container, id)?;
                let node = find_node_in_container_mut(doc, container, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                text_lists::apply(node, *from, *to, list).map_err(invalid_command)?;
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::SwapIcon { id, .. } | Operation::SetIconStyle { id, .. } => {
                let container = find_node_container(doc, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                ensure_unlocked(doc, container, id)?;
                let node = find_node_in_container_mut(doc, container, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                match op {
                    Operation::SwapIcon { drawing, .. } => lh_core::icons::swap_icon(node, drawing),
                    Operation::SetIconStyle { style, .. } => {
                        lh_core::icons::style_icon(node, style)
                    }
                    _ => unreachable!("only icon operations reach this arm"),
                }
                .map_err(invalid_command)?;
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::MoveNode {
                id,
                parent_id,
                index,
                slot,
            } => {
                let src_container = find_node_container(doc, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                ensure_unlocked(doc, src_container, id)?;

                if let Container::Component(c_idx) = src_container
                    && &doc.components[c_idx].root_node_id == id
                {
                    return Err(CommandError::Validation(
                        ValidationError::AmbiguousParentChild(id.clone()),
                    ));
                }

                let old_parent_id = find_node_in_container(doc, src_container, id)
                    .and_then(|n| n.parent_id.clone());
                let target = parent_id.as_ref().and_then(|pid| {
                    find_node_container(doc, pid)
                        .and_then(|at| find_node_in_container(doc, at, pid).map(|node| (at, node)))
                });
                let into = target.filter(|(_, node)| node.kind == NodeKind::Instance);
                if slot.is_some() && into.is_none() {
                    return Err(not_an_instance());
                }
                // Checked before the layer moves; its new `slot` is written after.
                let mut placed_slot = None;
                if let (Some((at, instance)), Some(moved)) =
                    (into, find_node_in_container(doc, src_container, id))
                    && !is_ancestor_in_container(doc, at, id, &instance.id)
                {
                    ensure_unlocked(doc, at, &instance.id)?;
                    let within = old_parent_id.as_ref() == Some(&instance.id);
                    // A layer that comes from elsewhere has no slot of this component yet.
                    let asked = slot
                        .clone()
                        .or_else(|| moved.slot.clone().filter(|_| within));
                    let stays = within
                        && slot
                            .as_ref()
                            .is_none_or(|slot| same_slot_of(doc, instance, moved, slot));
                    let mut next = moved.clone();
                    put_in_slot(doc, at, instance, &mut next, asked.as_deref(), stays)?;
                    if !within && slot.is_none() {
                        next.slot = None;
                    }
                    placed_slot = Some(next.slot);
                }

                match parent_id {
                    Some(pid) => {
                        if pid == id {
                            return Err(CommandError::Validation(ValidationError::HierarchyCycle));
                        }
                        let dst_container = find_node_container(doc, pid)
                            .ok_or_else(|| CommandError::NodeNotFound(pid.clone()))?;
                        ensure_unlocked(doc, dst_container, pid)?;

                        match (src_container, dst_container) {
                            (Container::Page(sp), Container::Page(dp)) if sp != dp => {
                                if is_ancestor_in_container(doc, src_container, id, pid) {
                                    return Err(CommandError::Validation(
                                        ValidationError::HierarchyCycle,
                                    ));
                                }
                                detach_from_parent_or_roots(
                                    doc,
                                    src_container,
                                    id,
                                    old_parent_id.as_ref(),
                                );
                                let subtree_ids = collect_subtree_ids(doc, src_container, id);
                                let subtree_set: HashSet<&str> =
                                    subtree_ids.iter().map(Id::as_str).collect();
                                let mut moved_nodes = Vec::new();
                                let mut remaining = Vec::new();
                                for n in std::mem::take(&mut doc.manifest.pages[sp].nodes) {
                                    if subtree_set.contains(n.id.as_str()) {
                                        moved_nodes.push(n);
                                    } else {
                                        remaining.push(n);
                                    }
                                }
                                doc.manifest.pages[sp].nodes = remaining;
                                leave_sections(&mut doc.manifest.pages[sp], &subtree_set);
                                doc.manifest.pages[dp].nodes.extend(moved_nodes);
                                if let Some(n) = find_node_in_container_mut(doc, dst_container, id)
                                {
                                    n.parent_id = Some(pid.clone());
                                }
                                insert_child_at(doc, dst_container, pid, id.clone(), *index);
                            }
                            (Container::Page(_), Container::Page(_))
                            | (Container::Component(_), Container::Component(_))
                                if src_container == dst_container =>
                            {
                                if is_ancestor_in_container(doc, dst_container, id, pid) {
                                    return Err(CommandError::Validation(
                                        ValidationError::HierarchyCycle,
                                    ));
                                }
                                detach_from_parent_or_roots(
                                    doc,
                                    src_container,
                                    id,
                                    old_parent_id.as_ref(),
                                );
                                if let Some(n) = find_node_in_container_mut(doc, dst_container, id)
                                {
                                    n.parent_id = Some(pid.clone());
                                }
                                insert_child_at(doc, dst_container, pid, id.clone(), *index);
                            }
                            _ => {
                                return Err(CommandError::Validation(
                                    ValidationError::AmbiguousParentChild(id.clone()),
                                ));
                            }
                        }
                    }
                    None => {
                        if matches!(src_container, Container::Component(_)) {
                            return Err(CommandError::Validation(
                                ValidationError::AmbiguousParentChild(id.clone()),
                            ));
                        }
                        detach_from_parent_or_roots(doc, src_container, id, old_parent_id.as_ref());
                        if let Some(n) = find_node_in_container_mut(doc, src_container, id) {
                            n.parent_id = None;
                        }
                        if let Container::Page(p_idx) = src_container {
                            let roots = &mut doc.manifest.pages[p_idx].ordered_root_ids;
                            let pos = index.map_or(roots.len(), |i| i.min(roots.len()));
                            roots.insert(pos, id.clone());
                        }
                    }
                }
                // A layer that leaves an instance leaves its slot.
                if let Some(at) = find_node_container(doc, id) {
                    let inside = find_node_in_container(doc, at, id)
                        .and_then(|node| node.parent_id.as_ref())
                        .and_then(|pid| find_node_in_container(doc, at, pid))
                        .is_some_and(|parent| parent.kind == NodeKind::Instance);
                    if let Some(node) = find_node_in_container_mut(doc, at, id) {
                        if let Some(slot) = placed_slot {
                            node.slot = slot;
                        }
                        if !inside {
                            node.slot = None;
                        }
                    }
                }
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::AddGuide { .. }
            | Operation::UpdateGuide { .. }
            | Operation::RemoveGuide { .. } => apply_guide_operation(doc, op, changed_ids),
            Operation::DeleteNode { id } => {
                let container = find_node_container(doc, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                if let Container::Component(c_idx) = container
                    && &doc.components[c_idx].root_node_id == id
                {
                    return Err(CommandError::Validation(
                        ValidationError::AmbiguousParentChild(id.clone()),
                    ));
                }
                ensure_unlocked(doc, container, id)?;
                remove_subtree(
                    doc,
                    container,
                    id,
                    changed_ids,
                    batch_deleted,
                    batch_unlinked,
                )
            }
            Operation::SetLayout { id, layout } => {
                let container = find_node_container(doc, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                ensure_unlocked(doc, container, id)?;
                let current = find_node_in_container(doc, container, id).map(|node| &node.layout);
                let layout =
                    stored_layout_of(doc, container, id, layout.clone(), current.as_slice());
                let node = find_node_in_container_mut(doc, container, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                // `baseline` and `strokes_take_space` are kept when the layout kind changes; without
                // effect, `baseline` in a column or a grid.
                let mut next = layout;
                let other_kind =
                    std::mem::discriminant(&next) != std::mem::discriminant(&node.layout);
                let keep_baseline = !next.baseline() && node.layout.baseline();
                let keep_strokes = other_kind && node.layout.strokes_take_space();
                match &mut next {
                    lh_core::Layout::Row {
                        baseline,
                        strokes_take_space,
                        ..
                    }
                    | lh_core::Layout::Column {
                        baseline,
                        strokes_take_space,
                        ..
                    }
                    | lh_core::Layout::Wrap {
                        baseline,
                        strokes_take_space,
                        ..
                    }
                    | lh_core::Layout::Grid {
                        baseline,
                        strokes_take_space,
                        ..
                    } => {
                        *baseline |= keep_baseline;
                        *strokes_take_space |= keep_strokes;
                    }
                    lh_core::Layout::None => {}
                }
                node.layout = stored_layout(next);
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::SetGridSpan { id, grid_span } => {
                let container = find_node_container(doc, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                ensure_unlocked(doc, container, id)?;
                let node = find_node_in_container_mut(doc, container, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                node.grid_span = grid_span.filter(|span| span.columns != 1);
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::SetGridCell { id, grid_cell } => {
                let container = find_node_container(doc, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                ensure_unlocked(doc, container, id)?;
                let cell = grid_cell.and_then(lh_core::grid_place::GridCell::normalized);
                let context = format!("node {id}");
                if let Some(message) = cell
                    .as_ref()
                    .and_then(|cell| lh_core::grid_place::grid_cell_error(cell, &context))
                {
                    return Err(CommandError::Validation(ValidationError::InvalidFormat(
                        message,
                    )));
                }
                let node = find_node_in_container_mut(doc, container, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                node.grid_cell = cell;
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::SetLayoutItem { id, set } => {
                let container = find_node_container(doc, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                ensure_unlocked(doc, container, id)?;
                if set.is_empty() {
                    return Err(invalid_command(
                        "SetLayoutItem must set or clear at least one field".to_string(),
                    ));
                }
                let node = find_node_in_container(doc, container, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                if node.kind == NodeKind::Instance && !set.size_rel_only() {
                    return Err(invalid_command(format!(
                        "Layer {id} is an instance, so its layout item settings come from its component; change the component layer instead."
                    )));
                }
                let parent = node
                    .parent_id
                    .as_ref()
                    .and_then(|parent_id| find_node_in_container(doc, container, parent_id));
                let in_flow_item = matches!(
                    parent.map(|parent| &parent.layout),
                    Some(
                        lh_core::Layout::Row { .. }
                            | lh_core::Layout::Column { .. }
                            | lh_core::Layout::Wrap { .. }
                            | lh_core::Layout::Grid { .. }
                    )
                ) && node.placement.is_none();
                if set.size_rel_only() && matches!(set.size_rel, Some(None)) {
                    // Taking a percent away is always possible, also where a layer was moved to a place that gives none.
                } else if set.size_rel_only() {
                    let Some(parent) = parent else {
                        return Err(invalid_command(format!(
                            "Layer {id} has no parent, so size_rel has nothing to take a percent of."
                        )));
                    };
                    if node.placement.is_some() {
                        return Err(invalid_command(format!(
                            "Layer {id} is anchored, so size_rel does not apply to it."
                        )));
                    }
                    if !matches!(
                        parent.layout,
                        lh_core::Layout::Row { .. }
                            | lh_core::Layout::Column { .. }
                            | lh_core::Layout::Wrap { .. }
                            | lh_core::Layout::Grid { .. }
                    ) {
                        let hug_axes: Vec<&str> = [
                            ("width", parent.size_mode.0),
                            ("height", parent.size_mode.1),
                        ]
                        .into_iter()
                        .filter(|(axis, mode)| {
                            *mode == SizeMode::Hug
                                && set.size_rel.is_some_and(|rel| {
                                    rel.and_then(|r| r.axis(axis == &"width")).is_some()
                                })
                        })
                        .map(|(axis, _)| axis)
                        .collect();
                        if !hug_axes.is_empty() {
                            return Err(invalid_command(format!(
                                "Layer {id} sits outside auto layout and its parent hugs {}, so size_rel has no definite size to take a percent of.",
                                hug_axes.join(" and ")
                            )));
                        }
                    }
                } else if !in_flow_item {
                    return Err(invalid_command(format!(
                        "Layer {id} is not an item of a row, column, wrapping or grid auto layout, so its layout item settings do not apply."
                    )));
                }
                if let Some(margin) = set.margin
                    && lh_core::layout_item::Margin::normalized(margin).is_none()
                    && margin.is_some()
                {
                    return Err(invalid_command(
                        "SetLayoutItem margin with all four sides 0 is never stored; clear it with null instead.".to_string(),
                    ));
                }
                let node = find_node_in_container_mut(doc, container, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                if let Some(align_self) = set.align_self {
                    node.align_self = align_self;
                }
                if let Some(margin) = set.margin {
                    node.margin = lh_core::layout_item::Margin::normalized(margin);
                }
                if let Some(keeps_space) = set.keeps_space {
                    node.keeps_space = lh_core::layout_item::normalized_keeps_space(keeps_space);
                }
                if let Some(size_rel) = set.size_rel {
                    node.size_rel = lh_core::layout_item::normalized_size_rel(size_rel);
                }
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::SetPlacement {
                id,
                placement,
                position,
            } => {
                let container = find_node_container(doc, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                ensure_unlocked(doc, container, id)?;
                let node = find_node_in_container_mut(doc, container, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                let before = node.clone();
                node.placement = *placement;
                let fix = |anchor: Option<AxisAnchor>, mode: SizeMode| match anchor {
                    Some(anchor) if anchor.is_stretch() => SizeMode::Fill,
                    Some(_) if mode == SizeMode::Fill => SizeMode::Fixed,
                    _ => mode,
                };
                node.size_mode = (
                    fix(placement.map(|p| p.x), node.size_mode.0),
                    fix(placement.map(|p| p.y), node.size_mode.1),
                );
                if let Some(position) = position {
                    node.geometry.x = position.x;
                    node.geometry.y = position.y;
                }
                hold_path_box(&before, node, false);
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::DefineBreakpoint { breakpoint }
            | Operation::UpdateBreakpoint { breakpoint } => {
                let define = matches!(op, Operation::DefineBreakpoint { .. });
                let index = doc
                    .manifest
                    .breakpoints
                    .iter()
                    .position(|r| r.id == breakpoint.id);
                match (define, index) {
                    (true, Some(_)) => {
                        return Err(invalid_command(format!(
                            "Id {} already exists",
                            breakpoint.id
                        )));
                    }
                    (false, None) => {
                        return Err(invalid_command(format!(
                            "Breakpoint {} not found",
                            breakpoint.id
                        )));
                    }
                    (_, Some(index)) => doc.manifest.breakpoints[index] = breakpoint.clone(),
                    (_, None) => doc.manifest.breakpoints.push(breakpoint.clone()),
                }
                doc.manifest
                    .breakpoints
                    .sort_by(|a, b| a.min_width.total_cmp(&b.min_width));
                lh_core::width_overrides::validate_breakpoints(&doc.manifest.breakpoints)
                    .map_err(CommandError::Validation)?;
                changed_ids.push(doc.manifest.document_id.clone());
                Ok(())
            }
            Operation::DeleteBreakpoint { id } => {
                if !doc.manifest.breakpoints.iter().any(|r| &r.id == id) {
                    return Err(invalid_command(format!("Breakpoint {id} not found")));
                }
                doc.manifest.breakpoints.retain(|r| &r.id != id);
                let nodes = doc
                    .manifest
                    .pages
                    .iter_mut()
                    .flat_map(|page| page.nodes.iter_mut())
                    .chain(doc.components.iter_mut().flat_map(|c| c.nodes.iter_mut()));
                for node in nodes {
                    if node
                        .width_overrides
                        .iter()
                        .any(|o| o.range_ids.contains(id))
                    {
                        clear_override_values(
                            &mut node.width_overrides,
                            std::slice::from_ref(id),
                            None,
                        );
                        changed_ids.push(node.id.clone());
                    }
                }
                changed_ids.push(doc.manifest.document_id.clone());
                Ok(())
            }
            Operation::SetWidthOverride { id, range_ids, .. }
            | Operation::ClearWidthOverride { id, range_ids, .. } => {
                let container = find_node_container(doc, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                ensure_unlocked(doc, container, id)?;
                if range_ids.is_empty()
                    || range_ids
                        .iter()
                        .any(|range| !doc.manifest.breakpoints.iter().any(|r| &r.id == range))
                {
                    return Err(invalid_command(
                        "WIDTH_OVERRIDE_UNKNOWN_RANGE: name at least one existing breakpoint"
                            .to_string(),
                    ));
                }
                let range_layout = match op {
                    Operation::SetWidthOverride { range_ids, set, .. } => {
                        set.layout.clone().map(|layout| {
                            // The layouts it takes the place of: the layer's and those of the ranges.
                            let before: Vec<&Layout> = find_node_in_container(doc, container, id)
                                .map(|node| {
                                    let replaced = node
                                        .width_overrides
                                        .iter()
                                        .filter(|item| {
                                            item.range_ids.iter().any(|r| range_ids.contains(r))
                                        })
                                        .filter_map(|item| item.set.layout.as_ref());
                                    std::iter::once(&node.layout).chain(replaced).collect()
                                })
                                .unwrap_or_default();
                            stored_layout_of(doc, container, id, layout, &before)
                        })
                    }
                    _ => None,
                };
                let node = find_node_in_container_mut(doc, container, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                match op {
                    Operation::SetWidthOverride { set, .. } => {
                        if set.is_empty() {
                            return Err(invalid_command(
                                "a width override must change at least one property".to_string(),
                            ));
                        }
                        if let Some(Some(text)) = set.text {
                            text.check().map_err(invalid_command)?;
                        }
                        let mut set = set.clone();
                        set.layout = range_layout;
                        set_override_values(&mut node.width_overrides, range_ids, &set);
                        // A size for one width range stretches the path there, and only there.
                        let resized = set.size.is_some()
                            || set.size_mode.is_some()
                            || set.placement.is_some();
                        let before = node.clone();
                        hold_path_box(&before, node, resized);
                    }
                    Operation::ClearWidthOverride { properties, .. } => {
                        if let Some(unknown) = properties.iter().flatten().find(|p| {
                            !lh_core::width_overrides::OVERRIDABLE_PROPERTIES.contains(&p.as_str())
                        }) {
                            return Err(invalid_command(format!(
                                "{unknown} cannot be overridden per width"
                            )));
                        }
                        clear_override_values(
                            &mut node.width_overrides,
                            range_ids,
                            properties.as_deref(),
                        );
                    }
                    _ => {}
                }
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::SetStyle { id, paint } => {
                let container = find_node_container(doc, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                ensure_unlocked(doc, container, id)?;
                let node = find_node_in_container_mut(doc, container, id)
                    .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                node.paint = paint.clone();
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::CreateToken { token } => {
                if id_exists_in_document(doc, &token.id) {
                    return Err(CommandError::Validation(ValidationError::DuplicateId(
                        token.id.clone(),
                    )));
                }
                doc.tokens.push(token.clone());
                changed_ids.push(token.id.clone());
                Ok(())
            }
            Operation::UpdateToken { id, patch } => {
                let mode_values = moved_mode_values(doc, id, patch)?;
                let token = doc
                    .tokens
                    .iter_mut()
                    .find(|t| &t.id == id)
                    .ok_or_else(|| CommandError::TokenNotFound(id.clone()))?;
                if let Some(values) = mode_values {
                    token.mode_values = values;
                }
                if let Some(name) = &patch.name {
                    token.name = name.clone();
                }
                if let Some(val) = &patch.value {
                    token.value = val.clone();
                }
                if let Some(alias) = &patch.alias {
                    token.alias = alias.clone();
                }
                if let Some(modes_opt) = &patch.modes {
                    token.modes = modes_opt.clone().filter(|m| !m.is_empty());
                }
                if let Some(collection) = &patch.collection {
                    token.collection = collection.clone();
                }
                if let Some(description) = &patch.description {
                    token.description = description.clone();
                }
                if let Some(scopes) = &patch.scopes {
                    token.scopes = scopes.clone();
                }
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::DeleteToken { id } => {
                let pos = doc
                    .tokens
                    .iter()
                    .position(|t| &t.id == id)
                    .ok_or_else(|| CommandError::TokenNotFound(id.clone()))?;
                doc.tokens.remove(pos);
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::CreateTokenCollection { collection } => {
                if id_exists_in_document(doc, &collection.id) {
                    return Err(CommandError::Validation(ValidationError::DuplicateId(
                        collection.id.clone(),
                    )));
                }
                doc.token_collections.push(collection.clone());
                changed_ids.push(collection.id.clone());
                Ok(())
            }
            Operation::UpdateTokenCollection { id, patch, detach } => {
                update_token_collection(doc, id, patch, *detach)?;
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::DeleteTokenCollection { id, detach } => {
                delete_token_collection(doc, id, *detach)?;
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::MoveTokenCollection { id, before } => {
                let from = collection_at(doc, id)?;
                let moved = doc.token_collections.remove(from);
                let to = match before {
                    Some(before) => collection_at(doc, before)?,
                    None => doc.token_collections.len(),
                };
                doc.token_collections.insert(to, moved);
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::MoveTokens { ids, before } => {
                move_tokens(doc, ids, before.as_ref())?;
                changed_ids.extend(ids.iter().cloned());
                Ok(())
            }
            Operation::SetSite { patch } => {
                set_site(doc, patch, changed_ids)?;
                Ok(())
            }
            Operation::SetPageWeb { id, patch } => {
                set_page_web(doc, id, patch, changed_ids)?;
                Ok(())
            }
            Operation::PutSiteFile { path, text } => {
                put_site_file(doc, path, text, changed_ids)?;
                Ok(())
            }
            Operation::DeleteSiteFile { path } => {
                delete_site_file(doc, path, changed_ids)?;
                Ok(())
            }
            Operation::SetLanguage { page_id, language } => {
                if let Some(msg) = language
                    .as_deref()
                    .and_then(lh_core::reading::language_error)
                {
                    return Err(CommandError::Validation(
                        lh_core::ValidationError::InvalidFormat(msg),
                    ));
                }
                let (changed, slot) = match page_id {
                    Some(id) => {
                        let page = doc
                            .manifest
                            .pages
                            .iter_mut()
                            .find(|page| &page.id == id)
                            .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
                        (id.clone(), &mut page.language)
                    }
                    None => (doc.manifest.document_id.clone(), &mut doc.manifest.language),
                };
                slot.clone_from(language);
                changed_ids.push(changed);
                Ok(())
            }
            Operation::SetArtworkTheme { theme } => {
                doc.manifest.artwork_theme = Some(*theme);
                changed_ids.push(doc.manifest.document_id.clone());
                Ok(())
            }
            Operation::BindToken {
                node_id,
                property,
                token_id,
                override_key,
            } => {
                let container = find_node_container(doc, node_id)
                    .ok_or_else(|| CommandError::NodeNotFound(node_id.clone()))?;
                ensure_unlocked(doc, container, node_id)?;
                if let Some(tid) = token_id {
                    let target = doc
                        .tokens
                        .iter()
                        .find(|t| &t.id == tid)
                        .ok_or_else(|| CommandError::TokenNotFound(tid.clone()))?;
                    let kind = target.kind;
                    let node = find_node_in_container(doc, container, node_id)
                        .ok_or_else(|| CommandError::NodeNotFound(node_id.clone()))?;
                    let refused = if !property.accepts(kind) {
                        Some(format!(
                            "property '{}' of layer '{}' requires a {}, got {}",
                            property.as_str(),
                            node.name,
                            property.kinds_text(),
                            kind.as_str()
                        ))
                    } else if property.is_text()
                        && !matches!(node.kind, NodeKind::Text | NodeKind::Instance)
                    {
                        // An instance takes the text values of its component.
                        Some(format!(
                            "property '{}' is for text layers; layer '{}' is not one",
                            property.as_str(),
                            node.name
                        ))
                    } else {
                        None
                    };
                    if let Some(message) = refused {
                        return Err(CommandError::Validation(ValidationError::BindingRefused(
                            message,
                        )));
                    }
                    // A new use outside the scope is refused; the one a layer already has may be
                    // set again.
                    let scope = scope_of_binding(*property);
                    let key = override_key
                        .as_deref()
                        .map(str::trim)
                        .filter(|k| !k.is_empty());
                    let held = match key {
                        Some(key) => node
                            .overrides
                            .get(key)
                            .and_then(|value| value.get("token_id"))
                            .and_then(serde_json::Value::as_str),
                        None => node
                            .token_bindings
                            .as_ref()
                            .and_then(|bindings| bindings.get(*property))
                            .map(Id::as_str),
                    };
                    if held != Some(tid.as_str()) && !scope_allows(target, scope) {
                        return Err(CommandError::TokenOutOfScope(format!(
                            "Token '{}' is for {} only, not for {} of layer '{}'",
                            target.name,
                            target.scopes.clone().unwrap_or_default().join(", "),
                            scope.unwrap_or_default(),
                            node.name
                        )));
                    }
                }
                if let Some(key) = override_key
                    && !key.trim().is_empty()
                {
                    let trimmed = key.trim().to_string();
                    let (is_instance, comp_ref) = {
                        let node = find_node_in_container(doc, container, node_id)
                            .ok_or_else(|| CommandError::NodeNotFound(node_id.clone()))?;
                        (node.kind == NodeKind::Instance, node.component_ref.clone())
                    };
                    if is_instance && token_id.is_some() {
                        let Some(comp_id) = comp_ref else {
                            return Err(CommandError::MissingSource(node_id.clone()));
                        };
                        let comp = doc
                            .components
                            .iter()
                            .find(|c| c.id == comp_id)
                            .ok_or_else(|| CommandError::MissingSource(comp_id.clone()))?;
                        let val = serde_json::json!({
                            "token_id": token_id.as_ref().map(Id::as_str).unwrap_or_default()
                        });
                        let values = find_node_in_container(doc, container, node_id)
                            .map(|node| node.overrides.clone())
                            .unwrap_or_default();
                        validate_override_entry_with_components(
                            &doc.components,
                            comp,
                            &trimmed,
                            &val,
                            &doc.tokens,
                            &values,
                            Some(&doc.styles),
                        )
                        .map_err(CommandError::InvalidOverride)?;
                    }
                    let node_mut = find_node_in_container_mut(doc, container, node_id)
                        .ok_or_else(|| CommandError::NodeNotFound(node_id.clone()))?;
                    if let Some(tid) = token_id {
                        node_mut
                            .overrides
                            .insert(trimmed, serde_json::json!({ "token_id": tid.as_str() }));
                    } else {
                        node_mut.overrides.remove(&trimmed);
                    }
                } else {
                    let node = find_node_in_container_mut(doc, container, node_id)
                        .ok_or_else(|| CommandError::NodeNotFound(node_id.clone()))?;
                    let mut bindings = node.token_bindings.clone().unwrap_or_default();
                    bindings.set(*property, token_id.clone());
                    node.token_bindings = if bindings.is_empty() {
                        None
                    } else {
                        Some(bindings)
                    };
                }
                // The factor belongs to the token; a layer without one has its own color, alpha
                // and all.
                if *property == TokenBindingProperty::Fill {
                    let node = find_node_in_container_mut(doc, container, node_id)
                        .ok_or_else(|| CommandError::NodeNotFound(node_id.clone()))?;
                    if bound_token_id(node, TokenBindingProperty::Fill).is_none() {
                        node.fill_color_opacity = None;
                    }
                }
                changed_ids.push(node_id.clone());
                Ok(())
            }
            Operation::BindItemToken {
                node_id,
                list,
                item,
                stop,
                property,
                token_id,
            } => {
                let container = find_node_container(doc, node_id)
                    .ok_or_else(|| CommandError::NodeNotFound(node_id.clone()))?;
                ensure_unlocked(doc, container, node_id)?;
                let at = SurfaceItemRef {
                    list: *list,
                    item: item.clone(),
                    stop: stop.clone(),
                };
                let node = find_node_in_container(doc, container, node_id)
                    .ok_or_else(|| CommandError::NodeNotFound(node_id.clone()))?;
                if let Some(tid) = token_id {
                    let token = doc
                        .tokens
                        .iter()
                        .find(|t| &t.id == tid)
                        .ok_or_else(|| CommandError::TokenNotFound(tid.clone()))?;
                    let (fits, wanted) = match property {
                        ItemTokenProperty::Width => {
                            (TokenBindingProperty::Width.accepts(token.kind), "number")
                        }
                        ItemTokenProperty::Color => (token.kind == TokenKind::Color, "color"),
                    };
                    if !fits {
                        return Err(CommandError::Validation(ValidationError::BindingRefused(
                            format!(
                                "The {} of {} on layer '{}' requires a {wanted} token, got {}",
                                property.as_str(),
                                at.describe(),
                                node.name,
                                token.kind.as_str()
                            ),
                        )));
                    }
                }
                let before = node.surface.as_ref();
                let next = before.and_then(|surface| {
                    with_item_token(surface, &at, *property, token_id.as_ref().map(Id::as_str))
                });
                let Some(next) = next else {
                    let has = if *property == ItemTokenProperty::Width && *list != ItemList::Strokes
                    {
                        "has no width"
                    } else {
                        "is not there"
                    };
                    return Err(CommandError::Validation(ValidationError::BindingRefused(
                        format!("Layer '{}': {} {has}", node.name, at.describe()),
                    )));
                };
                let before = before.cloned();
                let node = find_node_in_container_mut(doc, container, node_id)
                    .ok_or_else(|| CommandError::NodeNotFound(node_id.clone()))?;
                node.surface = Some(next);
                check_item_scopes(
                    &doc.tokens,
                    doc_node(doc, container, node_id)?,
                    before.as_ref(),
                )?;
                changed_ids.push(node_id.clone());
                Ok(())
            }
            Operation::CreateComponent { component } => {
                if id_exists_in_document(doc, &component.id)
                    || batch_deleted.contains(component.id.as_str())
                {
                    return Err(CommandError::Validation(ValidationError::DuplicateId(
                        component.id.clone(),
                    )));
                }
                for n in &component.nodes {
                    if id_exists_in_document(doc, &n.id) || batch_deleted.contains(n.id.as_str()) {
                        return Err(CommandError::Validation(ValidationError::DuplicateId(
                            n.id.clone(),
                        )));
                    }
                }
                let mut made = component.clone();
                tidy_words(&mut made);
                doc.components.push(made);
                // A new component draws the defaults of its properties, like a changed one. A
                // definition that is wrong writes nothing; the check of the document refuses it.
                if property_definitions_issue(component).is_none() {
                    let mut before = component.clone();
                    before.properties = None;
                    let components = doc.components.clone();
                    if let Some(made) = doc.components.last_mut() {
                        write_defaults(made, &before, &components);
                    }
                }
                changed_ids.push(component.id.clone());
                Ok(())
            }
            Operation::UpdateComponent {
                id,
                patch,
                confirm,
                keep_content,
            } => {
                let comp_idx = doc
                    .components
                    .iter()
                    .position(|c| &c.id == id)
                    .ok_or_else(|| CommandError::ComponentNotFound(id.clone()))?;
                let before = patch
                    .slots
                    .is_some()
                    .then(|| doc.components[comp_idx].clone());
                if let Some(name) = &patch.name {
                    doc.components[comp_idx].name = name.clone();
                }
                if let Some(group_opt) = &patch.group {
                    doc.components[comp_idx].group = group_opt.clone();
                }
                if let Some(description) = &patch.description {
                    doc.components[comp_idx].description.clone_from(description);
                }
                if let Some(keywords) = &patch.keywords {
                    doc.components[comp_idx].keywords.clone_from(keywords);
                }
                if patch.description.is_some() || patch.keywords.is_some() {
                    tidy_words(&mut doc.components[comp_idx]);
                }
                if let Some(wl) = &patch.overrides_whitelist {
                    doc.components[comp_idx].overrides_whitelist = wl.clone();
                }
                if let Some(locked_opt) = &patch.locked_overrides {
                    match locked_opt {
                        None => doc.components[comp_idx].locked_overrides.clear(),
                        Some(keys) if keys.is_empty() => {
                            doc.components[comp_idx].locked_overrides.clear()
                        }
                        Some(keys) => {
                            for key in keys {
                                lh_core::parse_property_path(&doc.components[comp_idx], key)
                                    .map_err(|message| {
                                        CommandError::Validation(
                                            lh_core::ValidationError::InvalidFormat(format!(
                                                "locked_overrides: {message}"
                                            )),
                                        )
                                    })?;
                            }
                            doc.components[comp_idx].locked_overrides = keys.clone();
                        }
                    }
                }
                if let Some(update_by_hand) = &patch.update_by_hand {
                    doc.components[comp_idx].update_by_hand = update_by_hand.unwrap_or(false);
                }
                if let Some(axes_opt) = &patch.variant_axes {
                    doc.components[comp_idx].variant_axes = axes_opt.clone();
                }
                if let Some(vars_opt) = &patch.variants {
                    doc.components[comp_idx].variants = vars_opt.clone();
                }
                if let Some(slots_opt) = &patch.slots {
                    doc.components[comp_idx].slots = slots_opt.clone();
                }
                if let Some(node_patches) = &patch.node_patches {
                    for np in node_patches {
                        let node = doc.components[comp_idx]
                            .nodes
                            .iter_mut()
                            .find(|n| n.id == np.id)
                            .ok_or_else(|| CommandError::NodeNotFound(np.id.clone()))?;
                        let before = node.clone();
                        let surface_before =
                            np.patch.surface.is_some().then(|| node.surface.clone());
                        apply_node_patch_fields(node, &np.patch);
                        if let Some(before) = surface_before {
                            check_item_scopes(&doc.tokens, node, before.as_ref())?;
                        }
                        if let Some(body) = node.text.as_mut() {
                            lh_core::keep_list_items(before.text.as_ref(), body);
                        }
                        lh_core::close_blocks(before.text.as_ref(), node);
                        hold_path_box(&before, node, false);
                        if np.patch.layout.is_some() {
                            let container = Container::Component(comp_idx);
                            let layout = node.layout.clone();
                            let layout =
                                stored_layout_of(doc, container, &np.id, layout, &[&before.layout]);
                            if let Some(node) = find_node_in_container_mut(doc, container, &np.id) {
                                node.layout = layout;
                            }
                        }
                        changed_ids.push(np.id.clone());
                    }
                }
                if patch.properties.is_some()
                    || patch.nested_properties.is_some()
                    || patch.renamed_choices.is_some()
                {
                    replace_component_properties(doc, comp_idx, patch, *confirm, changed_ids)?;
                }
                if let Some(before) = before {
                    settle_slots(
                        doc,
                        &before,
                        *confirm,
                        *keep_content,
                        changed_ids,
                        batch_deleted,
                        batch_unlinked,
                    )?;
                }
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::DeleteComponent {
                id,
                detach_instances,
                confirm,
            } => {
                let comp_idx = doc
                    .components
                    .iter()
                    .position(|c| &c.id == id)
                    .ok_or_else(|| CommandError::ComponentNotFound(id.clone()))?;
                // A component another component names, or holds inside itself, is refused before
                // anything moves: deleting it would leave a property, a slot or a nested instance
                // pointing at nothing. A preferred component is only an ordering and is taken out
                // of the list below instead.
                let target_name = doc.components[comp_idx].name.clone();
                for other in &doc.components {
                    if &other.id == id {
                        continue;
                    }
                    for property in other.properties.iter().flatten() {
                        if property.default.as_str() == Some(id.as_str()) {
                            return Err(invalid_command(format!(
                                "Component '{target_name}' is named by the property '{}' of component '{}'",
                                property.name, other.name
                            )));
                        }
                    }
                    for slot in other.slots.iter().flatten() {
                        if slot
                            .allowed_components
                            .as_ref()
                            .is_some_and(|allowed| allowed.iter().any(|allowed| allowed == id))
                        {
                            return Err(invalid_command(format!(
                                "Component '{target_name}' is named by the slot '{}' of component '{}'",
                                slot.name, other.name
                            )));
                        }
                    }
                }
                // A value on an instance that names this component (an instance-swap property,
                // or a nested one) would point at nothing once it goes: pages, slot content,
                // other components and variant rules alike are scanned for it.
                let names_by_value =
                    |values: &std::collections::BTreeMap<String, serde_json::Value>,
                     owner_id: &str,
                     place: &str|
                     -> Option<CommandError> {
                        let named = swap_values(owner_id, values, &doc.components)
                            .iter()
                            .any(|swap| swap.component_id == id.as_str());
                        named.then(|| {
                            invalid_command(format!(
                                "Component '{target_name}' is named by a value on {place}"
                            ))
                        })
                    };
                for page in &doc.manifest.pages {
                    for node in &page.nodes {
                        if node.kind != NodeKind::Instance {
                            continue;
                        }
                        let Some(reference) = node.component_ref.as_ref() else {
                            continue;
                        };
                        if let Some(fault) = names_by_value(
                            &node.overrides,
                            reference.as_str(),
                            &format!("'{}' on page '{}'", node.name, page.name),
                        ) {
                            return Err(fault);
                        }
                    }
                }
                for other in &doc.components {
                    for node in &other.nodes {
                        if node.kind != NodeKind::Instance {
                            continue;
                        }
                        let Some(reference) = node.component_ref.as_ref() else {
                            continue;
                        };
                        if let Some(fault) = names_by_value(
                            &node.overrides,
                            reference.as_str(),
                            &format!("'{}' in component '{}'", node.name, other.name),
                        ) {
                            return Err(fault);
                        }
                    }
                    for variant in other.variants.iter().flatten() {
                        for (key, value) in &variant.properties {
                            let is_swap = parse_property_path(other, key)
                                .is_ok_and(|(_, prop)| prop == "component")
                                || find_property(other, key).is_some_and(|property| {
                                    property.prop_type == lh_core::ComponentPropertyType::Instance
                                });
                            if is_swap && value.as_str() == Some(id.as_str()) {
                                return Err(invalid_command(format!(
                                    "Component '{target_name}' is named by a value in a variant of component '{}'",
                                    other.name
                                )));
                            }
                        }
                    }
                }
                // A variant of a set with confirm moves its nested instances to the nearest
                // variant instead (remove_from_set below), so only a non-set component is
                // refused for being contained.
                let is_set_member = doc
                    .component_sets
                    .iter()
                    .any(|set| set.members.iter().any(|member| &member.component_id == id));
                if !(is_set_member && *confirm) {
                    for other in &doc.components {
                        if &other.id == id {
                            continue;
                        }
                        if other.nodes.iter().any(|node| {
                            node.kind == NodeKind::Instance
                                && node.component_ref.as_ref() == Some(id)
                        }) {
                            return Err(invalid_command(format!(
                                "Component '{target_name}' is used inside component '{}'",
                                other.name
                            )));
                        }
                    }
                }
                if *detach_instances {
                    let instance_ids: Vec<Id> = doc
                        .manifest
                        .pages
                        .iter()
                        .flat_map(|p| p.nodes.iter())
                        .filter(|n| {
                            n.kind == NodeKind::Instance && n.component_ref.as_ref() == Some(id)
                        })
                        .map(|n| n.id.clone())
                        .collect();
                    for inst_id in instance_ids {
                        detach_instance_in_doc(doc, &inst_id, changed_ids, batch_deleted)?;
                    }
                }
                remove_from_set(doc, id, *confirm, changed_ids)?;
                let comp_node_ids: Vec<Id> = doc.components[comp_idx]
                    .nodes
                    .iter()
                    .map(|n| n.id.clone())
                    .collect();
                doc.components.remove(comp_idx);
                for property in doc
                    .components
                    .iter_mut()
                    .flat_map(|c| c.properties.iter_mut().flatten())
                {
                    if let Some(preferred) = &mut property.preferred {
                        preferred.retain(|named| named != id.as_str());
                    }
                }
                for slot in doc
                    .components
                    .iter_mut()
                    .flat_map(|c| c.slots.iter_mut().flatten())
                {
                    if let Some(preferred) = &mut slot.preferred {
                        preferred.retain(|named| named != id);
                    }
                }
                for nid in comp_node_ids {
                    batch_deleted.insert(nid.as_str().to_string());
                }
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::CreateComponentSet { set } => {
                if id_exists_in_document(doc, &set.id) || batch_deleted.contains(set.id.as_str()) {
                    return Err(CommandError::Validation(ValidationError::DuplicateId(
                        set.id.clone(),
                    )));
                }
                let mut sets = doc.component_sets.clone();
                sets.push(set.clone());
                if let Some(issue) = component_sets_issue(&sets, &doc.components) {
                    return Err(invalid_command(issue));
                }
                doc.component_sets = sets;
                changed_ids.push(set.id.clone());
                Ok(())
            }
            Operation::UpdateComponentSet { id, patch, confirm } => {
                replace_component_set(doc, id, Some(patch), *confirm, changed_ids)
            }
            Operation::DeleteComponentSet { id, confirm } => {
                replace_component_set(doc, id, None, *confirm, changed_ids)
            }
            Operation::CreateInstance {
                id,
                component_id,
                parent_id,
                page_id,
                name,
                geometry,
                variant,
                overrides,
                slot,
            } => {
                if id_exists_in_document(doc, id) || batch_deleted.contains(id.as_str()) {
                    return Err(CommandError::Validation(ValidationError::DuplicateId(
                        id.clone(),
                    )));
                }
                let component = doc
                    .components
                    .iter()
                    .find(|c| &c.id == component_id)
                    .ok_or_else(|| CommandError::ComponentNotFound(component_id.clone()))?
                    .clone();
                let root_tpl = component
                    .nodes
                    .iter()
                    .find(|n| n.id == component.root_node_id)
                    .ok_or_else(|| {
                        CommandError::Validation(ValidationError::DanglingReference(
                            component.root_node_id.clone(),
                        ))
                    })?;
                let raw_variant = variant.clone().unwrap_or_default();
                // A copy of an instance of a variant brings the choices and values kept for the
                // other variants with it.
                let sets = sets_for_values(doc);
                let siblings = siblings_of(&sets, &component.id, &doc.components);
                let mut effective_variant = validate_variant_selection(
                    &component,
                    &own_rule_choices(&component, &siblings, &raw_variant),
                )
                .map_err(CommandError::InvalidVariant)?;
                if !siblings.is_empty() && !raw_variant.is_empty() {
                    let mut kept = raw_variant.clone();
                    kept.extend(effective_variant);
                    effective_variant = kept;
                }
                let effective_overrides = overrides.clone().unwrap_or_default();
                let library = Library {
                    tokens: &doc.tokens,
                    components: &doc.components,
                };
                for (k, v) in &effective_overrides {
                    if let Err(message) = validate_override_entry_with_components(
                        &doc.components,
                        &component,
                        k,
                        v,
                        &doc.tokens,
                        &effective_overrides,
                        Some(&doc.styles),
                    ) && !library.is_resting_value(&sets, &component, k, v, &effective_overrides)
                    {
                        return Err(CommandError::InvalidOverride(message));
                    }
                    if let Some(error) = override_locked_error(doc, &component, None, k, v) {
                        return Err(error);
                    }
                }
                // The size and limits that are seen where it goes: a variable of the component may give them.
                // A place that does not exist is refused below.
                let theme = lh_core::effective_artwork_theme(doc);
                let parent = parent_id.as_ref().and_then(|pid| {
                    find_node_in_container(doc, find_node_container(doc, pid)?, pid)
                });
                let page = match page_id {
                    Some(id) => doc.manifest.pages.iter().find(|page| page.id == *id),
                    None => doc.manifest.pages.first(),
                };
                let placed = lh_core::modes::standing_in(doc, root_tpl, parent, page);
                let seen =
                    lh_core::bound_node(doc, &placed, theme, &mut lh_core::ResolvedValues::new())
                        .into_owned();
                let inst_geom = geometry.unwrap_or(seen.geometry);
                let inst_name = name
                    .clone()
                    .unwrap_or_else(|| format!("{} Instance", component.name));
                let mut inst_node = Node {
                    own_size: None,
                    variant_tokens: std::collections::BTreeMap::new(),
                    effect_style: None,
                    style: None,
                    modes_in_force: None,
                    modes: Default::default(),
                    id: id.clone(),
                    kind: NodeKind::Instance,
                    name: inst_name,
                    parent_id: parent_id.clone(),
                    children: Vec::new(),
                    visible: true,
                    locked: false,
                    geometry: inst_geom,
                    layout: Layout::None,
                    size_mode: root_tpl.size_mode,
                    min: seen.min,
                    max: seen.max,
                    paint: Paint::None,
                    asset_ref: None,
                    component_ref: Some(component_id.clone()),
                    overrides: effective_overrides,
                    semantic_role: root_tpl.semantic_role.clone(),
                    text: None,
                    token_bindings: None,
                    variant: if effective_variant.is_empty() {
                        None
                    } else {
                        Some(effective_variant)
                    },
                    surface: None,
                    placement: None,
                    grid_span: None,
                    grid_cell: None,
                    stack_order: None,
                    align_self: None,
                    margin: None,
                    keeps_space: None,
                    size_rel: None,
                    width_overrides: Vec::new(),
                    opacity: None,
                    clip_content: None,
                    element: None,
                    link: None,
                    accessibility: None,
                    icon: None,
                    baseline_grid: None,
                    layout_grids: Vec::new(),
                    fill_color_opacity: None,
                    slot: slot.clone(),
                    guides: Vec::new(),
                    export_settings: None,
                    shape: None,
                };
                if let Some(pid) = parent_id {
                    let container = find_node_container(doc, pid)
                        .ok_or_else(|| CommandError::NodeNotFound(pid.clone()))?;
                    ensure_unlocked(doc, container, pid)?;
                    let parent = find_node_in_container(doc, container, pid);
                    if let Some(parent) = parent.filter(|p| p.kind == NodeKind::Instance) {
                        let stays = parent.children.contains(id);
                        put_in_slot(
                            doc,
                            container,
                            parent,
                            &mut inst_node,
                            slot.as_deref(),
                            stays,
                        )?;
                    } else if slot.is_some() {
                        return Err(not_an_instance());
                    }
                    push_node_to_container(doc, container, inst_node);
                    if let Some(parent) = find_node_in_container_mut(doc, container, pid)
                        && !parent.children.contains(id)
                    {
                        parent.children.push(id.clone());
                    }
                } else {
                    if slot.is_some() {
                        return Err(not_an_instance());
                    }
                    if doc.manifest.pages.is_empty() {
                        return Err(CommandError::Validation(ValidationError::InvalidFormat(
                            "document has no pages".to_string(),
                        )));
                    }
                    let page_idx = if let Some(pg_id) = page_id {
                        doc.manifest
                            .pages
                            .iter()
                            .position(|p| &p.id == pg_id)
                            .ok_or_else(|| CommandError::NodeNotFound(pg_id.clone()))?
                    } else {
                        0
                    };
                    let page = &mut doc.manifest.pages[page_idx];
                    page.nodes.push(inst_node);
                    if !page.ordered_root_ids.contains(id) {
                        page.ordered_root_ids.push(id.clone());
                    }
                }
                changed_ids.push(id.clone());
                Ok(())
            }
            Operation::SetOverride {
                instance_id,
                key,
                value,
            } => {
                let container = find_node_container(doc, instance_id)
                    .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
                ensure_unlocked(doc, container, instance_id)?;
                let node = find_node_in_container(doc, container, instance_id)
                    .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
                if node.kind != NodeKind::Instance {
                    return Err(CommandError::InvalidOverride(format!(
                        "node {instance_id} is not a component instance"
                    )));
                }
                let Some(comp_id) = &node.component_ref else {
                    return Err(CommandError::MissingSource(instance_id.clone()));
                };
                let component = doc
                    .components
                    .iter()
                    .find(|c| &c.id == comp_id)
                    .ok_or_else(|| CommandError::MissingSource(comp_id.clone()))?
                    .clone();
                let mut values = node.overrides.clone();
                validate_override_entry_with_components(
                    &doc.components,
                    &component,
                    key,
                    value,
                    &doc.tokens,
                    &values,
                    Some(&doc.styles),
                )
                .map_err(CommandError::InvalidOverride)?;
                if let Some(error) =
                    override_locked_error(doc, &component, Some(&node.overrides), key, value)
                {
                    return Err(error);
                }
                // A text property takes a token as the words of a layer do, so only where the
                // token may go.
                let taken = token_value_id(value)
                    .filter(|id| values.get(key).and_then(token_value_id) != Some(id))
                    .filter(|_| !key.contains("token_bindings."));
                if let Some(token) = taken
                    .and_then(|id| doc.tokens.iter().find(|t| t.id.as_str() == id))
                    .filter(|token| token.kind == TokenKind::Text)
                    .filter(|token| !scope_allows(token, Some("content")))
                {
                    return Err(CommandError::TokenOutOfScope(format!(
                        "Token '{}' is for {} only, not for content of layer '{}'",
                        token.name,
                        token.scopes.clone().unwrap_or_default().join(", "),
                        node.name
                    )));
                }
                drop_property_direct_values(
                    &component,
                    &doc.components,
                    &mut values,
                    key,
                    Some(value),
                );
                if (key.ends_with(".style")
                    || key == "style"
                    || key.ends_with(".effect_style")
                    || key == "effect_style")
                    && value.is_string()
                {
                    // Setting a style drops the values of the layer it covers.
                    let prefix = key
                        .rfind('.')
                        .map_or(String::new(), |dot| key[..dot + 1].to_string());
                    let covered: &[&str] =
                        if key.ends_with("style") && !key.ends_with("effect_style") {
                            &[
                                "surface.fills",
                                "surface.strokes",
                                "surface.shadows",
                                "surface.blur",
                                "surface.more_blur",
                            ]
                        } else {
                            &["surface.shadows", "surface.blur", "surface.more_blur"]
                        };
                    for suffix in covered {
                        values.remove(&format!("{prefix}{suffix}"));
                    }
                }
                values.insert(key.clone(), value.clone());
                following_inner(doc, changed_ids, |doc, _| {
                    let node_mut = find_node_in_container_mut(doc, container, instance_id)
                        .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
                    node_mut.overrides = values;
                    Ok(())
                })?;
                changed_ids.push(instance_id.clone());
                Ok(())
            }
            Operation::ResetOverride { instance_id, key } => {
                let container = find_node_container(doc, instance_id)
                    .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
                ensure_unlocked(doc, container, instance_id)?;
                let components = doc.components.clone();
                following_inner(doc, changed_ids, |doc, _| {
                    let node_mut = find_node_in_container_mut(doc, container, instance_id)
                        .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
                    if node_mut.kind != NodeKind::Instance {
                        return Err(CommandError::InvalidOverride(format!(
                            "node {instance_id} is not a component instance"
                        )));
                    }
                    match key {
                        Some(k) => {
                            if let Some(component) = components
                                .iter()
                                .find(|c| Some(&c.id) == node_mut.component_ref.as_ref())
                            {
                                drop_property_direct_values(
                                    component,
                                    &components,
                                    &mut node_mut.overrides,
                                    k,
                                    None,
                                );
                            }
                            node_mut.overrides.remove(k);
                        }
                        None => {
                            node_mut.overrides.clear();
                        }
                    }
                    Ok(())
                })?;
                changed_ids.push(instance_id.clone());
                Ok(())
            }
            Operation::PushOverrides {
                instance_id,
                keys,
                confirm,
            } => {
                let container = find_node_container(doc, instance_id)
                    .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
                ensure_unlocked(doc, container, instance_id)?;
                let changed = push_overrides(doc, instance_id, keys.as_deref(), *confirm)?;
                changed_ids.extend(changed);
                Ok(())
            }
            Operation::SetInstanceVariant {
                instance_id,
                variant,
            } => {
                let container = find_node_container(doc, instance_id)
                    .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
                ensure_unlocked(doc, container, instance_id)?;
                let node = find_node_in_container(doc, container, instance_id)
                    .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
                if node.kind != NodeKind::Instance {
                    return Err(CommandError::InvalidVariant(format!(
                        "node {instance_id} is not a component instance"
                    )));
                }
                let Some(comp_id) = &node.component_ref else {
                    return Err(CommandError::MissingSource(instance_id.clone()));
                };
                let component = doc
                    .components
                    .iter()
                    .find(|c| &c.id == comp_id)
                    .ok_or_else(|| CommandError::MissingSource(comp_id.clone()))?
                    .clone();
                let sets = sets_for_instance(doc, &component.id);
                if let Some((set, _)) = set_of_component(&sets, &component.id) {
                    following_inner(doc, changed_ids, |doc, _| {
                        set_variant_of_set(doc, instance_id, set, &component, variant)
                    })?;
                    // A choice by hand takes the variable off its axis; the others rest with the variant they are of.
                    if let Some(node) = find_node_in_container_mut(doc, container, instance_id) {
                        node.variant_tokens
                            .retain(|axis, _| !variant.contains_key(axis));
                    }
                    changed_ids.push(instance_id.clone());
                    return Ok(());
                }
                // With a variable on an axis the others count from what is seen, so that the choice can be
                // checked.
                let mut merged = if node.variant_tokens.is_empty() {
                    node.variant.clone().unwrap_or_default()
                } else {
                    let theme = doc.manifest.artwork_theme.unwrap_or_default();
                    lh_core::resolve_instance(doc, node, theme).variant
                };
                for (k, v) in variant {
                    merged.insert(k.clone(), v.clone());
                }
                let validated = validate_variant_selection(&component, &merged)
                    .map_err(CommandError::InvalidVariant)?;
                let node_mut = find_node_in_container_mut(doc, container, instance_id)
                    .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
                node_mut
                    .variant_tokens
                    .retain(|axis, _| !variant.contains_key(axis));
                node_mut.variant = if validated.is_empty() {
                    None
                } else {
                    Some(validated)
                };
                changed_ids.push(instance_id.clone());
                Ok(())
            }
            Operation::DetachInstance { instance_id, deep } => {
                if *deep {
                    detach_everything_in_doc(doc, instance_id, changed_ids, batch_deleted)
                } else {
                    detach_instance_in_doc(doc, instance_id, changed_ids, batch_deleted)
                }
            }
            Operation::PublishLibraryRelease { version } => {
                lh_core::library::publish_library_release(doc, version).map_err(|message| {
                    CommandError::Validation(ValidationError::InvalidFormat(message))
                })?;
                if let Ok(id) = Id::parse("library") {
                    changed_ids.push(id);
                }
                Ok(())
            }
            Operation::PinLibraryRelease { version } => {
                let mut pinned = Ok(());
                changed_ids.extend(following_slots(doc, |doc| {
                    pinned = lh_core::library::pin_library_release(doc, version.as_deref());
                }));
                pinned.map_err(|message| {
                    CommandError::Validation(ValidationError::InvalidFormat(message))
                })
            }
            Operation::MigrateInstances {
                instance_ids,
                target_component_id,
                field_map,
                confirm,
            } => {
                let carried = carry_migrated(doc, instance_ids, target_component_id);
                following_inner(doc, changed_ids, |doc, _| {
                    lh_core::library::migrate_instances(
                        doc,
                        instance_ids,
                        target_component_id,
                        field_map,
                        *confirm,
                    )
                    .map_err(|message| {
                        CommandError::Validation(ValidationError::InvalidFormat(message))
                    })
                })?;
                for (page, keys) in carried? {
                    apply_slot_keys(&mut doc.manifest.pages[page].nodes, &keys);
                }
                changed_ids.extend(instance_ids.iter().cloned());
                Ok(())
            }
            Operation::RecordCodeConsistency { code_contracts } => {
                lh_core::library::record_code_consistency(doc, code_contracts.as_ref()).map_err(
                    |message| CommandError::Validation(ValidationError::InvalidFormat(message)),
                )?;
                Ok(())
            }
            Operation::AddProjectFont { font } => {
                let mut fonts = doc.fonts.clone();
                fonts.push(font.clone());
                if let Some(error) = lh_core::project_fonts_error(&fonts) {
                    return Err(invalid_command(error));
                }
                doc.fonts = fonts;
                changed_ids.extend(Id::parse("fonts").ok());
                Ok(())
            }
            Operation::RemoveProjectFont { sha256 } => {
                let index = project_font_index(doc, sha256)?;
                let uses = lh_core::font_uses(doc, sha256);
                if !uses.is_empty() {
                    return Err(CommandError::FontInUse(uses.join(", ")));
                }
                doc.fonts.remove(index);
                changed_ids.extend(Id::parse("fonts").ok());
                Ok(())
            }
            Operation::SetProjectFontLicense { sha256, license } => {
                let index = project_font_index(doc, sha256)?;
                let mut fonts = doc.fonts.clone();
                fonts[index].license = match license.trim() {
                    "" => lh_core::LICENSE_NOT_STATED.to_string(),
                    stated => stated.to_string(),
                };
                if let Some(error) = lh_core::project_fonts_error(&fonts) {
                    return Err(invalid_command(error));
                }
                doc.fonts = fonts;
                changed_ids.extend(Id::parse("fonts").ok());
                Ok(())
            }
        }
    }
}

fn project_font_index(doc: &lh_core::Document, sha256: &str) -> CommandResult<usize> {
    doc.fonts
        .iter()
        .position(|font| font.sha256 == sha256)
        .ok_or_else(|| invalid_command(format!("the project has no font {sha256}")))
}

/// Why a command that writes a layer link must not run; `None` when it may. Mirrors
/// `linkOperationIssue` in `links.ts`.
fn link_issue(doc: &lh_core::Document, op: &Operation) -> Option<String> {
    use lh_core::links::{layer_link_error, parse_link_target};
    fn is_link_or_button(node: &Node) -> bool {
        let tag = node
            .element
            .as_ref()
            .and_then(|el| el.get("tag").and_then(serde_json::Value::as_str));
        matches!(tag, Some("a") | Some("button"))
            || matches!(node.semantic_role.as_deref(), Some("link") | Some("button"))
    }
    fn has_run_link(node: &Node) -> bool {
        node.text.as_ref().map_or(false, |body| {
            body.runs.iter().any(|run| run.style.link.is_some())
        })
    }
    /// The runs of a written text that link somewhere the layer's text did not link to before.
    fn new_runs(before: Option<&Node>, runs: &[lh_core::StyledRange]) -> Vec<lh_core::StyledRange> {
        let held: Vec<&str> = before
            .and_then(|node| node.text.as_ref())
            .into_iter()
            .flat_map(|body| body.runs.iter())
            .filter_map(|run| run.style.link.as_deref())
            .collect();
        runs.iter()
            .filter(|run| {
                run.style
                    .link
                    .as_deref()
                    .is_some_and(|link| !held.contains(&link))
            })
            .cloned()
            .collect()
    }
    fn value_grammar_issue(context: &str, value: &serde_json::Value) -> Option<String> {
        let runs = value
            .get("runs")
            .and_then(serde_json::Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|run| run.get("link"));
        value
            .get("to")
            .into_iter()
            .chain(runs)
            .filter_map(serde_json::Value::as_str)
            .any(|target| parse_link_target(target).is_err())
            .then(|| format!("{context} is not a link target"))
    }
    /// Why a new run link must not run where it is; missing targets are judged by
    /// `batch_link_issue`.
    fn run_link_issue(
        doc: &lh_core::Document,
        container: Option<&[Node]>,
        node: &Node,
        runs: &[lh_core::StyledRange],
    ) -> Option<String> {
        for run in runs {
            let Some(link) = &run.style.link else {
                continue;
            };
            if parse_link_target(link).is_err() {
                return Some(format!("run link on node {} is not a link target", node.id));
            }
            if node.link.is_some() {
                return Some(format!(
                    "run link on node {} is inside its own link",
                    node.id
                ));
            }
            let Some(nodes) = container else {
                continue;
            };
            let mut seen = std::collections::HashSet::new();
            let mut parent = node
                .parent_id
                .as_ref()
                .and_then(|p| nodes.iter().find(|c| &c.id == p));
            while let Some(current) = parent {
                if !seen.insert(current.id.as_str()) {
                    break;
                }
                if current.link.is_some() {
                    return Some(format!(
                        "run link on node {} is inside linked layer {}",
                        node.id, current.id
                    ));
                }
                if is_link_or_button(current) {
                    return Some(format!(
                        "run link on node {} is inside layer {}, which is written as a link or a button",
                        node.id, current.id
                    ));
                }
                let held = (current.kind == lh_core::NodeKind::Instance)
                    .then_some(current.component_ref.as_ref())
                    .flatten()
                    .and_then(|id| doc.components.iter().find(|c| &c.id == id))
                    .is_some_and(|component| {
                        component
                            .nodes
                            .iter()
                            .any(|item| item.link.is_some() || is_link_or_button(item))
                    });
                if held {
                    return Some(format!(
                        "run link on node {} is inside instance {}, whose component holds a link or a button",
                        node.id, current.id
                    ));
                }
                parent = current
                    .parent_id
                    .as_ref()
                    .and_then(|p| nodes.iter().find(|c| &c.id == p));
            }
        }
        None
    }

    fn ancestors_and_descendants<'a>(nodes: &'a [Node], id: &str) -> Vec<&'a Node> {
        let mut out = Vec::new();
        let mut parent = nodes.iter().find(|n| n.id.as_str() == id).and_then(|n| {
            n.parent_id
                .as_ref()
                .and_then(|p| nodes.iter().find(|c| c.id.as_str() == p.as_str()))
        });
        while let Some(current) = parent {
            out.push(current);
            parent = current
                .parent_id
                .as_ref()
                .and_then(|p| nodes.iter().find(|c| c.id.as_str() == p.as_str()));
        }
        let mut stack: Vec<&Node> = nodes
            .iter()
            .filter(|n| n.parent_id.as_ref().is_some_and(|p| p.as_str() == id))
            .collect();
        while let Some(current) = stack.pop() {
            out.push(current);
            stack.extend(nodes.iter().filter(|n| {
                n.parent_id
                    .as_ref()
                    .is_some_and(|p| p.as_str() == current.id.as_str())
            }));
        }
        out
    }
    let check = |node: &Node,
                 link: &Option<serde_json::Value>,
                 container: Option<&[Node]>|
     -> Option<String> {
        let value = link.as_ref()?;
        if value.is_null() {
            return None;
        }
        let shape = layer_link_error(value).map(|msg| format!("node {}: {msg}", node.id));
        if shape.is_some() {
            return shape;
        }
        let tag = node.element.as_ref().and_then(|el| {
            el.get("tag")
                .and_then(serde_json::Value::as_str)
                .map(str::to_string)
        });
        let role_tag = match node.semantic_role.as_deref() {
            Some("link") => Some("a"),
            Some("button") => Some("button"),
            Some("heading") => Some("h2"),
            _ => None,
        };
        if matches!(tag.as_deref().or(role_tag), Some("ul") | Some("ol")) {
            return Some(format!(
                "link on node {} is a {}, which cannot hold a link",
                node.id,
                tag.as_deref().or(role_tag).unwrap_or_default()
            ));
        }
        // A link on an instance itself is allowed when only the root of its component is a link or a button.
        // A copy keeps the link of its original, also when the component gained one since: `nested_links` lists it.
        if container.is_some()
            && node.kind == lh_core::NodeKind::Instance
            && let Some(component_ref) = &node.component_ref
            && let Some(component) = doc.components.iter().find(|c| &c.id == component_ref)
        {
            // A linked text is inside its component also when it is the root.
            let inside = component.nodes.iter().any(|item| {
                has_run_link(item)
                    || (item.id != component.root_node_id
                        && (item.link.is_some() || is_link_or_button(item)))
            });
            if inside {
                return Some(format!(
                    "link on instance {} goes around a link or a button inside its component",
                    node.id
                ));
            }
        }
        if let Some(nodes) = container {
            for other in ancestors_and_descendants(nodes, node.id.as_str()) {
                if other.id == node.id {
                    continue;
                }
                if other.kind == lh_core::NodeKind::Instance
                    && let Some(component_ref) = &other.component_ref
                    && let Some(component) = doc.components.iter().find(|c| &c.id == component_ref)
                    && component.nodes.iter().any(|item| {
                        item.link.is_some() || is_link_or_button(item) || has_run_link(item)
                    })
                {
                    return Some(format!(
                        "link on node {} goes around or inside instance {}, whose component holds a link or a button",
                        node.id, other.id
                    ));
                }
                if other.link.is_some() {
                    return Some(format!(
                        "link on node {} goes around or inside linked layer {}",
                        node.id, other.id
                    ));
                }
                if is_link_or_button(other) {
                    return Some(format!(
                        "link on node {} goes around or inside layer {}, which is written as a link or a button",
                        node.id, other.id
                    ));
                }
                // The export would write the inner link as plain text, without a word.
                if has_run_link(other) {
                    return Some(format!(
                        "link on node {} goes around linked text in layer {}",
                        node.id, other.id
                    ));
                }
            }
        }
        if has_run_link(node) {
            return Some(format!(
                "link on node {} holds a text with a run link",
                node.id
            ));
        }
        None
    };
    let container_nodes = |container: &Container| -> Option<&[Node]> {
        match container {
            Container::Page(index) => doc
                .manifest
                .pages
                .get(*index)
                .map(|page| page.nodes.as_slice()),
            Container::Component(index) => doc
                .components
                .get(*index)
                .map(|component| component.nodes.as_slice()),
        }
    };
    // An edit of a layer that is there: `before` as it is, the patch as it was sent.
    let edit = |before: &Node, patch: &NodePatch, nodes: Option<&[Node]>| -> Option<String> {
        let mut next = before.clone();
        if let Some(link) = &patch.link {
            if let Some(shape) = link.as_ref().and_then(layer_link_error) {
                return Some(format!("node {}: {shape}", next.id));
            }
            next.link = link.clone().and_then(lh_core::links::normalized_layer_link);
        }
        if let Some(text) = &patch.text {
            next.text = text.clone();
        }
        if next.link != before.link {
            if let Some(issue) = check(&next, &next.link, nodes) {
                return Some(issue);
            }
        }
        patch.text.as_ref()?;
        let body = next.text.as_ref()?;
        run_link_issue(doc, nodes, &next, &new_runs(Some(before), &body.runs))
    };
    match op {
        Operation::CreateNode { node, .. } => {
            // Nesting under an already linked layer comes from moving and from paste and is
            // listed by `nested_links`; a layer that links and holds run links itself is refused.
            check(node, &node.link, None).or_else(|| {
                node.text
                    .as_ref()
                    .and_then(|body| run_link_issue(doc, None, node, &body.runs))
            })
        }
        Operation::UpdateNode { id, patch } => {
            let container = find_node_container(doc, id)?;
            edit(
                find_node_in_container(doc, container, id)?,
                patch,
                container_nodes(&container),
            )
        }
        Operation::CreateComponent { component } => component.nodes.iter().find_map(|node| {
            check(node, &node.link, Some(component.nodes.as_slice())).or_else(|| {
                node.text.as_ref().and_then(|body| {
                    run_link_issue(doc, Some(component.nodes.as_slice()), node, &body.runs)
                })
            })
        }),
        Operation::UpdateComponent { id, patch, .. } => {
            let before = doc.components.iter().find(|c| &c.id == id)?;
            for np in patch.node_patches.iter().flatten() {
                let Some(node) = before.nodes.iter().find(|n| n.id == np.id) else {
                    continue;
                };
                if let Some(issue) = edit(node, &np.patch, Some(before.nodes.as_slice())) {
                    return Some(issue);
                }
            }
            patch
                .variants
                .iter()
                .flatten()
                .flatten()
                .flat_map(|variant| variant.properties.values())
                .find_map(|value| {
                    value_grammar_issue(&format!("variant property of component {id}"), value)
                })
        }
        Operation::FormatText {
            id,
            start,
            end,
            format,
        } => {
            let link = format.get("link").and_then(serde_json::Value::as_str)?;
            let container = find_node_container(doc, id)?;
            let node = find_node_in_container(doc, container, id)?;
            let written = lh_core::StyledRange {
                start: *start,
                end: *end,
                style: lh_core::RunStyle {
                    link: Some(link.to_string()),
                    ..Default::default()
                },
            };
            run_link_issue(
                doc,
                container_nodes(&container),
                node,
                &new_runs(Some(node), &[written]),
            )
        }
        Operation::SetTextRuns { id, runs } => {
            let container = find_node_container(doc, id)?;
            let node = find_node_in_container(doc, container, id)?;
            let written: Vec<lh_core::StyledRange> = runs
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|run| serde_json::from_value(run.clone()).ok())
                .collect();
            run_link_issue(
                doc,
                container_nodes(&container),
                node,
                &new_runs(Some(node), &written),
            )
        }
        Operation::SetOverride { key, value, .. } => {
            if key == "link" || key.ends_with(".link") {
                if let Some(issue) = layer_link_error(value).map(|msg| format!("node {key}: {msg}"))
                {
                    return Some(issue);
                }
            }
            value_grammar_issue(&format!("override {key}"), value)
        }
        _ => None,
    }
}

/// An operation may not write an alignment or line height outside the allowed values
/// (`text.paragraph.1`). A value an old file already has on that layer may stay.
fn refuse_unusable_text(doc: &lh_core::Document, op: &Operation) -> CommandResult<()> {
    if let Some(message) = link_issue(doc, op) {
        return Err(CommandError::Validation(ValidationError::InvalidFormat(
            message,
        )));
    }
    use lh_core::elements::{instance_element_error, normalized};
    use lh_core::reading::instance_accessibility_error;
    use lh_core::text_paragraph::{
        unusable_text_in_properties, unusable_text_override, unusable_text_value,
    };
    use lh_core::{unusable_opacity, unusable_opacity_in_properties};
    let in_node = |next: &Node| {
        unusable_text_value(next.text.as_ref(), None)
            .or_else(|| instance_element_error(&doc.components, next))
            .or_else(|| instance_accessibility_error(&doc.components, next))
            .or_else(|| unusable_text_in_properties(&next.overrides, None))
            .or_else(|| unusable_opacity(next.opacity.as_ref(), None))
            .or_else(|| unusable_opacity_in_properties(&next.overrides, None))
    };
    let in_patch = |patch: &NodePatch, before: Option<&Node>| {
        let text = patch.text.as_ref().and_then(Option::as_ref);
        let opacity = patch.opacity.as_ref().and_then(Option::as_ref);
        let element = patch.element.as_ref().and_then(Clone::clone);
        let accessibility = patch.accessibility.as_ref().and_then(Clone::clone);
        unusable_text_value(text, before.and_then(|node| node.text.as_ref()))
            .or_else(|| {
                let mut next = before?.clone();
                next.element = normalized(element?);
                instance_element_error(&doc.components, &next)
            })
            .or_else(|| {
                let mut next = before?.clone();
                next.accessibility = lh_core::reading::normalized(accessibility?);
                instance_accessibility_error(&doc.components, &next)
            })
            .or_else(|| unusable_opacity(opacity, before.and_then(|node| node.opacity.as_ref())))
            .or_else(|| {
                let next = patch.overrides.as_ref()?;
                let before = before.map(|node| &node.overrides);
                unusable_text_in_properties(next, before)
                    .or_else(|| unusable_opacity_in_properties(next, before))
            })
    };
    let in_variants = |next: Option<&Vec<ComponentVariant>>, before: Option<&Component>| {
        next.into_iter().flatten().find_map(|variant| {
            let known = before
                .and_then(|component| component.variants.as_ref())
                .into_iter()
                .flatten()
                .find(|old| old.combination == variant.combination);
            let known = known.map(|old| &old.properties);
            unusable_text_in_properties(&variant.properties, known)
                .or_else(|| unusable_opacity_in_properties(&variant.properties, known))
        })
    };
    let message = match op {
        Operation::CreateNode { node, .. } => in_node(node),
        Operation::UpdateNode { id, patch } => {
            let before = find_node_container(doc, id)
                .and_then(|container| find_node_in_container(doc, container, id));
            in_patch(patch, before)
        }
        Operation::SetOverride { key, value, .. } => {
            unusable_text_override(key, value).or_else(|| {
                unusable_opacity_in_properties(
                    &BTreeMap::from([(key.clone(), value.clone())]),
                    None,
                )
            })
        }
        Operation::CreateComponent { component } => component
            .nodes
            .iter()
            .find_map(in_node)
            .or_else(|| in_variants(component.variants.as_ref(), None)),
        Operation::UpdateComponent { id, patch, .. } => {
            let before = doc.components.iter().find(|component| &component.id == id);
            patch
                .node_patches
                .iter()
                .flatten()
                .find_map(|np| {
                    let node = before.and_then(|c| c.nodes.iter().find(|node| node.id == np.id));
                    in_patch(&np.patch, node)
                })
                .or_else(|| in_variants(patch.variants.as_ref().and_then(Option::as_ref), before))
        }
        _ => None,
    };
    message.map_or(Ok(()), |message| {
        Err(CommandError::Validation(ValidationError::InvalidFormat(
            message,
        )))
    })
}

fn style_at(doc: &lh_core::Document, id: &Id) -> CommandResult<usize> {
    doc.styles
        .iter()
        .position(|style| &style.id == id)
        .ok_or_else(|| {
            CommandError::Validation(ValidationError::InvalidFormat(format!(
                "style {id} not found"
            )))
        })
}

fn update_style(doc: &mut lh_core::Document, id: &Id, patch: &StylePatch) -> CommandResult<()> {
    let at = style_at(doc, id)?;
    let style = &mut doc.styles[at];
    if let Some(name) = &patch.name {
        style.name.clone_from(name);
    }
    if let Some(description) = &patch.description {
        style.description.clone_from(description);
    }
    if let Some(fills) = &patch.fills {
        style.fills.clone_from(fills);
    }
    if let Some(strokes) = &patch.strokes {
        style.strokes.clone_from(strokes);
    }
    if let Some(shadows) = &patch.shadows {
        style.shadows.clone_from(shadows);
    }
    if let Some(blur) = &patch.blur {
        style.blur.clone_from(blur);
    }
    if let Some(more_blur) = &patch.more_blur {
        style.more_blur.clone_from(more_blur);
    }
    if let Some(corners) = &patch.corners {
        style.corners.clone_from(corners);
    }
    Ok(())
}

/// An instance value that names a deleted style becomes the covered values of that style.
/// A value the instance already has for one of the covered keys wins. A field the style does not
/// have but the component's layer does is written empty, so the layer's own value does not come back.
/// Gives what the component has to let instances change so that the written values count: a component
/// that lets a copy choose a style only would ignore them.
/// `on_instance` is for a style put on the instance itself: it is drawn on the component's main layer
/// whatever the component lets a copy change, and covers the values the instance holds there, so it
/// replaces them.
fn detach_instance_style_value(
    doc: &lh_core::Document,
    node: &mut lh_core::Node,
    key: &str,
    style: &lh_core::styles::SavedStyle,
    on_instance: bool,
) -> Vec<(Id, String)> {
    let Some((head, property)) = key.rsplit_once('.') else {
        return Vec::new();
    };
    let template_id = head.rsplit('/').next().unwrap_or(head);
    let prefix = &head[..head.len() - template_id.len()];
    let mut target: Option<&lh_core::Component> = node
        .component_ref
        .as_ref()
        .and_then(|component_id| doc.components.iter().find(|item| &item.id == component_id));
    // Whether the instance shows the style now: a value that nothing reads must not start to count.
    let mut seen = target.is_some_and(|component| {
        on_instance || lh_core::components::override_key_allowed(component, key, property)
    });
    if key.contains('/') {
        if let Some(component) = target {
            let found =
                lh_core::nested_override_target(&doc.components, component, key, &node.overrides);
            seen = found.is_some();
            if let Some((found, _)) = found {
                target = Some(found);
            }
        }
    }
    let layer = target.and_then(|component| {
        component
            .nodes
            .iter()
            .find(|item| item.id.as_str() == template_id)
    });
    let fields: &[&str] = if property == "style" {
        &["fills", "strokes", "corners"]
    } else {
        &["shadows", "blur", "more_blur"]
    };
    let style_value = |field: &str| -> Option<serde_json::Value> {
        match field {
            "fills" => style
                .fills
                .as_ref()
                .map(|items| serde_json::to_value(items).ok()),
            "strokes" => style
                .strokes
                .as_ref()
                .map(|items| serde_json::to_value(items).ok()),
            "shadows" => style
                .shadows
                .as_ref()
                .map(|items| serde_json::to_value(items).ok()),
            "blur" => style
                .blur
                .as_ref()
                .map(|item| serde_json::to_value(item).ok()),
            "more_blur" => style
                .more_blur
                .as_ref()
                .map(|items| serde_json::to_value(items).ok()),
            _ => None,
        }
        .flatten()
    };
    let surface_has = |field: &str| -> bool {
        let Some(layer) = layer else { return false };
        let Some(surface) = layer.surface.as_ref() else {
            return false;
        };
        match field {
            "fills" => surface
                .fills
                .as_ref()
                .is_some_and(|items| !items.is_empty()),
            "strokes" => surface
                .strokes
                .as_ref()
                .is_some_and(|items| !items.is_empty()),
            "shadows" => surface
                .shadows
                .as_ref()
                .is_some_and(|items| !items.is_empty()),
            "blur" => surface.blur.is_some(),
            "more_blur" => surface
                .more_blur
                .as_ref()
                .is_some_and(|items| !items.is_empty()),
            _ => false,
        }
    };
    let mut written = Vec::new();
    let mut write = |name: String, value: serde_json::Value| {
        let dest = format!("{prefix}{template_id}.{name}");
        if on_instance || !node.overrides.contains_key(&dest) {
            node.overrides.insert(dest, value);
            written.push(name);
        }
    };
    for field in fields {
        if *field == "corners" {
            // A style without corners leaves the layer's own, and a text or an ellipse takes none.
            // An instance holds one radius for a layer, so only corners that are all alike and not
            // smoothed.
            if layer.is_some_and(|layer| matches!(layer.kind, NodeKind::Text | NodeKind::Ellipse)) {
                continue;
            }
            let own = layer
                .and_then(|layer| layer.surface.as_ref())
                .and_then(|surface| surface.corners.as_ref());
            let Some(corners) = &style.corners else {
                continue;
            };
            let radii = corners.radii;
            if radii.iter().all(|item| *item == radii[0])
                && corners.smooth == 0.0
                && own.is_none_or(|own| own.smooth == 0.0)
            {
                write("radius".to_string(), serde_json::json!(radii[0]));
            }
        } else if let Some(value) = style_value(field) {
            write(format!("surface.{field}"), value);
        } else if surface_has(field) {
            write(
                format!("surface.{field}"),
                if *field == "blur" {
                    serde_json::Value::Null
                } else {
                    serde_json::Value::Array(Vec::new())
                },
            );
        }
    }
    if !on_instance {
        node.overrides.remove(key);
    }
    let Some(component) = target.filter(|_| seen) else {
        return Vec::new();
    };
    written
        .into_iter()
        .filter(|name| {
            let local = format!("{template_id}.{name}");
            !lh_core::components::override_key_allowed(component, &local, name)
        })
        .map(|name| (component.id.clone(), format!("{template_id}.{name}")))
        .collect()
}

fn detach_instance_style_values(
    doc: &lh_core::Document,
    node: &mut lh_core::Node,
    style: &lh_core::styles::SavedStyle,
) -> Vec<(Id, String)> {
    let named: Vec<String> = node
        .overrides
        .iter()
        .filter(|(key, value)| {
            matches!(
                lh_core::instance_values::override_property(key),
                "style" | "effect_style"
            ) && value.as_str() == Some(style.id.as_str())
        })
        .map(|(key, _)| key.clone())
        .collect();
    named
        .into_iter()
        .flat_map(|key| detach_instance_style_value(doc, node, &key, style, false))
        .collect()
}

/// Deletes a saved style; gives the components that now let copies change what it gave them.
fn delete_style(doc: &mut lh_core::Document, id: &Id, detach: bool) -> CommandResult<Vec<Id>> {
    let at = style_at(doc, id)?;
    let named = |node: &Node| {
        node.style.as_deref() == Some(id.as_str())
            || node.effect_style.as_deref() == Some(id.as_str())
            || lh_core::instance_value_uses(&node.overrides)
                .styles
                .iter()
                .any(|style| style == id.as_str())
    };
    if let Some((release, _)) = release_using(doc, named) {
        return Err(CommandError::Validation(ValidationError::StyleInUse(
            doc.styles[at].name.clone(),
            format!("the published release {release}"),
        )));
    }
    let pages = doc.manifest.pages.iter().flat_map(|page| &page.nodes);
    let components = doc.components.iter().flat_map(|component| &component.nodes);
    let used: Vec<&str> = pages
        .chain(components)
        .filter(|node| named(node))
        .map(|node| node.name.as_str())
        .collect();
    if !used.is_empty() && !detach {
        let mut shown = used[..used.len().min(5)].join(", ");
        if used.len() > 5 {
            shown = format!("{shown} and {} more", used.len() - 5);
        }
        return Err(CommandError::Validation(ValidationError::StyleInUse(
            doc.styles[at].name.clone(),
            shown,
        )));
    }
    // The look is taken while the style is still there.
    let seen = doc.clone();
    let pages = doc
        .manifest
        .pages
        .iter_mut()
        .flat_map(|page| &mut page.nodes);
    let components = doc
        .components
        .iter_mut()
        .flat_map(|component| &mut component.nodes);
    let mut lets: Vec<(Id, String)> = Vec::new();
    let mut detached: Vec<Id> = Vec::new();
    for node in pages.chain(components).filter(|node| named(node)) {
        let fields: Vec<StyleField> = [
            (&node.style, StyleField::Style),
            (&node.effect_style, StyleField::EffectStyle),
        ]
        .into_iter()
        .filter(|(named, _)| named.as_deref() == Some(id.as_str()))
        .map(|(_, field)| field)
        .collect();
        detach_styles(&seen, node, &fields);
        let main = node
            .component_ref
            .as_ref()
            .filter(|_| node.kind == NodeKind::Instance)
            .and_then(|component_id| seen.components.iter().find(|item| &item.id == component_id))
            .map(|component| component.root_node_id.clone());
        if let Some(main) = main {
            for field in &fields {
                let name = match field {
                    StyleField::Style => "style",
                    StyleField::EffectStyle => "effect_style",
                };
                let key = format!("{}.{name}", main.as_str());
                lets.extend(detach_instance_style_value(
                    &seen,
                    node,
                    &key,
                    &seen.styles[at],
                    true,
                ));
                detached.push(node.id.clone());
            }
        }
        // An instance's look values name the style in a value: the value is replaced by the
        // covered values of the style, so the layer keeps how it looks.
        let needed = detach_instance_style_values(&seen, node, &seen.styles[at]);
        if !needed.is_empty() {
            lets.extend(needed);
        }
        detached.push(node.id.clone());
    }
    doc.styles.remove(at);
    // The component lets copies change what the style gave them, unless that would wake a value
    // another copy holds under the same key and that nothing reads today.
    let mut changed = Vec::new();
    for (component_id, key) in lets {
        let woken = doc
            .manifest
            .pages
            .iter()
            .flat_map(|page| &page.nodes)
            .chain(doc.components.iter().flat_map(|component| &component.nodes))
            .any(|node| {
                !detached.contains(&node.id)
                    && node.component_ref.as_ref() == Some(&component_id)
                    && node.overrides.contains_key(&key)
            });
        if woken {
            continue;
        }
        if let Some(component) = doc
            .components
            .iter_mut()
            .find(|item| item.id == component_id)
        {
            if !component.overrides_whitelist.contains(&key) {
                component.overrides_whitelist.push(key);
                changed.push(component_id);
            }
        }
    }
    Ok(changed)
}

/// The values of the modes a token has after a patch; `None`: they stay as they are.
fn moved_mode_values(
    doc: &lh_core::Document,
    id: &Id,
    patch: &TokenPatch,
) -> CommandResult<Option<BTreeMap<String, ModeValue>>> {
    if let Some(values) = &patch.mode_values {
        return Ok(Some(values.clone().unwrap_or_default()));
    }
    let (Some(token), Some(to)) = (doc.tokens.iter().find(|t| &t.id == id), &patch.collection)
    else {
        return Ok(None);
    };
    if token.mode_values.is_empty() || *to == token.collection {
        return Ok(None);
    }
    let of = |id: Option<&Id>| {
        doc.token_collections
            .iter()
            .find(|collection| Some(&collection.id) == id)
    };
    mode_values_in(token, of(token.collection.as_ref()), of(to.as_ref()))
        .map(Some)
        .map_err(|missing| {
            CommandError::Validation(ValidationError::InvalidFormat(format!(
                "token '{}' would lose its values of the modes {}; give its mode_values with the move",
                token.name,
                missing.join(", ")
            )))
        })
}

fn mode_in_use(name: &str, used: &ModesInUse) -> CommandError {
    let mut shown = used.names[..used.names.len().min(5)].join(", ");
    if used.names.len() > 5 {
        shown = format!("{shown} and {} more", used.names.len() - 5);
    }
    if let Some(release) = &used.release {
        shown = format!("the published release {release}");
    }
    let modes: Vec<String> = used.modes.iter().map(|name| format!("'{name}'")).collect();
    CommandError::Validation(ValidationError::ModeInUse(
        modes.join(", "),
        name.to_string(),
        shown,
    ))
}

fn update_token_collection(
    doc: &mut lh_core::Document,
    id: &Id,
    patch: &CollectionPatch,
    detach: bool,
) -> CommandResult<()> {
    let at = collection_at(doc, id)?;
    let mut collection = doc.token_collections[at].clone();
    if let Some(name) = &patch.name {
        collection.name.clone_from(name);
    }
    if let Some(description) = &patch.description {
        collection.description.clone_from(description);
    }
    if patch.modes.is_some() || patch.default_mode.is_some() {
        let name = collection.name.clone();
        change_modes(
            doc,
            &mut collection,
            patch.modes.as_ref().map(Option::as_deref),
            patch.default_mode.as_ref().map(Option::as_deref),
            detach,
        )
        .map_err(|used| mode_in_use(&name, &used))?;
    }
    doc.token_collections[at] = collection;
    Ok(())
}

fn delete_token_collection(
    doc: &mut lh_core::Document,
    id: &Id,
    detach: bool,
) -> CommandResult<()> {
    let at = collection_at(doc, id)?;
    let gone = doc.token_collections[at].clone();
    let modes: std::collections::HashSet<String> = gone
        .mode_list()
        .iter()
        .map(|mode| mode.id.clone())
        .collect();
    release_modes(doc, &gone, &modes, detach).map_err(|used| mode_in_use(&gone.name, &used))?;
    doc.token_collections.remove(at);
    for token in &mut doc.tokens {
        if token.collection.as_ref() == Some(id) {
            token.collection = None;
            token.mode_values.clear();
        }
    }
    Ok(())
}

/// `layout` as it is stored on the layer `id`: see `lh_core::grid_tracks::stored_grid_layout`.
/// `before` are the layouts it takes the place of: rows that one of them already names are not
/// being set now, so they stay, though the layers may fill them all by now. Otherwise a new gap
/// would forget the rows a person added.
fn stored_layout_of(
    doc: &lh_core::Document,
    container: Container,
    id: &Id,
    layout: Layout,
    before: &[&Layout],
) -> Layout {
    let Layout::Grid { columns, .. } = &layout else {
        return layout;
    };
    if before.iter().any(|old| same_row_tracks(old, &layout)) {
        return stored_grid_layout(layout, 0);
    }
    let nodes = container_nodes(doc, container);
    let children = nodes
        .iter()
        .find(|node| &node.id == id)
        .map_or(&[][..], |node| node.children.as_slice());
    let used = grid_rows_used(
        children
            .iter()
            .filter_map(|child| nodes.iter().find(|node| &node.id == child)),
        *columns,
    );
    stored_grid_layout(layout, used)
}

/// A layer as it is created: it has no layers yet, so its grid fills no row.
fn new_layer(node: &Node) -> Node {
    let mut node = node.clone();
    node.layout = stored_grid_layout(node.layout, 0);
    node.shape = lh_core::shapes::normalized_shape(node.shape);
    node
}

fn apply_node_patch_fields(node: &mut Node, patch: &NodePatch) {
    if let Some(name) = &patch.name {
        node.name = name.clone();
    }
    if let Some(v) = patch.visible {
        node.visible = v;
    }
    if let Some(l) = patch.locked {
        node.locked = l;
    }
    if let Some(g) = &patch.geometry {
        node.geometry = *g;
    }
    if let Some(l) = &patch.layout {
        node.layout = stored_layout(l.clone());
    }
    if let Some(sides) = patch.own_size {
        node.own_size = sides.filter(|sides| sides[0] || sides[1]);
    }
    if let Some(s) = patch.size_mode {
        node.size_mode = s;
    }
    if let Some(m) = patch.min {
        node.min = m;
    }
    if let Some(m) = patch.max {
        node.max = m;
    }
    if let Some(p) = &patch.paint {
        node.paint = p.clone();
    }
    if let Some(a) = &patch.asset_ref {
        node.asset_ref = a.clone();
    }
    if let Some(c) = &patch.component_ref {
        node.component_ref = c.clone();
    }
    if let Some(r) = &patch.semantic_role {
        node.semantic_role = r.clone();
    }
    if let Some(t) = &patch.text {
        node.text = t.clone();
    }
    if let Some(o) = &patch.overrides {
        node.overrides = o.clone();
    }
    if let Some(tb) = &patch.token_bindings {
        node.token_bindings = tb.clone();
    }
    if let Some(var_opt) = &patch.variant {
        // What is set by hand is no longer chosen by a variable.
        match var_opt {
            Some(set) => node
                .variant_tokens
                .retain(|axis, _| !set.contains_key(axis)),
            None => node.variant_tokens.clear(),
        }
        node.variant = var_opt.clone();
    }
    if let Some(rows) = &patch.export_settings {
        node.export_settings = patched_export_rows(rows.as_ref());
    }
    if let Some(tokens) = &patch.variant_tokens {
        node.variant_tokens = tokens.clone().unwrap_or_default();
    }
    if let Some(icon) = &patch.icon {
        node.icon = icon.clone().filter(|value| !value.is_null());
        if let Some(surface) = &patch.surface {
            node.surface = surface.clone();
            if let Some(surface) = &mut node.surface {
                surface.normalize_paint_fields();
            }
        }
    } else if let Some(surface) = &patch.surface {
        // A surface set by hand may redraw the icon, which then is no longer the set's.
        let before = node.clone();
        node.surface = surface.clone();
        if let Some(surface) = &mut node.surface {
            surface.normalize_paint_fields();
        }
        lh_core::icons::mark_redrawn_icon(&before, node);
    }
    if let Some(grids) = &patch.layout_grids {
        node.layout_grids = grids.clone().unwrap_or_default();
    }
    if let Some(grid) = &patch.baseline_grid {
        node.baseline_grid = grid.clone();
    }
    if let Some(clip) = patch.clip_content {
        // Clipping is what a frame without the field does.
        node.clip_content = clip.filter(|clip| !clip);
    }
    if let Some(style) = &patch.style {
        node.style.clone_from(style);
    }
    if let Some(style) = &patch.effect_style {
        node.effect_style.clone_from(style);
    }
    if let Some(modes) = &patch.modes {
        node.modes = modes.clone().unwrap_or_default();
    }
    if let Some(shape) = &patch.shape {
        node.shape = lh_core::shapes::normalized_shape(shape.clone());
    }
    if let Some(opacity) = &patch.opacity {
        // 1 is what a layer without the field has.
        node.opacity = opacity
            .clone()
            .filter(|value| !value.is_null() && value.as_f64() != Some(1.0));
    }
    if let Some(factor) = patch.fill_color_opacity {
        // 1 gives the color of the token as it is, which is what a layer without the field has.
        #[allow(clippy::float_cmp)]
        let kept = factor.filter(|factor| *factor != 1.0);
        node.fill_color_opacity = kept;
    }
    if let Some(element) = &patch.element {
        node.element = element.clone().and_then(lh_core::elements::normalized);
    }
    if let Some(link) = &patch.link {
        node.link = link.clone().and_then(lh_core::links::normalized_layer_link);
    }
    if let Some(accessibility) = &patch.accessibility {
        node.accessibility = accessibility.clone().and_then(lh_core::reading::normalized);
    }
    if let Some(order) = patch.stack_order {
        // 0 is what a layer without the field has.
        node.stack_order = order.filter(|order| *order != 0);
    }
}

fn doc_node<'a>(
    doc: &'a lh_core::Document,
    container: Container,
    id: &Id,
) -> CommandResult<&'a Node> {
    find_node_in_container(doc, container, id).ok_or_else(|| CommandError::NodeNotFound(id.clone()))
}

/// A token that newly stands at an item outside its scope is refused; a use that the layer had at
/// such a place before may move, be copied or stay.
fn check_item_scopes(
    tokens: &[Token],
    node: &Node,
    before: Option<&NodeSurface>,
) -> CommandResult<()> {
    let held: HashSet<(&str, String)> = before
        .map(item_token_uses)
        .unwrap_or_default()
        .into_iter()
        .map(|used| (used.scope, used.token_id))
        .collect();
    for used in node
        .surface
        .as_ref()
        .map(item_token_uses)
        .unwrap_or_default()
    {
        if held.contains(&(used.scope, used.token_id.clone())) {
            continue;
        }
        let Some(token) = tokens.iter().find(|t| t.id.as_str() == used.token_id) else {
            continue;
        };
        if !scope_allows(token, Some(used.scope)) {
            return Err(CommandError::TokenOutOfScope(format!(
                "Token '{}' is for {} only, not for {} of layer '{}'",
                token.name,
                token.scopes.clone().unwrap_or_default().join(", "),
                used.scope,
                node.name
            )));
        }
    }
    Ok(())
}

fn detach_instance_in_doc(
    doc: &mut lh_core::Document,
    instance_id: &Id,
    changed_ids: &mut Vec<Id>,
    batch_deleted: &HashSet<String>,
) -> CommandResult<()> {
    let container = find_node_container(doc, instance_id)
        .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?;
    let Container::Page(page_idx) = container else {
        return Err(CommandError::Validation(ValidationError::InvalidFormat(
            format!("cannot detach instance {instance_id} inside a component definition"),
        )));
    };
    ensure_unlocked(doc, container, instance_id)?;
    let node = find_node_in_container(doc, container, instance_id)
        .ok_or_else(|| CommandError::NodeNotFound(instance_id.clone()))?
        .clone();
    if node.kind != NodeKind::Instance {
        return Err(CommandError::Validation(ValidationError::InvalidFormat(
            format!("node {instance_id} is not an instance"),
        )));
    }
    if node.component_ref.is_none() {
        return Err(CommandError::MissingSource(instance_id.clone()));
    }
    let mut used_ids = collect_all_node_ids(doc);
    used_ids.extend(batch_deleted.iter().cloned());
    detach_now(doc, page_idx, &node, &mut used_ids, changed_ids)
}

/// Puts the layers of its component in the place of an instance that may be detached. `used_ids`
/// grows by the new ids.
fn detach_now(
    doc: &mut lh_core::Document,
    page_idx: usize,
    node: &Node,
    used_ids: &mut HashSet<String>,
    changed_ids: &mut Vec<Id>,
) -> CommandResult<()> {
    let instance_id = &node.id;
    // Under a pinned library an instance shows the components of that version, and so do its layers.
    let pinned = lh_core::library::resolve_pinned_library(doc).0.then(|| {
        let mut seen = doc.clone();
        seen.components = lh_core::component_sets::components_in_use(doc);
        seen
    });
    let detached = build_detached_subtree(pinned.as_ref().unwrap_or(doc), node, used_ids)
        .map_err(|msg| CommandError::Validation(ValidationError::InvalidFormat(msg)))?;
    let page = &mut doc.manifest.pages[page_idx];
    if let Some(slot) = page.nodes.iter_mut().find(|n| &n.id == instance_id) {
        *slot = detached.root;
    }
    changed_ids.push(instance_id.clone());
    // The content leaves the instance: what was in a slot frame goes into the copy of the frame.
    for (id, parent) in detached.content {
        if let Some(layer) = page.nodes.iter_mut().find(|n| n.id == id) {
            if &parent != instance_id {
                changed_ids.push(id);
            }
            layer.parent_id = Some(parent);
            layer.slot = None;
        }
    }
    for child in detached.children {
        changed_ids.push(child.id.clone());
        used_ids.insert(child.id.as_str().to_string());
        page.nodes.push(child);
    }
    Ok(())
}

/// The layers of a page from `root` down, itself first.
fn page_layers_under<'a>(layers: &HashMap<&str, &'a Node>, root: &'a Node) -> Vec<&'a Node> {
    let mut out = vec![root];
    let mut at = 0;
    while at < out.len() {
        let node = out[at];
        out.extend(
            node.children
                .iter()
                .filter_map(|child| layers.get(child.as_str()).copied()),
        );
        at += 1;
    }
    out
}

/// C029: detaches an instance and every instance inside it. A locked instance of the page refuses
/// it all, and so does a result over the limit, before anything changes. A layer the component has
/// locked comes out detached and locked.
fn detach_everything_in_doc(
    doc: &mut lh_core::Document,
    instance_id: &Id,
    changed_ids: &mut Vec<Id>,
    batch_deleted: &HashSet<String>,
) -> CommandResult<()> {
    let container = find_node_container(doc, instance_id);
    if let Some(Container::Page(page_idx)) = container {
        let layers: HashMap<&str, &Node> = doc.manifest.pages[page_idx]
            .nodes
            .iter()
            .map(|node| (node.id.as_str(), node))
            .collect();
        if let Some(root) = layers
            .get(instance_id.as_str())
            .copied()
            .filter(|node| node.kind == NodeKind::Instance)
        {
            for inside in page_layers_under(&layers, root) {
                if inside.kind == NodeKind::Instance {
                    ensure_unlocked(doc, Container::Page(page_idx), &inside.id)?;
                }
            }
            let count = lh_core::detach_size::detached_layer_count(
                &lh_core::component_sets::components_in_use(doc),
                &layers,
                root,
            );
            let limit = lh_core::detach_size::MAX_DETACHED_LAYERS;
            if count > limit {
                return Err(CommandError::Validation(ValidationError::InvalidFormat(
                    format!(
                        "detaching everything inside instance {instance_id} makes more than {limit} layers"
                    ),
                )));
            }
        }
    }
    detach_instance_in_doc(doc, instance_id, changed_ids, batch_deleted)?;
    let Some(Container::Page(page_idx)) = container else {
        return Ok(());
    };
    let mut used_ids = collect_all_node_ids(doc);
    used_ids.extend(batch_deleted.iter().cloned());
    // Each round detaches the instances the round before brought out; a component cannot stand
    // inside itself.
    loop {
        let layers: HashMap<&str, &Node> = doc.manifest.pages[page_idx]
            .nodes
            .iter()
            .map(|node| (node.id.as_str(), node))
            .collect();
        let Some(root) = layers.get(instance_id.as_str()).copied() else {
            return Ok(());
        };
        let inside: Vec<Id> = page_layers_under(&layers, root)
            .iter()
            .filter(|node| node.kind == NodeKind::Instance)
            .map(|node| node.id.clone())
            .collect();
        if inside.is_empty() {
            return Ok(());
        }
        for id in inside {
            // A round may have moved or replaced it: take it as the page has it now.
            let Some(node) = doc.manifest.pages[page_idx]
                .nodes
                .iter()
                .find(|node| node.id == id && node.kind == NodeKind::Instance)
                .cloned()
            else {
                continue;
            };
            detach_now(doc, page_idx, &node, &mut used_ids, changed_ids)?;
        }
    }
}

/// A side that is no longer the instance's own takes the size and the mode of its component again.
fn follow_size_again(
    doc: &mut lh_core::Document,
    container: Container,
    id: &Id,
    owned: [bool; 2],
    patch: &NodePatch,
) -> CommandResult<()> {
    let Some(node) = find_node_in_container(doc, container, id) else {
        return Ok(());
    };
    let given = [
        owned[0] && !lh_core::own_size::owns_side(node, 0),
        owned[1] && !lh_core::own_size::owns_side(node, 1),
    ];
    if !given[0] && !given[1] {
        return Ok(());
    }
    let components = lh_core::component_sets::components_in_use(doc);
    let Some(root) = components
        .iter()
        .find(|component| Some(&component.id) == node.component_ref.as_ref())
        .and_then(|component| {
            component
                .nodes
                .iter()
                .find(|node| node.id == component.root_node_id)
        })
    else {
        return Ok(());
    };
    // As it is seen where the instance stands: a variable of the component may give the size.
    let parent = node
        .parent_id
        .as_ref()
        .and_then(|parent| find_node_in_container(doc, container, parent));
    let page = match container {
        Container::Page(index) => doc.manifest.pages.get(index),
        _ => None,
    };
    let placed = lh_core::modes::standing_in(doc, root, parent.or(Some(node)), page);
    let theme = lh_core::effective_artwork_theme(doc);
    let seen = lh_core::bound_node(doc, &placed, theme, &mut lh_core::ResolvedValues::new());
    let (seen, modes) = (seen.geometry, root.size_mode);
    let Some(node) = find_node_in_container_mut(doc, container, id) else {
        return Ok(());
    };
    if patch.geometry.is_none() {
        if given[0] {
            node.geometry.width = seen.width;
        }
        if given[1] {
            node.geometry.height = seen.height;
        }
    }
    // Taking the free room of the frame is the place's matter, not a size of the instance's own.
    if patch.size_mode.is_none() {
        if given[0] && node.size_mode.0 != SizeMode::Fill {
            node.size_mode.0 = modes.0;
        }
        if given[1] && node.size_mode.1 != SizeMode::Fill {
            node.size_mode.1 = modes.1;
        }
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum WriteProbe {
    Off,
    /// Return an error at `phase` without publishing the destination. The process stays alive.
    Abort {
        phase: String,
    },
    /// Block at `phase` so an external signal can end the process before rename.
    Hold {
        phase: String,
        marker: Option<String>,
    },
}

fn probe_from_env() -> WriteProbe {
    let Ok(spec) = std::env::var("LH_DURABILITY_PROBE") else {
        return WriteProbe::Off;
    };
    let Some((mode, phase)) = spec.split_once(':') else {
        return WriteProbe::Off;
    };
    if phase.is_empty() {
        return WriteProbe::Off;
    }
    match mode {
        "abort" => WriteProbe::Abort {
            phase: phase.to_string(),
        },
        "hold" => WriteProbe::Hold {
            phase: phase.to_string(),
            marker: std::env::var("LH_DURABILITY_HOLD_MARKER").ok(),
        },
        _ => WriteProbe::Off,
    }
}

fn durability_probe_io(probe: &WriteProbe, phase: &str) -> std::io::Result<()> {
    match probe {
        WriteProbe::Abort { phase: at } if at == phase => Err(std::io::Error::new(
            std::io::ErrorKind::Other,
            format!("injected abort at {phase}"),
        )),
        WriteProbe::Hold { phase: at, marker } if at == phase => {
            if let Some(path) = marker {
                let _ = fs::write(path, phase);
            }
            let started = std::time::Instant::now();
            while started.elapsed() < std::time::Duration::from_secs(10) {
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            Err(std::io::Error::new(
                std::io::ErrorKind::Other,
                format!("durability hold expired at {phase}"),
            ))
        }
        _ => Ok(()),
    }
}

/// Serialize document to disk atomically (unique temp file, sync, then rename) after strict validation.
///
/// The published bytes are [`lh_core::to_json`] (canonical compact JSON), not a pretty-printed
/// encoding. `LH_DURABILITY_PROBE=abort:<phase>` returns before rename and leaves the previous
/// file in place (injected abort: the process continues). `LH_DURABILITY_PROBE=hold:<phase>`
/// blocks before rename so another process can deliver a real signal. Phases are
/// `after_create`, `after_write`, `after_sync`, and `before_rename`.
pub fn write_document_atomic<P: AsRef<Path>>(
    path: P,
    document: &lh_core::Document,
) -> CommandResult<()> {
    write_document_atomic_probed(path, document, probe_from_env())
}

fn write_document_atomic_probed<P: AsRef<Path>>(
    path: P,
    document: &lh_core::Document,
    probe: WriteProbe,
) -> CommandResult<()> {
    validate_strict(document).map_err(CommandError::Validation)?;
    let json = lh_core::to_json(document).map_err(|e| CommandError::Io(e.to_string()))?;
    let path = path.as_ref();
    if path.file_name().is_none() {
        return Err(CommandError::Io(format!(
            "invalid document path: {}",
            path.display()
        )));
    }
    let parent = match path.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };
    let temp = parent.join(format!(".lh-doc-{}.tmp", uuid::Uuid::new_v4()));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(|e| CommandError::Io(e.to_string()))?;
    let write_res = (|| -> std::io::Result<()> {
        durability_probe_io(&probe, "after_create")?;
        file.write_all(json.as_bytes())?;
        durability_probe_io(&probe, "after_write")?;
        file.sync_all()?;
        durability_probe_io(&probe, "after_sync")?;
        drop(file);
        durability_probe_io(&probe, "before_rename")?;
        fs::rename(&temp, path)?;
        if let Ok(dir) = fs::File::open(parent) {
            dir.sync_all()?;
        }
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = fs::remove_file(&temp);
        return Err(CommandError::Io(err.to_string()));
    }
    Ok(())
}

/// Read document from disk with strict graph validation.
///
/// Enforces [`MAX_DOCUMENT_BYTES`] on both metadata and bounded stream read,
/// parses JSON, and validates with [`validate_strict`].
/// Never silently repairs or ignores legacy/inconsistent graphs; callers needing explicit
/// migration or unambiguous repair should invoke [`lh_core::repair_legacy_json`] or
/// [`lh_core::migrate_json`] directly.
///
/// # Errors
/// Returns [`CommandError::Io`] when the path cannot be read and [`CommandError::Validation`]
/// when the file exceeds [`MAX_DOCUMENT_BYTES`] or [`validate_strict`] fails.
pub fn read_document<P: AsRef<Path>>(path: P) -> CommandResult<lh_core::Document> {
    let path = path.as_ref();
    let file = fs::File::open(path).map_err(|e| CommandError::Io(e.to_string()))?;
    if let Ok(meta) = file.metadata()
        && meta.len() > MAX_DOCUMENT_BYTES as u64
    {
        return Err(CommandError::Validation(ValidationError::Oversized(
            usize::try_from(meta.len()).unwrap_or(usize::MAX),
        )));
    }
    let mut bytes = Vec::new();
    file.take(MAX_DOCUMENT_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| CommandError::Io(e.to_string()))?;
    if bytes.len() > MAX_DOCUMENT_BYTES {
        return Err(CommandError::Validation(ValidationError::Oversized(
            bytes.len(),
        )));
    }
    let json = String::from_utf8(bytes).map_err(|e| CommandError::Io(e.to_string()))?;
    let document = from_json(&json).map_err(CommandError::Validation)?;
    validate_strict(&document).map_err(CommandError::Validation)?;
    Ok(document)
}

fn collect_target_ids(operations: &[Operation]) -> Vec<Id> {
    operations
        .iter()
        .filter_map(|op| match op {
            Operation::CreateNode { node, .. } => Some(node.id.clone()),
            Operation::CreateToken { token } => Some(token.id.clone()),
            Operation::CreateTokenCollection { collection } => Some(collection.id.clone()),
            Operation::CreateStyle { style } => Some(style.id.clone()),
            Operation::MoveTokens { ids, .. } => {
                ids.first().cloned().or_else(|| Id::parse("tokens").ok())
            }
            Operation::DefineBreakpoint { breakpoint }
            | Operation::UpdateBreakpoint { breakpoint } => Some(breakpoint.id.clone()),
            Operation::BindToken { node_id, .. } | Operation::BindItemToken { node_id, .. } => {
                Some(node_id.clone())
            }
            Operation::SetArtworkTheme { .. } => Id::parse("artwork-theme").ok(),
            Operation::AddGuide {
                page_id, node_id, ..
            }
            | Operation::UpdateGuide {
                page_id, node_id, ..
            }
            | Operation::RemoveGuide {
                page_id, node_id, ..
            } => Some(node_id.as_ref().unwrap_or(page_id).clone()),
            Operation::SetSite { .. }
            | Operation::PutSiteFile { .. }
            | Operation::DeleteSiteFile { .. } => Id::parse("site").ok(),
            Operation::SetPageWeb { id, .. } => Some(id.clone()),
            Operation::SetLanguage { page_id, .. } => {
                page_id.clone().or_else(|| Id::parse("language").ok())
            }
            Operation::CreatePage { id, .. }
            | Operation::RenamePage { id, .. }
            | Operation::DuplicatePage { id, .. }
            | Operation::MoveNodeToPage { id, .. }
            | Operation::SetPageCanvas { id, .. }
            | Operation::SetPageModes { id, .. }
            | Operation::UpdateStyle { id, .. }
            | Operation::DeleteStyle { id, .. }
            | Operation::UpdateExportArea { id, .. }
            | Operation::MoveStyle { id, .. }
            | Operation::UpdateNode { id, .. }
            | Operation::FormatText { id, .. }
            | Operation::SetTextRuns { id, .. }
            | Operation::FormatList { id, .. }
            | Operation::SwapIcon { id, .. }
            | Operation::SetIconStyle { id, .. }
            | Operation::MoveNode { id, .. }
            | Operation::DeleteNode { id }
            | Operation::SetLayout { id, .. }
            | Operation::SetStyle { id, .. }
            | Operation::SetGridSpan { id, .. }
            | Operation::SetGridCell { id, .. }
            | Operation::SetLayoutItem { id, .. }
            | Operation::SetPlacement { id, .. }
            | Operation::DeleteBreakpoint { id }
            | Operation::SetWidthOverride { id, .. }
            | Operation::ClearWidthOverride { id, .. }
            | Operation::UpdateToken { id, .. }
            | Operation::DeleteToken { id }
            | Operation::UpdateTokenCollection { id, .. }
            | Operation::DeleteTokenCollection { id, .. }
            | Operation::MoveTokenCollection { id, .. }
            | Operation::UpdateComponent { id, .. }
            | Operation::DeleteComponent { id, .. }
            | Operation::UpdateComponentSet { id, .. }
            | Operation::DeleteComponentSet { id, .. } => Some(id.clone()),
            Operation::CreateComponentSet { set } => Some(set.id.clone()),
            Operation::CreateComponent { component } => Some(component.id.clone()),
            Operation::CreateInstance { id, .. } => Some(id.clone()),
            Operation::SetOverride { instance_id, .. }
            | Operation::ResetOverride { instance_id, .. }
            | Operation::PushOverrides { instance_id, .. }
            | Operation::SetInstanceVariant { instance_id, .. }
            | Operation::DetachInstance { instance_id, .. } => Some(instance_id.clone()),
            Operation::PublishLibraryRelease { .. }
            | Operation::PinLibraryRelease { .. }
            | Operation::MigrateInstances { .. }
            | Operation::RecordCodeConsistency { .. } => Id::parse("library").ok(),
            Operation::AddProjectFont { .. }
            | Operation::RemoveProjectFont { .. }
            | Operation::SetProjectFontLicense { .. } => Id::parse("fonts").ok(),
            Operation::SetFallbackFonts(_) => Id::parse("fallback-fonts").ok(),
            Operation::SetAnimatedPictures { .. } => Id::parse("animated-pictures").ok(),
            Operation::SetExportPresets { .. } => Id::parse("export-presets").ok(),
        })
        .collect()
}

/// Links a layer removal took with it in this batch, by page id and then link id, apart from the ids
/// that are used up: a layer may be named like a link. Read by `DeletePrototypeLink`, from 0.6.0.
type BatchUnlinked = HashMap<String, HashSet<String>>;

fn note_unlinked(batch_unlinked: &mut BatchUnlinked, page_id: &str, link_id: &str) {
    batch_unlinked
        .entry(page_id.to_string())
        .or_default()
        .insert(link_id.to_string());
}

/// Takes a layer and all layers in it away; refused when one of them is locked.
fn remove_subtree(
    doc: &mut lh_core::Document,
    container: Container,
    id: &Id,
    changed_ids: &mut Vec<Id>,
    batch_deleted: &mut HashSet<String>,
    batch_unlinked: &mut BatchUnlinked,
) -> CommandResult<()> {
    let subtree_ids = collect_subtree_ids(doc, container, id);
    for sub_id in &subtree_ids {
        if let Some(sub_node) = find_node_in_container(doc, container, sub_id)
            && sub_node.locked
        {
            return Err(CommandError::Locked(sub_id.clone()));
        }
    }
    let parent_id = find_node_in_container(doc, container, id).and_then(|n| n.parent_id.clone());
    detach_from_parent_or_roots(doc, container, id, parent_id.as_ref());
    let subtree_set: HashSet<String> = subtree_ids.iter().map(|s| s.as_str().to_string()).collect();
    match container {
        Container::Page(p_idx) => {
            doc.manifest.pages[p_idx]
                .nodes
                .retain(|n| !subtree_set.contains(n.id.as_str()));
            let gone: std::collections::HashSet<&str> =
                subtree_set.iter().map(String::as_str).collect();
            leave_sections(&mut doc.manifest.pages[p_idx], &gone);
            unlink_removed(
                &mut doc.manifest.pages[p_idx],
                &gone,
                batch_deleted,
                batch_unlinked,
            );
        }
        Container::Component(c_idx) => {
            doc.components[c_idx]
                .nodes
                .retain(|n| !subtree_set.contains(n.id.as_str()));
        }
    }
    for deleted_id in subtree_ids {
        batch_deleted.insert(deleted_id.as_str().to_string());
        changed_ids.push(deleted_id);
    }
    Ok(())
}

/// A page without a start and without links keeps the bytes of a page that never had either.
fn drop_empty_prototype(page: &mut lh_core::Page) {
    if page
        .prototype
        .as_ref()
        .is_some_and(|p| p.start_frame_id.is_none() && p.links.is_empty())
    {
        page.prototype = None;
    }
}

/// No link is left without an end: the ones that start at, open or change a removed layer go with it,
/// and so does a start screen. A later command of the same step that removes such a link finds it done.
fn unlink_removed(
    page: &mut lh_core::Page,
    removed: &HashSet<&str>,
    batch_deleted: &mut HashSet<String>,
    batch_unlinked: &mut BatchUnlinked,
) {
    let Some(prototype) = page.prototype.as_mut() else {
        return;
    };
    let links_before = prototype.links.len();
    prototype.links.retain(|link| {
        let lost = removed.contains(link.source_node_id.as_str())
            || removed.contains(link.target_frame_id.as_str())
            || link
                .variant_change
                .as_ref()
                .is_some_and(|change| removed.contains(change.instance_node_id.as_str()));
        if lost {
            batch_deleted.insert(link.id.as_str().to_string());
            note_unlinked(batch_unlinked, page.id.as_str(), link.id.as_str());
        }
        !lost
    });
    let start_gone = prototype
        .start_frame_id
        .as_ref()
        .is_some_and(|start| removed.contains(start.as_str()));
    if start_gone {
        prototype.start_frame_id = None;
    }
    if start_gone || prototype.links.len() != links_before {
        drop_empty_prototype(page);
    }
}

/// Where the content of each instance goes on the component it moves to.
fn carry_migrated(
    doc: &lh_core::Document,
    instance_ids: &[Id],
    target: &Id,
) -> CommandResult<Vec<(usize, Vec<lh_core::slots::SlotRekey>)>> {
    let mut out = Vec::new();
    let Some(current) = doc.components.iter().find(|c| &c.id == target) else {
        return Ok(out);
    };
    for id in instance_ids {
        let Some(Container::Page(page)) = find_node_container(doc, id) else {
            continue;
        };
        let Some(node) = find_node_in_container(doc, Container::Page(page), id) else {
            continue;
        };
        if node.children.is_empty() {
            continue;
        }
        if slots_of(current).is_empty() {
            return Err(invalid_command(format!(
                "Cannot migrate instance {id} with slot content to component {target}, which declares no slots"
            )));
        }
        let Some(from) = node
            .component_ref
            .as_ref()
            .and_then(|id| slot_component(doc, id))
        else {
            continue;
        };
        let content: Vec<&Node> = node
            .children
            .iter()
            .filter_map(|child| find_node_in_container(doc, Container::Page(page), child))
            .collect();
        let keys = carry_slot_content(
            from,
            slot_component(doc, target).unwrap_or(current),
            &content,
        )
        .map_err(|error| {
            invalid_command(format!(
                "Cannot migrate instance {id} to component {target}: {error}"
            ))
        })?;
        out.push((page, keys));
    }
    Ok(out)
}

fn not_an_instance() -> CommandError {
    invalid_command(
        "`slot` says where in an instance a layer goes, and the target is not an instance"
            .to_string(),
    )
}

/// `place_in_slot` for the instance `instance` of `container`, against what it holds now.
fn put_in_slot(
    doc: &lh_core::Document,
    container: Container,
    instance: &Node,
    added: &mut Node,
    asked: Option<&str>,
    stays: bool,
) -> CommandResult<()> {
    let existing: Vec<&Node> = container_nodes(doc, container)
        .iter()
        .filter(|node| node.id != added.id && instance.children.contains(&node.id))
        .collect();
    place_in_slot(doc, instance, &existing, added, asked, stays).map_err(invalid_command)
}

/// What a change of the slots of a component does to the content of its instances.
fn settle_slots(
    doc: &mut lh_core::Document,
    before: &Component,
    confirmed: bool,
    keep: bool,
    changed_ids: &mut Vec<Id>,
    batch_deleted: &mut HashSet<String>,
    batch_unlinked: &mut BatchUnlinked,
) -> CommandResult<()> {
    let places = plan_slot_settle(doc, before, confirmed, keep).map_err(invalid_command)?;
    for place in places {
        let nodes = match place.holder {
            Holder::Page(index) => &mut doc.manifest.pages[index].nodes,
            Holder::Component(index) => &mut doc.components[index].nodes,
        };
        apply_slot_keys(nodes, &place.keys);
        changed_ids.push(place.instance.clone());
        changed_ids.extend(place.moved.iter().cloned());
        changed_ids.extend(place.keys.iter().map(|(id, _)| id.clone()));
        if place.gone.is_empty() {
            continue;
        }
        let gone = place.gone.iter().flat_map(|slot| &slot.layers);
        // A lock keeps content where it is: under a locked instance it is neither removed nor moved.
        for layer in gone.clone() {
            if let Some(at) = find_node_container(doc, layer) {
                ensure_unlocked(doc, at, layer)?;
            }
        }
        if keep {
            keep_beside(doc, before, &place).map_err(invalid_command)?;
            changed_ids.extend(gone.cloned());
            continue;
        }
        for layer in gone {
            // It may be in a layer that went already.
            if let Some(at) = find_node_container(doc, layer) {
                remove_subtree(doc, at, layer, changed_ids, batch_deleted, batch_unlinked)?;
            }
        }
    }
    Ok(())
}

fn invalid_command(message: String) -> CommandError {
    CommandError::Validation(ValidationError::InvalidFormat(message))
}

fn collect_all_node_ids(doc: &lh_core::Document) -> HashSet<String> {
    let mut ids = HashSet::new();
    for page in &doc.manifest.pages {
        for node in &page.nodes {
            ids.insert(node.id.as_str().to_string());
        }
    }
    for comp in &doc.components {
        for node in &comp.nodes {
            ids.insert(node.id.as_str().to_string());
        }
    }
    ids
}

/// A layout as stored: a grid takes no negative gap, so switching to one sets a negative
/// gap or row_gap to 0, and a grid takes no `reverse`, so switching to one drops it.
fn stored_layout(mut layout: lh_core::Layout) -> lh_core::Layout {
    if let lh_core::Layout::Grid { gap, row_gap, .. } = &mut layout {
        *gap = (*gap).max(0.0);
        *row_gap = (*row_gap).max(0.0);
    }
    layout
}

const MAX_PAGE_NAME_LENGTH: usize = 80;

fn site_validation(message: String) -> CommandError {
    CommandError::Validation(ValidationError::InvalidFormat(message))
}

fn patch_record(
    patch: &serde_json::Value,
    context: &str,
) -> CommandResult<serde_json::Map<String, serde_json::Value>> {
    patch
        .as_object()
        .cloned()
        .ok_or_else(|| site_validation(format!("{context} must be an object")))
}

fn merge_patch(
    current: Option<&serde_json::Value>,
    patch: serde_json::Map<String, serde_json::Value>,
) -> serde_json::Map<String, serde_json::Value> {
    let mut merged = current
        .and_then(serde_json::Value::as_object)
        .cloned()
        .unwrap_or_default();
    for (key, value) in patch {
        if value.is_null() {
            merged.remove(&key);
        } else {
            merged.insert(key, value);
        }
    }
    merged
}

fn set_site(
    doc: &mut lh_core::Document,
    patch: &serde_json::Value,
    changed_ids: &mut Vec<Id>,
) -> CommandResult<()> {
    let patch = patch_record(patch, "SetSite.patch")?;
    for key in patch.keys() {
        if !matches!(key.as_str(), "url" | "icon" | "hidden") {
            return Err(site_validation(format!(
                "manifest.site.{key} is not a key of a site record"
            )));
        }
    }
    if let Some(url) = patch.get("url") {
        if !url.is_null() && url.as_str().is_none() {
            return Err(site_validation(
                "manifest.site.url must be a non-empty string".to_string(),
            ));
        }
    }
    if let Some(icon) = patch.get("icon") {
        if !icon.is_null() {
            if let Some(err) = lh_core::site_search::site_shape_error(
                &serde_json::json!({ "icon": icon }),
                "manifest.site",
            ) {
                return Err(site_validation(err));
            }
        }
    }
    if let Some(hidden) = patch.get("hidden") {
        if hidden != &serde_json::Value::Bool(true)
            && hidden != &serde_json::Value::Bool(false)
            && !hidden.is_null()
        {
            return Err(site_validation(
                "manifest.site.hidden is only true".to_string(),
            ));
        }
    }
    let mut merged = merge_patch(doc.manifest.site.as_ref(), patch);
    if merged.get("hidden") == Some(&serde_json::Value::Bool(false)) {
        merged.remove("hidden");
    }
    let merged_value = serde_json::Value::Object(merged);
    if let Some(err) = lh_core::site_search::site_shape_error(&merged_value, "manifest.site") {
        return Err(site_validation(err));
    }
    let had_url = doc
        .manifest
        .site
        .as_ref()
        .and_then(serde_json::Value::as_object)
        .is_some_and(|site| site.get("url").is_some_and(|url| !url.is_null()));
    // The first address fixes every page's file name, so a later rename does not move a published
    // page. The paths that are set are taken first; the assigned set must pass the same checks
    // SetPageWeb makes, before anything is written.
    let assigned = if !had_url
        && lh_core::site_search::normalized_site(&merged_value)
            .as_ref()
            .is_some_and(|site| site.get("url").is_some())
    {
        let paths = lh_core::site_search::assign_page_paths(&doc.manifest.pages);
        if let Some(err) = lh_core::site_search::page_paths_error(&paths, &doc.manifest.pages) {
            return Err(site_validation(err));
        }
        Some(paths)
    } else {
        None
    };
    doc.manifest.site = lh_core::site_search::normalized_site(&merged_value);
    if let Some(paths) = assigned {
        for (page, path) in doc.manifest.pages.iter_mut().zip(paths) {
            let mut web = page
                .web
                .as_ref()
                .and_then(serde_json::Value::as_object)
                .cloned()
                .unwrap_or_default();
            web.insert("path".to_string(), serde_json::Value::String(path));
            page.web = lh_core::site_search::normalized_page_web(&serde_json::Value::Object(web));
        }
    }
    changed_ids.push(Id::parse("site").unwrap_or_else(|_| doc.manifest.document_id.clone()));
    Ok(())
}

fn put_site_file(
    doc: &mut lh_core::Document,
    path: &str,
    text: &str,
    changed_ids: &mut Vec<Id>,
) -> CommandResult<()> {
    let path_val = serde_json::Value::String(path.to_string());
    if let Some(err) =
        lh_core::site_files::site_file_path_error(&path_val, "manifest.site.files.path")
    {
        return Err(site_validation(err));
    }
    let slugs = lh_core::site_search::assign_page_paths(&doc.manifest.pages);
    let lower = path.to_ascii_lowercase();
    let first = lower.split('/').next().unwrap_or_default();
    if let Some((index, _)) = slugs.iter().enumerate().find(|(_, slug)| {
        first == format!("{}.html", slug.to_ascii_lowercase())
            || first == format!("{}.css", slug.to_ascii_lowercase())
    }) {
        let page_name = &doc.manifest.pages[index].name;
        return Err(site_validation(format!(
            "manifest.site.files path '{path}' is used by page {page_name}"
        )));
    }
    let text_val = serde_json::Value::String(text.to_string());
    if let Some(err) =
        lh_core::site_files::site_file_text_error(&text_val, "manifest.site.files.text")
    {
        return Err(site_validation(err));
    }
    let clean_text = lh_core::site_files::without_leading_bom(text).to_string();
    let mut files: Vec<serde_json::Value> = doc
        .manifest
        .site
        .as_ref()
        .and_then(serde_json::Value::as_object)
        .and_then(|site| site.get("files"))
        .and_then(serde_json::Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter(|item| {
                    item.get("path")
                        .and_then(serde_json::Value::as_str)
                        .is_none_or(|p| !p.eq_ignore_ascii_case(path))
                })
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    files.push(serde_json::json!({ "path": path, "text": clean_text }));
    if files.len() > lh_core::site_files::MAX_SITE_FILES {
        return Err(site_validation(format!(
            "manifest.site.files can have at most {} files",
            lh_core::site_files::MAX_SITE_FILES
        )));
    }
    let paths: Vec<&str> = files
        .iter()
        .filter_map(|item| item.get("path").and_then(serde_json::Value::as_str))
        .collect();
    if let Some(err) = lh_core::site_files::site_file_folder_error(&paths, "manifest.site.files") {
        return Err(site_validation(err));
    }
    let total_bytes: usize = files
        .iter()
        .filter_map(|item| item.get("text").and_then(serde_json::Value::as_str))
        .map(str::len)
        .sum();
    if total_bytes > lh_core::site_files::MAX_SITE_FILES_TOTAL_BYTES {
        return Err(site_validation(format!(
            "manifest.site.files can have at most {} bytes in total",
            lh_core::site_files::MAX_SITE_FILES_TOTAL_BYTES
        )));
    }
    let mut site = doc
        .manifest
        .site
        .as_ref()
        .and_then(serde_json::Value::as_object)
        .cloned()
        .unwrap_or_default();
    if let Some(normalized) =
        lh_core::site_files::normalized_site_files(&serde_json::Value::Array(files))
    {
        site.insert("files".to_string(), serde_json::Value::Array(normalized));
    } else {
        site.remove("files");
    }
    doc.manifest.site = lh_core::site_search::normalized_site(&serde_json::Value::Object(site));
    changed_ids.push(Id::parse("site").unwrap_or_else(|_| doc.manifest.document_id.clone()));
    Ok(())
}

fn delete_site_file(
    doc: &mut lh_core::Document,
    path: &str,
    changed_ids: &mut Vec<Id>,
) -> CommandResult<()> {
    if path.is_empty() {
        return Err(site_validation(
            "manifest.site.files.path must be a non-empty string".to_string(),
        ));
    }
    let mut site = doc
        .manifest
        .site
        .as_ref()
        .and_then(serde_json::Value::as_object)
        .cloned()
        .unwrap_or_default();
    let existing = site
        .get("files")
        .and_then(serde_json::Value::as_array)
        .cloned()
        .unwrap_or_default();
    let found = existing.iter().any(|item| {
        item.get("path")
            .and_then(serde_json::Value::as_str)
            .is_some_and(|p| p.eq_ignore_ascii_case(path))
    });
    if !found {
        return Err(site_validation(format!(
            "manifest.site.files '{path}' not found"
        )));
    }
    let remaining: Vec<serde_json::Value> = existing
        .into_iter()
        .filter(|item| {
            item.get("path")
                .and_then(serde_json::Value::as_str)
                .is_none_or(|p| !p.eq_ignore_ascii_case(path))
        })
        .collect();
    if let Some(normalized) =
        lh_core::site_files::normalized_site_files(&serde_json::Value::Array(remaining))
    {
        site.insert("files".to_string(), serde_json::Value::Array(normalized));
    } else {
        site.remove("files");
    }
    doc.manifest.site = lh_core::site_search::normalized_site(&serde_json::Value::Object(site));
    changed_ids.push(Id::parse("site").unwrap_or_else(|_| doc.manifest.document_id.clone()));
    Ok(())
}

fn set_page_web(
    doc: &mut lh_core::Document,
    id: &Id,
    patch: &serde_json::Value,
    changed_ids: &mut Vec<Id>,
) -> CommandResult<()> {
    let patch = patch_record(patch, "SetPageWeb.patch")?;
    for key in patch.keys() {
        if !matches!(
            key.as_str(),
            "path" | "title" | "description" | "image" | "hidden"
        ) {
            return Err(site_validation(format!(
                "web.{key} is not a key of a page web record"
            )));
        }
    }
    let at = doc
        .manifest
        .pages
        .iter()
        .position(|page| &page.id == id)
        .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
    if let Some(path) = patch.get("path") {
        if !path.is_null() {
            if let Some(err) = lh_core::site_search::web_path_shape_error(path, "web.path") {
                return Err(site_validation(err));
            }
            let path = path.as_str().unwrap();
            if lh_core::site_search::reserved_web_path(path) {
                return Err(site_validation(format!(
                    "web.path '{path}' is a name the export writes itself"
                )));
            }
            if doc
                .manifest
                .pages
                .first()
                .is_some_and(|first| &first.id == id)
                && !path.eq_ignore_ascii_case("index")
            {
                return Err(site_validation(format!(
                    "web.path '{path}' is not 'index': the first page must use 'index'"
                )));
            }
            if path.eq_ignore_ascii_case("index")
                && doc
                    .manifest
                    .pages
                    .first()
                    .is_none_or(|first| &first.id != id)
            {
                return Err(site_validation(
                    "web.path 'index' belongs to the first page".to_string(),
                ));
            }
            let clash = doc.manifest.pages.iter().find(|page| {
                page.id != *id
                    && page
                        .web
                        .as_ref()
                        .and_then(serde_json::Value::as_object)
                        .is_some_and(|web| {
                            web.get("path")
                                .and_then(serde_json::Value::as_str)
                                .is_some_and(|other| other.eq_ignore_ascii_case(path))
                        })
            });
            if let Some(clash) = clash {
                return Err(site_validation(format!(
                    "web.path '{path}' is already used by page {}",
                    clash.name
                )));
            }
        }
    }
    if let Some(image) = patch.get("image") {
        if !image.is_null() {
            if let Some(err) = lh_core::site_search::page_web_shape_error(
                &serde_json::json!({ "image": image }),
                "web",
            ) {
                return Err(site_validation(err));
            }
            if let Some(node_id) = image.get("node_id").and_then(serde_json::Value::as_str) {
                let page_nodes: Vec<&lh_core::Node> = doc
                    .manifest
                    .pages
                    .iter()
                    .flat_map(|page| page.nodes.iter())
                    .collect();
                let Some(frame) = page_nodes.iter().find(|node| node.id.as_str() == node_id) else {
                    return Err(site_validation(format!(
                        "web.image.node_id '{node_id}' is not a frame of this document"
                    )));
                };
                if frame.kind != lh_core::NodeKind::Frame {
                    return Err(site_validation(format!(
                        "web.image.node_id '{node_id}' is not a frame of this document"
                    )));
                }
                let mut withheld = false;
                let mut current: Option<&lh_core::Node> = Some(frame);
                while let Some(node) = current {
                    withheld = matches!(
                        node.semantic_role.as_deref(),
                        Some("private") | Some("confidential")
                    );
                    if withheld {
                        break;
                    }
                    current = node.parent_id.as_ref().and_then(|parent| {
                        page_nodes
                            .iter()
                            .find(|candidate| &candidate.id == parent)
                            .copied()
                    });
                }
                if withheld {
                    return Err(site_validation("web.image.node_id is withheld".to_string()));
                }
            }
        }
    }
    if let Some(hidden) = patch.get("hidden") {
        if hidden != &serde_json::Value::Bool(true)
            && hidden != &serde_json::Value::Bool(false)
            && !hidden.is_null()
        {
            return Err(site_validation("web.hidden is only true".to_string()));
        }
    }
    let mut merged = merge_patch(doc.manifest.pages[at].web.as_ref(), patch);
    if merged.get("hidden") == Some(&serde_json::Value::Bool(false)) {
        merged.remove("hidden");
    }
    let merged_value = serde_json::Value::Object(merged);
    if let Some(err) = lh_core::site_search::page_web_shape_error(&merged_value, "web") {
        return Err(site_validation(err));
    }
    doc.manifest.pages[at].web = lh_core::site_search::normalized_page_web(&merged_value);
    changed_ids.push(id.clone());
    Ok(())
}

fn validate_page_name(name: &str) -> CommandResult<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(CommandError::Validation(ValidationError::InvalidFormat(
            "Page name cannot be empty".to_string(),
        )));
    }
    if trimmed.encode_utf16().count() > MAX_PAGE_NAME_LENGTH {
        return Err(CommandError::Validation(ValidationError::InvalidFormat(
            format!("Page name cannot exceed {MAX_PAGE_NAME_LENGTH} characters"),
        )));
    }
    Ok(trimmed.to_string())
}

fn collect_nodes_map(doc: &lh_core::Document) -> BTreeMap<Id, &Node> {
    let mut map = BTreeMap::new();
    for page in &doc.manifest.pages {
        for node in &page.nodes {
            map.insert(node.id.clone(), node);
        }
    }
    for comp in &doc.components {
        for node in &comp.nodes {
            map.insert(node.id.clone(), node);
        }
    }
    map
}

fn compute_preview_diff(prev: &lh_core::Document, next: &lh_core::Document) -> PreviewDiff {
    let prev_map = collect_nodes_map(prev);
    let next_map = collect_nodes_map(next);
    let mut added_ids = Vec::new();
    let mut removed_ids = Vec::new();
    let mut modified_ids = Vec::new();

    // Compare page identity and name only. Node edits already appear through the node diff
    // and must not also report the containing page as modified.
    let prev_pages: BTreeMap<&Id, &lh_core::Page> = prev
        .manifest
        .pages
        .iter()
        .map(|page| (&page.id, page))
        .collect();
    let next_pages: BTreeMap<&Id, &lh_core::Page> = next
        .manifest
        .pages
        .iter()
        .map(|page| (&page.id, page))
        .collect();
    for (id, next_page) in &next_pages {
        match prev_pages.get(id) {
            None => added_ids.push((*id).clone()),
            Some(prev_page)
                if prev_page.name != next_page.name
                    || prev_page.canvas_color != next_page.canvas_color
                    || prev_page.language != next_page.language =>
            {
                modified_ids.push((*id).clone());
            }
            Some(_) => {}
        }
    }
    for id in prev_pages.keys() {
        if !next_pages.contains_key(id) {
            removed_ids.push((*id).clone());
        }
    }

    for (id, next_node) in &next_map {
        match prev_map.get(id) {
            None => added_ids.push(id.clone()),
            Some(prev_node) if prev_node != next_node => modified_ids.push(id.clone()),
            Some(_) => {}
        }
    }
    for id in prev_map.keys() {
        if !next_map.contains_key(id) {
            removed_ids.push(id.clone());
        }
    }
    let prev_tokens: BTreeMap<&Id, &Token> = prev.tokens.iter().map(|t| (&t.id, t)).collect();
    let next_tokens: BTreeMap<&Id, &Token> = next.tokens.iter().map(|t| (&t.id, t)).collect();
    for (id, next_tok) in &next_tokens {
        match prev_tokens.get(id) {
            None => added_ids.push((*id).clone()),
            Some(prev_tok) if prev_tok != next_tok => modified_ids.push((*id).clone()),
            Some(_) => {}
        }
    }
    for id in prev_tokens.keys() {
        if !next_tokens.contains_key(id) {
            removed_ids.push((*id).clone());
        }
    }
    let prev_sets: BTreeMap<&Id, &TokenCollection> =
        prev.token_collections.iter().map(|c| (&c.id, c)).collect();
    let next_sets: BTreeMap<&Id, &TokenCollection> =
        next.token_collections.iter().map(|c| (&c.id, c)).collect();
    for (id, next_set) in &next_sets {
        match prev_sets.get(id) {
            None => added_ids.push((*id).clone()),
            Some(prev_set) if prev_set != next_set => modified_ids.push((*id).clone()),
            Some(_) => {}
        }
    }
    for id in prev_sets.keys() {
        if !next_sets.contains_key(id) {
            removed_ids.push((*id).clone());
        }
    }
    // A new order of tokens or collections changes no entry of its own.
    let tokens_moved = !prev
        .tokens
        .iter()
        .map(|t| &t.id)
        .filter(|id| next_tokens.contains_key(id))
        .eq(next
            .tokens
            .iter()
            .map(|t| &t.id)
            .filter(|id| prev_tokens.contains_key(id)));
    let sets_moved = !prev
        .token_collections
        .iter()
        .map(|c| &c.id)
        .filter(|id| next_sets.contains_key(id))
        .eq(next
            .token_collections
            .iter()
            .map(|c| &c.id)
            .filter(|id| prev_sets.contains_key(id)));
    if tokens_moved
        || sets_moved
        || prev.manifest.artwork_theme != next.manifest.artwork_theme
        || prev.manifest.language != next.manifest.language
        || prev.manifest.breakpoints != next.manifest.breakpoints
    {
        modified_ids.push(next.manifest.document_id.clone());
    }
    let prev_comps: BTreeMap<&Id, &Component> =
        prev.components.iter().map(|c| (&c.id, c)).collect();
    let next_comps: BTreeMap<&Id, &Component> =
        next.components.iter().map(|c| (&c.id, c)).collect();
    for (id, next_comp) in &next_comps {
        match prev_comps.get(id) {
            None => added_ids.push((*id).clone()),
            Some(prev_comp) if prev_comp != next_comp => modified_ids.push((*id).clone()),
            Some(_) => {}
        }
    }
    for id in prev_comps.keys() {
        if !next_comps.contains_key(id) {
            removed_ids.push((*id).clone());
        }
    }

    let affected_instances = affected_instance_ids(prev, next);
    let mut dependency_counts = BTreeMap::new();
    if !affected_instances.is_empty() || prev.components != next.components {
        for comp in &next.components {
            let usage = component_usage(next, &comp.id);
            if !usage.instance_ids.is_empty() {
                dependency_counts.insert(comp.id.as_str().to_string(), usage.instance_ids.len());
            }
        }
    }

    PreviewDiff {
        added_ids,
        removed_ids,
        modified_ids,
        affected_instance_ids: affected_instances,
        dependency_counts,
    }
}

fn collection_at(doc: &lh_core::Document, id: &Id) -> CommandResult<usize> {
    doc.token_collections
        .iter()
        .position(|c| &c.id == id)
        .ok_or_else(|| CommandError::TokenNotFound(id.clone()))
}

fn move_tokens(doc: &mut lh_core::Document, ids: &[Id], before: Option<&Id>) -> CommandResult<()> {
    let known: HashSet<&str> = doc.tokens.iter().map(|t| t.id.as_str()).collect();
    if let Some(unknown) = ids
        .iter()
        .chain(before)
        .find(|id| !known.contains(id.as_str()))
    {
        return Err(CommandError::TokenNotFound(unknown.clone()));
    }
    let moving: HashSet<&str> = ids.iter().map(Id::as_str).collect();
    if moving.len() != ids.len() || before.is_some_and(|id| moving.contains(id.as_str())) {
        return Err(invalid_command(
            "A token is moved once, and not before itself".to_string(),
        ));
    }
    let mut taken: HashMap<String, Token> = HashMap::new();
    let mut rest = Vec::with_capacity(doc.tokens.len());
    for token in std::mem::take(&mut doc.tokens) {
        if moving.contains(token.id.as_str()) {
            taken.insert(token.id.as_str().to_string(), token);
        } else {
            rest.push(token);
        }
    }
    let at = before
        .and_then(|before| rest.iter().position(|t| &t.id == before))
        .unwrap_or(rest.len());
    let moved: Vec<Token> = ids
        .iter()
        .filter_map(|id| taken.remove(id.as_str()))
        .collect();
    rest.splice(at..at, moved);
    doc.tokens = rest;
    Ok(())
}

fn id_exists_in_document(doc: &lh_core::Document, id: &Id) -> bool {
    if doc.manifest.breakpoints.iter().any(|r| &r.id == id) {
        return true;
    }
    if &doc.manifest.document_id == id || &doc.manifest.project_id == id {
        return true;
    }
    if doc.manifest.pages.iter().any(|p| {
        &p.id == id
            || p.nodes.iter().any(|n| &n.id == id)
            || p.export_areas.iter().any(|area| &area.id == id)
    }) {
        return true;
    }
    if doc.tokens.iter().any(|t| &t.id == id)
        || doc.token_collections.iter().any(|c| &c.id == id)
        || doc.styles.iter().any(|s| &s.id == id)
    {
        return true;
    }
    if doc.component_sets.iter().any(|set| &set.id == id) {
        return true;
    }
    if doc
        .components
        .iter()
        .any(|c| &c.id == id || c.nodes.iter().any(|n| &n.id == id))
    {
        return true;
    }
    false
}

fn find_node_container(doc: &lh_core::Document, id: &Id) -> Option<Container> {
    for (p_idx, page) in doc.manifest.pages.iter().enumerate() {
        if page.nodes.iter().any(|n| &n.id == id) {
            return Some(Container::Page(p_idx));
        }
    }
    for (c_idx, comp) in doc.components.iter().enumerate() {
        if comp.nodes.iter().any(|n| &n.id == id) {
            return Some(Container::Component(c_idx));
        }
    }
    None
}

fn container_nodes(doc: &lh_core::Document, container: Container) -> &[Node] {
    match container {
        Container::Page(idx) => &doc.manifest.pages[idx].nodes,
        Container::Component(idx) => &doc.components[idx].nodes,
    }
}

fn find_node_in_container<'a>(
    doc: &'a lh_core::Document,
    container: Container,
    id: &Id,
) -> Option<&'a Node> {
    container_nodes(doc, container).iter().find(|n| &n.id == id)
}

fn find_node_in_container_mut<'a>(
    doc: &'a mut lh_core::Document,
    container: Container,
    id: &Id,
) -> Option<&'a mut Node> {
    let nodes = match container {
        Container::Page(idx) => &mut doc.manifest.pages[idx].nodes,
        Container::Component(idx) => &mut doc.components[idx].nodes,
    };
    nodes.iter_mut().find(|n| &n.id == id)
}

/// The guides an operation names: those of the page, or of one frame of it that may be changed. The id is that of
/// the owner.
fn guides_of<'a>(
    doc: &'a mut lh_core::Document,
    page_id: &Id,
    node_id: Option<&Id>,
) -> CommandResult<(&'a mut Vec<Guide>, Id)> {
    let index = doc
        .manifest
        .pages
        .iter()
        .position(|page| &page.id == page_id)
        .ok_or_else(|| CommandError::NodeNotFound(page_id.clone()))?;
    let Some(id) = node_id else {
        return Ok((&mut doc.manifest.pages[index].guides, page_id.clone()));
    };
    ensure_unlocked(doc, Container::Page(index), id)?;
    let frame = doc.manifest.pages[index]
        .nodes
        .iter_mut()
        .find(|node| &node.id == id)
        .ok_or_else(|| CommandError::NodeNotFound(id.clone()))?;
    if frame.kind != NodeKind::Frame {
        return Err(invalid_command("only frames have guides".to_string()));
    }
    Ok((&mut frame.guides, id.clone()))
}

fn apply_guide_operation(
    doc: &mut lh_core::Document,
    op: &Operation,
    changed_ids: &mut Vec<Id>,
) -> CommandResult<()> {
    let missing = |id: &Id| CommandError::NodeNotFound(id.clone());
    match op {
        Operation::AddGuide {
            page_id,
            node_id,
            guide,
        } => {
            let (guides, owner) = guides_of(doc, page_id, node_id.as_ref())?;
            guides.push(guide.clone());
            validate_guides(guides).map_err(CommandError::Validation)?;
            changed_ids.push(owner);
        }
        Operation::RemoveGuide {
            page_id,
            node_id,
            id,
        } => {
            let (guides, owner) = guides_of(doc, page_id, node_id.as_ref())?;
            let at = guides.iter().position(|g| &g.id == id);
            guides.remove(at.ok_or_else(|| missing(id))?);
            changed_ids.push(owner);
        }
        Operation::UpdateGuide {
            page_id,
            node_id,
            id,
            axis,
            position,
            locked,
            color,
            to,
        } => {
            let (guides, owner) = guides_of(doc, page_id, node_id.as_ref())?;
            let at = guides.iter().position(|g| &g.id == id);
            let at = at.ok_or_else(|| missing(id))?;
            let mut next = guides[at].clone();
            next.axis = axis.unwrap_or(next.axis);
            if let Some(position) = position {
                next.position = position.clone();
            }
            next.locked = locked.or(next.locked);
            next.color = color.unwrap_or(next.color);
            let moves = to.as_ref().filter(|to| to.as_ref() != node_id.as_ref());
            if let Some(to) = moves {
                guides.remove(at);
                changed_ids.push(owner);
                let (guides, owner) = guides_of(doc, page_id, to.as_ref())?;
                guides.push(next);
                validate_guides(guides).map_err(CommandError::Validation)?;
                changed_ids.push(owner);
            } else {
                guides[at] = next;
                validate_guides(guides).map_err(CommandError::Validation)?;
                changed_ids.push(owner);
            }
        }
        _ => {}
    }
    Ok(())
}

/// Takes layers that are no longer on the page out of its sections, as the TypeScript core does.
fn leave_sections(page: &mut lh_core::Page, gone: &HashSet<&str>) {
    for section in &mut page.sections {
        section.frame_ids.retain(|id| !gone.contains(id.as_str()));
    }
}

fn push_node_to_container(doc: &mut lh_core::Document, container: Container, node: Node) {
    match container {
        Container::Page(idx) => doc.manifest.pages[idx].nodes.push(node),
        Container::Component(idx) => doc.components[idx].nodes.push(node),
    }
}

fn ensure_unlocked(doc: &lh_core::Document, container: Container, id: &Id) -> CommandResult<()> {
    if let Some(node) = find_node_in_container(doc, container, id)
        && node.locked
    {
        return Err(CommandError::Locked(id.clone()));
    }
    ensure_ancestors_unlocked(doc, container, id)
}

fn ensure_ancestors_unlocked(
    doc: &lh_core::Document,
    container: Container,
    id: &Id,
) -> CommandResult<()> {
    let mut visited: HashSet<String> = HashSet::new();
    let mut current_parent =
        find_node_in_container(doc, container, id).and_then(|n| n.parent_id.clone());
    while let Some(pid) = current_parent {
        if !visited.insert(pid.as_str().to_string()) {
            break;
        }
        let Some(pnode) = find_node_in_container(doc, container, &pid) else {
            break;
        };
        if pnode.locked {
            return Err(CommandError::Locked(pid));
        }
        current_parent = pnode.parent_id.clone();
    }
    Ok(())
}

fn is_ancestor_in_container(
    doc: &lh_core::Document,
    container: Container,
    candidate_ancestor: &Id,
    node_id: &Id,
) -> bool {
    let mut visited: HashSet<String> = HashSet::new();
    let mut current = Some(node_id.clone());
    while let Some(cid) = current {
        if &cid == candidate_ancestor {
            return true;
        }
        if !visited.insert(cid.as_str().to_string()) {
            break;
        }
        current = find_node_in_container(doc, container, &cid).and_then(|n| n.parent_id.clone());
    }
    false
}

fn detach_from_parent_or_roots(
    doc: &mut lh_core::Document,
    container: Container,
    id: &Id,
    old_parent_id: Option<&Id>,
) {
    if let Some(old_pid) = old_parent_id {
        if let Some(parent) = find_node_in_container_mut(doc, container, old_pid) {
            parent.children.retain(|c| c != id);
        }
    } else if let Container::Page(p_idx) = container {
        doc.manifest.pages[p_idx]
            .ordered_root_ids
            .retain(|r| r != id);
    }
}

fn insert_child_at(
    doc: &mut lh_core::Document,
    container: Container,
    parent_id: &Id,
    child_id: Id,
    index: Option<usize>,
) {
    if let Some(parent) = find_node_in_container_mut(doc, container, parent_id) {
        parent.children.retain(|c| c != &child_id);
        let pos = index.map_or(parent.children.len(), |i| i.min(parent.children.len()));
        parent.children.insert(pos, child_id);
    }
}

fn collect_subtree_ids(doc: &lh_core::Document, container: Container, root_id: &Id) -> Vec<Id> {
    let mut result = Vec::new();
    let mut visited: HashSet<String> = HashSet::new();
    let mut stack = vec![root_id.clone()];
    while let Some(id) = stack.pop() {
        if !visited.insert(id.as_str().to_string()) {
            continue;
        }
        result.push(id.clone());
        if let Some(node) = find_node_in_container(doc, container, &id) {
            for child in node.children.iter().rev() {
                stack.push(child.clone());
            }
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use lh_core::{Alignment, Id, NodeKind, Padding, TokenKind, to_json};

    fn make_node(id: Id, kind: NodeKind, parent_id: Option<Id>) -> Node {
        Node {
            own_size: None,
            variant_tokens: std::collections::BTreeMap::new(),
            effect_style: None,
            style: None,
            modes_in_force: None,
            modes: Default::default(),
            id,
            kind,
            name: "node".to_string(),
            parent_id,
            children: vec![],
            visible: true,
            locked: false,
            geometry: Geometry {
                x: 0.0,
                y: 0.0,
                width: 10.0,
                height: 10.0,
                rotation: 0.0,
            },
            layout: Layout::None,
            size_mode: (SizeMode::Fixed, SizeMode::Fixed),
            min: (0.0, 0.0),
            max: (100.0, 100.0),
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
            grid_cell: None,
            stack_order: None,
            align_self: None,
            margin: None,
            keeps_space: None,
            size_rel: None,
            width_overrides: Vec::new(),
            opacity: None,
            clip_content: None,
            element: None,
            link: None,
            accessibility: None,
            icon: None,
            baseline_grid: None,
            layout_grids: Vec::new(),
            fill_color_opacity: None,
            slot: None,
            guides: Vec::new(),
            export_settings: None,
            shape: None,
        }
    }

    fn make_store() -> DocumentStore {
        let root = Id::new();
        let mut root_node = make_node(root.clone(), NodeKind::Rect, None);
        root_node.name = "r".to_string();
        let doc = lh_core::Document {
            styles: Default::default(),
            manifest: lh_core::Manifest {
                format_version: lh_core::FORMAT_VERSION,
                document_id: Id::new(),
                project_id: Id::new(),
                title: "Test".to_string(),
                created_at: "0".to_string(),
                updated_at: "0".to_string(),
                pages: vec![lh_core::Page {
                    modes: Default::default(),
                    id: Id::new(),
                    name: "Page 1".to_string(),
                    nodes: vec![root_node],
                    export_areas: Vec::new(),
                    prototype: None,
                    canvas_color: None,
                    language: None,
                    web: None,
                    ordered_root_ids: vec![root],
                    sections: Vec::new(),
                    guides: Vec::new(),
                }],
                active_branch: None,
                revision: 1,
                artwork_theme: None,
                breakpoints: Vec::new(),
                language: None,
                site: None,
            },
            tokens: vec![],
            components: vec![],
            library: None,
            quality_reviews: None,
            fonts: Vec::new(),
            script_fonts: None,
            animated_pictures: None,
            token_collections: Vec::new(),
            component_sets: Vec::new(),
            export_presets: None,
        };
        DocumentStore::new(doc).unwrap()
    }

    fn run(store: &mut DocumentStore, operation: serde_json::Value) -> CommandResult<ApplyResult> {
        let expected_revision = store.revision();
        store.apply_batch(&Batch {
            expected_revision,
            idempotency_key: None,
            operations: vec![serde_json::from_value(operation).unwrap()],
        })
    }

    #[test]
    fn lists_are_commands_with_undo() {
        use serde_json::json;
        let mut store = make_store();
        let root = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let mut node = store.current.manifest.pages[0].nodes[0].clone();
        node.id = Id::new();
        node.kind = NodeKind::Text;
        node.text = Some(lh_core::TextBody {
            characters: "a\nb\nc".to_string(),
            ..lh_core::TextBody::default()
        });
        let id = node.id.clone();
        run(&mut store, json!({"CreateNode": {"node": node}})).unwrap();
        let body = |store: &DocumentStore| {
            let nodes = &store.current.manifest.pages[0].nodes;
            let body = nodes.iter().find(|node| node.id == id).unwrap();
            serde_json::to_value(body.text.as_ref().unwrap()).unwrap()
        };
        let format = |from: usize, to: usize, list: serde_json::Value| json!({"FormatList": {"id": id, "from": from, "to": to, "list": list}});
        let write = |store: &DocumentStore, patch: serde_json::Value| {
            let mut text = body(store);
            for (key, value) in patch.as_object().unwrap() {
                text[key] = value.clone();
            }
            json!({"UpdateNode": {"id": id, "patch": {"text": text}}})
        };
        let bullets = json!([
            {"paragraph": 0, "kind": "bullet"},
            {"paragraph": 1, "kind": "bullet"},
            {"paragraph": 2, "kind": "bullet"}
        ]);

        run(&mut store, format(0, 3, json!({"kind": "bullet"}))).unwrap();
        assert_eq!(body(&store)["list_items"], bullets);
        store.undo().unwrap();
        assert!(body(&store).get("list_items").is_none());
        store.redo().unwrap();
        assert_eq!(body(&store)["list_items"], bullets);

        for refused in [
            format(0, 4, json!({})),
            format(1, 1, json!({})),
            format(0, 1, json!({"level": 9})),
            format(0, 1, json!({"colour": "x"})),
            json!({"FormatList": {"id": root, "from": 0, "to": 1, "list": {}}}),
        ] {
            assert!(run(&mut store, refused.clone()).is_err(), "{refused}");
        }

        // Changed characters move the items with them; an empty list removes them.
        let patch = write(&store, json!({"characters": "a\n\nb\nc"}));
        run(&mut store, patch).unwrap();
        assert_eq!(body(&store)["list_items"].as_array().unwrap().len(), 4);
        let patch = write(&store, json!({"list_items": []}));
        run(&mut store, patch).unwrap();
        assert!(body(&store).get("list_items").is_none());

        // Items given by a command are written only in their normal form.
        let patch = write(&store, json!({"list_items": [bullets[1], bullets[0]]}));
        assert!(run(&mut store, patch).is_err());
        let patch = write(&store, json!({"list_items": bullets}));
        run(&mut store, patch).unwrap();
        let patch = write(&store, json!({"characters": "x", "list_items": null}));
        run(&mut store, patch).unwrap();
        assert!(body(&store).get("list_items").is_none());

        // A text that stops being blocks closes its forced breaks.
        let patch = write(
            &store,
            json!({"characters": "a\u{2028}b", "list_items": [bullets[0]]}),
        );
        run(&mut store, patch).unwrap();
        run(&mut store, format(0, 1, serde_json::Value::Null)).unwrap();
        assert_eq!(body(&store)["characters"], json!("a\nb"));
        assert!(body(&store).get("list_items").is_none());
    }

    #[test]
    fn styles_of_a_part_of_a_text_are_commands_with_undo() {
        use serde_json::json;
        let mut store = make_store();
        let root = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        run(&mut store, json!({"UpdateNode": {"id": root, "patch": {}}})).unwrap();
        let mut node = store.current.manifest.pages[0].nodes[0].clone();
        node.id = Id::new();
        node.kind = NodeKind::Text;
        node.text = Some(lh_core::TextBody {
            characters: "one two three".to_string(),
            ..lh_core::TextBody::default()
        });
        let id = node.id.clone();
        run(&mut store, json!({"CreateNode": {"node": node}})).unwrap();
        let runs = |store: &DocumentStore| {
            let nodes = &store.current.manifest.pages[0].nodes;
            let body = nodes.iter().find(|node| node.id == id).unwrap();
            serde_json::to_value(&body.text.as_ref().unwrap().runs).unwrap()
        };
        let format = |start: u64, end: u64, format: serde_json::Value| json!({"FormatText": {"id": id, "start": start, "end": end, "format": format}});

        run(&mut store, format(4, 7, json!({"font_weight": 700}))).unwrap();
        assert_eq!(
            runs(&store),
            json!([{"start": 4, "end": 7, "font_weight": 700}])
        );
        store.undo().unwrap();
        assert_eq!(runs(&store), json!([]));
        store.redo().unwrap();

        // No face is slanted, a selection stays inside the text, a link is checked.
        for refused in [
            format(0, 3, json!({"italic": true})),
            format(0, 3, json!({"font_family": "Nowhere"})),
            format(0, 99, json!({"underline": true})),
            format(3, 3, json!({"underline": true})),
            format(0, 3, json!({"link": "javascript:alert(1)"})),
            format(0, 3, json!({"glow": true})),
            json!({"SetTextRuns": {"id": id, "runs": [
                {"start": 0, "end": 5, "underline": true},
                {"start": 3, "end": 8, "strikethrough": true}
            ]}}),
            json!({"FormatText": {"id": root, "start": 0, "end": 1, "format": {"underline": true}}}),
        ] {
            assert!(run(&mut store, refused.clone()).is_err(), "{refused}");
        }

        // Changed characters move the ranges with them.
        let patch = json!({"text": {
            "characters": "Now one two three", "font_size": 16.0, "font_id": "inter-regular-4.0"
        }});
        run(
            &mut store,
            json!({"UpdateNode": {"id": id, "patch": patch}}),
        )
        .unwrap();
        assert_eq!(
            runs(&store),
            json!([{"start": 8, "end": 11, "font_weight": 700}])
        );
        let cleared = json!({"text": {
            "characters": "Now one two three", "font_size": 16.0, "font_id": "inter-regular-4.0",
            "runs": []
        }});
        run(
            &mut store,
            json!({"UpdateNode": {"id": id, "patch": cleared}}),
        )
        .unwrap();
        assert_eq!(runs(&store), json!([]));
        run(
            &mut store,
            json!({"SetTextRuns": {"id": id, "runs": [{"start": 0, "end": 3, "underline": true}]}}),
        )
        .unwrap();
        run(&mut store, format(0, 3, json!({"underline": false}))).unwrap();
        assert_eq!(runs(&store), json!([]));
    }

    #[test]
    fn breakpoints_and_width_overrides_are_single_undoable_revisions() {
        let mut store = make_store();
        let root = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let range = |id: &str, min: f32, max: Option<f32>| {
            serde_json::json!({"DefineBreakpoint": {"breakpoint":
                {"id": id, "name": id, "min_width": min, "max_width": max}}})
        };
        run(&mut store, range("desktop", 768.0, None)).unwrap();
        run(&mut store, range("phone", 0.0, Some(768.0))).unwrap();
        assert_eq!(store.current.manifest.breakpoints[0].id.as_str(), "phone");
        let overlap = run(&mut store, range("tablet", 700.0, Some(900.0))).unwrap_err();
        let message = format!("{overlap:?}");
        assert!(message.contains("BREAKPOINT_RANGE_OVERLAP"), "{message}");
        assert!(
            message.contains("phone") && message.contains("tablet"),
            "{message}"
        );

        run(
            &mut store,
            serde_json::json!({"SetWidthOverride": {
            "id": root.as_str(), "range_ids": ["phone", "desktop"], "set": {"visible": false}}}),
        )
        .unwrap();
        run(
            &mut store,
            serde_json::json!({"SetWidthOverride": {
            "id": root.as_str(), "range_ids": ["phone"], "set": {"size": {"width": 12.0}}}}),
        )
        .unwrap();
        let overrides = |store: &DocumentStore| {
            serde_json::to_value(&store.current.manifest.pages[0].nodes[0].width_overrides).unwrap()
        };
        assert_eq!(overrides(&store).as_array().unwrap().len(), 2);
        run(
            &mut store,
            serde_json::json!({"ClearWidthOverride": {
            "id": root.as_str(), "range_ids": ["phone"], "properties": ["size"]}}),
        )
        .unwrap();
        assert_eq!(overrides(&store).as_array().unwrap().len(), 1);

        let before = overrides(&store);
        let revision = store.revision();
        run(
            &mut store,
            serde_json::json!({"DeleteBreakpoint": {"id": "phone"}}),
        )
        .unwrap();
        assert_eq!(store.revision(), revision + 1);
        assert_eq!(
            overrides(&store),
            serde_json::json!([{"range_ids": ["desktop"], "set": {"visible": false}}])
        );
        store.undo().unwrap();
        assert_eq!(overrides(&store), before);
        assert_eq!(store.current.manifest.breakpoints.len(), 2);

        assert!(
            run(
                &mut store,
                serde_json::json!({"SetWidthOverride": {
            "id": root.as_str(), "range_ids": ["nope"], "set": {"visible": true}}})
            )
            .is_err()
        );
        // A root cannot be anchored, not even in one range.
        assert!(
            run(
                &mut store,
                serde_json::json!({"SetWidthOverride": {
            "id": root.as_str(), "range_ids": ["phone"], "set": {"placement":
                {"x": {"kind": "start", "offset": 0.0}, "y": {"kind": "start", "offset": 0.0}}}}})
            )
            .is_err()
        );
    }

    #[test]
    fn set_placement_pins_a_child_and_follows_size_modes() {
        let mut store = make_store();
        let root = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let child = Id::new();
        let node = make_node(child.clone(), NodeKind::Rect, Some(root));
        run(
            &mut store,
            serde_json::json!({"CreateNode": {"node": node}}),
        )
        .unwrap();
        run(
            &mut store,
            serde_json::json!({"SetPlacement": {
            "id": child.as_str(),
            "placement": {"x": {"kind": "stretch", "start": 1.0, "end": 2.0},
                          "y": {"kind": "end", "offset": 3.0}},
            "position": {"x": 5.0, "y": 6.0}}}),
        )
        .unwrap();
        let pinned = find_node(&store, &child);
        assert_eq!(pinned.size_mode, (SizeMode::Fill, SizeMode::Fixed));
        assert_eq!((pinned.geometry.x, pinned.geometry.y), (5.0, 6.0));
        run(
            &mut store,
            serde_json::json!({"SetPlacement": {"id": child.as_str(), "placement": null}}),
        )
        .unwrap();
        assert!(find_node(&store, &child).placement.is_none());
    }

    fn find_node(store: &DocumentStore, id: &Id) -> Node {
        store.current.manifest.pages[0]
            .nodes
            .iter()
            .find(|node| &node.id == id)
            .cloned()
            .unwrap()
    }

    fn row_store(child_kind: NodeKind) -> (DocumentStore, Id, Id) {
        let mut store = make_store();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let child_id = Id::new();
        let mut root = make_node(root_id.clone(), NodeKind::Frame, None);
        root.layout = Layout::Row {
            reverse: None,
            stacking: None,
            gap: 8.0,
            padding: Padding::default(),
            align: Alignment::Start,
            distribute: None,
            baseline: false,
            strokes_take_space: false,
        };
        root.children = vec![child_id.clone()];
        let mut child = make_node(child_id.clone(), child_kind, Some(root_id.clone()));
        store.current.manifest.pages[0].nodes[0] = root;
        store.current.manifest.pages[0].nodes.push(child);
        (store, root_id, child_id)
    }

    fn set_size_rel(
        store: &mut DocumentStore,
        id: &Id,
        value: serde_json::Value,
    ) -> CommandResult<ApplyResult> {
        run(
            store,
            serde_json::json!({
                "SetLayoutItem": {
                    "id": id.as_str(),
                    "set": { "size_rel": value },
                },
            }),
        )
    }

    #[test]
    fn set_layout_item_size_rel_sets_and_clears() {
        use serde_json::json;
        let (mut store, root, child) = row_store(NodeKind::Rect);
        assert!(
            set_size_rel(
                &mut store,
                &child,
                json!({ "width": { "percent": 50.0, "of": "parent" } })
            )
            .is_ok()
        );
        assert_eq!(
            find_node(&store, &child).size_rel,
            Some(lh_core::layout_item::SizeRel {
                width: Some(lh_core::layout_item::SizeRelAxis {
                    percent: 50.0,
                    of: lh_core::layout_item::SizeRelOf::Parent
                }),
                height: None,
            })
        );
        assert!(set_size_rel(&mut store, &child, json!(null)).is_ok());
        assert_eq!(find_node(&store, &child).size_rel, None);
        // Taking it away is also possible where nothing could give one.
        assert!(set_size_rel(&mut store, &root, json!(null)).is_ok());
    }

    #[test]
    fn set_layout_item_size_rel_refuses_a_root_and_bad_percents() {
        use serde_json::json;
        let (mut store, root, child) = row_store(NodeKind::Rect);
        assert!(
            set_size_rel(
                &mut store,
                &root,
                json!({ "width": { "percent": 50.0, "of": "parent" } })
            )
            .is_err()
        );
        assert!(
            set_size_rel(
                &mut store,
                &child,
                json!({ "width": { "percent": 1001.0, "of": "parent" } })
            )
            .is_err()
        );
    }

    #[test]
    fn set_layout_item_size_rel_only_on_an_instance() {
        use serde_json::json;
        let (mut store, _root, child) = row_store(NodeKind::Instance);
        assert!(
            set_size_rel(
                &mut store,
                &child,
                json!({ "width": { "percent": 50.0, "of": "parent" } })
            )
            .is_ok()
        );
        assert!(
            run(
                &mut store,
                json!({ "SetLayoutItem": { "id": child.as_str(), "set": { "size_rel": { "width": { "percent": 50.0, "of": "parent" } }, "align_self": "center" } } }),
            )
            .is_err()
        );
    }

    #[test]
    fn apply_batch_increments_revision() {
        let mut store = make_store();
        let rev = store.revision();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let result = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::SetStyle {
                    id: root_id,
                    paint: Paint::Solid {
                        r: 1,
                        g: 2,
                        b: 3,
                        a: 4,
                    },
                }],
            })
            .unwrap();
        assert_eq!(result.revision, rev + 1);
        assert_eq!(store.revision(), rev + 1);
    }

    #[test]
    fn stale_expected_revision_conflicts() {
        let mut store = make_store();
        let rev = store.revision();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::SetStyle {
                    id: root_id.clone(),
                    paint: Paint::Solid {
                        r: 1,
                        g: 2,
                        b: 3,
                        a: 4,
                    },
                }],
            })
            .unwrap();
        let err = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::SetStyle {
                    id: root_id,
                    paint: Paint::Solid {
                        r: 9,
                        g: 9,
                        b: 9,
                        a: 9,
                    },
                }],
            })
            .unwrap_err();
        assert!(matches!(err, CommandError::RevisionConflict { .. }));
    }

    #[test]
    fn idempotent_replay_returns_cached_and_rejects_payload_mismatch() {
        let mut store = make_store();
        let rev = store.revision();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let key = "key-1".to_string();
        let first = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: Some(key.clone()),
                operations: vec![Operation::SetStyle {
                    id: root_id.clone(),
                    paint: Paint::Solid {
                        r: 1,
                        g: 2,
                        b: 3,
                        a: 4,
                    },
                }],
            })
            .unwrap();
        let replayed = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: Some(key.clone()),
                operations: vec![Operation::SetStyle {
                    id: root_id.clone(),
                    paint: Paint::Solid {
                        r: 1,
                        g: 2,
                        b: 3,
                        a: 4,
                    },
                }],
            })
            .unwrap();
        assert_eq!(replayed.revision, first.revision);
        assert_eq!(store.revision(), first.revision);

        // Same key + same expected_revision with DIFFERENT operations -> IdempotencyMismatch.
        let mismatch = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: Some(key.clone()),
                operations: vec![Operation::SetStyle {
                    id: root_id.clone(),
                    paint: Paint::Solid {
                        r: 5,
                        g: 5,
                        b: 5,
                        a: 5,
                    },
                }],
            })
            .unwrap_err();
        assert_eq!(mismatch, CommandError::IdempotencyMismatch);

        // Same key + current revision (reused key on new revision) -> IdempotencyMismatch.
        let reused_on_new_rev = store
            .apply_batch(&Batch {
                expected_revision: first.revision,
                idempotency_key: Some(key.clone()),
                operations: vec![Operation::SetStyle {
                    id: root_id.clone(),
                    paint: Paint::Solid {
                        r: 1,
                        g: 2,
                        b: 3,
                        a: 4,
                    },
                }],
            })
            .unwrap_err();
        assert_eq!(reused_on_new_rev, CommandError::IdempotencyMismatch);

        // Stale/wrong expected_revision != current -> RevisionConflict.
        let err = store
            .apply_batch(&Batch {
                expected_revision: rev + 2,
                idempotency_key: Some(key),
                operations: vec![Operation::SetStyle {
                    id: root_id,
                    paint: Paint::Solid {
                        r: 9,
                        g: 9,
                        b: 9,
                        a: 9,
                    },
                }],
            })
            .unwrap_err();
        assert!(matches!(err, CommandError::RevisionConflict { .. }));
    }

    #[test]
    fn undo_redo_publish_new_monotonic_revisions() {
        let mut store = make_store();
        let rev = store.revision();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let solid = Paint::Solid {
            r: 1,
            g: 2,
            b: 3,
            a: 4,
        };
        store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::SetStyle {
                    id: root_id.clone(),
                    paint: solid.clone(),
                }],
            })
            .unwrap();
        assert_eq!(store.revision(), rev + 1);
        assert_eq!(store.current.manifest.pages[0].nodes[0].paint, solid);

        let undone = store.undo().unwrap();
        assert_eq!(undone.revision, rev + 2);
        assert_eq!(undone.undo_ref, Some(rev));
        assert_eq!(undone.changed_ids, vec![root_id]);
        assert_eq!(store.revision(), rev + 2);
        assert_eq!(store.current.manifest.revision, rev + 2);
        assert_eq!(store.current.manifest.pages[0].nodes[0].paint, Paint::None);

        let redone = store.redo().unwrap();
        assert_eq!(redone.revision, rev + 3);
        assert_eq!(store.revision(), rev + 3);
        assert_eq!(store.current.manifest.revision, rev + 3);
        assert_eq!(store.current.manifest.pages[0].nodes[0].paint, solid);
    }

    #[test]
    fn undo_checked_detects_stale_revision_and_subsequent_conflict() {
        let mut store = make_store();
        let r1 = store.revision();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let res1 = store
            .apply_batch(&Batch {
                expected_revision: r1,
                idempotency_key: None,
                operations: vec![Operation::SetStyle {
                    id: root_id.clone(),
                    paint: Paint::Solid {
                        r: 1,
                        g: 0,
                        b: 0,
                        a: 255,
                    },
                }],
            })
            .unwrap();
        let res2 = store
            .apply_batch(&Batch {
                expected_revision: res1.revision,
                idempotency_key: None,
                operations: vec![Operation::SetStyle {
                    id: root_id,
                    paint: Paint::Solid {
                        r: 2,
                        g: 0,
                        b: 0,
                        a: 255,
                    },
                }],
            })
            .unwrap();

        // Trying to undo res1 (undo_ref = r1) after res2 already happened conflicts.
        let conflict = store
            .undo_checked(res2.revision, res1.undo_ref, &Actor::owner("owner"))
            .unwrap_err();
        assert!(matches!(conflict, CommandError::RevisionConflict { .. }));

        // Stale expected_revision conflicts.
        let stale = store
            .undo_checked(r1, res2.undo_ref, &Actor::owner("owner"))
            .unwrap_err();
        assert!(matches!(stale, CommandError::RevisionConflict { .. }));

        // Latest undo_ref with matching expected_revision succeeds as rev + 1.
        let ok_undo = store
            .undo_checked(res2.revision, res2.undo_ref, &Actor::owner("owner"))
            .unwrap();
        assert_eq!(ok_undo.revision, res2.revision + 1);
    }

    #[test]
    fn disk_roundtrip_and_strict_read_rejects_broken_graphs() {
        let mut store = make_store();
        let rev = store.revision();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::SetStyle {
                    id: root_id,
                    paint: Paint::Solid {
                        r: 1,
                        g: 2,
                        b: 3,
                        a: 4,
                    },
                }],
            })
            .unwrap();

        let path = std::env::temp_dir().join(format!("lh-cmd-test-{}.json", store.revision()));
        write_document_atomic(&path, &store.current).unwrap();
        let back = read_document(&path).unwrap();
        assert_eq!(back.manifest.revision, store.revision());
        let _ = fs::remove_file(&path);

        // Orphan / asymmetric graphs must be rejected by both write_document_atomic and read_document.
        let mut orphan_doc = store.current.clone();
        let orphan_id = Id::parse("orphan-cmd").unwrap();
        orphan_doc.manifest.pages[0]
            .nodes
            .push(make_node(orphan_id, NodeKind::Rect, None));
        assert!(matches!(
            write_document_atomic(&path, &orphan_doc),
            Err(CommandError::Validation(
                ValidationError::AmbiguousParentChild(_)
            ))
        ));

        let raw_orphan = to_json(&orphan_doc).unwrap();
        let orphan_path = std::env::temp_dir().join("lh-cmd-orphan-strict.json");
        fs::write(&orphan_path, raw_orphan).unwrap();
        let read_err = read_document(&orphan_path).unwrap_err();
        assert!(matches!(
            read_err,
            CommandError::Validation(ValidationError::AmbiguousParentChild(_))
        ));
        let _ = fs::remove_file(&orphan_path);
    }

    #[test]
    fn write_failure_reported_on_unwritable_path() {
        let store = make_store();
        let path = std::env::temp_dir().join("unwritable-dir").join("doc.json");
        let err = write_document_atomic(&path, &store.current).unwrap_err();
        assert!(matches!(err, CommandError::Io(_)));
    }

    #[test]
    fn injected_abort_before_rename_keeps_the_previous_snapshot_and_removes_the_temp() {
        let store = make_store();
        let dir = std::env::temp_dir().join(format!("lh-cmd-abort-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("doc.json");
        write_document_atomic(&path, &store.current).unwrap();
        let before = fs::read(&path).unwrap();

        let mut next = store.current.clone();
        next.manifest.revision = store.current.manifest.revision + 1;
        next.manifest.title = "should-not-publish".to_string();
        let err = write_document_atomic_probed(
            &path,
            &next,
            WriteProbe::Abort {
                phase: "before_rename".to_string(),
            },
        )
        .unwrap_err();
        assert!(
            matches!(err, CommandError::Io(ref message) if message.contains("injected abort")),
            "{err:?}"
        );
        assert_eq!(fs::read(&path).unwrap(), before);
        let temps: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name.contains(".tmp"))
            .collect();
        fs::remove_dir_all(&dir).unwrap();
        assert!(temps.is_empty(), "{temps:?}");
    }

    #[test]
    fn write_document_atomic_cleans_unique_temp_on_rename_failure() {
        let store = make_store();
        let dir = std::env::temp_dir().join(format!("lh-cmd-rename-fail-{}", uuid::Uuid::new_v4()));
        let target_dir = dir.join("doc.json");
        fs::create_dir_all(&target_dir).unwrap();

        let err = write_document_atomic(&target_dir, &store.current).unwrap_err();
        assert!(matches!(err, CommandError::Io(_)));

        let entries: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(entries, vec!["doc.json".to_string()]);
    }

    #[test]
    fn write_document_atomic_concurrent_writers_do_not_corrupt_or_leak_temps() {
        let store = make_store();
        let dir = std::env::temp_dir().join(format!("lh-cmd-concurrent-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("doc.json");

        std::thread::scope(|scope| {
            for idx in 0..4 {
                let mut doc = store.current.clone();
                doc.manifest.title = format!("writer-{idx}");
                let p = &path;
                scope.spawn(move || {
                    for _ in 0..5 {
                        write_document_atomic(p, &doc).unwrap();
                    }
                });
            }
        });

        let back = read_document(&path).unwrap();
        assert!(back.manifest.title.starts_with("writer-"));
        let entries: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(entries, vec!["doc.json".to_string()]);
    }

    #[test]
    fn read_document_enforces_hard_byte_limit() {
        let dir = std::env::temp_dir().join(format!("lh-cmd-limit-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("oversized.json");
        let file = fs::File::create(&path).unwrap();
        file.set_len((MAX_DOCUMENT_BYTES + 1) as u64).unwrap();
        drop(file);

        let err = read_document(&path).unwrap_err();
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(
            err,
            CommandError::Validation(ValidationError::Oversized(MAX_DOCUMENT_BYTES + 1))
        );
    }

    #[test]
    fn nothing_to_undo_on_empty_store() {
        let mut store = make_store();
        let err = store.undo().unwrap_err();
        assert!(matches!(err, CommandError::NothingToUndo));
    }

    #[test]
    fn nothing_to_redo_on_empty_store() {
        let mut store = make_store();
        let err = store.redo().unwrap_err();
        assert!(matches!(err, CommandError::NothingToRedo));
    }

    #[test]
    fn create_move_delete_maintain_strict_graph_and_deleted_id_tombstone() {
        let mut store = make_store();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let frame_a = Id::parse("frame-a").unwrap();
        let frame_b = Id::parse("frame-b").unwrap();
        let child = Id::parse("child").unwrap();

        // Create two root frames and a child under frame_a in one atomic batch.
        let r1 = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![
                    Operation::CreateNode {
                        node: make_node(frame_a.clone(), NodeKind::Frame, None),
                        page_id: None,
                    },
                    Operation::CreateNode {
                        node: make_node(frame_b.clone(), NodeKind::Frame, None),
                        page_id: None,
                    },
                    Operation::CreateNode {
                        node: make_node(child.clone(), NodeKind::Rect, Some(frame_a.clone())),
                        page_id: None,
                    },
                ],
            })
            .unwrap();
        assert_eq!(
            r1.changed_ids,
            vec![frame_a.clone(), frame_b.clone(), child.clone()]
        );
        assert!(validate_strict(&store.current).is_ok());

        // Duplicate ID on CreateNode must fail atomically.
        let dup_err = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::CreateNode {
                    node: make_node(child.clone(), NodeKind::Rect, None),
                    page_id: None,
                }],
            })
            .unwrap_err();
        assert!(matches!(
            dup_err,
            CommandError::Validation(ValidationError::DuplicateId(_))
        ));

        // Move child from frame_a to frame_b at index 0.
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::MoveNode {
                    id: child.clone(),
                    parent_id: Some(frame_b.clone()),
                    index: Some(0),
                    slot: None,
                }],
            })
            .unwrap();
        assert!(validate_strict(&store.current).is_ok());
        let page = &store.current.manifest.pages[0];
        let a_node = page.nodes.iter().find(|n| n.id == frame_a).unwrap();
        let b_node = page.nodes.iter().find(|n| n.id == frame_b).unwrap();
        let c_node = page.nodes.iter().find(|n| n.id == child).unwrap();
        assert!(a_node.children.is_empty());
        assert_eq!(b_node.children, vec![child.clone()]);
        assert_eq!(c_node.parent_id.as_ref(), Some(&frame_b));

        // Cycle move (frame_b into its descendant child) must fail without mutation.
        let cycle_err = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::MoveNode {
                    id: frame_b.clone(),
                    parent_id: Some(child.clone()),
                    index: None,
                    slot: None,
                }],
            })
            .unwrap_err();
        assert_eq!(
            cycle_err,
            CommandError::Validation(ValidationError::HierarchyCycle)
        );

        // Delete frame_b deletes the entire subtree (frame_b + child) cleanly.
        let del = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::DeleteNode {
                    id: frame_b.clone(),
                }],
            })
            .unwrap();
        assert!(validate_strict(&store.current).is_ok());
        assert_eq!(
            store.current.manifest.pages[0].ordered_root_ids,
            vec![root_id, frame_a]
        );
        assert!(del.changed_ids.contains(&frame_b));
        assert!(del.changed_ids.contains(&child));
        assert!(
            !store.current.manifest.pages[0]
                .nodes
                .iter()
                .any(|n| n.id == frame_b || n.id == child)
        );

        // Deleted ID cannot be silently reallocated via CreateNode.
        let realloc_err = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::CreateNode {
                    node: make_node(child.clone(), NodeKind::Rect, None),
                    page_id: None,
                }],
            })
            .unwrap_err();
        assert!(matches!(
            realloc_err,
            CommandError::Validation(ValidationError::DuplicateId(_))
        ));

        // Undo restores the deleted subtree with its original IDs at a new revision.
        let undone = store.undo().unwrap();
        assert_eq!(undone.revision, del.revision + 1);
        assert!(validate_strict(&store.current).is_ok());
        assert!(
            store.current.manifest.pages[0]
                .nodes
                .iter()
                .any(|n| n.id == frame_b)
        );
        assert!(
            store.current.manifest.pages[0]
                .nodes
                .iter()
                .any(|n| n.id == child)
        );
    }

    #[test]
    fn preview_batch_returns_diff_without_mutation() {
        let store = make_store();
        let rev = store.revision();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let new_id = Id::parse("preview-node").unwrap();

        let preview = store
            .preview_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::CreateNode {
                    node: make_node(new_id.clone(), NodeKind::Rect, Some(root_id.clone())),
                    page_id: None,
                }],
            })
            .unwrap();

        assert_eq!(preview.base_revision, rev);
        assert_eq!(preview.revision, rev + 1);
        assert!(preview.valid);
        assert_eq!(preview.changed_ids, vec![new_id.clone()]);
        assert_eq!(preview.diff.added_ids, vec![new_id]);
        assert_eq!(preview.diff.modified_ids, vec![root_id]);
        assert!(preview.diff.removed_ids.is_empty());
        assert_eq!(store.revision(), rev);
        assert_eq!(store.current.manifest.pages[0].nodes.len(), 1);
    }

    #[test]
    fn actor_permission_hook_and_locked_ancestor_protection() {
        let mut store = make_store();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let child_id = Id::parse("locked-child").unwrap();

        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::CreateNode {
                    node: make_node(child_id.clone(), NodeKind::Rect, Some(root_id.clone())),
                    page_id: None,
                }],
            })
            .unwrap();

        // Viewer can preview but cannot apply or undo.
        let viewer = Actor::viewer("viewer-1");
        let ops = vec![Operation::SetStyle {
            id: child_id.clone(),
            paint: Paint::Solid {
                r: 1,
                g: 2,
                b: 3,
                a: 255,
            },
        }];
        let batch = Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: ops.clone(),
        };
        assert!(store.preview_batch_with_actor(&batch, &viewer).is_ok());
        assert!(matches!(
            store.apply_batch_with_actor(&batch, &viewer, None),
            Err(CommandError::Forbidden(_))
        ));
        assert!(matches!(
            store.undo_with_actor(&viewer),
            Err(CommandError::Forbidden(_))
        ));

        // AI agent cannot apply without matching single-use approval, and cannot reuse it.
        let ai = Actor::ai_agent("ai-1");
        assert!(matches!(
            store.apply_batch_with_actor(&batch, &ai, None),
            Err(CommandError::Forbidden(_))
        ));
        let digest = operations_digest(&ops).unwrap();
        let approval = Approval {
            id: "appr-1".to_string(),
            actor_id: ai.id.clone(),
            expected_revision: store.revision(),
            operations_digest: digest,
            single_use: true,
        };
        store
            .apply_batch_with_actor(&batch, &ai, Some(&approval))
            .unwrap();

        let second_batch = Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: ops,
        };
        assert!(matches!(
            store.apply_batch_with_actor(&second_batch, &ai, Some(&approval)),
            Err(CommandError::Forbidden(_))
        ));

        // Lock root -> child mutation fails with Locked, unlock-only on root succeeds.
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::UpdateNode {
                    id: root_id.clone(),
                    patch: NodePatch {
                        own_size: None,
                        variant_tokens: None,
                        effect_style: None,
                        style: None,
                        modes: None,
                        name: None,
                        visible: None,
                        locked: Some(true),
                        geometry: None,
                        layout: None,
                        size_mode: None,
                        min: None,
                        max: None,
                        paint: None,
                        asset_ref: None,
                        component_ref: None,
                        semantic_role: None,
                        text: None,
                        overrides: None,
                        token_bindings: None,
                        variant: None,
                        surface: None,
                        opacity: None,
                        clip_content: None,
                        element: None,
                        link: None,
                        accessibility: None,
                        icon: None,
                        baseline_grid: None,
                        layout_grids: None,
                        fill_color_opacity: None,
                        export_settings: None,
                        shape: None,
                        stack_order: None,
                    },
                }],
            })
            .unwrap();

        let locked_err = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::SetStyle {
                    id: child_id,
                    paint: Paint::None,
                }],
            })
            .unwrap_err();
        assert_eq!(locked_err, CommandError::Locked(root_id.clone()));

        // Unlocking root succeeds.
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::UpdateNode {
                    id: root_id,
                    patch: NodePatch {
                        own_size: None,
                        variant_tokens: None,
                        effect_style: None,
                        style: None,
                        modes: None,
                        name: None,
                        visible: None,
                        locked: Some(false),
                        geometry: None,
                        layout: None,
                        size_mode: None,
                        min: None,
                        max: None,
                        paint: None,
                        asset_ref: None,
                        component_ref: None,
                        semantic_role: None,
                        text: None,
                        overrides: None,
                        token_bindings: None,
                        variant: None,
                        surface: None,
                        opacity: None,
                        clip_content: None,
                        element: None,
                        link: None,
                        accessibility: None,
                        icon: None,
                        baseline_grid: None,
                        layout_grids: None,
                        fill_color_opacity: None,
                        export_settings: None,
                        shape: None,
                        stack_order: None,
                    },
                }],
            })
            .unwrap();
    }

    #[test]
    fn token_alias_cycle_rejected() {
        let store = make_store();
        let a = Id::new();
        let b = Id::new();
        let mut doc = store.current.clone();
        doc.tokens = vec![
            lh_core::Token {
                mode_values: Default::default(),
                id: a.clone(),
                name: "A".to_string(),
                kind: TokenKind::Color,
                value: serde_json::json!({"r": 0, "g": 0, "b": 0, "a": 255}),
                alias: Some(b.clone()),
                modes: None,
                tier: None,
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
            lh_core::Token {
                mode_values: Default::default(),
                id: b,
                name: "B".to_string(),
                kind: TokenKind::Color,
                value: serde_json::json!({"r": 0, "g": 0, "b": 0, "a": 255}),
                alias: Some(a),
                modes: None,
                tier: None,
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
        ];
        let err = DocumentStore::new(doc).unwrap_err();
        assert!(matches!(err, CommandError::Validation(_)));
    }

    struct Xorshift64(u64);

    impl Xorshift64 {
        fn next_u64(&mut self) -> u64 {
            let mut x = self.0;
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            self.0 = x;
            x
        }

        fn range(&mut self, max: usize) -> usize {
            (self.next_u64() as usize) % max
        }
    }

    fn node_depth(doc: &lh_core::Document, id: &Id) -> usize {
        let mut depth = 0;
        let mut cur = Some(id.clone());
        while let Some(cid) = cur {
            let parent = doc.manifest.pages[0]
                .nodes
                .iter()
                .find(|n| n.id == cid)
                .and_then(|n| n.parent_id.clone());
            if parent.is_some() {
                depth += 1;
            }
            cur = parent;
        }
        depth
    }

    fn is_descendant(doc: &lh_core::Document, ancestor: &Id, candidate: &Id) -> bool {
        let mut cur = Some(candidate.clone());
        while let Some(cid) = cur {
            if &cid == ancestor {
                return true;
            }
            cur = doc.manifest.pages[0]
                .nodes
                .iter()
                .find(|n| n.id == cid)
                .and_then(|n| n.parent_id.clone());
        }
        false
    }

    fn subtree_max_depth(doc: &lh_core::Document, id: &Id) -> usize {
        let Some(node) = doc.manifest.pages[0].nodes.iter().find(|n| &n.id == id) else {
            return 0;
        };
        let mut max_child = 0;
        for c in &node.children {
            max_child = max_child.max(1 + subtree_max_depth(doc, c));
        }
        max_child
    }

    #[test]
    fn fuzz_valid_randomized_sequences_preserve_strict_invariants() {
        for seed in [0xA11CE_u64, 0xBEEF_CAFE_u64, 0xDEAD_BEEF_1234_u64] {
            let mut rng = Xorshift64(seed);
            let mut store = make_store();
            let mut seq = 0_u64;
            let mut cached_batches: Vec<Batch> = Vec::new();
            let mut last_rev = store.revision();

            for step in 0..150 {
                let nodes = store.current.manifest.pages[0].nodes.clone();
                let choice = rng.range(10);

                // Periodic undo/redo sequence
                if choice == 0 && step > 5 {
                    let mut undone_count = 0;
                    let target = 1 + rng.range(3);
                    for _ in 0..target {
                        let snap_before = to_json(&store.current).unwrap();
                        match store.undo() {
                            Ok(res) => {
                                assert_eq!(res.revision, last_rev + 1);
                                last_rev = res.revision;
                                assert!(validate_strict(&store.current).is_ok());
                                undone_count += 1;
                            }
                            Err(CommandError::NothingToUndo) => {
                                assert_eq!(to_json(&store.current).unwrap(), snap_before);
                                break;
                            }
                            Err(e) => panic!("seed {seed} step {step} unexpected undo error: {e}"),
                        }
                    }
                    for _ in 0..undone_count {
                        let res = store.redo().unwrap();
                        assert_eq!(res.revision, last_rev + 1);
                        last_rev = res.revision;
                        assert!(validate_strict(&store.current).is_ok());
                    }
                    continue;
                }

                // Periodic idempotency replay of a previously applied keyed batch
                if choice == 1 && !cached_batches.is_empty() {
                    let idx = rng.range(cached_batches.len());
                    let b = &cached_batches[idx];
                    let snap_before = to_json(&store.current).unwrap();
                    let replayed = store.apply_batch(b).unwrap();
                    assert_eq!(store.revision(), last_rev);
                    assert_eq!(to_json(&store.current).unwrap(), snap_before);
                    assert_eq!(replayed.revision, b.expected_revision + 1);
                    continue;
                }

                let mut ops = Vec::new();
                let op_count = 1 + rng.range(3);
                for _ in 0..op_count {
                    let cur_nodes = &store.current.manifest.pages[0].nodes;
                    match rng.range(6) {
                        0 | 1 => {
                            // CreateNode (root or under random node)
                            seq += 1;
                            let id = Id::parse(&format!("fz-{seed:x}-{seq}")).unwrap();
                            let parent_id = if !cur_nodes.is_empty() && rng.range(4) != 0 {
                                let p = &cur_nodes[rng.range(cur_nodes.len())];
                                if node_depth(&store.current, &p.id) + 1 < lh_core::MAX_NODE_DEPTH
                                    && !ops
                                        .iter()
                                        .any(|o| matches!(o, Operation::DeleteNode { .. }))
                                {
                                    Some(p.id.clone())
                                } else {
                                    None
                                }
                            } else {
                                None
                            };
                            let mut n = make_node(id, NodeKind::Frame, parent_id);
                            n.geometry.width = (10 + rng.range(200)) as f32;
                            n.geometry.height = (10 + rng.range(200)) as f32;
                            ops.push(Operation::CreateNode {
                                node: n,
                                page_id: None,
                            });
                        }
                        2 if !nodes.is_empty() => {
                            let target = &nodes[rng.range(nodes.len())];
                            ops.push(Operation::UpdateNode {
                                id: target.id.clone(),
                                patch: NodePatch {
                                    own_size: None,
                                    variant_tokens: None,
                                    effect_style: None,
                                    style: None,
                                    modes: None,
                                    name: Some(format!("n-{step}-{}", rng.range(100))),
                                    visible: Some(rng.range(2) == 0),
                                    locked: None,
                                    geometry: Some(Geometry {
                                        x: (rng.range(500) as f32) - 100.0,
                                        y: (rng.range(500) as f32) - 100.0,
                                        width: (1 + rng.range(300)) as f32,
                                        height: (1 + rng.range(300)) as f32,
                                        rotation: 0.0,
                                    }),
                                    layout: None,
                                    size_mode: None,
                                    min: None,
                                    max: None,
                                    paint: None,
                                    asset_ref: None,
                                    component_ref: None,
                                    semantic_role: None,
                                    text: None,
                                    overrides: None,
                                    token_bindings: None,
                                    variant: None,
                                    surface: None,
                                    opacity: None,
                                    clip_content: None,
                                    element: None,
                                    link: None,
                                    accessibility: None,
                                    icon: None,
                                    baseline_grid: None,
                                    layout_grids: None,
                                    fill_color_opacity: None,
                                    export_settings: None,
                                    shape: None,
                                    stack_order: None,
                                },
                            });
                        }
                        3 if !nodes.is_empty() => {
                            let target = &nodes[rng.range(nodes.len())];
                            ops.push(Operation::SetStyle {
                                id: target.id.clone(),
                                paint: Paint::Solid {
                                    r: rng.range(256) as u8,
                                    g: rng.range(256) as u8,
                                    b: rng.range(256) as u8,
                                    a: 255,
                                },
                            });
                        }
                        4 if ops.is_empty() && nodes.len() >= 2 => {
                            let target = &nodes[rng.range(nodes.len())];
                            let new_parent = if rng.range(3) == 0 {
                                None
                            } else {
                                let cand = &nodes[rng.range(nodes.len())];
                                let depth_ok = node_depth(&store.current, &cand.id)
                                    + 1
                                    + subtree_max_depth(&store.current, &target.id)
                                    <= lh_core::MAX_NODE_DEPTH;
                                if !is_descendant(&store.current, &target.id, &cand.id) && depth_ok
                                {
                                    Some(cand.id.clone())
                                } else {
                                    None
                                }
                            };
                            ops.push(Operation::MoveNode {
                                id: target.id.clone(),
                                parent_id: new_parent,
                                index: Some(rng.range(nodes.len() + 2)),
                                slot: None,
                            });
                        }
                        5 if ops.is_empty() && nodes.len() > 2 => {
                            let target = &nodes[rng.range(nodes.len())];
                            ops.push(Operation::DeleteNode {
                                id: target.id.clone(),
                            });
                            break;
                        }
                        _ => {
                            if !nodes.is_empty() {
                                let target = &nodes[rng.range(nodes.len())];
                                ops.push(Operation::SetLayout {
                                    id: target.id.clone(),
                                    layout: Layout::Row {
                                        reverse: None,
                                        stacking: None,
                                        baseline: false,
                                        strokes_take_space: false,
                                        gap: rng.range(20) as f32,
                                        padding: lh_core::Padding::default(),
                                        align: lh_core::Alignment::Start,
                                        distribute: None,
                                    },
                                });
                            }
                        }
                    }
                }

                if ops.is_empty() {
                    continue;
                }

                let key = if rng.range(3) == 0 {
                    Some(format!("idem-{seed:x}-{step}"))
                } else {
                    None
                };
                let batch = Batch {
                    expected_revision: store.revision(),
                    idempotency_key: key.clone(),
                    operations: ops,
                };

                let preview = store
                    .preview_batch(&batch)
                    .unwrap_or_else(|e| panic!("seed {seed} step {step} preview failed: {e}"));
                assert_eq!(preview.base_revision, last_rev);
                assert_eq!(preview.revision, last_rev + 1);
                assert_eq!(store.revision(), last_rev);

                let applied = store
                    .apply_batch(&batch)
                    .unwrap_or_else(|e| panic!("seed {seed} step {step} apply failed: {e}"));
                assert_eq!(applied.revision, preview.revision);
                assert_eq!(applied.changed_ids, preview.changed_ids);
                last_rev = applied.revision;

                assert!(validate_strict(&store.current).is_ok());
                let json = to_json(&store.current).unwrap();
                let roundtrip = from_json(&json).unwrap();
                assert!(validate_strict(&roundtrip).is_ok());

                if key.is_some() {
                    cached_batches.push(batch);
                }
            }
        }
    }

    #[test]
    fn fuzz_invalid_randomized_batches_rollback_atomically() {
        for seed in [0x1111_2222_u64, 0x3333_4444_u64, 0x5555_6666_u64] {
            let mut rng = Xorshift64(seed);
            let mut store = make_store();
            let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
            let frame_id = Id::parse("fz-frame").unwrap();
            let child_id = Id::parse("fz-child").unwrap();
            let locked_id = Id::parse("fz-locked").unwrap();
            let locked_child_id = Id::parse("fz-locked-child").unwrap();
            let deleted_id = Id::parse("fz-deleted").unwrap();

            let mut locked_node = make_node(locked_id.clone(), NodeKind::Frame, None);
            locked_node.locked = true;
            store
                .apply_batch(&Batch {
                    expected_revision: store.revision(),
                    idempotency_key: Some("seed-init".to_string()),
                    operations: vec![
                        Operation::CreateNode {
                            node: make_node(frame_id.clone(), NodeKind::Frame, None),
                            page_id: None,
                        },
                        Operation::CreateNode {
                            node: make_node(
                                child_id.clone(),
                                NodeKind::Rect,
                                Some(frame_id.clone()),
                            ),
                            page_id: None,
                        },
                        Operation::CreateNode {
                            node: locked_node,
                            page_id: None,
                        },
                        Operation::CreateNode {
                            node: make_node(
                                deleted_id.clone(),
                                NodeKind::Rect,
                                Some(frame_id.clone()),
                            ),
                            page_id: None,
                        },
                    ],
                })
                .unwrap();

            // Add a child under locked_node before locking, or create under unlocked then lock.
            store
                .apply_batch(&Batch {
                    expected_revision: store.revision(),
                    idempotency_key: None,
                    operations: vec![
                        Operation::DeleteNode {
                            id: deleted_id.clone(),
                        },
                        Operation::UpdateNode {
                            id: locked_id.clone(),
                            patch: NodePatch {
                                own_size: None,
                                variant_tokens: None,
                                effect_style: None,
                                style: None,
                                modes: None,
                                name: None,
                                visible: None,
                                locked: Some(false),
                                geometry: None,
                                layout: None,
                                size_mode: None,
                                min: None,
                                max: None,
                                paint: None,
                                asset_ref: None,
                                component_ref: None,
                                semantic_role: None,
                                text: None,
                                overrides: None,
                                token_bindings: None,
                                variant: None,
                                surface: None,
                                opacity: None,
                                clip_content: None,
                                element: None,
                                link: None,
                                accessibility: None,
                                icon: None,
                                baseline_grid: None,
                                layout_grids: None,
                                fill_color_opacity: None,
                                export_settings: None,
                                shape: None,
                                stack_order: None,
                            },
                        },
                        Operation::CreateNode {
                            node: make_node(
                                locked_child_id.clone(),
                                NodeKind::Rect,
                                Some(locked_id.clone()),
                            ),
                            page_id: None,
                        },
                        Operation::UpdateNode {
                            id: locked_id.clone(),
                            patch: NodePatch {
                                own_size: None,
                                variant_tokens: None,
                                effect_style: None,
                                style: None,
                                modes: None,
                                name: None,
                                visible: None,
                                locked: Some(true),
                                geometry: None,
                                layout: None,
                                size_mode: None,
                                min: None,
                                max: None,
                                paint: None,
                                asset_ref: None,
                                component_ref: None,
                                semantic_role: None,
                                text: None,
                                overrides: None,
                                token_bindings: None,
                                variant: None,
                                surface: None,
                                opacity: None,
                                clip_content: None,
                                element: None,
                                link: None,
                                accessibility: None,
                                icon: None,
                                baseline_grid: None,
                                layout_grids: None,
                                fill_color_opacity: None,
                                export_settings: None,
                                shape: None,
                                stack_order: None,
                            },
                        },
                    ],
                })
                .unwrap();

            let baseline_json = to_json(&store.current).unwrap();
            let baseline_rev = store.revision();

            for trial in 0..150 {
                // Every invalid batch starts with a VALID mutation on root_id to prove atomicity!
                let valid_prefix = Operation::SetStyle {
                    id: root_id.clone(),
                    paint: Paint::Solid {
                        r: (trial % 250) as u8,
                        g: 10,
                        b: 20,
                        a: 255,
                    },
                };

                let mut expected_rev = baseline_rev;
                let mut key: Option<String> = None;
                let mut actor = Actor::owner("local-owner");
                let invalid_op = match rng.range(11) {
                    0 => {
                        expected_rev = baseline_rev - 1;
                        valid_prefix.clone()
                    }
                    1 => {
                        // Reuse seed-init idempotency key at current revision with different payload
                        key = Some("seed-init".to_string());
                        valid_prefix.clone()
                    }
                    2 => Operation::CreateNode {
                        node: make_node(child_id.clone(), NodeKind::Rect, None),
                        page_id: None,
                    },
                    3 => Operation::CreateNode {
                        node: make_node(deleted_id.clone(), NodeKind::Rect, None),
                        page_id: None,
                    },
                    4 => Operation::CreateNode {
                        node: make_node(
                            Id::parse("missing-p-child").unwrap(),
                            NodeKind::Rect,
                            Some(Id::parse("does-not-exist").unwrap()),
                        ),
                        page_id: None,
                    },
                    5 => Operation::MoveNode {
                        id: frame_id.clone(),
                        parent_id: Some(child_id.clone()),
                        index: None,
                        slot: None,
                    },
                    6 => {
                        let mut bad = make_node(
                            Id::parse(&format!("bad-geom-{trial}")).unwrap(),
                            NodeKind::Rect,
                            None,
                        );
                        if rng.range(2) == 0 {
                            bad.geometry.width = -5.0;
                        } else {
                            bad.geometry.x = f32::NAN;
                        }
                        Operation::CreateNode {
                            node: bad,
                            page_id: None,
                        }
                    }
                    7 => Operation::SetLayout {
                        id: frame_id.clone(),
                        layout: Layout::Row {
                            reverse: None,
                            stacking: None,
                            baseline: false,
                            strokes_take_space: false,
                            gap: -1001.0,
                            padding: lh_core::Padding::default(),
                            align: lh_core::Alignment::Start,
                            distribute: None,
                        },
                    },
                    8 => Operation::DeleteNode {
                        id: Id::parse("non-existent-node").unwrap(),
                    },
                    9 => Operation::SetStyle {
                        id: locked_child_id.clone(),
                        paint: Paint::None,
                    },
                    _ => {
                        actor = if rng.range(2) == 0 {
                            Actor::viewer("v")
                        } else {
                            Actor::ai_agent("ai")
                        };
                        valid_prefix.clone()
                    }
                };

                let batch = Batch {
                    expected_revision: expected_rev,
                    idempotency_key: key,
                    operations: vec![valid_prefix, invalid_op],
                };
                let res = store.apply_batch_with_actor(&batch, &actor, None);
                assert!(
                    res.is_err(),
                    "seed {seed} trial {trial} invalid batch unexpectedly succeeded"
                );
                assert_eq!(store.revision(), baseline_rev);
                assert_eq!(to_json(&store.current).unwrap(), baseline_json);
                assert!(validate_strict(&store.current).is_ok());
            }
        }
    }

    #[test]
    fn replay_after_undo_is_rejected_without_reapply_or_approval_renewal_and_redo_restores_retry() {
        let mut store = make_store();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let ai = Actor::ai_agent("ai-1");
        let owner = Actor::owner("owner-1");

        let ai_ops = vec![Operation::SetStyle {
            id: root_id.clone(),
            paint: Paint::Solid {
                r: 10,
                g: 20,
                b: 30,
                a: 255,
            },
        }];
        let rev1 = store.revision();
        let ai_approval = Approval {
            id: "appr-single-1".to_string(),
            actor_id: ai.id.clone(),
            expected_revision: rev1,
            operations_digest: operations_digest(&ai_ops).unwrap(),
            single_use: true,
        };
        let ai_batch = Batch {
            expected_revision: rev1,
            idempotency_key: Some("k-ai-1".to_string()),
            operations: ai_ops.clone(),
        };

        let r_ai = store
            .apply_batch_with_actor(&ai_batch, &ai, Some(&ai_approval))
            .unwrap();
        assert_eq!(r_ai.revision, rev1 + 1);

        // Ordinary retry before undo returns cached result.
        let r_ai_retry = store
            .apply_batch_with_actor(&ai_batch, &ai, Some(&ai_approval))
            .unwrap();
        assert_eq!(r_ai_retry, r_ai);
        assert_eq!(store.revision(), r_ai.revision);

        // Second edit by owner so we have two history entries.
        let owner_ops = vec![Operation::UpdateNode {
            id: root_id.clone(),
            patch: NodePatch {
                own_size: None,
                variant_tokens: None,
                effect_style: None,
                style: None,
                modes: None,
                name: Some("edited".to_string()),
                visible: None,
                locked: None,
                geometry: None,
                layout: None,
                size_mode: None,
                min: None,
                max: None,
                paint: None,
                asset_ref: None,
                component_ref: None,
                semantic_role: None,
                text: None,
                overrides: None,
                token_bindings: None,
                variant: None,
                surface: None,
                opacity: None,
                clip_content: None,
                element: None,
                link: None,
                accessibility: None,
                icon: None,
                baseline_grid: None,
                layout_grids: None,
                fill_color_opacity: None,
                export_settings: None,
                shape: None,
                stack_order: None,
            },
        }];
        let owner_batch = Batch {
            expected_revision: r_ai.revision,
            idempotency_key: Some("k-owner-2".to_string()),
            operations: owner_ops,
        };
        let r_owner = store
            .apply_batch_with_actor(&owner_batch, &owner, None)
            .unwrap();
        assert_eq!(r_owner.revision, rev1 + 2);

        // Undo owner's batch (leaves ai_batch still active).
        let u1 = store.undo_with_actor(&owner).unwrap();
        assert_eq!(u1.revision, rev1 + 3);

        // Active batch (k-ai-1) still supports ordinary retry.
        let ai_still_active = store
            .apply_batch_with_actor(&ai_batch, &ai, Some(&ai_approval))
            .unwrap();
        assert_eq!(ai_still_active, r_ai);

        // Undone batch (k-owner-2) replay must be rejected without mutating state or revision.
        let rev_before_replay = store.revision();
        let snap_before_replay = to_json(&store.current).unwrap();
        let err_owner_replay = store
            .apply_batch_with_actor(&owner_batch, &owner, None)
            .unwrap_err();
        assert!(matches!(
            err_owner_replay,
            CommandError::RevisionConflict { expected, current }
                if expected == owner_batch.expected_revision && current == rev_before_replay
        ));
        assert_eq!(store.revision(), rev_before_replay);
        assert_eq!(to_json(&store.current).unwrap(), snap_before_replay);

        // Payload mismatch on undone key still returns IdempotencyMismatch.
        let mismatch_undone = store
            .apply_batch_with_actor(
                &Batch {
                    expected_revision: owner_batch.expected_revision,
                    idempotency_key: Some("k-owner-2".to_string()),
                    operations: vec![Operation::SetStyle {
                        id: root_id.clone(),
                        paint: Paint::None,
                    }],
                },
                &owner,
                None,
            )
            .unwrap_err();
        assert_eq!(mismatch_undone, CommandError::IdempotencyMismatch);

        // Reusing undone key at current revision returns IdempotencyMismatch.
        let reuse_undone_key = store
            .apply_batch_with_actor(
                &Batch {
                    expected_revision: store.revision(),
                    idempotency_key: Some("k-owner-2".to_string()),
                    operations: owner_batch.operations.clone(),
                },
                &owner,
                None,
            )
            .unwrap_err();
        assert_eq!(reuse_undone_key, CommandError::IdempotencyMismatch);

        // Undo ai_batch as well.
        let u2 = store.undo_with_actor(&owner).unwrap();
        assert_eq!(u2.revision, rev1 + 4);
        assert_eq!(store.current.manifest.pages[0].nodes[0].paint, Paint::None);

        // Replay of undone ai_batch must be rejected (no success from before undo, no re-apply).
        let err_ai_replay = store
            .apply_batch_with_actor(&ai_batch, &ai, Some(&ai_approval))
            .unwrap_err();
        assert!(matches!(
            err_ai_replay,
            CommandError::RevisionConflict { expected, current }
                if expected == rev1 && current == u2.revision
        ));
        assert_eq!(store.revision(), u2.revision);
        assert_eq!(store.current.manifest.pages[0].nodes[0].paint, Paint::None);

        // Single-use approval must remain consumed after undo (even with a fresh idempotency key).
        let err_reused_approval = store
            .apply_batch_with_actor(
                &Batch {
                    expected_revision: store.revision(),
                    idempotency_key: Some("k-ai-fresh".to_string()),
                    operations: ai_ops.clone(),
                },
                &ai,
                Some(&ai_approval),
            )
            .unwrap_err();
        assert!(matches!(err_reused_approval, CommandError::Forbidden(_)));

        // Redoing ai_batch restores it onto active history at a new monotonic revision.
        let redone_ai = store.redo_with_actor(&owner).unwrap();
        assert_eq!(redone_ai.revision, u2.revision + 1);
        assert_eq!(
            store.current.manifest.pages[0].nodes[0].paint,
            ai_ops[0].clone().into_paint()
        );
        // Ordinary retry works again once redone, without advancing revision or renewing approval.
        let ai_after_redo = store
            .apply_batch_with_actor(&ai_batch, &ai, Some(&ai_approval))
            .unwrap();
        assert_eq!(ai_after_redo, r_ai);
        assert_eq!(store.revision(), redone_ai.revision);
        // Single-use approval is still consumed after redo.
        assert!(matches!(
            store.apply_batch_with_actor(
                &Batch {
                    expected_revision: store.revision(),
                    idempotency_key: Some("k-ai-fresh-2".to_string()),
                    operations: ai_ops,
                },
                &ai,
                Some(&ai_approval),
            ),
            Err(CommandError::Forbidden(_))
        ));

        // Undo again and overwrite future with a new edit -> permanently undone.
        let u3 = store.undo_with_actor(&owner).unwrap();
        store
            .apply_batch_with_actor(
                &Batch {
                    expected_revision: u3.revision,
                    idempotency_key: Some("k-owner-new".to_string()),
                    operations: vec![Operation::SetStyle {
                        id: root_id,
                        paint: Paint::Solid {
                            r: 1,
                            g: 1,
                            b: 1,
                            a: 255,
                        },
                    }],
                },
                &owner,
                None,
            )
            .unwrap();
        let err_perm_undone = store
            .apply_batch_with_actor(&ai_batch, &ai, Some(&ai_approval))
            .unwrap_err();
        assert!(matches!(
            err_perm_undone,
            CommandError::RevisionConflict { .. }
        ));
    }

    trait IntoPaintExt {
        fn into_paint(self) -> Paint;
    }

    impl IntoPaintExt for Operation {
        fn into_paint(self) -> Paint {
            match self {
                Operation::SetStyle { paint, .. } => paint,
                _ => Paint::None,
            }
        }
    }

    #[test]
    fn idempotency_undo_isolation_across_actors_and_failed_batch() {
        let mut store = make_store();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let actor_a = Actor::editor("editor-a");
        let actor_b = Actor::editor("editor-b");
        let actor_c = Actor::editor("editor-c");

        let batch_a = Batch {
            expected_revision: store.revision(),
            idempotency_key: Some("shared-key".to_string()),
            operations: vec![Operation::SetStyle {
                id: root_id.clone(),
                paint: Paint::Solid {
                    r: 1,
                    g: 2,
                    b: 3,
                    a: 255,
                },
            }],
        };
        let res_a = store
            .apply_batch_with_actor(&batch_a, &actor_a, None)
            .unwrap();

        let batch_b = Batch {
            expected_revision: store.revision(),
            idempotency_key: Some("shared-key".to_string()),
            operations: vec![Operation::SetStyle {
                id: root_id.clone(),
                paint: Paint::Solid {
                    r: 4,
                    g: 5,
                    b: 6,
                    a: 255,
                },
            }],
        };
        let res_b = store
            .apply_batch_with_actor(&batch_b, &actor_b, None)
            .unwrap();

        // Undo batch_b (performed by actor_a) -> only actor_b's entry is undone.
        store.undo_with_actor(&actor_a).unwrap();
        assert!(matches!(
            store.apply_batch_with_actor(&batch_b, &actor_b, None),
            Err(CommandError::RevisionConflict { .. })
        ));
        assert_eq!(
            store
                .apply_batch_with_actor(&batch_a, &actor_a, None)
                .unwrap(),
            res_a
        );
        assert_ne!(res_a.revision, res_b.revision);

        // actor_c has not used "shared-key" and can apply it at current revision.
        let res_c = store
            .apply_batch_with_actor(
                &Batch {
                    expected_revision: store.revision(),
                    idempotency_key: Some("shared-key".to_string()),
                    operations: vec![Operation::SetStyle {
                        id: root_id.clone(),
                        paint: Paint::None,
                    }],
                },
                &actor_c,
                None,
            )
            .unwrap();
        assert_eq!(res_c.revision, store.revision());

        // Failed batch must NOT record idempotency key or consume single-use approval.
        let rev_before_fail = store.revision();
        let failed_key = "fail-then-succeed".to_string();
        let fail_res = store.apply_batch_with_actor(
            &Batch {
                expected_revision: rev_before_fail,
                idempotency_key: Some(failed_key.clone()),
                operations: vec![Operation::DeleteNode {
                    id: Id::parse("missing-node").unwrap(),
                }],
            },
            &actor_a,
            None,
        );
        assert!(matches!(fail_res, Err(CommandError::NodeNotFound(_))));
        assert_eq!(store.revision(), rev_before_fail);

        // Reusing the failed key at the same revision with valid ops succeeds.
        let ok_after_fail = store
            .apply_batch_with_actor(
                &Batch {
                    expected_revision: rev_before_fail,
                    idempotency_key: Some(failed_key),
                    operations: vec![Operation::SetStyle {
                        id: root_id.clone(),
                        paint: Paint::Solid {
                            r: 7,
                            g: 8,
                            b: 9,
                            a: 255,
                        },
                    }],
                },
                &actor_a,
                None,
            )
            .unwrap();
        assert_eq!(ok_after_fail.revision, rev_before_fail + 1);

        // Failed AI batch against a locked node must NOT consume single-use approval.
        let ai = Actor::ai_agent("ai-locked");
        let mut locked_node = make_node(Id::parse("locked-n").unwrap(), NodeKind::Rect, None);
        locked_node.locked = true;
        let locked_id = locked_node.id.clone();
        store
            .apply_batch_with_actor(
                &Batch {
                    expected_revision: store.revision(),
                    idempotency_key: None,
                    operations: vec![Operation::CreateNode {
                        node: locked_node,
                        page_id: None,
                    }],
                },
                &actor_a,
                None,
            )
            .unwrap();
        let locked_ops = vec![Operation::SetStyle {
            id: locked_id,
            paint: Paint::None,
        }];
        let locked_appr = Approval {
            id: "appr-locked-fail".to_string(),
            actor_id: ai.id.clone(),
            expected_revision: store.revision(),
            operations_digest: operations_digest(&locked_ops).unwrap(),
            single_use: true,
        };
        let locked_batch = Batch {
            expected_revision: store.revision(),
            idempotency_key: Some("k-ai-locked".to_string()),
            operations: locked_ops,
        };
        assert!(matches!(
            store.apply_batch_with_actor(&locked_batch, &ai, Some(&locked_appr)),
            Err(CommandError::Locked(_))
        ));
        // Second attempt still fails with Locked (not Forbidden "already consumed").
        assert!(matches!(
            store.apply_batch_with_actor(&locked_batch, &ai, Some(&locked_appr)),
            Err(CommandError::Locked(_))
        ));
    }

    /// `icons.1`: the operations as the web editor writes them, one undo step, the whole batch or none.
    #[test]
    fn icons_are_swapped_and_styled_in_one_step_or_not_at_all() {
        let cases: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/icons-cases.json"
        ))
        .unwrap();
        let document = lh_core::from_json(&cases["document"].to_string()).unwrap();
        let mut store = DocumentStore::new(document).unwrap();
        let drawing = &cases["steps"][0]["swap"];
        let operation =
            |value: serde_json::Value| -> Operation { serde_json::from_value(value).unwrap() };
        let swap =
            |id: &str| operation(serde_json::json!({"SwapIcon": {"id": id, "drawing": drawing}}));
        let style = |id: &str| {
            operation(serde_json::json!({"SetIconStyle": {"id": id, "style": {"label": "Ring"}}}))
        };
        let batch = |revision, operations| Batch {
            expected_revision: revision,
            idempotency_key: None,
            operations,
        };
        let before = store.current.clone();
        let failed = store.apply_batch(&batch(store.revision(), vec![swap("line"), swap("plain")]));
        assert!(failed.unwrap_err().to_string().contains("not an icon"));
        assert_eq!(store.current, before);

        store
            .apply_batch(&batch(store.revision(), vec![swap("line"), style("named")]))
            .unwrap();
        assert_ne!(store.current.manifest.pages, before.manifest.pages);
        store.undo().unwrap();
        assert_eq!(store.current.manifest.pages, before.manifest.pages);
    }

    /// `paint.path-box.1`: the size of an old path is written down as the cases the TypeScript commands run
    /// too, and a `path_box` that cannot be is refused.
    #[test]
    fn a_path_box_is_written_as_the_shared_cases_say() {
        let cases: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/shape-geometry-cases.json"
        ))
        .unwrap();
        let cases = &cases["pathBox"];
        let layer = |id: &str, kind: &str, parent: serde_json::Value| {
            serde_json::json!({
                "asset_ref": null, "children": [], "component_ref": null,
                "geometry": {"x": 0, "y": 0, "width": 100, "height": 100, "rotation": 0},
                "id": id, "kind": kind, "layout": "none", "locked": false, "max": [1000, 1000],
                "min": [0, 0], "name": id, "overrides": {}, "paint": "none", "parent_id": parent,
                "semantic_role": null, "size_mode": ["fixed", "fixed"], "visible": true,
            })
        };
        let document = |layers: &[(String, serde_json::Value)]| {
            let mut root = layer("root", "frame", serde_json::Value::Null);
            root["children"] =
                serde_json::json!(layers.iter().map(|(id, _)| id).collect::<Vec<_>>());
            let mut nodes = vec![root];
            for (id, surface) in layers {
                let mut node = layer(id, "rect", "root".into());
                node["surface"] = surface.clone();
                nodes.push(node);
            }
            serde_json::json!({
                "manifest": {
                    "format_version": 1, "document_id": "d", "project_id": "p", "title": "T",
                    "created_at": "2026-12-26T00:00:00Z", "updated_at": "2026-12-26T00:00:00Z",
                    "pages": [{"id": "pg", "name": "P", "nodes": nodes, "ordered_root_ids": ["root"]}],
                    "active_branch": null, "revision": 1,
                    "breakpoints": [cases["commands"]["breakpoint"]],
                },
                "tokens": [], "components": [],
            })
            .to_string()
        };
        for case in cases["refusals"].as_array().unwrap() {
            let layers = [("layer".to_string(), case["surface"].clone())];
            let error = lh_core::from_json(&document(&layers))
                .map_err(|e| e.to_string())
                .and_then(|read| DocumentStore::new(read).map_err(|e| e.to_string()))
                .err()
                .unwrap_or_default();
            assert!(error.contains("path_box"), "{}: {error}", case["name"]);
        }
        let commands = &cases["commands"];
        let layers: Vec<(String, serde_json::Value)> = commands["layers"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| (item["id"].as_str().unwrap().into(), item["surface"].clone()))
            .collect();
        let read = lh_core::from_json(&document(&layers)).unwrap();
        let mut store = DocumentStore::new(read).unwrap();
        for step in commands["steps"].as_array().unwrap() {
            let id = ["update", "place", "override"]
                .iter()
                .find_map(|key| step[*key].as_str())
                .unwrap();
            let operation = if step["update"].is_string() {
                serde_json::json!({"UpdateNode": {"id": id, "patch": step["patch"]}})
            } else if step["place"].is_string() {
                serde_json::json!({"SetPlacement": {"id": id, "placement": step["placement"]}})
            } else {
                serde_json::json!({"SetWidthOverride": {
                    "id": id, "range_ids": [commands["breakpoint"]["id"]], "set": step["set"],
                }})
            };
            let before = store.current.clone();
            let result = store.apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![serde_json::from_value(operation).unwrap()],
            });
            match step["error"].as_str() {
                Some(error) => {
                    let message = result.unwrap_err().to_string();
                    assert!(message.contains(error), "{step}: {message}");
                    assert_eq!(store.current, before, "{step}");
                }
                None => assert!(result.is_ok(), "{step}: {result:?}"),
            }
            let node = store.current.manifest.pages[0]
                .nodes
                .iter()
                .find(|node| node.id.as_str() == id)
                .unwrap();
            let stored = node
                .surface
                .as_ref()
                .and_then(|surface| surface.path_box.clone())
                .unwrap_or_default();
            // The numbers, however they are written: 100 and 100.0 are one size.
            let side = |value: &serde_json::Value, key: &str| value[key].as_f64();
            for key in ["width", "height"] {
                assert_eq!(side(&stored, key), side(&step["pathBox"], key), "{step}");
            }
            let written: serde_json::Value =
                serde_json::from_str(&lh_core::to_json(&store.current).unwrap()).unwrap();
            let named = written["manifest"]["required_features"]
                .as_array()
                .is_some_and(|names| {
                    let box_name = lh_core::path_box::PATH_BOX_FEATURE;
                    names.iter().any(|name| name == box_name)
                });
            assert_eq!(serde_json::json!(named), step["feature"], "{step}");
        }
    }

    /// `shapes.1`: stored, removed and refused as the cases the TypeScript commands run too.
    #[test]
    fn shapes_are_patched_and_created_as_the_shared_cases_say() {
        let cases: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/shape-geometry-cases.json"
        ))
        .unwrap();
        let cases = &cases["commands"];
        let layer = |id: &str, kind: &str, parent: serde_json::Value| {
            serde_json::json!({
                "asset_ref": null, "children": [], "component_ref": null,
                "geometry": {"x": 0, "y": 0, "width": 100, "height": 100, "rotation": 0},
                "id": id, "kind": kind, "layout": "none", "locked": false, "max": [1000, 1000],
                "min": [0, 0], "name": id, "overrides": {}, "paint": "none", "parent_id": parent,
                "semantic_role": null, "size_mode": ["fixed", "fixed"], "visible": true,
            })
        };
        let text = |value: &serde_json::Value| value.as_str().unwrap().to_string();
        let mut root = layer("root", "frame", serde_json::Value::Null);
        let mut nodes = Vec::new();
        for item in cases["layers"].as_array().unwrap() {
            nodes.push(layer(
                &text(&item["id"]),
                &text(&item["kind"]),
                "root".into(),
            ));
        }
        root["children"] = nodes.iter().map(|node| node["id"].clone()).collect();
        nodes.insert(0, root);
        let document = serde_json::json!({
            "manifest": {
                "format_version": 1, "document_id": "d", "project_id": "p", "title": "T",
                "created_at": "2026-12-26T00:00:00Z", "updated_at": "2026-12-26T00:00:00Z",
                "pages": [{"id": "pg", "name": "P", "nodes": nodes, "ordered_root_ids": ["root"]}],
                "active_branch": null, "revision": 1,
            },
            "tokens": [], "components": [],
        });
        let document = lh_core::from_json(&document.to_string()).unwrap();
        let mut store = DocumentStore::new(document).unwrap();
        for step in cases["steps"].as_array().unwrap() {
            let (id, operation) = if let Some(id) = step["update"].as_str() {
                let patch = &step["patch"];
                (
                    id.to_string(),
                    serde_json::json!({"UpdateNode": {"id": id, "patch": patch}}),
                )
            } else {
                let create = &step["create"];
                let id = text(&create["id"]);
                let mut node = layer(&id, &text(&create["kind"]), serde_json::Value::Null);
                node["shape"] = create["shape"].clone();
                (
                    id,
                    serde_json::json!({"CreateNode": {"node": node, "page_id": "pg"}}),
                )
            };
            let before = store.current.clone();
            let result = store.apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![serde_json::from_value(operation).unwrap()],
            });
            if let Some(error) = step["error"].as_str() {
                let got = result.expect_err(&step.to_string()).to_string();
                assert!(got.contains(error), "{step}: {got}");
                assert_eq!(store.current, before, "{step}");
                continue;
            }
            result.unwrap_or_else(|error| panic!("{step}: {error}"));
            let stored = store.current.manifest.pages[0]
                .nodes
                .iter()
                .find(|node| node.id.as_str() == id)
                .unwrap();
            assert_eq!(
                stored.shape.as_ref().unwrap_or(&serde_json::Value::Null),
                &step["shape"],
                "{step}"
            );
            if let Some(features) = step.get("features") {
                let written: serde_json::Value =
                    serde_json::from_str(&lh_core::to_json(&store.current).unwrap()).unwrap();
                let named: Vec<&serde_json::Value> = written["manifest"]["required_features"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|name| *name == lh_core::shapes::SHAPES_FEATURE)
                    .collect();
                assert_eq!(serde_json::json!(named), *features, "{step}");
            }
        }
    }

    #[test]
    fn alignment_and_line_height_are_validated_and_undone() {
        let mut store = make_store();
        let before = store.current.clone();
        let text_id = Id::parse("text-1").unwrap();
        let body = |extra: serde_json::Value| -> TextBody {
            let mut value = serde_json::json!({"characters": "A", "font_size": 16.0, "font_id": "inter-regular-4.0"});
            for (key, item) in extra.as_object().unwrap() {
                value[key] = item.clone();
            }
            serde_json::from_value(value).unwrap()
        };
        let create = |text: TextBody| {
            let mut node = make_node(text_id.clone(), NodeKind::Text, None);
            node.text = Some(text);
            Operation::CreateNode {
                node,
                page_id: None,
            }
        };
        let update = |text: TextBody| Operation::UpdateNode {
            id: text_id.clone(),
            patch: NodePatch {
                text: Some(Some(text)),
                ..NodePatch::default()
            },
        };
        let apply = |store: &mut DocumentStore, operation: Operation| {
            store.apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![operation],
            })
        };
        let text_of = |store: &DocumentStore| {
            let nodes = &store.current.manifest.pages[0].nodes;
            let node = nodes.iter().find(|node| node.id == text_id).unwrap();
            node.text.clone().unwrap()
        };

        let invalid = [
            serde_json::json!({"align": "justify"}),
            serde_json::json!({"line_height": 1.4}),
            serde_json::json!({"line_height": "20px"}),
        ];
        for extra in &invalid {
            let refused = apply(&mut store, create(body(extra.clone())));
            assert!(
                matches!(refused, Err(CommandError::Validation(_))),
                "{extra}"
            );
        }
        assert_eq!(store.current, before);

        let first = body(serde_json::json!({"align": "center", "line_height": 24.0}));
        apply(&mut store, create(first.clone())).unwrap();
        for extra in &invalid {
            assert!(apply(&mut store, update(body(extra.clone()))).is_err());
        }
        assert_eq!(text_of(&store), first);
        let second = body(serde_json::json!({"align": "right"}));
        apply(&mut store, update(second.clone())).unwrap();
        assert_eq!(text_of(&store), second);
        store.undo().unwrap();
        assert_eq!(text_of(&store), first);
        store.redo().unwrap();
        assert_eq!(text_of(&store), second);

        // An old file may hold a value nobody checked: its characters stay editable, a new
        // value that is not valid is still refused.
        let old = body(invalid[0].clone());
        let nodes = &mut store.current.manifest.pages[0].nodes;
        nodes
            .iter_mut()
            .find(|node| node.id == text_id)
            .unwrap()
            .text = Some(old.clone());
        let mut edited = old;
        edited.characters = "B".to_string();
        apply(&mut store, update(edited.clone())).unwrap();
        assert_eq!(text_of(&store), edited);
        assert!(
            apply(
                &mut store,
                update(body(serde_json::json!({"align": "end"})))
            )
            .is_err()
        );
    }

    #[test]
    fn text_body_create_update_validation_undo_redo_preview_permissions_and_file_roundtrip() {
        let mut store = make_store();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let text_id = Id::parse("text-1").unwrap();
        let mut text_node = make_node(text_id.clone(), NodeKind::Text, Some(root_id.clone()));
        text_node.name = "Hero Heading".to_string();
        text_node.text = Some(TextBody {
            characters: "Hello".to_string(),
            font_size: 24.0,
            font_id: "inter-regular-4.0".to_string(),
            ..TextBody::default()
        });

        let create_batch = Batch {
            expected_revision: store.revision(),
            idempotency_key: Some("create-text-1".to_string()),
            operations: vec![Operation::CreateNode {
                node: text_node,
                page_id: None,
            }],
        };
        let preview_create = store.preview_batch(&create_batch).unwrap();
        assert_eq!(preview_create.diff.added_ids, vec![text_id.clone()]);
        assert_eq!(store.revision(), 1);

        let created = store.apply_batch(&create_batch).unwrap();
        assert_eq!(created.revision, 2);
        let stored = store.current.manifest.pages[0]
            .nodes
            .iter()
            .find(|n| n.id == text_id)
            .unwrap();
        assert_eq!(stored.id, text_id);
        assert_eq!(stored.name, "Hero Heading");
        assert_eq!(
            stored.text,
            Some(TextBody {
                characters: "Hello".to_string(),
                font_size: 24.0,
                font_id: "inter-regular-4.0".to_string(),
                ..TextBody::default()
            })
        );

        // UpdateNode updates text without touching name, and vice versa.
        let update_text_batch = Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: vec![Operation::UpdateNode {
                id: text_id.clone(),
                patch: NodePatch {
                    text: Some(Some(TextBody {
                        characters: "World".to_string(),
                        font_size: 32.0,
                        font_id: "inter-regular-4.0".to_string(),
                        ..TextBody::default()
                    })),
                    ..NodePatch::default()
                },
            }],
        };
        let preview_update = store.preview_batch(&update_text_batch).unwrap();
        assert_eq!(preview_update.diff.modified_ids, vec![text_id.clone()]);
        let updated = store.apply_batch(&update_text_batch).unwrap();
        assert_eq!(updated.revision, 3);
        let stored = store.current.manifest.pages[0]
            .nodes
            .iter()
            .find(|n| n.id == text_id)
            .unwrap();
        assert_eq!(stored.name, "Hero Heading");
        assert_eq!(stored.text.as_ref().unwrap().characters, "World");
        assert!((stored.text.as_ref().unwrap().font_size - 32.0).abs() < f32::EPSILON);

        // Updating name leaves text intact.
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::UpdateNode {
                    id: text_id.clone(),
                    patch: NodePatch {
                        name: Some("Renamed Label".to_string()),
                        ..NodePatch::default()
                    },
                }],
            })
            .unwrap();
        let stored = store.current.manifest.pages[0]
            .nodes
            .iter()
            .find(|n| n.id == text_id)
            .unwrap();
        assert_eq!(stored.name, "Renamed Label");
        assert_eq!(stored.text.as_ref().unwrap().characters, "World");

        // Real file roundtrip preserves text body and separate name.
        let path = std::env::temp_dir().join(format!("lh-text-cmd-{}.json", uuid::Uuid::new_v4()));
        write_document_atomic(&path, &store.current).unwrap();
        let read_back = read_document(&path).unwrap();
        let _ = fs::remove_file(&path);
        let loaded_node = read_back.manifest.pages[0]
            .nodes
            .iter()
            .find(|n| n.id == text_id)
            .unwrap();
        assert_eq!(loaded_node.name, "Renamed Label");
        assert_eq!(loaded_node.text, stored.text);

        // Validation rejects invalid text in CreateNode and UpdateNode without mutating state.
        let bad_rev = store.revision();
        let mut bad_create = make_node(
            Id::parse("text-bad").unwrap(),
            NodeKind::Text,
            Some(root_id),
        );
        bad_create.text = Some(TextBody {
            characters: "Bad".to_string(),
            font_size: 0.0,
            font_id: "inter-regular-4.0".to_string(),
            ..TextBody::default()
        });
        assert!(matches!(
            store.apply_batch(&Batch {
                expected_revision: bad_rev,
                idempotency_key: None,
                operations: vec![Operation::CreateNode {
                    node: bad_create,
                    page_id: None
                }],
            }),
            Err(CommandError::Validation(_))
        ));
        assert!(matches!(
            store.apply_batch(&Batch {
                expected_revision: bad_rev,
                idempotency_key: None,
                operations: vec![Operation::UpdateNode {
                    id: text_id.clone(),
                    patch: NodePatch {
                        text: Some(Some(TextBody {
                            characters: "Bad".to_string(),
                            font_size: 16.0,
                            font_id: String::new(),
                            ..TextBody::default()
                        })),
                        ..NodePatch::default()
                    },
                }],
            }),
            Err(CommandError::Validation(_))
        ));
        assert_eq!(store.revision(), bad_rev);

        // Permission hook denies viewer and unapproved AI, allows approved AI.
        let viewer = Actor::viewer("viewer-1");
        let text_patch_batch = Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: vec![Operation::UpdateNode {
                id: text_id.clone(),
                patch: NodePatch {
                    text: Some(Some(TextBody {
                        characters: "AI Edit".to_string(),
                        font_size: 18.0,
                        font_id: "inter-regular-4.0".to_string(),
                        ..TextBody::default()
                    })),
                    ..NodePatch::default()
                },
            }],
        };
        assert!(matches!(
            store.apply_batch_with_actor(&text_patch_batch, &viewer, None),
            Err(CommandError::Forbidden(_))
        ));
        let ai = Actor::ai_agent("ai-text");
        assert!(matches!(
            store.apply_batch_with_actor(&text_patch_batch, &ai, None),
            Err(CommandError::Forbidden(_))
        ));
        let ai_approval = Approval {
            id: "appr-text-1".to_string(),
            actor_id: ai.id.clone(),
            expected_revision: store.revision(),
            operations_digest: operations_digest(&text_patch_batch.operations).unwrap(),
            single_use: true,
        };
        store
            .apply_batch_with_actor(&text_patch_batch, &ai, Some(&ai_approval))
            .unwrap();
        assert_eq!(
            store.current.manifest.pages[0]
                .nodes
                .iter()
                .find(|n| n.id == text_id)
                .unwrap()
                .text
                .as_ref()
                .unwrap()
                .characters,
            "AI Edit"
        );

        // Locked node prevents text update, including unlock+text combined patch.
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::UpdateNode {
                    id: text_id.clone(),
                    patch: NodePatch {
                        locked: Some(true),
                        ..NodePatch::default()
                    },
                }],
            })
            .unwrap();
        assert!(matches!(
            store.apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::UpdateNode {
                    id: text_id.clone(),
                    patch: NodePatch {
                        locked: Some(false),
                        text: Some(None),
                        ..NodePatch::default()
                    },
                }],
            }),
            Err(CommandError::Locked(_))
        ));
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::UpdateNode {
                    id: text_id.clone(),
                    patch: NodePatch {
                        locked: Some(false),
                        ..NodePatch::default()
                    },
                }],
            })
            .unwrap();

        // Clear text via patch, then undo and redo.
        let clear_res = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::UpdateNode {
                    id: text_id.clone(),
                    patch: NodePatch {
                        text: Some(None),
                        ..NodePatch::default()
                    },
                }],
            })
            .unwrap();
        assert!(
            store.current.manifest.pages[0]
                .nodes
                .iter()
                .find(|n| n.id == text_id)
                .unwrap()
                .text
                .is_none()
        );
        let undone = store.undo().unwrap();
        assert_eq!(undone.revision, clear_res.revision + 1);
        assert_eq!(
            store.current.manifest.pages[0]
                .nodes
                .iter()
                .find(|n| n.id == text_id)
                .unwrap()
                .text
                .as_ref()
                .unwrap()
                .characters,
            "AI Edit"
        );
        let redone = store.redo().unwrap();
        assert_eq!(redone.revision, clear_res.revision + 2);
        assert!(
            store.current.manifest.pages[0]
                .nodes
                .iter()
                .find(|n| n.id == text_id)
                .unwrap()
                .text
                .is_none()
        );

        // JSON double-option distinction: omitted vs null vs object, plus digest difference.
        let omitted: NodePatch = serde_json::from_str("{}").unwrap();
        let cleared: NodePatch = serde_json::from_str(r#"{"text":null}"#).unwrap();
        let set_val: NodePatch = serde_json::from_str(
            r#"{"text":{"characters":"X","font_size":14.0,"font_id":"inter-regular-4.0"}}"#,
        )
        .unwrap();
        assert_eq!(omitted.text, None);
        assert_eq!(cleared.text, Some(None));
        assert!(matches!(set_val.text, Some(Some(_))));
        assert_ne!(
            operations_digest(&[Operation::UpdateNode {
                id: text_id.clone(),
                patch: omitted,
            }])
            .unwrap(),
            operations_digest(&[Operation::UpdateNode {
                id: text_id,
                patch: cleared,
            }])
            .unwrap(),
        );
    }

    #[test]
    fn token_commands_theme_bindings_and_undo_redo() {
        let mut store = make_store();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let tok_base = Id::parse("tok-base").unwrap();
        let tok_sem = Id::parse("tok-sem").unwrap();

        let applied = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![
                    Operation::CreateToken {
                        token: Token {
                            mode_values: Default::default(),
                            id: tok_base.clone(),
                            name: "palette.brand".to_string(),
                            kind: lh_core::TokenKind::Color,
                            value: serde_json::json!({"r": 88, "g": 73, "b": 213, "a": 255}),
                            alias: None,
                            modes: Some(TokenModes {
                                light: Some(
                                    serde_json::json!({"r": 88, "g": 73, "b": 213, "a": 255}),
                                ),
                                dark: Some(
                                    serde_json::json!({"r": 178, "g": 169, "b": 255, "a": 255}),
                                ),
                            }),
                            tier: None,
                            extensions: None,
                            collection: None,
                            description: None,
                            scopes: None,
                        },
                    },
                    Operation::CreateToken {
                        token: Token {
                            mode_values: Default::default(),
                            id: tok_sem.clone(),
                            name: "semantic.accent".to_string(),
                            kind: lh_core::TokenKind::Color,
                            value: serde_json::json!({}),
                            alias: Some(tok_base.clone()),
                            modes: None,
                            tier: None,
                            extensions: None,
                            collection: None,
                            description: None,
                            scopes: None,
                        },
                    },
                    Operation::BindToken {
                        node_id: root_id.clone(),
                        property: TokenBindingProperty::Fill,
                        token_id: Some(tok_sem.clone()),
                        override_key: None,
                    },
                    Operation::SetArtworkTheme {
                        theme: ArtworkTheme::Dark,
                    },
                ],
            })
            .unwrap();
        assert_eq!(applied.revision, 2);
        assert_eq!(
            lh_core::effective_artwork_theme(&store.current),
            ArtworkTheme::Dark
        );

        // Creating a cycle via UpdateToken fails atomically without changing revision
        let cycle_err = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::UpdateToken {
                    id: tok_base.clone(),
                    patch: TokenPatch {
                        alias: Some(Some(tok_sem.clone())),
                        ..TokenPatch::default()
                    },
                }],
            })
            .unwrap_err();
        assert!(matches!(cycle_err, CommandError::Validation(_)));
        assert_eq!(store.revision(), 2);

        // Bind override token on node, then undo restores previous state
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::BindToken {
                    node_id: root_id.clone(),
                    property: TokenBindingProperty::Fill,
                    token_id: Some(tok_base.clone()),
                    override_key: Some("token_bindings.fill".to_string()),
                }],
            })
            .unwrap();
        assert!(
            store.current.manifest.pages[0].nodes[0]
                .overrides
                .contains_key("token_bindings.fill")
        );
        store.undo().unwrap();
        assert!(
            !store.current.manifest.pages[0].nodes[0]
                .overrides
                .contains_key("token_bindings.fill")
        );

        // DeleteToken fails while bound, succeeds atomically with unbind + unalias
        assert!(matches!(
            store.apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::DeleteToken {
                    id: tok_base.clone(),
                }],
            }),
            Err(CommandError::Validation(_))
        ));

        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![
                    Operation::BindToken {
                        node_id: root_id,
                        property: TokenBindingProperty::Fill,
                        token_id: None,
                        override_key: None,
                    },
                    Operation::DeleteToken { id: tok_sem },
                    Operation::DeleteToken { id: tok_base },
                ],
            })
            .unwrap();
        assert!(store.current.tokens.is_empty());
        store.undo().unwrap();
        assert_eq!(store.current.tokens.len(), 2);
    }

    fn variable(id: &str, kind: TokenKind, value: serde_json::Value) -> Operation {
        Operation::CreateToken {
            token: Token {
                mode_values: Default::default(),
                id: Id::parse(id).unwrap(),
                name: format!("card.{id}"),
                kind,
                value,
                alias: None,
                modes: None,
                tier: None,
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
        }
    }

    fn apply(store: &mut DocumentStore, operations: Vec<Operation>) -> CommandResult<()> {
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations,
            })
            .map(|_| ())
    }

    #[test]
    fn a_variable_is_bound_by_kind_named_as_a_feature_and_kept_while_in_use() {
        let mut store = make_store();
        let root = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let bind = |property, token: Option<&str>| Operation::BindToken {
            node_id: root.clone(),
            property,
            token_id: token.map(|id| Id::parse(id).unwrap()),
            override_key: None,
        };
        apply(
            &mut store,
            vec![
                variable("wide", TokenKind::Number, serde_json::json!(240)),
                variable("shown", TokenKind::Boolean, serde_json::json!(false)),
                variable("word", TokenKind::Text, serde_json::json!("Hello")),
            ],
        )
        .unwrap();
        // The canonical file names what a reader needs.
        let has = |store: &DocumentStore, feature: &str| {
            to_json(&store.current)
                .unwrap()
                .contains(&format!("\"{feature}\""))
        };
        assert!(has(&store, lh_core::TOKEN_TYPES_FEATURE));
        assert!(!has(&store, lh_core::TOKEN_BINDINGS_FEATURE));

        for (property, token, want) in [
            (
                TokenBindingProperty::Width,
                "shown",
                "number, spacing or radius",
            ),
            (TokenBindingProperty::Visible, "word", "boolean"),
            (TokenBindingProperty::Characters, "word", "text layer"),
        ] {
            let before = to_json(&store.current).unwrap();
            let error = apply(&mut store, vec![bind(property, Some(token))]).unwrap_err();
            assert!(error.to_string().contains(want), "{error}");
            assert_eq!(to_json(&store.current).unwrap(), before);
        }

        apply(
            &mut store,
            vec![
                bind(TokenBindingProperty::Width, Some("wide")),
                bind(TokenBindingProperty::Visible, Some("shown")),
            ],
        )
        .unwrap();
        assert!(has(&store, lh_core::TOKEN_BINDINGS_FEATURE));
        // The layer keeps what it stores; the value is read from the variable.
        assert!((store.current.manifest.pages[0].nodes[0].geometry.width - 240.0).abs() > 1.0);

        let delete = || Operation::DeleteToken {
            id: Id::parse("wide").unwrap(),
        };
        let error = apply(&mut store, vec![delete()]).unwrap_err().to_string();
        assert!(
            error.ends_with("'card.wide' is still used by: r"),
            "{error}"
        );
        apply(
            &mut store,
            vec![bind(TokenBindingProperty::Width, None), delete()],
        )
        .unwrap();
        assert!(!store.current.tokens.iter().any(|t| t.id.as_str() == "wide"));
    }

    #[test]
    fn component_variant_override_propagation_preview_and_detach_undo() {
        let mut store = make_store();
        let tok_primary = Id::parse("tok-primary").unwrap();
        let tok_alt = Id::parse("tok-alt").unwrap();
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![
                    Operation::CreateToken {
                        token: Token {
                            mode_values: Default::default(),
                            id: tok_primary.clone(),
                            name: "brand.primary".to_string(),
                            kind: TokenKind::Color,
                            value: serde_json::json!({"r": 88, "g": 73, "b": 213, "a": 255}),
                            alias: None,
                            modes: None,
                            tier: None,
                            extensions: None,
                            collection: None,
                            description: None,
                            scopes: None,
                        },
                    },
                    Operation::CreateToken {
                        token: Token {
                            mode_values: Default::default(),
                            id: tok_alt.clone(),
                            name: "brand.alt".to_string(),
                            kind: TokenKind::Color,
                            value: serde_json::json!({"r": 16, "g": 185, "b": 129, "a": 255}),
                            alias: None,
                            modes: None,
                            tier: None,
                            extensions: None,
                            collection: None,
                            description: None,
                            scopes: None,
                        },
                    },
                ],
            })
            .unwrap();

        let comp_id = Id::parse("comp-cta").unwrap();
        let tpl_root_id = Id::parse("cta-root").unwrap();
        let tpl_label_id = Id::parse("cta-label").unwrap();
        let mut tpl_root = make_node(tpl_root_id.clone(), NodeKind::Frame, None);
        tpl_root.children = vec![tpl_label_id.clone()];
        tpl_root.geometry = Geometry {
            x: 0.0,
            y: 0.0,
            width: 140.0,
            height: 40.0,
            rotation: 0.0,
        };
        tpl_root.token_bindings = Some(TokenBindings {
            fill: Some(tok_primary.clone()),
            ..Default::default()
        });
        let mut tpl_label = make_node(
            tpl_label_id.clone(),
            NodeKind::Text,
            Some(tpl_root_id.clone()),
        );
        tpl_label.text = Some(TextBody {
            characters: "Buy".to_string(),
            font_size: 14.0,
            font_id: lh_core::PINNED_FONT_ID.to_string(),
            ..TextBody::default()
        });

        let mut combo_primary = BTreeMap::new();
        combo_primary.insert("tone".to_string(), "primary".to_string());
        let mut combo_alt = BTreeMap::new();
        combo_alt.insert("tone".to_string(), "alt".to_string());

        let comp = Component {
            nested_properties: None,
            id: comp_id.clone(),
            name: "CTA".to_string(),
            root_node_id: tpl_root_id.clone(),
            nodes: vec![tpl_root, tpl_label],
            overrides_whitelist: vec!["cta-label.text.characters".to_string(), "paint".to_string()],
            locked_overrides: Vec::new(),
            update_by_hand: false,
            group: Some("Actions".to_string()),
            variant_axes: Some(vec![VariantAxis {
                switch_on: None,
                name: "tone".to_string(),
                values: vec!["primary".to_string(), "alt".to_string()],
                default_value: Some("primary".to_string()),
            }]),
            variants: Some(vec![
                ComponentVariant {
                    combination: combo_primary,
                    properties: BTreeMap::new(),
                },
                ComponentVariant {
                    combination: combo_alt,
                    properties: BTreeMap::from([(
                        "token_bindings.fill".to_string(),
                        serde_json::json!({"token_id": "tok-alt"}),
                    )]),
                },
            ]),
            properties: None,
            slots: None,
            description: None,
            keywords: None,
            deprecation: None,
        };

        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::CreateComponent { component: comp }],
            })
            .unwrap();

        let inst_a = Id::parse("inst-a").unwrap();
        let inst_b = Id::parse("inst-b").unwrap();
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![
                    Operation::CreateInstance {
                        id: inst_a.clone(),
                        component_id: comp_id.clone(),
                        parent_id: None,
                        page_id: None,
                        name: Some("CTA A".to_string()),
                        geometry: None,
                        variant: None,
                        overrides: None,
                        slot: None,
                    },
                    Operation::CreateInstance {
                        id: inst_b.clone(),
                        component_id: comp_id.clone(),
                        parent_id: None,
                        page_id: None,
                        name: Some("CTA B".to_string()),
                        geometry: None,
                        variant: None,
                        overrides: Some(BTreeMap::from([(
                            "paint".to_string(),
                            serde_json::json!({"solid": {"r": 1, "g": 2, "b": 3, "a": 255}}),
                        )])),
                        slot: None,
                    },
                ],
            })
            .unwrap();

        // Disallowed override rejected with InvalidOverride
        let err_ov = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::SetOverride {
                    instance_id: inst_a.clone(),
                    key: "locked".to_string(),
                    value: serde_json::json!(true),
                }],
            })
            .unwrap_err();
        assert!(matches!(err_ov, CommandError::InvalidOverride(_)));

        // Invalid variant rejected with InvalidVariant
        let err_var = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::SetInstanceVariant {
                    instance_id: inst_a.clone(),
                    variant: BTreeMap::from([("tone".to_string(), "ghost".to_string())]),
                }],
            })
            .unwrap_err();
        assert!(matches!(err_var, CommandError::InvalidVariant(_)));

        // Valid whitelisted override + variant switch preserves compatible override
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![
                    Operation::SetOverride {
                        instance_id: inst_a.clone(),
                        key: "cta-label.text.characters".to_string(),
                        value: serde_json::json!("Checkout"),
                    },
                    Operation::SetInstanceVariant {
                        instance_id: inst_a.clone(),
                        variant: BTreeMap::from([("tone".to_string(), "alt".to_string())]),
                    },
                ],
            })
            .unwrap();
        let resolved_a = lh_core::resolve_instance(
            &store.current,
            store.current.manifest.pages[0]
                .nodes
                .iter()
                .find(|n| n.id == inst_a)
                .unwrap(),
            ArtworkTheme::Light,
        );
        assert_eq!(
            resolved_a.resolved_nodes[1]
                .node
                .text
                .as_ref()
                .unwrap()
                .characters,
            "Checkout"
        );
        assert_eq!(
            resolved_a.resolved_nodes[0].effective_paint,
            Paint::Solid {
                r: 16,
                g: 185,
                b: 129,
                a: 255
            }
        );

        // Preview diff on token update lists affected instances and dependency counts
        let tok_preview = store
            .preview_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::UpdateToken {
                    id: tok_alt,
                    patch: TokenPatch {
                        value: Some(serde_json::json!({"r": 245, "g": 158, "b": 11, "a": 255})),
                        ..TokenPatch::default()
                    },
                }],
            })
            .unwrap();
        assert!(tok_preview.diff.affected_instance_ids.contains(&inst_a));
        assert_eq!(
            tok_preview.diff.dependency_counts.get("comp-cta").copied(),
            Some(2)
        );

        // Reset override restores master label, Detach converts to concrete nodes and undoes cleanly
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::ResetOverride {
                    instance_id: inst_a.clone(),
                    key: Some("cta-label.text.characters".to_string()),
                }],
            })
            .unwrap();
        let after_reset = lh_core::resolve_instance(
            &store.current,
            store.current.manifest.pages[0]
                .nodes
                .iter()
                .find(|n| n.id == inst_a)
                .unwrap(),
            ArtworkTheme::Light,
        );
        assert_eq!(
            after_reset.resolved_nodes[1]
                .node
                .text
                .as_ref()
                .unwrap()
                .characters,
            "Buy"
        );

        let detach_res = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::DetachInstance {
                    instance_id: inst_b.clone(),
                    deep: false,
                }],
            })
            .unwrap();
        assert!(detach_res.changed_ids.contains(&inst_b));
        let detached_b = store.current.manifest.pages[0]
            .nodes
            .iter()
            .find(|n| n.id == inst_b)
            .unwrap();
        assert_eq!(detached_b.kind, NodeKind::Frame);
        assert!(detached_b.component_ref.is_none());
        assert_eq!(detached_b.children.len(), 1);

        store.undo().unwrap();
        let restored_b = store.current.manifest.pages[0]
            .nodes
            .iter()
            .find(|n| n.id == inst_b)
            .unwrap();
        assert_eq!(restored_b.kind, NodeKind::Instance);
        assert_eq!(restored_b.component_ref.as_ref(), Some(&comp_id));
    }

    #[test]
    fn detach_points_masks_at_the_detached_layers() {
        let mut store = make_store();
        let id = |text: &str| Id::parse(text).unwrap();
        let mut card = make_node(id("k-card"), NodeKind::Frame, None);
        card.children = vec![id("k-tint"), id("k-shade")];
        let mut tint = make_node(id("k-tint"), NodeKind::Rect, Some(id("k-card")));
        tint.surface = Some(
            serde_json::from_value(
                serde_json::json!({"mask": {"kind": "alpha", "mask_id": "k-shade"}}),
            )
            .unwrap(),
        );
        let shade = make_node(id("k-shade"), NodeKind::Rect, Some(id("k-card")));
        let component = Component {
            id: id("c"),
            name: "C".to_string(),
            root_node_id: id("k-card"),
            nodes: vec![card, tint, shade],
            overrides_whitelist: Vec::new(),
            locked_overrides: Vec::new(),
            update_by_hand: false,
            group: None,
            variant_axes: None,
            variants: None,
            properties: None,
            nested_properties: None,
            slots: None,
            deprecation: None,
            description: None,
            keywords: None,
        };
        for operation in [
            Operation::CreateComponent { component },
            Operation::CreateInstance {
                id: id("placed"),
                component_id: id("c"),
                parent_id: None,
                page_id: None,
                name: None,
                geometry: None,
                variant: None,
                overrides: None,
                slot: None,
            },
            Operation::DetachInstance {
                instance_id: id("placed"),
                deep: false,
            },
        ] {
            store
                .apply_batch(&Batch {
                    expected_revision: store.revision(),
                    idempotency_key: None,
                    operations: vec![operation],
                })
                .unwrap();
        }
        let tint = store.current.manifest.pages[0]
            .nodes
            .iter()
            .find(|node| node.id.as_str() == "placed__detached__k-tint")
            .unwrap();
        let mask = tint.surface.as_ref().unwrap().mask.as_ref().unwrap();
        assert_eq!(mask.mask_id, "placed__detached__k-shade");
    }

    #[test]
    fn set_layout_wrap_and_grid_validates_and_undoes() {
        let mut store = make_store();
        let frame_id = store.current.manifest.pages[0].nodes[0].id.clone();

        let wrap = Layout::Wrap {
            reverse: None,
            stacking: None,
            gap: 12.0,
            row_gap: 8.0,
            padding: lh_core::Padding {
                top: 4.0,
                right: 4.0,
                bottom: 4.0,
                left: 4.0,
            },
            align: lh_core::Alignment::Center,
            distribute: None,
            align_content: None,
            baseline: false,
            strokes_take_space: false,
        };
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::SetLayout {
                    id: frame_id.clone(),
                    layout: wrap.clone(),
                }],
            })
            .unwrap();
        assert_eq!(store.current.manifest.pages[0].nodes[0].layout, wrap);

        let grid = Layout::Grid {
            stacking: None,
            columns: 3,
            gap: 16.0,
            row_gap: 12.0,
            padding: lh_core::Padding::default(),
            align: lh_core::Alignment::Justify,
            column_tracks: None,
            row_tracks: None,
            baseline: false,
            strokes_take_space: false,
        };
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::SetLayout {
                    id: frame_id.clone(),
                    layout: grid.clone(),
                }],
            })
            .unwrap();
        assert_eq!(store.current.manifest.pages[0].nodes[0].layout, grid);

        // Switching to a grid sets a negative gap or row_gap to 0, in one undo step.
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::SetLayout {
                    id: frame_id.clone(),
                    layout: Layout::Grid {
                        baseline: false,
                        strokes_take_space: false,
                        stacking: None,
                        columns: 3,
                        gap: -8.0,
                        row_gap: -4.0,
                        padding: lh_core::Padding::default(),
                        align: lh_core::Alignment::Start,
                        column_tracks: None,
                        row_tracks: None,
                    },
                }],
            })
            .unwrap();
        assert_eq!(
            store.current.manifest.pages[0].nodes[0].layout,
            Layout::Grid {
                baseline: false,
                strokes_take_space: false,
                stacking: None,
                columns: 3,
                gap: 0.0,
                row_gap: 0.0,
                padding: lh_core::Padding::default(),
                align: lh_core::Alignment::Start,
                column_tracks: None,
                row_tracks: None,
            }
        );
        store.undo().unwrap();
        assert_eq!(store.current.manifest.pages[0].nodes[0].layout, grid);

        // Invalid grid columns must be rejected atomically without bumping revision
        let rev_before = store.revision();
        let bad = store.apply_batch(&Batch {
            expected_revision: rev_before,
            idempotency_key: None,
            operations: vec![Operation::SetLayout {
                id: frame_id.clone(),
                layout: Layout::Grid {
                    stacking: None,
                    baseline: false,
                    strokes_take_space: false,
                    columns: 0,
                    gap: 8.0,
                    row_gap: 8.0,
                    padding: lh_core::Padding::default(),
                    align: lh_core::Alignment::Start,
                    column_tracks: None,
                    row_tracks: None,
                },
            }],
        });
        assert!(bad.is_err());
        assert_eq!(store.revision(), rev_before);

        store.undo().unwrap();
        assert_eq!(store.current.manifest.pages[0].nodes[0].layout, wrap);
        store.undo().unwrap();
        assert_eq!(
            store.current.manifest.pages[0].nodes[0].layout,
            Layout::None
        );
        store.redo().unwrap();
        assert_eq!(store.current.manifest.pages[0].nodes[0].layout, wrap);
    }

    #[test]
    fn page_commands_preview_apply_undo_and_target_nodes_by_page() {
        let mut store = make_store();
        let page1_id = store.current.manifest.pages[0].id.clone();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let rev = store.revision();
        let page2_id = Id::parse("page-2").unwrap();

        let preview = store
            .preview_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::CreatePage {
                    id: page2_id.clone(),
                    name: "  Landing  ".to_string(),
                }],
            })
            .unwrap();
        assert_eq!(preview.base_revision, rev);
        assert_eq!(preview.revision, rev + 1);
        assert_eq!(preview.changed_ids, vec![page2_id.clone()]);
        assert_eq!(preview.diff.added_ids, vec![page2_id.clone()]);
        assert!(preview.diff.modified_ids.is_empty());
        assert_eq!(store.revision(), rev);
        assert_eq!(store.current.manifest.pages.len(), 1);

        let created = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: Some("page-parity-create-page".to_string()),
                operations: vec![Operation::CreatePage {
                    id: page2_id.clone(),
                    name: "  Landing  ".to_string(),
                }],
            })
            .unwrap();
        assert_eq!(created.revision, rev + 1);
        assert_eq!(created.changed_ids, vec![page2_id.clone()]);
        assert_eq!(created.undo_ref, Some(rev));
        assert_eq!(store.current.manifest.pages.len(), 2);
        let page2 = &store.current.manifest.pages[1];
        assert_eq!(page2.id, page2_id);
        assert_eq!(page2.name, "Landing");
        assert!(page2.nodes.is_empty());
        assert!(page2.ordered_root_ids.is_empty());
        assert_eq!(store.current.manifest.pages[0].id, page1_id);
        assert!(validate_strict(&store.current).is_ok());

        let rename_preview = store
            .preview_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::RenamePage {
                    id: page2_id.clone(),
                    name: "  Home  ".to_string(),
                }],
            })
            .unwrap();
        assert_eq!(rename_preview.changed_ids, vec![page2_id.clone()]);
        assert_eq!(rename_preview.diff.modified_ids, vec![page2_id.clone()]);
        assert_eq!(store.current.manifest.pages[1].name, "Landing");

        let renamed = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: Some("page-parity-rename-page".to_string()),
                operations: vec![Operation::RenamePage {
                    id: page2_id.clone(),
                    name: "  Home  ".to_string(),
                }],
            })
            .unwrap();
        assert_eq!(renamed.revision, rev + 2);
        assert_eq!(renamed.changed_ids, vec![page2_id.clone()]);
        assert_eq!(store.current.manifest.pages[1].name, "Home");
        assert_eq!(store.current.manifest.pages[1].id, page2_id);
        assert_eq!(store.current.manifest.pages[0].id, page1_id);
        assert!(validate_strict(&store.current).is_ok());

        let page2_node_id = Id::parse("page-2-root").unwrap();
        let page2_node = make_node(page2_node_id.clone(), NodeKind::Rect, None);
        let added = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: Some("page-parity-create-node".to_string()),
                operations: vec![Operation::CreateNode {
                    node: page2_node,
                    page_id: Some(page2_id.clone()),
                }],
            })
            .unwrap();
        assert_eq!(added.revision, rev + 3);
        assert_eq!(added.changed_ids, vec![page2_node_id.clone()]);
        assert_eq!(store.current.manifest.pages[0].nodes.len(), 1);
        assert_eq!(store.current.manifest.pages[0].nodes[0].id, root_id);
        assert_eq!(
            store.current.manifest.pages[1]
                .nodes
                .iter()
                .map(|node| node.id.clone())
                .collect::<Vec<_>>(),
            vec![page2_node_id.clone()]
        );
        assert_eq!(
            store.current.manifest.pages[1].ordered_root_ids,
            vec![page2_node_id.clone()]
        );
        assert!(validate_strict(&store.current).is_ok());

        // Legacy default: a root node without page_id still targets pages[0].
        let legacy_node_id = Id::parse("legacy-root").unwrap();
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::CreateNode {
                    node: make_node(legacy_node_id.clone(), NodeKind::Rect, None),
                    page_id: None,
                }],
            })
            .unwrap();
        assert!(
            store.current.manifest.pages[0]
                .nodes
                .iter()
                .any(|node| node.id == legacy_node_id)
        );
        assert_eq!(store.current.manifest.pages[1].nodes.len(), 1);

        let undo_default = store.undo().unwrap();
        assert_eq!(undo_default.revision, rev + 5);
        assert!(
            !store.current.manifest.pages[0]
                .nodes
                .iter()
                .any(|node| node.id == legacy_node_id)
        );
        let undo_node = store.undo().unwrap();
        assert_eq!(undo_node.revision, rev + 6);
        assert!(store.current.manifest.pages[1].nodes.is_empty());
        let undo_rename = store.undo().unwrap();
        assert_eq!(undo_rename.revision, rev + 7);
        assert_eq!(store.current.manifest.pages[1].name, "Landing");
        let undo_create = store.undo().unwrap();
        assert_eq!(undo_create.revision, rev + 8);
        assert_eq!(store.current.manifest.pages.len(), 1);
        assert_eq!(store.current.manifest.pages[0].id, page1_id);
        assert!(validate_strict(&store.current).is_ok());

        let redo_create = store.redo().unwrap();
        assert_eq!(redo_create.revision, rev + 9);
        assert_eq!(store.current.manifest.pages.len(), 2);
        assert_eq!(store.current.manifest.pages[1].id, page2_id);
        assert_eq!(store.current.manifest.pages[1].name, "Landing");
        assert_eq!(store.current.manifest.revision, rev + 9);
    }

    #[test]
    fn invalid_page_commands_roll_back_without_mutation() {
        let mut store = make_store();
        let page1_id = store.current.manifest.pages[0].id.clone();
        let root_id = store.current.manifest.pages[0].ordered_root_ids[0].clone();
        let rev = store.revision();
        let before = to_json(&store.current).unwrap();

        let duplicate_page = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::CreatePage {
                    id: page1_id.clone(),
                    name: "Duplicate".to_string(),
                }],
            })
            .unwrap_err();
        assert!(matches!(
            duplicate_page,
            CommandError::Validation(ValidationError::DuplicateId(_))
        ));

        let duplicate_node_id = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::CreatePage {
                    id: root_id.clone(),
                    name: "Shadow Node".to_string(),
                }],
            })
            .unwrap_err();
        assert!(matches!(
            duplicate_node_id,
            CommandError::Validation(ValidationError::DuplicateId(_))
        ));

        for name in ["   ".to_string(), "x".repeat(81), "😀".repeat(41)] {
            let err = store
                .apply_batch(&Batch {
                    expected_revision: rev,
                    idempotency_key: None,
                    operations: vec![Operation::CreatePage {
                        id: Id::parse("page-2").unwrap(),
                        name,
                    }],
                })
                .unwrap_err();
            assert!(matches!(
                err,
                CommandError::Validation(ValidationError::InvalidFormat(_))
            ));
        }

        let missing_page = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::RenamePage {
                    id: Id::parse("page-missing").unwrap(),
                    name: "Home".to_string(),
                }],
            })
            .unwrap_err();
        assert!(matches!(missing_page, CommandError::NodeNotFound(_)));

        let empty_rename = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::RenamePage {
                    id: page1_id.clone(),
                    name: "".to_string(),
                }],
            })
            .unwrap_err();
        assert!(matches!(
            empty_rename,
            CommandError::Validation(ValidationError::InvalidFormat(_))
        ));

        let missing_target_page = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::CreateNode {
                    node: make_node(Id::parse("lost-root").unwrap(), NodeKind::Rect, None),
                    page_id: Some(Id::parse("page-missing").unwrap()),
                }],
            })
            .unwrap_err();
        assert!(matches!(missing_target_page, CommandError::NodeNotFound(_)));

        assert_eq!(store.revision(), rev);
        assert_eq!(to_json(&store.current).unwrap(), before);

        // 80 UTF-16 code units are accepted, matching TS string length.
        let emoji_80 = "😀".repeat(40);
        let accepted = store
            .apply_batch(&Batch {
                expected_revision: rev,
                idempotency_key: None,
                operations: vec![Operation::CreatePage {
                    id: Id::parse("page-utf16").unwrap(),
                    name: emoji_80.clone(),
                }],
            })
            .unwrap();
        assert_eq!(accepted.revision, rev + 1);
        assert_eq!(store.current.manifest.pages[1].name, emoji_80);

        // A failed later operation rolls back an earlier CreatePage in the same batch.
        let rev_after = store.revision();
        let before_rollback = to_json(&store.current).unwrap();
        let rollback = store
            .apply_batch(&Batch {
                expected_revision: rev_after,
                idempotency_key: None,
                operations: vec![
                    Operation::CreatePage {
                        id: Id::parse("page-temp").unwrap(),
                        name: "Temporary".to_string(),
                    },
                    Operation::RenamePage {
                        id: Id::parse("page-missing").unwrap(),
                        name: "Home".to_string(),
                    },
                ],
            })
            .unwrap_err();
        assert!(matches!(rollback, CommandError::NodeNotFound(_)));
        assert_eq!(store.revision(), rev_after);
        assert_eq!(to_json(&store.current).unwrap(), before_rollback);
        assert!(
            !store
                .current
                .manifest
                .pages
                .iter()
                .any(|p| p.id.as_str() == "page-temp")
        );

        // A deleted node id cannot be reallocated as a page id in the same batch.
        let deleted_batch = store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![
                    Operation::DeleteNode {
                        id: root_id.clone(),
                    },
                    Operation::CreatePage {
                        id: root_id.clone(),
                        name: "Reuse".to_string(),
                    },
                ],
            })
            .unwrap_err();
        assert!(matches!(
            deleted_batch,
            CommandError::Validation(ValidationError::DuplicateId(_))
        ));
        assert_eq!(store.revision(), rev_after);
        assert!(
            store.current.manifest.pages[0]
                .nodes
                .iter()
                .any(|n| n.id == root_id)
        );
    }
}

#[cfg(test)]
mod project_font_tests {
    use super::*;

    #[test]
    fn a_used_font_stays_and_the_others_can_be_edited_and_undone() {
        let document =
            lh_core::from_json(include_str!("../../adapter/fixtures/m1-04-rects.json")).unwrap();
        let mut store = DocumentStore::new(document).unwrap();
        let font = |byte: &str, family: &str| -> Operation {
            serde_json::from_value(serde_json::json!({"AddProjectFont": {"font": {
                "sha256": byte.repeat(32), "family": family, "name": "box.ttf", "weight": 400,
                "license": "not stated", "source": {"kind": "file"}
            }}}))
            .unwrap()
        };
        let run = |store: &mut DocumentStore, operation: Operation| {
            let batch = Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![operation],
            };
            store.apply_batch(&batch).map(|_| ())
        };
        run(&mut store, font("aa", "Box Sans")).unwrap();
        let styled: Operation = serde_json::from_value(serde_json::json!({"CreateToken": {"token": {
            "id": "ty", "name": "Heading", "kind": "typography", "alias": null,
            "value": {"font_family": "Box Sans", "font_size": 20.0, "line_height": 24.0, "font_weight": 700}
        }}}))
        .unwrap();
        run(&mut store, styled).unwrap();
        let remove = Operation::RemoveProjectFont {
            sha256: "aa".repeat(32),
        };
        let refused = run(&mut store, remove.clone()).unwrap_err();
        assert!(
            matches!(&refused, CommandError::FontInUse(by) if by == "Heading"),
            "{refused}"
        );
        let license = Operation::SetProjectFontLicense {
            sha256: "aa".repeat(32),
            license: "  SIL OFL 1.1 ".to_string(),
        };
        run(&mut store, license).unwrap();
        assert_eq!(store.current.fonts[0].license, "SIL OFL 1.1");
        run(
            &mut store,
            Operation::DeleteToken {
                id: Id::parse("ty").unwrap(),
            },
        )
        .unwrap();
        run(&mut store, remove).unwrap();
        assert!(store.current.fonts.is_empty());
        store.undo().unwrap();
        assert_eq!(store.current.fonts.len(), 1);
    }
}

#[cfg(test)]
mod paint_field_tests {
    use super::*;
    use serde_json::{Value, json};

    fn store() -> DocumentStore {
        let document =
            lh_core::from_json(include_str!("../../core/fixtures/minimal.json")).unwrap();
        DocumentStore::new(document).unwrap()
    }

    fn run(store: &mut DocumentStore, patches: &[Value]) -> Result<(), String> {
        let operations = patches
            .iter()
            .map(|patch| json!({"UpdateNode": {"id": "root", "patch": patch}}))
            .map(|op| serde_json::from_value(op).map_err(|error| error.to_string()))
            .collect::<Result<Vec<Operation>, _>>()?;
        let batch = Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations,
        };
        store
            .apply_batch(&batch)
            .map(|_| ())
            .map_err(|error| error.to_string())
    }

    fn root(store: &DocumentStore) -> Value {
        serde_json::to_value(&store.current.manifest.pages[0].nodes[0]).unwrap()
    }

    #[test]
    fn color_emoji_are_switched_on_and_off_in_one_step_each() {
        let mut store = store();
        let apply = |store: &mut DocumentStore, emoji: bool| {
            let operation: Operation =
                serde_json::from_value(json!({"SetFallbackFonts": {"emoji": emoji}})).unwrap();
            let batch = Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![operation],
            };
            store.apply_batch(&batch).map(|_| ())
        };
        apply(&mut store, true).unwrap();
        assert_eq!(
            store.current.script_fonts,
            Some(lh_core::ScriptFonts {
                emoji: true,
                cjk: None
            })
        );
        store.undo().unwrap();
        assert_eq!(store.current.script_fonts, None);
        store.redo().unwrap();
        apply(&mut store, false).unwrap();
        assert_eq!(store.current.script_fonts, None);
        assert!(serde_json::from_value::<Operation>(json!({"SetFallbackFonts": {}})).is_err());
    }

    #[test]
    fn pictures_that_move_are_named_sorted_and_undoable() {
        let mut store = store();
        let apply = |store: &mut DocumentStore, op: Value| {
            let operation: Operation = serde_json::from_value(op).unwrap();
            let batch = Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![operation],
            };
            store.apply_batch(&batch).map(|_| ())
        };
        let a = "a".repeat(64);
        let b = "b".repeat(64);
        apply(
            &mut store,
            json!({"SetAnimatedPictures": {"add": [b.clone(), a.clone()]}}),
        )
        .unwrap();
        assert_eq!(
            store.current.animated_pictures,
            Some(vec![a.clone(), b.clone()])
        );
        apply(
            &mut store,
            json!({"SetAnimatedPictures": {"add": [a.clone()]}}),
        )
        .unwrap();
        assert_eq!(
            store.current.animated_pictures,
            Some(vec![a.clone(), b.clone()])
        );
        apply(&mut store, json!({"SetAnimatedPictures": {"remove": [a]}})).unwrap();
        assert_eq!(store.current.animated_pictures, Some(vec![b]));
        store.undo().unwrap();
        assert_eq!(
            store.current.animated_pictures,
            Some(vec!["a".repeat(64), "b".repeat(64)])
        );
        store.undo().unwrap();
        assert_eq!(
            store.current.animated_pictures,
            Some(vec!["a".repeat(64), "b".repeat(64)])
        );
        store.undo().unwrap();
        assert_eq!(store.current.animated_pictures, None);
        assert!(
            apply(
                &mut store,
                json!({"SetAnimatedPictures": {"add": ["nope"]}})
            )
            .is_err()
        );
    }

    #[test]
    fn a_page_takes_a_canvas_color_and_loses_it_again() {
        let mut store = store();
        let page = store.current.manifest.pages[0].id.to_string();
        let set = |color: Value| {
            serde_json::from_value::<Operation>(
                json!({"SetPageCanvas": {"id": page, "color": color}}),
            )
        };
        let apply = |store: &mut DocumentStore, operation| {
            let batch = Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![operation],
            };
            store.apply_batch(&batch).map(|_| ())
        };
        let color = |store: &DocumentStore| {
            serde_json::to_value(&store.current.manifest.pages[0]).unwrap()["canvas_color"].clone()
        };
        let grey = json!({"r": 30, "g": 31, "b": 36, "a": 255});
        apply(&mut store, set(grey.clone()).unwrap()).unwrap();
        assert_eq!(color(&store), grey);
        let see_through = json!({"r": 30, "g": 31, "b": 36, "a": 0});
        assert!(apply(&mut store, set(see_through).unwrap()).is_err());
        assert_eq!(color(&store), grey);
        apply(&mut store, set(Value::Null).unwrap()).unwrap();
        assert_eq!(color(&store), Value::Null);
        store.undo().unwrap();
        assert_eq!(color(&store), grey);
        // A command that does not say which color is no command.
        assert!(
            serde_json::from_value::<Operation>(json!({"SetPageCanvas": {"id": page}})).is_err()
        );
    }

    #[test]
    fn a_frame_stops_clipping_and_clips_again() {
        let mut store = store();
        run(&mut store, &[json!({"clip_content": false})]).unwrap();
        assert_eq!(root(&store)["clip_content"], json!(false));
        for back in [json!(true), Value::Null] {
            run(&mut store, &[json!({ "clip_content": back })]).unwrap();
            assert!(root(&store).get("clip_content").is_none());
            store.undo().unwrap();
            assert_eq!(root(&store)["clip_content"], json!(false));
        }
    }

    #[test]
    fn four_sides_are_written_as_none_and_a_refused_batch_changes_nothing() {
        let mut store = store();
        let stroke = |sides: Value| {
            json!({"surface": {"strokes": [{"id": "s1", "visible": true, "thickness": 2.0,
                "align": "inner", "cap": "butt", "join": "miter", "dash": [],
                "color": {"r": 0, "g": 0, "b": 0, "a": 255}, "sides": sides}]}})
        };
        run(
            &mut store,
            &[stroke(json!(["top", "right", "bottom", "left"]))],
        )
        .unwrap();
        assert!(root(&store)["surface"]["strokes"][0].get("sides").is_none());
        let before = store.current.clone();
        let error = run(
            &mut store,
            &[json!({"name": "kept out"}), stroke(json!(["left", "top"]))],
        )
        .unwrap_err();
        assert!(error.contains("sides"), "{error}");
        assert_eq!(store.current, before);
    }

    #[test]
    fn shadows_blurs_and_blend_modes_are_commands_with_undo() {
        let mut store = store();
        let before = store.current.clone();
        let surface = json!({"surface": {
            "shadows": [{"id": "d", "visible": true, "kind": "outer", "blur": 4.0, "spread": 0.0,
                "offset_x": 0.0, "offset_y": 2.0, "color": {"r": 0, "g": 0, "b": 0, "a": 90},
                "behind": true}],
            "blur": {"kind": "layer", "radius": 2.0,
                "progressive": {"x0": 0.5, "y0": 0.0, "x1": 0.5, "y1": 1.0, "start": 0.0}},
            "more_blur": [{"kind": "background", "radius": 6.0}],
            "blend": {"mode": "soft-light", "isolated": false}
        }});
        run(&mut store, std::slice::from_ref(&surface)).unwrap();
        assert_eq!(root(&store)["surface"], surface["surface"]);
        let saved: Value =
            serde_json::from_str(&lh_core::to_json(&store.current).unwrap()).unwrap();
        assert_eq!(
            saved["manifest"]["required_features"],
            json!(["paint.blend.2", "paint.effects.2"])
        );
        store.undo().unwrap();
        assert_eq!(store.current.manifest.pages, before.manifest.pages);
        store.redo().unwrap();
        assert_eq!(root(&store)["surface"], surface["surface"]);

        // One value out of range refuses the batch with everything beside it.
        let kept = store.current.clone();
        let too_many = json!({"surface": {"blur": {"kind": "layer", "radius": 1.0},
            "more_blur": [{"kind": "layer", "radius": 1.0}, {"kind": "layer", "radius": 1.0},
                {"kind": "layer", "radius": 1.0}, {"kind": "layer", "radius": 1.0}]}});
        let error = run(&mut store, &[json!({"name": "kept out"}), too_many]).unwrap_err();
        assert!(error.contains("more_blur"), "{error}");
        assert_eq!(store.current, kept);
    }
}

#[cfg(test)]
mod export_settings_tests {
    use super::*;
    use serde_json::{Value, json};

    /// A page with a layer and one export area.
    fn start() -> (DocumentStore, String, String) {
        let mut document =
            lh_core::from_json(include_str!("../../adapter/fixtures/m1-04-rects.json")).unwrap();
        let page = &mut document.manifest.pages[0];
        page.export_areas = vec![lh_core::editor_fields::ExportArea {
            id: Id::parse("area-1").unwrap(),
            name: "Area".to_string(),
            rect: lh_core::editor_fields::ExportAreaRect {
                x: 0.into(),
                y: 0.into(),
                width: 100.into(),
                height: 100.into(),
            },
            export_settings: None,
        }];
        let page_id = page.id.to_string();
        let layer = page.nodes[0].id.to_string();
        (DocumentStore::new(document).unwrap(), page_id, layer)
    }

    fn apply(store: &mut DocumentStore, operation: Value) -> Result<(), String> {
        let operation = serde_json::from_value(operation).map_err(|error| error.to_string())?;
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![operation],
            })
            .map(|_| ())
            .map_err(|error| error.to_string())
    }

    #[test]
    fn the_commands_do_what_the_shared_cases_say() {
        let all: Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/export-settings-cases.json"
        ))
        .unwrap();
        for case in all["commands"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let (mut store, page, layer) = start();
            for step in case["steps"].as_array().unwrap() {
                let operation = match step["do"].as_str().unwrap() {
                    "undo" => {
                        store.undo().unwrap();
                        continue;
                    }
                    "layer_rows" => json!({"UpdateNode": {
                        "id": layer, "patch": {"export_settings": step["rows"]}
                    }}),
                    "area_rows" => json!({"UpdateExportArea": {
                        "page_id": page, "id": "area-1", "patch": {"export_settings": step["rows"]}
                    }}),
                    "presets" => json!({"SetExportPresets": {"presets": step["presets"]}}),
                    other => panic!("{name}: no step {other}"),
                };
                let before = serde_json::to_value(&store.current).unwrap();
                match (apply(&mut store, operation), step.get("error")) {
                    (Ok(()), None) => {}
                    (Err(message), Some(error)) => {
                        let error = error.as_str().unwrap();
                        assert!(message.contains(error), "{name}: {message}");
                        assert_eq!(
                            serde_json::to_value(&store.current).unwrap(),
                            before,
                            "{name}"
                        );
                    }
                    (result, _) => panic!("{name}: {result:?}"),
                }
            }
            let page = &store.current.manifest.pages[0];
            let after = &case["after"];
            let rows = |rows: &Option<Value>| rows.clone().unwrap_or(Value::Null);
            assert_eq!(
                rows(&page.nodes[0].export_settings),
                after["layer"],
                "{name}"
            );
            assert_eq!(
                rows(&page.export_areas[0].export_settings),
                after["area"],
                "{name}"
            );
            assert_eq!(
                rows(&store.current.export_presets),
                after["presets"],
                "{name}"
            );
        }
    }
}

#[cfg(test)]
mod element_commands {
    use super::*;
    use serde_json::{Value, json};

    fn cases() -> Value {
        serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/page-structure-cases.json"
        ))
        .unwrap()
    }

    fn store() -> DocumentStore {
        DocumentStore::new(lh_core::from_json(&cases()["document"].to_string()).unwrap()).unwrap()
    }

    fn apply(store: &mut DocumentStore, operation: Value) -> Result<(), String> {
        let operation = serde_json::from_value(operation).map_err(|error| error.to_string())?;
        let batch = Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: vec![operation],
        };
        store
            .apply_batch(&batch)
            .map(|_| ())
            .map_err(|error| error.to_string())
    }

    fn set(store: &mut DocumentStore, id: &str, element: &Value) -> Result<(), String> {
        apply(
            store,
            json!({"UpdateNode": {"id": id, "patch": {"element": element}}}),
        )
    }

    fn stored(store: &DocumentStore, id: &str) -> Value {
        let out: Value = serde_json::from_str(&lh_core::to_json(&store.current).unwrap()).unwrap();
        out["manifest"]["pages"][0]["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|node| node["id"] == id)
            .and_then(|node| node.get("element").cloned())
            .unwrap_or(Value::Null)
    }

    #[test]
    fn the_shared_command_cases() {
        for case in cases()["commands"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let target = case["target"].as_str().unwrap();
            let mut store = store();
            set(&mut store, "card", &json!({"tag": "section"})).unwrap();
            let before = lh_core::to_json(&store.current).unwrap();
            let result = set(&mut store, target, &case["element"]);
            assert_eq!(
                result.is_ok(),
                case["ok"].as_bool().unwrap(),
                "{name}: {result:?}"
            );
            if result.is_ok() {
                assert_eq!(stored(&store, target), case["kept"], "{name}");
            } else {
                assert_eq!(lh_core::to_json(&store.current).unwrap(), before, "{name}");
            }
        }
    }

    #[test]
    fn detaching_merges_the_instance_over_the_component() {
        let mut store = store();
        set(&mut store, "one", &json!({"tag": "li"})).unwrap();
        apply(
            &mut store,
            json!({"DetachInstance": {"instance_id": "one"}}),
        )
        .unwrap();
        assert_eq!(stored(&store, "one"), json!({"tag": "li", "role": "group"}));
    }

    #[test]
    fn the_shared_detach_cases() {
        for case in cases()["detach"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let mut doc = cases()["document"].clone();
            doc["components"][0]["nodes"][0]["element"] = case["component"].clone();
            doc["manifest"]["pages"][0]["nodes"]
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .find(|node| node["id"] == "one")
                .unwrap()["element"] = case["instance"].clone();
            let mut store =
                DocumentStore::new(lh_core::from_json(&doc.to_string()).unwrap()).unwrap();
            apply(
                &mut store,
                json!({"DetachInstance": {"instance_id": "one"}}),
            )
            .unwrap();
            assert_eq!(stored(&store, "one"), case["kept"], "{name}");
        }
    }

    #[test]
    fn a_layer_link_sets_and_removes_by_command() {
        let mut store = store();
        apply(
            &mut store,
            json!({"UpdateNode": {"id": "title", "patch": {"link": {"to": "page:page-1"}}}}),
        )
        .unwrap();
        let out: Value = serde_json::from_str(&lh_core::to_json(&store.current).unwrap()).unwrap();
        assert!(
            out["manifest"]["required_features"]
                .as_array()
                .unwrap()
                .iter()
                .any(|name| name == "links.site.1")
        );
        let missing = apply(
            &mut store,
            json!({"UpdateNode": {"id": "title", "patch": {"link": {"to": "page:nope"}}}}),
        );
        assert!(missing.unwrap_err().contains("nope"));
        apply(
            &mut store,
            json!({"UpdateNode": {"id": "title", "patch": {"link": null}}}),
        )
        .unwrap();
    }

    #[test]
    fn a_new_instance_does_not_copy_the_record() {
        let mut store = store();
        apply(
            &mut store,
            json!({"CreateInstance": {"id": "two", "component_id": "card-component", "page_id": "page-1"}}),
        )
        .unwrap();
        assert_eq!(stored(&store, "two"), Value::Null);
    }
}

#[cfg(test)]
mod reading_commands {
    use super::*;
    use serde_json::{Value, json};

    fn cases() -> Value {
        serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/screen-reader-cases.json"
        ))
        .unwrap()
    }

    fn open(doc: &Value) -> DocumentStore {
        DocumentStore::new(lh_core::from_json(&doc.to_string()).unwrap()).unwrap()
    }

    fn apply(store: &mut DocumentStore, operation: Value) -> Result<(), String> {
        let operation = serde_json::from_value(operation).map_err(|error| error.to_string())?;
        let batch = Batch {
            expected_revision: store.revision(),
            idempotency_key: None,
            operations: vec![operation],
        };
        store
            .apply_batch(&batch)
            .map(|_| ())
            .map_err(|error| error.to_string())
    }

    fn set(store: &mut DocumentStore, id: &str, record: &Value) -> Result<(), String> {
        apply(
            store,
            json!({"UpdateNode": {"id": id, "patch": {"accessibility": record}}}),
        )
    }

    fn whole(store: &DocumentStore) -> Value {
        serde_json::from_str(&lh_core::to_json(&store.current).unwrap()).unwrap()
    }

    fn stored(store: &DocumentStore, id: &str) -> Value {
        whole(store)["manifest"]["pages"][0]["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|node| node["id"] == id)
            .and_then(|node| node.get("accessibility").cloned())
            .unwrap_or(Value::Null)
    }

    #[test]
    fn the_shared_command_cases() {
        for case in cases()["commands"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let target = case["target"].as_str().unwrap();
            let mut store = open(&cases()["document"]);
            set(&mut store, "card", &json!({"label": "Before"})).unwrap();
            let before = lh_core::to_json(&store.current).unwrap();
            let result = set(&mut store, target, &case["accessibility"]);
            assert_eq!(
                result.is_ok(),
                case["ok"].as_bool().unwrap(),
                "{name}: {result:?}"
            );
            if result.is_ok() {
                assert_eq!(stored(&store, target), case["kept"], "{name}");
            } else {
                assert_eq!(lh_core::to_json(&store.current).unwrap(), before, "{name}");
            }
        }
    }

    #[test]
    fn the_shared_language_commands() {
        for case in cases()["set_language"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let mut store = open(&cases()["document"]);
            let before = lh_core::to_json(&store.current).unwrap();
            let operation = |language: &Value| {
                let mut body = json!({"language": language});
                if !case["page_id"].is_null() {
                    body["page_id"] = case["page_id"].clone();
                }
                json!({"SetLanguage": body})
            };
            let result = apply(&mut store, operation(&case["language"]));
            assert_eq!(
                result.is_ok(),
                case["ok"].as_bool().unwrap(),
                "{name}: {result:?}"
            );
            if result.is_err() {
                assert_eq!(lh_core::to_json(&store.current).unwrap(), before, "{name}");
                continue;
            }
            let owner = |store: &DocumentStore| {
                let manifest = whole(store)["manifest"].clone();
                if case["page_id"].is_null() {
                    manifest
                } else {
                    manifest["pages"][1].clone()
                }
            };
            assert_eq!(owner(&store)["language"], case["language"], "{name}");
            apply(&mut store, operation(&Value::Null)).unwrap();
            assert!(owner(&store).get("language").is_none(), "{name}");
        }
    }

    /// `null` takes the choice away; a command that does not say anything about it must not.
    #[test]
    fn a_language_command_without_a_language_is_refused() {
        let mut store = open(&cases()["document"]);
        apply(&mut store, json!({"SetLanguage": {"language": "pl"}})).unwrap();
        for body in [json!({}), json!({"lang": "de"})] {
            let result = apply(&mut store, json!({ "SetLanguage": body }));
            assert!(result.is_err(), "{body}");
            assert_eq!(whole(&store)["manifest"]["language"], "pl", "{body}");
        }
    }

    #[test]
    fn the_shared_detach_cases() {
        for case in cases()["detach"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let instance = case["instance"].as_str().unwrap();
            let mut doc = cases()["document"].clone();
            let layer = doc["manifest"]["pages"][0]["nodes"]
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .find(|node| node["id"] == instance)
                .unwrap();
            if !case["own"].is_null() {
                layer["accessibility"] = case["own"].clone();
            }
            if !case["swap"].is_null() {
                layer["overrides"] = json!({"icon": {
                    "icon": case["swap"],
                    "drawing_box": {"width": 24, "height": 24, "line_width": 2},
                    "curves": [{"id": "c1", "p0": {"x": 3, "y": 3}, "p1": {"x": 21, "y": 3}, "c1": {"x": 9, "y": 3}, "c2": {"x": 15, "y": 3}}]
                }});
            }
            let mut store = open(&doc);
            apply(
                &mut store,
                json!({"DetachInstance": {"instance_id": instance}}),
            )
            .unwrap();
            assert_eq!(stored(&store, instance), case["kept"], "{name}");
        }
    }
}

#[cfg(test)]
mod links_random {
    use super::*;
    use serde_json::{Value, json};

    fn rng(seed: u32) -> impl FnMut() -> f64 {
        let mut state = seed;
        move || {
            state = state.wrapping_add(0x6d2b79f5);
            let mut t = state;
            t = (t ^ (t >> 15)).wrapping_mul(t | 1);
            t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
            (((t ^ (t >> 14)) as f64) / 4_294_967_296.0)
        }
    }

    fn node_json(id: &str, kind: &str, parent: Option<&str>, extra: Value) -> Value {
        let mut node = json!({
            "id": id, "kind": kind, "name": id,
            "parent_id": parent, "children": [], "visible": true, "locked": false,
            "geometry": { "x": 0.0, "y": 0.0, "width": 200.0, "height": 40.0, "rotation": 0.0 },
            "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0.0, 0.0], "max": [10000.0, 10000.0],
            "paint": { "solid": { "r": 255, "g": 255, "b": 255, "a": 255 } },
            "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null,
        });
        if let Value::Object(extra) = extra {
            if let Value::Object(map) = &mut node {
                map.extend(extra);
            }
        }
        node
    }

    fn base() -> lh_core::Document {
        let mut root = node_json("root", "frame", None, json!({}));
        root["children"] = json!(["heading", "body", "menu"]);
        let doc = json!({
            "manifest": {
                "format_version": 1, "document_id": "doc-random", "project_id": "proj-random", "title": "Random",
                "created_at": "2026-12-26T00:00:00.000Z", "updated_at": "2026-12-26T00:00:00.000Z",
                "pages": [
                    { "id": "page-1", "name": "Page 1", "nodes": [root,
                        node_json("heading", "text", Some("root"), json!({"paint": {"solid": {"r": 24, "g": 27, "b": 42, "a": 255}}, "text": {"characters": "Welcome", "font_id": "inter-regular-4.0", "font_size": 28}})),
                        node_json("body", "text", Some("root"), json!({"paint": {"solid": {"r": 24, "g": 27, "b": 42, "a": 255}}, "text": {"characters": "Read the docs", "font_id": "inter-regular-4.0", "font_size": 16}})),
                        node_json("menu", "frame", Some("root"), json!({})) ],
                      "ordered_root_ids": ["root"] },
                    { "id": "page-2", "name": "Page 2", "nodes": [], "ordered_root_ids": [] },
                ],
                "active_branch": null, "revision": 1,
            },
            "tokens": [], "components": [],
        });
        lh_core::from_json(&doc.to_string()).unwrap()
    }

    fn stripped(document: &lh_core::Document) -> Value {
        let mut value: Value = serde_json::from_str(&lh_core::to_json(document).unwrap()).unwrap();
        if let Some(manifest) = value.get_mut("manifest") {
            manifest.as_object_mut().map(|map| {
                map.remove("revision");
                map.remove("updated_at");
            });
        }
        value
    }

    #[test]
    fn two_hundred_random_documents_with_links() {
        const TARGETS: [&str; 6] = [
            "page:page-1",
            "page:page-2",
            "node:heading",
            "https://example.com",
            "page:ghost",
            "",
        ];
        let mut digest: u32 = 0;
        for seed in 1..=200u32 {
            let mut rand = rng(seed);
            let mut store = DocumentStore::new(base()).unwrap();
            let mut created: i32 = 0;
            let mut component_id: Option<String> = None;
            for i in 0..30usize {
                let pick = (rand() * 11.0) as usize;
                let target = TARGETS[(rand() * TARGETS.len() as f64) as usize];
                let op: Value = match pick {
                    0 => {
                        let id = ["heading", "menu", "root"][(rand() * 3.0) as usize];
                        if target.is_empty() {
                            json!({"UpdateNode": {"id": id, "patch": {"link": null}}})
                        } else {
                            json!({"UpdateNode": {"id": id, "patch": {"link": {"to": target}}}})
                        }
                    }
                    1 => {
                        json!({"UpdateNode": {"id": "heading", "patch": {"name": format!("heading-{seed}-{i}")}}})
                    }
                    2 => {
                        if target.is_empty() {
                            json!({"FormatText": {"id": "body", "start": 0, "end": 4, "format": {"link": null}}})
                        } else if target.starts_with("https") {
                            json!({"FormatText": {"id": "body", "start": 0, "end": 4, "format": {"link": target, "link_new_tab": true}}})
                        } else {
                            json!({"FormatText": {"id": "body", "start": 0, "end": 4, "format": {"link": target}}})
                        }
                    }
                    3 => {
                        let id = format!("n-{seed}-{created}");
                        created += 1;
                        json!({"CreateNode": {"node": node_json(&id, "rect", Some("menu"), json!({})), "page_id": "page-1"}})
                    }
                    4 if created > 0 => {
                        created -= 1;
                        json!({"DeleteNode": {"id": format!("n-{seed}-{created}")}})
                    }
                    5 => json!({"MoveNode": {"id": "menu", "parent_id": "root"}}),
                    6 => {
                        let _ = store.undo();
                        continue;
                    }
                    8 => {
                        let id = format!("g-{seed}-{created}");
                        created += 1;
                        json!({"CreateNode": {"node": node_json(&id, "group", Some("menu"), json!({})), "page_id": "page-1"}})
                    }
                    9 => {
                        let id = format!("comp-{seed}");
                        component_id = Some(id.clone());
                        let root = node_json(
                            &format!("{id}-root"),
                            "rect",
                            None,
                            json!({"link": {"to": "page:page-1"}}),
                        );
                        json!({"CreateComponent": {"component": {"id": id, "name": id, "root_node_id": format!("{id}-root"), "nodes": [root], "overrides_whitelist": ["link"]}}})
                    }
                    10 if component_id.is_some() => {
                        json!({"CreateInstance": {"id": format!("inst-{seed}-{i}"), "component_id": component_id.clone().unwrap(), "parent_id": "menu", "geometry": {"x": 0.0, "y": 0.0, "width": 200.0, "height": 40.0, "rotation": 0.0}}})
                    }
                    _ => {
                        let _ = store.redo();
                        continue;
                    }
                };
                let before = stripped(&store.current);
                let operation: Operation = serde_json::from_value(op).unwrap();
                let batch = Batch {
                    expected_revision: store.revision(),
                    idempotency_key: None,
                    operations: vec![operation],
                };
                if store.apply_batch(&batch).is_ok() {
                    lh_core::validate_strict(&store.current).unwrap();
                    store.undo().unwrap();
                    assert_eq!(stripped(&store.current), before, "seed {seed} undo bytes");
                    store.redo().unwrap();
                }
            }
            lh_core::validate_strict(&store.current).unwrap();
            let projection = store
                .current
                .manifest
                .pages
                .iter()
                .flat_map(|page| page.nodes.iter())
                .map(|node| {
                    let runs = node.text.as_ref().map_or(String::new(), |body| {
                        body.runs
                            .iter()
                            .map(|run| {
                                format!(
                                    "{}-{}:{}{}",
                                    run.start,
                                    run.end,
                                    run.style.link.as_deref().unwrap_or(""),
                                    if run.style.link_new_tab { "+nt" } else { "" }
                                )
                            })
                            .collect::<Vec<_>>()
                            .join(",")
                    });
                    format!(
                        "{}:{}|{}",
                        node.id,
                        node.link
                            .as_ref()
                            .and_then(|link| link.get("to"))
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or(""),
                        runs
                    )
                })
                .collect::<Vec<_>>()
                .join(";");
            for code in projection.chars() {
                digest = digest.wrapping_mul(31).wrapping_add(code as u32);
            }
        }
        assert_eq!(digest, 3735997878);
    }

    /// The layer `root` and all under it, copied with new ids as the editor pastes them: links
    /// among the copied layers point at the copies and, from another project, a link to what this
    /// one does not have is left out.
    fn pasted(
        from: &lh_core::Document,
        root: &str,
        known: Option<&lh_core::Document>,
        page: &str,
        made: &mut u32,
    ) -> Vec<Value> {
        let nodes: Vec<&lh_core::Node> = from
            .manifest
            .pages
            .iter()
            .flat_map(|page| page.nodes.iter())
            .collect();
        let mut order = vec![root.to_string()];
        let mut at = 0;
        while at < order.len() {
            if let Some(node) = nodes.iter().find(|n| n.id.as_str() == order[at]) {
                order.extend(node.children.iter().map(|id| id.as_str().to_string()));
            }
            at += 1;
        }
        let ids: std::collections::HashMap<String, String> = order
            .iter()
            .map(|id| {
                *made += 1;
                (id.clone(), format!("copy-{made}"))
            })
            .collect();
        order
            .iter()
            .filter_map(|id| nodes.iter().find(|n| n.id.as_str() == id))
            .map(|node| {
                let mut copy = (*node).clone();
                if let Some(known) = known {
                    let keep = |target: &str| {
                        let id = target.split_once(':').map_or("", |(_, id)| id);
                        known.manifest.pages.iter().any(|page| {
                            page.id.as_str() == id || page.nodes.iter().any(|n| n.id.as_str() == id)
                        }) || ids.contains_key(id)
                    };
                    let _ = lh_core::links::without_site_links(&mut copy, &keep);
                }
                let mut value = serde_json::to_value(&copy).unwrap();
                let renamed = |old: &Value| {
                    old.as_str()
                        .and_then(|old| ids.get(old))
                        .map(|new| json!(new))
                };
                let retarget = |link: &mut Value| {
                    if let Some(new) = link
                        .as_str()
                        .and_then(|link| link.strip_prefix("node:"))
                        .and_then(|old| ids.get(old))
                    {
                        *link = json!(format!("node:{new}"));
                    }
                };
                value["id"] = renamed(&value["id"]).unwrap();
                value["parent_id"] = if node.id.as_str() == root {
                    Value::Null
                } else {
                    renamed(&value["parent_id"]).unwrap()
                };
                for child in value["children"].as_array_mut().into_iter().flatten() {
                    *child = renamed(child).unwrap();
                }
                if let Some(to) = value.get_mut("link").and_then(|link| link.get_mut("to")) {
                    retarget(to);
                }
                for run in value
                    .get_mut("text")
                    .and_then(|text| text.get_mut("runs"))
                    .and_then(Value::as_array_mut)
                    .into_iter()
                    .flatten()
                {
                    if let Some(link) = run.get_mut("link") {
                        retarget(link);
                    }
                }
                json!({"CreateNode": {"node": value, "page_id": page}})
            })
            .collect()
    }

    /// Another project, whose links name pages and layers this one mostly does not have.
    fn foreign() -> lh_core::Document {
        let mut out = base();
        for node in &mut out.manifest.pages[0].nodes {
            if node.id.as_str() == "menu" {
                node.link = Some(json!({"to": "page:elsewhere"}));
            }
            if let Some(text) = node.text.as_mut().filter(|_| node.id.as_str() == "body") {
                text.runs = serde_json::from_value(json!([
                    {"start": 0, "end": 4, "link": "node:elsewhere"},
                    {"start": 5, "end": 8, "link": "https://example.com"},
                ]))
                .unwrap();
            }
        }
        out
    }

    /// The Rust operation set has no `DeletePage`, so that kind is the TypeScript proof's alone.
    const KINDS: [&str; 16] = [
        "format link",
        "format unlink",
        "layer link",
        "paste",
        "duplicate with its link",
        "paste foreign",
        "new page with a paste",
        "component",
        "instance",
        "override",
        "override off",
        "publish",
        "delete layer",
        "fix",
        "rename",
        "move",
    ];

    /// What is never refused: a copy of what is there, and taking a link away.
    const ALWAYS: [&str; 5] = [
        "paste",
        "duplicate with its link",
        "paste foreign",
        "new page with a paste",
        "fix",
    ];

    #[test]
    fn random_proof_with_paste_duplicate_publish_and_overrides() {
        const TARGETS: [&str; 5] = [
            "page:page-1",
            "page:page-2",
            "node:heading",
            "node:menu",
            "https://example.com",
        ];
        let mut applied = [0u32; KINDS.len()];
        let mut refused = [0u32; KINDS.len()];
        let mut broken_copies = 0;
        let mut digest: u32 = 0;
        for seed in 1..=200u32 {
            let mut rand = rng(seed);
            let mut store = DocumentStore::new(base()).unwrap();
            let mut made = 0u32;
            let mut component_id: Option<String> = None;
            for i in 0..40u32 {
                let mut below = |count: usize| (rand() * count as f64) as usize;
                let picked = below(KINDS.len() + 4);
                let kind = match picked.checked_sub(KINDS.len()) {
                    None => KINDS[picked],
                    Some(0) => "paste",
                    Some(1) => "fix",
                    Some(2) => {
                        let _ = store.undo();
                        lh_core::validate_strict(&store.current).unwrap();
                        continue;
                    }
                    Some(_) => {
                        let _ = store.redo();
                        continue;
                    }
                };
                let document = store.current.clone();
                let first = document.manifest.pages[0].id.as_str().to_string();
                let layers: Vec<(&str, &lh_core::Node)> = document
                    .manifest
                    .pages
                    .iter()
                    .flat_map(|page| page.nodes.iter().map(|node| (page.id.as_str(), node)))
                    .collect();
                let texts: Vec<_> = layers
                    .iter()
                    .filter(|(_, n)| n.kind == lh_core::NodeKind::Text)
                    .collect();
                let instances: Vec<_> = layers
                    .iter()
                    .filter(|(_, n)| n.kind == lh_core::NodeKind::Instance)
                    .collect();
                let others: Vec<_> = layers
                    .iter()
                    .filter(|(_, n)| n.parent_id.is_some())
                    .collect();
                let target = TARGETS[below(TARGETS.len())];
                let broken_ids: Vec<String> = lh_core::links::broken_links(&document)
                    .iter()
                    .filter_map(|link| link["node_id"].as_str().map(str::to_owned))
                    .collect();
                let operations: Vec<Value> = match kind {
                    "format link" if !texts.is_empty() => {
                        let id = &texts[below(texts.len())].1.id;
                        let mut format = json!({ "link": target });
                        if target.starts_with("https") {
                            format["link_new_tab"] = json!(true);
                        }
                        vec![
                            json!({"FormatText": {"id": id, "start": 0, "end": 3, "format": format}}),
                        ]
                    }
                    "format unlink" if !texts.is_empty() => {
                        let id = &texts[below(texts.len())].1.id;
                        vec![
                            json!({"FormatText": {"id": id, "start": 0, "end": 3, "format": {"link": null}}}),
                        ]
                    }
                    "layer link" if !others.is_empty() => {
                        let id = &others[below(others.len())].1.id;
                        vec![json!({"UpdateNode": {"id": id, "patch": {"link": {"to": target}}}})]
                    }
                    "paste" if !others.is_empty() => {
                        let (page, node) = others[below(others.len())];
                        pasted(&document, node.id.as_str(), None, page, &mut made)
                    }
                    "duplicate with its link" if !others.is_empty() => {
                        let linked: Vec<_> = others
                            .iter()
                            .filter(|(_, n)| broken_ids.iter().any(|id| id == n.id.as_str()))
                            .collect();
                        let node = if linked.is_empty() {
                            others[below(others.len())].1
                        } else {
                            linked[below(linked.len())].1
                        };
                        pasted(&document, node.id.as_str(), None, &first, &mut made)
                    }
                    "paste foreign" => {
                        let root = ["menu", "body", "root"][below(3)];
                        pasted(&foreign(), root, Some(&document), &first, &mut made)
                    }
                    "new page with a paste"
                        if !document.manifest.pages[0].ordered_root_ids.is_empty() =>
                    {
                        let page = format!("page-new-{seed}-{i}");
                        let root = document.manifest.pages[0].ordered_root_ids[0].as_str();
                        let mut out = vec![json!({"CreatePage": {"id": page, "name": page}})];
                        out.extend(pasted(&document, root, None, &page, &mut made));
                        out
                    }
                    "component" => {
                        let id = format!("comp-{seed}-{i}");
                        let to = if below(2) == 0 {
                            "page:page-1"
                        } else {
                            "page:page-2"
                        };
                        let root = node_json(
                            &format!("{id}-root"),
                            "rect",
                            None,
                            json!({"link": {"to": to}}),
                        );
                        component_id = Some(id.clone());
                        vec![
                            json!({"CreateComponent": {"component": {"id": id, "name": id, "root_node_id": format!("{id}-root"), "nodes": [root], "overrides_whitelist": ["link"]}}}),
                        ]
                    }
                    "instance" if component_id.is_some() => vec![
                        json!({"CreateInstance": {"id": format!("inst-{seed}-{i}"), "component_id": component_id, "page_id": first, "geometry": {"x": 0.0, "y": 0.0, "width": 200.0, "height": 40.0, "rotation": 0.0}}}),
                    ],
                    "override" if !instances.is_empty() => {
                        let id = &instances[below(instances.len())].1.id;
                        let to = if target.starts_with("node:") {
                            "page:page-1"
                        } else {
                            target
                        };
                        vec![
                            json!({"SetOverride": {"instance_id": id, "key": "link", "value": {"to": to}}}),
                        ]
                    }
                    "override off" if !instances.is_empty() => {
                        let id = &instances[below(instances.len())].1.id;
                        vec![
                            json!({"SetOverride": {"instance_id": id, "key": "link", "value": null}}),
                        ]
                    }
                    "publish" => {
                        vec![json!({"PublishLibraryRelease": {"version": format!("1.{seed}.{i}")}})]
                    }
                    "delete layer" if !others.is_empty() => {
                        vec![json!({"DeleteNode": {"id": others[below(others.len())].1.id}})]
                    }
                    "fix" => {
                        let fixes: Vec<Value> = lh_core::links::link_problems(&document)
                            .into_iter()
                            .filter_map(|problem| problem.get("fix").cloned())
                            .collect();
                        if fixes.is_empty() {
                            Vec::new()
                        } else {
                            vec![fixes[below(fixes.len())].clone()]
                        }
                    }
                    "rename" if !others.is_empty() => {
                        let id = &others[below(others.len())].1.id;
                        vec![
                            json!({"UpdateNode": {"id": id, "patch": {"name": format!("renamed-{seed}-{i}")}}}),
                        ]
                    }
                    "move" if others.len() > 1 => {
                        let frames: Vec<_> = layers
                            .iter()
                            .filter(|(_, n)| n.kind == lh_core::NodeKind::Frame)
                            .collect();
                        if frames.is_empty() {
                            Vec::new()
                        } else {
                            let id = &others[below(others.len())].1.id;
                            let parent = &frames[below(frames.len())].1.id;
                            vec![json!({"MoveNode": {"id": id, "parent_id": parent}})]
                        }
                    }
                    _ => Vec::new(),
                };
                if operations.is_empty() {
                    continue;
                }
                let operations: Vec<Operation> = operations
                    .into_iter()
                    .map(|op| serde_json::from_value(op).unwrap())
                    .collect();
                let before = stripped(&store.current);
                let result = store.apply_batch(&Batch {
                    expected_revision: store.revision(),
                    idempotency_key: None,
                    operations,
                });
                let at = KINDS.iter().position(|name| *name == kind).unwrap();
                match result {
                    Ok(_) => {
                        applied[at] += 1;
                        if kind == "duplicate with its link"
                            && lh_core::links::broken_links(&store.current).len() > broken_ids.len()
                        {
                            broken_copies += 1;
                        }
                        lh_core::validate_strict(&store.current).unwrap();
                        store.undo().unwrap();
                        assert_eq!(stripped(&store.current), before, "seed {seed} undo bytes");
                        store.redo().unwrap();
                    }
                    Err(error) => {
                        assert!(!ALWAYS.contains(&kind), "seed {seed}/{i} {kind}: {error}");
                        refused[at] += 1;
                    }
                }
            }
            lh_core::validate_strict(&store.current).unwrap();
            for code in serde_json::to_string(&stripped(&store.current))
                .unwrap()
                .chars()
            {
                digest = digest.wrapping_mul(31).wrapping_add(code as u32);
            }
        }
        for (at, kind) in KINDS.iter().enumerate() {
            println!("{kind}: {} applied, {} refused", applied[at], refused[at]);
        }
        println!("broken links copied: {broken_copies}");
        for (at, kind) in KINDS.iter().enumerate() {
            assert!(applied[at] > 0, "{kind} is never applied");
        }
        assert!(broken_copies > 0);
        assert_eq!(digest, 3491682067);
    }

    #[test]
    fn link_refusals_on_every_entry_path() {
        let apply = |store: &mut DocumentStore, operation: Value| -> Result<(), String> {
            let operation: Operation =
                serde_json::from_value(operation).map_err(|e| e.to_string())?;
            store
                .apply_batch(&Batch {
                    expected_revision: store.revision(),
                    idempotency_key: None,
                    operations: vec![operation],
                })
                .map(|_| ())
                .map_err(|e| e.to_string())
        };
        let mut store = DocumentStore::new(base()).unwrap();
        // FormatText with a target that is not there.
        assert!(apply(
            &mut store,
            json!({"FormatText": {"id": "body", "start": 0, "end": 4, "format": {"link": "page:gone"}}})
        )
        .is_err());
        // A whole text with a missing run target.
        assert!(apply(
            &mut store,
            json!({"UpdateNode": {"id": "body", "patch": {"text": {"characters": "Read the docs", "font_id": "inter-regular-4.0", "font_size": 16.0, "runs": [{"start": 0, "end": 2, "link": "node:gone"}]}}}})
        )
        .is_err());
        // SetTextRuns with a missing run target.
        assert!(apply(
            &mut store,
            json!({"SetTextRuns": {"id": "body", "runs": [{"start": 0, "end": 2, "link": "node:gone"}]}})
        )
        .is_err());
        // Moving a linked layer into a linked frame is allowed.
        let mut store2 = DocumentStore::new(base()).unwrap();
        assert!(apply(
            &mut store2,
            json!({"UpdateNode": {"id": "menu", "patch": {"link": {"to": "https://example.com"}}}})
        )
        .is_ok());
        assert!(
            apply(
                &mut store2,
                json!({"MoveNode": {"id": "heading", "parent_id": "menu"}})
            )
            .is_ok()
        );

        // A good FormatText still applies.
        assert!(apply(
            &mut store,
            json!({"FormatText": {"id": "body", "start": 0, "end": 4, "format": {"link": "page:page-2"}}})
        )
        .is_ok());
    }
}

#[cfg(test)]
mod links_batch {
    use super::*;
    use serde_json::{Value, json};

    #[test]
    fn the_shared_batch_cases() {
        let shared: Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/links-batch-cases.json"
        ))
        .unwrap();
        let mut wrong = Vec::new();
        for case in shared["cases"].as_array().unwrap() {
            if case["typescript_only"] == true {
                continue;
            }
            let mut store =
                DocumentStore::new(lh_core::from_json(&shared["document"].to_string()).unwrap())
                    .unwrap();
            let operations: Vec<Operation> = serde_json::from_value(case["batch"].clone()).unwrap();
            let result = store.apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations,
            });
            let got = if result.is_ok() { "applied" } else { "refused" };
            if got != case["expected"] {
                wrong.push(format!("{}: {got} {:?}", case["name"], result.err()));
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    #[test]
    fn a_link_put_around_linked_text() {
        let shared: Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/links-nest-cases.json"
        ))
        .unwrap();
        let mut wrong = Vec::new();
        for case in shared["cases"].as_array().unwrap() {
            let mut store =
                DocumentStore::new(lh_core::from_json(&shared["document"].to_string()).unwrap())
                    .unwrap();
            let operations: Vec<Operation> = serde_json::from_value(case["batch"].clone()).unwrap();
            let result = store.apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations,
            });
            let got = if result.is_ok() { "applied" } else { "refused" };
            if got != case["expected"] {
                wrong.push(format!("{}: {got} {:?}", case["name"], result.err()));
            }
            let found = lh_core::links::nested_links(&store.current);
            for pair in case["nested"].as_array().into_iter().flatten() {
                if !found.contains(pair) {
                    wrong.push(format!("{}: {pair} is not listed", case["name"]));
                }
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    fn shared() -> Value {
        serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/links-batch-cases.json"
        ))
        .unwrap()
    }

    fn sorted(values: &[Value]) -> Vec<String> {
        let mut out: Vec<String> = values.iter().map(Value::to_string).collect();
        out.sort();
        out
    }

    /// What tells one problem from another, as in `linksReport.test.ts`.
    fn same(problems: &[Value]) -> Vec<String> {
        sorted(
            &problems
                .iter()
                .map(|p| {
                    json!([
                        p["kind"],
                        p["node_id"],
                        p["component_id"],
                        p["variant"],
                        p["key"],
                        p["start"],
                        p["outer"]
                    ])
                })
                .collect::<Vec<_>>(),
        )
    }

    fn layer<'a>(document: &'a mut Value, id: &str) -> &'a mut Value {
        document["manifest"]["pages"][0]["nodes"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|node| node["id"] == id)
            .unwrap()
    }

    #[test]
    fn broken_links_of_layers_overrides_and_variants() {
        let document = lh_core::from_json(&shared()["document"].to_string()).unwrap();
        assert_eq!(
            sorted(&lh_core::links::broken_links(&document)),
            sorted(shared()["broken"].as_array().unwrap())
        );
    }

    #[test]
    fn links_in_property_defaults_are_listed_without_a_fix() {
        let mut document = lh_core::from_json(&shared()["document"].to_string()).unwrap();
        document.components[0].properties = Some(vec![
            serde_json::from_value(
                json!({"name": "go", "type": "text", "default": {"to": "page:gone"}}),
            )
            .unwrap(),
        ]);
        let found = lh_core::links::links_to(&document, &["gone"]);
        for expected in [
            json!({"node_id": "inst", "key": "tile-label.link", "target": "page:gone"}),
            json!({"component_id": "tile", "property": "go", "target": "page:gone"}),
            json!({"component_id": "tile", "variant": {"size": "l"}, "key": "tile-label.link", "target": "page:gone"}),
        ] {
            assert!(found.contains(&expected), "{expected} in {found:?}");
        }
        let problems = lh_core::links::link_problems(&document);
        let default = problems.iter().find(|p| p["property"] == "go").unwrap();
        assert_eq!(default["kind"], "broken");
        assert!(default.get("fix").is_none());
    }

    #[test]
    fn each_fix_takes_only_its_link_away() {
        let mut raw = shared()["document"].clone();
        // A text override with a broken run beside a bold one, and a run that a move put into a
        // linked layer which also opens a new tab.
        layer(&mut raw, "inst")["overrides"]["tile-label.text"] = json!({
            "characters": "Label", "font_id": "inter-regular-4.0", "font_size": 14,
            "runs": [{"start": 0, "end": 2, "link": "page:gone", "font_weight": 700}, {"start": 3, "end": 5, "font_weight": 400}]
        });
        layer(&mut raw, "inner")["text"]["runs"][0]["link_new_tab"] = json!(true);
        let document = lh_core::from_json(&raw.to_string()).unwrap();
        let problems = lh_core::links::link_problems(&document);
        let push = problems.iter().find(|p| p["outer"] == "push").unwrap();
        assert!(push.get("fix").is_none(), "a button in a button: {push}");
        let fixable: Vec<usize> = (0..problems.len())
            .filter(|index| problems[*index].get("fix").is_some())
            .collect();
        assert_eq!(fixable.len(), 7 + 1 + 2);
        for index in fixable {
            let mut store = DocumentStore::new(document.clone()).unwrap();
            let operation: Operation =
                serde_json::from_value(problems[index]["fix"].clone()).unwrap();
            store
                .apply_batch(&Batch {
                    expected_revision: store.revision(),
                    idempotency_key: None,
                    operations: vec![operation],
                })
                .unwrap_or_else(|error| panic!("{}: {error}", problems[index]));
            let mut left = problems.clone();
            left.remove(index);
            assert_eq!(
                same(&lh_core::links::link_problems(&store.current)),
                same(&left),
                "{}",
                problems[index]
            );
        }
    }
}

#[cfg(test)]
mod site_search_commands {
    use super::*;
    use serde_json::{Value, json};

    fn node(id: &str, kind: &str, semantic_role: Option<&str>, parent_id: Option<&str>) -> Value {
        json!({
            "id": id, "kind": kind, "name": id,
            "parent_id": parent_id.map_or(Value::Null, |value| Value::String(value.to_string())),
            "children": if id == "secret" { json!(["inside"]) } else { json!([]) },
            "visible": true, "locked": false,
            "geometry": { "x": 0.0, "y": 0.0, "width": 100.0, "height": 100.0, "rotation": 0.0 },
            "layout": "none", "size_mode": ["fixed", "fixed"], "min": [0, 0], "max": [10000, 10000],
            "paint": "none", "asset_ref": Value::Null, "component_ref": Value::Null, "overrides": {},
            "semantic_role": semantic_role.map_or(Value::Null, |value| Value::String(value.to_string()))
        })
    }

    fn start(case: &Value) -> DocumentStore {
        let mut doc: Value =
            serde_json::from_str(include_str!("../../core/fixtures/minimal.json")).unwrap();
        let manifest = &mut doc["manifest"];
        let pages = [
            ("page-1", "Home", vec![]),
            (
                "page-2",
                "About",
                vec![
                    node("hero", "frame", None, None),
                    node("shape", "rect", None, None),
                    node("secret", "frame", Some("private"), None),
                    node("inside", "frame", None, Some("secret")),
                ],
            ),
            ("page-3", "About", vec![]),
        ];
        let mut out = Vec::new();
        for (id, name, nodes) in pages {
            let roots: Vec<Value> = nodes
                .iter()
                .filter(|n| n["parent_id"].is_null())
                .map(|n| Value::String(n["id"].as_str().unwrap().to_string()))
                .collect();
            let mut page = json!({
                "id": id, "name": name, "nodes": nodes, "ordered_root_ids": roots,
            });
            if let Some(web) = case["initial_web"].get(id).filter(|web| !web.is_null()) {
                page["web"] = web.clone();
            }
            out.push(page);
        }
        manifest["pages"] = Value::Array(out);
        if let Some(site) = case.get("initial_site").filter(|site| !site.is_null()) {
            manifest["site"] = site.clone();
        }
        doc["components"] = json!([{
            "id": "comp-1", "name": "Comp", "root_node_id": "comp-frame",
            "nodes": [node("comp-frame", "frame", None, None)], "overrides_whitelist": [],
        }]);
        DocumentStore::new(lh_core::from_json(&doc.to_string()).unwrap()).unwrap()
    }

    #[test]
    fn duplicate_page_keeps_words_not_the_path_and_remaps_the_frame_picture() {
        let mut doc: Value =
            serde_json::from_str(include_str!("../../core/fixtures/minimal.json")).unwrap();
        doc["manifest"]["pages"][0]["web"] = json!({ "path": "index", "title": "Home", "description": "d", "image": { "node_id": "root" }, "hidden": true });
        let mut store = DocumentStore::new(lh_core::from_json(&doc.to_string()).unwrap()).unwrap();
        store
            .apply_batch(&Batch {
                expected_revision: store.revision(),
                idempotency_key: None,
                operations: vec![Operation::DuplicatePage {
                    id: lh_core::Id::parse("page-1").unwrap(),
                    new_id: lh_core::Id::parse("page-2").unwrap(),
                    name: "Home copy".to_string(),
                }],
            })
            .unwrap();
        let whole = serde_json::to_value(&store.current).unwrap();
        let copy = &whole["manifest"]["pages"][1];
        assert_eq!(
            copy["web"],
            json!({ "title": "Home", "description": "d", "image": { "node_id": "page-2-1" }, "hidden": true })
        );
        assert_eq!(whole["manifest"]["pages"][0]["web"]["path"], json!("index"));
    }

    #[test]
    fn the_shared_site_files_commands() {
        let all: Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/site-files-cases.json"
        ))
        .unwrap();
        assert!(all["commands"].as_array().unwrap().len() >= 14);
        for case in all["commands"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let mut doc: Value =
                serde_json::from_str(include_str!("../../core/fixtures/minimal.json")).unwrap();
            let manifest = doc["manifest"].as_object_mut().unwrap();
            manifest["pages"] = Value::Array(
                all["base"]["pages"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|p| json!({ "id": p["id"], "name": p["name"], "nodes": [], "ordered_root_ids": [] }))
                    .collect(),
            );
            if let Some(site) = case.get("initial_site").filter(|s| !s.is_null()) {
                manifest.insert("site".to_string(), site.clone());
            }
            let mut store =
                DocumentStore::new(lh_core::from_json(&doc.to_string()).unwrap()).unwrap();
            let before = serde_json::to_value(&store.current).unwrap();
            let ops: Result<Vec<Operation>, _> = case["operations"]
                .as_array()
                .unwrap()
                .iter()
                .map(|op| serde_json::from_value::<Operation>(op.clone()))
                .collect();
            let result: Result<(), String> =
                ops.map_err(|e| e.to_string()).and_then(|operations| {
                    store
                        .apply_batch(&Batch {
                            expected_revision: store.revision(),
                            idempotency_key: None,
                            operations,
                        })
                        .map(|_| ())
                        .map_err(|e| e.to_string())
                });
            assert_eq!(
                result.is_ok(),
                case["ok"].as_bool().unwrap(),
                "{name}: {result:?}"
            );
            if let Err(message) = result {
                if let Some(expected) = case["error_contains"].as_str() {
                    assert!(message.contains(expected), "{name}: {message}");
                }
                assert_eq!(
                    serde_json::to_value(&store.current).unwrap(),
                    before,
                    "{name}"
                );
                continue;
            }
            let whole = serde_json::to_value(&store.current).unwrap();
            assert_eq!(
                whole["manifest"]
                    .get("site")
                    .cloned()
                    .unwrap_or(Value::Null),
                case["expect_site"],
                "{name}"
            );
            store.undo().unwrap();
            let undone = serde_json::to_value(&store.current).unwrap();
            assert_eq!(
                undone["manifest"]
                    .get("site")
                    .cloned()
                    .unwrap_or(Value::Null),
                case.get("initial_site").cloned().unwrap_or(Value::Null),
                "{name} undo"
            );
            store.redo().unwrap();
            let redone = serde_json::to_value(&store.current).unwrap();
            assert_eq!(
                redone["manifest"]
                    .get("site")
                    .cloned()
                    .unwrap_or(Value::Null),
                case["expect_site"],
                "{name} redo"
            );
        }
    }

    #[test]
    fn the_shared_site_search_commands() {
        let all: Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/site-search-cases.json"
        ))
        .unwrap();
        assert!(all["commands"].as_array().unwrap().len() >= 40);
        for case in all["commands"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let mut store = start(case);
            let before = serde_json::to_value(&store.current).unwrap();
            let mut result: Result<(), String> = Ok(());
            for operation in case["operations"].as_array().unwrap() {
                result = serde_json::from_value::<Operation>(operation.clone())
                    .map_err(|e| e.to_string())
                    .and_then(|operation| {
                        store
                            .apply_batch(&Batch {
                                expected_revision: store.revision(),
                                idempotency_key: None,
                                operations: vec![operation],
                            })
                            .map(|_| ())
                            .map_err(|e| e.to_string())
                    });
                if result.is_err() {
                    break;
                }
            }
            assert_eq!(
                result.is_ok(),
                case["ok"].as_bool().unwrap(),
                "{name}: {result:?}"
            );
            if let Err(message) = result {
                if let Some(expected) = case["error_contains"].as_str() {
                    assert!(message.contains(expected), "{name}: {message}");
                }
                assert_eq!(
                    serde_json::to_value(&store.current).unwrap(),
                    before,
                    "{name}"
                );
                continue;
            }
            let whole = serde_json::to_value(&store.current).unwrap();
            let expected_site = case["expect_site"].clone();
            assert_eq!(
                whole["manifest"]
                    .get("site")
                    .cloned()
                    .unwrap_or(Value::Null),
                expected_site,
                "{name}"
            );
            if let Some(expect_web) = case["expect_web"].as_object() {
                for page in whole["manifest"]["pages"].as_array().unwrap() {
                    let id = page["id"].as_str().unwrap();
                    // The shared file speaks the typed `Id` form; the Rust wire form is a plain string.
                    let mut expected = expect_web.get(id).cloned().unwrap_or(Value::Null);
                    if let Some(node_id) = expected
                        .get_mut("image")
                        .and_then(|image| image.get_mut("node_id"))
                        .and_then(|node_id| node_id.get("value").cloned())
                    {
                        expected["image"]["node_id"] = node_id;
                    }
                    assert_eq!(
                        page.get("web").cloned().unwrap_or(Value::Null),
                        expected,
                        "{name} {id}"
                    );
                }
            }
        }
    }
}
