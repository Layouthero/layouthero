//! What SVG cannot express, drawn by the engine and embedded: blurs, the blur of what lies behind,
//! and angular gradients. Each is drawn at `picture_scale` pixels to a px of the page.

use super::{Group, Node, Source, Writer, clipped, path_data, round, turn_matrix};
use crate::projection::base64_encode;
use lh_core::surface::{FillLayer, FillPaint, Gradient, NodeSurface};
use lh_core::{Geometry, NodeKind, Paint};
use lh_render::assets::Bitmap;
use lh_render::outline::{box_outline, clip_outline, path_outline};
use lh_render::surface_path::{has_path_geometry, whole_ink};
use lh_render::{
    BlurSpec, DisplayItem, Rasterizer, SurfaceFx, Transform, View, ink_margin, lift_preview_limits,
    place_items, placed_bounds, placement, to_png,
};
use std::sync::Arc;

/// The most pixels of one picture, the PNG limit of 0.4.0.
pub(super) const MAX_PIXELS: u64 = 67_100_000;

/// A box by its edges.
#[derive(Debug, Clone, Copy)]
struct Edges {
    left: f32,
    top: f32,
    right: f32,
    bottom: f32,
}

impl Edges {
    fn of(g: Geometry) -> Self {
        Self {
            left: g.x,
            top: g.y,
            right: g.x + g.width,
            bottom: g.y + g.height,
        }
    }

    fn around(points: impl Iterator<Item = (f32, f32)>) -> Option<Self> {
        points.fold(None, |all, (x, y)| {
            let one = Self {
                left: x,
                top: y,
                right: x,
                bottom: y,
            };
            Some(all.map_or(one, |all| all.with(one)))
        })
    }

    fn with(self, other: Self) -> Self {
        Self {
            left: self.left.min(other.left),
            top: self.top.min(other.top),
            right: self.right.max(other.right),
            bottom: self.bottom.max(other.bottom),
        }
    }

    fn within(self, other: Self) -> Self {
        Self {
            left: self.left.max(other.left),
            top: self.top.max(other.top),
            right: self.right.min(other.right),
            bottom: self.bottom.min(other.bottom),
        }
    }

    fn grown(self, by: f32) -> Self {
        Self {
            left: self.left - by,
            top: self.top - by,
            right: self.right + by,
            bottom: self.bottom + by,
        }
    }
}

fn draws(blur: &BlurSpec, kind: &str) -> bool {
    blur.kind == kind && blur.reach() > 0.0
}

/// How far the blurs of one kind spread.
fn spread(fx: Option<&SurfaceFx>, kind: &str) -> f32 {
    fx.into_iter()
        .flat_map(|fx| &fx.blurs)
        .filter(|blur| draws(blur, kind))
        .map(BlurSpec::reach)
        .sum()
}

/// Whether this item, or one inside it, blurs what is behind it.
pub(super) fn blurs_behind(item: &DisplayItem) -> bool {
    match item {
        DisplayItem::Surface { fx, .. } => fx.as_deref().is_some_and(|fx| {
            let group = fx.blend.as_ref().and_then(|b| b.group.as_deref());
            fx.blurs.iter().any(|blur| draws(blur, "background"))
                || group.is_some_and(|group| group.iter().any(blurs_behind))
        }),
        DisplayItem::Clipped { item, .. } => blurs_behind(item),
        DisplayItem::Faded {
            items, backdrop, ..
        } => backdrop.is_some() || items.iter().any(blurs_behind),
        _ => false,
    }
}

/// Where an item can have ink, before its frames cut it, with `room` px to spare around a box.
fn ink_of(item: &DisplayItem, room: f32) -> Option<Edges> {
    let turned = |by: f32| by * std::f32::consts::SQRT_2;
    match item {
        DisplayItem::Rect {
            rect, transform, ..
        }
        | DisplayItem::Ellipse {
            rect, transform, ..
        } => Some(Edges::of(placed_bounds(rect, transform))),
        DisplayItem::GlyphInk {
            contours,
            rect,
            transform,
            ..
        } => {
            let matrix = placement(rect, transform).unwrap_or(*transform);
            Edges::around(contours.iter().flatten().map(|p| matrix.point(p.0, p.1)))
        }
        DisplayItem::GlyphPaint {
            rect,
            outline,
            surface,
            transform,
            fx,
            ..
        } => {
            let matrix = placement(rect, transform).unwrap_or(*transform);
            let points = outline.iter().flatten().map(|p| matrix.point(p.0, p.1));
            let reach =
                ink_margin(surface) * matrix.length_scale() + spread(fx.as_deref(), "layer");
            Edges::around(points).map(|edges| edges.grown(turned(reach) + room))
        }
        DisplayItem::Surface {
            rect,
            surface,
            transform,
            fx,
            ..
        } => {
            let fx = fx.as_deref();
            let mut edges = Edges::of(placed_bounds(rect, transform));
            if has_path_geometry(surface) {
                let outline = path_outline(surface, rect, transform);
                let points = outline.runs.iter().flat_map(|run| run.path.iter());
                let points = points.flat_map(|seg| seg_points(*seg));
                if let Some(path) = Edges::around(points) {
                    edges = edges.with(path);
                }
            }
            let inside = fx.and_then(|fx| fx.boolean.as_ref());
            let group = fx
                .and_then(|fx| fx.blend.as_ref())
                .and_then(|b| b.group.as_deref());
            let others = inside
                .into_iter()
                .flat_map(|boolean| boolean.args.iter().flatten())
                .chain(group.into_iter().flatten());
            for other in others {
                if let Some(other) = ink_of(other, room) {
                    edges = edges.with(other);
                }
            }
            Some(edges.grown(turned(ink_margin(surface)) + spread(fx, "layer") + room))
        }
        DisplayItem::Clipped { item, .. } => ink_of(item, room),
        DisplayItem::Faded { items, .. } => items
            .iter()
            .filter_map(|item| ink_of(item, room))
            .reduce(Edges::with),
        DisplayItem::Path { .. }
        | DisplayItem::Text { .. }
        | DisplayItem::Clip { .. }
        | DisplayItem::TransformItem { .. } => None,
    }
}

/// How much further than [`ink_of`] says an item may reach: a sharp join of a line along a path
/// stands out further than the line is wide, and a scaled layer has wider lines and longer
/// shadows.
fn beyond(item: &DisplayItem) -> f32 {
    match item {
        DisplayItem::Surface {
            rect,
            surface,
            transform,
            fx,
            ..
        } => {
            let mut reach = ink_margin(surface);
            if has_path_geometry(surface) {
                let strokes = surface.strokes.iter().flatten().filter(|s| s.visible);
                let widest = strokes.fold(0.0_f32, |all, s| all.max(s.thickness));
                // The miter limit of every line.
                reach = reach.max(widest * 4.0);
            }
            let scale = placement(rect, transform)
                .unwrap_or(*transform)
                .length_scale()
                .max(1.0);
            let blur = spread(fx.as_deref(), "layer");
            (reach * scale - ink_margin(surface) + blur * (scale - 1.0)).max(0.0)
        }
        DisplayItem::Clipped { item, .. } => beyond(item),
        DisplayItem::Faded { items, .. } => items.iter().map(beyond).fold(0.0, f32::max),
        _ => 0.0,
    }
}

/// `edges` as the frames around an item cut them.
fn cut_by_frames(mut edges: Edges, item: &DisplayItem) -> Edges {
    match item {
        DisplayItem::Rect { clip, .. }
        | DisplayItem::Ellipse { clip, .. }
        | DisplayItem::GlyphInk { clip, .. }
        | DisplayItem::GlyphPaint { clip, .. }
        | DisplayItem::Surface { clip, .. } => {
            if let Some(clip) = clip {
                edges = edges.within(Edges::of(*clip));
            }
            edges
        }
        DisplayItem::Clipped { item, shapes } => {
            for shape in shapes.iter() {
                let points = clip_outline(shape).into_iter().flat_map(seg_points);
                if let Some(frame) = Edges::around(points) {
                    edges = edges.within(frame);
                }
            }
            cut_by_frames(edges, item)
        }
        _ => edges,
    }
}

fn seg_points(seg: lh_render::outline::Seg) -> Vec<(f32, f32)> {
    use lh_render::outline::Seg;
    match seg {
        Seg::Move(x, y) | Seg::Line(x, y) => vec![(x, y)],
        Seg::Quad([cx, cy, x, y]) => vec![(cx, cy), (x, y)],
        Seg::Cubic([ax, ay, bx, by, x, y]) => vec![(ax, ay), (bx, by), (x, y)],
        Seg::Close => Vec::new(),
    }
}

/// The layer alone with its own blurs: what is drawn around it, masks it and blends it stays
/// vector.
fn alone(item: &DisplayItem) -> DisplayItem {
    let own = |fx: &mut Option<Box<SurfaceFx>>| {
        if let Some(fx) = fx {
            fx.blurs.retain(|blur| blur.kind == "layer");
            fx.mask = None;
            if let Some(blend) = &mut fx.blend {
                blend.mode = "normal".to_string();
            }
        }
    };
    let mut item = item.clone();
    match &mut item {
        DisplayItem::Surface { fx, clip, .. } | DisplayItem::GlyphPaint { fx, clip, .. } => {
            *clip = None;
            own(fx);
        }
        _ => {}
    }
    item
}

/// The layer with no paint of its own: drawn over what lies under, it only blurs that.
fn glass(item: &DisplayItem) -> Option<(DisplayItem, String)> {
    let mut item = item.clone();
    let DisplayItem::Surface {
        rect,
        kind,
        surface,
        transform,
        paint,
        image,
        clip,
        fx,
        ..
    } = &mut item
    else {
        return None;
    };
    let fx = fx.as_mut()?;
    fx.blurs.retain(|blur| draws(blur, "background"));
    if fx.blurs.is_empty() {
        return None;
    }
    let turn = placement(rect, transform);
    let upright = match turn {
        Some(_) => (rect.x, rect.y, rect.width, rect.height),
        None => transform.rect_bbox(rect.x, rect.y, rect.width, rect.height),
    };
    let outline = path_data(&box_outline(*kind, surface, upright, turn.as_ref(), 0.0));
    (fx.blend, fx.mask, fx.boolean) = (None, None, None);
    // A drawing blurs what is behind its ink: it keeps its shape, with lines that show nothing.
    let drawing = has_path_geometry(surface).then(|| {
        let (_, mut look) = whole_ink(surface);
        for stroke in look.strokes.iter_mut().flatten() {
            stroke.color.a = 0;
        }
        look
    });
    *surface = drawing.unwrap_or_else(|| NodeSurface {
        corners: surface.corners.clone(),
        ..NodeSurface::default()
    });
    (*paint, *image, *clip) = (Paint::None, None, None);
    Some((item, outline))
}

impl Writer<'_> {
    /// Whether the item can show in the part of the page the file shows. `None` where its ink
    /// cannot be measured.
    pub(super) fn shows(&self, item: &DisplayItem) -> Option<bool> {
        let edges = ink_of(item, 0.0)?.grown(beyond(item));
        let edges = cut_by_frames(edges, item);
        let [x, y, width, height] = self.shown;
        Some(
            edges.right > edges.left.max(x)
                && edges.bottom > edges.top.max(y)
                && edges.left < x + width
                && edges.top < y + height,
        )
    }

    pub(super) fn blurs_itself(&self, fx: Option<&SurfaceFx>) -> bool {
        fx.is_some_and(|fx| fx.blurs.iter().any(|blur| draws(blur, "layer")))
    }

    fn scale(&self) -> f32 {
        let scale = self.options.picture_scale;
        if scale.is_finite() {
            scale.clamp(1.0, 4.0)
        } else {
            2.0
        }
    }

    /// The pixels of `items` in the box `region`, as a picture of the file and where it lies.
    fn drawn(
        &mut self,
        layer: &str,
        items: Vec<DisplayItem>,
        region: Edges,
        keep: bool,
    ) -> Option<Drawn> {
        self.drawn_as(layer, items, region, keep, false)
    }

    /// A soft shadow as the engine paints it, for a format without a blur: `item` is the layer
    /// with that shadow only.
    pub(super) fn soft_shadow(&mut self, layer: &str, item: DisplayItem) -> Option<Node> {
        if !self.options.pictures {
            self.lose(layer, "soft shadow");
            return None;
        }
        self.note(layer, "soft shadow", true);
        let region = self.on_page(ink_of(&item, 1.0)?, 0.0);
        let keep = self.shaping;
        let drawn = self.drawn_as(layer, vec![item], region, keep, true)?;
        Some(picture(layer, drawn, 1.0))
    }

    fn drawn_as(
        &mut self,
        layer: &str,
        mut items: Vec<DisplayItem>,
        region: Edges,
        keep: bool,
        shadows_only: bool,
    ) -> Option<Drawn> {
        let asked = self.scale();
        let (left, top) = (region.left.floor(), region.top.floor());
        lift_preview_limits(&mut items);
        // A picture too long for other programs is drawn again with fewer pixels, at most 2x.
        for scale in [asked, asked.min(2.0), 1.0] {
            let width = ((region.right - left) * scale).ceil().max(0.0);
            let height = ((region.bottom - top) * scale).ceil().max(0.0);
            if width < 1.0 || height < 1.0 {
                return None;
            }
            if width as u64 * height as u64 > MAX_PIXELS {
                self.too_large = Some((width as u64, height as u64));
                return None;
            }
            let view = View {
                scale,
                dx: -left * scale,
                dy: -top * scale,
            };
            let mut raster = Rasterizer::new(width as u32, height as u32);
            if shadows_only {
                raster.only_shadows();
            }
            raster.draw_items(&place_items(&items, &view));
            let rgba = raster.into_image().into_raw();
            // A picture with no ink is not part of the file.
            if rgba.chunks_exact(4).all(|pixel| pixel[3] == 0) {
                return None;
            }
            let (w, h) = (width as u32, height as u32);
            let png = to_png(Rasterizer::from_raw(w, h, rgba.clone()));
            // The pixels are kept where a mask may be made of the picture.
            let covers = keep.then(|| {
                Arc::new(Bitmap {
                    width: w,
                    height: h,
                    rgba,
                })
            });
            let Some(index) = self.kept(base64_encode(&png)) else {
                continue;
            };
            if scale < asked {
                self.note(layer, "picture made smaller", true);
            }
            let rect = [
                round(left),
                round(top),
                round(width / scale),
                round(height / scale),
            ];
            return Some(Drawn {
                index,
                rect,
                covers,
            });
        }
        self.too_heavy = Some(layer.to_string());
        None
    }

    /// The part of `edges` that shows on the page, with what the blur pulls in from beside it.
    fn on_page(&self, edges: Edges, reach: f32) -> Edges {
        let [x, y, width, height] = self.shown;
        Edges {
            left: edges.left.max(x - reach),
            top: edges.top.max(y - reach),
            right: edges.right.min(x + width + reach),
            bottom: edges.bottom.min(y + height + reach),
        }
    }

    /// A layer with a blur, as the engine draws it.
    pub(super) fn pictured_layer(&mut self, layer: &str, item: &DisplayItem) -> Vec<Node> {
        let item = alone(item);
        let fx = match &item {
            DisplayItem::Surface { fx, .. } | DisplayItem::GlyphPaint { fx, .. } => fx.as_deref(),
            _ => None,
        };
        let reach = spread(fx, "layer");
        let Some(region) = ink_of(&item, 1.0).map(|edges| self.on_page(edges, reach)) else {
            return Vec::new();
        };
        let keep = self.shaping;
        let Some(drawn) = self.drawn(layer, vec![item], region, keep) else {
            return Vec::new();
        };
        self.note(layer, "blur", true);
        vec![picture(layer, drawn, 1.0)]
    }

    /// The blur of what lies under a layer, cut to the layer, `opacity` strong.
    pub(super) fn backdrop(
        &mut self,
        layer: &str,
        item: &DisplayItem,
        opacity: f32,
    ) -> Option<Node> {
        if let DisplayItem::Clipped { item, .. } = item {
            return self.backdrop(layer, item, opacity);
        }
        let (glass, outline) = glass(item)?;
        if !self.options.pictures {
            self.lose(layer, "background blur");
            return None;
        }
        self.note(layer, "background blur", true);
        let DisplayItem::Surface {
            rect,
            transform,
            surface,
            ..
        } = &glass
        else {
            return None;
        };
        let (rect, transform) = (*rect, *transform);
        let ink = has_path_geometry(surface).then(|| whole_ink(surface));
        let region = match &ink {
            Some(_) => ink_of(&glass, 0.0)?,
            None => Edges::of(placed_bounds(&rect, &transform)),
        };
        // Drawn with what lies beside the layer, which the blur takes in.
        let fx = match &glass {
            DisplayItem::Surface { fx, .. } => fx.as_deref(),
            _ => None,
        };
        let reach = spread(fx, "background");
        let region = self.on_page(region.grown(reach), reach);
        let mut items = self.below.clone().unwrap_or_default();
        items.push(glass);
        let keep = self.shaping;
        let drawn = self.drawn(layer, items, region, keep)?;
        let picture = picture(layer, drawn, opacity);
        Some(match ink {
            Some((paint, look)) => {
                let shapes = self.path(layer, &rect, &transform, &paint, &look);
                self.inside(shapes, vec![picture])
            }
            None => clipped(outline, picture),
        })
    }

    /// An angular gradient over the box `area`, which SVG has no paint for.
    pub(super) fn angular(
        &mut self,
        layer: &str,
        gradient: &Gradient,
        area: (f32, f32, f32, f32),
        opacity: f32,
        matrix: Option<&Transform>,
    ) -> Option<Node> {
        if !self.options.pictures {
            self.lose(layer, "angular gradient");
            return None;
        }
        self.note(layer, "angular gradient", true);
        let (x, y, width, height) = area;
        let rect = Geometry {
            x,
            y,
            width,
            height,
            rotation: 0.0,
        };
        let fill = FillLayer {
            id: "picture".to_string(),
            visible: true,
            opacity: 1.0,
            blend: "normal".to_string(),
            paint: FillPaint::Gradient {
                gradient: gradient.clone(),
            },
        };
        let item = DisplayItem::Surface {
            id: lh_core::Id::parse(layer).ok()?,
            rect,
            paint: Paint::None,
            kind: NodeKind::Rect,
            surface: NodeSurface {
                fills: Some(vec![fill]),
                ..NodeSurface::default()
            },
            transform: Transform::identity(),
            clip: None,
            image: None,
            fx: None,
        };
        let drawn = self.drawn(layer, vec![item], Edges::of(rect), true)?;
        Some(Node::Image {
            layer: layer.to_string(),
            src: Source::Picture(drawn.index),
            rect: drawn.rect,
            turn: matrix.map(turn_matrix),
            tile: false,
            opacity: (opacity < 1.0).then(|| round(opacity)),
            covers: drawn.covers,
        })
    }
}

/// A picture the engine drew: which one of the file, where it lies in page px, and its pixels
/// where they are kept.
struct Drawn {
    index: usize,
    rect: [f64; 4],
    covers: Option<Arc<Bitmap>>,
}

/// A picture drawn in page px.
fn picture(layer: &str, drawn: Drawn, opacity: f32) -> Node {
    let node = Node::Image {
        layer: layer.to_string(),
        src: Source::Picture(drawn.index),
        rect: drawn.rect,
        turn: None,
        tile: false,
        opacity: (opacity < 1.0).then(|| round(opacity)),
        covers: drawn.covers,
    };
    Group::default().around(vec![node])
}
