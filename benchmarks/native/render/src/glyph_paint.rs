//! Fills and strokes drawn on the letters of a text (`paint.on-content.1`). The letters are a
//! coverage mask: fills paint it over the colour of the text, strokes follow the outlines of the
//! glyphs, inside them, outside them or half and half.

use crate::Transform;
use crate::box_shape::{BoxShape, Clip, blur_reach};
use crate::coverage::{Mask, bounds};
use crate::surface_paint::{
    NO_INK, Split, StrokeColor, apply_fills, blend_over, faded, outside, paint_rgba, source_over,
};
use crate::surface_path::{MITER_LIMIT, outline_pieces, pixel_range};
use lh_core::surface::{NodeSurface, Rgba, ShadowEffect, StrokeAlign};
use lh_core::{Geometry, NodeKind, Paint};

/// The letters of one layer, in the coordinates of the page before `matrix` takes them to the
/// canvas.
pub(crate) struct Letters<'a> {
    /// The letters the fills paint: those in the colour of the layer.
    pub fill: &'a [Vec<(f32, f32)>],
    /// Every letter, which the strokes go around.
    pub outline: &'a [Vec<(f32, f32)>],
    /// The box of the layer, which the paint is laid over.
    pub rect: &'a Geometry,
    /// The box the letters are cut to.
    pub cut: &'a Geometry,
    pub matrix: Option<&'a Transform>,
    /// Draw the shadows without the letters.
    pub shadows_only: bool,
}

/// Paint the letters as `surface` has them, with their shadows, and mix the result over the buffer.
pub(crate) fn paint_letters(
    buf: &mut [u8],
    size: (u32, u32),
    letters: &Letters<'_>,
    paint: &Paint,
    surface: &NodeSurface,
    clip: Clip<'_>,
) {
    let shadows: Vec<&ShadowEffect> = surface
        .shadows
        .iter()
        .flatten()
        .filter(|shadow| shadow.visible && shadow.color.a > 0)
        .collect();
    if shadows.is_empty() {
        if letters.shadows_only {
            return;
        }
        ink_letters(buf, size, letters, paint, surface, clip);
    } else {
        shadowed_letters(buf, size, letters, paint, surface, &shadows, clip);
    }
}

/// The letters and their shadows (`paint.on-content.2`). The letters are painted beside the buffer,
/// with room for what of them lies off it: once as they look, and once with every colour opaque,
/// which is the shape that casts the shadows. A drop shadow lies under the letters, an inner shadow
/// on them.
#[allow(clippy::too_many_arguments)]
fn shadowed_letters(
    buf: &mut [u8],
    (width, height): (u32, u32),
    letters: &Letters<'_>,
    paint: &Paint,
    surface: &NodeSurface,
    shadows: &[&ShadowEffect],
    clip: Clip<'_>,
) {
    let matrix = letters.matrix.copied().unwrap_or_else(Transform::identity);
    let scale = matrix.length_scale();
    // Where the offset of a shadow takes a point of the canvas: it turns with the layer.
    let origin = matrix.point(0.0, 0.0);
    let offset = |shadow: &ShadowEffect| {
        let to = matrix.point(shadow.offset_x, shadow.offset_y);
        (to.0 - origin.0, to.1 - origin.1)
    };
    let reach = shadows
        .iter()
        .map(|shadow| {
            let (dx, dy) = offset(shadow);
            dx.abs().max(dy.abs()) + blur_reach(shadow.blur * scale)
        })
        .fold(0.0, f32::max)
        .ceil()
        + 1.0;
    let stroked = surface
        .strokes
        .iter()
        .flatten()
        .filter(|stroke| stroke.visible)
        .map(outside)
        .fold(0.0, f32::max)
        * scale
        * MITER_LIMIT
        + 1.0;
    let mut ink: Option<(f32, f32, f32, f32)> = None;
    for point in letters.outline.iter().flatten() {
        let (x, y) = matrix.point(point.0, point.1);
        let (left, right, top, bottom) = ink.unwrap_or((x, x, y, y));
        ink = Some((left.min(x), right.max(x), top.min(y), bottom.max(y)));
    }
    let Some((left, right, top, bottom)) = ink else {
        return;
    };
    // What casts a shadow onto the buffer lies no further than the shadow reaches beyond it.
    let x0 = (left - stroked - reach).max(-reach).floor();
    let y0 = (top - stroked - reach).max(-reach).floor();
    let x1 = (right + stroked + reach).min(width as f32 + reach).ceil();
    let y1 = (bottom + stroked + reach).min(height as f32 + reach).ceil();
    if x1 <= x0 || y1 <= y0 {
        return;
    }
    let size = ((x1 - x0) as u32, (y1 - y0) as u32);
    let beside = matrix.then(&Transform::translate(-x0, -y0));
    let shifted = Letters {
        matrix: Some(&beside),
        ..*letters
    };
    let painted = |outline: bool| {
        let mut layer = vec![0_u8; size.0 as usize * size.1 as usize * 4];
        let clip = Clip {
            outline,
            ..Clip::default()
        };
        ink_letters(&mut layer, size, &shifted, paint, surface, clip);
        layer
    };
    let looks = painted(clip.outline);
    let shape: Vec<u8> = painted(true)
        .as_chunks::<4>()
        .0
        .iter()
        .map(|p| p[3])
        .collect();
    let cast: Vec<(&ShadowEffect, Vec<f32>)> = shadows
        .iter()
        .map(|shadow| {
            let (dx, dy) = offset(shadow);
            let sigma = shadow.blur * scale / 2.0;
            (*shadow, cast(&shape, size, (dx, dy), sigma))
        })
        .collect();

    let (left, top) = (x0 as i64, y0 as i64);
    let rows = (top.max(0))..i64::from(height).min(top + i64::from(size.1));
    for py in rows {
        let cols = (left.max(0))..i64::from(width).min(left + i64::from(size.0));
        for px in cols {
            let at = ((py - top) * i64::from(size.0) + (px - left)) as usize;
            let mut ink = if letters.shadows_only {
                NO_INK
            } else {
                Rgba {
                    r: looks[at * 4],
                    g: looks[at * 4 + 1],
                    b: looks[at * 4 + 2],
                    a: looks[at * 4 + 3],
                }
            };
            let mut under = NO_INK;
            for (shadow, mask) in &cast {
                let color = clip.ink(shadow.color);
                if shadow.kind == "inner" && letters.shadows_only {
                    // Without the letters: what the caller lays on them and cuts to them.
                    ink = source_over(ink, faded(color, 1.0 - mask[at]));
                } else if shadow.kind == "inner" {
                    // On the ink that is there, whose see-through part stays.
                    let over = faded(color, 1.0 - mask[at]);
                    let part = f32::from(over.a) / 255.0;
                    let mix = |s: u8, d: u8| {
                        (f32::from(s) * part + f32::from(d) * (1.0 - part) + 0.5) as u8
                    };
                    ink = Rgba {
                        r: mix(over.r, ink.r),
                        g: mix(over.g, ink.g),
                        b: mix(over.b, ink.b),
                        a: ink.a,
                    };
                } else if mask[at] > 0.0 {
                    under = source_over(under, faded(color, mask[at]));
                }
            }
            let ink = source_over(under, ink);
            if ink.a == 0 {
                continue;
            }
            let let_through = clip.cover(px as f32 + 0.5, py as f32 + 0.5);
            if let_through > 0.0 {
                let i = (py as usize * width as usize + px as usize) * 4;
                blend_over(&mut buf[i..i + 4], faded(ink, let_through));
            }
        }
    }
}

/// The coverage `shape` of `size` moved by `by` and blurred with a Gaussian of `sigma`, `0..=1`.
fn cast(shape: &[u8], (width, height): (u32, u32), by: (f32, f32), sigma: f32) -> Vec<f32> {
    let (w, h) = (width as usize, height as usize);
    let at = |x: i64, y: i64| {
        if x < 0 || y < 0 || x >= w as i64 || y >= h as i64 {
            0.0
        } else {
            f32::from(shape[y as usize * w + x as usize]) / 255.0
        }
    };
    // A whole move takes each pixel as it is, another one mixes the four around it.
    let whole = (by.0.floor(), by.1.floor());
    let part = (by.0 - whole.0, by.1 - whole.1);
    let mut moved = Vec::with_capacity(w * h);
    for y in 0..h as i64 {
        let y = y - whole.1 as i64;
        for x in 0..w as i64 {
            let x = x - whole.0 as i64;
            let row = |y| at(x, y) * (1.0 - part.0) + at(x - 1, y) * part.0;
            moved.push(row(y) * (1.0 - part.1) + row(y - 1) * part.1);
        }
    }
    soften(&mut moved, (w, h), sigma);
    moved
}

/// Blur the coverage `values` of `w` by `h` pixels with a Gaussian of `sigma`. Nothing lies beyond
/// its edges.
pub(crate) fn soften(values: &mut [f32], (w, h): (usize, usize), sigma: f32) {
    if sigma <= 0.0 {
        return;
    }
    // Three boxes of the same spread come close to the Gaussian.
    let radius = ((4.0 * sigma * sigma + 1.0).sqrt() - 1.0) / 2.0;
    for _ in 0..3 {
        box_pass(values, (w, h), (1, w), radius);
        box_pass(values, (h, w), (w, 1), radius);
    }
}

/// The mean of a box of `radius` along each of `lines` lines of `length` values, `step` apart, the
/// lines `skip` apart. A radius between two whole ones takes that part of the next value on each
/// side. Nothing lies beyond the ends.
fn box_pass(
    values: &mut [f32],
    (length, lines): (usize, usize),
    (step, skip): (usize, usize),
    radius: f32,
) {
    let whole = radius.floor() as usize;
    let part = f64::from(radius - radius.floor());
    let kernel = (2 * whole + 1) as f64 + 2.0 * part;
    let mut sums = vec![0.0_f64; length + 1];
    for line in 0..lines {
        let index = |k: usize| line * skip + k * step;
        for k in 0..length {
            sums[k + 1] = sums[k] + f64::from(values[index(k)]);
        }
        let value = |k: usize| sums[k + 1] - sums[k];
        let mut means = Vec::with_capacity(length);
        for k in 0..length {
            let from = k.saturating_sub(whole);
            let to = (k + whole + 1).min(length);
            let mut sum = sums[to] - sums[from];
            if k > whole {
                sum += value(k - whole - 1) * part;
            }
            if k + whole + 1 < length {
                sum += value(k + whole + 1) * part;
            }
            means.push((sum / kernel).clamp(0.0, 1.0) as f32);
        }
        for (k, mean) in means.into_iter().enumerate() {
            values[index(k)] = mean;
        }
    }
}

/// Paint the fills and strokes of `surface` on the letters and mix the result over the buffer.
/// Fills stop at the box the letters are cut to; a stroke reaches its width beyond it.
fn ink_letters(
    buf: &mut [u8],
    (width, height): (u32, u32),
    letters: &Letters<'_>,
    paint: &Paint,
    surface: &NodeSurface,
    clip: Clip<'_>,
) {
    let Letters {
        fill,
        outline,
        rect,
        cut,
        matrix,
        shadows_only: _,
    } = *letters;
    let to_local = match matrix {
        Some(matrix) => match matrix.inverse() {
            Some(inverse) => Some(inverse),
            None => return,
        },
        None => None,
    };
    let scale = matrix.map_or(1.0, Transform::length_scale);
    let unit = to_local.as_ref().map_or(1.0, Transform::length_scale);
    let box_of = |rect: &Geometry| {
        BoxShape::of(
            NodeKind::Rect,
            &NodeSurface::default(),
            (rect.x, rect.y, rect.width, rect.height),
        )
    };
    let body = box_of(cut);
    let own = body.cover(unit);
    let reach = surface
        .strokes
        .iter()
        .flatten()
        .filter(|stroke| stroke.visible)
        .map(outside)
        .fold(0.0, f32::max);
    let grown = body.grown(reach).cover(unit);

    let place = |contours: &[Vec<(f32, f32)>]| -> Vec<Vec<(f32, f32)>> {
        match matrix {
            Some(m) => contours
                .iter()
                .map(|c| c.iter().map(|p| m.point(p.0, p.1)).collect())
                .collect(),
            None => contours.to_vec(),
        }
    };
    let placed = place(outline);
    let mut all = bounds(&[]);
    for contour in &placed {
        let (left, right, top, bottom) = bounds(contour);
        all = (
            all.0.min(left),
            all.1.max(right),
            all.2.min(top),
            all.3.max(bottom),
        );
    }
    let area = clip.limit(pixel_range(
        all,
        1.0 + reach * scale * MITER_LIMIT,
        (width, height),
    ));
    if area.2 <= area.0 || area.3 <= area.1 {
        return;
    }
    let filled = Mask::of_contours(&place(fill), area);
    let every = Mask::of_contours(&placed, area);
    let strokes: Vec<(StrokeColor<'_>, StrokeAlign, Mask)> = surface
        .strokes
        .iter()
        .flatten()
        .filter_map(|stroke| {
            let color = StrokeColor::of(
                stroke,
                surface,
                (rect.x, rect.y, rect.width, rect.height),
                1.0,
                &clip,
            )?;
            // A line on one side of the outline is one of twice the width, cut along the letters.
            let half = if stroke.align == StrokeAlign::Center {
                stroke.thickness * scale / 2.0
            } else {
                stroke.thickness * scale
            };
            let band = Mask::of_pieces(&outline_pieces(&placed, half, &stroke.join), area);
            let band = match stroke.align {
                StrokeAlign::Center => band,
                StrokeAlign::Inner => band.combine(&every, share),
                StrokeAlign::Outer => {
                    band.combine(&every, |band, inside| share(band, 255 - inside))
                }
            };
            Some((color, stroke.align, band))
        })
        .collect();

    let base = paint_rgba(paint);
    for py in area.1..area.3 {
        for px in area.0..area.2 {
            let (cx, cy) = (px as f32 + 0.5, py as f32 + 0.5);
            let inked = strokes.iter().any(|(_, _, mask)| mask.at(px, py) > 0.0);
            let letter = filled.at(px, py);
            if !inked && letter <= 0.0 {
                continue;
            }
            let let_through = clip.cover(cx, cy);
            if let_through <= 0.0 {
                continue;
            }
            let (lx, ly) = to_local.as_ref().map_or((cx, cy), |m| m.point(cx, cy));
            let mut split = Split {
                inside: None,
                beside: None,
                cover: letter.min(own.at(lx, ly)),
            };
            if split.cover > 0.0 {
                let along = |at: f32, from: f32, size: f32| {
                    if size > 0.0 {
                        ((at - from) / size).clamp(0.0, 1.0)
                    } else {
                        0.0
                    }
                };
                let (u, v) = (
                    along(lx, rect.x, rect.width),
                    along(ly, rect.y, rect.height),
                );
                split.inside = apply_fills(base, surface, u, v, (rect.width, rect.height))
                    .map(|color: Rgba| clip.ink(color));
            }
            let within = grown.at(lx, ly);
            for (color, align, mask) in &strokes {
                let covered = mask.at(px, py).min(within);
                if covered > 0.0 {
                    split.stroke(color.at(lx, ly, &clip), covered, *align);
                }
            }
            let i = ((py * width + px) * 4) as usize;
            blend_over(&mut buf[i..i + 4], split.join(let_through));
        }
    }
}

/// The part `share` of a coverage, both out of 255.
fn share(cover: u8, share: u8) -> u8 {
    ((u32::from(cover) * u32::from(share) + 127) / 255) as u8
}
