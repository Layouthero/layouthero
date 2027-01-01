//! Optional paint, vector and text effects. Format version stays 1.
//! Documents that omit `surface` parse unchanged.

use crate::{Id, Node, ValidationError};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// 8-bit sRGB color.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rgba {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: u8,
}

/// Authored corner radii in order TL, TR, BR, BL.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CornerRadii {
    pub radii: [f32; 4],
    pub smooth: f32,
    pub proportion_lock: bool,
}

/// One gradient color stop.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GradientStop {
    pub id: String,
    pub offset: f32,
    pub color: Rgba,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub color_token: Option<String>,
    /// 0 to 1, multiplied into the alpha of the token (`tokens.types.2`).
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub color_opacity: Option<f64>,
}

/// Linear, radial or angular gradient in normalized node space.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Gradient {
    Linear {
        x0: f32,
        y0: f32,
        x1: f32,
        y1: f32,
        stops: Vec<GradientStop>,
    },
    Radial {
        cx: f32,
        cy: f32,
        r: f32,
        stops: Vec<GradientStop>,
    },
    Angular {
        cx: f32,
        cy: f32,
        rotation: f32,
        stops: Vec<GradientStop>,
    },
}

/// How an image fill is scaled into its node box. Absent means [`ImageScaleMode::Fill`], which is
/// what documents written before scale modes always drew.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageScaleMode {
    /// Cover the box, keep the aspect ratio, centre, crop the overflow (CSS `cover`).
    Fill,
    /// Fit entirely inside the box, keep the aspect ratio, centre, leave the rest empty (CSS `contain`).
    Fit,
    /// Natural size (1 image px = 1 CSS px), centred, cropped to the box (CSS `object-fit: none`).
    Crop,
    /// Repeat at natural size times `tile_scale`, from the box's top-left corner.
    Tile,
}

/// Smallest accepted `tile_scale`.
pub const MIN_TILE_SCALE: f32 = 0.05;
/// Largest accepted `tile_scale`.
pub const MAX_TILE_SCALE: f32 = 16.0;

/// A fill paint stacked on a node.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FillPaint {
    Solid {
        color: Rgba,
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        color_token: Option<String>,
        /// 0 to 1, multiplied into the alpha of the token (`tokens.types.2`).
        #[serde(
            default,
            deserialize_with = "present",
            skip_serializing_if = "Option::is_none"
        )]
        color_opacity: Option<f64>,
    },
    Image {
        asset_ref: String,
        status: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        repair_ref: Option<String>,
        /// Absent = `fill`. Omitted when absent so older documents keep their bytes.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        scale_mode: Option<ImageScaleMode>,
        /// Only with `scale_mode: tile`; absent = 1.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tile_scale: Option<f32>,
    },
    Gradient {
        gradient: Gradient,
    },
}

/// One layer in a fill stack. Index 0 is painted first.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FillLayer {
    pub id: String,
    pub visible: bool,
    pub opacity: f32,
    pub blend: String,
    pub paint: FillPaint,
}

/// Stroke alignment relative to the path.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StrokeAlign {
    Inner,
    Center,
    Outer,
}

/// A side of a box a stroke can be limited to, in the order they are written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StrokeSide {
    Top,
    Right,
    Bottom,
    Left,
}

/// A stroke in the stack.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StrokeLayer {
    pub id: String,
    pub visible: bool,
    pub thickness: f32,
    pub align: StrokeAlign,
    pub cap: String,
    pub join: String,
    pub dash: Vec<f32>,
    pub color: Rgba,
    /// Chosen sides of a box; absent: all four (`paint.strokes.2`).
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub sides: Option<Vec<StrokeSide>>,
    /// `corners`: a whole dash stands on every corner (`paint.strokes.2`).
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub dash_fit: Option<String>,
    /// A gradient or image painted in place of `color` (`paint.strokes.2`).
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub paint: Option<FillPaint>,
    /// What stands at the start of an open path (`shapes.1`): a word of
    /// [`crate::shapes::STROKE_HEADS`].
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub start_head: Option<String>,
    /// The same at its end.
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub end_head: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub color_token: Option<String>,
    /// 0 to 1, multiplied into the alpha of the token (`tokens.types.2`).
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub color_opacity: Option<f64>,
    /// A numeric token that gives `thickness` (`tokens.bindings.3`).
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub width_token: Option<String>,
}

/// A key that is written has a value: `null` is refused, as in the TypeScript core.
pub(crate) fn present<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(deserializer).map(Some)
}

/// Inner or outer shadow. Layout size ignores it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ShadowEffect {
    pub id: String,
    pub visible: bool,
    pub kind: String,
    pub blur: f32,
    pub spread: f32,
    pub offset_x: f32,
    pub offset_y: f32,
    pub color: Rgba,
    /// Outer only: also drawn under the layer's own box (`paint.effects.2`).
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub behind: Option<bool>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub color_token: Option<String>,
    /// 0 to 1, multiplied into the alpha of the token (`tokens.types.2`).
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub color_opacity: Option<f64>,
}

/// Background or layer blur, always masked to the node.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BlurEffect {
    pub kind: String,
    pub radius: f32,
    /// A radius that changes across the box (`paint.effects.2`).
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub progressive: Option<ProgressiveBlur>,
}

/// The radius is `start` at the first point and that of the blur at the second; fractions of the box.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ProgressiveBlur {
    pub x0: f32,
    pub y0: f32,
    pub x1: f32,
    pub y1: f32,
    pub start: f32,
}

/// How many blurs a layer can have beside its first one.
pub const MAX_MORE_BLURS: usize = 3;

impl NodeSurface {
    /// The blurs of the surface in the order they apply, `blur` first.
    pub fn blurs(&self) -> impl Iterator<Item = &BlurEffect> {
        self.blur.iter().chain(self.more_blur.iter().flatten())
    }
}

impl BlurEffect {
    /// Whether the blur changes any pixel.
    #[must_use]
    pub fn draws(&self) -> bool {
        self.radius != 0.0 || self.progressive.is_some_and(|p| p.start != 0.0)
    }
}

/// Group or layer blend, with isolation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BlendIsolation {
    pub mode: String,
    pub isolated: bool,
}

/// Alpha or vector mask. `mask_id` must not be an ancestor.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MaskDef {
    pub kind: String,
    pub mask_id: String,
}

/// Boolean operation that keeps its arguments editable.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BooleanDef {
    pub op: String,
    pub argument_ids: Vec<String>,
}

/// A 2D point.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Vec2 {
    pub x: f32,
    pub y: f32,
}

/// Cubic Bézier in node-local space.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CubicCurve {
    pub id: String,
    pub p0: Vec2,
    pub c1: Vec2,
    pub c2: Vec2,
    pub p1: Vec2,
}

/// Shared vertex of a vector network.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VectorVertex {
    pub id: String,
    pub x: f32,
    pub y: f32,
}

/// Edge between two vertex ids.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VectorEdge {
    pub id: String,
    pub a: String,
    pub b: String,
}

/// Fillable region. `open` is set when an edge is removed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VectorRegion {
    pub id: String,
    pub edge_ids: Vec<String>,
    pub open: bool,
}

/// Vector network topology.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VectorNetwork {
    pub vertices: Vec<VectorVertex>,
    pub edges: Vec<VectorEdge>,
    pub regions: Vec<VectorRegion>,
}

/// Non-destructive image correction.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ImageAdjust {
    pub exposure: f32,
    pub saturation: f32,
    pub contrast: f32,
    pub decode: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_good: Option<Rgba>,
}

/// Paragraph direction, ligatures and fallback face.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TextComposition {
    pub direction: String,
    pub ligatures: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallback_font_id: Option<String>,
}

/// Optional effect payload on a node.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct NodeSurface {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub corners: Option<CornerRadii>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fills: Option<Vec<FillLayer>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strokes: Option<Vec<StrokeLayer>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shadows: Option<Vec<ShadowEffect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blur: Option<BlurEffect>,
    /// Further blurs, applied after `blur`; only beside it (`paint.effects.2`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub more_blur: Option<Vec<BlurEffect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blend: Option<BlendIsolation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mask: Option<MaskDef>,
    #[serde(rename = "boolean", default, skip_serializing_if = "Option::is_none")]
    pub boolean_op: Option<BooleanDef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub curves: Option<Vec<CubicCurve>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub network: Option<VectorNetwork>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_adjust: Option<ImageAdjust>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_composition: Option<TextComposition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path_open: Option<bool>,
    /// Fills and strokes are drawn on the letters of a text, fills over an image
    /// (`paint.on-content.1`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub on_content: Option<bool>,
    /// The grid the curves are written on; they are drawn to fit the layer's box (`icons.1`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drawing_box: Option<serde_json::Value>,
    /// `nonzero`: the closed outlines are filled together, so an inner one cuts a hole (`icons.1`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_rule: Option<serde_json::Value>,
    /// The size the points were written for; they are drawn times box over `path_box` (`paint.path-box.1`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path_box: Option<serde_json::Value>,
    /// The curves are the computed outline of a shape, so their straight sides may be drawn as
    /// the lines they are. Never read from or written to a document.
    #[serde(skip)]
    pub computed_outline: bool,
}

/// The blend modes of fills and layers beside `normal`: the CSS words.
pub const BLEND_MODES: [&str; 15] = [
    "darken",
    "multiply",
    "color-burn",
    "lighten",
    "screen",
    "color-dodge",
    "overlay",
    "soft-light",
    "hard-light",
    "difference",
    "exclusion",
    "hue",
    "saturation",
    "color",
    "luminosity",
];

/// Whether `mode` is `normal` or a mode of [`BLEND_MODES`].
#[must_use]
pub fn is_blend_mode(mode: &str) -> bool {
    mode == "normal" || BLEND_MODES.contains(&mode)
}

/// `src` mixed with the backdrop `dst` by a mode, without their opacities (W3C compositing and
/// blending); `None` for a word that is no mode. Mirrors `blendColor`.
#[must_use]
// The mixed values are clamped to a byte before the cast.
#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
pub fn blend_color(mode: &str, src: [u8; 3], dst: [u8; 3]) -> Option<[u8; 3]> {
    let whole_numbers = |of: fn(u32, u32) -> u32| {
        std::array::from_fn(|i| u8::try_from(of(u32::from(src[i]), u32::from(dst[i]))).unwrap_or(0))
    };
    match mode {
        "normal" => return Some(src),
        // Multiply and screen keep the whole-number arithmetic they always had.
        "multiply" => return Some(whole_numbers(|s, d| (s * d) / 255)),
        "screen" => return Some(whole_numbers(|s, d| 255 - ((255 - s) * (255 - d)) / 255)),
        _ => {}
    }
    let s = src.map(|c| f64::from(c) / 255.0);
    let b = dst.map(|c| f64::from(c) / 255.0);
    let mixed = match mode {
        "hue" => with_lum(with_sat(s, sat(b)), lum(b)),
        "saturation" => with_lum(with_sat(b, sat(s)), lum(b)),
        "color" => with_lum(s, lum(b)),
        "luminosity" => with_lum(b, lum(s)),
        _ => {
            let channel = separable(mode)?;
            std::array::from_fn(|i| channel(b[i], s[i]))
        }
    };
    Some(mixed.map(|value| (value.clamp(0.0, 1.0) * 255.0).round() as u8))
}

/// One channel of a separable mode: `s` over the backdrop `b`, both `0..=1`.
fn separable(mode: &str) -> Option<fn(f64, f64) -> f64> {
    fn hard_light(b: f64, s: f64) -> f64 {
        if s <= 0.5 {
            b * 2.0 * s
        } else {
            b + (2.0 * s - 1.0) - b * (2.0 * s - 1.0)
        }
    }
    Some(match mode {
        "darken" => f64::min,
        "lighten" => f64::max,
        "color-burn" => |b, s| {
            if b >= 1.0 {
                1.0
            } else if s <= 0.0 {
                0.0
            } else {
                1.0 - f64::min(1.0, (1.0 - b) / s)
            }
        },
        "color-dodge" => |b, s| {
            if b <= 0.0 {
                0.0
            } else if s >= 1.0 {
                1.0
            } else {
                f64::min(1.0, b / (1.0 - s))
            }
        },
        "overlay" => |b, s| hard_light(s, b),
        "soft-light" => |b, s| {
            if s <= 0.5 {
                return b - (1.0 - 2.0 * s) * b * (1.0 - b);
            }
            let d = if b <= 0.25 {
                ((16.0 * b - 12.0) * b + 4.0) * b
            } else {
                b.sqrt()
            };
            b + (2.0 * s - 1.0) * (d - b)
        },
        "hard-light" => hard_light,
        "difference" => |b, s| (b - s).abs(),
        "exclusion" => |b, s| b + s - 2.0 * b * s,
        _ => return None,
    })
}

fn lum([r, g, b]: [f64; 3]) -> f64 {
    0.3 * r + 0.59 * g + 0.11 * b
}

fn low_and_high(color: [f64; 3]) -> (f64, f64) {
    (
        color.iter().copied().fold(f64::INFINITY, f64::min),
        color.iter().copied().fold(f64::NEG_INFINITY, f64::max),
    )
}

fn with_lum(color: [f64; 3], value: f64) -> [f64; 3] {
    let moved = color.map(|c| c + (value - lum(color)));
    let l = lum(moved);
    let (low, high) = low_and_high(moved);
    let mut out = moved;
    if low < 0.0 {
        out = out.map(|c| l + ((c - l) * l) / (l - low));
    }
    if high > 1.0 {
        out = out.map(|c| l + ((c - l) * (1.0 - l)) / (high - l));
    }
    out
}

fn sat(color: [f64; 3]) -> f64 {
    let (low, high) = low_and_high(color);
    high - low
}

fn with_sat(color: [f64; 3], value: f64) -> [f64; 3] {
    let mut order = [0, 1, 2];
    order.sort_by(|a, b| color[*a].total_cmp(&color[*b]));
    let [low, mid, high] = order;
    let mut out = [0.0; 3];
    if color[high] > color[low] {
        out[mid] = ((color[mid] - color[low]) * value) / (color[high] - color[low]);
        out[high] = value;
    }
    out
}

/// One channel of a mode that mixes channel by channel; `None` for any other word.
#[must_use]
pub fn blend_channel(mode: &str, src: u8, dst: u8) -> Option<u8> {
    if matches!(mode, "hue" | "saturation" | "color" | "luminosity") {
        return None;
    }
    blend_color(mode, [src; 3], [dst; 3]).map(|out| out[0])
}

/// Scale authored radii so adjacent corners cannot cross.
#[must_use]
pub fn resolve_corner_radii(width: f32, height: f32, corners: &CornerRadii) -> ([f32; 4], bool) {
    let [tl, tr, br, bl] = corners.radii;
    let mut scale = 1.0_f32;
    let mut limit = |sum: f32, span: f32| {
        if sum > span && sum > 0.0 {
            scale = scale.min(span / sum);
        }
    };
    limit(tl + tr, width.max(0.0));
    limit(bl + br, width.max(0.0));
    limit(tl + bl, height.max(0.0));
    limit(tr + br, height.max(0.0));
    (
        [tl * scale, tr * scale, br * scale, bl * scale],
        scale < 1.0 - 1e-6,
    )
}

/// True when resolved radii would intersect.
#[must_use]
pub fn arcs_overlap(width: f32, height: f32, radii: [f32; 4]) -> bool {
    let [tl, tr, br, bl] = radii;
    let eps = 1e-4;
    tl + tr > width + eps
        || bl + br > width + eps
        || tl + bl > height + eps
        || tr + br > height + eps
}

/// Sample a gradient at normalized coordinates.
#[must_use]
pub fn sample_gradient(gradient: &Gradient, u: f32, v: f32) -> Rgba {
    let t = match gradient {
        Gradient::Linear { x0, y0, x1, y1, .. } => {
            let dx = x1 - x0;
            let dy = y1 - y0;
            let len2 = dx * dx + dy * dy;
            if len2 == 0.0 {
                0.0
            } else {
                ((u - x0) * dx + (v - y0) * dy) / len2
            }
        }
        Gradient::Radial { cx, cy, r, .. } => {
            let distance = (u - cx).hypot(v - cy);
            if *r == 0.0 { 0.0 } else { distance / r }
        }
        Gradient::Angular {
            cx, cy, rotation, ..
        } => {
            let degrees = (v - cy).atan2(u - cx).to_degrees() - rotation;
            let wrapped = ((degrees % 360.0) + 360.0) % 360.0;
            wrapped / 360.0
        }
    };
    let stops = gradient_stops(gradient);
    sample_stops(stops, t.clamp(0.0, 1.0))
}

fn gradient_stops(gradient: &Gradient) -> Vec<&GradientStop> {
    let mut stops: Vec<&GradientStop> = match gradient {
        Gradient::Linear { stops, .. }
        | Gradient::Radial { stops, .. }
        | Gradient::Angular { stops, .. } => stops.iter().collect(),
    };
    stops.sort_by(|a, b| {
        a.offset
            .partial_cmp(&b.offset)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    stops
}

fn sample_stops(stops: Vec<&GradientStop>, t: f32) -> Rgba {
    let Some(first) = stops.first() else {
        return Rgba {
            r: 0,
            g: 0,
            b: 0,
            a: 0,
        };
    };
    if t <= first.offset {
        return first.color;
    }
    let last = stops[stops.len() - 1];
    if t >= last.offset {
        return last.color;
    }
    for pair in stops.windows(2) {
        let left = pair[0];
        let right = pair[1];
        if t <= right.offset {
            let span = right.offset - left.offset;
            let local = if span == 0.0 {
                0.0
            } else {
                (t - left.offset) / span
            };
            return lerp_rgba(left.color, right.color, local);
        }
    }
    last.color
}

fn lerp_rgba(a: Rgba, b: Rgba, t: f32) -> Rgba {
    let channel = |from: u8, to: u8| -> u8 {
        let value = f32::from(from) + (f32::from(to) - f32::from(from)) * t;
        value.round().clamp(0.0, 255.0) as u8
    };
    Rgba {
        r: channel(a.r, b.r),
        g: channel(a.g, b.g),
        b: channel(a.b, b.b),
        a: channel(a.a, b.a),
    }
}

/// Exporter result for an angular gradient.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AngularExport {
    pub ok: bool,
    pub object_id: String,
    pub warning: Option<String>,
    pub offer: Option<String>,
}

/// Angular gradients fall back to a raster offer when the exporter lacks them.
#[must_use]
pub fn export_angular(
    object_id: &str,
    gradient: &Gradient,
    angular_supported: bool,
) -> AngularExport {
    let angular = matches!(gradient, Gradient::Angular { .. });
    if !angular || angular_supported {
        return AngularExport {
            ok: true,
            object_id: object_id.to_string(),
            warning: None,
            offer: None,
        };
    }
    AngularExport {
        ok: false,
        object_id: object_id.to_string(),
        warning: Some(format!(
            "Object {object_id} uses an angular gradient that this exporter cannot write as vectors"
        )),
        offer: Some("raster".to_string()),
    }
}

/// Areas of two rectangles: union, subtract, intersect, xor.
#[must_use]
pub fn boolean_areas(a: (f32, f32, f32, f32), b: (f32, f32, f32, f32)) -> (f32, f32, f32, f32) {
    let area = |box_: (f32, f32, f32, f32)| (box_.2.max(0.0)) * (box_.3.max(0.0));
    let shared = intersection_area(a, b);
    let area_a = area(a);
    let area_b = area(b);
    (
        area_a + area_b - shared,
        area_a - shared,
        shared,
        area_a + area_b - 2.0 * shared,
    )
}

fn intersection_area(a: (f32, f32, f32, f32), b: (f32, f32, f32, f32)) -> f32 {
    let x0 = a.0.max(b.0);
    let y0 = a.1.max(b.1);
    let x1 = (a.0 + a.2).min(b.0 + b.2);
    let y1 = (a.1 + a.3).min(b.1 + b.3);
    (x1 - x0).max(0.0) * (y1 - y0).max(0.0)
}

/// Split a cubic at `t` with de Casteljau.
#[must_use]
pub fn split_cubic(curve: &CubicCurve, t: f32) -> (CubicCurve, CubicCurve) {
    let lerp = |p: Vec2, q: Vec2| Vec2 {
        x: p.x + (q.x - p.x) * t,
        y: p.y + (q.y - p.y) * t,
    };
    let p01 = lerp(curve.p0, curve.c1);
    let p12 = lerp(curve.c1, curve.c2);
    let p23 = lerp(curve.c2, curve.p1);
    let p012 = lerp(p01, p12);
    let p123 = lerp(p12, p23);
    let mid = lerp(p012, p123);
    (
        CubicCurve {
            id: format!("{}-a", curve.id),
            p0: curve.p0,
            c1: p01,
            c2: p012,
            p1: mid,
        },
        CubicCurve {
            id: format!("{}-b", curve.id),
            p0: mid,
            c1: p123,
            c2: p23,
            p1: curve.p1,
        },
    )
}

/// Point on a cubic at parameter `t` (0..1).
#[must_use]
pub fn cubic_at(curve: &CubicCurve, t: f32) -> Vec2 {
    let mt = 1.0 - t;
    let a = mt * mt * mt;
    let b = 3.0 * mt * mt * t;
    let c = 3.0 * mt * t * t;
    let d = t * t * t;
    Vec2 {
        x: a * curve.p0.x + b * curve.c1.x + c * curve.c2.x + d * curve.p1.x,
        y: a * curve.p0.y + b * curve.c1.y + c * curve.c2.y + d * curve.p1.y,
    }
}

/// Maximum distance between the original cubic and the two halves, over `samples` points.
#[must_use]
pub fn curve_split_deviation(curve: &CubicCurve, t: f32, samples: usize) -> f32 {
    let (left, right) = split_cubic(curve, t);
    let mut max = 0.0_f32;
    let last = samples.saturating_sub(1).max(1) as f32;
    for i in 0..samples {
        let u = i as f32 / last;
        let original = cubic_at(curve, u);
        let piece = if u <= t {
            let local = if t == 0.0 { 0.0 } else { u / t };
            cubic_at(&left, local)
        } else {
            let local = if t == 1.0 { 1.0 } else { (u - t) / (1.0 - t) };
            cubic_at(&right, local)
        };
        max = max.max((original.x - piece.x).hypot(original.y - piece.y));
    }
    max
}

/// Move a shared vertex. Edges keep their vertex ids.
#[must_use]
pub fn move_vertex(network: &VectorNetwork, vertex_id: &str, x: f32, y: f32) -> VectorNetwork {
    let mut next = network.clone();
    for vertex in &mut next.vertices {
        if vertex.id == vertex_id {
            vertex.x = x;
            vertex.y = y;
        }
    }
    next
}

/// Delete one edge and open regions that used it. Neighbor edges stay.
#[must_use]
pub fn delete_edge(network: &VectorNetwork, edge_id: &str) -> VectorNetwork {
    let mut next = network.clone();
    next.edges.retain(|edge| edge.id != edge_id);
    for region in &mut next.regions {
        if region.edge_ids.iter().any(|id| id == edge_id) {
            region.open = true;
            region.edge_ids.retain(|id| id != edge_id);
        }
    }
    next
}

/// How far an outer shadow extends past the geometry. Inner shadows stay at 0.
#[must_use]
pub fn shadow_margin(shadow: &ShadowEffect) -> (f32, f32, f32, f32) {
    if !shadow.visible || shadow.kind == "inner" {
        return (0.0, 0.0, 0.0, 0.0);
    }
    // The painter's Gaussian (sigma = blur / 2) has ink up to 3 sigma.
    let expand = (shadow.blur.max(0.0) * 1.5).ceil() + shadow.spread;
    (
        (expand - shadow.offset_x).max(0.0),
        (expand - shadow.offset_y).max(0.0),
        (expand + shadow.offset_x).max(0.0),
        (expand + shadow.offset_y).max(0.0),
    )
}

/// Apply exposure, contrast and saturation. Interrupted decodes return the last good color.
#[must_use]
pub fn apply_image_adjust(color: Rgba, adjust: &ImageAdjust) -> Rgba {
    if adjust.decode == "interrupted" {
        if let Some(last) = adjust.last_good {
            return last;
        }
    }
    let exposure = 2.0_f32.powf(adjust.exposure);
    let channels = [color.r, color.g, color.b].map(|channel| {
        let exposed = f32::from(channel) * exposure;
        (exposed - 128.0) * (1.0 + adjust.contrast) + 128.0
    });
    let luma = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    let sat = 1.0 + adjust.saturation;
    let rgb = channels.map(|channel| {
        let value = luma + (channel - luma) * sat;
        value.round().clamp(0.0, 255.0) as u8
    });
    Rgba {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        a: color.a,
    }
}

/// Box-blur `pixels` and copy the result only inside `glass`. Returns preview quality.
#[must_use]
pub fn blur_backdrop(
    pixels: &[u8],
    width: u32,
    height: u32,
    glass: (f32, f32, f32, f32),
    radius: f32,
    budget: f32,
) -> (Vec<u8>, Vec<u8>, &'static str) {
    let area = glass.2.max(0.0) * glass.3.max(0.0);
    let reduced = radius * area > budget;
    let preview_radius = if reduced { 0.0 } else { radius };
    let preview = masked_blur(pixels, width, height, glass, preview_radius);
    let export_image = masked_blur(pixels, width, height, glass, radius);
    (
        preview,
        export_image,
        if reduced { "reduced" } else { "full" },
    )
}

fn masked_blur(
    pixels: &[u8],
    width: u32,
    height: u32,
    glass: (f32, f32, f32, f32),
    radius: f32,
) -> Vec<u8> {
    let blurred = box_blur(pixels, width, height, radius);
    let mut out = pixels.to_vec();
    let x0 = glass.0.floor().max(0.0) as u32;
    let y0 = glass.1.floor().max(0.0) as u32;
    let x1 = ((glass.0 + glass.2).ceil() as u32).min(width);
    let y1 = ((glass.1 + glass.3).ceil() as u32).min(height);
    for y in y0..y1 {
        for x in x0..x1 {
            let i = ((y * width + x) * 4) as usize;
            out[i..i + 4].copy_from_slice(&blurred[i..i + 4]);
        }
    }
    out
}

fn box_blur(pixels: &[u8], width: u32, height: u32, radius: f32) -> Vec<u8> {
    if radius <= 0.0 {
        return pixels.to_vec();
    }
    let r = radius.floor() as i32;
    let kernel = (r * 2 + 1) as i32;
    let mut horizontal = vec![0_u8; pixels.len()];
    for y in 0..height as i32 {
        for x in 0..width as i32 {
            let mut sums = [0_i32; 4];
            for k in -r..=r {
                let sx = (x + k).clamp(0, width as i32 - 1);
                let i = ((y as u32 * width + sx as u32) * 4) as usize;
                for c in 0..4 {
                    sums[c] += i32::from(pixels[i + c]);
                }
            }
            let o = ((y as u32 * width + x as u32) * 4) as usize;
            for c in 0..4 {
                horizontal[o + c] = (sums[c] / kernel) as u8;
            }
        }
    }
    let mut out = vec![0_u8; pixels.len()];
    for y in 0..height as i32 {
        for x in 0..width as i32 {
            let mut sums = [0_i32; 4];
            for k in -r..=r {
                let sy = (y + k).clamp(0, height as i32 - 1);
                let i = ((sy as u32 * width + x as u32) * 4) as usize;
                for c in 0..4 {
                    sums[c] += i32::from(horizontal[i + c]);
                }
            }
            let o = ((y as u32 * width + x as u32) * 4) as usize;
            for c in 0..4 {
                out[o + c] = (sums[c] / kernel) as u8;
            }
        }
    }
    out
}

/// Deterministic stand-in color for an image asset id.
///
/// Deprecated (D06): no painter or preview uses it any more; image fills draw the decoded
/// pixels of the registered asset. Kept so the public API does not break.
#[must_use]
pub fn builtin_image_rgba(asset_ref: &str) -> Rgba {
    match asset_ref {
        "test-red" => Rgba {
            r: 255,
            g: 0,
            b: 0,
            a: 255,
        },
        "test-green" => Rgba {
            r: 0,
            g: 255,
            b: 0,
            a: 255,
        },
        _ => {
            let mut hash: u32 = 0;
            for byte in asset_ref.bytes() {
                hash = hash.wrapping_mul(167).wrapping_add(u32::from(byte));
            }
            Rgba {
                r: (hash & 255) as u8,
                g: ((hash >> 8) & 255) as u8,
                b: ((hash >> 16) & 255) as u8,
                a: 255,
            }
        }
    }
}

/// Inside a rounded rectangle. Radii are TL, TR, BR, BL and must not overlap.
#[must_use]
pub fn rounded_rect_contains(
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    radii: [f32; 4],
    px: f32,
    py: f32,
) -> bool {
    if px < x || py < y || px >= x + w || py >= y + h {
        return false;
    }
    let [tl, tr, br, bl] = radii;
    let lx = px - x;
    let ly = py - y;
    let (cx, cy, radius) = if lx < tl && ly < tl {
        (tl, tl, tl)
    } else if lx > w - tr && ly < tr {
        (w - tr, tr, tr)
    } else if lx > w - br && ly > h - br {
        (w - br, h - br, br)
    } else if lx < bl && ly > h - bl {
        (bl, h - bl, bl)
    } else {
        return true;
    };
    if radius <= 0.0 {
        return true;
    }
    let dx = lx - cx;
    let dy = ly - cy;
    dx * dx + dy * dy <= radius * radius
}

/// Inside a rounded rectangle with continuous-curvature ("squircle") corners.
///
/// `smooth` is 0..=1. Each corner arc of radius `r` becomes a superellipse that starts
/// `r * (1 + smooth)` away from the box corner along both edges, with exponent `2 + 2 * smooth`.
/// The curve is tangent to the edges, so it blends in without a visible seam, and it never leaves
/// the box. When neighbouring corner extents would overlap they are scaled down together.
/// `smooth == 0` (or any radius that is zero) is exactly [`rounded_rect_contains`].
#[must_use]
pub fn smooth_rounded_rect_contains(
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    radii: [f32; 4],
    smooth: f32,
    px: f32,
    py: f32,
) -> bool {
    if !(smooth > 0.0) {
        return rounded_rect_contains(x, y, w, h, radii, px, py);
    }
    if px < x || py < y || px >= x + w || py >= y + h {
        return false;
    }
    let smooth = smooth.min(1.0);
    let [tl, tr, br, bl] = radii.map(|r| r * (1.0 + smooth));
    let mut scale = 1.0_f32;
    let mut limit = |sum: f32, span: f32| {
        if sum > span && sum > 0.0 {
            scale = scale.min(span / sum);
        }
    };
    limit(tl + tr, w);
    limit(bl + br, w);
    limit(tl + bl, h);
    limit(tr + br, h);
    let [tl, tr, br, bl] = [tl * scale, tr * scale, br * scale, bl * scale];
    let exponent = 2.0 + 2.0 * smooth;
    let lx = px - x;
    let ly = py - y;
    // (extent, distance inward from the corner along x, along y)
    let (extent, ax, ay) = if lx < tl && ly < tl {
        (tl, tl - lx, tl - ly)
    } else if lx > w - tr && ly < tr {
        (tr, lx - (w - tr), tr - ly)
    } else if lx > w - br && ly > h - br {
        (br, lx - (w - br), ly - (h - br))
    } else if lx < bl && ly > h - bl {
        (bl, bl - lx, ly - (h - bl))
    } else {
        return true;
    };
    if extent <= 0.0 {
        return true;
    }
    (ax / extent).powf(exponent) + (ay / extent).powf(exponent) <= 1.0
}

/// What the items of a saved style must satisfy, by the rules of the same items on a layer.
pub(crate) fn validate_style_items(items: &NodeSurface) -> Result<(), ValidationError> {
    // The corners of a style are the corners of a surface, checked as such.
    if let Some(corners) = &items.corners {
        if corners
            .radii
            .iter()
            .any(|radius| !radius.is_finite() || *radius < 0.0)
        {
            return Err(ValidationError::InvalidFormat(
                "surface.corners.radii must be finite and >= 0".to_string(),
            ));
        }
        if !corners.smooth.is_finite() || !(0.0..=1.0).contains(&corners.smooth) {
            return Err(ValidationError::InvalidFormat(
                "surface.corners.smooth must be between 0 and 1".to_string(),
            ));
        }
    }
    if let Some(message) = crate::surface_tokens::item_factor_error(items) {
        return Err(ValidationError::InvalidFormat(message));
    }
    for fill in items.fills.iter().flatten() {
        validate_paint(&fill.paint)?;
    }
    for stroke in items.strokes.iter().flatten() {
        if !(stroke.thickness.is_finite() && stroke.thickness >= 0.0) {
            return Err(ValidationError::InvalidFormat(
                "stroke thickness must be >= 0".to_string(),
            ));
        }
        validate_stroke_fields(stroke)?;
    }
    for shadow in items.shadows.iter().flatten() {
        let offsets = [shadow.offset_x, shadow.offset_y];
        let sizes = [shadow.blur, shadow.spread];
        if !offsets.iter().all(|value| value.is_finite())
            || !sizes.iter().all(|value| value.is_finite() && *value >= 0.0)
        {
            return Err(ValidationError::InvalidFormat(
                "a shadow needs finite offsets, and a blur and spread of at least 0".to_string(),
            ));
        }
    }
    validate_effects(items)?;
    Ok(())
}

/// Validate a surface against the node graph.
pub fn validate_surface(
    surface: &NodeSurface,
    nodes_by_id: &HashMap<&str, &Node>,
    node: &Node,
) -> Result<(), ValidationError> {
    if let Some(corners) = &surface.corners {
        if corners
            .radii
            .iter()
            .any(|radius| !radius.is_finite() || *radius < 0.0)
        {
            return Err(ValidationError::InvalidFormat(
                "surface.corners.radii must be finite and >= 0".to_string(),
            ));
        }
        if !corners.smooth.is_finite() || !(0.0..=1.0).contains(&corners.smooth) {
            return Err(ValidationError::InvalidFormat(
                "surface.corners.smooth must be between 0 and 1".to_string(),
            ));
        }
    }
    if let Some(message) = crate::surface_tokens::item_factor_error(surface) {
        return Err(ValidationError::InvalidFormat(format!(
            "node {}: surface.{message}",
            node.id
        )));
    }
    for fill in surface.fills.iter().flatten() {
        validate_paint(&fill.paint)?;
    }
    for stroke in surface.strokes.iter().flatten() {
        validate_stroke_fields(stroke)?;
    }
    validate_effects(surface)?;
    if surface.on_content == Some(false) {
        return Err(ValidationError::InvalidFormat(
            "surface.on_content must be true".to_string(),
        ));
    }
    if let Some(msg) = crate::icons::drawing_box_error(surface.drawing_box.as_ref())
        .or_else(|| crate::path_box::path_box_error(surface))
    {
        return Err(ValidationError::InvalidFormat(msg));
    }
    if surface.path_open == Some(true) {
        if let Some(strokes) = &surface.strokes {
            if strokes
                .iter()
                .any(|stroke| !matches!(stroke.align, StrokeAlign::Center))
            {
                return Err(ValidationError::InvalidFormat(
                    "An open path can only have its stroke on the center of the line. Set the stroke to Center.".to_string(),
                ));
            }
        }
    }
    if let Some(mask) = &surface.mask {
        if mask.mask_id == node.id.as_str()
            || is_ancestor(nodes_by_id, node.id.as_str(), &mask.mask_id)
        {
            return Err(ValidationError::InvalidFormat(format!(
                "Mask {} is an ancestor of {}; a mask cannot contain its own ancestor",
                mask.mask_id, node.id
            )));
        }
        if !nodes_by_id.contains_key(mask.mask_id.as_str()) {
            return Err(ValidationError::DanglingReference(
                Id::parse(&mask.mask_id).unwrap_or_else(|_| node.id.clone()),
            ));
        }
    }
    if let Some(boolean) = &surface.boolean_op {
        let children: HashSet<&str> = node.children.iter().map(Id::as_str).collect();
        for argument in &boolean.argument_ids {
            if !children.contains(argument.as_str()) {
                return Err(ValidationError::InvalidFormat(format!(
                    "Boolean argument {argument} must remain an editable child of {}",
                    node.id
                )));
            }
        }
    }
    Ok(())
}

/// Validate only the look fields of a surface (fills, strokes, shadows, blur and more blur),
/// as an override of one of them is checked. Mirrors `validateSurfaceRaw` on a one-field surface.
pub(crate) fn validate_look_surface(surface: &NodeSurface) -> Result<(), String> {
    let invalid = |message: String| Err(message);
    if let Some(message) = crate::surface_tokens::item_factor_error(surface) {
        return invalid(format!("surface.{message}"));
    }
    for fill in surface.fills.iter().flatten() {
        validate_paint(&fill.paint).map_err(|error| error.to_string())?;
    }
    for stroke in surface.strokes.iter().flatten() {
        validate_stroke_fields(stroke).map_err(|error| error.to_string())?;
    }
    validate_effects(surface).map_err(|error| error.to_string())?;
    Ok(())
}

fn validate_paint(paint: &FillPaint) -> Result<(), ValidationError> {
    let invalid = |message: String| Err(ValidationError::InvalidFormat(message));
    match paint {
        FillPaint::Solid { .. } => Ok(()),
        FillPaint::Gradient { gradient } => {
            let count = match gradient {
                Gradient::Linear { stops, .. }
                | Gradient::Radial { stops, .. }
                | Gradient::Angular { stops, .. } => stops.len(),
            };
            if count < 2 {
                return invalid(
                    "A gradient has at least two colors. To keep one, change the fill to Solid."
                        .to_string(),
                );
            }
            Ok(())
        }
        FillPaint::Image {
            status,
            repair_ref,
            scale_mode,
            tile_scale,
            ..
        } => {
            if status == "broken" && repair_ref.as_ref().is_none_or(String::is_empty) {
                return invalid("A broken image fill must keep a repair reference".to_string());
            }
            if let Some(scale) = tile_scale {
                if *scale_mode != Some(ImageScaleMode::Tile) {
                    return invalid("image fill tile_scale needs scale_mode tile".to_string());
                }
                if !scale.is_finite() || !(MIN_TILE_SCALE..=MAX_TILE_SCALE).contains(scale) {
                    return invalid(format!(
                        "image fill tile_scale must be between {MIN_TILE_SCALE} and {MAX_TILE_SCALE}"
                    ));
                }
            }
            Ok(())
        }
    }
}

/// The fields of `paint.effects.2`.
fn validate_effects(surface: &NodeSurface) -> Result<(), ValidationError> {
    let invalid = |message: &str| Err(ValidationError::InvalidFormat(message.to_string()));
    if surface
        .shadows
        .iter()
        .flatten()
        .any(|shadow| shadow.behind == Some(true) && shadow.kind != "outer")
    {
        return invalid("shadow behind is only for a drop shadow");
    }
    if let Some(blur) = &surface.blur
        && (!matches!(blur.kind.as_str(), "background" | "layer")
            || !blur.radius.is_finite()
            || blur.radius < 0.0)
    {
        return invalid("surface.blur must be a background or layer radius");
    }
    let more = surface.more_blur.as_deref().unwrap_or_default();
    if more.len() > MAX_MORE_BLURS {
        return invalid("surface.more_blur is at most 3 blurs");
    }
    if !more.is_empty() && surface.blur.is_none() {
        return invalid("surface.more_blur needs a first blur");
    }
    for blur in more {
        if !matches!(blur.kind.as_str(), "background" | "layer")
            || !blur.radius.is_finite()
            || blur.radius < 0.0
        {
            return invalid("surface.more_blur must hold background or layer radii");
        }
    }
    for ramp in surface
        .blur
        .iter()
        .chain(more)
        .filter_map(|blur| blur.progressive)
    {
        let finite = [ramp.x0, ramp.y0, ramp.x1, ramp.y1, ramp.start]
            .iter()
            .all(|value| value.is_finite());
        if !finite || ramp.start < 0.0 || (ramp.x0, ramp.y0) == (ramp.x1, ramp.y1) {
            return invalid(
                "a progressive blur needs two different points and a start of 0 or more",
            );
        }
    }
    Ok(())
}

fn validate_stroke_fields(stroke: &StrokeLayer) -> Result<(), ValidationError> {
    let invalid = |message: &str| Err(ValidationError::InvalidFormat(message.to_string()));
    if let Some(sides) = &stroke.sides
        && (sides.is_empty() || sides.windows(2).any(|pair| pair[0] >= pair[1]))
    {
        return invalid(
            "stroke sides must name some of top, right, bottom and left, each once and in that order",
        );
    }
    if let Some(fit) = &stroke.dash_fit
        && (fit != "corners" || !stroke.dash.iter().any(|d| *d > 0.0))
    {
        return invalid("stroke dash_fit must be \"corners\", on a stroke with dashes");
    }
    for (field, head) in [
        ("start_head", &stroke.start_head),
        ("end_head", &stroke.end_head),
    ] {
        if head
            .as_ref()
            .is_some_and(|word| !crate::shapes::STROKE_HEADS.contains(&word.as_str()))
        {
            return invalid(&format!(
                "stroke {field} must be arrow, triangle, circle, diamond or bar"
            ));
        }
    }
    match &stroke.paint {
        Some(FillPaint::Solid { .. }) => {
            invalid("stroke paint is a gradient or an image; one color is `color`")
        }
        Some(paint) => validate_paint(paint),
        None => Ok(()),
    }
}

fn is_ancestor(nodes_by_id: &HashMap<&str, &Node>, start_id: &str, ancestor_id: &str) -> bool {
    let mut current = nodes_by_id
        .get(start_id)
        .and_then(|node| node.parent_id.as_ref());
    let mut seen = HashSet::new();
    while let Some(id) = current {
        if id.as_str() == ancestor_id {
            return true;
        }
        if !seen.insert(id.as_str()) {
            break;
        }
        current = nodes_by_id
            .get(id.as_str())
            .and_then(|node| node.parent_id.as_ref());
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_blur_is_checked_wherever_a_surface_is() {
        let surface = |blur: serde_json::Value| -> NodeSurface {
            serde_json::from_value(serde_json::json!({ "blur": blur })).unwrap()
        };
        let good = surface(serde_json::json!({ "kind": "layer", "radius": 4.0 }));
        assert!(validate_effects(&good).is_ok());
        for blur in [
            serde_json::json!({ "kind": "motion", "radius": 4.0 }),
            serde_json::json!({ "kind": "layer", "radius": -1.0 }),
        ] {
            let bad = surface(blur.clone());
            assert!(validate_effects(&bad).is_err(), "{blur}");
            assert!(validate_look_surface(&bad).is_err(), "{blur}");
        }
    }

    #[test]
    fn corners_clamp_without_overlap_and_restore_authored_values() {
        let corners = CornerRadii {
            radii: [80.0, 80.0, 80.0, 80.0],
            smooth: 0.0,
            proportion_lock: false,
        };
        let (small, clamped) = resolve_corner_radii(100.0, 40.0, &corners);
        assert!(clamped);
        assert!((small[0] - 20.0).abs() < 1e-4);
        assert!(!arcs_overlap(100.0, 40.0, small));
        let (large, unclamped) = resolve_corner_radii(200.0, 200.0, &corners);
        assert!(!unclamped);
        assert!((large[0] - 80.0).abs() < 1e-4);
        assert_eq!(corners.radii[0], 80.0);
    }

    #[test]
    fn blend_channels_match_srgb_integer_formula() {
        assert_eq!(blend_channel("multiply", 180, 90), Some(63));
        assert_eq!(blend_channel("screen", 180, 90), Some(207));
        assert_eq!(blend_channel("vivid-light", 180, 90), None);
    }

    #[test]
    fn blend_colors_match_the_table_of_both_cores() {
        let rows: Vec<serde_json::Value> = serde_json::from_str(include_str!(
            "../../../../packages/core/src/__fixtures__/blend-cases.json"
        ))
        .unwrap();
        assert!(rows.len() > 100);
        for row in rows {
            let rgb = |key: &str| -> [u8; 3] { serde_json::from_value(row[key].clone()).unwrap() };
            let mode = row["mode"].as_str().unwrap();
            assert!(is_blend_mode(mode), "{mode}");
            assert_eq!(
                blend_color(mode, rgb("src"), rgb("dst")),
                Some(rgb("out")),
                "{row}"
            );
        }
        assert_eq!(blend_color("vivid-light", [1, 2, 3], [4, 5, 6]), None);
    }

    #[test]
    fn boolean_areas_of_overlapping_squares() {
        let a = (0.0, 0.0, 10.0, 10.0);
        let b = (5.0, 0.0, 10.0, 10.0);
        let (union, subtract, intersect, xor) = boolean_areas(a, b);
        assert_eq!(
            (union, subtract, intersect, xor),
            (150.0, 50.0, 50.0, 100.0)
        );
        let empty = boolean_areas(a, (100.0, 0.0, 10.0, 10.0));
        assert_eq!(empty.2, 0.0);
    }

    #[test]
    fn half_split_stays_within_engine_tolerance() {
        let curve = CubicCurve {
            id: "c".to_string(),
            p0: Vec2 { x: 0.0, y: 0.0 },
            c1: Vec2 { x: 20.0, y: 80.0 },
            c2: Vec2 { x: 80.0, y: -20.0 },
            p1: Vec2 { x: 100.0, y: 10.0 },
        };
        let deviation = curve_split_deviation(&curve, 0.5, 101);
        assert!(deviation < 1e-4, "deviation {deviation}");
    }
}
