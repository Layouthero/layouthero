//! A layer below full opacity: the layer and what is in it fade as one picture.
//!
//! The items are drawn where they belong, on a cleared copy of the region they cover, and the
//! result is laid over the saved pixels at the layer's opacity. Extra memory is one copy of that
//! region, never larger than the visible area, for each see-through layer inside another.

use crate::{DisplayItem, Rasterizer, intersect_geometry, placed_bounds, surface_fx};
use lh_core::{Geometry, Paint};

/// Ink of an item: `Ok(None)` paints nothing, `Err` cannot be told from the item.
fn ink(item: &DisplayItem) -> Result<Option<Geometry>, ()> {
    let grown = |bounds: Geometry, by: f32| Geometry {
        x: bounds.x - by,
        y: bounds.y - by,
        width: bounds.width + 2.0 * by,
        height: bounds.height + 2.0 * by,
        rotation: 0.0,
    };
    let cut = |bounds: Result<Geometry, ()>, clip: &Option<Geometry>| match (bounds, clip) {
        (Ok(bounds), Some(clip)) => Ok(Some(intersect_geometry(bounds, *clip))),
        (Ok(bounds), None) => Ok(Some(bounds)),
        // Whatever the item paints, its clip holds it.
        (Err(()), Some(clip)) => Ok(Some(*clip)),
        (Err(()), None) => Err(()),
    };
    match item {
        DisplayItem::Rect {
            rect,
            transform,
            clip,
            ..
        }
        | DisplayItem::Ellipse {
            rect,
            transform,
            clip,
            ..
        } => cut(Ok(grown(placed_bounds(rect, transform), 1.0)), clip),
        // Glyphs reach past their box; the clip of a text layer is its box.
        DisplayItem::GlyphInk { clip, .. }
        | DisplayItem::GlyphPaint { clip, .. }
        | DisplayItem::Path { clip, .. } => cut(Err(()), clip),
        DisplayItem::Surface {
            rect,
            surface,
            transform,
            clip,
            fx,
            ..
        } => {
            let fx = fx.as_deref();
            let blurs = fx.map_or(&[][..], |fx| fx.blurs.as_slice());
            let unbounded = crate::surface_path::has_path_geometry(surface)
                || fx.is_some_and(|fx| fx.boolean.is_some())
                || blurs.iter().any(|blur| blur.kind == "layer");
            if unbounded {
                return cut(Err(()), clip);
            }
            let turn = if rect.rotation == 0.0 {
                1.0
            } else {
                std::f32::consts::SQRT_2
            };
            // Each blur of what is behind reads this far around the box.
            let reads: f32 = blurs.iter().map(crate::surface_fx::BlurSpec::reach).sum();
            let margin = crate::ink_margin(surface) * turn + reads;
            let mut bounds = grown(placed_bounds(rect, transform), margin + 1.0);
            let group = fx
                .and_then(|fx| fx.blend.as_ref())
                .and_then(|blend| blend.group.as_deref());
            if let Some(children) = group {
                match ink_of(children) {
                    Ok(Some(inside)) => bounds = union(bounds, inside),
                    Ok(None) => {}
                    Err(()) => return cut(Err(()), clip),
                }
            }
            cut(Ok(bounds), clip)
        }
        DisplayItem::Clipped { item, .. } => ink(item),
        DisplayItem::Faded {
            items, backdrop, ..
        } => {
            let own = ink_of(items)?;
            let behind = backdrop.as_deref().map(ink).transpose()?.flatten();
            Ok(match (own, behind) {
                (Some(own), Some(behind)) => Some(union(own, behind)),
                (own, behind) => own.or(behind),
            })
        }
        DisplayItem::Text { .. } => Ok(None),
        DisplayItem::Clip { .. } | DisplayItem::TransformItem { .. } => Err(()),
    }
}

fn ink_of(items: &[DisplayItem]) -> Result<Option<Geometry>, ()> {
    items.iter().try_fold(None, |all: Option<Geometry>, item| {
        Ok(match (all, ink(item)?) {
            (Some(all), Some(one)) => Some(union(all, one)),
            (all, one) => all.or(one),
        })
    })
}

fn union(a: Geometry, b: Geometry) -> Geometry {
    let (x, y) = (a.x.min(b.x), a.y.min(b.y));
    Geometry {
        x,
        y,
        width: (a.x + a.width).max(b.x + b.width) - x,
        height: (a.y + a.height).max(b.y + b.height) - y,
        rotation: 0.0,
    }
}

fn faded_alpha(alpha: u8, opacity: f32) -> u8 {
    (f32::from(alpha) * opacity).round().clamp(0.0, 255.0) as u8
}

/// A single shape or text as the same item in a paler colour, which needs no buffer.
fn paler(items: &[DisplayItem], opacity: f32) -> Option<DisplayItem> {
    let [only] = items else {
        return None;
    };
    let mut item = only.clone();
    let mut inner = &mut item;
    while let DisplayItem::Clipped { item, .. } = inner {
        inner = item;
    }
    match inner {
        DisplayItem::Rect { paint, .. }
        | DisplayItem::Ellipse { paint, .. }
        | DisplayItem::GlyphInk { paint, .. } => {
            if let Paint::Solid { a, .. } = paint {
                *a = faded_alpha(*a, opacity);
            }
            Some(item)
        }
        _ => None,
    }
}

/// Columns and rows of the buffer: `x0..x1`, `y0..y1`.
#[derive(Clone, Copy)]
struct Window {
    x0: usize,
    y0: usize,
    x1: usize,
    y1: usize,
}

impl Window {
    fn row(&self, y: usize, width: u32) -> std::ops::Range<usize> {
        let from = y * width as usize;
        (from + self.x0) * 4..(from + self.x1) * 4
    }

    fn copy(&self, buf: &[u8], width: u32) -> Vec<u8> {
        (self.y0..self.y1)
            .flat_map(|y| buf[self.row(y, width)].iter().copied())
            .collect()
    }
}

impl Rasterizer {
    /// The part of the buffer the items can change, inside the current clip.
    fn window_of(&self, items: &[DisplayItem], backdrop: Option<&DisplayItem>) -> Option<Window> {
        let whole = Geometry {
            x: 0.0,
            y: 0.0,
            width: self.width as f32,
            height: self.height as f32,
            rotation: 0.0,
        };
        let visible = self
            .clip_rect()
            .map_or(whole, |clip| intersect_geometry(whole, clip));
        let behind = match backdrop {
            Some(item) => ink(item),
            None => Ok(None),
        };
        let area = match (ink_of(items), behind) {
            (Ok(Some(a)), Ok(Some(b))) => intersect_geometry(union(a, b), visible),
            (Ok(Some(a)), Ok(None)) | (Ok(None), Ok(Some(a))) => intersect_geometry(a, visible),
            (Ok(None), Ok(None)) => return None,
            (Err(()), _) | (_, Err(())) => visible,
        };
        if !(area.width > 0.0 && area.height > 0.0) {
            return None;
        }
        let edge = |at: f32, most: u32| at.clamp(0.0, most as f32) as usize;
        let window = Window {
            x0: edge(area.x.floor(), self.width),
            y0: edge(area.y.floor(), self.height),
            x1: edge((area.x + area.width).ceil(), self.width),
            y1: edge((area.y + area.height).ceil(), self.height),
        };
        (window.x1 > window.x0 && window.y1 > window.y0).then_some(window)
    }

    pub(crate) fn draw_faded(
        &mut self,
        opacity: f32,
        mode: &str,
        items: &[DisplayItem],
        backdrop: Option<&DisplayItem>,
    ) {
        // An outline says which pixels a layer covers as a mask or an operand, however pale.
        if self.outline {
            self.draw_items(items);
            return;
        }
        if opacity <= 0.0 {
            return;
        }
        if mode == "normal"
            && backdrop.is_none()
            && let Some(item) = paler(items, opacity)
        {
            self.draw_items(std::slice::from_ref(&item));
            return;
        }
        let Some(window) = self.window_of(items, backdrop) else {
            return;
        };
        let width = self.width;
        let row_bytes = (window.x1 - window.x0) * 4;
        let clip = Geometry {
            x: window.x0 as f32,
            y: window.y0 as f32,
            width: (window.x1 - window.x0) as f32,
            height: (window.y1 - window.y0) as f32,
            rotation: 0.0,
        };
        self.push_clip(clip);
        if let Some(item) = backdrop {
            // The blur of what is behind is as strong as the layer is opaque.
            let saved = window.copy(&self.buf, width);
            self.draw_items(std::slice::from_ref(item));
            for (y, before) in (window.y0..window.y1).zip(saved.chunks_exact(row_bytes)) {
                mix(&mut self.buf[window.row(y, width)], before, opacity);
            }
        }
        let saved = window.copy(&self.buf, width);
        for y in window.y0..window.y1 {
            self.buf[window.row(y, width)].fill(0);
        }
        self.draw_items(items);
        self.pop_clip();
        let mut group = vec![0; row_bytes];
        for (y, before) in (window.y0..window.y1).zip(saved.chunks_exact(row_bytes)) {
            let row = &mut self.buf[window.row(y, width)];
            group.copy_from_slice(row);
            for pixel in group.as_chunks_mut::<4>().0 {
                pixel[3] = faded_alpha(pixel[3], opacity);
            }
            row.copy_from_slice(before);
            surface_fx::composite_row(row, &group, mode);
        }
    }
}

/// Move `now` towards `before`, keeping `share` of the change, with colours weighed by their alpha.
fn mix(now: &mut [u8], before: &[u8], share: f32) {
    for (now, before) in now
        .as_chunks_mut::<4>()
        .0
        .iter_mut()
        .zip(before.as_chunks::<4>().0)
    {
        let alpha_now = f32::from(now[3]) * share;
        let alpha_before = f32::from(before[3]) * (1.0 - share);
        let alpha = alpha_now + alpha_before;
        for c in 0..3 {
            if alpha > 0.0 {
                let value =
                    (f32::from(now[c]) * alpha_now + f32::from(before[c]) * alpha_before) / alpha;
                now[c] = value.round().clamp(0.0, 255.0) as u8;
            }
        }
        now[3] = alpha.round().clamp(0.0, 255.0) as u8;
    }
}
