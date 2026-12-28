//! Layer effects for `node.surface`: masks (ED28) and boolean operations (ED29).
//!
//! Both are computed at render time from the display items of other nodes. The
//! source nodes stay in the document unchanged; the projection only decides not
//! to paint them on their own.

use crate::box_shape::{BoxShape, Clip};
use crate::glyph_paint::{Letters, paint_letters};
use crate::surface_paint::{blend_over, faded};
use crate::{
    DisplayItem, Geometry, NodeKind, Paint, Rasterizer, Transform, placed_bounds, placement,
};
use lh_core::surface::{NodeSurface, ProgressiveBlur, Rgba};

/// Mask source: the items of the mask node, painted off-screen.
#[derive(Debug, Clone)]
pub struct MaskSpec {
    /// Display items of the mask node (and its subtree).
    pub items: Vec<DisplayItem>,
    /// `true`: use the mask's alpha as coverage (alpha mask). `false`: whatever the mask paints
    /// counts as opaque, so only its outline matters (vector mask).
    pub use_alpha: bool,
}

/// Boolean operation over the display items of its arguments.
#[derive(Debug, Clone)]
pub struct BooleanSpec {
    /// `union`, `subtract`, `intersect` or `xor`. Subtract keeps the first argument.
    pub op: String,
    /// One display-item list per argument, in authored order.
    pub args: Vec<Vec<DisplayItem>>,
}

/// Live-preview budget for blur: `radius * node area` in px² beyond which the
/// preview skips the blur. This is a work threshold, not measured memory.
pub const BLUR_PREVIEW_BUDGET: f32 = 20_000_000.0;

/// Background or layer blur. `preview_budget` is `Some` for live previews: when
/// `radius * glass area` exceeds it the preview skips the blur (reduced quality).
/// Export items carry `None` and always blur at full radius.
#[derive(Debug, Clone)]
pub struct BlurSpec {
    /// `background` blurs what is behind the node; `layer` blurs the node itself.
    pub kind: String,
    pub radius: f32,
    /// The radius changes across the layer (`paint.effects.2`).
    pub progressive: Option<ProgressiveBlur>,
    pub preview_budget: Option<f32>,
}

impl BlurSpec {
    /// The largest radius anywhere on the layer.
    #[must_use]
    pub fn reach(&self) -> f32 {
        self.progressive
            .map_or(self.radius, |p| self.radius.max(p.start))
    }

    /// True when a preview must skip this blur for a node of `area` px².
    #[must_use]
    pub fn reduced(&self, area: f32) -> bool {
        self.preview_budget
            .is_some_and(|budget| self.reach() * area.max(0.0) > budget)
    }

    /// The blur with its lengths times `scale`.
    fn scaled(&self, scale: f32) -> Self {
        let mut blur = self.clone();
        blur.radius *= scale;
        if let Some(progressive) = &mut blur.progressive {
            progressive.start *= scale;
        }
        blur
    }

    /// The radius at a point given in fractions of the box.
    fn radius_at(&self, u: f32, v: f32) -> f32 {
        let Some(p) = self.progressive else {
            return self.radius;
        };
        let (dx, dy) = (p.x1 - p.x0, p.y1 - p.y0);
        let t = ((u - p.x0) * dx + (v - p.y0) * dy) / (dx * dx + dy * dy);
        p.start + (self.radius - p.start) * t.clamp(0.0, 1.0)
    }
}

/// Layer blend. `group` holds the children of an isolated or blurred group, composited
/// into the layer before the layer is blurred and blended with the backdrop.
#[derive(Debug, Clone)]
pub struct BlendSpec {
    pub mode: String,
    pub group: Option<Vec<DisplayItem>>,
}

/// Effects applied to the layer a surface item paints.
#[derive(Debug, Clone, Default)]
pub struct SurfaceFx {
    /// The blurs in the order they apply.
    pub blurs: Vec<BlurSpec>,
    pub blend: Option<BlendSpec>,
    pub mask: Option<MaskSpec>,
    pub boolean: Option<BooleanSpec>,
}

/// True when the surface carries an effect whose ink can leave the node box.
#[must_use]
pub fn has_unbounded_effect(surface: &NodeSurface) -> bool {
    crate::surface_path::has_path_geometry(surface)
        || surface.mask.is_some()
        || surface.boolean_op.is_some()
        || surface.blend.is_some()
        || surface.blur.is_some()
}

/// Known boolean operations.
#[must_use]
pub fn is_boolean_op(op: &str) -> bool {
    matches!(op, "union" | "subtract" | "intersect" | "xor")
}

/// Upright box of the painted pixels of a layer, `(x, y, width, height)`.
fn painted_box(layer: &[u8], width: u32) -> Option<(f32, f32, f32, f32)> {
    let row_bytes = width as usize * 4;
    let (mut x0, mut x1) = (usize::MAX, 0);
    let (mut y0, mut y1) = (usize::MAX, 0);
    for (y, row) in layer.chunks_exact(row_bytes.max(4)).enumerate() {
        let Some(first) = row.chunks_exact(4).position(|p| p[3] != 0) else {
            continue;
        };
        let last = row
            .chunks_exact(4)
            .rposition(|p| p[3] != 0)
            .unwrap_or(first);
        x0 = x0.min(first);
        x1 = x1.max(last + 1);
        y0 = y0.min(y);
        y1 = y + 1;
    }
    (y1 > 0).then(|| (x0 as f32, y0 as f32, (x1 - x0) as f32, (y1 - y0) as f32))
}

impl Rasterizer {
    /// Items painted off-screen; with `outline` every visible colour is opaque.
    fn render_items_layer(&self, items: &[DisplayItem], outline: bool) -> Vec<u8> {
        let mut layer = Rasterizer::new(self.width, self.height);
        layer.outline = outline;
        layer.draw_items(items);
        layer.buf
    }

    /// Paint the letters of a text, with the layer blurs and the blend mode it has.
    pub(crate) fn draw_letters(
        &mut self,
        letters: &Letters<'_>,
        paint: &Paint,
        surface: &NodeSurface,
        fx: Option<&SurfaceFx>,
    ) {
        let size = (self.width, self.height);
        let clip_shapes = self.clip_shapes.clone();
        let clip = Clip {
            rect: self.clip_rect(),
            shapes: &clip_shapes,
            outline: self.outline,
            shadows_only: self.shadows_only,
        };
        let Some(fx) = fx.filter(|fx| fx.blend.is_some() || !fx.blurs.is_empty()) else {
            paint_letters(&mut self.buf, size, letters, paint, surface, clip);
            return;
        };
        let whole = Clip {
            outline: self.outline,
            ..Clip::default()
        };
        let mut layer = vec![0; self.buf.len()];
        paint_letters(&mut layer, size, letters, paint, surface, whole);
        // The radii are lengths of the page; `scale` takes them to the canvas.
        let scale = letters.matrix.map_or(1.0, Transform::length_scale);
        let rect = letters.rect;
        let to_local = letters.matrix.and_then(Transform::inverse);
        let radius_at = |blur: &BlurSpec, cx: f32, cy: f32| {
            let (x, y) = to_local.as_ref().map_or((cx, cy), |m| m.point(cx, cy));
            blur.radius_at((x - rect.x) / rect.width, (y - rect.y) / rect.height)
        };
        let area = rect.width * rect.height;
        for blur in &fx.blurs {
            if blur.kind == "layer" && blur.reach() > 0.0 && !blur.reduced(area) {
                let placed = blur.scaled(scale);
                let at = |_: &BlurSpec, cx, cy| radius_at(blur, cx, cy) * scale;
                blur_layer(&mut layer, size, &placed, &at);
            }
        }
        let mode = fx.blend.as_ref().map_or("normal", |b| b.mode.as_str());
        composite(&mut self.buf, &layer, self.width, mode, clip);
    }

    /// Paint one surface item, applying its mask and boolean effects.
    ///
    /// A layer with an effect is painted off-screen without the clip of its ancestors; the clip
    /// applies to the result, so a blur at the edge of a frame is cut and not darkened.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn draw_surface(
        &mut self,
        rect: &Geometry,
        paint: &Paint,
        kind: NodeKind,
        surface: &NodeSurface,
        transform: &Transform,
        image: Option<&str>,
        fx: Option<&SurfaceFx>,
    ) {
        let size = (self.width, self.height);
        let clip_shapes = self.clip_shapes.clone();
        let clip = Clip {
            rect: self.clip_rect(),
            shapes: &clip_shapes,
            outline: self.outline,
            shadows_only: self.shadows_only,
        };
        let Some(fx) = fx.filter(|fx| {
            fx.mask.is_some() || fx.boolean.is_some() || fx.blend.is_some() || !fx.blurs.is_empty()
        }) else {
            paint_node(
                &mut self.buf,
                size,
                (rect, transform),
                kind,
                paint,
                surface,
                image,
                clip,
            );
            return;
        };

        let whole = Clip {
            outline: self.outline,
            ..Clip::default()
        };
        let bounds = placed_bounds(rect, transform);
        let area = rect.width * rect.height;
        let blurs = |kind: &'static str| {
            fx.blurs
                .iter()
                .filter(move |b| b.kind == kind && b.reach() > 0.0 && !b.reduced(area))
        };
        // Where a point of the canvas is on the box, and the box in that frame.
        let to_local = placement(rect, transform).and_then(|m| m.inverse());
        let upright = if to_local.is_some() { *rect } else { bounds };
        let local = |cx: f32, cy: f32| to_local.as_ref().map_or((cx, cy), |m| m.point(cx, cy));
        let radius_at = |blur: &BlurSpec, cx: f32, cy: f32| {
            let (x, y) = local(cx, cy);
            blur.radius_at(
                (x - upright.x) / upright.width,
                (y - upright.y) / upright.height,
            )
        };
        // A drawing blurs what is behind its ink, not behind its box.
        let drawing = (blurs("background").next().is_some()
            && crate::surface_path::has_path_geometry(surface))
        .then(|| {
            let mut seen = vec![0; self.buf.len()];
            let (paint, look) = crate::surface_path::whole_ink(surface);
            paint_node(
                &mut seen,
                size,
                (rect, transform),
                kind,
                &paint,
                &look,
                None,
                Clip {
                    outline: true,
                    ..whole
                },
            );
            seen
        });
        for blur in blurs("background") {
            if let Some(seen) = &drawing {
                if let Some(area) = painted_box(seen, size.0) {
                    let width = size.0 as usize;
                    blur_with(&mut self.buf, size, area, blur, &radius_at, &|cx, cy| {
                        let at = (cy as usize * width + cx as usize) * 4 + 3;
                        let ink = seen.get(at).copied().unwrap_or(0);
                        clip.cover(cx, cy).min(f32::from(ink) / 255.0)
                    });
                }
                continue;
            }
            let shape = BoxShape::of(
                kind,
                surface,
                (upright.x, upright.y, upright.width, upright.height),
            )
            .cover(to_local.as_ref().map_or(1.0, Transform::length_scale));
            blur_with(
                &mut self.buf,
                (self.width, self.height),
                (bounds.x, bounds.y, bounds.width, bounds.height),
                blur,
                &radius_at,
                &|cx, cy| {
                    let (x, y) = local(cx, cy);
                    clip.cover(cx, cy).min(shape.at(x, y))
                },
            );
        }
        let mut layer = Rasterizer::new(self.width, self.height);
        layer.outline = self.outline;
        if let Some(boolean) = &fx.boolean {
            // Own fills color the result. Outline effects belong to the box, not the
            // combined shape, so they are not drawn here.
            let own_surface = NodeSurface {
                fills: surface.fills.clone(),
                image_adjust: surface.image_adjust.clone().filter(|_| image.is_some()),
                ..NodeSurface::default()
            };
            let mut own = Source::default();
            for (buf, outline) in [(&mut own.colors, self.outline), (&mut own.outline, true)] {
                *buf = vec![0; layer.buf.len()];
                let clip = Clip { outline, ..whole };
                paint_node(
                    buf,
                    size,
                    (rect, transform),
                    kind,
                    paint,
                    &own_surface,
                    image,
                    clip,
                );
            }
            let args: Vec<Source> = boolean
                .args
                .iter()
                .map(|items| Source {
                    colors: self.render_items_layer(items, self.outline),
                    outline: self.render_items_layer(items, true),
                })
                .collect();
            combine_boolean(&boolean.op, &args, &own, &mut layer.buf);
        } else {
            paint_node(
                &mut layer.buf,
                size,
                (rect, transform),
                kind,
                paint,
                surface,
                image,
                whole,
            );
        }
        if let Some(group) = fx.blend.as_ref().and_then(|b| b.group.as_deref()) {
            layer.draw_items(group);
        }
        for blur in blurs("layer") {
            blur_layer(&mut layer.buf, (self.width, self.height), blur, &radius_at);
        }
        if let Some(mask) = &fx.mask {
            let coverage = self.render_items_layer(&mask.items, !mask.use_alpha);
            for (pixel, cover) in layer.buf.chunks_exact_mut(4).zip(coverage.chunks_exact(4)) {
                pixel[3] = ((u32::from(pixel[3]) * u32::from(cover[3]) + 127) / 255) as u8;
            }
        }
        let mode = fx.blend.as_ref().map_or("normal", |b| b.mode.as_str());
        composite(&mut self.buf, &layer.buf, self.width, mode, clip);
    }
}

/// Blur everything `layer` painted, so ink spreads past the painted pixels.
fn blur_layer(
    layer: &mut [u8],
    size: (u32, u32),
    blur: &BlurSpec,
    radius_at: &dyn Fn(&BlurSpec, f32, f32) -> f32,
) {
    if let Some((x, y, w, h)) = painted_box(layer, size.0) {
        let r = blur.reach().ceil();
        let region = (x - r, y - r, w + 2.0 * r, h + 2.0 * r);
        blur_with(layer, size, region, blur, radius_at, &|_, _| 1.0);
    }
}

/// Paint one node: a path node by its path, every other node by its box.
#[allow(clippy::too_many_arguments)]
fn paint_node(
    buf: &mut [u8],
    (width, height): (u32, u32),
    (rect, transform): (&Geometry, &Transform),
    kind: NodeKind,
    paint: &Paint,
    surface: &NodeSurface,
    image: Option<&str>,
    clip: Clip<'_>,
) {
    let bounds = |rect: &Geometry| transform.rect_bbox(rect.x, rect.y, rect.width, rect.height);
    if crate::surface_path::has_path_geometry(surface) {
        let fill_box = bounds(rect);
        if fill_box.2 > 0.0 && fill_box.3 > 0.0 {
            let placement = crate::surface_path::Placement {
                rect: *rect,
                transform: *transform,
            };
            crate::surface_path::paint_path_placed(
                buf, width, height, fill_box, &placement, paint, surface, clip,
            );
        }
        return;
    }
    let matrix = placement(rect, transform);
    let upright = if matrix.is_some() {
        (rect.x, rect.y, rect.width, rect.height)
    } else {
        bounds(rect)
    };
    crate::surface_paint::paint_box(
        buf,
        (width, height),
        upright,
        matrix.as_ref(),
        kind,
        paint,
        surface,
        image,
        clip,
    );
}

/// [`composite`] of pixels that need no clip any more.
pub(crate) fn composite_row(dst: &mut [u8], layer: &[u8], mode: &str) {
    composite(dst, layer, (dst.len() / 4) as u32, mode, Clip::default());
}

/// Mix `layer` over `dst` (both straight-alpha RGBA, same size) where the clip lets it through.
///
/// A separable blend mode follows the W3C compositing order: the backdrop alpha mixes the blended
/// color in, then the result is source-over. An unknown mode composites as normal; the projection
/// reports it.
fn composite(dst: &mut [u8], layer: &[u8], width: u32, mode: &str, clip: Clip<'_>) {
    let clipped = clip.rect.is_some() || !clip.shapes.is_empty();
    let blends = mode != "normal";
    for (index, (d, s)) in dst
        .chunks_exact_mut(4)
        .zip(layer.chunks_exact(4))
        .enumerate()
    {
        if s[3] == 0 {
            continue;
        }
        let mut let_through = 1.0;
        if clipped {
            let (x, y) = (index as u32 % width, index as u32 / width);
            let_through = clip.cover(x as f32 + 0.5, y as f32 + 0.5);
            if let_through <= 0.0 {
                continue;
            }
        }
        let mut color = [s[0], s[1], s[2]];
        if blends
            && let Some(mixed) = lh_core::surface::blend_color(mode, color, [d[0], d[1], d[2]])
        {
            let backdrop_alpha = f32::from(d[3]) / 255.0;
            for c in 0..3 {
                let blended = mixed[c];
                let value =
                    f32::from(s[c]) + (f32::from(blended) - f32::from(s[c])) * backdrop_alpha;
                color[c] = value.round().clamp(0.0, 255.0) as u8;
            }
        }
        let color = Rgba {
            r: color[0],
            g: color[1],
            b: color[2],
            a: s[3],
        };
        blend_over(d, faded(color, let_through));
    }
}

/// One operand of a boolean, painted twice: as it looks, and with every visible colour opaque, so
/// that the alpha is how much of the pixel its outline covers.
#[derive(Default)]
struct Source {
    colors: Vec<u8>,
    outline: Vec<u8>,
}

impl Source {
    fn cover(&self, i: usize) -> f32 {
        f32::from(self.outline[i + 3]) / 255.0
    }

    /// The colour at a covered pixel, as see-through as the operand is away from its edge.
    fn color(&self, i: usize) -> Rgba {
        let cover = u32::from(self.outline[i + 3]).max(1);
        let alpha = (u32::from(self.colors[i + 3]) * 255 + cover / 2) / cover;
        Rgba {
            r: self.colors[i],
            g: self.colors[i + 1],
            b: self.colors[i + 2],
            a: alpha.min(255) as u8,
        }
    }
}

/// Write the combined shape into `out`. Color: the node's own fill if painted, else the topmost
/// covering argument (the first argument for subtract).
fn combine_boolean(op: &str, args: &[Source], own: &Source, out: &mut [u8]) {
    for (p, pixel) in out.chunks_exact_mut(4).enumerate() {
        let i = p * 4;
        let covers = args.iter().map(|arg| arg.cover(i));
        let covered = match op {
            "union" => 1.0 - covers.fold(1.0, |left, cover| left * (1.0 - cover)),
            "subtract" => {
                let mut covers = covers;
                let first = covers.next().unwrap_or(0.0);
                covers.fold(first, |left, cover| left * (1.0 - cover))
            }
            "intersect" if !args.is_empty() => covers.product(),
            "xor" => covers.fold(0.0, |a, b| a + b - 2.0 * a * b),
            _ => 0.0,
        };
        pixel.fill(0);
        if covered <= 0.0 {
            continue;
        }
        let source = if own.cover(i) > 0.0 && own.colors[i + 3] > 0 {
            Some(own)
        } else if op == "subtract" {
            args.first()
        } else {
            args.iter().rev().find(|arg| arg.cover(i) > 0.0)
        };
        if let Some(source) = source {
            let ink = faded(source.color(i), covered);
            pixel.copy_from_slice(&[ink.r, ink.g, ink.b, ink.a]);
        }
    }
}

/// One blur of `buf` inside `region`: the box blur, or the one whose radius changes.
fn blur_with(
    buf: &mut [u8],
    (width, height): (u32, u32),
    region: (f32, f32, f32, f32),
    blur: &BlurSpec,
    radius_at: &dyn Fn(&BlurSpec, f32, f32) -> f32,
    inside: &dyn Fn(f32, f32) -> f32,
) {
    if blur.progressive.is_none() {
        blur_region(buf, width, height, region, blur.radius, inside);
    } else {
        let at = |cx, cy| radius_at(blur, cx, cy);
        blur_varying(buf, (width, height), region, blur.reach(), &at, inside);
    }
}

/// The pixels of `region` that lie on the buffer, `(x0, y0, x1, y1)`.
fn on_buffer(
    (x, y, w, h): (f32, f32, f32, f32),
    width: u32,
    height: u32,
) -> Option<(i32, i32, i32, i32)> {
    let x0 = (x.floor().max(0.0) as i32).min(width as i32);
    let y0 = (y.floor().max(0.0) as i32).min(height as i32);
    let x1 = ((x + w).ceil().max(0.0) as i32).min(width as i32);
    let y1 = ((y + h).ceil().max(0.0) as i32).min(height as i32);
    (x1 > x0 && y1 > y0).then_some((x0, y0, x1, y1))
}

/// The colour times alpha, and the alpha, of the pixel at `i`.
fn premultiplied(buf: &[u8], i: usize) -> [u64; 4] {
    let a = u64::from(buf[i + 3]);
    [
        u64::from(buf[i]) * a,
        u64::from(buf[i + 1]) * a,
        u64::from(buf[i + 2]) * a,
        a,
    ]
}

/// Put the blurred pixel into the one at `pixel`, as far as `part` of it is inside the blur.
/// `sum` holds `kernel` pixels, premultiplied.
fn put_blurred(pixel: &mut [u8], sum: [u64; 4], kernel: u64, part: f32) {
    let alpha = ((sum[3] + kernel / 2) / kernel).min(255) as u8;
    let channel = |c: usize| {
        let straight = (sum[c] + sum[3] / 2).checked_div(sum[3]).unwrap_or(0);
        straight.min(255) as u8
    };
    let blurred = [channel(0), channel(1), channel(2), alpha];
    if part >= 1.0 {
        pixel.copy_from_slice(&blurred);
        return;
    }
    // On the edge of the glass the pixel holds the sharp picture and the blurred one.
    let (sharp, soft) = (f32::from(pixel[3]) * (1.0 - part), f32::from(alpha) * part);
    if sharp + soft > 0.0 {
        for c in 0..3 {
            let mixed = f32::from(pixel[c]) * sharp + f32::from(blurred[c]) * soft;
            pixel[c] = (mixed / (sharp + soft) + 0.5) as u8;
        }
    }
    pixel[3] = (sharp + soft + 0.5) as u8;
}

/// The fraction bits a mean is kept with between the two passes of [`blur_varying`].
const MEAN_ONE: u64 = 256;

/// The mean of a box of radius `r` around `at`, from the running sums of a line, the value `k` of
/// which starts at `sums[k]`. A radius between two whole ones takes that part of the next pixel on
/// each side, so the blur grows smoothly. Past the ends of the line its last pixels repeat.
fn mean_around(sums: &dyn Fn(i64) -> [u64; 4], at: i64, r: f32) -> [u64; 4] {
    let whole = r.max(0.0).floor() as i64;
    let part = (f64::from(r.max(0.0)) - whole as f64).clamp(0.0, 1.0);
    let part = (part * MEAN_ONE as f64) as u64;
    let span = |from: i64, to: i64| {
        let (a, b) = (sums(from), sums(to + 1));
        [b[0] - a[0], b[1] - a[1], b[2] - a[2], b[3] - a[3]]
    };
    let inner = span(at - whole, at + whole);
    let (left, right) = (
        span(at - whole - 1, at - whole - 1),
        span(at + whole + 1, at + whole + 1),
    );
    let kernel = (2 * whole + 1) as u64 * MEAN_ONE + 2 * part;
    std::array::from_fn(|c| {
        (inner[c] * MEAN_ONE + (left[c] + right[c]) * part + kernel / 2) / kernel
    })
}

/// A blur whose radius `radius_at` each point says, `reach` at most (`paint.effects.2`). Rows
/// then columns are averaged from their running sums, so the work does not grow with the radius.
fn blur_varying(
    buf: &mut [u8],
    (width, height): (u32, u32),
    region: (f32, f32, f32, f32),
    reach: f32,
    radius_at: &dyn Fn(f32, f32) -> f32,
    inside: &dyn Fn(f32, f32) -> f32,
) {
    let Some((x0, y0, x1, y1)) = on_buffer(region, width, height) else {
        return;
    };
    let (w, h) = (width as i32, height as i32);
    let out = reach.ceil().max(0.0) as i32 + 1;
    let ry0 = (y0 - out).max(0);
    let ry1 = (y1 + out).min(h);
    let (rows, cols) = ((ry1 - ry0) as usize, (x1 - x0) as usize);
    let mut horizontal = vec![[0_u64; 4]; rows * cols];
    let mut sums = vec![[0_u64; 4]; (x1 - x0 + 2 * out + 1) as usize];
    for (row, y) in (ry0..ry1).enumerate() {
        for (k, x) in (x0 - out..x1 + out).enumerate() {
            let pixel = premultiplied(buf, ((y * w + x.clamp(0, w - 1)) * 4) as usize);
            sums[k + 1] = std::array::from_fn(|c| sums[k][c] + pixel[c] * MEAN_ONE);
        }
        let line = |k: i64| sums[k.clamp(0, sums.len() as i64 - 1) as usize];
        for x in x0..x1 {
            let r = radius_at(x as f32 + 0.5, y as f32 + 0.5).min(reach);
            horizontal[row * cols + (x - x0) as usize] =
                mean_around(&line, i64::from(x - x0 + out), r);
        }
    }
    let mut sums = vec![[0_u64; 4]; (y1 - y0 + 2 * out + 1) as usize];
    for col in 0..cols {
        for (k, y) in (y0 - out..y1 + out).enumerate() {
            let row = y.clamp(0, h - 1).clamp(ry0, ry1 - 1) - ry0;
            let mean = horizontal[row as usize * cols + col];
            sums[k + 1] = std::array::from_fn(|c| sums[k][c] + mean[c]);
        }
        let line = |k: i64| sums[k.clamp(0, sums.len() as i64 - 1) as usize];
        let x = x0 + col as i32;
        for y in y0..y1 {
            let (cx, cy) = (x as f32 + 0.5, y as f32 + 0.5);
            let part = inside(cx, cy);
            if part <= 0.0 {
                continue;
            }
            let r = radius_at(cx, cy).min(reach);
            // A radius of 0 leaves the pixel as it is.
            if r <= 0.0 {
                continue;
            }
            let mean = mean_around(&line, i64::from(y - y0 + out), r);
            let i = ((y * w + x) * 4) as usize;
            put_blurred(&mut buf[i..i + 4], mean, MEAN_ONE, part);
        }
    }
}

/// Box-blur `buf` (premultiplied internally) inside `region`, mixing the result in by what `inside`
/// says for each pixel, `0..=1`. Edge pixels clamp to the
/// buffer, so the result equals blurring the whole image and cropping.
///
/// Sums slide along rows and columns, so the work does not grow with the radius. They are whole
/// numbers and stay exact.
fn blur_region(
    buf: &mut [u8],
    width: u32,
    height: u32,
    region: (f32, f32, f32, f32),
    radius: f32,
    inside: &dyn Fn(f32, f32) -> f32,
) {
    let r = radius.floor() as i32;
    let Some((x0, y0, x1, y1)) = on_buffer(region, width, height) else {
        return;
    };
    if r <= 0 {
        return;
    }
    let (w, h) = (width as i32, height as i32);
    let premult = |i: usize| premultiplied(buf, i);
    let slide = |sum: &mut [u64; 4], enters: [u64; 4], leaves: [u64; 4]| {
        for c in 0..4 {
            sum[c] = sum[c] + enters[c] - leaves[c];
        }
    };
    // Horizontal pass over the rows the vertical pass needs.
    let ry0 = (y0 - r).max(0);
    let ry1 = (y1 + r).min(h);
    let rows = (ry1 - ry0) as usize;
    let cols = (x1 - x0) as usize;
    let mut horizontal = Vec::with_capacity(rows * cols);
    for y in ry0..ry1 {
        let at = |x: i32| premult(((y * w + x.clamp(0, w - 1)) * 4) as usize);
        let mut sum = [0_u64; 4];
        for k in -r..=r {
            slide(&mut sum, at(x0 + k), [0; 4]);
        }
        for x in x0..x1 {
            horizontal.push(sum);
            slide(&mut sum, at(x + r + 1), at(x - r));
        }
    }
    let mut out = vec![[0_u64; 4]; (y1 - y0) as usize * cols];
    for col in 0..cols {
        let at = |y: i32| {
            let row = y.clamp(0, h - 1).clamp(ry0, ry1 - 1) - ry0;
            horizontal[row as usize * cols + col]
        };
        let mut sum = [0_u64; 4];
        for k in -r..=r {
            slide(&mut sum, at(y0 + k), [0; 4]);
        }
        for y in y0..y1 {
            out[(y - y0) as usize * cols + col] = sum;
            slide(&mut sum, at(y + r + 1), at(y - r));
        }
    }
    let kernel = (2 * r + 1) as u64 * (2 * r + 1) as u64;
    for y in y0..y1 {
        for x in x0..x1 {
            let part = inside(x as f32 + 0.5, y as f32 + 0.5);
            if part <= 0.0 {
                continue;
            }
            let sum = out[(y - y0) as usize * cols + (x - x0) as usize];
            let i = ((y * w + x) * 4) as usize;
            put_blurred(&mut buf[i..i + 4], sum, kernel, part);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lh_core::Id;

    #[test]
    fn a_layer_mixes_with_what_is_below_by_every_mode() {
        let (below, above) = ([40_u8, 160, 220], [230_u8, 25, 100]);
        for mode in lh_core::surface::BLEND_MODES {
            let mut dst = [below[0], below[1], below[2], 255];
            composite_row(&mut dst, &[above[0], above[1], above[2], 255], mode);
            let mixed = lh_core::surface::blend_color(mode, above, below).unwrap();
            assert_eq!(dst, [mixed[0], mixed[1], mixed[2], 255], "{mode}");
        }
    }

    /// 8x8 black/white checkerboard of 1 px rectangles.
    fn checkerboard() -> Rasterizer {
        let mut r = Rasterizer::new(8, 8);
        let mut items = Vec::new();
        for y in 0..8 {
            for x in 0..8 {
                let v = if (x + y) % 2 == 0 { 255 } else { 0 };
                items.push(DisplayItem::Rect {
                    id: Id::parse(&format!("p{x}-{y}")).unwrap(),
                    rect: Geometry {
                        x: x as f32,
                        y: y as f32,
                        width: 1.0,
                        height: 1.0,
                        rotation: 0.0,
                    },
                    paint: Paint::Solid {
                        r: v,
                        g: v,
                        b: v,
                        a: 255,
                    },
                    transform: Transform::identity(),
                    clip: None,
                });
            }
        }
        r.draw_items(&items);
        r
    }

    fn glass(x: f32, y: f32, radius: f32, kind: &str, budget: Option<f32>) -> DisplayItem {
        DisplayItem::Surface {
            id: Id::parse("glass").unwrap(),
            rect: Geometry {
                x,
                y,
                width: 2.0,
                height: 2.0,
                rotation: 0.0,
            },
            paint: Paint::None,
            kind: NodeKind::Rect,
            surface: NodeSurface {
                blur: Some(lh_core::surface::BlurEffect {
                    progressive: None,
                    kind: kind.into(),
                    radius,
                }),
                ..NodeSurface::default()
            },
            transform: Transform::identity(),
            clip: None,
            image: None,
            fx: Some(Box::new(SurfaceFx {
                blurs: vec![BlurSpec {
                    kind: kind.into(),
                    radius,
                    progressive: None,
                    preview_budget: budget,
                }],
                ..SurfaceFx::default()
            })),
        }
    }

    fn px(r: &Rasterizer, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * r.width + x) * 4) as usize;
        [r.buf[i], r.buf[i + 1], r.buf[i + 2], r.buf[i + 3]]
    }

    #[test]
    fn ed26_background_blur_changes_only_the_glass_and_follows_it() {
        let source = checkerboard();
        let mut first = checkerboard();
        first.draw_items(&[glass(1.0, 1.0, 1.0, "background", None)]);
        assert_eq!(
            px(&first, 0, 0),
            px(&source, 0, 0),
            "outside the glass is untouched"
        );
        assert_ne!(px(&first, 1, 1), px(&source, 1, 1), "glass pixel changes");
        assert_eq!(px(&first, 5, 5), px(&source, 5, 5));
        let mut moved = checkerboard();
        moved.draw_items(&[glass(5.0, 5.0, 1.0, "background", None)]);
        assert_eq!(px(&moved, 1, 1), px(&source, 1, 1), "old spot restored");
        assert_ne!(px(&moved, 5, 5), px(&source, 5, 5), "new spot blurred");
    }

    #[test]
    fn ed26_over_budget_preview_skips_the_blur_but_export_does_not() {
        let source = checkerboard();
        // radius 2 * area 4 = 8 > budget 1: preview is reduced.
        let mut preview = checkerboard();
        preview.draw_items(&[glass(1.0, 1.0, 2.0, "background", Some(1.0))]);
        assert_eq!(px(&preview, 1, 1), px(&source, 1, 1));
        let mut export = checkerboard();
        export.draw_items(&[glass(1.0, 1.0, 2.0, "background", None)]);
        assert_ne!(px(&export, 1, 1), px(&source, 1, 1));
        // Within budget the preview blurs like export.
        let mut within = checkerboard();
        within.draw_items(&[glass(1.0, 1.0, 2.0, "background", Some(100.0))]);
        assert_eq!(px(&within, 1, 1), px(&export, 1, 1));
    }

    #[test]
    fn ed26_zero_radius_is_a_no_op() {
        let source = checkerboard();
        let mut zero = checkerboard();
        zero.draw_items(&[glass(1.0, 1.0, 0.0, "background", None)]);
        assert_eq!(zero.buf, source.buf);
    }

    /// A drawing blurs the ground behind its ink: a triangle leaves the other half of its box alone,
    /// and a line drawing the ground between its lines.
    #[test]
    fn background_blur_of_a_drawing_keeps_to_its_ink() {
        let corners = [(0.0, 0.0), (8.0, 0.0), (0.0, 8.0), (0.0, 0.0)];
        let point = |(x, y): (f32, f32)| lh_core::surface::Vec2 { x, y };
        let curves: Vec<_> = corners
            .windows(2)
            .map(|pair| lh_core::surface::CubicCurve {
                id: "c".into(),
                p0: point(pair[0]),
                c1: point(pair[0]),
                c2: point(pair[1]),
                p1: point(pair[1]),
            })
            .collect();
        let drawn = |line_width: Option<f64>| {
            let mut item = glass(0.0, 0.0, 2.0, "background", None);
            if let DisplayItem::Surface { rect, surface, .. } = &mut item {
                (rect.width, rect.height) = (8.0, 8.0);
                surface.curves = Some(curves.clone());
                surface.drawing_box = line_width.map(|_| {
                    lh_core::icons::drawing_box_value(&lh_core::icons::DrawingBox {
                        width: 8.0,
                        height: 8.0,
                        line_width,
                        line_fixed: false,
                    })
                });
            }
            let mut r = checkerboard();
            r.draw_items(&[item]);
            r
        };
        let source = checkerboard();
        let filled = drawn(None);
        assert_ne!(px(&filled, 2, 2), px(&source, 2, 2), "under the triangle");
        assert_eq!(px(&filled, 6, 6), px(&source, 6, 6), "beside it in the box");
        let lines = drawn(Some(1.0));
        assert_ne!(px(&lines, 3, 0), px(&source, 3, 0), "under a line");
        assert_eq!(px(&lines, 2, 2), px(&source, 2, 2), "between the lines");
    }

    fn blurred(blurs: Vec<BlurSpec>, side: f32) -> Rasterizer {
        let mut item = glass(0.0, 0.0, 1.0, "background", None);
        if let DisplayItem::Surface { rect, fx, .. } = &mut item {
            (rect.width, rect.height) = (side, side);
            fx.as_mut().unwrap().blurs = blurs;
        }
        let mut r = checkerboard();
        r.draw_items(&[item]);
        r
    }

    fn spec(radius: f32, progressive: Option<ProgressiveBlur>) -> BlurSpec {
        BlurSpec {
            kind: "background".into(),
            radius,
            progressive,
            preview_budget: None,
        }
    }

    #[test]
    fn several_blurs_apply_one_after_another() {
        let once = blurred(vec![spec(1.0, None)], 8.0);
        let twice = blurred(vec![spec(1.0, None), spec(1.0, None)], 8.0);
        assert_ne!(once.buf, twice.buf);
        let mut again = once;
        let mut item = glass(0.0, 0.0, 1.0, "background", None);
        if let DisplayItem::Surface { rect, .. } = &mut item {
            (rect.width, rect.height) = (8.0, 8.0);
        }
        again.draw_items(&[item]);
        assert_eq!(again.buf, twice.buf);
    }

    #[test]
    fn a_progressive_blur_goes_from_its_start_to_its_radius() {
        let along = |start| {
            Some(ProgressiveBlur {
                x0: 0.25,
                y0: 0.0,
                x1: 0.75,
                y1: 0.0,
                start,
            })
        };
        let source = checkerboard();
        let soft = blurred(vec![spec(2.0, along(0.0))], 8.0);
        for y in 0..8 {
            // Up to the first point the radius is 0, so the pixels stay.
            for x in 0..2 {
                assert_eq!(px(&soft, x, y), px(&source, x, y), "{x},{y}");
            }
        }
        // Past the second point it is the blur of the whole radius, to the rounding.
        let whole = blurred(vec![spec(2.0, None)], 8.0);
        for y in 2..6 {
            let (a, b) = (px(&soft, 6, y)[0], px(&whole, 6, y)[0]);
            assert!(a.abs_diff(b) <= 2, "{a} {b}");
        }
        // Between them it is in between.
        let contrast = |r: &Rasterizer, x| px(r, x, 3)[0].abs_diff(px(r, x, 4)[0]);
        assert!(contrast(&soft, 2) > contrast(&soft, 5));
        // A radius that is the same at both ends is the plain blur, to the rounding.
        let flat = blurred(vec![spec(2.0, along(2.0))], 8.0);
        for (a, b) in flat.buf.iter().zip(&whole.buf) {
            assert!(a.abs_diff(*b) <= 1, "{a} {b}");
        }
    }
}
