//! Layer effects for `node.surface`: masks (ED28) and boolean operations (ED29).
//!
//! Both are computed at render time from the display items of other nodes. The
//! source nodes stay in the document unchanged; the projection only decides not
//! to paint them on their own.

use crate::box_shape::{BoxShape, Clip};
use crate::surface_paint::{blend_over, faded};
use crate::{
    DisplayItem, Geometry, NodeKind, Paint, Rasterizer, Transform, placed_bounds, placement,
};
use lh_core::surface::{NodeSurface, Rgba};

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
    pub preview_budget: Option<f32>,
}

impl BlurSpec {
    /// True when a preview must skip this blur for a node of `area` px².
    #[must_use]
    pub fn reduced(&self, area: f32) -> bool {
        self.preview_budget
            .is_some_and(|budget| self.radius * area.max(0.0) > budget)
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
    pub blur: Option<BlurSpec>,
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
        };
        let Some(fx) = fx.filter(|fx| {
            fx.mask.is_some() || fx.boolean.is_some() || fx.blend.is_some() || fx.blur.is_some()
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
        let blur = fx
            .blur
            .as_ref()
            .filter(|b| b.radius > 0.0 && !b.reduced(rect.width * rect.height));
        if let Some(blur) = blur.filter(|b| b.kind == "background") {
            let to_local = placement(rect, transform).and_then(|m| m.inverse());
            let upright = if to_local.is_some() { rect } else { &bounds };
            let shape = BoxShape::of(
                kind,
                surface,
                (upright.x, upright.y, upright.width, upright.height),
            )
            .cover(to_local.as_ref().map_or(1.0, Transform::length_scale));
            blur_region(
                &mut self.buf,
                self.width,
                self.height,
                (bounds.x, bounds.y, bounds.width, bounds.height),
                blur.radius,
                &|cx, cy| {
                    let (x, y) = to_local.as_ref().map_or((cx, cy), |m| m.point(cx, cy));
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
        if let Some(blur) = blur.filter(|b| b.kind == "layer")
            && let Some((x, y, w, h)) = painted_box(&layer.buf, self.width)
        {
            // Everything the layer painted blurs, so ink spreads past the painted pixels.
            let r = blur.radius.floor();
            blur_region(
                &mut layer.buf,
                self.width,
                self.height,
                (x - r, y - r, w + 2.0 * r, h + 2.0 * r),
                blur.radius,
                &|_, _| 1.0,
            );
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
        if blends {
            let backdrop_alpha = f32::from(d[3]) / 255.0;
            for c in 0..3 {
                let blended = lh_core::surface::blend_channel(mode, s[c], d[c]).unwrap_or(s[c]);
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
    if r <= 0 || width == 0 || height == 0 {
        return;
    }
    let x0 = (region.0.floor().max(0.0) as i32).min(width as i32);
    let y0 = (region.1.floor().max(0.0) as i32).min(height as i32);
    let x1 = ((region.0 + region.2).ceil().max(0.0) as i32).min(width as i32);
    let y1 = ((region.1 + region.3).ceil().max(0.0) as i32).min(height as i32);
    if x1 <= x0 || y1 <= y0 {
        return;
    }
    let (w, h) = (width as i32, height as i32);
    // Colour times alpha, and alpha, of one pixel.
    let premult = |i: usize| -> [u64; 4] {
        let a = u64::from(buf[i + 3]);
        [
            u64::from(buf[i]) * a,
            u64::from(buf[i + 1]) * a,
            u64::from(buf[i + 2]) * a,
            a,
        ]
    };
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
            let alpha = ((sum[3] + kernel / 2) / kernel).min(255) as u8;
            let channel = |c: usize| {
                let straight = (sum[c] + sum[3] / 2).checked_div(sum[3]).unwrap_or(0);
                straight.min(255) as u8
            };
            let blurred = [channel(0), channel(1), channel(2), alpha];
            let i = ((y * w + x) * 4) as usize;
            if part >= 1.0 {
                buf[i..i + 4].copy_from_slice(&blurred);
                continue;
            }
            // On the edge of the glass the pixel holds the sharp picture and the blurred one.
            let (sharp, soft) = (
                f32::from(buf[i + 3]) * (1.0 - part),
                f32::from(alpha) * part,
            );
            if sharp + soft > 0.0 {
                for c in 0..3 {
                    let mixed = f32::from(buf[i + c]) * sharp + f32::from(blurred[c]) * soft;
                    buf[i + c] = (mixed / (sharp + soft) + 0.5) as u8;
                }
            }
            buf[i + 3] = (sharp + soft + 0.5) as u8;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lh_core::Id;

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
                    kind: kind.into(),
                    radius,
                }),
                ..NodeSurface::default()
            },
            transform: Transform::identity(),
            clip: None,
            image: None,
            fx: Some(Box::new(SurfaceFx {
                blur: Some(BlurSpec {
                    kind: kind.into(),
                    radius,
                    preview_budget: budget,
                }),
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
}
