//! Pure projection from a canonical document into the owned Rust layout and
//! CPU rasterizer. Hosts do not keep a second mutable scene. Node ids in the
//! scene are the document ids.

use crate::AdapterError;
use lh_core::surface::{CornerRadii, NodeSurface};
#[cfg(test)]
use lh_core::validate_strict;
use lh_core::{
    ComponentDiagnostic, ComponentDiagnosticCode, Document, Geometry, Id, Layout, Node, NodeKind,
    Paint, ResolvedInstance, SizeMode, ValidationError, corners_with_radius,
    effective_artwork_theme, from_json, resolve_instance, resolve_node_corners,
    resolve_node_layout, resolve_node_paint, resolve_node_typography, text_body_value_issues,
    validate_node_edits, validate_strict_sized,
};
use lh_layout::{LayoutEngine, run_layout_cached};
use lh_render::{
    BLUR_PREVIEW_BUDGET, BlendSpec, BlurSpec, BooleanSpec, ClipShape, DisplayItem, EffectExtent,
    GeometryCache, GeometryCacheStats, LocalVectorShape, MaskSpec, Rasterizer, Resampling,
    SurfaceFx, Transform, View, cull_items, hit_test, intersect_geometry, lift_preview_limits,
    place_items, placed_bounds, rasterize_cached, to_png,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::borrow::Cow;
use std::collections::HashMap;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::sync::Arc;

mod width_variant;
use width_variant::{WidthVariants, width_variants};
mod motion;
mod moved;
use moved::take_moved;

#[cfg(test)]
mod known_keys_tests;
#[cfg(test)]
mod layout_patch_tests;

/// Geometry comparison limit for this slice, in CSS px.
pub const GEOMETRY_TOLERANCE_CSS_PX: f32 = 0.5;

/// Which node kinds the projection may paint.
///
/// [`ProjectionProfile::Rectangles`] is the M1-04 path: ellipses stay
/// unpainted. [`ProjectionProfile::Shapes`] adds ellipses and text whose
/// characters come from the unpublished text body, not from the node name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProjectionProfile {
    /// Frame, rectangle and group fills.
    Rectangles,
    /// M1-04 kinds plus axis-aligned ellipses and pinned-font text.
    Shapes,
}

const NODE_KEYS_SHAPES: &[&str] = &[
    "id",
    "kind",
    "name",
    "parent_id",
    "children",
    "visible",
    "locked",
    "geometry",
    "layout",
    "size_mode",
    "min",
    "max",
    "paint",
    "asset_ref",
    "component_ref",
    "overrides",
    "semantic_role",
    "text",
    "token_bindings",
    "variant",
    "variant_tokens",
    "modes",
    "style",
    "effect_style",
    "surface",
    "opacity",
    "icon",
    "fill_color_opacity",
    "slot",
    "shape",
    "placement",
    "grid_span",
    "stack_order",
    "align_self",
    "margin",
    "keeps_space",
    "size_rel",
    "own_size",
    "grid_cell",
    "width_overrides",
    "clip_content",
    // Help for the person who draws: known, and never drawn.
    "guides",
    "layout_grids",
    "baseline_grid",
    "export_settings",
    "element",
    "link",
    "accessibility",
];

const MAX_SURFACE: f32 = 4096.0;
/// Largest |x| or |y| of a render region origin (well inside `MAX_COORDINATE`, exact in f32).
const MAX_REGION_ORIGIN: f32 = 1_000_000.0;

/// Window of the page world that [`ProjectionSession::open_region`] rasterizes (D05).
///
/// Layout still runs at the full `(width, height)` layout viewport, so responsive
/// results are identical to an unwindowed projection. Only the pixels are cut:
/// the raster is `width` x `height` and its top-left pixel is world `(x, y)`.
/// The origin may be negative or far beyond the 4096 px engine surface; the
/// size is bounded by the surface limit. Scene boxes and hit shapes stay in world
/// coordinates.
///
/// With a `scale` other than 1 the raster has that many pixels for every CSS px of the page, so its
/// `width` x `height` pixels show `width / scale` x `height / scale` of the world.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RenderRegion {
    pub x: f32,
    pub y: f32,
    pub width: u32,
    pub height: u32,
    pub scale: f32,
}

/// Raster pixels per CSS px that a region may ask for.
const REGION_SCALES: std::ops::RangeInclusive<f32> = 1.0 / 256.0..=512.0;
/// How far a window may move from the place the layout was made around, in CSS px, before the page
/// is laid out again around the new place. Up to here `f32` keeps a thousandth of a px.
const MAX_WINDOW_DRIFT: f32 = 8192.0;

/// The region a session shows, and the world point its layout and display list are counted from.
/// Numbers near a far window stay small and exact, and the window can move without a new layout.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Window {
    region: RenderRegion,
    base: (f32, f32),
}

impl Window {
    fn around(region: RenderRegion) -> Self {
        Self {
            region,
            base: (region.x.floor(), region.y.floor()),
        }
    }

    /// Where the raster shows the display list. The pixels lie on one grid that begins at the origin
    /// of the page, so a layer looks the same from every window of one scale.
    fn view(&self) -> View {
        let RenderRegion { x, y, scale, .. } = self.region;
        // The first raster pixel shows a whole number of raster pixels of the page.
        let moved = |base: f32, origin: f32| {
            let first = (f64::from(origin) * f64::from(scale)).round();
            (f64::from(base) * f64::from(scale) - first) as f32
        };
        View {
            scale,
            dx: moved(self.base.0, x),
            dy: moved(self.base.1, y),
        }
    }
}

/// Move an RGBA picture within its own buffer. What leaves it is lost; what enters it is undefined.
fn move_pixels(pixels: &mut [u8], (width, height): (u32, u32), right: i32, down: i32) {
    let row = width as usize * 4;
    let kept = row - right.unsigned_abs() as usize * 4;
    let (from_x, to_x) = if right > 0 {
        (0, row - kept)
    } else {
        (row - kept, 0)
    };
    let mut move_row = |y: i32| {
        let from = (y - down) as usize * row + from_x;
        pixels.copy_within(from..from + kept, y as usize * row + to_x);
    };
    let height = height as i32;
    if down > 0 {
        (down..height).rev().for_each(&mut move_row);
    } else {
        (0..height + down).for_each(&mut move_row);
    }
}

const WHOLE_PAGE: View = View {
    scale: 1.0,
    dx: 0.0,
    dy: 0.0,
};

impl RenderRegion {
    /// # Errors
    /// Returns [`AdapterError::InvalidViewport`] for a non-finite or fractional value, a size
    /// outside `1..=4096`, or an origin beyond `+-1_000_000`.
    pub fn new(x: f32, y: f32, width: f32, height: f32) -> Result<Self, AdapterError> {
        if [x, y].iter().any(|v| v.is_finite() && v.fract() != 0.0) {
            return Err(AdapterError::InvalidViewport(
                "fractional region is unsupported".to_string(),
            ));
        }
        Self::scaled(x, y, width, height, 1.0)
    }

    /// A region of `width` x `height` raster pixels, `scale` of them for every CSS px. The origin is
    /// a world point and may be fractional.
    ///
    /// # Errors
    /// As [`Self::new`], and for a scale outside `1/256..=512`.
    pub fn scaled(
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        scale: f32,
    ) -> Result<Self, AdapterError> {
        if ![x, y, width, height, scale].iter().all(|v| v.is_finite()) {
            return Err(AdapterError::InvalidViewport(
                "non-finite region".to_string(),
            ));
        }
        if [width, height].iter().any(|v| v.fract() != 0.0) {
            return Err(AdapterError::InvalidViewport(
                "fractional region is unsupported".to_string(),
            ));
        }
        if !(1.0..=MAX_SURFACE).contains(&width) || !(1.0..=MAX_SURFACE).contains(&height) {
            return Err(AdapterError::InvalidViewport(
                "region size must be within 1..=4096 px".to_string(),
            ));
        }
        if !REGION_SCALES.contains(&scale) {
            return Err(AdapterError::InvalidViewport(
                "region scale must be within 1/256..=512".to_string(),
            ));
        }
        if x.abs() > MAX_REGION_ORIGIN || y.abs() > MAX_REGION_ORIGIN {
            return Err(AdapterError::InvalidViewport(
                "region origin must be within +-1000000 CSS px".to_string(),
            ));
        }
        Ok(Self {
            x,
            y,
            width: width as u32,
            height: height as u32,
            scale,
        })
    }
}

/// Move every root node by `(-dx, -dy)` so a region origin lands at the raster origin.
/// Children are parent-relative and stay put.
fn shift_roots(document: &mut Document, dx: f32, dy: f32) {
    for page in &mut document.manifest.pages {
        for node in &mut page.nodes {
            if node.parent_id.is_none() {
                node.geometry.x -= dx;
                node.geometry.y -= dy;
            }
        }
    }
}

/// Put scene boxes and hit shapes of a shifted projection back into world coordinates.
fn unshift_scene_nodes(nodes: &mut [SceneNode], dx: f32, dy: f32) {
    for node in nodes {
        node.x += dx;
        node.y += dy;
        if let Some(hit) = node.hit.as_mut() {
            shift_hit(hit, dx, dy);
        }
        for slot in &mut node.slots {
            slot.x += dx;
            slot.y += dy;
        }
        if let Some(spill) = node.spill.as_mut() {
            spill.x += dx;
            spill.y += dy;
        }
    }
}

fn shift_hit(hit: &mut SceneHit, dx: f32, dy: f32) {
    for ring in hit.regions.iter_mut().chain(hit.polys.iter_mut()) {
        for point in ring {
            point.0 += dx;
            point.1 += dy;
        }
    }
    for disc in &mut hit.discs {
        disc.0 += dx;
        disc.1 += dy;
    }
}

const NODE_KEYS: &[&str] = &[
    "id",
    "kind",
    "name",
    "parent_id",
    "children",
    "visible",
    "locked",
    "geometry",
    "layout",
    "size_mode",
    "min",
    "max",
    "paint",
    "asset_ref",
    "component_ref",
    "overrides",
    "semantic_role",
    "surface",
    "opacity",
    "icon",
    "fill_color_opacity",
    "slot",
    "shape",
    "placement",
    "grid_span",
    "stack_order",
    "align_self",
    "margin",
    "keeps_space",
    "size_rel",
    "own_size",
    "grid_cell",
    "width_overrides",
    "clip_content",
    // Help for the person who draws: known, and never drawn.
    "guides",
    "layout_grids",
    "baseline_grid",
    "export_settings",
    "element",
    "link",
    "accessibility",
];

const DOCUMENT_KEYS: &[&str] = &[
    "manifest",
    "tokens",
    "components",
    "quality_reviews",
    "library",
    "fonts",
    "token_collections",
    "styles",
    "component_sets",
    "script_fonts",
    "animated_pictures",
    "export_presets",
];

const MANIFEST_KEYS: &[&str] = &[
    "format_version",
    "document_id",
    "project_id",
    "title",
    "created_at",
    "updated_at",
    "pages",
    "active_branch",
    "revision",
    "artwork_theme",
    "breakpoints",
    "language",
    "required_features",
    // Site settings for search and sharing (`site.search.1`): known, and never drawn.
    "site",
];

const PAGE_KEYS: &[&str] = &[
    "id",
    "name",
    "nodes",
    "ordered_root_ids",
    "prototype",
    "canvas_color",
    "modes",
    "language",
    // Editor data of a page: known, and never drawn.
    "guides",
    "sections",
    "export_areas",
    // Web settings for search and sharing (`site.search.1`): known, and never drawn.
    "web",
];

const TOKEN_KEYS: &[&str] = &[
    "id",
    "name",
    "kind",
    "value",
    "alias",
    "modes",
    "tier",
    "extensions",
    "collection",
    "description",
    "scopes",
    "mode_values",
];

const GEOMETRY_KEYS: &[&str] = &["x", "y", "width", "height", "rotation"];
const LAYOUT_BODY_KEYS: &[&str] = &[
    "gap",
    "padding",
    "align",
    "distribute",
    "reverse",
    "stacking",
    "baseline",
    "strokes_take_space",
];
const WRAP_BODY_KEYS: &[&str] = &[
    "gap",
    "row_gap",
    "padding",
    "align",
    "distribute",
    "align_content",
    "reverse",
    "stacking",
    "baseline",
    "strokes_take_space",
];
const GRID_BODY_KEYS: &[&str] = &[
    "columns",
    "gap",
    "row_gap",
    "padding",
    "align",
    "column_tracks",
    "row_tracks",
    "stacking",
    "baseline",
    "strokes_take_space",
];
const PADDING_KEYS: &[&str] = &["top", "right", "bottom", "left"];
const SOLID_KEYS: &[&str] = &["r", "g", "b", "a"];

/// One canonical node after layout. `id` is the document id.
///
/// The box is upright: the picture shows it turned by `rotation` degrees about its centre. The turn
/// of the layers around it is included, so a layer inside a rotated one has a moved box.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneNode {
    pub id: String,
    pub kind: String,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    /// Degrees, absent for an upright box.
    #[serde(skip_serializing_if = "is_upright")]
    pub rotation: f32,
    pub painted: bool,
    /// Canvas-space hit shape of a path node, rotated or not (ED31). Absent otherwise,
    /// so the scene JSON of every other node is unchanged.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hit: Option<SceneHit>,
    /// Where the links of the text are (`text.runs.1`). Absent for a layer without one.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<SceneLink>,
    /// Where the slots of an instance stand (`components.slots.2`). Absent for every other layer.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub slots: Vec<SceneSlot>,
    /// Where the layers inside an instance that have a link stand (`links.site.1`): those layers have no scene node
    /// of their own. Cut by the frames around them. Absent otherwise, so the scene JSON of every other node is
    /// unchanged.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub inner_links: Vec<SceneInnerLink>,
    /// The way of ids from the page instance to a nested instance: the page instance's id, then
    /// the template layer ids down to the instance layer. Only on a nested instance, whose id
    /// (`<instance>__<layer>`) cannot be built again safely.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<Vec<String>>,
    /// The upright box around an instance and the painted layers inside it, when one of them reaches
    /// past the instance's own box: those layers have no scene node of their own. Absent otherwise,
    /// so the scene JSON of every other node is unchanged.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spill: Option<SceneBox>,
}

/// The link of one layer inside an instance, where the engine drew that layer: canvas px, an upright box turned
/// by `rotation` degrees about its own centre.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SceneInnerLink {
    /// The id of the layer in the component (of the nested one, for a layer of a nested instance).
    pub layer: String,
    pub url: String,
    /// The words of a text, or the name of the layer.
    pub name: String,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    #[serde(skip_serializing_if = "is_upright")]
    pub rotation: f32,
}

/// An upright box in canvas px.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct SceneBox {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

/// The frame of one slot of an instance, in canvas px: an upright box turned by `rotation` degrees
/// about its own centre.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneSlot {
    /// The `id` of the slot.
    pub id: String,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    #[serde(skip_serializing_if = "is_upright")]
    pub rotation: f32,
    /// False when neither content nor an example is visible in it.
    pub shows: bool,
    /// Where the columns and rows of a slot frame that is a grid stand, counted from the slot.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tracks: Option<SceneTracks>,
    /// The copy is hidden: the slot is not drawn, and only says how much room its content has.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SceneTracks {
    pub columns: Vec<(f32, f32)>,
    pub rows: Vec<(f32, f32)>,
}

/// `[left, top, right, bottom]` of a box as it is drawn, turned about its centre.
fn turned_edges(at: &Geometry) -> [f32; 4] {
    let (sin, cos) = at.rotation.to_radians().sin_cos();
    let width = (at.width * cos).abs() + (at.height * sin).abs();
    let height = (at.width * sin).abs() + (at.height * cos).abs();
    let (x, y) = (at.x + at.width / 2.0, at.y + at.height / 2.0);
    [
        x - width / 2.0,
        y - height / 2.0,
        x + width / 2.0,
        y + height / 2.0,
    ]
}

/// The box around `own` and every box of `inside`, or `None` when those stay within `own`.
fn spilled(own: [f32; 4], inside: impl Iterator<Item = [f32; 4]>) -> Option<SceneBox> {
    let all = inside.fold(own, |all, at| {
        [
            all[0].min(at[0]),
            all[1].min(at[1]),
            all[2].max(at[2]),
            all[3].max(at[3]),
        ]
    });
    let past = all
        .iter()
        .zip(own)
        .any(|(all, own)| (all - own).abs() > 0.01);
    past.then(|| SceneBox {
        x: all[0],
        y: all[1],
        width: all[2] - all[0],
        height: all[3] - all[1],
    })
}

/// One stretch of a link on one line, in canvas px: an upright box turned by `rotation` degrees
/// about its own centre.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneLink {
    pub url: String,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    #[serde(skip_serializing_if = "is_upright")]
    pub rotation: f32,
}

/// The boxes of the links of a layer as the picture shows them: cut to the box of the layer, as its
/// letters are, and turned with it.
fn place_links(links: &[(String, lh_text::LinkBox)], placed: Geometry) -> Vec<SceneLink> {
    let centre = (
        placed.x + placed.width / 2.0,
        placed.y + placed.height / 2.0,
    );
    let turn = Transform::rotate_about(0.0, 0.0, placed.rotation);
    links
        .iter()
        .filter_map(|(url, link)| {
            let left = link.x.max(placed.x);
            let top = link.y.max(placed.y);
            let width = (link.x + link.width).min(placed.x + placed.width) - left;
            let height = (link.y + link.height).min(placed.y + placed.height) - top;
            if width <= 0.0 || height <= 0.0 {
                return None;
            }
            let (dx, dy) = turn.point(left + width / 2.0 - centre.0, top + height / 2.0 - centre.1);
            Some(SceneLink {
                url: url.clone(),
                x: centre.0 + dx - width / 2.0,
                y: centre.1 + dy - height / 2.0,
                width,
                height,
                rotation: placed.rotation,
            })
        })
        .collect()
}

#[allow(clippy::trivially_copy_pass_by_ref)] // serde passes the field by reference
fn is_upright(rotation: &f32) -> bool {
    *rotation == 0.0
}

/// What a click can land on, in canvas px: filled closed regions, convex
/// stroke polygons and round stroke discs `[cx, cy, r]`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneHit {
    pub regions: Vec<Vec<(f32, f32)>>,
    pub polys: Vec<Vec<(f32, f32)>>,
    pub discs: Vec<(f32, f32, f32)>,
}

/// What a layer with a shape draws in its laid-out box (`shapes.1`): its surface with the outline
/// as curves. `None` for every other layer.
fn outlined(node: &Node, placed: &Geometry) -> Option<NodeSurface> {
    node.shape.as_ref().map(|shape| {
        lh_core::shapes::shape_surface(shape, node.surface.as_ref(), placed.width, placed.height)
    })
}

/// Hit shape of a path node, from the placement the painter uses.
fn scene_hit(node: &Node, paint: &Paint, placed: &Geometry) -> Option<SceneHit> {
    let surface = match outlined(node, placed) {
        Some(outline) => Cow::Owned(outline),
        None => Cow::Borrowed(node.surface.as_ref()?),
    };
    if node.kind == NodeKind::Text || image_asset(node).is_some() {
        return None;
    }
    let placement = lh_render::surface_path::Placement {
        rect: *placed,
        transform: Transform::identity(),
    };
    let shape = lh_render::surface_path::hit_shape(&surface, paint, &placement)?;
    Some(SceneHit {
        regions: shape.regions,
        polys: shape.polys,
        discs: shape.discs,
    })
}

/// Explicit reason a feature was not painted or not resolved.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub code: String,
    pub node_id: Option<String>,
    pub message: String,
    /// Character ranges the diagnostic refers to (missing glyphs). Indexes are
    /// Unicode scalar positions in the node's logical text, which is unchanged.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ranges: Option<Vec<CharRange>>,
}

/// A run of characters a diagnostic points at, as scalar indexes `[start, end)`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CharRange {
    pub start: usize,
    pub end: usize,
    /// Code point label such as `U+2603`.
    pub codepoint: String,
}

/// Derived scene. The document revision is echoed, not advanced.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scene {
    pub revision: u64,
    pub width: u32,
    pub height: u32,
    pub layout_content_hash: String,
    pub nodes: Vec<SceneNode>,
    pub diagnostics: Vec<Diagnostic>,
    /// Where each grid put its columns and rows; absent without a grid.
    pub grids: Vec<SceneGrid>,
}

/// The columns and rows of a grid as `[start, size]` in CSS px, counted from the box of the grid.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SceneGrid {
    pub id: String,
    pub columns: Vec<(f32, f32)>,
    pub rows: Vec<(f32, f32)>,
}

#[derive(Clone)]
struct FieldScan {
    node_extra: BTreeMap<String, Vec<String>>,
    document_extra: Vec<String>,
}

/// Render-work counters for one projection or patch (PF04/PF07/PF08).
///
/// `drawn`/`culled` count display items rasterized vs skipped as off-surface.
/// `pixels_redrawn` counts pixels touched by a dirty-rect update; `full_redraw`
/// is true when the whole surface was refreshed (unknown effect extent or a
/// full sync). `dirty_rects` are the surface regions refreshed by a patch.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameStats {
    pub mode: String,
    pub drawn: usize,
    pub culled: usize,
    pub pixels_redrawn: u64,
    pub full_redraw: bool,
    pub dirty_rects: Vec<DirtyRect>,
}

/// A surface region refreshed by a dirty-rect update, in CSS px (PF07).
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirtyRect {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

/// One node field diff applied by the incremental patch path (PF06).
#[derive(Debug, Clone, Deserialize)]
pub struct NodeChange {
    pub id: String,
    pub fields: Map<String, Value>,
}

/// Node fields the patch path may apply in place. Anything else forces a full
/// synchronization on the host side.
const PATCHABLE_NODE_FIELDS: &[&str] = &[
    "geometry",
    "paint",
    "visible",
    "locked",
    "name",
    "text",
    "size_mode",
    "min",
    "max",
    "layout",
    "surface",
    "opacity",
    "shape",
    // A patch that changes only the drawing order of siblings.
    "stack_order",
    "align_self",
    "margin",
    "keeps_space",
    "size_rel",
];

/// Where the named layers of the pages stand: page and place in its list. An edit of thousands of layers asks
/// for each of them, and a search of the pages for each was most of its time.
fn node_places<'a>(
    document: &Document,
    ids: impl IntoIterator<Item = &'a str>,
) -> HashMap<&'a str, (usize, usize)> {
    let wanted: HashSet<&'a str> = ids.into_iter().collect();
    let mut places = HashMap::with_capacity(wanted.len());
    for (page_at, page) in document.manifest.pages.iter().enumerate() {
        for (node_at, node) in page.nodes.iter().enumerate() {
            if let Some(id) = wanted.get(node.id.as_str()) {
                places.entry(*id).or_insert((page_at, node_at));
            }
        }
    }
    places
}

/// Apply field diffs to a cloned document. Rejects unsupported fields and
/// missing nodes so the caller keeps the last correct content.
fn apply_node_changes(document: &mut Document, changes: &[NodeChange]) -> Result<(), AdapterError> {
    let places = node_places(document, changes.iter().map(|change| change.id.as_str()));
    for change in changes {
        let Some(&(page_at, node_at)) = places.get(change.id.as_str()) else {
            return Err(AdapterError::Document(format!(
                "PATCH_MISSING_NODE: {} is not in the retained document",
                change.id
            )));
        };
        let node = &mut document.manifest.pages[page_at].nodes[node_at];
        let mut node_value =
            serde_json::to_value(&*node).map_err(|err| AdapterError::Document(err.to_string()))?;
        for (field, value) in &change.fields {
            if !PATCHABLE_NODE_FIELDS.contains(&field.as_str()) {
                return Err(AdapterError::Document(format!(
                    "UNSUPPORTED_PATCH_FIELD: {field} on node {}",
                    change.id
                )));
            }
            node_value[field] = value.clone();
        }
        *node = serde_json::from_value(node_value)
            .map_err(|err| AdapterError::Document(err.to_string()))?;
    }
    Ok(())
}

fn union_geom(a: Geometry, b: Geometry) -> Geometry {
    let x0 = a.x.min(b.x);
    let y0 = a.y.min(b.y);
    let x1 = (a.x + a.width).max(b.x + b.width);
    let y1 = (a.y + a.height).max(b.y + b.height);
    Geometry {
        x: x0,
        y: y0,
        width: x1 - x0,
        height: y1 - y0,
        rotation: 0.0,
    }
}

fn overlaps(a: Geometry, b: Geometry) -> bool {
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/// Merge overlapping rectangles so a dirty region is counted and redrawn once.
fn merge_regions(regions: Vec<Geometry>) -> Vec<Geometry> {
    let mut merged: Vec<Geometry> = Vec::new();
    for region in regions {
        let mut current = region;
        let mut index = 0;
        while index < merged.len() {
            if overlaps(current, merged[index]) {
                current = union_geom(current, merged[index]);
                merged.swap_remove(index);
            } else {
                index += 1;
            }
        }
        merged.push(current);
    }
    merged
}

/// How far a node's own ink can reach beyond its box, in CSS px, or `None` when that cannot be
/// bounded here (instance expansion, a text trimmed to its cap height). Other text is clipped to its
/// own box, so its ink ends there.
/// Includes a 2 px antialiasing pad.
/// Effects of unknown extent (blur, mask, path geometry...) never reach this: they force a full
/// redraw earlier through `unknown_effect`.
fn ink_margin(node: &Node) -> Option<f32> {
    const AA_PAD: f32 = 2.0;
    // The letters of a trimmed text and the markers of a list, hanging ones above all, reach out of
    // the box by an amount that only shaping knows.
    let reaches_out = node
        .text
        .as_ref()
        .is_some_and(|b| b.layout.trim.is_some() || !b.list_items.is_empty());
    if node.kind == NodeKind::Instance || reaches_out {
        return None;
    }
    let mut margin = 0.0_f32;
    if let Some(surface) = &node.surface {
        if lh_render::surface_fx::has_unbounded_effect(surface) {
            return None;
        }
        // The corners of a shape are sharp, so its joins stand out as those of a path do.
        margin = if node.shape.is_some() {
            lh_render::ink_margin(&NodeSurface {
                computed_outline: true,
                ..surface.clone()
            })
        } else {
            lh_render::ink_margin(surface)
        }
        .max(0.0);
    }
    margin.is_finite().then_some(margin + AA_PAD)
}

/// The nodes whose own look differs between two documents, or `None` when more than nodes changed
/// (tokens, components, pages, theme, ...), so nothing can be said about where the pixels differ.
///
/// A list of children that only lost or gained entries changes nothing for the ones that stay: they
/// keep their order. The added and removed layers are found by [`dirty_regions`] through their
/// boxes. Any other order of the children counts as a change of the parent, which takes everything
/// in it along; another order of the roots has no parent and gives `None`.
fn changed_nodes<'a>(old: &'a Document, new: &'a Document) -> Option<Vec<&'a str>> {
    fn same_order(old: &[Id], new: &[Id]) -> bool {
        let (before, after): (HashSet<&Id>, HashSet<&Id>) =
            (old.iter().collect(), new.iter().collect());
        old.iter()
            .filter(|id| after.contains(id))
            .eq(new.iter().filter(|id| before.contains(id)))
    }
    let (a, b) = (&old.manifest, &new.manifest);
    let same_ground = old.tokens == new.tokens
        && old.components == new.components
        && old.library == new.library
        // A set says which variant a width draws, so instances change that are stored as before.
        && old.component_sets == new.component_sets
        // A saved style, like a page's mode below, reaches layers that did not change themselves.
        && old.styles == new.styles
        && a.document_id == b.document_id
        && a.artwork_theme == b.artwork_theme
        && a.breakpoints == b.breakpoints
        && a.language == b.language
        && a.pages.len() == b.pages.len();
    if !same_ground {
        return None;
    }
    let mut changed = Vec::new();
    for (before, after) in a.pages.iter().zip(&b.pages) {
        if before.id != after.id
            || before.modes != after.modes
            || before.language != after.language
            || !same_order(&before.ordered_root_ids, &after.ordered_root_ids)
        {
            return None;
        }
        let old_nodes: HashMap<&Id, &Node> = before.nodes.iter().map(|n| (&n.id, n)).collect();
        for node in &after.nodes {
            let Some(old_node) = old_nodes.get(&node.id) else {
                changed.push(node.id.as_str());
                continue;
            };
            let same = *old_node == node
                || (same_order(&old_node.children, &node.children) && {
                    let mut with_new_children = (*old_node).clone();
                    with_new_children.children.clone_from(&node.children);
                    with_new_children == *node
                });
            if !same {
                changed.push(node.id.as_str());
            }
        }
        let kept: HashSet<&Id> = after.nodes.iter().map(|n| &n.id).collect();
        let gone = before.nodes.iter().filter(|n| !kept.contains(&n.id));
        changed.extend(gone.map(|n| n.id.as_str()));
    }
    Some(changed)
}

/// Dirty regions for a patch (PF07), in raster pixels, or `None` when the patch must redraw the
/// whole surface because some affected node's ink cannot be bounded.
///
/// A node is affected when its fields changed, when its box moved or resized (layout ripple: a
/// resized child moves its siblings, a hug-sized parent grows), when it appeared in or left the
/// scene, or when it is a descendant of a changed node (hiding or moving a parent changes the
/// pixels of its children). Each affected node contributes its old and its new box, grown by its
/// ink margin, taken to the raster (`origin` is the world point the display list is counted from, a
/// region session shows a part of it at its own scale), rounded outwards to whole pixels, clamped to
/// the surface and merged.
#[allow(clippy::too_many_arguments)]
fn dirty_regions(
    old_doc: &Document,
    new_doc: &Document,
    old_scene: &Scene,
    new_scene: &Scene,
    changed: &[&str],
    origin: (f32, f32),
    view: &View,
    width: u32,
    height: u32,
) -> Option<Vec<Geometry>> {
    fn boxes(scene: &Scene) -> BTreeMap<&str, (f32, f32, f32, f32, f32)> {
        scene
            .nodes
            .iter()
            .map(|n| (n.id.as_str(), (n.x, n.y, n.width, n.height, n.rotation)))
            .collect()
    }
    fn nodes_of(doc: &Document) -> BTreeMap<&str, &Node> {
        doc.manifest
            .pages
            .iter()
            .flat_map(|page| page.nodes.iter())
            .map(|node| (node.id.as_str(), node))
            .collect()
    }
    let old_boxes = boxes(old_scene);
    let new_boxes = boxes(new_scene);
    let old_nodes = nodes_of(old_doc);
    let new_nodes = nodes_of(new_doc);

    let mut affected: BTreeSet<&str> = changed.iter().copied().collect();
    for (id, bounds) in &new_boxes {
        if old_boxes.get(id) != Some(bounds) {
            affected.insert(id);
        }
    }
    for id in old_boxes.keys() {
        if !new_boxes.contains_key(id) {
            affected.insert(id);
        }
    }
    // Descendants of every affected node: their paint or clip depends on an ancestor.
    let mut stack: Vec<&str> = affected.iter().copied().collect();
    while let Some(id) = stack.pop() {
        for node in [old_nodes.get(id), new_nodes.get(id)].into_iter().flatten() {
            for child in &node.children {
                if affected.insert(child.as_str()) {
                    stack.push(child.as_str());
                }
            }
        }
    }

    let surface = Geometry {
        x: 0.0,
        y: 0.0,
        width: width as f32,
        height: height as f32,
        rotation: 0.0,
    };
    let mut regions = Vec::new();
    for id in affected {
        for (bounds, node) in [
            (old_boxes.get(id), old_nodes.get(id)),
            (new_boxes.get(id), new_nodes.get(id)),
        ] {
            let Some(&(x, y, w, h, rotation)) = bounds else {
                continue;
            };
            // The box says nothing about where a turned layer has its ink.
            if rotation != 0.0 {
                return None;
            }
            let upright = Geometry {
                x: x - origin.0,
                y: y - origin.1,
                width: w,
                height: h,
                rotation: 0.0,
            };
            let clamped = intersect_geometry(ink_rect(upright, ink_margin(node?)?, view)?, surface);
            if clamped.width > 0.0 && clamped.height > 0.0 {
                regions.push(clamped);
            }
        }
    }
    Some(merge_regions(regions))
}

/// The whole raster px that the ink of an upright box can touch, `margin` CSS px beyond it, or `None`
/// when that is no finite area.
fn ink_rect(upright: Geometry, margin: f32, view: &View) -> Option<Geometry> {
    let ink = view.rect(&Geometry {
        x: upright.x - margin,
        y: upright.y - margin,
        width: upright.width + 2.0 * margin,
        height: upright.height + 2.0 * margin,
        rotation: 0.0,
    });
    // Zoomed out, the pad of the margin is less than the pixel an edge is smoothed over.
    let x0 = (ink.x - 1.0).floor();
    let y0 = (ink.y - 1.0).floor();
    let x1 = (ink.x + ink.width + 1.0).ceil();
    let y1 = (ink.y + ink.height + 1.0).ceil();
    [x0, y0, x1, y1]
        .iter()
        .all(|v| v.is_finite())
        .then_some(Geometry {
            x: x0,
            y: y0,
            width: x1 - x0,
            height: y1 - y0,
            rotation: 0.0,
        })
}

/// The assets the items paint as image layers, faded ones included, with the box each covers in
/// raster px.
fn image_layers(items: &[DisplayItem]) -> Vec<(&Arc<str>, Geometry)> {
    fn collect<'a>(item: &'a DisplayItem, out: &mut Vec<(&'a Arc<str>, Geometry)>) {
        match item {
            DisplayItem::Clipped { item, .. } => collect(item, out),
            DisplayItem::Faded { items, .. } => items.iter().for_each(|item| collect(item, out)),
            DisplayItem::Surface {
                image: Some(asset),
                rect,
                transform,
                ..
            } => out.push((asset, placed_bounds(rect, transform))),
            _ => {}
        }
    }
    let mut out = Vec::new();
    items.iter().for_each(|item| collect(item, &mut out));
    out
}

/// Raster regions of the image layers whose asset was registered, replaced or removed since `drawn`.
/// Layers inside an effect (mask, boolean, blended group) are not looked for: a document with one is
/// always redrawn whole.
fn changed_image_regions(
    items: &[DisplayItem],
    drawn: &HashMap<Arc<str>, u64>,
    view: &View,
    width: u32,
    height: u32,
) -> Vec<Geometry> {
    let surface = Geometry {
        x: 0.0,
        y: 0.0,
        width: width as f32,
        height: height as f32,
        rotation: 0.0,
    };
    let changed = image_layers(items).into_iter().filter(|(asset, _)| {
        drawn.get(*asset).copied() != Some(lh_render::assets::layer_version(asset))
    });
    changed
        .map(|(_, bounds)| {
            let bounds = view.rect(&bounds);
            let (x, y) = (bounds.x.floor(), bounds.y.floor());
            let whole = Geometry {
                x,
                y,
                width: (bounds.x + bounds.width).ceil() - x,
                height: (bounds.y + bounds.height).ceil() - y,
                rotation: 0.0,
            };
            intersect_geometry(whole, surface)
        })
        .filter(|region| region.width > 0.0 && region.height > 0.0)
        .collect()
}

/// Owned raster and hit-test resources for one projection.
#[derive(Debug)]
pub struct ProjectionSession {
    disposed: bool,
    scene: Option<Scene>,
    items: Vec<DisplayItem>,
    png: Vec<u8>,
    rgba: Vec<u8>,
    document: Option<Document>,
    /// Width and height the layout ran at.
    viewport: (f32, f32),
    profile: ProjectionProfile,
    rasterized: bool,
    /// Dirty regions of a [`Self::patch_layout`] and the pixels they are drawn into, until
    /// [`Self::rasterize_pending`] runs.
    pending: Option<(Vec<Geometry>, Vec<u8>)>,
    /// Versions of the image-layer assets the pixels show, so a patch after a registration redraws
    /// those layers. Empty until [`Self::rasterize_pending`] ran.
    drawn_images: HashMap<Arc<str>, u64>,
    /// True when the document carries fields the projection cannot bound
    /// (unsupported node/document fields). Effects of unknown extent force a
    /// full redraw and disable culling (PF07/PF08 negative paths).
    unknown_effect: bool,
    font_dirty: bool,
    stats: FrameStats,
    font_catalog: lh_text::FontCatalog,
    texts: TextStore,
    geom_cache: GeometryCache,
    /// Set when opened with [`Self::open_region`]: the raster shows this window of the world.
    window: Option<Window>,
    /// The pixels go to a file: no effect is left out to keep them fast.
    full_effects: bool,
    /// K07: what the last projection kept so a field patch can reuse it (engine boxes, field
    /// scan, document size). `None` forces the next patch through a full rebuild.
    retained: Option<Retained>,
}

/// Glyph outlines in canvas px, shared by the display list and the session's [`TextStore`].
type Outlines = Arc<Vec<Vec<(f32, f32)>>>;

/// The outlines of a text whose parts differ in colour, cut into stretches of one paint in the
/// order they are drawn. Empty for a text of one colour without emoji.
type ColourRuns = Arc<Vec<Stretch>>;

/// Outlines of one paint that follow each other.
struct Stretch {
    /// `None`: the paint of the layer.
    colour: Option<Paint>,
    /// An emoji keeps its colours: fills and strokes on the letters pass it by.
    emoji: bool,
    contours: Outlines,
}

/// What a layer's text is drawn with.
#[derive(Default, Clone)]
struct DrawnText {
    contours: Outlines,
    colours: ColourRuns,
    /// The links with their address, in canvas px before the layer is turned or cut.
    links: Vec<(String, lh_text::LinkBox)>,
    /// Px the ink reaches past the box on each side and above and below it: hanging bullets, and the
    /// letters of a trimmed text.
    bleed: [f32; 2],
}

/// `contours` cut where their paint changes, each outline moved and not copied. `paints` is parallel
/// to them, or empty for a text of one paint.
fn cut_by_paint(contours: Vec<Vec<(f32, f32)>>, paints: &[u16]) -> Vec<(u16, Outlines)> {
    let mut parts: Vec<(u16, Vec<_>)> = Vec::new();
    for (at, contour) in contours.into_iter().enumerate() {
        let paint = paints.get(at).copied().unwrap_or(0);
        match parts.last_mut() {
            Some((last, part)) if *last == paint => part.push(contour),
            _ => parts.push((paint, vec![contour])),
        }
    }
    parts
        .into_iter()
        .map(|(paint, part)| (paint, Arc::new(part)))
        .collect()
}

/// The colour of each part, whose paint is the number of a colour of a range, or for an emoji a
/// number of `palette` or the colour of its text. Empty for a text of one colour without emoji.
fn colour_runs(
    parts: &[(u16, Outlines)],
    colors: &[lh_core::TextColor],
    palette: &[[u8; 4]],
) -> ColourRuns {
    let emoji_bits = lh_text::EMOJI_COLOR | lh_text::EMOJI_TEXT;
    if colors.is_empty() && !parts.iter().any(|(paint, _)| paint & emoji_bits != 0) {
        return ColourRuns::default();
    }
    let solid = |r, g, b, a| Paint::Solid { r, g, b, a };
    let of_range = |paint: u16| {
        usize::from(paint)
            .checked_sub(1)
            .and_then(|at| colors.get(at))
            .map(|c| solid(c.r, c.g, c.b, c.a))
    };
    let stretches = parts.iter().map(|(paint, contours)| {
        let paint = *paint;
        let colour = if paint & lh_text::EMOJI_COLOR != 0 {
            palette
                .get(usize::from(paint & !lh_text::EMOJI_COLOR))
                .map(|&[r, g, b, a]| solid(r, g, b, a))
        } else {
            of_range(paint & !lh_text::EMOJI_TEXT)
        };
        Stretch {
            colour,
            emoji: paint & emoji_bits != 0,
            contours: contours.clone(),
        }
    });
    Arc::new(stretches.collect())
}

/// Every outline of a text drawn in one paint: the store's own memory when it is one part.
fn in_one_piece(parts: &[(u16, Outlines)]) -> Outlines {
    match parts {
        [] => Outlines::default(),
        [(_, only)] => only.clone(),
        _ => Arc::new(
            parts
                .iter()
                .flat_map(|(_, contours)| contours.iter().cloned())
                .collect(),
        ),
    }
}

/// Whether a text layer has an emoji the document draws with the emoji font. It paints even where
/// the layer has no fill.
fn has_emoji_ink(node: &Node, texts: &TextStore) -> bool {
    texts.draws_emoji()
        && node.kind == NodeKind::Text
        && node
            .text
            .as_ref()
            .is_some_and(|body| lh_text::has_emoji(&body.characters))
}

/// The ranges of a text layer as they are shaped, or nothing for a text of one style.
fn layer_runs(
    node: &Node,
    typography: Option<&lh_core::TypographyValue>,
    range: Option<f32>,
    font_catalog: &lh_text::FontCatalog,
    fonts: &[lh_core::ProjectFont],
) -> lh_text::ResolvedRuns {
    let Some(body) = node.text.as_ref().filter(|body| !body.runs.is_empty()) else {
        return lh_text::ResolvedRuns::default();
    };
    let own_face = typography.map_or(Cow::from(body.font_id.as_str()), |t| {
        typography_font(font_catalog, fonts, t, &body.font_id).0
    });
    let base = lh_core::base_face(
        &body.font_id,
        typography.map(|t| (t.font_family.as_str(), t.font_weight)),
        fonts,
    );
    // The size of a width range stands over the text style; a run with a size of its own keeps it.
    let size = range.unwrap_or_else(|| typography.map_or(body.font_size, |t| t.font_size));
    lh_text::resolve_runs(&body.characters, &body.runs, &own_face, &base, size, fonts)
}

/// The parts of `node` at each size a width range gives it, for the engine to take one of.
fn range_runs(
    node: &Node,
    typography: Option<&lh_core::TypographyValue>,
    font_catalog: &lh_text::FontCatalog,
    fonts: &[lh_core::ProjectFont],
) -> Vec<(f32, Vec<lh_text::TextSpan>, Option<String>)> {
    if node.text.as_ref().is_none_or(|body| body.runs.is_empty()) {
        return Vec::new();
    }
    node.width_overrides
        .iter()
        .filter_map(|entry| entry.set.text_values()?.font_size)
        .map(|size| {
            let runs = layer_runs(node, typography, Some(size), font_catalog, fonts);
            (size, runs.spans, runs.shown)
        })
        .collect()
}

/// Everything the shaper is given for one text layer; equal inputs give equal outlines.
#[derive(Debug, PartialEq)]
struct TextInput {
    font_epoch: u64,
    font_id: String,
    characters: String,
    /// Font size, paragraph width and origin as bits, so the comparison is exact.
    numbers: [u32; 4],
    style: lh_text::TextStyleOptions,
}

/// The shaped text of one layer and what it was shaped from.
#[derive(Debug)]
struct ShapedText {
    input: TextInput,
    /// The outlines in drawing order, cut where their paint changes, each with the number of its
    /// paint in the spans.
    parts: Vec<(u16, Outlines)>,
    /// The colours of its emoji.
    palette: Vec<[u8; 4]>,
    /// Where the links of the text stand.
    links: Vec<lh_text::LinkBox>,
    bleed: [f32; 2],
    fallbacks: Vec<lh_text::FallbackUsage>,
    missing_glyphs: Option<lh_text::MissingGlyphReport>,
}

/// Text state of a session (PF13): paragraph measures, and the shaped text of every layer of the
/// last projection. The bounded cache of `lh_text` holds 1024 texts, so on a page with more of them
/// each edit shaped every text again. Here a layer keeps its outlines for as long as it is on the
/// page and its input stays the same; the display list shares them, so they are held once.
#[derive(Debug, Default)]
struct TextStore {
    measures: lh_text::TextCache,
    shown: HashMap<String, ShapedText>,
    /// Texts of the projection before this one that were not asked for yet.
    previous: HashMap<String, ShapedText>,
    hits: u64,
    misses: u64,
    invalidations: u64,
    /// The document of the projection draws emoji with the emoji font (`text.emoji.1`).
    emoji: bool,
    /// The language it draws Japanese and Korean in (`text.cjk.1`).
    cjk: Option<lh_core::TextLanguage>,
}

impl TextStore {
    /// Emoji are asked for and their font is there.
    fn draws_emoji(&self) -> bool {
        self.emoji && lh_text::has_emoji_font()
    }

    /// Texts that this projection does not ask for (deleted, hidden) are dropped by the next one.
    fn start_projection(&mut self) {
        self.previous = std::mem::take(&mut self.shown);
    }

    #[allow(clippy::too_many_arguments)]
    fn shape(
        &mut self,
        layer: &str,
        catalog: &lh_text::FontCatalog,
        font_id: &str,
        characters: &str,
        font_size: f32,
        width: f32,
        x: f32,
        y: f32,
        style: lh_text::TextStyleOptions,
    ) -> Result<&ShapedText, lh_text::TextError> {
        let input = TextInput {
            font_epoch: catalog.epoch(),
            font_id: font_id.to_string(),
            characters: characters.to_string(),
            numbers: [font_size, width, x, y].map(f32::to_bits),
            style,
        };
        let kept = self
            .previous
            .remove(layer)
            .filter(|text| text.input == input);
        let text = if let Some(text) = kept {
            self.hits += 1;
            text
        } else {
            self.misses += 1;
            let chain = catalog.resolve(font_id).ok_or_else(|| {
                lh_text::TextError::MissingFont(
                    Id::parse(font_id)
                        .unwrap_or_else(|_| Id::parse("unknown-font").expect("static font id")),
                )
            })?;
            let report = lh_text::shape_ink_with_chain_opts(
                &chain.refs,
                characters,
                font_size,
                width,
                x,
                y,
                &input.style,
            )?;
            ShapedText {
                input,
                parts: cut_by_paint(report.contours, &report.paints),
                palette: report.palette,
                links: report.links,
                bleed: [report.bleed_x, report.bleed],
                fallbacks: report.fallbacks,
                missing_glyphs: report.missing_glyphs,
            }
        };
        Ok(self
            .shown
            .entry(layer.to_string())
            .insert_entry(text)
            .into_mut())
    }

    fn clear(&mut self) {
        self.measures.clear();
        self.invalidations += self.shown.len() as u64;
        self.shown = HashMap::new();
        self.previous = HashMap::new();
    }

    fn invalidate_font(&mut self, font_id: &str) {
        self.measures.invalidate_font(font_id);
        let before = self.shown.len();
        self.shown.retain(|_, text| text.input.font_id != font_id);
        self.invalidations += (before - self.shown.len()) as u64;
    }

    fn stats(&self) -> lh_text::TextCacheStats {
        let mut stats = self.measures.stats();
        stats.shape_hits += self.hits;
        stats.shape_misses += self.misses;
        stats.shape_entries += self.shown.len();
        stats.invalidations += self.invalidations;
        stats
    }
}

/// K07: state a patch reuses instead of rebuilding from the document JSON.
struct Retained {
    layout: RetainedLayout,
    scan: FieldScan,
    /// Canonical JSON size of the retained document (bounds growth without re-serializing).
    doc_bytes: usize,
    /// Layers that [`ProjectionSession::move_layers`] moved since the engine was last fed.
    moved: BTreeSet<Id>,
}

impl std::fmt::Debug for Retained {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Retained")
            .field("nodes", &self.layout.engine.nodes.len())
            .field("doc_bytes", &self.doc_bytes)
            .finish()
    }
}

/// The layout engine of the last projection with the viewport it was resolved for.
struct RetainedLayout {
    engine: LayoutEngine,
    roots: Vec<Id>,
    width: f32,
    height: f32,
}

/// Input of an incremental projection: the retained layout, and the nodes whose layout inputs
/// changed since it was resolved.
struct Incremental {
    layout: RetainedLayout,
    changed: Vec<Id>,
}

struct Built {
    document: Document,
    scene: Scene,
    items: Vec<DisplayItem>,
    unknown_effect: bool,
    retained: Option<Retained>,
}

/// A withheld layer takes its place by its stored size: no words are measured and nothing inside takes
/// part in a layout, so what stands beside it does not move with what a picture does not show. `inner`
/// says that the layer is inside a withheld one. Instances are expanded by now, so no rule of a component
/// is touched.
fn stand_by_its_size(input: &mut Node, inner: bool) {
    let fixed = |mode| {
        if mode == SizeMode::Hug {
            SizeMode::Fixed
        } else {
            mode
        }
    };
    input.kind = NodeKind::Rect;
    input.text = None;
    input.layout = Layout::None;
    input.visible &= !inner;
    input.size_mode = (fixed(input.size_mode.0), fixed(input.size_mode.1));
    for entry in &mut input.width_overrides {
        entry.set.size_mode = entry
            .set
            .size_mode
            .map(|(width, height)| (fixed(width), fixed(height)));
        entry.set.layout = None;
        entry.set.visible = entry.set.visible.map(|visible| visible && !inner);
    }
}

/// The layout engine with every layer of the page, instances expanded to the variants `variants`
/// chooses. `only` limits it to the trees of those roots.
fn build_engine(
    document: &Document,
    (width, height): (f32, f32),
    profile: ProjectionProfile,
    font_catalog: &lh_text::FontCatalog,
    variants: &WidthVariants,
    only: Option<&HashSet<Id>>,
) -> (LayoutEngine, BTreeMap<String, InstanceExpansion>) {
    let artwork_theme = effective_artwork_theme(document);
    let mut instance_expansions: BTreeMap<String, InstanceExpansion> = BTreeMap::new();
    let wanted = only.map(|roots| layers_under(document, roots));
    let mut engine = LayoutEngine::new(width, height);
    engine.set_emoji(lh_core::document_uses_emoji_font(document));
    engine.set_cjk(lh_core::document_cjk_language(document));
    engine.set_breakpoints(&document.manifest.breakpoints);
    engine.pin_root_ranges(variants.ranges.clone());
    for page in &document.manifest.pages {
        let language = chosen_language(document, page);
        for node in &page.nodes {
            if wanted.as_ref().is_some_and(|ids| !ids.contains(&node.id)) {
                continue;
            }
            let node = variants.switched.get(&node.id).unwrap_or(node);
            if profile == ProjectionProfile::Shapes && node.kind == NodeKind::Instance {
                let resolved = resolve_instance(document, node, artwork_theme);
                let range = variants.range_names.get(&node.id).map(String::as_str);
                if let Some(expansion) =
                    prepare_instance_expansion(document, node, resolved, range, &variants.slots)
                {
                    for (layer, parent) in &expansion.layout_nodes {
                        // Measured with the text style `attach_template_layer` draws.
                        let typography = expansion
                            .looks
                            .get(layer.id.as_str())
                            .and_then(|look| look.typography.as_ref());
                        let mut input = layer.clone();
                        if let Some(typography) = typography {
                            use_typography(&mut input, typography, font_catalog, &document.fonts);
                        }
                        engine.set_token_text(
                            &layer.id,
                            typography.map(|t| (t.line_height, t.letter_spacing)),
                        );
                        let runs =
                            layer_runs(layer, typography, None, font_catalog, &document.fonts);
                        engine.set_text_spans(&layer.id, runs.spans, runs.shown);
                        let ranged = range_runs(layer, typography, font_catalog, &document.fonts);
                        engine.set_range_spans(&layer.id, ranged);
                        engine.set_language(&layer.id, language);
                        if is_withheld(layer.id.as_str()) {
                            let inner = parent.as_ref().is_some_and(|p| is_withheld(p.as_str()));
                            stand_by_its_size(&mut input, inner);
                        }
                        engine.add_node(&input, parent.clone());
                    }
                    instance_expansions.insert(node.id.as_str().to_string(), expansion);
                } else {
                    engine.add_node(node, node.parent_id.clone());
                }
            } else {
                let mut input = layout_input(document, node, profile, artwork_theme, font_catalog);
                if is_withheld(node.id.as_str()) {
                    let inner = node
                        .parent_id
                        .as_ref()
                        .is_some_and(|p| is_withheld(p.as_str()));
                    stand_by_its_size(&mut input, inner);
                }
                engine.set_token_text(&node.id, token_text(document, node, profile, artwork_theme));
                let runs = measured_runs(document, node, profile, artwork_theme, font_catalog);
                engine.set_text_spans(&node.id, runs.spans, runs.shown);
                let ranged = ranged_runs(document, node, profile, artwork_theme, font_catalog);
                engine.set_range_spans(&node.id, ranged);
                engine.set_language(&node.id, language);
                engine.add_node(&input, node.parent_id.clone());
            }
        }
    }
    for (layer, host) in instance_expansions.values().flat_map(|item| &item.adopted) {
        engine.set_parent(layer, host.clone());
    }
    (engine, instance_expansions)
}

/// The layers of the trees under `roots`, the roots included.
fn layers_under(document: &Document, roots: &HashSet<Id>) -> HashSet<Id> {
    let nodes: HashMap<&Id, &Node> = document
        .manifest
        .pages
        .iter()
        .flat_map(|page| &page.nodes)
        .map(|node| (&node.id, node))
        .collect();
    let mut found = HashSet::new();
    let mut waiting: Vec<&Id> = roots.iter().collect();
    while let Some(id) = waiting.pop() {
        if found.insert(id.clone())
            && let Some(node) = nodes.get(id)
        {
            waiting.extend(&node.children);
        }
    }
    found
}

/// The size of every layer the engine draws for `document_json`, the layers inside instances
/// included, at this viewport. For the shared cases that the web core answers too.
///
/// # Errors
/// The document cannot be opened.
pub fn drawn_sizes(
    document_json: &str,
    width: f32,
    height: f32,
) -> Result<BTreeMap<String, [f32; 2]>, AdapterError> {
    let session =
        ProjectionSession::open_profile(document_json, width, height, ProjectionProfile::Shapes)?;
    let stored = session
        .document()
        .ok_or_else(|| AdapterError::Document("no document".into()))?;
    let bound = lh_core::with_bound_values(stored);
    let document: &Document = &bound;
    let mut texts = TextStore::default();
    let catalog = &session.font_catalog;
    let variants = width_variants(document, width, |frames| {
        let (mut probe, _) = build_engine(
            document,
            (width, height),
            ProjectionProfile::Shapes,
            catalog,
            &WidthVariants::default(),
            Some(frames),
        );
        let frames: Vec<Id> = frames.iter().cloned().collect();
        probe.root_ranges(&frames, catalog, &mut texts.measures)
    });
    let (mut engine, _) = build_engine(
        document,
        (width, height),
        ProjectionProfile::Shapes,
        catalog,
        &variants,
        None,
    );
    let roots: Vec<Id> = document
        .manifest
        .pages
        .iter()
        .flat_map(|page| page.ordered_root_ids.iter().cloned())
        .collect();
    let layout = run_layout_cached(&mut engine, &roots, None, catalog, &mut texts.measures);
    Ok(layout
        .nodes
        .values()
        .map(|node| {
            (
                node.id.as_str().to_string(),
                [node.box_.width, node.box_.height],
            )
        })
        .collect())
}

/// What the layout engine is given for `node`: the node itself, or under the shapes profile the
/// node with token-resolved layout and typography.
fn layout_input(
    document: &Document,
    node: &Node,
    profile: ProjectionProfile,
    theme: lh_core::ArtworkTheme,
    font_catalog: &lh_text::FontCatalog,
) -> Node {
    let mut input = node.clone();
    if profile == ProjectionProfile::Shapes {
        input.layout = resolve_node_layout(document, node, theme);
        if let Some(typography) = resolve_node_typography(document, node, theme) {
            use_typography(&mut input, &typography, font_catalog, &document.fonts);
        }
    }
    input
}

/// Give a text layer the size and face its typography token is drawn with.
fn use_typography(
    node: &mut Node,
    typography: &lh_core::TypographyValue,
    font_catalog: &lh_text::FontCatalog,
    fonts: &[lh_core::ProjectFont],
) {
    if let Some(body) = node.text.as_mut() {
        body.font_size = typography.font_size;
        body.font_id = typography_font(font_catalog, fonts, typography, &body.font_id)
            .0
            .into_owned();
    }
}

/// The line height and the letter spacing the bound typography token asks for, under the shapes profile.
fn token_text(
    document: &Document,
    node: &Node,
    profile: ProjectionProfile,
    theme: lh_core::ArtworkTheme,
) -> Option<(f32, Option<f32>)> {
    if profile != ProjectionProfile::Shapes {
        return None;
    }
    resolve_node_typography(document, node, theme)
        .map(|typography| (typography.line_height, typography.letter_spacing))
}

/// The parts layout measures `node` with: those it is drawn with.
fn measured_runs(
    document: &Document,
    node: &Node,
    profile: ProjectionProfile,
    theme: lh_core::ArtworkTheme,
    font_catalog: &lh_text::FontCatalog,
) -> lh_text::ResolvedRuns {
    if profile != ProjectionProfile::Shapes {
        return lh_text::ResolvedRuns::default();
    }
    let typography = resolve_node_typography(document, node, theme);
    layer_runs(
        node,
        typography.as_ref(),
        None,
        font_catalog,
        &document.fonts,
    )
}

/// [`range_runs`] under the profile the node is drawn in.
fn ranged_runs(
    document: &Document,
    node: &Node,
    profile: ProjectionProfile,
    theme: lh_core::ArtworkTheme,
    font_catalog: &lh_text::FontCatalog,
) -> Vec<(f32, Vec<lh_text::TextSpan>, Option<String>)> {
    if profile != ProjectionProfile::Shapes || node.width_overrides.is_empty() {
        return Vec::new();
    }
    let typography = resolve_node_typography(document, node, theme);
    range_runs(node, typography.as_ref(), font_catalog, &document.fonts)
}

/// Whether any field the layout engine reads differs between two versions of a node.
fn layout_inputs_differ(a: &Node, b: &Node) -> bool {
    a.geometry != b.geometry
        || a.size_mode != b.size_mode
        || a.min != b.min
        || a.max != b.max
        || a.layout != b.layout
        || a.visible != b.visible
        || a.text != b.text
        || a.token_bindings != b.token_bindings
        || a.align_self != b.align_self
        || a.margin != b.margin
        || a.keeps_space != b.keeps_space
        || a.size_rel != b.size_rel
        // Strokes move layers where a frame lets them take space (`layout.space.1`): their width and
        // place, not their color. A saved style can bring other strokes.
        || a.style != b.style
        || lh_core::stroke_room(a) != lh_core::stroke_room(b)
}

/// The items a raster shows, as `view` shows them: off-surface items are culled unless an unknown
/// effect extent forbids it (PF08).
fn cull_for_frame(
    items: &[DisplayItem],
    unknown_effect: bool,
    view: &View,
    width: u32,
    height: u32,
) -> (Vec<DisplayItem>, usize) {
    if unknown_effect {
        return (place_items(items, view), 0);
    }
    let surface = view.page_area(width, height);
    let extents: Vec<EffectExtent> = items
        .iter()
        .map(|item| {
            let item = match item {
                DisplayItem::Clipped { item, .. } => item.as_ref(),
                other => other,
            };
            // What is inside a faded layer says itself where it paints.
            if matches!(item, DisplayItem::Faded { .. }) {
                return EffectExtent::Unknown;
            }
            EffectExtent::Margin(match item {
                // The margin is measured along the sides; a turned corner reaches further.
                DisplayItem::Surface { surface, rect, .. }
                | DisplayItem::GlyphPaint { surface, rect, .. }
                    if rect.rotation != 0.0 =>
                {
                    lh_render::ink_margin(surface) * std::f32::consts::SQRT_2
                }
                DisplayItem::Surface { surface, .. } | DisplayItem::GlyphPaint { surface, .. } => {
                    lh_render::ink_margin(surface)
                }
                _ => 0.0,
            })
        })
        .collect();
    let (kept, culled) = cull_items(items, &extents, surface);
    (place_items(&kept, view), culled)
}

/// Extra raster passes added by the `perf-slowdown` test build (PF25). Each pass repeats the
/// real rasterizer (cold geometry cache) on the same display list, so the slowdown scales with the real render cost.
#[cfg(feature = "perf-slowdown")]
pub const PERF_SLOWDOWN_EXTRA_PASSES: u32 = 6;

/// PF25 test-only slowdown: repeat the real rasterizer. Compiled out unless the
/// `perf-slowdown` feature is on; the production wasm has neither this code nor the
/// `lh_perf_slowdown_passes` export.
#[cfg(feature = "perf-slowdown")]
fn perf_slowdown(items: &[DisplayItem], width: u32, height: u32, _cache: &mut GeometryCache) {
    // A fresh geometry cache per pass keeps every extra pass as costly as a cold raster.
    for _ in 0..PERF_SLOWDOWN_EXTRA_PASSES {
        let mut cold = GeometryCache::default();
        std::hint::black_box(rasterize_cached(items, width, height, &mut cold));
    }
}

#[cfg(not(feature = "perf-slowdown"))]
#[inline(always)]
fn perf_slowdown(_items: &[DisplayItem], _width: u32, _height: u32, _cache: &mut GeometryCache) {}

/// The pixels of a display list and the PNG file of them. A file shows every effect in full.
fn rasterize_full(mut items: Vec<DisplayItem>, width: u32, height: u32) -> (Vec<u8>, Vec<u8>) {
    lift_preview_limits(&mut items);
    let mut cache = GeometryCache::default();
    perf_slowdown(&items, width, height, &mut cache);
    let rgba = rasterize_cached(&items, width, height, &mut cache)
        .into_image()
        .into_raw();
    let png = to_png(Rasterizer::from_raw(width, height, rgba.clone()));
    (rgba, png)
}

impl Drop for ProjectionSession {
    fn drop(&mut self) {
        self.dispose();
    }
}

impl ProjectionSession {
    /// Project `document` at an integer CSS-px viewport and rasterize supported rectangles.
    ///
    /// # Errors
    /// Returns [`AdapterError::InvalidViewport`], [`AdapterError::Document`], or
    /// [`AdapterError::NoRootNodes`] when the input cannot be projected.
    pub fn open(document: &Document, width: f32, height: f32) -> Result<Self, AdapterError> {
        let document_json =
            lh_core::to_json(document).map_err(|err| AdapterError::Document(err.to_string()))?;
        Self::open_profile(&document_json, width, height, ProjectionProfile::Rectangles)
    }

    /// Project canonical Rust wire JSON.
    ///
    /// # Errors
    /// Returns [`AdapterError::InvalidViewport`], [`AdapterError::Document`], or
    /// [`AdapterError::NoRootNodes`].
    pub fn open_wire(document_json: &str, width: f32, height: f32) -> Result<Self, AdapterError> {
        Self::open_profile(document_json, width, height, ProjectionProfile::Rectangles)
    }

    /// Project with an explicit paint profile. Rectangle behavior matches
    /// [`Self::open_wire`].
    ///
    /// # Errors
    /// Returns [`AdapterError::InvalidViewport`], [`AdapterError::Document`], or
    /// [`AdapterError::NoRootNodes`].
    pub fn open_profile(
        document_json: &str,
        width: f32,
        height: f32,
        profile: ProjectionProfile,
    ) -> Result<Self, AdapterError> {
        Self::open_region(document_json, width, height, profile, None)
    }

    /// Like [`Self::open_profile`], optionally rasterizing only `region` of the world (D05).
    /// `(width, height)` stays the layout viewport (1..=4096, as before). With a region the
    /// scene is `region.width` x `region.height`, scene boxes and hit shapes keep world
    /// coordinates, and [`Self::hit_test`] takes world coordinates. A region session cannot be
    /// patched. `region: None` behaves exactly like [`Self::open_profile`].
    ///
    /// # Errors
    /// Returns [`AdapterError::InvalidViewport`], [`AdapterError::Document`], or
    /// [`AdapterError::NoRootNodes`].
    pub fn open_region(
        document_json: &str,
        width: f32,
        height: f32,
        profile: ProjectionProfile,
        region: Option<RenderRegion>,
    ) -> Result<Self, AdapterError> {
        let font_catalog = lh_text::FontCatalog::new();
        let mut texts = TextStore::default();
        let window = region.map(Window::around);
        let built = Self::build_full(
            document_json,
            width,
            height,
            profile,
            window,
            &font_catalog,
            &mut texts,
        )?;
        let view = window.map_or(WHOLE_PAGE, |w| w.view());
        let shown = place_items(&built.items, &view);
        let (rgba, png) = rasterize_full(shown, built.scene.width, built.scene.height);
        let mut session = Self::from_parts(
            built.document,
            profile,
            built.scene,
            built.items,
            rgba,
            png,
            built.unknown_effect,
        );
        session.retained = built.retained;
        session.font_catalog = font_catalog;
        session.texts = texts;
        session.window = window;
        Ok(session)
    }

    /// Project for the interaction path: retain the canonical document and skip
    /// PNG encoding. When `raster` is false the display list is built but the
    /// RGBA buffer is left empty until [`Self::rasterize_pending`] runs, so a
    /// host can time layout and raster separately (PF04).
    ///
    /// # Errors
    /// Returns [`AdapterError::InvalidViewport`], [`AdapterError::Document`], or
    /// [`AdapterError::NoRootNodes`].
    pub fn open_frame(
        document_json: &str,
        width: f32,
        height: f32,
        profile: ProjectionProfile,
        raster: bool,
    ) -> Result<Self, AdapterError> {
        Self::open_frame_region(document_json, width, height, profile, raster, None)
    }

    /// [`Self::open_frame`] over an optional [`RenderRegion`] (D05): no PNG, session-owned RGBA
    /// of the region. Same coordinate rules as [`Self::open_region`].
    ///
    /// # Errors
    /// Returns [`AdapterError::InvalidViewport`], [`AdapterError::Document`], or
    /// [`AdapterError::NoRootNodes`].
    pub fn open_frame_region(
        document_json: &str,
        width: f32,
        height: f32,
        profile: ProjectionProfile,
        raster: bool,
        region: Option<RenderRegion>,
    ) -> Result<Self, AdapterError> {
        let font_catalog = lh_text::FontCatalog::new();
        let mut texts = TextStore::default();
        let window = region.map(Window::around);
        let built = Self::build_full(
            document_json,
            width,
            height,
            profile,
            window,
            &font_catalog,
            &mut texts,
        )?;
        let mut session = Self::from_parts(
            built.document,
            profile,
            built.scene,
            built.items,
            Vec::new(),
            Vec::new(),
            built.unknown_effect,
        );
        session.retained = built.retained;
        session.font_catalog = font_catalog;
        session.texts = texts;
        session.window = window;
        session.viewport = (width, height);
        if raster {
            session.rasterize_pending();
        }
        Ok(session)
    }

    /// Open `document_json` in place of the document this session shows (PF04). The result is the one
    /// of [`Self::open_frame_region`]; when only layers were edited, added or removed, the pixels of
    /// the others are kept and only the rest is drawn. A session that shows another document,
    /// viewport or window keeps nothing.
    ///
    /// # Errors
    /// As [`Self::open_frame_region`]; the session is gone then.
    pub fn reopen(
        mut self,
        document_json: &str,
        width: f32,
        height: f32,
        profile: ProjectionProfile,
        raster: bool,
        region: Option<RenderRegion>,
    ) -> Result<Self, AdapterError> {
        if self.disposed
            || self.full_effects
            || self.viewport != (width, height)
            || self.profile != profile
            || self.window.map(|w| w.region) != region
        {
            self.dispose();
            return Self::open_frame_region(document_json, width, height, profile, raster, region);
        }
        let moved = take_moved(&mut self.retained);
        self.retained = None;
        let built = Self::build_full(
            document_json,
            width,
            height,
            profile,
            self.window,
            &self.font_catalog,
            &mut self.texts,
        )?;
        let current = self.document.take().ok_or(AdapterError::Disposed)?;
        let changed = changed_nodes(&current, &built.document).map(|ids| {
            let moved = moved.iter().map(Id::as_str);
            let ids = ids.into_iter().chain(moved);
            ids.map(str::to_string).collect::<Vec<_>>()
        });
        self.show(&current, built, changed.as_deref())?;
        self.stats.mode = "full".to_string();
        if raster {
            self.rasterize_pending();
        }
        Ok(self)
    }

    /// Build the canonical document, derived scene and display list without
    /// rasterizing. Shared by the legacy and interaction constructors.
    #[cfg(test)]
    fn build_projection_with_cache(
        document_json: &str,
        width: f32,
        height: f32,
        profile: ProjectionProfile,
        window: Option<Window>,
        font_catalog: &lh_text::FontCatalog,
        texts: &mut TextStore,
    ) -> Result<(Document, Scene, Vec<DisplayItem>, bool), AdapterError> {
        let built = Self::build_full(
            document_json,
            width,
            height,
            profile,
            window,
            font_catalog,
            texts,
        )?;
        Ok((
            built.document,
            built.scene,
            built.items,
            built.unknown_effect,
        ))
    }

    /// Parse, validate and project `document_json` from scratch.
    fn build_full(
        document_json: &str,
        width: f32,
        height: f32,
        profile: ProjectionProfile,
        window: Option<Window>,
        font_catalog: &lh_text::FontCatalog,
        texts: &mut TextStore,
    ) -> Result<Built, AdapterError> {
        check_viewport(width, height)?;
        let value: Value = serde_json::from_str(document_json)
            .map_err(|err| AdapterError::Document(err.to_string()))?;
        let scan = scan_fields(&value, profile);
        let canonical = from_json(document_json).map_err(document_error)?;
        let doc_bytes = validate_strict_sized(&canonical).map_err(document_error)?;
        // A region projects a derived copy whose roots are moved to near the region; the
        // canonical document is what the session keeps.
        let (document, canonical) = match window {
            Some(w) => {
                let mut shifted = canonical.clone();
                shift_roots(&mut shifted, w.base.0, w.base.1);
                (shifted, Some(canonical))
            }
            None => (canonical, None),
        };
        Self::project_document(
            document,
            canonical,
            scan,
            doc_bytes,
            width,
            height,
            profile,
            window,
            font_catalog,
            texts,
            None,
        )
    }

    /// Lay out and paint an already validated `document` (K07). `incremental` carries the engine
    /// of the previous projection: only the nodes in `changed` are re-fed to it and only the
    /// affected subtree and its dependents are resolved again; without it the engine is built
    /// from the whole document.
    #[allow(clippy::too_many_arguments)]
    fn project_document(
        document: Document,
        canonical: Option<Document>,
        scan: FieldScan,
        doc_bytes: usize,
        width: f32,
        height: f32,
        profile: ProjectionProfile,
        window: Option<Window>,
        font_catalog: &lh_text::FontCatalog,
        texts: &mut TextStore,
        incremental: Option<Incremental>,
    ) -> Result<Built, AdapterError> {
        let (layout_w, layout_h) = check_viewport(width, height)?;
        let (surface_w, surface_h) =
            window.map_or((layout_w, layout_h), |w| (w.region.width, w.region.height));

        // Layout and drawing read a copy with the values of the variables written in; the session
        // keeps the stored document. The rectangle subset draws what is stored, as with tokens.
        let stored = document;
        let bound = match profile {
            ProjectionProfile::Shapes => lh_core::with_bound_values(&stored),
            ProjectionProfile::Rectangles => Cow::Borrowed(&stored),
        };
        let document: &Document = &bound;

        let mut roots = Vec::new();
        for page in &document.manifest.pages {
            roots.extend(page.ordered_root_ids.iter().cloned());
        }
        if roots.is_empty() {
            return Err(AdapterError::NoRootNodes);
        }

        let artwork_theme = effective_artwork_theme(document);
        let mut instance_expansions: BTreeMap<String, InstanceExpansion> = BTreeMap::new();
        let (layout, of_grids, shown, ranged, mut retained_layout) = if let Some(Incremental {
            layout: mut retained,
            changed,
        }) = incremental
        {
            // Incremental layout: re-feed only the nodes whose layout inputs changed. The engine
            // resolves their subtree, hug ancestors and dependent siblings; the rest keeps its
            // cached boxes. Visibility and layout-mode edits are structural there and make the
            // engine walk everything (D11), so the result is the full layout in every case.
            let mut dirty = HashSet::new();
            let places = node_places(document, changed.iter().map(|id| id.as_str()));
            for id in &changed {
                let node = places
                    .get(id.as_str())
                    .map(|&(page_at, node_at)| &document.manifest.pages[page_at].nodes[node_at])
                    .ok_or_else(|| AdapterError::Document(format!("layout missed {id}")))?;
                let input = layout_input(document, node, profile, artwork_theme, font_catalog);
                let text = token_text(document, node, profile, artwork_theme);
                retained.engine.set_token_text(id, text);
                let runs = measured_runs(document, node, profile, artwork_theme, font_catalog);
                retained.engine.set_text_spans(id, runs.spans, runs.shown);
                let ranged = ranged_runs(document, node, profile, artwork_theme, font_catalog);
                retained.engine.set_range_spans(id, ranged);
                retained.engine.update_node(&input, node.parent_id.clone());
                dirty.insert(id.clone());
            }
            retained.roots = roots.clone();
            let layout = run_layout_cached(
                &mut retained.engine,
                &roots,
                Some(&dirty),
                font_catalog,
                &mut texts.measures,
            );
            let of_grids = (
                retained.engine.grid_span_issues(),
                retained.engine.grid_lines(),
                retained.engine.grid_cell_issues(),
            );
            let shown = retained.engine.overridden_visibility();
            let ranged = retained.engine.applied_texts();
            (layout, of_grids, shown, ranged, Some(retained))
        } else {
            let variants = if profile == ProjectionProfile::Shapes {
                width_variants(document, width, |frames| {
                    let (mut probe, _) = build_engine(
                        document,
                        (width, height),
                        profile,
                        font_catalog,
                        &WidthVariants::default(),
                        Some(frames),
                    );
                    let frames: Vec<Id> = frames.iter().cloned().collect();
                    probe.root_ranges(&frames, font_catalog, &mut texts.measures)
                })
            } else {
                WidthVariants::default()
            };
            let (mut engine, expansions) = build_engine(
                document,
                (width, height),
                profile,
                font_catalog,
                &variants,
                None,
            );
            instance_expansions = expansions;
            let layout =
                run_layout_cached(&mut engine, &roots, None, font_catalog, &mut texts.measures);
            // An instance expansion adds synthetic layout nodes that a field patch cannot
            // re-derive node by node, so such a session is always rebuilt.
            let reusable = instance_expansions.is_empty()
                && !(profile == ProjectionProfile::Shapes
                    && document
                        .manifest
                        .pages
                        .iter()
                        .any(|page| page.nodes.iter().any(|n| n.kind == NodeKind::Instance)));
            let of_grids = (
                engine.grid_span_issues(),
                engine.grid_lines(),
                engine.grid_cell_issues(),
            );
            let shown = engine.overridden_visibility();
            let ranged = engine.applied_texts();
            (
                layout,
                of_grids,
                shown,
                ranged,
                reusable.then(|| RetainedLayout {
                    engine,
                    roots: roots.clone(),
                    width,
                    height,
                }),
            )
        };

        let mut diagnostics = Vec::new();
        if !scan.document_extra.is_empty() {
            diagnostics.push(Diagnostic {
                code: "UNSUPPORTED_FIELD".to_string(),
                node_id: None,
                message: format!(
                    "unsupported document field(s) were ignored; the picture may miss what they describe: {}",
                    scan.document_extra.join(", ")
                ),
                ranges: None,
            });
        }
        if profile == ProjectionProfile::Rectangles && !document.tokens.is_empty() {
            diagnostics.push(Diagnostic {
                code: "UNSUPPORTED_TOKENS".to_string(),
                node_id: None,
                message: "token resolution is unsupported in the rectangle subset; literal paints were used".to_string(),
 ranges: None,
});
        }
        if profile == ProjectionProfile::Rectangles && !document.components.is_empty() {
            diagnostics.push(Diagnostic {
                code: "UNSUPPORTED_COMPONENTS".to_string(),
                node_id: None,
                message: "component definitions are not instantiated in the rectangle subset"
                    .to_string(),
                ranges: None,
            });
        }

        let (span_issues, grid_lines, cell_issues) = of_grids;
        for issue in cell_issues {
            let (code, message) = match issue.beyond {
                Some((column, columns)) => (
                    "GRID_CELL_FLOWS",
                    format!(
                        "node {} is put in column {column}; its grid has {columns}, so it flows",
                        issue.id
                    ),
                ),
                None => (
                    "GRID_CELL_IGNORED",
                    format!(
                        "node {} has a grid cell but is not placed by a grid",
                        issue.id
                    ),
                ),
            };
            diagnostics.push(Diagnostic {
                code: code.to_string(),
                node_id: Some(issue.id.as_str().to_string()),
                message,
                ranges: None,
            });
        }
        for issue in span_issues {
            let (code, message) = match issue.columns {
                Some(columns) => (
                    "GRID_SPAN_CLAMPED",
                    format!(
                        "node {} spans {} columns; its grid has {columns}, so it is clamped",
                        issue.id, issue.span
                    ),
                ),
                None => (
                    "GRID_SPAN_IGNORED",
                    format!(
                        "node {} spans {} columns but is not placed by a grid",
                        issue.id, issue.span
                    ),
                ),
            };
            diagnostics.push(Diagnostic {
                code: code.to_string(),
                node_id: Some(issue.id.as_str().to_string()),
                message,
                ranges: None,
            });
        }

        texts.start_projection();
        texts.emoji = lh_core::document_uses_emoji_font(document);
        texts.cjk = lh_core::document_cjk_language(document);
        let mut nodes = Vec::new();
        let mut items = Vec::new();
        for page in &document.manifest.pages {
            let language = chosen_language(&document, page);
            let corners = |node: &Node| match profile {
                ProjectionProfile::Shapes => resolve_node_corners(document, node, artwork_theme),
                ProjectionProfile::Rectangles => None,
            };
            let mut tree =
                PaintTree::new(page, &instance_expansions, &shown, &layout.nodes, corners);
            for authored in &page.nodes {
                // A width override may hide or show the layer at this viewport.
                let visible = tree.visible(&authored.id);
                let node = if visible == authored.visible {
                    Cow::Borrowed(authored)
                } else {
                    Cow::Owned(Node {
                        visible,
                        ..authored.clone()
                    })
                };
                let node: &Node = &node;
                let resolved = layout
                    .nodes
                    .get(&node.id)
                    .ok_or_else(|| AdapterError::Document(format!("layout missed {}", node.id)))?;
                let placed = tree.placed(&node.id).unwrap_or(Geometry {
                    x: 0.0,
                    y: 0.0,
                    width: 0.0,
                    height: 0.0,
                    rotation: 0.0,
                });
                let mut paint_node = true;
                push_node_diagnostics(node, &scan, profile, &mut diagnostics, &mut paint_node);
                if node.visible && tree.in_hidden_layer(&node.id) {
                    paint_node = false;
                    diagnostics.push(Diagnostic {
                        code: "NOT_PAINTED_HIDDEN".to_string(),
                        node_id: Some(node.id.as_str().to_string()),
                        message: format!(
                            "node {} is inside a hidden layer and was not painted",
                            node.id
                        ),
                        ranges: None,
                    });
                }
                // The widest radius of all the blurs, a progressive one's start included.
                let widest = node
                    .surface
                    .iter()
                    .flat_map(|s| s.blurs())
                    .map(|b| b.progressive.map_or(b.radius, |p| b.radius.max(p.start)))
                    .fold(0.0, f32::max);
                if widest * resolved.box_.width * resolved.box_.height > BLUR_PREVIEW_BUDGET {
                    // The live preview skips this blur; export still blurs at full radius.
                    diagnostics.push(Diagnostic {
                        code: "BLUR_PREVIEW_REDUCED".to_string(),
                        node_id: Some(node.id.as_str().to_string()),
                        message: format!(
                            "node {} blur radius {widest} exceeds the preview budget; preview is reduced, export is not",
                            node.id
                        ),
                        ranges: None,
                    });
                }
                if let Some(blend) = node.surface.as_ref().and_then(|s| s.blend.as_ref())
                    && !lh_core::surface::is_blend_mode(&blend.mode)
                {
                    // Kept in the document; painted as normal until the mode is supported.
                    diagnostics.push(Diagnostic {
                        code: "UNSUPPORTED_BLEND_MODE".to_string(),
                        node_id: Some(node.id.as_str().to_string()),
                        message: format!(
                            "node {} blend mode {} is not supported; painted as normal",
                            node.id, blend.mode
                        ),
                        ranges: None,
                    });
                }
                let scene_node = |painted: bool, hit: Option<SceneHit>| SceneNode {
                    id: node.id.as_str().to_string(),
                    kind: kind_name(node.kind).to_string(),
                    x: placed.x,
                    y: placed.y,
                    width: placed.width,
                    height: placed.height,
                    rotation: placed.rotation,
                    painted,
                    hit,
                    links: Vec::new(),
                    slots: Vec::new(),
                    inner_links: Vec::new(),
                    path: None,
                    spill: None,
                };

                if profile == ProjectionProfile::Shapes && node.kind == NodeKind::Instance {
                    let missing;
                    let (resolved_diagnostics, nested_diagnostics) =
                        if let Some(expansion) = instance_expansions.get(node.id.as_str()) {
                            (&expansion.resolved.diagnostics, &expansion.diagnostics[..])
                        } else {
                            missing = resolve_instance(document, node, artwork_theme);
                            (&missing.diagnostics, &[][..])
                        };
                    for diag in resolved_diagnostics.iter().chain(nested_diagnostics) {
                        diagnostics.push(Diagnostic {
                            code: component_diagnostic_code(diag.code).to_string(),
                            node_id: Some(node.id.as_str().to_string()),
                            message: diag.message.clone(),
                            ranges: None,
                        });
                    }
                    let mut any_painted = false;
                    let mut links = Vec::new();
                    let mut inner_links = Vec::new();
                    let mut inside = Vec::new();
                    if paint_node && let Some(expansion) = instance_expansions.get(node.id.as_str())
                    {
                        for (layer, _) in &expansion.layout_nodes {
                            let before = links.len();
                            let painted = attach_template_layer(
                                &mut tree,
                                layer,
                                expansion,
                                node,
                                language,
                                &ranged,
                                &document.fonts,
                                font_catalog,
                                texts,
                                &mut diagnostics,
                                &mut links,
                            );
                            // The frames around a layer cut its link as they cut its picture.
                            let cut: Vec<SceneLink> = links
                                .drain(before..)
                                .filter_map(|mut link| {
                                    let at = Geometry {
                                        x: link.x,
                                        y: link.y,
                                        width: link.width,
                                        height: link.height,
                                        rotation: link.rotation,
                                    };
                                    let at = cut_to_frames(&tree, &layer.id, &at)?;
                                    (link.x, link.y, link.width, link.height, link.rotation) =
                                        (at.x, at.y, at.width, at.height, at.rotation);
                                    Some(link)
                                })
                                .collect();
                            links.extend(cut);
                            if layer.id != node.id
                                && let Some(link) = inner_link(&tree, layer, expansion)
                            {
                                inner_links.push(link);
                            }
                            any_painted |= painted;
                            if painted && let Some(at) = tree.placed(&layer.id) {
                                inside.push(turned_edges(&at));
                            }
                        }
                    }
                    let mut drawn = scene_node(any_painted, None);
                    drawn.links = links;
                    drawn.inner_links = inner_links;
                    if let Some(expansion) = instance_expansions.get(node.id.as_str()) {
                        drawn.slots = place_slots(&tree, &expansion.slot_frames, !paint_node)
                            .into_iter()
                            .map(|(mut slot, frame)| {
                                let lines = grid_lines.iter().find(|(id, _)| id == frame);
                                slot.tracks = lines.map(|(_, lines)| SceneTracks {
                                    columns: lines.columns.clone(),
                                    rows: lines.rows.clone(),
                                });
                                slot
                            })
                            .collect();
                    }
                    drawn.spill = spilled(turned_edges(&placed), inside.into_iter());
                    nodes.push(drawn);
                    if let Some(expansion) = instance_expansions.get(node.id.as_str()) {
                        for (synth, way) in &expansion.nested {
                            let Some(placed) = tree.placed(synth) else {
                                continue;
                            };
                            let Some(layer) = expansion
                                .layout_nodes
                                .iter()
                                .find(|(layer, _)| &layer.id == synth)
                            else {
                                continue;
                            };
                            let mut nested_drawn = scene_node(
                                tree.visible(synth) && !tree.in_hidden_layer(synth),
                                None,
                            );
                            nested_drawn.id = synth.as_str().to_string();
                            nested_drawn.kind = kind_name(layer.0.kind).to_string();
                            nested_drawn.x = placed.x;
                            nested_drawn.y = placed.y;
                            nested_drawn.width = placed.width;
                            nested_drawn.height = placed.height;
                            nested_drawn.rotation = placed.rotation;
                            nested_drawn.path = Some(
                                std::iter::once(node.id.as_str().to_string())
                                    .chain(way.iter().map(|step| step.as_str().to_string()))
                                    .collect(),
                            );
                            nodes.push(nested_drawn);
                        }
                    }
                    continue;
                }

                if tree.withheld(&node.id) {
                    // Neither its picture nor its text is looked at.
                    let painted = node.visible
                        && !tree.in_hidden_layer(&node.id)
                        && !node.parent_id.as_ref().is_some_and(|p| tree.withheld(p));
                    nodes.push(scene_node(painted, None));
                    continue;
                }

                let effective_paint = if profile == ProjectionProfile::Shapes {
                    resolve_node_paint(document, node, artwork_theme)
                } else {
                    node.paint.clone()
                };
                if !has_ink(node, &effective_paint, profile)
                    && !(profile == ProjectionProfile::Shapes && has_emoji_ink(node, texts))
                {
                    paint_node = false;
                }
                let mut contours = DrawnText::default();
                if profile == ProjectionProfile::Shapes && node.kind == NodeKind::Text {
                    let resolved_typo = resolve_node_typography(document, node, artwork_theme);
                    contours = attach_text(
                        node,
                        resolved_typo.as_ref(),
                        ranged.get(&node.id),
                        placed,
                        language,
                        &document.fonts,
                        font_catalog,
                        texts,
                        &mut diagnostics,
                        &mut paint_node,
                    );
                }
                if paint_node
                    && profile == ProjectionProfile::Shapes
                    && let Some(asset) = image_asset(node)
                {
                    let what = format!("layer \"{}\" ({})", node.name, node.id);
                    push_image_diagnostic(asset, &node.id, &what, &mut diagnostics);
                }
                let hit = if paint_node {
                    scene_hit(node, &effective_paint, &placed)
                } else {
                    None
                };
                let mut drawn = scene_node(paint_node, hit);
                if paint_node {
                    drawn.links = place_links(&contours.links, placed);
                }
                nodes.push(drawn);
                if paint_node {
                    tree.set_look(&node.id, effective_paint, contours);
                }
            }
            let fx_sources = tree.fx_source_ids();
            for root in &page.ordered_root_ids {
                tree.push_paint(
                    &fx_sources,
                    0,
                    root.as_str(),
                    &ClipChain::default(),
                    &mut items,
                );
            }
        }

        if let Some(w) = window {
            unshift_scene_nodes(&mut nodes, w.base.0, w.base.1);
        }
        // Only the grids that stand in the picture: a layer inside an instance is not one of them.
        let grids = grid_lines
            .into_iter()
            .filter(|(id, _)| nodes.iter().any(|node| node.id == id.as_str()))
            .map(|(id, lines)| SceneGrid {
                id: id.as_str().to_string(),
                columns: lines.columns,
                rows: lines.rows,
            })
            .collect();
        let scene = Scene {
            revision: document.manifest.revision,
            width: surface_w,
            height: surface_h,
            layout_content_hash: layout.content_hash.to_string(),
            nodes,
            diagnostics,
            grids,
        };
        // Path geometry may extend past the node box, so its ink extent is unbounded
        // here: it forces a full redraw and disables culling, like unknown fields.
        // Instances paint the layers of components, so those count as well.
        let page_nodes = document.manifest.pages.iter().flat_map(|page| &page.nodes);
        let component_nodes = document.components.iter().flat_map(|c| &c.nodes);
        let unbounded_surface = page_nodes.chain(component_nodes).any(|node| {
            node.surface
                .as_ref()
                .is_some_and(lh_render::surface_fx::has_unbounded_effect)
        });
        let unknown_effect =
            !scan.node_extra.is_empty() || !scan.document_extra.is_empty() || unbounded_surface;
        let retained = retained_layout.take().map(|layout| Retained {
            layout,
            scan,
            doc_bytes,
            moved: BTreeSet::new(),
        });
        drop(bound);
        Ok(Built {
            document: canonical.unwrap_or(stored),
            scene,
            items,
            unknown_effect,
            retained,
        })
    }

    fn from_parts(
        document: Document,
        profile: ProjectionProfile,
        scene: Scene,
        items: Vec<DisplayItem>,
        rgba: Vec<u8>,
        png: Vec<u8>,
        unknown_effect: bool,
    ) -> Self {
        let rasterized = !rgba.is_empty();
        let stats = FrameStats {
            mode: "full".to_string(),
            drawn: if rasterized { items.len() } else { 0 },
            full_redraw: rasterized,
            ..FrameStats::default()
        };
        Self {
            disposed: false,
            scene: Some(scene),
            items,
            png,
            rgba,
            document: Some(document),
            viewport: (0.0, 0.0),
            profile,
            rasterized,
            pending: None,
            drawn_images: HashMap::new(),
            unknown_effect,
            font_dirty: false,
            stats,
            font_catalog: lh_text::FontCatalog::new(),
            texts: TextStore::default(),
            geom_cache: GeometryCache::default(),
            window: None,
            full_effects: false,
            retained: None,
        }
    }

    /// Draw every effect in full, as a file shows it, also where a live preview leaves out a costly
    /// one (ED26). Holds for the pixels drawn after this call.
    #[must_use]
    pub fn with_full_effects(mut self) -> Self {
        self.full_effects = true;
        self
    }

    /// Apply a revision + field diff to the retained document and re-project
    /// (PF06). The change is applied to a clone and validated before it replaces
    /// the live session, so a rejected patch keeps the last correct content.
    ///
    /// `base_revision` must equal the retained document revision; a mismatch is
    /// rejected with `REVISION_MISMATCH` so the host falls back to a full sync.
    ///
    /// # Errors
    /// Returns [`AdapterError::Disposed`], [`AdapterError::Document`] (including
    /// `REVISION_MISMATCH` and unsupported patch fields), or projection errors.
    pub fn patch(
        &mut self,
        base_revision: u64,
        revision: u64,
        width: f32,
        height: f32,
        profile: ProjectionProfile,
        changes: &[NodeChange],
    ) -> Result<(), AdapterError> {
        self.patch_layout(base_revision, revision, width, height, profile, changes)?;
        self.rasterize_pending();
        Ok(())
    }

    /// [`Self::patch`] without its pixels (PF04): the display list and the dirty regions are ready
    /// and [`Self::rasterize_pending`] draws them, so a host can time layout and raster apart.
    ///
    /// # Errors
    /// As [`Self::patch`].
    pub fn patch_layout(
        &mut self,
        base_revision: u64,
        revision: u64,
        width: f32,
        height: f32,
        profile: ProjectionProfile,
        changes: &[NodeChange],
    ) -> Result<(), AdapterError> {
        self.ensure_live()?;
        let current = self.document.as_ref().ok_or(AdapterError::Disposed)?;
        if current.manifest.revision != base_revision {
            return Err(AdapterError::Document(format!(
                "REVISION_MISMATCH: session at revision {} but patch base is {base_revision}",
                current.manifest.revision
            )));
        }
        let mut next = current.clone();
        apply_node_changes(&mut next, changes)?;
        let moved = take_moved(&mut self.retained);
        next.manifest.revision = revision;

        // K07: a field patch on a session whose engine was kept is validated per node and laid
        // out incrementally; anything else (profile or viewport change, a font loaded, instance
        // expansion) rebuilds from the document as before.
        let reusable = profile == self.profile
            && !self.font_dirty
            && self
                .retained
                .as_ref()
                .is_some_and(|r| r.layout.width == width && r.layout.height == height);
        let built = if reusable {
            // Taken, so a failure below leaves the session without retained state (the next
            // patch rebuilds) and with its previous, correct document.
            let mut retained = self.retained.take().ok_or(AdapterError::Disposed)?;
            let mut ids: Vec<&str> = changes.iter().map(|c| c.id.as_str()).collect();
            ids.sort_unstable();
            ids.dedup();
            validate_node_edits(&next, ids.iter().copied()).map_err(document_error)?;
            // The changes moved no layer, so the places hold for both documents.
            let places = node_places(current, ids.iter().copied());
            let node_of = |doc: &'_ Document, id: &str| -> Option<Node> {
                let &(page_at, node_at) = places.get(id)?;
                Some(doc.manifest.pages[page_at].nodes[node_at].clone())
            };
            let json_len = |node: &Node| serde_json::to_string(node).map_or(0, |json| json.len());
            let mut doc_bytes = retained.doc_bytes;
            let mut changed = Vec::new();
            for id in &ids {
                let (Some(before), Some(after)) = (node_of(current, id), node_of(&next, id)) else {
                    return Err(AdapterError::Document(format!(
                        "PATCH_MISSING_NODE: {id} is not in the retained document"
                    )));
                };
                doc_bytes = doc_bytes.saturating_sub(json_len(&before)) + json_len(&after);
                retained.scan.node_extra.remove(*id);
                if let Ok(value) = serde_json::to_value(&after) {
                    scan_node(&value, profile, &mut retained.scan);
                }
                if layout_inputs_differ(&before, &after) {
                    changed.push(after.id.clone());
                }
            }
            let digits = |n: u64| n.to_string().len();
            doc_bytes = (doc_bytes + digits(revision)).saturating_sub(digits(base_revision));
            if doc_bytes > lh_core::MAX_DOCUMENT_BYTES {
                return Err(document_error(ValidationError::Oversized(doc_bytes)));
            }
            changed.extend(moved.iter().cloned());
            let Retained { layout, scan, .. } = retained;
            // A region session lays out a copy whose roots are moved to near the region; the
            // session keeps the canonical document.
            let (laid_out, canonical) = match self.window {
                Some(w) => {
                    let mut shifted = next.clone();
                    shift_roots(&mut shifted, w.base.0, w.base.1);
                    (shifted, Some(next))
                }
                None => (next, None),
            };
            Self::project_document(
                laid_out,
                canonical,
                scan,
                doc_bytes,
                width,
                height,
                profile,
                self.window,
                &self.font_catalog,
                &mut self.texts,
                Some(Incremental { layout, changed }),
            )?
        } else {
            let json =
                lh_core::to_json(&next).map_err(|err| AdapterError::Document(err.to_string()))?;
            Self::build_full(
                &json,
                width,
                height,
                profile,
                self.window,
                &self.font_catalog,
                &mut self.texts,
            )?
        };
        let current = self.document.take().ok_or(AdapterError::Disposed)?;
        let mut changed: Vec<String> = changes.iter().map(|c| c.id.clone()).collect();
        changed.extend(moved.iter().map(|id| id.as_str().to_string()));
        self.viewport = (width, height);
        self.profile = profile;
        self.show(&current, built, Some(&changed))
    }

    /// Replace what the session shows by `built`. `changed` are the nodes that differ from `current`,
    /// the document shown so far; with `None` everything is drawn again. The pixels follow in
    /// [`Self::rasterize_pending`].
    fn show(
        &mut self,
        current: &Document,
        built: Built,
        changed: Option<&[String]>,
    ) -> Result<(), AdapterError> {
        let was_unknown = self.unknown_effect;
        let old_surface = self
            .scene
            .as_ref()
            .map_or((0, 0), |scene| (scene.width, scene.height));
        let Built {
            document,
            scene,
            items,
            unknown_effect,
            retained,
        } = built;
        let (surface_w, surface_h) = (scene.width, scene.height);

        // A surface-size change invalidates the retained buffer, so it forces a
        // full redraw just like an unknown effect extent. So does a session whose
        // raster was never produced (`raster: false` and no `lh_raster` yet).
        let full_redraw = was_unknown
            || unknown_effect
            || self.font_dirty
            || !self.rasterized
            || self.rgba.is_empty()
            || old_surface != (surface_w, surface_h);
        let (origin, view) = (self.base(), self.view());
        let old_scene = self.scene.as_ref().ok_or(AdapterError::Disposed)?;
        // `None`: redraw everything. `Some(empty)`: nothing visible changed, keep the pixels.
        let changed: Option<Vec<&str>> =
            changed.map(|ids| ids.iter().map(String::as_str).collect());
        let planned = match changed {
            Some(ids) if !full_redraw => dirty_regions(
                current, &document, old_scene, &scene, &ids, origin, &view, surface_w, surface_h,
            )
            .map(|mut regions| {
                let images =
                    changed_image_regions(&items, &self.drawn_images, &view, surface_w, surface_h);
                if !images.is_empty() {
                    regions.extend(images);
                    regions = merge_regions(regions);
                }
                regions
            }),
            _ => None,
        };

        self.pending = planned.map(|regions| (regions, std::mem::take(&mut self.rgba)));
        self.rgba = Vec::new();
        self.document = Some(document);
        self.retained = retained;
        self.scene = Some(scene);
        self.items = items;
        self.png.clear();
        self.unknown_effect = unknown_effect;
        self.font_dirty = false;
        self.rasterized = false;
        self.stats = FrameStats {
            mode: "patch".to_string(),
            ..FrameStats::default()
        };
        Ok(())
    }

    fn base(&self) -> (f32, f32) {
        self.window.map_or((0.0, 0.0), |w| w.base)
    }

    fn view(&self) -> View {
        self.window.map_or(WHOLE_PAGE, |w| w.view())
    }

    /// Show another part of the page, or the same one at another scale. The document, its layout and
    /// the scene stay as they are; [`Self::rasterize_pending`] draws the pixels. Only a window far
    /// from the last ones needs a new layout.
    ///
    /// # Errors
    /// Returns [`AdapterError::Disposed`] after [`Self::dispose`], or a projection error.
    pub fn set_region(&mut self, region: RenderRegion) -> Result<(), AdapterError> {
        self.ensure_live()?;
        if self.window.is_some_and(|w| w.region == region) {
            return Ok(());
        }
        let window = Window {
            region,
            base: self.base(),
        };
        let far = |at: f32, base: f32| (at - base).abs() > MAX_WINDOW_DRIFT;
        if far(region.x, window.base.0) || far(region.y, window.base.1) {
            let document = self.document.as_ref().ok_or(AdapterError::Disposed)?;
            let json = lh_core::to_json(document)
                .map_err(|err| AdapterError::Document(err.to_string()))?;
            let (width, height) = self.viewport;
            let window = Window::around(region);
            let built = Self::build_full(
                &json,
                width,
                height,
                self.profile,
                Some(window),
                &self.font_catalog,
                &mut self.texts,
            )?;
            self.items = built.items;
            self.scene = Some(built.scene);
            self.retained = built.retained;
            self.window = Some(window);
            self.pending = None;
            self.rgba = Vec::new();
        } else {
            // A picture that arrived since the last frame is drawn with the strips. The pixels that
            // stay do not have it, and the raster counts every image layer as drawn.
            self.pending = self.scrolled(&window).map(|(mut open, pixels)| {
                let (view, width, height) = (window.view(), region.width, region.height);
                let images =
                    changed_image_regions(&self.items, &self.drawn_images, &view, width, height);
                if !images.is_empty() {
                    open.extend(images);
                    open = merge_regions(open);
                }
                (open, pixels)
            });
            if self.pending.is_none() {
                self.rgba = Vec::new();
            }
            let scene = self.scene.as_mut().ok_or(AdapterError::Disposed)?;
            (scene.width, scene.height) = (region.width, region.height);
            self.window = Some(window);
        }
        self.png.clear();
        self.rasterized = false;
        self.stats = FrameStats {
            mode: "region".to_string(),
            ..FrameStats::default()
        };
        Ok(())
    }

    /// When `next` shows a part of what is drawn now with the same pixels: those pixels at their new
    /// place, and the strips beside them that are still to be drawn.
    fn scrolled(&mut self, next: &Window) -> Option<(Vec<Geometry>, Vec<u8>)> {
        let shown = self.window?;
        let RenderRegion { width, height, .. } = next.region;
        let same = shown.region.scale == next.region.scale
            && (shown.region.width, shown.region.height) == (width, height)
            && shown.base == next.base;
        if !same || !self.rasterized || self.rgba.len() != (width * height * 4) as usize {
            return None;
        }
        let (from, to) = (shown.view(), next.view());
        // Whole raster pixels, because the views lie on one grid.
        let (right, down) = ((to.dx - from.dx).round(), (to.dy - from.dy).round());
        let (w, h) = (width as f32, height as f32);
        let kept = (w - right.abs()).max(0.0) * (h - down.abs()).max(0.0);
        if kept * 2.0 < w * h {
            return None;
        }
        let mut pixels = std::mem::take(&mut self.rgba);
        move_pixels(&mut pixels, (width, height), right as i32, down as i32);
        let strip = |x: f32, y: f32, width: f32, height: f32| Geometry {
            x,
            y,
            width,
            height,
            rotation: 0.0,
        };
        let mut open = Vec::new();
        if right != 0.0 {
            let x = if right > 0.0 { 0.0 } else { w + right };
            open.push(strip(x, down.max(0.0), right.abs(), h - down.abs()));
        }
        if down != 0.0 {
            let y = if down > 0.0 { 0.0 } else { h + down };
            open.push(strip(0.0, y, w, down.abs()));
        }
        Some((open, pixels))
    }

    /// Rasterize the retained display list into the owned RGBA buffer (PF05).
    /// The buffer is owned by the session and stays valid until the next
    /// projection, patch or dispose. No PNG is produced on this path. After a patch only its dirty
    /// regions are drawn.
    pub fn rasterize_pending(&mut self) {
        let Some(scene) = self.scene.as_ref() else {
            return;
        };
        let (width, height) = (scene.width, scene.height);
        self.drawn_images = image_layers(&self.items)
            .into_iter()
            .map(|(asset, _)| (asset.clone(), lh_render::assets::layer_version(asset)))
            .collect();
        let view = self.view();
        let (mut kept, culled) =
            cull_for_frame(&self.items, self.unknown_effect, &view, width, height);
        if self.full_effects {
            lift_preview_limits(&mut kept);
        }
        let (raster, pixels, regions) = match self.pending.take() {
            None => {
                perf_slowdown(&kept, width, height, &mut self.geom_cache);
                let raster = rasterize_cached(&kept, width, height, &mut self.geom_cache);
                (raster, u64::from(width) * u64::from(height), None)
            }
            Some((regions, previous)) => {
                let mut raster = Rasterizer::from_raw(width, height, previous);
                let pixels = if regions.is_empty() {
                    0
                } else {
                    raster.redraw_regions_with_cache(&kept, &regions, &mut self.geom_cache)
                };
                (raster, pixels, Some(regions))
            }
        };
        self.rgba = raster.into_image().into_raw();
        self.rasterized = true;
        self.stats.drawn = kept.len();
        self.stats.culled = culled;
        self.stats.full_redraw = regions.is_none();
        self.stats.pixels_redrawn = pixels;
        self.stats.dirty_rects = regions
            .iter()
            .flatten()
            .map(|r| DirtyRect {
                x: r.x,
                y: r.y,
                width: r.width,
                height: r.height,
            })
            .collect();
    }

    /// The display list in page px, as the raster is drawn from it.
    pub(crate) fn display_items(&self) -> &[DisplayItem] {
        &self.items
    }

    /// # Errors
    /// Returns [`AdapterError::Disposed`] after [`Self::dispose`].
    pub fn scene(&self) -> Result<&Scene, AdapterError> {
        self.ensure_live()?;
        self.scene.as_ref().ok_or(AdapterError::Disposed)
    }

    /// # Errors
    /// Returns [`AdapterError::Disposed`] after [`Self::dispose`].
    pub fn png(&self) -> Result<&[u8], AdapterError> {
        self.ensure_live()?;
        Ok(&self.png)
    }

    /// Straight sRGB RGBA8, length `width * height * 4`.
    ///
    /// # Errors
    /// Returns [`AdapterError::Disposed`] after [`Self::dispose`].
    pub fn rgba(&self) -> Result<&[u8], AdapterError> {
        self.ensure_live()?;
        Ok(&self.rgba)
    }

    /// Topmost painted canonical id at a CSS-px point.
    ///
    /// # Errors
    /// Returns [`AdapterError::Disposed`] after [`Self::dispose`].
    pub fn hit_test(&self, x: f32, y: f32) -> Result<Option<Id>, AdapterError> {
        self.ensure_live()?;
        let (ox, oy) = self.base();
        Ok(hit_test(&self.items, x - ox, y - oy))
    }

    /// JSON scene plus base64 PNG and RGBA. `ok` is true.
    ///
    /// # Errors
    /// Returns [`AdapterError::Disposed`] after [`Self::dispose`].
    pub fn scene_json(&self) -> Result<String, AdapterError> {
        let scene = self.scene()?;
        let wire = SceneWire {
            ok: true,
            error: None,
            revision: scene.revision,
            width: scene.width,
            height: scene.height,
            layout_content_hash: &scene.layout_content_hash,
            nodes: &scene.nodes,
            diagnostics: &scene.diagnostics,
            grids: &scene.grids,
            png_base64: &base64_encode(&self.png),
            rgba_base64: &base64_encode(&self.rgba),
        };
        serde_json::to_string(&wire).map_err(|err| AdapterError::Document(err.to_string()))
    }

    /// Drop derived buffers. Further calls fail with [`AdapterError::Disposed`].
    /// A second call is a no-op.
    pub fn dispose(&mut self) {
        self.scene = None;
        self.items.clear();
        self.items.shrink_to_fit();
        self.png.clear();
        self.png.shrink_to_fit();
        self.rgba.clear();
        self.rgba.shrink_to_fit();
        self.texts.clear();
        self.geom_cache.clear();
        self.document = None;
        self.retained = None;
        self.pending = None;
        self.rasterized = false;
        self.disposed = true;
    }

    #[must_use]
    pub fn text_cache_stats(&self) -> lh_text::TextCacheStats {
        self.texts.stats()
    }

    #[must_use]
    pub fn geometry_cache_stats(&self) -> GeometryCacheStats {
        self.geom_cache.stats()
    }

    pub fn invalidate_geometry_shape(&mut self, shape: &LocalVectorShape) -> bool {
        self.geom_cache.invalidate(shape)
    }

    /// Register or replace a font face in this session and invalidate stale cache entries.
    pub fn load_font(&mut self, font_id: &str, face: lh_text::FontFace, bytes: Vec<u8>) {
        self.font_catalog.load_font(font_id, face, bytes);
        self.texts.invalidate_font(font_id);
        self.font_dirty = true;
    }

    /// The retained canonical document (interaction path). `None` after dispose.
    #[must_use]
    pub fn document(&self) -> Option<&Document> {
        self.document.as_ref()
    }

    /// Render-work counters for the last projection or patch.
    #[must_use]
    pub fn stats(&self) -> &FrameStats {
        &self.stats
    }

    /// Whether the owned RGBA buffer has been rasterized.
    #[must_use]
    pub fn is_rasterized(&self) -> bool {
        self.rasterized
    }

    /// Interaction-path metadata JSON without base64 payloads. The host appends
    /// `rgbaPtr`/`rgbaLen` pointing at the session-owned buffer (PF05).
    ///
    /// # Errors
    /// Returns [`AdapterError::Disposed`] after [`Self::dispose`].
    pub fn frame_json(&self) -> Result<String, AdapterError> {
        self.frame_json_wire(None)
    }

    /// [`Self::frame_json`] with `rgbaPtr`/`rgbaLen` already in the object. The wasm host used to
    /// serialize the frame, parse it back into a `Value` to add these two fields and serialize it
    /// again: three passes over every scene node per patch (K07 stage 4).
    ///
    /// # Errors
    /// Returns [`AdapterError::Disposed`] after [`Self::dispose`].
    pub fn frame_json_with_buffer(
        &self,
        rgba_ptr: u32,
        rgba_len: u32,
    ) -> Result<String, AdapterError> {
        self.frame_json_wire(Some((rgba_ptr, rgba_len)))
    }

    fn frame_json_wire(&self, buffer: Option<(u32, u32)>) -> Result<String, AdapterError> {
        let scene = self.scene()?;
        let wire = FrameWire {
            ok: true,
            error: None,
            revision: scene.revision,
            width: scene.width,
            height: scene.height,
            layout_content_hash: &scene.layout_content_hash,
            nodes: &scene.nodes,
            diagnostics: &scene.diagnostics,
            grids: &scene.grids,
            stats: &self.stats,
            rgba_ptr: buffer.map(|(ptr, _)| ptr),
            rgba_len: buffer.map(|(_, len)| len),
        };
        serde_json::to_string(&wire).map_err(|err| AdapterError::Document(err.to_string()))
    }

    #[must_use]
    pub fn is_disposed(&self) -> bool {
        self.disposed
    }

    fn ensure_live(&self) -> Result<(), AdapterError> {
        if self.disposed {
            Err(AdapterError::Disposed)
        } else {
            Ok(())
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SceneWire<'a> {
    ok: bool,
    error: Option<&'a str>,
    revision: u64,
    width: u32,
    height: u32,
    layout_content_hash: &'a str,
    nodes: &'a [SceneNode],
    diagnostics: &'a [Diagnostic],
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    grids: &'a [SceneGrid],
    png_base64: &'a str,
    rgba_base64: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FrameWire<'a> {
    ok: bool,
    error: Option<&'a str>,
    revision: u64,
    width: u32,
    height: u32,
    layout_content_hash: &'a str,
    nodes: &'a [SceneNode],
    diagnostics: &'a [Diagnostic],
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    grids: &'a [SceneGrid],
    stats: &'a FrameStats,
    #[serde(skip_serializing_if = "Option::is_none")]
    rgba_ptr: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rgba_len: Option<u32>,
}

fn check_viewport(width: f32, height: f32) -> Result<(u32, u32), AdapterError> {
    if !width.is_finite() || !height.is_finite() {
        return Err(AdapterError::InvalidViewport("non-finite size".to_string()));
    }
    if !(1.0..=MAX_SURFACE).contains(&width) || !(1.0..=MAX_SURFACE).contains(&height) {
        return Err(AdapterError::InvalidViewport(
            "size must be within 1..=4096 CSS px".to_string(),
        ));
    }
    if width.fract() != 0.0 || height.fract() != 0.0 {
        return Err(AdapterError::InvalidViewport(
            "fractional CSS px is unsupported in the rectangle subset".to_string(),
        ));
    }
    Ok((width as u32, height as u32))
}

fn document_error(err: ValidationError) -> AdapterError {
    AdapterError::Document(err.to_string())
}

fn component_diagnostic_code(code: ComponentDiagnosticCode) -> &'static str {
    match code {
        ComponentDiagnosticCode::MissingSource => "MISSING_SOURCE",
        ComponentDiagnosticCode::InvalidVariant => "INVALID_VARIANT",
        ComponentDiagnosticCode::InvalidOverride => "INVALID_OVERRIDE",
        ComponentDiagnosticCode::DuplicateVariantCombination => "DUPLICATE_VARIANT_COMBINATION",
        ComponentDiagnosticCode::MissingVariantCombination => "MISSING_VARIANT_COMBINATION",
        ComponentDiagnosticCode::InvalidSlotFill => "INVALID_SLOT_FILL",
        ComponentDiagnosticCode::OrphanedOverride => "ORPHANED_OVERRIDE",
        ComponentDiagnosticCode::ComponentCycle => "COMPONENT_CYCLE",
    }
}

fn kind_name(kind: NodeKind) -> &'static str {
    match kind {
        NodeKind::Frame => "frame",
        NodeKind::Group => "group",
        NodeKind::Rect => "rect",
        NodeKind::Ellipse => "ellipse",
        NodeKind::Text => "text",
        NodeKind::Image => "image",
        NodeKind::Instance => "instance",
    }
}

/// The asset of a layer that is an image, which the shapes profile paints stretched to the box.
fn image_asset(node: &Node) -> Option<&str> {
    node.asset_ref
        .as_deref()
        .filter(|_| node.kind == NodeKind::Image)
}

/// Say why an image layer shows the striped placeholder instead of its picture. `what` names it.
fn push_image_diagnostic(asset: &str, node_id: &Id, what: &str, diagnostics: &mut Vec<Diagnostic>) {
    use lh_render::assets::{AssetState, LayerAsset, lookup_layer};
    let (code, message) = match lookup_layer(asset) {
        Some(LayerAsset {
            interrupted: Some(reason),
            ..
        }) => (
            "ASSET_UNDECODABLE",
            format!("{what}: its image cannot be decoded ({reason}); the last good one is drawn"),
        ),
        Some(LayerAsset {
            state: AssetState::Ready(_),
            ..
        }) => return,
        Some(LayerAsset {
            state: AssetState::Undecodable(reason),
            ..
        }) => (
            "ASSET_UNDECODABLE",
            format!("{what}: its image cannot be decoded ({reason}); a placeholder is drawn"),
        ),
        None => (
            "ASSET_MISSING",
            format!("{what}: its image is not available; a placeholder is drawn"),
        ),
    };
    diagnostics.push(Diagnostic {
        code: code.to_string(),
        node_id: Some(node_id.as_str().to_string()),
        message,
        ranges: None,
    });
}

fn supported_kind(kind: NodeKind, profile: ProjectionProfile) -> bool {
    match profile {
        ProjectionProfile::Rectangles => {
            matches!(kind, NodeKind::Frame | NodeKind::Rect | NodeKind::Group)
        }
        ProjectionProfile::Shapes => matches!(
            kind,
            NodeKind::Frame
                | NodeKind::Rect
                | NodeKind::Group
                | NodeKind::Ellipse
                | NodeKind::Text
                | NodeKind::Instance
        ),
    }
}

fn push_node_diagnostics(
    node: &Node,
    scan: &FieldScan,
    profile: ProjectionProfile,
    diagnostics: &mut Vec<Diagnostic>,
    paint_node: &mut bool,
) {
    let id = node.id.as_str();
    let image = image_asset(node).filter(|_| profile == ProjectionProfile::Shapes);
    if image.is_none() && !supported_kind(node.kind, profile) {
        *paint_node = false;
        let message = match profile {
            ProjectionProfile::Rectangles => format!(
                "node {id} kind {} is outside the M1-04 rectangle subset (frame, rect, group)",
                kind_name(node.kind)
            ),
            ProjectionProfile::Shapes => format!(
                "node {id} kind {} is outside the M1-09 shape subset (frame, rect, group, ellipse, text, image with an asset)",
                kind_name(node.kind)
            ),
        };
        diagnostics.push(Diagnostic {
            code: "UNSUPPORTED_NODE_KIND".to_string(),
            node_id: Some(id.to_string()),
            message,
            ranges: None,
        });
    }
    if !node.visible {
        *paint_node = false;
        diagnostics.push(Diagnostic {
            code: "NOT_PAINTED_HIDDEN".to_string(),
            node_id: Some(id.to_string()),
            message: format!("node {id} is hidden and was not painted"),
            ranges: None,
        });
    }
    if node.asset_ref.is_some() && image.is_none() {
        *paint_node = false;
        diagnostics.push(Diagnostic {
            code: "UNSUPPORTED_ASSET".to_string(),
            node_id: Some(id.to_string()),
            message: format!(
                "node {id} asset_ref is painted for image layers under the shapes profile only"
            ),
            ranges: None,
        });
    }
    if node.component_ref.is_some()
        && !(profile == ProjectionProfile::Shapes && node.kind == NodeKind::Instance)
    {
        *paint_node = false;
        diagnostics.push(Diagnostic {
            code: "UNSUPPORTED_COMPONENT_REF".to_string(),
            node_id: Some(id.to_string()),
            message: format!("node {id} component_ref is unsupported in the rectangle subset"),
            ranges: None,
        });
    }
    if !node.overrides.is_empty()
        && !(profile == ProjectionProfile::Shapes && node.kind == NodeKind::Instance)
    {
        let only_token_overrides = profile == ProjectionProfile::Shapes
            && node.overrides.keys().all(|k| {
                matches!(k.as_str(), "paint" | "typography" | "radius")
                    || k.strip_prefix("token_bindings.")
                        .is_some_and(|key| lh_core::TokenBindingProperty::parse(key).is_some())
            });
        if !only_token_overrides {
            *paint_node = false;
            diagnostics.push(Diagnostic {
                code: "UNSUPPORTED_OVERRIDES".to_string(),
                node_id: Some(id.to_string()),
                message: format!("node {id} overrides are unsupported in the rectangle subset"),
                ranges: None,
            });
        }
    }
    if let Some(fields) = scan.node_extra.get(id) {
        // An older file may carry a value that is not valid. Without it the text still reads, so it
        // is drawn at the start of its box with the font's own line height, as the export draws it.
        let drawn = fields.iter().all(|field| {
            field.strip_prefix(id).is_some_and(|rest| {
                matches!(
                    rest,
                    ".text.align"
                        | ".text.line_height"
                        | ".text.letter_spacing"
                        | ".text.language"
                        | ".text.runs"
                ) || rest
                    .strip_prefix(".text.")
                    .is_some_and(|key| lh_core::LAYOUT_KEYS.contains(&key))
            })
        });
        if !drawn {
            *paint_node = false;
        }
        diagnostics.push(Diagnostic {
            code: "UNSUPPORTED_FIELD".to_string(),
            node_id: Some(id.to_string()),
            message: format!(
                "node {id} has unsupported field(s): {}{}",
                fields.join(", "),
                if drawn {
                    "; the text is drawn without them"
                } else {
                    ""
                }
            ),
            ranges: None,
        });
    }
}

/// Whether the layer paints anything of its own.
fn has_ink(node: &Node, paint: &Paint, profile: ProjectionProfile) -> bool {
    matches!(paint, Paint::Solid { a, .. } if *a > 0)
        || (profile == ProjectionProfile::Shapes && image_asset(node).is_some())
        // A range with a colour of its own paints even where the layer has no fill.
        || (node.kind == NodeKind::Text
            && node.text.as_ref().is_some_and(|body| {
                body.runs
                    .iter()
                    .any(|run| run.style.color.is_some_and(|colour| colour.a > 0))
            }))
        || (node.kind != NodeKind::Text
            && node
                .surface
                .as_ref()
                .is_some_and(lh_render::has_paint_effects))
        || (profile == ProjectionProfile::Shapes && on_letters(node).is_some())
}

/// The surface of a text that is drawn on its letters (`paint.on-content.1`). Any other surface on
/// a text is left as it is, unseen.
fn on_letters(node: &Node) -> Option<&NodeSurface> {
    node.surface.as_ref().filter(|surface| {
        node.kind == NodeKind::Text
            && surface.on_content == Some(true)
            && lh_render::has_paint_effects(surface)
    })
}

/// The layer's surface with the corners it is drawn with, which a token may give.
fn drawn_surface<'a>(
    document: &Document,
    node: &'a Node,
    profile: ProjectionProfile,
) -> Option<Cow<'a, NodeSurface>> {
    let bound = (profile == ProjectionProfile::Shapes)
        .then(|| resolve_node_corners(document, node, effective_artwork_theme(document)))
        .flatten();
    match bound {
        Some(corners) => Some(Cow::Owned(NodeSurface {
            corners: Some(corners),
            ..node.surface.clone().unwrap_or_default()
        })),
        None => node.surface.as_ref().map(Cow::Borrowed),
    }
}

/// The clips of the frames around a layer: their common upright rectangle, and the frames a
/// rectangle cannot stand for (round corners, rotation).
#[derive(Clone, Default)]
struct ClipChain {
    rect: Option<Geometry>,
    shapes: Option<Arc<[ClipShape]>>,
}

impl ClipChain {
    /// This clip and the box of one more frame. The rectangle holds the whole frame, so it cuts
    /// nothing a shape lets through.
    fn inside(&self, frame: Geometry, surface: Option<&NodeSurface>) -> Self {
        let bounds = if frame.rotation == 0.0 {
            frame
        } else {
            placed_bounds(&frame, &Transform::identity())
        };
        let rect = self
            .rect
            .map_or(bounds, |outer| intersect_geometry(outer, bounds));
        let shapes = match ClipShape::of(frame, surface) {
            Some(shape) => {
                let outer = self.shapes.iter().flat_map(|shapes| shapes.iter().cloned());
                Some(outer.chain([shape]).collect())
            }
            None => self.shapes.clone(),
        };
        Self {
            rect: Some(rect),
            shapes,
        }
    }
}

thread_local! {
    static WITHHELD: std::cell::RefCell<BTreeSet<String>> = const { std::cell::RefCell::new(BTreeSet::new()) };
}

/// The layers that are drawn as flat grey boxes of their own size, without their content, their
/// effects and what is in them: what a picture for an agent does not show. The layout does not move.
/// Holds for every later projection until it is called again; an empty set draws everything.
pub fn withhold(ids: BTreeSet<String>) {
    WITHHELD.with(|withheld| *withheld.borrow_mut() = ids);
}

fn is_withheld(id: &str) -> bool {
    WITHHELD.with(|withheld| withheld.borrow().contains(id))
}

fn push_grey_box(layer: &PaintLayer<'_>, clip: &ClipChain, items: &mut Vec<DisplayItem>) {
    let Some(rect) = layer.placed else {
        return;
    };
    let item = DisplayItem::Rect {
        id: layer.owner.clone(),
        rect,
        paint: Paint::Solid {
            r: 153,
            g: 153,
            b: 153,
            a: 255,
        },
        transform: Transform::identity(),
        clip: clip.rect,
    };
    items.push(match &clip.shapes {
        Some(shapes) => DisplayItem::Clipped {
            item: Box::new(item),
            shapes: shapes.clone(),
        },
        None => item,
    });
}

/// One layer to paint, of the page or of an expanded instance.
struct PaintLayer<'a> {
    /// Drawn as a grey box, see [`withhold`].
    withheld: bool,
    node: Cow<'a, Node>,
    /// The page layer a click on it selects: itself, or its instance.
    owner: &'a Id,
    /// Its box as the picture shows it: upright box plus rotation about the centre.
    placed: Option<Geometry>,
    in_hidden_layer: bool,
    /// Resolved paint; `None` when the layer paints nothing of its own.
    paint: Option<Paint>,
    contours: Outlines,
    colours: ColourRuns,
    /// How far the clip of the text reaches past the box; see [`DrawnText::bleed`].
    bleed: [f32; 2],
}

/// The blurs of `surface` that draw something and are of a wanted kind, the first one first.
fn blur_specs(surface: &NodeSurface, wanted: fn(&str) -> bool) -> Vec<BlurSpec> {
    surface
        .blurs()
        .filter(|blur| blur.draws() && wanted(&blur.kind))
        .map(|blur| BlurSpec {
            kind: blur.kind.clone(),
            radius: blur.radius,
            progressive: blur.progressive,
            preview_budget: Some(BLUR_PREVIEW_BUDGET),
        })
        .collect()
}

/// The blend mode and the blur of what is behind, taken off a faded layer's own item.
#[derive(Default)]
struct Lifted {
    mode: Option<String>,
    backdrop: Option<DisplayItem>,
}

/// Move the blend mode of a surface item into `mode` and return its blur of what is behind as an
/// item of its own.
fn lift(item: &mut DisplayItem, mode: &mut Option<String>) -> Option<DisplayItem> {
    if let DisplayItem::GlyphPaint { fx: Some(fx), .. } = item
        && let Some(blend) = &mut fx.blend
    {
        *mode = Some(std::mem::replace(&mut blend.mode, "normal".to_string()));
    }
    let DisplayItem::Surface {
        id,
        rect,
        kind,
        surface,
        transform,
        clip,
        fx: Some(fx),
        ..
    } = item
    else {
        return None;
    };
    if let Some(blend) = &mut fx.blend {
        *mode = Some(std::mem::replace(&mut blend.mode, "normal".to_string()));
    }
    let (blurs, own): (Vec<_>, Vec<_>) = std::mem::take(&mut fx.blurs)
        .into_iter()
        .partition(|blur| blur.kind == "background");
    fx.blurs = own;
    if blurs.is_empty() {
        return None;
    }
    Some(DisplayItem::Surface {
        id: id.clone(),
        rect: *rect,
        paint: Paint::Solid {
            r: 0,
            g: 0,
            b: 0,
            a: 0,
        },
        kind: *kind,
        // Only what shapes the blur.
        surface: NodeSurface {
            corners: surface.corners.clone(),
            curves: surface.curves.clone(),
            network: surface.network.clone(),
            path_open: surface.path_open,
            drawing_box: surface.drawing_box.clone(),
            fill_rule: surface.fill_rule.clone(),
            path_box: surface.path_box.clone(),
            computed_outline: surface.computed_outline,
            ..NodeSurface::default()
        },
        transform: *transform,
        clip: *clip,
        image: None,
        fx: Some(Box::new(SurfaceFx {
            blurs,
            ..SurfaceFx::default()
        })),
    })
}

/// The layers of one page as they are painted: every instance is replaced by its layers.
struct PaintTree<'a> {
    layers: HashMap<&'a str, PaintLayer<'a>>,
}

/// Nested effect sources (masks, boolean arguments) are resolved to this depth.
const MAX_FX_DEPTH: u8 = 3;
/// Page layers nest up to `lh_core::MAX_NODE_DEPTH`, and so do the layers of each nested component.
const MAX_TREE_DEPTH: usize = lh_core::MAX_NODE_DEPTH * (MAX_INSTANCE_DEPTH + 1);

impl<'a> PaintTree<'a> {
    fn new(
        page: &'a lh_core::Page,
        expansions: &'a BTreeMap<String, InstanceExpansion>,
        shown: &HashMap<Id, bool>,
        layout: &BTreeMap<Id, lh_layout::ResolvedNode>,
        bound_corners: impl Fn(&Node) -> Option<CornerRadii>,
    ) -> Self {
        let mut layers = HashMap::with_capacity(page.nodes.len());
        let (mut turned, mut hidden) = (false, false);
        let mut add = |node: &'a Node, owner: &'a Id, corners: Option<CornerRadii>| {
            let id = node.id.as_str();
            let mut node = Cow::Borrowed(node);
            // A width override may hide or show the layer at this viewport.
            if let Some(visible) = shown.get(&node.id)
                && *visible != node.visible
            {
                node.to_mut().visible = *visible;
            }
            if corners.is_some() {
                node.to_mut().surface.get_or_insert_default().corners = corners;
            }
            turned |= node.geometry.rotation != 0.0;
            hidden |= !node.visible;
            let placed = layout.get(&node.id).map(|resolved| Geometry {
                x: resolved.box_.x,
                y: resolved.box_.y,
                width: resolved.box_.width,
                height: resolved.box_.height,
                rotation: 0.0,
            });
            if let Some(outline) = placed.as_ref().and_then(|placed| outlined(&node, placed)) {
                node.to_mut().surface = Some(outline);
            }
            layers.insert(
                id,
                PaintLayer {
                    node,
                    owner,
                    placed,
                    in_hidden_layer: false,
                    withheld: is_withheld(id),
                    paint: None,
                    contours: Outlines::default(),
                    colours: ColourRuns::default(),
                    bleed: [0.0; 2],
                },
            );
        };
        for node in &page.nodes {
            match expansions.get(node.id.as_str()) {
                Some(expansion) => {
                    for (layer, _) in &expansion.layout_nodes {
                        add(layer, &node.id, None);
                    }
                }
                None => add(node, &node.id, bound_corners(node)),
            }
        }
        let mut tree = Self { layers };
        if turned || hidden {
            for root in &page.ordered_root_ids {
                tree.place(root.as_str(), None, false, 0);
            }
        }
        tree
    }

    /// Turn the boxes below `id` with their rotated ancestors and note what a hidden layer hides.
    /// `parent` is the parent's box from the layout and the same box as placed.
    fn place(
        &mut self,
        id: &str,
        parent: Option<(Geometry, Geometry)>,
        hidden: bool,
        depth: usize,
    ) {
        let Some(layer) = self.layers.get_mut(id) else {
            return;
        };
        if depth > MAX_TREE_DEPTH {
            return;
        }
        layer.in_hidden_layer = hidden;
        let hidden = hidden || !layer.node.visible;
        let laid_out = layer.placed;
        if let Some(upright) = laid_out {
            let mut placed = upright;
            if let Some((from, to)) = parent
                && to != from
            {
                let centre = |g: Geometry| (g.x + g.width / 2.0, g.y + g.height / 2.0);
                let (c, p, q) = (centre(upright), centre(from), centre(to));
                let (dx, dy) =
                    Transform::rotate_about(0.0, 0.0, to.rotation).point(c.0 - p.0, c.1 - p.1);
                placed.x = q.0 + dx - upright.width / 2.0;
                placed.y = q.1 + dy - upright.height / 2.0;
                placed.rotation = to.rotation;
            }
            placed.rotation += layer.node.geometry.rotation;
            if placed.rotation.rem_euclid(360.0) == 0.0 {
                placed.rotation = 0.0;
            }
            layer.placed = Some(placed);
        }
        let here = laid_out.zip(layer.placed);
        let children = layer.node.children.clone();
        for child in &children {
            self.place(child.as_str(), here, hidden, depth + 1);
        }
    }

    /// The layer around this one.
    fn parent_of(&self, id: &Id) -> Option<&PaintLayer<'_>> {
        let parent = self.layers.get(id.as_str())?.node.parent_id.as_ref()?;
        self.layers.get(parent.as_str())
    }

    fn placed(&self, id: &Id) -> Option<Geometry> {
        self.layers.get(id.as_str())?.placed
    }

    fn withheld(&self, id: &Id) -> bool {
        self.layers
            .get(id.as_str())
            .is_some_and(|layer| layer.withheld)
    }

    /// The layer's own visibility at this viewport.
    fn visible(&self, id: &Id) -> bool {
        self.layers
            .get(id.as_str())
            .is_some_and(|layer| layer.node.visible)
    }

    fn in_hidden_layer(&self, id: &Id) -> bool {
        self.layers
            .get(id.as_str())
            .is_some_and(|layer| layer.in_hidden_layer)
    }

    /// Let a layer paint: `paint` may be `None` when only its surface has ink.
    fn set_look(&mut self, id: &Id, paint: Paint, drawn: DrawnText) {
        if let Some(layer) = self.layers.get_mut(id.as_str()) {
            layer.paint = Some(paint);
            layer.contours = drawn.contours;
            layer.colours = drawn.colours;
            layer.bleed = drawn.bleed;
        }
    }

    /// A mask must name another existing layer that is not the layer or its ancestor.
    fn valid_mask(&self, layer: &Node, mask_id: &str) -> bool {
        if mask_id == layer.id.as_str() || !self.layers.contains_key(mask_id) {
            return false;
        }
        let mut cursor = layer.parent_id.as_ref();
        for _ in 0..=MAX_TREE_DEPTH {
            let Some(parent) = cursor else {
                return true;
            };
            if parent.as_str() == mask_id {
                return false;
            }
            cursor = self
                .layers
                .get(parent.as_str())
                .and_then(|layer| layer.node.parent_id.as_ref());
        }
        false
    }

    /// A boolean needs a known op and at least one argument that exists.
    fn valid_boolean(&self, boolean: &lh_core::surface::BooleanDef) -> bool {
        lh_render::is_boolean_op(&boolean.op)
            && !boolean.argument_ids.is_empty()
            && boolean
                .argument_ids
                .iter()
                .all(|arg| self.layers.contains_key(arg.as_str()))
    }

    /// Layers painted only through another layer's effect, never on their own: masks and boolean
    /// arguments. Invalid or unknown definitions hide nothing.
    fn fx_source_ids(&self) -> BTreeSet<String> {
        let mut sources = BTreeSet::new();
        for layer in self.layers.values() {
            let Some(surface) = &layer.node.surface else {
                continue;
            };
            if let Some(mask) = &surface.mask
                && self.valid_mask(&layer.node, &mask.mask_id)
            {
                sources.insert(mask.mask_id.clone());
            }
            if let Some(boolean) = &surface.boolean_op
                && self.valid_boolean(boolean)
            {
                sources.extend(boolean.argument_ids.iter().cloned());
            }
        }
        sources
    }

    /// Append the display items of a layer and what is in it, unless it only feeds an effect.
    fn push_paint(
        &self,
        fx_sources: &BTreeSet<String>,
        depth: u8,
        id: &str,
        clip: &ClipChain,
        items: &mut Vec<DisplayItem>,
    ) {
        if !fx_sources.contains(id) {
            self.push_layer(fx_sources, depth, id, clip, items);
        }
    }

    /// The display items of a layer, as one faded picture when the layer is not fully opaque.
    fn push_layer(
        &self,
        fx_sources: &BTreeSet<String>,
        depth: u8,
        id: &str,
        clip: &ClipChain,
        items: &mut Vec<DisplayItem>,
    ) {
        if let Some(layer) = self.layers.get(id)
            && layer.withheld
        {
            // A layer made fully see-through shows no box either.
            if layer.node.visible && !layer.in_hidden_layer && layer.node.layer_opacity() > 0.0 {
                push_grey_box(layer, clip, items);
            }
            return;
        }
        let opacity = self
            .layers
            .get(id)
            .map_or(1.0, |layer| layer.node.layer_opacity());
        if opacity >= 1.0 {
            self.push_content(fx_sources, depth, id, clip, None, items);
            return;
        }
        let mut lifted = Lifted::default();
        let mut inside = Vec::new();
        self.push_content(fx_sources, depth, id, clip, Some(&mut lifted), &mut inside);
        if !inside.is_empty() {
            items.push(DisplayItem::Faded {
                #[allow(clippy::cast_possible_truncation)]
                opacity: opacity as f32,
                mode: lifted.mode.unwrap_or_else(|| "normal".to_string()),
                items: inside,
                backdrop: lifted.backdrop.map(Box::new),
            });
        }
    }

    /// The layer's own item and what is in it. For a faded layer, `lifted` receives what has to
    /// meet the pixels below and not the empty picture the layer is drawn on.
    fn push_content(
        &self,
        fx_sources: &BTreeSet<String>,
        depth: u8,
        id: &str,
        clip: &ClipChain,
        lifted: Option<&mut Lifted>,
        items: &mut Vec<DisplayItem>,
    ) {
        let Some(layer) = self.layers.get(id) else {
            return;
        };
        let node: &Node = &layer.node;
        // A hidden layer hides everything in it.
        if !node.visible || layer.in_hidden_layer {
            return;
        }
        // The children in drawing order: `stack_order`, then layer order turned round by
        // `first_on_top`. The one ordering function of `lh_core::layout_order`.
        let ordered_children = |layers: &Self| -> Vec<Id> {
            let children: Vec<Node> = node
                .children
                .iter()
                .filter_map(|child| {
                    layers
                        .layers
                        .get(child.as_str())
                        .map(|layer| layer.node.as_ref().clone())
                })
                .collect();
            lh_core::layout_order::ordered_child_indices(&children, &node.layout)
                .into_iter()
                .map(|index| children[index].id.clone())
                .collect()
        };
        let clip_of_children = |outer: &ClipChain| match layer.placed {
            Some(frame) if node.clips_content() => outer.inside(frame, node.surface.as_ref()),
            _ => outer.clone(),
        };
        let mut children_painted = false;
        if let (Some(paint), Some(rect)) = (&layer.paint, layer.placed) {
            let id = layer.owner.clone();
            let transform = Transform::identity();
            let mut own_clip = clip.clone();
            let image = image_asset(node);
            let surface = if image.is_some() {
                // An image is its box: path geometry neither cuts nor outlines it.
                let mut surface = node.surface.clone().unwrap_or_default();
                (surface.curves, surface.network, surface.path_open) = (None, None, None);
                Some(Cow::Owned(surface))
            } else {
                node.surface
                    .as_ref()
                    .filter(|s| node.kind != NodeKind::Text && lh_render::has_paint_effects(s))
                    .map(Cow::Borrowed)
            };
            // The stretches of a text in several colours that lie under its last one.
            let mut earlier = Vec::new();
            let letters = on_letters(node);
            let item = if let Some(surface) = surface {
                let mut fx = SurfaceFx::default();
                if depth < MAX_FX_DEPTH {
                    // The painter clips the finished effect, so its sources come unclipped.
                    let whole = ClipChain::default();
                    let source = |target: &str| {
                        let mut out = Vec::new();
                        self.push_layer(fx_sources, depth + 1, target, &whole, &mut out);
                        out
                    };
                    if let Some(mask) = &surface.mask
                        && self.valid_mask(node, &mask.mask_id)
                    {
                        let mask_items = source(&mask.mask_id);
                        // A mask that paints nothing (hidden, no paint) is ignored.
                        if !mask_items.is_empty() {
                            fx.mask = Some(MaskSpec {
                                items: mask_items,
                                use_alpha: mask.kind == "alpha",
                            });
                        }
                    }
                    if let Some(boolean) = &surface.boolean_op
                        && self.valid_boolean(boolean)
                    {
                        fx.boolean = Some(BooleanSpec {
                            op: boolean.op.clone(),
                            args: boolean.argument_ids.iter().map(|arg| source(arg)).collect(),
                        });
                    }
                    let blurred = surface.blurs().any(|b| b.kind == "layer" && b.draws());
                    let isolated = surface.blend.as_ref().is_some_and(|b| b.isolated);
                    let mode = surface.blend.as_ref().map_or("normal", |b| b.mode.as_str());
                    if (blurred || isolated) && !node.children.is_empty() {
                        // The children belong to the picture that is blurred or blended as one.
                        // They draw in paint order, as in the loop below; masks and boolean
                        // sources keep layer order and do not go through here.
                        let mut group = Vec::new();
                        let inner = clip_of_children(&whole);
                        for child in ordered_children(self) {
                            self.push_paint(
                                fx_sources,
                                depth + 1,
                                child.as_str(),
                                &inner,
                                &mut group,
                            );
                        }
                        children_painted = true;
                        fx.blend = Some(BlendSpec {
                            mode: mode.to_string(),
                            group: Some(group),
                        });
                    } else if isolated || mode != "normal" {
                        fx.blend = Some(BlendSpec {
                            mode: mode.to_string(),
                            group: None,
                        });
                    }
                }
                fx.blurs = blur_specs(&surface, |kind| kind == "background" || kind == "layer");
                let has_fx = fx.mask.is_some()
                    || fx.boolean.is_some()
                    || fx.blend.is_some()
                    || !fx.blurs.is_empty();
                Some(DisplayItem::Surface {
                    id,
                    rect,
                    paint: paint.clone(),
                    kind: node.kind,
                    surface: surface.into_owned(),
                    transform,
                    clip: clip.rect,
                    image: image.map(Arc::from),
                    fx: has_fx.then(|| Box::new(fx)),
                })
            } else if let Some(surface) = letters {
                // A stroke reaches beyond the box the letters are cut to.
                let reach = lh_render::ink_margin(surface);
                // Trimmed letters and hanging markers reach out of the box, as without paint.
                let cut = with_bleed(rect, layer.bleed);
                let grown = with_bleed(cut, [reach, reach]);
                // The layer blurs and the blend mode of the text (`paint.on-content.2`).
                let mut fx = SurfaceFx::default();
                let isolated = surface.blend.as_ref().is_some_and(|b| b.isolated);
                let mode = surface.blend.as_ref().map_or("normal", |b| b.mode.as_str());
                if isolated || mode != "normal" {
                    fx.blend = Some(BlendSpec {
                        mode: mode.to_string(),
                        group: None,
                    });
                }
                fx.blurs = blur_specs(surface, |kind| kind == "layer");
                // A blur spreads past the letters, so only the frames around the text cut it.
                own_clip = if fx.blurs.is_empty() {
                    clip.inside(grown, None)
                } else {
                    clip.clone()
                };
                let has_fx = fx.blend.is_some() || !fx.blurs.is_empty();
                // The letters of a range with a colour of its own keep it, and so do emoji; the fills
                // paint the rest.
                let ranged_clip = clip.inside(cut, None).rect;
                earlier.extend(layer.colours.iter().filter_map(|stretch| {
                    let of_layer = stretch.emoji.then_some(paint);
                    let colour = stretch.colour.as_ref().or(of_layer)?;
                    matches!(colour, Paint::Solid { .. }).then(|| DisplayItem::GlyphInk {
                        id: id.clone(),
                        rect: cut,
                        paint: colour.clone(),
                        contours: stretch.contours.clone(),
                        transform,
                        clip: ranged_clip,
                    })
                }));
                let (fill, outline) = if layer.colours.is_empty() {
                    (layer.contours.clone(), layer.contours.clone())
                } else {
                    let of = |all: bool| {
                        let kept = layer
                            .colours
                            .iter()
                            .filter(|s| !s.emoji && (all || s.colour.is_none()));
                        Arc::new(
                            kept.flat_map(|stretch| stretch.contours.iter().cloned())
                                .collect(),
                        )
                    };
                    (of(false), of(true))
                };
                Some(DisplayItem::GlyphPaint {
                    id,
                    rect,
                    cut,
                    paint: paint.clone(),
                    surface: surface.clone(),
                    fill,
                    outline,
                    transform,
                    clip: own_clip.rect,
                    fx: has_fx.then(|| Box::new(fx)),
                })
            } else {
                match node.kind {
                    NodeKind::Text if !layer.colours.is_empty() => {
                        let rect = with_bleed(rect, layer.bleed);
                        own_clip = clip.inside(rect, None);
                        earlier.extend(layer.colours.iter().filter_map(|stretch| {
                            let paint = stretch.colour.as_ref().unwrap_or(paint);
                            matches!(paint, Paint::Solid { .. }).then(|| DisplayItem::GlyphInk {
                                id: id.clone(),
                                rect,
                                paint: paint.clone(),
                                contours: stretch.contours.clone(),
                                transform,
                                clip: own_clip.rect,
                            })
                        }));
                        earlier.pop()
                    }
                    _ if !matches!(paint, Paint::Solid { .. }) => None,
                    NodeKind::Ellipse => Some(DisplayItem::Ellipse {
                        id,
                        rect,
                        paint: paint.clone(),
                        transform,
                        clip: clip.rect,
                    }),
                    NodeKind::Text => {
                        let rect = with_bleed(rect, layer.bleed);
                        own_clip = clip.inside(rect, None);
                        Some(DisplayItem::GlyphInk {
                            id,
                            rect,
                            paint: paint.clone(),
                            contours: layer.contours.clone(),
                            transform,
                            clip: own_clip.rect,
                        })
                    }
                    _ => Some(DisplayItem::Rect {
                        id,
                        rect,
                        paint: paint.clone(),
                        transform,
                        clip: clip.rect,
                    }),
                }
            };
            if let Some(mut item) = item {
                let clipped = |item: DisplayItem| match &own_clip.shapes {
                    Some(shapes) => DisplayItem::Clipped {
                        item: Box::new(item),
                        shapes: shapes.clone(),
                    },
                    None => item,
                };
                if let Some(lifted) = lifted {
                    lifted.backdrop = lift(&mut item, &mut lifted.mode).map(clipped);
                }
                items.extend(earlier.into_iter().map(clipped));
                items.push(clipped(item));
            }
        }
        if children_painted || node.children.is_empty() {
            return;
        }
        let inner = clip_of_children(clip);
        for child in ordered_children(self) {
            self.push_paint(fx_sources, depth, child.as_str(), &inner, items);
        }
    }
}

struct InstanceExpansion {
    resolved: ResolvedInstance,
    /// Every layer the instance consists of, nested instances included (DS07), with its parent.
    /// The ids are made up, except the root's, which is the instance's own.
    layout_nodes: Vec<(Node, Option<Id>)>,
    /// How each of `layout_nodes` looks, by its id.
    looks: BTreeMap<String, TemplateLook>,
    /// Diagnostics of every nested level, and the limits that stopped an expansion.
    diagnostics: Vec<ComponentDiagnostic>,
    /// Content drawn inside a slot frame (`components.slots.2`): the layer, and the layer of
    /// `layout_nodes` that takes it.
    adopted: Vec<(Id, Id)>,
    /// The frames of the component's slots that have an `id`. Those of nested components are not
    /// among them: the editor fills only the slots of the instance itself.
    slot_frames: Vec<SlotFrame>,
    /// Nested instances, by the id their root carries in `layout_nodes`: the way of template
    /// layer ids from this instance's component down to the instance layer.
    nested: Vec<(Id, Vec<Id>)>,
}

struct SlotFrame {
    slot: String,
    /// The layer of `layout_nodes` that is the frame, and what stands in it.
    frame: Id,
    children: Vec<Id>,
}

/// Resolved look of one layer of an expanded instance.
struct TemplateLook {
    template_id: Id,
    paint: Paint,
    typography: Option<lh_core::TypographyValue>,
}

/// Command validation refuses component cycles; these bound the projection of any document.
const MAX_INSTANCE_DEPTH: usize = 16;
const MAX_EXPANDED_NODES: usize = 10_000;

/// Shared by all levels of one page instance.
struct ExpansionState {
    used: BTreeSet<String>,
    /// Components from the page instance down to the level being expanded.
    chain: Vec<Id>,
    nodes: usize,
    /// The name of the width range of the frame, for the variants of nested instances.
    width_range: Option<String>,
}

fn make_synth_id(inst_id: &Id, tpl_id: &Id, used: &mut BTreeSet<String>) -> Option<Id> {
    let base = format!("{}__{}", inst_id, tpl_id);
    let mut candidate = lh_core::cut_id(&base, lh_core::MAX_ID_LENGTH).to_string();
    let mut suffix = 1usize;
    while used.contains(&candidate) {
        let tag = format!("_{suffix}");
        let prefix = lh_core::cut_id(&base, lh_core::MAX_ID_LENGTH.saturating_sub(tag.len()));
        candidate = format!("{prefix}{tag}");
        suffix += 1;
    }
    used.insert(candidate.clone());
    Id::parse(&candidate).ok()
}

fn prepare_instance_expansion(
    document: &Document,
    inst_node: &Node,
    resolved: ResolvedInstance,
    width_range: Option<&str>,
    slots: &HashMap<Id, Option<String>>,
) -> Option<InstanceExpansion> {
    let mut state = ExpansionState {
        used: BTreeSet::from([inst_node.id.as_str().to_string()]),
        chain: Vec::new(),
        nodes: 0,
        width_range: width_range.map(str::to_string),
    };
    // The layers the instance holds, in its order.
    let content: Vec<&Node> = if inst_node.children.is_empty() {
        Vec::new()
    } else {
        let held: HashMap<&Id, &Node> = document
            .manifest
            .pages
            .iter()
            .flat_map(|page| &page.nodes)
            .filter(|node| node.parent_id.as_ref() == Some(&inst_node.id))
            .map(|node| (&node.id, node))
            .collect();
        inst_node
            .children
            .iter()
            .filter_map(|id| held.get(id).copied())
            .collect()
    };
    // Content that goes into another slot of the variant drawn at this width.
    let moved: Vec<Node> = content
        .iter()
        .map(|node| {
            let mut node = (*node).clone();
            if let Some(slot) = slots.get(&node.id) {
                node.slot.clone_from(slot);
            }
            node
        })
        .collect();
    let content: Vec<&Node> = moved.iter().collect();
    expand_instance(document, inst_node, &content, resolved, &mut state)
}

fn expand_instance(
    document: &Document,
    inst_node: &Node,
    content: &[&Node],
    resolved: ResolvedInstance,
    state: &mut ExpansionState,
) -> Option<InstanceExpansion> {
    let comp_id = resolved.component_id.as_ref()?;
    let comp = document.components.iter().find(|c| &c.id == comp_id)?;
    if resolved.resolved_nodes.is_empty() {
        return None;
    }
    let root_tpl_id = comp.root_node_id.clone();
    // DS06: the example content of a slot that the instance fills is neither laid out nor painted.
    let placement = lh_core::slots::slot_placement(comp, content);
    let slot_fallback_ids = &placement.hidden;
    let in_frame: HashSet<&Id> = placement.into.values().flatten().collect();
    state.chain.push(comp.id.clone());
    state.nodes += resolved.resolved_nodes.len();
    let mut looks = BTreeMap::new();
    let mut diagnostics = Vec::new();
    let mut adopted = Vec::new();
    let mut nested: Vec<(Id, Vec<Id>)> = Vec::new();
    let mut synth_id_by_tpl = BTreeMap::new();
    synth_id_by_tpl.insert(root_tpl_id.as_str().to_string(), inst_node.id.clone());

    for item in &resolved.resolved_nodes {
        if item.template_node_id == root_tpl_id {
            continue;
        }
        let synth = make_synth_id(&inst_node.id, &item.template_node_id, &mut state.used)?;
        synth_id_by_tpl.insert(item.template_node_id.as_str().to_string(), synth);
    }

    let mut layout_nodes = Vec::with_capacity(resolved.resolved_nodes.len());
    for item in &resolved.resolved_nodes {
        if slot_fallback_ids.contains(item.template_node_id.as_str()) {
            continue;
        }
        let mut lnode = item.node.clone();
        lnode.layout = item.effective_layout.clone();
        let synth_id = synth_id_by_tpl.get(item.template_node_id.as_str())?.clone();
        lnode.id = synth_id;
        if let Some(surface) = lnode.surface.as_mut() {
            // Masks and boolean arguments name template layers; this instance has its own copies.
            let own = |id: &mut String| {
                if let Some(copy) = synth_id_by_tpl.get(id.as_str()) {
                    *id = copy.as_str().to_string();
                }
            };
            if let Some(mask) = surface.mask.as_mut() {
                own(&mut mask.mask_id);
            }
            if let Some(boolean) = surface.boolean_op.as_mut() {
                boolean.argument_ids.iter_mut().for_each(own);
            }
        }
        let own = lnode.surface.as_ref().and_then(|s| s.corners.as_ref());
        if let Some(radius) = item.effective_radius
            && let Some(corners) = corners_with_radius(own, radius)
        {
            lnode.surface.get_or_insert_default().corners = Some(corners);
        }
        looks.insert(
            lnode.id.as_str().to_string(),
            TemplateLook {
                template_id: item.template_node_id.clone(),
                paint: item.effective_paint.clone(),
                typography: item.effective_typography.clone(),
            },
        );
        lnode.children = item
            .node
            .children
            .iter()
            .filter(|cid| !slot_fallback_ids.contains(cid.as_str()))
            .filter_map(|cid| synth_id_by_tpl.get(cid.as_str()).cloned())
            .collect();
        if let Some(held) = placement.into.get(item.template_node_id.as_str()) {
            lnode.children.extend(held.iter().cloned());
            adopted.extend(held.iter().map(|id| (id.clone(), lnode.id.clone())));
        }
        if item.template_node_id == root_tpl_id {
            // Preserve any page-level children placed inside an instance too.
            for page_child in &inst_node.children {
                if !in_frame.contains(page_child) && !lnode.children.contains(page_child) {
                    lnode.children.push(page_child.clone());
                }
            }
            lnode.parent_id = inst_node.parent_id.clone();
            // A hidden main layer hides the copy, as hiding the layer of the copy does.
            lnode.visible = inst_node.visible && item.node.visible;
            // The instance fades its component's picture, whatever the component says itself.
            lnode.opacity = lh_core::combined_opacity(inst_node, &lnode);
            lnode.surface = lh_core::instance_surface(inst_node, &lnode);
            // The instance, not the template root, is the layer placed in its parent.
            lnode.placement = inst_node.placement;
            lnode.grid_span = inst_node.grid_span;
            lnode.grid_cell = inst_node.grid_cell;
            lnode.size_mode = lh_core::own_size::instance_size_mode(lnode.size_mode, inst_node);
            lnode.size_rel = lh_core::own_size::instance_size_rel(lnode.size_rel, inst_node);
            lnode.width_overrides =
                lh_core::own_size::instance_root_overrides(&item.node, inst_node);
            lnode.geometry.x = inst_node.geometry.x;
            lnode.geometry.y = inst_node.geometry.y;
            if inst_node.geometry.width > 0.0 {
                lnode.geometry.width = inst_node.geometry.width;
            }
            if inst_node.geometry.height > 0.0 {
                lnode.geometry.height = inst_node.geometry.height;
            }
            lnode.geometry.rotation = inst_node.geometry.rotation;
            layout_nodes.push((lnode, inst_node.parent_id.clone()));
        } else {
            let mapped_parent = item
                .node
                .parent_id
                .as_ref()
                .and_then(|pid| synth_id_by_tpl.get(pid.as_str()).cloned());
            lnode.parent_id = mapped_parent.clone();
            let held = if lnode.kind == NodeKind::Instance {
                nested_content(&resolved, &item.node, &synth_id_by_tpl)
            } else {
                Vec::new()
            };
            if lnode.kind == NodeKind::Instance
                && let Some(mut child) = expand_nested(
                    document,
                    comp,
                    inst_node,
                    &resolved,
                    &item.template_node_id,
                    &lnode,
                    &held.iter().collect::<Vec<_>>(),
                    state,
                    &mut diagnostics,
                )
            {
                // The nested component's root takes the place of the instance node.
                if let Some(link) = lnode.link.as_ref()
                    && let Some((root, _)) = child
                        .layout_nodes
                        .iter_mut()
                        .find(|(node, _)| node.id == lnode.id)
                {
                    root.link = Some(link.clone());
                }
                let way = std::mem::take(&mut child.nested);
                nested.push((lnode.id.clone(), vec![item.template_node_id.clone()]));
                for (synth, sub) in way {
                    nested.push((
                        synth,
                        std::iter::once(item.template_node_id.clone())
                            .chain(sub)
                            .collect(),
                    ));
                }
                layout_nodes.append(&mut child.layout_nodes);
                looks.append(&mut child.looks);
                adopted.append(&mut child.adopted);
                continue;
            }
            layout_nodes.push((lnode, mapped_parent));
        }
    }
    state.chain.pop();
    // Content that is a layer of this template changes its parent here; a layer of the page does
    // where the page is laid out.
    if !adopted.is_empty() {
        let into: HashMap<&Id, &Id> = adopted.iter().map(|(id, host)| (id, host)).collect();
        for (node, parent) in &mut layout_nodes {
            if let Some(host) = into.get(&node.id) {
                node.parent_id = Some((*host).clone());
                *parent = Some((*host).clone());
            }
        }
    }

    let slot_frames = lh_core::slots::slots_of(comp)
        .iter()
        .filter_map(|slot| {
            let frame = synth_id_by_tpl.get(slot.node_id.as_str())?;
            let (node, _) = layout_nodes.iter().find(|(node, _)| &node.id == frame)?;
            Some(SlotFrame {
                slot: slot.id.clone()?,
                frame: frame.clone(),
                children: node.children.clone(),
            })
        })
        .collect();

    Some(InstanceExpansion {
        resolved,
        layout_nodes,
        looks,
        diagnostics,
        adopted,
        slot_frames,
        nested,
    })
}

/// The slots of a copy with the frame each one stands on; of a `hidden` copy all of them.
fn place_slots<'a>(
    tree: &PaintTree<'_>,
    frames: &'a [SlotFrame],
    hidden: bool,
) -> Vec<(SceneSlot, &'a Id)> {
    frames
        .iter()
        .filter(|slot| hidden || (tree.visible(&slot.frame) && !tree.in_hidden_layer(&slot.frame)))
        .filter_map(|slot| {
            let placed = tree.placed(&slot.frame)?;
            let found = SceneSlot {
                id: slot.slot.clone(),
                x: placed.x,
                y: placed.y,
                width: placed.width,
                height: placed.height,
                rotation: placed.rotation,
                shows: slot.children.iter().any(|child| tree.visible(child)),
                tracks: None,
                hidden,
            };
            Some((found, &slot.frame))
        })
        .collect()
}

/// The content of an instance that stands in a template, under the ids this expansion gives it.
fn nested_content(
    resolved: &ResolvedInstance,
    placed: &Node,
    synth_id_by_tpl: &BTreeMap<String, Id>,
) -> Vec<Node> {
    placed
        .children
        .iter()
        .filter_map(|id| {
            let item = resolved
                .resolved_nodes
                .iter()
                .find(|item| &item.template_node_id == id)?;
            let mut node = item.node.clone();
            node.id = synth_id_by_tpl.get(id.as_str())?.clone();
            Some(node)
        })
        .collect()
}

/// Expand the instance node `placed` of `owner`'s template. It carries its template's own
/// overrides; path overrides the outer instance accepted (`template-id/...`) win over them.
#[allow(clippy::too_many_arguments)]
fn expand_nested(
    document: &Document,
    owner: &lh_core::Component,
    outer: &Node,
    outer_resolved: &ResolvedInstance,
    template_id: &Id,
    placed: &Node,
    content: &[&Node],
    state: &mut ExpansionState,
    diagnostics: &mut Vec<ComponentDiagnostic>,
) -> Option<InstanceExpansion> {
    let own_component = placed.component_ref.as_ref()?;
    let mut instance = placed.clone();
    instance.overrides = lh_core::components::nested_values(
        owner,
        template_id,
        Some(own_component.as_str()),
        &outer.overrides,
        &outer_resolved.overridden_keys,
        &document.tokens,
        &document.components,
        outer_resolved
            .resolved_nodes
            .iter()
            .find(|item| &item.template_node_id == template_id)
            .map(|item| &item.node),
    );
    let mut content: Vec<Node> = content.iter().map(|node| (*node).clone()).collect();
    if let Some(range) = &state.width_range
        && let Some(switch) = lh_core::component_sets::width_switch(
            document,
            &lh_core::component_sets::sets_for_values(document),
            &instance,
            range,
            &content.iter().collect::<Vec<_>>(),
        )
    {
        instance = switch.node;
        for (id, slot) in switch.slots {
            if let Some(node) = content.iter_mut().find(|node| node.id == id) {
                node.slot = slot;
            }
        }
    }
    let component_id = instance.component_ref.as_ref()?;
    let cycle = state.chain.contains(component_id);
    if cycle || state.chain.len() >= MAX_INSTANCE_DEPTH || state.nodes >= MAX_EXPANDED_NODES {
        diagnostics.push(ComponentDiagnostic {
            code: ComponentDiagnosticCode::ComponentCycle,
            component_id: Some(component_id.clone()),
            node_id: Some(placed.id.clone()),
            key: None,
            message: if cycle {
                format!("component cycle through nested instance {}", placed.id)
            } else {
                format!("nested instance {} exceeds the expansion limit", placed.id)
            },
        });
        return None;
    }
    let resolved = resolve_instance(document, &instance, effective_artwork_theme(document));
    diagnostics.extend(resolved.diagnostics.iter().cloned());
    let content: Vec<&Node> = content.iter().collect();
    let mut child = expand_instance(document, &instance, &content, resolved, state)?;
    diagnostics.append(&mut child.diagnostics);
    Some(child)
}

/// The box a text is cut to: the layer's own, larger by what reaches out of it. Its centre, about which
/// the layer turns, stays.
fn with_bleed(rect: Geometry, [x, y]: [f32; 2]) -> Geometry {
    Geometry {
        x: rect.x - x,
        y: rect.y - y,
        width: rect.width + 2.0 * x,
        height: rect.height + 2.0 * y,
        rotation: rect.rotation,
    }
}

/// Give one layer of an expanded instance its paint and glyphs. True when the layer has ink.
#[allow(clippy::too_many_arguments)]
fn attach_template_layer(
    tree: &mut PaintTree<'_>,
    layer: &Node,
    expansion: &InstanceExpansion,
    instance: &Node,
    language: Option<&str>,
    ranged: &HashMap<Id, lh_core::width_overrides::RangeText>,
    fonts: &[lh_core::ProjectFont],
    font_catalog: &lh_text::FontCatalog,
    texts: &mut TextStore,
    diagnostics: &mut Vec<Diagnostic>,
    links: &mut Vec<SceneLink>,
) -> bool {
    let (Some(look), Some(placed)) = (
        expansion.looks.get(layer.id.as_str()),
        tree.placed(&layer.id),
    ) else {
        return false;
    };
    if !tree.visible(&layer.id) || tree.in_hidden_layer(&layer.id) {
        return false;
    }
    if tree.withheld(&layer.id) {
        // What is in a grey box is not drawn.
        return !layer.parent_id.as_ref().is_some_and(|p| tree.withheld(p));
    }
    let mut painted =
        has_ink(layer, &look.paint, ProjectionProfile::Shapes) || has_emoji_ink(layer, texts);
    if let Some(asset) = image_asset(layer) {
        let what = format!(
            "layer \"{}\" ({}) in instance \"{}\"",
            layer.name, look.template_id, instance.name
        );
        push_image_diagnostic(asset, &instance.id, &what, diagnostics);
    }
    let contours = if painted && layer.kind == NodeKind::Text {
        attach_text(
            layer,
            look.typography.as_ref(),
            ranged.get(&layer.id),
            placed,
            language,
            fonts,
            font_catalog,
            texts,
            diagnostics,
            &mut painted,
        )
    } else {
        DrawnText::default()
    };
    if painted {
        links.extend(place_links(&contours.links, placed));
        tree.set_look(&layer.id, look.paint.clone(), contours);
    }
    painted
}

/// The box of `at`, a part of the layer `id`, as the frames around the layer leave it: `None` when nothing is left.
/// A turned box that reaches past a frame becomes the upright box of what is left of it.
fn cut_to_frames(tree: &PaintTree<'_>, id: &Id, at: &Geometry) -> Option<Geometry> {
    let [mut left, mut top, mut right, mut bottom] = turned_edges(at);
    let whole = [left, top, right, bottom];
    let mut around = tree.parent_of(id);
    let mut steps = 0;
    while let Some(layer) = around {
        if let Some(frame) = layer.placed
            && layer.node.clips_content()
        {
            let edges = turned_edges(&frame);
            left = left.max(edges[0]);
            top = top.max(edges[1]);
            right = right.min(edges[2]);
            bottom = bottom.min(edges[3]);
        }
        steps += 1;
        around = layer
            .node
            .parent_id
            .as_ref()
            .filter(|_| steps < 1000)
            .and_then(|parent| tree.layers.get(parent.as_str()));
    }
    if right - left <= 0.01 || bottom - top <= 0.01 {
        return None;
    }
    let uncut = [left, top, right, bottom]
        .iter()
        .zip(whole)
        .all(|(a, b)| (a - b).abs() <= 0.01);
    Some(if uncut {
        *at
    } else {
        Geometry {
            x: left,
            y: top,
            width: right - left,
            height: bottom - top,
            rotation: 0.0,
        }
    })
}

/// The link of a layer inside an instance, where that layer was placed; `None` for a layer without one and for a
/// layer that is not seen.
fn inner_link(
    tree: &PaintTree<'_>,
    layer: &Node,
    expansion: &InstanceExpansion,
) -> Option<SceneInnerLink> {
    let url = layer.link.as_ref()?.get("to")?.as_str()?;
    let look = expansion.looks.get(layer.id.as_str())?;
    let placed = tree.placed(&layer.id)?;
    let mut around = tree.layers.get(layer.id.as_str());
    let mut steps = 0;
    while let Some(at) = around {
        if !at.node.visible || at.in_hidden_layer || at.withheld {
            return None;
        }
        steps += 1;
        around = at
            .node
            .parent_id
            .as_ref()
            .filter(|_| steps < 1000)
            .and_then(|parent| tree.layers.get(parent.as_str()));
    }
    let at = cut_to_frames(tree, &layer.id, &placed)?;
    let words = layer
        .text
        .as_ref()
        .map(|text| text.characters.trim())
        .filter(|words| !words.is_empty());
    Some(SceneInnerLink {
        layer: look.template_id.as_str().to_string(),
        url: url.to_string(),
        name: words.unwrap_or(&layer.name).to_string(),
        x: at.x,
        y: at.y,
        width: at.width,
        height: at.height,
        rotation: at.rotation,
    })
}

/// The face a typography token is drawn with, and whether it is a substitute: a family with no
/// registered face keeps the layer's own font, so the text stays visible. The token keeps the
/// family name and the weight it was given; Inter and a family of the project take the nearest
/// weight they have.
fn typography_font<'a>(
    font_catalog: &lh_text::FontCatalog,
    fonts: &[lh_core::ProjectFont],
    typography: &'a lh_core::TypographyValue,
    own_font_id: &'a str,
) -> (Cow<'a, str>, bool) {
    let family = typography.font_family.as_str();
    let wanted: Cow<'a, str> = if lh_core::is_inter(family) {
        lh_core::inter_face(typography.font_weight).into()
    } else if family.trim().is_empty() {
        own_font_id.into()
    } else {
        lh_core::project_face(fonts, family, typography.font_weight)
            .map_or_else(|| family.into(), Cow::Owned)
    };
    if wanted != own_font_id && font_catalog.resolve(&wanted).is_none() {
        (own_font_id.into(), true)
    } else {
        (wanted, false)
    }
}

#[allow(clippy::too_many_arguments)]
fn attach_text(
    node: &Node,
    resolved_typography: Option<&lh_core::TypographyValue>,
    // The sizes of the width range the frame is in; they stand over the layer and its text style.
    range: Option<&lh_core::width_overrides::RangeText>,
    placed: Geometry,
    language: Option<&str>,
    fonts: &[lh_core::ProjectFont],
    font_catalog: &lh_text::FontCatalog,
    texts: &mut TextStore,
    diagnostics: &mut Vec<Diagnostic>,
    paint_node: &mut bool,
) -> DrawnText {
    let Geometry { x, y, width, .. } = placed;
    let id = node.id.as_str();
    let Some(body) = node.text.as_ref() else {
        *paint_node = false;
        diagnostics.push(Diagnostic {
            code: "MISSING_TEXT_CONTENT".to_string(),
            node_id: Some(id.to_string()),
            message: format!("node {id} has no text body; the node name is not used as characters"),
            ranges: None,
        });
        return DrawnText::default();
    };
    let ranged_size = range.and_then(|values| values.font_size);
    let effective_font_size =
        ranged_size.unwrap_or_else(|| resolved_typography.map_or(body.font_size, |t| t.font_size));
    let (effective_font_id, substituted) = resolved_typography
        .map_or((Cow::from(body.font_id.as_str()), false), |t| {
            typography_font(font_catalog, fonts, t, &body.font_id)
        });
    let effective_font_id: &str = &effective_font_id;
    if font_catalog.resolve(effective_font_id).is_none() {
        *paint_node = false;
        let (code, message) = if effective_font_id.starts_with(lh_core::PROJECT_FACE_PREFIX) {
            (
                "FONT_FILE_MISSING",
                format!(
                    "node {id}: the file of its project font is not loaded; the text is not drawn"
                ),
            )
        } else {
            (
                "UNSUPPORTED_FONT",
                format!(
                    "node {id} font {effective_font_id} is not a registered pinned face ({})",
                    lh_text::PINNED_FONT_ID
                ),
            )
        };
        diagnostics.push(Diagnostic {
            code: code.to_string(),
            node_id: Some(id.to_string()),
            message,
            ranges: None,
        });
        return DrawnText::default();
    }
    if substituted && let Some(typography) = resolved_typography {
        diagnostics.push(Diagnostic {
            code: "FONT_SUBSTITUTED".to_string(),
            node_id: Some(id.to_string()),
            message: format!(
                "node {id} font \"{}\" is not available and {effective_font_id} is used instead; line breaks and text height may differ from the source font",
                typography.font_family
            ),
            ranges: None,
        });
    }
    if !*paint_node {
        return DrawnText::default();
    }
    let mut style = text_style(node);
    // Lines aligned in the box need its height; other texts keep their shaped result when it changes.
    if style.paragraph.vertical_align.is_some() {
        style.paragraph.box_height = Some(placed.height);
    }
    if let Some(typography) = resolved_typography {
        style = style.with_line_height(Some(typography.line_height));
        // A style that states no letter spacing leaves the layer's own.
        if typography.letter_spacing.is_some() {
            style = style.with_letter_spacing(typography.letter_spacing);
        }
    }
    if let Some(height) = range.and_then(|values| values.line_height) {
        style = style.with_line_height(Some(height));
    }
    if let Some(spacing) = range.and_then(|values| values.letter_spacing) {
        style = style.with_letter_spacing(Some(spacing));
    }
    let runs = layer_runs(node, resolved_typography, ranged_size, font_catalog, fonts);
    report_missing_faces(id, &runs, font_catalog, diagnostics);
    let style = style
        .with_spans(runs.spans.clone())
        .with_shown(runs.shown.clone())
        .with_emoji(texts.draws_emoji())
        .with_cjk(texts.cjk)
        .with_page_language(&body.characters, language);
    for (language, weight) in lh_text::cjk_fonts_for(effective_font_id, &body.characters, &style) {
        if !lh_text::has_cjk_font(language, weight) {
            diagnostics.push(Diagnostic {
                code: "CJK_FONT_MISSING".to_string(),
                node_id: Some(id.to_string()),
                message: format!(
                    "node {id}: the font cjk-{}-{weight} is not loaded; its letters are drawn as boxes",
                    language.tag()
                ),
                ranges: None,
            });
        }
    }
    if texts.emoji && !lh_text::has_emoji_font() && lh_text::has_emoji(&body.characters) {
        diagnostics.push(Diagnostic {
            code: "EMOJI_FONT_MISSING".to_string(),
            node_id: Some(id.to_string()),
            message: format!(
                "node {id}: the emoji font is not loaded; its emoji are drawn with the fonts of the text"
            ),
            ranges: None,
        });
    }
    let emoji = texts.draws_emoji();
    match texts.shape(
        id,
        font_catalog,
        effective_font_id,
        &body.characters,
        effective_font_size,
        width,
        x,
        y,
        style,
    ) {
        Ok(report) => {
            for fb in &report.fallbacks {
                // The document asks for these letters in this font (`text.cjk.1`): nothing else took its place.
                if fb.font_id.starts_with("cjk-") {
                    continue;
                }
                diagnostics.push(Diagnostic {
                    code: "FONT_FALLBACK".to_string(),
                    node_id: Some(id.to_string()),
                    message: format!(
                        "node {id} used pinned {} fallback {} ({}) for script(s) {}",
                        fb.license,
                        fb.font_id,
                        fb.font_name,
                        fb.scripts.join(", ")
                    ),
                    ranges: None,
                });
            }
            if let Some(missing) = &report.missing_glyphs {
                diagnostics.push(Diagnostic {
                    code: "MISSING_GLYPH".to_string(),
                    node_id: Some(id.to_string()),
                    message: format!(
                        "node {id} has {} missing glyph(s) ({}; script(s) {}) in pinned font chain starting at {}; rendered .notdef",
                        missing.count,
                        missing.codepoints.join(", "),
                        missing.scripts.join(", "),
                        body.font_id
                    ),
 ranges: Some(missing_char_ranges(&body.characters, &missing.codepoints)),
});
            }
            let colours = colour_runs(&report.parts, &runs.colors, &report.palette);
            let drawn = DrawnText {
                // A text in several colours is painted part by part.
                contours: if colours.is_empty() {
                    in_one_piece(&report.parts)
                } else {
                    Outlines::default()
                },
                colours,
                links: report
                    .links
                    .iter()
                    .filter_map(|link| {
                        let at = usize::from(link.link).checked_sub(1)?;
                        Some((runs.links.get(at)?.clone(), *link))
                    })
                    .collect(),
                bleed: report.bleed,
            };
            let shown = runs.shown.as_deref().unwrap_or(&body.characters);
            let mut lacking = letters_lacking(effective_font_id, shown, &runs.spans);
            if emoji {
                // The emoji font draws these.
                let other = lh_text::without_emoji(shown);
                lacking.retain(|&letter| other.contains(letter));
            }
            if !lacking.is_empty() {
                let listed: Vec<String> = lacking.iter().map(char::to_string).collect();
                let codes: Vec<String> = lacking
                    .iter()
                    .map(|letter| format!("U+{:04X}", u32::from(*letter)))
                    .collect();
                diagnostics.push(Diagnostic {
                    code: "FONT_LETTERS_MISSING".to_string(),
                    node_id: Some(id.to_string()),
                    message: format!(
                        "node {id}: the font of the text lacks {}; they are drawn with a bundled font",
                        listed.join(" ")
                    ),
                    ranges: Some(missing_char_ranges(&body.characters, &codes)),
                });
            }
            drawn
        }
        Err(err) => {
            *paint_node = false;
            diagnostics.push(Diagnostic {
                code: "TEXT_SHAPE_FAILED".to_string(),
                node_id: Some(id.to_string()),
                message: err.to_string(),
                ranges: None,
            });
            DrawnText::default()
        }
    }
}

/// A range that asks for a face that is not there is drawn with the text's own, and said so.
fn report_missing_faces(
    id: &str,
    runs: &lh_text::ResolvedRuns,
    font_catalog: &lh_text::FontCatalog,
    diagnostics: &mut Vec<Diagnostic>,
) {
    let mut report = |code: &str, message: String| {
        diagnostics.push(Diagnostic {
            code: code.to_string(),
            node_id: Some(id.to_string()),
            message,
            ranges: None,
        });
    };
    for (family, italic) in &runs.no_italic {
        let (what, drawn) = if *italic {
            ("italic", "upright")
        } else {
            ("upright face", "as it is")
        };
        report(
            "FONT_ITALIC_MISSING",
            format!("node {id}: \"{family}\" has no {what}; the text is drawn {drawn}"),
        );
    }
    for family in &runs.no_family {
        report(
            "FONT_SUBSTITUTED",
            format!(
                "node {id} font \"{family}\" is not available and the font of the text is used instead"
            ),
        );
    }
    let unloaded = runs.spans.iter().filter_map(|span| span.font_id.as_deref());
    if unloaded
        .into_iter()
        .any(|face| font_catalog.resolve(face).is_none())
    {
        report(
            "FONT_FILE_MISSING",
            format!(
                "node {id}: the file of a project font is not loaded; its letters are drawn with the font of the text"
            ),
        );
    }
}

/// The letters of the text that the project face they are set in does not have, as they come.
fn letters_lacking(own_face: &str, characters: &str, spans: &[lh_text::TextSpan]) -> Vec<char> {
    let mut parts = Vec::new();
    let mut at = 0;
    for span in spans {
        let Some(face) = span.font_id.as_deref() else {
            continue;
        };
        parts.push((own_face, at..span.start));
        parts.push((face, span.start..span.end));
        at = span.end;
    }
    parts.push((own_face, at..characters.len()));
    let mut lacking = Vec::new();
    for (face, range) in parts {
        let part = characters.get(range).unwrap_or_default();
        for letter in lh_text::letters_not_in_project_face(face, part) {
            if !lacking.contains(&letter) {
                lacking.push(letter);
            }
        }
    }
    lacking
}

/// Shaping style for a text node: paragraph direction from `surface.text_composition`.
/// Standard ligatures follow `text_composition.ligatures` (default on). The fallback face
/// (`fallback_font_id`, a bundled OFL face id) is tried first for glyphs the primary face
/// lacks; null or an unknown id keeps the pinned chain order.
fn text_style(node: &Node) -> lh_text::TextStyleOptions {
    lh_layout::text_style(node)
}

/// The language the shaper is given for the layers of `page`: the page's, else the project's
/// (`export.reading.1`). Only a chosen one: what the export guesses never changes a drawing.
fn chosen_language<'a>(document: &'a Document, page: &'a lh_core::Page) -> Option<&'a str> {
    page.language
        .as_deref()
        .or(document.manifest.language.as_deref())
}

/// Scalar-index ranges of the characters the shaper reported as missing. The
/// text itself is not edited.
fn missing_char_ranges(text: &str, codepoints: &[String]) -> Vec<CharRange> {
    text.chars()
        .enumerate()
        .filter_map(|(index, ch)| {
            let label = format!("U+{:04X}", u32::from(ch));
            codepoints.contains(&label).then_some(CharRange {
                start: index,
                end: index + 1,
                codepoint: label,
            })
        })
        .collect()
}

fn scan_fields(value: &Value, profile: ProjectionProfile) -> FieldScan {
    let mut scan = FieldScan {
        node_extra: BTreeMap::new(),
        document_extra: Vec::new(),
    };
    let Some(root) = value.as_object() else {
        scan.document_extra.push("<root>".to_string());
        return scan;
    };
    // `quality_reviews` (manual-review marks), `library` (published component versions) and other
    // records that `lh_core` knows change no pixel, so they are not reported as unknown fields.
    extra_keys(root, DOCUMENT_KEYS, "", &mut scan.document_extra);
    if let Some(manifest) = root.get("manifest").and_then(Value::as_object) {
        extra_keys(
            manifest,
            MANIFEST_KEYS,
            "manifest",
            &mut scan.document_extra,
        );
        if let Some(pages) = manifest.get("pages").and_then(Value::as_array) {
            for (index, page) in pages.iter().enumerate() {
                scan_page(page, index, profile, &mut scan);
            }
        }
    }
    if let Some(tokens) = root.get("tokens").and_then(Value::as_array) {
        for (index, token) in tokens.iter().enumerate() {
            if let Some(obj) = token.as_object() {
                extra_keys(
                    obj,
                    TOKEN_KEYS,
                    &format!("tokens[{index}]"),
                    &mut scan.document_extra,
                );
                if let Some(modes) = obj.get("modes").and_then(Value::as_object) {
                    extra_keys(
                        modes,
                        &["light", "dark"],
                        &format!("tokens[{index}].modes"),
                        &mut scan.document_extra,
                    );
                }
            }
        }
    }
    if let Some(components) = root.get("components").and_then(Value::as_array) {
        for (index, component) in components.iter().enumerate() {
            scan_component(component, index, profile, &mut scan);
        }
    }
    scan
}

fn scan_page(page: &Value, index: usize, profile: ProjectionProfile, scan: &mut FieldScan) {
    let Some(obj) = page.as_object() else {
        return;
    };
    let prefix = format!("manifest.pages[{index}]");
    extra_keys(obj, PAGE_KEYS, &prefix, &mut scan.document_extra);
    if let Some(nodes) = obj.get("nodes").and_then(Value::as_array) {
        for node in nodes {
            scan_node(node, profile, scan);
        }
    }
}

/// Fields of a component that the engine draws or that change no pixel.
const COMPONENT_KEYS_SHAPES: &[&str] = &[
    "id",
    "name",
    "root_node_id",
    "nodes",
    "overrides_whitelist",
    "locked_overrides",
    "update_by_hand",
    "group",
    "variant_axes",
    "variants",
    "slots",
    "properties",
    "nested_properties",
    "deprecation",
    "description",
    "keywords",
];

fn scan_component(
    component: &Value,
    index: usize,
    profile: ProjectionProfile,
    scan: &mut FieldScan,
) {
    let Some(obj) = component.as_object() else {
        return;
    };
    let allowed: &[&str] = match profile {
        ProjectionProfile::Rectangles => {
            &["id", "name", "root_node_id", "nodes", "overrides_whitelist"]
        }
        ProjectionProfile::Shapes => COMPONENT_KEYS_SHAPES,
    };
    extra_keys(
        obj,
        allowed,
        &format!("components[{index}]"),
        &mut scan.document_extra,
    );
    if let Some(nodes) = obj.get("nodes").and_then(Value::as_array) {
        // The page has no layer with the id of a part, so the field is reported for the document.
        let mut parts = FieldScan {
            node_extra: BTreeMap::new(),
            document_extra: Vec::new(),
        };
        for node in nodes {
            scan_node(node, profile, &mut parts);
        }
        for field in parts.node_extra.into_values().flatten() {
            scan.document_extra
                .push(format!("components[{index}].nodes.{field}"));
        }
    }
}

fn scan_node(node: &Value, profile: ProjectionProfile, scan: &mut FieldScan) {
    let Some(obj) = node.as_object() else {
        return;
    };
    let id = obj.get("id").and_then(Value::as_str).unwrap_or("");
    let mut fields = Vec::new();
    extra_keys(obj, node_keys(profile), id, &mut fields);
    if profile == ProjectionProfile::Shapes {
        scan_text_record(obj, id, &mut fields);
        if let Some(tb) = obj.get("token_bindings").and_then(Value::as_object) {
            let known: Vec<&str> = lh_core::TokenBindingProperty::ALL
                .iter()
                .map(|property| property.as_str())
                .collect();
            extra_keys(tb, &known, &format!("{id}.token_bindings"), &mut fields);
        }
    }
    if let Some(geometry) = obj.get("geometry").and_then(Value::as_object) {
        extra_keys(
            geometry,
            GEOMETRY_KEYS,
            &format!("{id}.geometry"),
            &mut fields,
        );
    }
    scan_layout(obj.get("layout"), id, &mut fields);
    scan_paint(obj.get("paint"), id, &mut fields);
    // A value that cannot fade the layer is reported, as before the field existed.
    if obj
        .get("opacity")
        .is_some_and(|value| lh_core::parse_opacity(value).is_err())
    {
        fields.push(format!("{id}.opacity"));
    }
    if !fields.is_empty() && !id.is_empty() {
        scan.node_extra.insert(id.to_string(), fields);
    }
}

fn node_keys(profile: ProjectionProfile) -> &'static [&'static str] {
    match profile {
        ProjectionProfile::Rectangles => NODE_KEYS,
        ProjectionProfile::Shapes => NODE_KEYS_SHAPES,
    }
}

fn scan_text_record(obj: &Map<String, Value>, id: &str, fields: &mut Vec<String>) {
    let Some(text) = obj.get("text") else {
        return;
    };
    let kind = obj.get("kind").and_then(Value::as_str);
    if kind != Some("text") || !text.is_object() {
        fields.push(format!("{id}.text"));
        return;
    }
    for suffix in text_body_value_issues(text) {
        fields.push(format!("{id}.text{suffix}"));
    }
}

fn scan_layout(layout: Option<&Value>, id: &str, fields: &mut Vec<String>) {
    let Some(layout) = layout else {
        return;
    };
    if layout.as_str() == Some("none") {
        return;
    }
    let Some(obj) = layout.as_object() else {
        fields.push(format!("{id}.layout"));
        return;
    };
    for key in obj.keys() {
        if key != "row" && key != "column" && key != "wrap" && key != "grid" {
            fields.push(format!("{id}.layout.{key}"));
        }
    }
    for (key, allowed_keys) in [
        ("row", LAYOUT_BODY_KEYS),
        ("column", LAYOUT_BODY_KEYS),
        ("wrap", WRAP_BODY_KEYS),
        ("grid", GRID_BODY_KEYS),
    ] {
        if let Some(body) = obj.get(key).and_then(Value::as_object) {
            extra_keys(body, allowed_keys, &format!("{id}.layout.{key}"), fields);
            if let Some(padding) = body.get("padding").and_then(Value::as_object) {
                extra_keys(
                    padding,
                    PADDING_KEYS,
                    &format!("{id}.layout.{key}.padding"),
                    fields,
                );
            }
        }
    }
}

fn scan_paint(paint: Option<&Value>, id: &str, fields: &mut Vec<String>) {
    let Some(paint) = paint else {
        return;
    };
    if paint.as_str() == Some("none") {
        return;
    }
    let Some(obj) = paint.as_object() else {
        fields.push(format!("{id}.paint"));
        return;
    };
    for key in obj.keys() {
        if key != "solid" {
            fields.push(format!("{id}.paint.{key}"));
        }
    }
    if let Some(solid) = obj.get("solid").and_then(Value::as_object) {
        extra_keys(solid, SOLID_KEYS, &format!("{id}.paint.solid"), fields);
    }
}

fn extra_keys(obj: &Map<String, Value>, allowed: &[&str], prefix: &str, out: &mut Vec<String>) {
    for key in obj.keys() {
        if !allowed.contains(&key.as_str()) {
            if prefix.is_empty() {
                out.push(key.clone());
            } else {
                out.push(format!("{prefix}.{key}"));
            }
        }
    }
}

/// The resampling a request of the host names; smooth when it names none.
pub(crate) fn parse_resampling(raw: Option<&str>) -> Result<Resampling, AdapterError> {
    match raw {
        None | Some("smooth") => Ok(Resampling::Smooth),
        Some("sharp") => Ok(Resampling::Sharp),
        Some("pixels") => Ok(Resampling::Pixels),
        Some(other) => Err(AdapterError::Document(format!(
            "unknown resampling {other}"
        ))),
    }
}

pub(crate) fn base64_encode(data: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    let mut index = 0;
    while index + 3 <= data.len() {
        let n = (u32::from(data[index]) << 16)
            | (u32::from(data[index + 1]) << 8)
            | u32::from(data[index + 2]);
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(TABLE[((n >> 6) & 63) as usize] as char);
        out.push(TABLE[(n & 63) as usize] as char);
        index += 3;
    }
    if index < data.len() {
        let remain = data.len() - index;
        let mut n = u32::from(data[index]) << 16;
        if remain == 2 {
            n |= u32::from(data[index + 1]) << 8;
        }
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        if remain == 2 {
            out.push(TABLE[((n >> 6) & 63) as usize] as char);
            out.push('=');
        } else {
            out.push('=');
            out.push('=');
        }
    }
    out
}

#[cfg(test)]
impl ProjectionSession {
    /// Where the points of the outlines lie in memory: those the shaped texts hold, and those the
    /// display list paints as glyph ink.
    pub(crate) fn outline_addresses(&self) -> (BTreeSet<usize>, BTreeSet<usize>) {
        let address = |contour: &Vec<(f32, f32)>| contour.as_ptr() as usize;
        let held = self
            .texts
            .shown
            .values()
            .flat_map(|text| text.parts.iter().flat_map(|(_, contours)| contours.iter()))
            .map(address)
            .collect();
        let painted = self
            .items
            .iter()
            .filter_map(|item| match item {
                DisplayItem::GlyphInk { contours, .. } => Some(contours),
                _ => None,
            })
            .flat_map(|contours| contours.iter())
            .map(address)
            .collect();
        (held, painted)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The instances are stored as before when only their set stops following the width, and draw another
    /// variant all the same: nothing can be said about where the pixels differ.
    #[test]
    fn a_change_of_a_set_alone_redraws_the_whole_surface() {
        let cases: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/width-variant-cases.json"
        ))
        .unwrap();
        let old = from_json(&cases["drawn"][0]["document"].to_string()).unwrap();
        let mut new = old.clone();
        new.component_sets[0].width_axis = None;
        assert!(changed_nodes(&old, &old).is_some());
        assert!(changed_nodes(&old, &new).is_none());
    }

    const FIXTURE: &str = include_str!("../fixtures/m1-04-rects.json");
    const EXPECTED: &str = include_str!("../fixtures/m1-04-rects.expected.json");

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Expected {
        geometry_tolerance_css_px: f32,
        width: u32,
        height: u32,
        revision: u64,
        nodes: Vec<ExpectedNode>,
        diagnostics: Vec<ExpectedDiag>,
        hit: Vec<ExpectedHit>,
        samples: Vec<ExpectedSample>,
    }

    #[derive(serde::Deserialize)]
    struct ExpectedNode {
        id: String,
        kind: String,
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        painted: bool,
    }

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ExpectedDiag {
        code: String,
        node_id: Option<String>,
    }

    #[derive(serde::Deserialize)]
    struct ExpectedHit {
        x: f32,
        y: f32,
        id: Option<String>,
    }

    #[derive(serde::Deserialize)]
    struct ExpectedSample {
        x: u32,
        y: u32,
        rgba: [u8; 4],
    }

    fn open_fixture() -> ProjectionSession {
        ProjectionSession::open_wire(FIXTURE, 160.0, 120.0).expect("fixture projects")
    }

    #[test]
    fn rectangle_fixture_matches_hand_geometry_and_pixels() {
        let expected: Expected = serde_json::from_str(EXPECTED).unwrap();
        assert!(
            (expected.geometry_tolerance_css_px - GEOMETRY_TOLERANCE_CSS_PX).abs() < f32::EPSILON
        );
        let before = from_json(FIXTURE).unwrap();
        validate_strict(&before).unwrap();
        let mut session = open_fixture();
        let after = from_json(FIXTURE).unwrap();
        assert_eq!(before, after);

        let scene = session.scene().unwrap();
        assert_eq!(scene.revision, expected.revision);
        assert_eq!(scene.width, expected.width);
        assert_eq!(scene.height, expected.height);
        assert_eq!(scene.nodes.len(), expected.nodes.len());
        let document_ids: Vec<&str> = before.manifest.pages[0]
            .nodes
            .iter()
            .map(|node| node.id.as_str())
            .collect();
        let scene_ids: Vec<&str> = scene.nodes.iter().map(|node| node.id.as_str()).collect();
        assert_eq!(scene_ids, document_ids);

        for (got, want) in scene.nodes.iter().zip(&expected.nodes) {
            assert_eq!(got.id, want.id);
            assert_eq!(got.kind, want.kind);
            assert!(
                (got.x - want.x).abs() <= expected.geometry_tolerance_css_px
                    && (got.y - want.y).abs() <= expected.geometry_tolerance_css_px
                    && (got.width - want.width).abs() <= expected.geometry_tolerance_css_px
                    && (got.height - want.height).abs() <= expected.geometry_tolerance_css_px,
                "{} geometry {:?} vs {:?}",
                got.id,
                (got.x, got.y, got.width, got.height),
                (want.x, want.y, want.width, want.height)
            );
            assert_eq!(got.painted, want.painted, "{}", got.id);
        }

        assert_eq!(scene.diagnostics.len(), expected.diagnostics.len());
        for (got, want) in scene.diagnostics.iter().zip(&expected.diagnostics) {
            assert_eq!(got.code, want.code);
            assert_eq!(got.node_id, want.node_id);
            assert!(!got.message.is_empty());
        }

        for hit in &expected.hit {
            let got = session.hit_test(hit.x, hit.y).unwrap();
            assert_eq!(
                got.as_ref().map(Id::as_str),
                hit.id.as_deref(),
                "hit {:?}",
                (hit.x, hit.y)
            );
        }

        let rgba = session.rgba().unwrap();
        assert_eq!(rgba.len(), (expected.width * expected.height * 4) as usize);
        for sample in &expected.samples {
            let index = ((sample.y * expected.width + sample.x) * 4) as usize;
            assert_eq!(
                &rgba[index..index + 4],
                &sample.rgba,
                "pixel {},{}",
                sample.x,
                sample.y
            );
        }
        assert_eq!(
            &session.png().unwrap()[..8],
            &[137, 80, 78, 71, 13, 10, 26, 10]
        );

        let first_png = session.png().unwrap().to_vec();
        let second = open_fixture();
        assert_eq!(first_png, second.png().unwrap());
        assert_eq!(
            scene.layout_content_hash,
            second.scene().unwrap().layout_content_hash
        );

        session.dispose();
        assert!(session.is_disposed());
        assert!(session.scene().is_err());
        assert!(session.png().is_err());
        assert!(session.rgba().is_err());
        assert!(session.hit_test(1.0, 1.0).is_err());
        session.dispose();
    }

    #[test]
    fn unknown_field_is_not_painted() {
        let mut value: Value = serde_json::from_str(FIXTURE).unwrap();
        value["manifest"]["pages"][0]["nodes"][1]["cornerRadius"] = Value::from(8);
        let json = value.to_string();
        let session = ProjectionSession::open_wire(&json, 160.0, 120.0).unwrap();
        let card = session
            .scene()
            .unwrap()
            .nodes
            .iter()
            .find(|node| node.id == "card")
            .unwrap();
        assert!(!card.painted);
        assert!(
            session
                .scene()
                .unwrap()
                .diagnostics
                .iter()
                .any(|d| { d.code == "UNSUPPORTED_FIELD" && d.node_id.as_deref() == Some("card") })
        );
        let rgba = session.rgba().unwrap();
        let index = ((30 * 160 + 50) * 4) as usize;
        assert_eq!(&rgba[index..index + 4], &[240, 240, 240, 255]);
    }

    /// `export.elements.1`: the engine knows the key, so a layer with tags or roles is drawn as before. A key
    /// missing from the lists above would leave the layer undrawn, as `unknown_field_is_not_painted` shows.
    #[test]
    fn a_layer_with_an_element_is_painted_as_without_it() {
        let plain: Value = serde_json::from_str(FIXTURE).unwrap();
        let mut value = plain.clone();
        for node in value["manifest"]["pages"][0]["nodes"]
            .as_array_mut()
            .unwrap()
        {
            node["element"] = serde_json::json!({ "role": "group" });
            node["accessibility"] = serde_json::json!({ "label": "Said" });
        }
        let open =
            |value: &Value| ProjectionSession::open_wire(&value.to_string(), 160.0, 120.0).unwrap();
        let (with, without) = (open(&value), open(&plain));
        let scene = with.scene().unwrap();
        assert!(
            scene
                .diagnostics
                .iter()
                .all(|d| d.code != "UNSUPPORTED_FIELD"),
            "{:?}",
            scene.diagnostics
        );
        let painted = |session: &ProjectionSession| -> Vec<bool> {
            session
                .scene()
                .unwrap()
                .nodes
                .iter()
                .map(|node| node.painted)
                .collect()
        };
        assert_eq!(painted(&with), painted(&without));
        assert!(painted(&with).contains(&true));
        assert_eq!(with.rgba().unwrap(), without.rgba().unwrap());
    }

    fn with_card_surface(surface: Value) -> ProjectionSession {
        let mut value: Value = serde_json::from_str(FIXTURE).unwrap();
        value["manifest"]["pages"][0]["nodes"][1]["surface"] = surface;
        ProjectionSession::open_wire(&value.to_string(), 160.0, 120.0).unwrap()
    }

    fn rgba_at(session: &ProjectionSession, x: usize, y: usize) -> [u8; 4] {
        let i = (y * 160 + x) * 4;
        let buf = session.rgba().unwrap();
        [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]
    }

    fn curve_surface(stroke_visible: bool) -> Value {
        serde_json::json!({
            "curves": [{
                "id": "c1",
                "p0": {"x": 0.0, "y": 20.0}, "c1": {"x": 10.0, "y": 0.0},
                "c2": {"x": 30.0, "y": 40.0}, "p1": {"x": 40.0, "y": 20.0}
            }],
            "strokes": [{
                "id": "s1", "visible": stroke_visible, "thickness": 2.0, "align": "center",
                "cap": "butt", "join": "miter", "dash": [],
                "color": {"r": 255, "g": 0, "b": 0, "a": 255}
            }]
        })
    }

    #[test]
    fn ed31_projection_draws_curves_from_node_surface() {
        // `card` is at (10,10) with a 80x40 blue box in the fixture.
        let baseline = open_fixture();
        assert_eq!(rgba_at(&baseline, 12, 12), [20, 80, 160, 255]);
        let drawn = with_card_surface(curve_surface(true));
        // Midpoint of the cubic is node-local (20,20) -> world (30,30).
        assert_eq!(rgba_at(&drawn, 30, 30), [255, 0, 0, 255]);
        // The box is replaced by the path, so the old box color is gone.
        assert_eq!(rgba_at(&drawn, 12, 12), [240, 240, 240, 255]);
        assert!(
            drawn
                .scene()
                .unwrap()
                .nodes
                .iter()
                .any(|n| n.id == "card" && n.painted)
        );
        assert_ne!(baseline.rgba().unwrap(), drawn.rgba().unwrap());
    }

    #[test]
    fn ed31_projection_hidden_stroke_draws_no_line_and_empty_surface_matches_baseline() {
        let hidden = with_card_surface(curve_surface(false));
        assert_eq!(rgba_at(&hidden, 30, 30), [240, 240, 240, 255]);
        // An empty surface object changes nothing relative to no surface.
        let baseline = open_fixture();
        let empty = with_card_surface(serde_json::json!({}));
        assert_eq!(baseline.rgba().unwrap(), empty.rgba().unwrap());
    }

    fn rotated_card(surface: Value, rotation: f32) -> ProjectionSession {
        let mut value: Value = serde_json::from_str(FIXTURE).unwrap();
        value["manifest"]["pages"][0]["nodes"][1]["surface"] = surface;
        value["manifest"]["pages"][0]["nodes"][1]["geometry"]["rotation"] = rotation.into();
        ProjectionSession::open_wire(&value.to_string(), 160.0, 120.0).unwrap()
    }

    #[test]
    fn ed31_scene_hit_is_sent_for_path_nodes_only() {
        let nodes_of = |session: &ProjectionSession| -> Vec<Value> {
            let wire: Value = serde_json::from_str(&session.scene_json().unwrap()).unwrap();
            wire["nodes"].as_array().unwrap().clone()
        };
        let card_of = |session: &ProjectionSession| -> Value {
            nodes_of(session)
                .into_iter()
                .find(|n| n["id"] == "card")
                .unwrap()
        };
        // No surface, and a surface without path geometry: no `hit` key at all.
        let baseline = open_fixture();
        assert!(nodes_of(&baseline).iter().all(|n| n.get("hit").is_none()));
        let boxed = with_card_surface(serde_json::json!({
            "strokes": [{
                "id": "s1", "visible": true, "thickness": 2.0, "align": "center",
                "cap": "butt", "join": "miter", "dash": [],
                "color": {"r": 255, "g": 0, "b": 0, "a": 255}
            }]
        }));
        assert!(nodes_of(&boxed).iter().all(|n| n.get("hit").is_none()));
        // An unrotated path node carries its hit shape, with the polys and discs the web tests.
        let path = with_card_surface(curve_surface(true));
        let hit = &card_of(&path)["hit"];
        assert!(hit["polys"].as_array().is_some_and(|p| !p.is_empty()));
        assert!(
            hit["regions"].as_array().unwrap().is_empty(),
            "open curve: no fill region"
        );
        assert!(
            hit["discs"].as_array().unwrap().is_empty(),
            "butt caps: no discs"
        );
        // Other nodes of the same scene stay without `hit`.
        assert!(
            nodes_of(&path)
                .iter()
                .filter(|n| n["id"] != "card")
                .all(|n| n.get("hit").is_none())
        );
    }

    #[test]
    fn ed31_projection_draws_a_drop_shadow_under_a_path_node() {
        let mut surface = curve_surface(true);
        surface["shadows"] = serde_json::json!([{
            "id": "sh", "visible": true, "kind": "outer", "blur": 0.0, "spread": 0.0,
            "offset_x": 0.0, "offset_y": 10.0,
            "color": {"r": 0, "g": 0, "b": 0, "a": 255}
        }]);
        let drawn = with_card_surface(surface.clone());
        // Curve midpoint (30,30) stays red; ten px below it is shadow.
        assert_eq!(rgba_at(&drawn, 30, 30), [255, 0, 0, 255]);
        assert_eq!(rgba_at(&drawn, 30, 40), [0, 0, 0, 255]);
        assert_eq!(
            drawn.rgba().unwrap(),
            with_card_surface(surface).rgba().unwrap(),
            "same document, same pixels"
        );
    }

    #[test]
    fn ed31_projection_rotates_path_nodes_about_the_box_center() {
        // Box (10,10) 80x40, center (50,30). Local (20,20) -> world (30,30);
        // rotated 90 degrees it lands at (50,10).
        let rotated = rotated_card(curve_surface(true), 90.0);
        // Edges are anti-aliased: the curve ink at (50,10) is red blended with
        // a little background, never the background itself.
        let ink = rgba_at(&rotated, 50, 10);
        assert!(ink[0] >= 250 && ink[1] <= 60 && ink[2] <= 60, "ink {ink:?}");
        assert_eq!(rgba_at(&rotated, 30, 30), [240, 240, 240, 255]);
        let scene = rotated.scene().unwrap();
        assert!(scene.nodes.iter().any(|n| n.id == "card" && n.painted));
        assert!(
            !scene
                .diagnostics
                .iter()
                .any(|d| d.code == "UNSUPPORTED_ROTATION" && d.node_id.as_deref() == Some("card"))
        );
    }

    #[test]
    fn a_rotated_box_is_painted_turned() {
        // Box (10,10) 80x40, centre (50,30): turned by 90 degrees it covers x 30..70, y -10..70.
        let rotated = rotated_card(serde_json::json!({}), 90.0);
        assert_eq!(rgba_at(&rotated, 50, 65), [20, 80, 160, 255]);
        assert_eq!(rgba_at(&rotated, 15, 30), [240, 240, 240, 255]);
        let scene = rotated.scene().unwrap();
        let card = scene.nodes.iter().find(|n| n.id == "card").unwrap();
        assert!(card.painted);
        assert_eq!(
            (card.x, card.y, card.width, card.height, card.rotation),
            (10.0, 10.0, 80.0, 40.0, 90.0)
        );
        assert_eq!(
            rotated.hit_test(50.0, 65.0).unwrap().unwrap().as_str(),
            "card"
        );
        assert_eq!(
            rotated.hit_test(15.0, 30.0).unwrap().unwrap().as_str(),
            "canvas"
        );
    }

    fn fx_node(
        id: &str,
        kind: &str,
        parent: Option<&str>,
        children: &[&str],
        geometry: (f32, f32, f32, f32),
        paint: Value,
        surface: Option<Value>,
    ) -> Value {
        let mut node = serde_json::json!({
            "id": id, "kind": kind, "name": id, "parent_id": parent, "children": children,
            "visible": true, "locked": false,
            "geometry": {"x": geometry.0, "y": geometry.1, "width": geometry.2,
                         "height": geometry.3, "rotation": 0.0},
            "layout": "none", "size_mode": ["fixed", "fixed"],
            "min": [0.0, 0.0], "max": [10000.0, 10000.0], "paint": paint,
            "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
        });
        if let Some(surface) = surface {
            node["surface"] = surface;
        }
        node
    }

    fn solid(r: u8, g: u8, b: u8) -> Value {
        serde_json::json!({"solid": {"r": r, "g": g, "b": b, "a": 255}})
    }

    fn fx_document(nodes: Vec<Value>) -> String {
        let mut value: Value = serde_json::from_str(FIXTURE).unwrap();
        value["manifest"]["pages"][0]["nodes"] = Value::Array(nodes);
        value["manifest"]["pages"][0]["ordered_root_ids"] = serde_json::json!(["canvas"]);
        value.to_string()
    }

    fn fx_session(nodes: Vec<Value>) -> Result<ProjectionSession, AdapterError> {
        ProjectionSession::open_wire(&fx_document(nodes), 160.0, 120.0)
    }

    fn count(session: &ProjectionSession, rgb: [u8; 3]) -> usize {
        session
            .rgba()
            .unwrap()
            .chunks_exact(4)
            .filter(|p| p[..3] == rgb && p[3] == 255)
            .count()
    }

    fn mask_nodes(mask: Option<Value>) -> Vec<Value> {
        vec![
            fx_node(
                "canvas",
                "frame",
                None,
                &["photo", "circle"],
                (0.0, 0.0, 160.0, 120.0),
                solid(240, 240, 240),
                None,
            ),
            fx_node(
                "photo",
                "rect",
                Some("canvas"),
                &[],
                (10.0, 10.0, 80.0, 40.0),
                solid(20, 80, 160),
                mask.map(|m| serde_json::json!({"mask": m})),
            ),
            fx_node(
                "circle",
                "rect",
                Some("canvas"),
                &[],
                (40.0, 20.0, 24.0, 16.0),
                solid(220, 40, 40),
                None,
            ),
        ]
    }

    #[test]
    fn ed28_mask_limits_the_masked_node_and_release_reveals_it() {
        let masked = fx_session(mask_nodes(Some(
            serde_json::json!({"kind": "vector", "mask_id": "circle"}),
        )))
        .unwrap();
        // Inside the mask shape: masked node color. Outside: background. Mask node itself is not painted.
        assert_eq!(rgba_at(&masked, 50, 25), [20, 80, 160, 255]);
        assert_eq!(rgba_at(&masked, 15, 15), [240, 240, 240, 255]);
        assert_eq!(count(&masked, [20, 80, 160]), 24 * 16);
        assert_eq!(count(&masked, [220, 40, 40]), 0);
        // Release: the whole original is visible again and the mask node paints on its own.
        let released = fx_session(mask_nodes(None)).unwrap();
        assert_eq!(rgba_at(&released, 15, 15), [20, 80, 160, 255]);
        assert_eq!(count(&released, [20, 80, 160]), 80 * 40 - 24 * 16);
        assert_ne!(masked.rgba().unwrap(), released.rgba().unwrap());
    }

    #[test]
    fn a_mask_keeps_layer_order_even_when_stack_order_would_turn_it_round() {
        // `stack_order` draws siblings in a new order, but a mask is not a sibling drawing:
        // the mask source stays the first layer of its effect, and the masked node draws
        // through it exactly as before.
        let mut nodes = mask_nodes(Some(
            serde_json::json!({"kind": "vector", "mask_id": "circle"}),
        ));
        nodes[1]["stack_order"] = serde_json::json!(-5);
        nodes[2]["stack_order"] = serde_json::json!(5);
        let ordered = fx_session(nodes).unwrap();
        let plain = fx_session(mask_nodes(Some(
            serde_json::json!({"kind": "vector", "mask_id": "circle"}),
        )))
        .unwrap();
        assert_eq!(ordered.rgba().unwrap(), plain.rgba().unwrap());
        assert_eq!(rgba_at(&ordered, 50, 25), [20, 80, 160, 255]);
        assert_eq!(count(&ordered, [220, 40, 40]), 0);
    }

    #[test]
    fn ed28_alpha_mask_scales_coverage_and_invalid_masks_change_nothing() {
        let mut nodes = mask_nodes(Some(
            serde_json::json!({"kind": "alpha", "mask_id": "circle"}),
        ));
        nodes[2]["paint"] = serde_json::json!({"solid": {"r": 0, "g": 0, "b": 0, "a": 128}});
        let alpha = fx_session(nodes).unwrap();
        let px = rgba_at(&alpha, 50, 25);
        // Half alpha over the background: roughly the midpoint, not the full color.
        assert!(px[0] > 100 && px[0] < 200, "alpha mask pixel {px:?}");
        // A mask naming an ancestor or a missing node is ignored: same as no mask.
        let baseline = fx_session(mask_nodes(None)).unwrap();
        for bad in ["canvas", "photo", "nope"] {
            let session = fx_session(mask_nodes(Some(
                serde_json::json!({"kind": "vector", "mask_id": bad}),
            )));
            if let Ok(session) = session {
                assert_eq!(
                    baseline.rgba().unwrap(),
                    session.rgba().unwrap(),
                    "mask {bad}"
                );
            }
        }
    }

    fn boolean_session(op: &str, second_x: f32) -> ProjectionSession {
        fx_session(vec![
            fx_node("canvas", "frame", None, &["g"], (0.0, 0.0, 160.0, 120.0), solid(240, 240, 240), None),
            fx_node(
                "g",
                "group",
                Some("canvas"),
                &["a", "b"],
                (0.0, 0.0, 160.0, 120.0),
                Value::from("none"),
                Some(serde_json::json!({
                    "boolean": {"op": op, "argument_ids": ["a", "b"]},
                    "fills": [{"id": "f", "visible": true, "opacity": 1.0, "blend": "normal",
                               "paint": {"kind": "solid", "color": {"r": 0, "g": 200, "b": 0, "a": 255}}}]
                })),
            ),
            fx_node("a", "rect", Some("g"), &[], (10.0, 10.0, 10.0, 10.0), solid(20, 80, 160), None),
            fx_node("b", "rect", Some("g"), &[], (second_x, 10.0, 10.0, 10.0), solid(220, 40, 40), None),
        ])
        .unwrap()
    }

    #[test]
    fn ed29_boolean_ops_paint_areas_150_50_50_100_without_removing_arguments() {
        for (op, area) in [
            ("union", 150),
            ("subtract", 50),
            ("intersect", 50),
            ("xor", 100),
        ] {
            let session = boolean_session(op, 15.0);
            assert_eq!(count(&session, [0, 200, 0]), area, "{op}");
            // Arguments are not painted on their own; they stay in the document.
            assert_eq!(count(&session, [20, 80, 160]), 0, "{op}");
            let nodes = &session.document().unwrap().manifest.pages[0].nodes;
            assert!(nodes.iter().any(|n| n.id.as_str() == "a"));
            assert!(nodes.iter().any(|n| n.id.as_str() == "b"));
        }
    }

    #[test]
    fn ed29_empty_intersection_paints_nothing_and_unknown_op_paints_arguments() {
        let empty = boolean_session("intersect", 100.0);
        assert_eq!(count(&empty, [0, 200, 0]), 0);
        assert_eq!(count(&empty, [20, 80, 160]), 0);
        // An unknown op is ignored: the arguments paint as plain children.
        let unknown = boolean_session("blend", 15.0);
        // `b` paints over the 50 px overlap of `a`.
        assert_eq!(count(&unknown, [20, 80, 160]), 50);
        assert!(count(&unknown, [220, 40, 40]) > 0);
    }

    fn blend_session(mode: &str, isolated: bool) -> ProjectionSession {
        fx_session(vec![
            fx_node(
                "canvas",
                "frame",
                None,
                &["top"],
                (0.0, 0.0, 160.0, 120.0),
                solid(128, 128, 128),
                None,
            ),
            fx_node(
                "top",
                "rect",
                Some("canvas"),
                &[],
                (10.0, 10.0, 20.0, 20.0),
                solid(128, 128, 128),
                Some(serde_json::json!({"blend": {"mode": mode, "isolated": isolated}})),
            ),
        ])
        .unwrap()
    }

    #[test]
    fn ed27_layer_blend_matches_the_channel_formula_for_gray_samples() {
        use lh_core::surface::blend_channel;
        for mode in ["multiply", "screen", "normal"] {
            let session = blend_session(mode, false);
            let expected = blend_channel(mode, 128, 128).unwrap();
            assert_eq!(
                rgba_at(&session, 15, 15),
                [expected, expected, expected, 255],
                "{mode}"
            );
            assert_eq!(rgba_at(&session, 100, 100), [128, 128, 128, 255]);
        }
        assert_eq!(blend_channel("multiply", 128, 128), Some(64));
        assert_eq!(blend_channel("screen", 128, 128), Some(192));
    }

    #[test]
    fn ed27_unknown_blend_mode_is_reported_and_painted_as_normal() {
        let unknown = blend_session("vivid-light", false);
        let normal = blend_session("normal", false);
        assert_eq!(unknown.rgba().unwrap(), normal.rgba().unwrap());
        let scene = unknown.scene().unwrap();
        assert!(
            scene
                .diagnostics
                .iter()
                .any(|d| d.code == "UNSUPPORTED_BLEND_MODE" && d.node_id.as_deref() == Some("top"))
        );
        // The stored mode is untouched in the retained document.
        let kept = &unknown.document().unwrap().manifest.pages[0].nodes[1];
        assert_eq!(
            kept.surface.as_ref().unwrap().blend.as_ref().unwrap().mode,
            "vivid-light"
        );
    }

    fn group_blend_session(isolated: bool) -> ProjectionSession {
        fx_session(vec![
            fx_node(
                "canvas",
                "frame",
                None,
                &["g"],
                (0.0, 0.0, 160.0, 120.0),
                solid(128, 128, 128),
                None,
            ),
            fx_node(
                "g",
                "group",
                Some("canvas"),
                &["c1", "c2"],
                (0.0, 0.0, 160.0, 120.0),
                Value::from("none"),
                Some(serde_json::json!({"blend": {"mode": "multiply", "isolated": isolated}})),
            ),
            fx_node(
                "c1",
                "rect",
                Some("g"),
                &[],
                (10.0, 10.0, 20.0, 20.0),
                solid(128, 128, 128),
                None,
            ),
            fx_node(
                "c2",
                "rect",
                Some("g"),
                &[],
                (20.0, 10.0, 20.0, 20.0),
                solid(128, 128, 128),
                None,
            ),
        ])
        .unwrap()
    }

    #[test]
    fn ed27_isolated_group_composites_children_first_then_blends_once() {
        let isolated = group_blend_session(true);
        // Overlap (25,15) is c2 over c1 inside the group (gray 128), then multiplied once: 64, not 32.
        assert_eq!(rgba_at(&isolated, 25, 15), [64, 64, 64, 255]);
        assert_eq!(rgba_at(&isolated, 15, 15), [64, 64, 64, 255]);
        // Pass-through group: children paint straight onto the backdrop, no group blend.
        let pass_through = group_blend_session(false);
        assert_eq!(rgba_at(&pass_through, 25, 15), [128, 128, 128, 255]);
        assert_ne!(isolated.rgba().unwrap(), pass_through.rgba().unwrap());
    }

    /// D06: image fills draw registered pixels, so `test-red` is a real 1x1 red image.
    fn image_fill_surface(adjust: Option<Value>) -> Value {
        lh_render::assets::register_rgba("test-red", 1, 1, vec![255, 0, 0, 255]).unwrap();
        let mut surface = serde_json::json!({
            "fills": [{"id": "f", "visible": true, "opacity": 1.0, "blend": "normal",
                       "paint": {"kind": "image", "asset_ref": "test-red", "status": "ok"}}]
        });
        if let Some(adjust) = adjust {
            surface["image_adjust"] = adjust;
        }
        surface
    }

    #[test]
    fn ed32_image_adjust_changes_image_fill_pixels_and_interrupted_decode_keeps_last_good() {
        let source = with_card_surface(image_fill_surface(None));
        assert_eq!(rgba_at(&source, 20, 20), [255, 0, 0, 255]);
        let adjust = |saturation: f32, decode: &str, last_good: Value| {
            serde_json::json!({"exposure": 0.0, "saturation": saturation, "contrast": 0.0,
                               "decode": decode, "last_good": last_good})
        };
        let gray = with_card_surface(image_fill_surface(Some(adjust(-1.0, "ok", Value::Null))));
        // Desaturated red is its luma: round(255 * 0.2126) = 54.
        assert_eq!(rgba_at(&gray, 20, 20), [54, 54, 54, 255]);
        // Neutral parameters change nothing.
        let neutral = with_card_surface(image_fill_surface(Some(adjust(0.0, "ok", Value::Null))));
        assert_eq!(source.rgba().unwrap(), neutral.rgba().unwrap());
        // Interrupted decode paints the last good color and keeps the parameters.
        let interrupted = with_card_surface(image_fill_surface(Some(adjust(
            -1.0,
            "interrupted",
            serde_json::json!({"r": 8, "g": 8, "b": 8, "a": 255}),
        ))));
        assert_eq!(rgba_at(&interrupted, 20, 20), [8, 8, 8, 255]);
        let kept = interrupted.document().unwrap().manifest.pages[0].nodes[1]
            .surface
            .as_ref()
            .unwrap()
            .image_adjust
            .as_ref()
            .unwrap()
            .clone();
        assert!((kept.saturation + 1.0).abs() < f32::EPSILON);
    }

    fn blur_nodes(blur: Value, radius_node_geometry: (f32, f32, f32, f32)) -> Vec<Value> {
        let kind = blur["kind"].as_str().unwrap().to_string();
        let (paint, geometry) = if kind == "layer" {
            (solid(255, 0, 0), radius_node_geometry)
        } else {
            (Value::from("none"), radius_node_geometry)
        };
        vec![
            fx_node(
                "canvas",
                "frame",
                None,
                &["left", "glass"],
                (0.0, 0.0, 160.0, 120.0),
                solid(255, 255, 255),
                None,
            ),
            fx_node(
                "left",
                "rect",
                Some("canvas"),
                &[],
                (0.0, 0.0, 80.0, 120.0),
                solid(0, 0, 0),
                None,
            ),
            fx_node(
                "glass",
                "rect",
                Some("canvas"),
                &[],
                geometry,
                paint,
                Some(serde_json::json!({"blur": blur})),
            ),
        ]
    }

    #[test]
    fn ed26_background_blur_softens_the_edge_under_the_glass_only() {
        let nodes = |blur: Value| blur_nodes(blur, (60.0, 10.0, 40.0, 40.0));
        let plain = fx_session(nodes(
            serde_json::json!({"kind": "background", "radius": 0.0}),
        ))
        .unwrap();
        // Hard edge at x=80: black on the left, white on the right.
        assert_eq!(rgba_at(&plain, 79, 30), [0, 0, 0, 255]);
        assert_eq!(rgba_at(&plain, 80, 30), [255, 255, 255, 255]);
        let blurred = fx_session(nodes(
            serde_json::json!({"kind": "background", "radius": 6.0}),
        ))
        .unwrap();
        let near = rgba_at(&blurred, 79, 30);
        assert!(
            near[0] > 40 && near[0] < 200,
            "edge pixel under glass {near:?}"
        );
        // Outside the glass nothing changes.
        assert_eq!(rgba_at(&blurred, 79, 80), [0, 0, 0, 255]);
        assert_eq!(rgba_at(&blurred, 80, 80), [255, 255, 255, 255]);
        assert_eq!(rgba_at(&blurred, 61, 30), [0, 0, 0, 255]);
        assert_ne!(plain.rgba().unwrap(), blurred.rgba().unwrap());
    }

    #[test]
    fn ed26_layer_blur_spreads_ink_past_the_box() {
        let nodes = |radius: f64| {
            blur_nodes(
                serde_json::json!({"kind": "layer", "radius": radius}),
                (100.0, 40.0, 20.0, 20.0),
            )
        };
        let sharp = fx_session(nodes(0.0)).unwrap();
        assert_eq!(rgba_at(&sharp, 98, 50), [255, 255, 255, 255]);
        let soft = fx_session(nodes(4.0)).unwrap();
        let outside = rgba_at(&soft, 98, 50);
        assert!(outside[1] < 255, "red spread outside the box: {outside:?}");
        let center = rgba_at(&soft, 110, 50);
        assert_eq!(center, [255, 0, 0, 255]);
    }

    #[test]
    fn ed26_over_budget_blur_is_reported_and_the_preview_skips_it() {
        // radius 1100 over a 160x120 glass: 1100 * 19200 = 21.1M > 20M budget.
        let nodes = |radius: f64| {
            blur_nodes(
                serde_json::json!({"kind": "background", "radius": radius}),
                (0.0, 0.0, 160.0, 120.0),
            )
        };
        let preview = |radius: f64, raster: bool| {
            ProjectionSession::open_frame(
                &fx_document(nodes(radius)),
                160.0,
                120.0,
                ProjectionProfile::Rectangles,
                raster,
            )
            .unwrap()
        };
        let big = preview(1100.0, true);
        let none = preview(0.0, true);
        // The file keeps the blur, drawn at once or in tiles.
        let file = fx_session(nodes(1100.0)).unwrap();
        assert_ne!(
            file.rgba().unwrap(),
            none.rgba().unwrap(),
            "the file has the blur"
        );
        let mut tile = preview(1100.0, false).with_full_effects();
        tile.rasterize_pending();
        assert_eq!(tile.rgba().unwrap(), file.rgba().unwrap());
        assert_eq!(
            big.rgba().unwrap(),
            none.rgba().unwrap(),
            "preview skipped the blur"
        );
        assert!(
            big.scene()
                .unwrap()
                .diagnostics
                .iter()
                .any(|d| d.code == "BLUR_PREVIEW_REDUCED")
        );
        let ok = fx_session(nodes(3.0)).unwrap();
        assert!(
            !ok.scene()
                .unwrap()
                .diagnostics
                .iter()
                .any(|d| d.code == "BLUR_PREVIEW_REDUCED")
        );
        assert_ne!(ok.rgba().unwrap(), none.rgba().unwrap());
    }

    #[test]
    fn a_skipped_further_or_progressive_blur_is_reported_too() {
        let progressive =
            serde_json::json!({"x0": 0.0, "y0": 0.0, "x1": 1.0, "y1": 1.0, "start": 1100.0});
        for surface in [
            serde_json::json!({"blur": {"kind": "background", "radius": 3.0},
                "more_blur": [{"kind": "background", "radius": 1100.0}]}),
            serde_json::json!({"blur": {"kind": "background", "radius": 0.0, "progressive": progressive}}),
        ] {
            let mut nodes = blur_nodes(
                serde_json::json!({"kind": "background", "radius": 0.0}),
                (0.0, 0.0, 160.0, 120.0),
            );
            nodes[2]["surface"] = surface.clone();
            let preview = ProjectionSession::open_frame(
                &fx_document(nodes),
                160.0,
                120.0,
                ProjectionProfile::Rectangles,
                true,
            )
            .unwrap();
            let notes: Vec<_> = preview
                .scene()
                .unwrap()
                .diagnostics
                .iter()
                .filter(|d| d.code == "BLUR_PREVIEW_REDUCED")
                .map(|d| d.message.clone())
                .collect();
            assert_eq!(notes.len(), 1, "{surface}: {notes:?}");
            assert!(notes[0].contains("blur radius 1100 "), "{}", notes[0]);
        }
    }

    fn text_session(characters: &str, composition: Option<Value>) -> ProjectionSession {
        let mut text = fx_node(
            "label",
            "text",
            Some("canvas"),
            &[],
            (10.0, 10.0, 180.0, 40.0),
            solid(0, 0, 0),
            composition.map(|c| serde_json::json!({"text_composition": c})),
        );
        text["text"] = serde_json::json!({
            "characters": characters, "font_size": 20.0, "font_id": "inter-regular-4.0"
        });
        let mut value: Value = serde_json::from_str(FIXTURE).unwrap();
        value["manifest"]["pages"][0]["nodes"] = Value::Array(vec![
            fx_node(
                "canvas",
                "frame",
                None,
                &["label"],
                (0.0, 0.0, 200.0, 60.0),
                solid(255, 255, 255),
                None,
            ),
            text,
        ]);
        value["manifest"]["pages"][0]["ordered_root_ids"] = serde_json::json!(["canvas"]);
        ProjectionSession::open_profile(&value.to_string(), 200.0, 60.0, ProjectionProfile::Shapes)
            .unwrap()
    }

    /// Romanian writes s and t with a comma below, where the same characters elsewhere have a
    /// cedilla or whatever the face draws by default (`export.reading.1`).
    #[test]
    fn only_a_chosen_language_reaches_the_shaper_and_a_change_redraws() {
        let plain = text_session("\u{15f} \u{163} \u{15e}", None);
        let document = plain.document().unwrap().clone();
        let with = |project: Option<&str>, page: Option<&str>| {
            let mut next = document.clone();
            next.manifest.language = project.map(str::to_string);
            next.manifest.pages[0].language = page.map(str::to_string);
            lh_core::to_json(&next).unwrap()
        };
        let drawn = |json: &str| {
            ProjectionSession::open_profile(json, 200.0, 60.0, ProjectionProfile::Shapes)
                .unwrap()
                .rgba()
                .unwrap()
                .to_vec()
        };
        let chosen = ProjectionSession::open_profile(
            &with(Some("ro"), Some("pl")),
            200.0,
            60.0,
            ProjectionProfile::Shapes,
        )
        .unwrap();
        let unknown = &chosen.scene().unwrap().diagnostics;
        assert!(unknown.is_empty(), "{unknown:?}");
        let none = plain.rgba().unwrap().to_vec();
        let romanian = drawn(&with(Some("ro"), None));
        assert!(none != romanian, "the comma below of Romanian is drawn");
        assert!(
            drawn(&with(None, Some("ro"))) == romanian,
            "a page has its own language"
        );
        assert!(
            drawn(&with(Some("en"), Some("ro"))) == romanian,
            "the page's language wins over the project's"
        );
        assert!(
            drawn(&with(Some("ro"), Some("en"))) == none,
            "English draws these letters as no choice does"
        );
        // A session that is given the document again draws what the choice now says.
        let again = |session: ProjectionSession, json: &str| {
            session
                .reopen(json, 200.0, 60.0, ProjectionProfile::Shapes, true, None)
                .unwrap()
        };
        let session = again(plain, &with(Some("ro"), None));
        assert!(session.rgba().unwrap() == romanian.as_slice());
        let session = again(session, &with(None, None));
        assert!(session.rgba().unwrap() == none.as_slice());
    }

    /// The language of a text (`text.cjk.1`) chooses its font, never that of the page: the app loads and the
    /// exported page names the files by the same rule. The missing file names itself, so no font is needed.
    #[test]
    fn a_language_of_a_page_neither_replaces_that_of_a_text_nor_chooses_its_font() {
        let missing = |own: Option<&str>, project: Option<&str>, page: Option<&str>| {
            let mut document = text_session("\u{76f4}", None).document().unwrap().clone();
            document.script_fonts =
                Some(serde_json::from_value(serde_json::json!({"cjk": "zh-Hans"})).unwrap());
            document.manifest.language = project.map(str::to_string);
            let sheet = &mut document.manifest.pages[0];
            sheet.language = page.map(str::to_string);
            let text = sheet.nodes.iter_mut().find_map(|node| node.text.as_mut());
            text.unwrap().language = own.map(|tag| lh_core::TextLanguage::from_tag(tag).unwrap());
            let session = ProjectionSession::open_profile(
                &lh_core::to_json(&document).unwrap(),
                200.0,
                60.0,
                ProjectionProfile::Shapes,
            )
            .unwrap();
            let diagnostics = &session.scene().unwrap().diagnostics;
            let said = |tag: &str| {
                diagnostics
                    .iter()
                    .any(|said| said.message.contains(&format!("cjk-{tag}-400 ")))
            };
            ["zh-Hans", "zh-Hant", "ja", "ko"]
                .into_iter()
                .filter(|tag| said(tag))
                .collect::<Vec<_>>()
        };
        assert_eq!(missing(None, None, None), ["zh-Hans"]);
        assert_eq!(
            missing(Some("ko"), None, None),
            ["ko"],
            "the text's own language"
        );
        assert_eq!(
            missing(Some("zh-Hant"), Some("en"), Some("ja")),
            ["zh-Hant"],
            "over that of the page"
        );
        assert_eq!(
            missing(None, Some("ja"), None),
            ["zh-Hans"],
            "a project in Japanese"
        );
        assert_eq!(
            missing(None, None, Some("ja")),
            ["zh-Hans"],
            "a page in Japanese"
        );
    }

    #[test]
    fn ed35_paragraph_direction_changes_the_composed_ink_and_auto_matches_no_setting() {
        let mixed = "abc \u{645}\u{631}\u{62d}\u{628}\u{627} 12";
        let none = text_session(mixed, None);
        let auto = text_session(
            mixed,
            Some(serde_json::json!({"direction": "auto", "ligatures": true})),
        );
        let ltr = text_session(
            mixed,
            Some(serde_json::json!({"direction": "ltr", "ligatures": true})),
        );
        let rtl = text_session(
            mixed,
            Some(serde_json::json!({"direction": "rtl", "ligatures": true})),
        );
        assert_eq!(
            none.rgba().unwrap(),
            auto.rgba().unwrap(),
            "auto is the default"
        );
        assert_eq!(
            none.rgba().unwrap(),
            ltr.rgba().unwrap(),
            "Latin-first text is LTR by default"
        );
        assert_ne!(
            ltr.rgba().unwrap(),
            rtl.rgba().unwrap(),
            "RTL base direction reorders the line"
        );
        // The stored characters are untouched by composition.
        let kept = &rtl.document().unwrap().manifest.pages[0].nodes[1];
        assert_eq!(kept.text.as_ref().unwrap().characters, mixed);
    }

    /// The chosen fallback face resolves a glyph Inter lacks (U+25CC is in both bundled
    /// fallbacks); the default order picks Noto Sans Hebrew, an Amiri choice picks Amiri.
    #[test]
    fn fallback_face_setting_picks_the_bundled_face_for_missing_glyphs() {
        let used = |composition: Option<Value>| {
            let session = text_session("a \u{25CC}", composition);
            let scene = session.scene().unwrap();
            assert!(!scene.diagnostics.iter().any(|d| d.code == "MISSING_GLYPH"));
            scene
                .diagnostics
                .iter()
                .find(|d| d.code == "FONT_FALLBACK")
                .map(|d| d.message.clone())
                .expect("fallback diagnostic")
        };
        let comp = |id: Value| serde_json::json!({"direction": "auto", "ligatures": true, "fallback_font_id": id});
        let none = used(None);
        let null = used(Some(comp(Value::Null)));
        let amiri = used(Some(comp("amiri-regular-1.001".into())));
        let hebrew = used(Some(comp("noto-sans-hebrew-3.001".into())));
        let unknown = used(Some(comp("no-such-font".into())));
        assert!(none.contains("noto-sans-hebrew-3.001"), "{none}");
        assert_eq!(none, null, "null = unchanged default");
        assert_eq!(none, unknown, "unknown id = unchanged default");
        assert_eq!(none, hebrew);
        assert!(amiri.contains("amiri-regular-1.001"), "{amiri}");
    }

    #[test]
    fn ed35_missing_glyph_is_reported_with_its_character_range_and_text_is_unchanged() {
        let session = text_session("Hi \u{2603}", None);
        let scene = session.scene().unwrap();
        let diag = scene
            .diagnostics
            .iter()
            .find(|d| d.code == "MISSING_GLYPH" && d.node_id.as_deref() == Some("label"))
            .expect("missing glyph diagnostic");
        assert_eq!(
            diag.ranges,
            Some(vec![CharRange {
                start: 3,
                end: 4,
                codepoint: "U+2603".to_string()
            }])
        );
        let kept = &session.document().unwrap().manifest.pages[0].nodes[1];
        assert_eq!(kept.text.as_ref().unwrap().characters, "Hi \u{2603}");
        // Negative: fully covered text reports nothing.
        let clean = text_session("Hello", None);
        assert!(
            !clean
                .scene()
                .unwrap()
                .diagnostics
                .iter()
                .any(|d| d.code == "MISSING_GLYPH")
        );
    }

    /// A component whose text slot carries `text_composition`, placed once.
    fn instance_text_session(characters: &str, composition: Option<Value>) -> ProjectionSession {
        let node = |id: &str,
                    kind: &str,
                    parent: Option<&str>,
                    children: &[&str],
                    geo: [f32; 4]| {
            serde_json::json!({
                "id": id, "kind": kind, "name": id, "parent_id": parent, "children": children,
                "visible": true, "locked": false,
                "geometry": {"x": geo[0], "y": geo[1], "width": geo[2], "height": geo[3], "rotation": 0.0},
                "layout": "none", "size_mode": ["fixed", "fixed"],
                "min": [0.0, 0.0], "max": [10000.0, 10000.0],
                "paint": {"solid": {"r": 0, "g": 0, "b": 0, "a": 255}},
                "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
            })
        };
        let mut label = node("lbl", "text", Some("root"), &[], [0.0, 0.0, 180.0, 40.0]);
        label["text"] = serde_json::json!({
            "characters": characters, "font_size": 20.0, "font_id": "inter-regular-4.0"
        });
        if let Some(composition) = composition {
            label["surface"] = serde_json::json!({"text_composition": composition});
        }
        let mut root = node("root", "frame", None, &["lbl"], [0.0, 0.0, 180.0, 40.0]);
        root["paint"] = serde_json::json!({"solid": {"r": 255, "g": 255, "b": 255, "a": 255}});
        let mut instance = node("inst", "instance", None, &[], [10.0, 10.0, 180.0, 40.0]);
        instance["paint"] = serde_json::json!("none");
        instance["component_ref"] = "comp-label".into();
        let doc = serde_json::json!({
            "manifest": {
                "format_version": 1, "document_id": "doc-ed35-inst", "project_id": "proj-ed35-inst",
                "title": "ED35 instance text", "created_at": "0", "updated_at": "0",
                "artwork_theme": "light",
                "pages": [{"id": "page-1", "name": "Page 1", "nodes": [instance],
                           "ordered_root_ids": ["inst"]}],
                "active_branch": null, "revision": 1
            },
            "tokens": [],
            "components": [{
                "id": "comp-label", "name": "Label", "group": "Text", "root_node_id": "root",
                "nodes": [root, label], "overrides_whitelist": [],
                "variant_axes": [], "variants": []
            }]
        });
        ProjectionSession::open_profile(&doc.to_string(), 200.0, 60.0, ProjectionProfile::Shapes)
            .unwrap()
    }

    #[test]
    fn ed35_text_inside_a_component_instance_follows_text_composition_direction() {
        let mixed = "abc \u{645}\u{631}\u{62d}\u{628}\u{627} 12";
        let none = instance_text_session(mixed, None);
        let auto = instance_text_session(
            mixed,
            Some(serde_json::json!({"direction": "auto", "ligatures": true})),
        );
        let ltr = instance_text_session(
            mixed,
            Some(serde_json::json!({"direction": "ltr", "ligatures": true})),
        );
        let rtl = instance_text_session(
            mixed,
            Some(serde_json::json!({"direction": "rtl", "ligatures": true})),
        );
        let ink = |session: &ProjectionSession| {
            session
                .rgba()
                .unwrap()
                .chunks(4)
                .filter(|p| p[0] < 128)
                .count()
        };
        assert!(ink(&none) > 20, "the instance text is drawn at all");
        assert_eq!(none.rgba().unwrap(), auto.rgba().unwrap());
        assert_eq!(none.rgba().unwrap(), ltr.rgba().unwrap());
        assert_ne!(
            ltr.rgba().unwrap(),
            rtl.rgba().unwrap(),
            "RTL reorders the instance's line"
        );
        // The same setting on a plain text node renders the same ink as in the instance.
        let scene = rtl.scene().unwrap();
        assert!(
            !scene
                .diagnostics
                .iter()
                .any(|d| d.code == "TEXT_SHAPE_FAILED")
        );
    }

    #[test]
    fn tokens_are_diagnosed_without_a_second_paint_model() {
        let mut value: Value = serde_json::from_str(FIXTURE).unwrap();
        value["tokens"] = serde_json::json!([{
            "id": "tok-ink",
            "name": "ink",
            "kind": "color",
            "value": {"r": 1, "g": 2, "b": 3, "a": 255},
            "alias": null
        }]);
        let session = ProjectionSession::open_wire(&value.to_string(), 160.0, 120.0).unwrap();
        assert!(
            session
                .scene()
                .unwrap()
                .diagnostics
                .iter()
                .any(|d| d.code == "UNSUPPORTED_TOKENS")
        );
        let card = session
            .scene()
            .unwrap()
            .nodes
            .iter()
            .find(|n| n.id == "card")
            .unwrap();
        assert!(card.painted);
    }

    #[test]
    fn fractional_viewport_is_rejected() {
        let err = ProjectionSession::open_wire(FIXTURE, 160.5, 120.0).unwrap_err();
        assert!(matches!(err, AdapterError::InvalidViewport(_)));
    }

    #[test]
    fn empty_roots_are_rejected() {
        let json = r#"{
          "manifest": {
            "format_version": 1,
            "document_id": "doc-empty",
            "project_id": "proj-empty",
            "title": "Empty",
            "created_at": "0",
            "updated_at": "0",
            "pages": [{ "id": "page-empty", "name": "Empty", "nodes": [], "ordered_root_ids": [] }],
            "active_branch": null,
            "revision": 1
          },
          "tokens": [],
          "components": []
        }"#;
        let err = ProjectionSession::open_wire(json, 32.0, 32.0).unwrap_err();
        assert!(matches!(err, AdapterError::NoRootNodes));
    }

    const ELLIPSE_FIXTURE: &str = include_str!("../fixtures/m1-09-ellipse.json");
    const ELLIPSE_EXPECTED: &str = include_str!("../fixtures/m1-09-ellipse.expected.json");
    const TEXT_FIXTURE: &str = include_str!("../fixtures/m1-09-text.json");

    #[test]
    fn shape_profile_paints_ellipse_interior_only() {
        let expected: Expected = serde_json::from_str(ELLIPSE_EXPECTED).unwrap();
        let session = ProjectionSession::open_profile(
            ELLIPSE_FIXTURE,
            160.0,
            120.0,
            ProjectionProfile::Shapes,
        )
        .unwrap();
        let scene = session.scene().unwrap();
        assert_eq!(scene.revision, expected.revision);
        for (got, want) in scene.nodes.iter().zip(&expected.nodes) {
            assert_eq!(got.id, want.id);
            assert_eq!(got.kind, want.kind);
            assert_eq!(got.painted, want.painted, "{}", got.id);
            assert!((got.x - want.x).abs() <= 0.5 && (got.y - want.y).abs() <= 0.5);
        }
        assert_eq!(
            scene
                .diagnostics
                .iter()
                .map(|d| (d.code.as_str(), d.node_id.as_deref()))
                .collect::<Vec<_>>(),
            expected
                .diagnostics
                .iter()
                .map(|d| (d.code.as_str(), d.node_id.as_deref()))
                .collect::<Vec<_>>()
        );
        for hit in &expected.hit {
            let got = session.hit_test(hit.x, hit.y).unwrap();
            assert_eq!(
                got.as_ref().map(Id::as_str),
                hit.id.as_deref(),
                "hit {},{}",
                hit.x,
                hit.y
            );
        }
        let rgba = session.rgba().unwrap();
        for sample in &expected.samples {
            let index = ((sample.y * expected.width + sample.x) * 4) as usize;
            assert_eq!(
                &rgba[index..index + 4],
                &sample.rgba,
                "{},{}",
                sample.x,
                sample.y
            );
        }

        let historical = ProjectionSession::open_wire(ELLIPSE_FIXTURE, 160.0, 120.0).unwrap();
        let disk = historical
            .scene()
            .unwrap()
            .nodes
            .iter()
            .find(|node| node.id == "disk")
            .unwrap();
        assert!(!disk.painted);
        assert!(historical.scene().unwrap().diagnostics.iter().any(|d| {
            d.code == "UNSUPPORTED_NODE_KIND" && d.node_id.as_deref() == Some("disk")
        }));
        let rgba = historical.rgba().unwrap();
        let index = ((50 * 160 + 60) * 4) as usize;
        assert_eq!(&rgba[index..index + 4], &[240, 240, 240, 255]);
    }

    #[test]
    fn shape_profile_renders_pinned_text_without_using_the_name() {
        let session =
            ProjectionSession::open_profile(TEXT_FIXTURE, 96.0, 64.0, ProjectionProfile::Shapes)
                .unwrap();
        let scene = session.scene().unwrap();
        let painted = |id: &str| {
            scene
                .nodes
                .iter()
                .find(|node| node.id == id)
                .unwrap()
                .painted
        };
        assert!(!painted("decoy"));
        assert!(painted("letter"));
        assert!(!painted("tracked"));
        assert!(!painted("foreign"));
        let codes = |id: &str| -> Vec<&str> {
            scene
                .diagnostics
                .iter()
                .filter(|d| d.node_id.as_deref() == Some(id))
                .map(|d| d.code.as_str())
                .collect()
        };
        assert_eq!(codes("decoy"), ["MISSING_TEXT_CONTENT"]);
        assert!(codes("tracked").contains(&"UNSUPPORTED_FIELD"));
        assert_eq!(codes("foreign"), ["UNSUPPORTED_FONT"]);
        assert!(codes("letter").is_empty());

        let rgba = session.rgba().unwrap();
        let decoy = ((6 * 96 + 6) * 4) as usize;
        assert_eq!(&rgba[decoy..decoy + 4], &[240, 240, 240, 255]);

        let mut min_x = 96u32;
        let mut min_y = 64u32;
        let mut max_x = 0u32;
        let mut max_y = 0u32;
        let mut ink = 0u32;
        for y in 8..56 {
            for x in 16..64 {
                let index = ((y * 96 + x) * 4) as usize;
                if rgba[index] == 0 && rgba[index + 3] == 255 {
                    ink += 1;
                    min_x = min_x.min(x);
                    min_y = min_y.min(y);
                    max_x = max_x.max(x);
                    max_y = max_y.max(y);
                }
            }
        }
        assert!(ink > 20, "letter O produced {ink} ink pixels");
        let mut hole = 0u32;
        for y in min_y..=max_y {
            for x in min_x..=max_x {
                let index = ((y * 96 + x) * 4) as usize;
                if rgba[index] != 0 {
                    hole += 1;
                }
            }
        }
        assert!(
            hole > 10,
            "glyph bbox {min_x},{min_y}-{max_x},{max_y} has no counter; ink={ink} hole={hole}"
        );

        // Roundtripping a canonical document without unsupported extra keys preserves
        // node.text and renders identically.
        let mut clean_value: Value = serde_json::from_str(TEXT_FIXTURE).unwrap();
        clean_value["manifest"]["pages"][0]["nodes"][3]
            .as_object_mut()
            .unwrap()
            .get_mut("text")
            .unwrap()
            .as_object_mut()
            .unwrap()
            .remove("tracking");
        let clean_json = clean_value.to_string();
        let clean_session =
            ProjectionSession::open_profile(&clean_json, 96.0, 64.0, ProjectionProfile::Shapes)
                .unwrap();
        let doc = from_json(&clean_json).unwrap();
        let canonical_json = lh_core::to_json(&doc).unwrap();
        let roundtrip_session =
            ProjectionSession::open_profile(&canonical_json, 96.0, 64.0, ProjectionProfile::Shapes)
                .unwrap();
        assert_eq!(
            roundtrip_session.rgba().unwrap(),
            clean_session.rgba().unwrap()
        );
        assert_eq!(
            roundtrip_session.scene().unwrap().diagnostics,
            clean_session.scene().unwrap().diagnostics
        );
    }

    #[test]
    fn frame_clipping_inherits_across_groups_and_matches_hit_test() {
        let json = serde_json::json!({
            "manifest": {
                "format_version": 1,
                "document_id": "doc-clip",
                "project_id": "proj-clip",
                "title": "Clip",
                "created_at": "0",
                "updated_at": "0",
                "pages": [{
                    "id": "p1",
                    "name": "P1",
                    "nodes": [
                        {
                            "id": "canvas",
                            "kind": "frame",
                            "name": "Canvas",
                            "parent_id": null,
                            "children": ["outer", "free_group"],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 0.0, "y": 0.0, "width": 120.0, "height": 120.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": { "solid": { "r": 240, "g": 240, "b": 240, "a": 255 } },
                            "asset_ref": null,
                            "component_ref": null,
                            "overrides": {},
                            "semantic_role": null
                        },
                        {
                            "id": "outer",
                            "kind": "frame",
                            "name": "Outer",
                            "parent_id": "canvas",
                            "children": ["inner_group"],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 10.0, "y": 10.0, "width": 40.0, "height": 40.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": "none",
                            "asset_ref": null,
                            "component_ref": null,
                            "overrides": {},
                            "semantic_role": null
                        },
                        {
                            "id": "inner_group",
                            "kind": "group",
                            "name": "InnerGroup",
                            "parent_id": "outer",
                            "children": ["clipped_rect"],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 0.0, "y": 0.0, "width": 10.0, "height": 10.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": "none",
                            "asset_ref": null,
                            "component_ref": null,
                            "overrides": {},
                            "semantic_role": null
                        },
                        {
                            "id": "clipped_rect",
                            "kind": "rect",
                            "name": "ClippedRect",
                            "parent_id": "inner_group",
                            "children": [],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 20.0, "y": 20.0, "width": 40.0, "height": 40.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": { "solid": { "r": 210, "g": 50, "b": 50, "a": 255 } },
                            "asset_ref": null,
                            "component_ref": null,
                            "overrides": {},
                            "semantic_role": null
                        },
                        {
                            "id": "free_group",
                            "kind": "group",
                            "name": "FreeGroup",
                            "parent_id": "canvas",
                            "children": ["unclipped_child"],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 70.0, "y": 10.0, "width": 10.0, "height": 10.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": "none",
                            "asset_ref": null,
                            "component_ref": null,
                            "overrides": {},
                            "semantic_role": null
                        },
                        {
                            "id": "unclipped_child",
                            "kind": "rect",
                            "name": "UnclippedChild",
                            "parent_id": "free_group",
                            "children": [],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 0.0, "y": 0.0, "width": 30.0, "height": 30.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": { "solid": { "r": 20, "g": 120, "b": 60, "a": 255 } },
                            "asset_ref": null,
                            "component_ref": null,
                            "overrides": {},
                            "semantic_role": null
                        }
                    ],
                    "ordered_root_ids": ["canvas"]
                }],
                "active_branch": null,
                "revision": 1
            },
            "tokens": [],
            "components": []
        })
        .to_string();

        let session =
            ProjectionSession::open_profile(&json, 120.0, 120.0, ProjectionProfile::Shapes)
                .unwrap();
        let rgba = session.rgba().unwrap();
        // Inside outer [10,50) x [10,50) AND clipped_rect [30,70) x [30,70) -> (40,40) is red
        let inside = ((40 * 120 + 40) * 4) as usize;
        assert_eq!(&rgba[inside..inside + 4], &[210, 50, 50, 255]);
        assert_eq!(
            session
                .hit_test(40.0, 40.0)
                .unwrap()
                .as_ref()
                .map(Id::as_str),
            Some("clipped_rect")
        );
        // Outside outer frame at (55, 55) -> canvas background and hitTest returns canvas
        let outside = ((55 * 120 + 55) * 4) as usize;
        assert_eq!(&rgba[outside..outside + 4], &[240, 240, 240, 255]);
        assert_eq!(
            session
                .hit_test(55.0, 55.0)
                .unwrap()
                .as_ref()
                .map(Id::as_str),
            Some("canvas")
        );
        // Group does NOT clip its own children: unclipped_child (70..100, 10..40) extends past 10x10 group
        let group_child = ((30 * 120 + 90) * 4) as usize;
        assert_eq!(&rgba[group_child..group_child + 4], &[20, 120, 60, 255]);
        assert_eq!(
            session
                .hit_test(90.0, 30.0)
                .unwrap()
                .as_ref()
                .map(Id::as_str),
            Some("unclipped_child")
        );
    }

    #[test]
    fn shape_profile_reports_fallback_and_missing_glyph_diagnostics() {
        let json = serde_json::json!({
            "manifest": {
                "format_version": 1,
                "document_id": "doc-diag",
                "project_id": "proj-diag",
                "title": "Diag",
                "created_at": "0",
                "updated_at": "0",
                "pages": [{
                    "id": "p1",
                    "name": "P1",
                    "nodes": [
                        {
                            "id": "canvas",
                            "kind": "frame",
                            "name": "Canvas",
                            "parent_id": null,
                            "children": ["heb", "arb", "missing"],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 0.0, "y": 0.0, "width": 200.0, "height": 120.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": { "solid": { "r": 255, "g": 255, "b": 255, "a": 255 } },
                            "asset_ref": null,
                            "component_ref": null,
                            "overrides": {},
                            "semantic_role": null
                        },
                        {
                            "id": "heb",
                            "kind": "text",
                            "name": "heb",
                            "parent_id": "canvas",
                            "children": [],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 10.0, "y": 10.0, "width": 100.0, "height": 30.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": { "solid": { "r": 0, "g": 0, "b": 0, "a": 255 } },
                            "asset_ref": null,
                            "component_ref": null,
                            "overrides": {},
                            "semantic_role": null,
                            "text": { "characters": "שלום", "font_size": 20.0, "font_id": "inter-regular-4.0" }
                        },
                        {
                            "id": "arb",
                            "kind": "text",
                            "name": "arb",
                            "parent_id": "canvas",
                            "children": [],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 10.0, "y": 45.0, "width": 120.0, "height": 30.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": { "solid": { "r": 0, "g": 0, "b": 0, "a": 255 } },
                            "asset_ref": null,
                            "component_ref": null,
                            "overrides": {},
                            "semantic_role": null,
                            "text": { "characters": "مرحبا", "font_size": 20.0, "font_id": "inter-regular-4.0" }
                        },
                        {
                            "id": "missing",
                            "kind": "text",
                            "name": "missing",
                            "parent_id": "canvas",
                            "children": [],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 10.0, "y": 80.0, "width": 120.0, "height": 30.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": { "solid": { "r": 0, "g": 0, "b": 0, "a": 255 } },
                            "asset_ref": null,
                            "component_ref": null,
                            "overrides": {},
                            "semantic_role": null,
                            "text": { "characters": "Hi \u{2603}", "font_size": 18.0, "font_id": "inter-regular-4.0" }
                        }
                    ],
                    "ordered_root_ids": ["canvas"]
                }],
                "active_branch": null,
                "revision": 1
            },
            "tokens": [],
            "components": []
        })
        .to_string();

        let session =
            ProjectionSession::open_profile(&json, 200.0, 120.0, ProjectionProfile::Shapes)
                .unwrap();
        let scene = session.scene().unwrap();
        assert!(scene.nodes.iter().all(|n| n.painted));
        assert!(scene.diagnostics.iter().any(|d| {
            d.code == "FONT_FALLBACK"
                && d.node_id.as_deref() == Some("heb")
                && d.message.contains("noto-sans-hebrew-3.001")
        }));
        assert!(scene.diagnostics.iter().any(|d| {
            d.code == "FONT_FALLBACK"
                && d.node_id.as_deref() == Some("arb")
                && d.message.contains("amiri-regular-1.001")
        }));
        assert!(scene.diagnostics.iter().any(|d| {
            d.code == "MISSING_GLYPH"
                && d.node_id.as_deref() == Some("missing")
                && d.message.contains("U+2603")
        }));
        assert!(
            !scene
                .diagnostics
                .iter()
                .any(|d| d.code == "MISSING_GLYPH" && d.node_id.as_deref() != Some("missing"))
        );
    }

    #[test]
    fn shape_profile_resolves_bound_tokens_for_active_artwork_theme() {
        let mut doc = serde_json::json!({
            "manifest": {
                "format_version": 1,
                "document_id": "doc-tok",
                "project_id": "proj-tok",
                "title": "Token Render",
                "created_at": "0",
                "updated_at": "0",
                "artwork_theme": "light",
                "pages": [{
                    "id": "page-1",
                    "name": "Page 1",
                    "nodes": [
                        {
                            "id": "card",
                            "kind": "frame",
                            "name": "Card",
                            "parent_id": null,
                            "children": ["label"],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 0.0, "y": 0.0, "width": 120.0, "height": 80.0, "rotation": 0.0 },
                            "layout": { "column": { "gap": 4.0, "padding": { "top": 4.0, "right": 4.0, "bottom": 4.0, "left": 4.0 }, "align": "start" } },
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": { "solid": { "r": 250, "g": 250, "b": 250, "a": 255 } },
                            "asset_ref": null,
                            "component_ref": null,
                            "overrides": {},
                            "semantic_role": null,
                            "token_bindings": {
                                "fill": "tok-surface",
                                "gap": "tok-gap",
                                "radius": "tok-rad"
                            }
                        },
                        {
                            "id": "label",
                            "kind": "text",
                            "name": "Label",
                            "parent_id": "card",
                            "children": [],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 4.0, "y": 4.0, "width": 100.0, "height": 30.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": { "solid": { "r": 10, "g": 10, "b": 10, "a": 255 } },
                            "asset_ref": null,
                            "component_ref": null,
                            "overrides": {},
                            "semantic_role": null,
                            "text": { "characters": "Hi", "font_size": 12.0, "font_id": "inter-regular-4.0" },
                            "token_bindings": {
                                "typography": "tok-type"
                            }
                        }
                    ],
                    "ordered_root_ids": ["card"]
                }],
                "active_branch": null,
                "revision": 1
            },
            "tokens": [
                {
                    "id": "tok-surface",
                    "name": "surface.bg",
                    "kind": "color",
                    "value": { "r": 240, "g": 240, "b": 245, "a": 255 },
                    "alias": null,
                    "modes": {
                        "light": { "r": 240, "g": 240, "b": 245, "a": 255 },
                        "dark": { "r": 24, "g": 27, "b": 37, "a": 255 }
                    }
                },
                {
                    "id": "tok-gap",
                    "name": "space.gap",
                    "kind": "spacing",
                    "value": 16,
                    "alias": null
                },
                {
                    "id": "tok-rad",
                    "name": "radius.card",
                    "kind": "radius",
                    "value": 8,
                    "alias": null
                },
                {
                    "id": "tok-type",
                    "name": "type.title",
                    "kind": "typography",
                    "value": { "font_family": "Inter", "font_size": 20, "line_height": 28, "font_weight": 600 },
                    "alias": null
                }
            ],
            "components": []
        });

        let light_session = ProjectionSession::open_profile(
            &doc.to_string(),
            120.0,
            80.0,
            ProjectionProfile::Shapes,
        )
        .unwrap();
        let light_rgba = light_session.rgba().unwrap();
        // Pixel (60, 3) gets the light surface color; the radius token leaves the corner empty.
        let idx = (3 * 120 + 60) * 4;
        assert_eq!(&light_rgba[idx..idx + 4], &[240, 240, 245, 255]);
        assert_eq!(light_rgba[3], 0);
        assert_eq!(light_session.scene().unwrap().diagnostics, vec![]);

        doc["manifest"]["artwork_theme"] = serde_json::json!("dark");
        let dark_session = ProjectionSession::open_profile(
            &doc.to_string(),
            120.0,
            80.0,
            ProjectionProfile::Shapes,
        )
        .unwrap();
        let dark_rgba = dark_session.rgba().unwrap();
        assert_eq!(&dark_rgba[idx..idx + 4], &[24, 27, 37, 255]);
    }

    /// A page with a frame that cuts off the layer in it, a rectangle and a chip of a component.
    /// `round` is what makes a layer round.
    fn round_document(round: &Value) -> Value {
        let node = |id: &str,
                    kind: &str,
                    parent: Value,
                    children: Value,
                    at: [f32; 4],
                    extra: Value| {
            let mut node = serde_json::json!({
                "id": id, "kind": kind, "name": id, "parent_id": parent, "children": children,
                "visible": true, "locked": false,
                "geometry": {"x": at[0], "y": at[1], "width": at[2], "height": at[3], "rotation": 0.0},
                "layout": "none", "size_mode": ["fixed", "fixed"],
                "min": [0.0, 0.0], "max": [10000.0, 10000.0], "paint": "none",
                "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
            });
            for (key, value) in extra.as_object().unwrap() {
                node[key] = value.clone();
            }
            node
        };
        let filled = |r: u8, with: &Value| {
            let mut extra =
                serde_json::json!({"paint": {"solid": {"r": r, "g": 40, "b": 90, "a": 255}}});
            for (key, value) in with.as_object().unwrap() {
                extra[key] = value.clone();
            }
            extra
        };
        let (top, plain) = (Value::Null, serde_json::json!({}));
        let none = serde_json::json!([]);
        let chip = serde_json::json!({"component_ref": "chip"});
        let page = [
            node(
                "frame",
                "frame",
                top.clone(),
                serde_json::json!(["inside"]),
                [4.0, 4.0, 60.0, 50.0],
                round.clone(),
            ),
            node(
                "inside",
                "rect",
                "frame".into(),
                none.clone(),
                [0.0, 0.0, 60.0, 50.0],
                filled(200, &plain),
            ),
            node(
                "box",
                "rect",
                top.clone(),
                none.clone(),
                [70.0, 4.0, 40.0, 50.0],
                filled(20, round),
            ),
            node(
                "use",
                "instance",
                top.clone(),
                none.clone(),
                [4.0, 60.0, 100.0, 40.0],
                chip,
            ),
        ];
        let template = [
            node(
                "chip-root",
                "frame",
                top,
                serde_json::json!(["dot"]),
                [0.0, 0.0, 100.0, 40.0],
                filled(120, round),
            ),
            node(
                "dot",
                "rect",
                "chip-root".into(),
                none,
                [50.0, 4.0, 44.0, 32.0],
                filled(240, round),
            ),
        ];
        serde_json::json!({
            "manifest": {
                "format_version": 1, "document_id": "corners", "project_id": "p", "title": "Corners",
                "created_at": "0", "updated_at": "0", "active_branch": null, "revision": 1,
                "pages": [{"id": "page", "name": "Page", "ordered_root_ids": ["frame", "box", "use"], "nodes": page}]
            },
            "tokens": [
                {"id": "round", "name": "Round", "kind": "radius", "value": 14, "alias": null},
                {"id": "sharp", "name": "Sharp", "kind": "radius", "value": 0, "alias": null}
            ],
            "components": [{
                "id": "chip", "name": "Chip", "root_node_id": "chip-root", "nodes": template,
                "overrides_whitelist": []
            }]
        })
    }

    #[test]
    fn a_radius_token_is_drawn_like_the_same_corners_of_the_layer() {
        let picture = |round: Value| {
            let session = ProjectionSession::open_profile(
                &round_document(&round).to_string(),
                120.0,
                104.0,
                ProjectionProfile::Shapes,
            )
            .unwrap();
            assert_eq!(session.scene().unwrap().diagnostics, vec![]);
            session.rgba().unwrap().to_vec()
        };
        let corners = |radius: f32, smooth: f32| serde_json::json!({"corners": {"radii": [radius, radius, radius, radius], "smooth": smooth, "proportion_lock": false}});
        let round = serde_json::json!({"radius": "round"});
        let sharp = picture(serde_json::json!({}));
        let own = picture(serde_json::json!({"surface": corners(14.0, 0.0)}));
        assert_ne!(own, sharp);
        assert!(picture(serde_json::json!({"token_bindings": round})) == own);
        // The token goes before the layer's own radius and keeps its smoothing, also a token of 0.
        let smooth = picture(serde_json::json!({"surface": corners(14.0, 0.6)}));
        assert_ne!(smooth, own);
        let both = |token: &str| {
            picture(
                serde_json::json!({"surface": corners(3.0, 0.6), "token_bindings": {"radius": token}}),
            )
        };
        assert!(both("round") == smooth);
        assert!(both("sharp") == sharp);
    }

    #[test]
    fn shape_profile_projects_component_instances_variants_overrides_and_hit_testing() {
        let mut doc = serde_json::json!({
            "manifest": {
                "format_version": 1,
                "document_id": "doc-inst-render",
                "project_id": "proj-inst-render",
                "title": "Instance Render",
                "created_at": "0",
                "updated_at": "0",
                "artwork_theme": "light",
                "pages": [{
                    "id": "page-1",
                    "name": "Page 1",
                    "nodes": [
                        {
                            "id": "inst-primary",
                            "kind": "instance",
                            "name": "Primary Button",
                            "parent_id": null,
                            "children": [],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 10.0, "y": 10.0, "width": 100.0, "height": 40.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": "none",
                            "asset_ref": null,
                            "component_ref": "comp-btn",
                            "overrides": {},
                            "semantic_role": null,
                            "variant": { "tone": "primary" }
                        },
                        {
                            "id": "inst-override",
                            "kind": "instance",
                            "name": "Overridden Button",
                            "parent_id": null,
                            "children": [],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 10.0, "y": 60.0, "width": 100.0, "height": 40.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": "none",
                            "asset_ref": null,
                            "component_ref": "comp-btn",
                            "overrides": {
                                "paint": { "solid": { "r": 220, "g": 38, "b": 38, "a": 255 } }
                            },
                            "semantic_role": null,
                            "variant": { "tone": "secondary" }
                        }
                    ],
                    "ordered_root_ids": ["inst-primary", "inst-override"]
                }],
                "active_branch": null,
                "revision": 1
            },
            "tokens": [
                {
                    "id": "tok-btn",
                    "name": "btn.bg",
                    "kind": "color",
                    "value": { "r": 88, "g": 73, "b": 213, "a": 255 },
                    "alias": null,
                    "modes": {
                        "light": { "r": 88, "g": 73, "b": 213, "a": 255 },
                        "dark": { "r": 30, "g": 41, "b": 59, "a": 255 }
                    }
                }
            ],
            "components": [
                {
                    "id": "comp-btn",
                    "name": "Button",
                    "group": "Actions",
                    "root_node_id": "btn-root",
                    "nodes": [
                        {
                            "id": "btn-root",
                            "kind": "frame",
                            "name": "Button Root",
                            "parent_id": null,
                            "children": ["btn-dot"],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 0.0, "y": 0.0, "width": 100.0, "height": 40.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": { "solid": { "r": 88, "g": 73, "b": 213, "a": 255 } },
                            "asset_ref": null,
                            "component_ref": null,
                            "overrides": {},
                            "semantic_role": null,
                            "token_bindings": { "fill": "tok-btn" }
                        },
                        {
                            "id": "btn-dot",
                            "kind": "rect",
                            "name": "Dot",
                            "parent_id": "btn-root",
                            "children": [],
                            "visible": true,
                            "locked": false,
                            "geometry": { "x": 4.0, "y": 4.0, "width": 8.0, "height": 8.0, "rotation": 0.0 },
                            "layout": "none",
                            "size_mode": ["fixed", "fixed"],
                            "min": [0.0, 0.0],
                            "max": [10000.0, 10000.0],
                            "paint": { "solid": { "r": 255, "g": 255, "b": 255, "a": 255 } },
                            "asset_ref": null,
                            "component_ref": null,
                            "overrides": {},
                            "semantic_role": null
                        }
                    ],
                    "overrides_whitelist": ["paint"],
                    "variant_axes": [
                        { "name": "tone", "values": ["primary", "secondary"], "default_value": "primary" }
                    ],
                    "variants": [
                        { "combination": { "tone": "primary" }, "properties": {} },
                        {
                            "combination": { "tone": "secondary" },
                            "properties": { "paint": { "solid": { "r": 100, "g": 116, "b": 139, "a": 255 } } }
                        }
                    ]
                }
            ]
        });

        let session = ProjectionSession::open_profile(
            &doc.to_string(),
            160.0,
            120.0,
            ProjectionProfile::Shapes,
        )
        .unwrap();
        let scene = session.scene().unwrap();
        assert!(scene.diagnostics.is_empty(), "{:?}", scene.diagnostics);
        assert_eq!(
            session
                .hit_test(50.0, 25.0)
                .unwrap()
                .as_ref()
                .map(Id::as_str),
            Some("inst-primary")
        );
        assert_eq!(
            session
                .hit_test(50.0, 75.0)
                .unwrap()
                .as_ref()
                .map(Id::as_str),
            Some("inst-override")
        );

        let rgba = session.rgba().unwrap();
        // Pixel (50, 25) inside inst-primary gets light token (88, 73, 213, 255)
        let p_idx = (25 * 160 + 50) * 4;
        assert_eq!(&rgba[p_idx..p_idx + 4], &[88, 73, 213, 255]);
        // Pixel (50, 75) inside inst-override keeps overridden paint (220, 38, 38, 255)
        let o_idx = (75 * 160 + 50) * 4;
        assert_eq!(&rgba[o_idx..o_idx + 4], &[220, 38, 38, 255]);

        // Switching to dark artwork theme updates inst-primary while inst-override stays red
        doc["manifest"]["artwork_theme"] = serde_json::json!("dark");
        let dark_session = ProjectionSession::open_profile(
            &doc.to_string(),
            160.0,
            120.0,
            ProjectionProfile::Shapes,
        )
        .unwrap();
        let dark_rgba = dark_session.rgba().unwrap();
        assert_eq!(&dark_rgba[p_idx..p_idx + 4], &[30, 41, 59, 255]);
        assert_eq!(&dark_rgba[o_idx..o_idx + 4], &[220, 38, 38, 255]);
    }

    #[test]
    fn projection_supports_wrap_and_grid_across_four_widths_with_tokens_and_hittest() {
        let rect_json = |id: &str, parent: &str, w: f32, h: f32, r: u8, g: u8, b: u8| {
            serde_json::json!({
                "id": id,
                "kind": "rect",
                "name": id,
                "parent_id": parent,
                "children": [],
                "visible": true,
                "locked": false,
                "geometry": { "x": 0.0, "y": 0.0, "width": w, "height": h, "rotation": 0.0 },
                "layout": "none",
                "size_mode": ["fixed", "fixed"],
                "min": [0.0, 0.0],
                "max": [10000.0, 10000.0],
                "paint": { "solid": { "r": r, "g": g, "b": b, "a": 255 } },
                "asset_ref": null,
                "component_ref": null,
                "overrides": {},
                "semantic_role": null
            })
        };
        let nodes = vec![
            serde_json::json!({
                "id": "root",
                "kind": "frame",
                "name": "Root",
                "parent_id": null,
                "children": ["wrap-box", "grid-box"],
                "visible": true,
                "locked": false,
                "geometry": { "x": 0.0, "y": 0.0, "width": 320.0, "height": 400.0, "rotation": 0.0 },
                "layout": { "column": { "gap": 12.0, "padding": { "top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0 }, "align": "start" } },
                "size_mode": ["fill", "hug"],
                "min": [0.0, 0.0],
                "max": [10000.0, 10000.0],
                "paint": { "solid": { "r": 255, "g": 255, "b": 255, "a": 255 } },
                "asset_ref": null,
                "component_ref": null,
                "overrides": {},
                "semantic_role": null
            }),
            serde_json::json!({
                "id": "wrap-box",
                "kind": "frame",
                "name": "WrapBox",
                "parent_id": "root",
                "children": ["w1", "w2", "w3"],
                "visible": true,
                "locked": false,
                "geometry": { "x": 0.0, "y": 0.0, "width": 320.0, "height": 40.0, "rotation": 0.0 },
                "layout": { "wrap": { "gap": 4.0, "row_gap": 10.0, "padding": { "top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0 }, "align": "start" } },
                "size_mode": ["fill", "hug"],
                "min": [0.0, 0.0],
                "max": [10000.0, 10000.0],
                "paint": { "solid": { "r": 240, "g": 240, "b": 245, "a": 255 } },
                "asset_ref": null,
                "component_ref": null,
                "overrides": {},
                "semantic_role": null,
                "token_bindings": { "gap": "tok-gap" }
            }),
            rect_json("w1", "wrap-box", 180.0, 20.0, 37, 99, 235),
            rect_json("w2", "wrap-box", 180.0, 20.0, 16, 185, 129),
            rect_json("w3", "wrap-box", 180.0, 20.0, 245, 158, 11),
            serde_json::json!({
                "id": "grid-box",
                "kind": "frame",
                "name": "GridBox",
                "parent_id": "root",
                "children": ["g1", "g2", "g3"],
                "visible": true,
                "locked": false,
                "geometry": { "x": 0.0, "y": 0.0, "width": 320.0, "height": 80.0, "rotation": 0.0 },
                "layout": { "grid": { "columns": 2, "gap": 16.0, "row_gap": 8.0, "padding": { "top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0 }, "align": "justify" } },
                "size_mode": ["fill", "hug"],
                "min": [0.0, 0.0],
                "max": [10000.0, 10000.0],
                "paint": { "solid": { "r": 235, "g": 240, "b": 250, "a": 255 } },
                "asset_ref": null,
                "component_ref": null,
                "overrides": {},
                "semantic_role": null
            }),
            rect_json("g1", "grid-box", 40.0, 24.0, 99, 102, 241),
            rect_json("g2", "grid-box", 40.0, 24.0, 236, 72, 153),
            rect_json("g3", "grid-box", 40.0, 24.0, 20, 184, 166),
        ];
        let doc = serde_json::json!({
            "manifest": {
                "format_version": 1,
                "document_id": "wrap-grid-doc",
                "project_id": "wrap-grid-proj",
                "title": "Wrap Grid Projection",
                "created_at": "2026-12-18T00:00:00Z",
                "updated_at": "2026-12-18T00:00:00Z",
                "active_branch": null,
                "revision": 1,
                "pages": [
                    {
                        "id": "p1",
                        "name": "Main",
                        "ordered_root_ids": ["root"],
                        "nodes": nodes
                    }
                ]
            },
            "tokens": [
                {
                    "id": "tok-gap",
                    "name": "Wrap Gap",
                    "kind": "spacing",
                    "value": 20.0,
                    "alias": null
                }
            ],
            "components": []
        });

        let json_str = doc.to_string();
        let mut rect_doc_val = doc.clone();
        rect_doc_val["tokens"] = serde_json::json!([]);
        rect_doc_val["manifest"]["pages"][0]["nodes"][1]
            .as_object_mut()
            .unwrap()
            .remove("token_bindings");
        let parsed_rect_doc = from_json(&rect_doc_val.to_string()).unwrap();
        let rect_session = ProjectionSession::open(&parsed_rect_doc, 390.0, 400.0).unwrap();
        let rect_scene = rect_session.scene().unwrap();
        assert!(
            rect_scene.diagnostics.is_empty(),
            "rect diagnostics: {:?}",
            rect_scene.diagnostics
        );
        assert!(rect_scene.nodes.iter().all(|n| n.painted));

        let mut wrap_heights = Vec::new();
        for width in [320.0_f32, 390.0, 768.0, 1440.0] {
            let session =
                ProjectionSession::open_profile(&json_str, width, 400.0, ProjectionProfile::Shapes)
                    .unwrap();
            let scene = session.scene().unwrap();
            assert!(scene.diagnostics.is_empty(), "{:?}", scene.diagnostics);
            assert!(scene.nodes.iter().all(|n| n.painted));
            let wrap_node = scene.nodes.iter().find(|n| n.id == "wrap-box").unwrap();
            wrap_heights.push(wrap_node.height.round() as i32);

            let g2 = scene.nodes.iter().find(|n| n.id == "g2").unwrap();
            let expected_track = (width - 16.0) / 2.0;
            assert!((g2.width - expected_track).abs() < 0.01);
            assert_eq!(
                session
                    .hit_test(g2.x + 10.0, g2.y + 10.0)
                    .unwrap()
                    .as_ref()
                    .map(Id::as_str),
                Some("g2")
            );
        }
        // tok-gap resolves to 20px: at 320 (3 lines = 80), at 390 (180+20+180=380 <= 390 -> 2 lines = 50), at 768 & 1440 (1 line = 20)
        assert_eq!(wrap_heights, vec![80, 50, 20, 20]);
    }

    #[test]
    fn pf09_session_patch_reuses_text_cache_and_load_font_invalidates() {
        let mut fixture_val: Value = serde_json::from_str(TEXT_FIXTURE).unwrap();
        let nodes = fixture_val["manifest"]["pages"][0]["nodes"]
            .as_array_mut()
            .unwrap();
        for node in nodes.iter_mut() {
            if node["id"] == "letter" {
                node["size_mode"] = serde_json::json!(["hug", "hug"]);
            }
        }
        let mut session = ProjectionSession::open_frame(
            &fixture_val.to_string(),
            96.0,
            64.0,
            ProjectionProfile::Shapes,
            true,
        )
        .unwrap();
        let rev = session.scene().unwrap().revision;
        let initial_stats = session.text_cache_stats();
        assert_eq!(initial_stats.shape_misses, 1);
        assert!(initial_stats.measure_misses >= 1);

        // Patching an unrelated rect node reuses the cached text measure + shaping entry.
        session
            .patch(
                rev,
                rev + 1,
                96.0,
                64.0,
                ProjectionProfile::Shapes,
                &[NodeChange {
                    id: "decoy".to_string(),
                    fields: serde_json::json!({ "visible": false })
                        .as_object()
                        .unwrap()
                        .clone(),
                }],
            )
            .unwrap();
        let after_patch = session.text_cache_stats();
        assert!(after_patch.measure_hits >= 1);
        assert!(after_patch.shape_hits >= 1);

        let before_rgba = session.rgba().unwrap().to_vec();
        let misses_before_reload = after_patch.measure_misses;
        // Loading a new font face for PINNED_FONT_ID invalidates cached text metrics/contours.
        session.load_font(
            lh_text::PINNED_FONT_ID,
            lh_text::pinned_arabic_font_face(),
            lh_text::PINNED_ARABIC_FONT_BYTES.to_vec(),
        );
        session
            .patch(
                rev + 1,
                rev + 2,
                96.0,
                64.0,
                ProjectionProfile::Shapes,
                &[NodeChange {
                    id: "decoy".to_string(),
                    fields: serde_json::json!({ "visible": true })
                        .as_object()
                        .unwrap()
                        .clone(),
                }],
            )
            .unwrap();
        let after_font_load = session.text_cache_stats();
        assert!(after_font_load.invalidations >= 2);
        assert!(after_font_load.measure_misses > misses_before_reload);
        assert!(after_font_load.shape_misses >= 2);
        assert_ne!(session.rgba().unwrap(), before_rgba.as_slice());
    }

    #[test]
    fn pf10_session_exposes_geometry_cache_and_clip_inheritance_preserves_paths() {
        let mut session = ProjectionSession::open_frame(
            TEXT_FIXTURE,
            96.0,
            64.0,
            ProjectionProfile::Shapes,
            true,
        )
        .unwrap();
        let initial = session.geometry_cache_stats();
        assert_eq!(
            initial.max_entries,
            lh_render::DEFAULT_GEOMETRY_CACHE_CAPACITY
        );

        session.dispose();
        assert_eq!(session.geometry_cache_stats().entries, 0);
    }
}

#[cfg(test)]
mod d05_region_tests {
    //! D05: a render region rasterizes a window of the world, far beyond the 4096 px surface.
    use super::*;

    const FIXTURE: &str = include_str!("../fixtures/m1-04-rects.json");
    const LAYOUT: (f32, f32) = (160.0, 120.0);

    fn node(
        id: &str,
        parent: Option<&str>,
        children: &[&str],
        g: (f32, f32, f32, f32),
        rgb: [u8; 3],
    ) -> Value {
        serde_json::json!({
            "id": id, "kind": if parent.is_some() { "rect" } else { "frame" }, "name": id,
            "parent_id": parent, "children": children, "visible": true, "locked": false,
            "geometry": {"x": g.0, "y": g.1, "width": g.2, "height": g.3, "rotation": 0.0},
            "min": [0.0, 0.0], "max": [100000.0, 100000.0],
            "layout": "none", "size_mode": ["fixed", "fixed"],
            "paint": {"solid": {"r": rgb[0], "g": rgb[1], "b": rgb[2], "a": 255}},
            "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
        })
    }

    /// A red root frame with a blue child at `(x, y)`; the child sits 10,10 inside the parent.
    fn doc(x: f32, y: f32) -> String {
        let mut value: Value = serde_json::from_str(FIXTURE).unwrap();
        value["manifest"]["pages"][0]["nodes"] = Value::Array(vec![
            node("far", None, &["kid"], (x, y, 100.0, 60.0), [200, 30, 30]),
            node(
                "kid",
                Some("far"),
                &[],
                (10.0, 10.0, 20.0, 20.0),
                [30, 30, 200],
            ),
        ]);
        value["manifest"]["pages"][0]["ordered_root_ids"] = serde_json::json!(["far"]);
        value.to_string()
    }

    fn region(x: f32, y: f32, w: f32, h: f32) -> RenderRegion {
        RenderRegion::new(x, y, w, h).unwrap()
    }

    fn open(json: &str, region: Option<RenderRegion>) -> ProjectionSession {
        ProjectionSession::open_region(
            json,
            LAYOUT.0,
            LAYOUT.1,
            ProjectionProfile::Rectangles,
            region,
        )
        .expect("projects")
    }

    fn px(session: &ProjectionSession, x: usize, y: usize) -> [u8; 4] {
        let w = session.scene().unwrap().width as usize;
        let i = (y * w + x) * 4;
        let b = session.rgba().unwrap();
        [b[i], b[i + 1], b[i + 2], b[i + 3]]
    }

    #[test]
    fn far_frame_paints_the_same_pixels_as_the_frame_moved_into_the_window() {
        // Frame at world x=20000. Window origin 19950,-20 => frame lands at 50,20 in the raster.
        let far = open(
            &doc(20000.0, 0.0),
            Some(region(19950.0, -20.0, 300.0, 200.0)),
        );
        let near = open(&doc(50.0, 20.0), Some(region(0.0, 0.0, 300.0, 200.0)));
        assert_eq!(far.rgba().unwrap(), near.rgba().unwrap());
        assert_eq!(px(&far, 120, 60), [200, 30, 30, 255]);
        assert_eq!(px(&far, 65, 35), [30, 30, 200, 255]); // nested child, parent-relative
        assert_eq!(px(&far, 10, 10), [0, 0, 0, 0]); // outside the frame stays transparent
    }

    #[test]
    fn negative_origin_frame_paints() {
        let neg = open(
            &doc(-100.0, -50.0),
            Some(region(-120.0, -60.0, 300.0, 200.0)),
        );
        let near = open(&doc(20.0, 10.0), Some(region(0.0, 0.0, 300.0, 200.0)));
        assert_eq!(neg.rgba().unwrap(), near.rgba().unwrap());
        assert_eq!(px(&neg, 100, 50), [200, 30, 30, 255]);
    }

    #[test]
    fn window_beyond_the_frame_is_empty_and_the_frame_is_not_painted() {
        let session = open(&doc(20000.0, 0.0), Some(region(0.0, 0.0, 300.0, 200.0)));
        assert!(session.rgba().unwrap().iter().all(|b| *b == 0));
        // The scene still knows about it, in world coordinates.
        let scene = session.scene().unwrap();
        let far = scene.nodes.iter().find(|n| n.id == "far").unwrap();
        assert_eq!(
            (far.x, far.y, far.width, far.height),
            (20000.0, 0.0, 100.0, 60.0)
        );
    }

    #[test]
    fn scene_keeps_world_boxes_and_region_size() {
        let session = open(
            &doc(20000.0, 40.0),
            Some(region(19950.0, 0.0, 300.0, 200.0)),
        );
        let scene = session.scene().unwrap();
        assert_eq!((scene.width, scene.height), (300, 200));
        let kid = scene.nodes.iter().find(|n| n.id == "kid").unwrap();
        assert_eq!((kid.x, kid.y), (20010.0, 50.0));
        assert_eq!(
            session.rgba().unwrap().len(),
            300 * 200 * 4,
            "raster is the region, not the layout viewport"
        );
    }

    #[test]
    fn hit_test_takes_world_coordinates() {
        let session = open(
            &doc(20000.0, 40.0),
            Some(region(19950.0, 0.0, 300.0, 200.0)),
        );
        assert_eq!(
            session
                .hit_test(20060.0, 80.0)
                .unwrap()
                .as_ref()
                .map(Id::as_str),
            Some("far")
        );
        assert_eq!(
            session
                .hit_test(20015.0, 55.0)
                .unwrap()
                .as_ref()
                .map(Id::as_str),
            Some("kid")
        );
        assert!(session.hit_test(60.0, 80.0).unwrap().is_none());
    }

    #[test]
    fn region_none_is_the_unchanged_projection() {
        let json = doc(12.0, 8.0);
        let plain =
            ProjectionSession::open_profile(&json, 160.0, 120.0, ProjectionProfile::Rectangles)
                .unwrap();
        let none = open(&json, None);
        assert_eq!(plain.rgba().unwrap(), none.rgba().unwrap());
        assert_eq!(plain.scene().unwrap(), none.scene().unwrap());
    }

    #[test]
    fn region_crop_equals_the_matching_crop_of_the_full_raster() {
        let json = doc(40.0, 30.0);
        let full = open(&json, None); // 160x120 raster
        let crop = open(&json, Some(region(30.0, 20.0, 80.0, 60.0)));
        for y in 0..60 {
            for x in 0..80 {
                assert_eq!(px(&crop, x, y), px(&full, x + 30, y + 20), "pixel {x},{y}");
            }
        }
    }

    #[test]
    fn invalid_regions_are_rejected_with_a_clear_error() {
        for (x, y, w, h, needle) in [
            (0.0, 0.0, 0.0, 10.0, "size"),
            (0.0, 0.0, 4097.0, 10.0, "size"),
            (0.0, 0.0, 10.0, 4097.0, "size"),
            (0.5, 0.0, 10.0, 10.0, "fractional"),
            (0.0, 0.0, 10.5, 10.0, "fractional"),
            (f32::NAN, 0.0, 10.0, 10.0, "non-finite"),
            (0.0, f32::INFINITY, 10.0, 10.0, "non-finite"),
            (2_000_000.0, 0.0, 10.0, 10.0, "origin"),
        ] {
            let err = RenderRegion::new(x, y, w, h).unwrap_err().to_string();
            assert!(err.contains(needle), "{err} should mention {needle}");
        }
        // The largest legal window and a legal far/negative origin are accepted.
        RenderRegion::new(-1_000_000.0, 999_999.0, 4096.0, 4096.0).unwrap();
    }

    #[test]
    fn frame_path_region_matches_the_png_path_without_encoding_a_png() {
        let json = doc(20000.0, 40.0);
        let r = region(19950.0, 0.0, 300.0, 200.0);
        let full = open(&json, Some(r));
        let frame = ProjectionSession::open_frame_region(
            &json,
            LAYOUT.0,
            LAYOUT.1,
            ProjectionProfile::Rectangles,
            true,
            Some(r),
        )
        .unwrap();
        assert_eq!(full.rgba().unwrap(), frame.rgba().unwrap());
        assert!(
            frame.png().unwrap().is_empty(),
            "frame path never encodes a PNG"
        );
        assert_eq!(full.scene().unwrap(), frame.scene().unwrap());
        assert_eq!(
            frame
                .hit_test(20060.0, 80.0)
                .unwrap()
                .as_ref()
                .map(Id::as_str),
            Some("far")
        );
    }

    #[test]
    fn layout_viewport_keeps_its_own_limit_with_a_region() {
        let err = ProjectionSession::open_region(
            &doc(0.0, 0.0),
            5000.0,
            120.0,
            ProjectionProfile::Rectangles,
            Some(region(0.0, 0.0, 100.0, 100.0)),
        )
        .unwrap_err();
        assert!(matches!(err, AdapterError::InvalidViewport(_)));
    }

    #[test]
    fn a_region_session_is_patched_in_place_and_keeps_the_canonical_document() {
        // D07 lifted the D05 limit: a region session takes patches (see d07_patch_tests for the
        // pixel proof). The retained document stays canonical (world coordinates).
        let json = doc(20000.0, 0.0);
        let mut session = open(&json, Some(region(19950.0, 0.0, 300.0, 200.0)));
        let revision = session.document().unwrap().manifest.revision;
        let change = NodeChange {
            id: "far".to_string(),
            fields: serde_json::from_value(serde_json::json!({
                "geometry": {"x": 20010.0, "y": 0.0, "width": 100.0, "height": 60.0, "rotation": 0.0}
            }))
            .unwrap(),
        };
        session
            .patch(
                revision,
                revision + 1,
                160.0,
                120.0,
                ProjectionProfile::Rectangles,
                &[change],
            )
            .expect("a region session can be patched");
        let kept = session.document().unwrap();
        assert_eq!(kept.manifest.revision, revision + 1);
        assert_eq!(kept.manifest.pages[0].nodes[0].geometry.x, 20010.0);
        assert_eq!(
            session.scene().unwrap().width,
            300,
            "still the region raster"
        );
    }

    #[test]
    fn unshift_moves_boxes_and_hit_shapes_back_to_world() {
        let mut nodes = vec![SceneNode {
            links: Vec::new(),
            slots: Vec::new(),
            inner_links: Vec::new(),
            path: None,
            spill: Some(SceneBox {
                x: 1.0,
                y: 2.0,
                width: 9.0,
                height: 9.0,
            }),
            id: "p".into(),
            kind: "vector".into(),
            x: 1.0,
            y: 2.0,
            width: 3.0,
            height: 4.0,
            rotation: 0.0,
            painted: true,
            hit: Some(SceneHit {
                regions: vec![vec![(0.0, 0.0), (1.0, 1.0)]],
                polys: vec![vec![(2.0, 2.0)]],
                discs: vec![(5.0, 6.0, 1.5)],
            }),
        }];
        unshift_scene_nodes(&mut nodes, 100.0, -10.0);
        let n = &nodes[0];
        assert_eq!((n.x, n.y, n.width, n.height), (101.0, -8.0, 3.0, 4.0));
        let hit = n.hit.as_ref().unwrap();
        assert_eq!(hit.regions[0], vec![(100.0, -10.0), (101.0, -9.0)]);
        assert_eq!(hit.polys[0], vec![(102.0, -8.0)]);
        assert_eq!(hit.discs[0], (105.0, -4.0, 1.5));
        let spill = n.spill.unwrap();
        assert_eq!((spill.x, spill.y, spill.width), (101.0, -8.0, 9.0));
    }
}

#[cfg(test)]
mod d07_patch_tests {
    //! D07: a patched session must show the same pixels, boxes and hit results as a session
    //! opened fresh on the patched document, for every kind of edit the canvas sends.
    use super::*;

    const FIXTURE: &str = include_str!("../fixtures/m1-04-rects.json");
    const LAYOUT: (f32, f32) = (200.0, 150.0);

    fn rect(id: &str, parent: Option<&str>, children: &[&str], g: [f32; 4], rgb: [u8; 3]) -> Value {
        serde_json::json!({
            "id": id, "kind": "rect", "name": id,
            "parent_id": parent, "children": children, "visible": true, "locked": false,
            "geometry": {"x": g[0], "y": g[1], "width": g[2], "height": g[3], "rotation": 0.0},
            "min": [0.0, 0.0], "max": [100000.0, 100000.0],
            "layout": "none", "size_mode": ["fixed", "fixed"],
            "paint": {"solid": {"r": rgb[0], "g": rgb[1], "b": rgb[2], "a": 255}},
            "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
        })
    }

    fn frame(id: &str, children: &[&str], g: [f32; 4], layout: Value) -> Value {
        let mut value = rect(id, None, children, g, [235, 235, 240]);
        value["kind"] = serde_json::json!("frame");
        value["layout"] = layout;
        value
    }

    fn document(nodes: Vec<Value>, roots: &[&str]) -> Value {
        let mut value: Value = serde_json::from_str(FIXTURE).unwrap();
        value["manifest"]["pages"][0]["nodes"] = Value::Array(nodes);
        value["manifest"]["pages"][0]["ordered_root_ids"] = serde_json::json!(roots);
        value
    }

    fn region(x: f32, y: f32, w: f32, h: f32) -> RenderRegion {
        RenderRegion::new(x, y, w, h).unwrap()
    }

    fn open(value: &Value, region: Option<RenderRegion>) -> ProjectionSession {
        ProjectionSession::open_frame_region(
            &value.to_string(),
            LAYOUT.0,
            LAYOUT.1,
            ProjectionProfile::Shapes,
            true,
            region,
        )
        .expect("projects")
    }

    /// Apply `edits` (`node id`, `field`, `value`) to a copy of `value` the way the patch does.
    fn edited(value: &Value, edits: &[(&str, &str, Value)], revision: u64) -> Value {
        let mut next = value.clone();
        next["manifest"]["revision"] = serde_json::json!(revision);
        for (id, field, new) in edits {
            let nodes = next["manifest"]["pages"][0]["nodes"]
                .as_array_mut()
                .unwrap();
            let node = nodes.iter_mut().find(|n| n["id"] == *id).unwrap();
            node[*field] = new.clone();
        }
        next
    }

    fn changes(edits: &[(&str, &str, Value)]) -> Vec<NodeChange> {
        edits
            .iter()
            .map(|(id, field, new)| NodeChange {
                id: (*id).to_string(),
                fields: serde_json::from_value(serde_json::json!({ *field: new })).unwrap(),
            })
            .collect()
    }

    fn geometry(x: f32, y: f32, w: f32, h: f32, rotation: f32) -> Value {
        serde_json::json!({"x": x, "y": y, "width": w, "height": h, "rotation": rotation})
    }

    /// Patch a session and compare it with a fresh open of the edited document. Returns the
    /// patch stats so a test can also say how much was redrawn.
    fn patch_equals_fresh(
        value: &Value,
        region: Option<RenderRegion>,
        edits: &[(&str, &str, Value)],
    ) -> FrameStats {
        let mut session = open(value, region);
        let base = session.document().unwrap().manifest.revision;
        session
            .patch(
                base,
                base + 1,
                LAYOUT.0,
                LAYOUT.1,
                ProjectionProfile::Shapes,
                &changes(edits),
            )
            .expect("patch applies");
        let patched_rgba = session.rgba().unwrap().to_vec();
        let patched_scene = session.scene().unwrap().clone();
        let stats = session.stats().clone();

        let fresh = open(&edited(value, edits, base + 1), region);
        let fresh_scene = fresh.scene().unwrap();
        assert_eq!(patched_scene.nodes, fresh_scene.nodes, "scene boxes");
        assert_eq!(
            patched_scene.layout_content_hash,
            fresh_scene.layout_content_hash
        );
        assert_eq!(
            (patched_scene.width, patched_scene.height),
            (fresh_scene.width, fresh_scene.height)
        );
        let differing = patched_rgba
            .chunks(4)
            .zip(fresh.rgba().unwrap().chunks(4))
            .position(|(a, b)| a != b);
        assert_eq!(
            differing, None,
            "patched pixels differ from a fresh render, first at pixel index {differing:?} (stats {stats:?})"
        );
        stats
    }

    #[test]
    fn moving_a_child_in_an_auto_layout_column_repaints_the_siblings_that_shift() {
        // A column frame stacks a, b, c. Making b taller moves c down: c is not in the change
        // list, only its box changes, and its old pixels must be cleared.
        let col = serde_json::json!({"column": {"gap": 4.0, "padding": {"top": 4.0, "right": 4.0, "bottom": 4.0, "left": 4.0}, "align": "start"}});
        let value = document(
            vec![
                frame("col", &["a", "b", "c"], [10.0, 10.0, 80.0, 130.0], col),
                rect("a", Some("col"), &[], [0.0, 0.0, 40.0, 20.0], [200, 30, 30]),
                rect("b", Some("col"), &[], [0.0, 0.0, 40.0, 20.0], [30, 200, 30]),
                rect("c", Some("col"), &[], [0.0, 0.0, 40.0, 20.0], [30, 30, 200]),
            ],
            &["col"],
        );
        let stats = patch_equals_fresh(
            &value,
            None,
            &[("b", "geometry", geometry(0.0, 0.0, 40.0, 50.0, 0.0))],
        );
        assert!(
            !stats.full_redraw,
            "a plain resize stays on the dirty-rect path"
        );
        assert!(stats.pixels_redrawn < u64::from(LAYOUT.0 as u32 * LAYOUT.1 as u32));
    }

    fn text(id: &str, parent: Option<&str>, g: [f32; 4], characters: &str, size: f32) -> Value {
        let mut value = rect(id, parent, &[], g, [20, 20, 20]);
        value["kind"] = serde_json::json!("text");
        value["text"] = text_body(characters, size);
        value
    }

    fn text_body(characters: &str, size: f32) -> Value {
        serde_json::json!({
            "characters": characters, "font_size": size, "font_id": lh_text::PINNED_FONT_ID})
    }

    #[test]
    fn typing_or_moving_text_redraws_its_box_and_not_the_page() {
        // PF04: a confirmed text drew the whole page again. Text is clipped to its box, so ink that
        // does not fit (long lines, a font larger than the box) leaves nothing outside it.
        let value = document(
            vec![
                rect("bg", None, &[], [0.0, 0.0, 200.0, 150.0], [250, 250, 250]),
                text("t", None, [20.4, 20.6, 60.0, 24.0], "Hello", 16.0),
                rect("over", None, &[], [50.0, 30.0, 40.0, 10.0], [200, 30, 30]),
            ],
            &["bg", "t", "over"],
        );
        let page = u64::from(LAYOUT.0 as u32 * LAYOUT.1 as u32);
        for (field, edit) in [
            ("text", text_body("Zażółć gęślą jaźń, a longer line", 16.0)),
            ("text", text_body("gjpqy\nÅÉ", 48.0)),
            ("text", text_body("", 16.0)),
            ("geometry", geometry(110.7, 90.2, 60.0, 24.0, 0.0)),
            ("visible", Value::Bool(false)),
        ] {
            let stats = patch_equals_fresh(&value, None, &[("t", field, edit)]);
            assert!(!stats.full_redraw, "{field}");
            assert!(
                stats.pixels_redrawn < page / 2,
                "{field}: {}",
                stats.pixels_redrawn
            );
        }
        // In a window of the page, too.
        let window = Some(region(30.0, 10.0, 200.0, 150.0));
        let edit = [("t", "text", text_body("Other", 18.0))];
        assert!(!patch_equals_fresh(&value, window, &edit).full_redraw);
        // A turned text is still drawn with the whole page.
        let turned = [("t", "geometry", geometry(20.0, 20.0, 60.0, 24.0, 30.0))];
        assert!(patch_equals_fresh(&value, None, &turned).full_redraw);
    }

    #[test]
    fn a_page_with_more_texts_than_the_cache_holds_shapes_only_the_edited_one() {
        // PF13: with 1,100 texts (the cache of `lh_text` holds 1,024) every edit shaped all of them.
        const TEXTS: usize = 1100;
        let mut nodes = vec![rect(
            "box",
            None,
            &[],
            [0.0, 0.0, 30.0, 30.0],
            [200, 30, 30],
        )];
        let mut roots = vec!["box".to_string()];
        for i in 0..TEXTS {
            let (x, y) = ((i % 20) as f32 * 9.5, (i / 20) as f32 * 2.7);
            let id = format!("t{i}");
            nodes.push(text(&id, None, [x, y, 24.0, 12.0], &format!("T{i}"), 9.0));
            roots.push(id);
        }
        let roots: Vec<&str> = roots.iter().map(String::as_str).collect();
        let value = document(nodes, &roots);
        let shaped = |edits: &[(&str, &str, Value)]| {
            // Every edit is also compared with a session that never saw the page before.
            patch_equals_fresh(&value, None, edits);
            let mut session = open(&value, None);
            let first = session.text_cache_stats();
            assert_eq!(first.shape_misses, TEXTS as u64);
            let base = session.scene().unwrap().revision;
            let shapes = ProjectionProfile::Shapes;
            session
                .patch(base, base + 1, LAYOUT.0, LAYOUT.1, shapes, &changes(edits))
                .unwrap();
            let after = session.text_cache_stats();
            assert_eq!(after.shape_entries, TEXTS);
            after.shape_misses - first.shape_misses
        };
        let moved = geometry(40.0, 40.0, 30.0, 30.0, 0.0);
        assert_eq!(shaped(&[("box", "geometry", moved)]), 0);
        assert_eq!(shaped(&[("t7", "text", text_body("Other", 9.0))]), 1);
        assert_eq!(shaped(&[("t7", "text", text_body("T7", 11.0))]), 1);
        let narrower = geometry(66.5, 0.0, 9.0, 12.0, 0.0);
        assert_eq!(shaped(&[("t7", "geometry", narrower)]), 1);
        let moved = geometry(66.5, 50.25, 24.0, 12.0, 0.0);
        assert_eq!(shaped(&[("t7", "geometry", moved)]), 1);
    }

    #[test]
    fn text_that_grows_in_a_column_repaints_the_layers_below_it() {
        let col = serde_json::json!({"column": {"gap": 4.0, "padding": {"top": 4.0, "right": 4.0, "bottom": 4.0, "left": 4.0}, "align": "start"}});
        let mut label = text("t", Some("col"), [0.0, 0.0, 60.0, 20.0], "One", 14.0);
        label["size_mode"] = serde_json::json!(["fixed", "hug"]);
        let value = document(
            vec![
                frame("col", &["t", "b"], [10.0, 10.0, 80.0, 130.0], col),
                label,
                rect("b", Some("col"), &[], [0.0, 0.0, 40.0, 20.0], [30, 200, 30]),
            ],
            &["col"],
        );
        let edit = [("t", "text", text_body("One two three four five", 14.0))];
        let stats = patch_equals_fresh(&value, None, &edit);
        assert!(!stats.full_redraw);
    }

    #[test]
    fn adding_and_removing_a_layer_redraws_only_its_place() {
        let mut page = frame(
            "page",
            &["a"],
            [0.0, 0.0, 200.0, 150.0],
            Value::from("none"),
        );
        let a = rect(
            "a",
            Some("page"),
            &[],
            [10.0, 10.0, 30.0, 30.0],
            [200, 30, 30],
        );
        let before = document(vec![page.clone(), a.clone()], &["page"]);
        page["children"] = serde_json::json!(["b", "a"]);
        let b = rect(
            "b",
            Some("page"),
            &[],
            [30.0, 30.0, 30.0, 30.0],
            [30, 30, 200],
        );
        let after = document(vec![page.clone(), a.clone(), b.clone()], &["page"]);
        page["children"] = serde_json::json!(["a", "b"]);
        let swapped = document(vec![page, a, b], &["page"]);
        let reopen = |session: ProjectionSession, value: &Value, width: f32| {
            let shapes = ProjectionProfile::Shapes;
            let next = session
                .reopen(&value.to_string(), width, LAYOUT.1, shapes, true, None)
                .unwrap();
            let fresh = ProjectionSession::open_frame_region(
                &value.to_string(),
                width,
                LAYOUT.1,
                shapes,
                true,
                None,
            )
            .unwrap();
            assert_eq!(next.rgba().unwrap(), fresh.rgba().unwrap());
            assert_eq!(next.stats().mode, "full");
            next
        };
        let added = reopen(open(&before, None), &after, LAYOUT.0);
        assert!(!added.stats().full_redraw);
        assert!(added.stats().pixels_redrawn < 1_500);
        let removed = reopen(added, &before, LAYOUT.0);
        assert!(!removed.stats().full_redraw);
        assert!(removed.stats().pixels_redrawn < 1_500);
        // Another order of the layers: the frame they are in is drawn again.
        let turned = reopen(reopen(removed, &after, LAYOUT.0), &swapped, LAYOUT.0);
        assert!(turned.stats().pixels_redrawn >= 200 * 150);
        // Another viewport, other tokens or a damaged document keep nothing.
        let wider = reopen(turned, &swapped, LAYOUT.0 + 10.0);
        assert!(wider.stats().full_redraw);
        let mut themed = swapped.clone();
        themed["manifest"]["artwork_theme"] = serde_json::json!("dark");
        assert!(reopen(wider, &themed, LAYOUT.0 + 10.0).stats().full_redraw);
        let shapes = ProjectionProfile::Shapes;
        let broken = open(&before, None).reopen("{}", LAYOUT.0, LAYOUT.1, shapes, true, None);
        assert!(broken.is_err());
    }

    #[test]
    fn fractional_edges_leave_no_stale_antialiased_pixel() {
        let value = document(
            vec![
                rect("bg", None, &[], [0.0, 0.0, 200.0, 150.0], [250, 250, 250]),
                rect("m", None, &[], [10.4, 10.4, 20.3, 20.3], [20, 20, 20]),
            ],
            &["bg", "m"],
        );
        patch_equals_fresh(
            &value,
            None,
            &[("m", "geometry", geometry(60.7, 33.2, 20.3, 20.3, 0.0))],
        );
        patch_equals_fresh(
            &value,
            None,
            &[("m", "geometry", geometry(10.4, 10.4, 7.6, 31.9, 0.0))],
        );
    }

    #[test]
    fn a_drop_shadow_is_cleared_when_its_node_moves_or_loses_the_shadow() {
        let mut node = rect("card", None, &[], [40.0, 40.0, 50.0, 40.0], [240, 240, 240]);
        node["surface"] = serde_json::json!({"shadows": [{
            "id": "sh", "visible": true, "kind": "outer", "blur": 6.0, "spread": 2.0,
            "offset_x": 4.0, "offset_y": 6.0, "color": {"r": 0, "g": 0, "b": 0, "a": 200}
        }]});
        let value = document(
            vec![
                rect("bg", None, &[], [0.0, 0.0, 200.0, 150.0], [250, 250, 250]),
                node,
            ],
            &["bg", "card"],
        );
        patch_equals_fresh(
            &value,
            None,
            &[("card", "geometry", geometry(120.0, 80.0, 50.0, 40.0, 0.0))],
        );
        patch_equals_fresh(&value, None, &[("card", "surface", Value::Null)]);
    }

    #[test]
    fn a_rotated_node_is_redrawn_in_full_rather_than_by_its_unrotated_box() {
        let value = document(
            vec![
                rect("bg", None, &[], [0.0, 0.0, 200.0, 150.0], [250, 250, 250]),
                rect("bar", None, &[], [60.0, 60.0, 80.0, 12.0], [20, 20, 20]),
            ],
            &["bg", "bar"],
        );
        let stats = patch_equals_fresh(
            &value,
            None,
            &[("bar", "geometry", geometry(60.0, 60.0, 80.0, 12.0, 40.0))],
        );
        assert!(stats.full_redraw, "rotation cannot be bounded by the box");
        patch_equals_fresh(
            &value,
            None,
            &[("bar", "geometry", geometry(70.0, 30.0, 80.0, 12.0, 0.0))],
        );
    }

    #[test]
    fn hiding_or_moving_a_parent_repaints_its_children_even_outside_its_box() {
        let value = document(
            vec![
                rect("bg", None, &[], [0.0, 0.0, 200.0, 150.0], [250, 250, 250]),
                rect("p", None, &["k"], [20.0, 20.0, 30.0, 30.0], [200, 30, 30]),
                // The child sticks out of the parent (no clipping in this projection).
                rect("k", Some("p"), &[], [40.0, 40.0, 30.0, 30.0], [30, 30, 200]),
            ],
            &["bg", "p"],
        );
        patch_equals_fresh(&value, None, &[("p", "visible", serde_json::json!(false))]);
        patch_equals_fresh(
            &value,
            None,
            &[("p", "geometry", geometry(100.0, 60.0, 30.0, 30.0, 0.0))],
        );
    }

    #[test]
    fn a_region_session_patch_matches_a_fresh_region_session() {
        // World content far from the origin; the window is 120x90 at 19950,-10.
        let value = document(
            vec![
                rect(
                    "bg",
                    None,
                    &[],
                    [19950.0, -10.0, 300.0, 200.0],
                    [250, 250, 250],
                ),
                rect("m", None, &[], [19960.0, 5.0, 20.0, 20.0], [20, 20, 20]),
            ],
            &["bg", "m"],
        );
        let window = Some(region(19950.0, -10.0, 120.0, 90.0));
        let stats = patch_equals_fresh(
            &value,
            window,
            &[("m", "geometry", geometry(20010.0, 40.0, 20.0, 20.0, 0.0))],
        );
        assert!(
            !stats.full_redraw,
            "dirty rects are translated into the window"
        );
        assert!(stats.pixels_redrawn < 120 * 90);
        // Moved out of the window and back: nothing visible to redraw, still equal.
        patch_equals_fresh(
            &value,
            window,
            &[("m", "geometry", geometry(30000.0, 5.0, 20.0, 20.0, 0.0))],
        );
    }

    #[test]
    fn an_empty_patch_keeps_the_pixels_and_touches_none() {
        let value = document(
            vec![rect(
                "a",
                None,
                &[],
                [10.0, 10.0, 30.0, 30.0],
                [200, 30, 30],
            )],
            &["a"],
        );
        let mut session = open(&value, None);
        let before = session.rgba().unwrap().to_vec();
        let base = session.document().unwrap().manifest.revision;
        session
            .patch(
                base,
                base + 1,
                LAYOUT.0,
                LAYOUT.1,
                ProjectionProfile::Shapes,
                &[],
            )
            .unwrap();
        assert_eq!(session.rgba().unwrap(), &before[..]);
        assert_eq!(session.stats().pixels_redrawn, 0);
        assert!(!session.stats().full_redraw);
        assert_eq!(session.scene().unwrap().revision, base + 1);
    }

    #[test]
    fn a_patch_on_a_session_that_was_never_rasterized_rasterizes_it() {
        let value = document(
            vec![rect(
                "a",
                None,
                &[],
                [10.0, 10.0, 30.0, 30.0],
                [200, 30, 30],
            )],
            &["a"],
        );
        let mut session = ProjectionSession::open_frame_region(
            &value.to_string(),
            LAYOUT.0,
            LAYOUT.1,
            ProjectionProfile::Shapes,
            false,
            None,
        )
        .unwrap();
        assert!(!session.is_rasterized());
        let base = session.document().unwrap().manifest.revision;
        session
            .patch(
                base,
                base + 1,
                LAYOUT.0,
                LAYOUT.1,
                ProjectionProfile::Shapes,
                &changes(&[("a", "geometry", geometry(50.0, 50.0, 30.0, 30.0, 0.0))]),
            )
            .unwrap();
        assert!(session.is_rasterized());
        assert!(session.stats().full_redraw);
        let fresh = open(
            &edited(
                &value,
                &[("a", "geometry", geometry(50.0, 50.0, 30.0, 30.0, 0.0))],
                base + 1,
            ),
            None,
        );
        assert_eq!(session.rgba().unwrap(), fresh.rgba().unwrap());
    }

    #[test]
    fn a_patch_whose_pixels_are_asked_for_later_draws_the_same_picture() {
        let boxes = [("a", 10.0), ("b", 80.0)]
            .map(|(id, x)| rect(id, None, &[], [x, 10.0, 30.0, 30.0], [200, 30, 30]));
        let value = document(boxes.to_vec(), &["a", "b"]);
        let moved = |x: f32| [("a", "geometry", geometry(x, 50.0, 30.0, 30.0, 0.0))];
        let mut at_once = open(&value, None);
        let mut in_two = open(&value, None);
        let base = at_once.document().unwrap().manifest.revision;
        let (w, h) = LAYOUT;
        let shapes = ProjectionProfile::Shapes;
        at_once
            .patch(base, base + 1, w, h, shapes, &changes(&moved(50.0)))
            .unwrap();
        in_two
            .patch_layout(base, base + 1, w, h, shapes, &changes(&moved(50.0)))
            .unwrap();
        assert!(!in_two.is_rasterized());
        assert!(in_two.rgba().unwrap().is_empty(), "no stale pixels");
        in_two.rasterize_pending();
        assert!(!in_two.stats().full_redraw);
        assert_eq!(in_two.stats(), at_once.stats());
        assert_eq!(in_two.rgba().unwrap(), at_once.rgba().unwrap());

        // A second patch before the pixels were asked for draws everything.
        in_two
            .patch_layout(base + 1, base + 2, w, h, shapes, &changes(&moved(70.0)))
            .unwrap();
        in_two
            .patch(base + 2, base + 3, w, h, shapes, &changes(&moved(90.0)))
            .unwrap();
        assert!(in_two.stats().full_redraw);
        let fresh = open(&edited(&value, &moved(90.0), base + 3), None);
        assert_eq!(in_two.rgba().unwrap(), fresh.rgba().unwrap());
    }

    #[test]
    fn hit_test_after_a_patch_answers_for_the_patched_session() {
        let value = document(
            vec![
                rect("bg", None, &[], [0.0, 0.0, 200.0, 150.0], [250, 250, 250]),
                rect("m", None, &[], [10.0, 10.0, 30.0, 30.0], [20, 20, 20]),
            ],
            &["bg", "m"],
        );
        let mut session = open(&value, None);
        let base = session.document().unwrap().manifest.revision;
        session
            .patch(
                base,
                base + 1,
                LAYOUT.0,
                LAYOUT.1,
                ProjectionProfile::Shapes,
                &changes(&[("m", "geometry", geometry(100.0, 80.0, 30.0, 30.0, 0.0))]),
            )
            .unwrap();
        assert_eq!(
            session
                .hit_test(20.0, 20.0)
                .unwrap()
                .map(|id| id.as_str().to_string()),
            Some("bg".to_string())
        );
        assert_eq!(
            session
                .hit_test(110.0, 90.0)
                .unwrap()
                .map(|id| id.as_str().to_string()),
            Some("m".to_string())
        );
    }

    #[test]
    fn a_removed_field_sent_as_null_clears_it() {
        let mut node = rect("card", None, &[], [40.0, 40.0, 50.0, 40.0], [240, 240, 240]);
        node["surface"] = serde_json::json!({"corners": {"radii": [12.0, 12.0, 12.0, 12.0], "smooth": 0.0, "proportion_lock": false}});
        let value = document(
            vec![
                rect("bg", None, &[], [0.0, 0.0, 200.0, 150.0], [30, 30, 30]),
                node,
            ],
            &["bg", "card"],
        );
        patch_equals_fresh(&value, None, &[("card", "surface", Value::Null)]);
    }
    fn d11_row(hidden_middle: bool) -> Value {
        let row = serde_json::json!({"row": {
            "gap": 8.0, "align": "start",
            "padding": {"top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0}}});
        let mut f = frame("f", &["a", "b", "c"], [0.0, 0.0, 300.0, 60.0], row);
        f["size_mode"] = serde_json::json!(["fixed", "fixed"]);
        let mut b = rect("b", Some("f"), &[], [0.0, 0.0, 60.0, 30.0], [0, 200, 0]);
        b["visible"] = serde_json::json!(!hidden_middle);
        document(
            vec![
                f,
                rect("a", Some("f"), &[], [0.0, 0.0, 40.0, 30.0], [200, 0, 0]),
                b,
                rect("c", Some("f"), &[], [0.0, 0.0, 50.0, 30.0], [0, 0, 200]),
            ],
            &["f"],
        )
    }

    fn px(session: &ProjectionSession, x: usize, y: usize) -> [u8; 4] {
        let w = session.scene().unwrap().width as usize;
        let i = (y * w + x) * 4;
        let b = session.rgba().unwrap();
        [b[i], b[i + 1], b[i + 2], b[i + 3]]
    }

    fn d11_x(session: &ProjectionSession, id: &str) -> f32 {
        session
            .scene()
            .unwrap()
            .nodes
            .iter()
            .find(|n| n.id == id)
            .unwrap()
            .x
    }

    #[test]
    fn d11_hidden_middle_child_leaves_no_slot_in_geometry_or_pixels() {
        let shown = open(&d11_row(false), None);
        assert_eq!(d11_x(&shown, "c"), 40.0 + 8.0 + 60.0 + 8.0);
        let hidden = open(&d11_row(true), None);
        assert_eq!(d11_x(&hidden, "a"), 0.0);
        assert_eq!(
            d11_x(&hidden, "c"),
            40.0 + 8.0,
            "c moves up by b's width and one gap"
        );
        assert_eq!(
            px(&hidden, 50, 10),
            [0, 0, 200, 255],
            "c paints where the hole was"
        );
        assert_eq!(
            px(&hidden, 45, 10),
            [235, 235, 240, 255],
            "gap shows the frame, not b"
        );
        assert_eq!(
            px(&hidden, 110, 10),
            [235, 235, 240, 255],
            "old c slot is empty"
        );
        assert_eq!(px(&hidden, 20, 10), [200, 0, 0, 255]);
    }

    #[test]
    fn d11_toggling_visible_by_patch_matches_a_fresh_open() {
        patch_equals_fresh(
            &d11_row(false),
            None,
            &[("b", "visible", serde_json::json!(false))],
        );
        patch_equals_fresh(
            &d11_row(true),
            None,
            &[("b", "visible", serde_json::json!(true))],
        );
    }
}

#[cfg(test)]
mod k07_commit_tests {
    //! K07: commit-latency phases and incremental-layout equivalence.
    use super::*;
    use std::time::Instant;

    const FIXTURE: &str = include_str!("../fixtures/m1-04-rects.json");

    fn grid_document(count: usize, layout: &str) -> Value {
        let ids: Vec<String> = (0..count).map(|i| format!("rect-{i}")).collect();
        let mut nodes = vec![serde_json::json!({
            "id": "canvas", "kind": "frame", "name": "Canvas", "parent_id": null,
            "children": ids, "visible": true, "locked": false,
            "geometry": {"x": 0.0, "y": 0.0, "width": 1460.0, "height": 920.0, "rotation": 0.0},
            "min": [0.0, 0.0], "max": [10000.0, 10000.0],
            "layout": serde_json::from_str::<Value>(layout).unwrap(),
            "size_mode": ["fixed", "fixed"],
            "paint": {"solid": {"r": 245, "g": 246, "b": 248, "a": 255}},
            "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
        })];
        for (i, id) in ids.iter().enumerate() {
            nodes.push(serde_json::json!({
                "id": id, "kind": "rect", "name": format!("Item {}", i + 1),
                "parent_id": "canvas", "children": [], "visible": true, "locked": false,
                "geometry": {"x": (20 + (i % 25) * 56) as f64, "y": (20 + (i / 25) * 40) as f64,
                             "width": 48.0, "height": 32.0, "rotation": 0.0},
                "min": [0.0, 0.0], "max": [10000.0, 10000.0],
                "layout": "none", "size_mode": ["fixed", "fixed"],
                "paint": {"solid": {"r": (40 + (i * 23) % 180) as u32, "g": 70, "b": 120, "a": 255}},
                "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
            }));
        }
        let mut value: Value = serde_json::from_str(FIXTURE).unwrap();
        value["manifest"]["pages"][0]["nodes"] = Value::Array(nodes);
        value["manifest"]["pages"][0]["ordered_root_ids"] = serde_json::json!(["canvas"]);
        value
    }

    /// Small deterministic generator so a failing seed reproduces.
    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
        fn below(&mut self, n: usize) -> usize {
            (self.next() % n as u64) as usize
        }
        fn range(&mut self, lo: f32, hi: f32) -> f32 {
            lo + (self.next() % 1000) as f32 / 1000.0 * (hi - lo)
        }
        fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
            &items[self.below(items.len())]
        }
    }

    fn random_layout(rng: &mut Rng) -> Value {
        let pad = |rng: &mut Rng| {
            serde_json::json!({"top": rng.range(0.0, 8.0).round(), "right": rng.range(0.0, 8.0).round(),
                "bottom": rng.range(0.0, 8.0).round(), "left": rng.range(0.0, 8.0).round()})
        };
        let align = *rng.pick(&["start", "center", "end", "justify"]);
        // Null is the absent field: `align` then places both axes.
        let distribute = rng
            .pick(&[
                None,
                Some("start"),
                Some("center"),
                Some("end"),
                Some("between"),
            ])
            .map_or(Value::Null, Value::from);
        let gap = rng.range(0.0, 10.0).round();
        match rng.below(5) {
            0 => serde_json::json!("none"),
            1 => {
                serde_json::json!({"row": {"gap": gap, "padding": pad(rng), "align": align, "distribute": distribute}})
            }
            2 => {
                serde_json::json!({"column": {"gap": gap, "padding": pad(rng), "align": align, "distribute": distribute}})
            }
            3 => {
                serde_json::json!({"wrap": {"gap": gap, "row_gap": gap, "padding": pad(rng), "align": align, "distribute": distribute}})
            }
            _ => {
                let columns = 1 + rng.below(3);
                let mut grid = serde_json::json!({"columns": columns, "gap": gap,
                    "row_gap": gap, "padding": pad(rng), "align": align});
                // Sizes of its own in half of the grids: then one layer moves its siblings.
                if rng.below(2) == 0 {
                    grid["column_tracks"] = (0..columns).map(|_| random_track(rng)).collect();
                    if rng.below(2) == 0 {
                        grid["row_tracks"] =
                            (0..1 + rng.below(3)).map(|_| random_track(rng)).collect();
                    }
                }
                serde_json::json!({ "grid": grid })
            }
        }
    }

    fn random_track(rng: &mut Rng) -> Value {
        match rng.below(4) {
            0 => serde_json::json!({"kind": "px", "value": rng.range(0.0, 90.0).round()}),
            1 => serde_json::json!({"kind": "fr"}),
            2 => serde_json::json!({"kind": "auto"}),
            _ => serde_json::json!({"kind": "hug"}),
        }
    }

    fn random_node(rng: &mut Rng, id: &str, parent: Option<&str>, kind: &str) -> Value {
        let mode = |rng: &mut Rng| *rng.pick(&["fixed", "fixed", "fill", "hug"]);
        let mut node = serde_json::json!({
            "id": id, "kind": kind, "name": id, "parent_id": parent, "children": [],
            "visible": true, "locked": false,
            "geometry": {"x": rng.range(0.0, 60.0).round(), "y": rng.range(0.0, 60.0).round(),
                         "width": rng.range(8.0, 70.0).round(), "height": rng.range(8.0, 50.0).round(), "rotation": 0.0},
            "min": [0.0, 0.0], "max": [1000.0, 1000.0],
            "layout": "none", "size_mode": [mode(rng), mode(rng)],
            "paint": {"solid": {"r": rng.below(256), "g": rng.below(256), "b": rng.below(256), "a": 255}},
            "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
        });
        if kind == "text" {
            node["text"] = serde_json::json!({
                "characters": "Ab", "font_size": 14.0, "font_id": lh_text::PINNED_FONT_ID});
        }
        if kind == "frame" {
            node["layout"] = random_layout(rng);
        }
        node
    }

    /// A random, valid document: a fixed root frame with nested frames, rectangles and text.
    fn random_document(rng: &mut Rng) -> Value {
        let mut nodes: Vec<Value> = Vec::new();
        let mut root = random_node(rng, "n0", None, "frame");
        root["size_mode"] = serde_json::json!(["fixed", "fixed"]);
        root["geometry"] = serde_json::json!({"x": 0.0, "y": 0.0, "width": 360.0, "height": 300.0, "rotation": 0.0});
        root["layout"] = random_layout(rng);
        nodes.push(root);
        let mut frames = vec![0usize];
        let mut next_id = 1usize;
        let total = 6 + rng.below(14);
        while next_id < total {
            let parent = *rng.pick(&frames);
            let kind = *rng.pick(&["frame", "rect", "rect", "text"]);
            let id = format!("n{next_id}");
            let parent_id = format!("n{parent}");
            let node = random_node(rng, &id, Some(&parent_id), kind);
            nodes[parent]["children"]
                .as_array_mut()
                .unwrap()
                .push(serde_json::json!(id));
            nodes.push(node);
            if kind == "frame" {
                frames.push(next_id);
            }
            next_id += 1;
        }
        let mut value: Value = serde_json::from_str(FIXTURE).unwrap();
        value["manifest"]["pages"][0]["nodes"] = Value::Array(nodes);
        value["manifest"]["pages"][0]["ordered_root_ids"] = serde_json::json!(["n0"]);
        value
    }

    /// One random field edit on a random node, as `(id, field, value)`.
    fn random_edit(rng: &mut Rng, value: &Value) -> (String, String, Value) {
        let nodes = value["manifest"]["pages"][0]["nodes"].as_array().unwrap();
        let index = rng.below(nodes.len());
        let node = &nodes[index];
        let id = node["id"].as_str().unwrap().to_string();
        let is_frame = node["kind"] == "frame";
        let is_text = node["kind"] == "text";
        loop {
            match rng.below(9) {
                0 | 1 => {
                    let old = &node["geometry"];
                    let moved_only = rng.below(2) == 0;
                    let (w, h) = if moved_only {
                        (old["width"].clone(), old["height"].clone())
                    } else {
                        (
                            serde_json::json!(rng.range(8.0, 90.0).round()),
                            serde_json::json!(rng.range(8.0, 70.0).round()),
                        )
                    };
                    return (
                        id,
                        "geometry".into(),
                        serde_json::json!({
                        "x": rng.range(0.0, 80.0).round(), "y": rng.range(0.0, 80.0).round(),
                        "width": w, "height": h, "rotation": 0.0}),
                    );
                }
                2 => {
                    let mode = |rng: &mut Rng| *rng.pick(&["fixed", "fill", "hug"]);
                    return (
                        id,
                        "size_mode".into(),
                        serde_json::json!([mode(rng), mode(rng)]),
                    );
                }
                3 | 4 => {
                    let now = node["visible"].as_bool().unwrap();
                    return (id, "visible".into(), serde_json::json!(!now));
                }
                5 if is_frame => return (id, "layout".into(), random_layout(rng)),
                6 => {
                    return (
                        id,
                        "paint".into(),
                        serde_json::json!({"solid": {
                        "r": rng.below(256), "g": rng.below(256), "b": rng.below(256), "a": 255}}),
                    );
                }
                7 => {
                    let min = [rng.range(0.0, 30.0).round(), rng.range(0.0, 30.0).round()];
                    let max = [
                        rng.range(40.0, 120.0).round(),
                        rng.range(40.0, 120.0).round(),
                    ];
                    return if rng.below(2) == 0 {
                        (id, "min".into(), serde_json::json!(min))
                    } else {
                        (id, "max".into(), serde_json::json!(max))
                    };
                }
                8 if is_text => {
                    let text = *rng.pick(&[
                        "A",
                        "Hello world",
                        "Wrap me please, wrap me",
                        "Zażółć gęślą",
                    ]);
                    return (
                        id,
                        "text".into(),
                        serde_json::json!({
                        "characters": text, "font_size": 12.0 + rng.below(12) as f32,
                        "font_id": lh_text::PINNED_FONT_ID}),
                    );
                }
                _ => {}
            }
        }
    }

    fn apply_edit(value: &mut Value, edit: &(String, String, Value)) {
        let nodes = value["manifest"]["pages"][0]["nodes"]
            .as_array_mut()
            .unwrap();
        let node = nodes
            .iter_mut()
            .find(|n| n["id"] == edit.0.as_str())
            .unwrap();
        node[edit.1.as_str()] = edit.2.clone();
    }

    fn open_at(value: &Value, region: Option<RenderRegion>) -> ProjectionSession {
        ProjectionSession::open_frame_region(
            &value.to_string(),
            360.0,
            300.0,
            ProjectionProfile::Shapes,
            true,
            region,
        )
        .expect("projects")
    }

    /// Run `patches` random patch sequences against `seeds` random documents. After every patch
    /// the retained session (incremental layout) must equal a fresh open of the same document:
    /// boxes, layout hash, diagnostics, pixels and the retained document itself.
    fn incremental_equals_fresh(
        seeds: std::ops::Range<u64>,
        patches: usize,
        region: Option<RenderRegion>,
    ) -> (usize, usize) {
        let mut checked = 0;
        let mut incremental_layouts = 0;
        for seed in seeds {
            let mut rng = Rng(0x9E37_79B9_7F4A_7C15 ^ seed.wrapping_mul(0x1000_0000_01B3));
            let mut value = random_document(&mut rng);
            let mut session = open_at(&value, region);
            let mut revision = session.document().unwrap().manifest.revision;
            for step in 0..patches {
                let edits: Vec<_> = (0..1 + rng.below(3))
                    .map(|_| random_edit(&mut rng, &value))
                    .collect();
                let changes: Vec<NodeChange> = edits
                    .iter()
                    .map(|(id, field, new)| NodeChange {
                        id: id.clone(),
                        fields: serde_json::from_value(serde_json::json!({ field: new })).unwrap(),
                    })
                    .collect();
                for edit in &edits {
                    apply_edit(&mut value, edit);
                }
                revision += 1;
                value["manifest"]["revision"] = serde_json::json!(revision);
                let had_engine = session.retained.is_some();
                session
                    .patch(
                        revision - 1,
                        revision,
                        360.0,
                        300.0,
                        ProjectionProfile::Shapes,
                        &changes,
                    )
                    .unwrap_or_else(|err| {
                        panic!("seed {seed} step {step}: patch rejected: {err} edits {edits:?}")
                    });
                if had_engine {
                    incremental_layouts += 1;
                }
                assert!(
                    session.retained.is_some(),
                    "seed {seed} step {step}: engine kept"
                );
                let fresh = open_at(&value, region);
                let (a, b) = (session.scene().unwrap(), fresh.scene().unwrap());
                let context = format!("seed {seed} step {step} edits {edits:?}");
                let differing: Vec<_> = a
                    .nodes
                    .iter()
                    .zip(&b.nodes)
                    .filter(|(x, y)| x != y)
                    .map(|(x, y)| format!("incremental {x:?} / fresh {y:?}"))
                    .collect();
                if !differing.is_empty() && std::env::var("K07_DUMP").is_ok() {
                    eprintln!(
                        "{}",
                        serde_json::to_string_pretty(&value["manifest"]["pages"][0]["nodes"])
                            .unwrap()
                    );
                }
                assert!(
                    a.nodes.len() == b.nodes.len() && differing.is_empty(),
                    "boxes differ: {context}\n{}",
                    differing.join("\n")
                );
                assert_eq!(
                    a.layout_content_hash, b.layout_content_hash,
                    "hash: {context}"
                );
                assert_eq!(
                    (a.width, a.height, a.revision),
                    (b.width, b.height, b.revision),
                    "{context}"
                );
                assert_eq!(a.diagnostics, b.diagnostics, "diagnostics: {context}");
                assert_eq!(
                    session.document(),
                    fresh.document(),
                    "retained document: {context}"
                );
                assert!(
                    session.rgba().unwrap() == fresh.rgba().unwrap(),
                    "pixels: {context}"
                );
                checked += 1;
            }
        }
        (checked, incremental_layouts)
    }

    /// Add a layer somewhere, or take one out with everything in it.
    fn random_structure_edit(rng: &mut Rng, value: &mut Value, id: &str) {
        let nodes = value["manifest"]["pages"][0]["nodes"]
            .as_array_mut()
            .unwrap();
        if rng.below(3) > 0 || nodes.len() < 4 {
            let frames: Vec<usize> = (0..nodes.len())
                .filter(|&i| nodes[i]["kind"] == "frame")
                .collect();
            let parent = *rng.pick(&frames);
            let kind = *rng.pick(&["frame", "rect", "text", "ellipse"]);
            let parent_id = nodes[parent]["id"].as_str().unwrap().to_string();
            let node = random_node(rng, id, Some(&parent_id), kind);
            let children = nodes[parent]["children"].as_array_mut().unwrap();
            let at = rng.below(children.len() + 1);
            children.insert(at, serde_json::json!(id));
            nodes.push(node);
            return;
        }
        let victim = 1 + rng.below(nodes.len() - 1);
        let mut gone = vec![nodes[victim]["id"].clone()];
        let mut next = 0;
        while next < gone.len() {
            let node = nodes.iter().find(|n| n["id"] == gone[next]).unwrap();
            gone.extend(node["children"].as_array().unwrap().iter().cloned());
            next += 1;
        }
        nodes.retain(|n| !gone.contains(&n["id"]));
        for node in nodes {
            node["children"]
                .as_array_mut()
                .unwrap()
                .retain(|child| !gone.contains(child));
        }
    }

    #[test]
    fn reopening_after_a_change_of_modes_or_saved_styles_equals_a_fresh_session() {
        // V5-F05: what a page or a saved style says reaches layers that did not change
        // themselves, among them the layers inside instances.
        let mut base: Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/v41-modes/modes.json"
        ))
        .unwrap();
        base["components"][0]["nodes"][0]["style"] = serde_json::json!("panel");
        type Change = fn(&mut Value);
        let changes: [(&str, Change); 2] = [
            ("the mode of the page", |value| {
                value["manifest"]["pages"][0]["modes"] =
                    serde_json::json!({ "brand": "south", "density": "compact" });
            }),
            ("a saved style", |value| {
                value["styles"][0]["strokes"][0]["thickness"] = serde_json::json!(8);
            }),
        ];
        for (what, change) in changes {
            let session = open_at(&base, None);
            let mut value = base.clone();
            change(&mut value);
            let revision = session.document().unwrap().manifest.revision + 1;
            value["manifest"]["revision"] = serde_json::json!(revision);
            let session = session
                .reopen(
                    &value.to_string(),
                    360.0,
                    300.0,
                    ProjectionProfile::Shapes,
                    true,
                    None,
                )
                .unwrap();
            let fresh = open_at(&value, None);
            assert!(
                fresh.rgba().unwrap() != open_at(&base, None).rgba().unwrap(),
                "{what} changes the picture"
            );
            assert!(
                session.rgba().unwrap() == fresh.rgba().unwrap(),
                "pixels after a change of {what}"
            );
        }
    }

    #[test]
    fn reopening_after_random_structure_edits_equals_a_fresh_session() {
        // PF04: a session that keeps the pixels of unchanged layers must show what a new one shows,
        // also between field patches and in a window of the page.
        let mut kept_pixels = 0;
        for seed in 0..40u64 {
            let mut rng = Rng(0xD1B5_4A32_D192_ED03 ^ seed.wrapping_mul(0x1000_0000_01B3));
            let region =
                (seed % 4 == 3).then(|| RenderRegion::new(40.0, 30.0, 200.0, 180.0).unwrap());
            let mut value = random_document(&mut rng);
            let mut session = open_at(&value, region);
            let mut revision = session.document().unwrap().manifest.revision;
            for step in 0..8 {
                let before = value.clone();
                random_structure_edit(&mut rng, &mut value, &format!("new{step}"));
                if rng.below(2) == 0 {
                    let edit = random_edit(&mut rng, &value);
                    apply_edit(&mut value, &edit);
                }
                revision += 1;
                value["manifest"]["revision"] = serde_json::json!(revision);
                session = session
                    .reopen(
                        &value.to_string(),
                        360.0,
                        300.0,
                        ProjectionProfile::Shapes,
                        true,
                        region,
                    )
                    .unwrap_or_else(|err| panic!("seed {seed} step {step}: {err}"));
                let fresh = open_at(&value, region);
                assert_eq!(session.scene().unwrap(), fresh.scene().unwrap());
                assert_eq!(session.document(), fresh.document());
                assert!(
                    session.rgba().unwrap() == fresh.rgba().unwrap(),
                    "pixels: seed {seed} step {step}\nbefore {before}\nafter {value}"
                );
                kept_pixels += usize::from(!session.stats().full_redraw);

                // The session goes on with field patches.
                let edit = random_edit(&mut rng, &value);
                apply_edit(&mut value, &edit);
                revision += 1;
                value["manifest"]["revision"] = serde_json::json!(revision);
                let change = NodeChange {
                    id: edit.0.clone(),
                    fields: serde_json::from_value(serde_json::json!({ edit.1.as_str(): edit.2 }))
                        .unwrap(),
                };
                session
                    .patch(
                        revision - 1,
                        revision,
                        360.0,
                        300.0,
                        ProjectionProfile::Shapes,
                        &[change],
                    )
                    .unwrap();
                assert!(
                    session.rgba().unwrap() == open_at(&value, region).rgba().unwrap(),
                    "pixels after a patch: seed {seed} step {step}"
                );
            }
        }
        assert!(kept_pixels > 250, "{kept_pixels} of 320 kept their pixels");
    }

    #[test]
    fn random_patch_sequences_match_a_fresh_full_layout() {
        // `K07_SEEDS=<n>` widens the sweep for a soak run; the default is the CI size.
        let seeds: u64 = std::env::var("K07_SEEDS")
            .ok()
            .and_then(|n| n.parse().ok())
            .unwrap_or(120);
        let (checked, incremental) = incremental_equals_fresh(0..seeds, 8, None);
        assert_eq!(checked as u64, seeds * 8);
        assert_eq!(
            incremental, checked,
            "every patch reused the retained engine"
        );
    }

    #[test]
    fn random_patch_sequences_match_a_fresh_layout_in_a_region_window() {
        // The canvas rasterises a window around the camera for far or large pages (D05): the
        // session lays out a copy of the document shifted by the window origin.
        let seeds: u64 = std::env::var("K07_SEEDS")
            .ok()
            .and_then(|n| n.parse().ok())
            .map_or(60, |n: u64| n / 2);
        let region = RenderRegion::new(-24.0, 36.0, 300.0, 220.0).unwrap();
        let (checked, incremental) = incremental_equals_fresh(0..seeds, 8, Some(region));
        assert_eq!(checked as u64, seeds * 8);
        assert_eq!(
            incremental, checked,
            "every patch reused the retained engine"
        );
        // An enlarged and a reduced view between whole pixels.
        for (x, y, scale) in [(20.5, 31.25, 2.0), (-24.0, -36.75, 0.55)] {
            let region = RenderRegion::scaled(x, y, 300.0, 220.0, scale).unwrap();
            let (checked, _) = incremental_equals_fresh(0..seeds / 2, 8, Some(region));
            assert_eq!(checked as u64, seeds / 2 * 8);
        }
    }

    #[test]
    fn a_rejected_fast_patch_keeps_the_session_and_the_next_patch_recovers() {
        let mut rng = Rng(7);
        let mut value = random_document(&mut rng);
        let mut session = open_at(&value, None);
        let revision = session.document().unwrap().manifest.revision;
        assert!(session.retained.is_some(), "open keeps the engine");
        let before = session.scene().unwrap().clone();
        let bad = NodeChange {
            id: "n1".to_string(),
            fields: serde_json::from_value(serde_json::json!({
                "geometry": {"x": 0.0, "y": 0.0, "width": -5.0, "height": 10.0, "rotation": 0.0}
            }))
            .unwrap(),
        };
        let err = session
            .patch(
                revision,
                revision + 1,
                360.0,
                300.0,
                ProjectionProfile::Shapes,
                &[bad],
            )
            .expect_err("a negative width is invalid");
        assert!(matches!(err, AdapterError::Document(_)), "{err}");
        assert_eq!(session.document().unwrap().manifest.revision, revision);
        assert_eq!(
            session.scene().unwrap(),
            &before,
            "the last frame is untouched"
        );

        // The failed patch dropped the retained engine; the next one rebuilds and is correct.
        let edit = (
            "n1".to_string(),
            "visible".to_string(),
            serde_json::json!(false),
        );
        apply_edit(&mut value, &edit);
        value["manifest"]["revision"] = serde_json::json!(revision + 1);
        let change = NodeChange {
            id: edit.0.clone(),
            fields: serde_json::from_value(serde_json::json!({ "visible": false })).unwrap(),
        };
        session
            .patch(
                revision,
                revision + 1,
                360.0,
                300.0,
                ProjectionProfile::Shapes,
                &[change],
            )
            .unwrap();
        assert!(session.retained.is_some(), "the engine is rebuilt");
        assert_eq!(
            session.scene().unwrap().nodes,
            open_at(&value, None).scene().unwrap().nodes
        );
    }

    /// K07 stage 4: the one-pass frame response is the old parse-and-add response (compared as
    /// JSON values: key order is not part of the contract), for an opened and a patched session.
    #[test]
    fn frame_json_with_buffer_equals_the_parsed_and_amended_frame() {
        let json = grid_document(40, "\"none\"").to_string();
        let mut session = ProjectionSession::open_frame_region(
            &json,
            1460.0,
            920.0,
            ProjectionProfile::Shapes,
            true,
            None,
        )
        .unwrap();
        let check = |session: &ProjectionSession| {
            let (ptr, len) = (4096_u32, 1_234_567_u32);
            let mut old: Value = serde_json::from_str(&session.frame_json().unwrap()).unwrap();
            old["rgbaPtr"] = serde_json::json!(ptr);
            old["rgbaLen"] = serde_json::json!(len);
            let new: Value =
                serde_json::from_str(&session.frame_json_with_buffer(ptr, len).unwrap()).unwrap();
            assert_eq!(new, old);
            assert!(session.frame_json().unwrap().find("rgbaPtr").is_none());
        };
        check(&session);
        let rev = session.document().unwrap().manifest.revision;
        let change = NodeChange {
            id: "rect-3".to_string(),
            fields: serde_json::from_value(serde_json::json!({
                "geometry": {"x": 77.0, "y": 31.0, "width": 48.0, "height": 32.0, "rotation": 0.0}
            }))
            .unwrap(),
        };
        session
            .patch(
                rev,
                rev + 1,
                1460.0,
                920.0,
                ProjectionProfile::Shapes,
                &[change],
            )
            .unwrap();
        check(&session);
    }

    /// The canvas draws the headers of a chosen grid from these, with a full picture and after a patch.
    #[test]
    fn a_frame_says_where_the_tracks_of_its_grids_are() {
        let layout = serde_json::json!({"grid": {
            "columns": 3, "gap": 8.0, "row_gap": 8.0, "align": "start",
            "padding": {"top": 12.0, "right": 12.0, "bottom": 12.0, "left": 12.0}
        }});
        let json = grid_document(40, &layout.to_string()).to_string();
        let session = ProjectionSession::open_frame_region(
            &json,
            1460.0,
            920.0,
            ProjectionProfile::Shapes,
            true,
            None,
        )
        .unwrap();
        let frame: Value = serde_json::from_str(&session.frame_json().unwrap()).unwrap();
        let scene: Value = serde_json::from_str(&session.scene_json().unwrap()).unwrap();
        assert_eq!(frame["grids"], scene["grids"]);
        let grid = &frame["grids"][0];
        let node = frame["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|node| node["id"] == grid["id"])
            .unwrap();
        assert!(!grid["columns"].as_array().unwrap().is_empty());
        assert!(!grid["rows"].as_array().unwrap().is_empty());
        // Counted from the box of the grid.
        assert!(grid["columns"][0][0].as_f64().unwrap() < node["width"].as_f64().unwrap());
    }

    #[test]
    fn phase_timing() {
        if std::env::var("K07_PHASES").is_err() {
            return;
        }
        // K07_PHASE_NODES: document size (default 500, the K07 definition).
        let nodes: usize = std::env::var("K07_PHASE_NODES")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(500);
        let value = grid_document(nodes - 1, "\"none\"");
        let json = value.to_string();
        let mut session = ProjectionSession::open_frame_region(
            &json,
            1460.0,
            920.0,
            ProjectionProfile::Shapes,
            true,
            None,
        )
        .unwrap();
        let reps: u32 = if nodes > 5000 { 5 } else { 20 };
        let t = |label: &str, f: &mut dyn FnMut()| {
            let start = Instant::now();
            for _ in 0..reps {
                f();
            }
            eprintln!(
                "{label} ({nodes} nodes): {:.3} ms",
                start.elapsed().as_secs_f64() * 1000.0 / f64::from(reps)
            );
        };
        let doc = session.document().unwrap().clone();
        t("clone", &mut || {
            std::hint::black_box(doc.clone());
        });
        t("to_json", &mut || {
            std::hint::black_box(lh_core::to_json(&doc).unwrap());
        });
        let json = lh_core::to_json(&doc).unwrap();
        t("serde Value parse", &mut || {
            std::hint::black_box(serde_json::from_str::<Value>(&json).unwrap());
        });
        t("from_json", &mut || {
            std::hint::black_box(from_json(&json).unwrap());
        });
        t("validate_strict", &mut || {
            validate_strict(&doc).unwrap();
        });
        let font_catalog = lh_text::FontCatalog::new();
        let mut texts = TextStore::default();
        t("build_projection_with_cache (all)", &mut || {
            std::hint::black_box(
                ProjectionSession::build_projection_with_cache(
                    &json,
                    1460.0,
                    920.0,
                    ProjectionProfile::Shapes,
                    None,
                    &font_catalog,
                    &mut texts,
                )
                .unwrap(),
            );
        });
        let mut rev = doc.manifest.revision;
        let mut x = 20.0;
        t("patch (move one rect)", &mut || {
            x += 3.0;
            let change = NodeChange {
                id: "rect-262".to_string(),
                fields: serde_json::from_value(serde_json::json!({
                    "geometry": {"x": x, "y": 300.0, "width": 48.0, "height": 32.0, "rotation": 0.0}
                }))
                .unwrap(),
            };
            session
                .patch(
                    rev,
                    rev + 1,
                    1460.0,
                    920.0,
                    ProjectionProfile::Shapes,
                    &[change],
                )
                .unwrap();
            rev += 1;
        });
    }
}

#[cfg(test)]
mod prototype_tests {
    //! Prototype links on a page: strict load validation through the adapter.
    use super::*;
    use serde_json::Value;

    const FIXTURE: &str = include_str!("../fixtures/m1-04-rects.json");

    fn node(id: &str, kind: &str, parent: Option<&str>, children: &[&str]) -> Value {
        serde_json::json!({
            "id": id, "kind": kind, "name": id,
            "parent_id": parent, "children": children, "visible": true, "locked": false,
            "geometry": {"x": 0.0, "y": 0.0, "width": 80.0, "height": 60.0, "rotation": 0.0},
            "min": [0.0, 0.0], "max": [100000.0, 100000.0],
            "layout": "none", "size_mode": ["fixed", "fixed"],
            "paint": {"solid": {"r": 200, "g": 30, "b": 30, "a": 255}},
            "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
        })
    }

    /// Frames `fa` (with rect child `btn`) and `fb`, plus the given prototype block.
    fn doc(prototype: Option<Value>) -> String {
        let mut value: Value = serde_json::from_str(FIXTURE).unwrap();
        value["manifest"]["pages"][0]["nodes"] = Value::Array(vec![
            node("fa", "frame", None, &["btn"]),
            node("btn", "rect", Some("fa"), &[]),
            node("fb", "frame", None, &[]),
        ]);
        value["manifest"]["pages"][0]["ordered_root_ids"] = serde_json::json!(["fa", "fb"]);
        if let Some(prototype) = prototype {
            value["manifest"]["pages"][0]["prototype"] = prototype;
        }
        value.to_string()
    }

    fn link(trigger: &str, target: &str, delay: Option<u32>) -> Value {
        let mut l = serde_json::json!({
            "id": "lnk-1", "source_node_id": "btn", "trigger": trigger, "target_frame_id": target
        });
        if let Some(ms) = delay {
            l["delay_ms"] = ms.into();
        }
        l
    }

    fn open(json: &str) -> Result<ProjectionSession, AdapterError> {
        ProjectionSession::open_wire(json, 160.0, 120.0)
    }

    #[test]
    fn valid_prototype_opens_and_round_trips() {
        let json = doc(Some(serde_json::json!({
            "start_frame_id": "fa",
            "links": [link("click", "fb", None), {
                "id": "lnk-2", "source_node_id": "btn", "trigger": "after_delay",
                "target_frame_id": "fb", "delay_ms": 1500
            }]
        })));
        let session = open(&json).expect("valid prototype opens");
        let page = &session.document().unwrap().manifest.pages[0];
        let proto = page.prototype.as_ref().expect("prototype kept");
        assert_eq!(proto.links.len(), 2);
        assert!(lh_core::prototype::prototype_diagnostics(page).is_empty());
        let back = lh_core::to_json(session.document().unwrap()).unwrap();
        let again: Value = serde_json::from_str(&back).unwrap();
        assert_eq!(
            again["manifest"]["pages"][0]["prototype"]["links"][1]["delay_ms"],
            1500
        );
    }

    #[test]
    fn missing_target_loads_and_is_reported_dangling() {
        let json = doc(Some(serde_json::json!({
            "start_frame_id": "fa", "links": [link("click", "gone", None)]
        })));
        let session = open(&json).expect("dangling target is a diagnostic, not a load error");
        let page = &session.document().unwrap().manifest.pages[0];
        let diags = lh_core::prototype::prototype_diagnostics(page);
        assert_eq!(diags.len(), 1);
        assert_eq!(
            diags[0].code,
            lh_core::prototype::PrototypeDiagnosticCode::DanglingTarget
        );
    }

    #[test]
    fn non_frame_target_is_rejected() {
        let json = doc(Some(serde_json::json!({
            "links": [link("click", "btn", None)]
        })));
        let err = open(&json).err().expect("rect target rejected").to_string();
        assert!(err.contains("is not a frame"), "{err}");
        let json = doc(Some(
            serde_json::json!({ "start_frame_id": "btn", "links": [] }),
        ));
        assert!(open(&json).is_err(), "rect start rejected");
    }

    #[test]
    fn bad_trigger_and_delay_are_rejected() {
        for bad in [
            link("swipe", "fb", None),
            link("after_delay", "fb", None),
            link("after_delay", "fb", Some(5)),
            link("after_delay", "fb", Some(60_001)),
            link("click", "fb", Some(500)),
        ] {
            let json = doc(Some(serde_json::json!({ "links": [bad.clone()] })));
            assert!(open(&json).is_err(), "must reject {bad}");
        }
    }

    #[test]
    fn duplicate_link_id_is_rejected() {
        let json = doc(Some(serde_json::json!({
            "links": [link("click", "fb", None), link("hover", "fa", None)]
        })));
        assert!(open(&json).is_err());
    }

    #[test]
    fn document_without_prototype_keeps_its_bytes() {
        let json = doc(None);
        let session = open(&json).unwrap();
        let back = lh_core::to_json(session.document().unwrap()).unwrap();
        assert!(!back.contains("prototype"), "no prototype key is written");
    }
}

#[cfg(test)]
mod quality_reviews_tests {
    //! `document.quality_reviews` is carried through, ignored by projection, and does not block painting.
    use super::*;
    use serde_json::Value;

    const FIXTURE: &str = include_str!("../fixtures/m1-04-rects.json");

    fn with_reviews() -> Value {
        let mut value: Value = serde_json::from_str(FIXTURE).unwrap();
        value["quality_reviews"] = serde_json::json!([{
            "rule": "CONTRAST_MANUAL_REVIEW", "node_id": "n1", "fingerprint": "fp",
            "actor": "local-owner", "at": "2026-12-21T10:00:00.000Z"
        }]);
        value
    }

    #[test]
    fn quality_reviews_is_not_an_unknown_document_field() {
        let plain: Value = serde_json::from_str(FIXTURE).unwrap();
        assert!(
            scan_fields(&plain, ProjectionProfile::Shapes)
                .document_extra
                .is_empty()
        );
        assert!(
            scan_fields(&with_reviews(), ProjectionProfile::Shapes)
                .document_extra
                .is_empty()
        );
        let mut other = with_reviews();
        other["unknown_doc_key"] = Value::Bool(true);
        assert_eq!(
            scan_fields(&other, ProjectionProfile::Shapes).document_extra,
            vec!["unknown_doc_key".to_string()],
            "other unknown keys still block painting"
        );
    }

    #[test]
    fn document_with_reviews_opens() {
        let json = with_reviews().to_string();
        assert!(ProjectionSession::open_wire(&json, 160.0, 120.0).is_ok());
    }
}

#[cfg(test)]
mod image_scale_tests {
    //! Image fill `scale_mode` / `tile_scale`: strict load validation through the adapter.
    use super::*;
    use serde_json::Value;

    const FIXTURE: &str = include_str!("../fixtures/m1-04-rects.json");

    fn doc(paint: Value) -> String {
        let mut value: Value = serde_json::from_str(FIXTURE).unwrap();
        value["manifest"]["pages"][0]["nodes"] = serde_json::json!([{
            "id": "fa", "kind": "frame", "name": "fa", "parent_id": null, "children": [],
            "visible": true, "locked": false,
            "geometry": {"x": 0.0, "y": 0.0, "width": 80.0, "height": 60.0, "rotation": 0.0},
            "min": [0.0, 0.0], "max": [100000.0, 100000.0],
            "layout": "none", "size_mode": ["fixed", "fixed"],
            "paint": "none",
            "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null,
            "surface": {"fills": [{"id": "f1", "visible": true, "opacity": 1.0, "blend": "normal", "paint": paint}]}
        }]);
        value["manifest"]["pages"][0]["ordered_root_ids"] = serde_json::json!(["fa"]);
        value.to_string()
    }

    fn open(json: &str) -> Result<ProjectionSession, AdapterError> {
        ProjectionSession::open_wire(json, 160.0, 120.0)
    }

    fn image(extra: Value) -> Value {
        let mut paint = serde_json::json!({"kind": "image", "asset_ref": "a1", "status": "ok"});
        for (k, v) in extra.as_object().unwrap() {
            paint[k] = v.clone();
        }
        paint
    }

    #[test]
    fn every_mode_loads_and_round_trips() {
        for mode in ["fill", "fit", "crop", "tile"] {
            let session = open(&doc(image(serde_json::json!({"scale_mode": mode})))).expect(mode);
            let back = lh_core::to_json(session.document().unwrap()).unwrap();
            assert!(
                back.contains(&format!("\"scale_mode\":\"{mode}\"")),
                "{back}"
            );
        }
        let tiled = open(&doc(image(
            serde_json::json!({"scale_mode": "tile", "tile_scale": 2.5}),
        )))
        .unwrap();
        assert!(
            lh_core::to_json(tiled.document().unwrap())
                .unwrap()
                .contains("\"tile_scale\":2.5")
        );
    }

    #[test]
    fn an_unknown_mode_and_a_bad_tile_scale_are_rejected() {
        for bad in [
            serde_json::json!({"scale_mode": "stretch"}),
            serde_json::json!({"tile_scale": 2.0}),
            serde_json::json!({"scale_mode": "fit", "tile_scale": 2.0}),
            serde_json::json!({"scale_mode": "tile", "tile_scale": 0.0}),
            serde_json::json!({"scale_mode": "tile", "tile_scale": 0.01}),
            serde_json::json!({"scale_mode": "tile", "tile_scale": 17.0}),
            serde_json::json!({"scale_mode": "tile", "tile_scale": -1.0}),
        ] {
            assert!(open(&doc(image(bad.clone()))).is_err(), "must reject {bad}");
        }
    }

    #[test]
    fn a_fill_without_a_mode_keeps_its_bytes() {
        let session = open(&doc(image(serde_json::json!({})))).unwrap();
        let back = lh_core::to_json(session.document().unwrap()).unwrap();
        assert!(
            !back.contains("scale_mode") && !back.contains("tile_scale"),
            "{back}"
        );
    }

    // DS07: instances nested two levels deep (page -> A -> B -> C).
    fn nested_instance_doc(outer_overrides: Value) -> Value {
        let node = |id: &str,
                    parent: Option<&str>,
                    children: &[&str],
                    geo: [f32; 4],
                    rgb: [u8; 3]| {
            serde_json::json!({
                "id": id, "kind": "frame", "name": id, "parent_id": parent, "children": children,
                "visible": true, "locked": false,
                "geometry": {"x": geo[0], "y": geo[1], "width": geo[2], "height": geo[3], "rotation": 0.0},
                "layout": "none", "size_mode": ["fixed", "fixed"],
                "min": [0.0, 0.0], "max": [10000.0, 10000.0],
                "paint": {"solid": {"r": rgb[0], "g": rgb[1], "b": rgb[2], "a": 255}},
                "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
            })
        };
        let instance = |id: &str, parent: Option<&str>, geo: [f32; 4], component: &str| {
            let mut value = node(id, parent, &[], geo, [0, 0, 0]);
            value["kind"] = "instance".into();
            value["paint"] = "none".into();
            value["component_ref"] = component.into();
            value
        };
        let component = |id: &str, root: &str, nodes: Vec<Value>, whitelist: &[&str]| {
            serde_json::json!({
                "id": id, "name": id, "group": "g", "root_node_id": root, "nodes": nodes,
                "overrides_whitelist": whitelist, "variant_axes": [], "variants": []
            })
        };
        let mut inst = instance("inst", None, [0.0, 0.0, 100.0, 100.0], "comp-a");
        inst["overrides"] = outer_overrides;
        let mut c_inst = instance("c-inst", Some("b-root"), [10.0, 10.0, 30.0, 30.0], "comp-c");
        // The template's own override of the deepest node; an outer path override wins over it.
        c_inst["overrides"] =
            serde_json::json!({"c-dot.paint": {"solid": {"r": 9, "g": 9, "b": 9, "a": 255}}});
        serde_json::json!({
            "manifest": {
                "format_version": 1, "document_id": "doc-nest", "project_id": "proj-nest",
                "title": "Nested", "created_at": "0", "updated_at": "0", "artwork_theme": "light",
                "pages": [{"id": "page-1", "name": "Page 1", "nodes": [inst], "ordered_root_ids": ["inst"]}],
                "active_branch": null, "revision": 1
            },
            "tokens": [],
            "components": [
                component("comp-a", "a-root", vec![
                    node("a-root", None, &["b-inst"], [0.0, 0.0, 100.0, 100.0], [0, 0, 255]),
                    instance("b-inst", Some("a-root"), [10.0, 10.0, 60.0, 60.0], "comp-b"),
                ], &[]),
                component("comp-b", "b-root", vec![
                    node("b-root", None, &["c-inst"], [0.0, 0.0, 60.0, 60.0], [0, 255, 0]),
                    c_inst,
                ], &[]),
                component("comp-c", "c-root", vec![
                    node("c-root", None, &["c-dot"], [0.0, 0.0, 30.0, 30.0], [255, 0, 0]),
                    node("c-dot", Some("c-root"), &[], [5.0, 5.0, 10.0, 10.0], [255, 255, 0]),
                ], &["c-dot.paint"]),
            ]
        })
    }

    fn pixel_of(document: &Value, x: usize, y: usize) -> [u8; 3] {
        let session = ProjectionSession::open_profile(
            &document.to_string(),
            100.0,
            100.0,
            ProjectionProfile::Shapes,
        )
        .unwrap();
        let rgba = session.rgba().unwrap();
        let i = (y * 100 + x) * 4;
        [rgba[i], rgba[i + 1], rgba[i + 2]]
    }

    // 0.3.5: a card with a slot frame at (20, 20). The page holds an instance with a red layer
    // for the slot, and an instance of a panel whose own copy of the card holds one.
    fn slot_doc() -> Value {
        let layer = |id: &str,
                     kind: &str,
                     parent: Option<&str>,
                     children: &[&str],
                     geo: [f32; 4],
                     rgb: [u8; 3]| {
            serde_json::json!({
                "id": id, "kind": kind, "name": id, "parent_id": parent, "children": children,
                "visible": true, "locked": false,
                "geometry": {"x": geo[0], "y": geo[1], "width": geo[2], "height": geo[3], "rotation": 0.0},
                "layout": "none", "size_mode": ["fixed", "fixed"],
                "min": [0.0, 0.0], "max": [10000.0, 10000.0],
                "paint": {"solid": {"r": rgb[0], "g": rgb[1], "b": rgb[2], "a": 255}},
                "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
            })
        };
        let instance =
            |id: &str, parent: Option<&str>, children: &[&str], geo: [f32; 4], component: &str| {
                let mut value = layer(id, "instance", parent, children, geo, [0, 0, 0]);
                value["paint"] = "none".into();
                value["component_ref"] = component.into();
                value
            };
        serde_json::json!({
            "manifest": {
                "format_version": 1, "document_id": "doc-slot", "project_id": "proj-slot",
                "title": "Slots", "created_at": "0", "updated_at": "0", "artwork_theme": "light",
                "pages": [{"id": "page-1", "name": "Page 1", "ordered_root_ids": ["inst", "outer"], "nodes": [
                    instance("inst", None, &["mine"], [0.0, 0.0, 50.0, 50.0], "card"),
                    layer("mine", "rect", Some("inst"), &[], [2.0, 2.0, 6.0, 6.0], [255, 0, 0]),
                    instance("outer", None, &[], [50.0, 0.0, 50.0, 50.0], "panel"),
                ]}],
                "active_branch": null, "revision": 1
            },
            "tokens": [],
            "required_features": ["components.slots.2"],
            "components": [
                {"id": "card", "name": "card", "root_node_id": "card-root", "overrides_whitelist": [],
                 "slots": [{"id": "body", "name": "Body", "node_id": "host", "allowed_kinds": ["rect"]}],
                 "nodes": [
                    layer("card-root", "frame", None, &["host"], [0.0, 0.0, 50.0, 50.0], [0, 0, 255]),
                    layer("host", "frame", Some("card-root"), &["example"], [20.0, 20.0, 20.0, 20.0], [0, 255, 0]),
                    layer("example", "rect", Some("host"), &[], [12.0, 12.0, 5.0, 5.0], [9, 9, 9]),
                 ]},
                {"id": "panel", "name": "panel", "root_node_id": "panel-root", "overrides_whitelist": [],
                 "nodes": [
                    layer("panel-root", "frame", None, &["held"], [0.0, 0.0, 50.0, 50.0], [1, 1, 1]),
                    instance("held", Some("panel-root"), &["given"], [0.0, 0.0, 50.0, 50.0], "card"),
                    layer("given", "rect", Some("held"), &[], [2.0, 2.0, 6.0, 6.0], [200, 0, 0]),
                 ]}
            ]
        })
    }

    #[test]
    fn content_of_a_slot_with_an_id_is_drawn_in_its_frame() {
        let document = slot_doc();
        assert_eq!(pixel_of(&document, 24, 24), [255, 0, 0], "in the frame");
        assert_eq!(pixel_of(&document, 4, 4), [0, 0, 255], "not at the root");
        assert_eq!(pixel_of(&document, 34, 34), [0, 255, 0], "no example");
        assert_eq!(pixel_of(&document, 74, 24), [200, 0, 0], "nested");
        assert_eq!(pixel_of(&document, 54, 4), [0, 0, 255], "nested root");
        assert_eq!(pixel_of(&document, 84, 34), [0, 255, 0], "nested example");
    }

    // C066: the editor outlines a slot that shows nothing, so the scene says where each stands.
    #[test]
    fn scene_reports_the_slot_frames_of_an_instance() {
        let slots = |document: &Value, instance: &str| {
            let session = ProjectionSession::open_profile(
                &document.to_string(),
                100.0,
                100.0,
                ProjectionProfile::Shapes,
            )
            .unwrap();
            let scene: Value = serde_json::from_str(&session.scene_json().unwrap()).unwrap();
            let nodes = scene["nodes"].as_array().unwrap();
            let node = nodes.iter().find(|node| node["id"] == instance).unwrap();
            node["slots"].clone()
        };
        let document = slot_doc();
        assert_eq!(
            slots(&document, "inst"),
            serde_json::json!([{"id": "body", "x": 20.0, "y": 20.0, "width": 20.0,
                                "height": 20.0, "shows": true}])
        );
        // With nothing put in, the example shows; without an example the slot shows nothing.
        let mut empty = document.clone();
        empty["manifest"]["pages"][0]["nodes"][0]["children"] = serde_json::json!([]);
        empty["manifest"]["pages"][0]["nodes"]
            .as_array_mut()
            .unwrap()
            .remove(1);
        assert_eq!(slots(&empty, "inst")[0]["shows"], true, "the example");
        let mut bare = empty.clone();
        bare["components"][0]["nodes"][2]["visible"] = false.into();
        assert_eq!(slots(&bare, "inst")[0]["shows"], false);
        // Content that is hidden shows nothing either.
        let mut hidden = document.clone();
        hidden["manifest"]["pages"][0]["nodes"][1]["visible"] = false.into();
        assert_eq!(slots(&hidden, "inst")[0]["shows"], false);
        // A slot without an id is as before, and so is the scene.
        let mut old = empty;
        old["required_features"] = serde_json::json!([]);
        old["components"][0]["slots"][0]
            .as_object_mut()
            .unwrap()
            .remove("id");
        assert_eq!(slots(&old, "inst"), Value::Null);
    }

    #[test]
    fn instances_nested_two_levels_deep_render() {
        let document = nested_instance_doc(serde_json::json!({}));
        assert_eq!(pixel_of(&document, 2, 2), [0, 0, 255], "component A root");
        assert_eq!(
            pixel_of(&document, 12, 12),
            [0, 255, 0],
            "first nested level (B)"
        );
        assert_eq!(
            pixel_of(&document, 22, 22),
            [255, 0, 0],
            "second nested level (C)"
        );
        assert_eq!(
            pixel_of(&document, 27, 27),
            [9, 9, 9],
            "C with the override stored in B"
        );
    }

    #[test]
    fn stable_id_path_override_reaches_the_second_nested_level() {
        let document = nested_instance_doc(serde_json::json!({
            "b-inst/c-inst/c-dot.paint": {"solid": {"r": 255, "g": 0, "b": 255, "a": 255}}
        }));
        assert_eq!(pixel_of(&document, 27, 27), [255, 0, 255]);
        assert_eq!(pixel_of(&document, 22, 22), [255, 0, 0]);
    }

    #[test]
    fn scene_nodes_of_nested_instances_carry_the_way_of_ids() {
        let document = nested_instance_doc(serde_json::json!({}));
        let session = ProjectionSession::open_profile(
            &document.to_string(),
            100.0,
            100.0,
            ProjectionProfile::Shapes,
        )
        .unwrap();
        let scene = serde_json::to_value(session.scene().unwrap()).unwrap();
        let paths: Vec<Value> = scene["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|node| node.get("path").cloned())
            .collect();
        assert_eq!(
            paths,
            vec![
                serde_json::json!(["inst", "b-inst"]),
                serde_json::json!(["inst", "b-inst", "c-inst"]),
            ],
            "nested instances only, by the way of ids from the page instance"
        );
        assert!(
            scene["nodes"][0].get("path").is_none(),
            "the page instance itself has no path"
        );
    }

    #[test]
    fn nested_instance_expansion_stops_at_a_component_cycle() {
        let valid = nested_instance_doc(serde_json::json!({}));
        let mut document = from_json(&valid.to_string()).unwrap();
        // Command validation refuses cycles; the projection must still terminate on one.
        let leaf = &mut document.components[2].nodes[1];
        leaf.kind = NodeKind::Instance;
        leaf.component_ref = Some(Id::parse("comp-a").unwrap());
        let instance = document.manifest.pages[0].nodes[0].clone();
        let resolved = resolve_instance(&document, &instance, lh_core::ArtworkTheme::Light);
        let expansion =
            prepare_instance_expansion(&document, &instance, resolved, None, &HashMap::new())
                .unwrap();
        // Page instance, B root, C root and the cycling node itself, left unexpanded.
        assert_eq!(expansion.layout_nodes.len(), 4);
        assert!(
            expansion
                .diagnostics
                .iter()
                .any(|diagnostic| diagnostic.code == ComponentDiagnosticCode::ComponentCycle)
        );
    }

    #[test]
    fn an_instance_decides_whether_it_fills_and_the_component_the_rest() {
        // A row of 200 with one instance of a component that is 40 wide.
        let width = |template: [&str; 2], instance: [&str; 2]| {
            let node = |id: &str,
                        kind: &str,
                        parent: Option<&str>,
                        children: &[&str],
                        w: f32,
                        mode: [&str; 2]| {
                serde_json::json!({
                    "id": id, "kind": kind, "name": id, "parent_id": parent, "children": children,
                    "visible": true, "locked": false,
                    "geometry": {"x": 0.0, "y": 0.0, "width": w, "height": 40.0, "rotation": 0.0},
                    "layout": "none", "size_mode": mode,
                    "min": [0.0, 0.0], "max": [10000.0, 10000.0], "paint": "none",
                    "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
                })
            };
            let row = serde_json::json!({"row": {"gap": 0.0, "padding": {"top": 0.0, "right": 0.0, "bottom": 0.0, "left": 0.0}, "align": "start"}});
            let mut frame = node("row", "frame", None, &["inst"], 200.0, ["fixed", "fixed"]);
            frame["layout"] = row.clone();
            let mut inst = node("inst", "instance", Some("row"), &[], 40.0, instance);
            inst["component_ref"] = "comp".into();
            let mut root = node("root", "frame", None, &["dot"], 40.0, template);
            root["layout"] = row;
            let dot = node("dot", "rect", Some("root"), &[], 10.0, ["fixed", "fixed"]);
            let doc = serde_json::json!({
                "manifest": {
                    "format_version": 1, "document_id": "doc-fill", "project_id": "proj-fill",
                    "title": "Fill", "created_at": "0", "updated_at": "0", "artwork_theme": "light",
                    "pages": [{"id": "page-1", "name": "Page 1", "nodes": [frame, inst],
                               "ordered_root_ids": ["row"]}],
                    "active_branch": null, "revision": 1
                },
                "tokens": [],
                "components": [{
                    "id": "comp", "name": "Part", "group": "Parts", "root_node_id": "root",
                    "nodes": [root, dot], "overrides_whitelist": [], "variant_axes": [], "variants": []
                }]
            });
            let session = ProjectionSession::open_profile(
                &doc.to_string(),
                200.0,
                40.0,
                ProjectionProfile::Shapes,
            )
            .expect("the document opens");
            let scene = session.scene().expect("a scene");
            scene
                .nodes
                .iter()
                .find(|n| n.id == "inst")
                .expect("the instance is drawn")
                .width
        };
        let (fixed, fill, hug) = (["fixed", "fixed"], ["fill", "fixed"], ["hug", "fixed"]);
        assert!(
            (width(fixed, fill) - 200.0).abs() < 0.01,
            "filled by the instance"
        );
        assert!(
            (width(hug, fill) - 200.0).abs() < 0.01,
            "filled by the instance"
        );
        assert!((width(fill, fixed) - 40.0).abs() < 0.01, "no longer filled");
        assert!((width(fill, fill) - 200.0).abs() < 0.01, "both");
        // Files from before: a difference between the two other modes is still the component's to decide.
        assert!(
            (width(hug, fixed) - 10.0).abs() < 0.01,
            "the component hugs its content"
        );
        assert!(
            (width(fixed, hug) - 40.0).abs() < 0.01,
            "the component is fixed"
        );
    }

    // layout.out-of-flow.1: an anchored instance, and an anchored node inside its component.
    #[test]
    fn out_of_flow_instance_and_anchored_template_child_render_at_their_anchors() {
        let node = |id: &str,
                    kind: &str,
                    parent: Option<&str>,
                    children: &[&str],
                    geo: [f32; 4],
                    rgb: [u8; 3]| {
            serde_json::json!({
                "id": id, "kind": kind, "name": id, "parent_id": parent, "children": children,
                "visible": true, "locked": false,
                "geometry": {"x": geo[0], "y": geo[1], "width": geo[2], "height": geo[3], "rotation": 0.0},
                "layout": "none", "size_mode": ["fixed", "fixed"],
                "min": [0.0, 0.0], "max": [10000.0, 10000.0],
                "paint": {"solid": {"r": rgb[0], "g": rgb[1], "b": rgb[2], "a": 255}},
                "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
            })
        };
        let mut dot = node(
            "dot",
            "rect",
            Some("badge-root"),
            &[],
            [0.0, 0.0, 10.0, 10.0],
            [255, 0, 0],
        );
        dot["placement"] = serde_json::json!({
            "x": {"kind": "end", "offset": 4.0}, "y": {"kind": "start", "offset": 4.0}
        });
        let badge_root = node(
            "badge-root",
            "frame",
            None,
            &["dot"],
            [0.0, 0.0, 40.0, 40.0],
            [0, 0, 255],
        );
        let card = node(
            "card",
            "frame",
            None,
            &["inst"],
            [0.0, 0.0, 200.0, 100.0],
            [255, 255, 255],
        );
        let mut inst = node(
            "inst",
            "instance",
            Some("card"),
            &[],
            [0.0, 0.0, 40.0, 40.0],
            [0, 0, 0],
        );
        inst["paint"] = serde_json::json!("none");
        inst["component_ref"] = "comp-badge".into();
        inst["placement"] = serde_json::json!({
            "x": {"kind": "end", "offset": 10.0}, "y": {"kind": "start", "offset": 10.0}
        });
        let doc = serde_json::json!({
            "manifest": {
                "format_version": 1, "document_id": "doc-oof-inst", "project_id": "proj-oof-inst",
                "title": "OOF instance", "created_at": "0", "updated_at": "0",
                "artwork_theme": "light",
                "pages": [{"id": "page-1", "name": "Page 1", "nodes": [card, inst],
                           "ordered_root_ids": ["card"]}],
                "active_branch": null, "revision": 1
            },
            "tokens": [],
            "components": [{
                "id": "comp-badge", "name": "Badge", "group": "Misc", "root_node_id": "badge-root",
                "nodes": [badge_root, dot], "overrides_whitelist": [],
                "variant_axes": [], "variants": []
            }]
        });
        let session = ProjectionSession::open_profile(
            &doc.to_string(),
            200.0,
            100.0,
            ProjectionProfile::Shapes,
        )
        .unwrap();
        let inst_box = session
            .scene()
            .unwrap()
            .nodes
            .iter()
            .find(|n| n.id == "inst")
            .map(|n| (n.x, n.y, n.width, n.height))
            .unwrap();
        assert_eq!(
            inst_box,
            (150.0, 10.0, 40.0, 40.0),
            "instance pinned 10 from the right/top"
        );
        let rgba = session.rgba().unwrap();
        let px = |x: usize, y: usize| {
            let i = (y * 200 + x) * 4;
            [rgba[i], rgba[i + 1], rgba[i + 2]]
        };
        assert_eq!(
            px(155, 15),
            [0, 0, 255],
            "template root painted at the anchored instance"
        );
        // dot: 4 from the template root's right edge and top: x = 150 + 40 - 4 - 10, y = 10 + 4.
        assert_eq!(
            px(180, 17),
            [255, 0, 0],
            "template child pinned inside the instance"
        );
        assert_eq!(px(165, 17), [0, 0, 255]);
    }

    fn responsive_json(overridden: &str) -> Value {
        let node = |id: &str, kind: &str, parent: Value, children: Vec<&str>, w: f32| {
            serde_json::json!({
                "id": id, "kind": kind, "name": id, "parent_id": parent, "children": children,
                "visible": true, "locked": false,
                "geometry": {"x": 0.0, "y": 0.0, "width": w, "height": 20.0, "rotation": 0.0},
                "layout": "none", "size_mode": ["fixed", "fixed"],
                "min": [0.0, 0.0], "max": [10000.0, 10000.0],
                "paint": {"solid": {"r": 10, "g": 20, "b": 30, "a": 255}},
                "asset_ref": null, "component_ref": null, "overrides": {}, "semantic_role": null
            })
        };
        let mut child = node("box", "rect", "root".into(), vec![], 40.0);
        let set = serde_json::json!([{"range_ids": ["phone"], "set": {"visible": false}}]);
        let mut root = node("root", "frame", Value::Null, vec!["box"], 100.0);
        root["paint"] = "none".into();
        let mut components = serde_json::json!([]);
        if overridden == "instance" {
            // The override lives on the component's inner layer and renders through the instance.
            let mut inner = node("inner", "rect", "tpl".into(), vec![], 40.0);
            inner["width_overrides"] = set;
            let mut template = node("tpl", "frame", Value::Null, vec!["inner"], 40.0);
            template["paint"] = "none".into();
            components = serde_json::json!([{"id": "card", "name": "Card", "root_node_id": "tpl",
                "nodes": [template, inner],
                "overrides_whitelist": []}]);
            child["kind"] = "instance".into();
            child["component_ref"] = "card".into();
            child["paint"] = "none".into();
        } else {
            child["width_overrides"] = set;
        }
        serde_json::json!({"manifest": {"format_version": 1, "document_id": "doc", "project_id": "proj",
            "title": "t", "created_at": "0", "updated_at": "0", "active_branch": null, "revision": 1,
            "breakpoints": [{"id": "phone", "name": "Phone", "min_width": 0.0, "max_width": 300.0}],
            "pages": [{"id": "page", "name": "P", "nodes": [root, child], "ordered_root_ids": ["root"]}]},
            "tokens": [], "components": components})
    }

    fn painted_alpha(session: &ProjectionSession) -> u8 {
        // Pixel inside the 40x20 box.
        let width = session.scene().unwrap().width as usize;
        session.rgba().unwrap()[(10 * width + 10) * 4 + 3]
    }

    #[test]
    fn width_override_visibility_reaches_painting_patching_and_instances() {
        for kind in ["node", "instance"] {
            let json = responsive_json(kind).to_string();
            // The root is fixed at 100 px, so it is in the phone range at any viewport.
            let mut session =
                ProjectionSession::open_profile(&json, 400.0, 100.0, ProjectionProfile::Shapes)
                    .unwrap();
            assert_eq!(painted_alpha(&session), 0, "{kind} hidden in range");
            // Widening the root leaves the range: the layer comes back.
            session
                .patch(
                    1,
                    2,
                    400.0,
                    100.0,
                    ProjectionProfile::Shapes,
                    &[NodeChange {
                        id: "root".to_string(),
                        fields: serde_json::from_value(serde_json::json!({"geometry":
                            {"x": 0.0, "y": 0.0, "width": 350.0, "height": 20.0, "rotation": 0.0}}))
                        .unwrap(),
                    }],
                )
                .unwrap();
            assert_eq!(
                painted_alpha(&session),
                255,
                "{kind} visible outside the range"
            );
        }
    }

    /// `icons.1`: a key that is drawn and missing from the list of a layer shows a warning on the
    /// canvas. Icons on the page, resized, recolored, swapped and in an instance warn of nothing.
    #[test]
    fn icons_project_without_a_warning_and_are_picked_by_their_box() {
        let cases: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/icons-cases.json"
        ))
        .unwrap();
        let session = ProjectionSession::open_profile(
            &cases["document"].to_string(),
            400.0,
            300.0,
            ProjectionProfile::Shapes,
        )
        .unwrap();
        let scene = session.scene().unwrap();
        assert!(scene.diagnostics.is_empty(), "{:?}", scene.diagnostics);
        for id in [
            "line", "fixed", "named", "bound", "filled", "covered", "detached",
        ] {
            let node = scene.nodes.iter().find(|n| n.id == id).unwrap();
            assert!(node.painted && node.hit.is_none(), "{id}");
        }
    }
}
