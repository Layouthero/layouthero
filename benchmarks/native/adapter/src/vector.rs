//! The display list as shapes (V5-F14, 0.4.1): what a vector file is written from. Layout, text
//! shaping, clips, instances, masks and boolean arguments are resolved in that list already, so a
//! file says what the engine paints. Every length is in page px; numbers have at most three
//! decimals, the one rule of every writer, so the same document gives the same bytes everywhere.

mod letters;
mod pictures;

use crate::projection::{base64_encode, parse_resampling};
use crate::{AdapterError, ProjectionProfile, ProjectionSession};
use lh_core::surface::{
    FillLayer, FillPaint, Gradient, GradientStop, ImageAdjust, ImageScaleMode, NodeSurface,
    ShadowEffect, StrokeAlign, StrokeLayer, apply_image_adjust, is_blend_mode,
};
use lh_core::{Geometry, NodeKind, Paint};
use lh_render::assets::{self, AssetState, Bitmap};
use lh_render::outline::{
    Cut as InkCut, Ink, PathOutline, Seg, box_outline, box_stroke, box_stroke_cover, clip_outline,
    path_dashes, path_headed, path_outline, shadow_outline, stroke_area, stroke_ends,
};
use lh_render::{
    BooleanSpec, DisplayItem, Rasterizer, SurfaceFx, Transform, placement, to_png, with_resampling,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::fmt::Write as _;
use std::sync::Arc;

/// What the writer of the file says about it.
#[derive(Debug, Clone, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct VectorOptions {
    /// Assets whose stored bytes can stand in the file as they are.
    pub originals: BTreeSet<String>,
    /// What SVG cannot express is embedded as a picture; otherwise that effect is left out.
    pub pictures: bool,
    /// Pixels of such a picture to a px of the page, 1 to 4.
    pub picture_scale: f32,
    /// The part of the page the file shows, x, y, width, height; the layout viewport when absent.
    /// It may be larger than the viewport.
    pub shown: Option<[f32; 4]>,
    /// Letters of one colour are written as text, not as their outlines.
    pub text: bool,
    /// For a format without a blur: a soft shadow is a picture of the shadow alone.
    pub soft_pictures: bool,
    /// The file is shown by a browser at this many pixels to a px of the page. Where a browser
    /// would draw differently than the engine, an adjusted or tiled picture that is enlarged and a
    /// soft shadow of letters, the engine's picture goes in.
    pub display_scale: Option<f32>,
    /// The most base64 characters of one picture: many readers of XML refuse an attribute of more
    /// than 10,000,000.
    pub largest_picture: usize,
}

/// 10,000,000 less what stands before the base64 in the attribute.
const LARGEST_PICTURE: usize = 9_990_000;

impl Default for VectorOptions {
    fn default() -> Self {
        Self {
            originals: BTreeSet::new(),
            pictures: true,
            picture_scale: 2.0,
            shown: None,
            text: false,
            soft_pictures: false,
            display_scale: None,
            largest_picture: LARGEST_PICTURE,
        }
    }
}

/// The shapes of a page, bottom first, and what of it could not be written.
#[derive(Debug, Serialize)]
pub struct VectorScene {
    pub nodes: Vec<Node>,
    pub losses: Vec<Loss>,
    /// PNG files in base64 that image nodes show.
    pub pictures: Vec<String>,
    /// Layers whose text stays outlines although text was asked for: their letters are painted.
    #[serde(skip_serializing_if = "BTreeSet::is_empty")]
    pub outlined: BTreeSet<String>,
}

/// Something of a layer that the shapes do not hold.
#[derive(Debug, PartialEq, Serialize)]
pub struct Loss {
    pub layer: String,
    pub what: &'static str,
    /// The file holds it as a picture; otherwise it is left out.
    pub picture: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum Node {
    Group {
        /// The outline that cuts the group, as path data.
        #[serde(skip_serializing_if = "Option::is_none")]
        clip: Option<String>,
        /// The clip takes what an odd number of its loops go around.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        clip_evenodd: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        mask: Option<Mask>,
        /// Standard deviation of the Gaussian blur of the group, in px.
        #[serde(skip_serializing_if = "Option::is_none")]
        blur: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        opacity: Option<f64>,
        /// The CSS name of the blend mode.
        #[serde(skip_serializing_if = "Option::is_none")]
        blend: Option<String>,
        /// The group blends inside itself only.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        isolate: bool,
        c: Vec<Node>,
    },
    Path {
        layer: String,
        d: String,
        /// Inside is where an odd number of loops go around; otherwise any number.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        evenodd: bool,
        fill: Fill,
        /// The paint goes along the path, not into it.
        #[serde(skip_serializing_if = "Option::is_none")]
        stroke: Option<Pen>,
    },
    Image {
        layer: String,
        src: Source,
        /// Where the picture lies, or its first tile: x, y, width, height, before `turn`.
        rect: [f64; 4],
        /// The turn of the layer, as an SVG matrix.
        #[serde(skip_serializing_if = "Option::is_none")]
        turn: Option<[f64; 6]>,
        /// The picture repeats over all the space around it.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        tile: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        opacity: Option<f64>,
        /// The pixels whose alpha says how far the picture covers, for a mask made of it.
        #[serde(skip)]
        covers: Option<Arc<Bitmap>>,
    },
    /// Letters that stand together on a line, from their left end on the baseline.
    Text {
        layer: String,
        text: String,
        x: f64,
        y: f64,
        /// How far the engine's letters reach.
        width: f64,
        size: f64,
        /// The id of the face.
        face: String,
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        rtl: bool,
        /// The turn of the layer, as an SVG matrix.
        #[serde(skip_serializing_if = "Option::is_none")]
        turn: Option<[f64; 6]>,
        fill: Fill,
    },
}

/// The picture an image node shows.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// The stored bytes of this asset.
    Asset(String),
    /// A PNG of [`VectorScene::pictures`].
    Picture(usize),
}

/// A solid line along a path, with a miter limit of 4.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct Pen {
    pub width: f64,
    pub cap: &'static str,
    pub join: &'static str,
}

/// Whether nothing shows through this paint.
fn covers(paint: &FillPaint, opacity: f32) -> bool {
    opacity >= 1.0
        && match paint {
            FillPaint::Solid { color, .. } => color.a == 255,
            FillPaint::Gradient {
                gradient:
                    Gradient::Linear { stops, .. }
                    | Gradient::Radial { stops, .. }
                    | Gradient::Angular { stops, .. },
            } => stops.iter().all(|stop| stop.color.a == 255),
            _ => false,
        }
}

/// Whether nothing shows through the colour of a shape and the fills on it.
fn hides(paint: &Paint, surface: &NodeSurface) -> bool {
    matches!(solid(paint), Some(Fill::Solid { a: 255, .. }))
        || surface
            .fills
            .iter()
            .flatten()
            .any(|fill| fill.visible && fill.blend == "normal" && covers(&fill.paint, fill.opacity))
}

/// The shapes of `d` in `nodes` paint all of `page` instead; a clip of `d` around one is dropped.
fn spread_over(nodes: &mut [Node], d: &str, page: &str) {
    for node in nodes {
        match node {
            Node::Path {
                d: own,
                stroke: None,
                ..
            } if own == d => *own = page.to_string(),
            Node::Group { clip, c, .. } => {
                if clip.as_deref() == Some(d) {
                    *clip = None;
                }
                spread_over(c, d, page);
            }
            _ => {}
        }
    }
}

/// A path filled with `fill`.
fn filled(layer: &str, d: String, evenodd: bool, fill: Fill) -> Node {
    Node::Path {
        layer: layer.to_string(),
        d,
        evenodd,
        fill,
        stroke: None,
    }
}

/// A path with `fill` along it.
fn stroked(layer: &str, d: String, pen: Pen, fill: Fill) -> Node {
    Node::Path {
        layer: layer.to_string(),
        d,
        evenodd: false,
        fill,
        stroke: Some(pen),
    }
}

/// Where a group shows: `alpha` as far as the shapes cover, `outside` as far as they do not.
#[derive(Debug, Clone, Serialize)]
pub struct Mask {
    pub kind: &'static str,
    pub c: Vec<Node>,
}

/// A group that does nothing yet.
#[derive(Debug, Default)]
struct Group {
    clip: Option<String>,
    clip_evenodd: bool,
    mask: Option<Mask>,
    opacity: Option<f64>,
    blend: Option<String>,
    isolate: bool,
    blur: Option<f64>,
}

impl Group {
    fn around(self, c: Vec<Node>) -> Node {
        Node::Group {
            clip: self.clip,
            clip_evenodd: self.clip_evenodd,
            mask: self.mask,
            opacity: self.opacity,
            blend: self.blend,
            isolate: self.isolate,
            blur: self.blur,
            c,
        }
    }
}

/// `node` blurred by a shadow of `blur` px.
fn softened(node: Node, blur: f32, matrix: Option<&Transform>) -> Node {
    if blur <= 0.0 {
        return node;
    }
    let sigma = blur / 2.0 * matrix.map_or(1.0, Transform::length_scale);
    Group {
        blur: Some(round(sigma)),
        ..Group::default()
    }
    .around(vec![node])
}

/// A path moved by `by` px.
fn moved(path: &[Seg], (dx, dy): (f32, f32)) -> String {
    if dx == 0.0 && dy == 0.0 {
        return path_data(path);
    }
    let shift = Transform::translate(dx, dy);
    let path: Vec<Seg> = path.iter().map(|seg| seg.placed(Some(&shift))).collect();
    path_data(&path)
}

/// The shapes of a stroke as the painter makes them, moved by `by`.
fn ink_nodes(layer: &str, inks: Vec<Ink>, fill: &Fill, by: (f32, f32)) -> Vec<Node> {
    inks.into_iter()
        .map(|ink| {
            let path = filled(layer, moved(&ink.path, by), ink.evenodd, fill.clone());
            let group = match ink.cut {
                None => return path,
                Some(InkCut::Inside { path, evenodd }) => Group {
                    clip: Some(moved(&path, by)),
                    clip_evenodd: evenodd,
                    ..Group::default()
                },
                Some(InkCut::Outside(edge)) => Group {
                    mask: Some(Mask {
                        kind: "outside",
                        c: vec![filled(layer, moved(&edge, by), false, BLACK)],
                    }),
                    ..Group::default()
                },
            };
            group.around(vec![path])
        })
        .collect()
}

/// What a path layer has ink on: its closed regions, when they are filled, and its strokes.
struct PathShape<'a> {
    pens: &'a PathStroke<'a>,
    strokes: &'a [&'a StrokeLayer],
    has_fill: bool,
}

impl PathShape<'_> {
    /// The shape in `fill`, moved by `by`, wider by `spread` px of the layer or narrower when that
    /// is negative.
    fn nodes(&self, spread: f32, fill: &Fill, by: (f32, f32)) -> Vec<Node> {
        let PathStroke { layer, outline, .. } = *self.pens;
        let mut out = Vec::new();
        if self.has_fill {
            let d = moved(&outline.regions, by);
            let body = filled(layer, d.clone(), false, fill.clone());
            let spread = spread * outline.scale;
            let edge = |fill: Fill| {
                let pen = Pen {
                    width: round(spread.abs() * 2.0),
                    cap: "butt",
                    join: "round",
                };
                stroked(layer, d.clone(), pen, fill)
            };
            if spread > 0.0 {
                out.extend([body, edge(fill.clone())]);
            } else if spread < 0.0 {
                out.push(outside(vec![edge(BLACK)], vec![body]));
            } else {
                out.push(body);
            }
        }
        for stroke in self.strokes {
            out.extend(self.pens.nodes(stroke, spread, fill, by));
        }
        out
    }
}

/// One stroke of a path layer: the engine's own pieces for dashes, otherwise a line along the
/// curves. A stroke on one side of a loop is one of twice the width, cut along the loop.
struct PathStroke<'a> {
    layer: &'a str,
    outline: &'a PathOutline,
    surface: &'a NodeSurface,
    rect: &'a Geometry,
    transform: &'a Transform,
}

impl PathStroke<'_> {
    /// The stroke `spread` px of the layer wider on each side, or narrower when that is negative.
    fn nodes(&self, stroke: &StrokeLayer, spread: f32, fill: &Fill, by: (f32, f32)) -> Vec<Node> {
        if let Some(inks) = path_headed(self.surface, self.rect, self.transform, stroke, spread) {
            return ink_nodes(self.layer, inks, fill, by);
        }
        let stroke = &StrokeLayer {
            thickness: stroke.thickness + 2.0 * spread,
            ..stroke.clone()
        };
        if stroke.thickness <= 0.0 {
            return Vec::new();
        }
        if let Some(inks) = path_dashes(self.surface, self.rect, self.transform, stroke) {
            return ink_nodes(self.layer, inks, fill, by);
        }
        let (cap, join) = stroke_ends(stroke);
        let width = stroke.thickness * self.outline.scale;
        let pen = |width: f32| Pen {
            width: round(width),
            cap,
            join,
        };
        let one_sided = |aligned: bool| aligned && stroke.align != StrokeAlign::Center;
        let mut out = Vec::new();
        let centred: String = self
            .outline
            .runs
            .iter()
            .filter(|run| !one_sided(run.aligned))
            .map(|run| moved(&run.path, by))
            .collect();
        if !centred.is_empty() {
            out.push(stroked(self.layer, centred, pen(width), fill.clone()));
        }
        let mut sided: Vec<String> = self
            .outline
            .runs
            .iter()
            .filter(|run| one_sided(run.aligned))
            .map(|run| moved(&run.path, by))
            .collect();
        // Loops that cut holes into each other are one shape, with one inside.
        if lh_core::icons::fills_nonzero(self.surface) && !sided.is_empty() {
            sided = vec![sided.concat()];
        }
        for d in sided {
            let line = stroked(self.layer, d.clone(), pen(width * 2.0), fill.clone());
            let group = if stroke.align == StrokeAlign::Inner {
                Group {
                    clip: Some(d),
                    ..Group::default()
                }
            } else {
                Group {
                    mask: Some(Mask {
                        kind: "outside",
                        c: vec![filled(self.layer, d, false, BLACK)],
                    }),
                    ..Group::default()
                }
            };
            out.push(group.around(vec![line]));
        }
        out
    }
}

/// An exclusion of more arguments than this would repeat its shapes too often.
const MAX_XOR_ARGS: usize = 6;

/// What a boolean shape paints of its own.
struct Own {
    nodes: Vec<Node>,
    /// The box those cover, as a mask.
    outline: Node,
    /// Nothing shows through them.
    opaque: bool,
}

/// `c` where `shapes`, painted black, do not cover.
fn outside(shapes: Vec<Node>, c: Vec<Node>) -> Node {
    masked("outside", shapes, c)
}

fn masked(kind: &'static str, shapes: Vec<Node>, c: Vec<Node>) -> Node {
    Group {
        mask: Some(Mask { kind, c: shapes }),
        ..Group::default()
    }
    .around(c)
}

/// `fill` in the colour `rgb`: as see-through as it was, or covering in full.
fn toned(fill: Fill, rgb: [u8; 3], see_through: bool) -> Fill {
    let recoloured = |stops: Vec<Stop>| {
        let [r, g, b] = rgb;
        stops.into_iter().map(|s| (s.0, r, g, b, s.4)).collect()
    };
    match fill {
        _ if !see_through => Fill::Solid { rgb, a: 255 },
        Fill::Solid { a, .. } => Fill::Solid { rgb, a },
        Fill::Linear {
            points,
            matrix,
            stops,
        } => Fill::Linear {
            points,
            matrix,
            stops: recoloured(stops),
        },
        Fill::Radial {
            centre,
            radius,
            matrix,
            stops,
        } => Fill::Radial {
            centre,
            radius,
            matrix,
            stops: recoloured(stops),
        },
    }
}

/// Whether a paint is written as a picture: an image, or a gradient SVG does not have.
fn is_picture(paint: &FillPaint) -> bool {
    matches!(
        paint,
        FillPaint::Image { .. }
            | FillPaint::Gradient {
                gradient: Gradient::Angular { .. }
            }
    )
}

/// `node` cut to the outline `d`.
fn clipped(d: String, node: Node) -> Node {
    Group {
        clip: Some(d),
        ..Group::default()
    }
    .around(vec![node])
}

/// A turn of the page as an SVG matrix, finer than a length since it is multiplied by one.
fn turn_matrix(m: &Transform) -> [f64; 6] {
    let (origin, right, down) = (m.point(0.0, 0.0), m.point(1.0, 0.0), m.point(0.0, 1.0));
    [
        right.0 - origin.0,
        right.1 - origin.1,
        down.0 - origin.0,
        down.1 - origin.1,
        origin.0,
        origin.1,
    ]
    .map(|v| {
        let out = (f64::from(v) * 1_000_000.0).round() / 1_000_000.0;
        if out == 0.0 { 0.0 } else { out }
    })
}

/// Whether the box lets nothing show through: a shadow under it cannot be seen.
fn opaque(paint: &Paint, surface: &NodeSurface) -> bool {
    matches!(paint, Paint::Solid { a: 255, .. })
        || surface.fills.iter().flatten().any(|fill| {
            fill.visible
                && fill.opacity >= 1.0
                && fill.blend == "normal"
                && match &fill.paint {
                    FillPaint::Solid { color, .. } => color.a == 255,
                    FillPaint::Gradient {
                        gradient:
                            Gradient::Linear { stops, .. }
                            | Gradient::Radial { stops, .. }
                            | Gradient::Angular { stops, .. },
                    } => stops.iter().all(|stop| stop.color.a == 255),
                    FillPaint::Image { .. } => false,
                }
        })
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "k", rename_all = "lowercase")]
pub enum Fill {
    Solid {
        rgb: [u8; 3],
        a: u8,
    },
    /// From `points` 0, 1 to points 2, 3 of the unit square that `matrix` lays on the page.
    Linear {
        points: [f64; 4],
        matrix: [f64; 6],
        stops: Vec<Stop>,
    },
    Radial {
        centre: [f64; 2],
        radius: f64,
        matrix: [f64; 6],
        stops: Vec<Stop>,
    },
}

/// Offset, red, green, blue, alpha.
type Stop = (f64, u8, u8, u8, u8);

/// Three decimals, and no `-0`.
fn round(value: f32) -> f64 {
    let out = (f64::from(value) * 1000.0).round() / 1000.0;
    if out == 0.0 { 0.0 } else { out }
}

fn path_data(outline: &[Seg]) -> String {
    let mut d = String::new();
    for seg in outline {
        // Writing into a `String` cannot fail.
        let _ = match *seg {
            Seg::Move(x, y) => write!(d, "M{} {}", round(x), round(y)),
            Seg::Line(x, y) => write!(d, "L{} {}", round(x), round(y)),
            Seg::Quad([cx, cy, x, y]) => {
                write!(d, "Q{} {} {} {}", round(cx), round(cy), round(x), round(y))
            }
            Seg::Cubic([ax, ay, bx, by, x, y]) => write!(
                d,
                "C{} {} {} {} {} {}",
                round(ax),
                round(ay),
                round(bx),
                round(by),
                round(x),
                round(y)
            ),
            Seg::Close => write!(d, "Z"),
        };
    }
    d
}

/// Where a box stands: the upright box the painter fills, and the matrix of a turned one.
fn stands(rect: &Geometry, transform: &Transform) -> ((f32, f32, f32, f32), Option<Transform>) {
    match placement(rect, transform) {
        Some(matrix) => ((rect.x, rect.y, rect.width, rect.height), Some(matrix)),
        None => (
            transform.rect_bbox(rect.x, rect.y, rect.width, rect.height),
            None,
        ),
    }
}

/// The path data of an upright clip.
fn rect_clip(clip: &Geometry) -> String {
    let plain = NodeSurface::default();
    let rect = (clip.x, clip.y, clip.width, clip.height);
    path_data(&box_outline(NodeKind::Rect, &plain, rect, None, 0.0))
}

fn solid(paint: &Paint) -> Option<Fill> {
    match paint {
        Paint::Solid { r, g, b, a } if *a > 0 => Some(Fill::Solid {
            rgb: [*r, *g, *b],
            a: *a,
        }),
        _ => None,
    }
}

/// What a mask that hides is painted with.
const BLACK: Fill = Fill::Solid {
    rgb: [0, 0, 0],
    a: 255,
};

/// An alpha with the opacity of its fill, rounded as the painter rounds it.
fn faded(alpha: u8, opacity: f32) -> u8 {
    (f32::from(alpha) * opacity).round().clamp(0.0, 255.0) as u8
}

fn stops(list: &[GradientStop], opacity: f32) -> Vec<Stop> {
    let mut sorted: Vec<&GradientStop> = list.iter().collect();
    sorted.sort_by(|a, b| a.offset.total_cmp(&b.offset));
    sorted
        .iter()
        .map(|stop| {
            let c = stop.color;
            (round(stop.offset), c.r, c.g, c.b, faded(c.a, opacity))
        })
        .collect()
}

/// The way from the unit square that a paint is described in to the box on the page.
fn unit_matrix((x, y, w, h): (f32, f32, f32, f32), matrix: Option<&Transform>) -> [f64; 6] {
    let at = |x: f32, y: f32| matrix.map_or((x, y), |m| m.point(x, y));
    let (origin, right, down) = (at(x, y), at(x + w, y), at(x, y + h));
    [
        round(right.0 - origin.0),
        round(right.1 - origin.1),
        round(down.0 - origin.0),
        round(down.1 - origin.1),
        round(origin.0),
        round(origin.1),
    ]
}

/// One item of the list: the clips around it, outermost first, and its nodes.
type Cut = (Vec<String>, Vec<Node>);

struct Writer<'a> {
    options: &'a VectorOptions,
    curves: lh_text::CurveBook,
    outlined: BTreeSet<String>,
    /// Inside a mask or a boolean shape, where letters are outlines.
    shaping: bool,
    losses: Vec<Loss>,
    pictures: Vec<String>,
    /// Which of them shows an asset with these adjustments; `None` where it would be too long.
    made: HashMap<(String, Option<[u32; 3]>), Option<usize>>,
    /// Copies of images drawn by the engine at the size they show, by asset, adjustments, width,
    /// height and whether they tile.
    enlarged: HashMap<CopyKey, (usize, Arc<Bitmap>)>,
    /// Which of them is the shape of a bitmap in one colour. The bitmap is held so that its
    /// address stays its own.
    silhouettes: HashMap<(usize, [u8; 3]), (Arc<Bitmap>, usize)>,
    /// The part of the page the file shows: x, y, width, height.
    shown: [f32; 4],
    /// What has been drawn before the item at hand, kept while a layer blurs what is behind it.
    below: Option<Vec<DisplayItem>>,
    /// A picture larger than a file may hold, width and height in pixels.
    too_large: Option<(u64, u64)>,
    /// A layer whose picture is too long for a file even as a smaller copy.
    too_heavy: Option<String>,
}

/// A picture to be laid over `area`: stretched, or as a scale mode places it.
type CopyKey = (String, Option<[u32; 3]>, u32, u32, bool);

struct Placing<'a> {
    asset: &'a str,
    adjust: Option<&'a ImageAdjust>,
    mode: Option<(ImageScaleMode, Option<f32>)>,
    area: (f32, f32, f32, f32),
    opacity: f32,
}

impl Writer<'_> {
    /// `layer` loses `what`, which the file leaves out.
    fn lose(&mut self, layer: &str, what: &'static str) {
        self.note(layer, what, false);
    }

    fn note(&mut self, layer: &str, what: &'static str, picture: bool) {
        let loss = Loss {
            layer: layer.to_string(),
            what,
            picture,
        };
        if !self.losses.contains(&loss) {
            self.losses.push(loss);
        }
    }

    /// `c` where `shapes` cover, as far as they cover. The shapes are white: some programs read
    /// such a mask by its alpha and some by its lightness, and white says the same to both.
    fn inside(&mut self, shapes: Vec<Node>, c: Vec<Node>) -> Node {
        let shapes = self.repaint(shapes, [255, 255, 255], true);
        masked("alpha", shapes, c)
    }

    /// The shapes in one colour, nothing blended. With `see_through` each shape still covers as
    /// far as it did; without, every shape covers in full.
    fn repaint(&mut self, nodes: Vec<Node>, rgb: [u8; 3], see_through: bool) -> Vec<Node> {
        let mut out = Vec::with_capacity(nodes.len());
        for mut node in nodes {
            match &mut node {
                Node::Path { fill, .. } | Node::Text { fill, .. } => {
                    *fill = toned(fill.clone(), rgb, see_through);
                }
                Node::Image { .. } => node = self.silhouette(node, rgb, see_through),
                Node::Group {
                    opacity,
                    blend,
                    isolate,
                    c,
                    ..
                } => {
                    (*blend, *isolate) = (None, false);
                    if !see_through {
                        *opacity = None;
                    }
                    *c = self.repaint(std::mem::take(c), rgb, see_through);
                }
            }
            out.push(node);
        }
        out
    }

    /// A picture as a shape of one colour. A colour filter would do it in a browser only.
    fn silhouette(&mut self, node: Node, rgb: [u8; 3], see_through: bool) -> Node {
        let Node::Image {
            layer,
            rect,
            turn,
            tile,
            opacity,
            covers: Some(bitmap),
            ..
        } = node
        else {
            return node;
        };
        let opacity = opacity.filter(|_| see_through);
        if bitmap.rgba.as_chunks::<4>().0.iter().all(|p| p[3] == 255) {
            let a = opacity.map_or(255, |o| (o * 255.0).round() as u8);
            // Tiles go over the whole page.
            let [x, y, w, h] = if tile {
                self.shown.map(f64::from)
            } else {
                rect
            };
            let [a0, b0, c0, d0, e0, f0] = turn
                .filter(|_| !tile)
                .unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
            let corners = [(x, y), (x + w, y), (x + w, y + h), (x, y + h)];
            let mut outline: Vec<Seg> = corners
                .iter()
                .enumerate()
                .map(|(i, (x, y))| {
                    let px = (a0 * x + c0 * y + e0) as f32;
                    let py = (b0 * x + d0 * y + f0) as f32;
                    if i == 0 {
                        Seg::Move(px, py)
                    } else {
                        Seg::Line(px, py)
                    }
                })
                .collect();
            outline.push(Seg::Close);
            return filled(&layer, path_data(&outline), false, Fill::Solid { rgb, a });
        }
        let key = (Arc::as_ptr(&bitmap) as usize, rgb);
        let index = if let Some((_, index)) = self.silhouettes.get(&key) {
            *index
        } else {
            let mut rgba = bitmap.rgba.clone();
            for pixel in rgba.as_chunks_mut::<4>().0 {
                pixel[..3].copy_from_slice(&rgb);
            }
            let png = to_png(Rasterizer::from_raw(bitmap.width, bitmap.height, rgba));
            let Some(index) = self.kept(base64_encode(&png)) else {
                self.too_heavy = Some(layer.clone());
                return filled(&layer, String::new(), false, BLACK);
            };
            self.silhouettes.insert(key, (bitmap.clone(), index));
            index
        };
        Node::Image {
            layer,
            src: Source::Picture(index),
            rect,
            turn,
            tile,
            opacity,
            covers: Some(bitmap),
        }
    }

    /// Items that share clips share the groups of those clips.
    /// Items whose shapes say where something shows: letters among them are outlines, so that no other
    /// computer's font can change what is seen.
    fn as_shapes(&mut self, items: &[DisplayItem]) -> Vec<Node> {
        let outer = std::mem::replace(&mut self.shaping, true);
        let nodes = self.items(items);
        self.shaping = outer;
        nodes
    }

    fn items(&mut self, items: &[DisplayItem]) -> Vec<Node> {
        let under = self.below.as_ref().map(Vec::len);
        let cuts: Vec<Cut> = items
            .iter()
            .map(|item| {
                let cut = self.item(item);
                if let Some(below) = &mut self.below {
                    below.push(item.clone());
                }
                cut
            })
            .collect();
        if let (Some(below), Some(under)) = (&mut self.below, under) {
            below.truncate(under);
        }
        let mut open: Vec<(String, Vec<Node>)> = Vec::new();
        let mut out = Vec::new();
        fn close(open: &mut Vec<(String, Vec<Node>)>, out: &mut Vec<Node>, depth: usize) {
            while open.len() > depth {
                let Some((clip, c)) = open.pop() else { break };
                let group = Group {
                    clip: Some(clip),
                    ..Group::default()
                }
                .around(c);
                match open.last_mut() {
                    Some((_, above)) => above.push(group),
                    None => out.push(group),
                }
            }
        }
        for (clips, nodes) in cuts {
            if nodes.is_empty() {
                continue;
            }
            let shared = open
                .iter()
                .zip(&clips)
                .take_while(|((have, _), want)| have == *want)
                .count();
            close(&mut open, &mut out, shared);
            open.extend(
                clips[shared..]
                    .iter()
                    .map(|clip| (clip.clone(), Vec::new())),
            );
            match open.last_mut() {
                Some((_, inside)) => inside.extend(nodes),
                None => out.extend(nodes),
            }
        }
        close(&mut open, &mut out, 0);
        out
    }

    /// An item that cannot show in the picture is not in the file: a file holds what it shows,
    /// and a viewBox hides nothing. An item whose ink cannot be measured stays and is named.
    fn item(&mut self, item: &DisplayItem) -> Cut {
        let shows = self.shows(item);
        if shows == Some(false) {
            return (Vec::new(), Vec::new());
        }
        let cut = self.written_item(item);
        if shows.is_none()
            && !cut.1.is_empty()
            && let Some(layer) = item_layer(item)
        {
            self.note(&layer, "place not measured", false);
        }
        cut
    }

    fn written_item(&mut self, item: &DisplayItem) -> Cut {
        let nothing = (Vec::new(), Vec::new());
        let cut = |clip: &Option<Geometry>| clip.iter().map(rect_clip).collect::<Vec<_>>();
        match item {
            DisplayItem::Rect {
                id,
                rect,
                paint,
                transform,
                clip,
            } => (
                cut(clip),
                self.plain_box(id.as_str(), NodeKind::Rect, rect, transform, paint),
            ),
            DisplayItem::Ellipse {
                id,
                rect,
                paint,
                transform,
                clip,
            } => (
                cut(clip),
                self.plain_box(id.as_str(), NodeKind::Ellipse, rect, transform, paint),
            ),
            DisplayItem::GlyphInk {
                id,
                rect,
                paint,
                contours,
                transform,
                clip,
            } => {
                let matrix = placement(rect, transform).unwrap_or(*transform);
                let nodes = match solid(paint) {
                    Some(fill) if self.options.text && !self.shaping => {
                        self.written(id.as_str(), contours, &matrix, &fill)
                    }
                    Some(fill) => {
                        if self.options.text {
                            self.outlined.insert(id.as_str().to_string());
                        }
                        let d = self.letters(contours, &matrix);
                        let path = (!d.is_empty()).then(|| filled(id.as_str(), d, false, fill));
                        path.into_iter().collect()
                    }
                    None => Vec::new(),
                };
                (cut(clip), nodes)
            }
            DisplayItem::Surface {
                id,
                rect,
                paint,
                kind,
                surface,
                transform,
                clip,
                image,
                fx,
            } => {
                let layer = id.as_str();
                let fx = fx.as_deref();
                let behind = self.backdrop(layer, item, 1.0);
                if self.blurs_itself(fx) {
                    if self.options.pictures {
                        let picture = self.pictured_layer(layer, item);
                        let mut nodes: Vec<Node> = behind.into_iter().collect();
                        nodes.extend(self.masked_and_blended(picture, fx));
                        return (cut(clip), nodes);
                    }
                    self.lose(layer, "blur");
                }
                let nodes = match fx.and_then(|fx| fx.boolean.as_ref()) {
                    // Outlines and shadows belong to the box, not to the combined shape.
                    Some(boolean) => {
                        let own = NodeSurface {
                            fills: surface.fills.clone(),
                            ..NodeSurface::default()
                        };
                        let covered = opaque(paint, &own);
                        let own = self.surface(
                            layer,
                            *kind,
                            rect,
                            transform,
                            paint,
                            &own,
                            image.as_deref(),
                        );
                        let (upright, matrix) = stands(rect, transform);
                        let outline = box_outline(*kind, surface, upright, matrix.as_ref(), 0.0);
                        let own = Own {
                            nodes: own,
                            outline: filled(layer, path_data(&outline), false, BLACK),
                            opaque: covered,
                        };
                        self.combined(layer, own, boolean)
                    }
                    None => self.surface(
                        layer,
                        *kind,
                        rect,
                        transform,
                        paint,
                        surface,
                        image.as_deref(),
                    ),
                };
                let mut out: Vec<Node> = behind.into_iter().collect();
                out.extend(self.effects(nodes, fx));
                (cut(clip), out)
            }
            DisplayItem::GlyphPaint {
                id,
                rect,
                cut: cut_box,
                paint,
                surface,
                fill,
                outline,
                transform,
                clip,
                fx,
            } => {
                let layer = id.as_str();
                if self.blurs_itself(fx.as_deref()) {
                    if self.options.pictures {
                        let picture = self.pictured_layer(layer, item);
                        return (cut(clip), self.masked_and_blended(picture, fx.as_deref()));
                    }
                    self.lose(layer, "blur");
                }
                if self.options.text {
                    self.outlined.insert(layer.to_string());
                }
                let nodes = self.painted_letters(&letters::Letters {
                    layer,
                    rect,
                    cut: cut_box,
                    paint,
                    surface,
                    fill: fill.as_slice(),
                    outline: outline.as_slice(),
                    transform,
                });
                (cut(clip), self.effects(nodes, fx.as_deref()))
            }
            DisplayItem::Clipped { item, shapes } => {
                let (inner, nodes) = self.item(item);
                let mut clips: Vec<String> = shapes
                    .iter()
                    .map(|shape| path_data(&clip_outline(shape)))
                    .collect();
                clips.extend(inner);
                (clips, nodes)
            }
            DisplayItem::Faded {
                opacity,
                mode,
                items,
                backdrop,
            } => {
                if *opacity <= 0.0 {
                    return nothing;
                }
                let behind = backdrop.as_deref().and_then(|glass| {
                    let layer = item_layer(glass).unwrap_or_default();
                    self.backdrop(&layer, glass, *opacity)
                });
                let c = self.items(items);
                if c.is_empty() {
                    return (Vec::new(), behind.into_iter().collect());
                }
                let group = Group {
                    opacity: (*opacity < 1.0).then(|| round(*opacity)),
                    blend: (mode != "normal").then(|| mode.clone()),
                    ..Group::default()
                }
                .around(c);
                let mut out: Vec<Node> = behind.into_iter().collect();
                out.push(group);
                (Vec::new(), out)
            }
            DisplayItem::Path { id, clip, .. } => {
                self.lose(id.as_str(), "path");
                (cut(clip), Vec::new())
            }
            // Text is drawn by its outlines; the other two are not painted.
            DisplayItem::Text { .. }
            | DisplayItem::Clip { .. }
            | DisplayItem::TransformItem { .. } => nothing,
        }
    }

    fn plain_box(
        &mut self,
        layer: &str,
        kind: NodeKind,
        rect: &Geometry,
        transform: &Transform,
        paint: &Paint,
    ) -> Vec<Node> {
        let plain = NodeSurface::default();
        self.surface(layer, kind, rect, transform, paint, &plain, None)
    }

    /// The paint of a box, bottom first: drop shadows, the colour of the layer and its fills,
    /// inner shadows, strokes.
    #[allow(clippy::too_many_arguments)]
    fn surface(
        &mut self,
        layer: &str,
        kind: NodeKind,
        rect: &Geometry,
        transform: &Transform,
        paint: &Paint,
        surface: &NodeSurface,
        image: Option<&str>,
    ) -> Vec<Node> {
        if lh_render::surface_path::has_path_geometry(surface) {
            return self.path(layer, rect, transform, paint, surface);
        }
        let (upright, matrix) = stands(rect, transform);
        let matrix = matrix.as_ref();
        if upright.2 <= 0.0 || upright.3 <= 0.0 {
            return Vec::new();
        }
        let d = path_data(&box_outline(kind, surface, upright, matrix, 0.0));
        let shape = |d: String, evenodd: bool, fill: Fill| filled(layer, d, evenodd, fill);
        let shadows: Vec<(&ShadowEffect, Fill)> = surface
            .shadows
            .iter()
            .flatten()
            .filter(|shadow| shadow.visible && shadow.color.a > 0)
            .map(|shadow| {
                let c = shadow.color;
                let fill = Fill::Solid {
                    rgb: [c.r, c.g, c.b],
                    a: c.a,
                };
                (shadow, fill)
            })
            .collect();
        let mut nodes = Vec::new();
        // The layer with one of its shadows and no paint of its own.
        let shadow_alone = |shadow: ShadowEffect| {
            Some(DisplayItem::Surface {
                id: lh_core::Id::parse(layer).ok()?,
                rect: *rect,
                paint: Paint::None,
                kind,
                surface: NodeSurface {
                    fills: None,
                    strokes: None,
                    shadows: Some(vec![shadow]),
                    ..surface.clone()
                },
                transform: *transform,
                clip: None,
                image: None,
                fx: None,
            })
        };
        for (shadow, fill) in shadows.iter().filter(|(s, _)| s.kind == "outer") {
            // A drop shadow lies beside the box, unless it is also drawn behind it.
            let whole = shadow.behind == Some(true) || opaque(paint, surface);
            if self.options.soft_pictures && shadow.blur > 0.0 {
                let behind = Some(whole);
                let alone = shadow_alone(ShadowEffect {
                    behind,
                    ..(*shadow).clone()
                });
                nodes.extend(alone.and_then(|item| self.soft_shadow(layer, item)));
                continue;
            }
            let cast = path_data(&shadow_outline(kind, surface, upright, matrix, shadow));
            let cast = softened(shape(cast, false, fill.clone()), shadow.blur, matrix);
            if whole {
                nodes.push(cast);
            } else {
                let around = Mask {
                    kind: "outside",
                    c: vec![shape(d.clone(), false, BLACK)],
                };
                let group = Group {
                    mask: Some(around),
                    ..Group::default()
                };
                nodes.push(group.around(vec![cast]));
            }
        }
        let picture = image.and_then(|asset| {
            let placing = Placing {
                asset,
                adjust: surface.image_adjust.as_ref(),
                mode: None,
                area: upright,
                opacity: 1.0,
            };
            self.image(layer, &placing, matrix)
        });
        let picture = picture.map(|node| clipped(d.clone(), node));
        // The engine covers a pixel once, with the box inside its edge and the line outside. Outer
        // lines of a box that hides them are therefore laid under it, whole.
        let strokes: Vec<&StrokeLayer> = surface
            .strokes
            .iter()
            .flatten()
            .filter(|stroke| stroke.visible && stroke.thickness > 0.0)
            .collect();
        let under = hides(paint, surface)
            && strokes.iter().all(|stroke| {
                !stroke.paint.as_ref().is_some_and(is_picture)
                    && box_stroke_cover(kind, surface, upright, matrix, stroke).is_some()
            });
        if under {
            for stroke in &strokes {
                nodes.extend(self.stroke(layer, kind, surface, upright, matrix, (stroke, true)));
            }
        }
        match picture {
            // The fills drawn on the content lie over the picture, the colour of the layer under it.
            Some(picture) if surface.on_content == Some(true) => {
                nodes.extend(solid(paint).map(|fill| shape(d.clone(), false, fill)));
                nodes.push(picture);
                nodes.extend(self.fills(layer, &d, &Paint::None, surface, upright, matrix));
            }
            picture => {
                nodes.extend(self.fills(layer, &d, paint, surface, upright, matrix));
                nodes.extend(picture);
            }
        }
        for (shadow, fill) in shadows.iter().filter(|(s, _)| s.kind == "inner") {
            if self.options.soft_pictures && shadow.blur > 0.0 {
                let alone = shadow_alone((*shadow).clone());
                nodes.extend(alone.and_then(|item| self.soft_shadow(layer, item)));
                continue;
            }
            // What lies around the shrunk and moved outline, as far as the blur can reach in.
            let reach = shadow.blur * 2.0
                + shadow.offset_x.abs().max(shadow.offset_y.abs())
                + shadow.spread.abs()
                + 1.0;
            let mut around = box_outline(
                NodeKind::Rect,
                &NodeSurface::default(),
                upright,
                matrix,
                reach,
            );
            around.extend(shadow_outline(kind, surface, upright, matrix, shadow));
            let ink = shape(path_data(&around), true, fill.clone());
            let group = Group {
                clip: Some(d.clone()),
                ..Group::default()
            };
            nodes.push(group.around(vec![softened(ink, shadow.blur, matrix)]));
        }
        if !under {
            for stroke in strokes {
                nodes.extend(self.stroke(layer, kind, surface, upright, matrix, (stroke, false)));
            }
        }
        nodes
    }

    fn stroke(
        &mut self,
        layer: &str,
        kind: NodeKind,
        surface: &NodeSurface,
        upright: (f32, f32, f32, f32),
        matrix: Option<&Transform>,
        // The line, and whether it goes whole, as it lies under the box.
        (stroke, whole): (&StrokeLayer, bool),
    ) -> Vec<Node> {
        if !stroke.visible || stroke.thickness <= 0.0 {
            return Vec::new();
        }
        if let Some(paint) = stroke.paint.as_ref().filter(|paint| is_picture(paint)) {
            let area = stroke_area(upright, stroke);
            let Some(image) = self.image_paint(layer, paint, surface, area, 1.0, matrix) else {
                return Vec::new();
            };
            let inks = box_stroke(kind, surface, upright, matrix, stroke);
            let shapes = ink_nodes(layer, inks, &BLACK, (0.0, 0.0));
            return vec![self.inside(shapes, vec![image])];
        }
        let fill = match &stroke.paint {
            None => (stroke.color.a > 0).then_some(Fill::Solid {
                rgb: [stroke.color.r, stroke.color.g, stroke.color.b],
                a: stroke.color.a,
            }),
            Some(paint) => {
                let area = stroke_area(upright, stroke);
                Self::fill(paint, 1.0, area, matrix)
            }
        };
        let Some(fill) = fill else {
            return Vec::new();
        };
        let cover = box_stroke_cover(kind, surface, upright, matrix, stroke).filter(|_| whole);
        let inks = match cover {
            Some(path) => vec![Ink {
                path,
                evenodd: false,
                cut: None,
            }],
            None => box_stroke(kind, surface, upright, matrix, stroke),
        };
        ink_nodes(layer, inks, &fill, (0.0, 0.0))
    }

    /// The paint of a layer with curves or a network, bottom first: drop shadows, fills, strokes.
    fn path(
        &mut self,
        layer: &str,
        rect: &Geometry,
        transform: &Transform,
        paint: &Paint,
        surface: &NodeSurface,
    ) -> Vec<Node> {
        // A browser blurs its own way and the painter works out a large blur on a coarse grid, so
        // a soft shadow of a path is the engine's picture of it.
        let pictured = self.options.soft_pictures
            || (self.options.pictures && self.options.display_scale.is_some());
        // The painter fits the drawing itself.
        let shadow_alone = {
            let (stored, stored_paint) = (surface, paint);
            move |shadow: &ShadowEffect| {
                Some(DisplayItem::Surface {
                    id: lh_core::Id::parse(layer).ok()?,
                    rect: *rect,
                    paint: stored_paint.clone(),
                    kind: NodeKind::Rect,
                    surface: NodeSurface {
                        shadows: Some(vec![shadow.clone()]),
                        ..stored.clone()
                    },
                    transform: *transform,
                    clip: None,
                    image: None,
                    fx: None,
                })
            }
        };
        // A drawing on a grid is drawn to fit its box, as the painter has it.
        let fitted = lh_core::icons::fit_drawing(surface, paint, rect.width, rect.height);
        let (surface, paint) = fitted
            .as_ref()
            .map_or((surface, paint), |(surface, paint)| (surface, paint));
        let area = transform.rect_bbox(rect.x, rect.y, rect.width, rect.height);
        let outline = path_outline(surface, rect, transform);
        let scale = outline.scale;
        if area.2 <= 0.0 || area.3 <= 0.0 || scale <= 0.0 || !scale.is_finite() {
            return Vec::new();
        }
        let has_fill = lh_render::surface_path::has_visible_fill(paint, surface)
            && !outline.regions.is_empty();
        let strokes: Vec<&StrokeLayer> = surface
            .strokes
            .iter()
            .flatten()
            .filter(|s| s.visible && s.thickness > 0.0 && (s.color.a > 0 || s.paint.is_some()))
            .collect();
        let pens = PathStroke {
            layer,
            outline: &outline,
            surface,
            rect,
            transform,
        };
        let shadows = || surface.shadows.iter().flatten().filter(|s| s.visible);
        let shape = PathShape {
            pens: &pens,
            strokes: &strokes,
            has_fill,
        };
        let mut nodes = Vec::new();
        for shadow in shadows().filter(|s| s.kind == "outer" && s.color.a > 0) {
            if pictured && shadow.blur > 0.0 {
                let alone = shadow_alone(shadow);
                nodes.extend(alone.and_then(|item| self.soft_shadow(layer, item)));
                continue;
            }
            // One shape at one strength: what casts it is painted solid and faded as a whole.
            let c = shadow.color;
            let solid = Fill::Solid {
                rgb: [c.r, c.g, c.b],
                a: 255,
            };
            let by = (shadow.offset_x * scale, shadow.offset_y * scale);
            let cast = shape.nodes(shadow.spread, &solid, by);
            let cast = softened(Group::default().around(cast), shadow.blur * scale, None);
            let mask = (has_fill && !opaque(paint, surface)).then(|| Mask {
                kind: "outside",
                c: vec![filled(layer, path_data(&outline.regions), false, BLACK)],
            });
            let group = Group {
                mask,
                opacity: (c.a < 255).then(|| round(f32::from(c.a) / 255.0)),
                ..Group::default()
            };
            nodes.push(group.around(vec![cast]));
        }
        let mut painted = Vec::new();
        if has_fill {
            let d = path_data(&outline.regions);
            painted.extend(self.fills(layer, &d, paint, surface, area, None));
        }
        for &stroke in &strokes {
            // The painter widens the box by the stroke as large as it is on the page.
            let wide = StrokeLayer {
                thickness: stroke.thickness * scale,
                ..stroke.clone()
            };
            if let Some(paint) = stroke.paint.as_ref().filter(|paint| is_picture(paint)) {
                let over = stroke_area(area, &wide);
                if let Some(image) = self.image_paint(layer, paint, surface, over, 1.0, None) {
                    let shapes = pens.nodes(stroke, 0.0, &BLACK, (0.0, 0.0));
                    painted.push(self.inside(shapes, vec![image]));
                }
                continue;
            }
            let fill = match &stroke.paint {
                None => (stroke.color.a > 0).then_some(Fill::Solid {
                    rgb: [stroke.color.r, stroke.color.g, stroke.color.b],
                    a: stroke.color.a,
                }),
                Some(paint) => Self::fill(paint, 1.0, stroke_area(area, &wide), None),
            };
            if let Some(fill) = fill {
                painted.extend(pens.nodes(stroke, 0.0, &fill, (0.0, 0.0)));
            }
        }
        // An inner shadow is what the ink, moved and narrowed, leaves free of the ink.
        let mut inner = Vec::new();
        for shadow in shadows().filter(|s| s.kind == "inner" && s.color.a > 0) {
            if pictured && shadow.blur > 0.0 {
                let alone = shadow_alone(shadow);
                if let Some(picture) = alone.and_then(|item| self.soft_shadow(layer, item)) {
                    inner.push(self.inside(painted.clone(), vec![picture]));
                }
                continue;
            }
            let c = shadow.color;
            let by = (shadow.offset_x * scale, shadow.offset_y * scale);
            let free = shape.nodes(-shadow.spread, &BLACK, by);
            let free = softened(Group::default().around(free), shadow.blur * scale, None);
            let colour = Fill::Solid {
                rgb: [c.r, c.g, c.b],
                a: c.a,
            };
            let reach = (shadow.spread.abs()
                + strokes.iter().fold(0.0, |all, s| s.thickness.max(all)))
                * scale
                * 4.0
                + 1.0;
            let lie = outline.bounds(reach);
            let lie = outside(vec![free], vec![filled(layer, lie, false, colour)]);
            inner.push(self.inside(painted.clone(), vec![lie]));
        }
        nodes.extend(painted);
        nodes.extend(inner);
        nodes
    }

    /// The colour of the layer and its fills along `d`, lowest first. Where a fill blends, they
    /// are one group, so that it mixes with the fills below only.
    fn fills(
        &mut self,
        layer: &str,
        d: &str,
        paint: &Paint,
        surface: &NodeSurface,
        area: (f32, f32, f32, f32),
        matrix: Option<&Transform>,
    ) -> Vec<Node> {
        let shape = |fill| filled(layer, d.to_string(), false, fill);
        let mut out: Vec<Node> = solid(paint).map(shape).into_iter().collect();
        let mut blends = false;
        // The paints before this one are hidden by it.
        let mut from = 0;
        for fill in surface.fills.iter().flatten() {
            if !fill.visible || fill.opacity <= 0.0 || !is_blend_mode(&fill.blend) {
                continue;
            }
            let mixes = fill.blend != "normal";
            // Without a fill below, multiply and screen draw nothing, as the painter has it.
            if out.is_empty() && matches!(fill.blend.as_str(), "multiply" | "screen") {
                continue;
            }
            let node = match &fill.paint {
                paint if is_picture(paint) => self
                    .image_paint(layer, paint, surface, area, fill.opacity, matrix)
                    .map(|node| clipped(d.to_string(), node)),
                _ => Self::fill(&fill.paint, fill.opacity, area, matrix).map(shape),
            };
            let Some(node) = node else {
                continue;
            };
            if !mixes && covers(&fill.paint, fill.opacity) {
                from = out.len();
                blends = false;
            }
            if mixes {
                blends = true;
                let group = Group {
                    blend: Some(fill.blend.clone()),
                    ..Group::default()
                };
                out.push(group.around(vec![node]));
            } else {
                out.push(node);
            }
        }
        out.drain(..from);
        if out.len() > 1 {
            // The engine mixes the paints of a shape and then covers it once. So each paints the whole
            // page here, and the group of them is cut to the shape.
            let [x, y, width, height] = self.shown;
            let page = path_data(&box_outline(
                NodeKind::Rect,
                &NodeSurface::default(),
                (x, y, width, height),
                None,
                0.0,
            ));
            spread_over(&mut out, d, &page);
            let own = Group {
                clip: Some(d.to_string()),
                isolate: true,
                ..Group::default()
            };
            out = vec![own.around(out)];
        } else if blends {
            let own = Group {
                isolate: true,
                ..Group::default()
            };
            out = vec![own.around(out)];
        }
        out
    }

    /// A paint over the box `area`, as see-through as `opacity` makes it.
    fn fill(
        paint: &FillPaint,
        opacity: f32,
        area: (f32, f32, f32, f32),
        matrix: Option<&Transform>,
    ) -> Option<Fill> {
        match paint {
            FillPaint::Solid { color, .. } => Some(Fill::Solid {
                rgb: [color.r, color.g, color.b],
                a: faded(color.a, opacity),
            }),
            FillPaint::Gradient { gradient } => match gradient {
                Gradient::Linear {
                    x0,
                    y0,
                    x1,
                    y1,
                    stops: list,
                } => Some(Fill::Linear {
                    points: [round(*x0), round(*y0), round(*x1), round(*y1)],
                    matrix: unit_matrix(area, matrix),
                    stops: stops(list, opacity),
                }),
                Gradient::Radial {
                    cx,
                    cy,
                    r,
                    stops: list,
                } => Some(Fill::Radial {
                    centre: [round(*cx), round(*cy)],
                    radius: round(*r),
                    matrix: unit_matrix(area, matrix),
                    stops: stops(list, opacity),
                }),
                // Not a gradient of SVG: see `angular`.
                Gradient::Angular { .. } => None,
            },
            // A picture is no colour: see `image_paint`.
            FillPaint::Image { .. } => None,
        }
    }

    /// The picture of an image paint, placed over `area`.
    fn image_paint(
        &mut self,
        layer: &str,
        paint: &FillPaint,
        surface: &NodeSurface,
        area: (f32, f32, f32, f32),
        opacity: f32,
        matrix: Option<&Transform>,
    ) -> Option<Node> {
        if let FillPaint::Gradient { gradient } = paint {
            return self.angular(layer, gradient, area, opacity, matrix);
        }
        let FillPaint::Image {
            asset_ref,
            status,
            scale_mode,
            tile_scale,
            ..
        } = paint
        else {
            return None;
        };
        if status == "broken" {
            return None;
        }
        let placing = Placing {
            asset: asset_ref,
            adjust: surface.image_adjust.as_ref(),
            mode: Some((scale_mode.unwrap_or(ImageScaleMode::Fill), *tile_scale)),
            area,
            opacity,
        };
        self.image(layer, &placing, matrix)
    }

    /// An image node, or `None` when there is nothing to show.
    fn image(
        &mut self,
        layer: &str,
        placing: &Placing<'_>,
        matrix: Option<&Transform>,
    ) -> Option<Node> {
        let found = match placing.mode {
            None => assets::lookup_layer(placing.asset).map(|found| found.state),
            Some(_) => assets::lookup(placing.asset),
        };
        let Some(AssetState::Ready(bitmap)) = found else {
            self.lose(layer, "missing picture");
            return None;
        };
        let (x, y, w, h) = placing.area;
        let (iw, ih) = (bitmap.width as f32, bitmap.height as f32);
        let mut tile = false;
        let rect = match placing.mode {
            None => (x, y, w, h),
            Some((mode, tile_scale)) => {
                let scale = match mode {
                    ImageScaleMode::Fill => (w / iw).max(h / ih),
                    ImageScaleMode::Fit => (w / iw).min(h / ih),
                    ImageScaleMode::Crop | ImageScaleMode::Tile => tile_scale.unwrap_or(1.0),
                };
                if scale <= 0.0 || !scale.is_finite() {
                    return None;
                }
                let (width, height) = (iw * scale, ih * scale);
                if mode == ImageScaleMode::Tile {
                    tile = true;
                    (x, y, width, height)
                } else {
                    (x + (w - width) / 2.0, y + (h - height) / 2.0, width, height)
                }
            }
        };
        // The stored bytes show what the engine shows when nothing was done to the pixels and the
        // picture on screen is the stored one.
        let stored = matches!(
            assets::lookup(placing.asset),
            Some(AssetState::Ready(own)) if Arc::ptr_eq(&own, &bitmap)
        );
        let mut covers = bitmap.clone();
        let grown = self.enlarged_size(placing, matrix, (rect.2, rect.3), (iw, ih), tile);
        let src = if let Some((index, copy)) =
            grown.and_then(|size| self.grown(layer, placing, size, tile))
        {
            covers = copy;
            Source::Picture(index)
        } else if stored
            && placing.adjust.is_none()
            && self.options.originals.contains(placing.asset)
        {
            Source::Asset(placing.asset.to_string())
        } else if let Some(index) = self.picture_of(placing.asset, &bitmap, placing.adjust) {
            Source::Picture(index)
        } else {
            let (index, copy) = self.smaller(layer, placing, (rect.2, rect.3), &bitmap)?;
            covers = copy;
            Source::Picture(index)
        };
        Some(Node::Image {
            layer: layer.to_string(),
            src,
            rect: [round(rect.0), round(rect.1), round(rect.2), round(rect.3)],
            turn: matrix.map(turn_matrix),
            tile,
            opacity: (placing.opacity < 1.0).then(|| round(placing.opacity)),
            covers: Some(covers),
        })
    }

    /// The size of a copy of an image that the engine has to enlarge for the browser, at the size
    /// the file shows it: an adjusted one, which the engine adjusts after it has enlarged it, and
    /// a tiled one, where the engine takes from the tile beside at the edge. `None` where the
    /// stored picture serves.
    fn enlarged_size(
        &self,
        placing: &Placing<'_>,
        matrix: Option<&Transform>,
        (width, height): (f32, f32),
        (iw, ih): (f32, f32),
        tile: bool,
    ) -> Option<(u32, u32)> {
        let display = self
            .options
            .display_scale
            .filter(|_| self.options.pictures)?;
        if placing.adjust.is_none() && !tile {
            return None;
        }
        // A file shown far larger than the design keeps the browser's enlarging beyond 4x.
        let by = display.min(4.0) * matrix.map_or(1.0, Transform::length_scale);
        let (w, h) = (width * by, height * by);
        let grown = w > iw + 0.5 || h > ih + 0.5;
        // A tile repeats on whole pixels only.
        let whole = |side: f32| (side - side.round()).abs() < 0.01;
        (grown && (!tile || (whole(w) && whole(h)))).then(|| (w.round() as u32, h.round() as u32))
    }

    /// The engine's drawing of an image on `w` x `h` pixels; a tile with the tiles beside it.
    fn grown(
        &mut self,
        layer: &str,
        placing: &Placing<'_>,
        (w, h): (u32, u32),
        tile: bool,
    ) -> Option<(usize, Arc<Bitmap>)> {
        let adjust = placing
            .adjust
            .map(|a| [a.exposure, a.saturation, a.contrast].map(f32::to_bits));
        let key = (placing.asset.to_string(), adjust, w, h, tile);
        if let Some(made) = self.enlarged.get(&key) {
            return Some(made.clone());
        }
        if w == 0 || h == 0 || u64::from(w) * u64::from(h) > pictures::MAX_PIXELS {
            return None;
        }
        let (png, copy) = self.copied(layer, placing, (w, h), tile)?;
        let index = self.kept(png)?;
        let made = (index, Arc::new(copy));
        self.enlarged.insert(key, made.clone());
        Some(made)
    }

    /// The image drawn by the engine on a box of `w` x `h` pixels, as PNG in base64 and as pixels.
    fn copied(
        &mut self,
        layer: &str,
        placing: &Placing<'_>,
        (w, h): (u32, u32),
        tile: bool,
    ) -> Option<(String, Bitmap)> {
        let iw = match assets::lookup(placing.asset) {
            Some(AssetState::Ready(own)) => own.width as f32,
            _ => return None,
        };
        let paint = placing.mode.map(|_| FillLayer {
            id: "copy".to_string(),
            visible: true,
            opacity: 1.0,
            blend: "normal".to_string(),
            paint: FillPaint::Image {
                asset_ref: placing.asset.to_string(),
                status: "ok".to_string(),
                repair_ref: None,
                scale_mode: tile.then_some(ImageScaleMode::Tile),
                tile_scale: tile.then(|| w as f32 / iw),
            },
        });
        let item = DisplayItem::Surface {
            id: lh_core::Id::parse(layer).ok()?,
            rect: Geometry {
                x: 0.0,
                y: 0.0,
                width: w as f32,
                height: h as f32,
                rotation: 0.0,
            },
            paint: Paint::None,
            kind: NodeKind::Rect,
            image: placing.mode.is_none().then(|| Arc::from(placing.asset)),
            surface: NodeSurface {
                fills: paint.map(|fill| vec![fill]),
                image_adjust: placing.adjust.cloned(),
                ..NodeSurface::default()
            },
            transform: Transform::identity(),
            clip: None,
            fx: None,
        };
        let mut raster = Rasterizer::new(w, h);
        raster.draw_items(std::slice::from_ref(&item));
        let rgba = raster.into_image().into_raw();
        let png = base64_encode(&to_png(Rasterizer::from_raw(w, h, rgba.clone())));
        let copy = Bitmap {
            width: w,
            height: h,
            rgba,
        };
        Some((png, copy))
    }

    /// The engine's drawing of an image at the size it shows, twice that or else once, for one that
    /// is too long to stand in the file as it is.
    fn smaller(
        &mut self,
        layer: &str,
        placing: &Placing<'_>,
        (width, height): (f32, f32),
        bitmap: &Bitmap,
    ) -> Option<(usize, Arc<Bitmap>)> {
        let (iw, ih) = (bitmap.width as f32, bitmap.height as f32);
        for scale in [2.0, 1.0] {
            // A fill keeps the shape of the picture; an image layer stretches it to its box.
            let (w, h) = match placing.mode {
                None => (
                    (width * scale).ceil().min(iw),
                    (height * scale).ceil().min(ih),
                ),
                Some(_) => {
                    let by = (width * scale / iw).min(1.0);
                    ((iw * by).round(), (ih * by).round())
                }
            };
            let (w, h) = (w.max(1.0), h.max(1.0));
            if w as u64 * h as u64 > pictures::MAX_PIXELS {
                continue;
            }
            let (png, copy) = self.copied(layer, placing, (w as u32, h as u32), false)?;
            if png.len() > self.options.largest_picture {
                continue;
            }
            self.pictures.push(png);
            self.note(layer, "picture made smaller", true);
            return Some((self.pictures.len() - 1, Arc::new(copy)));
        }
        self.too_heavy = Some(layer.to_string());
        None
    }

    /// The index of the PNG of `bitmap` with `adjust`, made once; `None` when it is too long.
    fn picture_of(
        &mut self,
        asset: &str,
        bitmap: &Bitmap,
        adjust: Option<&ImageAdjust>,
    ) -> Option<usize> {
        let key = (
            asset.to_string(),
            adjust.map(|a| [a.exposure, a.saturation, a.contrast].map(f32::to_bits)),
        );
        if let Some(index) = self.made.get(&key) {
            return *index;
        }
        let mut rgba = bitmap.rgba.clone();
        if let Some(adjust) = adjust {
            for pixel in rgba.as_chunks_mut::<4>().0 {
                let [r, g, b, a] = *pixel;
                let out = apply_image_adjust(lh_core::surface::Rgba { r, g, b, a }, adjust);
                *pixel = [out.r, out.g, out.b, out.a];
            }
        }
        let png = to_png(Rasterizer::from_raw(bitmap.width, bitmap.height, rgba));
        let index = self.kept(base64_encode(&png));
        self.made.insert(key, index);
        index
    }

    /// Adds a picture to the file, unless it is too long for one.
    fn kept(&mut self, png: String) -> Option<usize> {
        if png.len() > self.options.largest_picture {
            return None;
        }
        self.pictures.push(png);
        Some(self.pictures.len() - 1)
    }

    /// A boolean shape: the colours of its arguments and its own, seen through masks of the
    /// outlines of the arguments.
    fn combined(&mut self, layer: &str, own: Own, spec: &BooleanSpec) -> Vec<Node> {
        let colours: Vec<Vec<Node>> = spec.args.iter().map(|arg| self.as_shapes(arg)).collect();
        let covered: Vec<Vec<Node>> = colours
            .iter()
            .map(|arg| self.repaint(arg.clone(), [0, 0, 0], false))
            .collect();
        let mut shapes = covered.into_iter();
        let Some(first) = shapes.next() else {
            return Vec::new();
        };
        // The colour of the layer where it has one; else the topmost argument's, the first one's
        // for a subtraction.
        let mut content: Vec<Node> = match spec.op.as_str() {
            "subtract" => colours[0].clone(),
            _ => colours.concat(),
        };
        if !own.nodes.is_empty() {
            if !own.opaque {
                content = vec![outside(vec![own.outline], content)];
            }
            content.extend(own.nodes);
        }
        match spec.op.as_str() {
            "union" => {
                let all = first.into_iter().chain(shapes.flatten()).collect();
                vec![self.inside(all, content)]
            }
            "subtract" => {
                let rest: Vec<Node> = shapes.flatten().collect();
                if !rest.is_empty() {
                    content = vec![outside(rest, content)];
                }
                vec![self.inside(first, content)]
            }
            "intersect" => {
                for shape in shapes.rev() {
                    content = vec![self.inside(shape, content)];
                }
                vec![self.inside(first, content)]
            }
            "xor" if spec.args.len() <= MAX_XOR_ARGS => {
                // What is in one of the two and not in the other, one argument after another.
                let odd = shapes.fold(first, |so_far, next| {
                    vec![outside(next.clone(), so_far.clone()), outside(so_far, next)]
                });
                vec![self.inside(odd, content)]
            }
            _ => {
                self.lose(layer, "boolean shape");
                Vec::new()
            }
        }
    }

    /// What a surface item does with the layer it painted: its group, its mask and its blend
    /// mode.
    fn effects(&mut self, mut nodes: Vec<Node>, fx: Option<&SurfaceFx>) -> Vec<Node> {
        let group = fx
            .and_then(|fx| fx.blend.as_ref())
            .and_then(|b| b.group.as_deref());
        if let Some(group) = group {
            nodes.extend(self.items(group));
        }
        self.masked_and_blended(nodes, fx)
    }

    fn masked_and_blended(&mut self, mut nodes: Vec<Node>, fx: Option<&SurfaceFx>) -> Vec<Node> {
        let Some(fx) = fx else {
            return nodes;
        };
        if let Some(mask) = &fx.mask {
            let drawn = self.as_shapes(&mask.items);
            let drawn = if mask.use_alpha {
                drawn
            } else {
                self.repaint(drawn, [0, 0, 0], false)
            };
            nodes = vec![self.inside(drawn, nodes)];
        }
        let Some(blend) = &fx.blend else {
            return nodes;
        };
        let isolate = blend.group.is_some();
        let mode = (blend.mode != "normal").then(|| blend.mode.clone());
        if mode.is_none() && !isolate {
            return nodes;
        }
        vec![
            Group {
                blend: mode,
                isolate,
                ..Group::default()
            }
            .around(nodes),
        ]
    }

    /// Letters as text, word by word; what is no letter (lines under and through them) as outlines.
    fn written(
        &mut self,
        layer: &str,
        contours: &[Vec<(f32, f32)>],
        matrix: &Transform,
        fill: &Fill,
    ) -> Vec<Node> {
        let mut nodes = Vec::new();
        let mut shapes: Vec<Vec<(f32, f32)>> = Vec::new();
        let mut said = BTreeSet::new();
        for contour in contours {
            let Some((number, words)) = self.curves.words(contour) else {
                shapes.push(contour.clone());
                continue;
            };
            if !said.insert(number) {
                continue;
            }
            let words = words.clone();
            let turn = turn_matrix(matrix);
            self.outlines(
                layer,
                &std::mem::take(&mut shapes),
                matrix,
                fill,
                &mut nodes,
            );
            nodes.push(Node::Text {
                layer: layer.to_string(),
                text: words.text,
                x: round(words.x),
                y: round(words.baseline),
                width: round(words.width),
                size: round(words.size),
                face: words.face,
                rtl: words.rtl,
                turn: (turn != [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]).then_some(turn),
                fill: fill.clone(),
            });
        }
        self.outlines(layer, &shapes, matrix, fill, &mut nodes);
        nodes
    }

    fn outlines(
        &mut self,
        layer: &str,
        contours: &[Vec<(f32, f32)>],
        matrix: &Transform,
        fill: &Fill,
        nodes: &mut Vec<Node>,
    ) {
        let d = self.letters(contours, matrix);
        if !d.is_empty() {
            nodes.push(filled(layer, d, false, fill.clone()));
        }
    }

    /// The outlines of letters: the curve of the font where the shaper made one, the straight
    /// pieces it made otherwise (lines under and through text).
    fn letters(&mut self, contours: &[Vec<(f32, f32)>], matrix: &Transform) -> String {
        let mut out = Vec::new();
        let point = |x: f32, y: f32| matrix.point(x, y);
        for contour in contours {
            if let Some(curve) = self.curves.curve(contour) {
                let start = point(curve.start.0, curve.start.1);
                out.push(Seg::Move(start.0, start.1));
                out.extend(curve.steps.iter().map(|step| match *step {
                    lh_text::CurveStep::Line(x, y) => {
                        let end = point(x, y);
                        Seg::Line(end.0, end.1)
                    }
                    lh_text::CurveStep::Quad([cx, cy, x, y]) => {
                        let (control, end) = (point(cx, cy), point(x, y));
                        Seg::Quad([control.0, control.1, end.0, end.1])
                    }
                    lh_text::CurveStep::Cubic([ax, ay, bx, by, x, y]) => {
                        let (a, b, end) = (point(ax, ay), point(bx, by), point(x, y));
                        Seg::Cubic([a.0, a.1, b.0, b.1, end.0, end.1])
                    }
                }));
            } else {
                for (i, (x, y)) in contour.iter().enumerate() {
                    let (x, y) = point(*x, *y);
                    out.push(if i == 0 {
                        Seg::Move(x, y)
                    } else {
                        Seg::Line(x, y)
                    });
                }
            }
            out.push(Seg::Close);
        }
        path_data(&out)
    }
}

/// The layer an item paints.
fn item_layer(item: &DisplayItem) -> Option<String> {
    match item {
        DisplayItem::Rect { id, .. }
        | DisplayItem::Ellipse { id, .. }
        | DisplayItem::GlyphInk { id, .. }
        | DisplayItem::GlyphPaint { id, .. }
        | DisplayItem::Surface { id, .. }
        | DisplayItem::Path { id, .. }
        | DisplayItem::Text { id, .. } => Some(id.as_str().to_string()),
        DisplayItem::Clipped { item, .. } => item_layer(item),
        DisplayItem::Faded { items, .. } => items.first().and_then(item_layer),
        DisplayItem::Clip { .. } | DisplayItem::TransformItem { .. } => None,
    }
}

/// The shapes of the first page of a document laid out in a window of `width` by `height` px.
///
/// # Errors
/// As [`ProjectionSession::open_frame`].
pub fn vector_scene(
    document_json: &str,
    width: f32,
    height: f32,
    options: &VectorOptions,
) -> Result<VectorScene, AdapterError> {
    let (opened, curves) = lh_text::with_curves(|| {
        ProjectionSession::open_frame(
            document_json,
            width,
            height,
            ProjectionProfile::Shapes,
            false,
        )
    });
    let session = opened?;
    let mut writer = Writer {
        options,
        curves,
        losses: Vec::new(),
        pictures: Vec::new(),
        outlined: BTreeSet::new(),
        shaping: false,
        made: HashMap::new(),
        enlarged: HashMap::new(),
        silhouettes: HashMap::new(),
        shown: options.shown.unwrap_or([0.0, 0.0, width, height]),
        below: session
            .display_items()
            .iter()
            .any(pictures::blurs_behind)
            .then(Vec::new),
        too_large: None,
        too_heavy: None,
    };
    let nodes = writer.items(session.display_items());
    if let Some((width, height)) = writer.too_large {
        return Err(AdapterError::Document(format!(
            "a picture inside the file would be {width} x {height} px, more than {} megapixels",
            pictures::MAX_PIXELS / 1_000_000
        )));
    }
    if let Some(layer) = writer.too_heavy {
        return Err(AdapterError::Document(format!(
            "a picture inside the file is too long for other programs: layer {layer}"
        )));
    }
    Ok(VectorScene {
        nodes,
        losses: writer.losses,
        pictures: writer.pictures,
        outlined: writer.outlined,
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct VectorRequest<'a> {
    #[serde(borrow)]
    document: &'a serde_json::value::RawValue,
    width: f32,
    height: f32,
    /// How pictures are drawn at another size, as for a frame.
    #[serde(default)]
    resampling: Option<String>,
    #[serde(default)]
    options: VectorOptions,
}

#[derive(Serialize)]
struct VectorResponse {
    ok: bool,
    #[serde(flatten)]
    scene: VectorScene,
}

/// [`vector_scene`] as the host of the engine asks for it: a request in JSON, the scene in JSON
/// with `"ok": true`. It opens its own session, so a live one is not touched.
///
/// # Errors
/// As [`vector_scene`], and [`AdapterError::Document`] for a request that cannot be read.
pub fn vector_json(request: &str) -> Result<String, AdapterError> {
    let unreadable = |err: serde_json::Error| AdapterError::Document(err.to_string());
    let request: VectorRequest = serde_json::from_str(request).map_err(unreadable)?;
    let resampling = parse_resampling(request.resampling.as_deref())?;
    let scene = with_resampling(resampling, || {
        vector_scene(
            request.document.get(),
            request.width,
            request.height,
            &request.options,
        )
    })?;
    serde_json::to_string(&VectorResponse { ok: true, scene }).map_err(unreadable)
}
