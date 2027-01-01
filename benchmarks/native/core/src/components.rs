//! Reusable component definitions, variant axes/combinations, controlled overrides,
//! instance resolution, propagation diagnostics, and dependency graphs (M2-04 / C2-03).

use crate::component_properties::{
    find_property, parse_target, properties, property_definitions_issue, property_key,
    property_targets, property_value_issue, token_value_id,
};
use crate::component_sets::{Library, own_rule_choices, sets_for_values, siblings_of};
use crate::distribution::parse_distribution;
use crate::layout_order::{parse_reverse, parse_stacking};
use crate::layout_space::parse_align_content;
use crate::layout_space::parse_strokes_take_space;
use crate::modes::{modes_at, set_instance_modes};
use crate::own_size::{instance_root_overrides, instance_size_mode, instance_size_rel, owns_side};
use crate::tokens::{
    ArtworkTheme, TokenBindingProperty, TypedTokenValue, TypographyValue, bound_token_id,
    effective_artwork_theme, parse_color_value, parse_non_negative_scalar, parse_typography_value,
    resolve_node_layout, resolve_node_paint, resolve_node_radius, resolve_node_typography,
    resolve_token_in,
};
use crate::variables::{ResolvedValues, bound_node};
use crate::{
    Alignment, Component, Document, Geometry, Id, Layout, MAX_COORDINATE, MAX_GRID_COLUMNS, Node,
    NodeKind, Padding, Paint, TextBody, Token, TokenKind, ValidationError, parse_opacity,
    parse_text_align, parse_text_letter_spacing, parse_text_line_height,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};

/// Named variant axis on a [`Component`], e.g. `tone: ["primary", "secondary"]`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VariantAxis {
    pub name: String,
    pub values: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_value: Option<String>,
    /// On an axis of two values: the one that means yes. The instance then shows a switch.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub switch_on: Option<String>,
}

/// Variant combination rule mapping axis selections to template node property updates.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ComponentVariant {
    pub combination: BTreeMap<String, String>,
    #[serde(default)]
    pub properties: BTreeMap<String, Value>,
}

/// Type of a typed component property (DS05).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ComponentPropertyType {
    Boolean,
    Text,
    Select,
    Instance,
}

/// Typed component property with a default value (DS05).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ComponentProperty {
    /// Key of the values on instances, when it is not the name: a rename then touches none of them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub name: String,
    #[serde(rename = "type")]
    pub prop_type: ComponentPropertyType,
    pub default: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<String>>,
    /// The one layer value an older property writes. A property with an id has `targets`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    /// The layer values it drives: `<layer>.text.characters`, `<layer>.visible` or `<layer>.component`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub targets: Option<Vec<String>>,
    /// Components listed first when swapping.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preferred: Option<Vec<String>>,
}

/// Named content slot on a component definition (DS06).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ComponentSlot {
    pub name: String,
    pub node_id: Id,
    pub allowed_kinds: Vec<NodeKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allowed_components: Option<Vec<Id>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<u32>,
    /// A slot with an id (`components.slots.2`): content in its frame, limits as rules.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Components offered first when something is added to the slot.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preferred: Option<Vec<Id>>,
}

/// Machine-readable diagnostic codes for component/instance semantics.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ComponentDiagnosticCode {
    MissingSource,
    InvalidVariant,
    InvalidOverride,
    DuplicateVariantCombination,
    MissingVariantCombination,
    InvalidSlotFill,
    OrphanedOverride,
    ComponentCycle,
}

impl ComponentDiagnosticCode {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::MissingSource => "missing_source",
            Self::InvalidVariant => "invalid_variant",
            Self::InvalidOverride => "invalid_override",
            Self::DuplicateVariantCombination => "duplicate_variant_combination",
            Self::MissingVariantCombination => "missing_variant_combination",
            Self::InvalidSlotFill => "invalid_slot_fill",
            Self::OrphanedOverride => "orphaned_override",
            Self::ComponentCycle => "component_cycle",
        }
    }
}

/// Explicit diagnostic produced when validating or resolving components and instances.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentDiagnostic {
    pub code: ComponentDiagnosticCode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub component_id: Option<Id>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node_id: Option<Id>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    pub message: String,
}

/// Reverse-dependency usage summary for a single [`Component`].
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct ComponentUsage {
    pub component_id: String,
    pub instance_ids: Vec<Id>,
    pub count_by_page: BTreeMap<String, usize>,
}

/// Dependency graph showing component -> instances and token -> components/instances.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct DocumentDependencyGraph {
    pub components: BTreeMap<String, Vec<String>>,
    pub tokens_to_components: BTreeMap<String, Vec<String>>,
    pub tokens_to_instances: BTreeMap<String, Vec<String>>,
}

/// Resolved template node inside an expanded component instance.
#[derive(Debug, Clone, PartialEq)]
pub struct ResolvedInstanceNode {
    pub template_node_id: Id,
    pub node: Node,
    pub effective_paint: Paint,
    pub effective_layout: Layout,
    pub effective_typography: Option<TypographyValue>,
    pub effective_radius: Option<f32>,
    pub overridden_keys: Vec<String>,
    pub variant_applied_keys: Vec<String>,
}

/// Fully resolved view of an [`NodeKind::Instance`] node for a given [`ArtworkTheme`].
#[derive(Debug, Clone, PartialEq)]
pub struct ResolvedInstance {
    pub instance_id: Id,
    pub component_id: Option<Id>,
    pub variant: BTreeMap<String, String>,
    pub property_values: BTreeMap<String, Value>,
    pub resolved_nodes: Vec<ResolvedInstanceNode>,
    pub diagnostics: Vec<ComponentDiagnostic>,
    pub overridden_keys: Vec<String>,
    pub inherited_keys: Vec<String>,
    pub token_dependencies: Vec<Id>,
}

const ROOT_PROPERTY_NAMES: &[&str] = &[
    "paint",
    "visible",
    "name",
    "layout",
    "geometry",
    "typography",
    "radius",
    "opacity",
    "icon",
    "link",
    "text",
    "text.characters",
    "text.font_size",
    "text.font_id",
    "text.align",
    "text.line_height",
    "text.letter_spacing",
    "text.language",
    // Own look on an instance (0.3.6): a whole surface list, one blur, a picture or a saved style.
    "surface.fills",
    "surface.strokes",
    "surface.shadows",
    "surface.blur",
    "surface.more_blur",
    "asset_ref",
    "style",
    "effect_style",
];

/// The new keys of 0.3.6.
const NEW_LOOK_KEYS: &[&str] = &[
    "surface.fills",
    "surface.strokes",
    "surface.shadows",
    "surface.blur",
    "surface.more_blur",
    "asset_ref",
    "style",
    "effect_style",
];

/// The existing allow-list key a new key follows, or `None` when the key is not a new one.
/// The look keys and a saved style are paints, so they follow `paint`; nothing new follows
/// `text.characters` (the text style is `token_bindings.typography`, which exists).
#[must_use]
pub fn followed_by_key(key: &str, prop_name: &str) -> Option<String> {
    if !NEW_LOOK_KEYS.contains(&prop_name) {
        return None;
    }
    let prefix = if key == prop_name {
        String::new()
    } else {
        format!("{}.", &key[..key.len() - prop_name.len() - 1])
    };
    Some(format!("{prefix}paint"))
}

/// Whether `key` is in the allow list, directly or through the key a new key follows.
#[must_use]
pub fn override_key_allowed(component: &Component, key: &str, prop_name: &str) -> bool {
    component
        .overrides_whitelist
        .iter()
        .any(|entry| entry == key)
        || followed_by_key(key, prop_name).is_some_and(|followed| {
            component
                .overrides_whitelist
                .iter()
                .any(|entry| *entry == followed)
        })
}

/// Why a new look key's value does not fit its layer; `None` when it does.
fn new_key_value_issue(
    component: &Component,
    target_id: &Id,
    prop_name: &str,
    value: &Value,
    styles: Option<&[crate::styles::SavedStyle]>,
) -> Option<String> {
    let target = component.nodes.iter().find(|node| &node.id == target_id);
    match prop_name {
        "asset_ref" => {
            if !value.is_null() && value.as_str().is_none_or(str::is_empty) {
                return Some("asset_ref must be a picture id or null".to_string());
            }
            if let Some(target) = target
                && target.kind != NodeKind::Image
            {
                return Some(format!(
                    "asset_ref is for image layers; layer '{}' is not one",
                    target.name
                ));
            }
            None
        }
        "style" | "effect_style" => {
            if value.is_null() {
                return None;
            }
            let Some(id) = value.as_str().filter(|text| !text.is_empty()) else {
                return Some(format!("{prop_name} must be a style id or null"));
            };
            let kind = if prop_name == "style" {
                "appearance"
            } else {
                "effects"
            };
            if let Some(styles) = styles
                && !styles
                    .iter()
                    .any(|style| style.id.as_str() == id && style.kind == kind)
            {
                return Some(format!("{prop_name} names the unknown {kind} style '{id}'"));
            }
            None
        }
        _ => None,
    }
}

/// One of the names above, or `token_bindings.<property>` for a value a token sets.
fn is_valid_property_name(prop: &str) -> bool {
    ROOT_PROPERTY_NAMES.contains(&prop) || parse_binding_slot(prop).is_some()
}

/// Parse a whitelist / variant / override property key into `(target_template_node_id, prop_name)`.
///
/// Shorthand keys like `"paint"` or `"text.characters"` target `component.root_node_id`.
/// Prefixed keys like `"card-bg.paint"` or `"btn-label.text.characters"` target that node id.
///
/// # Errors
/// Returns an error description if the path syntax or target template node id is invalid.
pub fn parse_property_path(
    component: &Component,
    raw_key: &str,
) -> std::result::Result<(Id, String), String> {
    let key = raw_key.trim();
    if key.is_empty() {
        return Err("property key must be non-empty".to_string());
    }
    // layout.grid-span.1, layout.grid-place.1: spans and cells come from the component node, never
    // overridden per instance.
    for field in ["grid_span", "grid_cell"] {
        if key == field || key.ends_with(&format!(".{field}")) {
            return Err(format!(
                "{field} cannot be overridden on an instance ('{key}'): instances inherit it from the component node"
            ));
        }
    }
    // layout.order.1: drawing order comes from the component node, never overridden per instance.
    if key == "stack_order" || key.ends_with(".stack_order") {
        return Err(format!(
            "stack_order cannot be overridden on an instance ('{key}'): instances inherit it from the component node"
        ));
    }
    // layout.item.1: an item's own alignment, room, space-keeping and relative size come from the component node, never overridden per instance.
    if key == "align_self"
        || key.ends_with(".align_self")
        || key == "margin"
        || key.ends_with(".margin")
        || key == "keeps_space"
        || key.ends_with(".keeps_space")
        || key == "size_rel"
        || key.ends_with(".size_rel")
    {
        let field = if key == "margin" || key.ends_with(".margin") {
            "margin"
        } else if key == "keeps_space" || key.ends_with(".keeps_space") {
            "keeps_space"
        } else if key == "size_rel" || key.ends_with(".size_rel") {
            "size_rel"
        } else {
            "align_self"
        };
        return Err(format!(
            "{field} cannot be overridden on an instance ('{key}'): instances inherit it from the component node"
        ));
    }
    // layout.width-overrides.1: per-width values come from the component node, never an instance.
    if key == "width_overrides" || key.ends_with(".width_overrides") {
        return Err(format!(
            "width_overrides cannot be overridden on an instance ('{key}'): instances inherit them from the component node"
        ));
    }
    if is_valid_property_name(key) {
        return Ok((component.root_node_id.clone(), key.to_string()));
    }
    let Some((prefix, rest)) = key.split_once('.') else {
        return Err(format!("unsupported property key '{key}'"));
    };
    if !is_valid_property_name(rest) {
        return Err(format!("unsupported property suffix '{rest}' in '{key}'"));
    }
    let target = component
        .nodes
        .iter()
        .find(|n| n.id.as_str() == prefix)
        .ok_or_else(|| {
            format!(
                "property key '{key}' references unknown template node '{prefix}' in component {}",
                component.id
            )
        })?;
    Ok((target.id.clone(), rest.to_string()))
}

fn parse_paint_value(value: &Value) -> std::result::Result<Paint, String> {
    if value.as_str() == Some("none") {
        return Ok(Paint::None);
    }
    if let Ok(paint) = serde_json::from_value::<Paint>(value.clone()) {
        return Ok(paint);
    }
    let Some(obj) = value.as_object() else {
        return Err(
            "paint must be \"none\", {solid: {r,g,b,a}}, or {kind: \"solid\"|\"none\"}".to_string(),
        );
    };
    match obj.get("kind").and_then(Value::as_str) {
        Some("none") => Ok(Paint::None),
        Some("solid") => {
            let color = parse_color_value(&serde_json::json!({
                "r": obj.get("r"),
                "g": obj.get("g"),
                "b": obj.get("b"),
                "a": obj.get("a"),
            }))?;
            Ok(Paint::Solid {
                r: color.r,
                g: color.g,
                b: color.b,
                a: color.a,
            })
        }
        _ => Err("unsupported paint value".to_string()),
    }
}

fn parse_alignment(raw: &str) -> std::result::Result<Alignment, String> {
    match raw {
        "start" => Ok(Alignment::Start),
        "center" => Ok(Alignment::Center),
        "end" => Ok(Alignment::End),
        "justify" => Ok(Alignment::Justify),
        other => Err(format!("invalid layout alignment '{other}'")),
    }
}

fn parse_padding(value: &Value) -> std::result::Result<Padding, String> {
    let Some(obj) = value.as_object() else {
        return Err("padding must be an object".to_string());
    };
    let mut sides = [0.0_f32; 4];
    for (idx, side) in ["top", "right", "bottom", "left"].iter().enumerate() {
        let Some(raw) = obj.get(*side) else {
            return Err(format!("padding.{side} is required"));
        };
        sides[idx] = parse_non_negative_scalar(raw, &format!("padding.{side}"))?;
    }
    Ok(Padding {
        top: sides[0],
        right: sides[1],
        bottom: sides[2],
        left: sides[3],
    })
}

fn parse_columns(value: &Value) -> std::result::Result<u32, String> {
    let columns = if let Some(n) = value.as_u64() {
        n
    } else if let Some(n) = value.as_f64() {
        if !n.is_finite() || n.fract() != 0.0 || n < 0.0 {
            return Err("layout.columns must be an integer".to_string());
        }
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        {
            n as u64
        }
    } else {
        return Err("layout.columns must be an integer".to_string());
    };
    if !(1..=u64::from(MAX_GRID_COLUMNS)).contains(&columns) {
        return Err(format!("layout.columns must be 1..={MAX_GRID_COLUMNS}"));
    }
    #[allow(clippy::cast_possible_truncation)]
    Ok(columns as u32)
}

/// A gap below zero down to -1000 (`layout.space.1`); a grid refuses it.
fn parse_gap_scalar(value: &Value, label: &str, is_grid: bool) -> std::result::Result<f32, String> {
    let Some(num) = value.as_f64() else {
        return Err(format!("{label} must be a number"));
    };
    if !num.is_finite() {
        return Err(format!("{label} must be finite"));
    }
    if is_grid && num < 0.0 {
        return Err(format!("{label} cannot be negative in a grid"));
    }
    if num < -1000.0 || num > f64::from(MAX_COORDINATE) {
        return Err(format!("{label} is out of range"));
    }
    #[allow(clippy::cast_possible_truncation)]
    Ok(num as f32)
}

fn parse_flow_fields(
    kind: &str,
    body: &serde_json::Map<String, Value>,
) -> std::result::Result<(f32, Padding, Alignment), String> {
    let gap = parse_gap_scalar(
        body.get("gap").unwrap_or(&Value::Null),
        "layout.gap",
        kind == "grid",
    )?;
    let padding = parse_padding(body.get("padding").unwrap_or(&Value::Null))?;
    let align = body
        .get("align")
        .and_then(Value::as_str)
        .ok_or_else(|| "layout.align must be a string".to_string())
        .and_then(parse_alignment)?;
    Ok((gap, padding, align))
}

fn parse_row_gap(
    kind: &str,
    body: &serde_json::Map<String, Value>,
) -> std::result::Result<f32, String> {
    parse_gap_scalar(
        body.get("row_gap").unwrap_or(&Value::Null),
        "layout.row_gap",
        kind == "grid",
    )
}

fn parse_tracks(
    body: &serde_json::Map<String, Value>,
    key: &str,
) -> std::result::Result<Option<Vec<crate::grid_tracks::GridTrack>>, String> {
    match body.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(list) => serde_json::from_value(list.clone())
            .map(Some)
            .map_err(|_| format!("layout.{key} must be a list of tracks")),
    }
}

fn layout_from_kind(
    kind: &str,
    body: &serde_json::Map<String, Value>,
) -> std::result::Result<Layout, String> {
    match kind {
        "none" => Ok(Layout::None),
        "row" | "column" => {
            let (gap, padding, align) = parse_flow_fields(kind, body)?;
            let reverse = parse_reverse(body)?;
            let stacking = parse_stacking(body)?;
            let strokes_take_space = parse_strokes_take_space(body);
            let baseline = body
                .get("baseline")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if kind == "row" {
                Ok(Layout::Row {
                    gap,
                    padding,
                    align,
                    distribute: parse_distribution(body)?,
                    reverse,
                    stacking,
                    baseline,
                    strokes_take_space,
                })
            } else {
                Ok(Layout::Column {
                    gap,
                    padding,
                    align,
                    distribute: parse_distribution(body)?,
                    reverse,
                    stacking,
                    baseline,
                    strokes_take_space,
                })
            }
        }
        "wrap" => {
            let (gap, padding, align) = parse_flow_fields(kind, body)?;
            Ok(Layout::Wrap {
                gap,
                row_gap: parse_row_gap(kind, body)?,
                padding,
                align,
                distribute: parse_distribution(body)?,
                align_content: parse_align_content(body)?,
                reverse: parse_reverse(body)?,
                stacking: parse_stacking(body)?,
                baseline: body
                    .get("baseline")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                strokes_take_space: parse_strokes_take_space(body),
            })
        }
        "grid" => {
            let (gap, padding, align) = parse_flow_fields(kind, body)?;
            let layout = Layout::Grid {
                columns: parse_columns(body.get("columns").unwrap_or(&Value::Null))?,
                gap,
                row_gap: parse_row_gap(kind, body)?,
                padding,
                align,
                column_tracks: parse_tracks(body, "column_tracks")?,
                row_tracks: parse_tracks(body, "row_tracks")?,
                stacking: parse_stacking(body)?,
                baseline: body
                    .get("baseline")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                strokes_take_space: parse_strokes_take_space(body),
            };
            match crate::grid_tracks::grid_tracks_error(&layout, "layout") {
                Some(error) => Err(error),
                None => Ok(layout),
            }
        }
        other => Err(format!("unsupported layout kind '{other}'")),
    }
}

fn parse_layout_value(value: &Value) -> std::result::Result<Layout, String> {
    if value.as_str() == Some("none") {
        return Ok(Layout::None);
    }
    let Some(obj) = value.as_object() else {
        return Err("layout must be \"none\" or an object".to_string());
    };
    if let Some(kind) = obj.get("kind").and_then(Value::as_str) {
        return layout_from_kind(kind, obj);
    }
    for kind in ["row", "column", "wrap", "grid"] {
        if let Some(body) = obj.get(kind).and_then(Value::as_object) {
            return layout_from_kind(kind, body);
        }
    }
    Err("unsupported layout representation".to_string())
}

fn parse_geometry_value(value: &Value) -> std::result::Result<Geometry, String> {
    let Some(obj) = value.as_object() else {
        return Err("geometry must be an object".to_string());
    };
    let read_f32 = |key: &str, non_neg: bool| -> std::result::Result<f32, String> {
        let Some(num) = obj.get(key).and_then(Value::as_f64) else {
            return Err(format!("geometry.{key} must be a number"));
        };
        if !num.is_finite() {
            return Err(format!("geometry.{key} must be finite"));
        }
        if non_neg && num < 0.0 {
            return Err(format!("geometry.{key} cannot be negative"));
        }
        #[allow(clippy::cast_possible_truncation)]
        let v = num as f32;
        if !v.is_finite() || v.abs() > MAX_COORDINATE {
            return Err(format!("geometry.{key} exceeds coordinate bound"));
        }
        Ok(v)
    };
    Ok(Geometry {
        x: read_f32("x", false)?,
        y: read_f32("y", false)?,
        width: read_f32("width", true)?,
        height: read_f32("height", true)?,
        rotation: read_f32("rotation", false)?,
    })
}

/// An alignment or line height that is not valid is ignored: older files may carry one.
/// Commands refuse to write it ([`crate::text_paragraph::unusable_text_override`]).
fn parse_text_body_override(value: &Value) -> std::result::Result<TextBody, String> {
    let Some(obj) = value.as_object() else {
        return Err("text override must be an object".to_string());
    };
    let Some(characters) = obj.get("characters").and_then(Value::as_str) else {
        return Err("text.characters must be a string".to_string());
    };
    let Some(font_size) = obj.get("font_size").and_then(Value::as_f64) else {
        return Err("text.font_size must be a positive number".to_string());
    };
    if !font_size.is_finite() || font_size <= 0.0 {
        return Err("text.font_size must be finite and positive".to_string());
    }
    #[allow(clippy::cast_possible_truncation)]
    let font_size_f32 = font_size as f32;
    if !font_size_f32.is_finite() || font_size_f32 <= 0.0 || font_size_f32 > MAX_COORDINATE {
        return Err("text.font_size out of range".to_string());
    }
    let Some(font_id) = obj.get("font_id").and_then(Value::as_str) else {
        return Err("text.font_id must be a string".to_string());
    };
    if font_id.trim().is_empty() {
        return Err("text.font_id must be non-empty".to_string());
    }
    if let Some(error) =
        crate::text_runs::text_value_runs_error(obj).or_else(|| crate::text_value_lists_error(obj))
    {
        return Err(error);
    }
    Ok(TextBody {
        characters: characters.to_string(),
        font_size: font_size_f32,
        font_id: font_id.to_string(),
        align: obj
            .get("align")
            .and_then(|align| parse_text_align(align).ok().flatten()),
        line_height: obj
            .get("line_height")
            .and_then(|height| parse_text_line_height(height).ok().flatten()),
        letter_spacing: obj
            .get("letter_spacing")
            .and_then(|spacing| parse_text_letter_spacing(spacing).ok().flatten()),
        language: obj
            .get("language")
            .and_then(|language| crate::parse_text_language(language).ok().flatten()),
        layout: crate::TextLayout::read(obj),
        list_items: obj
            .get("list_items")
            .and_then(|items| crate::parse_list_items(items, characters).ok())
            .unwrap_or_default(),
        runs: obj
            .get("runs")
            .and_then(|runs| crate::parse_runs(runs, characters).ok())
            .unwrap_or_default(),
        extra: BTreeMap::new(),
    })
}

fn parse_binding_slot(prop: &str) -> Option<TokenBindingProperty> {
    TokenBindingProperty::parse(prop.strip_prefix("token_bindings.")?)
}

fn parse_token_binding_override(
    prop: &str,
    value: &Value,
    tokens: &[Token],
    check_tokens: bool,
) -> std::result::Result<Option<Id>, String> {
    if value.is_null() {
        return Ok(None);
    }
    let slot = parse_binding_slot(prop).ok_or_else(|| format!("invalid binding slot '{prop}'"))?;
    let Some(obj) = value.as_object() else {
        return Err(format!(
            "{prop} override must be {{\"token_id\": \"...\"}} or null"
        ));
    };
    let Some(raw_id) = obj.get("token_id").and_then(Value::as_str) else {
        return Err(format!("{prop} override requires string token_id"));
    };
    let token_id = Id::parse(raw_id).map_err(|e| e.to_string())?;
    if check_tokens {
        let token = tokens
            .iter()
            .find(|t| t.id == token_id)
            .ok_or_else(|| format!("{prop} references unknown token '{token_id}'"))?;
        if !slot.accepts(token.kind) {
            return Err(format!(
                "{prop} requires a {}, got {}",
                slot.kinds_text(),
                token.kind.as_str()
            ));
        }
    }
    Ok(Some(token_id))
}

fn deserialize<T: serde::de::DeserializeOwned>(value: &Value) -> std::result::Result<T, String> {
    serde_json::from_value(value.clone()).map_err(|error| error.to_string())
}

/// Validate a value that stands for one field of a surface, as an override of it is checked.
fn validate_surface_field(
    value: &Value,
    set: impl FnOnce(&mut crate::surface::NodeSurface, &Value) -> std::result::Result<(), String>,
) -> std::result::Result<(), String> {
    if value.is_null() {
        return Ok(());
    }
    let mut surface = crate::surface::NodeSurface::default();
    set(&mut surface, value)?;
    crate::surface::validate_look_surface(&surface)
}

/// Validate that `value` conforms to property `prop`.
///
/// # Errors
/// Returns an error description if the value shape or token reference is invalid.
pub fn validate_property_value(
    prop: &str,
    value: &Value,
    tokens: &[Token],
    check_tokens: bool,
) -> std::result::Result<(), String> {
    match prop {
        "paint" => parse_paint_value(value).map(|_| ()),
        "visible" => {
            if value.is_boolean() {
                Ok(())
            } else {
                Err("visible must be a boolean".to_string())
            }
        }
        "name" => {
            if value.is_string() {
                Ok(())
            } else {
                Err("name must be a string".to_string())
            }
        }
        "layout" => parse_layout_value(value).map(|_| ()),
        "geometry" => parse_geometry_value(value).map(|_| ()),
        "typography" => parse_typography_value(value).map(|_| ()),
        "radius" => parse_non_negative_scalar(value, "radius").map(|_| ()),
        "opacity" => parse_opacity(value).map(|_| ()),
        "icon" => crate::icons::parse_icon_drawing(value).map(|_| ()),
        "link" => {
            if value.is_null() {
                Ok(())
            } else {
                crate::links::layer_link_error(value).map_or(Ok(()), Err)
            }
        }
        "text" => parse_text_body_override(value).map(|_| ()),
        "text.characters" => {
            if value.is_string() {
                Ok(())
            } else {
                Err("text.characters must be a string".to_string())
            }
        }
        "text.font_size" => {
            let Some(num) = value.as_f64() else {
                return Err("text.font_size must be a number".to_string());
            };
            if !num.is_finite() || num <= 0.0 || num > f64::from(MAX_COORDINATE) {
                return Err("text.font_size must be finite and positive".to_string());
            }
            Ok(())
        }
        "text.font_id" => match value.as_str() {
            Some(s) if !s.trim().is_empty() => Ok(()),
            _ => Err("text.font_id must be a non-empty string".to_string()),
        },
        "text.align" => parse_text_align(value).map(|_| ()),
        "text.line_height" => parse_text_line_height(value).map(|_| ()),
        "text.letter_spacing" => parse_text_letter_spacing(value).map(|_| ()),
        "text.language" => crate::parse_text_language(value).map(|_| ()),
        "surface.fills" => validate_surface_field(value, |surface, value| {
            surface.fills = Some(deserialize(value)?);
            Ok(())
        }),
        "surface.strokes" => validate_surface_field(value, |surface, value| {
            surface.strokes = Some(deserialize(value)?);
            Ok(())
        }),
        "surface.shadows" => validate_surface_field(value, |surface, value| {
            surface.shadows = Some(deserialize(value)?);
            Ok(())
        }),
        "surface.blur" => {
            if value.is_null() {
                Ok(())
            } else {
                validate_surface_field(value, |surface, value| {
                    surface.blur = Some(deserialize(value)?);
                    Ok(())
                })
            }
        }
        "surface.more_blur" => {
            if value.is_null() {
                return Ok(());
            }
            // A first blur is not part of this value; a dummy one lets the surface check do the rest.
            let mut surface = crate::surface::NodeSurface {
                blur: Some(crate::surface::BlurEffect {
                    kind: "layer".to_string(),
                    radius: 0.0,
                    progressive: None,
                }),
                ..Default::default()
            };
            surface.more_blur = Some(deserialize(value)?);
            crate::surface::validate_look_surface(&surface).map(|_| ())
        }
        "asset_ref" => {
            if value.is_null() || value.as_str().is_some_and(|text| !text.is_empty()) {
                Ok(())
            } else {
                Err("asset_ref must be a picture id or null".to_string())
            }
        }
        "style" | "effect_style" => {
            if value.is_null() || value.as_str().is_some_and(|text| !text.is_empty()) {
                Ok(())
            } else {
                Err(format!("{prop} must be a style id or null"))
            }
        }
        p if p.starts_with("token_bindings.") => {
            parse_token_binding_override(p, value, tokens, check_tokens).map(|_| ())
        }
        other => Err(format!("unsupported property '{other}'")),
    }
}

/// No surface left: the layer is as it was without one. Mirrors `dropEmptySurface`.
fn drop_empty_surface(node: &mut Node) {
    if node
        .surface
        .as_ref()
        .is_some_and(|surface| *surface == crate::surface::NodeSurface::default())
    {
        node.surface = None;
    }
}

/// An own look on a text or a picture is drawn only when the layer is marked, as `styled` marks it:
/// a text takes fills, strokes, shadows or a blur; a picture takes fills where it had none under it.
/// An empty list marks nothing. Mirrors `markOnContent`.
fn mark_on_content(node: &mut Node, prop: &str, had_fills: usize) {
    let Some(surface) = node.surface.as_mut() else {
        return;
    };
    if node.kind == NodeKind::Text
        || (node.kind == NodeKind::Image && prop == "surface.fills" && had_fills == 0)
    {
        surface.on_content = Some(true);
    }
}

/// Apply a validated property patch value onto a concrete template [`Node`].
///
/// # Errors
/// Returns an error description if `prop` or `value` cannot be applied to `node`.
pub fn apply_property_to_node(
    node: &mut Node,
    prop: &str,
    value: &Value,
) -> std::result::Result<(), String> {
    match prop {
        "paint" => {
            node.paint = parse_paint_value(value)?;
            node.overrides.insert("paint".to_string(), value.clone());
            Ok(())
        }
        "visible" => {
            let Some(v) = value.as_bool() else {
                return Err("visible must be a boolean".to_string());
            };
            node.visible = v;
            Ok(())
        }
        "name" => {
            let Some(s) = value.as_str() else {
                return Err("name must be a string".to_string());
            };
            node.name = s.to_string();
            Ok(())
        }
        "layout" => {
            node.layout = parse_layout_value(value)?;
            Ok(())
        }
        "geometry" => {
            node.geometry = parse_geometry_value(value)?;
            Ok(())
        }
        "typography" => {
            let _ = parse_typography_value(value)?;
            node.overrides
                .insert("typography".to_string(), value.clone());
            Ok(())
        }
        "link" => {
            if value.is_null() {
                node.link = None;
                return Ok(());
            }
            if let Some(issue) = crate::links::layer_link_error(value) {
                return Err(issue);
            }
            node.link = crate::links::normalized_layer_link(value.clone());
            Ok(())
        }
        "icon" => {
            if let Some(refused) = crate::icons::icon_refusal(node) {
                return Err(refused);
            }
            let drawing = crate::icons::parse_icon_drawing(value)?;
            crate::icons::apply_instance_icon(node, &drawing);
            Ok(())
        }
        "opacity" => {
            node.opacity = parse_opacity(value)?.map(|_| value.clone());
            Ok(())
        }
        "radius" => {
            let _ = parse_non_negative_scalar(value, "radius")?;
            node.overrides.insert("radius".to_string(), value.clone());
            Ok(())
        }
        "text" => {
            let mut body = parse_text_body_override(value)?;
            // Characters, size and font are replaced; what the value does not say about the
            // paragraph stays as in the component, and `null` clears it.
            if let Some(inherited) = &node.text {
                if value
                    .get("align")
                    .is_none_or(|align| parse_text_align(align).is_err())
                {
                    body.align = inherited.align;
                }
                if value
                    .get("line_height")
                    .is_none_or(|height| parse_text_line_height(height).is_err())
                {
                    body.line_height = inherited.line_height;
                }
                if value
                    .get("letter_spacing")
                    .is_none_or(|spacing| parse_text_letter_spacing(spacing).is_err())
                {
                    body.letter_spacing = inherited.letter_spacing;
                }
                if value
                    .get("language")
                    .is_none_or(|language| crate::parse_text_language(language).is_err())
                {
                    body.language = inherited.language;
                }
                if let Some(given) = value.as_object() {
                    body.layout.inherit(given, &inherited.layout);
                }
                if value.get("runs").is_none() && body.characters == inherited.characters {
                    body.runs.clone_from(&inherited.runs);
                }
                // A list stays a list with other words; the override may bring its own items or
                // take them away.
                let clears = value.get("list_items").is_some_and(|items| {
                    items.is_null() || items.as_array().is_some_and(Vec::is_empty)
                });
                if !clears && body.list_items.is_empty() {
                    crate::keep_list_items(Some(inherited), &mut body);
                }
            }
            node.text = Some(body);
            Ok(())
        }
        "text.align" => {
            let align = parse_text_align(value)?;
            let body = node.text.get_or_insert_default();
            body.align = align;
            body.extra.remove("align");
            Ok(())
        }
        "text.line_height" => {
            let height = parse_text_line_height(value)?;
            let body = node.text.get_or_insert_default();
            body.line_height = height;
            body.extra.remove("line_height");
            Ok(())
        }
        "text.letter_spacing" => {
            let spacing = parse_text_letter_spacing(value)?;
            let body = node.text.get_or_insert_default();
            body.letter_spacing = spacing;
            body.extra.remove("letter_spacing");
            Ok(())
        }
        "text.language" => {
            let language = crate::parse_text_language(value)?;
            let body = node.text.get_or_insert_default();
            body.language = language;
            body.extra.remove("language");
            Ok(())
        }
        "text.characters" => {
            let Some(chars) = value.as_str() else {
                return Err("text.characters must be a string".to_string());
            };
            let body = node.text.get_or_insert_default();
            if body.characters != chars {
                // The ranges were set on other letters. The list stays.
                body.runs.clear();
                body.extra.remove("runs");
                body.list_items =
                    crate::carry_list_items(&body.characters, chars, &body.list_items);
            }
            body.characters = chars.to_string();
            Ok(())
        }
        "text.font_size" => {
            let Some(num) = value.as_f64() else {
                return Err("text.font_size must be a number".to_string());
            };
            if !num.is_finite() || num <= 0.0 || num > f64::from(MAX_COORDINATE) {
                return Err("text.font_size must be finite and positive".to_string());
            }
            #[allow(clippy::cast_possible_truncation)]
            let font_size = num as f32;
            let body = node.text.get_or_insert_with(|| TextBody {
                characters: String::new(),
                font_size,
                ..TextBody::default()
            });
            body.font_size = font_size;
            Ok(())
        }
        "text.font_id" => {
            let Some(font_id) = value.as_str() else {
                return Err("text.font_id must be a string".to_string());
            };
            if font_id.trim().is_empty() {
                return Err("text.font_id must be non-empty".to_string());
            }
            let body = node.text.get_or_insert_with(|| TextBody {
                font_id: font_id.to_string(),
                ..TextBody::default()
            });
            body.font_id = font_id.to_string();
            Ok(())
        }
        "surface.fills" => {
            let had_fills = node
                .surface
                .as_ref()
                .and_then(|surface| surface.fills.as_ref())
                .map_or(0, Vec::len);
            let surface = node.surface.get_or_insert_default();
            surface.fills = if value.is_null() {
                None
            } else {
                Some(deserialize(value)?)
            };
            if value.is_null() {
                drop_empty_surface(node);
            } else if surface.fills.as_ref().is_some_and(|list| !list.is_empty()) {
                mark_on_content(node, "surface.fills", had_fills);
            }
            Ok(())
        }
        "surface.strokes" => {
            let surface = node.surface.get_or_insert_default();
            surface.strokes = if value.is_null() {
                None
            } else {
                Some(deserialize(value)?)
            };
            if value.is_null() {
                drop_empty_surface(node);
            } else if surface
                .strokes
                .as_ref()
                .is_some_and(|list| !list.is_empty())
            {
                mark_on_content(node, "surface.strokes", 0);
            }
            Ok(())
        }
        "surface.shadows" => {
            let surface = node.surface.get_or_insert_default();
            surface.shadows = if value.is_null() {
                None
            } else {
                Some(deserialize(value)?)
            };
            if value.is_null() {
                drop_empty_surface(node);
            } else if surface
                .shadows
                .as_ref()
                .is_some_and(|list| !list.is_empty())
            {
                mark_on_content(node, "surface.shadows", 0);
            }
            Ok(())
        }
        "surface.blur" => {
            let surface = node.surface.get_or_insert_default();
            if value.is_null() {
                surface.blur = None;
                surface.more_blur = None;
                drop_empty_surface(node);
            } else {
                surface.blur = Some(deserialize(value)?);
                mark_on_content(node, "surface.blur", 0);
            }
            Ok(())
        }
        "surface.more_blur" => {
            let surface = node.surface.get_or_insert_default();
            if value.is_null() || surface.blur.is_none() {
                surface.more_blur = None;
                drop_empty_surface(node);
            } else {
                surface.more_blur = Some(deserialize(value)?);
                if surface
                    .more_blur
                    .as_ref()
                    .is_some_and(|list| !list.is_empty())
                {
                    mark_on_content(node, "surface.more_blur", 0);
                }
            }
            Ok(())
        }
        "asset_ref" => {
            node.asset_ref = value.as_str().map(str::to_string);
            Ok(())
        }
        "style" | "effect_style" => {
            if !value.is_null() {
                let surface = node.surface.get_or_insert_default();
                if prop == "style" {
                    surface.fills = None;
                    surface.strokes = None;
                }
                surface.shadows = None;
                surface.blur = None;
                surface.more_blur = None;
                drop_empty_surface(node);
            }
            let next = value.as_str().map(str::to_string);
            if prop == "style" {
                node.style = next;
            } else {
                node.effect_style = next;
            }
            Ok(())
        }
        p if p.starts_with("token_bindings.") => {
            let slot =
                parse_binding_slot(p).ok_or_else(|| format!("invalid binding slot '{p}'"))?;
            let token_id = parse_token_binding_override(p, value, &[], false)?;
            let mut bindings = node.token_bindings.clone().unwrap_or_default();
            bindings.set(slot, token_id);
            node.token_bindings = if bindings.is_empty() {
                None
            } else {
                Some(bindings)
            };
            if value.is_null() {
                node.overrides.remove(p);
            } else {
                node.overrides.insert(p.to_string(), value.clone());
            }
            Ok(())
        }
        other => Err(format!("unsupported property '{other}'")),
    }
}

/// Validate a [`Component`] definition (name, whitelist paths, variant axes, and variant rules).
///
/// # Errors
/// Returns [`ValidationError::InvalidFormat`] on invalid axis definitions, duplicate combinations,
/// invalid property paths, or invalid variant property values.
pub fn validate_component_definition(component: &Component, tokens: &[Token]) -> crate::Result<()> {
    if component.name.trim().is_empty() {
        return Err(ValidationError::InvalidFormat(format!(
            "component {} name must be non-empty",
            component.id
        )));
    }
    if let Some(group) = &component.group
        && group.trim().is_empty()
    {
        return Err(ValidationError::InvalidFormat(format!(
            "component {} group cannot be blank when provided",
            component.id
        )));
    }
    if let Some(issue) = crate::component_description::words_issue(component) {
        return Err(ValidationError::InvalidFormat(format!(
            "component {} {issue}",
            component.id
        )));
    }
    for key in &component.overrides_whitelist {
        parse_property_path(component, key)
            .map_err(|msg| ValidationError::InvalidFormat(format!("whitelist: {msg}")))?;
    }
    for key in &component.locked_overrides {
        parse_property_path(component, key)
            .map_err(|msg| ValidationError::InvalidFormat(format!("locked_overrides: {msg}")))?;
    }

    if let Some(slots) = &component.slots {
        for (si, slot) in slots.iter().enumerate() {
            if slot.name.trim().is_empty() {
                return Err(ValidationError::InvalidFormat(format!(
                    "component {} slots[{si}] name must be non-empty",
                    component.id
                )));
            }
            if !component.nodes.iter().any(|n| n.id == slot.node_id) {
                return Err(ValidationError::InvalidFormat(format!(
                    "component {} slot '{}' references unknown host node '{}'",
                    component.id, slot.name, slot.node_id
                )));
            }
            if slot.allowed_kinds.is_empty() {
                return Err(ValidationError::InvalidFormat(format!(
                    "component {} slot '{}' must allow at least one node kind",
                    component.id, slot.name
                )));
            }
            if let (Some(min), Some(max)) = (slot.min, slot.max)
                && min > max
            {
                return Err(ValidationError::InvalidFormat(format!(
                    "component {} slot '{}' min cannot exceed max",
                    component.id, slot.name
                )));
            }
        }
        if let Some(issue) = crate::slots::slot_definition_issue(component) {
            return Err(ValidationError::InvalidFormat(issue));
        }
    }

    if let Some(issue) = property_definitions_issue(component) {
        return Err(ValidationError::InvalidFormat(format!(
            "component {} {issue}",
            component.id
        )));
    }
    for prop in component.properties.iter().flatten() {
        if let Some(target) = &prop.target {
            parse_property_path(component, target).map_err(|msg| {
                ValidationError::InvalidFormat(format!(
                    "component {} property '{}' target: {msg}",
                    component.id, prop.name
                ))
            })?;
        }
    }

    let mut axis_map: HashMap<&str, &VariantAxis> = HashMap::new();
    if let Some(axes) = &component.variant_axes {
        for axis in axes {
            if axis.name.trim().is_empty() {
                return Err(ValidationError::InvalidFormat(format!(
                    "component {} has an empty variant axis name",
                    component.id
                )));
            }
            if axis_map.insert(axis.name.as_str(), axis).is_some() {
                return Err(ValidationError::InvalidFormat(format!(
                    "component {} has duplicate variant axis '{}'",
                    component.id, axis.name
                )));
            }
            if axis.values.is_empty() {
                return Err(ValidationError::InvalidFormat(format!(
                    "component {} axis '{}' must have at least one value",
                    component.id, axis.name
                )));
            }
            let mut seen_vals = HashSet::new();
            for val in &axis.values {
                if val.trim().is_empty() {
                    return Err(ValidationError::InvalidFormat(format!(
                        "component {} axis '{}' has blank value",
                        component.id, axis.name
                    )));
                }
                if !seen_vals.insert(val.as_str()) {
                    return Err(ValidationError::InvalidFormat(format!(
                        "component {} axis '{}' has duplicate value '{val}'",
                        component.id, axis.name
                    )));
                }
            }
            if let Some(default_val) = &axis.default_value
                && !seen_vals.contains(default_val.as_str())
            {
                return Err(ValidationError::InvalidFormat(format!(
                    "component {} axis '{}' default_value '{default_val}' is not in values",
                    component.id, axis.name
                )));
            }
        }
    }

    if let Some(variants) = &component.variants {
        let mut seen_combos: HashSet<Vec<(String, String)>> = HashSet::new();
        for (vi, variant) in variants.iter().enumerate() {
            for (axis_name, axis_val) in &variant.combination {
                let axis = axis_map.get(axis_name.as_str()).ok_or_else(|| {
                    ValidationError::InvalidFormat(format!(
                        "component {} variants[{vi}] references unknown axis '{axis_name}'",
                        component.id
                    ))
                })?;
                if !axis.values.iter().any(|v| v == axis_val) {
                    return Err(ValidationError::InvalidFormat(format!(
                        "component {} variants[{vi}] has invalid value '{axis_val}' for axis '{axis_name}'",
                        component.id
                    )));
                }
            }
            let canonical_combo: Vec<(String, String)> = variant
                .combination
                .iter()
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            if !seen_combos.insert(canonical_combo) {
                return Err(ValidationError::InvalidFormat(format!(
                    "component {} has duplicate variant combination at index {vi}",
                    component.id
                )));
            }
            for (prop_key, prop_val) in &variant.properties {
                let (_, prop_name) = parse_property_path(component, prop_key).map_err(|msg| {
                    ValidationError::InvalidFormat(format!(
                        "component {} variants[{vi}].properties: {msg}",
                        component.id
                    ))
                })?;
                validate_property_value(&prop_name, prop_val, tokens, true).map_err(|msg| {
                    ValidationError::InvalidFormat(format!(
                        "component {} variants[{vi}].properties['{prop_key}']: {msg}",
                        component.id
                    ))
                })?;
            }
        }
    }

    Ok(())
}

/// Validate all component definitions in a document.
///
/// # Errors
/// Returns [`ValidationError`] if any component definition fails invariant checks.
pub fn validate_components(components: &[Component], tokens: &[Token]) -> crate::Result<()> {
    for component in components {
        validate_component_definition(component, tokens)?;
    }
    if let Some(cycle) = find_component_cycle(components) {
        return Err(ValidationError::InvalidFormat(cycle));
    }
    Ok(())
}

fn find_component_cycle(components: &[Component]) -> Option<String> {
    let ids: HashSet<&str> = components.iter().map(|c| c.id.as_str()).collect();
    let mut adjacency: BTreeMap<String, Vec<(String, String)>> = BTreeMap::new();
    for component in components {
        let from = component.id.as_str().to_string();
        for node in &component.nodes {
            if node.kind == NodeKind::Instance
                && let Some(ref_id) = &node.component_ref
                && ids.contains(ref_id.as_str())
            {
                adjacency.entry(from.clone()).or_default().push((
                    ref_id.as_str().to_string(),
                    format!(
                        "{} -[nested instance {}]-> {}",
                        component.id,
                        node.id,
                        ref_id.as_str()
                    ),
                ));
            }
        }
        for (node_id, swapped) in swaps_in_layers(component, components) {
            adjacency.entry(from.clone()).or_default().push((
                swapped.clone(),
                format!("{} -[swapped into {node_id}]-> {swapped}", component.id),
            ));
        }
        for slot in component.slots.iter().flatten() {
            for allowed in slot.allowed_components.iter().flatten() {
                if ids.contains(allowed.as_str()) {
                    adjacency.entry(from.clone()).or_default().push((
                        allowed.as_str().to_string(),
                        format!(
                            "{} -[slot '{}' allowed_components]-> {}",
                            component.id,
                            slot.name,
                            allowed.as_str()
                        ),
                    ));
                }
            }
        }
    }
    #[allow(clippy::too_many_arguments)]
    fn dfs(
        node: &str,
        adjacency: &BTreeMap<String, Vec<(String, String)>>,
        state: &mut HashMap<String, u8>,
        path: &mut Vec<String>,
        path_desc: &mut Vec<String>,
    ) -> Option<String> {
        state.insert(node.to_string(), 1);
        path.push(node.to_string());
        if let Some(neighbors) = adjacency.get(node) {
            for (to, desc) in neighbors {
                match state.get(to).copied().unwrap_or(0) {
                    1 => {
                        let start = path.iter().position(|p| p == to).unwrap_or(0);
                        let mut chain = path[start..].to_vec();
                        chain.push(to.clone());
                        let mut edges = path_desc[start..].to_vec();
                        edges.push(desc.clone());
                        return Some(format!(
                            "component cycle: {} (edges: {})",
                            chain.join(" -> "),
                            edges.join("; ")
                        ));
                    }
                    0 => {
                        path_desc.push(desc.clone());
                        if let Some(found) = dfs(to, adjacency, state, path, path_desc) {
                            return Some(found);
                        }
                        path_desc.pop();
                    }
                    _ => {}
                }
            }
        }
        path.pop();
        state.insert(node.to_string(), 2);
        None
    }
    let mut state: HashMap<String, u8> = HashMap::new();
    let mut path: Vec<String> = Vec::new();
    let mut path_desc: Vec<String> = Vec::new();
    for component in components {
        let id = component.id.as_str().to_string();
        if state.get(&id).copied().unwrap_or(0) == 0
            && let Some(found) = dfs(&id, &adjacency, &mut state, &mut path, &mut path_desc)
        {
            return Some(found);
        }
    }
    None
}

/// Validate slot references and instance slot fills across a document (DS06).
///
/// # Errors
/// Returns [`ValidationError`] when a slot references an unknown component or an instance fill
/// violates the slot's kind, component allow-list, count or fallback presence rules.
pub fn validate_slots_for_document(document: &Document) -> crate::Result<()> {
    let component_ids: HashSet<&str> = document.components.iter().map(|c| c.id.as_str()).collect();
    for component in &document.components {
        for slot in component.slots.iter().flatten() {
            if let Some(allowed) = &slot.allowed_components {
                for cid in allowed {
                    if !component_ids.contains(cid.as_str()) {
                        return Err(ValidationError::InvalidFormat(format!(
                            "component {} slot '{}' references unknown allowed component '{}'",
                            component.id, slot.name, cid
                        )));
                    }
                }
            }
            if !component.nodes.iter().any(|n| n.id == slot.node_id) {
                return Err(ValidationError::InvalidFormat(format!(
                    "component {} slot '{}' host node '{}' not found",
                    component.id, slot.name, slot.node_id
                )));
            }
        }
    }
    let mut all_nodes: HashMap<&str, &Node> = HashMap::new();
    for page in &document.manifest.pages {
        for node in &page.nodes {
            all_nodes.insert(node.id.as_str(), node);
        }
    }
    for component in &document.components {
        for node in &component.nodes {
            all_nodes.insert(node.id.as_str(), node);
        }
    }
    let check_instance = |node: &Node| -> crate::Result<()> {
        if node.kind != NodeKind::Instance {
            return Ok(());
        }
        let Some(comp_id) = &node.component_ref else {
            return Ok(());
        };
        let Some(current) = document.components.iter().find(|c| &c.id == comp_id) else {
            return Ok(());
        };
        let applied = crate::slots::slot_component(document, comp_id).unwrap_or(current);
        // A slot with an id is never an error: its limits are rules for new content.
        if crate::slots::has_slot_ids(applied) {
            return Ok(());
        }
        let fill_nodes: Vec<&Node> = node
            .children
            .iter()
            .filter_map(|cid| all_nodes.get(cid.as_str()).copied())
            .collect();
        check_slot_fill(current, node, &fill_nodes)
    };
    for page in &document.manifest.pages {
        for node in &page.nodes {
            check_instance(node)?;
        }
    }
    for component in &document.components {
        for node in &component.nodes {
            check_instance(node)?;
        }
    }
    Ok(())
}

/// Why `component` cannot take `fill_nodes` as the content of `node`.
pub(crate) fn slot_fill_issue(
    component: &Component,
    node: &Node,
    fill_nodes: &[&Node],
) -> Option<String> {
    check_slot_fill(component, node, fill_nodes)
        .err()
        .map(|error| error.to_string())
}

fn check_slot_fill(component: &Component, node: &Node, fill_nodes: &[&Node]) -> crate::Result<()> {
    let slots = component.slots.as_deref().unwrap_or(&[]);
    if node.children.is_empty() && slots.is_empty() {
        return Ok(());
    }
    if !node.children.is_empty() && slots.is_empty() {
        return Err(ValidationError::InvalidFormat(format!(
            "instance {} has child nodes but component {} declares no slots",
            node.id, component.id
        )));
    }
    let slot = &slots[0];
    let host = component.nodes.iter().find(|n| n.id == slot.node_id);
    let fallback_count = host.map_or(0, |h| h.children.len());
    let effective_count = if fill_nodes.is_empty() {
        fallback_count
    } else {
        fill_nodes.len()
    };
    if let Some(min) = slot.min
        && effective_count < min as usize
    {
        return Err(ValidationError::InvalidFormat(format!(
            "slot '{}' of component {} requires at least {min} child node(s), got {effective_count}",
            slot.name, component.id
        )));
    }
    if !fill_nodes.is_empty() {
        if let Some(max) = slot.max
            && fill_nodes.len() > max as usize
        {
            return Err(ValidationError::InvalidFormat(format!(
                "slot '{}' of component {} accepts at most {max} child node(s), got {}",
                slot.name,
                component.id,
                fill_nodes.len()
            )));
        }
        for fill in fill_nodes {
            if !slot.allowed_kinds.contains(&fill.kind) {
                return Err(ValidationError::InvalidFormat(format!(
                    "slot '{}' of component {} does not allow kind {:?} (node {})",
                    slot.name, component.id, fill.kind, fill.id
                )));
            }
            if fill.kind == NodeKind::Instance
                && let Some(allowed) = &slot.allowed_components
            {
                let ok = fill
                    .component_ref
                    .as_ref()
                    .is_some_and(|r| allowed.contains(r));
                if !ok {
                    return Err(ValidationError::InvalidFormat(format!(
                        "slot '{}' of component {} does not allow component '{}' (node {})",
                        slot.name,
                        component.id,
                        fill.component_ref.as_ref().map_or("", |r| r.as_str()),
                        fill.id
                    )));
                }
            }
        }
    }
    Ok(())
}

/// A text variable on a layer that is not a text has nothing to set.
fn text_binding_issue(
    component: &Component,
    target_id: &Id,
    prop: &str,
    value: &Value,
) -> std::result::Result<(), String> {
    if value.is_null() || !parse_binding_slot(prop).is_some_and(TokenBindingProperty::is_text) {
        return Ok(());
    }
    match component.nodes.iter().find(|n| &n.id == target_id) {
        Some(target) if !matches!(target.kind, NodeKind::Text | NodeKind::Instance) => {
            Err(format!(
                "{prop} is for text layers; layer '{}' is not one",
                target.name
            ))
        }
        _ => Ok(()),
    }
}

/// Validate an override key and value against a target [`Component`]'s whitelist and schema.
///
/// # Errors
/// Returns an explicit diagnostic message when the key is not whitelisted or the value is invalid.
pub fn validate_override_entry(
    component: &Component,
    key: &str,
    value: &Value,
    tokens: &[Token],
    styles: Option<&[crate::styles::SavedStyle]>,
) -> std::result::Result<(), String> {
    if let Some(declared) = find_property(component, key) {
        return property_value_issue(declared, value, Some(tokens)).map_or(Ok(()), Err);
    }
    // Say why, instead of "not in the whitelist": the key can never be whitelisted.
    if key == "grid_span"
        || key.ends_with(".grid_span")
        || key == "grid_cell"
        || key.ends_with(".grid_cell")
        || key == "stack_order"
        || key.ends_with(".stack_order")
        || key == "align_self"
        || key.ends_with(".align_self")
        || key == "margin"
        || key.ends_with(".margin")
        || key == "keeps_space"
        || key.ends_with(".keeps_space")
        || key == "size_rel"
        || key.ends_with(".size_rel")
        || key == "width_overrides"
        || key.ends_with(".width_overrides")
    {
        parse_property_path(component, key)?;
    }
    let (target_id, prop_name) = parse_property_path(component, key)?;
    if !override_key_allowed(component, key, &prop_name) {
        return Err(format!(
            "override key '{key}' is not in component {} ({}) overrides_whitelist",
            component.name, component.id
        ));
    }
    if prop_name == "icon" {
        let refused = match component.nodes.iter().find(|node| node.id == target_id) {
            Some(target) => crate::icons::icon_refusal(target),
            None => Some("the layer is not an icon".to_string()),
        };
        if let Some(refused) = refused {
            return Err(refused);
        }
    }
    text_binding_issue(component, &target_id, &prop_name, value)?;
    if let Some(issue) = new_key_value_issue(component, &target_id, &prop_name, value, styles) {
        return Err(issue);
    }
    validate_property_value(&prop_name, value, tokens, true)
}

/// Validate an override key (flat or nested stable-ID path) against a document's components (DS07).
/// `values` are those of the instance: they say which component a swapped layer is.
///
/// # Errors
/// Returns an explicit error message when the path is orphaned, not whitelisted, or the value
/// does not match the declared property type.
pub fn validate_override_entry_with_components(
    components: &[Component],
    component: &Component,
    key: &str,
    value: &Value,
    tokens: &[Token],
    values: &BTreeMap<String, Value>,
    styles: Option<&[crate::styles::SavedStyle]>,
) -> std::result::Result<(), String> {
    let (target_component, final_key) = if key.contains('/') {
        let found = resolve_nested_override_path(components, component, key, values)
            .map_err(|failure| failure.message)?;
        (found.component, found.final_key)
    } else {
        (component, key.to_string())
    };
    if let Some(declared) = find_property(target_component, &final_key) {
        if let Some(issue) = property_value_issue(declared, value, Some(tokens)) {
            return Err(issue);
        }
        if declared.prop_type == ComponentPropertyType::Instance
            && !components
                .iter()
                .any(|c| Some(c.id.as_str()) == value.as_str())
        {
            return Err(format!(
                "property '{}' names component {value}, which is not there",
                declared.name
            ));
        }
        return Ok(());
    }
    if !key.contains('/') {
        return validate_override_entry(component, key, value, tokens, styles);
    }
    let (target_id, prop_name) = parse_property_path(target_component, &final_key)?;
    if !override_key_allowed(target_component, &final_key, &prop_name) {
        return Err(format!(
            "override key '{final_key}' is not in component {} ({}) overrides_whitelist",
            target_component.name, target_component.id
        ));
    }
    text_binding_issue(target_component, &target_id, &prop_name, value)?;
    if let Some(issue) =
        new_key_value_issue(target_component, &target_id, &prop_name, value, styles)
    {
        return Err(issue);
    }
    validate_property_value(&prop_name, value, tokens, true)
}

fn component_by_id<'a>(components: &'a [Component], id: Option<&str>) -> Option<&'a Component> {
    components.iter().find(|c| Some(c.id.as_str()) == id)
}

/// The property of `owner` that swaps the nested layer `layer_id`.
#[must_use]
pub fn swap_property_of<'a>(owner: &'a Component, layer_id: &str) -> Option<&'a ComponentProperty> {
    let target = format!("{layer_id}.component");
    properties(owner).iter().find(|property| {
        property.prop_type == ComponentPropertyType::Instance
            && property_targets(property).contains(&target)
    })
}

/// The component a nested layer of `owner` is, given the values of the instance around it.
pub(crate) fn chosen_component_id<'a>(
    owner: &Component,
    layer: &'a Node,
    values: &'a BTreeMap<String, Value>,
    components: &[Component],
) -> Option<&'a str> {
    swap_property_of(owner, layer.id.as_str())
        .and_then(|swap| values.get(property_key(swap)))
        .and_then(Value::as_str)
        .filter(|id| component_by_id(components, Some(id)).is_some())
        .or_else(|| layer.component_ref.as_ref().map(Id::as_str))
}

/// The values a nested layer has: its own, with those the instance around it gives it by path on
/// top.
pub(crate) fn level_values(
    layer: &Node,
    values: &BTreeMap<String, Value>,
) -> BTreeMap<String, Value> {
    let mut out = layer.overrides.clone();
    let prefix = format!("{}/", layer.id);
    for (key, value) in values {
        if let Some(rest) = key.strip_prefix(&prefix) {
            out.insert(rest.to_string(), value.clone());
        }
    }
    out
}

/// The component that stands at the end of a way of nested layers, given the values of the
/// outermost instance.
#[must_use]
pub fn component_at_path<'a>(
    owner: &'a Component,
    path: &[&str],
    components: &'a [Component],
    values: &BTreeMap<String, Value>,
) -> Option<&'a Component> {
    let mut current = owner;
    let mut level = values.clone();
    for segment in path {
        let node = current
            .nodes
            .iter()
            .find(|n| n.id.as_str() == *segment && n.kind == NodeKind::Instance)?;
        let next = component_by_id(
            components,
            chosen_component_id(current, node, &level, components),
        )?;
        level = level_values(node, &level);
        current = next;
    }
    Some(current)
}

/// A swap value among the values of an instance: the component it names, and those on the way to it.
pub struct SwapValue {
    pub component_id: String,
    chain: Vec<String>,
    key: String,
}

pub fn swap_values(
    component_id: &str,
    values: &BTreeMap<String, Value>,
    components: &[Component],
) -> Vec<SwapValue> {
    let mut out = Vec::new();
    for (key, value) in values {
        let Some(named) = value.as_str() else {
            continue;
        };
        let Some(root) = component_by_id(components, Some(component_id)) else {
            continue;
        };
        let mut segments: Vec<&str> = key.split('/').collect();
        let last = segments.pop().unwrap_or_default();
        let mut chain = vec![component_id.to_string()];
        for end in 1..=segments.len() {
            if let Some(at) = component_at_path(root, &segments[..end], components, values) {
                chain.push(at.id.as_str().to_string());
            }
        }
        if component_at_path(root, &segments, components, values)
            .and_then(|owner| find_property(owner, last))
            .is_some_and(|property| property.prop_type == ComponentPropertyType::Instance)
        {
            out.push(SwapValue {
                component_id: named.to_string(),
                chain,
                key: key.clone(),
            });
        }
    }
    out
}

/// The components that values on the layers of `component` put inside it, with the layer.
fn swaps_in_layers(component: &Component, components: &[Component]) -> Vec<(Id, String)> {
    component
        .nodes
        .iter()
        .filter(|node| node.kind == NodeKind::Instance && !node.overrides.is_empty())
        .filter_map(|node| Some((node, node.component_ref.as_ref()?)))
        .flat_map(|(node, reference)| {
            swap_values(reference.as_str(), &node.overrides, components)
                .into_iter()
                .filter(|swap| component_by_id(components, Some(&swap.component_id)).is_some())
                .map(|swap| (node.id.clone(), swap.component_id))
        })
        .collect()
}

/// A swap value of an instance may not be a component that already is around the place it goes to,
/// or contains one of those: that would have no end.
#[must_use]
pub fn swap_cycle_issue(
    component_id: &str,
    values: &BTreeMap<String, Value>,
    components: &[Component],
) -> Option<String> {
    let swaps = swap_values(component_id, values, components);
    if swaps.is_empty() {
        return None;
    }
    let edges = component_dependency_edges(components);
    let name = |id: &str| {
        component_by_id(components, Some(id)).map_or_else(|| id.to_string(), |c| c.name.clone())
    };
    for swap in swaps {
        let mut seen = HashSet::new();
        let mut pending = vec![vec![swap.component_id.clone()]];
        while let Some(path) = pending.pop() {
            let at = path.last().cloned().unwrap_or_default();
            if swap.chain.contains(&at) {
                let chain: Vec<String> =
                    swap.chain.iter().chain(&path).map(|id| name(id)).collect();
                return Some(format!(
                    "'{}' would put {} inside itself: {}",
                    swap.key,
                    name(&swap.component_id),
                    chain.join(" -> ")
                ));
            }
            if !seen.insert(at.clone()) {
                continue;
            }
            for edge in edges.iter().filter(|edge| edge.from.as_str() == at) {
                let mut next = path.clone();
                next.push(edge.to.as_str().to_string());
                pending.push(next);
            }
        }
    }
    None
}

/// What a layer that was as large as the root `before` takes from the root `after`.
pub fn follow_size(layer: &mut Node, before: &Node, after: &Node) {
    fn pair<T: PartialEq + Copy>(own: &mut (T, T), before: (T, T), after: (T, T)) {
        if own.0 == before.0 {
            own.0 = after.0;
        }
        if own.1 == before.1 {
            own.1 = after.1;
        }
    }
    // A side that is the instance's own keeps its size and its mode; its limits are still the
    // component's.
    let (width, height) = (owns_side(layer, 0), owns_side(layer, 1));
    let own = (layer.geometry.width, layer.geometry.height);
    let modes = layer.size_mode;
    let mut size = own;
    pair(
        &mut size,
        (before.geometry.width, before.geometry.height),
        (after.geometry.width, after.geometry.height),
    );
    pair(&mut layer.size_mode, before.size_mode, after.size_mode);
    if width {
        size.0 = own.0;
        layer.size_mode.0 = modes.0;
    }
    if height {
        size.1 = own.1;
        layer.size_mode.1 = modes.1;
    }
    (layer.geometry.width, layer.geometry.height) = size;
    pair(&mut layer.min, before.min, after.min);
    pair(&mut layer.max, before.max, after.max);
}

fn root_of(component: &Component) -> Option<&Node> {
    component
        .nodes
        .iter()
        .find(|node| node.id == component.root_node_id)
}

/// Makes the nested layer `layer` one of `next`: the size of the component it was, and the choices
/// that fit.
pub fn swap_layer(layer: &mut Node, next: &Component, components: &[Component]) {
    let before = component_by_id(components, layer.component_ref.as_ref().map(Id::as_str));
    if let (Some(old), Some(new)) = (before.and_then(root_of), root_of(next)) {
        follow_size(layer, old, new);
    }
    layer.component_ref = Some(next.id.clone());
    if let Some(variant) = &mut layer.variant {
        variant.retain(|name, value| {
            next.variant_axes
                .iter()
                .flatten()
                .any(|axis| &axis.name == name && axis.values.contains(value))
        });
        let fits = !variant.is_empty() && validate_variant_selection(next, variant).is_ok();
        if !fits {
            layer.variant = None;
        }
    }
}

/// The values a nested layer of `owner` has on the component chosen for it: those of the layer, with
/// those the outer instance gives by path on top (`accepted` of them). On another component than the
/// layer's own, a value stays where it fits, one of a property with the same name and kind moves to
/// that property, and the rest waits. `placed` is the layer as the outer instance shows it: a color
/// it has there, from a value or a variant of the outer copy, is the color of the nested copy's main
/// layer.
#[must_use]
#[allow(clippy::too_many_arguments)]
pub fn nested_values(
    owner: &Component,
    template_id: &Id,
    chosen: Option<&str>,
    outer: &BTreeMap<String, Value>,
    accepted: &[String],
    tokens: &[Token],
    components: &[Component],
    placed: Option<&Node>,
) -> BTreeMap<String, Value> {
    let layer = owner.nodes.iter().find(|node| &node.id == template_id);
    let mut values = layer.map(|node| node.overrides.clone()).unwrap_or_default();
    let swappable = swap_property_of(owner, template_id.as_str()).is_some();
    let prefix = format!("{template_id}/");
    let shown = component_by_id(
        components,
        chosen.or_else(|| {
            layer
                .and_then(|node| node.component_ref.as_ref())
                .map(Id::as_str)
        }),
    );
    // The main layer has two spellings, and a value given later must not lose to the other one.
    let set = |values: &mut BTreeMap<String, Value>, key: &str, value: Value| {
        if let Some(component) = shown {
            let root = format!("{}.", component.root_node_id);
            let bare = key.strip_prefix(&root).unwrap_or(key);
            if bare == "paint" || bare == "token_bindings.fill" {
                values.remove(bare);
                values.remove(&format!("{root}{bare}"));
            }
        }
        values.insert(key.to_string(), value);
    };
    // A color the outer copy gives the nested copy itself is the color of its main layer, where its
    // component lets a copy say one. A color stored on the layer and never changed stays without
    // effect, as it always was.
    let said = |suffix: &str| {
        let key = format!("{template_id}.{suffix}");
        accepted.contains(&key) && outer.contains_key(&key)
    };
    if let (Some(placed), Some(layer), Some(component)) = (placed, layer, shown) {
        let mut give = |key: &str, value: Value| {
            if validate_override_entry_with_components(
                components, component, key, &value, tokens, &values, None,
            )
            .is_ok()
            {
                set(&mut values, key, value);
            }
        };
        if placed.paint != Paint::None
            && (said("paint") || placed.paint != layer.paint)
            && let Ok(value) = serde_json::to_value(&placed.paint)
        {
            give("paint", value);
        }
        if let Some(token) = placed
            .token_bindings
            .as_ref()
            .and_then(|bound| bound.fill.as_ref())
            && (said("token_bindings.fill")
                || Some(token)
                    != layer
                        .token_bindings
                        .as_ref()
                        .and_then(|bound| bound.fill.as_ref()))
        {
            give("token_bindings.fill", Value::String(token.to_string()));
        }
    }
    for (key, value) in outer {
        if let Some(rest) = key.strip_prefix(&prefix)
            && (swappable || accepted.contains(key))
        {
            set(&mut values, rest, value.clone());
        }
    }
    let own = component_by_id(
        components,
        layer
            .and_then(|node| node.component_ref.as_ref())
            .map(Id::as_str),
    );
    let Some(other) = component_by_id(components, chosen).filter(|_| swappable) else {
        return values;
    };
    let fits = |key: &str, value: &Value| {
        validate_override_entry_with_components(
            components, other, key, value, tokens, &values, None,
        )
        .is_ok()
    };
    let mut out = BTreeMap::new();
    let mut moved = Vec::new();
    for (key, value) in &values {
        if fits(key, value) {
            out.insert(key.clone(), value.clone());
            continue;
        }
        let to = own
            .and_then(|own| find_property(own, key))
            .and_then(|from| {
                properties(other)
                    .iter()
                    .find(|prop| prop.name == from.name && prop.prop_type == from.prop_type)
            });
        if let Some(to) = to {
            moved.push((property_key(to).to_string(), value));
        }
    }
    for (key, value) in moved {
        if !out.contains_key(&key) && fits(&key, value) {
            out.insert(key, value.clone());
        }
    }
    out
}

/// Where a nested override key leads.
struct NestedPath<'a> {
    component: &'a Component,
    final_key: String,
}

struct NestedPathFailure {
    /// A path segment or target node no longer exists after a source component change.
    orphaned: bool,
    /// The key fits another choice of a swapped layer.
    resting: bool,
    message: String,
}

/// The component a nested override key ends at, and its final key; `None` when the path does not resolve.
#[must_use]
pub fn nested_override_target<'a>(
    components: &'a [Component],
    component: &'a Component,
    key: &str,
    values: &BTreeMap<String, Value>,
) -> Option<(&'a Component, String)> {
    resolve_nested_override_path(components, component, key, values)
        .ok()
        .map(|found| (found.component, found.final_key))
}

/// Resolve a nested override key (`card-btn-2/label`) using stable template node ids (DS07).
fn resolve_nested_override_path<'a>(
    components: &'a [Component],
    component: &'a Component,
    key: &str,
    values: &BTreeMap<String, Value>,
) -> std::result::Result<NestedPath<'a>, NestedPathFailure> {
    let segments: Vec<&str> = key.split('/').collect();
    let mut swappable = false;
    if segments.iter().any(|s| s.trim().is_empty()) {
        return Err(NestedPathFailure {
            orphaned: false,
            resting: false,
            message: format!("nested override '{key}' has an empty path segment"),
        });
    }
    let mut current = component;
    let mut level = values.clone();
    let mut chain: Vec<&str> = Vec::new();
    for seg in &segments[..segments.len() - 1] {
        let fail = |orphaned: bool, resting: bool, message: String| NestedPathFailure {
            orphaned,
            resting,
            message,
        };
        let chain_text = chain
            .iter()
            .copied()
            .chain([*seg])
            .collect::<Vec<_>>()
            .join(" -> ");
        let Some(node) = current.nodes.iter().find(|n| n.id.as_str() == *seg) else {
            return Err(fail(
                true,
                swappable,
                format!(
                    "nested override '{key}' path segment '{seg}' not found in component {} (chain: {chain_text})",
                    current.id
                ),
            ));
        };
        if node.kind != NodeKind::Instance || node.component_ref.is_none() {
            return Err(fail(
                true,
                swappable,
                format!(
                    "nested override '{key}' path segment '{seg}' is not an instance with a component source in component {} (chain: {chain_text})",
                    current.id
                ),
            ));
        }
        swappable |= swap_property_of(current, seg).is_some();
        let chosen = chosen_component_id(current, node, &level, components);
        let Some(next) = component_by_id(components, chosen) else {
            return Err(fail(
                true,
                swappable,
                format!(
                    "nested override '{key}' path segment '{seg}' references missing component {}",
                    chosen.unwrap_or_default()
                ),
            ));
        };
        level = level_values(node, &level);
        chain.push(seg);
        current = next;
    }
    let final_key = segments[segments.len() - 1].to_string();
    if find_property(current, &final_key).is_some() {
        return Ok(NestedPath {
            component: current,
            final_key,
        });
    }
    if let Err(message) = parse_property_path(current, &final_key) {
        return Err(NestedPathFailure {
            orphaned: true,
            resting: swappable,
            message: format!("nested override '{key}': {message}"),
        });
    }
    let prop_name = parse_property_path(current, &final_key)
        .map(|(_, prop_name)| prop_name)
        .unwrap_or_default();
    if override_key_allowed(current, &final_key, &prop_name) {
        return Ok(NestedPath {
            component: current,
            final_key,
        });
    }
    Err(NestedPathFailure {
        orphaned: false,
        resting: swappable,
        message: format!(
            "nested override '{key}' final key '{final_key}' is not in component {} ({}) overrides_whitelist or properties",
            current.name, current.id
        ),
    })
}

/// Validate a typed component property value against its declaration (DS05).
///
/// # Errors
/// Returns an error description when the value does not match the declared type or options.
pub fn validate_component_property_value(
    prop: &ComponentProperty,
    value: &Value,
) -> std::result::Result<(), String> {
    property_value_issue(prop, value, None).map_or(Ok(()), Err)
}

/// Default property values declared on a component (DS05).
#[must_use]
pub fn default_property_values(component: &Component) -> BTreeMap<String, Value> {
    let mut out = BTreeMap::new();
    if let Some(properties) = &component.properties {
        for prop in properties {
            out.insert(property_key(prop).to_string(), prop.default.clone());
        }
    }
    out
}

/// Resolve default variant values from `component.variant_axes`.
#[must_use]
pub fn default_variant_map(component: &Component) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    if let Some(axes) = &component.variant_axes {
        for axis in axes {
            if let Some(def) = &axis.default_value {
                out.insert(axis.name.clone(), def.clone());
            } else if let Some(first) = axis.values.first() {
                out.insert(axis.name.clone(), first.clone());
            }
        }
    }
    out
}

/// How a value of an on/off variable is written among the values of a variant axis.
const fn switch_words(on: bool) -> [&'static str; 3] {
    if on {
        ["true", "on", "yes"]
    } else {
        ["false", "off", "no"]
    }
}

/// The variant of an instance with the values its variables choose. A value the component does not have, or a
/// combination it does not define, leaves the stored variant and is said in the second part.
#[must_use]
pub fn variant_by_tokens(
    document: &Document,
    instance_node: &Node,
    component: &Component,
    stored: &BTreeMap<String, String>,
    theme: ArtworkTheme,
    siblings: &[&Component],
) -> (BTreeMap<String, String>, Vec<(String, String)>) {
    let mut picked = stored.clone();
    let mut problems = Vec::new();
    let mut choice = modes_at(document, instance_node);
    choice.extend(instance_node.modes.clone());
    let axes = component.variant_axes.as_deref().unwrap_or(&[]);
    for (axis, token_id) in &instance_node.variant_tokens {
        let Some(allowed) = axes
            .iter()
            .find(|item| &item.name == axis)
            .map(|a| &a.values)
        else {
            // A variable on a choice that another variant of the set has rests until that one is chosen.
            if !siblings.iter().any(|sibling| {
                let mut theirs = sibling.variant_axes.iter().flatten();
                theirs.any(|item| &item.name == axis)
            }) {
                problems.push((
                    axis.clone(),
                    format!("component '{}' has no variant '{axis}'", component.name),
                ));
            }
            continue;
        };
        let typed = Id::parse(token_id)
            .ok()
            .and_then(|id| resolve_token_in(&document.tokens, &id, theme, &choice).ok())
            .map(|resolved| resolved.value);
        let (value, written) = match typed {
            Some(TypedTokenValue::Text(text)) => {
                (allowed.iter().find(|item| **item == text), Some(text))
            }
            Some(TypedTokenValue::Boolean(on)) => (
                allowed
                    .iter()
                    .find(|item| switch_words(on).contains(&item.to_lowercase().as_str())),
                Some(on.to_string()),
            ),
            _ => (None, None),
        };
        if let Some(value) = value {
            picked.insert(axis.clone(), value.clone());
        } else {
            let what =
                written.map_or_else(|| "for this variable".to_string(), |v| format!("'{v}'"));
            problems.push((
                axis.clone(),
                format!(
                    "variant '{axis}' of '{}' has no value {what}",
                    component.name
                ),
            ));
        }
    }
    match validate_variant_selection(component, &picked) {
        Ok(checked) => (checked, problems),
        Err(message) => {
            let first = instance_node.variant_tokens.keys().next();
            problems.push((first.cloned().unwrap_or_default(), message));
            (stored.clone(), problems)
        }
    }
}

/// A variable on a variant axis: on an instance, of a text or an on/off token.
pub(crate) fn validate_variant_tokens(document: &Document) -> Result<(), ValidationError> {
    let kinds: HashMap<&str, TokenKind> = document
        .tokens
        .iter()
        .map(|token| (token.id.as_str(), token.kind))
        .collect();
    let pages = document.manifest.pages.iter().flat_map(|page| &page.nodes);
    let components = document
        .components
        .iter()
        .flat_map(|component| &component.nodes);
    for node in pages.chain(components) {
        if node.variant_tokens.is_empty() {
            continue;
        }
        if node.kind != NodeKind::Instance {
            return Err(ValidationError::InvalidFormat(format!(
                "layer '{}': only an instance has variables on its variants",
                node.name
            )));
        }
        for (axis, token_id) in &node.variant_tokens {
            let Some(kind) = kinds.get(token_id.as_str()) else {
                return Err(ValidationError::InvalidFormat(format!(
                    "layer '{}': the variant '{axis}' uses the unknown token {token_id}",
                    node.name
                )));
            };
            if !matches!(kind, TokenKind::Text | TokenKind::Boolean) {
                return Err(ValidationError::InvalidFormat(format!(
                    "layer '{}': the variant '{axis}' needs a text or an on/off token",
                    node.name
                )));
            }
        }
    }
    Ok(())
}

/// Merge `selection` with `component` defaults and validate axes, values, and combinations.
///
/// # Errors
/// Returns an error string when an unknown axis, invalid axis value, or missing combination is found.
pub fn validate_variant_selection(
    component: &Component,
    selection: &BTreeMap<String, String>,
) -> std::result::Result<BTreeMap<String, String>, String> {
    let axes = component.variant_axes.as_deref().unwrap_or(&[]);
    let axis_map: HashMap<&str, &VariantAxis> = axes.iter().map(|a| (a.name.as_str(), a)).collect();

    for (axis_name, val) in selection {
        let Some(axis) = axis_map.get(axis_name.as_str()) else {
            return Err(format!(
                "unknown variant axis '{axis_name}' for component {}",
                component.id
            ));
        };
        if !axis.values.iter().any(|v| v == val) {
            return Err(format!(
                "invalid value '{val}' for variant axis '{axis_name}' on component {}",
                component.id
            ));
        }
    }

    let mut effective = default_variant_map(component);
    for (k, v) in selection {
        effective.insert(k.clone(), v.clone());
    }

    if let Some(variants) = &component.variants
        && !variants.is_empty()
        && !variants.iter().any(|v| v.combination == effective)
    {
        return Err(format!(
            "variant combination {:?} is not defined on component {}",
            effective, component.id
        ));
    }

    Ok(effective)
}

/// Return any Cartesian-product axis combinations missing from `component.variants`.
///
/// Returns empty when the component has no `variant_axes` or no `variants` list.
#[must_use]
pub fn missing_variant_combinations(component: &Component) -> Vec<BTreeMap<String, String>> {
    let Some(axes) = &component.variant_axes else {
        return Vec::new();
    };
    let Some(variants) = &component.variants else {
        return Vec::new();
    };
    if axes.is_empty() {
        return Vec::new();
    }

    let mut combos: Vec<BTreeMap<String, String>> = vec![BTreeMap::new()];
    for axis in axes {
        let mut next = Vec::new();
        for existing in &combos {
            for val in &axis.values {
                let mut cloned = existing.clone();
                cloned.insert(axis.name.clone(), val.clone());
                next.push(cloned);
                if next.len() > 256 {
                    break;
                }
            }
            if next.len() > 256 {
                break;
            }
        }
        combos = next;
    }

    combos
        .into_iter()
        .filter(|combo| !variants.iter().any(|v| &v.combination == combo))
        .collect()
}

/// Compute usage & per-page counts for a [`Component`].
#[must_use]
pub fn component_usage(document: &Document, component_id: &Id) -> ComponentUsage {
    let mut usage = ComponentUsage {
        component_id: component_id.as_str().to_string(),
        instance_ids: Vec::new(),
        count_by_page: BTreeMap::new(),
    };
    for page in &document.manifest.pages {
        let mut page_count = 0usize;
        for node in &page.nodes {
            if node.kind == NodeKind::Instance && node.component_ref.as_ref() == Some(component_id)
            {
                usage.instance_ids.push(node.id.clone());
                page_count += 1;
            }
        }
        if page_count > 0 {
            usage
                .count_by_page
                .insert(page.id.as_str().to_string(), page_count);
        }
    }
    usage
}

/// Build the dependency graph across tokens, components, and instances.
#[must_use]
pub fn document_dependency_graph(document: &Document) -> DocumentDependencyGraph {
    let mut graph = DocumentDependencyGraph::default();
    let mut comp_tokens: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();

    for comp in &document.components {
        graph
            .components
            .insert(comp.id.as_str().to_string(), Vec::new());
        let mut tset = BTreeSet::new();
        for node in &comp.nodes {
            if let Some(tb) = &node.token_bindings {
                for (_, tid) in tb.ids() {
                    tset.insert(tid.as_str().to_string());
                }
            }
            let items = node
                .surface
                .iter()
                .flat_map(crate::surface_tokens::item_token_uses);
            tset.extend(items.map(|used| used.token_id));
        }
        if let Some(variants) = &comp.variants {
            for v in variants {
                tset.extend(crate::value_token_ids(&v.properties));
            }
        }
        for tid in &tset {
            graph
                .tokens_to_components
                .entry(tid.clone())
                .or_default()
                .push(comp.id.as_str().to_string());
        }
        comp_tokens.insert(comp.id.as_str().to_string(), tset);
    }

    for page in &document.manifest.pages {
        for node in &page.nodes {
            if node.kind == NodeKind::Instance
                && let Some(comp_id) = &node.component_ref
            {
                graph
                    .components
                    .entry(comp_id.as_str().to_string())
                    .or_default()
                    .push(node.id.as_str().to_string());
                let mut inst_tokens = comp_tokens
                    .get(comp_id.as_str())
                    .cloned()
                    .unwrap_or_default();
                inst_tokens.extend(crate::value_token_ids(&node.overrides));
                if let Some(tb) = &node.token_bindings {
                    for (_, tid) in tb.ids() {
                        inst_tokens.insert(tid.as_str().to_string());
                    }
                }
                for tid in inst_tokens {
                    graph
                        .tokens_to_instances
                        .entry(tid)
                        .or_default()
                        .push(node.id.as_str().to_string());
                }
            }
        }
    }

    graph
}

/// How one component depends on another (DS09).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ComponentDependencyVia {
    /// A value on a layer of the component that puts another component inside it.
    Swap,
    /// A template node is an instance of the target component.
    TemplateInstance,
    /// A content slot lists the target component in `allowed_components`.
    SlotAllowed,
}

/// One directed dependency from a component to a component it uses.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentDependencyEdge {
    /// Component that uses `to`.
    pub from: Id,
    /// Component that `from` uses.
    pub to: Id,
    /// Nested instance or slot allow-list.
    pub via: ComponentDependencyVia,
    /// Template node id when `via` is a nested instance.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node_id: Option<Id>,
    /// Slot name when `via` is an allow-list.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot_name: Option<String>,
}

/// One dependent component and the path from the changed component to it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentImpactChain {
    /// Dependent component at the end of `chain`.
    pub component_id: Id,
    /// Changed component first, then each dependent, ending at `component_id`.
    pub chain: Vec<Id>,
    /// Dependency edges walked from the changed component toward `component_id`.
    pub edges: Vec<ComponentDependencyEdge>,
}

/// Where a dependent instance lives.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ComponentImpactOwner {
    /// Instance node on a page.
    Page,
    /// Nested instance inside a component template.
    Component,
}

/// An instance whose component is the changed component or a dependent of it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentImpactInstance {
    /// Instance node id.
    pub instance_id: Id,
    /// Component the instance uses.
    pub component_id: Option<Id>,
    /// Page or component template.
    pub owner: ComponentImpactOwner,
    /// Page id when `owner` is [`ComponentImpactOwner::Page`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_id: Option<Id>,
    /// Owning component id when `owner` is [`ComponentImpactOwner::Component`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner_component_id: Option<Id>,
    /// Ancestor ids from the page or component root down to the instance.
    pub path: Vec<Id>,
}

/// A frame that contains an instance affected by the change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentImpactFrame {
    /// Frame node id.
    pub frame_id: Id,
    /// Page that owns the frame.
    pub page_id: Id,
    /// Affected instance inside the frame.
    pub instance_id: Id,
    /// Frame id first, then descendants, ending at the instance.
    pub chain: Vec<Id>,
}

/// Direct and transitive impact of changing one component (DS09).
///
/// `transitive_components` is the closure and includes `direct_components`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentImpactReport {
    /// Component whose change is being measured.
    pub component_id: Id,
    /// Components that use it directly.
    pub direct_components: Vec<Id>,
    /// Every component reached by following those uses.
    pub transitive_components: Vec<Id>,
    /// One chain per transitive component.
    pub component_chains: Vec<ComponentImpactChain>,
    /// Page and template instances of the changed component or its dependents.
    pub dependent_instances: Vec<ComponentImpactInstance>,
    /// Frames that contain those page instances.
    pub using_frames: Vec<ComponentImpactFrame>,
}

/// Direct component-level dependency edges: nested template instances and slot allow-lists.
#[must_use]
pub fn component_dependency_edges(components: &[Component]) -> Vec<ComponentDependencyEdge> {
    let ids: HashSet<&str> = components
        .iter()
        .map(|component| component.id.as_str())
        .collect();
    let mut edges = Vec::new();
    for component in components {
        for node in &component.nodes {
            if node.kind == NodeKind::Instance
                && let Some(ref_id) = &node.component_ref
                && ids.contains(ref_id.as_str())
            {
                edges.push(ComponentDependencyEdge {
                    from: component.id.clone(),
                    to: ref_id.clone(),
                    via: ComponentDependencyVia::TemplateInstance,
                    node_id: Some(node.id.clone()),
                    slot_name: None,
                });
            }
        }
        for (node_id, swapped) in swaps_in_layers(component, components) {
            if let Ok(to) = Id::parse(&swapped) {
                edges.push(ComponentDependencyEdge {
                    from: component.id.clone(),
                    to,
                    via: ComponentDependencyVia::Swap,
                    node_id: Some(node_id),
                    slot_name: None,
                });
            }
        }
        for slot in component.slots.iter().flatten() {
            for allowed in slot.allowed_components.iter().flatten() {
                if ids.contains(allowed.as_str()) {
                    edges.push(ComponentDependencyEdge {
                        from: component.id.clone(),
                        to: allowed.clone(),
                        via: ComponentDependencyVia::SlotAllowed,
                        node_id: None,
                        slot_name: Some(slot.name.clone()),
                    });
                }
            }
        }
    }
    edges
}

fn ancestor_ids(start: &Id, nodes: &[Node]) -> Vec<Id> {
    let mut ids = Vec::new();
    let mut cursor = Some(start.clone());
    let mut seen = HashSet::new();
    while let Some(id) = cursor {
        if !seen.insert(id.as_str().to_string()) {
            break;
        }
        let parent = nodes
            .iter()
            .find(|node| node.id == id)
            .and_then(|node| node.parent_id.clone());
        ids.push(id);
        cursor = parent;
    }
    ids.reverse();
    ids
}

/// Compute direct and transitive dependents, using instances and frames (DS09).
#[must_use]
pub fn component_impact_report(document: &Document, component_id: &Id) -> ComponentImpactReport {
    let edges = component_dependency_edges(&document.components);
    let mut reverse: HashMap<String, Vec<ComponentDependencyEdge>> = HashMap::new();
    for edge in edges {
        reverse
            .entry(edge.to.as_str().to_string())
            .or_default()
            .push(edge);
    }

    let mut chains = Vec::new();
    let mut queue = VecDeque::new();
    queue.push_back((
        component_id.as_str().to_string(),
        vec![component_id.clone()],
        Vec::<ComponentDependencyEdge>::new(),
    ));
    let mut visited = HashSet::new();
    visited.insert(component_id.as_str().to_string());
    while let Some((current_id, current_chain, current_edges)) = queue.pop_front() {
        let Some(outgoing) = reverse.get(&current_id) else {
            continue;
        };
        for edge in outgoing {
            let from_id = edge.from.as_str().to_string();
            if from_id == current_id || visited.contains(&from_id) {
                continue;
            }
            visited.insert(from_id.clone());
            let mut chain = current_chain.clone();
            chain.push(edge.from.clone());
            let mut chain_edges = current_edges.clone();
            chain_edges.push(edge.clone());
            chains.push(ComponentImpactChain {
                component_id: edge.from.clone(),
                chain: chain.clone(),
                edges: chain_edges.clone(),
            });
            queue.push_back((from_id, chain, chain_edges));
        }
    }

    let mut direct_components: Vec<Id> = reverse
        .get(component_id.as_str())
        .map(|list| {
            let mut ids: Vec<Id> = list.iter().map(|edge| edge.from.clone()).collect();
            ids.sort();
            ids.dedup();
            ids
        })
        .unwrap_or_default();
    direct_components.sort();
    let mut transitive_components: Vec<Id> = visited
        .iter()
        .filter(|id| id.as_str() != component_id.as_str())
        .filter_map(|id| Id::parse(id).ok())
        .collect();
    transitive_components.sort();
    chains.sort_by(|left, right| left.component_id.cmp(&right.component_id));

    let affected: HashSet<String> = std::iter::once(component_id.as_str().to_string())
        .chain(
            transitive_components
                .iter()
                .map(|id| id.as_str().to_string()),
        )
        .collect();

    let mut dependent_instances = Vec::new();
    let mut using_frames = Vec::new();
    let mut seen_frames = HashSet::new();
    for page in &document.manifest.pages {
        for node in &page.nodes {
            if node.kind != NodeKind::Instance {
                continue;
            }
            let Some(used) = &node.component_ref else {
                continue;
            };
            if !affected.contains(used.as_str()) {
                continue;
            }
            let path = ancestor_ids(&node.id, &page.nodes);
            dependent_instances.push(ComponentImpactInstance {
                instance_id: node.id.clone(),
                component_id: Some(used.clone()),
                owner: ComponentImpactOwner::Page,
                page_id: Some(page.id.clone()),
                owner_component_id: None,
                path: path.clone(),
            });
            for ancestor_id in &path {
                let Some(ancestor) = page
                    .nodes
                    .iter()
                    .find(|candidate| &candidate.id == ancestor_id)
                else {
                    continue;
                };
                if ancestor.kind != NodeKind::Frame {
                    continue;
                }
                let key = format!("{}|{}", ancestor_id.as_str(), node.id.as_str());
                if !seen_frames.insert(key) {
                    continue;
                }
                let chain_start = path
                    .iter()
                    .position(|step| step == ancestor_id)
                    .unwrap_or(0);
                using_frames.push(ComponentImpactFrame {
                    frame_id: ancestor_id.clone(),
                    page_id: page.id.clone(),
                    instance_id: node.id.clone(),
                    chain: path[chain_start..].to_vec(),
                });
            }
        }
    }
    for component in &document.components {
        for node in &component.nodes {
            if node.kind != NodeKind::Instance {
                continue;
            }
            let Some(used) = &node.component_ref else {
                continue;
            };
            if !affected.contains(used.as_str()) {
                continue;
            }
            let mut path = vec![component.id.clone()];
            path.extend(ancestor_ids(&node.id, &component.nodes));
            dependent_instances.push(ComponentImpactInstance {
                instance_id: node.id.clone(),
                component_id: Some(used.clone()),
                owner: ComponentImpactOwner::Component,
                page_id: None,
                owner_component_id: Some(component.id.clone()),
                path,
            });
        }
    }
    dependent_instances.sort_by(|left, right| left.instance_id.cmp(&right.instance_id));
    using_frames.sort_by(|left, right| {
        left.frame_id
            .cmp(&right.frame_id)
            .then(left.instance_id.cmp(&right.instance_id))
    });

    ComponentImpactReport {
        component_id: component_id.clone(),
        direct_components,
        transitive_components,
        component_chains: chains,
        dependent_instances,
        using_frames,
    }
}

/// Properties of template nodes, by node id.
type BindingsByNode = HashMap<String, Vec<TokenBindingProperty>>;

fn add_to(map: &mut BindingsByNode, node_id: &Id, properties: Vec<TokenBindingProperty>) {
    if !properties.is_empty() {
        map.entry(node_id.as_str().to_string())
            .or_default()
            .extend(properties);
    }
}

/// The variables an override of a value takes over from the component: the layer then has the value
/// of the override. Colour, corner radius and text style overrides already win in their resolvers.
fn bindings_replaced_by(prop: &str, value: &Value) -> Vec<TokenBindingProperty> {
    use TokenBindingProperty as P;
    match prop {
        "visible" => vec![P::Visible],
        "geometry" => vec![P::Width, P::Height],
        "text" => {
            let mut out = vec![P::Characters, P::FontSize, P::FontFamily, P::FontWeight];
            out.extend(
                [
                    P::LineHeight,
                    P::LetterSpacing,
                    P::ParagraphSpacing,
                    P::ParagraphIndent,
                ]
                .into_iter()
                .filter(|property| value.get(property.as_str()).is_some()),
            );
            out
        }
        "text.characters" => vec![P::Characters],
        "text.font_size" => vec![P::FontSize],
        "text.font_id" => vec![P::FontFamily, P::FontWeight],
        "text.line_height" => vec![P::LineHeight],
        "text.letter_spacing" => vec![P::LetterSpacing],
        _ => Vec::new(),
    }
}

fn drop_bindings(node: &mut Node, properties: &[TokenBindingProperty]) {
    let Some(mut bindings) = node.token_bindings.clone() else {
        return;
    };
    for &property in properties {
        bindings.set(property, None);
        node.overrides
            .remove(&format!("token_bindings.{}", property.as_str()));
    }
    // The factor belongs to the color of the variable.
    let had_fill = node
        .token_bindings
        .as_ref()
        .is_some_and(|b| b.fill.is_some());
    if had_fill && bindings.fill.is_none() {
        node.fill_color_opacity = None;
    }
    node.token_bindings = (!bindings.is_empty()).then_some(bindings);
}

/// What only the list of an instance can say, a color over a variable, a text style and a radius,
/// written into the layer itself, before the list goes: the color and the style stand there
/// already, and the variable they cover goes.
fn keep_own_look(node: &mut Node, radius: Option<f32>) {
    let mut covered = Vec::new();
    if node.overrides.contains_key("paint") {
        covered.push(TokenBindingProperty::Fill);
    }
    if node.overrides.contains_key("typography") {
        covered.push(TokenBindingProperty::Typography);
    }
    if node.overrides.contains_key("radius") {
        covered.push(TokenBindingProperty::Radius);
        let own = node.surface.as_ref().and_then(|s| s.corners.as_ref());
        if let Some(corners) =
            radius.and_then(|radius| crate::tokens::corners_with_radius(own, radius))
        {
            node.surface.get_or_insert_default().corners = Some(corners);
        }
    }
    if !covered.is_empty() {
        drop_bindings(node, &covered);
    }
}

const STYLE_COVERS: [&str; 8] = [
    "paint",
    "radius",
    "surface.fills",
    "surface.strokes",
    "surface.shadows",
    "surface.blur",
    "surface.more_blur",
    "surface.corners",
];
const EFFECT_STYLE_COVERS: [&str; 3] = ["surface.shadows", "surface.blur", "surface.more_blur"];

/// An own value is seen. On a field that a saved style of the layer covers, the layer stops naming
/// the style, keeps its present values for the other fields, and shows the own value. A color takes
/// the place of the fills, its own or the style's, which would be drawn over it.
fn own_values_over_styles(document: &Document, node: &mut Node, own: &[(String, Value)]) {
    use crate::styles::StyleField;
    let has = |covers: &[&str]| own.iter().any(|(prop, _)| covers.contains(&prop.as_str()));
    let mut fields = Vec::new();
    if node.style.is_some() && has(&STYLE_COVERS) {
        fields.push(StyleField::Style);
    }
    if node.effect_style.is_some() && has(&EFFECT_STYLE_COVERS) {
        fields.push(StyleField::EffectStyle);
    }
    if !fields.is_empty() {
        crate::styles::detach_styles(document, node, &fields);
        for (prop, value) in own {
            let covered = (fields.contains(&StyleField::Style)
                && STYLE_COVERS.contains(&prop.as_str()))
                || (fields.contains(&StyleField::EffectStyle)
                    && EFFECT_STYLE_COVERS.contains(&prop.as_str()));
            if covered {
                let _ = apply_property_to_node(node, prop, value);
            }
        }
    }
    let sets = |name: &str| own.iter().any(|(prop, _)| prop == name);
    if sets("paint")
        && !sets("surface.fills")
        && let Some(surface) = node.surface.as_mut()
        && surface.fills.is_some()
    {
        surface.fills = None;
        drop_empty_surface(node);
    }
}

fn is_copy_color(layer: &Node, prop: &str) -> bool {
    layer.kind == NodeKind::Instance && (prop == "paint" || prop == "token_bindings.fill")
}

/// Writes values an instance holds as its own into the layer of the component, so that the
/// component then shows what the instance showed: a value wins over the variable of its field and
/// over the saved style that covers it. Says for each value whether the layer took it: a layer of a
/// component has no field for a `radius` or a `typography`, they live only in the list of an
/// instance. The layer's own list of values stays as it was.
pub fn write_own_values(
    document: &Document,
    layer: &mut Node,
    values: &[(String, Value)],
) -> Vec<bool> {
    let mut next = layer.clone();
    let mut own = Vec::new();
    let mut held = Vec::new();
    let taken = values
        .iter()
        .map(|(prop, value)| {
            if matches!(prop.as_str(), "radius" | "typography") {
                return false;
            }
            // The color of a copy that stands inside is a value it holds: its layer draws nothing
            // of its own.
            if is_copy_color(layer, prop) {
                if validate_property_value(prop, value, &document.tokens, true).is_err() {
                    return false;
                }
                held.push((prop.clone(), value.clone()));
                return true;
            }
            let mut tried = next.clone();
            if apply_property_to_node(&mut tried, prop, value).is_err() {
                return false;
            }
            next = tried;
            own.push((prop.clone(), value.clone()));
            true
        })
        .collect();
    let replaced: Vec<TokenBindingProperty> = own
        .iter()
        .flat_map(|(prop, value)| {
            if prop == "paint" {
                vec![TokenBindingProperty::Fill]
            } else {
                bindings_replaced_by(prop, value)
            }
        })
        .collect();
    drop_bindings(&mut next, &replaced);
    own.retain(|(prop, _)| prop != "style" && prop != "effect_style");
    own_values_over_styles(document, &mut next, &own);
    next.overrides = std::mem::take(&mut layer.overrides);
    next.overrides.extend(held);
    *layer = next;
    taken
}

/// Resolve an [`NodeKind::Instance`] node against its master [`Component`], active variant,
/// controlled `overrides`, and active [`ArtworkTheme`] tokens.
#[must_use]
pub fn resolve_instance(
    document: &Document,
    instance_node: &Node,
    theme: ArtworkTheme,
) -> ResolvedInstance {
    let mut diagnostics = Vec::new();
    let Some(comp_id) = &instance_node.component_ref else {
        diagnostics.push(ComponentDiagnostic {
            code: ComponentDiagnosticCode::MissingSource,
            component_id: None,
            node_id: Some(instance_node.id.clone()),
            key: None,
            message: format!("instance {} has no component_ref source", instance_node.id),
        });
        return ResolvedInstance {
            instance_id: instance_node.id.clone(),
            component_id: None,
            variant: instance_node.variant.clone().unwrap_or_default(),
            property_values: BTreeMap::new(),
            resolved_nodes: Vec::new(),
            diagnostics,
            overridden_keys: Vec::new(),
            inherited_keys: Vec::new(),
            token_dependencies: Vec::new(),
        };
    };

    let Some(component) = document.components.iter().find(|c| &c.id == comp_id) else {
        diagnostics.push(ComponentDiagnostic {
            code: ComponentDiagnosticCode::MissingSource,
            component_id: Some(comp_id.clone()),
            node_id: Some(instance_node.id.clone()),
            key: None,
            message: format!(
                "instance {} references missing component {}",
                instance_node.id, comp_id
            ),
        });
        return ResolvedInstance {
            instance_id: instance_node.id.clone(),
            component_id: Some(comp_id.clone()),
            variant: instance_node.variant.clone().unwrap_or_default(),
            property_values: BTreeMap::new(),
            resolved_nodes: Vec::new(),
            diagnostics,
            overridden_keys: Vec::new(),
            inherited_keys: Vec::new(),
            token_dependencies: Vec::new(),
        };
    };

    let sets = sets_for_values(document);
    let siblings = siblings_of(&sets, &component.id, &document.components);
    // Choices and values kept for another variant of the set are not faults of this one.
    let raw_variant = own_rule_choices(
        component,
        &siblings,
        &instance_node.variant.clone().unwrap_or_default(),
    );
    let mut effective_variant = match validate_variant_selection(component, &raw_variant) {
        Ok(merged) => merged,
        Err(msg) => {
            diagnostics.push(ComponentDiagnostic {
                code: ComponentDiagnosticCode::InvalidVariant,
                component_id: Some(component.id.clone()),
                node_id: Some(instance_node.id.clone()),
                key: None,
                message: msg,
            });
            let mut fallback = default_variant_map(component);
            for (k, v) in &raw_variant {
                fallback.insert(k.clone(), v.clone());
            }
            fallback
        }
    };
    // A variable may choose the value of an axis, by the mode in force where the instance stands.
    if !instance_node.variant_tokens.is_empty() {
        let (chosen, problems) = variant_by_tokens(
            document,
            instance_node,
            component,
            &effective_variant,
            theme,
            &siblings,
        );
        effective_variant = chosen;
        for (axis, message) in problems {
            diagnostics.push(ComponentDiagnostic {
                code: ComponentDiagnosticCode::InvalidVariant,
                component_id: Some(component.id.clone()),
                node_id: Some(instance_node.id.clone()),
                key: Some(axis),
                message,
            });
        }
    }

    let mut cloned_nodes: Vec<Node> = component.nodes.clone();
    // Clear any inherited master override metadata on cloned templates before applying variant/instance overrides
    for n in &mut cloned_nodes {
        n.overrides.clear();
    }

    let mut variant_applied_per_node: HashMap<String, Vec<String>> = HashMap::new();
    if let Some(variants) = &component.variants
        && let Some(matched_rule) = variants.iter().find(|v| v.combination == effective_variant)
    {
        let mut replaced = BindingsByNode::new();
        let mut bound = BindingsByNode::new();
        for (raw_key, raw_val) in &matched_rule.properties {
            if let Ok((target_id, prop_name)) = parse_property_path(component, raw_key)
                && let Some(target_node) = cloned_nodes.iter_mut().find(|n| n.id == target_id)
                && apply_property_to_node(target_node, &prop_name, raw_val).is_ok()
            {
                variant_applied_per_node
                    .entry(target_id.as_str().to_string())
                    .or_default()
                    .push(raw_key.clone());
                match parse_binding_slot(&prop_name) {
                    Some(slot) => add_to(&mut bound, &target_id, vec![slot]),
                    None => add_to(
                        &mut replaced,
                        &target_id,
                        bindings_replaced_by(&prop_name, raw_val),
                    ),
                }
            }
        }
        // A value of the variant wins over the variable of the component, unless the variant binds
        // it itself.
        for (node_id, mut properties) in replaced {
            if let Some(own) = bound.get(&node_id) {
                properties.retain(|property| !own.contains(property));
            }
            if let Some(node) = cloned_nodes.iter_mut().find(|n| n.id.as_str() == node_id) {
                drop_bindings(node, &properties);
            }
        }
    }

    // Dropped after all overrides are in, so that their order does not matter.
    let mut replaced_by_instance = BindingsByNode::new();
    let mut overridden_keys = Vec::new();
    let mut overridden_per_node: HashMap<String, Vec<String>> = HashMap::new();
    let mut property_values = default_property_values(component);
    // Properties with a key of their own come first, in their order; a value set on the layer
    // itself wins over them.
    let mut keyed = HashSet::new();
    for prop in component.properties.iter().flatten() {
        let Some(key) = &prop.id else {
            continue;
        };
        keyed.insert(key.as_str());
        let Some(given) = instance_node.overrides.get(key) else {
            continue;
        };
        if let Err(message) = validate_override_entry_with_components(
            &document.components,
            component,
            key,
            given,
            &document.tokens,
            &instance_node.overrides,
            Some(&document.styles),
        ) {
            diagnostics.push(ComponentDiagnostic {
                code: ComponentDiagnosticCode::InvalidOverride,
                component_id: Some(component.id.clone()),
                node_id: Some(instance_node.id.clone()),
                key: Some(key.clone()),
                message,
            });
            continue;
        }
        property_values.insert(key.clone(), given.clone());
        overridden_keys.push(key.clone());
        let bound = token_value_id(given).is_some();
        for path in property_targets(prop) {
            let Some((layer, field)) = parse_target(component, path) else {
                continue;
            };
            let Some(layer) = cloned_nodes.iter_mut().find(|n| n.id == layer.id) else {
                continue;
            };
            if let Some(slot) = field.binding_slot() {
                let name = if bound {
                    format!("token_bindings.{slot}")
                } else {
                    field.as_str().to_string()
                };
                if apply_property_to_node(layer, &name, given).is_err() {
                    continue;
                }
                if !bound
                    && let Some(property) = parse_binding_slot(&format!("token_bindings.{slot}"))
                {
                    drop_bindings(layer, &[property]);
                }
            } else {
                let next = component_by_id(&document.components, given.as_str());
                match next {
                    Some(next) if layer.kind == NodeKind::Instance => {
                        swap_layer(layer, next, &document.components);
                    }
                    _ => continue,
                }
            }
            overridden_per_node
                .entry(layer.id.as_str().to_string())
                .or_default()
                .push(key.clone());
        }
    }
    for (raw_key, raw_val) in &instance_node.overrides {
        if keyed.contains(raw_key.as_str()) {
            continue;
        }
        if raw_key.contains('/') {
            let valid = match resolve_nested_override_path(
                &document.components,
                component,
                raw_key,
                &instance_node.overrides,
            ) {
                // A value for another choice of a swapped layer waits until that choice is taken
                // again.
                Err(failure) if failure.resting => continue,
                Err(failure) => Err((failure.orphaned, failure.message)),
                Ok(_) => validate_override_entry_with_components(
                    &document.components,
                    component,
                    raw_key,
                    raw_val,
                    &document.tokens,
                    &instance_node.overrides,
                    Some(&document.styles),
                )
                .map_err(|message| (false, message)),
            };
            match valid {
                Ok(()) => overridden_keys.push(raw_key.clone()),
                Err((orphaned, message)) => diagnostics.push(ComponentDiagnostic {
                    code: if orphaned {
                        ComponentDiagnosticCode::OrphanedOverride
                    } else {
                        ComponentDiagnosticCode::InvalidOverride
                    },
                    component_id: Some(component.id.clone()),
                    node_id: Some(instance_node.id.clone()),
                    key: Some(raw_key.clone()),
                    message,
                }),
            }
            continue;
        }
        if let Some(declared) = component
            .properties
            .as_ref()
            .and_then(|props| props.iter().find(|p| &p.name == raw_key))
        {
            if let Err(msg) = validate_component_property_value(declared, raw_val) {
                diagnostics.push(ComponentDiagnostic {
                    code: ComponentDiagnosticCode::InvalidOverride,
                    component_id: Some(component.id.clone()),
                    node_id: Some(instance_node.id.clone()),
                    key: Some(raw_key.clone()),
                    message: msg,
                });
                continue;
            }
            property_values.insert(raw_key.clone(), raw_val.clone());
            overridden_keys.push(raw_key.clone());
            if let Some(target) = &declared.target
                && let Ok((target_id, prop_name)) = parse_property_path(component, target)
                && let Some(target_node) = cloned_nodes.iter_mut().find(|n| n.id == target_id)
                && apply_property_to_node(target_node, &prop_name, raw_val).is_ok()
            {
                add_to(
                    &mut replaced_by_instance,
                    &target_id,
                    bindings_replaced_by(&prop_name, raw_val),
                );
                overridden_per_node
                    .entry(target_id.as_str().to_string())
                    .or_default()
                    .push(raw_key.clone());
            }
            continue;
        }
        if let Err(msg) = validate_override_entry(
            component,
            raw_key,
            raw_val,
            &document.tokens,
            Some(&document.styles),
        ) {
            diagnostics.push(ComponentDiagnostic {
                code: ComponentDiagnosticCode::InvalidOverride,
                component_id: Some(component.id.clone()),
                node_id: Some(instance_node.id.clone()),
                key: Some(raw_key.clone()),
                message: msg,
            });
            continue;
        }
        if let Ok((target_id, prop_name)) = parse_property_path(component, raw_key)
            && let Some(target_node) = cloned_nodes.iter_mut().find(|n| n.id == target_id)
        {
            if let Err(msg) = apply_property_to_node(target_node, &prop_name, raw_val) {
                diagnostics.push(ComponentDiagnostic {
                    code: ComponentDiagnosticCode::InvalidOverride,
                    component_id: Some(component.id.clone()),
                    node_id: Some(instance_node.id.clone()),
                    key: Some(raw_key.clone()),
                    message: msg,
                });
                continue;
            }
            add_to(
                &mut replaced_by_instance,
                &target_id,
                bindings_replaced_by(&prop_name, raw_val),
            );
            overridden_keys.push(raw_key.clone());
            overridden_per_node
                .entry(target_id.as_str().to_string())
                .or_default()
                .push(raw_key.clone());
        }
    }

    let mut inherited_keys: Vec<String> = component
        .overrides_whitelist
        .iter()
        .filter(|k| !overridden_keys.contains(k))
        .cloned()
        .collect();
    if let Some(properties) = &component.properties {
        for prop in properties {
            let key = property_key(prop).to_string();
            if !overridden_keys.contains(&key) {
                inherited_keys.push(key);
            }
        }
    }

    if let Some(root) = cloned_nodes
        .iter_mut()
        .find(|n| n.id == component.root_node_id)
        && let Some(inst_tb) = &instance_node.token_bindings
    {
        let mut merged = root.token_bindings.clone().unwrap_or_default();
        for (property, id) in inst_tb.ids() {
            // Whether the instance is shown, how large it is and how much it is faded are of the
            // instance layer itself: the opacity of the layer lies over that of the root, so the
            // root must not take it too.
            if !matches!(
                property,
                TokenBindingProperty::Visible
                    | TokenBindingProperty::Width
                    | TokenBindingProperty::Height
                    | TokenBindingProperty::Opacity
            ) && merged.get(property).is_none()
            {
                merged.set(property, Some(id.clone()));
            }
        }
        if !merged.is_empty() {
            root.token_bindings = Some(merged);
        }
    }
    // A style put on the instance is put on the component's root, which the instance stands for.
    if let Some(root) = cloned_nodes
        .iter_mut()
        .find(|node| node.id == component.root_node_id)
    {
        root.style = instance_node.style.clone().or_else(|| root.style.take());
        root.effect_style = instance_node
            .effect_style
            .clone()
            .or_else(|| root.effect_style.take());
    }
    for node in &mut cloned_nodes {
        if let Some(properties) = replaced_by_instance.get(node.id.as_str()) {
            drop_bindings(node, properties);
        }
    }

    // An own value on a field a style covers is seen: the layer stops naming the style and takes the
    // style's present values for the fields the instance does not set, then the own value. The style is
    // read again at the next resolve, so a style changed afterwards still gives the other fields.
    for node in cloned_nodes.iter_mut() {
        let own: Vec<(String, serde_json::Value)> = overridden_per_node
            .get(node.id.as_str())
            .into_iter()
            .flatten()
            .filter_map(|raw_key| {
                let (target, prop_name) = parse_property_path(component, raw_key).ok()?;
                (target == node.id
                    && prop_name != "style"
                    && prop_name != "effect_style"
                    && instance_node.overrides.get(raw_key).is_some())
                .then(|| (prop_name, instance_node.overrides[raw_key].clone()))
            })
            .collect();
        own_values_over_styles(document, node, &own);
    }

    // The modes of the instance's place count inside it; a layer of the component that names one keeps it.
    set_instance_modes(
        document,
        instance_node,
        &mut cloned_nodes,
        &component.root_node_id,
    );

    let mut token_dep_set = BTreeSet::new();
    let mut resolved_nodes = Vec::with_capacity(cloned_nodes.len());
    let mut values = ResolvedValues::new();
    for mut node in cloned_nodes {
        let template_id = node.id.clone();
        if let Some(tb) = &node.token_bindings {
            for (_, tid) in tb.ids() {
                token_dep_set.insert(tid.clone());
                if let Ok(resolved_tok) =
                    resolve_token_in(&document.tokens, tid, theme, &modes_at(document, &node))
                {
                    for trail_id in resolved_tok.alias_trail {
                        token_dep_set.insert(trail_id);
                    }
                }
            }
        }
        if let Cow::Owned(bound) = bound_node(document, &node, theme, &mut values) {
            node = bound;
        }
        let effective_paint = resolve_node_paint(document, &node, theme);
        let effective_layout = resolve_node_layout(document, &node, theme);
        let effective_typography = resolve_node_typography(document, &node, theme);
        let effective_radius = resolve_node_radius(document, &node, theme);
        resolved_nodes.push(ResolvedInstanceNode {
            overridden_keys: overridden_per_node
                .remove(template_id.as_str())
                .unwrap_or_default(),
            variant_applied_keys: variant_applied_per_node
                .remove(template_id.as_str())
                .unwrap_or_default(),
            template_node_id: template_id,
            node,
            effective_paint,
            effective_layout,
            effective_typography,
            effective_radius,
        });
    }

    let library = Library {
        tokens: &document.tokens,
        components: &document.components,
    };
    diagnostics.retain(|diagnostic| {
        !diagnostic.key.as_ref().is_some_and(|key| {
            instance_node.overrides.get(key).is_some_and(|value| {
                library.is_resting_value(&sets, component, key, value, &instance_node.overrides)
            })
        })
    });

    ResolvedInstance {
        instance_id: instance_node.id.clone(),
        component_id: Some(component.id.clone()),
        variant: effective_variant,
        property_values,
        resolved_nodes,
        diagnostics,
        overridden_keys,
        inherited_keys,
        token_dependencies: token_dep_set.into_iter().collect(),
    }
}

/// Collect all component and instance diagnostics across the entire document.
#[must_use]
pub fn diagnose_document_components(document: &Document) -> Vec<ComponentDiagnostic> {
    let mut diagnostics = Vec::new();
    let theme = effective_artwork_theme(document);

    for comp in &document.components {
        for missing in missing_variant_combinations(comp) {
            diagnostics.push(ComponentDiagnostic {
                code: ComponentDiagnosticCode::MissingVariantCombination,
                component_id: Some(comp.id.clone()),
                node_id: None,
                key: None,
                message: format!(
                    "component {} ({}) is missing variant combination {:?}",
                    comp.name, comp.id, missing
                ),
            });
        }
    }

    for page in &document.manifest.pages {
        for node in &page.nodes {
            if node.kind == NodeKind::Instance {
                let resolved = resolve_instance(document, node, theme);
                diagnostics.extend(resolved.diagnostics);
            }
        }
    }

    diagnostics
}

/// List all instance IDs on pages whose resolved appearance/output differs between `prev` and `next`.
#[must_use]
pub fn affected_instance_ids(prev: &Document, next: &Document) -> Vec<Id> {
    let prev_theme = effective_artwork_theme(prev);
    let next_theme = effective_artwork_theme(next);
    let prev_nodes: HashMap<&str, &Node> = prev
        .manifest
        .pages
        .iter()
        .flat_map(|p| p.nodes.iter())
        .map(|n| (n.id.as_str(), n))
        .collect();

    let mut affected = Vec::new();
    for page in &next.manifest.pages {
        for node in &page.nodes {
            if node.kind != NodeKind::Instance {
                continue;
            }
            let Some(prev_node) = prev_nodes.get(node.id.as_str()).copied() else {
                affected.push(node.id.clone());
                continue;
            };
            if prev_node.kind != NodeKind::Instance {
                affected.push(node.id.clone());
                continue;
            }
            let prev_res = resolve_instance(prev, prev_node, prev_theme);
            let next_res = resolve_instance(next, node, next_theme);
            if prev_res != next_res || prev_node != node {
                affected.push(node.id.clone());
            }
        }
    }
    affected
}

/// The layers that take the place of a detached instance.
#[derive(Debug)]
pub struct DetachedSubtree {
    pub root: Node,
    pub children: Vec<Node>,
    /// The content of the slots, with the new parent of each layer.
    pub content: Vec<(Id, Id)>,
}

/// A mask and a boolean shape name other layers of the component: the detached ones.
fn point_to_detached(node: &mut Node, id_map: &HashMap<String, Id>) {
    let Some(surface) = &mut node.surface else {
        return;
    };
    let copy = |id: &mut String| {
        if let Some(detached) = id_map.get(id.as_str()) {
            *id = detached.as_str().to_string();
        }
    };
    if let Some(mask) = &mut surface.mask {
        copy(&mut mask.mask_id);
    }
    if let Some(boolean) = &mut surface.boolean_op {
        boolean.argument_ids.iter_mut().for_each(copy);
    }
}

/// The example content of a slot, as layer ids of the component: what an instance with content of
/// its own does not show.
#[must_use]
pub fn slot_fallback_ids(component: &Component, instance: &Node) -> BTreeSet<String> {
    let mut hidden = BTreeSet::new();
    if !instance.children.is_empty()
        && let Some(slot) = component.slots.as_ref().and_then(|slots| slots.first())
        && let Some(host) = component.nodes.iter().find(|n| n.id == slot.node_id)
    {
        let mut stack: Vec<&Id> = host.children.iter().collect();
        while let Some(id) = stack.pop() {
            if hidden.insert(id.as_str().to_string())
                && let Some(node) = component.nodes.iter().find(|n| &n.id == id)
            {
                stack.extend(node.children.iter());
            }
        }
    }
    hidden
}

/// Materialize a concrete node subtree for detaching an instance into regular page nodes.
///
/// # Errors
/// Returns an error string if the instance has a missing source or invalid root template node.
pub fn build_detached_subtree(
    document: &Document,
    instance_node: &Node,
    existing_ids: &HashSet<String>,
) -> std::result::Result<DetachedSubtree, String> {
    let theme = effective_artwork_theme(document);
    let resolved = resolve_instance(document, instance_node, theme);
    let Some(comp_id) = &resolved.component_id else {
        return Err(format!("instance {} has missing source", instance_node.id));
    };
    let component = document
        .components
        .iter()
        .find(|c| &c.id == comp_id)
        .ok_or_else(|| format!("component {comp_id} not found"))?;

    if resolved.resolved_nodes.is_empty() {
        return Err(format!("component {comp_id} has no template nodes"));
    }

    let mut used_ids = existing_ids.clone();
    let mut id_map: HashMap<String, Id> = HashMap::new();
    id_map.insert(
        component.root_node_id.as_str().to_string(),
        instance_node.id.clone(),
    );

    let layers: HashMap<&Id, &Node> = document
        .manifest
        .pages
        .iter()
        .flat_map(|page| &page.nodes)
        .chain(document.components.iter().flat_map(|item| &item.nodes))
        .map(|node| (&node.id, node))
        .collect();
    let content_nodes: Vec<&Node> = instance_node
        .children
        .iter()
        .filter_map(|id| layers.get(id).copied())
        .collect();
    let placement = crate::slots::slot_placement(component, &content_nodes);
    let fallback = &placement.hidden;
    let kept: Vec<_> = resolved
        .resolved_nodes
        .into_iter()
        .filter(|item| !fallback.contains(item.template_node_id.as_str()))
        .collect();

    for item in &kept {
        if item.template_node_id == component.root_node_id {
            continue;
        }
        let base = format!("{}__detached__{}", instance_node.id, item.template_node_id);
        let mut candidate = crate::cut_id(&base, crate::MAX_ID_LENGTH).to_string();
        let mut suffix = 1usize;
        while used_ids.contains(&candidate) {
            let tag = format!("_{suffix}");
            let prefix = crate::cut_id(&base, crate::MAX_ID_LENGTH.saturating_sub(tag.len()));
            candidate = format!("{prefix}{tag}");
            suffix += 1;
        }
        used_ids.insert(candidate.clone());
        let new_id = Id::parse(&candidate).map_err(|e| e.to_string())?;
        id_map.insert(item.template_node_id.as_str().to_string(), new_id);
    }

    let mut detached_root: Option<Node> = None;
    let mut detached_children: Vec<Node> = Vec::new();

    for item in kept {
        let mut concrete = item.node;
        // A layer that shows another picture than the component's takes no description along.
        if let Some(template) = component
            .nodes
            .iter()
            .find(|node| node.id == item.template_node_id)
        {
            concrete.accessibility = crate::reading::kept(&concrete, template);
        }
        concrete.paint = item.effective_paint;
        concrete.layout = item.effective_layout;
        // A family from a variable is already written on the layer as the face it is drawn with.
        let family_is_bound = bound_token_id(&concrete, TokenBindingProperty::FontFamily).is_some();
        if let Some(typo) = item.effective_typography
            && let Some(text) = &mut concrete.text
        {
            text.font_size = typo.font_size;
            // A style may have a height that a layer's own value cannot have.
            if crate::is_line_height(typo.line_height) {
                text.line_height = Some(typo.line_height);
            }
            // A style that states no letter spacing leaves the layer's own.
            if let Some(spacing) = typo.letter_spacing {
                text.letter_spacing = Some(spacing);
            }
            if !family_is_bound {
                text.font_id = if crate::is_inter(&typo.font_family) {
                    crate::inter_face(typo.font_weight).to_string()
                } else {
                    crate::project_face(&document.fonts, &typo.font_family, typo.font_weight)
                        .unwrap_or(typo.font_family)
                };
            }
        }
        // The layers go on taking the modes of where they stand.
        concrete.modes_in_force = None;
        // A nested instance stays one: it keeps its component, its variant and its values.
        if concrete.kind == NodeKind::Instance && item.template_node_id != component.root_node_id {
            concrete.overrides = nested_values(
                component,
                &item.template_node_id,
                concrete.component_ref.as_ref().map(Id::as_str),
                &instance_node.overrides,
                &resolved.overridden_keys,
                &document.tokens,
                &document.components,
                Some(&concrete),
            );
        } else {
            keep_own_look(&mut concrete, item.effective_radius);
            concrete.overrides.clear();
            concrete.component_ref = None;
            concrete.variant = None;
            concrete.variant_tokens.clear();
        }
        concrete.children = concrete
            .children
            .iter()
            .filter_map(|cid| id_map.get(cid.as_str()).cloned())
            .collect();
        point_to_detached(&mut concrete, &id_map);

        if item.template_node_id == component.root_node_id {
            concrete.id = instance_node.id.clone();
            if concrete.kind == NodeKind::Instance {
                concrete.kind = NodeKind::Frame;
            }
            concrete.name = instance_node.name.clone();
            // The content of the slot stays in the layer that takes the place of the instance,
            // after its own layers; what is in a slot frame goes into the copy of that frame below.
            concrete.children.extend(
                instance_node
                    .children
                    .iter()
                    .filter(|id| !placement.into.values().any(|ids| ids.contains(id)))
                    .cloned(),
            );
            concrete.parent_id = instance_node.parent_id.clone();
            // An instance that is itself content of a slot leaves its place to the layer that
            // replaces it.
            concrete.slot.clone_from(&instance_node.slot);
            // A hidden main layer hides the copy, so the layer that takes its place is hidden too.
            let main_shown = concrete.visible;
            concrete.visible = instance_node.visible && main_shown;
            concrete.locked = instance_node.locked;
            concrete.geometry = instance_node.geometry;
            // As large as it was seen: a side that filled or was its own keeps the instance's mode.
            // A percent size is a size: what the instance says itself stays.
            concrete.size_rel = instance_size_rel(concrete.size_rel, instance_node);
            concrete.size_mode = instance_size_mode(concrete.size_mode, instance_node);
            // Where it stands is the instance's: its pins, its cells and what it says for a range of
            // widths.
            concrete.placement.clone_from(&instance_node.placement);
            concrete.grid_span.clone_from(&instance_node.grid_span);
            concrete.grid_cell.clone_from(&instance_node.grid_cell);
            let mut main = concrete.clone();
            main.visible = main_shown;
            concrete.width_overrides = instance_root_overrides(&main, instance_node);
            concrete.own_size = None;
            // What is private stays private, whichever of the two said so.
            if !matches!(
                concrete.semantic_role.as_deref(),
                Some("private" | "confidential")
            ) {
                concrete.semantic_role = instance_node
                    .semantic_role
                    .clone()
                    .or_else(|| concrete.semantic_role.take());
            }
            // Variables set on the instance layer stay on the layer that replaces it.
            for property in [
                TokenBindingProperty::Visible,
                TokenBindingProperty::Width,
                TokenBindingProperty::Height,
            ] {
                if let Some(id) = instance_node
                    .token_bindings
                    .as_ref()
                    .and_then(|bindings| bindings.get(property))
                {
                    concrete
                        .token_bindings
                        .get_or_insert_default()
                        .set(property, Some(id.clone()));
                    continue;
                }
                // A side the instance sizes itself is no longer sized by the component's variable.
                let sized = match property {
                    TokenBindingProperty::Width => {
                        instance_node.geometry.width > 0.0 || owns_side(instance_node, 0)
                    }
                    TokenBindingProperty::Height => {
                        instance_node.geometry.height > 0.0 || owns_side(instance_node, 1)
                    }
                    _ => false,
                };
                if let Some(bindings) = concrete.token_bindings.as_mut().filter(|_| sized) {
                    bindings.set(property, None);
                }
            }
            // The instance fades its component: the layer that stays carries both. A variable of
            // the instance stays bound where the component does not fade itself; else the product
            // of the two is written.
            let faded = instance_node
                .token_bindings
                .as_ref()
                .and_then(|bindings| bindings.get(TokenBindingProperty::Opacity));
            let both = faded.is_some()
                && (concrete.opacity.is_some()
                    || concrete.token_bindings.as_ref().is_some_and(|bindings| {
                        bindings.get(TokenBindingProperty::Opacity).is_some()
                    }));
            concrete.opacity = if both {
                let mut values = ResolvedValues::new();
                let seen = bound_node(document, instance_node, theme, &mut values);
                crate::combined_opacity(&seen, &concrete)
            } else {
                crate::combined_opacity(instance_node, &concrete)
            };
            if both {
                if let Some(bindings) = concrete.token_bindings.as_mut() {
                    bindings.set(TokenBindingProperty::Opacity, None);
                }
            } else if let Some(id) = faded {
                concrete
                    .token_bindings
                    .get_or_insert_default()
                    .set(TokenBindingProperty::Opacity, Some(id.clone()));
            }
            // The instance's own rows count before those of its component.
            if instance_node.export_settings.is_some() {
                concrete
                    .export_settings
                    .clone_from(&instance_node.export_settings);
            }
            concrete.surface = crate::instance_surface(instance_node, &concrete);
            concrete.accessibility = crate::reading::merged(
                instance_node.accessibility.as_ref(),
                concrete.accessibility.as_ref(),
            );
            // The instance's own link, when it has one, is written into the layer it becomes.
            if let Some(link) = &instance_node.link {
                concrete.link = crate::links::normalized_layer_link(link.clone());
            }
            // The instance's tag and role win over the component's; what the layer cannot hold is let go.
            concrete.element = crate::elements::fitted(
                concrete.kind,
                crate::elements::merged(instance_node.element.as_ref(), concrete.element.as_ref()),
            );
            // A variable must not show what is hidden: neither the component's on a copy that is
            // switched off, nor the copy's own where the main layer is hidden for good.
            let of_copy = instance_node
                .token_bindings
                .as_ref()
                .and_then(|own| own.visible.clone());
            if let Some(bindings) = concrete.token_bindings.as_mut()
                && let Some(variable) = bindings.visible.clone()
                && ((!instance_node.visible && Some(&variable) != of_copy.as_ref())
                    || (!main_shown && Some(&variable) == of_copy.as_ref()))
            {
                bindings.visible = None;
            }
            detached_root = Some(concrete);
        } else {
            let new_id = id_map
                .get(item.template_node_id.as_str())
                .cloned()
                .ok_or_else(|| "missing detached child id".to_string())?;
            concrete.id = new_id;
            concrete.parent_id = concrete
                .parent_id
                .as_ref()
                .and_then(|pid| id_map.get(pid.as_str()).cloned());
            detached_children.push(concrete);
        }
    }

    let root = detached_root.ok_or_else(|| "missing detached root node".to_string())?;
    let mut content: Vec<(Id, Id)> = instance_node
        .children
        .iter()
        .map(|id| (id.clone(), instance_node.id.clone()))
        .collect();
    for (frame, ids) in &placement.into {
        let Some(copy) = id_map
            .get(frame)
            .and_then(|id| detached_children.iter_mut().find(|node| &node.id == id))
        else {
            continue;
        };
        copy.children.extend(ids.iter().cloned());
        for (id, parent) in &mut content {
            if ids.contains(id) {
                *parent = copy.id.clone();
            }
        }
    }
    Ok(DetachedSubtree {
        root,
        children: detached_children,
        content,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        Manifest, Page, SizeMode, TokenBindings, TokenKind, TokenModes, parse_and_validate_json,
        to_json,
    };

    fn make_base_node(id: &str, kind: NodeKind, parent: Option<&str>) -> Node {
        Node {
            own_size: None,
            variant_tokens: std::collections::BTreeMap::new(),
            effect_style: None,
            style: None,
            modes_in_force: None,
            modes: std::collections::BTreeMap::new(),
            id: Id::parse(id).unwrap(),
            kind,
            name: id.to_string(),
            parent_id: parent.map(|p| Id::parse(p).unwrap()),
            children: Vec::new(),
            visible: true,
            locked: false,
            geometry: Geometry {
                x: 0.0,
                y: 0.0,
                width: 120.0,
                height: 40.0,
                rotation: 0.0,
            },
            layout: Layout::None,
            size_mode: (SizeMode::Fixed, SizeMode::Fixed),
            min: (0.0, 0.0),
            max: (10000.0, 10000.0),
            paint: Paint::Solid {
                r: 88,
                g: 73,
                b: 213,
                a: 255,
            },
            asset_ref: None,
            component_ref: None,
            overrides: BTreeMap::new(),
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

    fn make_sample_doc() -> Document {
        let mut tpl_root = make_base_node("btn-root", NodeKind::Frame, None);
        tpl_root.children = vec![Id::parse("btn-label").unwrap()];
        tpl_root.token_bindings = Some(TokenBindings {
            fill: Some(Id::parse("tok-primary").unwrap()),
            ..Default::default()
        });
        let mut tpl_label = make_base_node("btn-label", NodeKind::Text, Some("btn-root"));
        tpl_label.paint = Paint::Solid {
            r: 255,
            g: 255,
            b: 255,
            a: 255,
        };
        tpl_label.text = Some(TextBody {
            characters: "Continue".to_string(),
            font_size: 14.0,
            font_id: crate::PINNED_FONT_ID.to_string(),
            ..TextBody::default()
        });

        let mut combo_default = BTreeMap::new();
        combo_default.insert("tone".to_string(), "primary".to_string());
        combo_default.insert("state".to_string(), "default".to_string());

        let mut combo_secondary = BTreeMap::new();
        combo_secondary.insert("tone".to_string(), "secondary".to_string());
        combo_secondary.insert("state".to_string(), "default".to_string());

        let mut sec_props = BTreeMap::new();
        sec_props.insert(
            "token_bindings.fill".to_string(),
            serde_json::json!({ "token_id": "tok-secondary" }),
        );

        let comp = Component {
            nested_properties: None,
            id: Id::parse("comp-btn").unwrap(),
            name: "Button".to_string(),
            root_node_id: Id::parse("btn-root").unwrap(),
            nodes: vec![tpl_root, tpl_label],
            overrides_whitelist: vec![
                "btn-label.text.characters".to_string(),
                "paint".to_string(),
                "token_bindings.fill".to_string(),
            ],
            locked_overrides: Vec::new(),
            update_by_hand: false,
            group: Some("Actions".to_string()),
            variant_axes: Some(vec![
                VariantAxis {
                    switch_on: None,
                    name: "tone".to_string(),
                    values: vec!["primary".to_string(), "secondary".to_string()],
                    default_value: Some("primary".to_string()),
                },
                VariantAxis {
                    switch_on: None,
                    name: "state".to_string(),
                    values: vec!["default".to_string(), "disabled".to_string()],
                    default_value: Some("default".to_string()),
                },
            ]),
            variants: Some(vec![
                ComponentVariant {
                    combination: combo_default,
                    properties: BTreeMap::new(),
                },
                ComponentVariant {
                    combination: combo_secondary,
                    properties: sec_props,
                },
            ]),
            properties: None,
            slots: None,
            description: None,
            keywords: None,
            deprecation: None,
        };

        let mut inst1 = make_base_node("inst-1", NodeKind::Instance, None);
        inst1.paint = Paint::None;
        inst1.component_ref = Some(Id::parse("comp-btn").unwrap());
        inst1.overrides.insert(
            "btn-label.text.characters".to_string(),
            serde_json::json!("Save"),
        );

        let mut inst2 = make_base_node("inst-2", NodeKind::Instance, None);
        inst2.paint = Paint::None;
        inst2.component_ref = Some(Id::parse("comp-btn").unwrap());
        let mut var2 = BTreeMap::new();
        var2.insert("tone".to_string(), "secondary".to_string());
        inst2.variant = Some(var2);
        inst2.overrides.insert(
            "paint".to_string(),
            serde_json::json!({ "solid": { "r": 12, "g": 34, "b": 56, "a": 255 } }),
        );

        Document {
            styles: Vec::new(),
            manifest: Manifest {
                format_version: crate::FORMAT_VERSION,
                document_id: Id::parse("doc-comp").unwrap(),
                project_id: Id::parse("proj-comp").unwrap(),
                title: "Component Test".to_string(),
                created_at: "0".to_string(),
                updated_at: "0".to_string(),
                pages: vec![Page {
                    modes: std::collections::BTreeMap::new(),
                    id: Id::parse("page-1").unwrap(),
                    name: "Main".to_string(),
                    nodes: vec![inst1, inst2],
                    export_areas: Vec::new(),
                    prototype: None,
                    canvas_color: None,
                    language: None,
                    web: None,
                    ordered_root_ids: vec![
                        Id::parse("inst-1").unwrap(),
                        Id::parse("inst-2").unwrap(),
                    ],
                    sections: Vec::new(),
                    guides: Vec::new(),
                }],
                active_branch: None,
                revision: 1,
                artwork_theme: Some(ArtworkTheme::Light),
                breakpoints: Vec::new(),
                language: None,
                site: None,
            },
            tokens: vec![
                Token {
                    mode_values: std::collections::BTreeMap::new(),
                    id: Id::parse("tok-primary").unwrap(),
                    name: "brand.primary".to_string(),
                    kind: TokenKind::Color,
                    value: serde_json::json!({ "r": 88, "g": 73, "b": 213, "a": 255 }),
                    alias: None,
                    modes: Some(TokenModes {
                        light: Some(serde_json::json!({ "r": 88, "g": 73, "b": 213, "a": 255 })),
                        dark: Some(serde_json::json!({ "r": 178, "g": 169, "b": 255, "a": 255 })),
                    }),
                    tier: None,
                    extensions: None,
                    collection: None,
                    description: None,
                    scopes: None,
                },
                Token {
                    mode_values: std::collections::BTreeMap::new(),
                    id: Id::parse("tok-secondary").unwrap(),
                    name: "brand.secondary".to_string(),
                    kind: TokenKind::Color,
                    value: serde_json::json!({ "r": 226, "g": 232, "b": 240, "a": 255 }),
                    alias: None,
                    modes: None,
                    tier: None,
                    extensions: None,
                    collection: None,
                    description: None,
                    scopes: None,
                },
            ],
            components: vec![comp],
            library: None,
            quality_reviews: None,
            fonts: Vec::new(),
            token_collections: Vec::new(),
            component_sets: Vec::new(),
            script_fonts: None,
            animated_pictures: None,
            export_presets: None,
        }
    }

    #[test]
    fn resolves_variants_tokens_and_preserves_overrides_with_roundtrip() {
        let doc = make_sample_doc();
        let wire = to_json(&doc).unwrap();
        let parsed = parse_and_validate_json(&wire).unwrap();
        assert_eq!(to_json(&parsed).unwrap(), wire);

        // Missing combinations detected (primary+disabled, secondary+disabled)
        let missing = missing_variant_combinations(&parsed.components[0]);
        assert_eq!(missing.len(), 2);

        // inst-1 inherits primary token across light/dark, keeps overridden text
        let r1_light = resolve_instance(
            &parsed,
            &parsed.manifest.pages[0].nodes[0],
            ArtworkTheme::Light,
        );
        assert!(r1_light.diagnostics.is_empty());
        assert_eq!(
            r1_light.resolved_nodes[0].effective_paint,
            Paint::Solid {
                r: 88,
                g: 73,
                b: 213,
                a: 255
            }
        );
        assert_eq!(
            r1_light.resolved_nodes[1]
                .node
                .text
                .as_ref()
                .unwrap()
                .characters,
            "Save"
        );

        let r1_dark = resolve_instance(
            &parsed,
            &parsed.manifest.pages[0].nodes[0],
            ArtworkTheme::Dark,
        );
        assert_eq!(
            r1_dark.resolved_nodes[0].effective_paint,
            Paint::Solid {
                r: 178,
                g: 169,
                b: 255,
                a: 255
            }
        );

        // inst-2 has paint override, which is preserved even with secondary variant
        let r2 = resolve_instance(
            &parsed,
            &parsed.manifest.pages[0].nodes[1],
            ArtworkTheme::Light,
        );
        assert_eq!(
            r2.resolved_nodes[0].effective_paint,
            Paint::Solid {
                r: 12,
                g: 34,
                b: 56,
                a: 255
            }
        );

        let graph = document_dependency_graph(&parsed);
        assert_eq!(
            graph.components.get("comp-btn").unwrap(),
            &vec!["inst-1".to_string(), "inst-2".to_string()]
        );
    }

    #[test]
    fn diagnoses_missing_source_invalid_variant_and_disallowed_override() {
        let mut doc = make_sample_doc();
        doc.manifest.pages[0].nodes[0].component_ref = None;
        doc.manifest.pages[0].nodes[1].variant = Some(BTreeMap::from([(
            "tone".to_string(),
            "unknown".to_string(),
        )]));
        doc.manifest.pages[0].nodes[1]
            .overrides
            .insert("locked".to_string(), serde_json::json!(true));

        let diags = diagnose_document_components(&doc);
        let codes: Vec<ComponentDiagnosticCode> = diags.iter().map(|d| d.code).collect();
        assert!(codes.contains(&ComponentDiagnosticCode::MissingVariantCombination));
        assert!(codes.contains(&ComponentDiagnosticCode::MissingSource));
        assert!(codes.contains(&ComponentDiagnosticCode::InvalidVariant));
        assert!(codes.contains(&ComponentDiagnosticCode::InvalidOverride));
    }

    #[test]
    fn rejects_duplicate_variant_combinations_in_component_definition() {
        let mut doc = make_sample_doc();
        let dup = doc.components[0].variants.as_ref().unwrap()[0].clone();
        doc.components[0].variants.as_mut().unwrap().push(dup);
        let err = validate_components(&doc.components, &doc.tokens).unwrap_err();
        assert!(matches!(err, ValidationError::InvalidFormat(_)));
    }

    #[test]
    fn ds05_typed_component_properties_apply_defaults_overrides_and_reject_bad_types() {
        let mut doc = make_sample_doc();
        let icon_id = Id::parse("btn-icon").unwrap();
        let mut icon = make_base_node("btn-icon", NodeKind::Rect, Some("btn-root"));
        icon.visible = true;
        doc.components[0].nodes.push(icon);
        doc.components[0]
            .nodes
            .iter_mut()
            .find(|n| n.id == Id::parse("btn-root").unwrap())
            .unwrap()
            .children
            .push(icon_id);
        doc.components[0].properties = Some(vec![
            ComponentProperty {
                id: None,
                targets: None,
                preferred: None,
                name: "showIcon".to_string(),
                prop_type: ComponentPropertyType::Boolean,
                default: serde_json::json!(true),
                options: None,
                target: Some("btn-icon.visible".to_string()),
            },
            ComponentProperty {
                id: None,
                targets: None,
                preferred: None,
                name: "label".to_string(),
                prop_type: ComponentPropertyType::Text,
                default: serde_json::json!("Continue"),
                options: None,
                target: Some("btn-label.text.characters".to_string()),
            },
            ComponentProperty {
                id: None,
                targets: None,
                preferred: None,
                name: "variant".to_string(),
                prop_type: ComponentPropertyType::Select,
                default: serde_json::json!("primary"),
                options: Some(vec!["primary".to_string(), "secondary".to_string()]),
                target: None,
            },
        ]);
        validate_components(&doc.components, &doc.tokens).unwrap();

        // Roundtrip preserves typed properties.
        let wire = to_json(&doc).unwrap();
        let parsed = parse_and_validate_json(&wire).unwrap();
        assert_eq!(to_json(&parsed).unwrap(), wire);

        // Valid overrides: turn off the icon and change the caption.
        let mut doc = parsed;
        doc.manifest.pages[0].nodes[0]
            .overrides
            .insert("showIcon".to_string(), serde_json::json!(false));
        doc.manifest.pages[0].nodes[0]
            .overrides
            .insert("label".to_string(), serde_json::json!("Send"));
        let resolved = resolve_instance(&doc, &doc.manifest.pages[0].nodes[0], ArtworkTheme::Light);
        assert!(resolved.diagnostics.is_empty());
        assert_eq!(
            resolved.property_values.get("showIcon"),
            Some(&serde_json::json!(false))
        );
        assert_eq!(
            resolved.property_values.get("label"),
            Some(&serde_json::json!("Send"))
        );
        assert_eq!(
            resolved.property_values.get("variant"),
            Some(&serde_json::json!("primary"))
        );
        let icon_resolved = resolved
            .resolved_nodes
            .iter()
            .find(|n| n.template_node_id == Id::parse("btn-icon").unwrap())
            .unwrap();
        assert!(!icon_resolved.node.visible);
        let label_resolved = resolved
            .resolved_nodes
            .iter()
            .find(|n| n.template_node_id == Id::parse("btn-label").unwrap())
            .unwrap();
        assert_eq!(
            label_resolved.node.text.as_ref().unwrap().characters,
            "Send"
        );

        // Invalid type does not overwrite the valid value (compile-time rule + diagnostic).
        doc.manifest.pages[0].nodes[0]
            .overrides
            .insert("showIcon".to_string(), serde_json::json!("no"));
        let bad = resolve_instance(&doc, &doc.manifest.pages[0].nodes[0], ArtworkTheme::Light);
        assert_eq!(
            bad.property_values.get("showIcon"),
            Some(&serde_json::json!(true))
        );
        assert!(
            bad.diagnostics
                .iter()
                .any(|d| d.code == ComponentDiagnosticCode::InvalidOverride)
        );
        let bad_override = doc.manifest.pages[0].nodes[0]
            .overrides
            .get("showIcon")
            .unwrap()
            .clone();
        assert!(
            validate_override_entry(
                &doc.components[0],
                "showIcon",
                &bad_override,
                &doc.tokens,
                None
            )
            .is_err()
        );

        // Schema rejects wrong default type for boolean property.
        let mut bad_doc = make_sample_doc();
        bad_doc.components[0].properties = Some(vec![ComponentProperty {
            id: None,
            targets: None,
            preferred: None,
            name: "showIcon".to_string(),
            prop_type: ComponentPropertyType::Boolean,
            default: serde_json::json!("yes"),
            options: None,
            target: None,
        }]);
        assert!(validate_components(&bad_doc.components, &bad_doc.tokens).is_err());
    }

    #[test]
    fn ds06_slots_validate_fill_kinds_limits_fallback_and_reject_cycles_chain() {
        let mut doc = make_sample_doc();
        // Card with a content slot whose fallback is the example title text.
        let mut card_root = make_base_node("card-root", NodeKind::Frame, None);
        card_root.children = vec![Id::parse("card-body").unwrap()];
        let mut card_body = make_base_node("card-body", NodeKind::Frame, Some("card-root"));
        card_body.children = vec![Id::parse("card-default").unwrap()];
        let mut card_default = make_base_node("card-default", NodeKind::Text, Some("card-body"));
        card_default.text = Some(TextBody {
            characters: "Example".to_string(),
            font_size: 14.0,
            font_id: crate::PINNED_FONT_ID.to_string(),
            ..TextBody::default()
        });
        doc.components.push(Component {
            nested_properties: None,
            id: Id::parse("comp-card").unwrap(),
            name: "Card".to_string(),
            root_node_id: Id::parse("card-root").unwrap(),
            nodes: vec![card_root, card_body, card_default],
            overrides_whitelist: Vec::new(),
            locked_overrides: Vec::new(),
            update_by_hand: false,
            group: None,
            variant_axes: None,
            variants: None,
            properties: None,
            slots: Some(vec![ComponentSlot {
                name: "content".to_string(),
                node_id: Id::parse("card-body").unwrap(),
                allowed_kinds: vec![NodeKind::Frame, NodeKind::Instance],
                allowed_components: Some(vec![Id::parse("comp-btn").unwrap()]),
                min: Some(0),
                max: Some(1),
                id: None,
                description: None,
                preferred: None,
            }]),
            description: None,
            keywords: None,
            deprecation: None,
        });

        let mut inst = make_base_node("inst-card", NodeKind::Instance, None);
        inst.paint = Paint::None;
        inst.component_ref = Some(Id::parse("comp-card").unwrap());
        let mut form = make_base_node("form-root", NodeKind::Frame, Some("inst-card"));
        form.children = vec![Id::parse("form-field").unwrap()];
        let form_field = make_base_node("form-field", NodeKind::Text, Some("form-root"));
        inst.children = vec![Id::parse("form-root").unwrap()];
        doc.manifest.pages[0].nodes = vec![inst, form, form_field];
        doc.manifest.pages[0].ordered_root_ids = vec![Id::parse("inst-card").unwrap()];

        // Fill satisfies slot constraints; fallback is replaced by fill.
        crate::validate_strict(&doc).unwrap();

        // Disallowed kind.
        let mut bad_kind = doc.clone();
        bad_kind.manifest.pages[0].nodes[1].kind = NodeKind::Image;
        assert!(validate_slots_for_document(&bad_kind).is_err());

        // Too many children / disallowed component.
        let mut bad_count = doc.clone();
        let extra = make_base_node("extra-frame", NodeKind::Frame, Some("inst-card"));
        bad_count.manifest.pages[0].nodes[0]
            .children
            .push(extra.id.clone());
        bad_count.manifest.pages[0].nodes.push(extra);
        assert!(validate_slots_for_document(&bad_count).is_err());

        // Empty fill uses fallback example without violations.
        let mut fallback = doc.clone();
        fallback.manifest.pages[0].nodes[0].children.clear();
        fallback.manifest.pages[0]
            .nodes
            .retain(|n| n.id.as_str() != "form-root" && n.id.as_str() != "form-field");
        crate::validate_strict(&fallback).unwrap();

        // Component with wrong host node is rejected.
        let mut bad_def = doc.clone();
        if let Some(slots) = bad_def.components[1].slots.as_mut() {
            slots[0].node_id = Id::parse("missing-host").unwrap();
        }
        assert!(validate_components(&bad_def.components, &bad_def.tokens).is_err());
    }

    #[test]
    fn ds07_nested_override_uses_stable_ids_and_reports_orphans_after_source_change() {
        let mut doc = make_sample_doc();
        // Card component with two nested Button instances that share name "Button".
        let mut root = make_base_node("cards-root", NodeKind::Frame, None);
        root.children = vec![
            Id::parse("card-btn-1").unwrap(),
            Id::parse("card-btn-2").unwrap(),
        ];
        let mut btn1 = make_base_node("card-btn-1", NodeKind::Instance, Some("cards-root"));
        btn1.name = "Button".to_string();
        btn1.paint = Paint::None;
        btn1.component_ref = Some(Id::parse("comp-btn").unwrap());
        let mut btn2 = make_base_node("card-btn-2", NodeKind::Instance, Some("cards-root"));
        btn2.name = "Button".to_string();
        btn2.paint = Paint::None;
        btn2.component_ref = Some(Id::parse("comp-btn").unwrap());
        doc.components.push(Component {
            nested_properties: None,
            id: Id::parse("comp-card-b").unwrap(),
            name: "CardWithButtons".to_string(),
            root_node_id: Id::parse("cards-root").unwrap(),
            nodes: vec![root, btn1, btn2],
            overrides_whitelist: Vec::new(),
            locked_overrides: Vec::new(),
            update_by_hand: false,
            group: None,
            variant_axes: None,
            variants: None,
            properties: None,
            slots: None,
            description: None,
            keywords: None,
            deprecation: None,
        });
        // Add typed property 'label' to Button so nested path card-btn-2/label resolves.
        doc.components[0].properties = Some(vec![ComponentProperty {
            id: None,
            targets: None,
            preferred: None,
            name: "label".to_string(),
            prop_type: ComponentPropertyType::Text,
            default: serde_json::json!("Continue"),
            options: None,
            target: Some("btn-label.text.characters".to_string()),
        }]);
        let mut card1 = make_base_node("inst-card-1", NodeKind::Instance, None);
        card1.paint = Paint::None;
        card1.component_ref = Some(Id::parse("comp-card-b").unwrap());
        let mut card2 = make_base_node("inst-card-2", NodeKind::Instance, None);
        card2.paint = Paint::None;
        card2.component_ref = Some(Id::parse("comp-card-b").unwrap());
        card2.overrides.insert(
            "card-btn-2/label".to_string(),
            serde_json::json!("Pay invoice"),
        );
        doc.manifest.pages[0].nodes = vec![card1, card2];
        doc.manifest.pages[0].ordered_root_ids = vec![
            Id::parse("inst-card-1").unwrap(),
            Id::parse("inst-card-2").unwrap(),
        ];
        crate::validate_strict(&doc).unwrap();

        let r1 = resolve_instance(&doc, &doc.manifest.pages[0].nodes[0], ArtworkTheme::Light);
        assert!(r1.diagnostics.is_empty());
        let r2 = resolve_instance(&doc, &doc.manifest.pages[0].nodes[1], ArtworkTheme::Light);
        assert!(r2.diagnostics.is_empty());
        assert!(r2.overridden_keys.iter().any(|k| k == "card-btn-2/label"));
        assert!(
            resolve_nested_override_path(
                &doc.components,
                &doc.components[1],
                "card-btn-2/label",
                &BTreeMap::new(),
            )
            .is_ok()
        );
        assert!(
            resolve_nested_override_path(
                &doc.components,
                &doc.components[1],
                "card-btn-2/label",
                &BTreeMap::new(),
            )
            .is_err()
                == false
        );

        // Invalid nested value type is rejected by nested validation path.
        let mut bad = doc.clone();
        bad.manifest.pages[0].nodes[1]
            .overrides
            .insert("card-btn-2/label".to_string(), serde_json::json!(42));
        let r_bad = resolve_instance(&bad, &bad.manifest.pages[0].nodes[1], ArtworkTheme::Light);
        assert!(
            r_bad
                .diagnostics
                .iter()
                .any(|d| d.code == ComponentDiagnosticCode::InvalidOverride)
        );

        // Source change: nested instance template node loses its component source.
        doc.components[1].nodes[2].component_ref = None;
        let orphaned = resolve_instance(&doc, &doc.manifest.pages[0].nodes[1], ArtworkTheme::Light);
        let orphan = orphaned
            .diagnostics
            .iter()
            .find(|d| d.code == ComponentDiagnosticCode::OrphanedOverride)
            .expect("orphaned override diagnostic");
        assert_eq!(orphan.key.as_deref(), Some("card-btn-2/label"));
        assert!(
            orphan
                .message
                .contains("not an instance with a component source")
        );
    }

    #[test]
    fn ds09_blocks_component_cycles_through_slots_and_nested_instances_with_full_chain() {
        // Two components whose slots allow each other.
        let mut a_root = make_base_node("a-root", NodeKind::Frame, None);
        a_root.children.clear();
        let b_root = make_base_node("b-root", NodeKind::Frame, None);
        let comp_a = Component {
            nested_properties: None,
            id: Id::parse("comp-a").unwrap(),
            name: "A".to_string(),
            root_node_id: Id::parse("a-root").unwrap(),
            nodes: vec![a_root],
            overrides_whitelist: Vec::new(),
            locked_overrides: Vec::new(),
            update_by_hand: false,
            group: None,
            variant_axes: None,
            variants: None,
            properties: None,
            slots: Some(vec![ComponentSlot {
                name: "content".to_string(),
                node_id: Id::parse("a-root").unwrap(),
                allowed_kinds: vec![NodeKind::Instance],
                allowed_components: Some(vec![Id::parse("comp-b").unwrap()]),
                min: Some(0),
                max: Some(1),
                id: None,
                description: None,
                preferred: None,
            }]),
            description: None,
            keywords: None,
            deprecation: None,
        };
        let comp_b = Component {
            nested_properties: None,
            id: Id::parse("comp-b").unwrap(),
            name: "B".to_string(),
            root_node_id: Id::parse("b-root").unwrap(),
            nodes: vec![b_root],
            overrides_whitelist: Vec::new(),
            locked_overrides: Vec::new(),
            update_by_hand: false,
            group: None,
            variant_axes: None,
            variants: None,
            properties: None,
            slots: Some(vec![ComponentSlot {
                name: "content".to_string(),
                node_id: Id::parse("b-root").unwrap(),
                allowed_kinds: vec![NodeKind::Instance],
                allowed_components: Some(vec![Id::parse("comp-a").unwrap()]),
                min: Some(0),
                max: Some(1),
                id: None,
                description: None,
                preferred: None,
            }]),
            description: None,
            keywords: None,
            deprecation: None,
        };
        let err = validate_components(&[comp_a, comp_b], &[]).unwrap_err();
        let ValidationError::InvalidFormat(message) = err else {
            panic!("expected invalid format");
        };
        assert!(
            message.contains("component cycle: comp-a -> comp-b -> comp-a"),
            "{message}"
        );
        assert!(message.contains("comp-a -[slot 'content' allowed_components]-> comp-b"));
        assert!(message.contains("comp-b -[slot 'content' allowed_components]-> comp-a"));

        // Cycle via nested template instances.
        let mut e_root = make_base_node("e-root", NodeKind::Frame, None);
        let mut f_root = make_base_node("f-root", NodeKind::Frame, None);
        let mut e_inst = make_base_node("e-inst-f", NodeKind::Instance, Some("e-root"));
        e_inst.paint = Paint::None;
        e_inst.component_ref = Some(Id::parse("comp-f").unwrap());
        e_root.children = vec![Id::parse("e-inst-f").unwrap()];
        let mut f_inst = make_base_node("f-inst-e", NodeKind::Instance, Some("f-root"));
        f_inst.paint = Paint::None;
        f_inst.component_ref = Some(Id::parse("comp-e").unwrap());
        f_root.children = vec![Id::parse("f-inst-e").unwrap()];
        let comp_e = Component {
            nested_properties: None,
            id: Id::parse("comp-e").unwrap(),
            name: "E".to_string(),
            root_node_id: Id::parse("e-root").unwrap(),
            nodes: vec![e_root, e_inst],
            overrides_whitelist: Vec::new(),
            locked_overrides: Vec::new(),
            update_by_hand: false,
            group: None,
            variant_axes: None,
            variants: None,
            properties: None,
            slots: None,
            description: None,
            keywords: None,
            deprecation: None,
        };
        let comp_f = Component {
            nested_properties: None,
            id: Id::parse("comp-f").unwrap(),
            name: "F".to_string(),
            root_node_id: Id::parse("f-root").unwrap(),
            nodes: vec![f_root, f_inst],
            overrides_whitelist: Vec::new(),
            locked_overrides: Vec::new(),
            update_by_hand: false,
            group: None,
            variant_axes: None,
            variants: None,
            properties: None,
            slots: None,
            description: None,
            keywords: None,
            deprecation: None,
        };
        let err_nested = validate_components(&[comp_e, comp_f], &[]).unwrap_err();
        let ValidationError::InvalidFormat(msg_nested) = err_nested else {
            panic!("expected invalid format");
        };
        assert!(
            msg_nested.contains("component cycle: comp-e -> comp-f -> comp-e"),
            "{msg_nested}"
        );
    }

    #[test]
    fn ds09_icon_change_points_at_button_card_and_using_frames() {
        let icon_root = make_base_node("icon-root", NodeKind::Frame, None);
        let mut btn_root = make_base_node("btn-root", NodeKind::Frame, None);
        let mut btn_icon = make_base_node("btn-icon", NodeKind::Instance, Some("btn-root"));
        btn_icon.paint = Paint::None;
        btn_icon.component_ref = Some(Id::parse("comp-icon").unwrap());
        btn_root.children = vec![Id::parse("btn-icon").unwrap()];
        let mut card_root = make_base_node("card-root", NodeKind::Frame, None);
        let mut card_btn = make_base_node("card-btn", NodeKind::Instance, Some("card-root"));
        card_btn.paint = Paint::None;
        card_btn.component_ref = Some(Id::parse("comp-btn").unwrap());
        card_root.children = vec![Id::parse("card-btn").unwrap()];

        let icon = Component {
            nested_properties: None,
            id: Id::parse("comp-icon").unwrap(),
            name: "Icon".to_string(),
            root_node_id: Id::parse("icon-root").unwrap(),
            nodes: vec![icon_root],
            overrides_whitelist: Vec::new(),
            locked_overrides: Vec::new(),
            update_by_hand: false,
            group: None,
            variant_axes: None,
            variants: None,
            properties: None,
            slots: None,
            description: None,
            keywords: None,
            deprecation: None,
        };
        let button = Component {
            nested_properties: None,
            id: Id::parse("comp-btn").unwrap(),
            name: "Button".to_string(),
            root_node_id: Id::parse("btn-root").unwrap(),
            nodes: vec![btn_root, btn_icon],
            overrides_whitelist: Vec::new(),
            locked_overrides: Vec::new(),
            update_by_hand: false,
            group: None,
            variant_axes: None,
            variants: None,
            properties: None,
            slots: None,
            description: None,
            keywords: None,
            deprecation: None,
        };
        let card = Component {
            nested_properties: None,
            id: Id::parse("comp-card").unwrap(),
            name: "Card".to_string(),
            root_node_id: Id::parse("card-root").unwrap(),
            nodes: vec![card_root, card_btn],
            overrides_whitelist: Vec::new(),
            locked_overrides: Vec::new(),
            update_by_hand: false,
            group: None,
            variant_axes: None,
            variants: None,
            properties: None,
            slots: None,
            description: None,
            keywords: None,
            deprecation: None,
        };

        let mut section = make_base_node("frame-section", NodeKind::Frame, None);
        let mut hero = make_base_node("frame-hero", NodeKind::Frame, Some("frame-section"));
        let mut inst_card = make_base_node("inst-card", NodeKind::Instance, Some("frame-hero"));
        inst_card.paint = Paint::None;
        inst_card.component_ref = Some(Id::parse("comp-card").unwrap());
        section.children = vec![Id::parse("frame-hero").unwrap()];
        hero.children = vec![Id::parse("inst-card").unwrap()];
        let mut toolbar = make_base_node("frame-toolbar", NodeKind::Frame, None);
        let mut inst_btn = make_base_node("inst-btn", NodeKind::Instance, Some("frame-toolbar"));
        inst_btn.paint = Paint::None;
        inst_btn.component_ref = Some(Id::parse("comp-btn").unwrap());
        toolbar.children = vec![Id::parse("inst-btn").unwrap()];
        let mut icons = make_base_node("frame-icons", NodeKind::Frame, None);
        let mut inst_icon = make_base_node("inst-icon", NodeKind::Instance, Some("frame-icons"));
        inst_icon.paint = Paint::None;
        inst_icon.component_ref = Some(Id::parse("comp-icon").unwrap());
        icons.children = vec![Id::parse("inst-icon").unwrap()];
        let unused = make_base_node("frame-unused", NodeKind::Frame, None);

        let doc = Document {
            styles: Vec::new(),
            manifest: Manifest {
                format_version: crate::FORMAT_VERSION,
                document_id: Id::parse("doc-ds09").unwrap(),
                project_id: Id::parse("proj-ds09").unwrap(),
                title: "DS09".to_string(),
                created_at: "0".to_string(),
                updated_at: "0".to_string(),
                pages: vec![Page {
                    modes: std::collections::BTreeMap::new(),
                    id: Id::parse("page-1").unwrap(),
                    name: "Main".to_string(),
                    nodes: vec![
                        section, hero, inst_card, toolbar, inst_btn, icons, inst_icon, unused,
                    ],
                    export_areas: Vec::new(),
                    prototype: None,
                    canvas_color: None,
                    language: None,
                    web: None,
                    ordered_root_ids: vec![
                        Id::parse("frame-section").unwrap(),
                        Id::parse("frame-toolbar").unwrap(),
                        Id::parse("frame-icons").unwrap(),
                        Id::parse("frame-unused").unwrap(),
                    ],
                    sections: Vec::new(),
                    guides: Vec::new(),
                }],
                active_branch: None,
                revision: 1,
                artwork_theme: Some(ArtworkTheme::Light),
                breakpoints: Vec::new(),
                language: None,
                site: None,
            },
            tokens: Vec::new(),
            components: vec![icon, button, card],
            library: None,
            quality_reviews: None,
            fonts: Vec::new(),
            token_collections: Vec::new(),
            component_sets: Vec::new(),
            script_fonts: None,
            animated_pictures: None,
            export_presets: None,
        };
        crate::validate_strict(&doc).unwrap();
        let report = component_impact_report(&doc, &Id::parse("comp-icon").unwrap());
        assert_eq!(
            report
                .direct_components
                .iter()
                .map(|id| id.as_str().to_string())
                .collect::<Vec<_>>(),
            vec!["comp-btn".to_string()]
        );
        assert_eq!(
            report
                .transitive_components
                .iter()
                .map(|id| id.as_str().to_string())
                .collect::<Vec<_>>(),
            vec!["comp-btn".to_string(), "comp-card".to_string()]
        );
        let card_chain = report
            .component_chains
            .iter()
            .find(|chain| chain.component_id.as_str() == "comp-card")
            .expect("card chain");
        assert_eq!(
            card_chain
                .chain
                .iter()
                .map(|id| id.as_str().to_string())
                .collect::<Vec<_>>(),
            vec![
                "comp-icon".to_string(),
                "comp-btn".to_string(),
                "comp-card".to_string()
            ]
        );
        let frame_ids: Vec<String> = report
            .using_frames
            .iter()
            .map(|frame| frame.frame_id.as_str().to_string())
            .collect();
        for expected in [
            "frame-hero",
            "frame-icons",
            "frame-section",
            "frame-toolbar",
        ] {
            assert!(frame_ids.iter().any(|id| id == expected), "{frame_ids:?}");
        }
        assert!(!frame_ids.iter().any(|id| id == "frame-unused"));
        let hero = report
            .using_frames
            .iter()
            .find(|frame| frame.frame_id.as_str() == "frame-hero")
            .expect("hero frame");
        assert_eq!(
            hero.chain
                .iter()
                .map(|id| id.as_str().to_string())
                .collect::<Vec<_>>(),
            vec!["frame-hero".to_string(), "inst-card".to_string()]
        );
    }
}
