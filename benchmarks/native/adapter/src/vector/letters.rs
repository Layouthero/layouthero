//! Fills, strokes and shadows drawn on the letters of a text (`paint.on-content`): the fills lie
//! along the letters, the strokes go along their curves, and a shadow is the painted shape again.

use super::{
    BLACK, Fill, Group, Node, Pen, Writer, clipped, filled, hides, is_picture, outside, path_data,
    round, spread_over, stroked,
};
use lh_core::surface::{NodeSurface, ShadowEffect, StrokeAlign, StrokeLayer};
use lh_core::{Geometry, NodeKind, Paint};
use lh_render::outline::{box_outline, stroke_area, stroke_ends};
use lh_render::{DisplayItem, Transform, placement};
use std::sync::Arc;

/// The letters of one layer as the display list has them.
pub(super) struct Letters<'a> {
    pub layer: &'a str,
    pub rect: &'a Geometry,
    /// The box the letters are cut to.
    pub cut: &'a Geometry,
    pub paint: &'a Paint,
    pub surface: &'a NodeSurface,
    /// The letters the fills paint, and every letter.
    pub fill: &'a [Vec<(f32, f32)>],
    pub outline: &'a [Vec<(f32, f32)>],
    pub transform: &'a Transform,
}

/// The letters of the layer with one of their shadows, as the display list has them.
fn letters_alone(text: &Letters<'_>, shadow: &ShadowEffect) -> Option<DisplayItem> {
    Some(DisplayItem::GlyphPaint {
        id: lh_core::Id::parse(text.layer).ok()?,
        rect: *text.rect,
        cut: *text.cut,
        paint: text.paint.clone(),
        surface: NodeSurface {
            shadows: Some(vec![shadow.clone()]),
            ..text.surface.clone()
        },
        fill: Arc::new(text.fill.to_vec()),
        outline: Arc::new(text.outline.to_vec()),
        transform: *text.transform,
        clip: None,
        fx: None,
    })
}

impl Writer<'_> {
    /// Drop shadows, the painted letters, inner shadows.
    pub(super) fn painted_letters(&mut self, text: &Letters<'_>) -> Vec<Node> {
        let matrix = placement(text.rect, text.transform).unwrap_or(*text.transform);
        let ink = self.letter_ink(text, &matrix);
        if ink.is_empty() {
            return ink;
        }
        let scale = matrix.length_scale();
        let origin = matrix.point(0.0, 0.0);
        let shadows: Vec<&ShadowEffect> = text
            .surface
            .shadows
            .iter()
            .flatten()
            .filter(|shadow| shadow.visible && shadow.color.a > 0)
            .collect();
        let (mut under, mut over) = (Vec::new(), Vec::new());
        for shadow in shadows {
            // A browser blurs thin letters its own way, so there too the engine's picture goes in.
            let browser = self.options.pictures && self.options.display_scale.is_some();
            if (self.options.soft_pictures || browser) && shadow.blur > 0.0 {
                let picture =
                    letters_alone(text, shadow).and_then(|item| self.soft_shadow(text.layer, item));
                if let Some(picture) = picture {
                    if shadow.kind == "inner" {
                        over.push(self.inside(ink.clone(), vec![picture]));
                    } else {
                        under.push(picture);
                    }
                }
                continue;
            }
            // The offset turns with the layer.
            let to = matrix.point(shadow.offset_x, shadow.offset_y);
            let by = (to.0 - origin.0, to.1 - origin.1);
            let moved = matrix.then(&Transform::translate(by.0, by.1));
            let moved = self.letter_ink(text, &moved);
            let c = shadow.color;
            let color = Fill::Solid {
                rgb: [c.r, c.g, c.b],
                a: 255,
            };
            let soft = |c_nodes: Vec<Node>| {
                Group {
                    blur: (shadow.blur > 0.0).then(|| round(shadow.blur * scale / 2.0)),
                    opacity: (c.a < 255).then(|| round(f32::from(c.a) / 255.0)),
                    ..Group::default()
                }
                .around(c_nodes)
            };
            if shadow.kind == "inner" {
                // What lies around the moved letters, seen on the letters only.
                let reach = shadow.blur * scale * 2.0 + by.0.abs().max(by.1.abs()) + 1.0;
                let Some(area) = around(text.outline, &matrix, reach) else {
                    continue;
                };
                let around_them = outside(
                    self.repaint(moved, [0, 0, 0], false),
                    vec![filled(text.layer, area, false, color)],
                );
                let around_them = soft(vec![around_them]);
                over.push(self.inside(ink.clone(), vec![around_them]));
            } else {
                let cast = self.repaint(moved, [c.r, c.g, c.b], false);
                under.push(soft(cast));
            }
        }
        under.extend(ink);
        under.extend(over);
        under
    }

    /// The fills and strokes on the letters, placed by `matrix`.
    fn letter_ink(&mut self, text: &Letters<'_>, matrix: &Transform) -> Vec<Node> {
        let Letters { layer, surface, .. } = *text;
        let turn = (*matrix != Transform::identity()).then_some(matrix);
        let area = |g: &Geometry| (g.x, g.y, g.width, g.height);
        let cut_box = |grow: f32| {
            let plain = NodeSurface::default();
            path_data(&box_outline(
                NodeKind::Rect,
                &plain,
                area(text.cut),
                turn,
                grow,
            ))
        };
        let fill_d = self.letters(text.fill, matrix);
        let outline_d = self.letters(text.outline, matrix);
        let mut fills = if fill_d.is_empty() {
            Vec::new()
        } else {
            self.fills(layer, &fill_d, text.paint, surface, area(text.rect), turn)
        };
        let strokes: Vec<&StrokeLayer> = surface
            .strokes
            .iter()
            .flatten()
            .filter(|stroke| stroke.visible && stroke.thickness > 0.0)
            .collect();
        // The engine covers a pixel once, with paint inside the letters and line outside them. Lines
        // that are all outside lie under letters that hide them, and lines that are all inside are
        // cut together with the paint; drawn one over another, their edges would show twice.
        let under = !fills.is_empty()
            && hides(text.paint, surface)
            && strokes.iter().all(|s| s.align == StrokeAlign::Outer);
        let within = !fills.is_empty()
            && !strokes.is_empty()
            && fill_d == outline_d
            && strokes.iter().all(|s| s.align == StrokeAlign::Inner);
        let scale = matrix.length_scale();
        let mut lines = Vec::new();
        let mut reach = 0.0_f32;
        for stroke in strokes {
            if outline_d.is_empty() {
                break;
            }
            let one_sided = stroke.align != StrokeAlign::Center;
            let width = stroke.thickness * scale * if one_sided { 2.0 } else { 1.0 };
            let (_, join) = stroke_ends(stroke);
            let pen = Pen {
                width: round(width),
                cap: "butt",
                join,
            };
            let line = |fill: Fill| {
                let line = stroked(layer, outline_d.clone(), pen, fill);
                match stroke.align {
                    StrokeAlign::Inner if !within => clipped(outline_d.clone(), line),
                    StrokeAlign::Outer if !under => outside(
                        vec![filled(layer, outline_d.clone(), false, BLACK)],
                        vec![line],
                    ),
                    _ => line,
                }
            };
            let over = stroke_area(area(text.rect), stroke);
            reach = reach.max(over.2 - text.rect.width);
            let node = match &stroke.paint {
                None => (stroke.color.a > 0).then(|| {
                    line(Fill::Solid {
                        rgb: [stroke.color.r, stroke.color.g, stroke.color.b],
                        a: stroke.color.a,
                    })
                }),
                Some(paint) if is_picture(paint) => self
                    .image_paint(layer, paint, surface, over, 1.0, turn)
                    .map(|image| self.inside(vec![line(BLACK)], vec![image])),
                Some(paint) => Self::fill(paint, 1.0, over, turn).map(line),
            };
            lines.extend(node);
        }
        if within {
            let [x, y, width, height] = self.shown;
            let page = path_data(&box_outline(
                NodeKind::Rect,
                &NodeSurface::default(),
                (x, y, width, height),
                None,
                0.0,
            ));
            // One group, cut to the letters once: the paint all over the page, the lines on it.
            if let [
                Node::Group {
                    clip: Some(clip),
                    c,
                    ..
                },
            ] = fills.as_mut_slice()
                && *clip == fill_d
            {
                c.append(&mut lines);
            } else {
                spread_over(&mut fills, &fill_d, &page);
                fills.append(&mut lines);
                let own = Group {
                    clip: Some(fill_d.clone()),
                    isolate: true,
                    ..Group::default()
                };
                fills = vec![own.around(fills)];
            }
        }
        let fills = (!fills.is_empty()).then(|| {
            let group = Group {
                clip: Some(cut_box(0.0)),
                ..Group::default()
            };
            group.around(fills)
        });
        let lines = (!lines.is_empty()).then(|| {
            let group = Group {
                clip: Some(cut_box(reach / 2.0)),
                ..Group::default()
            };
            group.around(lines)
        });
        if under {
            lines.into_iter().chain(fills).collect()
        } else {
            fills.into_iter().chain(lines).collect()
        }
    }
}

/// A box around the letters, `reach` further out than they go.
fn around(contours: &[Vec<(f32, f32)>], matrix: &Transform, reach: f32) -> Option<String> {
    let mut points = contours.iter().flatten().map(|p| matrix.point(p.0, p.1));
    let first = points.next()?;
    let (mut min, mut max) = (first, first);
    for (x, y) in points {
        min = (min.0.min(x), min.1.min(y));
        max = (max.0.max(x), max.1.max(y));
    }
    let rect = (
        min.0 - reach,
        min.1 - reach,
        max.0 - min.0 + 2.0 * reach,
        max.1 - min.1 + 2.0 * reach,
    );
    let plain = NodeSurface::default();
    Some(path_data(&box_outline(
        NodeKind::Rect,
        &plain,
        rect,
        None,
        0.0,
    )))
}
