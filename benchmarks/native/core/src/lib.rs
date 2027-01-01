//! LayoutHero native engine spike — canonical document model, serialization,
//! and validation. EXPERIMENTAL, NOT FOR PRODUCTION.
//!
//! N0-02 scope: Rust/Cargo + wasm target compile, canonical versioned JSON
//! roundtrip, rejection of invalid IDs, cycles, bounds, and overflow.

#![warn(missing_docs)]
#![allow(missing_docs)]
#![warn(clippy::all, clippy::pedantic)]
#![allow(clippy::module_name_repetitions)]

mod added_features;
pub mod animated_pictures;
pub mod cjk_text;
pub mod component_description;
pub mod component_properties;
pub mod component_property_change;
pub mod component_sets;
pub mod component_source;
pub mod components;
pub mod detach_size;
pub mod distribution;
pub mod dtcg;
pub mod editor_fields;
pub mod elements;
pub mod export_settings;
pub mod gif;
pub mod grid_place;
pub mod grid_span;
pub mod grid_tracks;
pub mod icons;
pub mod instance_values;
pub mod layout_item;
pub mod layout_order;
pub mod layout_space;
pub mod library;
pub mod links;
pub mod modes;
pub mod opacity;
pub mod own_size;
pub mod paint_fields;
pub mod path_box;
pub mod placement;
pub mod project_fonts;
pub mod prototype;
pub mod push_impact;
pub mod reading;
pub mod script_fonts;
pub mod shapes;
pub mod site_files;
pub mod site_search;
pub mod slots;
pub mod styles;
pub mod surface;
pub mod surface_tokens;
mod text_layout;
mod text_lists;
pub mod text_paragraph;
pub mod token_library;
pub use text_layout::*;
pub use text_lists::*;
mod text_runs;
pub use text_runs::*;
pub mod text_weight;
pub mod tokens;
pub mod variable_features;
pub mod variables;
pub mod width_overrides;

pub use animated_pictures::{
    ANIMATED_PICTURES_FEATURE, MAX_ANIMATED_PICTURES, animated_pictures_error, is_sha256_hex,
};
pub use cjk_text::{cjk_language_of, cjk_weight, is_cjk, is_hangul, needs_cjk_font};
pub use components::{
    ComponentDependencyEdge, ComponentDependencyVia, ComponentDiagnostic, ComponentDiagnosticCode,
    ComponentImpactChain, ComponentImpactFrame, ComponentImpactInstance, ComponentImpactOwner,
    ComponentImpactReport, ComponentProperty, ComponentPropertyType, ComponentSlot, ComponentUsage,
    ComponentVariant, DocumentDependencyGraph, ResolvedInstance, ResolvedInstanceNode, VariantAxis,
    affected_instance_ids, apply_property_to_node, build_detached_subtree,
    component_dependency_edges, component_impact_report, component_usage, default_property_values,
    default_variant_map, diagnose_document_components, document_dependency_graph,
    missing_variant_combinations, nested_override_target, nested_values, parse_property_path,
    resolve_instance, validate_component_definition, validate_component_property_value,
    validate_components, validate_override_entry, validate_override_entry_with_components,
    validate_property_value, validate_slots_for_document, validate_variant_selection,
    write_own_values,
};
pub use distribution::{Distribution, LAYOUT_DISTRIBUTE_FEATURE};
pub use dtcg::{
    DtcgDiagnostic, DtcgExportOptions, DtcgExportResult, DtcgImportResult, export_tokens_to_dtcg,
    import_tokens_from_dtcg,
};
pub use instance_values::{
    InstanceValueUses, instance_value_uses, look_value_uses, override_property, value_uses,
};
pub use layout_order::{LAYOUT_ORDER_FEATURE, uses_order};
pub use layout_space::{
    AlignContent, LAYOUT_SPACE_FEATURE, Sides, StrokeRoom, stroke_room, uses_space,
};
pub use opacity::{
    PAINT_OPACITY_FEATURE, combined_opacity, is_opacity, parse_opacity, unusable_opacity,
    unusable_opacity_in_properties,
};
pub use paint_fields::{
    PAGE_CANVAS_FEATURE, PAINT_BLEND_FEATURE, PAINT_CLIP_FEATURE, PAINT_EFFECTS_FEATURE,
    PAINT_ON_CONTENT_FEATURE, PAINT_STROKES_FEATURE, PAINT_TEXT_EFFECTS_FEATURE, instance_surface,
};
pub use project_fonts::{
    FontSource, LICENSE_NOT_STATED, MAX_PROJECT_FONTS, PROJECT_FACE_PREFIX, PROJECT_FONTS_FEATURE,
    ProjectFont, component_names_project_face, document_has_fonts, font_uses,
    node_names_project_face, parse_project_face, project_face, project_face_id,
    project_fonts_error,
};
pub use script_fonts::{
    ScriptFonts, TEXT_CHINESE_FEATURE, TEXT_CJK_FEATURE, TEXT_EMOJI_FEATURE, TextLanguage,
    document_cjk_language, document_uses_emoji_font, parse_text_language,
};
pub use text_paragraph::{
    MIN_LINE_HEIGHT, TEXT_PARAGRAPH_FEATURE, TEXT_SPACING_FEATURE, TextAlign, is_letter_spacing,
    is_line_height, parse_text_align, parse_text_letter_spacing, parse_text_line_height,
};
pub use text_weight::{
    INTER_BOLD_FONT_ID, INTER_FACES, INTER_MEDIUM_FONT_ID, INTER_SEMIBOLD_FONT_ID,
    TEXT_WEIGHT_FEATURE, inter_face, is_inter,
};
pub use token_library::{TOKEN_LIBRARY_FEATURE, TokenCollection};
pub use tokens::{
    ArtworkTheme, ColorValue, ResolvedToken, TokenBindingProperty, TokenBindings, TokenModes,
    TokenNodeBindingRef, TokenUsage, TypedTokenValue, TypographyValue, bound_token_id,
    contrast_ratio, corners_with_radius, effective_artwork_theme, parse_color_value,
    parse_hex_color, parse_mode_alias, parse_non_negative_scalar, parse_typed_token_value,
    parse_typography_value, resolve_node_corners, resolve_node_layout, resolve_node_paint,
    resolve_node_radius, resolve_node_typography, resolve_token, resolve_token_in, token_usage,
    value_token_ids, variant_uses_token, would_create_alias_cycle,
};
pub use variable_features::{
    TOKEN_BINDINGS_3_FEATURE, TOKEN_BINDINGS_FEATURE, TOKEN_TYPES_2_FEATURE, TOKEN_TYPES_FEATURE,
};
pub use variables::{ResolvedValues, bound_node, with_bound_values};

use serde::{Deserialize, Deserializer, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use thiserror::Error;

/// Canonical document format version. Bumped on breaking schema changes.
pub const FORMAT_VERSION: u32 = 1;

/// Typed schema version for the document format.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SchemaVersion(pub u32);

impl SchemaVersion {
    /// Version 1 of the document schema.
    pub const V1: SchemaVersion = SchemaVersion(1);
}

/// Maximum document size in bytes before rejection (oversized archives).
pub const MAX_DOCUMENT_BYTES: usize = 50 * 1024 * 1024;

/// Maximum nesting depth for node hierarchy before cycle/depth rejection.
pub const MAX_NODE_DEPTH: usize = 64;

/// Maximum absolute coordinate/dimension magnitude (CSS px) to prevent float overflow.
pub const MAX_COORDINATE: f32 = 1_000_000_000.0;

/// Stable, opaque identifier for documents, pages, nodes, tokens, components.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Ord, PartialOrd, Serialize)]
pub struct Id(String);

impl<'de> Deserialize<'de> for Id {
    fn deserialize<D>(deserializer: D) -> std::result::Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let raw = String::deserialize(deserializer)?;
        Id::parse(&raw).map_err(|e| serde::de::Error::custom(e.to_string()))
    }
}

impl Default for Id {
    fn default() -> Self {
        Self::new()
    }
}

/// The longest identifier, counted as the web core counts it: in UTF-16 units, not in bytes.
pub const MAX_ID_LENGTH: usize = 128;

/// How long an identifier is, in UTF-16 units.
#[must_use]
pub fn id_length(id: &str) -> usize {
    id.encode_utf16().count()
}

/// The first `length` UTF-16 units of `text`; a letter of two units is never cut in half.
#[must_use]
pub fn cut_id(text: &str, length: usize) -> &str {
    let mut units = 0;
    for (at, letter) in text.char_indices() {
        units += letter.len_utf16();
        if units > length {
            return &text[..at];
        }
    }
    text
}

impl Id {
    /// Generate a new random v4 identifier.
    #[must_use]
    pub fn new() -> Self {
        Self(uuid::Uuid::new_v4().to_string())
    }

    /// Parse an identifier, rejecting empty or overly long values.
    ///
    /// # Errors
    /// Returns [`ValidationError::InvalidId`] if the identifier is empty or longer than [`MAX_ID_LENGTH`].
    pub fn parse(s: &str) -> std::result::Result<Self, ValidationError> {
        if s.is_empty() || id_length(s) > MAX_ID_LENGTH {
            return Err(ValidationError::InvalidId);
        }
        Ok(Self(s.to_string()))
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Display for Id {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// Node kind discriminator. Path/advanced vector kinds deferred to M6.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NodeKind {
    Frame,
    Group,
    Rect,
    Ellipse,
    Text,
    Image,
    Instance,
}

/// Maximum explicit column count in the C2-01 grid subset.
pub const MAX_GRID_COLUMNS: u32 = 12;

/// Semantic layout intent. Derived geometry is computed separately.
///
/// `Wrap` and `Grid` are an additive C2-01 subset. Documents that only use
/// `none` / `row` / `column` stay valid at format version 1.
///
/// Wrap is horizontal only: `gap` is the gap between items on a line, `row_gap`
/// is the gap between lines. A hug-width wrap does not wrap (one line). Fill
/// items use their min width as the line-break basis; leftover line width is
/// then water-filled. There is no `align-content` and no column wrap.
///
/// Grid is a row-major grid of `columns` (1..=[`MAX_GRID_COLUMNS`]), equal tracks
/// unless the layout says their sizes ([`grid_tracks`]). `gap` is the column gap and `row_gap` is the row gap. `justify`
/// stretches every child to the track on the inline axis. There are no spans,
/// named areas, or auto-fit tracks.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Layout {
    None,
    Row {
        gap: f32,
        padding: Padding,
        align: Alignment,
        /// Main axis (`layout.distribute.1`). Omitted: `align` places both axes.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        distribute: Option<Distribution>,
        /// Items start at the far end, as `row-reverse` (`layout.order.1`). Omitted: not reversed.
        #[serde(
            default,
            deserialize_with = "layout_order::deserialize_reverse",
            skip_serializing_if = "Option::is_none"
        )]
        reverse: Option<bool>,
        /// Siblings draw first on top instead of last (`layout.order.1`). Omitted: last on top.
        #[serde(
            default,
            deserialize_with = "layout_order::deserialize_stacking",
            skip_serializing_if = "Option::is_none"
        )]
        stacking: Option<layout_order::Stacking>,
        /// Items stand on a common first baseline (`layout.item.1`). Omitted: `false`.
        #[serde(default, skip_serializing_if = "is_false")]
        baseline: bool,
        /// The frame's own stroke adds to its padding and the stroke of an item is kept free around it
        /// (`layout.space.1`). Omitted: `false`.
        #[serde(default, skip_serializing_if = "is_false")]
        strokes_take_space: bool,
    },
    Column {
        gap: f32,
        padding: Padding,
        align: Alignment,
        /// Main axis (`layout.distribute.1`). Omitted: `align` places both axes.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        distribute: Option<Distribution>,
        /// Items start at the far end, as `column-reverse` (`layout.order.1`). Omitted: not reversed.
        #[serde(
            default,
            deserialize_with = "layout_order::deserialize_reverse",
            skip_serializing_if = "Option::is_none"
        )]
        reverse: Option<bool>,
        /// Siblings draw first on top instead of last (`layout.order.1`). Omitted: last on top.
        #[serde(
            default,
            deserialize_with = "layout_order::deserialize_stacking",
            skip_serializing_if = "Option::is_none"
        )]
        stacking: Option<layout_order::Stacking>,
        /// Kept when the layout was a row or a wrap, without effect here (`layout.item.1`).
        #[serde(default, skip_serializing_if = "is_false")]
        baseline: bool,
        /// The frame's own stroke adds to its padding and the stroke of an item is kept free around it
        /// (`layout.space.1`). Omitted: `false`.
        #[serde(default, skip_serializing_if = "is_false")]
        strokes_take_space: bool,
    },
    Wrap {
        gap: f32,
        row_gap: f32,
        padding: Padding,
        align: Alignment,
        /// Main axis of every line (`layout.distribute.1`). Omitted: `align` places both axes.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        distribute: Option<Distribution>,
        /// The lines along the height (`layout.space.1`), when it is not hug. Omitted: `start`.
        #[serde(
            default,
            deserialize_with = "layout_space::deserialize_align_content",
            skip_serializing_if = "Option::is_none"
        )]
        align_content: Option<AlignContent>,
        /// Items start at the far end, as `row-reverse` (`layout.order.1`). Omitted: not reversed.
        #[serde(
            default,
            deserialize_with = "layout_order::deserialize_reverse",
            skip_serializing_if = "Option::is_none"
        )]
        reverse: Option<bool>,
        /// Siblings draw first on top instead of last (`layout.order.1`). Omitted: last on top.
        #[serde(
            default,
            deserialize_with = "layout_order::deserialize_stacking",
            skip_serializing_if = "Option::is_none"
        )]
        stacking: Option<layout_order::Stacking>,
        /// Each line stands on a common first baseline (`layout.item.1`). Omitted: `false`.
        #[serde(default, skip_serializing_if = "is_false")]
        baseline: bool,
        /// The frame's own stroke adds to its padding and the stroke of an item is kept free around it
        /// (`layout.space.1`). Omitted: `false`.
        #[serde(default, skip_serializing_if = "is_false")]
        strokes_take_space: bool,
    },
    Grid {
        columns: u32,
        gap: f32,
        row_gap: f32,
        padding: Padding,
        align: Alignment,
        /// Own size of each column (`layout.grid-tracks.1`), one per column. Omitted: equal columns.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        column_tracks: Option<Vec<grid_tracks::GridTrack>>,
        /// Own sizes of the first rows (`layout.grid-tracks.1`); rows past them follow the content.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        row_tracks: Option<Vec<grid_tracks::GridTrack>>,
        /// Siblings draw first on top instead of last (`layout.order.1`). Omitted: last on top.
        #[serde(
            default,
            deserialize_with = "layout_order::deserialize_stacking",
            skip_serializing_if = "Option::is_none"
        )]
        stacking: Option<layout_order::Stacking>,
        /// Kept when the layout was a row or a wrap, without effect here (`layout.item.1`).
        #[serde(default, skip_serializing_if = "is_false")]
        baseline: bool,
        /// The frame's own stroke adds to its padding and the stroke of an item is kept free around it
        /// (`layout.space.1`). Omitted: `false`.
        #[serde(default, skip_serializing_if = "is_false")]
        strokes_take_space: bool,
    },
}

/// Sizing mode for a single axis.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SizeMode {
    Fixed,
    Fill,
    Hug,
}

/// Geometry in document units (CSS px equivalent).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Geometry {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub rotation: f32,
}

/// Padding on all four sides.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
pub struct Padding {
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
    pub left: f32,
}

/// Alignment within a parent layout.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Alignment {
    Start,
    Center,
    End,
    Justify,
}

/// Styled fill / stroke values (typed, no raw CSS strings).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Paint {
    Solid { r: u8, g: u8, b: u8, a: u8 },
    None,
}

/// A node in the document graph. Children form a tree; parentId must resolve.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Node {
    pub id: Id,
    pub kind: NodeKind,
    pub name: String,
    pub parent_id: Option<Id>,
    pub children: Vec<Id>,
    pub visible: bool,
    pub locked: bool,
    pub geometry: Geometry,
    pub layout: Layout,
    pub size_mode: (SizeMode, SizeMode), // (x, y)
    pub min: (f32, f32),
    pub max: (f32, f32),
    pub paint: Paint,
    pub asset_ref: Option<String>,
    pub component_ref: Option<Id>,
    pub overrides: BTreeMap<String, serde_json::Value>,
    pub semantic_role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<TextBody>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token_bindings: Option<TokenBindings>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant: Option<BTreeMap<String, String>>,
    /// The variables that choose the variant of an instance, by the name of the axis (`tokens.bindings.4`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub variant_tokens: BTreeMap<String, String>,
    /// The modes this layer and what is inside it are seen in, by collection (`tokens.modes.2`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub modes: modes::ModeMap,
    /// A saved appearance and a saved effect style (`styles.saved.1`), by id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effect_style: Option<String>,
    /// Only on a copy made for drawing or resolving: the modes in force at the layer, so that it need not be looked
    /// up again, also where the copy stands in no page. Never saved.
    #[serde(skip)]
    pub modes_in_force: Option<std::sync::Arc<modes::ModeMap>>,
    /// Paint, vector and text effects. Omitted by documents written before ED21–ED35.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub surface: Option<surface::NodeSurface>,
    /// Out-of-flow anchors (`layout.out-of-flow.1`). Omitted when the node is in flow.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placement: Option<placement::Placement>,
    /// Grid column span (`layout.grid-span.1`). Omitted when the node takes one column.
    #[serde(default, skip_serializing_if = "grid_span::is_single_column")]
    pub grid_span: Option<grid_span::GridSpan>,
    /// A row span, a cell of its own and an alignment in it (`layout.grid-place.1`). Omitted when unused.
    #[serde(default, skip_serializing_if = "grid_place::is_unused")]
    pub grid_cell: Option<grid_place::GridCell>,
    /// Drawing order among the siblings of an auto layout (`layout.order.1`): -99 to 99,
    /// `0` is a missing key. Kept as written when out of range, as `opacity` is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stack_order: Option<i64>,
    /// Where the layer stands on the cross axis of its auto layout (`layout.item.1`). Omitted: the container's `align`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub align_self: Option<layout_item::AlignSelf>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub margin: Option<layout_item::Margin>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keeps_space: Option<bool>,
    /// A size as a percent of the parent or of the main frame (`layout.item.1`). Omitted: the stored geometry.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size_rel: Option<layout_item::SizeRel>,
    /// Layout values per breakpoint range (`layout.width-overrides.1`). Omitted when unused.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub width_overrides: Vec<width_overrides::WidthOverride>,
    /// Opacity of the layer and what is in it, 0 to 1 (`paint.opacity.1`). Omitted: 1.
    /// A value that is not such a number is kept as written and has no effect.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<serde_json::Value>,
    /// `false`: a frame does not cut what is inside it (`paint.clip.1`). Omitted: it does.
    #[serde(default, skip_serializing_if = "paint_fields::clips_by_default")]
    pub clip_content: Option<bool>,
    /// Where the drawing of an icon layer is from (`icons.1`). Omitted when unused.
    /// A value that is no record is kept as written and has no effect.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<serde_json::Value>,
    /// Layout grids of a frame, for the person who draws.
    #[serde(
        default,
        deserialize_with = "editor_fields::null_as_empty",
        skip_serializing_if = "Vec::is_empty"
    )]
    pub layout_grids: Vec<editor_fields::FrameLayoutGrid>,
    /// Guides of a frame, from its top left corner (`guides.1`).
    #[serde(
        default,
        deserialize_with = "editor_fields::null_as_empty",
        skip_serializing_if = "Vec::is_empty"
    )]
    pub guides: Vec<editor_fields::Guide>,
    /// Baseline grid of a frame, for the person who draws.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baseline_grid: Option<editor_fields::BaselineGrid>,
    /// 0 to 1, multiplied into the alpha of the fill token (`tokens.types.2`). The token is not changed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_color_opacity: Option<f64>,
    /// Which slot of its instance the layer is in (`components.slots.2`). Omitted: the first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot: Option<String>,
    /// Only on an instance: the sides, width and height, whose size it says itself
    /// (`components.sizing.1`). Omitted: both follow the component.
    #[serde(default, skip_serializing_if = "own_size::follows_both")]
    pub own_size: Option<[bool; 2]>,
    /// What is exported of this layer (`export.settings.1`). See `export_settings.rs`.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "surface::present"
    )]
    pub export_settings: Option<serde_json::Value>,
    /// Tag and role in exported code (`export.elements.1`). Omitted: the export chooses.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "elements::deserialize_element"
    )]
    pub element: Option<serde_json::Value>,
    /// Where the layer goes on the site (`links.site.1`). Omitted: it goes nowhere.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "links::deserialize_layer_link"
    )]
    pub link: Option<serde_json::Value>,
    /// What a screen reader hears of this layer (`export.reading.1`). Omitted when unused.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "reading::deserialize_accessibility"
    )]
    pub accessibility: Option<serde_json::Value>,
    /// A polygon, star or arc computed from the box (`shapes.1`). Omitted for every other layer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shape: Option<serde_json::Value>,
}

/// Unpublished text body carried on [`Node::text`] and on the wire.
///
/// Format version stays 1. Documents written before this record omit it and
/// parse with `text: None`. The node `name` is a label, not the characters to shape.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(from = "text_paragraph::RawTextBody")]
pub struct TextBody {
    /// Logical characters, in document order.
    pub characters: String,
    /// CSS px. Must be finite and greater than zero.
    pub font_size: f32,
    /// Face id. Only the pinned registered face is paintable.
    pub font_id: String,
    /// Side the lines are placed at (`text.paragraph.1`). Omitted: where the text starts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub align: Option<TextAlign>,
    /// Own line height in CSS px (`text.paragraph.1`). Omitted: the font's own. A text style wins.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_height: Option<f32>,
    /// Own letter spacing in CSS px (`text.spacing.1`). Omitted: none. A text style that states one wins.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub letter_spacing: Option<f32>,
    /// Language of its Han, kana and Hangul (`text.cjk.1`). Omitted: by its letters, else the
    /// document's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<TextLanguage>,
    /// Paragraph spacing, indent, justification, vertical alignment and trim (`text.paragraph.2`).
    #[serde(flatten)]
    pub layout: TextLayout,
    /// Which paragraphs are items of a list (`text.lists.1`), in normal form. Omitted: none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub list_items: Vec<TextListItem>,
    /// Styles of parts of the text and its links (`text.runs.1`), in normal form. Omitted: one style.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub runs: Vec<StyledRange>,
    /// Keys this build does not use, including an optional value that is not valid.
    /// Kept as written and without effect.
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_json::Value>,
}

impl Default for TextBody {
    fn default() -> Self {
        Self {
            characters: String::new(),
            font_size: 16.0,
            font_id: PINNED_FONT_ID.to_string(),
            align: None,
            line_height: None,
            letter_spacing: None,
            language: None,
            layout: TextLayout::default(),
            list_items: Vec::new(),
            runs: Vec::new(),
            extra: BTreeMap::new(),
        }
    }
}

/// Pinned font identifier supported by the CPU text shaper.
pub const PINNED_FONT_ID: &str = "inter-regular-4.0";

/// Canonical wire keys accepted inside a `text` object.
pub const TEXT_BODY_KEYS: &[&str] = &[
    "characters",
    "font_size",
    "font_id",
    "align",
    "line_height",
    "letter_spacing",
    "language",
    "paragraph_spacing",
    "paragraph_indent",
    "justify",
    "vertical_align",
    "trim",
    "list_items",
    "list_spacing",
    "hanging_bullets",
    "line_limit",
    "wrap",
    "runs",
];

/// Validate canonical invariants on a [`TextBody`].
///
/// # Errors
/// Returns a message when `font_size` is not finite and positive, `font_id` is empty or
/// `line_height` is out of range.
fn is_false(value: &bool) -> bool {
    !*value
}

pub fn validate_text_body(body: &TextBody) -> std::result::Result<(), String> {
    if !body.font_size.is_finite() || body.font_size <= 0.0 {
        return Err("text.font_size must be finite and positive".to_string());
    }
    if body.font_id.is_empty() {
        return Err("text.font_id must be non-empty".to_string());
    }
    if let Some(height) = body.line_height
        && !is_line_height(height)
    {
        return Err(format!(
            "text.line_height must be a number of px from {MIN_LINE_HEIGHT} to {MAX_COORDINATE}"
        ));
    }
    if let Some(spacing) = body.letter_spacing
        && !is_letter_spacing(spacing)
    {
        return Err(format!(
            "text.letter_spacing must be a number of px from -{MAX_COORDINATE} to {MAX_COORDINATE}"
        ));
    }
    if let Some(error) = text_runs::kept_runs_error(&body.extra, &body.characters)
        .or_else(|| text_lists::kept_lists_error(&body.extra, &body.characters))
    {
        return Err(error);
    }
    Ok(())
}

/// Inspect a raw JSON `text` value and return field-suffix issues (empty string for
/// non-object, `.characters`, `.font_size`, `.font_id`, `.align`, `.line_height`, or
/// `.{extra_key}`).
#[must_use]
pub fn text_body_value_issues(text: &serde_json::Value) -> Vec<String> {
    let mut issues = Vec::new();
    let Some(obj) = text.as_object() else {
        issues.push(String::new());
        return issues;
    };
    for key in obj.keys() {
        if !TEXT_BODY_KEYS.contains(&key.as_str()) {
            issues.push(format!(".{key}"));
        }
    }
    if !obj
        .get("characters")
        .is_some_and(serde_json::Value::is_string)
    {
        issues.push(".characters".to_string());
    }
    let valid_size = obj
        .get("font_size")
        .and_then(serde_json::Value::as_f64)
        .is_some_and(|size| {
            if !size.is_finite() || size <= 0.0 {
                return false;
            }
            #[allow(clippy::cast_possible_truncation)]
            let size_f32 = size as f32;
            size_f32.is_finite() && size_f32 > 0.0
        });
    if !valid_size {
        issues.push(".font_size".to_string());
    }
    match obj.get("font_id").and_then(serde_json::Value::as_str) {
        Some(font_id) if !font_id.is_empty() => {}
        _ => issues.push(".font_id".to_string()),
    }
    if obj
        .get("align")
        .is_some_and(|align| parse_text_align(align).is_err())
    {
        issues.push(".align".to_string());
    }
    if obj
        .get("line_height")
        .is_some_and(|height| parse_text_line_height(height).is_err())
    {
        issues.push(".line_height".to_string());
    }
    if obj
        .get("letter_spacing")
        .is_some_and(|spacing| parse_text_letter_spacing(spacing).is_err())
    {
        issues.push(".letter_spacing".to_string());
    }
    if obj
        .get("language")
        .is_some_and(|language| parse_text_language(language).is_err())
    {
        issues.push(".language".to_string());
    }
    if obj.get("runs").is_some_and(|runs| {
        let characters = obj.get("characters").and_then(serde_json::Value::as_str);
        parse_runs(runs, characters.unwrap_or_default()).is_err()
    }) {
        issues.push(".runs".to_string());
    }
    issues
}

/// Read an unpublished text body from a node JSON object.
///
/// `None` means the key is absent (older documents). `Some(Err)` means the
/// key is present but not the supported record, including extra properties.
/// The node's `name` is never consulted.
#[must_use]
pub fn text_body_from_value(
    node: &serde_json::Value,
) -> Option<std::result::Result<TextBody, String>> {
    let obj = node.as_object()?;
    let text = obj.get("text")?;
    Some(parse_text_body(text))
}

fn parse_text_body(text: &serde_json::Value) -> std::result::Result<TextBody, String> {
    let Some(obj) = text.as_object() else {
        return Err("text body must be an object".to_string());
    };
    let mut extra = Vec::new();
    for key in obj.keys() {
        if !TEXT_BODY_KEYS.contains(&key.as_str()) {
            extra.push(key.clone());
        }
    }
    if !extra.is_empty() {
        return Err(format!("unsupported text field(s): {}", extra.join(", ")));
    }
    let Some(characters) = obj.get("characters").and_then(serde_json::Value::as_str) else {
        return Err("text.characters must be a string".to_string());
    };
    let Some(font_size) = obj.get("font_size").and_then(serde_json::Value::as_f64) else {
        return Err("text.font_size must be a number".to_string());
    };
    if !font_size.is_finite() || font_size <= 0.0 {
        return Err("text.font_size must be finite and positive".to_string());
    }
    #[allow(clippy::cast_possible_truncation)]
    let font_size = font_size as f32;
    let body = TextBody {
        characters: characters.to_string(),
        font_size,
        font_id: obj
            .get("font_id")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| "text.font_id must be a string".to_string())?
            .to_string(),
        align: obj
            .get("align")
            .map_or(Ok(None), text_paragraph::parse_text_align)?,
        line_height: obj
            .get("line_height")
            .map_or(Ok(None), text_paragraph::parse_text_line_height)?,
        letter_spacing: obj
            .get("letter_spacing")
            .map_or(Ok(None), text_paragraph::parse_text_letter_spacing)?,
        language: obj.get("language").map_or(Ok(None), parse_text_language)?,
        layout: {
            let error = obj
                .iter()
                .find_map(|(key, value)| layout_value_error(key, value));
            if let Some(error) = error {
                return Err(error);
            }
            TextLayout::read(obj)
        },
        list_items: match obj.get("list_items") {
            Some(items) if list_items_shaped(items) => parse_list_items(items, characters)?,
            _ => Vec::new(),
        },
        runs: obj
            .get("runs")
            .map_or_else(|| Ok(Vec::new()), |runs| parse_runs(runs, characters))?,
        extra: BTreeMap::new(),
    };
    validate_text_body(&body)?;
    Ok(body)
}

/// Typed token with optional alias. Aliases form a graph that must be acyclic.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Token {
    pub id: Id,
    pub name: String,
    pub kind: TokenKind,
    pub value: serde_json::Value,
    pub alias: Option<Id>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub modes: Option<TokenModes>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tier: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extensions: Option<serde_json::Value>,
    /// The collection the token stands in (`tokens.library.1`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection: Option<Id>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Where the token may be used; absent: everywhere its kind fits.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scopes: Option<Vec<String>>,
    /// Its values in the modes of its collection that are not the default one (`tokens.modes.2`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub mode_values: BTreeMap<String, modes::ModeValue>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TokenKind {
    Color,
    Spacing,
    Typography,
    Radius,
    /// A plain number: it fits every number a layer takes.
    Number,
    Text,
    /// On or off.
    Boolean,
    /// All the shadows of a layer together.
    Shadow,
    FontFamily,
    FontWeight,
    /// Letter case of a whole text.
    TextCase,
}

impl TokenKind {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Color => "color",
            Self::Spacing => "spacing",
            Self::Typography => "typography",
            Self::Radius => "radius",
            Self::Number => "number",
            Self::Text => "text",
            Self::Boolean => "boolean",
            Self::Shadow => "shadow",
            Self::FontFamily => "font_family",
            Self::FontWeight => "font_weight",
            Self::TextCase => "text_case",
        }
    }
}

/// Component definition isolated from instances; instances reference definition.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Component {
    pub id: Id,
    pub name: String,
    pub root_node_id: Id,
    pub nodes: Vec<Node>,
    pub overrides_whitelist: Vec<String>,
    /// Keys an instance may not newly set (`components.overrides.2`); left out when empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub locked_overrides: Vec<String>,
    /// The source waits for an update by hand (`components.follow.1`); left out when off.
    #[serde(default, skip_serializing_if = "is_false")]
    pub update_by_hand: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// What the component is for, in the words of its author (`components.description.1`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Words to find the component by, beside its name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keywords: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant_axes: Option<Vec<VariantAxis>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variants: Option<Vec<ComponentVariant>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub properties: Option<Vec<ComponentProperty>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slots: Option<Vec<ComponentSlot>>,
    /// Nested instances whose properties the outer instance shows: paths of layer ids.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nested_properties: Option<Vec<String>>,
    /// Deprecation notice (DS12). Existing instances keep their component reference.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deprecation: Option<crate::library::ComponentDeprecation>,
}

/// Alias matching the architecture specification terminology.
pub type ComponentDefinition = Component;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Page {
    pub id: Id,
    pub name: String,
    pub nodes: Vec<Node>,
    pub ordered_root_ids: Vec<Id>,
    /// Named groups of frames.
    #[serde(
        default,
        deserialize_with = "editor_fields::null_as_empty",
        skip_serializing_if = "Vec::is_empty"
    )]
    pub sections: Vec<editor_fields::PageSection>,
    /// Named rectangles to export, apart from the layers.
    #[serde(
        default,
        deserialize_with = "editor_fields::null_as_empty",
        skip_serializing_if = "Vec::is_empty"
    )]
    pub export_areas: Vec<editor_fields::ExportArea>,
    /// Guides of the page, in canvas coordinates (`guides.1`).
    #[serde(
        default,
        deserialize_with = "editor_fields::null_as_empty",
        skip_serializing_if = "Vec::is_empty"
    )]
    pub guides: Vec<editor_fields::Guide>,
    /// Optional start frame and hotspot links. Omitted by documents without prototype data.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prototype: Option<prototype::PagePrototype>,
    /// Opaque color behind the frames in the editor (`page.canvas.1`). In no export.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "surface::present"
    )]
    pub canvas_color: Option<surface::Rgba>,
    /// The modes the page is seen in, by collection (`tokens.modes.2`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub modes: modes::ModeMap,
    /// The language of this page, when it is not the project's (`export.reading.1`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    /// Search and sharing of this page (`site.search.1`). Omitted when unused.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "site_search::deserialize_page_web"
    )]
    pub web: Option<serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub format_version: u32,
    pub document_id: Id,
    pub project_id: Id,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
    pub pages: Vec<Page>,
    pub active_branch: Option<String>,
    pub revision: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artwork_theme: Option<ArtworkTheme>,
    /// Document-level width ranges (`layout.width-overrides.1`), sorted by `min_width`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub breakpoints: Vec<width_overrides::BreakpointRange>,
    /// The language chosen for the project, as a tag like `pl` (`export.reading.1`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    /// Search and sharing of the whole site (`site.search.1`). Omitted when unused.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "site_search::deserialize_site"
    )]
    pub site: Option<serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Document {
    pub manifest: Manifest,
    pub tokens: Vec<Token>,
    pub components: Vec<Component>,
    /// Immutable library releases and the optional version pin (DS11).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub library: Option<crate::library::DocumentLibrary>,
    /// Manual-review marks (feature `document.quality-reviews`). Carried through unchanged so a Rust
    /// re-serialization keeps them; the web core owns their rules.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quality_reviews: Option<Vec<QualityReview>>,
    /// Font files kept in the project (feature `fonts.project.1`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fonts: Vec<ProjectFont>,
    /// Sets of tokens, in their order (`tokens.library.1`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub token_collections: Vec<TokenCollection>,
    /// Saved styles, in their order (`styles.saved.1`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub styles: Vec<styles::SavedStyle>,
    /// Sets of variants (`components.sets.1`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub component_sets: Vec<component_sets::ComponentSet>,
    /// Fonts the app fetches that the document uses (`text.emoji.1`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub script_fonts: Option<ScriptFonts>,
    /// The SHA-256 of the pictures that move (`images.animated.1`). Absent when there are none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub animated_pictures: Option<Vec<String>>,
    /// Named lists of export rows (`export.settings.1`).
    #[serde(
        default,
        skip_serializing_if = "export_settings::no_presets",
        deserialize_with = "surface::present"
    )]
    pub export_presets: Option<serde_json::Value>,
}

/// One manual-review mark; `fingerprint` is the judged content of `node_id` at marking time.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct QualityReview {
    pub rule: String,
    pub node_id: Id,
    pub fingerprint: String,
    pub actor: String,
    pub at: String,
}

/// All validation errors returned by the command/validation layer.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum ValidationError {
    #[error("invalid id")]
    InvalidId,
    #[error("invalid format: {0}")]
    InvalidFormat(String),
    #[error("unsupported format version: {0}")]
    UnsupportedVersion(u32),
    #[error("dangling reference: {0}")]
    DanglingReference(Id),
    #[error("ambiguous parent/child relation for node {0}")]
    AmbiguousParentChild(Id),
    /// Repair refused to guess. The original bytes are left unchanged.
    /// The string names the node and the explicit [`LegacyRepairChoices`] that recover a draft.
    #[error("{0}")]
    LegacyGraphDiagnosis(String),
    #[error("cycle detected in node hierarchy")]
    HierarchyCycle,
    #[error("node depth exceeds maximum ({0})")]
    DepthExceeded(usize),
    #[error("nonfinite value in geometry of node {0}")]
    NonFiniteGeometry(Id),
    #[error("invalid dimension for node {0}: {1}")]
    InvalidDimension(Id, String),
    #[error("token alias cycle involving {0}")]
    AliasCycle(Id),
    /// A value of a layer was bound to a token it does not take.
    #[error("{0}")]
    BindingRefused(String),
    /// A token that is to be deleted and is still used. The text names where.
    #[error("token '{0}' is still used by: {1}")]
    TokenInUse(String, String),
    /// Modes that are to be removed and that pages or layers still name.
    #[error("mode {0} of '{1}' is still named by: {2}")]
    ModeInUse(String, String, String),
    /// A style that is to be deleted and that layers have.
    #[error("style '{0}' is still used by: {1}")]
    StyleInUse(String, String),
    #[error("unknown token alias {0}")]
    UnknownAlias(Id),
    #[error("token alias type mismatch involving {0}")]
    AliasTypeMismatch(Id),
    #[error("document exceeds maximum size ({0} bytes)")]
    Oversized(usize),
    #[error("duplicate id {0}")]
    DuplicateId(Id),
}

/// Result type for validation and command application.
pub type Result<T> = std::result::Result<T, ValidationError>;

/// Result of migrating a document to [`FORMAT_VERSION`], retaining a pre-migration backup.
#[derive(Debug, Clone, PartialEq)]
pub struct MigrationResult {
    pub document: Document,
    pub migrated: bool,
    pub backup_json: Option<String>,
}

/// Result of explicitly repairing an unambiguous legacy graph (and/or migrating v0)
/// with a reversible pre-repair JSON backup and explicit diagnostic actions.
#[derive(Debug, Clone, PartialEq)]
pub struct LegacyRepairReport {
    pub document: Document,
    pub repaired: bool,
    pub migrated_v0: bool,
    pub backup_json: Option<String>,
    pub actions: Vec<String>,
}

/// What to do with a page node that still has `parent_id` but is absent from
/// every `children` list and from `ordered_root_ids`.
///
/// Old page `DeleteNode` removed those links and left the node in `page.nodes`.
/// A missing children entry has the same bytes. The default refuses both readings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum DetachedPageNodeChoice {
    /// Do not rewrite the document.
    #[default]
    Refuse,
    /// Append the node to `parent_id`'s children (missing-link draft).
    Reattach,
    /// Remove the node from the page. Its bytes stay in the pre-repair backup.
    Drop,
}

/// What to do when `parent_id` is null but the node is still listed under exactly one parent.
///
/// Old `MoveNode` to the root wrote only `parent_id = null` and left the children entry.
/// A children link that never received `parent_id` looks the same. The default refuses both readings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum NullParentListingChoice {
    /// Do not rewrite the document.
    #[default]
    Refuse,
    /// Trust `parent_id`: drop the stale children entry and append the node to roots.
    PromoteToRoot,
    /// Trust the children listing: set `parent_id` to that parent.
    AdoptListing,
}

/// Explicit readings for legacy graphs whose bytes do not identify one history.
///
/// Default is refusal. [`repair_legacy_json`] keeps the caller's bytes unchanged
/// unless a choice below selects a draft. The pre-repair backup is the original string.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct LegacyRepairChoices {
    /// Page node with `parent_id` and no children or root membership.
    pub detached_page_node: DetachedPageNodeChoice,
    /// `parent_id == null` while still listed under one parent.
    pub null_parent_listing: NullParentListingChoice,
}

/// Validate a complete document: format version, size bound, unique global IDs,
/// resolved references, acyclic hierarchy and token aliases, finite bounded geometry/layout.
///
/// # Errors
/// Returns a [`ValidationError`] describing the first violated invariant.
pub fn validate(document: &Document) -> Result<()> {
    validate_sized(document).map(|_| ())
}

/// [`validate`] that also returns the canonical JSON size in bytes, so a caller that keeps the
/// document can later bound its size without serializing it again (K07).
///
/// # Errors
/// Same as [`validate`].
pub fn validate_sized(document: &Document) -> Result<usize> {
    let manifest = &document.manifest;
    if manifest.format_version != FORMAT_VERSION {
        return Err(ValidationError::UnsupportedVersion(manifest.format_version));
    }

    let json = to_json(document)?;
    let json_len = json.len();
    if json_len > MAX_DOCUMENT_BYTES {
        return Err(ValidationError::Oversized(json_len));
    }

    let mut seen_ids: HashSet<String> = HashSet::new();

    insert_id(&mut seen_ids, &manifest.document_id)?;
    insert_id(&mut seen_ids, &manifest.project_id)?;

    for page in &manifest.pages {
        insert_id(&mut seen_ids, &page.id)?;
        for node in &page.nodes {
            insert_id(&mut seen_ids, &node.id)?;
        }
    }

    for token in &document.tokens {
        insert_id(&mut seen_ids, &token.id)?;
    }
    for collection in &document.token_collections {
        insert_id(&mut seen_ids, &collection.id)?;
    }
    for style in &document.styles {
        insert_id(&mut seen_ids, &style.id)?;
    }
    for set in &document.component_sets {
        insert_id(&mut seen_ids, &set.id)?;
    }

    width_overrides::validate_breakpoints(&manifest.breakpoints)?;
    for range in &manifest.breakpoints {
        insert_id(&mut seen_ids, &range.id)?;
    }
    for node in manifest
        .pages
        .iter()
        .flat_map(|page| page.nodes.iter())
        .chain(document.components.iter().flat_map(|c| c.nodes.iter()))
    {
        width_overrides::validate_range_refs(node, &manifest.breakpoints)?;
    }

    let mut component_ids: HashSet<&str> = HashSet::new();
    for component in &document.components {
        insert_id(&mut seen_ids, &component.id)?;
        component_ids.insert(component.id.as_str());
        for node in &component.nodes {
            insert_id(&mut seen_ids, &node.id)?;
        }
    }

    for page in &manifest.pages {
        validate_node_graph(&page.nodes, &page.ordered_root_ids, &component_ids)?;
        prototype::validate_page_prototype(page, &mut seen_ids)?;
        editor_fields::validate_page_fields(page, &mut seen_ids)?;
        paint_fields::validate_canvas_color(page.canvas_color)?;
        refuse_language(page.language.as_deref())?;
    }
    refuse_language(manifest.language.as_deref())?;

    for component in &document.components {
        validate_node_graph(
            &component.nodes,
            std::slice::from_ref(&component.root_node_id),
            &component_ids,
        )?;
    }

    // Token typed values, theme modes, alias acyclicity, and node token bindings.
    tokens::validate_tokens(&document.tokens, &manifest.pages, &document.components)?;
    token_library::validate_token_library(document)?;
    modes::validate_modes(document)?;
    styles::validate_styles(document)?;
    components::validate_variant_tokens(document)?;
    // Component definitions, variant axes/combinations, and whitelist paths.
    components::validate_components(&document.components, &document.tokens)?;
    // Slot references and instance slot fill constraints.
    components::validate_slots_for_document(document)?;
    let releases = document
        .library
        .iter()
        .flat_map(|library| &library.releases);
    let recorded = releases.map(|release| (&release.component_sets, &release.components));
    for (sets, components) in
        std::iter::once((&document.component_sets, &document.components)).chain(recorded)
    {
        if let Some(issue) = component_sets::component_sets_issue(sets, components) {
            return Err(ValidationError::InvalidFormat(issue));
        }
    }
    // A value of an instance may not put a component inside itself; layers of components are
    // checked above.
    for node in manifest.pages.iter().flat_map(|page| &page.nodes) {
        if let (NodeKind::Instance, Some(reference)) = (&node.kind, &node.component_ref)
            && let Some(cycle) = components::swap_cycle_issue(
                reference.as_str(),
                &node.overrides,
                &document.components,
            )
        {
            return Err(ValidationError::InvalidFormat(format!(
                "node {}: {cycle}",
                node.id
            )));
        }
    }
    if let Some(message) = document
        .export_presets
        .as_ref()
        .and_then(export_settings::export_presets_error)
    {
        return Err(ValidationError::InvalidFormat(message));
    }
    if let Some(message) = project_fonts_error(&document.fonts) {
        return Err(ValidationError::InvalidFormat(message));
    }
    if let Some(message) = script_fonts::script_fonts_error(document.script_fonts) {
        return Err(ValidationError::InvalidFormat(message.to_string()));
    }
    if let Some(message) =
        animated_pictures::animated_pictures_error(document.animated_pictures.as_deref())
    {
        return Err(ValidationError::InvalidFormat(message));
    }
    if count_runs(document) > MAX_RUNS_PER_DOCUMENT {
        return Err(ValidationError::InvalidFormat(format!(
            "the texts of a document have at most {MAX_RUNS_PER_DOCUMENT} ranges together"
        )));
    }

    if count_list_items(document) > MAX_LIST_ITEMS_PER_DOCUMENT {
        return Err(ValidationError::InvalidFormat(format!(
            "the texts of a document have at most {MAX_LIST_ITEMS_PER_DOCUMENT} list items together"
        )));
    }

    Ok(json_len)
}

/// Re-check the per-node field rules (geometry, text, surface, links, component reference) for
/// `node_ids` only. For a document that was valid before an edit of node *fields* (not of the
/// parent/child structure, ids, tokens or components) this is equivalent to [`validate_strict`]
/// for those fields and costs O(nodes) instead of a full serialization (K07). A structural edit
/// must still go through [`validate_strict`].
///
/// # Errors
/// Returns the [`ValidationError`] [`validate_strict`] would report for those nodes.
pub fn validate_node_edits<'a>(
    document: &Document,
    node_ids: impl IntoIterator<Item = &'a str>,
) -> Result<()> {
    let wanted: HashSet<&str> = node_ids.into_iter().collect();
    let component_ids: HashSet<&str> = document.components.iter().map(|c| c.id.as_str()).collect();
    for page in &document.manifest.pages {
        if !page.nodes.iter().any(|n| wanted.contains(n.id.as_str())) {
            continue;
        }
        let nodes_by_id: HashMap<&str, &Node> =
            page.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
        for node in page.nodes.iter().filter(|n| wanted.contains(n.id.as_str())) {
            validate_node_fields(node, &nodes_by_id, &component_ids)?;
        }
    }
    Ok(())
}

/// Validate a complete document including strict bidirectional parent/child link
/// symmetry and absence of disconnected orphan nodes.
///
/// # Errors
/// Returns [`ValidationError`] if [`validate`] fails or if parent/child links are
/// asymmetric or any node is unreachable from page roots / component root.
pub fn validate_strict(document: &Document) -> Result<()> {
    validate_strict_sized(document).map(|_| ())
}

/// [`validate_strict`] that also returns the canonical JSON size in bytes (see [`validate_sized`]).
///
/// # Errors
/// Same as [`validate_strict`].
pub fn validate_strict_sized(document: &Document) -> Result<usize> {
    let size = validate_sized(document)?;
    for page in &document.manifest.pages {
        validate_strict_node_graph(&page.nodes, &page.ordered_root_ids)?;
    }
    for component in &document.components {
        validate_strict_node_graph(
            &component.nodes,
            std::slice::from_ref(&component.root_node_id),
        )?;
    }
    Ok(size)
}

pub(crate) fn insert_id(seen: &mut HashSet<String>, id: &Id) -> Result<()> {
    let parsed = Id::parse(id.as_str())?;
    if !seen.insert(parsed.as_str().to_string()) {
        return Err(ValidationError::DuplicateId(parsed));
    }
    Ok(())
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum VisitState {
    Visiting,
    Visited,
}

fn validate_node_graph(nodes: &[Node], roots: &[Id], component_ids: &HashSet<&str>) -> Result<()> {
    let nodes_by_id: HashMap<&str, &Node> = nodes.iter().map(|n| (n.id.as_str(), n)).collect();

    for node in nodes {
        validate_node_fields(node, &nodes_by_id, component_ids)?;
    }

    let mut seen_roots: HashSet<&str> = HashSet::new();
    for root_id in roots {
        Id::parse(root_id.as_str())?;
        if !seen_roots.insert(root_id.as_str()) {
            return Err(ValidationError::AmbiguousParentChild(root_id.clone()));
        }
        if !nodes_by_id.contains_key(root_id.as_str()) {
            return Err(ValidationError::DanglingReference(root_id.clone()));
        }
    }

    let mut reachable: HashSet<&str> = HashSet::new();
    let mut visiting: HashSet<&str> = HashSet::new();
    for root_id in roots {
        walk_reachable_tree(&nodes_by_id, root_id, 0, &mut visiting, &mut reachable)?;
    }

    for root_id in roots {
        if let Some(root_node) = nodes_by_id.get(root_id.as_str())
            && root_node.parent_id.is_some()
        {
            return Err(ValidationError::AmbiguousParentChild(root_id.clone()));
        }
    }

    // Check unreachable subgraphs for cycles in `children` without rejecting
    // multi-parent edges originating from detached nodes (used by M1-03 MoveNode).
    let mut children_state: HashMap<&str, VisitState> = reachable
        .iter()
        .map(|id| (*id, VisitState::Visited))
        .collect();
    for node in nodes {
        if !children_state.contains_key(node.id.as_str()) {
            check_children_cycles(&nodes_by_id, node.id.as_str(), 0, &mut children_state)?;
        }
    }

    // Check all `parent_id` chains for cycles (reachable or detached).
    let mut parent_state: HashMap<&str, VisitState> = HashMap::new();
    for node in nodes {
        if !parent_state.contains_key(node.id.as_str()) {
            check_parent_cycles(&nodes_by_id, node.id.as_str(), &mut parent_state)?;
        }
    }

    Ok(())
}

fn validate_node_fields(
    node: &Node,
    nodes_by_id: &HashMap<&str, &Node>,
    component_ids: &HashSet<&str>,
) -> Result<()> {
    Id::parse(node.id.as_str())?;
    check_geometry(node)?;
    if let Some(text) = &node.text {
        validate_text_body(text)
            .map_err(|msg| ValidationError::InvalidFormat(format!("node {}: {msg}", node.id)))?;
    }
    if let Some(msg) = node
        .overrides
        .values()
        .filter_map(serde_json::Value::as_object)
        .find_map(|text| {
            text_runs::text_value_runs_error(text)
                .or_else(|| text_lists::text_value_lists_error(text))
        })
    {
        return Err(ValidationError::InvalidFormat(format!(
            "node {}: {msg}",
            node.id
        )));
    }
    if let Some(surface) = &node.surface {
        surface::validate_surface(surface, nodes_by_id, node)?;
    }
    paint_fields::validate_paint_fields(node)?;
    if let Some(msg) = icons::icon_record_error(node.icon.as_ref()) {
        return Err(ValidationError::InvalidFormat(format!(
            "node {}: {msg}",
            node.id
        )));
    }
    editor_fields::validate_node_grids(node)?;
    export_settings::validate_node_rows(node)?;
    if let Some(msg) = node
        .element
        .as_ref()
        .and_then(|element| elements::element_error(node.kind, element))
    {
        return Err(ValidationError::InvalidFormat(format!(
            "node {}: {msg}",
            node.id
        )));
    }
    if let Some(msg) = node
        .link
        .as_ref()
        .and_then(|link| links::layer_link_error(link))
    {
        return Err(ValidationError::InvalidFormat(format!(
            "node {}: {msg}",
            node.id
        )));
    }
    if let Some(msg) = node
        .accessibility
        .as_ref()
        .and_then(|record| reading::accessibility_error(node.kind, record))
    {
        return Err(ValidationError::InvalidFormat(format!(
            "node {}: {msg}",
            node.id
        )));
    }
    if let Some(msg) = shapes::shape_error(node.shape.as_ref(), node.kind, node.surface.as_ref()) {
        return Err(ValidationError::InvalidFormat(format!(
            "node {}: {msg}",
            node.id
        )));
    }
    placement::validate_placement(node)?;
    if let Some(order) = node.stack_order
        && !(-99..=99).contains(&order)
    {
        return Err(ValidationError::InvalidDimension(
            node.id.clone(),
            format!("stack_order {order} is out of range -99..=99"),
        ));
    }
    grid_span::validate_grid_span(node)?;
    layout_item::validate_align_self(node)?;
    layout_item::validate_margin(node)?;
    layout_item::validate_keeps_space(node)?;
    layout_item::validate_size_rel(node)?;
    own_size::validate_own_size(node)?;
    grid_place::validate_grid_cell(node)?;
    width_overrides::validate_width_override_shape(node)?;
    // The values of an override pass the same checks as the base values they replace.
    for entry in &node.width_overrides {
        let mut effective = node.clone();
        effective.width_overrides = Vec::new();
        entry.set.apply(&mut effective);
        validate_node_fields(&effective, nodes_by_id, component_ids)?;
    }

    if let Some(pid) = &node.parent_id {
        Id::parse(pid.as_str())?;
        if pid == &node.id {
            return Err(ValidationError::HierarchyCycle);
        }
        if !nodes_by_id.contains_key(pid.as_str()) {
            return Err(ValidationError::DanglingReference(pid.clone()));
        }
    }

    let mut seen_children: HashSet<&str> = HashSet::new();
    for child in &node.children {
        Id::parse(child.as_str())?;
        if child == &node.id {
            return Err(ValidationError::HierarchyCycle);
        }
        if !nodes_by_id.contains_key(child.as_str()) {
            return Err(ValidationError::DanglingReference(child.clone()));
        }
        if !seen_children.insert(child.as_str()) {
            return Err(ValidationError::AmbiguousParentChild(child.clone()));
        }
    }

    if let Some(comp_id) = &node.component_ref {
        Id::parse(comp_id.as_str())?;
        if !component_ids.contains(comp_id.as_str()) {
            return Err(ValidationError::DanglingReference(comp_id.clone()));
        }
    }

    Ok(())
}

fn walk_reachable_tree<'a>(
    nodes_by_id: &HashMap<&'a str, &'a Node>,
    id: &Id,
    depth: usize,
    visiting: &mut HashSet<&'a str>,
    reachable: &mut HashSet<&'a str>,
) -> Result<()> {
    if depth > MAX_NODE_DEPTH {
        return Err(ValidationError::DepthExceeded(depth));
    }
    let (&key, &node) = nodes_by_id
        .get_key_value(id.as_str())
        .ok_or_else(|| ValidationError::DanglingReference(id.clone()))?;
    if visiting.contains(key) {
        return Err(ValidationError::HierarchyCycle);
    }
    if !reachable.insert(key) {
        return Err(ValidationError::AmbiguousParentChild(id.clone()));
    }
    visiting.insert(key);
    for child in &node.children {
        walk_reachable_tree(nodes_by_id, child, depth + 1, visiting, reachable)?;
    }
    visiting.remove(key);
    Ok(())
}

fn check_children_cycles<'a>(
    nodes_by_id: &HashMap<&'a str, &'a Node>,
    id: &'a str,
    depth: usize,
    state: &mut HashMap<&'a str, VisitState>,
) -> Result<()> {
    if depth > MAX_NODE_DEPTH {
        return Err(ValidationError::DepthExceeded(depth));
    }
    match state.get(id) {
        Some(VisitState::Visiting) => return Err(ValidationError::HierarchyCycle),
        Some(VisitState::Visited) => return Ok(()),
        None => {}
    }
    state.insert(id, VisitState::Visiting);
    if let Some(node) = nodes_by_id.get(id) {
        for child in &node.children {
            check_children_cycles(nodes_by_id, child.as_str(), depth + 1, state)?;
        }
    }
    state.insert(id, VisitState::Visited);
    Ok(())
}

fn check_parent_cycles<'a>(
    nodes_by_id: &HashMap<&'a str, &'a Node>,
    start_id: &'a str,
    state: &mut HashMap<&'a str, VisitState>,
) -> Result<()> {
    let mut current = Some(start_id);
    let mut chain: Vec<&'a str> = Vec::new();
    while let Some(id) = current {
        match state.get(id) {
            Some(VisitState::Visiting) => return Err(ValidationError::HierarchyCycle),
            Some(VisitState::Visited) => break,
            None => {}
        }
        state.insert(id, VisitState::Visiting);
        chain.push(id);
        current = nodes_by_id
            .get(id)
            .and_then(|n| n.parent_id.as_ref())
            .map(Id::as_str);
    }
    for id in chain {
        state.insert(id, VisitState::Visited);
    }
    Ok(())
}

fn validate_strict_node_graph(nodes: &[Node], roots: &[Id]) -> Result<()> {
    let nodes_by_id: HashMap<&str, &Node> = nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let mut child_to_parent: HashMap<&str, &str> = HashMap::new();
    for node in nodes {
        for child in &node.children {
            if child_to_parent
                .insert(child.as_str(), node.id.as_str())
                .is_some()
            {
                return Err(ValidationError::AmbiguousParentChild(child.clone()));
            }
            let child_node = nodes_by_id
                .get(child.as_str())
                .ok_or_else(|| ValidationError::DanglingReference(child.clone()))?;
            if child_node.parent_id.as_ref() != Some(&node.id) {
                return Err(ValidationError::AmbiguousParentChild(child.clone()));
            }
        }
    }
    let root_set: HashSet<&str> = roots.iter().map(Id::as_str).collect();
    for node in nodes {
        match &node.parent_id {
            Some(pid) => {
                if child_to_parent.get(node.id.as_str()).copied() != Some(pid.as_str()) {
                    return Err(ValidationError::AmbiguousParentChild(node.id.clone()));
                }
            }
            None => {
                if !root_set.contains(node.id.as_str()) {
                    return Err(ValidationError::AmbiguousParentChild(node.id.clone()));
                }
            }
        }
    }
    Ok(())
}

fn check_flow_scalars(
    node_id: &Id,
    gap: f32,
    row_gap: Option<f32>,
    padding: &Padding,
    columns: Option<u32>,
) -> Result<()> {
    // Gaps go to -1000 (`layout.space.1`); a grid refuses a negative one.
    let check_gap = |label: &str, v: f32| -> Result<()> {
        if !v.is_finite() {
            return Err(ValidationError::NonFiniteGeometry(node_id.clone()));
        }
        if columns.is_some() && v < 0.0 {
            return Err(ValidationError::InvalidDimension(
                node_id.clone(),
                format!("{label} cannot be negative in a grid"),
            ));
        }
        if v < -1000.0 || v.abs() > MAX_COORDINATE {
            return Err(ValidationError::InvalidDimension(
                node_id.clone(),
                format!("{label} is out of range"),
            ));
        }
        Ok(())
    };
    check_gap("layout.gap", gap)?;
    if let Some(row_gap) = row_gap {
        check_gap("layout.row_gap", row_gap)?;
    }
    check_scalar_bound(node_id, "layout.padding.top", padding.top, true)?;
    check_scalar_bound(node_id, "layout.padding.right", padding.right, true)?;
    check_scalar_bound(node_id, "layout.padding.bottom", padding.bottom, true)?;
    check_scalar_bound(node_id, "layout.padding.left", padding.left, true)?;
    if let Some(columns) = columns
        && !(1..=MAX_GRID_COLUMNS).contains(&columns)
    {
        return Err(ValidationError::InvalidDimension(
            node_id.clone(),
            format!("layout.columns must be 1..={MAX_GRID_COLUMNS}"),
        ));
    }
    Ok(())
}

fn check_scalar_bound(node_id: &Id, label: &str, v: f32, non_negative: bool) -> Result<()> {
    if !v.is_finite() {
        return Err(ValidationError::NonFiniteGeometry(node_id.clone()));
    }
    if non_negative && v < 0.0 {
        return Err(ValidationError::InvalidDimension(
            node_id.clone(),
            label.to_string(),
        ));
    }
    if v.abs() > MAX_COORDINATE {
        return Err(ValidationError::InvalidDimension(
            node_id.clone(),
            format!("{label} exceeds bound"),
        ));
    }
    Ok(())
}

fn check_geometry(node: &Node) -> Result<()> {
    let g = &node.geometry;
    check_scalar_bound(&node.id, "x", g.x, false)?;
    check_scalar_bound(&node.id, "y", g.y, false)?;
    check_scalar_bound(&node.id, "width", g.width, true)?;
    check_scalar_bound(&node.id, "height", g.height, true)?;
    check_scalar_bound(&node.id, "rotation", g.rotation, false)?;

    for (label, v) in [
        ("min_x", node.min.0),
        ("min_y", node.min.1),
        ("max_x", node.max.0),
        ("max_y", node.max.1),
    ] {
        check_scalar_bound(&node.id, label, v, true)?;
    }
    if node.min.0 > node.max.0 || node.min.1 > node.max.1 {
        return Err(ValidationError::InvalidDimension(
            node.id.clone(),
            "min exceeds max".to_string(),
        ));
    }

    match &node.layout {
        Layout::None => {}
        Layout::Row { gap, padding, .. } | Layout::Column { gap, padding, .. } => {
            check_flow_scalars(&node.id, *gap, None, padding, None)?;
        }
        Layout::Wrap {
            gap,
            row_gap,
            padding,
            ..
        } => {
            check_flow_scalars(&node.id, *gap, Some(*row_gap), padding, None)?;
        }
        Layout::Grid {
            columns,
            gap,
            row_gap,
            padding,
            ..
        } => {
            check_flow_scalars(&node.id, *gap, Some(*row_gap), padding, Some(*columns))?;
            grid_tracks::validate_grid_tracks(&node.id, &node.layout)?;
        }
    }
    Ok(())
}

// check_alias_acyclic moved to tokens.rs

/// Serialize document to canonical JSON.
///
/// The byte contract sorts object keys by UTF-16 code units and keeps array order.
/// There is no insignificant whitespace. Integer fields stay integers. Float fields
/// keep serde's float spelling, including a fraction on whole values, so a later
/// parse does not change the JSON number type. String escapes match JSON.
/// This is the document half of the snapshot hash described in
/// `docs/native-engine/DOCUMENT-COMMANDS.md` (sorted map keys, semantic array order).
///
/// # Errors
/// Returns [`ValidationError::InvalidFormat`] if serialization fails.
pub fn to_json(document: &Document) -> Result<String> {
    let mut value = serde_json::to_value(document)
        .map_err(|e| ValidationError::InvalidFormat(e.to_string()))?;
    let features = gated_features(document);
    if let Some(manifest) = value
        .get_mut("manifest")
        .and_then(|item| item.as_object_mut())
        && !features.is_empty()
    {
        manifest.insert("required_features".into(), features.into());
    }
    Ok(canonical_json_value(&value))
}

/// `layout.*`, `prototype.2`, `prototype.3`, `text.paragraph.1` and `text.weight.1` entries of
/// `manifest.required_features`, sorted. Derived from the content on every
/// write (never stored in [`Manifest`]) so a build without the feature refuses the document
/// instead of dropping the fields. Mirrors `computeRequiredFeatures` in the TypeScript core.
fn gated_features(document: &Document) -> Vec<&'static str> {
    let nodes = || {
        document
            .manifest
            .pages
            .iter()
            .flat_map(|page| page.nodes.iter())
            .chain(document.components.iter().flat_map(|c| c.nodes.iter()))
    };
    let sets = || nodes().flat_map(|node| node.width_overrides.iter().map(|o| &o.set));
    let mut features = Vec::new();
    if distribution::uses_distribution(document) {
        features.push(LAYOUT_DISTRIBUTE_FEATURE);
    }
    if nodes().any(|node| layout_item::node_uses_layout_item(node)) {
        features.push(layout_item::LAYOUT_ITEM_FEATURE);
    }
    if layout_space::uses_space(document) {
        features.push(LAYOUT_SPACE_FEATURE);
    }
    if layout_order::uses_order(document) {
        features.push(LAYOUT_ORDER_FEATURE);
    }
    if nodes().any(|node| !grid_span::is_single_column(&node.grid_span))
        || sets().any(|set| {
            set.grid_span
                .flatten()
                .is_some_and(|span| span.columns != 1)
        })
    {
        features.push("layout.grid-span.1");
    }
    if nodes().any(|node| !grid_place::is_unused(&node.grid_cell))
        || sets().any(|set| !grid_place::is_unused(&set.grid_cell.flatten()))
    {
        features.push(grid_place::GRID_PLACE_FEATURE);
    }
    if nodes().any(|node| node.placement.is_some())
        || sets().any(|set| set.placement.flatten().is_some())
    {
        features.push("layout.out-of-flow.1");
    }
    if !document.manifest.breakpoints.is_empty()
        || nodes().any(|node| !node.width_overrides.is_empty())
    {
        features.push("layout.width-overrides.1");
    }
    if sets().any(|set| set.text_values().is_some()) {
        features.push("layout.width-text.1");
    }
    let links = || {
        document
            .manifest
            .pages
            .iter()
            .filter_map(|page| page.prototype.as_ref())
            .flat_map(|prototype| prototype.links.iter())
    };
    use prototype::PrototypeAction::{CloseOverlay, OpenOverlay, SetVariant};
    if links().any(|link| {
        matches!(link.action, Some(OpenOverlay | CloseOverlay)) || link.overlay.is_some()
    }) {
        features.push("prototype.2");
    }
    if links().any(|link| {
        link.action == Some(SetVariant)
            || link.variant_change.is_some()
            || link.transition.is_some()
    }) {
        features.push("prototype.3");
    }
    if text_paragraph::uses_text_paragraph(document) {
        features.push(TEXT_PARAGRAPH_FEATURE);
    }
    if text_weight::uses_text_weight(document) {
        features.push(TEXT_WEIGHT_FEATURE);
    }
    features.extend(added_features::features_of(
        document,
        added_features::ADDED_FEATURES,
    ));
    features.sort_unstable();
    features
}

/// Canonical JSON of the semantic snapshot.
///
/// Same bytes as [`to_json`], except `manifest.created_at` and `manifest.updated_at`
/// are omitted. Those fields are host metadata and are not part of the semantic
/// content hash (`docs/native-engine/DOCUMENT-COMMANDS.md`).
///
/// # Errors
/// Returns [`ValidationError::InvalidFormat`] if serialization fails.
pub fn semantic_snapshot_json(document: &Document) -> Result<String> {
    let mut value = serde_json::to_value(document)
        .map_err(|e| ValidationError::InvalidFormat(e.to_string()))?;
    if let Some(manifest) = value
        .get_mut("manifest")
        .and_then(|item| item.as_object_mut())
    {
        manifest.remove("created_at");
        manifest.remove("updated_at");
    }
    Ok(canonical_json_value(&value))
}

fn canonical_json_value(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::Null => "null".to_string(),
        serde_json::Value::Bool(flag) => {
            if *flag {
                "true".to_string()
            } else {
                "false".to_string()
            }
        }
        serde_json::Value::Number(number) => canonical_json_number(number),
        serde_json::Value::String(text) => {
            serde_json::to_string(text).unwrap_or_else(|_| "\"\"".to_string())
        }
        serde_json::Value::Array(items) => {
            let mut out = String::from("[");
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                out.push_str(&canonical_json_value(item));
            }
            out.push(']');
            out
        }
        serde_json::Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort_by(|left, right| utf16_code_units(left).cmp(&utf16_code_units(right)));
            let mut out = String::from("{");
            for (index, key) in keys.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                out.push_str(&serde_json::to_string(key).unwrap_or_else(|_| "\"\"".to_string()));
                out.push(':');
                out.push_str(&canonical_json_value(&map[*key]));
            }
            out.push('}');
            out
        }
    }
}

fn utf16_code_units(text: &str) -> Vec<u16> {
    text.encode_utf16().collect()
}

fn canonical_json_number(number: &serde_json::Number) -> String {
    // Floats stay floats. `16.0` must not become `16`, or token JSON values change
    // type on the next parse and a document roundtrip is no longer equal.
    if number.is_f64() {
        let finite = number.as_f64().is_some_and(f64::is_finite);
        if !finite {
            return "null".to_string();
        }
        return number.to_string();
    }
    if let Some(value) = number.as_i64() {
        return value.to_string();
    }
    if let Some(value) = number.as_u64() {
        return value.to_string();
    }
    number.to_string()
}

/// Deserialize document from canonical JSON, enforcing [`MAX_DOCUMENT_BYTES`] before allocation.
///
/// # Errors
/// Returns [`ValidationError::Oversized`] if input exceeds [`MAX_DOCUMENT_BYTES`], or
/// [`ValidationError::InvalidFormat`] if JSON syntax or types are invalid.
pub fn from_json(s: &str) -> Result<Document> {
    if s.len() > MAX_DOCUMENT_BYTES {
        return Err(ValidationError::Oversized(s.len()));
    }
    refuse_unknown_features(s)?;
    let invalid = |e: serde_json::Error| ValidationError::InvalidFormat(e.to_string());
    let mut document: Document = match serde_json::from_str(s) {
        Ok(document) => document,
        Err(error) => {
            let mut raw: serde_json::Value = serde_json::from_str(s).map_err(invalid)?;
            if !component_description::strip_wrong_kinds(&mut raw) {
                return Err(invalid(error));
            }
            serde_json::from_value(raw).map_err(invalid)?
        }
    };
    component_description::drop_foreign_words(&mut document);
    Ok(document)
}

fn refuse_language(language: Option<&str>) -> std::result::Result<(), ValidationError> {
    match language.and_then(reading::language_error) {
        Some(msg) => Err(ValidationError::InvalidFormat(msg)),
        None => Ok(()),
    }
}

/// Every feature this build knows; the same list as `SUPPORTED_FORMAT_FEATURES` in the
/// TypeScript core.
pub const SUPPORTED_FORMAT_FEATURES: &[&str] = &[
    "document.format.1",
    "text.body",
    "tokens.modes",
    "components.variants",
    "components.properties",
    "components.slots",
    // Slots with an id (0.3.5).
    slots::COMPONENT_SLOTS_2_FEATURE,
    "paint.corners",
    "paint.fills",
    "paint.gradients",
    "paint.angular",
    "paint.strokes",
    "paint.shadows",
    "paint.blur",
    "paint.blend",
    "paint.masks",
    "paint.boolean",
    "paint.curves",
    "paint.network",
    "paint.image-adjust",
    "paint.image-scale",
    "text.composition",
    "brief.1",
    "brief.state-exceptions",
    "prototype.1",
    "prototype.2",
    "prototype.3",
    "document.quality-reviews",
    "layout.out-of-flow.1",
    "layout.grid-span.1",
    "layout.distribute.1",
    "layout.item.1",
    "layout.space.1",
    "layout.order.1",
    "layout.width-overrides.1",
    "layout.width-text.1",
    "text.paragraph.1",
    "text.weight.1",
    "text.spacing.1",
    "paint.opacity.1",
    "fonts.project.1",
    "text.runs.1",
    "text.paragraph.2",
    "text.lists.1",
    "paint.strokes.2",
    "paint.clip.1",
    "paint.on-content.1",
    "page.canvas.1",
    "paint.on-content.2",
    "paint.blend.2",
    "paint.effects.2",
    "icons.1",
    "tokens.types.1",
    "tokens.bindings.2",
    "tokens.library.1",
    "tokens.types.2",
    "tokens.bindings.3",
    "tokens.modes.2",
    "tokens.bindings.4",
    "styles.saved.1",
    "styles.corners.1",
    "components.properties.2",
    "components.sets.1",
    "components.overrides.2",
    "components.follow.1",
    // Own size (0.3.6): `own_size` on an instance.
    own_size::OWN_SIZE_FEATURE,
    "components.description.1",
    "components.states.1",
    "components.width-variant.1",
    "text.emoji.1",
    "text.cjk.1",
    "text.cjk.2",
    "export.settings.1",
    "images.animated.1",
    "guides.1",
    grid_tracks::GRID_TRACKS_FEATURE,
    grid_place::GRID_PLACE_FEATURE,
    "export.elements.1",
    "export.reading.1",
    "shapes.1",
    path_box::PATH_BOX_FEATURE,
    "links.site.1",
    "site.search.1",
    "site.files.1",
];

/// Refuse a document that declares a feature this build does not have, instead of dropping what
/// it cannot read.
fn refuse_unknown_features(raw_json: &str) -> Result<()> {
    #[derive(Deserialize)]
    struct Declared {
        manifest: DeclaredManifest,
    }
    #[derive(Deserialize)]
    struct DeclaredManifest {
        #[serde(default)]
        required_features: Vec<String>,
    }
    if !raw_json.contains("\"required_features\"") {
        return Ok(());
    }
    // Anything else that is wrong with the file is reported by the parse that follows.
    let Ok(declared) = serde_json::from_str::<Declared>(raw_json) else {
        return Ok(());
    };
    let unknown: Vec<String> = declared
        .manifest
        .required_features
        .into_iter()
        .filter(|feature| !SUPPORTED_FORMAT_FEATURES.contains(&feature.as_str()))
        .collect();
    if unknown.is_empty() {
        return Ok(());
    }
    Err(ValidationError::InvalidFormat(format!(
        "this document needs a newer version of the engine: {}",
        unknown.join(", ")
    )))
}

/// Parse JSON and validate the resulting document with [`validate_strict`].
///
/// # Errors
/// Returns [`ValidationError`] on size overflow, invalid JSON/types, unsupported version, or
/// violated document invariants, including asymmetric parent/child links and orphan nodes.
pub fn parse_and_validate_json(s: &str) -> Result<Document> {
    let doc = from_json(s)?;
    validate_strict(&doc)?;
    Ok(doc)
}

/// Migrate raw JSON from a supported legacy version (`0`) to [`FORMAT_VERSION`], retaining an
/// exact pre-migration backup string and [`validate_strict`] on the migrated result.
///
/// # Errors
/// Returns [`ValidationError::Oversized`], [`ValidationError::InvalidFormat`],
/// [`ValidationError::UnsupportedVersion`], or any invariant error from [`validate_strict`].
pub fn migrate_json(raw_json: &str) -> Result<MigrationResult> {
    if raw_json.len() > MAX_DOCUMENT_BYTES {
        return Err(ValidationError::Oversized(raw_json.len()));
    }
    refuse_unknown_features(raw_json)?;
    let mut value: serde_json::Value = serde_json::from_str(raw_json)
        .map_err(|e| ValidationError::InvalidFormat(e.to_string()))?;

    let version_raw = value
        .get("manifest")
        .and_then(|m| m.get("format_version"))
        .and_then(serde_json::Value::as_u64)
        .ok_or_else(|| {
            ValidationError::InvalidFormat("missing or invalid manifest.format_version".to_string())
        })?;
    let version = u32::try_from(version_raw).map_err(|_| {
        ValidationError::InvalidFormat("format_version out of u32 range".to_string())
    })?;

    match version {
        FORMAT_VERSION => {
            let document: Document = serde_json::from_value(value)
                .map_err(|e| ValidationError::InvalidFormat(e.to_string()))?;
            validate_strict(&document)?;
            Ok(MigrationResult {
                document,
                migrated: false,
                backup_json: None,
            })
        }
        0 => {
            let backup_json = Some(raw_json.to_string());
            normalize_v0_value(&mut value)?;
            let document: Document = serde_json::from_value(value)
                .map_err(|e| ValidationError::InvalidFormat(e.to_string()))?;
            validate_strict(&document)?;
            Ok(MigrationResult {
                document,
                migrated: true,
                backup_json,
            })
        }
        other => Err(ValidationError::UnsupportedVersion(other)),
    }
}

/// Migrate an in-memory [`Document`] if it uses legacy version `0`, retaining a JSON backup.
///
/// # Errors
/// Returns [`ValidationError::UnsupportedVersion`] for unknown versions or any validation error.
pub fn migrate_document(document: &Document) -> Result<MigrationResult> {
    let raw = to_json(document)?;
    migrate_json(&raw)
}

/// Repair a legacy graph with [`LegacyRepairChoices::default`].
///
/// Old `MoveNode` wrote only `parent_id` and left `children` / `ordered_root_ids` stale.
/// When a node has exactly one such stale listing and `parent_id` names a different existing
/// parent, this follows `parent_id`. Old page `DeleteNode` left the node in `page.nodes`
/// with its `parent_id` after removing it from every children list and from roots; a missing
/// children link has the same shape, so the default refuses it and does not rewrite bytes.
/// `parent_id == null` while a children listing remains is the same kind of tie (move to root
/// versus adopt the listing) and is also refused until [`repair_legacy_json_with_choices`].
///
/// A string backup is the exact input. Structural conflicts, cycles, orphans, and dangling
/// references are not guessed.
///
/// # Errors
/// Returns [`ValidationError`] if the payload is oversized, malformed, uses an unsupported
/// version, or the graph does not identify a single history under the default choices.
pub fn repair_legacy_json(raw_json: &str) -> Result<LegacyRepairReport> {
    repair_legacy_json_with_choices(raw_json, LegacyRepairChoices::default())
}

/// Like [`repair_legacy_json`], selecting an explicit draft where the bytes are ambiguous.
///
/// `detached_page_node: Reattach` keeps a detached page node by linking `parent_id`.
/// `Drop` removes that node; the backup still contains it. `null_parent_listing: PromoteToRoot`
/// treats a null `parent_id` as old `MoveNode` to the root. `AdoptListing` copies the children
/// parent into `parent_id`. Refusal leaves the caller's bytes unchanged.
///
/// # Errors
/// Returns [`ValidationError::LegacyGraphDiagnosis`] when the selected choices still do not
/// determine a strict document, including an explicit drop that would discard a parent another
/// kept node still needs.
pub fn repair_legacy_json_with_choices(
    raw_json: &str,
    choices: LegacyRepairChoices,
) -> Result<LegacyRepairReport> {
    if raw_json.len() > MAX_DOCUMENT_BYTES {
        return Err(ValidationError::Oversized(raw_json.len()));
    }
    refuse_unknown_features(raw_json)?;
    let mut value: serde_json::Value = serde_json::from_str(raw_json)
        .map_err(|e| ValidationError::InvalidFormat(e.to_string()))?;

    let version_raw = value
        .get("manifest")
        .and_then(|m| m.get("format_version"))
        .and_then(serde_json::Value::as_u64)
        .ok_or_else(|| {
            ValidationError::InvalidFormat("missing or invalid manifest.format_version".to_string())
        })?;
    let version = u32::try_from(version_raw).map_err(|_| {
        ValidationError::InvalidFormat("format_version out of u32 range".to_string())
    })?;

    let mut migrated_v0 = false;
    let mut actions: Vec<String> = Vec::new();
    match version {
        FORMAT_VERSION => {}
        0 => {
            normalize_v0_value(&mut value)?;
            migrated_v0 = true;
            actions.push("migrated format_version 0 -> 1".to_string());
        }
        other => return Err(ValidationError::UnsupportedVersion(other)),
    }

    let mut document: Document =
        serde_json::from_value(value).map_err(|e| ValidationError::InvalidFormat(e.to_string()))?;

    if validate_strict(&document).is_ok() {
        return Ok(LegacyRepairReport {
            document,
            repaired: false,
            migrated_v0,
            backup_json: if migrated_v0 {
                Some(raw_json.to_string())
            } else {
                None
            },
            actions,
        });
    }

    let repaired = repair_unambiguous_document_graph(&mut document, &mut actions, choices)?;
    if repaired && !migrated_v0 {
        let next_rev = document.manifest.revision.checked_add(1).ok_or_else(|| {
            ValidationError::InvalidFormat("manifest.revision overflow".to_string())
        })?;
        document.manifest.revision = next_rev;
    }

    validate_strict(&document)?;

    Ok(LegacyRepairReport {
        document,
        repaired,
        migrated_v0,
        backup_json: if repaired || migrated_v0 {
            Some(raw_json.to_string())
        } else {
            None
        },
        actions,
    })
}

/// Explicitly repair an in-memory [`Document`] with [`LegacyRepairChoices::default`].
///
/// The backup is canonical JSON of this value, not a previous file's bytes. Pass the original
/// string to [`repair_legacy_json`] when those bytes must be kept verbatim.
///
/// # Errors
/// Returns [`ValidationError`] if the document uses an unsupported version or the default
/// choices cannot identify a single history.
pub fn repair_legacy_document(document: &Document) -> Result<LegacyRepairReport> {
    repair_legacy_document_with_choices(document, LegacyRepairChoices::default())
}

/// Like [`repair_legacy_document`] with an explicit ambiguous-history draft.
///
/// # Errors
/// See [`repair_legacy_json_with_choices`].
pub fn repair_legacy_document_with_choices(
    document: &Document,
    choices: LegacyRepairChoices,
) -> Result<LegacyRepairReport> {
    let raw = to_json(document)?;
    repair_legacy_json_with_choices(&raw, choices)
}

fn repair_unambiguous_document_graph(
    document: &mut Document,
    actions: &mut Vec<String>,
    choices: LegacyRepairChoices,
) -> Result<bool> {
    if document.manifest.format_version != FORMAT_VERSION {
        return Err(ValidationError::UnsupportedVersion(
            document.manifest.format_version,
        ));
    }
    let json = to_json(document)?;
    if json.len() > MAX_DOCUMENT_BYTES {
        return Err(ValidationError::Oversized(json.len()));
    }

    let mut seen_ids: HashSet<String> = HashSet::new();
    insert_id(&mut seen_ids, &document.manifest.document_id)?;
    insert_id(&mut seen_ids, &document.manifest.project_id)?;
    for page in &document.manifest.pages {
        insert_id(&mut seen_ids, &page.id)?;
        for node in &page.nodes {
            insert_id(&mut seen_ids, &node.id)?;
        }
    }
    for token in &document.tokens {
        insert_id(&mut seen_ids, &token.id)?;
    }
    for collection in &document.token_collections {
        insert_id(&mut seen_ids, &collection.id)?;
    }
    for style in &document.styles {
        insert_id(&mut seen_ids, &style.id)?;
    }
    for set in &document.component_sets {
        insert_id(&mut seen_ids, &set.id)?;
    }
    let mut component_ids: HashSet<String> = HashSet::new();
    for component in &document.components {
        insert_id(&mut seen_ids, &component.id)?;
        component_ids.insert(component.id.as_str().to_string());
        for node in &component.nodes {
            insert_id(&mut seen_ids, &node.id)?;
        }
    }
    let component_id_refs: HashSet<&str> = component_ids.iter().map(String::as_str).collect();

    tokens::validate_tokens(
        &document.tokens,
        &document.manifest.pages,
        &document.components,
    )?;

    let mut repaired = false;
    for page in &mut document.manifest.pages {
        if repair_unambiguous_node_graph(
            &mut page.nodes,
            &mut page.ordered_root_ids,
            &component_id_refs,
            actions,
            GraphScope::Page,
            choices,
        )? {
            repaired = true;
        }
    }
    for component in &mut document.components {
        let root_before = component.root_node_id.clone();
        let mut roots = vec![root_before.clone()];
        if repair_unambiguous_node_graph(
            &mut component.nodes,
            &mut roots,
            &component_id_refs,
            actions,
            GraphScope::Component,
            choices,
        )? {
            repaired = true;
        }
        if roots.len() != 1 || roots[0] != root_before {
            return Err(ValidationError::LegacyGraphDiagnosis(
                "component root list changed; refusing to invent a component root".to_string(),
            ));
        }
    }

    Ok(repaired)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum GraphScope {
    Page,
    Component,
}

enum RepairPlan {
    MoveChild {
        from: Id,
        to: Id,
        child: Id,
    },
    MoveFromRoot {
        to: Id,
        child: Id,
    },
    PromoteToRoot {
        from: Id,
        child: Id,
    },
    AdoptListing {
        parent: Id,
        child: Id,
    },
    Reattach {
        parent: Id,
        child: Id,
        component: bool,
    },
    Drop {
        child: Id,
    },
}

fn legacy_diagnosis(message: String) -> ValidationError {
    ValidationError::LegacyGraphDiagnosis(message)
}

fn repair_unambiguous_node_graph(
    nodes: &mut Vec<Node>,
    roots: &mut Vec<Id>,
    component_ids: &HashSet<&str>,
    actions: &mut Vec<String>,
    scope: GraphScope,
    choices: LegacyRepairChoices,
) -> Result<bool> {
    {
        let nodes_by_id: HashMap<&str, &Node> = nodes.iter().map(|n| (n.id.as_str(), n)).collect();
        for node in nodes.iter() {
            validate_node_fields(node, &nodes_by_id, component_ids)?;
        }

        let mut seen_roots: HashSet<&str> = HashSet::new();
        for root_id in roots.iter() {
            Id::parse(root_id.as_str())?;
            if !seen_roots.insert(root_id.as_str()) {
                return Err(ValidationError::AmbiguousParentChild(root_id.clone()));
            }
            if !nodes_by_id.contains_key(root_id.as_str()) {
                return Err(ValidationError::DanglingReference(root_id.clone()));
            }
        }

        let mut children_state: HashMap<&str, VisitState> = HashMap::new();
        for node in nodes.iter() {
            if !children_state.contains_key(node.id.as_str()) {
                check_children_cycles(&nodes_by_id, node.id.as_str(), 0, &mut children_state)?;
            }
        }
        let mut parent_state: HashMap<&str, VisitState> = HashMap::new();
        for node in nodes.iter() {
            if !parent_state.contains_key(node.id.as_str()) {
                check_parent_cycles(&nodes_by_id, node.id.as_str(), &mut parent_state)?;
            }
        }
    }

    let plans = classify_legacy_repairs(nodes, roots, scope, choices)?;
    if plans.is_empty() {
        return Ok(false);
    }
    apply_repair_plans(nodes, roots, &plans, actions);
    Ok(true)
}

#[allow(clippy::too_many_lines)]
fn classify_legacy_repairs(
    nodes: &[Node],
    roots: &[Id],
    scope: GraphScope,
    choices: LegacyRepairChoices,
) -> Result<Vec<RepairPlan>> {
    let root_set: HashSet<String> = roots.iter().map(|r| r.as_str().to_string()).collect();
    let mut child_claims: HashMap<String, Vec<Id>> = HashMap::new();
    for node in nodes {
        for child in &node.children {
            child_claims
                .entry(child.as_str().to_string())
                .or_default()
                .push(node.id.clone());
        }
    }

    for (child_id, parents) in &child_claims {
        if parents.len() > 1 {
            return Err(ValidationError::AmbiguousParentChild(Id::parse(child_id)?));
        }
    }

    for root_id in roots {
        if child_claims.contains_key(root_id.as_str()) {
            return Err(ValidationError::AmbiguousParentChild(root_id.clone()));
        }
    }

    let mut plans = Vec::new();
    for node in nodes {
        let claims = child_claims.get(node.id.as_str());
        let listed = claims.and_then(|parents| parents.first());
        let is_root = root_set.contains(node.id.as_str());
        match (&node.parent_id, listed, is_root) {
            (None, None, true) => {}
            (Some(parent_id), Some(listed_under), false) if listed_under == parent_id => {}
            (Some(parent_id), Some(listed_under), false) => {
                plans.push(RepairPlan::MoveChild {
                    from: listed_under.clone(),
                    to: parent_id.clone(),
                    child: node.id.clone(),
                });
            }
            (Some(parent_id), None, true) => {
                if scope == GraphScope::Component {
                    return Err(legacy_diagnosis(format!(
                        "Legacy graph diagnosis for node {}: component root has parent_id={}. Old MoveNode wrote parent_id without a replacement root; refusing to invent one, so the bytes stay unchanged.",
                        node.id, parent_id
                    )));
                }
                plans.push(RepairPlan::MoveFromRoot {
                    to: parent_id.clone(),
                    child: node.id.clone(),
                });
            }
            (None, Some(listed_under), false) => match choices.null_parent_listing {
                NullParentListingChoice::Refuse => {
                    return Err(legacy_diagnosis(format!(
                        "Legacy graph diagnosis for node {}: parent_id is null while the node is still listed under {}. Old MoveNode to root wrote only parent_id and left the children entry; a children link without parent_id looks the same. Refusing to rewrite bytes. Pass null_parent_listing promote_to_root or adopt_listing.",
                        node.id, listed_under
                    )));
                }
                NullParentListingChoice::PromoteToRoot => {
                    if scope == GraphScope::Component {
                        return Err(legacy_diagnosis(format!(
                            "Legacy graph diagnosis for node {}: promote_to_root would invent a second component root. Bytes stay unchanged.",
                            node.id
                        )));
                    }
                    plans.push(RepairPlan::PromoteToRoot {
                        from: listed_under.clone(),
                        child: node.id.clone(),
                    });
                }
                NullParentListingChoice::AdoptListing => {
                    plans.push(RepairPlan::AdoptListing {
                        parent: listed_under.clone(),
                        child: node.id.clone(),
                    });
                }
            },
            (Some(parent_id), None, false) => {
                if scope == GraphScope::Component {
                    plans.push(RepairPlan::Reattach {
                        parent: parent_id.clone(),
                        child: node.id.clone(),
                        component: true,
                    });
                } else {
                    match choices.detached_page_node {
                        DetachedPageNodeChoice::Refuse => {
                            return Err(legacy_diagnosis(format!(
                                "Legacy graph diagnosis for node {}: page node has parent_id={parent_id} but is absent from children and roots. Old DeleteNode left deleted page nodes in this shape, and a missing children link looks the same. Refusing to rewrite bytes. Pass detached_page_node reattach to keep the node linked, or drop to remove it while retaining the backup.",
                                node.id
                            )));
                        }
                        DetachedPageNodeChoice::Reattach => {
                            plans.push(RepairPlan::Reattach {
                                parent: parent_id.clone(),
                                child: node.id.clone(),
                                component: false,
                            });
                        }
                        DetachedPageNodeChoice::Drop => {
                            plans.push(RepairPlan::Drop {
                                child: node.id.clone(),
                            });
                        }
                    }
                }
            }
            (None, None, false) => {
                return Err(legacy_diagnosis(format!(
                    "Legacy graph diagnosis for node {}: orphan node has no parent_id, root entry, or children link. It is not dropped and not promoted, so the bytes stay unchanged.",
                    node.id
                )));
            }
            (Some(_) | None, Some(_), true) => {
                return Err(ValidationError::AmbiguousParentChild(node.id.clone()));
            }
        }
    }

    if let Some((parent, child)) = explicit_drop_discards_required_parent(&plans) {
        return Err(legacy_diagnosis(format!(
            "Legacy graph diagnosis: explicit drop of {parent} would discard the parent still required by {child}. Refusing so the bytes stay unchanged. Choose null_parent_listing promote_to_root to keep {child} without that parent, or detached_page_node reattach to keep {parent}."
        )));
    }

    Ok(plans)
}

fn explicit_drop_discards_required_parent(plans: &[RepairPlan]) -> Option<(Id, Id)> {
    let dropped: HashSet<String> = plans
        .iter()
        .filter_map(|plan| match plan {
            RepairPlan::Drop { child } => Some(child.as_str().to_string()),
            _ => None,
        })
        .collect();
    for plan in plans {
        let needed = match plan {
            RepairPlan::MoveChild { to, child, .. }
            | RepairPlan::MoveFromRoot { to, child }
            | RepairPlan::AdoptListing { parent: to, child }
            | RepairPlan::Reattach {
                parent: to,
                child,
                component: _,
            } => Some((to, child)),
            RepairPlan::PromoteToRoot { .. } | RepairPlan::Drop { .. } => None,
        };
        if let Some((parent, child)) = needed
            && dropped.contains(parent.as_str())
        {
            return Some((parent.clone(), child.clone()));
        }
    }
    None
}

fn apply_repair_plans(
    nodes: &mut Vec<Node>,
    roots: &mut Vec<Id>,
    plans: &[RepairPlan],
    actions: &mut Vec<String>,
) {
    for plan in plans {
        match plan {
            RepairPlan::MoveChild { from, to, child } => {
                if let Some(parent) = nodes.iter_mut().find(|node| &node.id == from) {
                    parent.children.retain(|id| id != child);
                }
                if let Some(parent) = nodes.iter_mut().find(|node| &node.id == to)
                    && !parent.children.contains(child)
                {
                    parent.children.push(child.clone());
                }
                actions.push(format!(
                    "moved {child} from children of {from} to children of {to} (legacy MoveNode parent_id)"
                ));
            }
            RepairPlan::MoveFromRoot { to, child } => {
                roots.retain(|id| id != child);
                if let Some(parent) = nodes.iter_mut().find(|node| &node.id == to)
                    && !parent.children.contains(child)
                {
                    parent.children.push(child.clone());
                }
                actions.push(format!(
                    "moved {child} from roots to children of {to} (legacy MoveNode parent_id)"
                ));
            }
            RepairPlan::PromoteToRoot { from, child } => {
                if let Some(parent) = nodes.iter_mut().find(|node| &node.id == from) {
                    parent.children.retain(|id| id != child);
                }
                if !roots.contains(child) {
                    roots.push(child.clone());
                }
                actions.push(format!(
                    "promoted {child} to root (explicit null parent_id)"
                ));
            }
            RepairPlan::AdoptListing { parent, child } => {
                if let Some(node) = nodes.iter_mut().find(|node| &node.id == child) {
                    node.parent_id = Some(parent.clone());
                }
                actions.push(format!(
                    "set parent_id on {child} to {parent} (explicit children listing)"
                ));
            }
            RepairPlan::Reattach {
                parent,
                child,
                component,
            } => {
                if let Some(node) = nodes.iter_mut().find(|node| &node.id == parent)
                    && !node.children.contains(child)
                {
                    node.children.push(child.clone());
                }
                let note = if *component {
                    "component node was not removed by old DeleteNode"
                } else {
                    "explicit missing-link draft"
                };
                actions.push(format!(
                    "linked child {child} into parent {parent}.children ({note})"
                ));
            }
            RepairPlan::Drop { child } => {
                nodes.retain(|node| &node.id != child);
                for node in nodes.iter_mut() {
                    node.children.retain(|id| id != child);
                }
                roots.retain(|id| id != child);
                actions.push(format!(
                    "removed detached page node {child} (explicit old DeleteNode draft)"
                ));
            }
        }
    }
}

fn normalize_v0_value(root: &mut serde_json::Value) -> Result<()> {
    let obj = root.as_object_mut().ok_or_else(|| {
        ValidationError::InvalidFormat("document root must be object".to_string())
    })?;

    obj.entry("tokens")
        .or_insert_with(|| serde_json::Value::Array(Vec::new()));
    obj.entry("components")
        .or_insert_with(|| serde_json::Value::Array(Vec::new()));

    let manifest = obj
        .get_mut("manifest")
        .and_then(serde_json::Value::as_object_mut)
        .ok_or_else(|| ValidationError::InvalidFormat("manifest must be object".to_string()))?;

    manifest.insert(
        "format_version".to_string(),
        serde_json::Value::Number(u64::from(FORMAT_VERSION).into()),
    );
    manifest
        .entry("active_branch")
        .or_insert(serde_json::Value::Null);

    let rev = manifest
        .get("revision")
        .and_then(serde_json::Value::as_u64)
        .ok_or_else(|| {
            ValidationError::InvalidFormat("manifest.revision must be u64".to_string())
        })?;
    let next = rev
        .checked_add(1)
        .ok_or_else(|| ValidationError::InvalidFormat("manifest.revision overflow".to_string()))?;
    manifest.insert(
        "revision".to_string(),
        serde_json::Value::Number(next.into()),
    );

    if let Some(pages) = manifest
        .get_mut("pages")
        .and_then(serde_json::Value::as_array_mut)
    {
        for page in pages {
            if let Some(nodes) = page
                .as_object_mut()
                .and_then(|p| p.get_mut("nodes"))
                .and_then(serde_json::Value::as_array_mut)
            {
                normalize_v0_nodes(nodes);
            }
        }
    }

    if let Some(components) = obj
        .get_mut("components")
        .and_then(serde_json::Value::as_array_mut)
    {
        for comp in components {
            if let Some(comp_obj) = comp.as_object_mut() {
                comp_obj
                    .entry("overrides_whitelist")
                    .or_insert_with(|| serde_json::Value::Array(Vec::new()));
                if let Some(nodes) = comp_obj
                    .get_mut("nodes")
                    .and_then(serde_json::Value::as_array_mut)
                {
                    normalize_v0_nodes(nodes);
                }
            }
        }
    }

    Ok(())
}

fn normalize_v0_nodes(nodes: &mut [serde_json::Value]) {
    for node in nodes {
        if let Some(nobj) = node.as_object_mut() {
            nobj.entry("asset_ref").or_insert(serde_json::Value::Null);
            nobj.entry("component_ref")
                .or_insert(serde_json::Value::Null);
            nobj.entry("overrides")
                .or_insert_with(|| serde_json::Value::Object(serde_json::Map::new()));
            nobj.entry("semantic_role")
                .or_insert(serde_json::Value::Null);
        }
    }
}

/// Canonical test fixtures for the document v1 schema.
///
/// Fixtures are embedded at compile time via `include_str!` so they are
/// available on both native and WASM targets without filesystem access.
pub mod fixtures {
    include!("fixtures.rs");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_json_uses_integer_numbers_sorted_keys_and_ignores_timestamps_in_semantic_hash() {
        let raw = include_str!("../fixtures/minimal.json");
        let doc = parse_and_validate_json(raw).unwrap();
        let json = to_json(&doc).unwrap();
        assert!(json.contains("\"x\":0.0"), "{json}");
        assert!(json.contains("\"format_version\":1"), "{json}");
        assert!(!json.contains("\"format_version\":1.0"), "{json}");
        assert!(json.find("\"active_branch\"").unwrap() < json.find("\"created_at\"").unwrap());
        let again = to_json(&from_json(&json).unwrap()).unwrap();
        assert_eq!(json, again);

        let mut shifted = doc.clone();
        shifted.manifest.created_at = "2099-01-01T00:00:00Z".to_string();
        shifted.manifest.updated_at = "2099-01-02T00:00:00Z".to_string();
        assert_eq!(
            semantic_snapshot_json(&doc).unwrap(),
            semantic_snapshot_json(&shifted).unwrap()
        );
        assert_ne!(to_json(&doc).unwrap(), to_json(&shifted).unwrap());
    }

    fn rect_node(id: Id) -> Node {
        Node {
            own_size: None,
            variant_tokens: std::collections::BTreeMap::new(),
            effect_style: None,
            style: None,
            modes_in_force: None,
            modes: std::collections::BTreeMap::new(),
            id,
            kind: NodeKind::Rect,
            name: "rect".to_string(),
            parent_id: None,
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

    fn basic_document() -> Document {
        let root = Id::new();
        Document {
            styles: Vec::new(),
            manifest: Manifest {
                format_version: FORMAT_VERSION,
                document_id: Id::new(),
                project_id: Id::new(),
                title: "Test".to_string(),
                created_at: "2026-12-16T00:00:00Z".to_string(),
                updated_at: "2026-12-16T00:00:00Z".to_string(),
                pages: vec![Page {
                    modes: std::collections::BTreeMap::new(),
                    id: Id::new(),
                    name: "Page 1".to_string(),
                    nodes: vec![rect_node(root.clone())],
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
        }
    }

    #[test]
    fn roundtrip_preserves_document() {
        let doc = basic_document();
        let json = to_json(&doc).unwrap();
        let back = from_json(&json).unwrap();
        assert_eq!(doc, back);
        assert_eq!(back.manifest.format_version, FORMAT_VERSION);
    }

    #[test]
    fn old_documents_parse_and_text_body_is_not_the_name() {
        let legacy = include_str!("../fixtures/minimal.json");
        let parsed: serde_json::Value = serde_json::from_str(legacy).unwrap();
        assert!(text_body_from_value(&parsed["manifest"]["pages"][0]["nodes"][0]).is_none());
        let doc = from_json(legacy).unwrap();
        assert_eq!(doc.manifest.format_version, FORMAT_VERSION);
        assert!(doc.manifest.pages[0].nodes[0].text.is_none());
        let legacy_roundtrip: serde_json::Value =
            serde_json::from_str(&to_json(&doc).unwrap()).unwrap();
        assert!(
            legacy_roundtrip["manifest"]["pages"][0]["nodes"][0]
                .get("text")
                .is_none()
        );
        validate_strict(&doc).unwrap();

        let mut with_text = parsed;
        {
            let node = &mut with_text["manifest"]["pages"][0]["nodes"][0];
            node["name"] = serde_json::Value::String("label".to_string());
            node["text"] = serde_json::json!({
                "characters": "O",
                "font_size": 16.0,
                "font_id": "inter-regular-4.0"
            });
            let body = text_body_from_value(node).unwrap().unwrap();
            assert_eq!(body.characters, "O");
            assert_ne!(body.characters, node["name"].as_str().unwrap());
        }
        let still = from_json(&with_text.to_string()).unwrap();
        assert_eq!(still.manifest.pages[0].nodes[0].name, "label");
        assert_eq!(
            still.manifest.pages[0].nodes[0].text,
            Some(TextBody {
                characters: "O".to_string(),
                font_size: 16.0,
                font_id: "inter-regular-4.0".to_string(),
                ..TextBody::default()
            })
        );
        let round = from_json(&to_json(&still).unwrap()).unwrap();
        assert_eq!(round, still);

        with_text["manifest"]["pages"][0]["nodes"][0]["text"]["tracking"] = serde_json::json!(20);
        let err = text_body_from_value(&with_text["manifest"]["pages"][0]["nodes"][0])
            .unwrap()
            .unwrap_err();
        assert!(err.contains("tracking"));
    }

    #[test]
    fn rejects_invalid_text_body_on_node() {
        for bad_text in [
            TextBody {
                characters: "O".to_string(),
                font_size: 0.0,
                font_id: "inter-regular-4.0".to_string(),
                ..TextBody::default()
            },
            TextBody {
                characters: "O".to_string(),
                font_size: -12.0,
                font_id: "inter-regular-4.0".to_string(),
                ..TextBody::default()
            },
            TextBody {
                characters: "O".to_string(),
                font_size: f32::NAN,
                font_id: "inter-regular-4.0".to_string(),
                ..TextBody::default()
            },
            TextBody {
                characters: "O".to_string(),
                font_size: f32::INFINITY,
                font_id: "inter-regular-4.0".to_string(),
                ..TextBody::default()
            },
            TextBody {
                characters: "O".to_string(),
                font_size: 16.0,
                font_id: String::new(),
                ..TextBody::default()
            },
        ] {
            let mut doc = basic_document();
            doc.manifest.pages[0].nodes[0].kind = NodeKind::Text;
            doc.manifest.pages[0].nodes[0].text = Some(bad_text);
            assert!(matches!(
                validate(&doc),
                Err(ValidationError::InvalidFormat(_))
            ));
        }
    }

    #[test]
    fn rejects_dangling_root_reference() {
        let mut doc = basic_document();
        doc.manifest.pages[0]
            .ordered_root_ids
            .push(Id::parse("does-not-exist").unwrap());
        assert!(matches!(
            validate(&doc),
            Err(ValidationError::DanglingReference(_))
        ));
    }

    #[test]
    fn rejects_nonfinite_geometry() {
        let mut doc = basic_document();
        let node = &mut doc.manifest.pages[0].nodes[0];
        node.geometry.x = f32::NAN;
        assert!(matches!(
            validate(&doc),
            Err(ValidationError::NonFiniteGeometry(_))
        ));
    }

    #[test]
    fn rejects_negative_dimension() {
        let mut doc = basic_document();
        let node = &mut doc.manifest.pages[0].nodes[0];
        node.geometry.width = -5.0;
        assert!(matches!(
            validate(&doc),
            Err(ValidationError::InvalidDimension(_, _))
        ));
    }

    #[test]
    fn rejects_token_alias_cycle() {
        let a = Id::new();
        let b = Id::new();
        let mut doc = basic_document();
        doc.tokens = vec![
            Token {
                mode_values: std::collections::BTreeMap::new(),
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
            Token {
                mode_values: std::collections::BTreeMap::new(),
                id: b.clone(),
                name: "B".to_string(),
                kind: TokenKind::Color,
                value: serde_json::json!({"r": 0, "g": 0, "b": 0, "a": 255}),
                alias: Some(a.clone()),
                modes: None,
                tier: None,
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
        ];
        assert!(matches!(
            validate(&doc),
            Err(ValidationError::AliasCycle(_))
        ));
    }

    #[test]
    fn rejects_unknown_token_alias() {
        let mut doc = basic_document();
        doc.tokens.push(Token {
            mode_values: std::collections::BTreeMap::new(),
            id: Id::new(),
            name: "T".to_string(),
            kind: TokenKind::Color,
            value: serde_json::json!({}),
            alias: Some(Id::parse("missing-token").unwrap()),
            modes: None,
            tier: None,
            extensions: None,
            collection: None,
            description: None,
            scopes: None,
        });
        assert!(matches!(
            validate(&doc),
            Err(ValidationError::UnknownAlias(_))
        ));
    }

    #[test]
    fn rejects_duplicate_page_id() {
        let mut doc = basic_document();
        let dup = doc.manifest.pages[0].id.clone();
        doc.manifest.pages.push(Page {
            modes: std::collections::BTreeMap::new(),
            id: dup,
            name: "Page 2".to_string(),
            nodes: vec![],
            export_areas: Vec::new(),
            prototype: None,
            canvas_color: None,
            language: None,
            web: None,
            ordered_root_ids: vec![],
            sections: Vec::new(),
            guides: Vec::new(),
        });
        assert!(matches!(
            validate(&doc),
            Err(ValidationError::DuplicateId(_))
        ));
    }

    #[test]
    fn rejects_invalid_id_parse() {
        assert!(Id::parse("").is_err());
        assert!(Id::parse(&"x".repeat(200)).is_err());
        assert!(Id::parse("valid-id").is_ok());
    }

    #[test]
    fn accepts_valid_document() {
        let doc = basic_document();
        assert!(validate(&doc).is_ok());
    }

    #[test]
    fn fixtures_minimal_parses_and_validates() {
        let doc = fixtures::minimal();
        fixtures::assert_valid("minimal", &doc);
        assert_eq!(doc.manifest.pages.len(), 1);
        assert_eq!(doc.manifest.pages[0].nodes.len(), 1);
        assert_eq!(doc.manifest.pages[0].nodes[0].id.as_str(), "root");
    }

    #[test]
    fn fixtures_standard_parses_and_validates() {
        let doc = fixtures::standard();
        fixtures::assert_valid("standard", &doc);
        assert_eq!(doc.manifest.pages.len(), 1);
        assert_eq!(doc.manifest.pages[0].nodes.len(), 6);
        assert_eq!(doc.tokens.len(), 2);
        assert_eq!(doc.components.len(), 1);
    }

    #[test]
    fn fixtures_complex_parses_and_validates() {
        let doc = fixtures::complex();
        fixtures::assert_valid("complex", &doc);
        assert_eq!(doc.manifest.pages.len(), 2);
        assert_eq!(doc.tokens.len(), 5);
        assert_eq!(doc.components.len(), 2);
    }

    #[test]
    fn fixtures_all_valid() {
        for (name, doc) in fixtures::all() {
            fixtures::assert_valid(name, &doc);
        }
    }

    #[test]
    fn schema_version_is_v1() {
        assert_eq!(SchemaVersion::V1.0, 1);
        assert_eq!(FORMAT_VERSION, SchemaVersion::V1.0);
    }

    #[test]
    fn fixtures_pass_strict_validation_and_deterministic_roundtrip() {
        for (name, doc) in fixtures::all() {
            assert!(
                validate_strict(&doc).is_ok(),
                "fixture '{name}' must pass strict validation"
            );
            let json1 = to_json(&doc).unwrap();
            let parsed = parse_and_validate_json(&json1).unwrap();
            assert_eq!(doc, parsed, "fixture '{name}' roundtrip mismatch");
            let json2 = to_json(&parsed).unwrap();
            assert_eq!(json1, json2, "fixture '{name}' JSON must be deterministic");
        }
    }

    #[test]
    fn rejects_unsupported_versions_in_validate_and_migrate() {
        for bad_version in [0_u32, 2, 99] {
            let mut doc = basic_document();
            doc.manifest.format_version = bad_version;
            assert_eq!(
                validate(&doc),
                Err(ValidationError::UnsupportedVersion(bad_version))
            );
        }

        for unknown_version in [2_u32, 99] {
            let mut doc = basic_document();
            doc.manifest.format_version = unknown_version;
            assert_eq!(
                migrate_document(&doc),
                Err(ValidationError::UnsupportedVersion(unknown_version))
            );
        }
    }

    #[test]
    fn migrate_legacy_v0_fixture_retains_backup_and_validates() {
        let raw = fixtures::legacy_v0_json();
        // Legacy v0 fixture cannot pass v1 validation directly.
        let legacy_val: serde_json::Value = serde_json::from_str(raw).unwrap();
        assert_eq!(legacy_val["manifest"]["format_version"], 0);

        let migrated = migrate_json(raw).unwrap();
        assert!(migrated.migrated);
        assert_eq!(migrated.backup_json.as_deref(), Some(raw));
        assert_eq!(migrated.document.manifest.format_version, FORMAT_VERSION);
        assert_eq!(migrated.document.manifest.revision, 2);
        assert!(validate_strict(&migrated.document).is_ok());
        assert_eq!(migrated.document.tokens[0].name, "Primary");
        assert_eq!(
            migrated.document.manifest.pages[0].nodes[0].geometry.width,
            390.0
        );
        assert!(
            migrated.document.manifest.pages[0].nodes[0]
                .asset_ref
                .is_none()
        );
        assert_eq!(migrated.document.components.len(), 1);
        assert_eq!(migrated.document.components[0].name, "Badge");
        assert_eq!(
            migrated.document.components[0].overrides_whitelist,
            Vec::<String>::new()
        );
        assert_eq!(migrated.document.components[0].nodes[0].name, "Badge");
        assert_eq!(
            migrated.document.components[0].nodes[0].geometry.width,
            80.0
        );
        assert!(migrated.document.components[0].nodes[0].asset_ref.is_none());
        assert_eq!(
            migrated.document.components[0].nodes[0].overrides,
            std::collections::BTreeMap::new()
        );
        assert!(
            migrated.document.components[0].nodes[0]
                .semantic_role
                .is_none()
        );
        assert!(
            migrated.document.components[0].nodes[1]
                .component_ref
                .is_none()
        );

        // Migrating an already-v1 document produces no backup and keeps revision.
        let v1_json = to_json(&migrated.document).unwrap();
        let noop = migrate_json(&v1_json).unwrap();
        assert!(!noop.migrated);
        assert!(noop.backup_json.is_none());
        assert_eq!(noop.document.manifest.revision, 2);
    }

    #[test]
    fn migrate_rejects_invalid_v0_payload_without_returning_doc() {
        let mut val: serde_json::Value = serde_json::from_str(fixtures::legacy_v0_json()).unwrap();
        val["manifest"]["pages"][0]["nodes"][0]["geometry"]["width"] = serde_json::json!(-10.0);
        let bad_v0 = serde_json::to_string(&val).unwrap();
        assert!(matches!(
            migrate_json(&bad_v0),
            Err(ValidationError::InvalidDimension(_, _))
        ));
    }

    #[test]
    fn migrate_rejects_revision_overflow_and_keeps_unknown_fields() {
        let mut overflow: serde_json::Value =
            serde_json::from_str(fixtures::legacy_v0_json()).unwrap();
        overflow["manifest"]["revision"] = serde_json::json!(u64::MAX);
        let overflow_json = serde_json::to_string(&overflow).unwrap();
        assert!(matches!(
            migrate_json(&overflow_json),
            Err(ValidationError::InvalidFormat(ref message)) if message.contains("overflow")
        ));

        let mut with_unknown: serde_json::Value =
            serde_json::from_str(fixtures::legacy_v0_json()).unwrap();
        with_unknown["manifest"]["unspecified_field"] = serde_json::json!("ignored");
        let unknown_json = serde_json::to_string(&with_unknown).unwrap();
        let migrated = migrate_json(&unknown_json).unwrap();
        assert!(migrated.migrated);
        assert_eq!(migrated.backup_json.as_deref(), Some(unknown_json.as_str()));
        assert_eq!(migrated.document.components[0].name, "Badge");
    }

    #[test]
    fn parse_and_migrate_use_strict_validation() {
        let mut doc = basic_document();
        doc.manifest.pages[0]
            .nodes
            .push(rect_node(Id::parse("orphan").unwrap()));
        assert!(validate(&doc).is_ok());
        let json = to_json(&doc).unwrap();
        assert!(matches!(
            parse_and_validate_json(&json),
            Err(ValidationError::AmbiguousParentChild(_))
        ));
        assert!(matches!(
            migrate_json(&json),
            Err(ValidationError::AmbiguousParentChild(_))
        ));
    }

    #[test]
    fn rejects_invalid_json_types_empty_id_and_oversized_input() {
        assert!(matches!(
            from_json("{not json"),
            Err(ValidationError::InvalidFormat(_))
        ));
        assert!(matches!(
            from_json(r#"{"manifest":{"format_version":"1"}}"#),
            Err(ValidationError::InvalidFormat(_))
        ));

        let mut val: serde_json::Value =
            serde_json::from_str(&to_json(&basic_document()).unwrap()).unwrap();
        val["manifest"]["pages"][0]["nodes"][0]["id"] = serde_json::json!("");
        let empty_id_json = serde_json::to_string(&val).unwrap();
        assert!(matches!(
            from_json(&empty_id_json),
            Err(ValidationError::InvalidFormat(_))
        ));

        let oversized = " ".repeat(MAX_DOCUMENT_BYTES + 1);
        assert_eq!(
            from_json(&oversized),
            Err(ValidationError::Oversized(MAX_DOCUMENT_BYTES + 1))
        );
        assert_eq!(
            migrate_json(&oversized),
            Err(ValidationError::Oversized(MAX_DOCUMENT_BYTES + 1))
        );
    }

    #[test]
    fn rejects_duplicate_node_ids_within_and_across_pages_and_components() {
        // Duplicate node ID on same page
        let mut doc = basic_document();
        let dup_node = doc.manifest.pages[0].nodes[0].clone();
        doc.manifest.pages[0].nodes.push(dup_node);
        assert!(matches!(
            validate(&doc),
            Err(ValidationError::DuplicateId(_))
        ));

        // Duplicate node ID across page and component
        let mut doc2 = fixtures::standard();
        let page_node_id = doc2.manifest.pages[0].nodes[0].id.clone();
        doc2.components[0].nodes[0].id = page_node_id.clone();
        assert_eq!(
            validate(&doc2),
            Err(ValidationError::DuplicateId(page_node_id))
        );
    }

    #[test]
    fn rejects_dangling_parent_and_component_refs() {
        let mut doc = basic_document();
        doc.manifest.pages[0].nodes[0].parent_id = Some(Id::parse("missing-parent").unwrap());
        // Root has parent_id AND parent_id doesn't exist -> DanglingReference checked in node fields first
        assert_eq!(
            validate(&doc),
            Err(ValidationError::DanglingReference(
                Id::parse("missing-parent").unwrap()
            ))
        );

        let mut doc2 = basic_document();
        doc2.manifest.pages[0].nodes[0].component_ref = Some(Id::parse("missing-comp").unwrap());
        assert_eq!(
            validate(&doc2),
            Err(ValidationError::DanglingReference(
                Id::parse("missing-comp").unwrap()
            ))
        );
    }

    #[test]
    fn rejects_ambiguous_parent_child_relations() {
        // Root listed in ordered_root_ids cannot have parent_id
        let mut doc = basic_document();
        let second = rect_node(Id::parse("second").unwrap());
        doc.manifest.pages[0].nodes.push(second);
        doc.manifest.pages[0]
            .ordered_root_ids
            .push(Id::parse("second").unwrap());
        doc.manifest.pages[0].nodes[1].parent_id = Some(doc.manifest.pages[0].nodes[0].id.clone());
        assert_eq!(
            validate(&doc),
            Err(ValidationError::AmbiguousParentChild(
                Id::parse("second").unwrap()
            ))
        );

        // Diamond / multi-parent child in reachable tree
        let mut doc2 = basic_document();
        let root_id = doc2.manifest.pages[0].nodes[0].id.clone();
        let a_id = Id::parse("a").unwrap();
        let b_id = Id::parse("b").unwrap();
        let c_id = Id::parse("c").unwrap();
        let mut a = rect_node(a_id.clone());
        a.parent_id = Some(root_id.clone());
        a.children = vec![c_id.clone()];
        let mut b = rect_node(b_id.clone());
        b.parent_id = Some(root_id.clone());
        b.children = vec![c_id.clone()];
        let mut c = rect_node(c_id.clone());
        c.parent_id = Some(a_id.clone());
        doc2.manifest.pages[0].nodes[0].children = vec![a_id, b_id];
        doc2.manifest.pages[0].nodes.extend([a, b, c]);
        assert_eq!(
            validate(&doc2),
            Err(ValidationError::AmbiguousParentChild(c_id))
        );

        // Strict validation catches orphan node and asymmetric parent_id != parent.id
        let mut doc3 = basic_document();
        let orphan = rect_node(Id::parse("orphan").unwrap());
        doc3.manifest.pages[0].nodes.push(orphan);
        assert!(validate(&doc3).is_ok());
        assert_eq!(
            validate_strict(&doc3),
            Err(ValidationError::AmbiguousParentChild(
                Id::parse("orphan").unwrap()
            ))
        );
    }

    #[test]
    fn rejects_reachable_and_disconnected_cycles() {
        // Disconnected children cycle (A -> B -> A not in ordered_root_ids)
        let mut doc = basic_document();
        let a_id = Id::parse("cyc-a").unwrap();
        let b_id = Id::parse("cyc-b").unwrap();
        let mut a = rect_node(a_id.clone());
        a.children = vec![b_id.clone()];
        let mut b = rect_node(b_id.clone());
        b.children = vec![a_id.clone()];
        doc.manifest.pages[0].nodes.extend([a, b]);
        assert_eq!(validate(&doc), Err(ValidationError::HierarchyCycle));

        // Disconnected parent_id cycle (children empty, parent_id A <-> B)
        let mut doc2 = basic_document();
        let mut pa = rect_node(a_id.clone());
        pa.parent_id = Some(b_id.clone());
        let mut pb = rect_node(b_id.clone());
        pb.parent_id = Some(a_id.clone());
        doc2.manifest.pages[0].nodes.extend([pa, pb]);
        assert_eq!(validate(&doc2), Err(ValidationError::HierarchyCycle));

        // Self-parent
        let mut doc3 = basic_document();
        let root_id = doc3.manifest.pages[0].nodes[0].id.clone();
        doc3.manifest.pages[0].nodes[0].parent_id = Some(root_id);
        assert_eq!(validate(&doc3), Err(ValidationError::HierarchyCycle));
    }

    #[test]
    fn rejects_token_alias_type_mismatch() {
        let mut doc = basic_document();
        let base_id = Id::parse("tok-spacing").unwrap();
        let bad_id = Id::parse("tok-color").unwrap();
        doc.tokens = vec![
            Token {
                mode_values: std::collections::BTreeMap::new(),
                id: base_id.clone(),
                name: "Space".to_string(),
                kind: TokenKind::Spacing,
                value: serde_json::json!(8.0),
                alias: None,
                modes: None,
                tier: None,
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
            Token {
                mode_values: std::collections::BTreeMap::new(),
                id: bad_id.clone(),
                name: "Color".to_string(),
                kind: TokenKind::Color,
                value: serde_json::json!({"r": 0, "g": 0, "b": 0, "a": 255}),
                alias: Some(base_id),
                modes: None,
                tier: None,
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
        ];
        assert_eq!(
            validate(&doc),
            Err(ValidationError::AliasTypeMismatch(bad_id))
        );
    }

    #[test]
    fn rejects_invalid_layout_bounds_min_max_and_depth_boundaries() {
        // Negative layout gap
        let mut doc = basic_document();
        doc.manifest.pages[0].nodes[0].layout = Layout::Row {
            reverse: None,
            stacking: None,
            gap: -1001.0,
            padding: Padding::default(),
            align: Alignment::Start,
            distribute: None,
            baseline: false,
            strokes_take_space: false,
        };
        assert!(matches!(
            validate(&doc),
            Err(ValidationError::InvalidDimension(_, _))
        ));

        // Non-finite layout padding
        let mut doc2 = basic_document();
        doc2.manifest.pages[0].nodes[0].layout = Layout::Column {
            gap: 4.0,
            padding: Padding {
                top: f32::INFINITY,
                ..Padding::default()
            },
            align: Alignment::Start,
            distribute: None,
            reverse: None,
            stacking: None,
            baseline: false,
            strokes_take_space: false,
        };
        assert!(matches!(
            validate(&doc2),
            Err(ValidationError::NonFiniteGeometry(_))
        ));

        // min > max
        let mut doc3 = basic_document();
        doc3.manifest.pages[0].nodes[0].min = (200.0, 0.0);
        doc3.manifest.pages[0].nodes[0].max = (100.0, 100.0);
        assert!(matches!(
            validate(&doc3),
            Err(ValidationError::InvalidDimension(_, _))
        ));

        // Coordinate bound overflow (exact boundary passes; exceeding bound rejected)
        let mut doc4_ok = basic_document();
        doc4_ok.manifest.pages[0].nodes[0].geometry.width = MAX_COORDINATE;
        assert!(validate(&doc4_ok).is_ok());

        let mut doc4 = basic_document();
        doc4.manifest.pages[0].nodes[0].geometry.width = MAX_COORDINATE + 1024.0;
        assert!(matches!(
            validate(&doc4),
            Err(ValidationError::InvalidDimension(_, _))
        ));

        // ID length boundary: 128 valid, 129 rejected
        assert!(Id::parse(&"a".repeat(128)).is_ok());
        assert_eq!(Id::parse(&"a".repeat(129)), Err(ValidationError::InvalidId));
        // Counted as the web core counts: letters, not bytes, and an emoji as two.
        assert!(Id::parse(&"ą".repeat(128)).is_ok());
        assert_eq!(Id::parse(&"ą".repeat(129)), Err(ValidationError::InvalidId));
        assert!(Id::parse(&"🙂".repeat(64)).is_ok());
        assert_eq!(Id::parse(&"🙂".repeat(65)), Err(ValidationError::InvalidId));
        assert_eq!(cut_id("ąb🙂c", 3), "ąb");
        assert_eq!(cut_id("ąb🙂c", 4), "ąb🙂");

        // Depth boundary: depth 64 passes, depth 65 rejected
        let build_chain = |max_depth: usize| -> Document {
            let mut doc = basic_document();
            doc.manifest.pages[0].nodes.clear();
            doc.manifest.pages[0].ordered_root_ids.clear();
            let mut prev: Option<Id> = None;
            for d in 0..=max_depth {
                let id = Id::parse(&format!("n-{d}")).unwrap();
                let mut n = rect_node(id.clone());
                n.parent_id = prev.clone();
                if let Some(p_id) = &prev {
                    let parent = doc.manifest.pages[0]
                        .nodes
                        .iter_mut()
                        .find(|x| &x.id == p_id)
                        .unwrap();
                    parent.children.push(id.clone());
                } else {
                    doc.manifest.pages[0].ordered_root_ids.push(id.clone());
                }
                doc.manifest.pages[0].nodes.push(n);
                prev = Some(id);
            }
            doc
        };
        assert!(validate_strict(&build_chain(MAX_NODE_DEPTH)).is_ok());
        assert_eq!(
            validate(&build_chain(MAX_NODE_DEPTH + 1)),
            Err(ValidationError::DepthExceeded(MAX_NODE_DEPTH + 1))
        );
    }

    #[test]
    fn legacy_row_document_still_parses_and_wrap_grid_roundtrip() {
        let legacy: Layout = serde_json::from_str(
            r#"{"row":{"align":"start","gap":4.0,"padding":{"bottom":0.0,"left":0.0,"right":0.0,"top":0.0}}}"#,
        )
        .unwrap();
        assert!(matches!(legacy, Layout::Row { gap, ..
} if (gap - 4.0).abs() < f32::EPSILON));

        let fixture =
            include_str!("../../../../docs/acceptance/evidence/C2-01/layout-oracle-fixture.json");
        let doc: Document = serde_json::from_str(fixture).unwrap();
        assert!(validate(&doc).is_ok());

        let wrap = Layout::Wrap {
            reverse: None,
            stacking: None,
            gap: 8.0,
            row_gap: 4.0,
            padding: Padding {
                top: 1.0,
                right: 2.0,
                bottom: 3.0,
                left: 4.0,
            },
            align: Alignment::Center,
            distribute: None,
            align_content: None,
            baseline: false,
            strokes_take_space: false,
        };
        let wrap_back: Layout =
            serde_json::from_str(&serde_json::to_string(&wrap).unwrap()).unwrap();
        assert_eq!(wrap, wrap_back);

        let grid = Layout::Grid {
            stacking: None,
            columns: 3,
            gap: 8.0,
            row_gap: 6.0,
            padding: Padding::default(),
            align: Alignment::Justify,
            column_tracks: None,
            row_tracks: None,
            baseline: false,
            strokes_take_space: false,
        };
        let grid_back: Layout =
            serde_json::from_str(&serde_json::to_string(&grid).unwrap()).unwrap();
        assert_eq!(grid, grid_back);

        let mut bad = basic_document();
        bad.manifest.pages[0].nodes[0].layout = Layout::Grid {
            stacking: None,
            columns: 0,
            gap: 0.0,
            row_gap: 0.0,
            padding: Padding::default(),
            align: Alignment::Start,
            column_tracks: None,
            row_tracks: None,
            baseline: false,
            strokes_take_space: false,
        };
        assert!(matches!(
            validate(&bad),
            Err(ValidationError::InvalidDimension(_, _))
        ));
        bad.manifest.pages[0].nodes[0].layout = Layout::Grid {
            stacking: None,
            columns: 13,
            gap: 0.0,
            row_gap: -1.0,
            padding: Padding::default(),
            align: Alignment::Start,
            column_tracks: None,
            row_tracks: None,
            baseline: false,
            strokes_take_space: false,
        };
        assert!(validate(&bad).is_err());
    }

    #[test]
    #[allow(clippy::too_many_lines)]
    fn repair_legacy_graph_fixes_unambiguous_links_with_backup_and_rejects_ambiguous() {
        // 1. Valid v1 is a no-op with no backup.
        let clean = fixtures::standard();
        let clean_json = to_json(&clean).unwrap();
        let clean_res = repair_legacy_json(&clean_json).unwrap();
        assert!(!clean_res.repaired);
        assert!(!clean_res.migrated_v0);
        assert!(clean_res.backup_json.is_none());
        assert_eq!(clean_res.actions, Vec::<String>::new());

        // 2. Page node with parent_id and no listing is delete-or-missing-link.
        //    Default refuses. Explicit reattach + adopt listing recovers a strict draft.
        let mut doc = basic_document();
        let root_id = doc.manifest.pages[0].nodes[0].id.clone();
        let c1_id = Id::parse("c1").unwrap();
        let mut c1 = rect_node(c1_id.clone());
        c1.parent_id = Some(root_id.clone());
        let c2_id = Id::parse("c2").unwrap();
        let c2 = rect_node(c2_id.clone());
        doc.manifest.pages[0].nodes[0].children.push(c2_id.clone());
        doc.manifest.pages[0].nodes.extend([c1, c2]);
        assert!(validate(&doc).is_ok());
        assert!(validate_strict(&doc).is_err());

        let raw_before = to_json(&doc).unwrap();
        match repair_legacy_json(&raw_before) {
            Err(ValidationError::LegacyGraphDiagnosis(message)) => {
                assert!(message.contains("c1"));
                assert!(message.contains("DeleteNode"));
                assert!(message.contains("reattach"));
                assert!(message.contains("drop"));
            }
            other => panic!("expected diagnosis, got {other:?}"),
        }
        assert_eq!(from_json(&raw_before).unwrap(), doc);

        let report = repair_legacy_json_with_choices(
            &raw_before,
            LegacyRepairChoices {
                detached_page_node: DetachedPageNodeChoice::Reattach,
                null_parent_listing: NullParentListingChoice::AdoptListing,
            },
        )
        .unwrap();
        assert!(report.repaired);
        assert!(!report.migrated_v0);
        assert_eq!(report.backup_json.as_deref(), Some(raw_before.as_str()));
        assert_eq!(report.document.manifest.revision, doc.manifest.revision + 1);
        assert_eq!(report.actions.len(), 2);
        assert!(validate_strict(&report.document).is_ok());
        assert_eq!(
            from_json(report.backup_json.as_deref().unwrap()).unwrap(),
            doc
        );

        // 3. parent_id names a different single listing: old MoveNode. Trust parent_id.
        let mut conflict = basic_document();
        let r_id = conflict.manifest.pages[0].nodes[0].id.clone();
        let alt_id = Id::parse("alt-parent").unwrap();
        let mut alt = rect_node(alt_id.clone());
        alt.parent_id = Some(r_id.clone());
        let child_id = Id::parse("conflicted-child").unwrap();
        let mut child = rect_node(child_id.clone());
        child.parent_id = Some(alt_id.clone());
        conflict.manifest.pages[0].nodes[0]
            .children
            .extend([alt_id.clone(), child_id.clone()]);
        conflict.manifest.pages[0].nodes.extend([alt, child]);
        assert!(validate(&conflict).is_ok());
        let raw_conflict = to_json(&conflict).unwrap();
        assert!(parse_and_validate_json(&raw_conflict).is_err());
        let moved = repair_legacy_json(&raw_conflict).unwrap();
        assert!(moved.repaired);
        assert_eq!(moved.backup_json.as_deref(), Some(raw_conflict.as_str()));
        let page = &moved.document.manifest.pages[0];
        let root = page.nodes.iter().find(|node| node.id == r_id).unwrap();
        let alt = page.nodes.iter().find(|node| node.id == alt_id).unwrap();
        assert!(!root.children.iter().any(|id| id == &child_id));
        assert_eq!(alt.children, vec![child_id]);
        assert!(validate_strict(&moved.document).is_ok());

        // 4. Orphan is not invented as a root and is not dropped.
        let mut orphan_doc = basic_document();
        let orphan_id = Id::parse("orphan-node").unwrap();
        orphan_doc.manifest.pages[0]
            .nodes
            .push(rect_node(orphan_id.clone()));
        match repair_legacy_document(&orphan_doc) {
            Err(ValidationError::LegacyGraphDiagnosis(message)) => {
                assert!(message.contains(orphan_id.as_str()));
                assert!(message.contains("not dropped"));
            }
            other => panic!("expected diagnosis, got {other:?}"),
        }
        assert!(
            orphan_doc.manifest.pages[0]
                .nodes
                .iter()
                .any(|node| node.id == orphan_id)
        );

        // 5. Root listed in ordered_root_ids that also appears in children -> rejected.
        let mut root_child_doc = basic_document();
        let second_root_id = Id::parse("root-2").unwrap();
        let r2 = rect_node(second_root_id.clone());
        root_child_doc.manifest.pages[0].nodes[0]
            .children
            .push(second_root_id.clone());
        root_child_doc.manifest.pages[0].nodes.push(r2);
        root_child_doc.manifest.pages[0]
            .ordered_root_ids
            .push(second_root_id.clone());
        assert_eq!(
            repair_legacy_document(&root_child_doc),
            Err(ValidationError::AmbiguousParentChild(second_root_id))
        );
    }

    fn node_named<'a>(doc: &'a Document, id: &str) -> &'a Node {
        doc.manifest.pages[0]
            .nodes
            .iter()
            .find(|node| node.id.as_str() == id)
            .unwrap()
    }

    #[test]
    #[allow(clippy::too_many_lines)]
    fn repair_follows_recorded_move_delete_and_create_commands() {
        // CreateNode in HEAD required the node to already exist and did not insert or relink.
        let create_raw = fixtures::legacy_create_noop_json();
        let create_doc = from_json(create_raw).unwrap();
        assert!(validate(&create_doc).is_ok());
        assert!(parse_and_validate_json(create_raw).is_ok());
        let create_report = repair_legacy_json(create_raw).unwrap();
        assert!(!create_report.repaired);
        assert!(create_report.backup_json.is_none());
        assert_eq!(create_report.document, create_doc);

        // MoveNode wrote parent_id only. Child stays in the old parent's children.
        let move_raw = fixtures::legacy_move_between_parents_json();
        let move_doc = from_json(move_raw).unwrap();
        assert!(validate(&move_doc).is_ok());
        assert!(parse_and_validate_json(move_raw).is_err());
        let moved = repair_legacy_json(move_raw).unwrap();
        assert!(moved.repaired);
        assert_eq!(moved.backup_json.as_deref(), Some(move_raw));
        assert_eq!(
            node_named(&moved.document, "root").children,
            Vec::<Id>::new()
        );
        assert_eq!(
            node_named(&moved.document, "new-parent").children,
            vec![Id::parse("child").unwrap()]
        );
        assert_eq!(
            node_named(&moved.document, "child")
                .parent_id
                .as_ref()
                .map(Id::as_str),
            Some("new-parent")
        );
        assert!(validate_strict(&moved.document).is_ok());
        assert_eq!(
            from_json(moved.backup_json.as_deref().unwrap()).unwrap(),
            move_doc
        );

        // MoveNode to root: parent_id null, children listing kept. Same bytes as a missing parent_id.
        let to_root_raw = fixtures::legacy_move_to_root_json();
        let to_root_doc = from_json(to_root_raw).unwrap();
        assert!(validate(&to_root_doc).is_ok());
        assert!(parse_and_validate_json(to_root_raw).is_err());
        match repair_legacy_json(to_root_raw) {
            Err(ValidationError::LegacyGraphDiagnosis(message)) => {
                assert!(message.contains("child"));
                assert!(message.contains("promote_to_root"));
                assert!(message.contains("adopt_listing"));
            }
            other => panic!("expected diagnosis, got {other:?}"),
        }
        assert_eq!(from_json(to_root_raw).unwrap(), to_root_doc);
        let promoted = repair_legacy_json_with_choices(
            to_root_raw,
            LegacyRepairChoices {
                null_parent_listing: NullParentListingChoice::PromoteToRoot,
                ..LegacyRepairChoices::default()
            },
        )
        .unwrap();
        assert_eq!(promoted.backup_json.as_deref(), Some(to_root_raw));
        assert_eq!(
            node_named(&promoted.document, "root").children,
            Vec::<Id>::new()
        );
        assert!(
            promoted.document.manifest.pages[0]
                .ordered_root_ids
                .iter()
                .any(|id| id.as_str() == "child")
        );
        assert!(validate_strict(&promoted.document).is_ok());
        let adopted = repair_legacy_json_with_choices(
            to_root_raw,
            LegacyRepairChoices {
                null_parent_listing: NullParentListingChoice::AdoptListing,
                ..LegacyRepairChoices::default()
            },
        )
        .unwrap();
        assert_eq!(adopted.backup_json.as_deref(), Some(to_root_raw));
        assert_eq!(
            node_named(&adopted.document, "child")
                .parent_id
                .as_ref()
                .map(Id::as_str),
            Some("root")
        );
        assert_eq!(
            node_named(&adopted.document, "root").children,
            vec![Id::parse("child").unwrap()]
        );
        assert!(validate_strict(&adopted.document).is_ok());

        // MoveNode from a root set parent_id and left ordered_root_ids. Old validate rejected
        // that saved shape; the in-memory write is still recoverable and strict parse stays closed.
        let mut from_root = basic_document();
        let root_id = from_root.manifest.pages[0].nodes[0].id.clone();
        let moved_root = Id::parse("moved-root").unwrap();
        let mut moved_node = rect_node(moved_root.clone());
        moved_node.parent_id = Some(root_id.clone());
        from_root.manifest.pages[0].nodes.push(moved_node);
        from_root.manifest.pages[0]
            .ordered_root_ids
            .push(moved_root.clone());
        assert!(matches!(
            validate(&from_root),
            Err(ValidationError::AmbiguousParentChild(_))
        ));
        let from_root_raw = to_json(&from_root).unwrap();
        assert!(parse_and_validate_json(&from_root_raw).is_err());
        let from_root_report = repair_legacy_json(&from_root_raw).unwrap();
        assert_eq!(
            from_root_report.backup_json.as_deref(),
            Some(from_root_raw.as_str())
        );
        let repaired_page = &from_root_report.document.manifest.pages[0];
        assert!(
            !repaired_page
                .ordered_root_ids
                .iter()
                .any(|id| id == &moved_root)
        );
        assert!(
            repaired_page
                .nodes
                .iter()
                .find(|node| node.id == root_id)
                .unwrap()
                .children
                .contains(&moved_root)
        );
        assert!(validate_strict(&from_root_report.document).is_ok());

        // DeleteNode on a page unlinked the node and left it in page.nodes. Do not resurrect it.
        let delete_raw = fixtures::legacy_delete_child_json();
        let delete_doc = from_json(delete_raw).unwrap();
        assert!(validate(&delete_doc).is_ok());
        assert!(parse_and_validate_json(delete_raw).is_err());
        match repair_legacy_json(delete_raw) {
            Err(ValidationError::LegacyGraphDiagnosis(message)) => {
                assert!(message.contains("child"));
                assert!(message.contains("DeleteNode"));
                assert!(message.contains("bytes"));
            }
            other => panic!("expected diagnosis, got {other:?}"),
        }
        assert!(
            delete_doc.manifest.pages[0]
                .nodes
                .iter()
                .any(|node| node.id.as_str() == "child")
        );
        let dropped = repair_legacy_json_with_choices(
            delete_raw,
            LegacyRepairChoices {
                detached_page_node: DetachedPageNodeChoice::Drop,
                ..LegacyRepairChoices::default()
            },
        )
        .unwrap();
        assert_eq!(dropped.backup_json.as_deref(), Some(delete_raw));
        assert!(
            !dropped.document.manifest.pages[0]
                .nodes
                .iter()
                .any(|node| node.id.as_str() == "child")
        );
        assert!(
            from_json(dropped.backup_json.as_deref().unwrap())
                .unwrap()
                .manifest
                .pages[0]
                .nodes
                .iter()
                .any(|node| node.id.as_str() == "child")
        );
        assert!(validate_strict(&dropped.document).is_ok());
        let reattached = repair_legacy_json_with_choices(
            delete_raw,
            LegacyRepairChoices {
                detached_page_node: DetachedPageNodeChoice::Reattach,
                ..LegacyRepairChoices::default()
            },
        )
        .unwrap();
        assert_eq!(reattached.backup_json.as_deref(), Some(delete_raw));
        assert_eq!(
            node_named(&reattached.document, "root").children,
            vec![Id::parse("child").unwrap()]
        );
        assert!(validate_strict(&reattached.document).is_ok());

        // DeleteNode(parent) cleared the child's parent_id and left the child listed under the
        // deleted parent. Drop alone must not discard the child; an explicit pair keeps it.
        let mut subtree = basic_document();
        let subtree_root = subtree.manifest.pages[0].nodes[0].id.clone();
        let old_parent = Id::parse("old-parent").unwrap();
        let kept_child = Id::parse("kept-child").unwrap();
        let mut parent = rect_node(old_parent.clone());
        parent.parent_id = Some(subtree_root);
        parent.children = vec![kept_child.clone()];
        subtree.manifest.pages[0]
            .nodes
            .extend([parent, rect_node(kept_child.clone())]);
        assert!(validate(&subtree).is_ok());
        let subtree_raw = to_json(&subtree).unwrap();
        assert!(
            repair_legacy_json_with_choices(
                &subtree_raw,
                LegacyRepairChoices {
                    detached_page_node: DetachedPageNodeChoice::Drop,
                    null_parent_listing: NullParentListingChoice::Refuse,
                },
            )
            .is_err()
        );
        assert!(
            from_json(&subtree_raw).unwrap().manifest.pages[0]
                .nodes
                .iter()
                .any(|node| node.id == kept_child)
        );
        let kept = repair_legacy_json_with_choices(
            &subtree_raw,
            LegacyRepairChoices {
                detached_page_node: DetachedPageNodeChoice::Drop,
                null_parent_listing: NullParentListingChoice::PromoteToRoot,
            },
        )
        .unwrap();
        assert_eq!(kept.backup_json.as_deref(), Some(subtree_raw.as_str()));
        assert!(
            !kept.document.manifest.pages[0]
                .nodes
                .iter()
                .any(|node| node.id == old_parent)
        );
        assert!(
            kept.document.manifest.pages[0]
                .ordered_root_ids
                .iter()
                .any(|id| id == &kept_child)
        );
        assert!(
            from_json(kept.backup_json.as_deref().unwrap())
                .unwrap()
                .manifest
                .pages[0]
                .nodes
                .iter()
                .any(|node| node.id == kept_child)
        );
        assert!(validate_strict(&kept.document).is_ok());

        // Component DeleteNode removed the node. A present component node with parent_id and no
        // children entry is a missing link, not that deletion.
        let comp_root = Id::parse("comp-root").unwrap();
        let comp_child = Id::parse("comp-child").unwrap();
        let mut component_doc = basic_document();
        let mut comp_root_node = rect_node(comp_root.clone());
        comp_root_node.children.clear();
        let mut comp_child_node = rect_node(comp_child.clone());
        comp_child_node.parent_id = Some(comp_root.clone());
        component_doc.components.push(Component {
            nested_properties: None,
            id: Id::parse("comp-1").unwrap(),
            name: "Badge".to_string(),
            root_node_id: comp_root.clone(),
            nodes: vec![comp_root_node, comp_child_node],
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
        let component_report = repair_legacy_document(&component_doc).unwrap();
        assert!(component_report.repaired);
        assert_eq!(
            component_report.document.components[0]
                .nodes
                .iter()
                .find(|node| node.id == comp_root)
                .unwrap()
                .children
                .contains(&comp_child),
            true
        );
        assert!(validate_strict(&component_report.document).is_ok());
    }

    #[test]
    fn typed_tokens_themes_transitive_cycles_and_dtcg_roundtrip() {
        let mut doc = basic_document();
        let tok_base = Id::parse("tok-base").unwrap();
        let tok_mid = Id::parse("tok-mid").unwrap();
        let tok_top = Id::parse("tok-top").unwrap();
        let tok_type = Id::parse("tok-type").unwrap();
        let tok_space = Id::parse("tok-space").unwrap();
        let tok_rad = Id::parse("tok-rad").unwrap();

        doc.tokens = vec![
            Token {
                mode_values: std::collections::BTreeMap::new(),
                id: tok_base.clone(),
                name: "palette.brand".to_string(),
                kind: TokenKind::Color,
                value: serde_json::json!({"r": 88, "g": 73, "b": 213, "a": 255}),
                alias: None,
                modes: Some(TokenModes {
                    light: Some(serde_json::json!({"r": 88, "g": 73, "b": 213, "a": 255})),
                    dark: Some(serde_json::json!({"r": 178, "g": 169, "b": 255, "a": 255})),
                }),
                tier: None,
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
            Token {
                mode_values: std::collections::BTreeMap::new(),
                id: tok_mid.clone(),
                name: "alias.mid".to_string(),
                kind: TokenKind::Color,
                value: serde_json::json!({}),
                alias: Some(tok_base.clone()),
                modes: None,
                tier: None,
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
            Token {
                mode_values: std::collections::BTreeMap::new(),
                id: tok_top.clone(),
                name: "semantic.accent".to_string(),
                kind: TokenKind::Color,
                value: serde_json::json!({}),
                alias: Some(tok_mid.clone()),
                modes: None,
                tier: None,
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
            Token {
                mode_values: std::collections::BTreeMap::new(),
                id: tok_type.clone(),
                name: "type.body".to_string(),
                kind: TokenKind::Typography,
                value: serde_json::json!({
                    "font_family": "Inter",
                    "font_size": 14,
                    "line_height": 21,
                    "font_weight": 400
                }),
                alias: None,
                modes: None,
                tier: None,
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
            Token {
                mode_values: std::collections::BTreeMap::new(),
                id: tok_space.clone(),
                name: "space.md".to_string(),
                kind: TokenKind::Spacing,
                value: serde_json::json!(16),
                alias: None,
                modes: None,
                tier: None,
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
            Token {
                mode_values: std::collections::BTreeMap::new(),
                id: tok_rad.clone(),
                name: "radius.card".to_string(),
                kind: TokenKind::Radius,
                value: serde_json::json!(12),
                alias: None,
                modes: None,
                tier: None,
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
        ];
        doc.manifest.pages[0].nodes[0].token_bindings = Some(TokenBindings {
            fill: Some(tok_top.clone()),
            radius: Some(tok_rad.clone()),
            ..TokenBindings::default()
        });
        assert!(validate_strict(&doc).is_ok());

        // Theme resolution follows multi-hop aliases
        let light = resolve_token(&doc.tokens, &tok_top, ArtworkTheme::Light).unwrap();
        let dark = resolve_token(&doc.tokens, &tok_top, ArtworkTheme::Dark).unwrap();
        assert_eq!(
            light.value,
            TypedTokenValue::Color(ColorValue {
                r: 88,
                g: 73,
                b: 213,
                a: 255
            })
        );
        assert_eq!(
            dark.value,
            TypedTokenValue::Color(ColorValue {
                r: 178,
                g: 169,
                b: 255,
                a: 255
            })
        );
        assert_eq!(
            light.alias_trail,
            vec![tok_top.clone(), tok_mid.clone(), tok_base.clone()]
        );
        assert!(would_create_alias_cycle(&doc.tokens, &tok_base, &tok_top));

        // Transitive cycle A -> B -> C -> A rejected
        let mut cyc = doc.clone();
        cyc.tokens[0].alias = Some(tok_top.clone());
        assert!(matches!(
            validate(&cyc),
            Err(ValidationError::AliasCycle(_))
        ));

        // Negative spacing rejected
        let mut neg = doc.clone();
        neg.tokens[4].value = serde_json::json!(-8);
        assert!(matches!(
            validate(&neg),
            Err(ValidationError::InvalidFormat(_))
        ));

        // DTCG export subset & warnings
        let exported = export_tokens_to_dtcg(
            &doc,
            Some(DtcgExportOptions {
                theme: ArtworkTheme::Dark,
                include_extensions: true,
            }),
        );
        assert!(
            exported
                .warnings
                .iter()
                .any(|w| w.code == "THEME_MODES_SUBSET")
        );
        assert!(
            exported
                .warnings
                .iter()
                .any(|w| w.code == "NODE_BINDINGS_OMITTED")
        );
        assert_eq!(exported.dtcg["palette"]["brand"]["$value"], "#b2a9ff");
        assert_eq!(exported.dtcg["alias"]["mid"]["$value"], "{palette.brand}");
        assert_eq!(exported.dtcg["semantic"]["accent"]["$value"], "{alias.mid}");

        let imported = import_tokens_from_dtcg(&exported.dtcg);
        assert!(imported.errors.is_empty());
        assert_eq!(imported.tokens.len(), 6);

        // Unsupported DTCG type warns; cycle errors
        let bad_dtcg = serde_json::json!({
            "fx": { "glow": { "$type": "transition", "$value": {} } },
            "x": { "$type": "color", "$value": "{y}" },
            "y": { "$type": "color", "$value": "{x}" }
        });
        let bad_import = import_tokens_from_dtcg(&bad_dtcg);
        assert!(
            bad_import
                .warnings
                .iter()
                .any(|w| w.code == "UNSUPPORTED_DTCG_TYPE")
        );
        // A shadow with no sizes is not read.
        let half = serde_json::json!({ "glow": { "$type": "shadow", "$value": {} } });
        assert!(
            import_tokens_from_dtcg(&half)
                .warnings
                .iter()
                .any(|w| w.code == "UNSUPPORTED_DTCG_VALUE")
        );
        assert!(bad_import.errors.iter().any(|e| e.code == "ALIAS_CYCLE"));
    }

    #[test]
    fn ds01_ds02_token_units_tiers_and_missing_mode_values() {
        let mut doc = basic_document();
        let tok_base = Id::parse("tok-base-space").unwrap();
        let tok_semantic = Id::parse("tok-semantic-gap").unwrap();
        let tok_component = Id::parse("tok-component-gap").unwrap();
        doc.tokens = vec![
            Token {
                mode_values: std::collections::BTreeMap::new(),
                id: tok_base.clone(),
                name: "space.base".to_string(),
                kind: TokenKind::Spacing,
                value: serde_json::json!("1rem"),
                alias: None,
                modes: None,
                tier: Some("base".to_string()),
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
            Token {
                mode_values: std::collections::BTreeMap::new(),
                id: tok_semantic.clone(),
                name: "semantic.gap".to_string(),
                kind: TokenKind::Spacing,
                value: serde_json::json!(null),
                alias: Some(tok_base.clone()),
                modes: None,
                tier: Some("semantic".to_string()),
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
            Token {
                mode_values: std::collections::BTreeMap::new(),
                id: tok_component.clone(),
                name: "component.card.gap".to_string(),
                kind: TokenKind::Spacing,
                value: serde_json::json!(null),
                alias: Some(tok_semantic.clone()),
                modes: None,
                tier: Some("component".to_string()),
                extensions: None,
                collection: None,
                description: None,
                scopes: None,
            },
        ];
        doc.manifest.pages[0].nodes[0].token_bindings = Some(TokenBindings {
            gap: Some(tok_component.clone()),
            ..TokenBindings::default()
        });
        assert!(validate_strict(&doc).is_ok());
        let resolved = resolve_token(&doc.tokens, &tok_component, ArtworkTheme::Light).unwrap();
        assert_eq!(resolved.value, TypedTokenValue::Spacing(16.0));

        // Time unit rejected with full token path.
        let mut bad = doc.clone();
        bad.tokens[0].value = serde_json::json!("150ms");
        bad.tokens[1].alias = None;
        bad.tokens[2].alias = None;
        bad.manifest.pages[0].nodes[0].token_bindings = None;
        let err = validate_strict(&bad).unwrap_err().to_string();
        assert!(err.contains("tokens[0].value"), "{err}");
        assert!(err.contains("time unit 'ms'"), "{err}");
        assert!(err.contains("space.base"), "{err}");

        // Base tier cannot alias.
        let mut base_alias = doc.clone();
        base_alias.tokens[0].alias = Some(tok_semantic.clone());
        base_alias.manifest.pages[0].nodes[0].token_bindings = None;
        let tier_err = validate_strict(&base_alias).unwrap_err().to_string();
        assert!(tier_err.contains("base token cannot alias"), "{tier_err}");

        // Mode-only token: light resolves, dark reports missing value instead of black.
        let tok_mode = Id::parse("tok-light-only").unwrap();
        let mode_tokens = vec![Token {
            mode_values: std::collections::BTreeMap::new(),
            id: tok_mode.clone(),
            name: "surface.light_only".to_string(),
            kind: TokenKind::Color,
            value: serde_json::json!(null),
            alias: None,
            modes: Some(TokenModes {
                light: Some(serde_json::json!({"r": 250, "g": 250, "b": 250, "a": 255})),
                dark: None,
            }),
            tier: None,
            extensions: None,
            collection: None,
            description: None,
            scopes: None,
        }];
        assert!(crate::tokens::validate_tokens(&mode_tokens, &[], &[]).is_ok());
        assert_eq!(
            resolve_token(&mode_tokens, &tok_mode, ArtworkTheme::Light)
                .unwrap()
                .value,
            TypedTokenValue::Color(ColorValue {
                r: 250,
                g: 250,
                b: 250,
                a: 255
            })
        );
        let dark_err = resolve_token(&mode_tokens, &tok_mode, ArtworkTheme::Dark)
            .unwrap_err()
            .to_string();
        assert!(
            dark_err.contains("no value for artwork theme"),
            "{dark_err}"
        );
        assert!(dark_err.contains("surface.light_only"), "{dark_err}");

        // DTCG rem unit maps to px; time dimension is rejected.
        let rem_import = import_tokens_from_dtcg(&serde_json::json!({
            "space": { "sm": { "$type": "dimension", "$value": "0.5rem" } }
        }));
        assert!(rem_import.errors.is_empty());
        assert_eq!(rem_import.tokens[0].value, serde_json::json!(8));
        let ms_import = import_tokens_from_dtcg(&serde_json::json!({
            "space": { "slow": { "$type": "dimension", "$value": "150ms" } }
        }));
        assert!(ms_import.tokens.is_empty());
        assert!(
            ms_import
                .warnings
                .iter()
                .any(|w| w.message.contains("time unit 'ms'"))
        );
    }

    // layout.out-of-flow.1
    fn placed_document(edit: impl FnOnce(&mut Node)) -> Document {
        let mut doc = basic_document();
        let parent_id = doc.manifest.pages[0].nodes[0].id.clone();
        let mut child = rect_node(Id::new());
        child.parent_id = Some(parent_id);
        child.placement = Some(placement::Placement {
            x: placement::AxisAnchor::End { offset: 12.0 },
            y: placement::AxisAnchor::Start { offset: 12.0 },
        });
        edit(&mut child);
        let child_id = child.id.clone();
        doc.manifest.pages[0].nodes[0].children.push(child_id);
        doc.manifest.pages[0].nodes.push(child);
        doc
    }

    #[test]
    fn placement_valid_round_trips_and_is_omitted_when_unused() {
        let doc = placed_document(|_| {});
        validate_strict(&doc).unwrap();
        let json = to_json(&doc).unwrap();
        assert!(json.contains(r#""placement":{"x":{"kind":"end","offset":12.0},"y":{"kind":"start","offset":12.0}}"#), "{json}");
        assert_eq!(from_json(&json).unwrap(), doc);
        let plain = to_json(&basic_document()).unwrap();
        assert!(
            !plain.contains("placement"),
            "unused key must not be written"
        );
    }

    #[test]
    fn placement_negative_cases_are_rejected() {
        let root_placed = {
            let mut doc = basic_document();
            doc.manifest.pages[0].nodes[0].placement = Some(placement::Placement {
                x: placement::AxisAnchor::Start { offset: 0.0 },
                y: placement::AxisAnchor::Start { offset: 0.0 },
            });
            doc
        };
        let err = validate(&root_placed).unwrap_err().to_string();
        assert!(err.contains("PLACEMENT_WITHOUT_PARENT"), "{err}");

        let nan = placed_document(|n| {
            n.placement.as_mut().unwrap().x = placement::AxisAnchor::Start { offset: f32::NAN };
        });
        assert!(matches!(
            validate(&nan),
            Err(ValidationError::NonFiniteGeometry(_))
        ));
        let huge = placed_document(|n| {
            n.placement.as_mut().unwrap().y = placement::AxisAnchor::End { offset: 2.0e9 };
        });
        assert!(matches!(
            validate(&huge),
            Err(ValidationError::InvalidDimension(..))
        ));
        let fill_without_stretch = placed_document(|n| n.size_mode.0 = SizeMode::Fill);
        let err = validate(&fill_without_stretch).unwrap_err().to_string();
        assert!(err.contains("needs a stretch anchor"), "{err}");
        let stretch_without_fill = placed_document(|n| {
            n.placement.as_mut().unwrap().y = placement::AxisAnchor::Stretch {
                start: 0.0,
                end: 0.0,
            };
        });
        let err = validate(&stretch_without_fill).unwrap_err().to_string();
        assert!(err.contains("must be fill"), "{err}");
        let stretch_ok = placed_document(|n| {
            n.size_mode.1 = SizeMode::Fill;
            n.placement.as_mut().unwrap().y = placement::AxisAnchor::Stretch {
                start: 0.0,
                end: 4.0,
            };
        });
        validate(&stretch_ok).unwrap();
    }

    #[test]
    fn old_document_without_placement_parses_and_reserializes_unchanged() {
        let json = to_json(&basic_document()).unwrap();
        let parsed = from_json(&json).unwrap();
        assert!(parsed.manifest.pages[0].nodes[0].placement.is_none());
        assert_eq!(to_json(&parsed).unwrap(), json);
    }
}
