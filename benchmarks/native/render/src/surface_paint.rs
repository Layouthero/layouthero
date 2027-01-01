//! CPU paint for node surfaces: fills, gradients, strokes and shadows.

use crate::Transform;
use crate::assets::{self, AssetState, Bitmap, Texels};
use crate::box_shape::{BoxShape, Clip, Cover, SoftShape, blur_reach, whole_pixels};
use crate::coverage::Mask;
use crate::picture::{self, LayerPicture, Resampling};
#[cfg(test)]
use lh_core::Geometry;
use lh_core::shapes::{drawn_reach, has_heads};
use lh_core::surface::{
    FillPaint, ImageAdjust, ImageScaleMode, NodeSurface, Rgba, StrokeAlign, StrokeLayer,
    apply_image_adjust, sample_gradient,
};
use lh_core::{NodeKind, Paint};

/// True when the surface carries an effect the CPU painter draws.
#[must_use]
pub fn has_paint_effects(surface: &NodeSurface) -> bool {
    surface.corners.is_some()
        || surface.fills.as_ref().is_some_and(|f| !f.is_empty())
        || surface.strokes.as_ref().is_some_and(|s| !s.is_empty())
        || surface.shadows.as_ref().is_some_and(|s| !s.is_empty())
        || crate::surface_path::has_path_geometry(surface)
        || surface.mask.is_some()
        || surface.boolean_op.is_some()
        || surface.blurs().any(lh_core::surface::BlurEffect::draws)
        || surface
            .blend
            .as_ref()
            .is_some_and(|b| b.isolated || b.mode != "normal")
        || (surface.image_adjust.is_some()
            && surface.fills.as_ref().is_some_and(|fills| {
                fills
                    .iter()
                    .any(|f| matches!(f.paint, FillPaint::Image { .. }))
            }))
}

/// How far the shadows and strokes of a box reach beyond it, in px.
#[must_use]
pub fn ink_margin(surface: &NodeSurface) -> f32 {
    let mut shadows = 0.0_f32;
    for shadow in surface.shadows.iter().flatten() {
        if shadow.visible && shadow.kind == "outer" {
            let offset = shadow.offset_x.abs().max(shadow.offset_y.abs());
            shadows = shadows.max(shadow.spread + blur_reach(shadow.blur) + offset);
        }
    }
    let mut margin = 0.0_f32;
    for stroke in surface.strokes.iter().flatten() {
        if stroke.visible {
            // Around the letters of a text, and at the points of a shape, a sharp join stands
            // out further than the width.
            let sharp = (surface.on_content == Some(true) || surface.computed_outline)
                && stroke.join == "miter";
            let reach = if sharp {
                crate::surface_path::MITER_LIMIT
            } else {
                1.0
            };
            margin = margin.max(outside(stroke) * reach);
        }
    }
    // Heads stand out further than the line they end, and cast their shadows from there.
    if surface.strokes.iter().flatten().any(has_heads) {
        let heads = drawn_reach(surface);
        margin = margin.max(heads + shadows);
    }
    // A shadow of letters is cast by their strokes too, so it reaches beyond them.
    if surface.on_content == Some(true) {
        margin + shadows
    } else {
        margin.max(shadows)
    }
}

/// Coverage of one shadow at a point of the node's upright frame.
enum ShadowInk {
    Hard(Cover),
    Soft(SoftShape),
}

impl ShadowInk {
    fn new(shape: BoxShape, blur: f32, area: (i32, i32, i32, i32), unit: f32) -> Self {
        if blur > 0.0 {
            Self::Soft(SoftShape::new(&shape, blur, area))
        } else {
            Self::Hard(shape.cover(unit))
        }
    }

    /// The coverage at `x, y`, which for an upright layer is the centre of the pixel `upright`.
    fn at(&self, x: f32, y: f32, upright: Option<(u32, u32)>) -> f32 {
        match (self, upright) {
            (Self::Hard(shape), _) => shape.at(x, y),
            (Self::Soft(soft), Some((px, py))) => soft.at(px as i32, py as i32),
            (Self::Soft(soft), None) => soft.sample(x, y),
        }
    }
}

/// What a stroke is painted with.
pub(crate) enum StrokeColor<'a> {
    One(Rgba),
    /// A gradient or an image over a box (`paint.strokes.2`).
    Over {
        paint: &'a FillPaint,
        adjust: Option<&'a ImageAdjust>,
        area: (f32, f32, f32, f32),
    },
}

impl<'a> StrokeColor<'a> {
    /// The paint of a stroke of the box `x, y, w, h`, a canvas px being `1 / scale` of its own, or
    /// `None` when the stroke has no ink. A painted stroke is spread over the box and the part of the
    /// stroke outside it.
    pub(crate) fn of(
        stroke: &'a StrokeLayer,
        surface: &'a NodeSurface,
        (x, y, w, h): (f32, f32, f32, f32),
        scale: f32,
        clip: &Clip<'_>,
    ) -> Option<Self> {
        if !stroke.visible || stroke.thickness <= 0.0 {
            return None;
        }
        match &stroke.paint {
            None => (stroke.color.a > 0).then(|| Self::One(clip.ink(stroke.color))),
            Some(FillPaint::Image { status, .. }) if status == "broken" => None,
            Some(paint) => {
                let out = outside(stroke) * scale;
                Some(Self::Over {
                    paint,
                    adjust: surface.image_adjust.as_ref(),
                    area: (x - out, y - out, w + 2.0 * out, h + 2.0 * out),
                })
            }
        }
    }

    /// The colour at a point of the box.
    pub(crate) fn at(&self, px: f32, py: f32, clip: &Clip<'_>) -> Rgba {
        match self {
            Self::One(color) => *color,
            Self::Over {
                paint,
                adjust,
                area: (x, y, w, h),
            } => {
                let along = |at: f32, from: f32, size: f32| {
                    if size > 0.0 {
                        ((at - from) / size).clamp(0.0, 1.0)
                    } else {
                        0.0
                    }
                };
                let (u, v) = (along(px, *x, *w), along(py, *y, *h));
                let color = paint_color(paint, *adjust, u, v, (*w, *h));
                clip.ink(color.unwrap_or(NO_INK))
            }
        }
    }
}

/// How far a stroke reaches beyond the edge it follows.
pub(crate) fn outside(stroke: &StrokeLayer) -> f32 {
    match stroke.align {
        StrokeAlign::Inner => 0.0,
        StrokeAlign::Center => stroke.thickness * 0.5,
        StrokeAlign::Outer => stroke.thickness,
    }
}

/// The colour of a paint at normalized coordinates of a `size` box; `None` paints nothing.
fn paint_color(
    paint: &FillPaint,
    adjust: Option<&ImageAdjust>,
    u: f32,
    v: f32,
    size: (f32, f32),
) -> Option<Rgba> {
    match paint {
        FillPaint::Solid { color, .. } => Some(*color),
        FillPaint::Gradient { gradient } => Some(sample_gradient(gradient, u, v)),
        FillPaint::Image { status, .. } if status == "broken" => None,
        FillPaint::Image {
            asset_ref,
            scale_mode,
            tile_scale,
            ..
        } => Some(image_fill_color(
            asset_ref,
            adjust,
            (scale_mode.unwrap_or(ImageScaleMode::Fill), *tile_scale),
            u,
            v,
            size,
        )),
    }
}

/// How one stroke layer covers the pixels around the box.
enum StrokeInk {
    /// Between two copies of the box shape.
    Ring {
        outer: Cover,
        inner: Cover,
        reach: f32,
        round_joins: bool,
        bevel_joins: bool,
    },
    /// Dashes or chosen sides, per canvas pixel.
    Masked(Mask),
}

impl StrokeInk {
    fn ring(shape: BoxShape, stroke: &StrokeLayer, unit: f32) -> Self {
        let (inner, outer) = match stroke.align {
            StrokeAlign::Inner => (stroke.thickness, 0.0),
            StrokeAlign::Outer => (0.0, stroke.thickness),
            StrokeAlign::Center => (stroke.thickness / 2.0, stroke.thickness / 2.0),
        };
        Self::Ring {
            outer: shape.grown(outer).cover(unit),
            inner: shape.grown(-inner).cover(unit),
            reach: outer,
            round_joins: stroke.join == "round",
            bevel_joins: stroke.join == "bevel",
        }
    }

    fn at(&self, shape: &BoxShape, unit: f32, (x, y): (f32, f32), pixel: (u32, u32)) -> f32 {
        match self {
            Self::Masked(mask) => mask.at(pixel.0, pixel.1),
            Self::Ring {
                outer,
                inner,
                reach,
                round_joins,
                bevel_joins,
            } => {
                let mut covered = outer.at(x, y);
                if covered <= 0.0 {
                    return 0.0;
                }
                if (*round_joins || *bevel_joins) && !shape.ellipse {
                    // Beyond a sharp corner the outline is cut as the join says.
                    let right = x > shape.x + shape.w * 0.5;
                    let bottom = y > shape.y + shape.h * 0.5;
                    let dx = (shape.x - x).max(x - shape.x - shape.w);
                    let dy = (shape.y - y).max(y - shape.y - shape.h);
                    let corner = match (right, bottom) {
                        (false, false) => 0,
                        (true, false) => 1,
                        (true, true) => 2,
                        (false, true) => 3,
                    };
                    if dx > 0.0 && dy > 0.0 && shape.radii[corner] <= 0.0 {
                        let beyond = if *round_joins {
                            dx.hypot(dy) - reach
                        } else {
                            (dx + dy - reach) * std::f32::consts::FRAC_1_SQRT_2
                        };
                        covered = covered.min((0.5 - beyond / unit).clamp(0.0, 1.0));
                    }
                }
                (covered - inner.at(x, y)).max(0.0)
            }
        }
    }
}

pub(crate) const NO_INK: Rgba = Rgba {
    r: 0,
    g: 0,
    b: 0,
    a: 0,
};

pub(crate) fn faded(color: Rgba, coverage: f32) -> Rgba {
    Rgba {
        a: (f32::from(color.a) * coverage + 0.5) as u8,
        ..color
    }
}

/// A pixel on the edge of a layer holds two pictures side by side: the one inside the shape and the
/// one beside it. Both are painted whole and joined by how much of the pixel each has, so that
/// neither shows through the other.
#[derive(Clone, Copy)]
pub(crate) struct Split {
    pub inside: Option<Rgba>,
    pub beside: Option<Rgba>,
    /// Part of the pixel inside the shape.
    pub cover: f32,
}

impl Split {
    /// Lay a stroke that covers `covered` of the pixel over both pictures. A stroke along the inside
    /// of the edge covers only the inner one, a stroke along the outside only the outer one.
    pub(crate) fn stroke(&mut self, color: Rgba, covered: f32, align: StrokeAlign) {
        let (within, without) = match align {
            StrokeAlign::Inner if self.cover > 0.0 => (covered / self.cover, 0.0),
            StrokeAlign::Outer if self.cover < 1.0 => (0.0, covered / (1.0 - self.cover)),
            _ => (covered, covered),
        };
        for (picture, covered) in [(&mut self.inside, within), (&mut self.beside, without)] {
            let ink = faded(color, covered.min(1.0));
            if ink.a > 0 {
                *picture = Some(source_over(picture.unwrap_or(NO_INK), ink));
            }
        }
    }

    /// The colour of the pixel where the clip lets `clip` of it through.
    pub(crate) fn join(&self, clip: f32) -> Rgba {
        // The edge of a layer mostly lies on the edge of its clip, so the clip takes the outside first.
        let cover = self.cover.min(clip);
        let rest = clip - cover;
        let (inside, beside) = (self.inside.unwrap_or(NO_INK), self.beside.unwrap_or(NO_INK));
        if rest <= 0.0 || beside.a == 0 {
            return faded(inside, cover);
        }
        if cover <= 0.0 || inside.a == 0 {
            return faded(beside, rest);
        }
        let (a, b) = (f32::from(inside.a) * cover, f32::from(beside.a) * rest);
        let channel = |i: u8, o: u8| ((f32::from(i) * a + f32::from(o) * b) / (a + b) + 0.5) as u8;
        Rgba {
            r: channel(inside.r, beside.r),
            g: channel(inside.g, beside.g),
            b: channel(inside.b, beside.b),
            a: (a + b + 0.5) as u8,
        }
    }
}

/// The pixels of `x0..x1` in the row with its middle at `cy` that all `shapes` and the clip cover
/// whole: one run, empty at `x1` when none are known.
fn flat_run<'a>(
    shapes: impl Iterator<Item = &'a Cover>,
    clip: &Clip<'_>,
    cy: f32,
    (x0, x1): (u32, u32),
) -> (u32, u32) {
    let run = clip.whole_run(cy, (x0, x1));
    let span = shapes.fold((f32::NEG_INFINITY, f32::INFINITY), |(from, to), shape| {
        let span = shape.whole_span(cy);
        (from.max(span.0), to.min(span.1))
    });
    let inner = whole_pixels(span, run);
    if inner.0 < inner.1 { inner } else { (x1, x1) }
}

/// The colour of a fill stack that is the same everywhere in the box, or `None`.
fn even_fill(base: Option<Rgba>, surface: &NodeSurface) -> Option<Option<Rgba>> {
    let even = surface.fills.iter().flatten().all(|fill| {
        !fill.visible || fill.opacity <= 0.0 || matches!(fill.paint, FillPaint::Solid { .. })
    });
    even.then(|| apply_fills(base, surface, 0.5, 0.5, (1.0, 1.0)))
}

/// Paint a box with its fills, shadows and strokes and mix the result over the buffer. `image` is
/// the asset of an image layer: it is stretched over the box, above the fills and below the strokes.
///
/// `matrix` takes the upright box to the canvas; `None` means the box is already in canvas px. A
/// pixel is looked at from the node's own upright frame, so a turned layer is the same picture
/// turned. Where an edge runs through the pixel, each side has the part of it that it covers.
#[allow(clippy::too_many_arguments)]
pub(crate) fn paint_box(
    buf: &mut [u8],
    (width, height): (u32, u32),
    (x, y, w, h): (f32, f32, f32, f32),
    matrix: Option<&Transform>,
    kind: NodeKind,
    paint: &Paint,
    surface: &NodeSurface,
    image: Option<&str>,
    clip: Clip<'_>,
) {
    if w <= 0.0 || h <= 0.0 {
        return;
    }
    let to_local = match matrix {
        Some(matrix) => match matrix.inverse() {
            Some(inverse) => Some(inverse),
            None => return,
        },
        None => None,
    };
    let margin = ink_margin(surface).max(0.0);
    let ink = (x - margin, y - margin, w + 2.0 * margin, h + 2.0 * margin);
    let (bx, by, bw, bh) = matrix.map_or(ink, |m| m.rect_bbox(ink.0, ink.1, ink.2, ink.3));
    let (x0, y0, x1, y1) = clip.limit((
        bx.floor().max(0.0) as u32,
        by.floor().max(0.0) as u32,
        ((bx + bw).ceil().max(0.0) as u32).min(width),
        ((by + bh).ceil().max(0.0) as u32).min(height),
    ));
    if x1 <= x0 || y1 <= y0 {
        return;
    }

    let shape = BoxShape::of(kind, surface, (x, y, w, h));
    // Side of a canvas pixel in the upright frame.
    let unit = to_local.as_ref().map_or(1.0, Transform::length_scale);
    let body = shape.cover(unit);
    // Pixels of the upright frame a soft shadow may be asked for.
    let area = match &to_local {
        None => (x0 as i32, y0 as i32, x1 as i32, y1 as i32),
        Some(back) => {
            let part = back.rect_bbox(x0 as f32, y0 as f32, (x1 - x0) as f32, (y1 - y0) as f32);
            (
                part.0.max(ink.0).floor() as i32 - 1,
                part.1.max(ink.1).floor() as i32 - 1,
                (part.0 + part.2).min(ink.0 + ink.2).ceil() as i32 + 1,
                (part.1 + part.3).min(ink.1 + ink.3).ceil() as i32 + 1,
            )
        }
    };
    let (mut outer_shadows, mut inner_shadows) = (Vec::new(), Vec::new());
    // Which of the outer shadows are also drawn under the box (`paint.effects.2`).
    let mut behind = Vec::new();
    for shadow in surface.shadows.iter().flatten() {
        if !shadow.visible || shadow.color.a == 0 {
            continue;
        }
        let cast = |by: f32| {
            let cast = shape.grown(by).moved(shadow.offset_x, shadow.offset_y);
            let ink = ShadowInk::new(cast, shadow.blur, area, unit);
            (clip.ink(shadow.color), ink)
        };
        match shadow.kind.as_str() {
            "outer" => {
                behind.push(shadow.behind == Some(true));
                outer_shadows.push(cast(shadow.spread));
            }
            "inner" => inner_shadows.push(cast(-shadow.spread)),
            _ => {}
        }
    }
    let strokes: Vec<(StrokeColor, StrokeAlign, StrokeInk)> = surface
        .strokes
        .iter()
        .flatten()
        .filter_map(|stroke| {
            // The colour is asked for in the frame of the box, so its area is not scaled.
            let color = StrokeColor::of(stroke, surface, (x, y, w, h), 1.0, &clip)?;
            let size = (width, height);
            let mask = crate::surface_path::box_sides(&shape, matrix, stroke, size, clip)
                .or_else(|| crate::surface_path::box_dashes(&shape, matrix, stroke, size, clip));
            let ink = mask.map_or_else(|| StrokeInk::ring(shape, stroke, unit), StrokeInk::Masked);
            Some((color, stroke.align, ink))
        })
        .collect();

    let base = paint_rgba(paint);
    let picture = image.and_then(|id| {
        let adjust = surface.image_adjust.as_ref();
        LayerPicture::of(id, adjust, (x, y, w, h), to_local.is_none())
    });
    // The picture of the layer over the colours below it.
    let pictured = |under: Option<Rgba>, at: (f32, f32), pixel: (u32, u32)| match &picture {
        Some(picture) => Some(source_over(under.unwrap_or(NO_INK), picture.at(at, pixel))),
        None => under,
    };
    // `paint.on-content.1`: the fills of an image layer lie over its picture.
    let over = surface.on_content == Some(true) && picture.is_some();
    let even = even_fill(base, surface);
    let filled = |lx: f32, ly: f32| match even {
        Some(color) => color,
        None => {
            let (u, v) = ((lx - x) / w, (ly - y) / h);
            apply_fills(base, surface, u.clamp(0.0, 1.0), v.clamp(0.0, 1.0), (w, h))
        }
    };
    // What the box shows inside its edge and its strokes, where no other layer of it has ink.
    let under_box = behind.contains(&true);
    let flat = to_local.is_none()
        && !over
        && !under_box
        && inner_shadows.is_empty()
        && strokes
            .iter()
            .all(|(_, _, ink)| matches!(ink, StrokeInk::Ring { .. }));
    let holes = || {
        let inner = strokes.iter().filter_map(|(_, _, ink)| match ink {
            StrokeInk::Ring { inner, .. } => Some(inner),
            StrokeInk::Masked(_) => None,
        });
        std::iter::once(&body).chain(inner)
    };
    for py in y0..y1 {
        let cy = py as f32 + 0.5;
        let run = if flat {
            flat_run(holes(), &clip, cy, (x0, x1))
        } else {
            (x1, x1)
        };
        let at = |px: u32| ((py * width + px) * 4) as usize;
        if let Some(bytes) = picture
            .as_ref()
            .and_then(|picture| picture.opaque_run(py, run))
        {
            buf[at(run.0)..at(run.1)].copy_from_slice(bytes);
        } else if let (None, Some(color)) = (&picture, even) {
            if let Some(color) = color {
                blend_run(&mut buf[at(run.0)..at(run.1)], clip.ink(color));
            }
        } else {
            for px in run.0..run.1 {
                let cx = px as f32 + 0.5;
                if let Some(color) = pictured(filled(cx, cy), (cx, cy), (px, py)) {
                    blend_over(&mut buf[at(px)..at(px) + 4], clip.ink(color));
                }
            }
        }
        // The common card: around it is nothing but one soft shadow.
        let soft_row = match outer_shadows.as_slice() {
            [(color, ShadowInk::Soft(soft))] if to_local.is_none() && strokes.is_empty() => {
                soft.row(py as i32).map(|row| (*color, row))
            }
            _ => None,
        };
        for px in (x0..run.0).chain(run.1..x1) {
            let cx = px as f32 + 0.5;
            let let_through = clip.cover(cx, cy);
            if let_through <= 0.0 {
                continue;
            }
            let (lx, ly) = to_local.as_ref().map_or((cx, cy), |m| m.point(cx, cy));
            let cover = body.at(lx, ly);
            if cover <= 0.0
                && let Some((color, (first, row))) = soft_row
            {
                let covered = usize::try_from(px as i32 - first)
                    .ok()
                    .and_then(|col| row.get(col));
                if let Some(covered) = covered {
                    let ink = faded(faded(color, *covered), let_through);
                    blend_over(&mut buf[at(px)..at(px) + 4], ink);
                }
                continue;
            }
            let upright = to_local.is_none().then_some((px, py));
            let mut split = Split {
                inside: None,
                beside: None,
                cover,
            };
            if cover > 0.0 {
                let color = if over {
                    let (u, v) = (
                        ((lx - x) / w).clamp(0.0, 1.0),
                        ((ly - y) / h).clamp(0.0, 1.0),
                    );
                    apply_fills(pictured(base, (lx, ly), (px, py)), surface, u, v, (w, h))
                } else {
                    pictured(filled(lx, ly), (lx, ly), (px, py))
                };
                split.inside = color.map(|color| clip.ink(color));
                if under_box {
                    let mut shade = None;
                    for ((shadow, cast), _) in
                        outer_shadows.iter().zip(&behind).filter(|(_, b)| **b)
                    {
                        let covered = cast.at(lx, ly, upright);
                        if covered > 0.0 {
                            let under = shade.unwrap_or(NO_INK);
                            shade = Some(source_over(under, faded(*shadow, covered)));
                        }
                    }
                    if let Some(shade) = shade {
                        split.inside = Some(match split.inside {
                            Some(color) => source_over(shade, color),
                            None => shade,
                        });
                    }
                }
                for (shadow, hole) in &inner_shadows {
                    let covered = 1.0 - hole.at(lx, ly, upright);
                    if covered > 0.0 {
                        let under = split.inside.unwrap_or(NO_INK);
                        split.inside = Some(source_over(under, faded(*shadow, covered)));
                    }
                }
            }
            if cover < 1.0 {
                for (shadow, cast) in &outer_shadows {
                    let covered = cast.at(lx, ly, upright);
                    if covered > 0.0 {
                        let under = split.beside.unwrap_or(NO_INK);
                        split.beside = Some(source_over(under, faded(*shadow, covered)));
                    }
                }
            }
            for (stroke, align, ink) in &strokes {
                let covered = ink.at(&shape, unit, (lx, ly), (px, py));
                if covered > 0.0 {
                    split.stroke(stroke.at(lx, ly, &clip), covered, *align);
                }
            }
            blend_over(&mut buf[at(px)..at(px) + 4], split.join(let_through));
        }
    }
}

/// [`paint_box`] or the path painter for an upright box, as the unit tests call it.
#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub fn paint_into(
    buf: &mut [u8],
    width: u32,
    height: u32,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    kind: NodeKind,
    paint: &Paint,
    surface: &NodeSurface,
    clip: Option<Geometry>,
) {
    if w <= 0.0 || h <= 0.0 {
        return;
    }
    if crate::surface_path::has_path_geometry(surface) {
        crate::surface_path::paint_path(buf, width, height, x, y, w, h, paint, surface, clip);
        return;
    }
    let clip = Clip {
        rect: clip,
        ..Clip::default()
    };
    paint_box(
        buf,
        (width, height),
        (x, y, w, h),
        None,
        kind,
        paint,
        surface,
        None,
        clip,
    );
}

/// Fill stack at normalized node coordinates, painted over `color` (index 0 first).
pub(crate) fn apply_fills(
    mut color: Option<Rgba>,
    surface: &NodeSurface,
    u: f32,
    v: f32,
    size: (f32, f32),
) -> Option<Rgba> {
    let Some(fills) = &surface.fills else {
        return color;
    };
    for fill in fills {
        if !fill.visible || fill.opacity <= 0.0 {
            continue;
        }
        if !lh_core::surface::is_blend_mode(&fill.blend) {
            continue;
        }
        let src = paint_color(&fill.paint, surface.image_adjust.as_ref(), u, v, size);
        if let Some(mut src) = src {
            src.a = (f32::from(src.a) * fill.opacity).round().clamp(0.0, 255.0) as u8;
            color = lay_fill(color, src, &fill.blend);
        }
    }
    color
}

/// One fill over what the fills below it left.
///
/// multiply and screen keep what they always did: without a colour below they draw nothing, and the
/// colours below show through a see-through one. The newer modes follow the W3C order, as CSS does:
/// the opacity below says how much of the mixed colour is taken.
fn lay_fill(below: Option<Rgba>, src: Rgba, mode: &str) -> Option<Rgba> {
    if mode == "normal" {
        return Some(source_over(below.unwrap_or(NO_INK), src));
    }
    let kept = matches!(mode, "multiply" | "screen");
    let Some(dst) = below else {
        return (!kept).then_some(src);
    };
    let Some([r, g, b]) =
        lh_core::surface::blend_color(mode, [src.r, src.g, src.b], [dst.r, dst.g, dst.b])
    else {
        return Some(dst);
    };
    let share = if kept { 1.0 } else { f32::from(dst.a) / 255.0 };
    let mix = |from: u8, to: u8| {
        (f32::from(from) + (f32::from(to) - f32::from(from)) * share)
            .round()
            .clamp(0.0, 255.0) as u8
    };
    let mixed = Rgba {
        r: mix(src.r, r),
        g: mix(src.g, g),
        b: mix(src.b, b),
        a: src.a,
    };
    Some(source_over(dst, mixed))
}

/// Stripe colours of the "asset missing" and "asset cannot be decoded" placeholders (D06).
pub(crate) const MISSING_STRIPES: [Rgba; 2] = [
    Rgba {
        r: 226,
        g: 226,
        b: 226,
        a: 255,
    },
    Rgba {
        r: 190,
        g: 190,
        b: 190,
        a: 255,
    },
];
pub(crate) const UNDECODABLE_STRIPES: [Rgba; 2] = [
    Rgba {
        r: 250,
        g: 205,
        b: 205,
        a: 255,
    },
    Rgba {
        r: 214,
        g: 96,
        b: 96,
        a: 255,
    },
];
/// Width of one placeholder stripe, in canvas pixels.
const STRIPE_PX: f32 = 6.0;

pub(crate) fn placeholder(stripes: [Rgba; 2], u: f32, v: f32, size: (f32, f32)) -> Rgba {
    let band = ((u * size.0 + v * size.1) / STRIPE_PX).floor() as i64;
    stripes[band.rem_euclid(2) as usize]
}

/// Colour of an image fill at normalized node coordinates (`u`, `v`).
///
/// The registered asset is scaled into the node box by `scale` (mode, tile scale); a fill without
/// a stored mode is [`ImageScaleMode::Fill`]: cover the box, centred, keeping the aspect ratio. A
/// missing or undecodable asset paints a striped placeholder instead of a stand-in colour, so the
/// state is visible on the canvas.
fn image_fill_color(
    asset_ref: &str,
    adjust: Option<&ImageAdjust>,
    scale: (ImageScaleMode, Option<f32>),
    u: f32,
    v: f32,
    size: (f32, f32),
) -> Rgba {
    let bitmap = match assets::lookup(asset_ref) {
        Some(AssetState::Ready(bitmap)) => bitmap,
        Some(AssetState::Undecodable(_)) => return placeholder(UNDECODABLE_STRIPES, u, v, size),
        None => return placeholder(MISSING_STRIPES, u, v, size),
    };
    let texel = match picture::resampling() {
        Resampling::Smooth => sample_image(&bitmap, scale.0, scale.1, u, v, size),
        Resampling::Pixels => sample_image_at(&*bitmap, scale.0, scale.1, u, v, size, Tap::Nearest),
        Resampling::Sharp => sharp_fill(asset_ref, &bitmap, scale, (u, v), size),
    };
    match adjust {
        Some(adjust) => apply_image_adjust(texel, adjust),
        None => texel,
    }
}

/// Sample `bitmap` painted "cover" into a `size` box: scale by `max(w/iw, h/ih)`, centre, crop.
#[must_use]
#[allow(dead_code)]
pub(crate) fn sample_cover(bitmap: &Bitmap, u: f32, v: f32, size: (f32, f32)) -> Rgba {
    sample_image(bitmap, ImageScaleMode::Fill, None, u, v, size)
}

/// How one point of an image fill is read.
#[derive(Clone, Copy, PartialEq)]
enum Tap {
    /// Averaged over the texels a canvas pixel spans.
    Averaged,
    /// One bilinear sample, of a copy that already has the density of the canvas.
    Single,
    /// The nearest texel.
    Nearest,
}

/// The image brought to the size it is drawn at, sharply, and sampled once per pixel.
fn sharp_fill(
    asset_ref: &str,
    bitmap: &std::sync::Arc<Bitmap>,
    (mode, tile_scale): (ImageScaleMode, Option<f32>),
    (u, v): (f32, f32),
    size: (f32, f32),
) -> Rgba {
    let (iw, ih) = (bitmap.width as f32, bitmap.height as f32);
    let scale = match mode {
        ImageScaleMode::Fill => (size.0 / iw).max(size.1 / ih),
        ImageScaleMode::Fit => (size.0 / iw).min(size.1 / ih),
        ImageScaleMode::Crop | ImageScaleMode::Tile => tile_scale.unwrap_or(1.0),
    };
    let dense = (
        ((iw * scale).round() as u32).max(1),
        ((ih * scale).round() as u32).max(1),
    );
    let copy =
        (scale > 0.0 && scale.is_finite()).then(|| picture::sharp_copy(asset_ref, bitmap, dense));
    match copy {
        Some(copy) => {
            let width = copy.size().0 as f32;
            let tile = tile_scale.map(|_| scale * iw / width);
            let tile = tile.or_else(|| {
                matches!(mode, ImageScaleMode::Crop | ImageScaleMode::Tile).then(|| iw / width)
            });
            sample_image_at(&copy, mode, tile, u, v, size, Tap::Single)
        }
        None => sample_image(bitmap, mode, tile_scale, u, v, size),
    }
}

const CLEAR: Rgba = Rgba {
    r: 0,
    g: 0,
    b: 0,
    a: 0,
};

/// Sample `bitmap` painted into a `size` box with `mode`. `scale` below is node px per image px.
/// A canvas pixel that spans several texels is averaged over a small grid of taps; a tap that
/// lands outside the image (fit, crop) is transparent.
///
/// - `Fill`: `scale = max(w/iw, h/ih)`, centred, overflow cropped.
/// - `Fit`: `scale = min(w/iw, h/ih)`, centred, the rest transparent.
/// - `Crop`: natural size, centred, cropped to the box. A document has no `tile_scale` here; a view
///   that enlarges the page sets it.
/// - `Tile`: `scale = tile_scale` (default 1), repeated from the top-left corner of the box.
#[must_use]
pub(crate) fn sample_image(
    bitmap: &Bitmap,
    mode: ImageScaleMode,
    tile_scale: Option<f32>,
    u: f32,
    v: f32,
    size: (f32, f32),
) -> Rgba {
    sample_image_at(bitmap, mode, tile_scale, u, v, size, Tap::Averaged)
}

fn sample_image_at(
    bitmap: &impl Texels,
    mode: ImageScaleMode,
    tile_scale: Option<f32>,
    u: f32,
    v: f32,
    size: (f32, f32),
    tap: Tap,
) -> Rgba {
    let (w, h) = size;
    let (iw, ih) = (bitmap.size().0 as f32, bitmap.size().1 as f32);
    let scale = match mode {
        ImageScaleMode::Fill => (w / iw).max(h / ih),
        ImageScaleMode::Fit => (w / iw).min(h / ih),
        ImageScaleMode::Crop | ImageScaleMode::Tile => tile_scale.unwrap_or(1.0),
    };
    if scale <= 0.0 || !scale.is_finite() {
        return CLEAR;
    }
    // Image coordinates of the box's top-left corner.
    let (origin_x, origin_y) = match mode {
        ImageScaleMode::Tile => (0.0, 0.0),
        _ => ((iw - w / scale) / 2.0, (ih - h / scale) / 2.0),
    };
    let footprint = 1.0 / scale;
    let taps = match tap {
        Tap::Averaged => (footprint.ceil() as u32).clamp(1, 6),
        Tap::Single | Tap::Nearest => 1,
    };
    let one = |x: f32, y: f32| match tap {
        Tap::Nearest => bitmap.texel(x.floor() as i64, y.floor() as i64),
        _ => bitmap.sample_bilinear(x, y),
    };
    let mut sum = [0.0_f32; 4];
    let mut weight = 0.0_f32;
    for ty in 0..taps {
        for tx in 0..taps {
            let ox = (tx as f32 + 0.5) / taps as f32 - 0.5;
            let oy = (ty as f32 + 0.5) / taps as f32 - 0.5;
            let mut ix = origin_x + (u * w + ox) / scale;
            let mut iy = origin_y + (v * h + oy) / scale;
            let s = if mode == ImageScaleMode::Tile {
                ix = ix.rem_euclid(iw);
                iy = iy.rem_euclid(ih);
                if tap == Tap::Nearest {
                    one(ix, iy)
                } else {
                    sample_wrapped(bitmap, ix, iy)
                }
            } else if matches!(mode, ImageScaleMode::Fill)
                || ((0.0..iw).contains(&ix) && (0.0..ih).contains(&iy))
            {
                one(ix, iy)
            } else {
                [0.0, 0.0, 0.0, 0.0]
            };
            let a = s[3] / 255.0;
            weight += a;
            sum[0] += s[0] * a;
            sum[1] += s[1] * a;
            sum[2] += s[2] * a;
            sum[3] += s[3];
        }
    }
    let count = (taps * taps) as f32;
    if weight <= 0.0 {
        return CLEAR;
    }
    let channel = |c: f32| (c / weight).round().clamp(0.0, 255.0) as u8;
    Rgba {
        r: channel(sum[0]),
        g: channel(sum[1]),
        b: channel(sum[2]),
        a: (sum[3] / count).round().clamp(0.0, 255.0) as u8,
    }
}

/// Bilinear sample whose neighbours wrap around the image, so a tile seam shows no edge.
fn sample_wrapped(bitmap: &impl Texels, x: f32, y: f32) -> [f32; 4] {
    let (iw, ih) = (i64::from(bitmap.size().0), i64::from(bitmap.size().1));
    let fx = x - 0.5;
    let fy = y - 0.5;
    let (x0f, y0f) = (fx.floor(), fy.floor());
    let (tx, ty) = (fx - x0f, fy - y0f);
    let (x0, y0) = (x0f as i64, y0f as i64);
    let mut rgb = [0.0_f32; 3];
    let mut alpha = 0.0_f32;
    for (dx, dy, weight) in [
        (0, 0, (1.0 - tx) * (1.0 - ty)),
        (1, 0, tx * (1.0 - ty)),
        (0, 1, (1.0 - tx) * ty),
        (1, 1, tx * ty),
    ] {
        let texel = bitmap.texel((x0 + dx).rem_euclid(iw), (y0 + dy).rem_euclid(ih));
        let a = texel[3] / 255.0 * weight;
        alpha += a;
        for c in 0..3 {
            rgb[c] += texel[c] * a;
        }
    }
    if alpha <= 0.0 {
        return [0.0, 0.0, 0.0, 0.0];
    }
    [
        rgb[0] / alpha,
        rgb[1] / alpha,
        rgb[2] / alpha,
        alpha * 255.0,
    ]
}

pub(crate) fn paint_rgba(paint: &Paint) -> Option<Rgba> {
    match paint {
        Paint::Solid { r, g, b, a } if *a > 0 => Some(Rgba {
            r: *r,
            g: *g,
            b: *b,
            a: *a,
        }),
        _ => None,
    }
}

#[inline]
pub(crate) fn source_over(dst: Rgba, src: Rgba) -> Rgba {
    if src.a == 255 || (dst.a == 0 && src.a > 0) {
        return src;
    }
    let sa = f32::from(src.a) / 255.0;
    if dst.a == 255 {
        // The result is opaque, so the colours need no division by its alpha.
        let channel = |s: u8, d: u8| (f32::from(s) * sa + f32::from(d) * (1.0 - sa) + 0.5) as u8;
        return Rgba {
            r: channel(src.r, dst.r),
            g: channel(src.g, dst.g),
            b: channel(src.b, dst.b),
            a: 255,
        };
    }
    let da = f32::from(dst.a) / 255.0;
    let out_a = sa + da * (1.0 - sa);
    if out_a <= 0.0 {
        return Rgba {
            r: 0,
            g: 0,
            b: 0,
            a: 0,
        };
    }
    let channel = |s: u8, d: u8| -> u8 {
        let value = (f32::from(s) * sa + f32::from(d) * da * (1.0 - sa)) / out_a;
        value.round().clamp(0.0, 255.0) as u8
    };
    Rgba {
        r: channel(src.r, dst.r),
        g: channel(src.g, dst.g),
        b: channel(src.b, dst.b),
        a: (out_a * 255.0).round().clamp(0.0, 255.0) as u8,
    }
}

/// Mix `src` over one straight-alpha RGBA pixel.
#[inline]
/// Mix one colour over a run of whole pixels.
pub(crate) fn blend_run(pixels: &mut [u8], src: Rgba) {
    if src.a == 255 {
        let (pixels, _) = pixels.as_chunks_mut::<4>();
        pixels.fill([src.r, src.g, src.b, 255]);
    } else {
        for pixel in pixels.chunks_exact_mut(4) {
            blend_over(pixel, src);
        }
    }
}

pub(crate) fn blend_over(pixel: &mut [u8], src: Rgba) {
    if src.a == 0 {
        return;
    }
    let out = if src.a == 255 || pixel[3] == 0 {
        src
    } else {
        let dst = Rgba {
            r: pixel[0],
            g: pixel[1],
            b: pixel[2],
            a: pixel[3],
        };
        source_over(dst, src)
    };
    pixel.copy_from_slice(&[out.r, out.g, out.b, out.a]);
}

pub(crate) fn ellipse_contains(x: f32, y: f32, w: f32, h: f32, px: f32, py: f32) -> bool {
    let rx = w * 0.5;
    let ry = h * 0.5;
    if rx <= 0.0 || ry <= 0.0 {
        return false;
    }
    let nx = (px - (x + rx)) / rx;
    let ny = (py - (y + ry)) / ry;
    nx * nx + ny * ny <= 1.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use lh_core::surface::{
        CornerRadii, FillLayer, FillPaint, Gradient, GradientStop, ShadowEffect, StrokeLayer,
    };

    fn pixel(buf: &[u8], width: u32, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * width + x) * 4) as usize;
        [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]
    }

    #[test]
    fn a_sharp_image_fill_too_large_to_copy_is_still_sharp() {
        let edge = |x: u32| if x < 4 { 50 } else { 200 };
        let rgba: Vec<u8> = (0..64).flat_map(|i| [edge(i % 8), 0, 0, 255]).collect();
        crate::assets::register_rgba("fill-sharp-huge", 8, 8, rgba).unwrap();
        // 3000 x 3000 px is 36 MB: more than one copy may have.
        let size = (3000.0, 3000.0);
        let row = |resampling| {
            picture::with_resampling(resampling, || {
                (0..3000_u32)
                    .map(|x| {
                        let u = (x as f32 + 0.5) / size.0;
                        let fill = (ImageScaleMode::Fill, None);
                        image_fill_color("fill-sharp-huge", None, fill, u, 0.5, size).r
                    })
                    .collect::<Vec<u8>>()
            })
        };
        let (smooth, sharp) = (row(Resampling::Smooth), row(Resampling::Sharp));
        // The overshoot beside an edge is what makes it sharp.
        assert!(sharp.iter().any(|&red| red > 205) && sharp.iter().any(|&red| red < 45));
        assert!(smooth.iter().all(|&red| (50..=200).contains(&red)));
    }

    #[test]
    fn a_shadow_behind_shows_through_the_box() {
        let inside = |behind: Option<bool>, fill_alpha: u8| {
            let mut buf = vec![0_u8; 20 * 20 * 4];
            let surface = NodeSurface {
                shadows: Some(vec![ShadowEffect {
                    id: "s".into(),
                    kind: "outer".into(),
                    color: Rgba {
                        r: 200,
                        g: 0,
                        b: 0,
                        a: 255,
                    },
                    offset_x: 2.0,
                    offset_y: 2.0,
                    blur: 0.0,
                    spread: 0.0,
                    visible: true,
                    behind,
                    color_token: None,
                    color_opacity: None,
                }]),
                ..Default::default()
            };
            let paint = Paint::Solid {
                r: 0,
                g: 0,
                b: 200,
                a: fill_alpha,
            };
            paint_into(
                &mut buf,
                20,
                20,
                4.0,
                4.0,
                10.0,
                10.0,
                NodeKind::Rect,
                &paint,
                &surface,
                None,
            );
            (
                pixel(&buf, 20, 10, 10),
                pixel(&buf, 20, 5, 5),
                pixel(&buf, 20, 15, 10),
            )
        };
        let shadow = [200, 0, 0, 255];
        assert_eq!(inside(None, 0), ([0; 4], [0; 4], shadow));
        // The shadow is moved by 2, so the corner it left stays clear.
        assert_eq!(inside(Some(true), 0), (shadow, [0; 4], shadow));
        // A see-through fill lies over it; an opaque one hides it.
        let half = inside(Some(true), 128).0;
        assert_eq!(half, [100, 0, 100, 255]);
        assert_eq!(inside(Some(true), 255).0, [0, 0, 200, 255]);
    }

    #[test]
    fn ed33_clamped_corners_leave_the_outer_pixel_empty() {
        let mut buf = vec![0_u8; 100 * 40 * 4];
        let surface = NodeSurface {
            corners: Some(CornerRadii {
                radii: [80.0, 80.0, 80.0, 80.0],
                smooth: 0.0,
                proportion_lock: false,
            }),
            ..Default::default()
        };
        paint_into(
            &mut buf,
            100,
            40,
            0.0,
            0.0,
            100.0,
            40.0,
            NodeKind::Rect,
            &Paint::Solid {
                r: 10,
                g: 20,
                b: 30,
                a: 255,
            },
            &surface,
            None,
        );
        assert_eq!(pixel(&buf, 100, 0, 0), [0, 0, 0, 0]);
        assert_eq!(pixel(&buf, 100, 50, 20), [10, 20, 30, 255]);
    }

    const D59_BUF: u32 = 120;

    fn paint_rounded(smooth: f32) -> Vec<u8> {
        let mut buf = vec![0_u8; (D59_BUF * D59_BUF * 4) as usize];
        let surface = NodeSurface {
            corners: Some(CornerRadii {
                radii: [24.0; 4],
                smooth,
                proportion_lock: false,
            }),
            ..Default::default()
        };
        // 100x100 box inset by 10px so a leak outside the bounds would be visible.
        paint_into(
            &mut buf,
            D59_BUF,
            D59_BUF,
            10.0,
            10.0,
            100.0,
            100.0,
            NodeKind::Rect,
            &Paint::Solid {
                r: 10,
                g: 20,
                b: 30,
                a: 255,
            },
            &surface,
            None,
        );
        buf
    }

    #[test]
    fn d59_smooth_corners_cut_more_at_the_diagonal_and_stay_inside_the_box() {
        let round = paint_rounded(0.0);
        let smooth = paint_rounded(1.0);
        assert_ne!(round, smooth, "smooth 1 must change the picture");
        let filled = |buf: &[u8], x: u32, y: u32| pixel(buf, D59_BUF, x, y)[3] != 0;
        let (mut lost, mut gained) = (0, 0);
        for y in 0..D59_BUF {
            for x in 0..D59_BUF {
                match (filled(&round, x, y), filled(&smooth, x, y)) {
                    (true, false) => lost += 1,
                    (false, true) => gained += 1,
                    _ => {}
                }
                // Never paint outside the 100x100 box.
                if !(10..110).contains(&x) || !(10..110).contains(&y) {
                    assert_eq!(pixel(&smooth, D59_BUF, x, y), [0, 0, 0, 0]);
                }
            }
        }
        // Diagonal pixel 7.5px in from the corner: past the circular arc's edge (7.0px), so mostly
        // filled; short of the squircle's edge (7.6px), so mostly cut.
        let alpha = |buf: &[u8]| pixel(buf, D59_BUF, 17, 17)[3];
        assert!(alpha(&round) > 200, "{}", alpha(&round));
        assert!(alpha(&smooth) < 110, "{}", alpha(&smooth));
        assert!(lost > 0, "smooth must remove corner pixels");
        assert!(
            lost > gained,
            "smooth must cut, not grow: lost {lost}, gained {gained}"
        );
        // Edge midpoints and the centre stay solid.
        assert_eq!(pixel(&smooth, D59_BUF, 60, 10), [10, 20, 30, 255]);
        assert_eq!(pixel(&smooth, D59_BUF, 10, 60), [10, 20, 30, 255]);
        assert_eq!(pixel(&smooth, D59_BUF, 60, 60), [10, 20, 30, 255]);
    }

    #[test]
    fn d59_smooth_zero_is_the_plain_rounded_corner() {
        let plain = paint_rounded(0.0);
        let corner = |x: f32, y: f32| {
            lh_core::surface::rounded_rect_contains(10.0, 10.0, 100.0, 100.0, [24.0; 4], x, y)
        };
        for y in 0..D59_BUF {
            for x in 0..D59_BUF {
                let inside = (0..256)
                    .filter(|i| {
                        let (i, j) = ((i % 16) as f32 + 0.5, (i / 16) as f32 + 0.5);
                        corner(x as f32 + i / 16.0, y as f32 + j / 16.0)
                    })
                    .count() as f32;
                let found = pixel(&plain, D59_BUF, x, y);
                assert!(
                    (f32::from(found[3]) - inside / 256.0 * 255.0).abs() < 12.0,
                    "pixel {x},{y}: {found:?} with {inside}/256 inside"
                );
                if found[3] > 0 {
                    assert_eq!(found[..3], [10, 20, 30]);
                }
            }
        }
    }

    #[test]
    fn d59_more_smoothing_never_adds_ink() {
        let ink = |s: f32| -> u32 { paint_rounded(s).chunks(4).map(|p| u32::from(p[3])).sum() };
        let (a, b, c) = (ink(0.0), ink(0.5), ink(1.0));
        assert!(a > b && b > c, "{a} > {b} > {c}");
    }

    #[test]
    fn ed21_linear_gradient_center_and_edge_samples() {
        let mut buf = vec![0_u8; 4 * 2 * 4];
        let surface = NodeSurface {
            fills: Some(vec![FillLayer {
                id: "g".into(),
                visible: true,
                opacity: 1.0,
                blend: "normal".into(),
                paint: FillPaint::Gradient {
                    gradient: Gradient::Linear {
                        x0: 0.0,
                        y0: 0.5,
                        x1: 1.0,
                        y1: 0.5,
                        stops: vec![
                            GradientStop {
                                id: "a".into(),
                                offset: 0.0,
                                color: Rgba {
                                    r: 255,
                                    g: 0,
                                    b: 0,
                                    a: 255,
                                },
                                color_token: None,
                                color_opacity: None,
                            },
                            GradientStop {
                                id: "b".into(),
                                offset: 0.5,
                                color: Rgba {
                                    r: 0,
                                    g: 255,
                                    b: 0,
                                    a: 255,
                                },
                                color_token: None,
                                color_opacity: None,
                            },
                            GradientStop {
                                id: "c".into(),
                                offset: 1.0,
                                color: Rgba {
                                    r: 0,
                                    g: 0,
                                    b: 255,
                                    a: 255,
                                },
                                color_token: None,
                                color_opacity: None,
                            },
                        ],
                    },
                },
            }]),
            ..Default::default()
        };
        paint_into(
            &mut buf,
            4,
            2,
            0.0,
            0.0,
            4.0,
            2.0,
            NodeKind::Rect,
            &Paint::None,
            &surface,
            None,
        );
        let left = pixel(&buf, 4, 0, 0);
        let right = pixel(&buf, 4, 3, 0);
        assert!(left[0] > left[2], "left {left:?}");
        assert!(right[2] > right[0], "right {right:?}");
    }

    #[test]
    fn a_fill_mixes_with_the_fills_below_by_every_mode() {
        let (below, above) = ([40_u8, 160, 220], [230_u8, 25, 100]);
        let fill = |id: &str, [r, g, b]: [u8; 3], blend: &str| FillLayer {
            id: id.into(),
            visible: true,
            opacity: 1.0,
            blend: blend.into(),
            paint: FillPaint::Solid {
                color: lh_core::surface::Rgba { r, g, b, a: 255 },
                color_token: None,
                color_opacity: None,
            },
        };
        let stacked = |fills: Vec<FillLayer>| {
            let surface = NodeSurface {
                fills: Some(fills),
                ..NodeSurface::default()
            };
            apply_fills(None, &surface, 0.5, 0.5, (1.0, 1.0)).map(|c| [c.r, c.g, c.b, c.a])
        };
        for mode in lh_core::surface::BLEND_MODES {
            let mixed = lh_core::surface::blend_color(mode, above, below).unwrap();
            assert_eq!(
                stacked(vec![fill("a", below, "normal"), fill("b", above, mode)]),
                Some([mixed[0], mixed[1], mixed[2], 255]),
                "{mode}"
            );
            // Over nothing, multiply and screen draw nothing as they always did; the newer modes
            // draw the fill as it is, as CSS does.
            let alone = stacked(vec![fill("b", above, mode)]);
            let kept = !matches!(mode, "multiply" | "screen");
            assert_eq!(
                alone,
                kept.then_some([above[0], above[1], above[2], 255]),
                "{mode} alone"
            );
        }
    }

    #[test]
    fn ed25_outer_shadow_is_outside_and_inner_shadow_stays_inside() {
        let mut buf = vec![0_u8; 20 * 10 * 4];
        let surface = NodeSurface {
            shadows: Some(vec![
                ShadowEffect {
                    behind: None,
                    id: "out".into(),
                    visible: true,
                    kind: "outer".into(),
                    blur: 0.0,
                    spread: 0.0,
                    offset_x: 6.0,
                    offset_y: 0.0,
                    color: Rgba {
                        r: 1,
                        g: 2,
                        b: 3,
                        a: 255,
                    },
                    color_token: None,
                    color_opacity: None,
                },
                ShadowEffect {
                    behind: None,
                    id: "in".into(),
                    visible: true,
                    kind: "inner".into(),
                    blur: 0.0,
                    spread: 2.0,
                    offset_x: 0.0,
                    offset_y: 0.0,
                    color: Rgba {
                        r: 9,
                        g: 9,
                        b: 9,
                        a: 255,
                    },
                    color_token: None,
                    color_opacity: None,
                },
            ]),
            ..Default::default()
        };
        paint_into(
            &mut buf,
            20,
            10,
            0.0,
            0.0,
            10.0,
            10.0,
            NodeKind::Rect,
            &Paint::Solid {
                r: 255,
                g: 255,
                b: 255,
                a: 255,
            },
            &surface,
            None,
        );
        assert_eq!(pixel(&buf, 20, 12, 5)[0], 1);
        assert_eq!(pixel(&buf, 20, 1, 5)[0], 9);
        assert_eq!(pixel(&buf, 20, 12, 5)[0] == 9, false);
    }

    #[test]
    fn ed23_inner_and_outer_strokes_cover_opposite_sides() {
        let mut buf = vec![0_u8; 12 * 12 * 4];
        let stroke = |id: &str, align: StrokeAlign, color: Rgba| StrokeLayer {
            id: id.into(),
            visible: true,
            thickness: 4.0,
            align,
            cap: "butt".into(),
            join: "miter".into(),
            dash: vec![],
            color,
            dash_fit: None,
            start_head: None,
            end_head: None,
            paint: None,
            sides: None,
            color_token: None,
            color_opacity: None,
            width_token: None,
        };
        let surface = NodeSurface {
            strokes: Some(vec![
                stroke(
                    "inner",
                    StrokeAlign::Inner,
                    Rgba {
                        r: 0,
                        g: 0,
                        b: 255,
                        a: 255,
                    },
                ),
                stroke(
                    "outer",
                    StrokeAlign::Outer,
                    Rgba {
                        r: 255,
                        g: 0,
                        b: 0,
                        a: 255,
                    },
                ),
            ]),
            ..Default::default()
        };
        paint_into(
            &mut buf,
            12,
            12,
            2.0,
            2.0,
            8.0,
            8.0,
            NodeKind::Rect,
            &Paint::Solid {
                r: 0,
                g: 255,
                b: 0,
                a: 255,
            },
            &surface,
            None,
        );
        assert_eq!(pixel(&buf, 12, 1, 6)[0], 255);
        assert_eq!(pixel(&buf, 12, 3, 6)[2], 255);
    }
}

/// D06: image fills paint the decoded pixels of the registered asset.
#[cfg(test)]
mod d06_image_fill_tests {
    use super::*;
    use lh_core::surface::{FillLayer, FillPaint};

    fn pixel(buf: &[u8], width: u32, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * width + x) * 4) as usize;
        [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]
    }

    /// 4x4 test image: texel (x, y) is `[x*60+20, y*60+20, 200, 255]`.
    fn grid_rgba() -> Vec<u8> {
        let mut out = Vec::new();
        for y in 0..4_u8 {
            for x in 0..4_u8 {
                out.extend_from_slice(&[x * 60 + 20, y * 60 + 20, 200, 255]);
            }
        }
        out
    }

    fn arr(c: Rgba) -> [u8; 4] {
        [c.r, c.g, c.b, c.a]
    }

    fn texel(x: u8, y: u8) -> [u8; 4] {
        [x * 60 + 20, y * 60 + 20, 200, 255]
    }

    fn close(got: [u8; 4], want: [u8; 4], tol: i32) {
        for c in 0..4 {
            assert!(
                (i32::from(got[c]) - i32::from(want[c])).abs() <= tol,
                "got {got:?} want {want:?} (tol {tol})"
            );
        }
    }

    fn surface(asset: &str, opacity: f32, adjust: Option<ImageAdjust>) -> NodeSurface {
        NodeSurface {
            fills: Some(vec![FillLayer {
                id: "img".into(),
                visible: true,
                opacity,
                blend: "normal".into(),
                paint: FillPaint::Image {
                    asset_ref: asset.into(),
                    status: "ok".into(),
                    repair_ref: None,
                    scale_mode: None,
                    tile_scale: None,
                },
            }]),
            image_adjust: adjust,
            ..Default::default()
        }
    }

    fn paint_rect(
        buf: &mut [u8],
        width: u32,
        height: u32,
        rect: (f32, f32, f32, f32),
        surface: &NodeSurface,
    ) {
        paint_into(
            buf,
            width,
            height,
            rect.0,
            rect.1,
            rect.2,
            rect.3,
            NodeKind::Rect,
            &Paint::Solid {
                r: 0,
                g: 0,
                b: 0,
                a: 0,
            },
            surface,
            None,
        );
    }

    fn register_grid(id: &str) {
        assets::register_rgba(id, 4, 4, grid_rgba()).unwrap();
    }

    #[test]
    fn one_to_one_box_shows_every_texel_at_its_canvas_position() {
        register_grid("d06-grid-1to1");
        let mut buf = vec![0_u8; 4 * 4 * 4];
        paint_rect(
            &mut buf,
            4,
            4,
            (0.0, 0.0, 4.0, 4.0),
            &surface("d06-grid-1to1", 1.0, None),
        );
        for y in 0..4_u8 {
            for x in 0..4_u8 {
                assert_eq!(
                    pixel(&buf, 4, u32::from(x), u32::from(y)),
                    texel(x, y),
                    "texel {x},{y}"
                );
            }
        }
    }

    #[test]
    fn square_box_scales_the_image_and_keeps_quadrants_in_place() {
        register_grid("d06-grid-square");
        let mut buf = vec![0_u8; 80 * 80 * 4];
        paint_rect(
            &mut buf,
            80,
            80,
            (0.0, 0.0, 80.0, 80.0),
            &surface("d06-grid-square", 1.0, None),
        );
        // 80 px box, 20 px per texel: probe the middle of each texel.
        for ty in 0..4_u8 {
            for tx in 0..4_u8 {
                let got = pixel(&buf, 80, u32::from(tx) * 20 + 10, u32::from(ty) * 20 + 10);
                close(got, texel(tx, ty), 4);
            }
        }
    }

    #[test]
    fn wide_box_covers_and_crops_top_and_bottom() {
        register_grid("d06-grid-wide");
        // 80x40: scale 20 px/texel, image 80x80, rows 0 and 3 are cropped away.
        let mut buf = vec![0_u8; 80 * 40 * 4];
        paint_rect(
            &mut buf,
            80,
            40,
            (0.0, 0.0, 80.0, 40.0),
            &surface("d06-grid-wide", 1.0, None),
        );
        close(pixel(&buf, 80, 10, 10), texel(0, 1), 4);
        close(pixel(&buf, 80, 70, 10), texel(3, 1), 4);
        close(pixel(&buf, 80, 10, 30), texel(0, 2), 4);
        close(pixel(&buf, 80, 70, 30), texel(3, 2), 4);
    }

    #[test]
    fn tall_box_covers_and_crops_left_and_right() {
        register_grid("d06-grid-tall");
        let mut buf = vec![0_u8; 40 * 80 * 4];
        paint_rect(
            &mut buf,
            40,
            80,
            (0.0, 0.0, 40.0, 80.0),
            &surface("d06-grid-tall", 1.0, None),
        );
        close(pixel(&buf, 40, 10, 10), texel(1, 0), 4);
        close(pixel(&buf, 40, 30, 10), texel(2, 0), 4);
        close(pixel(&buf, 40, 10, 70), texel(1, 3), 4);
        close(pixel(&buf, 40, 30, 70), texel(2, 3), 4);
    }

    #[test]
    fn box_offset_inside_a_larger_canvas_moves_the_pixels_with_it() {
        register_grid("d06-grid-offset");
        let mut buf = vec![0_u8; 60 * 50 * 4];
        paint_rect(
            &mut buf,
            60,
            50,
            (12.0, 7.0, 40.0, 40.0),
            &surface("d06-grid-offset", 1.0, None),
        );
        assert_eq!(pixel(&buf, 60, 11, 20), [0, 0, 0, 0]);
        assert_eq!(pixel(&buf, 60, 30, 6), [0, 0, 0, 0]);
        close(pixel(&buf, 60, 12 + 5, 7 + 5), texel(0, 0), 4);
        close(pixel(&buf, 60, 12 + 35, 7 + 5), texel(3, 0), 4);
        close(pixel(&buf, 60, 12 + 5, 7 + 35), texel(0, 3), 4);
        close(pixel(&buf, 60, 12 + 35, 7 + 35), texel(3, 3), 4);
    }

    #[test]
    fn adjustment_changes_the_decoded_pixels_and_keeps_alpha() {
        register_grid("d06-grid-adjust");
        let adjust = ImageAdjust {
            exposure: 1.0,
            saturation: 0.0,
            contrast: 0.0,
            decode: "ok".into(),
            last_good: None,
        };
        let mut plain = vec![0_u8; 4 * 4 * 4];
        let mut adjusted = vec![0_u8; 4 * 4 * 4];
        paint_rect(
            &mut plain,
            4,
            4,
            (0.0, 0.0, 4.0, 4.0),
            &surface("d06-grid-adjust", 1.0, None),
        );
        paint_rect(
            &mut adjusted,
            4,
            4,
            (0.0, 0.0, 4.0, 4.0),
            &surface("d06-grid-adjust", 1.0, Some(adjust)),
        );
        assert_ne!(plain, adjusted);
        // +1 EV doubles each channel; texel (1,0) = [80, 20, 200] -> [160, 40, 255].
        assert_eq!(pixel(&adjusted, 4, 1, 0), [160, 40, 255, 255]);
        assert_eq!(pixel(&plain, 4, 1, 0), [80, 20, 200, 255]);
    }

    #[test]
    fn fill_opacity_scales_the_alpha_of_the_image() {
        register_grid("d06-grid-opacity");
        let mut buf = vec![0_u8; 4 * 4 * 4];
        paint_rect(
            &mut buf,
            4,
            4,
            (0.0, 0.0, 4.0, 4.0),
            &surface("d06-grid-opacity", 0.5, None),
        );
        assert_eq!(pixel(&buf, 4, 0, 0)[3], 128);
    }

    #[test]
    fn large_image_in_a_small_box_averages_texels() {
        // 8x8 black/white checkerboard of 1 texel squares into a 2x2 box: every pixel is grey.
        let mut rgba = Vec::new();
        for y in 0..8_u32 {
            for x in 0..8_u32 {
                let v = if (x + y) % 2 == 0 { 255 } else { 0 };
                rgba.extend_from_slice(&[v, v, v, 255]);
            }
        }
        assets::register_rgba("d06-checker", 8, 8, rgba).unwrap();
        let mut buf = vec![0_u8; 2 * 2 * 4];
        paint_rect(
            &mut buf,
            2,
            2,
            (0.0, 0.0, 2.0, 2.0),
            &surface("d06-checker", 1.0, None),
        );
        for (x, y) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
            let p = pixel(&buf, 2, x, y);
            assert!((100..=156).contains(&p[0]), "not averaged: {p:?}");
        }
    }

    #[test]
    fn missing_asset_paints_visible_stripes_not_a_flat_colour() {
        let mut buf = vec![0_u8; 40 * 40 * 4];
        paint_rect(
            &mut buf,
            40,
            40,
            (0.0, 0.0, 40.0, 40.0),
            &surface("d06-never-registered", 1.0, None),
        );
        let first = pixel(&buf, 40, 0, 0);
        assert_eq!(first[3], 255);
        let colours: std::collections::HashSet<[u8; 4]> = (0..40)
            .flat_map(|y| (0..40).map(move |x| (x, y)))
            .map(|(x, y)| pixel(&buf, 40, x, y))
            .collect();
        assert_eq!(colours.len(), 2, "stripes use exactly two colours");
        assert!(
            colours.contains(&arr(MISSING_STRIPES[0]))
                && colours.contains(&arr(MISSING_STRIPES[1]))
        );
    }

    #[test]
    fn undecodable_asset_paints_the_error_stripes() {
        assert!(assets::register_encoded("d06-garbage", b"definitely not an image").is_err());
        let mut buf = vec![0_u8; 40 * 40 * 4];
        paint_rect(
            &mut buf,
            40,
            40,
            (0.0, 0.0, 40.0, 40.0),
            &surface("d06-garbage", 1.0, None),
        );
        let colours: std::collections::HashSet<[u8; 4]> = (0..40)
            .flat_map(|y| (0..40).map(move |x| (x, y)))
            .map(|(x, y)| pixel(&buf, 40, x, y))
            .collect();
        assert!(
            colours.contains(&arr(UNDECODABLE_STRIPES[0]))
                && colours.contains(&arr(UNDECODABLE_STRIPES[1]))
        );
        assert!(!colours.contains(&arr(MISSING_STRIPES[0])));
    }

    #[test]
    fn encoded_png_is_decoded_with_its_real_pixels() {
        let img = image::RgbaImage::from_raw(
            2,
            2,
            vec![
                255, 0, 0, 255, 0, 255, 0, 255, //
                0, 0, 255, 255, 255, 255, 0, 255,
            ],
        )
        .unwrap();
        let mut png = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        assert_eq!(assets::register_encoded("d06-png-2x2", &png), Ok((2, 2)));
        let mut buf = vec![0_u8; 40 * 40 * 4];
        paint_rect(
            &mut buf,
            40,
            40,
            (0.0, 0.0, 40.0, 40.0),
            &surface("d06-png-2x2", 1.0, None),
        );
        close(pixel(&buf, 40, 5, 5), [255, 0, 0, 255], 4);
        close(pixel(&buf, 40, 35, 5), [0, 255, 0, 255], 4);
        close(pixel(&buf, 40, 5, 35), [0, 0, 255, 255], 4);
        close(pixel(&buf, 40, 35, 35), [255, 255, 0, 255], 4);
    }

    #[test]
    fn the_old_hash_colour_is_gone() {
        // `test-red` used to paint pure red regardless of any bytes.
        let mut buf = vec![0_u8; 8 * 8 * 4];
        paint_rect(
            &mut buf,
            8,
            8,
            (0.0, 0.0, 8.0, 8.0),
            &surface("test-red", 1.0, None),
        );
        assert_ne!(pixel(&buf, 8, 4, 4), [255, 0, 0, 255]);
    }
}

#[cfg(test)]
mod scale_mode_tests {
    //! Image fill scale modes: fill (the historical default), fit, crop and tile.
    use super::*;
    use lh_core::surface::{FillLayer, FillPaint};

    /// 4x4 test image: texel (x, y) is `[x*60+20, y*60+20, 200, 255]`.
    fn grid_rgba() -> Vec<u8> {
        let mut out = Vec::new();
        for y in 0..4_u8 {
            for x in 0..4_u8 {
                out.extend_from_slice(&[x * 60 + 20, y * 60 + 20, 200, 255]);
            }
        }
        out
    }

    fn texel(x: u8, y: u8) -> [u8; 4] {
        [x * 60 + 20, y * 60 + 20, 200, 255]
    }

    fn pixel(buf: &[u8], width: u32, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * width + x) * 4) as usize;
        [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]
    }

    fn close(got: [u8; 4], want: [u8; 4], what: &str) {
        for c in 0..4 {
            assert!(
                (i32::from(got[c]) - i32::from(want[c])).abs() <= 4,
                "{what}: got {got:?} want {want:?}"
            );
        }
    }

    fn paint(
        asset: &str,
        mode: Option<ImageScaleMode>,
        tile_scale: Option<f32>,
        w: u32,
        h: u32,
    ) -> Vec<u8> {
        assets::register_rgba(asset, 4, 4, grid_rgba()).unwrap();
        let surface = NodeSurface {
            fills: Some(vec![FillLayer {
                id: "img".into(),
                visible: true,
                opacity: 1.0,
                blend: "normal".into(),
                paint: FillPaint::Image {
                    asset_ref: asset.into(),
                    status: "ok".into(),
                    repair_ref: None,
                    scale_mode: mode,
                    tile_scale,
                },
            }]),
            ..Default::default()
        };
        let mut buf = vec![0_u8; (w * h * 4) as usize];
        paint_into(
            &mut buf,
            w,
            h,
            0.0,
            0.0,
            w as f32,
            h as f32,
            NodeKind::Rect,
            &Paint::Solid {
                r: 0,
                g: 0,
                b: 0,
                a: 0,
            },
            &surface,
            None,
        );
        buf
    }

    #[test]
    fn an_explicit_fill_mode_paints_exactly_what_an_absent_mode_always_painted() {
        let absent = paint("sm-fill-a", None, None, 80, 40);
        let fill = paint("sm-fill-b", Some(ImageScaleMode::Fill), None, 80, 40);
        assert_eq!(absent, fill);
        // The historical behaviour: cover, centred, rows 0 and 3 cropped away on a wide box.
        close(pixel(&absent, 80, 10, 10), texel(0, 1), "cover top-left");
        close(
            pixel(&absent, 80, 70, 30),
            texel(3, 2),
            "cover bottom-right",
        );
    }

    #[test]
    fn fit_shows_the_whole_image_centred_and_leaves_the_rest_empty() {
        // 80x40 box, 4x4 image: 10 px per texel, image at x 20..60.
        let buf = paint("sm-fit", Some(ImageScaleMode::Fit), None, 80, 40);
        close(pixel(&buf, 80, 25, 5), texel(0, 0), "fit top-left texel");
        close(
            pixel(&buf, 80, 55, 35),
            texel(3, 3),
            "fit bottom-right texel",
        );
        close(pixel(&buf, 80, 35, 15), texel(1, 1), "fit inner texel");
        assert_eq!(pixel(&buf, 80, 5, 20)[3], 0, "left of the image is empty");
        assert_eq!(pixel(&buf, 80, 75, 20)[3], 0, "right of the image is empty");
    }

    #[test]
    fn crop_draws_the_natural_size_centred_and_clipped() {
        // 80x40 box, image 4x4 at 1:1 occupying x 38..42, y 18..22.
        let buf = paint("sm-crop", Some(ImageScaleMode::Crop), None, 80, 40);
        close(pixel(&buf, 80, 38, 18), texel(0, 0), "crop first texel");
        close(pixel(&buf, 80, 41, 21), texel(3, 3), "crop last texel");
        close(pixel(&buf, 80, 39, 19), texel(1, 1), "crop inner texel");
        assert_eq!(pixel(&buf, 80, 10, 10)[3], 0, "outside the image is empty");
        assert_eq!(
            pixel(&buf, 80, 42, 21)[3],
            0,
            "just past the image is empty"
        );
    }

    #[test]
    fn crop_clips_an_image_larger_than_the_box() {
        // 2x2 box over the 4x4 image at 1:1: the centre 2x2 texels (1..3).
        let buf = paint("sm-crop-small", Some(ImageScaleMode::Crop), None, 2, 2);
        close(pixel(&buf, 2, 0, 0), texel(1, 1), "crop clipped");
        close(pixel(&buf, 2, 1, 1), texel(2, 2), "crop clipped");
    }

    #[test]
    fn tile_repeats_at_natural_size_from_the_top_left() {
        let buf = paint("sm-tile-1", Some(ImageScaleMode::Tile), None, 20, 12);
        for (x, y) in [(0_u32, 0_u32), (5, 6), (9, 10), (17, 3)] {
            close(
                pixel(&buf, 20, x, y),
                texel((x % 4) as u8, (y % 4) as u8),
                "tile 1x",
            );
        }
    }

    #[test]
    fn tile_scale_enlarges_each_repeat() {
        // tile_scale 10: one tile is 40x40, one texel 10x10; 80x40 box shows two tiles.
        let buf = paint("sm-tile-10", Some(ImageScaleMode::Tile), Some(10.0), 80, 40);
        close(pixel(&buf, 80, 5, 5), texel(0, 0), "first tile");
        close(
            pixel(&buf, 80, 15, 5),
            texel(1, 0),
            "first tile, second texel",
        );
        close(pixel(&buf, 80, 45, 5), texel(0, 0), "second tile restarts");
        close(pixel(&buf, 80, 55, 25), texel(1, 2), "second tile inner");
    }

    #[test]
    fn modes_differ_from_each_other() {
        let fill = paint("sm-diff-fill", None, None, 80, 40);
        let fit = paint("sm-diff-fit", Some(ImageScaleMode::Fit), None, 80, 40);
        let crop = paint("sm-diff-crop", Some(ImageScaleMode::Crop), None, 80, 40);
        let tile = paint(
            "sm-diff-tile",
            Some(ImageScaleMode::Tile),
            Some(10.0),
            80,
            40,
        );
        for (a, b) in [
            (&fill, &fit),
            (&fill, &crop),
            (&fill, &tile),
            (&fit, &crop),
            (&fit, &tile),
            (&crop, &tile),
        ] {
            assert_ne!(a, b);
        }
    }
}
