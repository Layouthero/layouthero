//! Fills and strokes drawn on the letters of a text (`paint.on-content.1`). The letters are a
//! coverage mask: fills paint it over the colour of the text, strokes follow the outlines of the
//! glyphs, inside them, outside them or half and half.

use crate::Transform;
use crate::box_shape::{BoxShape, Clip};
use crate::coverage::{Mask, bounds};
use crate::surface_paint::{Split, StrokeColor, apply_fills, blend_over, outside, paint_rgba};
use crate::surface_path::{MITER_LIMIT, outline_pieces, pixel_range};
use lh_core::surface::{NodeSurface, Rgba, StrokeAlign};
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
}

/// Paint the fills and strokes of `surface` on the letters and mix the result over the buffer.
/// Fills stop at the box the letters are cut to; a stroke reaches its width beyond it.
pub(crate) fn paint_letters(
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
